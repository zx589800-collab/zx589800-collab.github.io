// ==========================================================
// GLOBAL AR HUNT V11.5 - 內建瀏覽器防呆提示與輕量新手漏斗統計 (analytics.js)
// 1. 偵測 Threads / Instagram / Facebook / LINE 內建瀏覽器，於大廳顯示改用 Safari / Chrome 開啟提示（全像素圖示、零 Emoji）
// 2. 輕量追蹤 5 大新手漏斗節點（進大廳 → 通過 GPS → 進戰場 → 開第一槍 → 玩滿 3 分鐘）寫入 Firestore，登入前失敗自動暫存補送
// 3. 優化 fetchFunnelReport()：優先以時間區間與上限查詢節省 Firestore 讀取配額，無索引時自動退回相容讀取
// ==========================================================
import { pxIconHtml } from "./pixel_icons.js?v=12.0";

const FUNNEL_SESSION_KEY = "ar_funnel_sid_v11";
const MAX_PENDING_QUEUE = 12;

let deps = {
  getDb: () => null,
  getFb: () => null,
};

let sessionId = "";
let clientEnv = null;
const recordedSteps = new Set();
const pendingPayloads = [];

export function detectClientEnv() {
  if (clientEnv) return clientEnv;
  const ua = typeof navigator !== "undefined" ? String(navigator.userAgent || "") : "";
  const isIOS = /iPhone|iPad|iPod/i.test(ua);
  const isAndroid = /Android/i.test(ua);
  const os = isIOS ? "iOS" : (isAndroid ? "Android" : "Desktop");

  let browser = "Other";
  let isInAppWebView = false;

  if (/Barcelona|Threads/i.test(ua)) {
    browser = "Threads";
    isInAppWebView = true;
  } else if (/Instagram/i.test(ua)) {
    browser = "Instagram";
    isInAppWebView = true;
  } else if (/FBAN|FBAV|FB_IAB/i.test(ua)) {
    browser = "Facebook";
    isInAppWebView = true;
  } else if (/\bLine\//i.test(ua)) {
    browser = "LINE";
    isInAppWebView = true;
  } else if (/EdgA|EdgiOS|Edg\//i.test(ua)) {
    browser = "Edge";
  } else if (/CriOS|Chrome\//i.test(ua)) {
    browser = "Chrome";
  } else if (/Safari\//i.test(ua)) {
    browser = "Safari";
  }

  clientEnv = { os, browser, isInAppWebView };
  return clientEnv;
}

