const SUPABASE_URL = "https://pxmiemecxahdtyzbanji.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_vyOv_ee_OCKkXrUwQbwgLQ_o0ARlxr5";
const DEPOSIT_WALLET = "0x67eabDDC044Ff4e7E1B7c4cc462922e79454bed7";
const SIMPLEX_CHAT_URL = "https://smp12.simplex.im/g#U212y5B5c7R4gndPrPZtE8Ktb1ZWnS2jxaQVIMKqT9U";
const SIGNAL_TZ = "Africa/Porto-Novo";
const REFERRAL_BONUS_RATES = { 1: 0.07, 2: 0.02, 3: 0.01 };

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
    return toast("Configurez SUPABASE_URL (https://xxxx.supabase.co) et SUPABASE_ANON_KEY dans app.js.");
  }

  const email = document.getElementById("auth-email")?.value.trim() || "";
  const password = document.getElementById("auth-password")?.value || "";
  const submitBtn = document.getElementById("auth-submit");
  if (submitBtn) submitBtn.disabled = true;

  try {
    if (authMode === "signup") {
      const confirm = document.getElementById("auth-confirm")?.value || "";
      const inviteCode = extractReferralCode(document.getElementById("auth-invite")?.value || "");
      if (!inviteCode) return toast("Le code d'invitation est obligatoire.");
      if (password !== confirm) return toast("Les mots de passe ne correspondent pas.");

      const { data: validRef, error: refErr } = await sb.rpc("check_referral_code", {
        p_code: inviteCode
      });
      if (refErr || !validRef) {
        return toast("Code de parrainage invalide ou introuvable.");
      }

      const { error } = await sb.auth.signUp({
        email,
        password,
        options: { data: { referral_code_used: inviteCode } }
      });
      if (error) return toast(error.message);
      toast("Compte créé. Vérifiez votre boîte mail.");
    } else {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) return toast(error.message);
    }
  } catch (_err) {
    toast("Failed to fetch : vérifiez l'URL Supabase, la clé publique, le VPN et le réseau.");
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
  if (name === "admin" && currentProfile?.role === "admin") {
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

async function fetchTeamRows(userId) {
  const rpcPrimary = await sb.rpc("get_my_team", { target_user: userId });
  if (!rpcPrimary.error && Array.isArray(rpcPrimary.data)) return rpcPrimary.data;
  const rpcFallback = await sb.rpc("get_team_network");
  if (!rpcFallback.error && Array.isArray(rpcFallback.data)) return rpcFallback.data;
  return [];
}

async function loadTeamNetwork(prof) {
  if (!currentUser) return;
  const code = (prof?.referral_code || "").trim();
  const link = code
    ? `${window.location.origin}${window.location.pathname}?ref=${encodeURIComponent(code)}`
    : "Code personnel en cours d'attribution";

  const codeEl = document.getElementById("my-ref-code");
  const linkEl = document.getElementById("my-ref-link");
  if (codeEl) codeEl.textContent = code || "EN COURS";
  if (linkEl) linkEl.textContent = link;

  const rows = await fetchTeamRows(currentUser.id);
  const l1 = rows.filter(r => Number(r.level) === 1).length;
  const l2 = rows.filter(r => Number(r.level) === 2).length;
  const l3 = rows.filter(r => Number(r.level) === 3).length;

  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val);
  };

  setText("count-l1", l1);
  setText("count-l2", l2);
  setText("count-l3", l3);
  setText("count-total", rows.length);

  const listEl = document.getElementById("team-list");
  if (listEl) {
    listEl.innerHTML = rows.length
      ? rows.map(r => `
        <div class="tx-row">
          <div>
            <strong>${r.email || "Utilisateur"}</strong><br>
            <small style="color:var(--muted)">${r.referral_code || ""}${r.created_at ? " • " + new Date(r.created_at).toLocaleDateString("fr-FR") : ""}</small>
          </div>
          <span class="badge-live">Niveau ${r.level}</span>
        </div>`).join("")
      : `<div class="tx-row">Aucun filleul inscrit pour le moment.</div>`;
  }
}

