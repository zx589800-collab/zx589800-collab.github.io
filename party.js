// ==========================================================
// GLOBAL AR HUNT V12 - 組隊、一鍵開房邀請連結、隊長交接與左側名冊模組 (party.js)
// 1. 全版本對齊 V11.5，全面以像素圖示 (pxIconHtml) 取代 Emoji，提示文字保持純文字
// 2. 補齊 HUD 隊伍標籤與彈窗按鈕髒檢查，避免高頻輪詢重複重寫 innerHTML，並防護重複綁定監聽器
// 3. 完整保留 6 人小隊、一鍵開房邀請連結、隊長交接、室內穿著色塊核對、血甲雙條名冊與退隊 30 秒保護
// ==========================================================
import { $, escHtml } from "./utils.js?v=12.0";
import { pxIconHtml } from "./pixel_icons.js?v=12.0";

export const PARTY_MAX_MEMBERS = 6;
export const PARTY_COLORS = {
  ally: "#38bdf8",    // 隊友（天藍）
  enemy: "#ff4d5e",   // 敵人（紅）
  shield: "#22c55e",  // 護盾（綠）
  flash: "#facc15",   // 閃光彈（黃）
  dungeon: "#0a0a0a", // 副本怪物（黑）
  vehicle: "#f97316", // 裝甲載具（橘紅）
  npc: "#a855f7",     // 戰場 NPC（亮紫）
};

let deps = null;
let partyUiBound = false;
let lastRosterSig = "";
let lastModalSig = "";
let lastHudTagSig = "";

const nowMs = () => (typeof deps?.now === "function" ? deps.now() : Date.now());

// ── 產生帶房號／密碼／室內 CQB 標記的一鍵邀請連結 ──
export function buildPartyInviteUrl(partyCode, partyPass, isIndoorCqb = false) {
  const code = String(partyCode || "").trim().toUpperCase();
  const pass = String(partyPass || "").trim();
  const base = `${window.location.origin}${window.location.pathname}`;
  if (!code || !pass) return base;
  const params = new URLSearchParams();
  params.set("party", code);
  params.set("pass", pass);
  if (isIndoorCqb) params.set("cqb", "1");
  return `${base}?${params.toString()}`;
}

// ── 讀取網址邀請參數並自動填入大廳欄位 ──
export function applyPartyInviteFromUrl() {
  try {
    const params = new URLSearchParams(window.location.search || "");
    const rawCode = (params.get("party") || "").trim().toUpperCase();
    const rawPass = (params.get("pass") || "").trim();
    const isCqb = params.get("cqb") === "1" || params.get("cqb") === "true";

    if (!rawCode || !rawPass) {
      return { invited: false, partyCode: "", partyPass: "", isCqb };
    }

    const codeInp = $("input-party-code");
    const passInp = $("input-party-pass");
    if (codeInp) codeInp.value = rawCode.slice(0, 12);
    if (passInp) passInp.value = rawPass.slice(0, 16);

    return {
      invited: true,
      partyCode: rawCode.slice(0, 12),
      partyPass: rawPass.slice(0, 16),
      isCqb,
    };
  } catch (_) {
    return { invited: false, partyCode: "", partyPass: "", isCqb: false };
  }
}

// ── 一鍵複製組隊邀請連結（大廳與戰場內通用） ──
export async function copyPartyInviteLink(partyCode, partyPass, isIndoorCqb = false, showToastFn = null) {
  const toast = showToastFn || deps?.showToast;
  const code = String(partyCode || "").trim().toUpperCase();
  const pass = String(partyPass || "").trim();
  if (!code || !pass) {
    toast?.("請先填寫「隊號」與「隊伍密碼」再複製邀請連結", 1800);
    return false;
  }

  const url = buildPartyInviteUrl(code, pass, isIndoorCqb);
  const modeTag = isIndoorCqb ? "【室內 CQB 團戰】" : "【實境 AR 小隊】";
  const text = `加入我的 GLOBAL AR HUNT V12 ${modeTag}！\n隊號：${code}｜密碼：${pass}\n點此直接帶入組隊：${url}`;

  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      toast?.("已複製組隊邀請連結！貼到 LINE 好友點開即同房", 2200);
      return true;
    }
  } catch (_) {}

  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
    toast?.("已複製組隊邀請連結！貼到 LINE 好友點開即同房", 2200);
    return true;
  } catch (_) {
    toast?.(`隊號 ${code} · 密碼 ${pass}`, 2600);
    return false;
  }
}

