const SUPABASE_URL = "https://gawuiwyzpjekojihurbb.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_XBjDssMtuIH63Hw84br1WQ_Dgp-gJ3S";
const DEPOSIT_WALLET = "0x67eabDDC044Ff4e7E1B7c4cc462922e79454bed7";
const SIMPLEX_CHAT_URL = "https://smp12.simplex.im/g#U212y5B5c7R4gndPrPZtE8Ktb1ZWnS2jxaQVIMKqT9U";
const SIGNAL_TZ = "Africa/Porto-Novo";
const SIGNAL_START_SEC = 19 * 3600;           // 19:00:00 WAT
const SIGNAL_END_SEC = 20 * 3600 + 30 * 60;   // 20:30:00 WAT
const DAY_SEC = 24 * 3600;
const REFERRAL_BONUS_RATES = { 1: 0.07, 2: 0.02, 3: 0.01 };

const SUPPORT_NOTICE_DURATION_MS = 10 * 1000;

function hasValidSupabaseConfig() {
  return (
    typeof SUPABASE_URL === "string" &&
    SUPABASE_URL.startsWith("https://") &&
    !SUPABASE_URL.includes("VOTRE-PROJET") &&
    typeof SUPABASE_ANON_KEY === "string" &&
    SUPABASE_ANON_KEY.length > 20
  );
}

const sb =
  hasValidSupabaseConfig() && window.supabase && typeof window.supabase.createClient === "function"
    ? window.supabase.createClient(SUPABASE_URL.trim(), SUPABASE_ANON_KEY.trim())
    : null;

let authMode = "signup";
let currentUser = null;
let currentProfile = null;
let currentSignalCode = null;
let historyFilter = "all";
let allTransactionsCache = [];
let serverDepositsCache = [];
let lockedWithdrawAddress = "";
let withdrawAddressCleared = false;
let isSubmittingDeposit = false;
let isRedeemingSignal = false;
let realtimeChannel = null;
let supportNoticeTimeout = null;

function toast(msg, durationMs = 3400) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(window.__t);
  window.__t = setTimeout(() => el.classList.add("hidden"), durationMs);
}

function formatStatusLabel(status) {
  switch ((status || "").toLowerCase()) {
    case "pending":
      return "En cours de traitement";
    case "approved":
      return "Dépôt approuvé";
    case "rejected":
    case "cancelled":
      return "Refusé";
    default:
      return "En cours de traitement";
  }
}