async function refreshUserDepositsBanner() {
  if (!sb || !currentUser) return;
  const { data: myDeps } = await sb
    .from("deposits")
    .select("id, amount, status, created_at")
    .eq("user_id", currentUser.id)
    .order("created_at", { ascending: false })
    .limit(20);

  renderPendingDepositBanner(myDeps || []);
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

  const { data: prof, error: profErr } = await sb
    .from("profiles")
    .select("*")
    .eq("id", currentUser.id)
    .maybeSingle();

  if (profErr) toast("Erreur profil : " + profErr.message);

  let code = (prof?.referral_code || "").trim();
  if (!code) {
    const { data: ensured, error: ensureErr } = await sb.rpc("ensure_my_referral_code");
    if (!ensureErr && typeof ensured === "string") code = ensured.trim();
  }

  currentProfile = { ...(prof || {}), referral_code: code };

  if (currentProfile?.status === "suspended") {
    toast("Votre compte est suspendu. Contactez l'administrateur.");
  }

  const bal = Number(currentProfile?.balance || 0);
  const rate = getRate(bal);

  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };

  setText("user-email-label", currentUser.email || "");
  setText("total-assets", `$${bal.toFixed(2)}`);
  setText("kpi-portfolio", `$${bal.toFixed(2)}`);
  setText("kpi-daily", `+$${(bal * rate).toFixed(2)}`);
  document.getElementById("admin-menu-card")?.classList.toggle("hidden", currentProfile?.role !== "admin");

  await loadTeamNetwork(currentProfile);
  await refreshUserDepositsBanner();

  const today = new Date().toLocaleDateString("en-CA", { timeZone: SIGNAL_TZ });
  const { data: sig } = await sb
    .from("daily_signal_codes")
    .select("*")
    .eq("signal_date", today)
    .maybeSingle();

  const win = getSignalWindowState();
  if (sig && win.isOpen) {
    currentSignalCode = sig.code;
    setText("daily-signal-code", sig.code);
    setText("signal-meta", `Paire : ${sig.pair} • Ordre : ${sig.direction} (19h00 - 20h30)`);
  } else {
    currentSignalCode = null;
    updateSignalWindowUI();
  }

  const { data: txs } = await sb
    .from("transactions")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(50);

  allTransactionsCache = txs || [];
  renderTransactionsList();

  const { data: wds } = await sb.from("withdrawals").select("*").eq("status", "approved");
  const totalWd = (wds || []).reduce((acc, r) => acc + Number(r.amount || 0), 0);
  setText("kpi-withdrawals", `$${totalWd.toFixed(2)}`);

  if (currentProfile?.role === "admin") {
    await loadAdminQueues();
  }
}

async function loadAdminMembersOverview() {
  if (!sb) return;
  const box = document.getElementById("admin-members-list");
  if (!box) return;

  const { data, error } = await sb
    .from("v_admin_members_overview")
    .select("*")
    .order("member_no", { ascending: true });

  if (error) {
    box.innerHTML = `<div class="tx-row">Erreur vue membres : ${error.message}</div>`;
    return;
  }

  adminMembersCache = data || [];
  renderAdminMembersOverview();
}