// 讀取登入大廳的隊號與密碼輸入
export function readPartyInputs() {
  const codeRaw = ($("input-party-code")?.value || "").trim().toUpperCase();
  const passRaw = ($("input-party-pass")?.value || "").trim();

  if (!codeRaw && !passRaw) {
    return { ok: true, partyCode: "", partyPass: "" };
  }
  if (!codeRaw || !passRaw) {
    return { ok: false, error: "組隊須同時填寫「隊號」與「隊伍密碼」，或兩欄皆留空以單人出擊。" };
  }
  if (codeRaw.length < 2 || codeRaw.length > 12) {
    return { ok: false, error: "隊號長度須為 2～12 字元。" };
  }
  if (passRaw.length < 2 || passRaw.length > 16) {
    return { ok: false, error: "隊伍密碼長度須為 2～16 字元。" };
  }
  return { ok: true, partyCode: codeRaw, partyPass: passRaw };
}

// 將隊號＋密碼雜湊為 partyKey（避免明文比對）
export async function buildPartyKey(partyCode, partyPass) {
  const raw = `ar_party_v1::${String(partyCode || "").trim().toUpperCase()}::${String(partyPass || "").trim()}`;
  try {
    if (window.crypto?.subtle) {
      const buf = await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
      return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
    }
  } catch (_) {}
  let h1 = 2166136261;
  let h2 = 33554467;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 16777619);
    h2 = Math.imul(h2 ^ ch, 2246822519);
  }
  return `fb_${(h1 >>> 0).toString(16)}_${(h2 >>> 0).toString(16)}`;
}

// 登入前檢查隊伍密碼與 6 人上限
export async function validatePartyJoin(db, fb, selfUid, partyCode, partyKey, activeWindowMs, now = Date.now()) {
  if (!partyCode || !partyKey) return { ok: true, currentCount: 1 };
  if (!db || !fb) return { ok: false, error: "伺服器尚未連線，無法驗證隊伍。" };

  try {
    const { collection, query, where, getDocs } = fb;
    const snap = await getDocs(query(collection(db, "players"), where("partyCode", "==", partyCode)));
    let sameKeyCount = 0;
    let wrongPass = false;

    snap.forEach((docSnap) => {
      const d = docSnap.data();
      if (!d || d.uid === selfUid || !d.online) return;
      if (now - (d.lastSeenMs || 0) > activeWindowMs) return;
      if (d.partyKey && d.partyKey !== partyKey) {
        wrongPass = true;
      } else if (d.partyKey === partyKey) {
        sameKeyCount += 1;
      }
    });

    if (wrongPass) {
      return { ok: false, error: `隊號「${partyCode}」已存在且密碼不符，請確認密碼或更換隊號。` };
    }
    if (sameKeyCount >= PARTY_MAX_MEMBERS) {
      return { ok: false, error: `小隊「${partyCode}」人數已滿 (${PARTY_MAX_MEMBERS}/${PARTY_MAX_MEMBERS})。` };
    }
    return { ok: true, currentCount: sameKeyCount + 1 };
  } catch (_) {
    return { ok: true, currentCount: 1 };
  }
}

export function isAllyPlayer(player, state) {
  if (!player || !state?.partyKey) return false;
  return Boolean(player.partyKey && player.partyKey === state.partyKey);
}

export function isAllyUid(uid, state) {
  if (!uid || !state?.partyKey || !state?.enemies) return false;
  return isAllyPlayer(state.enemies.get(uid), state);
}

export function getOnlineAllies(state, activeWindowMs, now = nowMs()) {
  if (!state?.partyKey || !state?.enemies) return [];
  const list = [];
  state.enemies.forEach((p) => {
    if (!p || !p.online) return;
    if (now - (p.lastSeenMs || 0) > activeWindowMs) return;
    if (isAllyPlayer(p, state)) list.push(p);
  });
  return list;
}

export function calcKillCoinSplit(totalCoins, teamCount) {
  return Math.round(Number(totalCoins || 0) / Math.max(1, Number(teamCount || 1)));
}