function parseHistoryRecords(rawHistory) {
  if (!rawHistory) return [];
  if (Array.isArray(rawHistory)) return rawHistory;
  if (typeof rawHistory === "string") {
    try {
      const parsed = JSON.parse(rawHistory);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }
  return [];
}

function parseNumericAmount(val) {
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  const cleaned = String(val || "").replace(/[^0-9.-]/g, "");
  const num = parseFloat(cleaned);
  return Number.isFinite(num) ? num : 0;
}

async function fetchServerDeposits() {
  if (!sb || !currentUser) return [];
  const { data, error } = await sb
    .from("deposits")
    .select("id, amount, txid, proof_name, status, balance_credited, created_at, approved_at")
    .order("created_at", { ascending: false });

  if (error) {
    console.log("Erreur lecture deposits :", error.message);
    return [];
  }
  serverDepositsCache = Array.isArray(data) ? data : [];
  return serverDepositsCache;
}

function renderPendingDepositBanner(deposits = []) {
  const banner = document.getElementById("pending-deposit-banner");
  const text = document.getElementById("pending-deposit-text");
  if (!banner || !text) return;

  const pending = (deposits || []).filter((d) => (d.status || "").toLowerCase() === "pending");
  if (!pending.length) {
    banner.classList.add("hidden");
    return;
  }

  const totalPending = pending.reduce((sum, d) => sum + Number(d.amount || 0), 0);
  text.textContent = `${pending.length} dépôt(s) ($${totalPending.toFixed(2)} USDT) — ${formatStatusLabel("pending")}.`;
  banner.classList.remove("hidden");
}

function dedupeTransactions(items = []) {
  const seen = new Set();
  return items.filter((item) => {
    const depId = item?.deposit_id ?? item?.id ?? "";
    const type = (item?.type || "").trim().toLowerCase();
    const amount = parseNumericAmount(item?.amount).toFixed(2);
    const key = depId ? `dep:${depId}` : `tx:${type}:${amount}:${item?.created_at || item?.date || ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function renderDepositHistorySection(deposits = []) {
  const listEl = document.getElementById("deposit-history-list");
  if (!listEl) return;

  if (!deposits.length) {
    listEl.innerHTML = `<div class="tx-row">Aucune recharge enregistrée.</div>`;
    return;
  }

  listEl.innerHTML = deposits
    .map((d) => {
      const isPending = (d.status || "").toLowerCase() === "pending";
      const statusText = isPending
        ? "Attente validation serveur (~1 min)"
        : d.balance_credited
          ? "Crédité sur le solde"
          : "Statut serveur";

      return `
        <div class="tx-row">
          <div>
            <strong>Dépôt $${Number(d.amount || 0).toFixed(2)}</strong><br>
            <small style="color:var(--muted)">${d.proof_name || "Preuve jointe"} • ${new Date(d.created_at).toLocaleString("fr-FR")}</small>
          </div>
          <div style="text-align:right">
            <strong style="color:${isPending ? "var(--muted)" : "var(--cyan-bright)"}">${formatStatusLabel(d.status)}</strong><br>
            <small style="color:var(--muted)">${statusText}</small>
          </div>
        </div>
      `;
    })
    .join("");
}

function getRate(balance) {
  if (balance >= 1000) return 0.04;
  if (balance >= 200) return 0.0315;
  if (balance >= 70) return 0.021;
  if (balance >= 20) return 0.016;
  return 0;
}

function extractReferralCode(raw) {
  const value = (raw || "").trim();
  if (!value) return "";
  try {
    const url = new URL(value);
    const refParam = url.searchParams.get("ref");
    if (refParam) return refParam.trim().toUpperCase();
  } catch (_) {}
  return value.toUpperCase();
}

const urlRef = new URLSearchParams(window.location.search).get("ref");
if (urlRef) {
  const inv = document.getElementById("auth-invite");
  if (inv) inv.value = urlRef.trim().toUpperCase();
}

function setAuthMode(mode) {
  authMode = mode === "login" ? "login" : "signup";
  const isSignup = authMode === "signup";

  document.getElementById("seg-signup")?.classList.toggle("active", isSignup);
  document.getElementById("seg-login")?.classList.toggle("active", !isSignup);

  const confirmWrap = document.getElementById("confirm-wrap");
  const inviteWrap = document.getElementById("invite-wrap");
  const confirmInput = document.getElementById("auth-confirm");

  confirmWrap?.classList.toggle("hidden", !isSignup);
  inviteWrap?.classList.toggle("hidden", !isSignup);
  if (confirmInput) {
    confirmInput.required = isSignup;
    if (!isSignup) confirmInput.value = "";
  }

  const submitBtn = document.getElementById("auth-submit");
  if (submitBtn) {
    submitBtn.textContent = isSignup ? "S'inscrire" : "Se connecter";
  }
}

document.addEventListener("DOMContentLoaded", () => {
  setAuthMode(authMode);
});

document.getElementById("auth-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!sb) {
    return toast("Supabase non initialisé : vérifiez la config et le SDK.");
  }

  const email = (document.getElementById("auth-email")?.value || "").trim().toLowerCase();
  const password = document.getElementById("auth-password")?.value || "";
  const submitBtn = document.getElementById("auth-submit");
  if (submitBtn) submitBtn.disabled = true;

  try {
    if (authMode === "signup") {
      const confirm = document.getElementById("auth-confirm")?.value || "";
      const inviteCode = extractReferralCode(document.getElementById("auth-invite")?.value || "");
      if (!email || !password) return toast("Renseignez email et mot de passe.");
      if (password !== confirm) return toast("Les mots de passe ne correspondent pas.");

      const meta = inviteCode ? { referred_by: inviteCode, referral_code_used: inviteCode } : {};
      const { data, error } = await sb.auth.signUp({
        email,
        password,
        options: {
          data: meta,
          emailRedirectTo: window.location.origin
        }
      });
      if (error) return toast("Inscription : " + error.message, 5000);
      if (data?.session) {
        toast("Compte créé et connecté.");
      } else {
        toast("Compte créé. Si aucun mail n'arrive, désactivez 'Confirm email' dans Supabase Auth.", 6000);
      }
    } else {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) {
        const msg = /email not confirmed/i.test(error.message)
          ? "Email non confirmé : désactivez 'Confirm email' dans Supabase Auth."
          : "Connexion : " + error.message;
        return toast(msg, 6000);
      }
      toast("Connexion réussie.");
    }
  } catch (_err) {
    toast("Erreur réseau : vérifiez l'URL Supabase, la clé publique et la connexion.", 5000);
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
});

async function signOutUser() {
  lockedWithdrawAddress = "";
  withdrawAddressCleared = false;
  currentSignalCode = null;
  if (realtimeChannel && sb) {
    sb.removeChannel(realtimeChannel);
    realtimeChannel = null;
  }
  if (sb) await sb.auth.signOut();
}

function openView(name) {
  document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
  document.getElementById(`view-${name}`)?.classList.add("active");
  document.querySelectorAll(".bnav").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  refreshDepositUI();
  updateWithdrawWindowUI();
  updateSignalWindowUI();
  if (name === "signal") {
    syncDailySignalCode("19h");
    fetchActiveSignalCode();
  } else if (name === "team") {
    loadTeamNetwork(currentProfile);
  }
}

function openSimpleXCommunity() {
  window.open(SIMPLEX_CHAT_URL, "_blank", "noopener,noreferrer");
}

function copyWallet() {
  navigator.clipboard.writeText(DEPOSIT_WALLET).then(() => toast("Adresse BEP-20 copiée."));
}

function copySignalCode() {
  const win = getSignalWindowState();
  if (!win.isOpen) return toast(`La fenêtre du signal (${win.label}) est fermée.`);
  if (!currentSignalCode) return toast("Aucun code actif pour le moment.");
  navigator.clipboard.writeText(currentSignalCode).then(() => toast("Code du signal copié."));
}

function copyRefCode() {
  const code = (document.getElementById("my-ref-code")?.textContent || "").trim();
  if (!code || code === "EN COURS") return toast("Code personnel non disponible.");
  navigator.clipboard.writeText(code).then(() => toast("Code parrain copié."));
}

function copyRefLink() {
  const link = (document.getElementById("my-ref-link")?.textContent || "").trim();
  if (!link || link.startsWith("Code personnel")) return toast("Lien non disponible.");
  navigator.clipboard.writeText(link).then(() => toast("Lien d'invitation copié."));
}

function getSignalClockParts() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: SIGNAL_TZ,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  }).formatToParts(new Date());

  const get = (type) => Number(parts.find((p) => p.type === type)?.value || 0);
  const hour = get("hour");
  const minute = get("minute");
  const second = get("second");
  return { hour, minute, second, totalSec: hour * 3600 + minute * 60 + second };
}

function formatWindowLabel(startSec, endSec) {
  const fmt = (sec) => {
    const h = String(Math.floor(sec / 3600)).padStart(2, "0");
    const m = String(Math.floor((sec % 3600) / 60)).padStart(2, "0");
    return `${h}h${m}`;
  };
  return `${fmt(startSec)} - ${fmt(endSec)}`;
}

function getSignalWindowState() {
  const { totalSec } = getSignalClockParts();
  const isOpen = totalSec >= SIGNAL_START_SEC && totalSec < SIGNAL_END_SEC;

  let targetSec;
  let mode;
  if (totalSec < SIGNAL_START_SEC) {
    targetSec = SIGNAL_START_SEC;
    mode = "BEFORE_OPEN";
  } else if (isOpen) {
    targetSec = SIGNAL_END_SEC;
    mode = "OPEN";
  } else {
    targetSec = SIGNAL_START_SEC + DAY_SEC;
    mode = "EXPIRED_NEXT_DAY";
  }

  const secondsRemaining = Math.max(0, targetSec - totalSec);

  return {
    isOpen,
    mode,
    totalSec,
    secondsRemaining,
    remainingSec: secondsRemaining,
    label: formatWindowLabel(SIGNAL_START_SEC, SIGNAL_END_SEC)
  };
}

function getWithdrawWindowState() {
  const START_SEC = 11 * 3600;
  const END_SEC = 16 * 3600;
  const { totalSec } = getSignalClockParts();

  if (totalSec >= START_SEC && totalSec <= END_SEC) {
    return {
      status: "open",
      isOpen: true,
      remainingSec: END_SEC - totalSec,
      label: "OUVERT (11h00 - 16h00)"
    };
  }

  const remainingSec = totalSec < START_SEC ? START_SEC - totalSec : DAY_SEC - totalSec + START_SEC;
  return {
    status: totalSec < START_SEC ? "before" : "closed",
    isOpen: false,
    remainingSec,
    label: totalSec < START_SEC ? "FERMÉ (ouvre à 11h00)" : "FERMÉ (retraits demain 11h00)"
  };
}

function formatDuration(sec) {
  const h = String(Math.floor(sec / 3600)).padStart(2, "0");
  const m = String(Math.floor((sec % 3600) / 60)).padStart(2, "0");
  const s = String(Math.floor(sec % 60)).padStart(2, "0");
  return `${h}:${m}:${s}`;
}

let isFetchingSignalCode = false;
let lastSignalFetchAt = 0;

async function syncDailySignalCode(slot = "19h") {
  if (!sb?.rpc) return;
  const now = Date.now();
  if (isFetchingSignalCode || now - lastSignalFetchAt < 10000) return;

  isFetchingSignalCode = true;
  lastSignalFetchAt = now;
  try {
    const { data, error } = await sb.rpc("get_daily_signal_code", { p_slot: slot });
    if (error) {
      console.log("Erreur get_daily_signal_code :", error.message);
      return;
    }
    const payload = Array.isArray(data) ? data[0] : data;
    if (payload?.is_open && payload?.code) {
      currentSignalCode = String(payload.code).trim();
      const codeEl = document.getElementById("daily-signal-code");
      if (codeEl) codeEl.textContent = currentSignalCode;
    }
  } finally {
    isFetchingSignalCode = false;
  }
}

function updateSignalWindowUI() {
  const win = getSignalWindowState();
  const cdEl = document.getElementById("signal-countdown");
  const codeEl = document.getElementById("daily-signal-code");
  const metaEl = document.getElementById("signal-meta");
  const redeemBtn = document.querySelector("#redeem-form button[type='submit']");
  const redeemInput = document.getElementById("redeem-code-input");

  if (cdEl) cdEl.textContent = formatDuration(win.remainingSec);

  if (!win.isOpen) {
    if (codeEl) codeEl.textContent = "FERMÉ";
    if (metaEl) metaEl.textContent = `${win.label} • Fenêtre stricte ${win.label} (WAT).`;
    if (redeemBtn) redeemBtn.disabled = true;
    if (redeemInput) redeemInput.disabled = true;
  } else {
    if (redeemBtn) redeemBtn.disabled = false;
    if (redeemInput) redeemInput.disabled = false;
    if (codeEl) codeEl.textContent = currentSignalCode || "EN ATTENTE";
    if (!currentSignalCode) syncDailySignalCode("19h");
  }
}

function updateWithdrawWindowUI() {
  const win = getWithdrawWindowState();
  const cdEl = document.getElementById("withdraw-countdown");
  const metaEl = document.getElementById("withdraw-meta");
  const submitBtn = document.querySelector("#withdraw-form button[type='submit']");
  const amountInput = document.getElementById("wd-amount");
  const walletInput = document.getElementById("wd-wallet");

  if (cdEl) cdEl.textContent = formatDuration(win.remainingSec);
  if (metaEl) metaEl.textContent = `${win.label} • Fenêtre stricte 11h00 à 16h00 (WAT).`;

  if (submitBtn) submitBtn.disabled = !win.isOpen;
  if (amountInput) amountInput.disabled = !win.isOpen;
  if (walletInput) walletInput.disabled = !win.isOpen;
}

async function loadTeamNetwork(prof) {
  if (!currentUser) return;
  const code = String(prof?.invite_code || "").trim().toUpperCase();
  const link = code
    ? `${window.location.origin}${window.location.pathname}?ref=${encodeURIComponent(code)}`
    : "Code personnel en cours d'attribution";

  const codeEl = document.getElementById("my-ref-code");
  const linkEl = document.getElementById("my-ref-link");
  if (codeEl) codeEl.textContent = code || "EN COURS";
  if (linkEl) linkEl.textContent = link;

  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val);
  };

  const listEl = document.getElementById("team-list");
  if (!sb) {
    setText("count-l1", 0);
    setText("count-l2", 0);
    setText("count-l3", 0);
    setText("count-total", 0);
    if (listEl) listEl.innerHTML = `<div class="tx-row">Aucun filleul inscrit pour le moment.</div>`;
    return;
  }

  let members = [];
  let rpcOk = false;

  try {
    const { data: rpcRows, error: rpcErr } = await sb.rpc("get_my_team_network");
    if (!rpcErr && Array.isArray(rpcRows)) {
      rpcOk = true;
      members = rpcRows.map((r) => ({
        email: r.email || "Membre",
        level: Number(r.level || 1),
        created_at: r.created_at
      }));
    }
  } catch (_) {}

  if (!rpcOk && code) {
    try {
      const { data: l1Rows } = await sb
        .from("users")
        .select("email, invite_code, created_at")
        .ilike("referred_by", code);

      const l1Users = Array.isArray(l1Rows) ? l1Rows : [];
      l1Users.forEach((u) => {
        members.push({ email: u.email || "Membre", level: 1, created_at: u.created_at });
      });

      const l1Codes = l1Users
        .map((u) => String(u.invite_code || "").trim().toUpperCase())
        .filter(Boolean);

      let l2Users = [];
      if (l1Codes.length > 0) {
        const { data: l2Rows } = await sb
          .from("users")
          .select("email, invite_code, created_at")
          .in("referred_by", l1Codes);
        l2Users = Array.isArray(l2Rows) ? l2Rows : [];
        l2Users.forEach((u) => {
          members.push({ email: u.email || "Membre", level: 2, created_at: u.created_at });
        });
      }

      const l2Codes = l2Users
        .map((u) => String(u.invite_code || "").trim().toUpperCase())
        .filter(Boolean);

      if (l2Codes.length > 0) {
        const { data: l3Rows } = await sb
          .from("users")
          .select("email, invite_code, created_at")
          .in("referred_by", l2Codes);
        (Array.isArray(l3Rows) ? l3Rows : []).forEach((u) => {
          members.push({ email: u.email || "Membre", level: 3, created_at: u.created_at });
        });
      }
    } catch (err) {
      console.log("Erreur chargement équipe Stratos :", err);
    }
  }

  const l1Count = members.filter((m) => m.level === 1).length;
  const l2Count = members.filter((m) => m.level === 2).length;
  const l3Count = members.filter((m) => m.level === 3).length;

  setText("count-l1", l1Count);
  setText("count-l2", l2Count);
  setText("count-l3", l3Count);
  setText("count-total", l1Count + l2Count + l3Count);

  if (listEl) {
    listEl.innerHTML = members.length
      ? members
          .map((m) => {
            const dt = m.created_at ? new Date(m.created_at).toLocaleDateString("fr-FR") : "-";
            const ratePct = Math.round((REFERRAL_BONUS_RATES[m.level] || 0) * 100);
            return `
              <div class="tx-row">
                <div><strong>${m.email}</strong><br><small style="color:var(--muted)">Niveau ${m.level} (${ratePct}%)</small></div>
                <div style="text-align:right"><small style="color:var(--muted)">${dt}</small></div>
              </div>`;
          })
          .join("")
      : `<div class="tx-row">Aucun filleul inscrit pour le moment.</div>`;
  }
}

function setHistoryFilter(filter) {
  historyFilter = filter || "all";
  document.querySelectorAll("[data-tx-filter]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.txFilter === historyFilter);
  });
  renderTransactionsList();
}

function renderTransactionsList() {
  const txListEl = document.getElementById("tx-list");
  if (!txListEl) return;

  const filtered = dedupeTransactions(allTransactionsCache || []).filter((t) => {
    const type = (t.type || "").toLowerCase();
    if (historyFilter === "deposits") return type.includes("deposit") || type.includes("recharge") || type.includes("dépôt");
    if (historyFilter === "signals") return type.includes("signal") || type.includes("gain");
    if (historyFilter === "withdrawals") return type.includes("withdraw") || type.includes("retrait");
    return true;
  });

  txListEl.innerHTML = filtered.length
    ? filtered
        .map((t) => {
          const dt = t.created_at || t.date ? new Date(t.created_at || t.date).toLocaleString("fr-FR") : "-";
          const amt = parseNumericAmount(t.amount);
          return `
            <div class="tx-row">
              <div><strong>${t.type || "Opération"}</strong><br><small style="color:var(--muted)">${dt}</small></div>
              <div style="text-align:right"><strong>${amt >= 0 ? "+" : ""}$${amt.toFixed(2)}</strong><br><small style="color:var(--cyan-bright)">${formatStatusLabel(t.status)}</small></div>
            </div>`;
        })
        .join("")
    : `<div class="tx-row">Aucune opération.</div>`;
}

function refreshDepositUI(deposits = serverDepositsCache) {
  const items = Array.isArray(deposits) ? deposits : [];
  const hasPending = items.some((d) => (d.status || "").toLowerCase() === "pending");

  renderPendingDepositBanner(items);
  renderDepositHistorySection(items);

  const form = document.getElementById("deposit-form");
  if (form && !hasPending && !isSubmittingDeposit) {
    form.classList.remove("hidden");
  }

  const dbBalance = Number(currentProfile?.balance || 0);
  const dbDailyGains = Number(currentProfile?.daily_gains || 0);

  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };

  const dbTotalAssets = dbBalance + dbDailyGains;
  setText("total-assets", `$${dbTotalAssets.toFixed(2)}`);
  setText("kpi-portfolio", `$${dbBalance.toFixed(2)}`);
  setText("kpi-daily", `+$${dbDailyGains.toFixed(2)}`);

  const profileHistory = parseHistoryRecords(currentProfile?.history_records);
  const depositRows = items.map((d) => ({
    deposit_id: d.id,
    type: d.status === "approved" ? "Dépôt approuvé" : "Recharge (en cours de traitement)",
    amount: Number(d.amount || 0),
    created_at: d.created_at,
    status: d.status
  }));

  allTransactionsCache = [...depositRows, ...profileHistory];
  renderTransactionsList();
}

function subscribeStratosRealtime() {
  if (!sb || !currentUser || realtimeChannel) return;

  realtimeChannel = sb
    .channel(`stratos_sync_${currentUser.id}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "deposits" }, async () => {
      const deposits = await fetchServerDeposits();
      refreshDepositUI(deposits);
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "users" }, async () => {
      await refreshDashboard();
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "daily_signals" }, async () => {
      await syncDailySignalCode("19h");
      await fetchActiveSignalCode();
    })
    .subscribe();
}

async function fetchActiveSignalCode() {
  if (!sb || !currentUser) return;
  const todayWat = new Intl.DateTimeFormat("en-CA", {
    timeZone: SIGNAL_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());

  const { data, error } = await sb
    .from("daily_signals")
    .select("code")
    .eq("signal_date", todayWat)
    .maybeSingle();

  if (error) {
    console.log("Erreur lecture daily_signals :", error.message);
    return;
  }
  if (data?.code) {
    currentSignalCode = String(data.code).trim();
  }
  updateSignalWindowUI();
}

async function refreshDashboard() {
  if (!sb || !currentUser) return;

  try {
    const { data: userRow, error: userErr } = await sb
      .from("users")
      .select("*")
      .eq("auth_user_id", currentUser.id)
      .maybeSingle();

    if (userErr) {
      toast("Lecture profil impossible : " + userErr.message);
    }

    currentProfile = userRow || {};

    lockedWithdrawAddress = currentProfile.withdraw_address
      ? String(currentProfile.withdraw_address).trim()
      : "";
    withdrawAddressCleared = !lockedWithdrawAddress;

    const wdInput = document.getElementById("wd-wallet");
    if (wdInput) wdInput.value = lockedWithdrawAddress;

    if (currentProfile?.status === "suspended") {
      toast("Votre compte est suspendu. Contactez l'administrateur.");
    }

    const setText = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };

    setText("user-email-label", currentProfile?.email || currentUser.email || "");
    setText("kpi-withdrawals", "$0.00");
    document.getElementById("admin-menu-card")?.classList.toggle("hidden", currentProfile?.role !== "admin");

    await loadTeamNetwork(currentProfile);
    await syncDailySignalCode("19h");
    await fetchActiveSignalCode();
    updateWithdrawWindowUI();
    const deposits = await fetchServerDeposits();
    refreshDepositUI(deposits);
  } catch (err) {
    console.log("Erreur refreshDashboard :", err);
  }
}

function showTemporarySupportNotice(form) {
  let notice = document.getElementById("deposit-submitted-notice");
  if (!notice) {
    notice = document.createElement("div");
    notice.id = "deposit-submitted-notice";
    notice.className = "tx-row";
    notice.style.marginBottom = "10px";
    form.parentElement?.insertBefore(notice, form);
  }
  notice.innerHTML = `<div><strong>En cas de problème, contactez le service client.</strong></div>`;
  notice.classList.remove("hidden");

  clearTimeout(supportNoticeTimeout);
  supportNoticeTimeout = setTimeout(() => {
    notice?.classList.add("hidden");
  }, SUPPORT_NOTICE_DURATION_MS);
}

document.getElementById("deposit-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!sb || !currentUser) return toast("Connectez-vous d'abord.");
  if (isSubmittingDeposit) return toast("Envoi déjà en cours…");

  const amount = parseFloat(document.getElementById("dep-amount")?.value || "0");
  const txid = (document.getElementById("dep-txid")?.value || "").trim();
  const file = document.getElementById("dep-proof")?.files?.[0];

  if (!amount || amount < 20 || amount > 1000) return toast("Montant autorisé : 20 $ à 1 000 $.");
  if (!file) return toast("Ajoutez une preuve.");

  isSubmittingDeposit = true;
  const form = e.target;
  const submitBtn = document.getElementById("dep-submit-btn") || form.querySelector("button[type='submit']");
  if (submitBtn) submitBtn.disabled = true;

  try {
    const { data: depositId, error } = await sb.rpc("create_pending_deposit", {
      p_amount: amount,
      p_txid: txid,
      p_proof_name: file.name
    });

    if (error) return toast("Erreur dépôt : " + error.message);

    form.reset();
    form.classList.add("hidden");

    showTemporarySupportNotice(form);
    toast(`Recharge #${depositId} envoyée. Approbation auto sous ~1 min.`, SUPPORT_NOTICE_DURATION_MS);

    const deposits = await fetchServerDeposits();
    refreshDepositUI(deposits);
  } catch (_err) {
    toast("Erreur réseau lors de l'envoi du dépôt.");
  } finally {
    isSubmittingDeposit = false;
    if (submitBtn) submitBtn.disabled = false;
  }
});

