/* ============================================================
   RECAS — recas-scale.js  ·  Données évolutives (millions d'adhérents) — version SUPABASE
   ------------------------------------------------------------
   • Adhérents et cotisations = tables Postgres « membres » et « cotis ».
   • Compteurs (total, cotisations, pays, mois, comptabilité) tenus à jour
     par la base : les chiffres s'affichent sans rien charger.
   • Les listes se chargent PAR PAGES (curseur côté serveur) : le navigateur
     ne télécharge jamais toute la base.
   • Le navigateur n'accède JAMAIS directement aux tables : uniquement à
     des fonctions sécurisées (voir supabase/migrations/*.sql).
   ⚠️ Script classique, pas de « import ». Chargé APRÈS supabase-config.js.
   ============================================================ */
(function () {
  'use strict';
  var sb = window.sb;
  if (!sb) {
    window.RDB = null;
    console.warn('RECAS : base évolutive indisponible (Supabase non configuré).');
    return;
  }
  var PAGE = 30;
  var clientId = window.RECAS_CLIENT_ID || ('m_' + Math.random().toString(36).slice(2));

  /* ---------- utilitaires ---------- */
  function norm(s) {
    return String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
  }
  function digits(s) { return String(s || '').replace(/\D/g, ''); }
  function nomComplet(m) { return ((m.prenom || '') + ' ' + (m.nom || '')).trim(); }
  function isAdmin() { return !!(window.RECAS_isAdmin && window.RECAS_isAdmin()); }
  function periodeJours() { return Math.round(((typeof window.periodeMs === 'function') ? window.periodeMs() : 366 * 864e5) / 864e5); }
  function rpc(name, args) {
    return sb.rpc(name, args || {}).then(function (r) {
      if (r.error) { var e = new Error(r.error.message || 'erreur'); e.code = r.error.code; throw e; }
      return r.data;
    });
  }
  function ensureArrays() {
    if (!window.state) return;
    if (!Array.isArray(window.state.membres)) window.state.membres = [];
    if (!Array.isArray(window.state.cotis)) window.state.cotis = [];
  }

  /* ---------- caches ---------- */
  var memIdx = {}, cotIdx = {};
  function putMem(o) {
    ensureArrays();
    var old = memIdx[o.num];
    if (old) { for (var k in old) { if (!(k in o)) delete old[k]; } Object.assign(old, o); return old; }
    memIdx[o.num] = o; window.state.membres.push(o); return o;
  }
  function putCot(o) {
    ensureArrays();
    var old = cotIdx[o.id];
    if (old) { for (var k in old) { if (!(k in o)) delete old[k]; } Object.assign(old, o); return old; }
    cotIdx[o.id] = o; window.state.cotis.push(o); return o;
  }
  function dropMem(num) {
    ensureArrays(); delete memIdx[num];
    window.state.membres = window.state.membres.filter(function (x) { return x.num !== num; });
  }
  function dropCot(id) {
    ensureArrays(); delete cotIdx[id];
    window.state.cotis = window.state.cotis.filter(function (x) { return x.id !== id; });
  }
  function clearCaches() { memIdx = {}; cotIdx = {}; ensureArrays(); window.state.membres = []; window.state.cotis = []; }

  /* ---------- compteurs ---------- */
  var DEF = function () { return { membres: 0, seq: 0, cotisN: 0, cotisSum: 0, attente: 0, pays: {}, mois: {}, compta: {} }; };
  var stats = DEF();
  var statsReady = false;
  var timerChanged = null, timerRefresh = null;
  var kj = { v: null, t: 0, busy: false };

  function changed() {
    clearTimeout(timerChanged);
    timerChanged = setTimeout(function () {
      try { if (typeof window.renderAll === 'function') window.renderAll(); } catch (e) { console.warn(e); }
      try { if (window.__espNum && typeof window.renderEspace === 'function') window.renderEspace(); } catch (e) { }
    }, 30);
  }
  var statsBusy = false, statsSig = '';
  function refreshStats() {
    if (statsBusy) return Promise.resolve();
    statsBusy = true;
    return rpc('recas_get_stats').then(function (d) {
      statsBusy = false;
      var s = DEF(); for (var k in (d || {})) s[k] = d[k];
      s.cotisSum = +s.cotisSum || 0; s.membres = +s.membres || 0; s.cotisN = +s.cotisN || 0; s.attente = +s.attente || 0; s.seq = +s.seq || 0;
      var sig = JSON.stringify(s);
      stats = s; RDB.stats = s; statsReady = true;
      if (sig !== statsSig) { var first = !statsSig; statsSig = sig; changed(); if (!first && isAdmin()) { kj.t = 0; scheduleRefresh(); } }
    }).catch(function (e) {
      statsBusy = false;
      console.warn('RECAS stats :', e);
      if (!statsReady && typeof window.toast === 'function') window.toast('⚠️ Base Supabase injoignable : ' + (e.message || e.code) + ' (SQL exécuté ?)');
    });
  }

  /* ---------- écritures ---------- */
  var RDB = {};
  RDB.stats = stats;
  RDB.PAGE = PAGE;
  RDB.norm = norm;
  RDB.mem = function (num) { return memIdx[String(num || '').trim().toUpperCase()] || null; };
  RDB.cot = function (id) { return cotIdx[id] || null; };
  RDB.nomComplet = nomComplet;

  RDB.need = function (nums) {
    nums = [].concat(nums).filter(Boolean).map(function (n) { return String(n).trim().toUpperCase(); });
    var miss = nums.filter(function (n) { return !memIdx[n]; });
    var p = (miss.length && isAdmin())
      ? rpc('recas_get_membres', { p_nums: miss }).then(function (arr) { (arr || []).forEach(putMem); }).catch(function () { })
      : Promise.resolve();
    return p.then(function () { return nums.map(function (n) { return memIdx[n] || null; }); });
  };

  RDB.addMembre = function (m) {
    return rpc('recas_add_membre', { p: { nom: m.nom, prenom: m.prenom, tel: m.tel, email: m.email || '', ddn: m.ddn || '', pays: m.pays, ville: m.ville || '', adr: m.adr || '' } })
      .then(function (d) { var o = putMem(d); afterWrite(); return o; });
  };

  RDB.addCotis = function (c) {
    var p = { nom: c.nom, num: c.num || '', montant: c.montant, moyen: c.moyen || '', periode: c.periode || '', statut: c.statut || 'En attente' };
    if (!isAdmin()) {                                       // visiteur : toujours « en attente », à confirmer par le bureau
      return rpc('recas_add_cotis_pending', { p: p }).then(function (d) { afterWrite(); return Object.assign({ id: d.id }, p, { statut: 'En attente', date: Date.now() }); });
    }
    return rpc('recas_add_cotis', { p: p }).then(function (d) {
      var mb = d.membre; delete d.membre; putCot(d); if (mb) putMem(mb); afterWrite(); return d;
    });
  };

  RDB.confirmCotis = function (id) {
    return rpc('recas_confirm_cotis', { p_id: id }).then(function (d) {
      var mb = d.membre; delete d.membre; putCot(d); if (mb) putMem(mb); afterWrite(); return d;
    });
  };

  RDB.editMontant = function (id, montant) {
    return rpc('recas_edit_montant', { p_id: id, p_montant: +montant || 0 }).then(function (d) {
      var mb = d.membre; delete d.membre; putCot(d); if (mb) putMem(mb); afterWrite(); return d;
    });
  };

  RDB.delCotis = function (id) {
    return rpc('recas_del_cotis', { p_id: id }).then(function (d) {
      dropCot(id); if (d && d.membre) putMem(d.membre); afterWrite();
    });
  };

  RDB.delMembre = function (num) {
    return rpc('recas_del_membre', { p_num: num }).then(function () { dropMem(num); afterWrite(); });
  };

  RDB.editMembre = function (num, f) {
    var p = {}; ['tel', 'ville', 'pays'].forEach(function (k) { if (f[k] !== undefined) p[k] = f[k]; });
    return rpc('recas_edit_membre', { p_num: num, p: p }).then(function (d) { putMem(d); afterWrite(); });
  };

  /* ---------- listes paginées côté serveur ---------- */
  var lists = {};

  function fetchPage(L, after, limit) {
    var p = L.p;
    if (L.kind === 'mem') {
      return rpc('recas_list_membres', { p_search: p.search || '', p_filter: p.filter || '', p_after_k: after ? after.k : null, p_after_n: after ? after.id : null, p_limit: limit, p_days: periodeJours() });
    }
    if (p.kind === 'cotnum') {
      if (isAdmin()) return rpc('recas_list_cotis', { p_search: String(p.num || '').toUpperCase(), p_after_k: after ? after.k : null, p_after_id: after ? after.id : null, p_limit: limit });
      return rpc('recas_space_cotis', { p_num: p.num, p_tel: window.__espTel || '', p_after_k: after ? after.k : null, p_after_id: after ? after.id : null, p_limit: limit });
    }
    return rpc('recas_list_cotis', { p_search: p.search || '', p_after_k: after ? after.k : null, p_after_id: after ? after.id : null, p_limit: limit });
  }
  function toObj(L, d) { return L.kind === 'mem' ? putMem(d) : putCot(d); }
  function lastCursor(L, arr) {
    var x = arr[arr.length - 1]; if (!x) return null;
    return { k: x._k, id: L.kind === 'mem' ? x.num : x.id };
  }

  function fetchMore(L) {
    if (L.loading || L.done) return;
    L.loading = true;
    var gen = L.gen;
    fetchPage(L, L.cursor, PAGE).then(function (arr) {
      if (L.gen !== gen) return;
      arr = arr || [];
      L.items = L.items.concat(arr.map(function (d) { return toObj(L, d); }));
      if (arr.length) L.cursor = lastCursor(L, arr);
      if (arr.length < PAGE) L.done = true;
      L.loading = false; L.loaded = true; changed();
    }).catch(function (e) {
      if (L.gen !== gen) return;
      L.loading = false; L.done = true; L.err = e; changed();
      console.warn('RECAS liste', L.key, e);
      if (typeof window.toast === 'function' && !L.errShown) { L.errShown = true; window.toast('⚠️ Chargement impossible : ' + (e.message || e.code)); }
    });
  }

  RDB.list = function (key_, p) {
    var sig = JSON.stringify([p.kind, p.search || '', p.filter || '', p.num || '', isAdmin() ? 'a' : 'v']);
    var L = lists[key_];
    if (!L || L.sig !== sig) {
      var had = !!L;
      if (L && L.timer) clearTimeout(L.timer);
      L = lists[key_] = { key: key_, sig: sig, kind: p.kind === 'mem' ? 'mem' : 'cot', p: p, gen: (L ? L.gen : 0) + 1,
        items: [], cursor: null, done: false, loading: true, loaded: false };
      var start = function () { L.loading = false; fetchMore(L); };
      if (had && (p.search || '')) L.timer = setTimeout(start, 250); else start();
    }
    return L;
  };
  RDB.isList = function (k) { return !!lists[k]; };
  RDB.loadMore = function (k) { var L = lists[k]; if (L) fetchMore(L); };
  RDB.more = function (k, asRow, cols) {
    var L = lists[k]; if (!L || L.done) return '';
    return asRow
      ? '<tr><td colspan="' + cols + '" style="padding:10px;border:0;text-align:center"><span class="inf-sentinel" data-key="' + k + '"><span class="inf-spin"></span></span></td></tr>'
      : '<div class="inf-sentinel" data-key="' + k + '" style="text-align:center;padding:12px"><span class="inf-spin"></span></div>';
  };

  function reloadList(L) {
    if (L.loading && !L.loaded) return;
    var n = Math.min(Math.max(L.items.length, PAGE), 400), gen = ++L.gen;
    L.loading = true;
    fetchPage(L, null, n).then(function (arr) {
      if (L.gen !== gen) return;
      arr = arr || [];
      L.items = arr.map(function (d) { return toObj(L, d); });
      L.cursor = lastCursor(L, arr); L.done = arr.length < n; L.loading = false; changed();
    }).catch(function () { if (L.gen === gen) { L.loading = false; } });
  }
  function scheduleRefresh() { clearTimeout(timerRefresh); timerRefresh = setTimeout(RDB.refreshAll, 700); }
  RDB.refreshStats = refreshStats;
  RDB.refreshAll = function () { kj.t = 0; Object.keys(lists).forEach(function (k) { reloadList(lists[k]); }); changed(); };
  function afterWrite() { refreshStats(); RDB.refreshAll(); }

  /* ---------- « membres à jour » (comptage côté serveur) ---------- */
  RDB.kpiJour = function () {
    var now = Date.now();
    if (isAdmin() && !kj.busy && (!kj.t || now - kj.t > 60000) && statsReady) {
      kj.busy = true;
      var cut = new Date(now - ((typeof window.periodeMs === 'function') ? window.periodeMs() : 366 * 864e5)).toISOString();
      rpc('recas_count_ajour', { p_cut: cut })
        .then(function (n) { n = +n || 0; var ch = kj.v !== n; kj.v = n; kj.t = Date.now(); kj.busy = false; if (ch) changed(); })
        .catch(function () { kj.t = Date.now(); kj.busy = false; });
    }
    return kj.v;
  };

  /* ---------- lecture de masse (exports, sauvegarde, feuilles) ---------- */
  RDB.scan = function (name, onBatch, o) {
    o = o || {};
    var ps = Math.min(o.pageSize || 500, 1000), total = 0;
    function next(after) {
      var call = name === 'membres'
        ? rpc('recas_list_membres', { p_search: '', p_filter: '', p_after_k: after ? after.k : null, p_after_n: after ? after.id : null, p_limit: ps, p_days: periodeJours() })
        : rpc('recas_list_cotis', { p_search: '', p_after_k: after ? after.k : null, p_after_id: after ? after.id : null, p_limit: ps });
      return call.then(function (arr) {
        arr = arr || [];
        if (!arr.length) return total;
        total += arr.length;
        var lastO = arr[arr.length - 1], cur = { k: lastO._k, id: name === 'membres' ? lastO.num : lastO.id };
        return Promise.resolve(onBatch(arr)).then(function () {
          if (o.onProgress) o.onProgress(total);
          if (arr.length < ps || (o.max && total >= o.max)) return total;
          return next(cur);
        });
      });
    }
    return next(null);
  };

  var sheet = [];
  RDB.sheet = function () { return sheet; };
  RDB.loadSheet = function (max) {
    var arr = [];
    return RDB.scan('membres', function (items) { items.forEach(function (o) { arr.push(o); }); }, { pageSize: 500, max: max || 5000 })
      .then(function () { sheet = arr; return arr; });
  };

  /* ---------- compteurs : recalcul complet (soupape de sécurité) ---------- */
  RDB.recompute = function () {
    return rpc('recas_recompute').then(function (d) { statsSig = ''; return refreshStats().then(function () { RDB.refreshAll(); return d; }); });
  };

  /* ---------- restauration d'une sauvegarde (envoi par lots) ---------- */
  RDB.restore = function (membres, cotis, onProgress) {
    membres = (membres || []).filter(function (m) { return m && m.num; });
    cotis = (cotis || []).filter(Boolean);
    var total = membres.length + cotis.length, done = 0, CH = 500;
    function chain(arr, isMem) {
      var i = 0;
      function next() {
        if (i >= arr.length) return Promise.resolve();
        var slice = arr.slice(i, i + CH); i += CH;
        return rpc('recas_restore', { p_membres: isMem ? slice : [], p_cotis: isMem ? [] : slice }).then(function () {
          done += slice.length; if (onProgress) onProgress(Math.min(done, total), total); return next();
        });
      }
      return next();
    }
    return chain(membres, true).then(function () { return chain(cotis, false); }).then(function () { return RDB.recompute(); });
  };

  window.RDB = RDB;
  ensureArrays();
  if (window.RECAS_onAdmin) window.RECAS_onAdmin(function () { clearCaches(); lists = {}; kj.t = 0; kj.v = null; statsSig = ''; refreshStats(); changed(); });
  refreshStats();
  setInterval(function () { if (!document.hidden) { refreshStats(); if (isAdmin()) RDB.refreshAll(); } }, 20000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) refreshStats(); });

  /* ============================================================
     RENDUS ET ACTIONS RÉÉCRITS POUR LA BASE ÉVOLUTIVE
     ============================================================ */
  var esc = window.esc, val = window.val;
  function T(m) { if (typeof window.toast === 'function') window.toast(m); }
  function fail(e) { console.warn(e); T('⚠️ Opération impossible : ' + ((e && (e.code || e.message)) || 'erreur')); }
  function J(m) { try { window.journal(m); window.save(); } catch (e) { } }
  function pill(ok) { return '<span class="pill ' + (ok ? 'ok' : 'late') + '">' + (ok ? 'À jour' : 'En retard') + '</span>'; }
  function isOk(m) { return !!(m && m.derniereCotis && (Date.now() - m.derniereCotis) <= window.periodeMs()); }
  function empty(L, txt, cols) { return '<tr><td colspan="' + cols + '" class="muted center">' + (L.loading ? 'Chargement…' : txt) + '</td></tr>'; }

  /* --- public : liste des membres --- */
  window.renderMembres = function () {
    var q = (document.getElementById('memSearch').value || ''), f = document.getElementById('memFilter').value;
    document.getElementById('mem-count').textContent = (stats.membres || 0).toLocaleString('fr-FR') + ' membres';
    var pg = document.getElementById('page-membres');
    if (pg && !pg.classList.contains('active')) return;      // la liste ne se charge que si la page est ouverte (économise les lectures)
    var L = RDB.list('mem', { kind: 'mem', search: q, filter: f });
    document.querySelector('#memTable tbody').innerHTML = (L.items.map(function (m) {
      var j = isOk(m);
      return '<tr><td><strong>' + esc(m.num) + '</strong></td><td>' + esc(nomComplet(m)) + '</td><td>' + esc(m.pays || '') + '</td><td>' + esc(m.ville || '') + '</td>'
        + '<td>' + pill(j) + '</td><td>' + (m.derniereCotis ? window.fmtDate(m.derniereCotis) : '—') + '</td></tr>';
    }).join('') || empty(L, 'Aucun membre', 6)) + RDB.more('mem', true, 6);
  };

  /* --- admin : tableaux adhérents et cotisations (appelés par renderAdmin) --- */
  window.RDB_renderAdminTables = function () {
    var tot = stats.membres || 0, jour = RDB.kpiJour();
    document.getElementById('aKpiMem').textContent = tot.toLocaleString('fr-FR');
    document.getElementById('aKpiJour').textContent = jour == null ? '…' : jour.toLocaleString('fr-FR');
    document.getElementById('aKpiRetard').textContent = jour == null ? '…' : Math.max(0, tot - jour).toLocaleString('fr-FR');
    document.getElementById('aKpiSolde').textContent = window.eur(window.soldeCaisse());

    var LM = RDB.list('amem', { kind: 'mem', search: val('filMem') });
    document.querySelector('#aMemTable tbody').innerHTML = (LM.items.map(function (m) {
      return '<tr><td><strong>' + esc(m.num) + '</strong></td><td>' + esc(nomComplet(m)) + '</td><td>' + esc(m.ville || '—') + (m.pays ? ' · ' + esc(m.pays) : '') + '</td><td>' + esc(m.tel || '—') + '</td><td>' + window.fmtDate(m.date) + '</td>'
        + '<td>' + pill(isOk(m)) + '</td>'
        + '<td><button class="btn sm alt" onclick="carteAdherentPDF(\'' + m.num + '\')" title="Carte d\'adhérent">🪪</button> <button class="btn sm alt" onclick="editMembre(\'' + m.num + '\')">✏️</button> <button class="btn sm warn" onclick="suppMembre(\'' + m.num + '\')">🗑️</button></td></tr>';
    }).join('') || empty(LM, 'Aucun membre', 7)) + RDB.more('amem', true, 7);
    var dl = document.getElementById('memNums');
    if (dl) dl.innerHTML = LM.items.slice(0, 100).map(function (m) { return '<option value="' + esc(m.num) + '">' + esc(nomComplet(m)) + '</option>'; }).join('');

    var LC = RDB.list('acot', { kind: 'cot', search: val('filCot') });
    document.querySelector('#aCotTable tbody').innerHTML = (LC.items.map(function (c) {
      return '<tr><td>' + window.fmtDate(c.date) + '</td><td>' + esc(c.nom) + (c.num ? ' · ' + esc(c.num) : '') + '</td><td><strong>' + window.eur(c.montant) + '</strong></td><td>' + esc(c.moyen) + (c.periode ? ' · ' + esc(c.periode) : '') + '</td>'
        + '<td><span class="pill ' + (c.statut === 'Confirmée' ? 'ok' : 'wait') + '">' + esc(c.statut) + '</span></td>'
        + '<td>' + (c.statut !== 'Confirmée' ? '<button class="btn sm" onclick="confirmerCotis(\'' + c.id + '\')">✓ Confirmer</button>' : '<button class="btn sm alt" onclick="recuCotisationPDF(\'' + c.id + '\')">📄 Reçu</button>')
        + ' <button class="btn sm alt" onclick="editCotis(\'' + c.id + '\')">✏️</button> <button class="btn sm warn" onclick="suppCotis(\'' + c.id + '\')">🗑️</button></td></tr>';
    }).join('') || empty(LC, 'Aucune cotisation', 6)) + RDB.more('acot', true, 6);
  };

  /* --- vue « membres à jour » --- */
  window.renderAjour = function () {
    var tbody = document.querySelector('#ajourTable tbody'); if (!tbody) return;
    var L = RDB.list('ajour', { kind: 'mem', filter: 'ok', search: val('filAjour') });
    var cnt = document.getElementById('ajourCount'); var j = RDB.kpiJour();
    if (cnt) cnt.textContent = (j == null ? '…' : j.toLocaleString('fr-FR')) + ' membre(s) à jour';
    tbody.innerHTML = (L.items.map(function (m) {
      return '<tr><td><strong>' + esc(m.num) + '</strong></td><td>' + esc(nomComplet(m)) + '</td><td>' + esc(m.ville || '—') + (m.pays ? ' · ' + esc(m.pays) : '') + '</td><td>' + esc(m.tel || '—') + '</td>'
        + '<td>' + (m.derniereCotis ? window.fmtDate(m.derniereCotis) + ' · <strong>' + window.eur(m.dernierMontant) + '</strong>' : '—') + '</td>'
        + '<td><button class="btn sm alt" onclick="carteAdherentPDF(\'' + m.num + '\')" title="Carte">🪪</button> <button class="btn sm alt" onclick="editMembre(\'' + m.num + '\')">✏️</button></td></tr>';
    }).join('') || empty(L, 'Aucun membre à jour', 6)) + RDB.more('ajour', true, 6);
  };

  /* --- rappels : membres en retard --- */
  window.renderRappels = function () {
    var el = document.getElementById('rappelsList'); if (!el) return;
    var L = RDB.list('rap2', { kind: 'mem', filter: 'late', search: '' });
    var cnt = document.getElementById('rapCount'); var j = RDB.kpiJour();
    if (cnt) cnt.textContent = (j == null ? '…' : Math.max(0, (stats.membres || 0) - j).toLocaleString('fr-FR')) + ' membre(s) en retard';
    el.innerHTML = (L.items.map(function (m) {
      var msg = encodeURIComponent(window.msgRappel(m)), tel = (m.tel || '').replace(/[^\d+]/g, '');
      var wa = tel ? '<a class="btn sm" style="text-decoration:none" href="https://wa.me/' + tel.replace(/^\+/, '') + '?text=' + msg + '" target="_blank" rel="noopener">💬 WhatsApp</a>' : '';
      var sms = tel ? '<a class="btn sm alt" style="text-decoration:none" href="sms:' + tel + '?body=' + msg + '">✉️ SMS</a>' : '';
      var cp = '<button class="btn sm alt" onclick="copierRappel(\'' + m.num + '\')">📋 Copier</button>';
      return '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;padding:10px;border:1px solid var(--line);border-radius:10px;margin-bottom:8px;background:#fff">'
        + '<div><strong>' + esc(nomComplet(m)) + '</strong> <span class="muted" style="font-size:12px">' + esc(m.num) + '</span>'
        + '<div class="muted" style="font-size:12px">' + esc(m.tel || 'pas de téléphone') + (m.ville ? ' · ' + esc(m.ville) : '') + '</div></div>'
        + '<div style="display:flex;gap:6px;flex-wrap:wrap">' + wa + sms + cp + '</div></div>';
    }).join('') || '<p class="muted center">' + (L.loading ? 'Chargement…' : '🎉 Tous les membres sont à jour !') + '</p>') + RDB.more('rap2', false);
  };

  /* --- inscription publique --- */
  var busyAdh = false;
  window.soumettreAdhesion = function () {
    if (busyAdh) return;
    if (!document.getElementById('adhCharte').checked) { T('⚠️ Merci d\'accepter les statuts'); return; }
    var m = { nom: val('adhNom'), prenom: val('adhPrenom'), tel: val('adhTel'), email: val('adhEmail'), ddn: val('adhDDN'), pays: val('adhPays'), ville: val('adhVille'), adr: val('adhAdr') };
    if (!m.nom || !m.prenom || !m.tel || !m.pays) { T('⚠️ Champs obligatoires manquants'); return; }
    busyAdh = true;
    RDB.addMembre(m).then(function (doc) {
      busyAdh = false;
      var num = doc.num;
      window.modal('<div style="text-align:center"><div class="logo-img" style="width:64px;height:64px;border-radius:50%;margin:0 auto 6px"></div></div>'
        + '<h3 style="text-align:center">🎉 Bienvenue dans RECAS</h3><p>Votre adhésion est enregistrée. Voici votre numéro de membre :</p>'
        + '<div class="center" style="font-family:var(--display);font-size:30px;font-weight:700;color:var(--vert-d);background:#f1faf3;padding:16px;border-radius:12px;border:2px dashed var(--vert);margin:14px 0">' + esc(num) + '</div>'
        + '<p>Le bureau vous contactera pour la suite : conservez bien votre numéro de membre.</p>'
        + '<div class="row"><button class="btn" onclick="fermerModal()">Fermer</button></div>');
      document.getElementById('frmAdh').reset();
    }).catch(function (e) { busyAdh = false; fail(e); });
  };

  /* --- cotisations --- */
  window.confirmerCotis = function (id) {
    var c = RDB.cot(id);
    RDB.confirmCotis(id).then(function (r) {
      J('Cotisation confirmée : ' + ((c && c.nom) || r.nom || '?') + ' — ' + window.eur(r.montant));
      T('✓ Cotisation confirmée — membre à jour');
      window.recuCotisationPDF(id);
    }).catch(fail);
  };
  window.suppCotis = function (id) {
    if (!confirm('Supprimer cette cotisation ?')) return;
    var c = RDB.cot(id);
    RDB.delCotis(id).then(function () { J('Cotisation supprimée : ' + ((c && c.nom) || '?') + ' — ' + window.eur(c ? c.montant : 0)); T('Cotisation supprimée'); }).catch(fail);
  };
  window.editCotis = function (id) {
    var c = RDB.cot(id); if (!c) return;
    var v = prompt('Nouveau montant (€) pour ' + (c.nom || 'cette cotisation') + ' :', c.montant);
    if (v === null) return; var n = parseFloat(v);
    if (isNaN(n) || n < 0) { T('Montant invalide'); return; }
    RDB.editMontant(id, n).then(function () { J('Cotisation modifiée : ' + (c.nom || '?')); T('✓ Montant modifié'); }).catch(fail);
  };
  window.mcAuto = function () {
    var num = (val('mcNum') || '').trim().toUpperCase();
    var e = document.getElementById('mcNom'); if (!e) return;
    var m = RDB.mem(num); if (m) { e.value = nomComplet(m); return; }
    e.value = '';
    if (num.length >= 10) RDB.need(num).then(function (r) { if (r[0] && (val('mcNum') || '').trim().toUpperCase() === num) e.value = nomComplet(r[0]); });
  };
  window.enregistrerCotis = function () {
    var num = (val('mcNum') || '').trim().toUpperCase(), montant = +val('mcMontant') || 0;
    if (!num || !montant) { T('⚠️ N° d\'adhérent et montant requis'); return; }
    RDB.need(num).then(function (r) {
      var m = r[0];
      if (!m && !confirm('Aucun adhérent ne correspond à ce numéro. Enregistrer quand même ?')) return;
      return RDB.addCotis({ nom: m ? nomComplet(m) : '', num: num, montant: montant, moyen: val('mcMoyen'), periode: val('mcPeriode'), statut: 'Confirmée' }).then(function () {
        ['mcNum', 'mcNom', 'mcMontant'].forEach(function (id) { var e = document.getElementById(id); if (e) e.value = ''; });
        T('✓ Cotisation enregistrée — membre à jour');
      });
    }).catch(fail);
  };
  window.quickAuto = function () {
    var num = (val('quickNum') || '').trim().toUpperCase(), e = document.getElementById('quickNom'); if (!e) return;
    var m = RDB.mem(num); if (m) { e.value = nomComplet(m); return; }
    e.value = '';
    if (num.length >= 10) RDB.need(num).then(function (r) { if (r[0] && (val('quickNum') || '').trim().toUpperCase() === num) e.value = nomComplet(r[0]); });
  };
  window.marquerAjour = function () {
    var num = (val('quickNum') || '').trim().toUpperCase(), mont = +val('quickMont') || 30;
    RDB.need(num).then(function (r) {
      var m = r[0]; if (!m) { T('⚠️ Adhérent introuvable : ' + num); return; }
      return RDB.addCotis({ nom: nomComplet(m), num: m.num, montant: mont, moyen: 'Manuel', periode: 'Année', statut: 'Confirmée' }).then(function () {
        var e1 = document.getElementById('quickNum'); if (e1) e1.value = ''; var e2 = document.getElementById('quickNom'); if (e2) e2.value = '';
        J('Marqué à jour : ' + m.num + ' — ' + nomComplet(m) + ' (' + mont + ' €)'); T('✓ ' + m.num + ' est à jour');
      });
    }).catch(fail);
  };

  /* --- adhérents : suppression / modification --- */
  var _edit = window.editMembre;
  window.suppMembre = function (num) {
    RDB.need(num).then(function (r) {
      var m = r[0]; if (!m) return;
      if (!confirm('Supprimer l\'adhérent ' + num + ' (' + nomComplet(m) + ') ?')) return;
      if (!confirm('⚠️ Confirmation définitive et irréversible : supprimer cet adhérent ?')) return;
      return RDB.delMembre(num).then(function () { J('Adhérent supprimé : ' + num + ' — ' + nomComplet(m)); T('Adhérent supprimé'); });
    }).catch(fail);
  };
  window.editMembre = function (num) { RDB.need(num).then(function () { _edit(num); }); };
  window.sauverMembre = function (num) {
    RDB.editMembre(num, { tel: (val('edTel') || '').trim(), ville: (val('edVille') || '').trim(), pays: (val('edPays') || '').trim() })
      .then(function () { J('Adhérent modifié : ' + num); window.fermerModal(); T('✓ Adhérent modifié'); }).catch(fail);
  };
  ['carteAdherentPDF', 'attestationPDF', 'copierRappel'].forEach(function (n) {
    var o = window[n]; if (typeof o !== 'function') return;
    window[n] = function (num) { var a = arguments, self = this; RDB.need(num).then(function () { o.apply(self, a); }); };
  });

  /* --- espace membre --- */
  /* Espace PRIVÉ : n° + code personnel (téléphone seulement à la 1re connexion). Rien n'est mémorisé sur l'appareil. */
  var espTimer = null, espHideAt = 0;
  function espBox() { return document.getElementById('espaceContenu'); }
  function espMsg(h) { var el = espBox(); if (el) el.innerHTML = '<div class="card">' + h + '</div>'; }
  function espArm() {
    clearTimeout(espTimer); if (!window.__espNum || isAdmin()) return;
    espTimer = setTimeout(function () { window.espaceQuitter(true); }, 5 * 60 * 1000);
  }
  ['click', 'keydown', 'touchstart', 'scroll'].forEach(function (ev) { document.addEventListener(ev, function () { if (window.__espNum) espArm(); }, { passive: true }); });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) espHideAt = Date.now();
    else if (window.__espNum && espHideAt && Date.now() - espHideAt > 2 * 60 * 1000) window.espaceQuitter(true);
  });
  window.espaceQuitter = function (auto) {
    var num = window.__espNum;
    clearTimeout(espTimer); window.__espNum = ''; window.__espTel = ''; window.__espPhone = '';
    if (num) { delete memIdx[num]; }
    delete lists['esp'];
    ['espNum', 'espTel'].forEach(function (id) { var i = document.getElementById(id); if (i) i.value = ''; });
    var el = espBox(); if (el) el.innerHTML = auto === true ? '<div class="card"><p class="muted">🔒 Session fermée automatiquement pour protéger vos données. Reconnectez-vous avec votre code.</p></div>' : '';
    var lg = document.getElementById('espaceLogin'); if (lg) lg.style.display = '';
    try { if (window.RM && RM.resetMember) RM.resetMember(); } catch (e) { }
  };
  (function () { var og = window.go; if (typeof og === 'function' && !og.__esp) { window.go = function (pg) { if (pg !== 'espace' && pg !== 'recu' && window.__espNum && !isAdmin()) window.espaceQuitter(); return og.apply(this, arguments); }; window.go.__esp = 1; } })();
  window.ouvrirEspace = function () {
    var num = (val('espNum') || '').trim().toUpperCase(), secret = (val('espTel') || '').trim(), el = espBox(); if (!el) return;
    if (isAdmin()) { window.__espNum = num; window.__espTel = ''; el.innerHTML = '<div class="card"><p class="muted">Recherche…</p></div>'; RDB.need(num).then(function () { window.renderEspace(); }); return; }
    if (!num || !secret) { espMsg('<p class="muted">Saisissez votre n° d\'adhérent <strong>et</strong> votre code personnel. <em>Première connexion : saisissez le téléphone donné à l\'inscription.</em></p>'); return; }
    espMsg('<p class="muted">Vérification…</p>');
    rpc('recas_espace_login', { p_num: num, p_secret: secret }).then(function (r) {
      r = r || {};
      if (r.locked) { espMsg('<p class="rm-ko">🔒 Trop d\'essais. Compte bloqué pour ' + esc(String(r.minutes || 15)) + ' min. Réessayez plus tard, ou contactez le bureau.</p>'); return; }
      if (!r.ok) { espMsg('<p class="rm-ko">⚠️ N° d\'adhérent ou code incorrect' + (r.restants != null ? ' — il vous reste ' + esc(String(r.restants)) + ' essai(s) avant blocage' : '') + '.</p><p class="muted" style="font-size:13px">Code oublié ? Demandez au bureau de le réinitialiser.</p>'); return; }
      if (r.needPin) { espCreatePin(num, secret); return; }
      window.__espNum = num; window.__espTel = secret; window.__espPhone = (r.membre && r.membre.tel) || '';
      if (r.membre) { var pub = {}; Object.keys(r.membre).forEach(function (k) { if (['tel', 'email', 'ddn', 'adr'].indexOf(k) < 0) pub[k] = r.membre[k]; }); putMem(pub); }
      delete lists['esp']; var inp = document.getElementById('espTel'); if (inp) inp.value = '';
      var lg = document.getElementById('espaceLogin'); if (lg) lg.style.display = 'none';
      window.renderEspace(); espArm();
    }).catch(function (e) { fail(e); });
  };
  function espCreatePin(num, phone) {
    espMsg('<h4 style="margin:0 0 6px">🔑 Créez votre code personnel</h4><p class="muted" style="font-size:13px">C\'est votre première connexion. Choisissez un code secret (6 caractères minimum, différent de votre téléphone). Il protège votre espace : ne le partagez avec personne.</p>'
      + '<div class="form-row"><div><label>Nouveau code</label><input type="password" id="espPin1" autocomplete="new-password"/></div><div><label>Confirmez</label><input type="password" id="espPin2" autocomplete="new-password"/></div></div>'
      + '<button class="btn" id="espPinGo" style="margin-top:10px">Enregistrer mon code</button><div class="rm-st" id="espPinMsg"></div>');
    document.getElementById('espPinGo').onclick = function () {
      var a = val('espPin1') || '', b = val('espPin2') || '', msg = document.getElementById('espPinMsg');
      if (a.length < 6) { msg.textContent = '⚠️ 6 caractères minimum.'; return; }
      if (a !== b) { msg.textContent = '⚠️ Les deux codes ne sont pas identiques.'; return; }
      msg.textContent = 'Enregistrement…';
      rpc('recas_espace_set_pin', { p_num: num, p_secret: phone, p_new: a }).then(function (r) {
        if (!r || !r.ok) { msg.textContent = '⚠️ ' + ((r && r.error) || 'Impossible d\'enregistrer le code.'); return; }
        var n = document.getElementById('espNum'), t = document.getElementById('espTel'); if (n) n.value = num; if (t) t.value = a; window.ouvrirEspace();
      }).catch(function (e) { fail(e); });
    };
  }
  window.espaceChangerCode = function () {
    var num = window.__espNum; if (!num) return;
    var el = document.getElementById('espCode'); if (!el) return;
    el.innerHTML = '<div class="form-row"><div><label>Code actuel</label><input type="password" id="espOld" autocomplete="current-password"/></div><div><label>Nouveau code</label><input type="password" id="espNew" autocomplete="new-password"/></div></div>'
      + '<button class="btn sm" id="espNewGo" style="margin-top:8px">Changer mon code</button><span class="rm-st" id="espNewMsg"></span>';
    document.getElementById('espNewGo').onclick = function () {
      var msg = document.getElementById('espNewMsg'), n = val('espNew') || ''; if (n.length < 6) { msg.textContent = ' ⚠️ 6 caractères minimum.'; return; }
      rpc('recas_espace_set_pin', { p_num: num, p_secret: val('espOld') || '', p_new: n }).then(function (r) {
        if (!r || !r.ok) { msg.textContent = ' ⚠️ ' + ((r && r.error) || 'Code actuel incorrect' + (r && r.restants != null ? ' (' + r.restants + ' essai(s) restant(s))' : '')); return; }
        window.__espTel = n; el.innerHTML = '<span class="rm-ok">✓ Code modifié.</span>';
      }).catch(function (e) { fail(e); });
    };
  };
  window.renderEspace = function () {
    var num = window.__espNum, el = document.getElementById('espaceContenu'); if (!num || !el) return;
    var m = RDB.mem(num);
    if (!m) { el.innerHTML = '<div class="card"><p class="muted">Aucun adhérent trouvé avec ce numéro et ce téléphone. Vérifiez la saisie ou contactez le bureau.</p></div>'; return; }
    var L = RDB.list('esp', { kind: 'cotnum', num: num });
    el.innerHTML = '<div class="card" style="margin-top:14px"><div class="member"><div class="avatar">' + window.initials(m.nom) + '</div>'
      + '<div><div style="font-family:var(--display);font-weight:600;font-size:20px;color:var(--bleu)">' + esc(nomComplet(m)) + '</div>'
      + '<div class="muted">' + esc(m.num) + ' · membre depuis ' + window.fmtDate(m.date) + '</div></div></div><hr class="s"/>'
      + '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><span class="pill ' + (isOk(m) ? 'ok' : 'late') + '" style="font-size:14px;padding:6px 14px">' + (isOk(m) ? '✓ Cotisation à jour' : '⚠️ Cotisation en retard') + '</span>'
      + '<button class="btn sm gold" onclick="carteAdherentPDF(\'' + m.num + '\')">🪪 Ma carte d\'adhérent</button>'
      + '<button class="btn sm alt" onclick="attestationPDF(\'' + m.num + '\')">📄 Mon attestation</button>'
      + (isAdmin() ? '' : '<button class="btn sm alt" onclick="espaceChangerCode()">🔑 Changer mon code</button><button class="btn sm warn" onclick="espaceQuitter()">🔒 Me déconnecter</button>') + '</div><div id="espCode" style="margin-top:8px"></div>'
      + '<hr class="s"/><h4 style="margin:0 0 8px">Mes cotisations</h4>'
      + (L.items.length ? '<div style="overflow-x:auto"><table class="tbl"><thead><tr><th>Date</th><th>Montant</th><th>Moyen</th><th>Statut</th><th></th></tr></thead><tbody>'
        + L.items.map(function (c) {
          return '<tr><td>' + window.fmtDate(c.date) + '</td><td><strong>' + window.eur(c.montant) + '</strong></td><td>' + esc(c.moyen || '') + '</td>'
            + '<td><span class="pill ' + (c.statut === 'Confirmée' ? 'ok' : 'wait') + '">' + esc(c.statut) + '</span></td>'
            + '<td>' + (c.statut === 'Confirmée' ? '<button class="btn sm alt" onclick="recuCotisationPDF(\'' + c.id + '\')">📄 Reçu</button>' : '') + '</td></tr>';
        }).join('') + '</tbody></table></div>' + RDB.more('esp', false)
        : '<p class="muted">' + (L.loading ? 'Chargement…' : 'Aucune cotisation enregistrée.') + '</p>')
      + '</div>';
    window.infObserve();
  };

  /* --- graphiques (depuis les compteurs) --- */
  window.renderCharts = function () {
    var elB = document.getElementById('chartCotis'), elP = document.getElementById('chartPays');
    if (elB) {
      var months = [], now = new Date();
      for (var i = 5; i >= 0; i--) {
        var d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        var k = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
        months.push({ l: ['janv', 'févr', 'mars', 'avr', 'mai', 'juin', 'juil', 'août', 'sept', 'oct', 'nov', 'déc'][d.getMonth()], v: +(stats.mois || {})[k] || 0, key: k });
      }
      elB.innerHTML = window.svgBars(months, 360, 160, '#e8821e');
    }
    if (elP) {
      var p = stats.pays || {};
      var arr = Object.keys(p).filter(function (k) { return p[k] > 0; }).map(function (k) { return { l: k, v: p[k] }; }).sort(function (a, b) { return b.v - a.v; }).slice(0, 7);
      elP.innerHTML = window.svgPie(arr, 140);
    }
  };

  /* --- comptabilité --- */
  RDB.cotAn = function (an) {
    var c = (stats.compta || {})[String(an)] || { n: 0, total: 0, moyen: {} };
    var entries = Object.keys(c.moyen || {}).map(function (k) { return { moyen: k, montant: c.moyen[k] }; });
    return { length: c.n || 0, reduce: function (f, init) { return entries.reduce(f, init); }, forEach: function (f) { entries.forEach(f); } };
  };
  window.comptaAnnees = function () {
    var y = {};
    Object.keys(stats.compta || {}).forEach(function (k) { y[k] = 1; });
    (state.rapatriements || []).forEach(function (r) { if (r.date) y[new Date(r.date).getFullYear()] = 1; });
    y[new Date().getFullYear()] = 1;
    return Object.keys(y).sort(function (a, b) { return b - a; });
  };

  /* --- présences : on ajoute les présents par numéro (pas de liste géante) --- */
  window.renderPresences = function () {
    var el = document.getElementById('seancesList'); if (!el) return;
    var list = (state.presences || []).slice().reverse();
    var missing = [];
    var scr = {}; el.querySelectorAll('[data-sid]').forEach(function (b) { scr[b.dataset.sid] = b.scrollTop; });
    el.innerHTML = window.infList('pres', list).map(function (s) {
      var chips = window.infList('pp_' + s.id, s.presents || []).map(function (num) {
        var m = RDB.mem(num); if (!m) missing.push(num);
        return '<span class="pill ok" style="margin:2px;display:inline-flex;gap:6px;align-items:center">' + esc(m ? nomComplet(m) : num) + ' <span class="muted">' + esc(num) + '</span>'
          + '<a href="javascript:void(0)" onclick="togglePresent(\'' + s.id + '\',\'' + num + '\')" title="Retirer" style="text-decoration:none">✕</a></span>';
      }).join('');
      return '<div class="card" style="margin-bottom:12px"><div class="row"><strong>' + esc(s.titre) + '</strong><span class="right">'
        + '<span class="pill ok">' + (s.presents || []).length + ' présent(s)</span> '
        + '<button class="btn sm alt" onclick="feuillePresencePDF(\'' + s.id + '\')">📄 PDF</button> '
        + '<button class="btn sm warn" onclick="suppSeance(\'' + s.id + '\')">🗑️</button></span></div>'
        + '<div class="muted" style="font-size:12px;margin-bottom:8px">' + esc(s.date) + '</div>'
        + '<div style="display:flex;gap:8px;margin-bottom:8px"><input type="text" id="pn_' + s.id + '" placeholder="N° adhérent (RECAS-2026-00001)" style="flex:1" onkeydown="if(event.key===\'Enter\')ajouterPresent(\'' + s.id + '\')"/>'
        + '<button class="btn sm" onclick="ajouterPresent(\'' + s.id + '\')">+ Présent</button></div>'
        + '<div data-sid="' + s.id + '" style="max-height:220px;overflow-y:auto">' + (chips || '<p class="muted">Aucun présent enregistré.</p>') + window.infMore('pp_' + s.id, (s.presents || []).length, false) + '</div></div>';
    }).join('') + window.infMore('pres', list.length, false) || '<p class="muted center">Aucune séance. Créez-en une ci-dessus.</p>';
    el.querySelectorAll('[data-sid]').forEach(function (b) { if (scr[b.dataset.sid]) b.scrollTop = scr[b.dataset.sid]; });
    if (missing.length && !window.__presFetch) {
      window.__presFetch = true;
      RDB.need(missing).then(function () { window.__presFetch = false; window.renderPresences(); });
    }
  };
  window.ajouterPresent = function (sid) {
    var inp = document.getElementById('pn_' + sid), num = ((inp && inp.value) || '').trim().toUpperCase();
    var s = (state.presences || []).find(function (x) { return x.id === sid; }); if (!s || !num) return;
    RDB.need(num).then(function (r) {
      if (!r[0]) { T('⚠️ Adhérent introuvable : ' + num); return; }
      s.presents = s.presents || [];
      if (s.presents.indexOf(num) < 0) s.presents.push(num);
      window.save(); window.renderAll();
    });
  };
  var _pdfSheet = window.feuillePresencePDF;
  window.feuillePresencePDF = function (sid) {
    T('Préparation de la feuille…');
    RDB.loadSheet(5000).then(function () { _pdfSheet(sid); }).catch(fail);
  };

  /* --- exports --- */
  function dl(blob, name) { var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); }
  window.exporterCSV = function (type) {
    T('Préparation de l\'export…');
    var rows = [], done;
    if (type === 'membres') {
      rows.push(['N°', 'Prénom', 'Nom', 'Téléphone', 'Email', 'Pays', 'Ville', 'Statut']);
      done = RDB.scan('membres', function (items) { items.forEach(function (m) { rows.push([m.num, m.prenom || '', m.nom || '', m.tel || '', m.email || '', m.pays || '', m.ville || '', isOk(m) ? 'À jour' : 'En retard']); }); }, { pageSize: 1000 });
    } else {
      rows.push(['Date', 'Membre', 'N°', 'Montant', 'Moyen', 'Statut']);
      done = RDB.scan('cotis', function (items) { items.forEach(function (c) { rows.push([new Date(c.date).toISOString(), c.nom, c.num || '', c.montant, c.moyen, c.statut]); }); }, { pageSize: 1000 });
    }
    done.then(function () {
      var csv = rows.map(function (r) { return r.map(function (c) { return '"' + String(c).replace(/"/g, '""') + '"'; }).join(','); }).join('\n');
      dl(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }), 'RECAS-' + type + '-' + new Date().toISOString().slice(0, 10) + '.csv');
      T('✓ Export terminé (' + (rows.length - 1).toLocaleString('fr-FR') + ' lignes)');
    }).catch(fail);
  };
  window.exporterJSON = function () {
    T('Préparation de la sauvegarde…');
    var out = {}; for (var k in state) { if (k !== 'membres' && k !== 'cotis') out[k] = state[k]; }
    out.membres = []; out.cotis = [];
    RDB.scan('membres', function (items) { items.forEach(function (o) { delete o._k; out.membres.push(o); }); }, { pageSize: 1000 })
      .then(function () { return RDB.scan('cotis', function (items) { items.forEach(function (o) { delete o._k; out.cotis.push(o); }); }, { pageSize: 1000 }); })
      .then(function () {
        dl(new Blob([JSON.stringify(out)], { type: 'application/json' }), 'RECAS-backup-' + new Date().toISOString().slice(0, 10) + '.json');
        T('✓ Sauvegarde : ' + out.membres.length + ' adhérents, ' + out.cotis.length + ' cotisations');
      }).catch(fail);
  };
  function appliquerSauvegarde(d) {
    var auth = window.state && window.state.auth;
    var membres = Array.isArray(d.membres) ? d.membres : [], cotis = Array.isArray(d.cotis) ? d.cotis : [];
    var rest = {}; for (var k in d) { if (k !== 'membres' && k !== 'cotis') rest[k] = d[k]; }
    var keepM = window.state.membres, keepC = window.state.cotis;
    window.state = Object.assign(window.state, rest);
    window.state.membres = keepM; window.state.cotis = keepC;
    if (auth) window.state.auth = auth;
    window.save();
    T('Restauration de ' + membres.length + ' adhérents…');
    return RDB.restore(membres, cotis, function (n, t) { T('Restauration : ' + n + ' / ' + t); })
      .then(function () { T('✓ Sauvegarde restaurée'); window.renderAll(); });
  }
  window.importerJSON = function (input) {
    var f = input && input.files && input.files[0]; if (!f) return;
    if (!confirm('Restaurer ce fichier ? Les données du fichier seront ajoutées/écrasées dans la base.')) { input.value = ''; return; }
    var r = new FileReader();
    r.onload = function () {
      try { var d = JSON.parse(r.result); if (!d || typeof d !== 'object' || !('cfg' in d)) throw new Error('Fichier non reconnu'); appliquerSauvegarde(d).catch(fail); }
      catch (e) { alert('Fichier invalide : ' + e.message); }
      input.value = '';
    };
    r.readAsText(f);
  };
  window.restaurerJSON = function () {
    var f = document.getElementById('restoreFile').files[0]; if (!f) { T('⚠️ Choisir un fichier'); return; }
    var r = new FileReader();
    r.onload = function () { try { appliquerSauvegarde(JSON.parse(r.result)).catch(fail); } catch (e) { T('⚠️ Fichier invalide'); } };
    r.readAsText(f);
  };

  /* --- outils base de données (Paramètres) --- */
  window.recalculerCompteurs = function () {
    if (!confirm('Recalculer tous les compteurs en lisant la base ? (peut durer quelques secondes)')) return;
    T('Recalcul en cours…');
    RDB.recompute(function (n) { if (n % 5000 < 500) T('Lecture : ' + n.toLocaleString('fr-FR')); }).then(function (s) { T('✓ Compteurs recalculés : ' + s.membres + ' adhérents'); }).catch(fail);
  };
  window.importerDonneesAppareil = function () {
    var raw = null; try { raw = localStorage.getItem('recas_legacy_v1'); } catch (e) { }
    if (!raw) { T('Aucune ancienne donnée trouvée sur cet appareil.'); return; }
    var d = JSON.parse(raw);
    if (!confirm('Importer ' + (d.membres || []).length + ' adhérents et ' + (d.cotis || []).length + ' cotisations de cet appareil dans la base en ligne ?')) return;
    RDB.restore(d.membres, d.cotis, function (n, t) { T('Import : ' + n + ' / ' + t); }).then(function () {
      try { localStorage.removeItem('recas_legacy_v1'); } catch (e) { }
      T('✓ Données de l\'appareil importées'); window.renderAll();
    }).catch(fail);
  };

  changed();
  console.log('RECAS : base évolutive Supabase prête (membres / cotis paginés, compteurs en base).');
})();
