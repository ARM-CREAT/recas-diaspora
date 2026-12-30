/* ============================================================
   RECAS — recas-modern.js  ·  Fonctions modernes
   ------------------------------------------------------------
   • Scanner de reçus de cotisation (photo → effet « scan » → lecture auto OCR
     → validation par le bureau). Autant de reçus que l'on veut, un par un ou en lot.
   • L'adhérent envoie sa preuve de paiement depuis « Mon espace » (numéro + téléphone).
   • Mode sombre, recherche rapide (Ctrl+K), bandeau hors-ligne, mise à jour.
   • Carte d'adhérent avec QR code + vérification publique + scanner QR (admin).
   • Partage de photos/vidéos (Web Share) et réception de fichiers depuis d'autres applis.
   • Notifications push (si une clé VAPID est renseignée dans supabase-config.js).
   Script classique, chargé APRÈS recas-media.js. S'il échoue, le reste du site fonctionne.
   ============================================================ */
(function () {
  'use strict';
  var RM = window.RM = {};
  var sb = window.sb;

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function T(m) { if (typeof window.toast === 'function') window.toast(m); }
  function isAdmin() { return !!(window.RECAS_isAdmin && window.RECAS_isAdmin()); }
  function rpc(n, a) {
    if (!sb) return Promise.reject(new Error('Supabase non configuré'));
    return sb.rpc(n, a || {}).then(function (r) { if (r.error) { var e = new Error(r.error.message || 'erreur'); e.code = r.error.code; throw e; } return r.data; });
  }
  function rid(n) { var a = new Uint8Array(n || 12); (window.crypto || {}).getRandomValues ? crypto.getRandomValues(a) : a.forEach(function (_, i) { a[i] = Math.random() * 256; }); return Array.prototype.map.call(a, function (b) { return (b % 36).toString(36); }).join(''); }
  var loaded = {};
  function loadScript(src) {
    if (loaded[src]) return loaded[src];
    return (loaded[src] = new Promise(function (res, rej) { var s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = function () { delete loaded[src]; rej(new Error('Chargement impossible : ' + src)); }; document.head.appendChild(s); }));
  }
  function css(txt) { var s = document.createElement('style'); s.textContent = txt; document.head.appendChild(s); }

  /* ============================================================
     1) MODE SOMBRE
     ============================================================ */
  css('[data-theme="dark"]{--bg:#11151d;--bg-alt:#1a2130;--card:#1a2130;--text:#e9ecf3;--muted:#98a2b8;--line:#2c3750;--shadow:0 8px 30px rgba(0,0,0,.45);--bleu:#8fb4ff;--bleu-d:#b7cdff;--vert-d:#7fd69a;color-scheme:dark}'
    + '[data-theme="dark"] body{background:var(--bg);color:var(--text)}'
    + '[data-theme="dark"] header.top{background:#161c28}'
    + '[data-theme="dark"] input,[data-theme="dark"] select,[data-theme="dark"] textarea{background:#101520;color:var(--text);border-color:var(--line)}'
    + '[data-theme="dark"] [style*="background:#fff"],[data-theme="dark"] [style*="background: #fff"]{background:var(--card)!important}'
    + '[data-theme="dark"] .card,[data-theme="dark"] .stat{background:var(--card);border-color:var(--line)}'
    + '[data-theme="dark"] table.tbl th{background:#202a3d;color:var(--text)}'
    + '[data-theme="dark"] .modal-box,[data-theme="dark"] #modalBody{background:var(--card);color:var(--text)}'
    + '.rm-tools{display:flex;gap:6px;align-items:center;margin-left:auto}.rm-ib{border:1px solid var(--line);background:var(--card);color:var(--text);border-radius:10px;padding:7px 10px;font-size:15px;cursor:pointer;line-height:1}'
    + '.rm-ib:hover{background:var(--bg-alt)}');
  RM.theme = function (t) {
    try { if (t) localStorage.setItem('recas_theme', t); else t = localStorage.getItem('recas_theme') || 'auto'; } catch (e) { t = t || 'auto'; }
    var dark = t === 'dark' || (t === 'auto' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    var m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute('content', dark ? '#161c28' : '#15366b');
    var b = $('rmTheme'); if (b) b.textContent = dark ? '☀️' : '🌙';
    return dark;
  };
  RM.toggleTheme = function () { var dark = document.documentElement.getAttribute('data-theme') === 'dark'; RM.theme(dark ? 'light' : 'dark'); };
  RM.theme();

  function tools() {
    var bar = document.querySelector('header.top .bar'); if (!bar || $('rmTools')) return;
    var d = document.createElement('div'); d.className = 'rm-tools'; d.id = 'rmTools';
    d.innerHTML = '<button class="rm-ib" id="rmSearch" title="Rechercher (Ctrl+K)" aria-label="Rechercher">🔎</button><button class="rm-ib" id="rmTheme" title="Mode sombre / clair" aria-label="Mode sombre">🌙</button>';
    var hamb = $('hamb'); bar.insertBefore(d, hamb || null);
    $('rmSearch').onclick = function () { RM.palette(); }; $('rmTheme').onclick = RM.toggleTheme; RM.theme();
  }

  /* ============================================================
     2) HORS-LIGNE + MISE À JOUR
     ============================================================ */
  css('#rmOff{position:fixed;left:0;right:0;bottom:0;z-index:99998;background:#333;color:#fff;text-align:center;padding:8px;font:600 13px system-ui;display:none}#rmUpd{position:fixed;left:12px;right:12px;bottom:14px;z-index:99998;background:var(--bleu,#15366b);color:#fff;border-radius:12px;padding:12px 14px;display:none;font:600 14px system-ui;box-shadow:0 8px 30px rgba(0,0,0,.3)}#rmUpd button{margin-left:10px;border:0;border-radius:8px;padding:6px 12px;font-weight:700;cursor:pointer}');
  function netBanner() {
    var d = document.createElement('div'); d.id = 'rmOff'; d.textContent = '📴 Hors-ligne — les pages déjà ouvertes restent consultables'; document.body.appendChild(d);
    function up() { d.style.display = navigator.onLine ? 'none' : 'block'; }
    window.addEventListener('online', function () { up(); T('✓ Connexion rétablie'); if (window.RDB && RDB.refreshAll) RDB.refreshAll(); }); window.addEventListener('offline', up); up();
    if ('serviceWorker' in navigator) {
      var had = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.addEventListener('controllerchange', function () {
        if (!had) { had = true; return; }
        var u = $('rmUpd') || document.createElement('div'); u.id = 'rmUpd'; u.innerHTML = 'Nouvelle version disponible <button onclick="location.reload()">Actualiser</button>'; u.style.display = 'block'; document.body.appendChild(u);
      });
    }
  }

  /* ============================================================
     3) SCANNER : traitement d'image + OCR + analyse du texte
     ============================================================ */
  function loadBitmap(file) {
    if (window.createImageBitmap) { return createImageBitmap(file, { imageOrientation: 'from-image' }).catch(function () { return viaImg(file); }); }
    return viaImg(file);
  }
  function viaImg(file) { return new Promise(function (res, rej) { var u = URL.createObjectURL(file), i = new Image(); i.onload = function () { res(i); }; i.onerror = function () { rej(new Error('Image illisible')); }; i.src = u; }); }

  /* Effet « scan » : réduction, étirement du contraste (2 %–98 %), niveaux de gris, JPEG léger */
  RM.processImage = function (file, o) {
    o = o || {};
    var max = o.max || 1600, gray = o.gray !== false;
    return loadBitmap(file).then(function (img) {
      var w = img.width || img.naturalWidth, h = img.height || img.naturalHeight, k = Math.min(1, max / Math.max(w, h));
      var cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(w * k)); cv.height = Math.max(1, Math.round(h * k));
      var cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(img, 0, 0, cv.width, cv.height);
      var id = cx.getImageData(0, 0, cv.width, cv.height), d = id.data, hist = new Uint32Array(256), n = cv.width * cv.height, i;
      for (i = 0; i < d.length; i += 4) { hist[(d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8]++; }
      var acc = 0, lo = 0, hi = 255; for (i = 0; i < 256; i++) { acc += hist[i]; if (acc >= n * 0.02) { lo = i; break; } }
      acc = 0; for (i = 255; i >= 0; i--) { acc += hist[i]; if (acc >= n * 0.02) { hi = i; break; } }
      if (hi - lo < 40) { lo = 0; hi = 255; }
      var sc = 255 / (hi - lo);
      for (i = 0; i < d.length; i += 4) {
        if (gray) { var g = ((d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8); g = Math.max(0, Math.min(255, (g - lo) * sc)); d[i] = d[i + 1] = d[i + 2] = g; }
        else { d[i] = Math.max(0, Math.min(255, (d[i] - lo) * sc)); d[i + 1] = Math.max(0, Math.min(255, (d[i + 1] - lo) * sc)); d[i + 2] = Math.max(0, Math.min(255, (d[i + 2] - lo) * sc)); }
      }
      cx.putImageData(id, 0, 0);
      return new Promise(function (res, rej) {
        var q = 0.82;
        (function enc() { cv.toBlob(function (b) { if (!b) { rej(new Error('Encodage impossible')); return; } if (b.size > 2.8 * 1048576 && q > 0.4) { q -= 0.15; enc(); } else res({ blob: b, w: cv.width, h: cv.height }); }, 'image/jpeg', q); })();
      });
    });
  };

  var TESS = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
  RM.ocr = function (blob, onProg) {
    if (RM.noOcr) return Promise.resolve('');
    var to = new Promise(function (r) { setTimeout(function () { r(''); }, 120000); });
    var job = loadScript(TESS).then(function () {
      return window.Tesseract.recognize(blob, 'fra+eng', { logger: function (m) { if (onProg && m && m.status === 'recognizing text') onProg(m.progress); } });
    }).then(function (r) { return (r && r.data && r.data.text) || ''; }).catch(function (e) { console.warn('OCR indisponible :', e && e.message); return ''; });
    return Promise.race([job, to]);
  };

  var MOYENS = [['bizum', 'Bizum'], ['western', 'Western Union'], ['moneygram', 'MoneyGram'], ['ria ', 'Ria'], ['orange money', 'Orange Money'], ['wave', 'Wave'], ['paypal', 'PayPal'],
    ['transferencia', 'Virement'], ['virement', 'Virement'], ['transfer', 'Virement'], ['efectivo', 'Espèces'], ['especes', 'Espèces'], ['espèces', 'Espèces'], ['cash', 'Espèces'], ['tarjeta', 'Carte'], ['carte bancaire', 'Carte']];
  function num2(s) { var v = parseFloat(String(s).replace(/\s/g, '').replace(',', '.')); return isNaN(v) ? null : v; }
  RM.parse = function (text) {
    var t = String(text || ''), low = t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''), out = { montant: null, dateRecu: '', num: '', moyen: '' };
    var mn = t.toUpperCase().match(/RECAS\s*[-–—_.]?\s*(\d{4})\s*[-–—_.]?\s*(\d{5})/); if (mn) out.num = 'RECAS-' + mn[1] + '-' + mn[2];
    var a = low.match(/(?:total|importe|montant|amount|cantidad|a payer|pagado|paye)\D{0,18}?(\d{1,5}(?:[.,]\d{1,2})?)/);
    if (a) { var v = num2(a[1]); if (v && v > 0 && v <= 5000) out.montant = v; }
    if (out.montant == null) {
      var best = null, re = /(\d{1,5}(?:[.,]\d{1,2})?)\s*(?:€|eur\b|euros?\b)|(?:€|eur\b)\s*(\d{1,5}(?:[.,]\d{1,2})?)/g, m;
      while ((m = re.exec(low))) { var x = num2(m[1] || m[2]); if (x && x > 0 && x <= 5000 && (best == null || x > best)) best = x; }
      out.montant = best;
    }
    var d = t.match(/\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4}|\d{2})\b/), iso = '';
    if (d) { var dd = +d[1], mm = +d[2], yy = +d[3]; if (yy < 100) yy += 2000; if (dd >= 1 && dd <= 31 && mm >= 1 && mm <= 12) iso = yy + '-' + String(mm).padStart(2, '0') + '-' + String(dd).padStart(2, '0'); }
    else { var d2 = t.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/); if (d2) iso = d2[0]; }
    if (iso) { var ms = Date.parse(iso); if (!isNaN(ms) && ms > Date.now() - 6 * 365 * 864e5 && ms < Date.now() + 2 * 864e5) out.dateRecu = iso; }
    for (var i = 0; i < MOYENS.length; i++) { if (low.indexOf(MOYENS[i][0]) >= 0) { out.moyen = MOYENS[i][1]; break; } }
    return out;
  };

  /* ---------- stockage des reçus (bucket privé « recas-recus ») ---------- */
  function sbUrl() { return window.RECAS_SB_URL; }
  RM.uploadRecu = function (blob) {
    var path = 'incoming/' + rid(20) + '.jpg';
    return fetch(sbUrl() + '/storage/v1/object/recas-recus/' + path, { method: 'POST', headers: { apikey: window.RECAS_SB_KEY, Authorization: 'Bearer ' + window.RECAS_token(), 'Content-Type': 'image/jpeg', 'cache-control': 'max-age=3600' }, body: blob })
      .then(function (r) {
        if (r.ok) return path;
        return r.json().catch(function () { return {}; }).then(function (j) { var e = new Error(j.message || ('HTTP ' + r.status)); e.status = r.status; throw e; });
      });
  };
  var signed = {};
  RM.signedUrl = function (path) {
    var c = signed[path]; if (c && c.t > Date.now()) return Promise.resolve(c.u);
    return fetch(sbUrl() + '/storage/v1/object/sign/recas-recus/' + path, { method: 'POST', headers: { apikey: window.RECAS_SB_KEY, Authorization: 'Bearer ' + window.RECAS_token(), 'Content-Type': 'application/json' }, body: JSON.stringify({ expiresIn: 3600 }) })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) { var u = sbUrl() + '/storage/v1' + j.signedURL; signed[path] = { u: u, t: Date.now() + 3300000 }; return u; });
  };
  function errTxt(e) {
    var s = e && e.status, m = (e && e.message) || 'erreur';
    if (s === 401 || s === 403 || /row-level|policy/i.test(m)) return 'Refusé : le SQL des reçus a-t-il été exécuté (étape 3) ?';
    if (s === 404 || /bucket not found/i.test(m)) return 'Bucket « recas-recus » introuvable : exécutez le SQL des reçus.';
    return m;
  }

  /* ============================================================
     4) ESPACE MEMBRE : envoyer un reçu
     ============================================================ */
  css('.rm-card{margin-top:14px}.rm-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.rm-q{border:1px solid var(--line);border-radius:12px;padding:10px;margin-top:10px;display:flex;gap:12px;flex-wrap:wrap;background:var(--card)}'
    + '.rm-q img{width:96px;height:128px;object-fit:cover;border-radius:8px;border:1px solid var(--line);cursor:zoom-in;background:#eee}.rm-q .f{flex:1;min-width:200px}.rm-q label{font-size:12px;color:var(--muted);display:block;margin-top:6px}'
    + '.rm-q input,.rm-q select{width:100%;padding:7px;border:1px solid var(--line);border-radius:8px}.rm-st{font-size:12px;margin-top:6px;color:var(--muted)}.rm-ok{color:var(--vert,#1b7a39);font-weight:700}.rm-ko{color:var(--rouge,#cf2e2e);font-weight:700}'
    + '.rm-bar{height:6px;background:var(--line);border-radius:6px;overflow:hidden;margin-top:6px}.rm-bar>div{height:100%;width:0;background:var(--vert,#1b7a39);transition:width .2s}');
  var MOYEN_OPTS = ['', 'Virement bancaire', 'Dépôt bancaire', 'Bizum', 'Virement', 'Espèces', 'Western Union', 'Orange Money', 'Wave', 'MoneyGram', 'Ria', 'PayPal', 'Carte', 'Autre'];
  function moyenSelect(cls, val) {
    var v = val || '', has = MOYEN_OPTS.indexOf(v) >= 0, o = MOYEN_OPTS.slice(); if (v && !has) o.push(v);
    return '<select class="' + cls + '">' + o.map(function (m) { return '<option' + (m === v ? ' selected' : '') + '>' + esc(m) + '</option>'; }).join('') + '</select>';
  }

  function ensureMemberBox() {
    var anchor = $('espaceContenu'); if (!anchor) return null;
    var b = $('recuMembre');
    if (!b) { b = document.createElement('div'); b.id = 'recuMembre'; anchor.parentNode.insertBefore(b, anchor.nextSibling); }
    return b;
  }
  var memQ = [];                       // file d'attente de l'adhérent
  var memList = { items: [], cursor: null, done: false, loading: false, sig: '' };

  function memberLoadList(reset) {
    var num = window.__espNum, tel = window.__espTel || '', sig = num + '|' + tel;
    if (reset || memList.sig !== sig) memList = { items: [], cursor: null, done: false, loading: false, sig: sig };
    if (memList.loading || memList.done) return;
    memList.loading = true;
    rpc('recas_space_recus', { p_num: num, p_tel: tel, p_after_k: memList.cursor ? memList.cursor.k : null, p_after_id: memList.cursor ? memList.cursor.id : null, p_limit: 10 })
      .then(function (arr) { arr = arr || []; memList.items = memList.items.concat(arr); if (arr.length) memList.cursor = { k: arr[arr.length - 1]._k, id: arr[arr.length - 1].id }; if (arr.length < 10) memList.done = true; memList.loading = false; RM.renderMember(); })
      .catch(function (e) { memList.loading = false; memList.done = true; memList.err = errTxt(e); RM.renderMember(); });
  }

  RM.renderMember = function () {
    var b = ensureMemberBox(); if (!b) return;
    var m = window.__espNum && window.RDB && RDB.mem(window.__espNum);
    if (!m || isAdmin()) { b.innerHTML = ''; return; }
    var keep = b.querySelector('.rm-queue');
    var h = '<div class="card rm-card"><h4 style="margin:0 0 6px">🧾 Envoyer mon reçu de cotisation</h4>'
      + '<p class="muted" style="font-size:13px;margin:0 0 8px">Photographiez votre reçu ou la preuve de paiement (virement, Bizum, mandat…). Le bureau le vérifie et active votre cotisation. Vous pouvez en envoyer autant que nécessaire.</p>'
      + '<div class="rm-row"><button class="btn gold" onclick="go(\'recu\');RV&&RV.prefill({num:window.__espNum,tel:window.__espPhone})">🧾 Reçu de la banque (PDF, scan, justificatif)</button><button class="btn" onclick="document.getElementById(\'rmMemCam\').click()">📷 Prendre en photo</button><button class="btn alt" onclick="document.getElementById(\'rmMemPick\').click()">🖼️ Choisir des images</button>'
      + (window.RECAS_VAPID_PUBLIC_KEY ? '<button class="btn alt" onclick="RM.enablePush()">🔔 Activer les notifications</button>' : '') + '</div>'
      + '<input type="file" id="rmMemCam" accept="image/*" capture="environment" style="display:none" onchange="RM.memAdd(this)"/>'
      + '<input type="file" id="rmMemPick" accept="image/*" multiple style="display:none" onchange="RM.memAdd(this)"/>'
      + '<div class="rm-queue"></div>'
      + '<h4 style="margin:16px 0 6px">Mes reçus envoyés</h4>'
      + (memList.items.length ? '<div style="overflow-x:auto"><table class="tbl"><thead><tr><th>Date</th><th>Montant</th><th>Moyen</th><th>Statut</th></tr></thead><tbody>'
        + memList.items.map(function (r) { return '<tr><td>' + window.fmtDate(r.date) + '</td><td>' + (r.montant != null ? window.eur(r.montant) : '—') + '</td><td>' + esc(r.moyen || '') + '</td><td><span class="pill ' + (r.statut === 'Validé' ? 'ok' : r.statut === 'Rejeté' ? 'late' : 'wait') + '">' + esc(r.statut) + '</span>' + (r.note ? '<div class="muted" style="font-size:11px">' + esc(r.note) + '</div>' : '') + '</td></tr>'; }).join('')
        + '</tbody></table></div>' + (memList.done ? '' : '<div style="text-align:center;margin-top:8px"><button class="btn sm alt" onclick="RM.memMore()">Voir plus</button></div>')
        : '<p class="muted" style="font-size:13px">' + (memList.loading ? 'Chargement…' : (memList.err || 'Aucun reçu envoyé pour le moment.')) + '</p>')
      + '</div>';
    b.innerHTML = h;
    var q = b.querySelector('.rm-queue'); if (keep && q) { q.replaceWith(keep); }
    if (!memList.sig || memList.sig !== window.__espNum + '|' + (window.__espTel || '')) memberLoadList(true);
    if (window.__pendingShared && window.__pendingShared.length) { var f = window.__pendingShared; window.__pendingShared = null; RM.memAddFiles(f); }
  };
  RM.memMore = function () { memberLoadList(false); };

  function queueRow(root, file, ctx) {
    var row = document.createElement('div'); row.className = 'rm-q';
    row.innerHTML = '<img alt="aperçu"/><div class="f"><div class="rm-st">Préparation de l\'image…</div>'
      + '<div class="fields" style="display:none"><label>Montant (€)</label><input type="number" step="0.01" min="0" class="q-mont" placeholder="ex. 30"/><label>Moyen de paiement</label>' + moyenSelect('q-moy', '') + '<label>Date du reçu</label><input type="date" class="q-date"/></div>'
      + '<div class="rm-bar" style="display:none"><div></div></div><div class="rm-row" style="margin-top:8px"><button class="btn sm q-send" style="display:none">📤 Envoyer</button><button class="btn sm warn q-del">Retirer</button></div></div>';
    root.appendChild(row);
    var st = row.querySelector('.rm-st'), img = row.querySelector('img'), flds = row.querySelector('.fields'), send = row.querySelector('.q-send'), bar = row.querySelector('.rm-bar'), done = false, blob = null, ocrTxt = '';
    function say(t, cls) { st.className = 'rm-st ' + (cls || ''); st.textContent = t; }
    row.querySelector('.q-del').onclick = function () { row.remove(); };
    var gray = !(ctx.color && ctx.color());
    RM.processImage(file, { gray: gray }).then(function (r) {
      blob = r.blob; img.src = URL.createObjectURL(blob); img.onclick = function () { RM.zoom(img.src); };
      flds.style.display = 'block'; send.style.display = 'inline-block'; say('Lecture automatique du reçu…');
      return RM.ocr(blob, function (p) { say('Lecture automatique… ' + Math.round(p * 100) + ' %'); });
    }).then(function (txt) {
      ocrTxt = txt || ''; var p = RM.parse(ocrTxt);
      var mo = row.querySelector('.q-mont'), dt = row.querySelector('.q-date'), my = row.querySelector('.q-moy');
      if (p.montant != null && !mo.value) mo.value = p.montant; if (p.dateRecu && !dt.value) dt.value = p.dateRecu; if (p.moyen && !my.value) { for (var i = 0; i < my.options.length; i++) { if (my.options[i].text === p.moyen) my.selectedIndex = i; } }
      say(ocrTxt ? (p.montant != null ? '✓ Lu automatiquement — vérifiez les valeurs puis envoyez.' : 'Texte lu mais montant non trouvé : saisissez-le puis envoyez.') : 'Lecture automatique indisponible : saisissez le montant puis envoyez.');
    }).catch(function (e) { say('⚠️ ' + e.message, 'rm-ko'); });
    send.onclick = function () {
      if (done || !blob) return;
      var mont = parseFloat(row.querySelector('.q-mont').value);
      if (ctx.needAmount && (!mont || mont <= 0)) { say('Indiquez le montant avant d\'envoyer.', 'rm-ko'); return; }
      send.disabled = true; bar.style.display = 'block'; bar.firstChild.style.width = '25%'; say('Envoi du reçu…');
      RM.uploadRecu(blob).then(function (path) {
        bar.firstChild.style.width = '70%';
        return ctx.submit({ path: path, montant: isNaN(mont) ? null : mont, moyen: row.querySelector('.q-moy').value, dateRecu: row.querySelector('.q-date').value || null, ocr: ocrTxt.slice(0, 3900) });
      }).then(function () { done = true; bar.firstChild.style.width = '100%'; say('✓ Reçu envoyé', 'rm-ok'); send.style.display = 'none'; flds.querySelectorAll('input,select').forEach(function (i) { i.disabled = true; }); if (ctx.after) ctx.after(); })
        .catch(function (e) { send.disabled = false; bar.style.display = 'none'; say('⚠️ ' + errTxt(e), 'rm-ko'); });
    };
    return row;
  }
  RM.memAdd = function (input) { var f = Array.prototype.slice.call(input.files || []); input.value = ''; RM.memAddFiles(f); };
  RM.memAddFiles = function (files) {
    var b = ensureMemberBox(); var root = b && b.querySelector('.rm-queue'); if (!root) { window.__pendingShared = files; return; }
    files.filter(function (f) { return /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic)$/i.test(f.name); }).forEach(function (f) {
      queueRow(root, f, { needAmount: false, submit: function (p) { return rpc('recas_submit_recu', { p_num: window.__espNum, p_tel: window.__espTel || '', p: p }).then(function (r) { if (!r || r.ok === false) throw new Error((r && r.error) || 'Envoi refusé'); return r; }); }, after: function () { memberLoadList(true); } });
    });
  };

  /* ============================================================
     5) ADMIN : scanner en lot + validation des reçus
     ============================================================ */
  css('.rc{display:flex;gap:12px;flex-wrap:wrap;border:1px solid var(--line);border-radius:12px;padding:10px;margin-top:10px;background:var(--card)}.rc img{width:110px;height:150px;object-fit:cover;border-radius:8px;border:1px solid var(--line);cursor:zoom-in;background:#ddd}.rc .f{flex:1;min-width:230px}'
    + '.rc .g{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px;margin-top:6px}.rc label{font-size:12px;color:var(--muted);display:block}.rc input,.rc select{width:100%;padding:7px;border:1px solid var(--line);border-radius:8px}'
    + '.rm-zoom{width:100%;max-height:78vh;object-fit:contain;border-radius:10px}.rm-ocr{font-size:11px;color:var(--muted);max-height:60px;overflow:auto;white-space:pre-wrap;margin-top:4px}');
  var R = { items: [], cursor: null, done: false, loading: false, statut: '', search: '', gen: 0 };
  var obs = null, sentObs = null;

  RM.addTab = function () { return addTab.apply(null, arguments); };
  RM.zoom = function (src) { if (typeof window.modal === 'function') window.modal('<img class="rm-zoom" src="' + esc(src) + '" alt="Reçu"/><div style="margin-top:8px;text-align:right"><button class="btn" onclick="fermerModal()">Fermer</button></div>'); };

  function addTab(key, label, html, onShow, after) {
    var side = document.querySelector('.admin-side'), main = document.querySelector('.admin-main'); if (!side || !main || side.querySelector('[data-adm="' + key + '"]')) return;
    var b = document.createElement('button'); b.setAttribute('data-adm', key); b.innerHTML = label;
    var ref = side.querySelector('[data-adm="' + (after || 'cotis') + '"]'); side.insertBefore(b, ref ? ref.nextSibling : null);
    var p = document.createElement('div'); p.className = 'admin-pane'; p.setAttribute('data-pane', key); p.style.display = 'none'; p.innerHTML = html; main.appendChild(p);
    b.onclick = function () {
      side.querySelectorAll('button').forEach(function (x) { x.classList.remove('active'); }); b.classList.add('active');
      document.querySelectorAll('.admin-pane').forEach(function (q) { q.style.display = q.dataset.pane === key ? 'block' : 'none'; });
      if (onShow) onShow();
    };
    return b;
  }

  function recusPane() {
    return '<div class="card"><h4 style="margin:0 0 6px">🧾 Scanner des reçus</h4>'
      + '<p class="muted" style="font-size:13px;margin:0 0 8px">Photographiez ou choisissez autant de reçus que vous voulez (sans limite). Chacun est nettoyé (effet scan), lu automatiquement puis ajouté à la liste ci-dessous pour validation.</p>'
      + '<div class="rm-row"><button class="btn" onclick="document.getElementById(\'rmAdmCam\').click()">📷 Prendre en photo</button><button class="btn alt" onclick="document.getElementById(\'rmAdmPick\').click()">🖼️ Choisir des images</button>'
      + '<label style="font-size:13px"><input type="checkbox" id="rmAdmColor"/> garder les couleurs</label><label style="font-size:13px"><input type="checkbox" id="rmAdmOcr" checked/> lecture automatique</label></div>'
      + '<input type="file" id="rmAdmCam" accept="image/*" capture="environment" style="display:none" onchange="RM.admAdd(this)"/><input type="file" id="rmAdmPick" accept="image/*" multiple style="display:none" onchange="RM.admAdd(this)"/>'
      + '<div id="rmAdmQ"></div></div>'
      + '<div class="card rm-card"><div class="rm-row"><h4 style="margin:0">Tous les reçus reçus (envoyés par les membres + scannés)</h4><select id="rmFil" onchange="RM.recusFilter()"><option value="">Tous les reçus</option><option>En attente</option><option>Validé</option><option>Rejeté</option></select><button class="btn sm alt" onclick="RM.recusPdf()">📄 Liste PDF</button>'
      + '<input type="search" id="rmSrch" placeholder="🔎 nom, n° RECAS ou réf. RC-…" oninput="RM.recusFilter()" style="flex:1;min-width:160px;padding:8px;border:1px solid var(--line);border-radius:8px"/></div>'
      + '<div id="rmRecus"></div></div>';
  }

  RM.admAdd = function (input) {
    var files = Array.prototype.slice.call(input.files || []); input.value = ''; RM.admAddFiles(files);
  };
  var admQueue = Promise.resolve();
  RM.admAddFiles = function (files) {
    var root = $('rmAdmQ'); if (!root) return;
    var imgs = files.filter(function (f) { return /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic)$/i.test(f.name); });
    if (!imgs.length) { T('Aucune image à scanner'); return; }
    imgs.forEach(function (f) {
      var row = document.createElement('div'); row.className = 'rm-q'; row.innerHTML = '<img alt=""/><div class="f"><div class="rm-st">En file d\'attente…</div><div class="rm-bar"><div></div></div></div>'; root.insertBefore(row, root.firstChild);
      var st = row.querySelector('.rm-st'), bar = row.querySelector('.rm-bar>div'), img = row.querySelector('img');
      admQueue = admQueue.then(function () {
        st.textContent = 'Traitement de l\'image…'; bar.style.width = '15%';
        return RM.processImage(f, { gray: !($('rmAdmColor') && $('rmAdmColor').checked) }).then(function (r) {
          img.src = URL.createObjectURL(r.blob); img.onclick = function () { RM.zoom(img.src); }; bar.style.width = '35%';
          var useOcr = $('rmAdmOcr') && $('rmAdmOcr').checked;
          return (useOcr ? RM.ocr(r.blob, function (p) { st.textContent = 'Lecture automatique… ' + Math.round(p * 100) + ' %'; bar.style.width = (35 + p * 40) + '%'; }) : Promise.resolve('')).then(function (txt) {
            var p = RM.parse(txt); st.textContent = 'Envoi…'; bar.style.width = '80%';
            return RM.uploadRecu(r.blob).then(function (path) {
              return rpc('recas_add_recu', { p: { path: path, num: p.num, montant: p.montant, moyen: p.moyen, dateRecu: p.dateRecu || null, ocr: (txt || '').slice(0, 3900) } });
            });
          });
        }).then(function () { bar.style.width = '100%'; st.className = 'rm-st rm-ok'; st.textContent = '✓ Ajouté à la liste des reçus à valider'; setTimeout(function () { row.remove(); }, 6000); if (window.RDB && RDB.refreshStats) RDB.refreshStats(); RM.recusReload(); })
          .catch(function (e) { st.className = 'rm-st rm-ko'; st.textContent = '⚠️ ' + errTxt(e); });
      });
    });
  };

  RM.recusFilter = function () {
    var f = $('rmFil'), s = $('rmSrch'); R.statut = f ? f.value : ''; R.search = s ? s.value : '';
    clearTimeout(RM._ft); RM._ft = setTimeout(RM.recusReload, 250);
  };
  RM.recusReload = function () { R.items = []; R.cursor = null; R.done = false; R.loading = false; R.gen++; recusMore(); };
  function recusMore() {
    if (R.loading || R.done || !isAdmin()) return;
    R.loading = true; var gen = R.gen;
    rpc('recas_list_recus', { p_statut: R.statut, p_search: R.search, p_after_k: R.cursor ? R.cursor.k : null, p_after_id: R.cursor ? R.cursor.id : null, p_limit: 20 })
      .then(function (arr) { if (gen !== R.gen) return; arr = arr || []; R.items = R.items.concat(arr); if (arr.length) R.cursor = { k: arr[arr.length - 1]._k, id: arr[arr.length - 1].id }; if (arr.length < 20) R.done = true; R.loading = false; recusRender(); })
      .catch(function (e) { if (gen !== R.gen) return; R.loading = false; R.done = true; R.err = errTxt(e); recusRender(); });
  }
  function recusRender() {
    var el = $('rmRecus'); if (!el) return;
    var nums = []; R.items.forEach(function (r) { if (r.num && !(window.RDB && RDB.mem(r.num))) nums.push(r.num); });
    if (nums.length && window.RDB) RDB.need(nums).then(function () { recusNames(); });
    el.innerHTML = (R.items.map(function (r) {
      var pend = r.statut === 'En attente', cls = r.statut === 'Validé' ? 'ok' : r.statut === 'Rejeté' ? 'late' : 'wait';
      var isPdf = r.mime === 'application/pdf' || /\.pdf$/i.test(r.path || '');
      var thumb = isPdf ? '<a class="rc-pdf" href="#" data-path="' + esc(r.path) + '" title="Ouvrir le PDF">📕<br>PDF<br><small>ouvrir</small></a>' : '<img data-path="' + esc(r.path) + '" alt="Reçu" src="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=="/>';
      var decl = (r.nomDecl || r.prenomDecl || r.telDecl || r.refPaiement || r.ref) ? '<div class="muted" style="font-size:12px;margin-top:4px">Réf. <strong>' + esc(r.ref) + '</strong>' + (r.nomDecl || r.prenomDecl ? ' · déclaré : ' + esc((r.prenomDecl + ' ' + r.nomDecl).trim()) : '') + (r.telDecl ? ' · ☎ ' + esc(r.telDecl) : '') + (r.refPaiement ? ' · libellé : ' + esc(r.refPaiement) : '') + '</div>' : '';
      var alerte = r.alerte ? '<div class="rm-ko" style="font-size:12px;margin-top:4px">⚠️ ' + esc(r.alerte) + '</div>' : '';
      return '<div class="rc" data-id="' + esc(r.id) + '">' + thumb + '<div class="f">'
        + '<div class="rm-row"><strong class="rc-name">' + esc(r.nom || 'Adhérent à identifier') + '</strong><span class="pill ' + cls + '">' + esc(r.statut) + '</span><span class="muted" style="font-size:12px">' + window.fmtDate(r.date) + (r.source === 'membre' ? ' · envoyé par l\'adhérent' : '') + '</span></div>' + decl + alerte
        + (pend ? '<div class="g"><div><label>N° adhérent</label><input class="rc-num" value="' + esc(r.num) + '" placeholder="RECAS-2026-00001" oninput="RM.recusNum(this)"/></div>'
          + '<div><label>Montant (€)</label><input class="rc-mont" type="number" step="0.01" min="0" value="' + (r.montant != null ? esc(r.montant) : '') + '"/></div>'
          + '<div><label>Moyen</label>' + moyenSelect('rc-moy', r.moyen) + '</div></div>'
          + (r.ocr ? '<details><summary class="muted" style="font-size:11px;cursor:pointer">Texte lu</summary><div class="rm-ocr">' + esc(r.ocr) + '</div></details>' : '')
          + '<div class="rm-row" style="margin-top:8px"><button class="btn sm" onclick="RM.recuValider(\'' + esc(r.id) + '\',this)">✓ Valider la cotisation</button><button class="btn sm alt" onclick="RM.recuRejeter(\'' + esc(r.id) + '\')">✗ Rejeter</button><button class="btn sm warn" onclick="RM.recuSupp(\'' + esc(r.id) + '\')">🗑️</button></div>'
          : '<div class="muted" style="font-size:13px;margin-top:6px">' + esc(r.num || '') + ' · ' + (r.montant != null ? window.eur(r.montant) : '—') + ' · ' + esc(r.moyen || '') + (r.note ? ' · ' + esc(r.note) : '') + '</div>'
            + '<div class="rm-row" style="margin-top:8px"><button class="btn sm warn" onclick="RM.recuSupp(\'' + esc(r.id) + '\')">🗑️ Supprimer</button></div>')
        + '<div class="rm-row" style="margin-top:6px"><button class="btn sm alt" onclick="RM.recuDl(\'' + esc(r.id) + '\')">⬇️ Télécharger le reçu</button></div><div class="rm-st" data-msg></div></div></div>';
    }).join('') || '<p class="muted" style="margin-top:10px">' + (R.loading ? 'Chargement…' : (R.err || 'Aucun reçu.')) + '</p>')
      + (R.done ? '' : '<div class="rm-sent" style="text-align:center;padding:12px"><span class="inf-spin"></span></div>');
    recusNames(); watchImgs(); bindPdf(); watchSentinel();
  }
  function recusNames() {
    document.querySelectorAll('#rmRecus .rc').forEach(function (c) {
      var inp = c.querySelector('.rc-num'); if (!inp) return; var m = window.RDB && RDB.mem(inp.value); var n = c.querySelector('.rc-name');
      if (m && n) n.textContent = ((m.prenom || '') + ' ' + (m.nom || '')).trim();
    });
  }
  RM.recusNum = function (inp) {
    var v = (inp.value || '').trim().toUpperCase(), c = inp.closest('.rc'), n = c && c.querySelector('.rc-name');
    if (v.length >= 10 && window.RDB) RDB.need(v).then(function (r) { if (r[0] && n) n.textContent = ((r[0].prenom || '') + ' ' + (r[0].nom || '')).trim(); else if (n) n.textContent = 'Adhérent introuvable'; });
  };
  function watchImgs() {
    if (!('IntersectionObserver' in window)) return;
    if (!obs) obs = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (!e.isIntersecting) return; var im = e.target; obs.unobserve(im); var p = im.getAttribute('data-path'); if (!p) return;
        RM.signedUrl(p).then(function (u) { im.src = u; im.onclick = function () { RM.zoom(u); }; }).catch(function () { im.alt = 'image indisponible'; }); });
    }, { rootMargin: '200px' });
    document.querySelectorAll('#rmRecus img[data-path]').forEach(function (im) { if (!im.dataset.w) { im.dataset.w = 1; obs.observe(im); } });
  }
  function bindPdf() {
    document.querySelectorAll('#rmRecus .rc-pdf').forEach(function (a) {
      if (a.dataset.b) return; a.dataset.b = 1;
      a.onclick = function (ev) { ev.preventDefault(); var w = window.open('', '_blank'); RM.signedUrl(a.dataset.path).then(function (u) { if (w) w.location = u; else location.href = u; }).catch(function () { if (w) w.close(); T('⚠️ PDF indisponible'); }); };
    });
  }
  function watchSentinel() {
    var s = document.querySelector('#rmRecus .rm-sent'); if (!s || !('IntersectionObserver' in window)) return;
    if (sentObs) sentObs.disconnect(); sentObs = new IntersectionObserver(function (es) { if (es[0].isIntersecting) recusMore(); }, { rootMargin: '300px' }); sentObs.observe(s);
  }
  RM.recuDl = function (id) {
    var r = R.items.filter(function (x) { return x.id === id; })[0]; if (!r) return;
    var ext = r.mime === 'application/pdf' || /\.pdf$/i.test(r.path || '') ? 'pdf' : 'jpg', nm = 'recu-' + (r.ref || r.num || 'sans-ref') + '.' + ext;
    RM.signedUrl(r.path).then(function (u) { return fetch(u).then(function (x) { return x.blob(); }); }).then(function (b) {
      var a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = nm; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
    }).catch(function () { T('⚠️ Téléchargement impossible'); });
  };
  RM.recusPdf = function () {
    if (!window.RD) { T('PDF indisponible'); return; } T('Préparation du PDF…');
    var rows = [], cur = null;
    (function next() { return rpc('recas_list_recus', { p_statut: R.statut, p_search: R.search, p_after_k: cur ? cur.k : null, p_after_id: cur ? cur.id : null, p_limit: 200 }).then(function (a) { a = a || []; a.forEach(function (r) { rows.push([window.fmtDate(r.date), r.ref || '', r.num || '', ((r.prenomDecl || '') + ' ' + (r.nomDecl || r.nom || '')).trim(), r.telDecl || '', r.montant != null ? String(r.montant) : '', r.statut]); }); if (a.length === 200 && rows.length < 5000) { cur = { k: a[199]._k, id: a[199].id }; return next(); } }); })()
      .then(function () { return RD.table('Reçus des membres', ['Date', 'Réf.', 'N° adhérent', 'Nom', 'Téléphone', 'Montant (€)', 'Statut'], rows, 'RECAS-recus-' + new Date().toISOString().slice(0, 10) + '.pdf'); })
      .catch(function (e) { T('⚠️ ' + errTxt(e)); });
  };
  function card(id) { return document.querySelector('#rmRecus .rc[data-id="' + id + '"]'); }
  function msg(id, t, cls) { var c = card(id), m = c && c.querySelector('[data-msg]'); if (m) { m.className = 'rm-st ' + (cls || ''); m.textContent = t; } }
  RM.recuValider = function (id, btn) {
    var c = card(id); if (!c) return;
    var p = { num: c.querySelector('.rc-num').value.trim().toUpperCase(), montant: c.querySelector('.rc-mont').value, moyen: c.querySelector('.rc-moy').value };
    if (!p.montant || +p.montant <= 0) { msg(id, 'Indiquez le montant.', 'rm-ko'); return; }
    if (!p.num) { msg(id, 'Indiquez le n° d\'adhérent.', 'rm-ko'); return; }
    btn.disabled = true; msg(id, 'Validation…');
    rpc('recas_valider_recu', { p_id: id, p: p }).then(function (r) {
      T('✓ Cotisation confirmée — membre à jour'); if (window.RDB) { RDB.refreshStats && RDB.refreshStats(); RDB.refreshAll(); }
      R.items = R.items.filter(function (x) { return x.id !== id; }); if (R.statut === '') { RM.recusReload(); } else recusRender();
    }).catch(function (e) { btn.disabled = false; msg(id, '⚠️ ' + errTxt(e), 'rm-ko'); });
  };
  RM.recuRejeter = function (id) {
    var note = prompt('Motif du rejet (visible par l\'adhérent) :', 'Reçu illisible'); if (note === null) return;
    rpc('recas_rejeter_recu', { p_id: id, p_note: note }).then(function () { T('Reçu rejeté'); if (window.RDB && RDB.refreshStats) RDB.refreshStats(); RM.recusReload(); }).catch(function (e) { msg(id, '⚠️ ' + errTxt(e), 'rm-ko'); });
  };
  RM.recuSupp = function (id) {
    if (!confirm('Supprimer ce reçu et son image ?')) return;
    rpc('recas_del_recu', { p_id: id }).then(function (r) {
      if (r && r.path) fetch(sbUrl() + '/storage/v1/object/recas-recus/' + r.path, { method: 'DELETE', headers: { apikey: window.RECAS_SB_KEY, Authorization: 'Bearer ' + window.RECAS_token() } }).catch(function () { });
      T('Reçu supprimé'); if (window.RDB && RDB.refreshStats) RDB.refreshStats(); RM.recusReload();
    }).catch(function (e) { msg(id, '⚠️ ' + errTxt(e), 'rm-ko'); });
  };

  /* ============================================================
     6) QR CODE : carte d'adhérent + vérification + scanner
     ============================================================ */
  var QR_LIB = 'vendor/qrcode.js', JSQR_LIB = 'vendor/jsQR.js';
  RM.siteUrl = function () { return location.origin + '/'; };
  RM.qrUrl = function (num) { return RM.siteUrl() + '?verif=' + encodeURIComponent(num); };
  RM.qrPng = function (text, px) {
    return loadScript(QR_LIB).then(function () {
      var q = window.qrcode(0, 'M'); q.addData(text); q.make();
      var n = q.getModuleCount(), cell = Math.max(4, Math.floor((px || 320) / (n + 8))), size = cell * (n + 8), cv = document.createElement('canvas'); cv.width = cv.height = size;
      var cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, size, size); cx.fillStyle = '#000';
      for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) if (q.isDark(r, c)) cx.fillRect((c + 4) * cell, (r + 4) * cell, cell, cell);
      return cv.toDataURL('image/png');
    });
  };
  RM.verifier = function (num) {
    num = String(num || '').trim().toUpperCase();
    return rpc('recas_verify_public', { p_num: num, p_days: Math.round((typeof window.periodeMs === 'function' ? window.periodeMs() : 366 * 864e5) / 864e5) }).then(function (v) {
      if (!v) return '<h3>❌ Carte non reconnue</h3><p>Aucun adhérent RECAS ne correspond à <strong>' + esc(num) + '</strong>.</p>';
      return '<h3>' + (v.aJour ? '✅ Adhérent à jour' : '⚠️ Cotisation en retard') + '</h3><p style="font-size:18px;margin:4px 0"><strong>' + esc(v.nom) + '</strong></p><p class="muted">' + esc(v.num) + (v.pays ? ' · ' + esc(v.pays) : '') + '<br/>Membre depuis ' + window.fmtDate(v.depuis) + (v.derniereCotis > 86400000 ? '<br/>Dernière cotisation : ' + window.fmtDate(v.derniereCotis) : '') + '</p>';
    });
  };
  function verifPane() {
    return '<div class="card"><h4 style="margin:0 0 6px">🔑 Code personnel d\'un adhérent</h4><p class="muted" style="font-size:13px;margin:0 0 8px">Code oublié ou compte bloqué : réinitialisez-le. L\'adhérent recréera son code avec son téléphone.</p><div class="rm-row"><input id="rmPinNum" placeholder="RECAS-2026-00001" style="flex:1;min-width:160px;padding:8px;border:1px solid var(--line);border-radius:8px"/><button class="btn sm warn" onclick="RM.resetPin()">Réinitialiser</button></div><div id="rmPinOut" class="rm-st"></div></div>'
      + '<div class="card" style="margin-top:12px"><h4 style="margin:0 0 6px">🔳 Vérifier une carte d\'adhérent</h4><p class="muted" style="font-size:13px;margin:0 0 8px">Scannez le QR code de la carte, ou saisissez le numéro.</p>'
      + '<div class="rm-row"><button class="btn" onclick="RM.scanStart()">📷 Scanner un QR code</button><button class="btn alt" onclick="RM.scanStop()">Arrêter</button><input id="rmVerNum" placeholder="RECAS-2026-00001" style="padding:8px;border:1px solid var(--line);border-radius:8px"/><button class="btn alt" onclick="RM.verifManual()">Vérifier</button></div>'
      + '<video id="rmVid" playsinline muted style="display:none;width:100%;max-width:420px;margin-top:10px;border-radius:12px;background:#000"></video><canvas id="rmCv" style="display:none"></canvas><div id="rmVerOut" style="margin-top:10px"></div></div>';
  }
  var scan = { stream: null, raf: 0, last: '' };
  RM.resetMember = function () { memList = { items: [], cursor: null, done: false, loading: false, sig: '' }; };
  RM.resetPin = function () {
    var n = (($('rmPinNum') || {}).value || '').trim().toUpperCase(), o = $('rmPinOut'); if (!n) return;
    if (!confirm('Réinitialiser le code personnel de ' + n + ' ? L\'adhérent devra recréer son code avec son téléphone.')) return;
    rpc('recas_reset_pin', { p_num: n }).then(function (ok) { if (o) { o.className = 'rm-st ' + (ok ? 'rm-ok' : 'rm-ko'); o.textContent = ok ? '✓ Code réinitialisé. L\'adhérent peut se reconnecter avec son téléphone.' : '⚠️ Adhérent introuvable.'; } })
      .catch(function (e) { if (o) { o.className = 'rm-st rm-ko'; o.textContent = '⚠️ ' + errTxt(e); } });
  };
  RM.verifManual = function () { var v = ($('rmVerNum') || {}).value; if (v) RM.showVerif(v); };
  RM.showVerif = function (num) {
    var out = $('rmVerOut'); if (out) out.innerHTML = '<p class="muted">Vérification…</p>';
    RM.verifier(num).then(function (h) { if (out) out.innerHTML = '<div class="card">' + h + '</div>'; }).catch(function (e) { if (out) out.innerHTML = '<p class="rm-ko">⚠️ ' + esc(e.message) + '</p>'; });
  };
  function numFromQr(txt) { var m = String(txt || '').match(/RECAS-\d{4}-\d{5}/i); return m ? m[0].toUpperCase() : ''; }
  RM.scanStart = function () {
    RM.scanStop();
    loadScript(JSQR_LIB).then(function () { return navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }); }).then(function (st) {
      scan.stream = st; var v = $('rmVid'); v.srcObject = st; v.style.display = 'block'; return v.play();
    }).then(function () {
      var v = $('rmVid'), cv = $('rmCv'), cx = cv.getContext('2d', { willReadFrequently: true });
      (function loop() {
        if (!scan.stream) return;
        if (v.videoWidth) { cv.width = v.videoWidth; cv.height = v.videoHeight; cx.drawImage(v, 0, 0); var im = cx.getImageData(0, 0, cv.width, cv.height), code = window.jsQR(im.data, im.width, im.height, { inversionAttempts: 'dontInvert' });
          if (code && code.data) { var n = numFromQr(code.data); if (n && n !== scan.last) { scan.last = n; if (navigator.vibrate) navigator.vibrate(60); RM.showVerif(n); } } }
        scan.raf = requestAnimationFrame(loop);
      })();
    }).catch(function (e) { T('⚠️ Caméra indisponible : ' + e.message); });
  };
  RM.scanStop = function () {
    cancelAnimationFrame(scan.raf); if (scan.stream) { scan.stream.getTracks().forEach(function (t) { t.stop(); }); scan.stream = null; } scan.last = '';
    var v = $('rmVid'); if (v) { v.srcObject = null; v.style.display = 'none'; }
  };
  /* décodage d'une image (utilisé par les tests et par « QR depuis une photo ») */
  RM.decodeQr = function (imageData) { return loadScript(JSQR_LIB).then(function () { var c = window.jsQR(imageData.data, imageData.width, imageData.height); return c ? c.data : null; }); };

  /* ============================================================
     7) PARTAGE (Web Share) + RÉCEPTION de fichiers partagés vers l'appli
     ============================================================ */
  RM.share = function (o) {
    o = o || {};
    var data = { title: o.title || 'RECAS', text: o.text || '', url: o.url || location.href };
    function fallback() {
      var link = data.url; if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(link).then(function () { T('🔗 Lien copié'); }).catch(function () { window.prompt('Copiez ce lien :', link); }); } else window.prompt('Copiez ce lien :', link);
    }
    if (o.fileUrl && navigator.canShare) {
      return fetch(o.fileUrl).then(function (r) { return r.blob(); }).then(function (b) {
        var f = new File([b], o.fileName || 'recas', { type: b.type || o.mime || 'application/octet-stream' });
        if (navigator.canShare({ files: [f] })) return navigator.share({ files: [f], title: data.title, text: data.text });
        return navigator.share ? navigator.share(data) : fallback();
      }).catch(function (e) { if (e && e.name === 'AbortError') return; return navigator.share ? navigator.share(data).catch(function () { }) : fallback(); });
    }
    if (navigator.share) return navigator.share(data).catch(function (e) { if (!e || e.name !== 'AbortError') fallback(); });
    fallback(); return Promise.resolve();
  };
  window.partagerMedia = function (url, titre, mime, name) { RM.share({ title: titre || 'RECAS', text: titre || 'RECAS — Solidarité africaine de Tolède', url: url, fileUrl: /^(image|video)/.test(mime || '') && (mime || '').indexOf('video') < 0 ? url : null, fileName: name, mime: mime }); };

  function handleShared() {
    if (!/[?&]shared=1/.test(location.search) || !window.caches) return;
    caches.open('recas-share').then(function (c) {
      return c.keys().then(function (ks) {
        return Promise.all(ks.map(function (k) { return c.match(k).then(function (r) { return r.blob().then(function (b) { var nm = decodeURIComponent(k.url.split('/').pop().replace(/^\d+-/, '')) || 'partage'; return new File([b], nm, { type: b.type }); }); }); }))
          .then(function (files) { return Promise.all(ks.map(function (k) { return c.delete(k); })).then(function () { return files; }); });
      });
    }).then(function (files) {
      history.replaceState(null, '', location.pathname + location.hash); if (!files.length) return;
      RM._shared = files;
      var imgs = files.filter(function (f) { return /^image\//.test(f.type); }).length;
      var h = '<h3>📥 ' + files.length + ' fichier(s) reçu(s)</h3><p class="muted" style="font-size:13px">Que voulez-vous en faire ?</p><div class="rm-row">'
        + '<button class="btn" onclick="RM.sharedAsRecus()">🧾 Envoyer comme reçu de cotisation</button>'
        + (isAdmin() ? '<button class="btn alt" onclick="RM.sharedToAlbum()">🖼️ Ajouter à un album</button>' : '') + '<button class="btn warn" onclick="fermerModal()">Annuler</button></div>';
      if (typeof window.modal === 'function') window.modal(h);
    }).catch(function () { });
  }
  RM.sharedAsRecus = function () {
    window.fermerModal && window.fermerModal(); var f = RM._shared || [];
    if (isAdmin()) { window.go('admin'); var b = document.querySelector('.admin-side [data-adm="recus"]'); if (b) b.click(); RM.admAddFiles(f); }
    else { window.__pendingShared = f; window.go('espace'); T('Saisissez votre n° d\'adhérent et votre téléphone, puis touchez « Consulter » : vos images sont prêtes à être envoyées.'); }
  };
  RM.sharedToAlbum = function () {
    var als = (window.state && window.state.albums) || [];
    if (!als.length) { T('Créez d\'abord un album (Admin → Médias)'); return; }
    window.fermerModal && window.fermerModal();
    window.modal('<h3>Ajouter à un album</h3><select id="rmAlb" style="width:100%;padding:8px">' + als.map(function (a) { return '<option value="' + esc(a.id) + '">' + esc(a.titre) + '</option>'; }).join('') + '</select><div class="rm-row" style="margin-top:10px"><button class="btn" onclick="RM.sharedToAlbumGo()">Envoyer</button><button class="btn warn" onclick="fermerModal()">Annuler</button></div>');
  };
  RM.sharedToAlbumGo = function () { var id = $('rmAlb').value; window.fermerModal(); if (window.envoyerMedias) window.envoyerMedias(id, RM._shared || []); };

  /* ============================================================
     8) NOTIFICATIONS PUSH
     ============================================================ */
  function b64u(s) { var p = '='.repeat((4 - s.length % 4) % 4), b = (s + p).replace(/-/g, '+').replace(/_/g, '/'), r = atob(b), o = new Uint8Array(r.length); for (var i = 0; i < r.length; i++) o[i] = r.charCodeAt(i); return o; }
  RM.enablePush = function () {
    var key = window.RECAS_VAPID_PUBLIC_KEY;
    if (!key) { T('Notifications non configurées (clé VAPID manquante).'); return Promise.resolve(); }
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !window.Notification) { T('Ce navigateur ne gère pas les notifications. Sur iPhone : installez d\'abord l\'application sur l\'écran d\'accueil.'); return Promise.resolve(); }
    return Notification.requestPermission().then(function (p) {
      if (p !== 'granted') { T('Notifications refusées par le navigateur.'); return; }
      return navigator.serviceWorker.ready.then(function (reg) { return reg.pushManager.getSubscription().then(function (s) { return s || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(key) }); }); })
        .then(function (sub) { var j = sub.toJSON(); j.num = window.__espNum || ''; return rpc('recas_push_subscribe', { p: j }); }).then(function () { T('🔔 Notifications activées'); });
    }).catch(function (e) { T('⚠️ Notifications : ' + e.message); });
  };
  function notifPane() {
    return '<div class="card"><h4 style="margin:0 0 6px">🔔 Envoyer une notification</h4><p class="muted" style="font-size:13px">Abonnés : <strong id="rmPushN">…</strong>. Le message arrive sur les téléphones des membres qui ont activé les notifications.</p>'
      + '<label class="muted" style="font-size:12px">Titre</label><input id="rmNT" maxlength="60" value="RECAS" style="width:100%;padding:8px;border:1px solid var(--line);border-radius:8px"/>'
      + '<label class="muted" style="font-size:12px">Message</label><textarea id="rmNB" maxlength="180" rows="3" style="width:100%;padding:8px;border:1px solid var(--line);border-radius:8px" placeholder="Ex. Rappel : la cotisation annuelle est à régler avant le 31 janvier."></textarea>'
      + '<div class="rm-row" style="margin-top:8px"><button class="btn" onclick="RM.pushSend()">📤 Envoyer à tous</button></div><div class="rm-st" id="rmNMsg"></div></div>';
  }
  RM.pushSend = function () {
    var t = $('rmNT').value.trim(), b = $('rmNB').value.trim(), m = $('rmNMsg'); if (!b) { m.textContent = 'Écrivez un message.'; return; }
    if (!confirm('Envoyer cette notification à tous les abonnés ?')) return;
    m.textContent = 'Envoi…';
    fetch(sbUrl() + '/functions/v1/send-push', { method: 'POST', headers: { apikey: window.RECAS_SB_KEY, Authorization: 'Bearer ' + window.RECAS_token(), 'Content-Type': 'application/json' }, body: JSON.stringify({ title: t, body: b, url: './' }) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status + ' — la fonction « send-push » est-elle déployée ?')); m.className = 'rm-st rm-ok'; m.textContent = '✓ Envoyé à ' + (j.sent != null ? j.sent : '?') + ' appareil(s)' + (j.failed ? ' (' + j.failed + ' échec)' : ''); }); })
      .catch(function (e) { m.className = 'rm-st rm-ko'; m.textContent = '⚠️ ' + e.message; });
  };

  /* ============================================================
     9) RECHERCHE RAPIDE (Ctrl+K)
     ============================================================ */
  css('#rmPal{position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:99997;display:none;align-items:flex-start;justify-content:center;padding-top:10vh}#rmPal .b{width:min(560px,94vw);background:var(--card);color:var(--text);border-radius:14px;box-shadow:0 20px 60px rgba(0,0,0,.4);overflow:hidden}'
    + '#rmPal input{width:100%;border:0;border-bottom:1px solid var(--line);padding:14px 16px;font-size:16px;background:transparent;color:var(--text);outline:0}#rmPal .l{max-height:50vh;overflow:auto}#rmPal .i{padding:10px 16px;cursor:pointer;display:flex;gap:10px;align-items:center}#rmPal .i:hover,#rmPal .i.on{background:var(--bg-alt)}#rmPal .i small{color:var(--muted);margin-left:auto}');
  var pal = { items: [], idx: 0, t: 0 };
  function palItems(q) {
    var ql = q.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''), out = [];
    document.querySelectorAll('nav.menu button[data-page]').forEach(function (b) { var tx = b.textContent.trim(); if (!ql || tx.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').indexOf(ql) >= 0) out.push({ ic: '📄', t: tx, s: 'Page', f: function () { window.go(b.dataset.page); } }); });
    if (isAdmin()) document.querySelectorAll('.admin-side button').forEach(function (b) { var tx = b.textContent.trim(); if (ql && tx.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').indexOf(ql) >= 0) out.push({ ic: '⚙️', t: tx, s: 'Admin', f: function () { window.go('admin'); b.click(); } }); });
    [['🌙', 'Mode sombre / clair', function () { RM.toggleTheme(); }], ['📲', 'Installer l\'application', function () { if (window.installerApp) window.installerApp(); else T('Utilisez le menu du navigateur : « Installer l\'application »'); }]]
      .forEach(function (a) { if (!ql || a[1].toLowerCase().indexOf(ql) >= 0) out.push({ ic: a[0], t: a[1], s: 'Action', f: a[2] }); });
    return out;
  }
  function palRender() {
    var l = $('rmPalL'); if (!l) return;
    l.innerHTML = pal.items.map(function (it, i) { return '<div class="i' + (i === pal.idx ? ' on' : '') + '" data-i="' + i + '"><span>' + it.ic + '</span><span>' + esc(it.t) + '</span><small>' + esc(it.s) + '</small></div>'; }).join('') || '<div class="i muted">Aucun résultat</div>';
    l.querySelectorAll('.i[data-i]').forEach(function (e) { e.onclick = function () { palPick(+e.dataset.i); }; });
  }
  function palPick(i) { var it = pal.items[i]; if (!it) return; RM.paletteClose(); it.f(); }
  function palQuery(q) {
    pal.base = palItems(q); pal.items = pal.base.slice(); pal.idx = 0; palRender();
    clearTimeout(pal.t); if (q.trim().length < 2 || !sb) return;
    pal.t = setTimeout(function () {
      rpc('recas_list_membres', { p_search: q, p_filter: '', p_after_k: null, p_after_n: null, p_limit: 6, p_days: 366 }).then(function (arr) {
        if (($('rmPalI') || {}).value !== q) return;
        var mem = (arr || []).map(function (m) { return { ic: '👤', t: ((m.prenom || '') + ' ' + (m.nom || '')).trim(), s: m.num, f: function () { if (isAdmin() && window.editMembre) { window.go('admin'); window.editMembre(m.num); } else RM.verifier(m.num).then(function (h) { window.modal(h + '<div style="margin-top:10px"><button class="btn" onclick="fermerModal()">Fermer</button></div>'); }); } }; });
        pal.items = pal.base.concat(mem); palRender();
      }).catch(function () { });
    }, 250);
  }
  RM.palette = function () {
    var p = $('rmPal');
    if (!p) { p = document.createElement('div'); p.id = 'rmPal'; p.innerHTML = '<div class="b"><input id="rmPalI" placeholder="Rechercher une page, un adhérent, une action…" autocomplete="off"/><div class="l" id="rmPalL"></div></div>'; document.body.appendChild(p);
      p.addEventListener('mousedown', function (e) { if (e.target === p) RM.paletteClose(); });
      var inp = p.querySelector('input'); inp.addEventListener('input', function () { palQuery(inp.value); });
      inp.addEventListener('keydown', function (e) { if (e.key === 'Escape') RM.paletteClose(); else if (e.key === 'ArrowDown') { pal.idx = Math.min(pal.items.length - 1, pal.idx + 1); palRender(); e.preventDefault(); } else if (e.key === 'ArrowUp') { pal.idx = Math.max(0, pal.idx - 1); palRender(); e.preventDefault(); } else if (e.key === 'Enter') palPick(pal.idx); }); }
    p.style.display = 'flex'; var i = $('rmPalI'); i.value = ''; palQuery(''); setTimeout(function () { i.focus(); }, 30);
  };
  RM.paletteClose = function () { var p = $('rmPal'); if (p) p.style.display = 'none'; };
  document.addEventListener('keydown', function (e) { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); RM.palette(); } });

  /* ============================================================
     10) BRANCHEMENTS : onglets admin, tableau de bord, espace membre, liens
     ============================================================ */
  function dashboard() {
    var g = document.querySelector('[data-pane="apercu"] .grid.c4'); if (!g || $('aKpiRecus')) return;
    g.insertAdjacentHTML('beforeend', '<div class="stat" style="cursor:pointer" onclick="document.querySelector(\'.admin-side [data-adm=recus]\').click()"><div><div class="n" id="aKpiRecus">0</div><div class="l">Reçus à valider</div></div></div><div class="stat"><div><div class="n" id="aKpiAtt">0</div><div class="l">Cotisations en attente</div></div></div>');
  }
  function updKpi() {
    var s = (window.RDB && RDB.stats) || {}, a = $('aKpiRecus'), b = $('aKpiAtt'); if (a) a.textContent = (s.recusAttente || 0).toLocaleString('fr-FR'); if (b) b.textContent = (s.attente || 0).toLocaleString('fr-FR');
    var tab = document.querySelector('.admin-side [data-adm="recus"]'); if (tab) tab.innerHTML = '🧾 Reçus des membres' + (s.recusAttente ? ' <span class="pill late" style="font-size:11px">' + s.recusAttente + '</span>' : '');
  }
  var lastRecus = -1;
  function adminUi() {
    if (!isAdmin()) return;
    addTab('verif', '🔳 Vérifier une carte', verifPane(), function () { });
    addTab('recus', '🧾 Reçus des membres', recusPane(), function () { RM.recusReload(); });
    if (window.RECAS_VAPID_PUBLIC_KEY) addTab('notif', '🔔 Notifications', notifPane(), function () { rpc('recas_push_count').then(function (n) { var e = $('rmPushN'); if (e) e.textContent = n; }).catch(function () { }); });
    dashboard(); updKpi();
    var n = (window.RDB && RDB.stats && RDB.stats.recusAttente) || 0;
    if (lastRecus >= 0 && n !== lastRecus && document.querySelector('[data-pane="recus"]') && document.querySelector('[data-pane="recus"]').style.display === 'block') RM.recusReload();
    lastRecus = n;
  }
  function hooks() {
    var oa = window.renderAdmin; if (typeof oa === 'function') window.renderAdmin = function () { oa.apply(this, arguments); try { adminUi(); } catch (e) { console.warn(e); } };
    var oe = window.renderEspace; if (typeof oe === 'function') window.renderEspace = function () { oe.apply(this, arguments); try { RM.renderMember(); } catch (e) { console.warn(e); } };
    var oo = window.ouvrirEspace; if (typeof oo === 'function') window.ouvrirEspace = function () { memList.sig = ''; return oo.apply(this, arguments); };
    window.RECAS_onAdmin && window.RECAS_onAdmin(function (now) { if (!now) { RM.scanStop(); var p = document.querySelector('[data-pane="recus"]'); } });
    var op = window.go; if (typeof op === 'function') window.go = function (p) { if (p !== 'admin') RM.scanStop(); return op.apply(this, arguments); };
  }
  function deepLinks() {
    var q = new URLSearchParams(location.search), v = q.get('verif'), g = q.get('go');
    if (g && document.getElementById('page-' + g)) setTimeout(function () { window.go(g); }, 50);
    if (v && /^RECAS-\d{4}-\d{5}$/i.test(v)) setTimeout(function () { RM.verifier(v).then(function (h) { if (typeof window.modal === 'function') window.modal(h + '<div style="margin-top:10px"><button class="btn" onclick="fermerModal()">Fermer</button></div>'); history.replaceState(null, '', location.pathname + location.hash); }).catch(function () { }); }, 400);
    handleShared();
  }

  function init() { tools(); netBanner(); hooks(); deepLinks(); setInterval(function () { try { if (isAdmin()) { updKpi(); adminUi(); } } catch (e) { } }, 4000); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  console.log('RECAS : fonctions modernes prêtes (scan de reçus, QR, partage, mode sombre, recherche).');
})();