document.getElementById("redeem-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!sb || !currentUser) return toast("Connectez-vous d'abord.");
  if (isRedeemingSignal) return toast("Validation déjà en cours…");

  const win = getSignalWindowState();
  if (!win.isOpen) return toast(`La fenêtre du signal (${win.label}) est fermée.`);

  const inputEl = document.getElementById("redeem-code-input");
  const code = (inputEl?.value || "").trim().toUpperCase();
  if (!code) return toast("Saisissez le code du signal.");

  const submitBtn = e.target.querySelector("button[type='submit']");
  isRedeemingSignal = true;
  if (submitBtn) submitBtn.disabled = true;

  try {
    const balance = Number(currentProfile?.balance || 0);
    const rate = getRate(balance);
    const { data, error } = await sb.rpc("claim_daily_signal", {
      p_user_id: currentProfile?.id || currentUser.id,
      p_slot: "19h",
      p_code: code,
      p_rate: rate
    });

    if (error) {
      return toast("Validation : " + error.message, 5000);
    }

    const res = Array.isArray(data) ? data[0] : data;
    if (res && res.ok === false) {
      return toast(res.message || "Code invalide ou déjà réclamé.", 5000);
    }

    if (inputEl) inputEl.value = "";
    const gain = Number(res?.gain ?? res?.credited ?? 0);
    toast(gain > 0 ? `Signal validé (+$${gain.toFixed(2)} sur gains journaliers).` : "Signal validé.");
    await refreshDashboard();
  } catch (_err) {
    toast("Erreur réseau lors de la validation du signal.");
  } finally {
    isRedeemingSignal = false;
    if (submitBtn) submitBtn.disabled = !getSignalWindowState().isOpen;
  }
});

