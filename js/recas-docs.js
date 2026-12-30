/* ============================================================
   RECAS — recas-docs.js  ·  PDF partout, formulaire de décès signé,
   Documents (archive privée), scanner de documents, caméra photo/vidéo
   Script classique, chargé AVANT recas-modern.js. S'il échoue, le reste du site fonctionne.
   ============================================================ */
(function () {
  'use strict';
  var RD = window.RD = {};
  var sb = window.sb;
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function T(m) { if (typeof window.toast === 'function') window.toast(m); }
  function isAdmin() { return !!(window.RECAS_isAdmin && window.RECAS_isAdmin()); }
  function rpc(n, a) {
    if (!window.sb) return Promise.reject(new Error('Supabase non configuré'));
    return window.sb.rpc(n, a || {}).then(function (r) { if (r.error) { var e = new Error(r.error.message || 'erreur'); e.code = r.error.code; throw e; } return r.data; });
  }
  function css(t) { var s = document.createElement('style'); s.textContent = t; document.head.appendChild(s); }
  function rid(n) { var a = new Uint8Array(n || 10); if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(a); else for (var i = 0; i < a.length; i++) a[i] = Math.random() * 256; return Array.prototype.map.call(a, function (b) { return (b % 36).toString(36); }).join(''); }
  function today() { return new Date().toISOString().slice(0, 10); }
  function dl(blob, name) { var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(function () { a.remove(); URL.revokeObjectURL(a.href); }, 4000); }
  function fmtSize(n) { n = +n || 0; return n > 1048576 ? (n / 1048576).toFixed(1) + ' Mo' : n > 1024 ? Math.round(n / 1024) + ' Ko' : n + ' o'; }
  function fdate(ms) { try { return new Date(ms).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }); } catch (e) { return ''; } }

  /* ============================================================
     1) OUTILS PDF
     ============================================================ */
  RD.ready = function () {
    return new Promise(function (res, rej) {
      if (window.jspdf && window.jspdf.jsPDF) return res(window.jspdf.jsPDF);
      if (!window.RECAS_LOGO_PDF && !window.__logoTry) {
        window.__logoTry = 1; var g = document.createElement('script'); g.src = 'js/recas-logo-pdf.js';
        g.onload = g.onerror = function () { RD.ready().then(res, rej); }; document.head.appendChild(g); return;
      }
      var s = document.createElement('script'); s.src = 'vendor/jspdf-2.5.1.min.js';
      s.onload = function () { (window.jspdf && window.jspdf.jsPDF) ? res(window.jspdf.jsPDF) : rej(new Error('Générateur PDF indisponible')); };
      s.onerror = function () { rej(new Error('Générateur PDF indisponible (vérifiez la connexion)')); };
      document.head.appendChild(s);
    });
  };
  /* texte compatible polices PDF standard (Latin-1) */
  function C(s) {
    return String(s == null ? '' : s).replace(/€/g, ' EUR').replace(/[‘’‛]/g, "'").replace(/[“”„]/g, '"').replace(/[–—−]/g, '-').replace(/…/g, '...').replace(/œ/g, 'oe').replace(/Œ/g, 'OE')
      .replace(/ /g, ' ').replace(/[\u2190-\u21FF\u2600-\u27BF\u{1F000}-\u{1FFFF}\uFE0F\u200D]/gu, '').replace(/[^\x09\x0A\x0D\x20-\xFF]/g, '').replace(/[ \t]+/g, ' ').trim();
  }
  RD.C = C;
  var BLEU = [21, 54, 107], ORANGE = [232, 130, 30], VERT = [27, 122, 57], GRIS = [90, 98, 112];
  RD.header = function (doc, title, sub) {
    var W = doc.internal.pageSize.getWidth();
    doc.setFillColor(BLEU[0], BLEU[1], BLEU[2]); doc.rect(0, 0, W, 30, 'F');
    doc.setFillColor(ORANGE[0], ORANGE[1], ORANGE[2]); doc.rect(0, 30, W, 1.2, 'F');
    try { if (window.RECAS_LOGO_PDF) doc.addImage(window.RECAS_LOGO_PDF, 'PNG', W - 28, 3.5, 23, 23); } catch (e) { }
    doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(18); doc.text('RECAS', 14, 13);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.text('Association Africaine et de la Diaspora Residente en Espagne · Province de Tolede', 14, 19);
    doc.setFontSize(11); doc.setFont('helvetica', 'bold'); doc.text(C(title), 14, 26);
    if (sub) { doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.text(C(sub), W - 32, 27, { align: 'right' }); }
    doc.setTextColor(0, 0, 0); return 38;
  };
  RD.footers = function (doc) {
    var n = doc.getNumberOfPages(), W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
    for (var i = 1; i <= n; i++) {
      doc.setPage(i); doc.setFontSize(7.5); doc.setTextColor(GRIS[0], GRIS[1], GRIS[2]); doc.setFont('helvetica', 'normal');
      doc.text('RECAS · Document genere le ' + new Date().toLocaleDateString('fr-FR') + ' · confidentiel', 14, H - 7);
      doc.text('Page ' + i + ' / ' + n, W - 14, H - 7, { align: 'right' });
    }
  };
  /* tableau paginé : head = [col…], rows = [[cellule…]] */
  RD.table = function (title, head, rows, fileName, opt) {
    opt = opt || {};
    return RD.ready().then(function (jsPDF) {
      var land = head.length > 5 || !!opt.landscape, doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: land ? 'landscape' : 'portrait' });
      var W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), L = 10, R = W - 10, avail = R - L;
      var y = RD.header(doc, title, opt.sub || (rows.length.toLocaleString('fr-FR') + ' ligne(s)'));
      doc.setFontSize(8);
      var maxLen = head.map(function (h, i) { var m = C(h).length; rows.slice(0, 300).forEach(function (r) { m = Math.max(m, Math.min(40, C(r[i]).length)); }); return Math.max(5, m); });
      var tot = maxLen.reduce(function (a, b) { return a + b; }, 0), cw = maxLen.map(function (m) { return Math.max(14, avail * m / tot); });
      var s2 = cw.reduce(function (a, b) { return a + b; }, 0); cw = cw.map(function (w) { return w * avail / s2; });
      function head_() {
        doc.setFillColor(BLEU[0], BLEU[1], BLEU[2]); doc.rect(L, y, avail, 7, 'F'); doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(8);
        var x = L; head.forEach(function (h, i) { doc.text(doc.splitTextToSize(C(h), cw[i] - 2)[0] || '', x + 1.5, y + 4.8); x += cw[i]; });
        doc.setTextColor(0, 0, 0); doc.setFont('helvetica', 'normal'); y += 7;
      }
      head_();
      rows.forEach(function (r, ri) {
        var cells = r.map(function (c, i) { return doc.splitTextToSize(C(c), cw[i] - 2).slice(0, 6); });
        var h = Math.max.apply(null, cells.map(function (c) { return c.length; })) * 3.8 + 2.4;
        if (y + h > H - 14) { doc.addPage(); y = 14; head_(); }
        if (ri % 2) { doc.setFillColor(243, 246, 251); doc.rect(L, y, avail, h, 'F'); }
        var x = L; cells.forEach(function (c, i) { doc.setFontSize(8); doc.text(c, x + 1.5, y + 4.2); x += cw[i]; });
        doc.setDrawColor(225, 229, 236); doc.line(L, y + h, R, y + h); y += h;
      });
      if (!rows.length) { doc.setFontSize(10); doc.text('Aucune donnee a afficher.', L, y + 8); }
      RD.footers(doc); doc.save(fileName || ('RECAS-' + today() + '.pdf')); return doc;
    });
  };
  /* lignes de texte libres (listes en cartes) */
  RD.lines = function (title, items, fileName) {
    return RD.table(title, ['#', 'Contenu'], items.map(function (t, i) { return [String(i + 1), t]; }), fileName, { landscape: false });
  };

  /* ---------- extraction de ce qui est affiché ---------- */
  function cleanText(el) {
    var c = el.cloneNode(true); c.querySelectorAll('button,.btn,input,select,textarea,script,style,.inf-sentinel,.inf-spin,svg,canvas,img,video').forEach(function (n) { n.remove(); });
    return (c.innerText || c.textContent || '').replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
  }
  function extractTable(t) {
    var head = Array.prototype.map.call(t.querySelectorAll('thead th'), function (th) { return cleanText(th); });
    var rows = Array.prototype.map.call(t.querySelectorAll('tbody tr'), function (tr) {
      if (tr.querySelector('.inf-sentinel') || tr.children.length < 2 && tr.querySelector('td[colspan]')) return null;
      return Array.prototype.map.call(tr.children, function (td) { return cleanText(td).replace(/\n/g, ' · '); });
    }).filter(Boolean);
    var drop = []; head.forEach(function (h, i) { if (/^(actions?|)$/i.test(h.trim())) drop.push(i); });
    return { head: head.filter(function (_, i) { return drop.indexOf(i) < 0; }), rows: rows.map(function (r) { return r.filter(function (_, i) { return drop.indexOf(i) < 0; }); }) };
  }
  function titleFor(node) {
    var pane = node.closest('.admin-pane'), page = node.closest('.page');
    var b = (pane && document.querySelector('.admin-side [data-adm="' + pane.dataset.pane + '"], .admin-side button[data-adm="' + pane.dataset.pane + '"]')) || null;
    var h = (page && page.querySelector('.h-section h3')); var t = (pane && pane.querySelector('h4')) || null;
    return C((b && b.textContent.replace(/\d+/g, '').trim()) || (t && t.textContent) || (h && h.textContent) || document.title || 'Liste').slice(0, 80);
  }
  function exportNode(node, title) {
    var t = node.matches('table') ? node : node.querySelector('table');
    var name = 'RECAS-' + C(title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + today() + '.pdf';
    if (t) { var d = extractTable(t); return RD.table(title, d.head.length ? d.head : d.rows[0].map(function (_, i) { return 'Col. ' + (i + 1); }), d.rows, name); }
    var items = Array.prototype.map.call(node.children, cleanText).filter(function (s) { return s; });
    return RD.lines(title, items, name);
  }
  /* exports complets (toute la base, pas seulement les lignes affichées) */
  function fullScan(kind, title) {
    T('Préparation du PDF…'); var rows = [], max = 20000, capped = false;
    var isOk = function (m) { return !!(m && m.derniereCotis && (Date.now() - m.derniereCotis) <= window.periodeMs()); };
    var p = window.RDB.scan(kind, function (items) {
      items.forEach(function (m) {
        if (kind === 'membres') rows.push([m.num, ((m.prenom || '') + ' ' + (m.nom || '')).trim(), m.pays || '', m.ville || '', m.tel || '', isOk(m) ? 'A jour' : 'En retard']);
        else rows.push([fdate(m.date), m.nom || '', m.num || '', (m.montant != null ? m.montant + ' EUR' : ''), m.moyen || '', m.statut || '']);
      });
    }, { pageSize: 1000, max: max }).then(function () {
      capped = rows.length >= max;
      var head = kind === 'membres' ? ['N°', 'Nom et prénom', 'Pays', 'Ville', 'Téléphone', 'Statut'] : ['Date', 'Membre', 'N°', 'Montant', 'Moyen', 'Statut'];
      return RD.table(title, head, rows, 'RECAS-' + kind + '-' + today() + '.pdf', { sub: rows.length.toLocaleString('fr-FR') + ' ligne(s)' + (capped ? ' (limité à ' + max.toLocaleString('fr-FR') + ')' : '') });
    }).then(function () { T('✓ PDF téléchargé' + (capped ? ' (20 000 premières lignes)' : '')); });
    return p.catch(function (e) { T('⚠️ PDF impossible : ' + e.message); });
  }
  RD.exportPane = function (id) {
    var n = $(id); if (!n) return;
    var title = titleFor(n);
    if (id === 'aMemTable' && window.RDB && RDB.scan) return fullScan('membres', 'Liste des adhérents');
    if (id === 'aCotTable' && window.RDB && RDB.scan) return fullScan('cotis', 'Liste des cotisations');
    return exportNode(n, title).catch(function (e) { T('⚠️ PDF impossible : ' + e.message); });
  };
  RD.exportEl = function (el) { return exportNode(el, titleFor(el)).catch(function (e) { T('⚠️ PDF impossible : ' + e.message); }); };

  css('.rd-pdfb{display:inline-flex;gap:6px;align-items:center;margin:0 0 8px}.rd-pdfb button{border:1px solid var(--line);background:var(--card);color:var(--text);border-radius:8px;padding:5px 10px;font-size:12px;font-weight:700;cursor:pointer}.rd-pdfb button:hover{background:var(--bg-alt)}');
  var seq = 0;
  RD.addPdfButtons = function () {
    var targets = [];
    document.querySelectorAll('table.tbl').forEach(function (t) { targets.push(t); });
    document.querySelectorAll('[id$="List"],#comptaBody,#espaceContenu,#bureau-list').forEach(function (n) { if (n.closest('.admin-pane') || n.id === 'bureau-list' || n.id === 'espaceContenu') targets.push(n); });
    targets.forEach(function (t) {
      if (t.dataset.rdPdf) return;
      if (t.id === 'comptaBody' || t.id === 'espaceContenu') { /* conteneurs sans table propre : traités via leur table éventuelle */ }
      var host = t.matches('table') ? (t.closest('div[style*="overflow"]') || t) : t;
      if (!t.id) t.id = 'rdT' + (++seq);
      t.dataset.rdPdf = '1';
      var w = document.createElement('div'); w.className = 'rd-pdfb'; w.innerHTML = '<button type="button" title="Télécharger en PDF">📄 PDF</button>';
      w.firstChild.onclick = function () { RD.exportPane(t.id); };
      host.parentNode.insertBefore(w, host);
    });
  };

  /* ============================================================
     2) FORMULAIRE DE DÉCÈS (avec zones de signature)
     ============================================================ */
  css('.fd label{display:block;font-size:12px;color:var(--muted);margin:8px 0 3px}.fd input[type=text],.fd input[type=date],.fd input[type=time],.fd input[type=tel],.fd input[type=email],.fd input[type=number],.fd select,.fd textarea{width:100%;padding:8px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--text);font:inherit}'
    + '.fd .g2{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:0 12px}.fd h4{margin:0 0 4px}.fd .chk{display:flex;flex-wrap:wrap;gap:6px 16px;margin-top:4px}.fd .chk label{display:flex;gap:6px;align-items:center;margin:0;color:var(--text);font-size:13px}'
    + '.sig{border:1px dashed var(--line);border-radius:10px;padding:8px;background:var(--card)}.sig canvas{width:100%;height:110px;background:#fff;border:1px solid var(--line);border-radius:8px;touch-action:none;display:block}.sig .t{font-weight:700;font-size:13px}.sig .b{display:flex;gap:6px;align-items:center;margin-top:6px;font-size:12px;color:var(--muted)}');
  var DECL = { sig: {}, pads: {} };

  function bureauName(re) {
    var b = (window.state && window.state.bureau) || [];
    for (var i = 0; i < b.length; i++) { if (re.test(b[i].fonc || '') && b[i].nom && !/^[—-]+$/.test(b[i].nom.trim())) return b[i].nom; }
    return '';
  }
  function pad(id) {
    var c = $(id); if (!c) return null; var x = c.getContext('2d'), drawing = false, dirty = false;
    function fit() { var r = c.getBoundingClientRect(), d = window.devicePixelRatio || 1; if (!r.width) return; var keep = dirty ? c.toDataURL() : null; c.width = Math.round(r.width * d); c.height = Math.round(r.height * d); x.setTransform(d, 0, 0, d, 0, 0); x.lineWidth = 2.2; x.lineCap = 'round'; x.lineJoin = 'round'; x.strokeStyle = '#102a63'; if (keep) { var im = new Image(); im.onload = function () { x.drawImage(im, 0, 0, r.width, r.height); }; im.src = keep; } }
    function pos(e) { var r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
    c.addEventListener('pointerdown', function (e) { e.preventDefault(); if (!c.width) fit(); drawing = true; var p = pos(e); x.beginPath(); x.moveTo(p[0], p[1]); x.lineTo(p[0] + .1, p[1] + .1); x.stroke(); dirty = true; try { c.setPointerCapture(e.pointerId); } catch (_) { } });
    c.addEventListener('pointermove', function (e) { if (!drawing) return; e.preventDefault(); var p = pos(e); x.lineTo(p[0], p[1]); x.stroke(); });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) { c.addEventListener(ev, function () { drawing = false; }); });
    fit(); window.addEventListener('resize', fit);
    return { empty: function () { return !dirty; }, url: function () { return dirty ? c.toDataURL('image/png') : null; }, clear: function () { dirty = false; x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, c.width, c.height); fit(); }, fit: fit };
  }
  function sigBox(key, label, nameId, nameVal) {
    return '<div class="sig"><div class="t">' + esc(label) + '</div><input type="text" id="' + nameId + '" placeholder="Nom et prénom" value="' + esc(nameVal || '') + '" style="width:100%;margin:6px 0;padding:7px;border:1px solid var(--line);border-radius:8px"/>'
      + '<canvas id="pad_' + key + '"></canvas><div class="b"><span>Signez ici (facultatif : vous pouvez aussi signer sur papier après impression)</span><button type="button" class="btn sm alt" onclick="RD.padClear(\'' + key + '\')">Effacer</button></div></div>';
  }
  RD.padClear = function (k) { if (DECL.pads[k]) DECL.pads[k].clear(); };
  function fld(id, label, type, ph) { return '<div><label for="' + id + '">' + label + '</label><input type="' + (type || 'text') + '" id="' + id + '"' + (ph ? ' placeholder="' + esc(ph) + '"' : '') + '/></div>'; }
  var PIECES = ['Passeport du défunt', 'Pièce d\'identité / NIE', 'Certificat de décès', 'Acte de décès (Registro Civil)', 'Laissez-passer consulaire', 'Certificat d\'embaumement', 'Autorisation de sortie du territoire', 'Livret de famille / acte de naissance', 'Photos d\'identité', 'Procuration de la famille'];
  function buildPage() {
    if ($('page-formdeces')) return;
    var proc = $('page-procedure'); if (!proc) return;
    var sec = document.createElement('section'); sec.className = 'page'; sec.id = 'page-formdeces';
    sec.innerHTML = '<div class="h-section"><h3>Déclaration de décès</h3><span class="sub">Formulaire à remplir · signatures du bureau</span></div>'
      + '<p class="lead-p">Remplissez ce formulaire, faites-le signer par le <strong>Président, le Secrétaire, le Trésorier</strong> et les autres membres du bureau, puis téléchargez le PDF. Vous pouvez signer à l\'écran (doigt ou souris) ou imprimer et signer à la main. <em>Les informations saisies restent sur votre appareil : rien n\'est envoyé tant que vous ne le décidez pas.</em></p>'
      + '<div class="fd">'
      + '<div class="card"><h4>1 · Le défunt</h4><div class="g2">' + fld('fd_num', 'N° d\'adhérent (si membre)', 'text', 'RECAS-2026-00001') + fld('fd_nom', 'Nom *') + fld('fd_pre', 'Prénom(s) *')
      + '<div><label>Sexe</label><select id="fd_sexe"><option value="">—</option><option>Homme</option><option>Femme</option></select></div>' + fld('fd_dn', 'Date de naissance', 'date') + fld('fd_ln', 'Lieu de naissance') + fld('fd_nat', 'Nationalité / pays d\'origine') + fld('fd_prof', 'Profession') + fld('fd_adr', 'Adresse en Espagne') + fld('fd_piece', 'N° passeport / NIE / pièce d\'identité') + '</div></div>'
      + '<div class="card" style="margin-top:12px"><h4>2 · Le décès</h4><div class="g2">' + fld('fd_dd', 'Date du décès *', 'date') + fld('fd_hd', 'Heure', 'time') + fld('fd_ld', 'Lieu du décès (ville, hôpital…)') + '<div><label>Cause / circonstances</label><select id="fd_cause"><option value="">—</option><option>Maladie</option><option>Accident</option><option>Cause naturelle</option><option>Autre / à préciser</option></select></div>'
      + '<div><label>Certificat de décès délivré ?</label><select id="fd_cert"><option value="">—</option><option>Oui</option><option>Non</option><option>En cours</option></select></div><div><label>Déclaré au Registro Civil ?</label><select id="fd_rc"><option value="">—</option><option>Oui</option><option>Non</option><option>En cours</option></select></div></div></div>'
      + '<div class="card" style="margin-top:12px"><h4>3 · Le déclarant et la famille</h4><div class="g2">' + fld('fd_decl', 'Nom du déclarant *') + fld('fd_lien', 'Lien avec le défunt') + fld('fd_tel', 'Téléphone *', 'tel') + fld('fd_mail', 'Email', 'email') + fld('fd_fnom', 'Contact famille au pays : nom') + fld('fd_ftel', 'Contact famille : téléphone', 'tel') + fld('fd_fville', 'Contact famille : ville / village') + '</div></div>'
      + '<div class="card" style="margin-top:12px"><h4>4 · Rapatriement / inhumation</h4><div class="g2"><div><label>Souhait de la famille</label><select id="fd_choix"><option>Rapatriement du corps</option><option>Inhumation en Espagne</option><option>À décider avec la famille</option></select></div>'
      + fld('fd_pays', 'Pays de destination') + fld('fd_dest', 'Ville / village d\'inhumation') + fld('fd_aero', 'Aéroport d\'arrivée') + fld('fd_date', 'Date souhaitée', 'date') + fld('fd_fun', 'Entreprise de pompes funèbres') + fld('fd_devis', 'Devis estimé (€)', 'number') + '</div></div>'
      + '<div class="card" style="margin-top:12px"><h4>5 · Pièces fournies</h4><div class="chk" id="fd_pieces">' + PIECES.map(function (p, i) { return '<label><input type="checkbox" value="' + esc(p) + '"/> ' + esc(p) + '</label>'; }).join('') + '</div><label for="fd_obs">Observations</label><textarea id="fd_obs" rows="3"></textarea></div>'
      + '<div class="card" style="margin-top:12px"><h4>6 · Décision et signatures du bureau</h4><div class="g2">' + fld('fd_lieu', 'Fait à', 'text', 'Tolède') + fld('fd_dsig', 'Le', 'date') + '<div><label>Décision du bureau</label><select id="fd_dec"><option value="">À compléter lors de la réunion</option><option>Prise en charge acceptée</option><option>Prise en charge partielle</option><option>Refusée</option><option>Ajournée</option></select></div>' + fld('fd_mont', 'Montant pris en charge (€)', 'number') + '</div>'
      + '<div class="g2" style="margin-top:10px">' + sigBox('pres', 'Le Président', 'fd_npres') + sigBox('sec', 'Le Secrétaire', 'fd_nsec') + sigBox('tres', 'Le Trésorier', 'fd_ntres') + '</div>'
      + '<h4 style="margin-top:14px">Autres membres du bureau / témoins</h4><div class="g2">' + [1, 2, 3, 4].map(function (i) { return sigBox('o' + i, 'Membre ' + i, 'fd_no' + i) + ''; }).join('') + '</div>'
      + '<div class="g2" style="margin-top:10px">' + sigBox('decl', 'Le déclarant (lu et approuvé)', 'fd_ndecl') + '</div>'
      + '<div class="row" style="margin-top:14px;gap:8px;flex-wrap:wrap"><button class="btn" onclick="RD.deathPdf(false)">📄 Télécharger le PDF</button><button class="btn alt" onclick="RD.deathPdf(true)">📄 PDF vierge à imprimer</button><button class="btn gold" id="fd_arch" style="display:none" onclick="RD.deathArchive()">🗄️ Archiver dans Documents</button><button class="btn warn" onclick="RD.deathReset()">↺ Tout effacer</button></div><div class="rm-st" id="fd_msg" style="font-size:12px;margin-top:8px;color:var(--muted)"></div></div></div>';
    proc.parentNode.insertBefore(sec, proc.nextSibling);
    // bouton sur la page procédure
    var card = proc.querySelector('.card'); if (card) { var b = document.createElement('div'); b.className = 'card'; b.style.marginTop = '14px'; b.innerHTML = '<h4>📝 Formulaire de déclaration de décès</h4><p class="muted" style="margin:0 0 10px">À remplir et faire signer par le Président, le Secrétaire, le Trésorier et les membres du bureau.</p><button class="btn" onclick="go(\'formdeces\')">Remplir le formulaire</button>'; card.parentNode.insertBefore(b, card.nextSibling); }
    ['pres', 'sec', 'tres', 'o1', 'o2', 'o3', 'o4', 'decl'].forEach(function (k) { DECL.pads[k] = null; });
    DECL.built = true;
  }
  function initPads() {
    ['pres', 'sec', 'tres', 'o1', 'o2', 'o3', 'o4', 'decl'].forEach(function (k) { if (!DECL.pads[k]) DECL.pads[k] = pad('pad_' + k); else DECL.pads[k].fit(); });
    if (!$('fd_npres').value) $('fd_npres').value = bureauName(/pr[ée]sident/i) && !/vice/i.test('') ? bureauName(/^(?!.*vice).*pr[ée]sident/i) : '';
    if (!$('fd_nsec').value) $('fd_nsec').value = bureauName(/secr[ée]taire/i);
    if (!$('fd_ntres').value) $('fd_ntres').value = bureauName(/tr[ée]sorier/i);
    var b = ((window.state && window.state.bureau) || []).filter(function (m) { return m.nom && !/^[—-]+$/.test(m.nom.trim()) && !/^(pr[ée]sident|secr[ée]taire|tr[ée]sorier)/i.test(m.fonc || ''); });
    [1, 2, 3, 4].forEach(function (i) { var e = $('fd_no' + i); if (e && !e.value && b[i - 1]) e.value = b[i - 1].nom + (b[i - 1].fonc ? ' (' + b[i - 1].fonc + ')' : ''); });
    var a = $('fd_arch'); if (a) a.style.display = isAdmin() ? 'inline-block' : 'none';
  }
  function v(id) { var e = $(id); return e ? (e.value || '').trim() : ''; }
  function buildDeathDoc(blank) {
    return RD.ready().then(function (jsPDF) {
      var doc = new jsPDF({ unit: 'mm', format: 'a4' }), W = 210, y;
      var ref = 'DC-' + today().replace(/-/g, '') + '-' + rid(3).toUpperCase();
      y = RD.header(doc, 'DECLARATION DE DECES', blank ? 'Formulaire vierge' : 'Dossier ' + ref);
      function title(t) { if (y > 262) { doc.addPage(); y = 16; } doc.setFillColor(BLEU[0], BLEU[1], BLEU[2]); doc.rect(10, y, W - 20, 6, 'F'); doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); doc.text(C(t), 13, y + 4.3); doc.setTextColor(0, 0, 0); y += 9; }
      function row(cells) {
        var n = cells.length, w = (W - 20) / n, h = 11;
        if (y + h > 280) { doc.addPage(); y = 16; }
        cells.forEach(function (c, i) {
          var x = 10 + i * w; doc.setDrawColor(190, 197, 210); doc.rect(x, y, w, h);
          doc.setFont('helvetica', 'normal'); doc.setFontSize(6.8); doc.setTextColor(GRIS[0], GRIS[1], GRIS[2]); doc.text(C(c[0]), x + 1.5, y + 3.4);
          doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); doc.setTextColor(0, 0, 0); var val = blank ? '' : C(c[1]); doc.text(doc.splitTextToSize(val, w - 3).slice(0, 2), x + 1.5, y + 8, { baseline: 'alphabetic' });
        }); y += h;
      }
      function fd(d) { if (!d) return ''; var p = d.split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : d; }
      title('1. LE DEFUNT'); row([['Nom', v('fd_nom')], ['Prenom(s)', v('fd_pre')], ['N° adherent', v('fd_num')]]); row([['Sexe', v('fd_sexe')], ['Date de naissance', fd(v('fd_dn'))], ['Lieu de naissance', v('fd_ln')]]); row([['Nationalite / pays d\'origine', v('fd_nat')], ['Profession', v('fd_prof')], ['Passeport / NIE', v('fd_piece')]]); row([['Adresse en Espagne', v('fd_adr')]]); y += 3;
      title('2. LE DECES'); row([['Date du deces', fd(v('fd_dd'))], ['Heure', v('fd_hd')], ['Lieu du deces', v('fd_ld')]]); row([['Cause / circonstances', v('fd_cause')], ['Certificat de deces', v('fd_cert')], ['Declare au Registro Civil', v('fd_rc')]]); y += 3;
      title('3. LE DECLARANT ET LA FAMILLE'); row([['Declarant', v('fd_decl')], ['Lien avec le defunt', v('fd_lien')]]); row([['Telephone', v('fd_tel')], ['Email', v('fd_mail')]]); row([['Contact famille (nom)', v('fd_fnom')], ['Telephone famille', v('fd_ftel')], ['Ville / village', v('fd_fville')]]); y += 3;
      title('4. RAPATRIEMENT / INHUMATION'); row([['Souhait de la famille', v('fd_choix')], ['Pays de destination', v('fd_pays')], ['Ville / village', v('fd_dest')]]); row([['Aeroport d\'arrivee', v('fd_aero')], ['Date souhaitee', fd(v('fd_date'))], ['Pompes funebres', v('fd_fun')], ['Devis estime', v('fd_devis') ? v('fd_devis') + ' EUR' : '']]); y += 3;
      title('5. PIECES FOURNIES');
      var chk = Array.prototype.map.call(document.querySelectorAll('#fd_pieces input'), function (i) { return [i.value, i.checked && !blank]; });
      chk.forEach(function (c, i) { var col = i % 2, x = 12 + col * 95; if (col === 0 && y > 272) { doc.addPage(); y = 16; } doc.setDrawColor(90, 98, 112); doc.rect(x, y - 3, 3.4, 3.4); if (c[1]) { doc.setFont('helvetica', 'bold'); doc.text('X', x + .6, y - .2); } doc.setFont('helvetica', 'normal'); doc.setFontSize(8.6); doc.text(C(c[0]), x + 5.5, y); if (col === 1) y += 5.4; });
      if (chk.length % 2) y += 5.4; y += 2;
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(GRIS[0], GRIS[1], GRIS[2]); doc.text('Observations', 11, y); doc.setTextColor(0, 0, 0); doc.setDrawColor(190, 197, 210); doc.rect(10, y + 1.5, W - 20, 17); doc.setFontSize(9); if (!blank) doc.text(doc.splitTextToSize(C(v('fd_obs')), W - 24).slice(0, 4), 12, y + 6); y += 23;
      doc.addPage(); y = RD.header(doc, 'DECLARATION DE DECES', blank ? 'Formulaire vierge' : 'Dossier ' + ref);
      title('6. DECISION DU BUREAU'); row([['Decision', v('fd_dec')], ['Montant pris en charge', v('fd_mont') ? v('fd_mont') + ' EUR' : '']]); row([['Fait a', v('fd_lieu')], ['Le', fd(v('fd_dsig'))]]); y += 2;
      doc.setFont('helvetica', 'italic'); doc.setFontSize(8); doc.setTextColor(GRIS[0], GRIS[1], GRIS[2]); doc.text('Les soussignes, membres du bureau de RECAS, certifient l\'exactitude des informations ci-dessus et valident la presente declaration.', 10, y + 2); doc.setTextColor(0, 0, 0); y += 8;
      function sigb(x, w, label, name, key) {
        doc.setDrawColor(150, 158, 172); doc.rect(x, y, w, 40);
        doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.text(C(label), x + 2, y + 5);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.text(C(blank ? '' : name) || '', x + 2, y + 10, { maxWidth: w - 4 });
        doc.setFontSize(6.8); doc.setTextColor(GRIS[0], GRIS[1], GRIS[2]); doc.text('Signature', x + 2, y + 37); doc.setTextColor(0, 0, 0);
        var p = !blank && DECL.pads[key] && DECL.pads[key].url(); if (p) { try { doc.addImage(p, 'PNG', x + 3, y + 12, w - 6, 23); } catch (e) { } }
      }
      var w3 = (W - 20 - 8) / 3;
      sigb(10, w3, 'Le President', v('fd_npres'), 'pres'); sigb(10 + w3 + 4, w3, 'Le Secretaire', v('fd_nsec'), 'sec'); sigb(10 + 2 * (w3 + 4), w3, 'Le Tresorier', v('fd_ntres'), 'tres'); y += 46;
      doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.text('Autres membres du bureau / temoins', 10, y); y += 3;
      var w2 = (W - 20 - 4) / 2;
      sigb(10, w2, 'Membre 1', v('fd_no1'), 'o1'); sigb(10 + w2 + 4, w2, 'Membre 2', v('fd_no2'), 'o2'); y += 44; sigb(10, w2, 'Membre 3', v('fd_no3'), 'o3'); sigb(10 + w2 + 4, w2, 'Membre 4', v('fd_no4'), 'o4'); y += 44;
      sigb(10, w2, 'Le declarant (lu et approuve)', v('fd_ndecl') || v('fd_decl'), 'decl');
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(GRIS[0], GRIS[1], GRIS[2]); doc.text('Cachet de l\'association :', 10 + w2 + 6, y + 6); doc.rect(10 + w2 + 4, y + 8, w2, 30);
      RD.footers(doc);
      return { doc: doc, ref: ref };
    });
  }
  RD.deathPdf = function (blank) {
    if (!blank && !(v('fd_nom') && v('fd_pre') && v('fd_dd'))) { $('fd_msg').textContent = '⚠️ Renseignez au minimum le nom, le prénom du défunt et la date du décès.'; T('⚠️ Nom, prénom et date du décès requis'); return Promise.resolve(); }
    $('fd_msg').textContent = 'Création du PDF…';
    return buildDeathDoc(blank).then(function (r) { var nm = blank ? 'RECAS-formulaire-deces-vierge.pdf' : 'RECAS-declaration-deces-' + C(v('fd_nom')).toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + today() + '.pdf'; r.doc.save(nm); RD._last = { doc: r.doc, name: nm, nom: v('fd_nom') + ' ' + v('fd_pre') }; $('fd_msg').textContent = '✓ PDF téléchargé : ' + nm; })
      .catch(function (e) { $('fd_msg').textContent = '⚠️ ' + e.message; });
  };
  RD.deathArchive = function () {
    if (!isAdmin()) return;
    if (!(v('fd_nom') && v('fd_pre') && v('fd_dd'))) { $('fd_msg').textContent = '⚠️ Renseignez nom, prénom et date du décès avant d\'archiver.'; return; }
    $('fd_msg').textContent = 'Archivage…';
    buildDeathDoc(false).then(function (r) {
      var blob = r.doc.output('blob'), nom = 'declaration-deces-' + C(v('fd_nom')).toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + today() + '.pdf';
      return RD.saveFile(blob, { titre: 'Déclaration de décès — ' + v('fd_pre') + ' ' + v('fd_nom'), categorie: 'Décès', nom: nom, mime: 'application/pdf', source: 'formulaire' });
    }).then(function () { $('fd_msg').textContent = '✓ Archivé dans Documents (catégorie Décès).'; })
      .catch(function (e) { $('fd_msg').textContent = '⚠️ ' + errTxt(e); });
  };
  RD.deathReset = function () {
    if (!confirm('Effacer tout le formulaire ?')) return;
    document.querySelectorAll('#page-formdeces input:not([type=checkbox]), #page-formdeces textarea').forEach(function (e) { e.value = ''; });
    document.querySelectorAll('#page-formdeces input[type=checkbox]').forEach(function (e) { e.checked = false; });
    document.querySelectorAll('#page-formdeces select').forEach(function (e) { e.selectedIndex = 0; });
    Object.keys(DECL.pads).forEach(function (k) { if (DECL.pads[k]) DECL.pads[k].clear(); }); initPads();
  };

  /* ============================================================
     3) DOCUMENTS : stockage privé, import, liste, ouverture, partage
     ============================================================ */
  var CATS = ['Décès', 'PV et comptes rendus', 'Reçus et finances', 'Pièces d\'identité', 'Juridique et administratif', 'Photos', 'Vidéos', 'Autre'];
  function sbUrl() { return window.RECAS_SB_URL; }
  function errTxt(e) {
    var s = e && e.status, m = (e && e.message) || 'erreur';
    if (s === 401 || s === 403 || /row-level|policy|permission/i.test(m)) return 'Refusé : le SQL « documents » a-t-il été exécuté ? (fichier 01-INSTALLER-TOUT.sql)';
    if (s === 404 || /bucket not found|function .* does not exist|schema cache/i.test(m)) return 'Documents non installés : exécutez 01-INSTALLER-TOUT.sql dans Supabase.';
    if (s === 413 || /too large|exceeded/i.test(m)) return 'Fichier trop volumineux (50 Mo maximum).';
    return m;
  }
  function safeName(n) { return String(n || 'fichier').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+/, '').slice(-80) || 'fichier'; }
  RD.putObject = function (blob, path, ctype, onProg) {
    return new Promise(function (res, rej) {
      var x = new XMLHttpRequest(); x.open('POST', sbUrl() + '/storage/v1/object/recas-docs/' + path);
      x.setRequestHeader('apikey', window.RECAS_SB_KEY); x.setRequestHeader('Authorization', 'Bearer ' + window.RECAS_token()); x.setRequestHeader('Content-Type', ctype || 'application/octet-stream'); x.setRequestHeader('x-upsert', 'false');
      x.upload.onprogress = function (e) { if (onProg && e.lengthComputable) onProg(e.loaded / e.total); };
      x.onload = function () { if (x.status >= 200 && x.status < 300) res(path); else { var m = ''; try { m = JSON.parse(x.responseText).message; } catch (_) { } var e = new Error(m || ('HTTP ' + x.status)); e.status = x.status; rej(e); } };
      x.onerror = function () { rej(new Error('Réseau indisponible')); }; x.send(blob);
    });
  };
  /* enregistre un fichier : envoi + fiche en base */
  RD.saveFile = function (blob, meta, onProg) {
    var d = new Date(), path = 'docs/' + d.getFullYear() + '/' + rid(8) + '-' + safeName(meta.nom || meta.titre);
    return RD.putObject(blob, path, meta.mime || blob.type, onProg).then(function () {
      return rpc('recas_add_doc', { p: { titre: meta.titre || meta.nom || 'Document', categorie: meta.categorie || 'Autre', nom: meta.nom || '', path: path, mime: meta.mime || blob.type || '', taille: blob.size, note: meta.note || '', source: meta.source || 'import' } });
    }).then(function (r) { if (typeof window.RDB !== 'undefined' && RDB.refreshStats) { /* rien */ } L.dirty = true; return r; });
  };
  var signed = {};
  RD.signed = function (path, dlName) {
    var c = signed[path], stamp = c && c.t > Date.now();
    var go = stamp ? Promise.resolve(c.u) : fetch(sbUrl() + '/storage/v1/object/sign/recas-docs/' + path, { method: 'POST', headers: { apikey: window.RECAS_SB_KEY, Authorization: 'Bearer ' + window.RECAS_token(), 'Content-Type': 'application/json' }, body: JSON.stringify({ expiresIn: 3600 }) })
      .then(function (r) { if (!r.ok) { var e = new Error('HTTP ' + r.status); e.status = r.status; throw e; } return r.json(); })
      .then(function (j) { var u = sbUrl() + '/storage/v1' + j.signedURL; signed[path] = { u: u, t: Date.now() + 3300000 }; return u; });
    return go.then(function (u) { return dlName ? u + (u.indexOf('?') < 0 ? '?' : '&') + 'download=' + encodeURIComponent(dlName) : u; });
  };

  css('.rd-bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px}.rd-seg{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px}.rd-seg button{border:1px solid var(--line);background:var(--card);color:var(--text);border-radius:999px;padding:7px 14px;font-weight:700;cursor:pointer;font-size:13px}.rd-seg button.on{background:var(--bleu,#15366b);color:#fff;border-color:transparent}'
    + '.rd-item{display:flex;gap:12px;align-items:center;border:1px solid var(--line);border-radius:12px;padding:10px;margin-top:8px;background:var(--card);flex-wrap:wrap}.rd-th{width:64px;height:64px;border-radius:10px;background:var(--bg-alt,#eef2f8);display:flex;align-items:center;justify-content:center;font-size:28px;overflow:hidden;flex:none}.rd-th img{width:100%;height:100%;object-fit:cover}'
    + '.rd-i{flex:1;min-width:180px}.rd-i b{display:block;word-break:break-word}.rd-i small{color:var(--muted)}.rd-a{display:flex;gap:6px;flex-wrap:wrap}.rd-a .btn{padding:6px 10px}.rd-drop{border:2px dashed var(--line);border-radius:12px;padding:16px;text-align:center;color:var(--muted)}.rd-drop.on{border-color:var(--bleu,#15366b);background:var(--bg-alt,#eef2f8)}'
    + '.rd-pg{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.rd-pg>div{position:relative;width:96px}.rd-pg img{width:96px;height:128px;object-fit:cover;border-radius:8px;border:1px solid var(--line)}.rd-pg .o{display:flex;justify-content:space-between;margin-top:3px}.rd-pg .o button{border:1px solid var(--line);background:var(--card);color:var(--text);border-radius:6px;padding:2px 7px;cursor:pointer}'
    + '.rd-vid{width:100%;max-width:560px;border-radius:12px;background:#000;display:block;margin:8px 0}.rd-st{font-size:12px;color:var(--muted);margin-top:6px}.rd-ok{color:var(--vert,#1b7a39);font-weight:700}.rd-ko{color:var(--rouge,#cf2e2e);font-weight:700}.rd-prog{height:6px;background:var(--line);border-radius:6px;overflow:hidden;margin-top:6px}.rd-prog>div{height:100%;width:0;background:var(--vert,#1b7a39)}');
  var L = { items: [], cursor: null, done: false, loading: false, cat: '', q: '', gen: 0, err: '', dirty: false };
  function icon(d) { var m = d.mime || ''; return /^image\//.test(m) ? '🖼️' : /^video\//.test(m) ? '🎞️' : /pdf/.test(m) ? '📕' : /word|document/.test(m) ? '📘' : /sheet|excel|csv/.test(m) ? '📗' : /audio/.test(m) ? '🎵' : /zip|compressed/.test(m) ? '🗜️' : '📄'; }
  function pane() {
    return '<div class="rd-seg"><button data-m="liste" class="on" onclick="RD.mode(\'liste\')">📂 Mes documents</button><button data-m="scan" onclick="RD.mode(\'scan\')">📠 Scanner</button><button data-m="cam" onclick="RD.mode(\'cam\')">🎥 Caméra</button><button onclick="go(\'formdeces\')">📝 Formulaire de décès</button></div>'
      + '<div id="rdListe" class="card"><div class="rd-bar"><h4 style="margin:0">Documents</h4><span class="muted" id="rdStat" style="font-size:12px"></span></div>'
      + '<div class="rd-drop" id="rdDrop">Glissez des fichiers ici ou <button class="btn sm" onclick="$(\'rdFile\').click()">📎 Importer des fichiers</button><input type="file" id="rdFile" multiple style="display:none" onchange="RD.importFiles(this.files);this.value=\'\'"/><div class="rd-st" id="rdUpMsg"></div></div>'
      + '<div class="rd-bar" style="margin-top:12px"><select id="rdCat" onchange="RD.filter()"><option value="">Toutes les catégories</option>' + CATS.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('') + '</select><input type="search" id="rdQ" placeholder="🔎 Rechercher un document" oninput="RD.filter()" style="flex:1;min-width:160px;padding:8px;border:1px solid var(--line);border-radius:8px"/><button class="btn alt sm" onclick="RD.listPdf()">📄 PDF</button></div>'
      + '<div id="rdItems"></div></div>'
      + '<div id="rdScan" class="card" style="display:none"></div><div id="rdCam" class="card" style="display:none"></div>';
  }
  window.$ = window.$ || $; // utilisé dans quelques attributs onclick
  RD.mode = function (m) {
    document.querySelectorAll('[data-pane="docs"] .rd-seg button[data-m]').forEach(function (b) { b.classList.toggle('on', b.dataset.m === m); });
    $('rdListe').style.display = m === 'liste' ? 'block' : 'none'; $('rdScan').style.display = m === 'scan' ? 'block' : 'none'; $('rdCam').style.display = m === 'cam' ? 'block' : 'none';
    if (m !== 'cam') camStop(); if (m === 'scan') scanUi(); if (m === 'cam') camUi(); if (m === 'liste' && L.dirty) { L.dirty = false; RD.reload(); }
  };
  RD.filter = function () { L.cat = ($('rdCat') || {}).value || ''; L.q = ($('rdQ') || {}).value || ''; clearTimeout(RD._ft); RD._ft = setTimeout(RD.reload, 250); };
  RD.reload = function () { L.items = []; L.cursor = null; L.done = false; L.loading = false; L.gen++; L.err = ''; more(); stats(); };
  function stats() { rpc('recas_docs_stats').then(function (s) { var e = $('rdStat'); if (e) e.textContent = s.n + ' document(s) · ' + fmtSize(s.taille); }).catch(function () { }); }
  function more() {
    if (L.loading || L.done || !isAdmin()) return; L.loading = true; var g = L.gen;
    rpc('recas_list_docs', { p_search: L.q, p_cat: L.cat, p_after_k: L.cursor ? L.cursor.k : null, p_after_id: L.cursor ? L.cursor.id : null, p_limit: 30 })
      .then(function (a) { if (g !== L.gen) return; a = a || []; L.items = L.items.concat(a); if (a.length) L.cursor = { k: a[a.length - 1]._k, id: a[a.length - 1].id }; if (a.length < 30) L.done = true; L.loading = false; render(); })
      .catch(function (e) { if (g !== L.gen) return; L.loading = false; L.done = true; L.err = errTxt(e); render(); });
  }
  var thObs = null, sentObs = null;
  function render() {
    var el = $('rdItems'); if (!el) return;
    el.innerHTML = (L.items.map(function (d) {
      return '<div class="rd-item" data-id="' + esc(d.id) + '"><div class="rd-th" data-path="' + esc(d.path) + '" data-img="' + (/^image\//.test(d.mime) ? 1 : 0) + '">' + icon(d) + '</div>'
        + '<div class="rd-i"><b>' + esc(d.titre) + '</b><small>' + esc(d.categorie) + ' · ' + fdate(d.date) + ' · ' + fmtSize(d.taille) + (d.note ? '<br>' + esc(d.note) : '') + '</small></div>'
        + '<div class="rd-a"><button class="btn sm" onclick="RD.open(\'' + esc(d.id) + '\')">👁️ Ouvrir</button><button class="btn sm alt" onclick="RD.download(\'' + esc(d.id) + '\')">⬇️</button><button class="btn sm alt" onclick="RD.share(\'' + esc(d.id) + '\')">↗️</button><button class="btn sm alt" onclick="RD.edit(\'' + esc(d.id) + '\')">✏️</button><button class="btn sm warn" onclick="RD.del(\'' + esc(d.id) + '\')">🗑️</button></div></div>';
    }).join('') || '<p class="muted" style="margin-top:12px">' + (L.loading ? 'Chargement…' : (L.err || 'Aucun document. Importez, scannez ou filmez pour commencer.')) + '</p>') + (L.done ? '' : '<div class="rd-sent" style="text-align:center;padding:12px"><span class="inf-spin"></span></div>');
    if ('IntersectionObserver' in window) {
      if (!thObs) thObs = new IntersectionObserver(function (es) { es.forEach(function (e) { if (!e.isIntersecting) return; var t = e.target; thObs.unobserve(t); RD.signed(t.dataset.path).then(function (u) { t.innerHTML = '<img alt="" loading="lazy" src="' + esc(u) + '"/>'; }).catch(function () { }); }); }, { rootMargin: '200px' });
      el.querySelectorAll('.rd-th[data-img="1"]').forEach(function (t) { thObs.observe(t); });
      var s = el.querySelector('.rd-sent'); if (s) { if (sentObs) sentObs.disconnect(); sentObs = new IntersectionObserver(function (es) { if (es[0].isIntersecting) more(); }, { rootMargin: '300px' }); sentObs.observe(s); }
    }
  }
  function byId(id) { return L.items.filter(function (d) { return d.id === id; })[0]; }
  RD.open = function (id) { var d = byId(id); if (!d) return; var w = window.open('', '_blank'); RD.signed(d.path).then(function (u) { if (w) w.location = u; else location.href = u; }).catch(function (e) { if (w) w.close(); T('⚠️ ' + errTxt(e)); }); };
  RD.download = function (id) { var d = byId(id); if (!d) return; RD.signed(d.path, d.nom || d.titre).then(function (u) { var a = document.createElement('a'); a.href = u; a.download = d.nom || d.titre; document.body.appendChild(a); a.click(); a.remove(); }).catch(function (e) { T('⚠️ ' + errTxt(e)); }); };
  RD.share = function (id) {
    var d = byId(id); if (!d) return;
    RD.signed(d.path).then(function (u) { if (window.RM && RM.share) return RM.share({ title: d.titre, text: d.titre, url: u, fileUrl: u, fileName: d.nom || d.titre, mime: d.mime }); if (navigator.share) return navigator.share({ title: d.titre, url: u }); window.prompt('Lien valable 1 heure :', u); }).catch(function (e) { T('⚠️ ' + errTxt(e)); });
  };
  RD.edit = function (id) {
    var d = byId(id); if (!d) return;
    window.modal('<h3>Modifier le document</h3><label>Titre</label><input id="rdeT" value="' + esc(d.titre) + '" style="width:100%;padding:8px;border:1px solid var(--line);border-radius:8px"/><label style="margin-top:8px;display:block">Catégorie</label><select id="rdeC" style="width:100%;padding:8px">' + CATS.map(function (c) { return '<option' + (c === d.categorie ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select><label style="margin-top:8px;display:block">Note</label><textarea id="rdeN" rows="3" style="width:100%;padding:8px">' + esc(d.note) + '</textarea><div class="row" style="margin-top:10px"><button class="btn" onclick="RD.editSave(\'' + esc(id) + '\')">Enregistrer</button><button class="btn alt" onclick="fermerModal()">Annuler</button></div>');
  };
  RD.editSave = function (id) {
    rpc('recas_update_doc', { p_id: id, p: { titre: $('rdeT').value, categorie: $('rdeC').value, note: $('rdeN').value } }).then(function (r) { var i = L.items.findIndex(function (x) { return x.id === id; }); if (i >= 0) L.items[i] = r; window.fermerModal(); render(); stats(); }).catch(function (e) { T('⚠️ ' + errTxt(e)); });
  };
  RD.del = function (id) {
    var d = byId(id); if (!d || !confirm('Supprimer « ' + d.titre + ' » définitivement ?')) return;
    rpc('recas_del_doc', { p_id: id }).then(function (r) {
      if (r && r.path) fetch(sbUrl() + '/storage/v1/object/recas-docs/' + r.path, { method: 'DELETE', headers: { apikey: window.RECAS_SB_KEY, Authorization: 'Bearer ' + window.RECAS_token() } }).catch(function () { });
      L.items = L.items.filter(function (x) { return x.id !== id; }); render(); stats(); T('Document supprimé');
    }).catch(function (e) { T('⚠️ ' + errTxt(e)); });
  };
  RD.listPdf = function () {
    T('Préparation du PDF…'); var rows = [], cur = null;
    (function next() { return rpc('recas_list_docs', { p_search: L.q, p_cat: L.cat, p_after_k: cur ? cur.k : null, p_after_id: cur ? cur.id : null, p_limit: 200 }).then(function (a) { a = a || []; a.forEach(function (d) { rows.push([fdate(d.date), d.titre, d.categorie, d.nom || '', fmtSize(d.taille)]); }); if (a.length === 200 && rows.length < 5000) { cur = { k: a[199]._k, id: a[199].id }; return next(); } }); })()
      .then(function () { return RD.table('Liste des documents', ['Date', 'Titre', 'Catégorie', 'Fichier', 'Taille'], rows, 'RECAS-documents-' + today() + '.pdf'); }).catch(function (e) { T('⚠️ ' + errTxt(e)); });
  };
  var upBusy = Promise.resolve();
  RD.importFiles = function (files) {
    files = Array.prototype.slice.call(files || []); if (!files.length) return; var m = $('rdUpMsg'); var n = 0, ko = 0;
    files.forEach(function (f) {
      upBusy = upBusy.then(function () {
        if (f.size > 50 * 1048576) { ko++; m.innerHTML = '<span class="rd-ko">⚠️ ' + esc(f.name) + ' dépasse 50 Mo</span>'; return; }
        m.textContent = 'Envoi de ' + f.name + '…';
        var cat = /^image\//.test(f.type) ? 'Photos' : /^video\//.test(f.type) ? 'Vidéos' : 'Autre';
        return RD.saveFile(f, { titre: f.name.replace(/\.[^.]+$/, ''), nom: f.name, mime: f.type || 'application/octet-stream', categorie: cat, source: 'import' }, function (p) { m.textContent = 'Envoi de ' + f.name + ' · ' + Math.round(p * 100) + ' %'; })
          .then(function () { n++; }).catch(function (e) { ko++; m.innerHTML = '<span class="rd-ko">⚠️ ' + esc(f.name) + ' : ' + esc(errTxt(e)) + '</span>'; });
      }).then(function () { if (f === files[files.length - 1]) { if (!ko) m.innerHTML = '<span class="rd-ok">✓ ' + n + ' fichier(s) ajouté(s)</span>'; L.dirty = false; RD.reload(); } });
    });
  };

  /* ============================================================
     4) SCANNER DE DOCUMENTS (plusieurs pages → un PDF)
     ============================================================ */
  var SC = { pages: [] };
  function scanUi() {
    var el = $('rdScan'); if (!el) return;
    el.innerHTML = '<h4 style="margin:0 0 6px">📠 Scanner un document</h4><p class="muted" style="font-size:13px;margin:0 0 8px">Photographiez chaque page (ou choisissez des images). Elles sont nettoyées comme un scan, puis assemblées dans <strong>un seul PDF</strong> enregistré dans vos documents.</p>'
      + '<div class="rd-bar"><button class="btn" onclick="$(\'rdScCam\').click()">📷 Photographier une page</button><button class="btn alt" onclick="$(\'rdScPick\').click()">🖼️ Choisir des images</button><label style="font-size:13px"><input type="checkbox" id="rdScColor"/> garder les couleurs</label></div>'
      + '<input type="file" id="rdScCam" accept="image/*" capture="environment" style="display:none" onchange="RD.scanAdd(this.files);this.value=\'\'"/><input type="file" id="rdScPick" accept="image/*" multiple style="display:none" onchange="RD.scanAdd(this.files);this.value=\'\'"/>'
      + '<div class="rd-pg" id="rdPages"></div><div id="rdScForm" style="display:none;margin-top:12px"><div class="rd-bar"><input id="rdScT" placeholder="Titre du document" style="flex:1;min-width:200px;padding:8px;border:1px solid var(--line);border-radius:8px"/><select id="rdScC">' + CATS.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('') + '</select></div>'
      + '<div class="rd-bar"><button class="btn" onclick="RD.scanSave(\'pdf\')">📄 Créer le PDF et l\'enregistrer</button><button class="btn alt" onclick="RD.scanSave(\'dl\')">⬇️ Télécharger seulement</button><button class="btn warn" onclick="RD.scanClear()">Tout effacer</button></div></div><div class="rd-st" id="rdScMsg"></div><div class="rd-prog" style="display:none" id="rdScPr"><div></div></div>';
    scanPages();
  }
  function scanPages() {
    var el = $('rdPages'); if (!el) return;
    el.innerHTML = SC.pages.map(function (p, i) { return '<div><img src="' + p.url + '" alt="page ' + (i + 1) + '"/><div class="o"><button onclick="RD.scanMove(' + i + ',-1)">◀</button><span style="font-size:11px">' + (i + 1) + '</span><button onclick="RD.scanDel(' + i + ')">✕</button><button onclick="RD.scanMove(' + i + ',1)">▶</button></div></div>'; }).join('');
    var f = $('rdScForm'); if (f) f.style.display = SC.pages.length ? 'block' : 'none';
  }
  RD.scanAdd = function (files) {
    files = Array.prototype.slice.call(files || []).filter(function (f) { return /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic)$/i.test(f.name); }); if (!files.length) return;
    var m = $('rdScMsg'), chain = Promise.resolve();
    files.forEach(function (f) {
      chain = chain.then(function () {
        m.textContent = 'Traitement de l\'image…';
        var gray = !($('rdScColor') && $('rdScColor').checked);
        var proc = (window.RM && RM.processImage) ? RM.processImage(f, { gray: gray, max: 2000 }) : Promise.resolve({ blob: f, w: 0, h: 0 });
        return proc.then(function (r) { SC.pages.push({ blob: r.blob, url: URL.createObjectURL(r.blob) }); scanPages(); });
      });
    });
    chain.then(function () { m.textContent = SC.pages.length + ' page(s) prête(s).'; var t = $('rdScT'); if (t && !t.value) t.value = 'Scan du ' + new Date().toLocaleDateString('fr-FR'); }).catch(function (e) { m.innerHTML = '<span class="rd-ko">⚠️ ' + esc(e.message) + '</span>'; });
  };
  RD.scanMove = function (i, d) { var j = i + d; if (j < 0 || j >= SC.pages.length) return; var t = SC.pages[i]; SC.pages[i] = SC.pages[j]; SC.pages[j] = t; scanPages(); };
  RD.scanDel = function (i) { SC.pages.splice(i, 1); scanPages(); };
  RD.scanClear = function () { SC.pages = []; scanPages(); $('rdScMsg').textContent = ''; };
  function imgDim(blob) { return new Promise(function (res, rej) { var u = URL.createObjectURL(blob), i = new Image(); i.onload = function () { res({ img: i, w: i.naturalWidth, h: i.naturalHeight, u: u }); }; i.onerror = function () { rej(new Error('Image illisible')); }; i.src = u; }); }
  RD.pagesToPdf = function (pages) {
    return RD.ready().then(function (jsPDF) {
      var doc = null, chain = Promise.resolve();
      pages.forEach(function (p, idx) {
        chain = chain.then(function () { return imgDim(p.blob); }).then(function (d) {
          var land = d.w > d.h, pw = land ? 297 : 210, ph = land ? 210 : 297;
          if (!doc) doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: land ? 'landscape' : 'portrait' }); else doc.addPage('a4', land ? 'landscape' : 'portrait');
          var k = Math.min((pw - 8) / d.w, (ph - 8) / d.h), w = d.w * k, h = d.h * k;
          var cv = document.createElement('canvas'); cv.width = d.w; cv.height = d.h; cv.getContext('2d').drawImage(d.img, 0, 0);
          doc.addImage(cv.toDataURL('image/jpeg', 0.85), 'JPEG', (pw - w) / 2, (ph - h) / 2, w, h, undefined, 'FAST'); URL.revokeObjectURL(d.u);
        });
      });
      return chain.then(function () { return doc; });
    });
  };
  RD.scanSave = function (mode) {
    if (!SC.pages.length) return; var m = $('rdScMsg'), pr = $('rdScPr'); m.textContent = 'Création du PDF…';
    var titre = ($('rdScT').value || '').trim() || ('Scan du ' + new Date().toLocaleDateString('fr-FR')), cat = $('rdScC').value;
    RD.pagesToPdf(SC.pages).then(function (doc) {
      var blob = doc.output('blob'), nom = safeName(titre) + '.pdf';
      if (mode === 'dl') { dl(blob, nom); m.innerHTML = '<span class="rd-ok">✓ PDF téléchargé</span>'; return; }
      pr.style.display = 'block'; m.textContent = 'Enregistrement…';
      return RD.saveFile(blob, { titre: titre, categorie: cat, nom: nom, mime: 'application/pdf', source: 'scan', note: SC.pages.length + ' page(s)' }, function (p) { pr.firstChild.style.width = Math.round(p * 100) + '%'; })
        .then(function () { m.innerHTML = '<span class="rd-ok">✓ « ' + esc(titre) + ' » enregistré dans Documents (' + SC.pages.length + ' page(s))</span>'; SC.pages = []; scanPages(); pr.style.display = 'none'; $('rdScT').value = ''; L.dirty = true; });
    }).catch(function (e) { pr.style.display = 'none'; m.innerHTML = '<span class="rd-ko">⚠️ ' + esc(errTxt(e)) + '</span>'; });
  };

  /* ============================================================
     5) CAMÉRA : photo + vidéo, enregistrées dans Documents
     ============================================================ */
  var CM = { stream: null, rec: null, chunks: [], bytes: 0, facing: 'environment', t0: 0, timer: 0, caps: [] }, MAX_MB = 45, MAX_S = 600;
  function camUi() {
    var el = $('rdCam'); if (!el) return;
    el.innerHTML = '<h4 style="margin:0 0 6px">🎥 Caméra : photo et vidéo</h4><p class="muted" style="font-size:13px;margin:0 0 6px">Filmez ou photographiez directement ; chaque prise peut être enregistrée dans vos documents (' + MAX_MB + ' Mo ou 10 min maximum par vidéo).</p>'
      + '<video id="rdVid" class="rd-vid" playsinline muted></video><div class="rd-bar"><button class="btn" id="rdCStart" onclick="RD.camStart()">▶️ Démarrer la caméra</button><button class="btn alt" id="rdCFlip" onclick="RD.camFlip()" disabled>🔄 Basculer</button><button class="btn" id="rdCPhoto" onclick="RD.camPhoto()" disabled>📸 Photo</button><button class="btn warn" id="rdCRec" onclick="RD.camRec()" disabled>🔴 Filmer</button><button class="btn alt" id="rdCStop" onclick="RD.camStop()" disabled>⏹️ Arrêter la caméra</button></div><div class="rd-st" id="rdCMsg">Touchez « Démarrer la caméra ».</div><div id="rdCaps"></div>';
    capsRender();
  }
  function cmsg(t) { var e = $('rdCMsg'); if (e) e.textContent = t; }
  function cbtn(on, rec) { ['rdCFlip', 'rdCPhoto', 'rdCStop'].forEach(function (i) { var b = $(i); if (b) b.disabled = !on || (rec && i !== 'rdCStop' && i !== 'rdCPhoto'); }); var r = $('rdCRec'); if (r) { r.disabled = !on; r.textContent = rec ? '⏹️ Terminer la vidéo' : '🔴 Filmer'; } var s = $('rdCStart'); if (s) s.disabled = on; }
  RD.camStart = function () {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { cmsg('⚠️ Caméra indisponible (connexion sécurisée requise).'); return; }
    cmsg('Ouverture de la caméra…'); var base = { video: { facingMode: CM.facing, width: { ideal: 1280 }, height: { ideal: 720 } } };
    navigator.mediaDevices.getUserMedia(Object.assign({ audio: true }, base)).catch(function () { return navigator.mediaDevices.getUserMedia(base); }).then(function (s) {
      CM.stream = s; var v = $('rdVid'); v.srcObject = s; v.muted = true; v.play().catch(function () { }); cbtn(true, false); cmsg(s.getAudioTracks().length ? 'Caméra prête (micro actif).' : 'Caméra prête (sans micro).');
    }).catch(function (e) { cmsg(e && e.name === 'NotAllowedError' ? '⚠️ Accès refusé : autorisez la caméra dans les réglages du navigateur.' : '⚠️ Caméra introuvable ou occupée.'); cbtn(false, false); });
  };
  function camStop() {
    clearInterval(CM.timer); if (CM.rec && CM.rec.state !== 'inactive') { try { CM.rec.stop(); } catch (e) { } }
    if (CM.stream) { CM.stream.getTracks().forEach(function (t) { t.stop(); }); CM.stream = null; } var v = $('rdVid'); if (v) v.srcObject = null; cbtn(false, false);
  }
  RD.camStop = function () { camStop(); cmsg('Caméra arrêtée.'); };
  RD.camFlip = function () { CM.facing = CM.facing === 'environment' ? 'user' : 'environment'; camStop(); RD.camStart(); };
  RD.camPhoto = function () {
    var v = $('rdVid'); if (!CM.stream || !v.videoWidth) return; var cv = document.createElement('canvas'); cv.width = v.videoWidth; cv.height = v.videoHeight; cv.getContext('2d').drawImage(v, 0, 0);
    cv.toBlob(function (b) { if (b) { CM.caps.push({ type: 'photo', blob: b, url: URL.createObjectURL(b), ext: 'jpg', mime: 'image/jpeg' }); capsRender(); cmsg('📸 Photo prise.'); } }, 'image/jpeg', 0.9);
  };
  RD.camRec = function () {
    if (!CM.stream) return;
    if (CM.rec && CM.rec.state === 'recording') { CM.rec.stop(); return; }
    if (!window.MediaRecorder) { cmsg('⚠️ Enregistrement vidéo non géré par ce navigateur.'); return; }
    var types = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'], mt = types.filter(function (t) { return MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t); })[0] || '';
    CM.chunks = []; CM.bytes = 0; var r; try { r = new MediaRecorder(CM.stream, mt ? { mimeType: mt, videoBitsPerSecond: 1200000 } : {}); } catch (e) { cmsg('⚠️ ' + e.message); return; }
    CM.rec = r; r.ondataavailable = function (e) { if (e.data && e.data.size) { CM.chunks.push(e.data); CM.bytes += e.data.size; if (CM.bytes > MAX_MB * 1048576 * 0.97 && r.state === 'recording') r.stop(); } };
    r.onstop = function () { clearInterval(CM.timer); var type = (r.mimeType || mt || 'video/webm').split(';')[0], b = new Blob(CM.chunks, { type: type }); cbtn(!!CM.stream, false); if (b.size) { CM.caps.push({ type: 'video', blob: b, url: URL.createObjectURL(b), ext: /mp4/.test(type) ? 'mp4' : 'webm', mime: type }); capsRender(); cmsg('🎞️ Vidéo prête (' + fmtSize(b.size) + ').'); } };
    r.start(1000); CM.t0 = Date.now(); cbtn(true, true); CM.timer = setInterval(function () { var s = Math.round((Date.now() - CM.t0) / 1000); cmsg('🔴 Enregistrement… ' + Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') + ' · ' + fmtSize(CM.bytes)); if (s >= MAX_S && r.state === 'recording') r.stop(); }, 500);
  };
  function capsRender() {
    var el = $('rdCaps'); if (!el) return;
    el.innerHTML = CM.caps.map(function (c, i) {
      return '<div class="rd-item" style="align-items:flex-start"><div style="width:140px;flex:none">' + (c.type === 'photo' ? '<img src="' + c.url + '" style="width:100%;border-radius:8px" alt=""/>' : '<video src="' + c.url + '" controls playsinline style="width:100%;border-radius:8px"></video>') + '</div>'
        + '<div class="rd-i"><b>' + (c.type === 'photo' ? '📸 Photo' : '🎞️ Vidéo') + ' · ' + fmtSize(c.blob.size) + '</b><input id="rdCt' + i + '" placeholder="Titre" value="' + (c.type === 'photo' ? 'Photo' : 'Vidéo') + ' du ' + new Date().toLocaleDateString('fr-FR') + '" style="width:100%;padding:7px;margin:6px 0;border:1px solid var(--line);border-radius:8px"/>'
        + '<select id="rdCc' + i + '">' + CATS.map(function (k) { return '<option' + (k === (c.type === 'photo' ? 'Photos' : 'Vidéos') ? ' selected' : '') + '>' + esc(k) + '</option>'; }).join('') + '</select><div class="rd-a" style="margin-top:8px"><button class="btn sm" onclick="RD.capSave(' + i + ')">💾 Enregistrer dans Documents</button><button class="btn sm alt" onclick="RD.capDl(' + i + ')">⬇️</button><button class="btn sm warn" onclick="RD.capDel(' + i + ')">Jeter</button></div><div class="rd-st" id="rdCs' + i + '"></div></div></div>';
    }).join('');
  }
  RD.capDl = function (i) { var c = CM.caps[i]; if (c) dl(c.blob, 'RECAS-' + c.type + '-' + Date.now() + '.' + c.ext); };
  RD.capDel = function (i) { CM.caps.splice(i, 1); capsRender(); };
  RD.capSave = function (i) {
    var c = CM.caps[i], s = $('rdCs' + i); if (!c) return; if (c.blob.size > 50 * 1048576) { s.innerHTML = '<span class="rd-ko">Fichier trop volumineux (50 Mo max).</span>'; return; }
    var titre = ($('rdCt' + i).value || '').trim() || 'Prise caméra', cat = $('rdCc' + i).value; s.textContent = 'Envoi…';
    RD.saveFile(c.blob, { titre: titre, categorie: cat, nom: safeName(titre) + '.' + c.ext, mime: c.mime, source: c.type }, function (p) { s.textContent = 'Envoi… ' + Math.round(p * 100) + ' %'; })
      .then(function () { CM.caps.splice(i, 1); capsRender(); cmsg('✓ « ' + titre + ' » enregistré dans Documents.'); L.dirty = true; }).catch(function (e) { s.innerHTML = '<span class="rd-ko">⚠️ ' + esc(errTxt(e)) + '</span>'; });
  };

  /* ============================================================
     6) BRANCHEMENTS
     ============================================================ */
  function adminUi() {
    if (!isAdmin()) return;
    if (window.RM && RM.addTab) {
      var made = RM.addTab('docs', '📁 Documents', pane(), function () { RD.reload(); }, 'medias');
      if (made) { var dz = $('rdDrop'); if (dz) { ['dragenter', 'dragover'].forEach(function (e) { dz.addEventListener(e, function (ev) { ev.preventDefault(); dz.classList.add('on'); }); }); ['dragleave', 'drop'].forEach(function (e) { dz.addEventListener(e, function (ev) { ev.preventDefault(); dz.classList.remove('on'); }); }); dz.addEventListener('drop', function (ev) { RD.importFiles(ev.dataTransfer.files); }); } }
    }
    RD.addPdfButtons();
  }
  function hooks() {
    var oa = window.renderAdmin; if (typeof oa === 'function') window.renderAdmin = function () { oa.apply(this, arguments); try { adminUi(); } catch (e) { console.warn(e); } };
    var op = window.go; if (typeof op === 'function') window.go = function (p) {
      var r = op.apply(this, arguments);
      if (p === 'formdeces') { try { initPads(); } catch (e) { console.warn(e); } }
      if (p !== 'admin') camStop();
      try { RD.addPdfButtons(); } catch (e) { }
      return r;
    };
    window.RECAS_onAdmin && window.RECAS_onAdmin(function (now) { if (!now) { camStop(); } var a = $('fd_arch'); if (a) a.style.display = now ? 'inline-block' : 'none'; });
  }
  function init() { buildPage(); hooks(); setInterval(function () { try { RD.addPdfButtons(); if (isAdmin()) adminUi(); } catch (e) { } }, 2500); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  console.log('RECAS : PDF, formulaire de décès, documents, scanner et caméra prêts.');
})();