function renderAdminMembersOverview() {
  const box = document.getElementById("admin-members-list");
  if (!box) return;

  const q = (document.getElementById("admin-member-search")?.value || "").trim().toLowerCase();
  const rows = (adminMembersCache || []).filter((m) => {
    if (!q) return true;
    return (
      String(m.member_no || "").includes(q) ||
      (m.email || "").toLowerCase().includes(q) ||
      (m.referral_code || "").toLowerCase().includes(q) ||
      (m.sponsor_email || "").toLowerCase().includes(q)
    );
  });

  box.innerHTML = rows.length
    ? rows.map((m) => `
      <div class="tx-row">
        <div>
          <strong>#${m.member_no ?? "?"} • ${m.email || "Membre"}</strong>
          <span class="badge-live">${m.status || "active"}</span><br>
          <small style="color:var(--muted)">
            Solde: $${Number(m.balance || 0).toFixed(2)} •
            Pending: ${m.pending_deposits_count || 0} ($${Number(m.pending_deposits_amount || 0).toFixed(2)}) •
            Signal: $${Number(m.signal_gains_amount || 0).toFixed(2)} •
            Bonus: $${Number(m.referral_bonus_received || 0).toFixed(2)}
          </small>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button class="btn-ghost" type="button" onclick="openMemberDrawer('${m.id}')">Gérer</button>
          <button class="btn-ghost" type="button" onclick="toggleMemberStatus('${m.id}', '${(m.status || "active") === "active" ? "suspended" : "active"}')">
            ${(m.status || "active") === "active" ? "Suspendre" : "Réactiver"}
          </button>
        </div>
      </div>`).join("")
    : `<div class="tx-row">Aucun membre trouvé.</div>`;
}

function openMemberDrawer(userId) {
  const m = (adminMembersCache || []).find(item => item.id === userId);
  if (!m) return;
  selectedMember = m;

  const drawer = document.getElementById("admin-member-drawer");
  if (!drawer) return;

  document.getElementById("drawer-member-title").textContent = `#${m.member_no ?? "?"} • ${m.email}`;
  document.getElementById("drawer-member-meta").textContent =
    `Parrain: ${m.sponsor_email || "Aucun"} • Code: ${m.referral_code || "—"} • Dépôts validés: $${Number(m.approved_deposits_amount || 0).toFixed(2)} • Retraits validés: $${Number(m.approved_withdrawals_amount || 0).toFixed(2)}`;
  document.getElementById("drawer-new-balance").value = Number(m.balance || 0).toFixed(2);
  document.getElementById("drawer-balance-reason").value = "";

  const statusBtn = document.getElementById("drawer-status-btn");
  if (statusBtn) {
    statusBtn.textContent = (m.status || "active") === "active" ? "Suspendre" : "Réactiver";
  }

  drawer.classList.remove("hidden");
}

function closeMemberDrawer() {
  selectedMember = null;
  document.getElementById("admin-member-drawer")?.classList.add("hidden");
}

async function saveMemberBalance() {
  if (!selectedMember) return;
  const val = parseFloat(document.getElementById("drawer-new-balance")?.value || "");
  const reason = (document.getElementById("drawer-balance-reason")?.value || "Ajustement admin").trim();
  if (Number.isNaN(val) || val < 0) return toast("Solde invalide.");

  const { error } = await sb.rpc("admin_adjust_balance", {
    p_user_id: selectedMember.id,
    p_new_balance: val,
    p_reason: reason
  });
  if (error) return toast(error.message);
  toast("Solde mis à jour et tracé.");
  await loadAdminMembersOverview();
  openMemberDrawer(selectedMember.id);
}

async function toggleDrawerMemberStatus() {
  if (!selectedMember) return;
  const nextStatus = (selectedMember.status || "active") === "active" ? "suspended" : "active";
  await toggleMemberStatus(selectedMember.id, nextStatus);
  openMemberDrawer(selectedMember.id);
}

async function resetDrawerMemberPassword() {
  if (!selectedMember) return;
  await promptResetPassword(selectedMember.id, selectedMember.email);
}

async function toggleMemberStatus(userId, nextStatus) {
  const { error } = await sb.rpc("admin_set_user_status", {
    p_user_id: userId,
    p_status: nextStatus
  });
  if (error) return toast(error.message);
  toast(`Membre passé en ${nextStatus}.`);
  await loadAdminMembersOverview();
}

