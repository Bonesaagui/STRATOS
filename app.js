const SUPABASE_URL = "https://VOTRE-PROJET.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_vyOv_ee_OCKkXrUwQbwgLQ_o0ARlxr5";
const DEPOSIT_WALLET = "0x67eabDDC044Ff4e7E1B7c4cc462922e79454bed7";

function hasValidSupabaseConfig() {
  return (
    SUPABASE_URL.startsWith("https://") &&
    !SUPABASE_URL.includes("VOTRE-PROJET") &&
    SUPABASE_ANON_KEY.startsWith("sb_publishable_") &&
    SUPABASE_ANON_KEY.length > 25
  );
}

const sb = hasValidSupabaseConfig()
  ? window.supabase.createClient(SUPABASE_URL.trim(), SUPABASE_ANON_KEY.trim())
  : null;

let authMode = "signup";
let currentUser = null;
let currentSignalCode = null;

function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(window.__t);
  window.__t = setTimeout(() => el.classList.add("hidden"), 3400);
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
  if (inv) inv.value = urlRef.toUpperCase();
}

function setAuthMode(mode) {
  authMode = mode;
  document.getElementById("seg-signup").classList.toggle("active", mode === "signup");
  document.getElementById("seg-login").classList.toggle("active", mode === "login");
  document.getElementById("confirm-wrap").classList.toggle("hidden", mode !== "signup");
  document.getElementById("invite-wrap").classList.toggle("hidden", mode !== "signup");
  document.getElementById("auth-submit").textContent = mode === "signup" ? "S'inscrire" : "Se connecter";
}

document.getElementById("auth-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!sb) {
    return toast("Configurez SUPABASE_URL (https://xxxx.supabase.co) et SUPABASE_ANON_KEY dans app.js.");
  }

  const email = document.getElementById("auth-email").value.trim();
  const password = document.getElementById("auth-password").value;

  try {
    if (authMode === "signup") {
      const confirm = document.getElementById("auth-confirm").value;
      const inviteCode = extractReferralCode(document.getElementById("auth-invite").value);
      if (!inviteCode) return toast("Le code d'invitation est obligatoire.");
      if (password !== confirm) return toast("Les mots de passe ne correspondent pas.");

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
  }
});

async function signOutUser() {
  if (sb) await sb.auth.signOut();
}

function openView(name) {
  document.querySelectorAll(".view").forEach(v => v.classList.remove("active"));
  document.getElementById(`view-${name}`)?.classList.add("active");
  document.querySelectorAll(".bnav").forEach(b => b.classList.toggle("active", b.dataset.view === name));
}

function copyWallet() {
  navigator.clipboard.writeText(DEPOSIT_WALLET).then(() => toast("Adresse BEP-20 copiée."));
}

function copySignalCode() {
  if (!currentSignalCode) return toast("Aucun code actif pour le moment.");
  navigator.clipboard.writeText(currentSignalCode).then(() => toast("Code du signal copié."));
}

function copyRefCode() {
  const code = document.getElementById("my-ref-code").textContent;
  navigator.clipboard.writeText(code).then(() => toast("Code parrain copié."));
}

function copyRefLink() {
  const link = document.getElementById("my-ref-link").textContent;
  navigator.clipboard.writeText(link).then(() => toast("Lien d'invitation copié."));
}

async function loadTeamNetwork(prof) {
  const code = prof?.referral_code || "STR-ADMIN";
  const link = `${window.location.origin}${window.location.pathname}?ref=${encodeURIComponent(code)}`;
  document.getElementById("my-ref-code").textContent = code;
  document.getElementById("my-ref-link").textContent = link;

  const { data, error } = await sb.rpc("get_team_network");
  if (error) return;

  const rows = data || [];
  document.getElementById("count-l1").textContent = rows.filter(r => r.level === 1).length;
  document.getElementById("count-l2").textContent = rows.filter(r => r.level === 2).length;
  document.getElementById("count-l3").textContent = rows.filter(r => r.level === 3).length;
  document.getElementById("count-total").textContent = rows.length;

  document.getElementById("team-list").innerHTML = rows.length
    ? rows.map(r => `
      <div class="tx-row">
        <div><strong>${r.email || "Utilisateur"}</strong><br><small style="color:#8fa3bf">${new Date(r.created_at).toLocaleDateString("fr-FR")}</small></div>
        <span class="badge-live">Niveau ${r.level}</span>
      </div>`).join("")
    : `<div class="tx-row">Aucun filleul inscrit pour le moment.</div>`;
}

async function refreshDashboard() {
  const { data: prof } = await sb.from("profiles").select("*").eq("id", currentUser.id).single();
  const bal = Number(prof?.balance || 0);
  const rate = getRate(bal);

  document.getElementById("user-email-label").textContent = currentUser.email;
  document.getElementById("total-assets").textContent = `$${bal.toFixed(2)}`;
  document.getElementById("kpi-portfolio").textContent = `$${bal.toFixed(2)}`;
  document.getElementById("kpi-daily").textContent = `+$${(bal * rate).toFixed(2)}`;
  document.getElementById("admin-menu-card").classList.toggle("hidden", prof?.role !== "admin");

  await loadTeamNetwork(prof);

  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Porto-Novo" });
  const { data: sig } = await sb.from("daily_signal_codes").select("*").eq("signal_date", today).maybeSingle();
  if (sig) {
    currentSignalCode = sig.code;
    document.getElementById("daily-signal-code").textContent = sig.code;
    document.getElementById("signal-meta").textContent = `Paire : ${sig.pair} • Ordre : ${sig.direction} (19h00)`;
  } else {
    currentSignalCode = null;
    document.getElementById("daily-signal-code").textContent = "EN ATTENTE";
    document.getElementById("signal-meta").textContent = "Code non généré pour aujourd'hui.";
  }

  const { data: txs } = await sb.from("transactions").select("*").order("created_at", { ascending: false }).limit(25);
  document.getElementById("tx-list").innerHTML = (txs || []).map(t => `
    <div class="tx-row">
      <div><strong>${t.type}</strong><br><small style="color:#8fa3bf">${new Date(t.created_at).toLocaleString("fr-FR")}</small></div>
      <div style="text-align:right"><strong>${Number(t.amount) >= 0 ? "+" : ""}$${Number(t.amount).toFixed(2)}</strong><br><small style="color:#38bdf8">${t.status}</small></div>
    </div>`).join("") || `<div class="tx-row">Aucune opération.</div>`;

  const { data: wds } = await sb.from("withdrawals").select("*").eq("status", "approved");
  const totalWd = (wds || []).reduce((acc, r) => acc + Number(r.amount || 0), 0);
  document.getElementById("kpi-withdrawals").textContent = `$${totalWd.toFixed(2)}`;

  if (prof?.role === "admin") loadAdminQueues();
}

