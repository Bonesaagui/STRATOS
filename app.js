const SUPABASE_URL = "https://phjyoddxpvykqsyeawrx.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_5a3IgIlLy_sLtMtK1eydZQ_1Xk9gCpr";
const DEPOSIT_WALLET = "0x67eabDDC044Ff4e7E1B7c4cc462922e79454bed7";
const SIMPLEX_CHAT_URL = "https://smp12.simplex.im/g#U212y5B5c7R4gndPrPZtE8Ktb1ZWnS2jxaQVIMKqT9U";
const SIGNAL_TZ = "Africa/Porto-Novo";
const REFERRAL_BONUS_RATES = { 1: 0.07, 2: 0.02, 3: 0.01 };

// Mode strict : lecture seule sur public.users (aucune écriture/RPC legacy tant qu'elles ne sont pas recréées)
const ENABLE_LEGACY_TABLES = false;

function hasValidSupabaseConfig() {
  return (
    SUPABASE_URL.startsWith("https://") &&
    !SUPABASE_URL.includes("VOTRE-PROJET") &&
    SUPABASE_ANON_KEY.length > 20
  );
}

const sb = hasValidSupabaseConfig()
  ? window.supabase.createClient(SUPABASE_URL.trim(), SUPABASE_ANON_KEY.trim())
  : null;

let authMode = "signup";
let currentUser = null;
let currentProfile = null;
let currentSignalCode = null;
let adminMembersCache = [];
let selectedMember = null;
let historyFilter = "all";
let allTransactionsCache = [];

// Verrous anti-double-clic
let isSubmittingDeposit = false;
let isSubmittingWithdraw = false;
const approvingDeposits = new Set();
const reviewingWithdrawals = new Set();

function toast(msg) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(window.__t);
  window.__t = setTimeout(() => el.classList.add("hidden"), 3400);
}

function formatStatusLabel(status) {
  switch ((status || "").toLowerCase()) {
    case "pending":
      return "En attente";
    case "approved":
      return "Approuvé";
    case "rejected":
      return "Refusé";
    default:
      return "En attente";
  }
}

function renderPendingDepositBanner(deposits = []) {
  const banner = document.getElementById("pending-deposit-banner");
  const text = document.getElementById("pending-deposit-text");
  if (!banner || !text) return;

  const pending = (deposits || []).filter(
    (d) => (d.status || "").toLowerCase() === "pending"
  );
  if (!pending.length) {
    banner.classList.add("hidden");
    return;
  }

  const totalPending = pending.reduce((sum, d) => sum + Number(d.amount || 0), 0);
  text.textContent = `${pending.length} dépôt(s) ($${totalPending.toFixed(2)} USDT) — Statut : ${formatStatusLabel("pending")}.`;
  banner.classList.remove("hidden");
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
  authMode = mode;
  document.getElementById("seg-signup")?.classList.toggle("active", mode === "signup");
  document.getElementById("seg-login")?.classList.toggle("active", mode === "login");
  document.getElementById("confirm-wrap")?.classList.toggle("hidden", mode !== "signup");
  document.getElementById("invite-wrap")?.classList.toggle("hidden", mode !== "signup");
  const submitBtn = document.getElementById("auth-submit");
  if (submitBtn) {
    submitBtn.textContent = mode === "signup" ? "S'inscrire" : "Se connecter";
  }
}

document.getElementById("auth-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!sb) {
    return toast("Configurez SUPABASE_URL et SUPABASE_ANON_KEY dans app.js.");
  }

  const email = document.getElementById("auth-email")?.value.trim() || "";
  const password = document.getElementById("auth-password")?.value || "";
  const submitBtn = document.getElementById("auth-submit");
  if (submitBtn) submitBtn.disabled = true;

  try {
    if (authMode === "signup") {
      const confirm = document.getElementById("auth-confirm")?.value || "";
      const inviteCode = extractReferralCode(document.getElementById("auth-invite")?.value || "");
      if (password !== confirm) return toast("Les mots de passe ne correspondent pas.");

      const meta = inviteCode ? { referred_by: inviteCode, referral_code_used: inviteCode } : {};
      const { error } = await sb.auth.signUp({
        email,
        password,
        options: { data: meta }
      });
      if (error) return toast(error.message);
      toast("Compte créé. Vérifiez votre boîte mail ou connectez-vous.");
    } else {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) return toast(error.message);
    }
  } catch (_err) {
    toast("Erreur réseau : vérifiez l'URL Supabase, la clé publique et la connexion.");
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
});

