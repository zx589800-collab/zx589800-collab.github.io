// ==========================================================
// GLOBAL AR HUNT v10.0 - 純 Web Audio API 真實槍聲與機械換彈音效模組 (audio.js)
// 0 音檔流量 / 支援 寫實・消音・重砲 三風格
// V10.0 升級：
// 1. 四層物理分層槍聲（高頻破空爆裂＋軟飽和低頻衝擊＋槍機循環金屬聲＋戶外回音尾韻）
// 2. 新增分段機械換彈音效 playReloadStage（退匣／插匣／拉柄上膛／霰彈逐發塞彈／雙段泵動／切槍／開關鏡）
// 3. 新增彈鏈機槍四段開蓋換彈（lmg_cover_open / lmg_belt_feed / lmg_cover_close / lmg_bolt_rack）
// 4. 新增 40mm 輪轉與折管榴彈槍換彈音效（gl_open / gl_shell_in / gl_close）並補齊副武與輪轉榴彈 ID 識別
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
let shaperCurve = null;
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

const GL_WEAPON_IDS = new Set(["P13", "P14", "R01", "R03", "R06", "R07", "R10"]);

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

// ── 機械雜訊短脈衝輔助（用於退匣、插匣、拉柄、泵動滑軌、機槍開蓋聲） ──
function triggerMechNoise(ctx, startAt, dur, filterType, freqStart, freqEnd, q, gainPeak) {
  const src = ctx.createBufferSource();
  src.buffer = getNoiseBuffer(ctx);
  const flt = ctx.createBiquadFilter();
  flt.type = filterType;
  flt.frequency.setValueAtTime(freqStart, startAt);
  if (freqEnd && freqEnd !== freqStart) {
    flt.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), startAt + dur);
  }
  flt.Q.value = q;

  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, startAt);
  g.gain.linearRampToValueAtTime(gainPeak, startAt + Math.min(0.008, dur * 0.25));
  g.gain.exponentialRampToValueAtTime(0.0008, startAt + dur);

  src.connect(flt).connect(g).connect(ctx.destination);
  src.start(startAt, Math.random() * 0.6);
  src.stop(startAt + dur + 0.02);
}

// ── 金屬撞擊共振短音（用於卡榫、槍機閉鎖、撞針擊空、彈鏈與轉輪棘輪） ──
function triggerMetalClick(ctx, startAt, freqStart, freqEnd, dur, gainPeak, oscType = "triangle") {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = oscType;
  osc.frequency.setValueAtTime(freqStart, startAt);
  osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), startAt + dur);
  g.gain.setValueAtTime(gainPeak, startAt);
  g.gain.exponentialRampToValueAtTime(0.0008, startAt + dur);
  osc.connect(g).connect(ctx.destination);
  osc.start(startAt);
  osc.stop(startAt + dur + 0.01);
}