async function promptResetPassword(userId, email) {
  const newPassword = window.prompt(`Nouveau mot de passe pour ${email} (min. 6 caractères) :`);
  if (!newPassword) return;
  const { data: { session } } = await sb.auth.getSession();
  const res = await fetch(`${SUPABASE_URL}/functions/v1/admin-reset-password`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session?.access_token || ""}`
    },
    body: JSON.stringify({ userId, newPassword })
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) return toast(json.error || "Échec réinitialisation MDP.");
  toast(`Mot de passe mis à jour pour ${email}.`);
}

async function loadAdminQueues() {
  const { data: deps } = await sb
    .from("deposits")
    .select("*")
    .eq("status", "pending")
    .order("created_at", { ascending: false });

  const depEl = document.getElementById("admin-dep-list");
  if (depEl) {
    depEl.innerHTML = (deps || []).map(d => `
      <div class="tx-row">
        <div><strong>$${Number(d.amount).toFixed(2)}</strong><br><small>${d.txid || "Sans TxID"} • ${formatStatusLabel(d.status)}</small></div>
        <button class="btn-ghost" type="button" onclick="approveDeposit('${d.id}')">Valider</button>
      </div>`).join("") || `<div class="tx-row">Aucun dépôt en attente.</div>`;
  }

  const { data: wds } = await sb
    .from("withdrawals")
    .select("*")
    .eq("status", "pending")
    .order("created_at", { ascending: false });

  const wdEl = document.getElementById("admin-wd-list");
  if (wdEl) {
    wdEl.innerHTML = (wds || []).map(w => `
      <div class="tx-row">
        <div><strong>$${Number(w.amount).toFixed(2)}</strong><br><small>${w.wallet_address} • ${formatStatusLabel(w.status)}</small></div>
        <div style="display:flex;gap:6px">
          <button class="btn-ghost" type="button" onclick="reviewWd('${w.id}','approved')">OK</button>
          <button class="btn-ghost" type="button" onclick="reviewWd('${w.id}','rejected')">Refuser</button>
        </div>
      </div>`).join("") || `<div class="tx-row">Aucun retrait en attente.</div>`;
  }

  await loadAdminMembersOverview();
}

document.getElementById("redeem-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!getSignalWindowState().isOpen) {
    return toast("Validation fermée : le signal est actif uniquement de 19h00 à 20h30.");
  }
  const code = document.getElementById("redeem-code-input")?.value.trim() || "";
  const { data, error } = await sb.rpc("redeem_daily_signal_code", { p_code: code });
  if (error) return toast(error.message);
  e.target.reset();
  toast(`Signal validé ! Gain crédité : +$${Number(data).toFixed(2)}`);
  refreshDashboard();
});

document.getElementById("deposit-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (isSubmittingDeposit) {
    return toast("Rechargement déjà en cours…");
  }

  const submitBtn = document.getElementById("dep-submit-btn") || e.target.querySelector("button[type='submit']");
  const amount = parseFloat(document.getElementById("dep-amount")?.value || "0");
  const txid = document.getElementById("dep-txid")?.value.trim() || null;
  const file = document.getElementById("dep-proof")?.files?.[0];
  if (!file) return toast("Ajoutez une preuve.");

  isSubmittingDeposit = true;
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = "Envoi en cours…";
  }

  try {
    const path = `${currentUser.id}/${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
    const up = await sb.storage.from("deposit-proofs").upload(path, file);
    if (up.error) return toast(up.error.message);

    const ins = await sb.from("deposits").insert({
      user_id: currentUser.id,
      amount,
      txid,
      proof_path: path,
      status: "pending"
    });
    if (ins.error) {
      return toast(
        ins.error.code === "23505"
          ? "Rechargement déjà en cours pour ce montant."
          : ins.error.message
      );
    }

    e.target.reset();
    toast("Preuve envoyée pour validation.");
    await refreshUserDepositsBanner();
    openView("home");
  } finally {
    isSubmittingDeposit = false;
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = "Envoyer la preuve";
    }
  }
});

