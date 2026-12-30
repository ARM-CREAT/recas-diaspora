/* ============================================================
   RECAS — supabase-config.js  ·  Connexion Supabase + synchronisation
   ------------------------------------------------------------
   ✏️ À REMPLIR (2 lignes) avec les valeurs de VOTRE projet Supabase :
      Supabase → Project Settings → API (ou « Connect »)
        • Project URL            → SUPABASE_URL
        • Publishable key (sb_publishable_… ) ou clé « anon » → SUPABASE_KEY
   🔒 Ne mettez JAMAIS ici la clé « secret » ou « service_role ».
      La clé publishable/anon est faite pour être publique : la sécurité
      est assurée par les règles (RLS) du fichier SQL.
   ⚠️ Script classique, pas de « import ». Chargé APRÈS vendor/supabase-2.120.0.js.
   ============================================================ */
var SUPABASE_URL = "https://xrkhuabllwoaxadndxdk.supabase.co";   // ← remplacer par l'URL du projet
var SUPABASE_KEY = "sb_publishable_vzidSJuZTMBPS9u9reajow_TNMeWUhK";                                      // ← remplacer par la clé publishable / anon
var RECAS_ADMIN_DOMAIN = "recas.app";   // l'identifiant « admin1 » devient admin1@recas.app dans Supabase Auth
var RECAS_VAPID_PUBLIC_KEY = "";         // notifications push (facultatif) : clé publique VAPID — voir LISEZ-MOI-SUPABASE.md, section « Notifications »
var RECAS_MAX_VIDEO_MB = 50;            // plan gratuit Supabase : 50 Mo max par fichier (mettre plus si vous passez au plan Pro)