// ── 四層物理分層槍聲（破空爆裂＋低頻胸口衝擊＋槍機循環＋戶外回音） ──
export function playGunshot(weaponId = "rifle", styleOverride = null) {
  const ctx = getCtx();
  if (!ctx) return;

  const id = resolveAudioWeaponId(weaponId);
  const style = styleOverride || currentStyle;
  const now = ctx.currentTime;
  const isSup = style === "suppressed" && id !== "rocket" && id !== "gl";
  const isHeavy = style === "heavy";

  // 40mm 榴彈槍專屬「咚！」低沉發射悶響
  if (id === "gl") {
    triggerMetalClick(ctx, now, 135, 38, 0.22, 0.58, "sine");
    triggerMechNoise(ctx, now, 0.24, "lowpass", 680, 140, 1.2, 0.42);
    triggerMetalClick(ctx, now + 0.03, 980, 420, 0.045, 0.14, "triangle");
    return;
  }

  // 反裝甲火箭筒：點火噴焰＋尾流呼嘯
  if (id === "rocket") {
    triggerMetalClick(ctx, now, 115, 28, 0.42, 0.56, "sine");
    triggerMechNoise(ctx, now, 0.58, "bandpass", 720, 220, 0.9, 0.52);
    triggerMechNoise(ctx, now + 0.04, 0.45, "highpass", 1400, 620, 0.7, 0.22);
    return;
  }

  const presets = {
    pistol:  { dur: 0.16, punchF: 210, punchEnd: 58, crackF: 2900, tailDur: 0.22, tailCut: 1600, gain: 0.38, mechDelay: 0.028 },
    smg:     { dur: 0.13, punchF: 235, punchEnd: 66, crackF: 3200, tailDur: 0.18, tailCut: 1900, gain: 0.34, mechDelay: 0.022 },
    shotgun: { dur: 0.30, punchF: 122, punchEnd: 30, crackF: 1950, tailDur: 0.46, tailCut: 1150, gain: 0.56, mechDelay: 0.042 },
    rifle:   { dur: 0.19, punchF: 175, punchEnd: 46, crackF: 2700, tailDur: 0.32, tailCut: 1550, gain: 0.44, mechDelay: 0.032 },
    lmg:     { dur: 0.22, punchF: 148, punchEnd: 38, crackF: 2350, tailDur: 0.36, tailCut: 1350, gain: 0.48, mechDelay: 0.036 },
    sniper:  { dur: 0.36, punchF: 112, punchEnd: 26, crackF: 3100, tailDur: 0.62, tailCut: 1450, gain: 0.58, mechDelay: 0.048 },
  };
  const p = presets[id] || presets.rifle;
  const volMult = isSup ? 0.52 : (isHeavy ? 1.18 : 1.0);
  const pitchJitter = 0.96 + Math.random() * 0.08;

  // 軟飽和總線（避免爆音又能榨出火藥扎實度）
  const shaper = ctx.createWaveShaper();
  shaper.curve = getSoftClipCurve();
  const master = ctx.createGain();
  master.gain.setValueAtTime(p.gain * volMult, now);
  shaper.connect(master).connect(ctx.destination);

  // 1) 超短火藥破空爆裂（Transient Crack：前 28ms 決定槍聲像不像真槍）
  const crackSrc = ctx.createBufferSource();
  crackSrc.buffer = getNoiseBuffer(ctx);
  const crackFlt = ctx.createBiquadFilter();
  crackFlt.type = isSup ? "bandpass" : "highpass";
  crackFlt.frequency.setValueAtTime(isSup ? 1650 * pitchJitter : (isHeavy ? p.crackF * 0.72 : p.crackF * pitchJitter), now);
  crackFlt.Q.value = isSup ? 2.2 : 0.8;
  const crackGain = ctx.createGain();
  const crackDur = isSup ? 0.038 : (id === "shotgun" || id === "sniper" ? 0.075 : 0.048);
  crackGain.gain.setValueAtTime(isSup ? 0.65 : 1.15, now);
  crackGain.gain.exponentialRampToValueAtTime(0.001, now + crackDur);
  crackSrc.connect(crackFlt).connect(crackGain).connect(shaper);
  crackSrc.start(now, Math.random() * 0.5);
  crackSrc.stop(now + crackDur + 0.01);

  // 2) 低頻膛壓衝擊波（Sub Punch）
  const punchOsc = ctx.createOscillator();
  const punchGain = ctx.createGain();
  punchOsc.type = isHeavy ? "sawtooth" : "triangle";
  const fStart = (isSup ? p.punchF * 1.25 : (isHeavy ? p.punchF * 0.82 : p.punchF)) * pitchJitter;
  punchOsc.frequency.setValueAtTime(fStart, now);
  punchOsc.frequency.exponentialRampToValueAtTime(Math.max(22, p.punchEnd), now + p.dur * 0.65);
  punchGain.gain.setValueAtTime(isSup ? 0.42 : 0.92, now);
  punchGain.gain.exponentialRampToValueAtTime(0.001, now + p.dur * 0.78);
  punchOsc.connect(punchGain).connect(shaper);
  punchOsc.start(now);
  punchOsc.stop(now + p.dur);

  // 3) 槍機復位金屬微響（消音器特別明顯，寫實模式下增添機械厚度）
  const mechTime = now + p.mechDelay;
  triggerMetalClick(ctx, mechTime, 1950 * pitchJitter, 820, 0.032, isSup ? 0.22 : 0.11, "triangle");
  triggerMechNoise(ctx, mechTime, 0.038, "bandpass", 2800, 1400, 2.8, isSup ? 0.16 : 0.09);

  // 4) 戶外空氣尾韻回音（消音器極短，狙擊／霰彈延音較長）
  const tailDur = isSup ? 0.09 : (isHeavy ? p.tailDur * 1.25 : p.tailDur);
  const tailSrc = ctx.createBufferSource();
  tailSrc.buffer = getNoiseBuffer(ctx);
  const tailFlt = ctx.createBiquadFilter();
  tailFlt.type = "lowpass";
  tailFlt.frequency.setValueAtTime(isSup ? 900 : p.tailCut, now + 0.015);
  tailFlt.frequency.exponentialRampToValueAtTime(180, now + tailDur);
  const tailGain = ctx.createGain();
  tailGain.gain.setValueAtTime(0.0001, now);
  tailGain.gain.linearRampToValueAtTime(isSup ? 0.22 : 0.55, now + 0.018);
  tailGain.gain.exponentialRampToValueAtTime(0.001, now + tailDur);
  tailSrc.connect(tailFlt).connect(tailGain).connect(shaper);
  tailSrc.start(now, Math.random() * 0.5);
  tailSrc.stop(now + tailDur + 0.02);
}