document.getElementById("withdraw-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!sb || !currentUser || !currentProfile) return toast("Connectez-vous d'abord.");

  const win = getWithdrawWindowState();
  if (!win.isOpen) return toast(`Retraits fermés : ${win.label.toLowerCase()}.`);

  const amount = parseFloat(document.getElementById("wd-amount")?.value || "0");
  const wallet = (document.getElementById("wd-wallet")?.value || "").trim();
  const availableGains = Number(currentProfile?.daily_gains || 0);

  if (!Number.isFinite(amount) || amount < 0.5) {
    return toast("Montant minimum de retrait : 0,5 USDT.");
  }
  if (amount > availableGains) {
    return toast(`Solde Gain journalier insuffisant (disponible : $${availableGains.toFixed(2)}).`);
  }
  if (!wallet || !wallet.startsWith("0x") || wallet.length < 20) {
    return toast("Veuillez saisir une adresse BEP-20 valide (0x...).");
  }

  const submitBtn = e.target.querySelector("button[type='submit']");
  if (submitBtn) submitBtn.disabled = true;

  try {
    const newGains = Math.max(0, Number((availableGains - amount).toFixed(4)));
    const prevHistory = parseHistoryRecords(currentProfile?.history_records);
    const wdEntry = {
      type: "Retrait USDT (BEP-20)",
      amount: -amount,
      wallet,
      created_at: new Date().toISOString(),
      status: "pending"
    };

    const { error } = await sb
      .from("users")
      .update({
        daily_gains: newGains,
        withdraw_address: wallet,
        history_records: [...prevHistory, wdEntry]
      })
      .eq("id", currentProfile.id);

    if (error) return toast("Erreur retrait : " + error.message);

    e.target.reset();
    toast(`Demande de retrait de $${amount.toFixed(2)} enregistrée (en attente d'approbation).`);
    await refreshDashboard();
  } catch (_err) {
    toast("Erreur réseau lors de la demande de retrait.");
  } finally {
    if (submitBtn) submitBtn.disabled = !getWithdrawWindowState().isOpen;
  }
});