async function signOutUser() {
  if (sb) await sb.auth.signOut();
}

function openView(name) {
  document.querySelectorAll(".view").forEach(v => v.classList.remove("active"));
  document.getElementById(`view-${name}`)?.classList.add("active");
  document.querySelectorAll(".bnav").forEach(b => b.classList.toggle("active", b.dataset.view === name));
  if (name === "admin" && currentProfile?.role === "admin" && ENABLE_LEGACY_TABLES) {
    loadAdminQueues();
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
  if (!win.isOpen) return toast("La fenêtre du signal (19h00 - 20h30) est fermée.");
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

  const get = (type) => Number(parts.find(p => p.type === type)?.value || 0);
  return {
    hour: get("hour"),
    minute: get("minute"),
    second: get("second"),
    totalSec: get("hour") * 3600 + get("minute") * 60 + get("second")
  };
}

function getSignalWindowState() {
  const START_SEC = 19 * 3600;
  const END_SEC = 20 * 3600 + 30 * 60;
  const DAY_SEC = 24 * 3600;
  const { totalSec } = getSignalClockParts();

  if (totalSec >= START_SEC && totalSec <= END_SEC) {
    return { status: "open", isOpen: true, remainingSec: END_SEC - totalSec, label: "OUVERT (19h00 - 20h30)" };
  }

  const remainingSec = totalSec < START_SEC
    ? START_SEC - totalSec
    : (DAY_SEC - totalSec) + START_SEC;

  return {
    status: totalSec < START_SEC ? "before" : "closed",
    isOpen: false,
    remainingSec,
    label: totalSec < START_SEC ? "VERROUILLÉ (ouvre à 19h00)" : "FERMÉ (retour demain 19h00)"
  };
}

function formatDuration(sec) {
  const h = String(Math.floor(sec / 3600)).padStart(2, "0");
  const m = String(Math.floor((sec % 3600) / 60)).padStart(2, "0");
  const s = String(Math.floor(sec % 60)).padStart(2, "0");
  return `${h}:${m}:${s}`;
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
    if (metaEl) metaEl.textContent = `${win.label} • Fenêtre stricte 19h00 à 20h30 (WAT).`;
    if (redeemBtn) redeemBtn.disabled = true;
    if (redeemInput) redeemInput.disabled = true;
  } else {
    if (redeemBtn) redeemBtn.disabled = false;
    if (redeemInput) redeemInput.disabled = false;
    if (codeEl) codeEl.textContent = currentSignalCode || "EN ATTENTE";
  }
}