// 取得小隊所有在線成員（含自己），並依交接時間／入隊順序判定唯一隊長
export function resolvePartyLeader(state, activeWindowMs, now = nowMs()) {
  if (!state?.partyKey || !state?.uid) {
    return { leaderUid: "", leaderUpdatedAt: 0 };
  }
  const allies = getOnlineAllies(state, activeWindowMs, now);
  const members = [
    {
      uid: state.uid,
      partyJoinedAt: Number(state.partyJoinedAt || state.loginTs || 0),
      partyLeaderUid: state.partyLeaderUid || "",
      partyLeaderUpdatedAt: Number(state.partyLeaderUpdatedAt || 0),
    },
    ...allies.map((a) => ({
      uid: a.uid,
      partyJoinedAt: Number(a.partyJoinedAt || a.lastSeenMs || 0),
      partyLeaderUid: a.partyLeaderUid || "",
      partyLeaderUpdatedAt: Number(a.partyLeaderUpdatedAt || 0),
    })),
  ];

  const memberSet = new Set(members.map((m) => m.uid));

  let chosenUid = "";
  let bestTs = 0;
  for (const m of members) {
    if (m.partyLeaderUid && memberSet.has(m.partyLeaderUid)) {
      const ts = m.partyLeaderUpdatedAt || 0;
      if (ts > bestTs || (ts === bestTs && chosenUid && m.partyLeaderUid < chosenUid)) {
        bestTs = ts;
        chosenUid = m.partyLeaderUid;
      }
    }
  }
  if (chosenUid) {
    return { leaderUid: chosenUid, leaderUpdatedAt: bestTs };
  }

  members.sort((a, b) => {
    const ja = a.partyJoinedAt || Number.MAX_SAFE_INTEGER;
    const jb = b.partyJoinedAt || Number.MAX_SAFE_INTEGER;
    if (ja !== jb) return ja - jb;
    return String(a.uid).localeCompare(String(b.uid));
  });
  return { leaderUid: members[0]?.uid || state.uid, leaderUpdatedAt: 0 };
}

// 取得排序後的小隊名單：隊長永遠第 1 位，其餘依入隊順序往下排（含護甲值與護甲比例）
export function getOrderedPartyMembers(state, activeWindowMs, now = nowMs()) {
  if (!state?.partyKey || !state?.uid) return [];
  const { leaderUid } = resolvePartyLeader(state, activeWindowMs, now);
  const allies = getOnlineAllies(state, activeWindowMs, now);

  const selfMaxArmor = Math.max(1, Math.round(Number(state.maxArmorHp || 200)));
  const selfArmor = Math.max(0, Math.round(Number(state.armorHp ?? 0)));
  const selfEntry = {
    uid: state.uid,
    codename: state.codename || "自己",
    floor: state.floor || 1,
    hp: Math.max(0, Math.min(100, Math.round(state.hp ?? 100))),
    armorHp: selfArmor,
    maxArmorHp: selfMaxArmor,
    armorPct: Math.max(0, Math.min(100, Math.round((selfArmor / selfMaxArmor) * 100))),
    dead: now < (state.deadUntil || 0) || Boolean(state.manualRevivePending) || Boolean(state.inDungeon && state.dungeon?.spectating),
    shielded: Boolean(state.shieldOn || (state.riotActive && (state.riotHp || 0) > 0)),
    peeking: Boolean(state.peeking),
    clothingSummary: state.clothingSig?.summary || "",
    distM: 0,
    platform: state.platform === "pc" ? "pc" : "mobile",
    isSelf: true,
    isLeader: leaderUid === state.uid,
    partyJoinedAt: Number(state.partyJoinedAt || state.loginTs || 0),
  };

  const hasSelfCoord = Number.isFinite(state.lat) && Number.isFinite(state.lng);
  const allyEntries = allies.map((a) => {
    const lat = a.dispLat ?? a.lat;
    const lng = a.dispLng ?? a.lng;
    const d = (deps?.distMeters && hasSelfCoord && Number.isFinite(lat) && Number.isFinite(lng))
      ? Math.round(deps.distMeters(state.lat, state.lng, lat, lng))
      : 0;
    const rawArm = Math.max(0, Math.round(Number(a.armorHp ?? 0)));
    const maxArm = Math.max(1, Math.round(Number(a.maxArmorHp || (rawArm > 200 ? rawArm : 200))));
    return {
      uid: a.uid,
      codename: a.codename || "隊員",
      floor: a.floor || 1,
      hp: Math.max(0, Math.min(100, Math.round(a.hp ?? 100))),
      armorHp: rawArm,
      maxArmorHp: maxArm,
      armorPct: Math.max(0, Math.min(100, Math.round((rawArm / maxArm) * 100))),
      dead: now < (a.deadUntil || 0) || (a.hp ?? 100) <= 0 || Boolean(a.spectating),
      shielded: Boolean(a.shieldOn || (a.riotActive && (a.riotHp || 0) > 0)),
      peeking: Boolean(a.peeking),
      clothingSummary: a.clothingSig?.summary || "",
      distM: d,
      platform: a.platform === "pc" ? "pc" : "mobile",
      isSelf: false,
      isLeader: leaderUid === a.uid,
      partyJoinedAt: Number(a.partyJoinedAt || a.lastSeenMs || 0),
    };
  });

  const all = [selfEntry, ...allyEntries];
  all.sort((a, b) => {
    if (a.isLeader !== b.isLeader) return a.isLeader ? -1 : 1;
    const ja = a.partyJoinedAt || Number.MAX_SAFE_INTEGER;
    const jb = b.partyJoinedAt || Number.MAX_SAFE_INTEGER;
    if (ja !== jb) return ja - jb;
    return String(a.uid).localeCompare(String(b.uid));
  });
  return all;
}