document.getElementById("gen-code-form")?.addEventListener("submit", (e) => {
  e.preventDefault();
  toast("Publication des signaux réservée à l'administration SQL.");
});

function openReferralBonusView() {
  openView("referral-bonus");
  const listEl = document.getElementById("ref-bonus-list");
  const totalEl = document.getElementById("ref-bonus-total");

  const history = parseHistoryRecords(currentProfile?.history_records);
  const bonuses = history.filter((item) => {
    const typeText = String(item?.type || "").toLowerCase();
    return typeText.includes("bonus") || typeText.includes("parrain") || typeText.includes("referral");
  });

  const totalBonus = bonuses.reduce((sum, item) => sum + Math.abs(parseNumericAmount(item?.amount)), 0);

  if (totalEl) totalEl.textContent = `$${totalBonus.toFixed(2)}`;
  if (listEl) {
    listEl.innerHTML = bonuses.length
      ? bonuses
          .map((b) => {
            const amt = Math.abs(parseNumericAmount(b?.amount));
            const dt = b?.date || b?.created_at || "-";
            return `
              <div class="tx-row">
                <div><strong>${b?.type || "Bonus parrainage"}</strong><br><small style="color:var(--muted)">${dt}</small></div>
                <div style="text-align:right"><strong>+$${amt.toFixed(2)}</strong></div>
              </div>`;
          })
          .join("")
      : `<div class="tx-row">Aucun bonus enregistré pour le moment.</div>`;
  }
}

setInterval(() => {
  updateSignalWindowUI();
  updateWithdrawWindowUI();
}, 1000);
updateSignalWindowUI();
updateWithdrawWindowUI();

function applyAuthSession(session) {
  currentUser = session?.user || null;
  document.getElementById("auth-view")?.classList.toggle("hidden", !!currentUser);
  document.getElementById("app-view")?.classList.toggle("hidden", !currentUser);
  if (currentUser) {
    refreshDashboard();
    subscribeStratosRealtime();
  } else if (realtimeChannel && sb) {
    sb.removeChannel(realtimeChannel);
    realtimeChannel = null;
  }
}

if (sb) {
  sb.auth.getSession().then(({ data }) => applyAuthSession(data?.session || null));
  sb.auth.onAuthStateChange((_ev, session) => applyAuthSession(session));
}