// ── V10.0 分段機械換彈／上膛／機槍開蓋彈鏈／榴彈轉輪擬真音效 ──
export function playReloadStage(stage = "mag_in") {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;

  if (stage === "mag_out") {
    // 釋放鈕「喀」＋彈匣抽離滑軌摩擦聲
    triggerMetalClick(ctx, now, 1650, 780, 0.026, 0.18, "triangle");
    triggerMechNoise(ctx, now + 0.02, 0.11, "bandpass", 1800, 950, 2.4, 0.16);
    return;
  }

  if (stage === "mag_in") {
    // 彈匣推入滑軌＋底部拍緊「喀噠」鎖定聲
    triggerMechNoise(ctx, now, 0.075, "bandpass", 1200, 2100, 2.2, 0.14);
    triggerMetalClick(ctx, now + 0.055, 420, 140, 0.055, 0.28, "triangle");
    triggerMetalClick(ctx, now + 0.068, 2200, 1150, 0.032, 0.22, "triangle");
    return;
  }

  if (stage === "bolt_rack" || stage === "slide_rack") {
    // 雙段拉機柄／滑套上膛：後拉金屬滑動 → 釋放前彈閉鎖撞擊
    triggerMechNoise(ctx, now, 0.075, "bandpass", 2400, 1450, 2.8, 0.20);
    triggerMetalClick(ctx, now + 0.01, 1480, 980, 0.038, 0.18, "sawtooth");
    triggerMechNoise(ctx, now + 0.11, 0.065, "bandpass", 1850, 3100, 2.5, 0.24);
    triggerMetalClick(ctx, now + 0.125, 2550, 1280, 0.042, 0.26, "triangle");
    triggerMetalClick(ctx, now + 0.13, 360, 130, 0.05, 0.22, "sine");
    return;
  }

  // ── 彈鏈輕機槍四段式換彈音效 ──
  if (stage === "lmg_cover_open") {
    // 壓下雙側卡榫「喀」＋重型上匣蓋向上翻開「哐」定點聲
    triggerMetalClick(ctx, now, 2150, 1080, 0.028, 0.22, "triangle");
    triggerMechNoise(ctx, now + 0.025, 0.12, "bandpass", 920, 1850, 2.2, 0.20);
    triggerMetalClick(ctx, now + 0.11, 880, 410, 0.055, 0.24, "sawtooth");
    triggerMetalClick(ctx, now + 0.12, 310, 125, 0.06, 0.22, "sine");
    return;
  }

  if (stage === "lmg_belt_feed") {
    // 彈藥箱卡入＋黃銅子彈彈鏈拉過進彈槽的連續金屬喀啦聲
    triggerMetalClick(ctx, now, 260, 95, 0.075, 0.30, "sine");
    triggerMechNoise(ctx, now + 0.04, 0.24, "bandpass", 2100, 1350, 2.4, 0.18);
    [0.06, 0.115, 0.17, 0.225].forEach((offset, i) => {
      const f = 2400 + (i % 2) * 320 + Math.random() * 140;
      triggerMetalClick(ctx, now + offset, f, f * 0.56, 0.026, 0.17, "triangle");
    });
    return;
  }

  if (stage === "lmg_cover_close") {
    // 重型上匣蓋向下拍合「砰喀！」雙卡榫鎖死
    triggerMechNoise(ctx, now, 0.075, "bandpass", 1550, 720, 1.9, 0.24);
    triggerMetalClick(ctx, now + 0.045, 320, 92, 0.08, 0.36, "sine");
    triggerMetalClick(ctx, now + 0.05, 1980, 860, 0.04, 0.28, "triangle");
    triggerMetalClick(ctx, now + 0.078, 2520, 1320, 0.028, 0.22, "triangle");
    return;
  }

  if (stage === "lmg_bolt_rack") {
    // 機槍重型拉機柄後拉掛機＋釋放複進撞擊
    triggerMechNoise(ctx, now, 0.10, "bandpass", 1850, 1120, 2.3, 0.24);
    triggerMetalClick(ctx, now + 0.02, 1240, 720, 0.05, 0.22, "sawtooth");
    triggerMechNoise(ctx, now + 0.145, 0.085, "bandpass", 1550, 2650, 2.2, 0.28);
    triggerMetalClick(ctx, now + 0.16, 2200, 960, 0.05, 0.28, "triangle");
    triggerMetalClick(ctx, now + 0.165, 260, 88, 0.07, 0.28, "sine");
    return;
  }

  // ── 40mm 輪轉／折管榴彈槍換彈音效 ──
  if (stage === "gl_open") {
    // 槍管折開或六發轉輪側擺解鎖＋金屬空殼滑落
    triggerMetalClick(ctx, now, 1780, 920, 0.032, 0.22, "triangle");
    triggerMechNoise(ctx, now + 0.02, 0.11, "bandpass", 1150, 680, 2.0, 0.19);
    triggerMetalClick(ctx, now + 0.10, 620, 280, 0.055, 0.20, "sine");
    return;
  }

  if (stage === "gl_shell_in") {
    // 40mm 粗口徑榴彈滑入彈巢「咚喀」＋轉輪棘輪格進聲
    triggerMechNoise(ctx, now, 0.06, "bandpass", 920, 1650, 2.1, 0.16);
    triggerMetalClick(ctx, now + 0.042, 460, 185, 0.055, 0.28, "sine");
    triggerMetalClick(ctx, now + 0.055, 2050, 1120, 0.026, 0.20, "triangle");
    return;
  }

  if (stage === "gl_close") {
    // 轉輪／折管槍管甩回閉鎖「喀咚！」
    triggerMechNoise(ctx, now, 0.07, "bandpass", 1320, 760, 1.9, 0.22);
    triggerMetalClick(ctx, now + 0.045, 380, 120, 0.07, 0.34, "sine");
    triggerMetalClick(ctx, now + 0.055, 2240, 1080, 0.036, 0.26, "triangle");
    return;
  }

  if (stage === "pump_start") {
    // 霰彈槍側傾備彈微響
    triggerMechNoise(ctx, now, 0.08, "bandpass", 950, 620, 1.8, 0.11);
    return;
  }

  if (stage === "shell_in") {
    // 泵動霰彈槍逐發塞彈：壓開托彈板＋紅殼推入管狀彈倉「喀」卡扣
    triggerMechNoise(ctx, now, 0.055, "bandpass", 1350, 2300, 2.6, 0.16);
    triggerMetalClick(ctx, now + 0.038, 1780, 940, 0.032, 0.22, "triangle");
    triggerMetalClick(ctx, now + 0.042, 340, 160, 0.04, 0.18, "sine");
    return;
  }

  if (stage === "pump_rack") {
    // 經典雙段泵動滑膛「喀嚓—喀噠！」（後拉退殼 → 前推上膛）
    triggerMechNoise(ctx, now, 0.085, "bandpass", 1900, 1150, 2.2, 0.26);
    triggerMetalClick(ctx, now + 0.015, 1320, 740, 0.045, 0.22, "sawtooth");
    triggerMechNoise(ctx, now + 0.135, 0.08, "bandpass", 1450, 2650, 2.4, 0.28);
    triggerMetalClick(ctx, now + 0.155, 2150, 980, 0.048, 0.26, "triangle");
    triggerMetalClick(ctx, now + 0.16, 290, 110, 0.055, 0.24, "sine");
    return;
  }

  if (stage === "equip") {
    // 切槍抬槍：戰術背帶與金屬機匣微響
    triggerMechNoise(ctx, now, 0.09, "bandpass", 1100, 1750, 1.8, 0.13);
    triggerMetalClick(ctx, now + 0.04, 1420, 880, 0.03, 0.12, "triangle");
    return;
  }

  if (stage === "scope_in" || stage === "scope_out") {
    // 開鏡／關鏡：輕巧的瞄具撥輪與貼腮微音
    const up = stage === "scope_in";
    triggerMechNoise(ctx, now, 0.055, "bandpass", up ? 1400 : 1900, up ? 2200 : 1200, 3.0, 0.09);
    triggerMetalClick(ctx, now + 0.018, up ? 1900 : 1550, up ? 2350 : 1150, 0.022, 0.09, "sine");
  }
}

// ── 專屬獨立音效函式 ──
export function playHeadshot() {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;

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
  if (type === "reload")   { playReloadStage("equip"); return; }

  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;

  if (type === "empty") {
    // 真實金屬撞針擊空「喀」聲
    triggerMetalClick(ctx, now, 2650, 1280, 0.022, 0.22, "triangle");
    triggerMechNoise(ctx, now, 0.025, "bandpass", 3100, 1900, 3.2, 0.12);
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