export function initPartyUi(options) {
  deps = options || null;
  lastRosterSig = "";
  lastModalSig = "";
  lastHudTagSig = "";

  if (partyUiBound) return;
  partyUiBound = true;

  $("btn-party")?.addEventListener("click", () => {
    const st = deps?.getState?.();
    if (!st) return;
    lastModalSig = "";
    renderPartyModal(st, deps.activeWindowMs || 90000, nowMs());
    deps.openModal?.("modal-party");
  });

  $("btn-copy-party")?.addEventListener("click", async () => {
    const st = deps?.getState?.();
    if (!st?.partyCode) return;
    await copyPartyInviteLink(st.partyCode, st.partyPass, st.aiMode === "indoor");
  });

  $("btn-lobby-copy-invite")?.addEventListener("click", async () => {
    const inp = readPartyInputs();
    if (!inp.ok) {
      deps?.showToast?.(inp.error, 2000);
      return;
    }
    if (!inp.partyCode || !inp.partyPass) {
      deps?.showToast?.("請先填寫「隊號」與「隊伍密碼」再複製邀請連結", 2000);
      return;
    }
    await copyPartyInviteLink(inp.partyCode, inp.partyPass, false);
  });

  $("btn-leave-party")?.addEventListener("click", () => {
    deps?.onLeaveParty?.();
  });

  $("party-member-list")?.addEventListener("click", (e) => {
    const btn = e.target?.closest?.(".js-transfer-leader");
    if (!btn) return;
    const targetUid = btn.dataset.uid || "";
    const targetName = btn.dataset.name || "隊員";
    if (targetUid) deps?.onTransferLeader?.(targetUid, targetName);
  });
}