function getOrCreateFunnelSessionId() {
  if (sessionId) return sessionId;
  try {
    const saved = sessionStorage.getItem(FUNNEL_SESSION_KEY);
    if (saved) {
      sessionId = saved;
      return sessionId;
    }
  } catch (_) {}
  sessionId = `fs_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  try { sessionStorage.setItem(FUNNEL_SESSION_KEY, sessionId); } catch (_) {}
  return sessionId;
}

// ── 於大廳自動插入 Threads / IG / FB / LINE 內建瀏覽器警告橫幅 ──
export function renderWebViewWarningBanner() {
  if (typeof document === "undefined") return;
  const env = detectClientEnv();
  if (!env.isInAppWebView) return;
  if (document.getElementById("webview-warn-banner")) return;

  const card = document.querySelector("#login-screen .login-card");
  const mockBox = document.getElementById("mock-box");
  if (!card) return;

  const targetBrowser = env.os === "iOS" ? "Safari" : "Chrome";
  const box = document.createElement("div");
  box.id = "webview-warn-banner";
  box.style.cssText = [
    "margin:8px 0 10px 0",
    "padding:10px 12px",
    "border-radius:10px",
    "background:rgba(239,68,68,0.16)",
    "border:1px solid rgba(248,113,113,0.7)",
    "color:#fecaca",
    "font-size:12px",
    "line-height:1.45",
  ].join(";");

  box.innerHTML = `
    <div style="font-weight:800;color:#fde047;margin-bottom:4px;display:flex;align-items:center;gap:6px;">
      ${pxIconHtml("warn", 14)}<span>偵測到 ${env.browser} 內建瀏覽器</span>
    </div>
    <div>內建瀏覽器容易擋掉 <b>相機、GPS 與陀螺儀</b> 導致畫面黑屏或無法轉動。請點右上角「⋯」選擇<b>「在 ${targetBrowser} 中開啟」</b>，或複製網址貼上！</div>
    <div style="margin-top:8px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
      <button type="button" id="btn-copy-webview-url" class="btn-mini gold" style="display:inline-flex;align-items:center;gap:5px;">
        ${pxIconHtml("copy", 13)}<span>複製遊戲網址</span>
      </button>
      <span id="webview-copy-hint" style="font-size:11px;color:#86efac;display:inline-flex;align-items:center;gap:4px;"></span>
    </div>
  `;

  if (mockBox && mockBox.parentNode === card) {
    card.insertBefore(box, mockBox);
  } else {
    card.prepend(box);
  }

  const copyBtn = box.querySelector("#btn-copy-webview-url");
  const hintEl = box.querySelector("#webview-copy-hint");
  copyBtn?.addEventListener("click", async () => {
    const url = window.location.href;
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        ok = true;
      }
    } catch (_) {}
    if (!ok) {
      try {
        const ta = document.createElement("textarea");
        ta.value = url;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand("copy");
        ta.remove();
      } catch (_) {}
    }
    if (hintEl) {
      hintEl.innerHTML = ok
        ? `${pxIconHtml("check", 12)}<span>已複製！請改用 ${targetBrowser} 開啟</span>`
        : "請長按網址列手動複製";
    }
  });
}

export function initFunnelAnalytics(options = {}) {
  deps = { ...deps, ...options };
  getOrCreateFunnelSessionId();
  detectClientEnv();
}

function enqueuePayload(payload) {
  if (pendingPayloads.length >= MAX_PENDING_QUEUE) pendingPayloads.shift();
  pendingPayloads.push(payload);
}

const FUNNEL_CREATED_KEY = "ar_funnel_created_at_v11";
let funnelCreatedAt = 0;

function getOrCreateFunnelCreatedAt() {
  if (funnelCreatedAt > 0) return funnelCreatedAt;
  try {
    const saved = Number(sessionStorage.getItem(FUNNEL_CREATED_KEY) || 0);
    if (Number.isFinite(saved) && saved > 0) {
      funnelCreatedAt = saved;
      return funnelCreatedAt;
    }
  } catch (_) {}
  funnelCreatedAt = Date.now();
  try { sessionStorage.setItem(FUNNEL_CREATED_KEY, String(funnelCreatedAt)); } catch (_) {}
  return funnelCreatedAt;
}

function getCurrentAuthUid() {
  try { return String(deps.getState?.()?.uid || "").trim(); } catch (_) { return ""; }
}

function makeFunnelExpireAt(fb) {
  const ttlMs = 24 * 60 * 60 * 1000;
  if (typeof fb?.makeExpireAt === "function") return fb.makeExpireAt(ttlMs);
  if (fb?.Timestamp?.fromMillis) return fb.Timestamp.fromMillis(Date.now() + ttlMs);
  return null;
}

async function writeToFirestore(payload) {
  const db = deps.getDb?.();
  const fb = deps.getFb?.();
  const uid = getCurrentAuthUid();
  if (!db || !fb?.doc || !fb?.setDoc || !uid) {
    enqueuePayload(payload);
    return false;
  }
  const merged = {};
  while (pendingPayloads.length > 0) {
    Object.assign(merged, pendingPayloads.shift());
  }
  Object.assign(merged, payload);
  merged.ownerUid = uid;
  merged.createdAt = getOrCreateFunnelCreatedAt();
  const exp = makeFunnelExpireAt(fb);
  if (exp) merged.expireAt = exp;
  try {
    await fb.setDoc(fb.doc(db, "funnel_sessions", getOrCreateFunnelSessionId()), merged, { merge: true });
    return true;
  } catch (_) {
    enqueuePayload(merged);
    return false;
  }
}

export async function flushFunnelQueue() {
  const db = deps.getDb?.();
  const fb = deps.getFb?.();
  const uid = getCurrentAuthUid();
  if (!db || !fb?.doc || !fb?.setDoc || !uid || pendingPayloads.length === 0) return;
  const merged = {};
  while (pendingPayloads.length > 0) {
    Object.assign(merged, pendingPayloads.shift());
  }
  merged.ownerUid = uid;
  merged.createdAt = getOrCreateFunnelCreatedAt();
  const exp = makeFunnelExpireAt(fb);
  if (exp) merged.expireAt = exp;
  try {
    await fb.setDoc(fb.doc(db, "funnel_sessions", getOrCreateFunnelSessionId()), merged, { merge: true });
  } catch (_) {
    enqueuePayload(merged);
  }
}

// ── 追蹤單一漏斗節點（每場 Session 每節點僅寫入一次） ──
export function trackFunnelStep(stepKey, extra = null) {
  if (!stepKey || recordedSteps.has(stepKey)) return;
  recordedSteps.add(stepKey);
  const env = detectClientEnv();
  const now = Date.now();
  const payload = {
    sessionId: getOrCreateFunnelSessionId(),
    createdAt: getOrCreateFunnelCreatedAt(),
    ver: "12.0",
    os: env.os,
    browser: env.browser,
    isInAppWebView: Boolean(env.isInAppWebView),
    [`step_${stepKey}`]: true,
    [`ts_${stepKey}`]: now,
    updatedAt: now,
  };
  if (extra && typeof extra === "object") Object.assign(payload, extra);
  writeToFirestore(payload);
}

// ── 供開發者面板讀取近 N 日新手漏斗報表（優先時間範圍＋上限查詢，無索引時退回全表） ──
export async function fetchFunnelReport(db, fb, days = 7) {
  if (!db || !fb?.collection || !fb?.getDocs) {
    return { ok: false, error: "雲端資料庫尚未連線" };
  }
  try {
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    const colRef = fb.collection(db, "funnel_sessions");
    let snap = null;
    if (fb.query && fb.where && fb.limit) {
      try {
        snap = await fb.getDocs(fb.query(colRef, fb.where("updatedAt", ">=", cutoff), fb.limit(500)));
      } catch (_) {
        snap = null;
      }
    }
    if (!snap) snap = await fb.getDocs(colRef);

    const counts = {
      lobby_open: 0,
      gps_passed: 0,
      battle_enter: 0,
      first_shot: 0,
      stay_3min: 0,
    };
    let total = 0;
    let webViewCount = 0;
    let webViewEntered = 0;
    const byBrowser = {};
    const byOs = {};

    snap.forEach((docSnap) => {
      const d = docSnap.data();
      if (!d) return;
      const ts = Number(d.createdAt || d.updatedAt || 0);
      if (ts > 0 && ts < cutoff) return;

      total += 1;
      if (d.step_lobby_open || ts > 0) counts.lobby_open += 1;
      if (d.step_gps_passed) counts.gps_passed += 1;
      if (d.step_battle_enter) counts.battle_enter += 1;
      if (d.step_first_shot) counts.first_shot += 1;
      if (d.step_stay_3min) counts.stay_3min += 1;

      const br = String(d.browser || "Other");
      const os = String(d.os || "Other");
      byBrowser[br] = (byBrowser[br] || 0) + 1;
      byOs[os] = (byOs[os] || 0) + 1;
      if (d.isInAppWebView) {
        webViewCount += 1;
        if (d.step_battle_enter) webViewEntered += 1;
      }
    });

    return { ok: true, days, total, counts, webViewCount, webViewEntered, byBrowser, byOs };
  } catch (err) {
    return { ok: false, error: err?.code || err?.message || "讀取失敗" };
  }
}