document.getElementById("withdraw-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (isSubmittingWithdraw) return toast("Retrait déjà en cours…");

  const submitBtn = e.target.querySelector("button[type='submit']");
  const amount = parseFloat(document.getElementById("wd-amount")?.value || "0");
  const wallet = document.getElementById("wd-wallet")?.value.trim() || "";

  isSubmittingWithdraw = true;
  if (submitBtn) submitBtn.disabled = true;

  try {
    const { error } = await sb.rpc("request_withdrawal", { p_amount: amount, p_wallet: wallet });
    if (error) return toast(error.message);
    e.target.reset();
    toast("Retrait soumis à l'Admin.");
    openView("home");
    refreshDashboard();
  } finally {
    isSubmittingWithdraw = false;
    if (submitBtn) submitBtn.disabled = false;
  }
});

document.getElementById("gen-code-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const pair = document.getElementById("sig-pair")?.value.trim() || "";
  const direction = document.getElementById("sig-dir")?.value || "";
  const today = new Date().toLocaleDateString("en-CA", { timeZone: SIGNAL_TZ });
  const code = `STR-${Math.floor(1000 + Math.random() * 9000)}`;
  const { error } = await sb
    .from("daily_signal_codes")
    .upsert({ signal_date: today, code, pair, direction });
  if (error) return toast(error.message);
  toast(`Code du jour publié : ${code}`);
  refreshDashboard();
});

async function approveDeposit(id) {
  if (!id || approvingDeposits.has(id)) return toast("Validation déjà en cours…");
  approvingDeposits.add(id);
  try {
    const { error } = await sb.rpc("admin_approve_deposit", { p_deposit_id: id });
    if (error) return toast(error.message);
    toast("Dépôt crédité et bonus (1re recharge) traités.");
    await refreshDashboard();
  } finally {
    approvingDeposits.delete(id);
  }
}

async function reviewWd(id, decision) {
  const key = `${id}:${decision}`;
  if (!id || reviewingWithdrawals.has(key)) return toast("Traitement déjà en cours…");
  reviewingWithdrawals.add(key);
  try {
    const { error } = await sb.rpc("admin_review_withdrawal", { p_withdrawal_id: id, p_decision: decision });
    if (error) return toast(error.message);
    toast(decision === "approved" ? "Retrait approuvé." : "Retrait refusé et remboursé.");
    await refreshDashboard();
  } finally {
    reviewingWithdrawals.delete(key);
  }
}

function openReferralBonusView() {
  openView("referral-bonus");
  loadReferralBonusHistory();
}

async function loadReferralBonusHistory() {
  if (!sb || !currentUser) return;

  const { data, error } = await sb
    .from("referral_bonuses")
    .select("id, level, amount, source_email, created_at")
    .eq("beneficiary_id", currentUser.id)
    .order("created_at", { ascending: false })
    .limit(50);

  const listEl = document.getElementById("ref-bonus-list");
  const totalEl = document.getElementById("ref-bonus-total");

  if (error || !Array.isArray(data)) {
    if (totalEl) totalEl.textContent = "$0.00";
    if (listEl) listEl.innerHTML = `<div class="tx-row">Aucun bonus enregistré pour le moment.</div>`;
    return;
  }

  const total = data.reduce((sum, r) => sum + Number(r.amount || 0), 0);
  if (totalEl) totalEl.textContent = `$${total.toFixed(2)}`;

  if (listEl) {
    listEl.innerHTML = data.length
      ? data.map((r) => `
        <div class="tx-row">
          <div>
            <strong>${r.source_email || "Filleul"}</strong><br>
            <small style="color:var(--muted)">Niveau ${r.level} • ${new Date(r.created_at).toLocaleString("fr-FR")}</small>
          </div>
          <div style="text-align:right">
            <strong class="emerald">+$${Number(r.amount || 0).toFixed(2)}</strong>
          </div>
        </div>`).join("")
      : `<div class="tx-row">Aucun bonus de parrainage reçu pour le moment.</div>`;
  }
}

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