// 左側與 VR 雷達地圖正下方小隊即時名冊（隊長置頂，顯示名字、血量與護甲條）
function renderLeftHudRoster(state, members) {
  const rosterEl = $("hud-party-roster");
  const bareEl = document.querySelector(".player-bare");
  const inParty = Boolean(state?.partyKey && members.length > 0);

  bareEl?.classList.toggle("in-party-compact", inParty);
  if (!rosterEl) return;

  if (!inParty) {
    rosterEl.classList.add("hidden");
    if (lastRosterSig !== "") {
      rosterEl.innerHTML = "";
      lastRosterSig = "";
    }
    return;
  }

  rosterEl.classList.remove("hidden");
  const sig = members
    .map((m) => `${m.uid}:${m.codename}:${m.platform}:${m.floor}:${m.hp}:${m.armorHp}:${m.maxArmorHp}:${m.dead ? 1 : 0}:${m.shielded ? 1 : 0}:${m.peeking ? 1 : 0}:${m.isLeader ? 1 : 0}:${m.isSelf ? 1 : 0}`)
    .join("|");
  if (sig === lastRosterSig) return;
  lastRosterSig = sig;

  rosterEl.innerHTML = members.map((m) => {
    const cls = [
      "hpr-row",
      m.isLeader ? "is-leader" : "",
      m.isSelf ? "is-self" : "",
      m.dead ? "is-dead" : "",
    ].filter(Boolean).join(" ");
    const icon = m.isLeader
      ? pxIconHtml("crown", 12)
      : (m.isSelf ? pxIconHtml("sparkle", 12) : pxIconHtml("team_blue", 11));
    const statusIcons = `${m.shielded ? pxIconHtml("shield", 11) : ""}${m.peeking ? pxIconHtml("optic", 11) : ""}`;
    const platTag = m.platform === "pc" ? "[PC]" : "[AR]";
    const nameHtml = `${platTag} ${escHtml(m.codename)}`;
    const hpText = m.dead ? "倒地" : String(m.hp);
    const hpPct = m.dead ? 0 : m.hp;
    const armVal = m.dead ? 0 : m.armorHp;
    const armPct = m.dead ? 0 : m.armorPct;
    return `
      <div class="${cls}">
        <div class="hpr-top">
          <span class="hpr-name">${icon} ${nameHtml}${statusIcons ? ` ${statusIcons}` : ""}</span>
          <span class="hpr-stats">
            <span class="hpr-hp-txt${m.dead ? " down" : ""}">${hpText}</span>
            <span class="hpr-arm-txt">${pxIconHtml("armor", 11)}${armVal}</span>
          </span>
        </div>
        <div class="hpr-bars">
          <div class="hpr-bar"><div class="hpr-fill${m.dead ? " down" : ""}" style="width:${hpPct}%"></div></div>
          <div class="hpr-bar"><div class="hpr-fill armor" style="width:${armPct}%"></div></div>
        </div>
      </div>`;
  }).join("");
}

