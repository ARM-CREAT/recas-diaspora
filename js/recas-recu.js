/* ============================================================
   RECAS — recas-recu.js · « Envoyer mon reçu de paiement » (cotisation payée à la banque)
   Page publique : n° d'inscription, nom, prénom, téléphone, montant… + justificatif
   (photo, scan de plusieurs pages, ou PDF) → reçu « En attente » pour le bureau,
   et téléchargement d'un JUSTIFICATIF D'ENVOI en PDF.
   Script classique, chargé AVANT recas-modern.js. S'il échoue, le reste du site fonctionne.
   ============================================================ */
(function () {
  'use strict';
  var RV = window.RV = {};
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function T(m) { if (typeof window.toast === 'function') window.toast(m); }
  function css(t) { var s = document.createElement('style'); s.textContent = t; document.head.appendChild(s); }
  function rid(n) { var a = new Uint8Array(n || 12); if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(a); else for (var i = 0; i < a.length; i++) a[i] = Math.random() * 256; return Array.prototype.map.call(a, function (b) { return (b % 36).toString(36); }).join(''); }
  function digits(s) { return String(s || '').replace(/\D/g, ''); }
  function fsize(n) { n = +n || 0; return n > 1048576 ? (n / 1048576).toFixed(1) + ' Mo' : n > 1024 ? Math.round(n / 1024) + ' Ko' : n + ' o'; }
  function fdate(d) { try { return new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' }); } catch (e) { return d || ''; } }
  function rpc(n, a) {
    if (!window.sb) return Promise.reject(new Error('Le site n\'est pas encore relié à sa base de données.'));
    return window.sb.rpc(n, a || {}).then(function (r) { if (r.error) { var e = new Error(r.error.message || 'erreur'); e.code = r.error.code; throw e; } return r.data; });
  }

  var MAX_BYTES = 8 * 1048576;
  var S = { pages: [], pdf: null, busy: false, last: null };
  var LS = 'recas_envois';
  function lsGet() { try { return JSON.parse(localStorage.getItem(LS) || '[]'); } catch (e) { return []; } }
  function lsPut(a) { try { localStorage.setItem(LS, JSON.stringify(a.slice(0, 30))); } catch (e) { } }

  css('.rv label{display:block;font-size:12px;color:var(--muted);margin:8px 0 3px}.rv input[type=text],.rv input[type=date],.rv input[type=tel],.rv input[type=number],.rv select{width:100%;padding:9px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--text);font:inherit}'
    + '.rv .g2{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:0 12px}.rv h4{margin:0 0 4px}.rv .row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}'
    + '.rv-pg{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.rv-pg>div{width:96px}.rv-pg img{width:96px;height:128px;object-fit:cover;border-radius:8px;border:1px solid var(--line)}.rv-pg .o{display:flex;justify-content:space-between;margin-top:3px}.rv-pg .o button{border:1px solid var(--line);background:var(--card);color:var(--text);border-radius:6px;padding:2px 7px;cursor:pointer}'
    + '.rv-file{border:1px solid var(--line);border-radius:10px;padding:10px;background:var(--card);margin-top:10px;display:flex;gap:10px;align-items:center}.rv-st{font-size:13px;margin-top:8px;color:var(--muted)}.rv-ok{color:var(--vert,#1b7a39);font-weight:700}.rv-ko{color:var(--rouge,#cf2e2e);font-weight:700}'
    + '.rv-ref{font:700 22px/1.2 ui-monospace,Menlo,monospace;letter-spacing:1px;margin:6px 0;color:var(--bleu,#15366b)}.rv-prog{height:6px;background:var(--line);border-radius:6px;overflow:hidden;margin-top:8px}.rv-prog>div{height:100%;width:0;background:var(--vert,#1b7a39);transition:width .2s}'
    + '.rv-hist{border:1px solid var(--line);border-radius:10px;padding:8px 10px;margin-top:8px;display:flex;gap:8px;flex-wrap:wrap;align-items:center;background:var(--card)}.rv-hist .i{flex:1;min-width:180px;font-size:13px}');

  function fld(id, label, type, ph, extra) { return '<div><label for="' + id + '">' + label + '</label><input type="' + (type || 'text') + '" id="' + id + '"' + (ph ? ' placeholder="' + esc(ph) + '"' : '') + (extra || '') + '/></div>'; }

  function buildPage() {
    if ($('page-recu')) return;
    var after = $('page-adhesion') || $('page-association'); if (!after) return;
    var sec = document.createElement('section'); sec.className = 'page'; sec.id = 'page-recu';
    sec.innerHTML = '<div class="h-section"><h3>Envoyer mon reçu de paiement</h3><span class="sub">Cotisation réglée à la banque</span></div>'
      + '<p class="lead-p">Vous avez payé votre cotisation à la banque (virement ou dépôt) ? Envoyez-nous la preuve ici : photographiez ou scannez votre reçu, ou joignez le PDF de votre banque. Le bureau la vérifie, active votre cotisation, et vous gardez un <strong>justificatif d\'envoi en PDF</strong>.</p>'
      + '<div class="rv"><div class="card" id="rvFormCard"><h4>1 · Vos informations</h4><div class="g2">'
      + fld('rv_num', 'N° d\'inscription *', 'text', 'RECAS-2026-00001', ' autocomplete="off" autocapitalize="characters"') + fld('rv_nom', 'Nom *', 'text', '', ' autocomplete="family-name"') + fld('rv_pre', 'Prénom *', 'text', '', ' autocomplete="given-name"') + fld('rv_tel', 'Téléphone * (celui de votre inscription)', 'tel', '+34 600 000 000', ' autocomplete="tel"')
      + '</div><h4 style="margin-top:14px">2 · Le paiement</h4><div class="g2">'
      + fld('rv_mont', 'Montant payé (€) *', 'number', '30', ' step="0.01" min="0" inputmode="decimal"') + fld('rv_date', 'Date du paiement', 'date')
      + '<div><label for="rv_moy">Moyen de paiement</label><select id="rv_moy"><option>Virement bancaire</option><option>Dépôt bancaire</option><option>Autre</option></select></div>' + fld('rv_refp', 'Référence / libellé du virement (facultatif)')
      + '</div><h4 style="margin-top:14px">3 · Votre justificatif</h4><p class="muted" style="font-size:13px;margin:0 0 8px">Choisissez l\'une des options. Plusieurs pages ? Ajoutez-les une à une : elles seront assemblées en un seul PDF.</p>'
      + '<div class="row"><button class="btn" type="button" onclick="document.getElementById(\'rv_cam\').click()">📷 Photographier / scanner</button><button class="btn alt" type="button" onclick="document.getElementById(\'rv_pick\').click()">🖼️ Choisir des images</button><button class="btn alt" type="button" onclick="document.getElementById(\'rv_pdf\').click()">📕 Joindre un PDF</button></div>'
      + '<div class="row" style="margin-top:6px"><label style="margin:0;display:flex;gap:6px;align-items:center;color:var(--text);font-size:13px"><input type="checkbox" id="rv_color"/> garder les couleurs</label><label style="margin:0;display:flex;gap:6px;align-items:center;color:var(--text);font-size:13px"><input type="checkbox" id="rv_ocr" checked/> remplir le montant automatiquement</label></div>'
      + '<input type="file" id="rv_cam" accept="image/*" capture="environment" style="display:none"/><input type="file" id="rv_pick" accept="image/*" multiple style="display:none"/><input type="file" id="rv_pdf" accept="application/pdf,.pdf" style="display:none"/>'
      + '<div id="rv_files"></div><div class="rv-st" id="rv_msg"></div><div class="rv-prog" id="rv_pr" style="display:none"><div></div></div>'
      + '<div class="row" style="margin-top:14px"><button class="btn gold" type="button" id="rv_send" onclick="RV.send()">📤 Envoyer mon reçu</button><button class="btn warn" type="button" onclick="RV.reset()">↺ Recommencer</button></div>'
      + '<p class="muted" style="font-size:12px;margin:10px 0 0">Vos informations servent uniquement à identifier votre paiement. Votre numéro d\'inscription et votre téléphone sont vérifiés avant l\'envoi.</p></div>'
      + '<div class="card" id="rvDone" style="display:none;margin-top:14px"></div>'
      + '<div class="card" style="margin-top:14px"><h4>Suivre un envoi</h4><div class="g2">' + fld('rv_sref', 'Référence (RC-XXXXXXXX)') + fld('rv_stel', 'Téléphone', 'tel') + '</div><div class="row" style="margin-top:8px"><button class="btn alt" type="button" onclick="RV.track()">🔎 Voir l\'état</button></div><div class="rv-st" id="rv_track"></div><div id="rv_hist"></div></div></div>';
    after.parentNode.insertBefore(sec, after.nextSibling);
    $('rv_cam').onchange = function () { RV.addImages(this.files); this.value = ''; };
    $('rv_pick').onchange = function () { RV.addImages(this.files); this.value = ''; };
    $('rv_pdf').onchange = function () { RV.setPdf(this.files[0]); this.value = ''; };
    hist();
  }
  function msg(t, cls) { var e = $('rv_msg'); if (!e) return; e.className = 'rv-st ' + (cls || ''); e.textContent = t; }

  /* ---------------- justificatif : images / PDF ---------------- */
  RV.addImages = function (files) {
    files = Array.prototype.slice.call(files || []).filter(function (f) { return /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic)$/i.test(f.name); }); if (!files.length) return;
    if (S.pdf) { S.pdf = null; }
    var chain = Promise.resolve(), gray = !($('rv_color') && $('rv_color').checked);
    files.forEach(function (f) {
      chain = chain.then(function () {
        msg('Traitement de l\'image…');
        var proc = (window.RM && RM.processImage) ? RM.processImage(f, { gray: gray, max: 1800 }) : Promise.resolve({ blob: f });
        return proc.then(function (r) {
          var pg = { blob: r.blob, url: URL.createObjectURL(r.blob) }; S.pages.push(pg); render();
          if ($('rv_ocr') && $('rv_ocr').checked && window.RM && RM.ocr && S.pages.length === 1) {
            msg('Lecture automatique du reçu…');
            return RM.ocr(r.blob, function (p) { msg('Lecture automatique… ' + Math.round(p * 100) + ' %'); }).then(function (txt) {
              S.ocr = txt || ''; var p = RM.parse(S.ocr), n = 0;
              if (p.montant != null && !$('rv_mont').value) { $('rv_mont').value = p.montant; n++; }
              if (p.dateRecu && !$('rv_date').value) { $('rv_date').value = p.dateRecu; n++; }
              if (p.num && !$('rv_num').value) { $('rv_num').value = p.num; n++; }
              msg(n ? '✓ Informations lues : vérifiez-les avant d\'envoyer.' : 'Image prête. Renseignez le montant.');
            });
          }
        });
      });
    });
    chain.then(function () { if (!/Informations lues/.test(($('rv_msg') || {}).textContent || '')) msg(S.pages.length + ' page(s) prête(s).'); }).catch(function (e) { msg('⚠️ ' + e.message, 'rv-ko'); });
  };
  RV.setPdf = function (f) {
    if (!f) return;
    if (!/pdf/i.test(f.type) && !/\.pdf$/i.test(f.name)) { msg('⚠️ Ce fichier n\'est pas un PDF.', 'rv-ko'); return; }
    if (f.size > MAX_BYTES) { msg('⚠️ PDF trop volumineux (' + fsize(f.size) + ') : 8 Mo maximum.', 'rv-ko'); return; }
    S.pages = []; S.pdf = f; S.ocr = ''; render(); msg('PDF prêt : ' + f.name);
  };
  RV.move = function (i, d) { var j = i + d; if (j < 0 || j >= S.pages.length) return; var t = S.pages[i]; S.pages[i] = S.pages[j]; S.pages[j] = t; render(); };
  RV.del = function (i) { S.pages.splice(i, 1); render(); };
  function render() {
    var el = $('rv_files'); if (!el) return;
    if (S.pdf) { el.innerHTML = '<div class="rv-file"><span style="font-size:30px">📕</span><div style="flex:1"><b>' + esc(S.pdf.name) + '</b><br><small class="muted">' + fsize(S.pdf.size) + '</small></div><button class="btn sm warn" type="button" onclick="RV.clearFile()">Retirer</button></div>'; return; }
    el.innerHTML = '<div class="rv-pg">' + S.pages.map(function (p, i) { return '<div><img src="' + p.url + '" alt="page ' + (i + 1) + '"/><div class="o"><button type="button" onclick="RV.move(' + i + ',-1)">◀</button><span style="font-size:11px">' + (i + 1) + '</span><button type="button" onclick="RV.del(' + i + ')">✕</button><button type="button" onclick="RV.move(' + i + ',1)">▶</button></div></div>'; }).join('') + '</div>';
  }
  RV.clearFile = function () { S.pdf = null; S.pages = []; render(); msg(''); };
  RV.reset = function () {
    if (S.busy) return;
    ['rv_num', 'rv_nom', 'rv_pre', 'rv_tel', 'rv_mont', 'rv_date', 'rv_refp'].forEach(function (i) { if ($(i)) $(i).value = ''; });
    S.pages = []; S.pdf = null; S.ocr = ''; render(); msg(''); var d = $('rvDone'); if (d) d.style.display = 'none';
  };
  RV.prefill = function (o) {
    o = o || {}; if (!$('rv_num')) return;
    if (o.num) $('rv_num').value = o.num; if (o.tel) $('rv_tel').value = o.tel; if (o.nom && !$('rv_nom').value) $('rv_nom').value = o.nom; if (o.prenom && !$('rv_pre').value) $('rv_pre').value = o.prenom;
  };

  /* ---------------- envoi ---------------- */
  function finalBlob() {
    if (S.pdf) return Promise.resolve({ blob: S.pdf, mime: 'application/pdf', ext: 'pdf', pages: 0, name: S.pdf.name });
    if (S.pages.length === 1) return Promise.resolve({ blob: S.pages[0].blob, mime: 'image/jpeg', ext: 'jpg', pages: 1, name: 'recu.jpg' });
    if (!(window.RD && RD.pagesToPdf)) return Promise.reject(new Error('Assemblage PDF indisponible : envoyez une seule page à la fois.'));
    return RD.pagesToPdf(S.pages).then(function (doc) { return { blob: doc.output('blob'), mime: 'application/pdf', ext: 'pdf', pages: S.pages.length, name: 'recu-' + S.pages.length + '-pages.pdf' }; });
  }
  function upload(blob, ext, mime, onProg) {
    var path = 'incoming/' + rid(20) + '.' + ext;
    return new Promise(function (res, rej) {
      var x = new XMLHttpRequest(); x.open('POST', window.RECAS_SB_URL + '/storage/v1/object/recas-recus/' + path);
      x.setRequestHeader('apikey', window.RECAS_SB_KEY); x.setRequestHeader('Authorization', 'Bearer ' + window.RECAS_token()); x.setRequestHeader('Content-Type', mime); x.setRequestHeader('x-upsert', 'false');
      x.upload.onprogress = function (e) { if (onProg && e.lengthComputable) onProg(e.loaded / e.total); };
      x.onload = function () { if (x.status >= 200 && x.status < 300) res(path); else { var m = ''; try { m = JSON.parse(x.responseText).message; } catch (_) { } var e = new Error(m || ('HTTP ' + x.status)); e.status = x.status; rej(e); } };
      x.onerror = function () { rej(new Error('Réseau indisponible : vérifiez votre connexion et réessayez.')); }; x.send(blob);
    });
  }
  function errTxt(e) {
    var c = e && e.code, m = (e && e.message) || 'erreur', s = e && e.status;
    if (c === '42501' || /incorrect/i.test(m)) return 'Numéro d\'inscription ou téléphone incorrect. Utilisez le téléphone donné lors de votre inscription.';
    if (c === '53400' || /trop de re/i.test(m)) return 'Vous avez déjà plusieurs reçus en attente : le bureau doit d\'abord les traiter.';
    if (s === 413 || /too large|exceeded|taille/i.test(m)) return 'Fichier trop volumineux (8 Mo maximum).';
    if (s === 404 || /bucket not found|does not exist|schema cache/i.test(m)) return 'Service pas encore installé côté association (SQL à exécuter). Contactez le bureau.';
    if (s === 400 && /mime/i.test(m)) return 'Type de fichier non accepté (PDF, JPG ou PNG).';
    return m;
  }
  function val(id) { return ($(id) ? $(id).value : '').trim(); }
  RV.send = function () {
    if (S.busy) return;
    var num = val('rv_num').toUpperCase().replace(/\s+/g, ''), nom = val('rv_nom'), pre = val('rv_pre'), tel = val('rv_tel'), mont = parseFloat(val('rv_mont'));
    if (!/^RECAS-\d{4}-\d{5}$/.test(num)) return msg('⚠️ N° d\'inscription invalide (exemple : RECAS-2026-00001).', 'rv-ko');
    if (!nom || !pre) return msg('⚠️ Indiquez votre nom et votre prénom.', 'rv-ko');
    if (digits(tel).length < 8) return msg('⚠️ Indiquez votre téléphone (celui de votre inscription).', 'rv-ko');
    if (!(mont > 0) || mont > 100000) return msg('⚠️ Indiquez le montant payé.', 'rv-ko');
    if (!S.pdf && !S.pages.length) return msg('⚠️ Ajoutez votre reçu : photo, scan ou PDF.', 'rv-ko');
    if (!navigator.onLine) return msg('⚠️ Vous êtes hors-ligne : réessayez avec une connexion.', 'rv-ko');
    S.busy = true; $('rv_send').disabled = true; var pr = $('rv_pr'); pr.style.display = 'block'; pr.firstChild.style.width = '10%'; msg('Préparation du document…');
    var info = { num: num, nom: nom, prenom: pre, tel: tel, montant: mont, dateRecu: val('rv_date') || null, moyen: val('rv_moy') || 'Virement bancaire', refPaiement: val('rv_refp') };
    var fb, thumb = S.pages.length ? S.pages[0].url : null;
    finalBlob().then(function (f) {
      fb = f; if (f.blob.size > MAX_BYTES) throw new Error('Document trop volumineux (' + fsize(f.blob.size) + ') : 8 Mo maximum. Retirez des pages ou choisissez « noir et blanc ».');
      msg('Envoi du document…'); return upload(f.blob, f.ext, f.mime, function (p) { pr.firstChild.style.width = (10 + p * 70) + '%'; });
    }).then(function (path) {
      pr.firstChild.style.width = '88%'; msg('Enregistrement…');
      return rpc('recas_submit_recu', { p_num: num, p_tel: tel, p: { path: path, mime: fb.mime, montant: mont, moyen: info.moyen, dateRecu: info.dateRecu, ocr: (S.ocr || '').slice(0, 3900), nom: nom, prenom: pre, refPaiement: info.refPaiement } });
    }).then(function (r) {
      if (!r || r.ok === false) throw new Error((r && r.error) || 'Envoi refusé');
      pr.firstChild.style.width = '100%';
      var rec = { ref: r.ref, date: r.date || Date.now(), num: num, nom: nom, prenom: pre, tel: tel, montant: mont, dateRecu: info.dateRecu, moyen: info.moyen, refPaiement: info.refPaiement, mime: fb.mime, pages: fb.pages, taille: fb.blob.size, nomFichier: fb.name };
      S.last = { rec: rec, thumb: thumb }; var h = lsGet(); h.unshift(rec); lsPut(h); hist(); done(rec, thumb);
      msg('✓ Reçu envoyé.', 'rv-ok'); setTimeout(function () { pr.style.display = 'none'; }, 800);
      S.pages = []; S.pdf = null; S.ocr = ''; render(); ['rv_mont', 'rv_date', 'rv_refp'].forEach(function (i) { $(i).value = ''; });
    }).catch(function (e) { pr.style.display = 'none'; msg('⚠️ ' + errTxt(e), 'rv-ko'); })
      .then(function () { S.busy = false; $('rv_send').disabled = false; });
  };
  function done(rec, thumb) {
    var d = $('rvDone'); if (!d) return;
    d.style.display = 'block';
    d.innerHTML = '<h4>✅ Votre reçu a bien été envoyé</h4><p style="margin:4px 0">Référence de votre envoi :</p><div class="rv-ref">' + esc(rec.ref) + '</div>'
      + '<p class="muted" style="font-size:13px;margin:4px 0 10px">Le bureau va vérifier votre paiement de <strong>' + esc(rec.montant) + ' €</strong>. Une fois validé, votre cotisation sera enregistrée. Gardez votre justificatif d\'envoi.</p>'
      + '<div class="row"><button class="btn" type="button" onclick="RV.justif(\'' + esc(rec.ref) + '\')">📄 Télécharger mon justificatif d\'envoi (PDF)</button></div>';
    d.scrollIntoView && d.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  /* ---------------- justificatif d'envoi (PDF) ---------------- */
  RV.justif = function (ref) {
    var rec = (S.last && S.last.rec && S.last.rec.ref === ref) ? S.last.rec : lsGet().filter(function (x) { return x.ref === ref; })[0]; if (!rec) return T('Justificatif introuvable sur cet appareil');
    var thumb = (S.last && S.last.rec.ref === ref) ? S.last.thumb : null;
    if (!(window.RD && RD.ready)) return T('⚠️ Générateur PDF indisponible');
    return RD.ready().then(function (jsPDF) {
      var C = RD.C, doc = new jsPDF({ unit: 'mm', format: 'a4' }), W = 210, y = RD.header(doc, 'JUSTIFICATIF D\'ENVOI DE RECU', 'Ref. ' + rec.ref);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(21, 54, 107); doc.text('Justificatif d\'envoi de reçu de paiement', 14, y + 4); doc.setTextColor(0, 0, 0); y += 10;
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(90, 98, 112);
      doc.text(doc.splitTextToSize(C('Ce document atteste que le reçu de paiement ci-dessous a bien été transmis à RECAS. Il ne vaut pas validation de la cotisation : celle-ci est confirmée après vérification par le bureau.'), W - 28), 14, y); doc.setTextColor(0, 0, 0); y += 12;
      doc.setFillColor(238, 243, 251); doc.roundedRect(14, y, W - 28, 20, 2, 2, 'F'); doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(90, 98, 112); doc.text('REFERENCE DE L\'ENVOI', 18, y + 6); doc.setFont('courier', 'bold'); doc.setFontSize(20); doc.setTextColor(21, 54, 107); doc.text(C(rec.ref), 18, y + 15); doc.setTextColor(0, 0, 0);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.text('Envoyé le ' + C(new Date(rec.date).toLocaleDateString('fr-FR') + ' à ' + new Date(rec.date).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })), W - 18, y + 15, { align: 'right' }); y += 28;
      function sec(t) { doc.setFillColor(21, 54, 107); doc.rect(14, y, W - 28, 6, 'F'); doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); doc.text(C(t), 17, y + 4.3); doc.setTextColor(0, 0, 0); y += 8; }
      function kv(a, b) { doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(90, 98, 112); doc.text(C(a), 16, y + 4); doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(0, 0, 0); doc.text(C(b) || '-', 70, y + 4, { maxWidth: W - 90 }); doc.setDrawColor(225, 229, 236); doc.line(14, y + 7, W - 14, y + 7); y += 8; }
      sec('ADHERENT'); kv('N° d\'inscription', rec.num); kv('Nom', rec.nom); kv('Prénom', rec.prenom); kv('Téléphone', rec.tel); y += 3;
      sec('PAIEMENT DECLARE'); kv('Montant', rec.montant + ' EUR'); kv('Date du paiement', rec.dateRecu ? fdate(rec.dateRecu) : ''); kv('Moyen de paiement', rec.moyen); kv('Référence du virement', rec.refPaiement); y += 3;
      sec('DOCUMENT TRANSMIS'); kv('Type', rec.mime === 'application/pdf' ? 'PDF' + (rec.pages ? ' (' + rec.pages + ' page' + (rec.pages > 1 ? 's' : '') + ' scannée' + (rec.pages > 1 ? 's' : '') + ')' : '') : 'Photo / scan'); kv('Fichier', rec.nomFichier); kv('Taille', fsize(rec.taille)); kv('Statut', 'En attente de vérification par le bureau'); y += 3;
      if (thumb) { try { var im = new Image(); im.src = thumb; } catch (e) { } }
      return (thumb ? new Promise(function (res) { var im = new Image(); im.onload = function () { try { var cv = document.createElement('canvas'), k = Math.min(1, 700 / Math.max(im.naturalWidth, im.naturalHeight)); cv.width = Math.round(im.naturalWidth * k); cv.height = Math.round(im.naturalHeight * k); cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height); res({ d: cv.toDataURL('image/jpeg', 0.8), w: cv.width, h: cv.height }); } catch (e) { res(null); } }; im.onerror = function () { res(null); }; im.src = thumb; }) : Promise.resolve(null)).then(function (t) {
        if (t) { var maxH = Math.max(30, 270 - y), h = Math.min(maxH, 80), w = h * t.w / t.h; if (w > 70) { w = 70; h = w * t.h / t.w; } doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(90, 98, 112); doc.text('Aperçu de la première page envoyée', 14, y + 3); doc.setTextColor(0, 0, 0); try { doc.addImage(t.d, 'JPEG', 14, y + 5, w, h); doc.setDrawColor(190, 197, 210); doc.rect(14, y + 5, w, h); } catch (e) { } }
        RD.footers(doc); var nm = 'RECAS-justificatif-' + rec.ref + '.pdf'; doc.save(nm); T('✓ Justificatif téléchargé');
      });
    }).catch(function (e) { T('⚠️ ' + e.message); });
  };

  /* ---------------- suivi + historique local ---------------- */
  var ST = { 'En attente': '⏳ En attente de vérification', 'Validé': '✅ Validé : cotisation enregistrée', 'Rejeté': '❌ Rejeté' };
  RV.track = function (ref, tel) {
    ref = (ref || val('rv_sref')).toUpperCase(); tel = tel || val('rv_stel'); var e = $('rv_track');
    if (!/^RC-[0-9A-F]{8}$/.test(ref) || digits(tel).length < 8) { e.className = 'rv-st rv-ko'; e.textContent = 'Indiquez la référence (RC-XXXXXXXX) et votre téléphone.'; return; }
    e.className = 'rv-st'; e.textContent = 'Recherche…';
    rpc('recas_check_recu', { p_ref: ref, p_tel: tel }).then(function (r) {
      if (!r) { e.className = 'rv-st rv-ko'; e.textContent = 'Aucun envoi trouvé avec cette référence et ce téléphone.'; return; }
      e.className = 'rv-st rv-ok'; e.textContent = (ST[r.statut] || r.statut) + ' · envoyé le ' + fdate(r.date) + (r.montant != null ? ' · ' + r.montant + ' €' : '') + (r.note ? ' · ' + r.note : '');
    }).catch(function (er) { e.className = 'rv-st rv-ko'; e.textContent = '⚠️ ' + errTxt(er); });
  };
  function hist() {
    var el = $('rv_hist'); if (!el) return; var h = lsGet();
    el.innerHTML = h.length ? '<h4 style="margin:14px 0 4px">Mes envois sur cet appareil</h4>' + h.map(function (r) {
      return '<div class="rv-hist"><div class="i"><b>' + esc(r.ref) + '</b> · ' + esc(r.montant) + ' € · ' + esc(fdate(r.date)) + '<br><small class="muted">' + esc(r.prenom + ' ' + r.nom) + '</small></div><button class="btn sm" type="button" onclick="RV.justif(\'' + esc(r.ref) + '\')">📄 Justificatif</button><button class="btn sm alt" type="button" onclick="RV.track(\'' + esc(r.ref) + '\',\'' + esc(r.tel) + '\')">🔎 État</button></div>';
    }).join('') : '';
  }

  function init() {
    buildPage();
    var op = window.go; if (typeof op === 'function' && !op.__rv) { window.go = function (p) { var r = op.apply(this, arguments); if (p === 'recu') { hist(); if (window.__espNum && $('rv_num') && !$('rv_num').value) RV.prefill({ num: window.__espNum, tel: window.__espPhone }); } return r; }; window.go.__rv = 1; }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  console.log('RECAS : envoi de reçu bancaire prêt.');
})();
