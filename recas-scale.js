/* ============================================================
   RECAS — recas-scale.js  ·  Données évolutives (millions d'adhérents)
   ------------------------------------------------------------
   • Chaque adhérent = 1 document dans la collection « membres »
     (identifiant = numéro RECAS-AAAA-NNNNN).
   • Chaque cotisation = 1 document dans « cotis »
     (identifiant triable : les plus récentes d'abord).
   • Compteurs (total, cotisations, pays, mois, comptabilité) dans
     « recas_meta/stats » : les chiffres s'affichent sans rien charger.
   • Les listes se chargent PAR PAGES depuis le serveur (défilement infini) :
     le navigateur ne télécharge jamais toute la base.
   • Aucun index composite à créer : toutes les requêtes n'utilisent
     que des index automatiques.
   ⚠️ Script classique, pas de « import ». Chargé APRÈS firebase-config.js.
   ============================================================ */
(function () {
  'use strict';
  if (typeof firebase === 'undefined' || !firebase.apps || !firebase.apps.length) {
    window.RDB = null;
    console.warn('RECAS : base évolutive indisponible (Firebase non initialisé).');
    return;
  }

  var db = firebase.firestore();
  var FV = firebase.firestore.FieldValue;
  var FP = firebase.firestore.FieldPath;
  var M = db.collection('membres');
  var C = db.collection('cotis');
  var S = db.collection('recas_meta').doc('stats');
  var PAGE = 30;
  var clientId = 'm_' + Math.random().toString(36).slice(2) + Date.now();

  /* ---------- utilitaires ---------- */
  function norm(s) {
    return String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
  }
  function digits(s) { return String(s || '').replace(/\D/g, ''); }
  function ym(ts) { var d = new Date(ts); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); }
  function yr(ts) { return String(new Date(ts).getFullYear()); }
  function key(s) { s = String(s == null ? '' : s).trim() || '—'; return s.slice(0, 40).replace(/[\/\.\*\[\]~`]/g, ' '); }
  function nomComplet(m) { return ((m.prenom || '') + ' ' + (m.nom || '')).trim(); }
  function isPlain(o) { return o && typeof o === 'object' && Object.getPrototypeOf(o) === Object.prototype; }
  function dm(a, b) {                       // fusion profonde (les FieldValue restent des feuilles)
    for (var k in b) {
      if (isPlain(b[k])) { if (!isPlain(a[k])) a[k] = {}; dm(a[k], b[k]); }
      else a[k] = b[k];
    }
    return a;
  }
  function meta() { return { v: FV.increment(1), by: clientId, ts: Date.now() }; }
  function ensureArrays() {
    if (!window.state) return;
    if (!Array.isArray(window.state.membres)) window.state.membres = [];
    if (!Array.isArray(window.state.cotis)) window.state.cotis = [];
  }
  function newCotisId() {
    return 'c' + String(9999999999999 - Date.now()).padStart(13, '0') + Math.random().toString(36).slice(2, 6);
  }

  /* ---------- documents ---------- */
  function memDoc(m) {
    var o = {};
    for (var k in m) { if (m[k] !== undefined) o[k] = m[k]; }
    o.nom_lc = norm((m.nom || '') + ' ' + (m.prenom || ''));
    o.prenom_lc = norm(m.prenom || '');
    o.tel_n = digits(m.tel);
    o.derniereCotis = +m.derniereCotis || 0;
    o.dernierMontant = +m.dernierMontant || 0;
    return o;
  }
  function cotDoc(c) {
    var o = {};
    for (var k in c) { if (c[k] !== undefined) o[k] = c[k]; }
    o.nom_lc = norm(c.nom || '');
    o.montant = +c.montant || 0;
    return o;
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
  function fromMem(d) { var o = d.data(); o.num = o.num || d.id; return putMem(o); }
  function fromCot(d) { var o = d.data(); o.id = d.id; return putCot(o); }

  /* ---------- compteurs ---------- */
  var DEF = function () { return { membres: 0, seq: 0, cotisN: 0, cotisSum: 0, attente: 0, pays: {}, mois: {}, compta: {} }; };
  var stats = DEF();
  var statsReady = false;
  var timerChanged = null, timerRefresh = null;

  function changed() {
    clearTimeout(timerChanged);
    timerChanged = setTimeout(function () {
      try { if (typeof window.renderAll === 'function') window.renderAll(); } catch (e) { console.warn(e); }
      try { if (window.__espNum && typeof window.renderEspace === 'function') window.renderEspace(); } catch (e) { }
    }, 30);
  }

  S.onSnapshot(function (snap) {
    var d = snap.exists ? snap.data() : {};
    var s = DEF(); for (var k in d) s[k] = d[k];
    stats = s; RDB.stats = s; statsReady = true;
    changed();
    if (d.by && d.by !== clientId) { kj.t = 0; scheduleRefresh(); }   // autre appareil → on rafraîchit les listes
  }, function (e) {
    console.warn('RECAS stats :', e);
    if (e && e.code === 'permission-denied' && typeof window.toast === 'function') window.toast('⚠️ Règles Firestore : autorisez membres, cotis et recas_meta.');
  });

  function cotisPatch(c, sgn) {            // effet d'une cotisation CONFIRMÉE sur les compteurs
    var m = (+c.montant || 0) * sgn, y = yr(c.date);
    var comp = {}; comp[y] = { n: FV.increment(sgn), total: FV.increment(m), moyen: {} };
    comp[y].moyen[key(c.moyen || 'Autre')] = FV.increment(m);
    var mois = {}; mois[ym(c.date)] = FV.increment(m);
    return { cotisN: FV.increment(sgn), cotisSum: FV.increment(m), mois: mois, compta: comp };
  }
  function deltaPatch(c, delta) {          // changement de montant d'une cotisation confirmée
    var y = yr(c.date), comp = {}; comp[y] = { total: FV.increment(delta), moyen: {} };
    comp[y].moyen[key(c.moyen || 'Autre')] = FV.increment(delta);
    var mois = {}; mois[ym(c.date)] = FV.increment(delta);
    return { cotisSum: FV.increment(delta), mois: mois, compta: comp };
  }
  function paysPatch(p, n) { var o = {}; o[key(p)] = FV.increment(n); return { pays: o }; }
  function write(tx, patch) { tx.set(S, dm(dm({}, patch), meta()), { merge: true }); }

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
    return Promise.all(miss.map(function (n) {
      return M.doc(n).get().then(function (d) { if (d.exists) fromMem(d); }).catch(function () { });
    })).then(function () { return nums.map(function (n) { return memIdx[n] || null; }); });
  };

  RDB.addMembre = function (m) {
    var out;
    return db.runTransaction(function (tx) {
      return tx.get(S).then(function (s) {
        var seq = ((s.exists && s.data().seq) || 0) + 1;
        var num = 'RECAS-' + new Date().getFullYear() + '-' + String(seq).padStart(5, '0');
        var doc = memDoc(Object.assign({}, m, { num: num, date: Date.now() }));
        tx.set(M.doc(num), doc);
        write(tx, dm({ seq: seq, membres: FV.increment(1) }, paysPatch(m.pays, 1)));
        out = doc;
      });
    }).then(function () { putMem(out); afterWrite(); return out; });
  };

  RDB.addCotis = function (c) {
    var doc = cotDoc(Object.assign({ date: Date.now(), moyen: '', statut: 'En attente' }, c, { id: c.id || newCotisId() }));
    if (doc.num) doc.num = String(doc.num).trim().toUpperCase();
    var conf = doc.statut === 'Confirmée';
    return db.runTransaction(function (tx) {
      var rd = (conf && doc.num) ? tx.get(M.doc(doc.num)) : Promise.resolve(null);
      return rd.then(function (md) {
        tx.set(C.doc(doc.id), doc);
        write(tx, conf ? cotisPatch(doc, 1) : { attente: FV.increment(1) });
        if (md && md.exists && (md.data().derniereCotis || 0) <= doc.date) {
          tx.update(M.doc(doc.num), { derniereCotis: doc.date, dernierMontant: doc.montant });
        }
      });
    }).then(function () { putCot(doc); afterWrite(); return doc; });
  };

  RDB.confirmCotis = function (id) {
    var res;
    return db.runTransaction(function (tx) {
      return tx.get(C.doc(id)).then(function (cd) {
        if (!cd.exists) throw new Error('Cotisation introuvable');
        var c = cd.data(); c.id = id;
        if (c.statut === 'Confirmée') { res = c; return; }
        // lier au membre par numéro si absent (recherche exacte par nom)
        var link = (!c.num && c.nom_lc)
          ? M.where('nom_lc', '==', c.nom_lc).limit(1).get().then(function (q) { return q.docs[0] || null; }).catch(function () { return null; })
          : Promise.resolve(null);
        return link.then(function (found) {
          if (found) c.num = found.id;
          var md = c.num ? tx.get(M.doc(c.num)) : Promise.resolve(null);
          return md.then(function (mdoc) {
            c.statut = 'Confirmée'; c.date = Date.now();
            tx.set(C.doc(id), c);
            write(tx, dm({ attente: FV.increment(-1) }, cotisPatch(c, 1)));
            if (mdoc && mdoc.exists && (mdoc.data().derniereCotis || 0) <= c.date) {
              tx.update(M.doc(c.num), { derniereCotis: c.date, dernierMontant: c.montant });
            }
            res = c;
          });
        });
      });
    }).then(function () { putCot(res); afterWrite(); return res; });
  };

  RDB.editMontant = function (id, montant) {
    var res;
    return db.runTransaction(function (tx) {
      return tx.get(C.doc(id)).then(function (cd) {
        if (!cd.exists) throw new Error('Cotisation introuvable');
        var c = cd.data(); c.id = id;
        var old = +c.montant || 0, nw = +montant || 0;
        var md = (c.statut === 'Confirmée' && c.num) ? tx.get(M.doc(c.num)) : Promise.resolve(null);
        return md.then(function (mdoc) {
          c.montant = nw;
          tx.set(C.doc(id), c);
          if (c.statut === 'Confirmée') {
            write(tx, deltaPatch(c, nw - old));
            if (mdoc && mdoc.exists && mdoc.data().derniereCotis === c.date) tx.update(M.doc(c.num), { dernierMontant: nw });
          }
          res = c;
        });
      });
    }).then(function () { putCot(res); afterWrite(); return res; });
  };

  function recomputeDerniere(num) {
    return C.where('num', '==', num).where('statut', '==', 'Confirmée').limit(30).get().then(function (q) {
      var best = null;
      q.docs.forEach(function (d) { var x = d.data(); if (!best || x.date > best.date) best = x; });
      return M.doc(num).update({ derniereCotis: best ? best.date : 0, dernierMontant: best ? (+best.montant || 0) : 0 });
    }).catch(function () { });
  }

  RDB.delCotis = function (id) {
    var removed;
    return db.runTransaction(function (tx) {
      return tx.get(C.doc(id)).then(function (cd) {
        if (!cd.exists) return;
        var c = cd.data(); c.id = id; removed = c;
        tx.delete(C.doc(id));
        write(tx, c.statut === 'Confirmée' ? cotisPatch(c, -1) : { attente: FV.increment(-1) });
      });
    }).then(function () {
      dropCot(id);
      if (removed && removed.statut === 'Confirmée' && removed.num) return recomputeDerniere(removed.num).then(function () { delete memIdx[removed.num]; return RDB.need(removed.num); });
    }).then(afterWrite);
  };

  RDB.delMembre = function (num) {
    return db.runTransaction(function (tx) {
      return tx.get(M.doc(num)).then(function (md) {
        if (!md.exists) return;
        var m = md.data();
        tx.delete(M.doc(num));
        write(tx, dm({ membres: FV.increment(-1) }, paysPatch(m.pays, -1)));
      });
    }).then(function () { dropMem(num); afterWrite(); });
  };

  RDB.editMembre = function (num, f) {
    return db.runTransaction(function (tx) {
      return tx.get(M.doc(num)).then(function (md) {
        if (!md.exists) throw new Error('Adhérent introuvable');
        var m = md.data(), upd = {};
        ['tel', 'ville', 'pays'].forEach(function (k) { if (f[k] !== undefined) upd[k] = f[k]; });
        if (upd.tel !== undefined) upd.tel_n = digits(upd.tel);
        tx.update(M.doc(num), upd);
        if (upd.pays !== undefined && key(upd.pays) !== key(m.pays)) write(tx, dm(paysPatch(m.pays, -1), paysPatch(upd.pays, 1)));
      });
    }).then(function () { delete memIdx[num]; return RDB.need(num); }).then(afterWrite);
  };

  /* ---------- listes paginées côté serveur ---------- */
  var lists = {};

  function memSpec(p) {
    var t = norm(p.search), raw = String(p.search || '').trim(), up = raw.toUpperCase();
    var cut = Date.now() - ((typeof window.periodeMs === 'function') ? window.periodeMs() : 366 * 864e5);
    var arr = [], cf = null;
    if (p.filter === 'ok' || p.filter === 'late') {
      arr.push({ q: p.filter === 'ok' ? M.where('derniereCotis', '>=', cut).orderBy('derniereCotis', 'desc') : M.where('derniereCotis', '<', cut).orderBy('derniereCotis') });
      if (t) cf = function (o) { return norm([o.num, o.nom, o.prenom, o.pays, o.ville, o.tel].join(' ')).indexOf(t) >= 0; };
      return { arr: arr, cf: cf };
    }
    if (!t) { arr.push({ q: M.orderBy('nom_lc') }); return { arr: arr, cf: null }; }
    if (/^RECAS/.test(up)) arr.push({ q: M.orderBy(FP.documentId()).startAt(up).endAt(up + '') });
    if (digits(raw).length >= 6 && /^[+\d\s().-]+$/.test(raw)) arr.push({ q: M.where('tel_n', '==', digits(raw)) });
    arr.push({ q: M.orderBy('nom_lc').startAt(t).endAt(t + '') });
    arr.push({ q: M.orderBy('prenom_lc').startAt(t).endAt(t + '') });
    return { arr: arr, cf: null };
  }
  function cotSpec(p) {
    var t = norm(p.search), up = String(p.search || '').trim().toUpperCase(), arr = [];
    if (p.kind === 'cotnum') return { arr: [{ q: C.where('num', '==', String(p.num || '').toUpperCase()) }], cf: null };
    if (!t) return { arr: [{ q: C }], cf: null };
    if (/^(en )?attente|^pending/.test(t)) return { arr: [{ q: C.where('statut', '==', 'En attente') }], cf: null };
    if (/^confirm/.test(t)) return { arr: [{ q: C.where('statut', '==', 'Confirmée') }], cf: null };
    if (/^RECAS/.test(up)) arr.push({ q: C.where('num', '==', up) });
    arr.push({ q: C.orderBy('nom_lc').startAt(t).endAt(t + '') });
    return { arr: arr, cf: null };
  }
  function buildSpec(p) { return (p.kind === 'mem') ? memSpec(p) : cotSpec(p); }
  function toObj(kind) { return kind === 'mem' ? fromMem : fromCot; }

  function fetchMore(L) {
    if (L.loading || L.done || !L.spec) return;
    L.loading = true;
    var gen = L.gen;
    (function step() {
      var st = L.spec.arr[L.strat], q = st.q;
      if (L.cursor) q = q.startAfter(L.cursor);
      q.limit(PAGE).get().then(function (snap) {
        if (L.gen !== gen) return;
        var docs = snap.docs, items = docs.map(toObj(L.kind));
        if (L.spec.cf) items = items.filter(L.spec.cf);
        L.items = L.items.concat(items);
        if (docs.length) L.cursor = docs[docs.length - 1];
        if (docs.length < PAGE) {
          if (docs.length === 0 && !L.items.length && L.strat < L.spec.arr.length - 1) { L.strat++; L.cursor = null; return step(); }
          L.done = true;
        } else if (L.spec.cf && items.length < PAGE && ++L.auto < 8) { return step(); }
        L.loading = false; L.loaded = true; changed();
      }).catch(function (e) {
        if (L.gen !== gen) return;
        L.loading = false; L.done = true; L.err = e; changed();
        console.warn('RECAS liste', L.key, e);
        if (typeof window.toast === 'function') window.toast('⚠️ Chargement impossible : ' + (e.code || e.message));
      });
    })();
  }

  RDB.list = function (key_, p) {
    var sig = JSON.stringify([p.kind, p.search || '', p.filter || '', p.num || '']);
    var L = lists[key_];
    if (!L || L.sig !== sig) {
      var had = !!L;
      if (L && L.timer) clearTimeout(L.timer);
      L = lists[key_] = { key: key_, sig: sig, kind: p.kind === 'mem' ? 'mem' : 'cot', p: p, gen: (L ? L.gen : 0) + 1,
        items: [], cursor: null, done: false, loading: true, loaded: false, strat: 0, auto: 0, spec: null };
      var start = function () { L.spec = buildSpec(p); L.loading = false; fetchMore(L); };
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
    if (!L.spec) return;
    var n = Math.min(Math.max(L.items.length, PAGE), 400), gen = ++L.gen;
    L.loading = true;
    L.spec.arr[L.strat].q.limit(n).get().then(function (snap) {
      if (L.gen !== gen) return;
      var items = snap.docs.map(toObj(L.kind));
      if (L.spec.cf) items = items.filter(L.spec.cf);
      L.items = items; L.cursor = snap.docs.length ? snap.docs[snap.docs.length - 1] : null;
      L.done = snap.docs.length < n; L.loading = false; changed();
    }).catch(function () { if (L.gen === gen) { L.loading = false; } });
  }
  function scheduleRefresh() { clearTimeout(timerRefresh); timerRefresh = setTimeout(RDB.refreshAll, 700); }
  RDB.refreshAll = function () { kj.t = 0; Object.keys(lists).forEach(function (k) { reloadList(lists[k]); }); changed(); };
  function afterWrite() { RDB.refreshAll(); }

  /* ---------- comptage serveur (REST « runAggregationQuery ») ---------- */
  var kj = { v: null, t: 0, busy: false };
  function countWhere(whereObj) {
    var o = firebase.app().options;
    var url = 'https://firestore.googleapis.com/v1/projects/' + o.projectId + '/databases/(default)/documents:runAggregationQuery?key=' + o.apiKey;
    var sq = { from: [{ collectionId: 'membres' }] }; if (whereObj) sq.where = whereObj;
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ structuredAggregationQuery: { structuredQuery: sq, aggregations: [{ alias: 'n', count: {} }] } }) })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) { var f = j && j[0] && j[0].result && j[0].result.aggregateFields; return f ? +(f.n.integerValue || 0) : 0; });
  }
  RDB.kpiJour = function () {
    var now = Date.now();
    if (!kj.busy && (!kj.t || now - kj.t > 60000) && statsReady) {
      kj.busy = true;
      var cut = now - ((typeof window.periodeMs === 'function') ? window.periodeMs() : 366 * 864e5);
      countWhere({ fieldFilter: { field: { fieldPath: 'derniereCotis' }, op: 'GREATER_THAN_OR_EQUAL', value: { integerValue: String(cut) } } })
        .then(function (n) { var ch = kj.v !== n; kj.v = n; kj.t = Date.now(); kj.busy = false; if (ch) changed(); })
        .catch(function () { kj.t = Date.now(); kj.busy = false; });
    }
    return kj.v;
  };

  /* ---------- lecture de masse (exports, sauvegarde, feuilles) ---------- */
  RDB.scan = function (name, onBatch, o) {
    o = o || {};
    var base = db.collection(name); if (o.orderBy) base = base.orderBy(o.orderBy);
    var ps = o.pageSize || 500, total = 0;
    function next(after) {
      var q = after ? base.startAfter(after) : base;
      return q.limit(ps).get().then(function (s) {
        if (!s.docs.length) return total;
        total += s.docs.length;
        return Promise.resolve(onBatch(s.docs)).then(function () {
          if (o.onProgress) o.onProgress(total);
          if (s.docs.length < ps || (o.max && total >= o.max)) return total;
          return next(s.docs[s.docs.length - 1]);
        });
      });
    }
    return next(null);
  };

  var sheet = [];
  RDB.sheet = function () { return sheet; };
  RDB.loadSheet = function (max) {
    var arr = [];
    return RDB.scan('membres', function (docs) { docs.forEach(function (d) { var o = d.data(); o.num = o.num || d.id; arr.push(o); }); },
      { orderBy: 'nom_lc', pageSize: 500, max: max || 5000 }).then(function () { sheet = arr; return arr; });
  };

  /* ---------- compteurs : recalcul complet (soupape de sécurité) ---------- */
  RDB.recompute = function (onProgress) {
    var s = { membres: 0, seq: 0, cotisN: 0, cotisSum: 0, attente: 0, pays: {}, mois: {}, compta: {} };
    return RDB.scan('membres', function (docs) {
      docs.forEach(function (d) {
        var m = d.data(); s.membres++;
        var k = key(m.pays); s.pays[k] = (s.pays[k] || 0) + 1;
        var n = parseInt(String(d.id).split('-').pop(), 10); if (n > s.seq) s.seq = n;
      });
    }, { onProgress: onProgress }).then(function () {
      s.seq = Math.max(s.seq, +stats.seq || 0);              // un numéro déjà attribué n'est jamais réutilisé
      return RDB.scan('cotis', function (docs) {
        docs.forEach(function (d) {
          var c = d.data();
          if (c.statut === 'Confirmée') {
            var m = +c.montant || 0, y = yr(c.date), mo = key(c.moyen || 'Autre');
            s.cotisN++; s.cotisSum += m;
            s.mois[ym(c.date)] = (s.mois[ym(c.date)] || 0) + m;
            var cp = s.compta[y] = s.compta[y] || { n: 0, total: 0, moyen: {} };
            cp.n++; cp.total += m; cp.moyen[mo] = (cp.moyen[mo] || 0) + m;
          } else s.attente++;
        });
      }, { onProgress: onProgress });
    }).then(function () { s.v = FV.increment(1); s.by = clientId; s.ts = Date.now(); return S.set(s); })
      .then(function () { afterWrite(); return s; });
  };

  /* ---------- restauration d'une sauvegarde (écriture par lots) ---------- */
  RDB.restore = function (membres, cotis, onProgress) {
    var lastConf = {};
    (cotis || []).forEach(function (c) {
      if (c.statut === 'Confirmée' && c.num && (!lastConf[c.num] || c.date > lastConf[c.num].date)) lastConf[c.num] = c;
    });
    var ops = [];
    (membres || []).forEach(function (m) {
      if (!m || !m.num) return;
      var lc = lastConf[m.num];
      ops.push([M.doc(String(m.num)), memDoc(Object.assign({}, m, { derniereCotis: lc ? lc.date : (m.derniereCotis || 0), dernierMontant: lc ? (+lc.montant || 0) : (m.dernierMontant || 0) }))]);
    });
    (cotis || []).forEach(function (c) {
      if (!c) return;
      var id = c.id || newCotisId();
      ops.push([C.doc(String(id)), cotDoc(Object.assign({}, c, { id: id }))]);
    });
    var i = 0;
    function next() {
      if (i >= ops.length) return Promise.resolve();
      var b = db.batch(), slice = ops.slice(i, i + 400);
      slice.forEach(function (o) { b.set(o[0], o[1]); });
      i += 400;
      return b.commit().then(function () { if (onProgress) onProgress(Math.min(i, ops.length), ops.length); return next(); });
    }
    return next().then(function () { return RDB.recompute(); });
  };

  window.RDB = RDB;
  ensureArrays();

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
        + '<p>Prochaine étape : régler votre cotisation pour activer la solidarité de l\'association.</p>'
        + '<div class="row"><button class="btn gold" onclick="fermerModal();document.getElementById(\'cotNum\').value=\'' + esc(num) + '\';document.getElementById(\'cotNom\').value=\'' + esc(nomComplet(doc)).replace(/'/g, '\\\'') + '\';go(\'cotisation\')">💛 Cotiser maintenant</button>'
        + '<button class="btn alt" onclick="fermerModal()">Plus tard</button></div>');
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
  window.ouvrirEspace = function () {
    var num = (val('espNum') || '').trim().toUpperCase(), el = document.getElementById('espaceContenu'); if (!el) return;
    window.__espNum = num;
    el.innerHTML = '<div class="card"><p class="muted">Recherche…</p></div>';
    RDB.need(num).then(function () { window.renderEspace(); });
  };
  window.renderEspace = function () {
    var num = window.__espNum, el = document.getElementById('espaceContenu'); if (!num || !el) return;
    var m = RDB.mem(num);
    if (!m) { el.innerHTML = '<div class="card"><p class="muted">Aucun adhérent trouvé avec ce numéro. Vérifiez la saisie ou contactez le bureau.</p></div>'; return; }
    var L = RDB.list('esp', { kind: 'cotnum', num: num });
    el.innerHTML = '<div class="card" style="margin-top:14px"><div class="member"><div class="avatar">' + window.initials(m.nom) + '</div>'
      + '<div><div style="font-family:var(--display);font-weight:600;font-size:20px;color:var(--bleu)">' + esc(nomComplet(m)) + '</div>'
      + '<div class="muted">' + esc(m.num) + ' · membre depuis ' + window.fmtDate(m.date) + '</div></div></div><hr class="s"/>'
      + '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><span class="pill ' + (isOk(m) ? 'ok' : 'late') + '" style="font-size:14px;padding:6px 14px">' + (isOk(m) ? '✓ Cotisation à jour' : '⚠️ Cotisation en retard') + '</span>'
      + '<button class="btn sm gold" onclick="carteAdherentPDF(\'' + m.num + '\')">🪪 Ma carte d\'adhérent</button>'
      + '<button class="btn sm alt" onclick="attestationPDF(\'' + m.num + '\')">📄 Mon attestation</button></div>'
      + '<hr class="s"/><h4 style="margin:0 0 8px">Mes cotisations</h4>'
      + (L.items.length ? '<div style="overflow-x:auto"><table class="tbl"><thead><tr><th>Date</th><th>Montant</th><th>Moyen</th><th>Statut</th><th></th></tr></thead><tbody>'
        + L.items.map(function (c) {
          return '<tr><td>' + window.fmtDate(c.date) + '</td><td><strong>' + window.eur(c.montant) + '</strong></td><td>' + esc(c.moyen || '') + '</td>'
            + '<td><span class="pill ' + (c.statut === 'Confirmée' ? 'ok' : 'wait') + '">' + esc(c.statut) + '</span></td>'
            + '<td>' + (c.statut === 'Confirmée' ? '<button class="btn sm alt" onclick="recuCotisationPDF(\'' + c.id + '\')">📄 Reçu</button>' : '') + '</td></tr>';
        }).join('') + '</tbody></table></div>' + RDB.more('esp', false)
        : '<p class="muted">' + (L.loading ? 'Chargement…' : 'Aucune cotisation enregistrée. <a href="#cotisation" onclick="go(\'cotisation\')">Cotiser maintenant →</a>') + '</p>')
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
    el.innerHTML = list.map(function (s) {
      var chips = (s.presents || []).map(function (num) {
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
        + '<div style="max-height:220px;overflow-y:auto">' + (chips || '<p class="muted">Aucun présent enregistré.</p>') + '</div></div>';
    }).join('') || '<p class="muted center">Aucune séance. Créez-en une ci-dessus.</p>';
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
      done = RDB.scan('membres', function (docs) { docs.forEach(function (d) { var m = d.data(); rows.push([d.id, m.prenom || '', m.nom || '', m.tel || '', m.email || '', m.pays || '', m.ville || '', isOk(m) ? 'À jour' : 'En retard']); }); }, { orderBy: 'nom_lc', pageSize: 1000 });
    } else {
      rows.push(['Date', 'Membre', 'N°', 'Montant', 'Moyen', 'Statut']);
      done = RDB.scan('cotis', function (docs) { docs.forEach(function (d) { var c = d.data(); rows.push([new Date(c.date).toISOString(), c.nom, c.num || '', c.montant, c.moyen, c.statut]); }); }, { pageSize: 1000 });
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
    RDB.scan('membres', function (docs) { docs.forEach(function (d) { var o = d.data(); o.num = o.num || d.id; out.membres.push(o); }); }, { pageSize: 1000 })
      .then(function () { return RDB.scan('cotis', function (docs) { docs.forEach(function (d) { var o = d.data(); o.id = d.id; out.cotis.push(o); }); }, { pageSize: 1000 }); })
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
    return RDB.restore(membres, cotis, function (n, t) { if (n === t || n % 2000 < 400) T('Restauration : ' + n + ' / ' + t); })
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
  console.log('RECAS : base évolutive prête (membres / cotis paginés, compteurs recas_meta/stats).');
})();