export function renderPartyModal(state, activeWindowMs, now = nowMs()) {
  const codeEl = $("party-modal-code");
  const countEl = $("party-modal-count");
  const copyBtn = $("btn-copy-party");
  const leaveBtn = $("btn-leave-party");
  const listEl = $("party-member-list");
  if (!listEl) return;

  const isIndoorMode = state?.aiMode === "indoor";

  if (!state?.partyKey) {
    if (codeEl) codeEl.textContent = "單人作戰";
    if (countEl) countEl.textContent = `1 / ${PARTY_MAX_MEMBERS} 人`;
    copyBtn?.classList.add("hidden");
    leaveBtn?.classList.add("hidden");
    const clothTag = isIndoorMode && state?.clothingSig?.summary ? ` · ${state.clothingSig.summary}` : "";
    const floorTag = isIndoorMode ? ` [${state?.floor || 1}F]` : "";
    const selfPlat = state?.platform === "pc" ? "[PC]" : "[AR]";
    const armVal = Math.max(0, Math.round(Number(state?.armorHp ?? 0)));
    const soloSig = `solo:${selfPlat}:${state?.codename}:${floorTag}:${Math.round(state?.hp ?? 100)}:${armVal}:${clothTag}`;
    if (soloSig !== lastModalSig) {
      lastModalSig = soloSig;
      const hp = Math.max(0, Math.min(100, Math.round(state?.hp ?? 100)));
      listEl.innerHTML = `
        <div class="party-member-row is-self">
          <div class="pm-top">
            <span class="pm-name">${pxIconHtml("sparkle", 13)} ${selfPlat} ${escHtml(state?.codename || "自己")}${floorTag}${escHtml(clothTag)}</span>
            <span class="pm-meta">自己 · HP ${hp} · ${pxIconHtml("armor", 12)}${armVal}</span>
          </div>
          <div class="pm-hp-track"><div class="pm-hp-fill" style="width:${hp}%"></div></div>
        </div>`;
    }
    return;
  }

  const members = getOrderedPartyMembers(state, activeWindowMs, now);
  const selfIsLeader = Boolean(members[0]?.isSelf && members[0]?.isLeader);

  if (codeEl) codeEl.textContent = state.partyCode;
  if (countEl) countEl.textContent = `${members.length} / ${PARTY_MAX_MEMBERS} 人`;

  const sig = `${selfIsLeader ? 1 : 0}:${isIndoorMode ? 1 : 0}:${state.inDungeon ? 1 : 0}::` + members
    .map((m) => `${m.uid}:${m.codename}:${m.platform}:${m.floor}:${m.hp}:${m.armorHp}:${m.dead ? 1 : 0}:${m.shielded ? 1 : 0}:${m.peeking ? 1 : 0}:${m.distM}:${m.isLeader ? 1 : 0}:${m.clothingSummary || ""}`)
    .join("|");
  if (sig === lastModalSig) return;
  lastModalSig = sig;

  if (copyBtn) {
    copyBtn.classList.remove("hidden");
    copyBtn.innerHTML = `${pxIconHtml("link", 13)} 複製邀請連結`;
  }
  leaveBtn?.classList.remove("hidden");
  if (leaveBtn) {
    leaveBtn.disabled = Boolean(state.inDungeon);
    leaveBtn.innerHTML = state.inDungeon
      ? `${pxIconHtml("lock", 13)} 副本進行中無法退出組隊`
      : `${pxIconHtml("door", 13)} 退出組隊（強制保護 30 秒）`;
  }

  listEl.innerHTML = members.map((m) => {
    const cls = [
      "party-member-row",
      m.isSelf ? "is-self" : "",
      m.isLeader ? "is-leader" : "",
      m.dead ? "is-dead" : "",
    ].filter(Boolean).join(" ");
    const icon = m.isLeader
      ? pxIconHtml("crown", 13)
      : (m.isSelf ? pxIconHtml("sparkle", 13) : pxIconHtml("team_blue", 12));
    const leaderChip = m.isLeader ? `<span class="pm-leader-badge">隊長</span>` : "";
    const platBadge = m.platform === "pc" ? "[PC]" : "[AR]";
    const floorTag = isIndoorMode ? ` [${m.floor}F]` : "";
    const clothChip = isIndoorMode && m.clothingSummary
      ? ` <span class="pm-cloth-chip">${escHtml(m.clothingSummary)}</span>`
      : "";
    const stateTag = `${m.shielded ? ` ${pxIconHtml("shield", 12)}` : ""}${m.peeking ? ` ${pxIconHtml("optic", 12)}` : ""}`;
    const distLabel = m.isSelf ? "自己" : `${m.distM}m`;
    const hpLabel = m.dead
      ? `${pxIconHtml("skull", 12)} 倒地`
      : `HP ${m.hp} · ${pxIconHtml("armor", 12)}${m.armorHp}`;
    const transferBtn = selfIsLeader && !m.isSelf
      ? `<button type="button" class="btn-mini gold pm-transfer-btn js-transfer-leader" data-uid="${escHtml(m.uid)}" data-name="${escHtml(m.codename)}">${pxIconHtml("crown", 12)} 交接隊長</button>`
      : "";

    return `
      <div class="${cls}">
        <div class="pm-top">
          <span class="pm-name">${icon} ${platBadge} ${escHtml(m.codename)}${floorTag}${stateTag}${clothChip} ${leaderChip}</span>
          <div class="pm-right">
            <span class="pm-meta">${distLabel} · ${hpLabel}</span>
            ${transferBtn}
          </div>
        </div>
        <div class="pm-hp-track"><div class="pm-hp-fill" style="width:${m.dead ? 0 : m.hp}%"></div></div>
      </div>`;
  }).join("");
}

export function updatePartyHud(state, activeWindowMs, now = nowMs()) {
  const tagEl = $("hud-party-tag");
  const badgeEl = $("party-badge");
  const btnEl = $("btn-party");

  if (!state?.partyKey) {
    tagEl?.classList.add("hidden");
    badgeEl?.classList.add("hidden");
    btnEl?.classList.remove("in-party");
    lastHudTagSig = "";
    renderLeftHudRoster(state, []);
    const modal = $("modal-party");
    if (modal && !modal.classList.contains("hidden")) {
      renderPartyModal(state, activeWindowMs, now);
    }
    return;
  }

  const members = getOrderedPartyMembers(state, activeWindowMs, now);
  const total = members.length;

  if (tagEl) {
    tagEl.classList.remove("hidden");
    const tagSig = `${state.partyCode}:${total}`;
    if (tagSig !== lastHudTagSig) {
      lastHudTagSig = tagSig;
      tagEl.innerHTML = `${pxIconHtml("party", 12)}${escHtml(state.partyCode)} ${total}/${PARTY_MAX_MEMBERS}`;
    }
  }
  if (badgeEl) {
    badgeEl.classList.remove("hidden");
    badgeEl.textContent = String(total);
  }
  btnEl?.classList.add("in-party");

  renderLeftHudRoster(state, members);

  const modal = $("modal-party");
  if (modal && !modal.classList.contains("hidden")) {
    renderPartyModal(state, activeWindowMs, now);
  }
}