async function loadAdminQueues() {
  const { data: deps } = await sb.from("deposits").select("*").eq("status", "pending").order("created_at", { ascending: false });
  document.getElementById("admin-dep-list").innerHTML = (deps || []).map(d => `
    <div class="tx-row">
      <div><strong>$${Number(d.amount).toFixed(2)}</strong><br><small>${d.txid || "Sans TxID"}</small></div>
      <button class="btn-ghost" onclick="approveDeposit('${d.id}')">Valider</button>
    </div>`).join("") || `<div class="tx-row">Aucun dépôt en attente.</div>`;

  const { data: wds } = await sb.from("withdrawals").select("*").eq("status", "pending").order("created_at", { ascending: false });
  document.getElementById("admin-wd-list").innerHTML = (wds || []).map(w => `
    <div class="tx-row">
      <div><strong>$${Number(w.amount).toFixed(2)}</strong><br><small>${w.wallet_address}</small></div>
      <div style="display:flex;gap:6px">
        <button class="btn-ghost" onclick="reviewWd('${w.id}','approved')">OK</button>
        <button class="btn-ghost" onclick="reviewWd('${w.id}','rejected')">Refuser</button>
      </div>
    </div>`).join("") || `<div class="tx-row">Aucun retrait en attente.</div>`;
}

document.getElementById("redeem-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const code = document.getElementById("redeem-code-input").value.trim();
  const { data, error } = await sb.rpc("redeem_daily_signal_code", { p_code: code });
  if (error) return toast(error.message);
  e.target.reset();
  toast(`Signal validé ! Gain crédité : +$${Number(data).toFixed(2)}`);
  refreshDashboard();
});

document.getElementById("deposit-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const amount = parseFloat(document.getElementById("dep-amount").value);
  const txid = document.getElementById("dep-txid").value.trim() || null;
  const file = document.getElementById("dep-proof").files[0];
  if (!file) return toast("Ajoutez une preuve.");
  const path = `${currentUser.id}/${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
  const up = await sb.storage.from("deposit-proofs").upload(path, file);
  if (up.error) return toast(up.error.message);
  const ins = await sb.from("deposits").insert({ user_id: currentUser.id, amount, txid, proof_path: path, status: "pending" });
  if (ins.error) return toast(ins.error.message);
  e.target.reset();
  toast("Preuve envoyée pour validation.");
  openView("home");
});

document.getElementById("withdraw-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const amount = parseFloat(document.getElementById("wd-amount").value);
  const wallet = document.getElementById("wd-wallet").value.trim();
  const { error } = await sb.rpc("request_withdrawal", { p_amount: amount, p_wallet: wallet });
  if (error) return toast(error.message);
  e.target.reset();
  toast("Retrait soumis à l'Admin.");
  openView("home");
  refreshDashboard();
});

document.getElementById("gen-code-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const pair = document.getElementById("sig-pair").value.trim();
  const direction = document.getElementById("sig-dir").value;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Porto-Novo" });
  const code = `STR-${Math.floor(1000 + Math.random() * 9000)}`;
  const { error } = await sb.from("daily_signal_codes").upsert({ signal_date: today, code, pair, direction });
  if (error) return toast(error.message);
  toast(`Code du jour publié : ${code}`);
  refreshDashboard();
});

async function approveDeposit(id) {
  const { error } = await sb.rpc("admin_approve_deposit", { p_deposit_id: id });
  if (error) return toast(error.message);
  toast("Dépôt crédité.");
  refreshDashboard();
}

async function reviewWd(id, decision) {
  const { error } = await sb.rpc("admin_review_withdrawal", { p_withdrawal_id: id, p_decision: decision });
  if (error) return toast(error.message);
  toast(decision === "approved" ? "Retrait approuvé." : "Retrait refusé et remboursé.");
  refreshDashboard();
}

setInterval(() => {
  const now = new Date();
  const target = new Date();
  target.setHours(19, 0, 0, 0);
  if (now > target) target.setDate(target.getDate() + 1);
  const diff = target - now;
  const h = String(Math.floor(diff / 3600000)).padStart(2, "0");
  const m = String(Math.floor((diff % 3600000) / 60000)).padStart(2, "0");
  const s = String(Math.floor((diff % 60000) / 1000)).padStart(2, "0");
  document.getElementById("signal-countdown").textContent = `${h}:${m}:${s}`;
}, 1000);

if (sb) {
  sb.auth.onAuthStateChange((_ev, session) => {
    currentUser = session?.user || null;
    document.getElementById("auth-view").classList.toggle("hidden", !!currentUser);
    document.getElementById("app-view").classList.toggle("hidden", !currentUser);
    if (currentUser) refreshDashboard();
  });
}