(function () {
  'use strict';
  var PUBLIC_KEYS = ['cfg', 'bureau', 'annonces', 'evt', 'albums', 'rapatriements'];
  var SKIP = { auth: 1, membres: 1, cotis: 1 };
  var clientId = 'c_' + Math.random().toString(36).slice(2) + Date.now();

  window.RECAS_SB_STATUS = 'init';
  function notify(m) {
    console.log('RECAS:', m);
    if (m.indexOf('⚠️') !== 0) return;
    try { if (typeof window.toast === 'function') window.toast(m); } catch (e) { }
    var el = document.getElementById('recas-sb-status');
    if (!el) {
      el = document.createElement('div'); el.id = 'recas-sb-status';
      el.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:99999;padding:9px 14px;font:600 13px/1.4 system-ui,sans-serif;text-align:center;color:#fff;background:#cf2e2e;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.2)';
      el.onclick = function () { el.style.display = 'none'; };
      (document.body || document.documentElement).appendChild(el);
    }
    el.style.display = 'block'; el.textContent = m + '  ·  (toucher pour masquer)';
  }

  var configured = typeof SUPABASE_URL === 'string' && /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(SUPABASE_URL) && !/VOTRE/.test(SUPABASE_URL)
    && typeof SUPABASE_KEY === 'string' && SUPABASE_KEY.length > 20 && !/VOTRE/.test(SUPABASE_KEY);
  if (!window.supabase || !window.supabase.createClient) { window.sb = null; notify('⚠️ SDK Supabase non chargé (vérifier les <script> dans index.html).'); return; }
  if (!configured) { window.sb = null; window.RECAS_SB_STATUS = 'not-configured'; notify('⚠️ Supabase non configuré : renseignez SUPABASE_URL et SUPABASE_KEY dans supabase-config.js'); return; }

  var sb = window.sb = window.supabase.createClient(SUPABASE_URL.replace(/\/$/, ''), SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'recas_sb_auth' }
  });
  window.RECAS_SB_URL = SUPABASE_URL.replace(/\/$/, '');
  window.RECAS_SB_KEY = SUPABASE_KEY;
  window.RECAS_MAX_VIDEO_MB = RECAS_MAX_VIDEO_MB;
  window.RECAS_CLIENT_ID = clientId;

  /* ---------- session administrateur ---------- */
  var session = null;
  function isAdminSession(s) { return !!(s && s.user && s.user.app_metadata && s.user.app_metadata.role === 'admin'); }
  window.RECAS_isAdmin = function () { return isAdminSession(session); };
  window.RECAS_token = function () { return (session && session.access_token) || SUPABASE_KEY; };
  var adminListeners = [];
  window.RECAS_onAdmin = function (f) { adminListeners.push(f); };

  function emailOf(id) { id = String(id || '').trim().toLowerCase(); return id.indexOf('@') > 0 ? id : id + '@' + RECAS_ADMIN_DOMAIN; }
  function idOf(email) { return String(email || '').replace('@' + RECAS_ADMIN_DOMAIN, ''); }

  function onSession(s, ev) {
    var was = isAdminSession(session);
    session = s;
    var now = isAdminSession(s);
    if (window.state && window.state.auth) {
      window.state.auth.logged = now;
      if (now) window.state.auth.user = idOf(s.user.email);
    }
    if (now !== was || ev === 'INITIAL_SESSION') {
      brut = {};
      adminListeners.forEach(function (f) { try { f(now); } catch (e) { console.warn(e); } });
      try { var pa = document.getElementById('page-admin'); if (now && pa && pa.classList.contains('active') && typeof window.showDash === 'function') window.showDash(); } catch (e) { }
      pull();
    }
  }
  sb.auth.onAuthStateChange(function (ev, s) { setTimeout(function () { onSession(s, ev); }, 0); });

  /* mot de passe trop court : rappel dans l'administration (le mot de passe lui-même n'est jamais gardé) */
  function alerteMdp(on) {
    var d = document.getElementById('adminDash'), b = document.getElementById('mdpFaible');
    if (!on) { if (b) b.remove(); return; }
    if (!d || b) return;
    b = document.createElement('div'); b.id = 'mdpFaible'; b.className = 'card'; b.style.cssText = 'border-left:5px solid #cf2e2e;margin-bottom:16px';
    b.innerHTML = '<strong>🔐 Mot de passe administrateur trop faible</strong><p class="muted" style="margin:4px 0 8px;font-size:13px">Il protège les données de tous les adhérents. Choisissez-en un de 12 caractères ou plus.</p><button class="btn sm warn" type="button">Changer maintenant</button>';
    b.querySelector('button').onclick = function () { var t = document.querySelector('.admin-side [data-adm="param"]'); if (t) t.click(); var i = document.getElementById('pPass1'); if (i) { i.scrollIntoView({ block: 'center' }); i.focus(); } };
    d.insertBefore(b, d.firstChild);
  }
  window.loginAdmin = function () {
    var u = (window.val('admUser') || '').trim() || 'admin1', p = window.val('admPass') || '';   // un seul mot de passe : l'identifiant est fixe (admin1)
    var err = document.getElementById('admErr');
    if (!u || !p) { if (err) err.style.display = 'block'; return; }
    sb.auth.signInWithPassword({ email: emailOf(u), password: p }).then(function (r) {
      if (r.error || !r.data || !isAdminSession(r.data.session)) {
        if (r.data && r.data.session) sb.auth.signOut();
        if (err) { err.style.display = 'block'; err.textContent = r.error ? 'Identifiant ou mot de passe incorrect.' : 'Ce compte n\'a pas le rôle administrateur (voir le guide, étape « devenir admin »).'; }
        return;
      }
      if (err) err.style.display = 'none';
      onSession(r.data.session, 'SIGNED_IN');
      window.showDash(); alerteMdp(p.length < 12);
    });
  };
  window.logoutAdmin = function () {
    sb.auth.signOut().then(function () {
      onSession(null, 'SIGNED_OUT');
      document.getElementById('adminLogin').style.display = 'block';
      document.getElementById('adminDash').style.display = 'none';
    });
  };
  window.changerIdentifiants = function () {
    var p1 = window.val('pPass1'), p2 = window.val('pPass2');   // l'identifiant est fixe : seul le mot de passe change
    if (p1 || p2) { if (p1 !== p2 || !p1) { window.toast('⚠️ Les mots de passe ne correspondent pas'); return; } if (p1.length < 12) { window.toast('⚠️ Mot de passe : 12 caractères minimum'); return; } }
    var upd = {}; if (p1) upd.password = p1;
    if (!Object.keys(upd).length) { window.toast('Aucun changement'); return; }
    sb.auth.updateUser(upd).then(function (r) {
      if (r.error) { window.toast('⚠️ ' + r.error.message); return; }
      window.toast('🔐 Mot de passe modifié'); alerteMdp(false);
      try { sb.auth.signOut({ scope: 'others' }); } catch (e) { }   // déconnecte les autres appareils
      document.getElementById('pPass1').value = ''; document.getElementById('pPass2').value = '';
    });
  };

  /* ---------- messages / signalements des visiteurs ---------- */
  window.RECAS_submit = function (kind, payload) {
    return sb.rpc('recas_submit', { p_kind: kind, p_payload: payload }).then(function (r) { if (r.error) throw r.error; return r.data; });
  };

  /* ---------- état du site (réglages, annonces, albums… ; messages, présences… pour l'admin) ---------- */
  var base = { public: 0, private: 0 }, last = { public: '', private: '' }, applyingRemote = false, timer = null, boot = false;
  function split(scope) {
    var o = {};
    for (var k in window.state) {
      if (SKIP[k]) continue;
      var pub = PUBLIC_KEYS.indexOf(k) >= 0;
      if ((scope === 'public') === pub) o[k] = window.state[k];
    }
    return o;
  }
  var brut = {};   // dernier contenu reçu : si rien n'a changé, on ne redessine pas la page (sinon les vidéos s'arrêtent)
  function applyRow(scope, row) {
    if (!row || !row.data || typeof row.data !== 'object') return;
    var sig = JSON.stringify(row.data);
    if (boot && brut[scope] === sig && sig !== '{}') { base[scope] = Math.max(base[scope], +new Date(row.updated_at) || 0); return true; }
    brut[scope] = sig;
    var has = false; for (var k in row.data) { has = true; break; }
    var ts = +new Date(row.updated_at) || 0;
    if (ts) base[scope] = Math.max(base[scope], ts);
    if (!has) return false;
    applyingRemote = true;
    try {
      for (var kk in row.data) { if (!SKIP[kk]) window.state[kk] = row.data[kk]; }
      last[scope] = JSON.stringify(split(scope));
      try { window.save(); } catch (e) { }
      if (typeof window.renderAll === 'function') window.renderAll();
    } catch (e) { console.warn(e); }
    applyingRemote = false;
    return true;
  }
  function pull() {
    return sb.from('recas_state').select('key,data,updated_at').then(function (r) {
      if (r.error) { window.RECAS_SB_STATUS = 'error:' + r.error.message; notify('⚠️ Lecture impossible : ' + r.error.message + ' (le SQL du dossier supabase/ a-t-il été exécuté ?)'); return; }
      window.RECAS_SB_STATUS = 'ok';
      var empty = {};
      (r.data || []).forEach(function (row) { var had = applyRow(row.key, row); if (had === false) empty[row.key] = 1; });
      if (isAdminSession(session) && (empty.public || empty.private)) pushNow(true);   // 1er démarrage : l'admin initialise
      boot = true;
    });
  }
  function pushScope(scope) {
    var cur = JSON.stringify(split(scope));
    if (cur === last[scope]) return Promise.resolve();
    return sb.rpc('recas_save_state', { p_scope: scope, p_data: JSON.parse(cur), p_writer: clientId, p_base: base[scope] }).then(function (r) {
      if (r.error) { window.RECAS_SB_STATUS = 'error:' + r.error.message; notify('⚠️ Envoi échoué : ' + r.error.message); return; }
      window.RECAS_SB_STATUS = 'ok';
      last[scope] = cur; brut[scope] = '';
      base[scope] = Math.max(base[scope], r.data.ts || 0);
      if (scope === 'private' && r.data.data) {                // récupère les messages arrivés entre-temps
        var merged = r.data.data;
        if (JSON.stringify(merged.msgs || []) !== JSON.stringify(window.state.msgs || []) || JSON.stringify(merged.demandes || []) !== JSON.stringify(window.state.demandes || [])) {
          applyingRemote = true; window.state.msgs = merged.msgs || []; window.state.demandes = merged.demandes || [];
          last.private = JSON.stringify(split('private'));
          try { window.save(); if (typeof window.renderAll === 'function') window.renderAll(); } catch (e) { }
          applyingRemote = false;
        }
      }
    });
  }
  function pushNow(force) {
    if (!isAdminSession(session)) return Promise.resolve();
    if (force) { last.public = last.private = ''; }
    return pushScope('public').then(function () { return pushScope('private'); });
  }
  window.RECAS_pushNow = function () { return pushNow(true); };

  var _save = window.save;
  window.save = function () {
    if (typeof _save === 'function') _save();
    if (applyingRemote || !isAdminSession(session) || !boot) return;
    clearTimeout(timer); timer = setTimeout(function () { pushNow(false); }, 400);
  };

  /* ---------- temps réel + filet de sécurité ---------- */
  try {
    sb.channel('recas-state').on('postgres_changes', { event: '*', schema: 'public', table: 'recas_state' }, function (p) {
      var row = p.new; if (!row || row.writer === clientId) return;
      applyRow(row.key, row);
    }).subscribe(function (st) { if (st === 'SUBSCRIBED') console.log('RECAS: temps réel connecté'); });
  } catch (e) { console.warn('RECAS realtime:', e); }
  setInterval(function () { if (!document.hidden) pull(); }, isAdminSession(session) ? 30000 : 60000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) pull(); });

  /* connexion par mot de passe seul : on masque le champ « Identifiant » */
  (function () {
    function hide() { var u = document.getElementById('admUser'); if (!u) return; u.value = 'admin1'; var box = u.parentNode; if (box && box.querySelector && box.querySelector('label')) box.style.display = 'none'; }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', hide); else hide();
  })();
  sb.auth.getSession().then(function (r) { onSession(r.data && r.data.session, 'INITIAL_SESSION'); });
  console.log('RECAS : Supabase initialisé.');
})();