async function loadTeamNetwork(prof) {
  if (!currentUser) return;
  const code = (prof?.invite_code || prof?.referral_code || "").trim();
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

  setText("count-l1", 0);
  setText("count-l2", 0);
  setText("count-l3", 0);
  setText("count-total", 0);

  const listEl = document.getElementById("team-list");
  if (listEl) {
    listEl.innerHTML = `<div class="tx-row">Aucun filleul inscrit pour le moment.</div>`;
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

  const filtered = (allTransactionsCache || []).filter((t) => {
    const type = (t.type || "").toLowerCase();
    if (historyFilter === "deposits") return type.includes("deposit") || type.includes("recharge");
    if (historyFilter === "signals") return type.includes("signal") || type.includes("gain");
    if (historyFilter === "withdrawals") return type.includes("withdraw") || type.includes("retrait");
    return true;
  });

  txListEl.innerHTML = filtered.length
    ? filtered.map(t => `
      <div class="tx-row">
        <div><strong>${t.type}</strong><br><small style="color:var(--muted)">${new Date(t.created_at).toLocaleString("fr-FR")}</small></div>
        <div style="text-align:right"><strong>${Number(t.amount) >= 0 ? "+" : ""}$${Number(t.amount).toFixed(2)}</strong><br><small style="color:var(--cyan-bright)">${formatStatusLabel(t.status)}</small></div>
      </div>`).join("")
    : `<div class="tx-row">Aucune opération.</div>`;
}

async function refreshDashboard() {
  if (!sb || !currentUser) return;

  // Lecture stricte de la ligne du membre dans public.users (RLS SELECT uniquement)
  const { data: userRow, error: userErr } = await sb
    .from("users")
    .select("*")
    .eq("auth_user_id", currentUser.id)
    .maybeSingle();

  if (userErr) {
    toast("Lecture profil impossible : " + userErr.message);
  }

  currentProfile = userRow || {};

  if (currentProfile?.status === "suspended") {
    toast("Votre compte est suspendu. Contactez l'administrateur.");
  }

  const bal = Number(currentProfile?.balance || 0);
  const rate = getRate(bal);

  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };

  setText("user-email-label", currentProfile?.email || currentUser.email || "");
  setText("total-assets", `$${bal.toFixed(2)}`);
  setText("kpi-portfolio", `$${bal.toFixed(2)}`);
  setText("kpi-daily", `+$${(bal * rate).toFixed(2)}`);
  setText("kpi-withdrawals", "$0.00");
  document.getElementById("admin-menu-card")?.classList.toggle("hidden", currentProfile?.role !== "admin");

  await loadTeamNetwork(currentProfile);
  renderPendingDepositBanner([]);
  updateSignalWindowUI();

  allTransactionsCache = [];
  renderTransactionsList();
}

// Actions désactivées côté membre pour respecter le verrouillage total (contact admin)
document.getElementById("redeem-form")?.addEventListener("submit", (e) => {
  e.preventDefault();
  toast("Validation gérée par l'administrateur. Contactez le support.");
});

document.getElementById("deposit-form")?.addEventListener("submit", (e) => {
  e.preventDefault();
  toast("Dépôts gérés par l'administrateur. Contactez le support.");
});

document.getElementById("withdraw-form")?.addEventListener("submit", (e) => {
  e.preventDefault();
  toast("Retraits gérés par l'administrateur. Contactez le support.");
});

document.getElementById("gen-code-form")?.addEventListener("submit", (e) => {
  e.preventDefault();
  toast("Publication des signaux réservée à l'administration SQL.");
});

function openReferralBonusView() {
  openView("referral-bonus");
  const listEl = document.getElementById("ref-bonus-list");
  const totalEl = document.getElementById("ref-bonus-total");
  if (totalEl) totalEl.textContent = "$0.00";
  if (listEl) listEl.innerHTML = `<div class="tx-row">Aucun bonus enregistré pour le moment.</div>`;
}

// Fonctions admin conservées en garde-fou si ENABLE_LEGACY_TABLES est activé plus tard
async function loadAdminQueues() {}
async function loadAdminMembersOverview() {}
function renderAdminMembersOverview() {}
function openMemberDrawer() {}
function closeMemberDrawer() {}
async function saveMemberBalance() {}
async function toggleDrawerMemberStatus() {}
async function resetDrawerMemberPassword() {}
async function toggleMemberStatus() {}
async function promptResetPassword() {}
async function approveDeposit() {}
async function reviewWd() {}

setInterval(updateSignalWindowUI, 1000);
updateSignalWindowUI();

if (sb) {
  sb.auth.onAuthStateChange((_ev, session) => {
    currentUser = session?.user || null;
    document.getElementById("auth-view")?.classList.toggle("hidden", !!currentUser);
    document.getElementById("app-view")?.classList.toggle("hidden", !currentUser);
    if (currentUser) refreshDashboard();
  });
}
