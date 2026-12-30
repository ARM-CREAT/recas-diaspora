/* ============================================================
   RECAS — recas-media.js  ·  Médias : liens de réseaux sociaux,
   envoi de vidéos/fichiers, caméra intégrée (vidéo + photo).
   ------------------------------------------------------------
   • Liens : YouTube, Facebook, X (Twitter), TikTok, Instagram, Vimeo,
     vidéo directe (.mp4/.webm). La plateforme est reconnue toute seule.
   • Envoi depuis l'appareil : vidéos (≤ 50 Mo sur le plan gratuit Supabase), fichiers (≤ 20 Mo), photos.
   • Caméra : filmer / prendre une photo dans le site, avant/arrière,
     aperçu avant d'enregistrer, sauvegarde dans l'album choisi.
   Script classique (pas d'import). Chargé APRÈS recas-scale.js.
   Si ce fichier est absent ou en erreur, le reste du site fonctionne.
   ============================================================ */
(function () {
  'use strict';
  var MAX_VIDEO = (+window.RECAS_MAX_VIDEO_MB || 50) * 1024 * 1024, MAX_FILE = Math.min(20 * 1024 * 1024, MAX_VIDEO), MAX_REC_SEC = 8 * 60, BUCKET = 'recas-media';

  function $(id) { return document.getElementById(id); }
  function esc(s) { return window.esc ? window.esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function T(m) { if (typeof window.toast === 'function') window.toast(m); }
  function val(id) { var e = $(id); return e ? (e.value || '').trim() : ''; }
  function uid(p) { return (p || 'm') + Date.now() + '_' + Math.random().toString(36).slice(2, 7); }
  function taille(n) { n = +n || 0; return n > 1048576 ? (n / 1048576).toFixed(1) + ' Mo' : Math.max(1, Math.round(n / 1024)) + ' Ko'; }
  function albums() { return window.state.albums = window.state.albums || []; }
  function album(id) { return albums().find(function (a) { return a.id === id; }); }

  /* ---------- style ---------- */
  var css = document.createElement('style');
  css.textContent =
    '.emb-box{width:100%;max-width:440px;margin:0 auto}.emb-box iframe{width:100%;border:0;border-radius:10px;background:#fff}'
    + '.emb-open{display:block;font-size:12px;margin-top:4px;color:var(--bleu);text-align:center}'
    + '.file-card{display:flex;align-items:center;gap:10px;padding:12px;border:1px solid var(--line);border-radius:10px;background:#fff;text-decoration:none;color:inherit}'
    + '.file-card .ic{font-size:28px}.file-card .nm{font-weight:600;font-size:14px;word-break:break-word}.file-card .sz{font-size:12px;color:var(--muted)}'
    + '.cam-wrap{position:relative;background:#000;border-radius:12px;overflow:hidden;max-width:640px;margin:0 auto}'
    + '.cam-wrap video{width:100%;display:block;max-height:60vh;background:#000}'
    + '.cam-rec{position:absolute;top:10px;left:10px;background:#cf2e2e;color:#fff;font:700 13px system-ui;padding:3px 10px;border-radius:99px;display:none}'
    + '.cam-btns{display:flex;gap:8px;flex-wrap:wrap;justify-content:center;margin:12px 0}'
    + '.up-row{margin:6px 0;font-size:12px}.up-bar{background:var(--bg);border-radius:8px;overflow:hidden;height:18px;margin-top:2px}'
    + '.up-bar>div{background:var(--orange);color:#fff;font-size:11px;line-height:18px;text-align:center;height:100%;width:0%}';
  document.head.appendChild(css);

  /* ============================================================
     1) RECONNAISSANCE DES LIENS
     ============================================================ */
  function parseLien(u) {
    u = String(u || '').trim(); if (!u) return null;
    if (!/^https?:\/\//i.test(u) && /^[\w.-]+\.[a-z]{2,}\//i.test(u)) u = 'https://' + u;
    var m;
    if ((m = u.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|live\/|embed\/|shorts\/)|youtu\.be\/)([\w-]{6,})/i))) return { type: 'youtube', vid: m[1], url: u };
    if ((m = u.match(/tiktok\.com\/.*?video\/(\d{6,})/i))) return { type: 'tiktok', vid: m[1], url: u };
    if (/^https?:\/\/(?:(?:vm|vt)\.tiktok\.com\/[\w-]+|(?:www\.|m\.)?tiktok\.com\/t\/[\w-]+)/i.test(u)) return { type: 'tiktok', url: u };   // lien court du bouton « Partager »
    if ((m = u.match(/instagram\.com\/(?:[\w.]+\/)?(p|reel|reels|tv)\/([\w-]+)/i))) return { type: 'instagram', vid: m[1].replace('reels', 'reel') + '/' + m[2], url: u };
    if ((m = u.match(/(?:twitter\.com|x\.com)\/[\w]+\/status(?:es)?\/(\d+)/i))) return { type: 'twitter', vid: m[1], url: u };
    if (/(?:facebook\.com|fb\.watch|fb\.com)\//i.test(u)) return { type: 'facebook', url: u, isVideo: /\/videos?\/|\/watch|\/reel|fb\.watch/i.test(u) };
    if ((m = u.match(/vimeo\.com\/(?:.*\/)?(\d{6,})/i))) return { type: 'vimeo', vid: m[1], url: u };
    if (/\.(mp4|webm|ogv|mov|m4v)(\?.*)?$/i.test(u)) return { type: 'video', url: u, direct: true };
    if (/\.(mp3|aac|ogg|wav|m4a)(\?.*)?$/i.test(u)) return { type: 'audio', url: u };
    if (/^https?:\/\//i.test(u)) return { type: 'link', url: u };
    return null;
  }
  var NOMS = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', twitter: 'X (Twitter)', facebook: 'Facebook', vimeo: 'Vimeo', video: 'Vidéo directe', audio: 'Audio', link: 'Lien web' };
  var ICONES = { youtube: '▶️', tiktok: '🎵', instagram: '📸', twitter: '𝕏', facebook: '📘', vimeo: '🎞️', video: '🎬', audio: '🎧', link: '🔗', image: '🖼️', file: '📎' };
  window.parseLien = parseLien;

  window.detecterLien = function (albumId) {
    var el = $('lien_' + albumId), out = $('lienD_' + albumId); if (!el || !out) return;
    var p = parseLien(el.value);
    out.textContent = !el.value.trim() ? '' : p ? ('✓ ' + (NOMS[p.type] || p.type) + ' détecté') : '⚠️ Lien non reconnu';
    out.style.color = p ? 'var(--vert)' : 'var(--rouge,#cf2e2e)';
  };

  /* ============================================================
     2) AFFICHAGE (intégrations)
     ============================================================ */
  window.mediaEmbed = function (it) {
    var t = esc(it.titre || '');
    var ouvrir = it.url && /^https?:/.test(it.url) && it.type !== 'image' && it.type !== 'video' && it.type !== 'file' && it.type !== 'audio'
      ? '<a class="emb-open" href="' + esc(it.url) + '" target="_blank" rel="noopener">Ouvrir sur ' + esc(NOMS[it.type] || 'le site') + ' ↗</a>' : '';
    switch (it.type) {
      case 'youtube':
        return '<div class="ratio"><iframe src="https://www.youtube.com/embed/' + esc(it.vid) + '" title="' + t + '" frameborder="0" allow="accelerometer;autoplay;clipboard-write;encrypted-media;gyroscope;picture-in-picture" allowfullscreen loading="lazy"></iframe></div>';
      case 'vimeo':
        return '<div class="ratio"><iframe src="https://player.vimeo.com/video/' + esc(it.vid) + '" title="' + t + '" frameborder="0" allow="autoplay;fullscreen;picture-in-picture" allowfullscreen loading="lazy"></iframe></div>';
      case 'tiktok':
        if (!it.vid) return '<a class="file-card" href="' + esc(it.url) + '" target="_blank" rel="noopener"><span class="ic">🎵</span><span><div class="nm">' + (t || 'Vidéo TikTok') + '</div><div class="sz">▶️ Voir la vidéo sur TikTok ↗</div></span></a>';
        return '<div class="ratio tiktok"><iframe src="https://www.tiktok.com/embed/v2/' + esc(it.vid) + '" title="' + t + '" frameborder="0" allowfullscreen loading="lazy"></iframe></div>' + ouvrir;
      case 'instagram':
        return '<div class="emb-box"><iframe src="https://www.instagram.com/' + esc(it.vid) + '/embed" title="' + t + '" height="560" scrolling="no" allowtransparency="true" loading="lazy"></iframe></div>' + ouvrir;
      case 'twitter':
        return '<div class="emb-box"><iframe src="https://platform.twitter.com/embed/Tweet.html?id=' + esc(it.vid) + '&dnt=true" title="' + t + '" height="480" loading="lazy"></iframe></div>' + ouvrir;
      case 'facebook':
        var h = encodeURIComponent(it.url);
        return it.isVideo
          ? '<div class="ratio"><iframe src="https://www.facebook.com/plugins/video.php?href=' + h + '&show_text=false&width=560" title="' + t + '" frameborder="0" allow="autoplay;clipboard-write;encrypted-media;picture-in-picture;web-share" allowfullscreen loading="lazy"></iframe></div>' + ouvrir
          : '<div class="emb-box"><iframe src="https://www.facebook.com/plugins/post.php?href=' + h + '&show_text=true&width=440" title="' + t + '" height="520" scrolling="no" frameborder="0" allow="encrypted-media" loading="lazy"></iframe></div>' + ouvrir;
      case 'video':
        return '<video controls playsinline preload="metadata" style="width:100%;border-radius:10px;background:#000;max-height:70vh" src="' + esc(it.url) + '"></video>';
      case 'audio':
        return '<audio controls preload="none" style="width:100%" src="' + esc(it.url) + '"></audio>';
      case 'image':
        return '<img src="' + esc(it.url) + '" alt="' + t + '" loading="lazy" style="width:100%;border-radius:10px"/>';
      case 'file':
        var ext = (String(it.name || '').split('.').pop() || '').toLowerCase();
        var ic = /pdf/.test(ext) ? '📕' : /doc/.test(ext) ? '📘' : /xls|csv/.test(ext) ? '📗' : /ppt/.test(ext) ? '📙' : /zip|rar|7z/.test(ext) ? '🗜️' : /mp3|wav|m4a|aac|ogg/.test(ext) ? '🎧' : '📎';
        return '<a class="file-card" href="' + esc(it.url) + '" target="_blank" rel="noopener" download><span class="ic">' + ic + '</span><span><div class="nm">' + esc(it.name || it.titre || 'Fichier') + '</div><div class="sz">' + taille(it.size) + ' · Télécharger ⬇️</div></span></a>';
      case 'link':
        return '<a class="file-card" href="' + esc(it.url) + '" target="_blank" rel="noopener"><span class="ic">🔗</span><span><div class="nm">' + esc(it.titre || it.url) + '</div><div class="sz">Ouvrir le lien ↗</div></span></a>';
    }
    return '';
  };

  function shareBtn(it) {
    if (!it || !it.url || (it.type === 'file' && false)) return '';
    var mime = it.type === 'image' ? 'image/webp' : (it.mime || (it.type === 'video' ? 'video/mp4' : ''));
    return '<button class="btn sm alt" style="margin-top:6px" onclick="partagerMedia(' + esc(JSON.stringify(it.url)).replace(/'/g, '&#39;') + ',' + esc(JSON.stringify(it.titre || it.name || '')).replace(/'/g, '&#39;') + ',' + esc(JSON.stringify(mime)).replace(/'/g, '&#39;') + ',' + esc(JSON.stringify(it.name || '')).replace(/'/g, '&#39;') + ')">↗️ Partager</button>';
  }

  /* Galerie publique (radio conservée telle quelle) */
  window.RECAS_MEDIAS = true;
  var _renderMedias = window.renderMedias;
  window.renderMedias = function () {
    try { _renderMedias(); } catch (e) { }
    var gl = $('galerie-list'); if (!gl) return;
    var als = albums();
    if (!als.length) { window.poser(gl, '<p class="muted">Aucun album pour le moment.</p>'); return; }
    var list = als.slice().reverse();
    window.poser(gl, window.infList('gal', list).map(function (a) {
      var its = window.infList('galit_' + a.id, a.items || []);
      var html = its.map(function (it) { return '<div class="gal-item">' + window.mediaEmbed(it) + shareBtn(it) + (it.titre ? '<div class="muted" style="font-size:12px;margin-top:4px">' + esc(it.titre) + '</div>' : '') + '</div>'; }).join('');
      return '<div class="card" style="margin-bottom:18px"><div style="font-family:var(--display);font-weight:600;font-size:18px;color:var(--bleu)">' + esc(a.titre) + '</div>'
        + (a.desc ? '<div class="muted" style="font-size:13px;margin:2px 0 10px">' + esc(a.desc) + '</div>' : '<div style="height:8px"></div>')
        + '<div class="gal-grid">' + (html || '<p class="muted">Album vide.</p>') + '</div>' + window.infMore('galit_' + a.id, (a.items || []).length, false) + '</div>';
    }).join('') + window.infMore('gal', list.length, false));
  };

  /* ============================================================
     3) ENVOI VERS SUPABASE STORAGE (bucket « recas-media »)
     ============================================================ */
  function pubUrl(path) { return window.RECAS_SB_URL + '/storage/v1/object/public/' + BUCKET + '/' + path.split('/').map(encodeURIComponent).join('/'); }
  var upBox = null;
  function upRow(label) {
    var box = $('mediaUp'); if (!box) return { set: function () { }, done: function () { } };
    var row = document.createElement('div'); row.className = 'up-row';
    row.innerHTML = '<div>' + esc(label) + '</div><div class="up-bar"><div>0%</div></div>';
    box.appendChild(row);
    var bar = row.querySelector('.up-bar>div');
    return {
      set: function (p, txt) { bar.style.width = p + '%'; bar.textContent = txt || (Math.round(p) + '%'); },
      done: function (ok, msg) { bar.style.width = '100%'; bar.style.background = ok ? 'var(--vert,#1b7a39)' : '#cf2e2e'; bar.textContent = ok ? '✓ Envoyé' : (msg || 'Échec'); setTimeout(function () { if (row.parentNode) row.parentNode.removeChild(row); }, ok ? 2500 : 9000); }
    };
  }
  function putFile(path, blob, contentType, prog) {
    return new Promise(function (resolve, reject) {
      if (!window.RECAS_SB_URL) { reject(new Error('Supabase non configuré')); return; }
      if (!window.RECAS_isAdmin || !window.RECAS_isAdmin()) { reject(new Error('Connexion administrateur requise')); return; }
      var xhr = new XMLHttpRequest();
      xhr.open('POST', window.RECAS_SB_URL + '/storage/v1/object/' + BUCKET + '/' + path.split('/').map(encodeURIComponent).join('/'));
      xhr.setRequestHeader('apikey', window.RECAS_SB_KEY);
      xhr.setRequestHeader('Authorization', 'Bearer ' + window.RECAS_token());
      xhr.setRequestHeader('Content-Type', contentType || 'application/octet-stream');
      xhr.setRequestHeader('cache-control', 'max-age=31536000');
      xhr.upload.onprogress = function (e) { if (e.lengthComputable) prog.set(e.loaded / e.total * 100); };
      xhr.onerror = function () { reject(new Error('Réseau indisponible')); };
      xhr.ontimeout = function () { reject(new Error('Délai dépassé')); };
      xhr.onload = function () {
        if (xhr.status >= 200 && xhr.status < 300) { resolve(pubUrl(path)); return; }
        var msg = ''; try { var j = JSON.parse(xhr.responseText); msg = j.message || j.error || ''; } catch (e) { }
        var err = new Error(msg || ('HTTP ' + xhr.status)); err.status = xhr.status; reject(err);
      };
      xhr.send(blob);
    });
  }
  function erreurUp(e) {
    var c = (e && (e.message || e.code)) || 'erreur', st = e && e.status;
    if (st === 401 || st === 403 || /row-level|policy|unauthor/i.test(c)) return 'Refusé par Supabase : reconnectez-vous en administrateur et vérifiez que le SQL « storage » a été exécuté.';
    if (st === 413 || /too large|exceeded/i.test(c)) return 'Fichier trop volumineux pour Supabase (' + taille(MAX_VIDEO) + ' max sur le plan gratuit).';
    if (st === 404 || /bucket not found/i.test(c)) return 'Bucket « recas-media » introuvable : exécutez le fichier SQL de stockage.';
    if (st === 409) return 'Un fichier du même nom existe déjà.';
    return c;
  }
  function typeFichier(f) { return /^video\//.test(f.type) || /\.(mp4|webm|mov|m4v|mkv|3gp)$/i.test(f.name) ? 'video' : /^image\//.test(f.type) ? 'image' : 'file'; }

  /* Album automatique d'une réunion : tout ce qui y est ajouté apparaît tout de suite dans Médias (public) */
  window.albumReunion = function (rid) {
    var r = (window.state.reunions || []).find(function (x) { return x.id === rid; }); if (!r) return null;
    var al = albums().find(function (x) { return x.reunionId === rid; });
    if (!al) {
      al = { id: 'alb' + Date.now(), reunionId: rid, titre: 'Réunion — ' + r.titre + (r.date ? ' (' + r.date + ')' : ''), desc: r.lieu ? 'Réunion du ' + r.date + ' · ' + r.lieu : 'Réunion du ' + (r.date || ''), date: Date.now(), items: [] };
      albums().push(al); window.save();
    }
    return al;
  };
  function resolveAlb(id) { if (typeof id === 'string' && id.indexOf('reu:') === 0) { var al = window.albumReunion(id.slice(4)); return al ? al.id : ''; } return id; }

  /* Envoie une liste de fichiers dans un album (vidéos, fichiers, photos) */
  window.envoyerMedias = function (albumId, fileList, only) {
    albumId = resolveAlb(albumId);
    var alb = album(albumId); if (!alb) { T('Choisissez d\'abord un album'); return Promise.resolve(); }
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return Promise.resolve();
    var chain = Promise.resolve(), ok = 0;
    function ajouter(item) { var a = album(albumId) || alb; a.items = a.items || []; a.items.push(item); }   // l'album est relu à chaque fois (l'état peut être remplacé par la synchro)
    files.forEach(function (f) {
      chain = chain.then(function () {
        var kind = typeFichier(f);
        if (only && only !== kind && !(only === 'file' && kind !== 'video' && kind !== 'image')) { T('⚠️ « ' + f.name + ' » ignoré (type non attendu)'); return; }
        var lim = kind === 'video' ? MAX_VIDEO : kind === 'image' ? 10 * 1048576 : MAX_FILE;
        if (kind !== 'image' && f.size > lim) { T('⚠️ « ' + f.name + ' » dépasse ' + taille(lim)); return; }
        var id = uid(kind === 'video' ? 'v' : kind === 'image' ? 'p' : 'f'), prog = upRow(f.name);
        var safe = f.name.replace(/[^\w.\-]+/g, '_').slice(-80);
        if (kind === 'image') {
          return new Promise(function (res) { window.compressImage(f, 1600, function (blob) { res(blob); }); }).then(function (blob) {
            var path = 'photos/' + albumId + '/' + id + '.webp';
            return putFile(path, blob, 'image/webp', prog).then(function (url) { ajouter({ id: id, type: 'image', url: url, path: path, titre: '' }); ok++; prog.done(true); });
          }).catch(function (e) { prog.done(false, erreurUp(e)); T('⚠️ ' + erreurUp(e)); });
        }
        var path = (kind === 'video' ? 'videos/' : 'documents/') + albumId + '/' + id + '_' + safe;
        var ct = kind === 'video' ? (/^video\//.test(f.type) ? f.type : 'video/mp4') : (f.type || 'application/octet-stream');
        return putFile(path, f, ct, prog).then(function (url) {
          ajouter({ id: id, type: kind === 'video' ? 'video' : 'file', url: url, path: path, name: f.name, size: f.size, mime: ct, titre: kind === 'video' ? f.name.replace(/\.[^.]+$/, '') : '' });
          ok++; prog.done(true);
        }).catch(function (e) { prog.done(false, erreurUp(e)); T('⚠️ ' + erreurUp(e)); });
      });
    });
    return chain.then(function () { if (ok) { window.save(); T('✓ ' + ok + ' fichier(s) ajouté(s) à l\'album'); window.renderAll(); } });
  };
  window.choisirMedias = function (inputId, only) {
    var inp = $(inputId), sel = $('mediaAlbum'); if (!inp) return;
    var id = sel && sel.value;
    if (!id) { T('Créez ou choisissez d\'abord un album'); inp.value = ''; return; }
    window.envoyerMedias(id, inp.files, only).then(function () { inp.value = ''; });
  };

  /* ============================================================
     4) LIENS : ajout dans un album
     ============================================================ */
  window.addLien = function (albumId) {
    var a = album(albumId); if (!a) return;
    var p = parseLien(val('lien_' + albumId));
    if (!p) { T('Lien non reconnu (YouTube, Facebook, X, TikTok, Instagram, Vimeo ou vidéo directe)'); return; }
    p.id = uid('it'); p.titre = val('lienT_' + albumId);
    a.items = a.items || []; a.items.push(p);
    var l = $('lien_' + albumId); if (l) l.value = ''; var lt = $('lienT_' + albumId); if (lt) lt.value = '';
    var d = $('lienD_' + albumId); if (d) d.textContent = '';
    window.save(); T('✓ ' + (NOMS[p.type] || 'Lien') + ' ajouté'); window.renderAll();
  };
  window.suppMedia = function (albumId, itemId) {
    var a = album(albumId); if (!a) return;
    var it = (a.items || []).find(function (x) { return x.id === itemId; }); if (!it) return;
    if (!confirm('Supprimer cet élément de l\'album ?')) return;
    if (it.path && window.RECAS_SB_URL && window.RECAS_isAdmin && window.RECAS_isAdmin()) {
      try { fetch(window.RECAS_SB_URL + '/storage/v1/object/' + BUCKET + '/' + it.path.split('/').map(encodeURIComponent).join('/'), { method: 'DELETE', headers: { apikey: window.RECAS_SB_KEY, Authorization: 'Bearer ' + window.RECAS_token() } }).catch(function () { }); } catch (e) { }
    }
    a.items = a.items.filter(function (x) { return x.id !== itemId; });
    window.save(); T('Élément supprimé'); window.renderAll();
  };
  window.suppItem = window.suppMedia;
  window.suppImage = window.suppMedia;

  /* Admin : albums (liens + glisser-déposer) */
  window.renderAdminMedias = function () {
    var r = (window.state.cfg && window.state.cfg.radio) || { type: 'off', url: '', titre: '' };
    var rd = $('admRadio');
    if (rd && !rd.contains(document.activeElement)) {
      var opts = [['off', 'Hors antenne'], ['stream', 'Flux audio (URL .mp3/.aac)'], ['youtube', 'Live YouTube']]
        .map(function (o) { return '<option value="' + o[0] + '"' + (r.type === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('');
      rd.innerHTML = '<div class="form-row"><div><label>État</label><select id="rdType">' + opts + '</select></div>'
        + '<div><label>Titre</label><input type="text" id="rdTitre" value="' + esc(r.titre || '') + '"/></div></div>'
        + '<div><label>URL (flux audio ou lien YouTube)</label><input type="text" id="rdUrl" value="' + esc(r.url || '') + '" placeholder="https://..."/></div>'
        + '<button class="btn" onclick="setRadio()" style="margin-top:10px">Enregistrer la radio</button>';
    }
    var am = $('admAlbums'); if (am && !am.contains(document.activeElement)) {
      var als = albums().slice().reverse();
      am.innerHTML = window.infList('aalb', als).map(function (a) {
        var items = window.infList('admit_' + a.id, a.items || []).map(function (it) {
          var apercu = it.type === 'image' ? '<img src="' + esc(it.url) + '" style="width:36px;height:36px;border-radius:6px;object-fit:cover;margin-right:8px"/>' : '';
          var lib = (NOMS[it.type] || (it.type === 'image' ? 'Photo' : it.type === 'file' ? 'Fichier' : it.type));
          return '<div style="display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid var(--line)">' + apercu
            + '<span style="flex:1;font-size:13px;word-break:break-word">' + (ICONES[it.type] || '•') + ' ' + esc(lib) + (it.name ? ' — ' + esc(it.name) : '') + (it.titre && !it.name ? ' — ' + esc(it.titre) : '') + (it.size ? ' <span class="muted">(' + taille(it.size) + ')</span>' : '') + '</span>'
            + '<button class="btn sm warn" onclick="suppMedia(\'' + a.id + '\',\'' + it.id + '\')">🗑️</button></div>';
        }).join('') || '<p class="muted" style="font-size:13px">Album vide.</p>';
        return '<div class="card" style="margin-bottom:12px"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><strong>' + esc(a.titre) + '</strong><button class="btn sm warn" onclick="suppAlbum(\'' + a.id + '\')">Supprimer</button></div>'
          + (a.desc ? '<div class="muted" style="font-size:12px">' + esc(a.desc) + '</div>' : '')
          + '<div style="margin:10px 0">' + items + window.infMore('admit_' + a.id, (a.items || []).length, false) + '</div>'
          + '<div class="form-row"><div><label>Lien (YouTube, Facebook, X, TikTok, Instagram…)</label><input type="text" id="lien_' + a.id + '" placeholder="https://..." oninput="detecterLien(\'' + a.id + '\')"/><div id="lienD_' + a.id + '" style="font-size:12px;margin-top:2px"></div></div><div><label>Légende (option)</label><input type="text" id="lienT_' + a.id + '"/></div></div>'
          + '<button class="btn sm" onclick="addLien(\'' + a.id + '\')">+ Ajouter le lien</button>'
          + '<hr class="s"/><div class="drop" ondrop="dropMedias(event,\'' + a.id + '\')" ondragover="dragOver(event)" ondragleave="dragLeave(event)" style="border:2px dashed var(--line);border-radius:10px;padding:18px;text-align:center;color:var(--muted)">'
          + '📂 Glissez ici vos photos, vidéos ou fichiers, ou utilisez l\'onglet « 📷 Caméra &amp; fichiers ».</div>';
      }).join('') + window.infMore('aalb', als.length, false) || '<p class="muted">Aucun album. Créez-en un ci-dessus.</p>';
    }
    majSelectAlbum();
  };
  window.dropMedias = function (ev, albumId) {
    ev.preventDefault(); ev.stopPropagation(); ev.currentTarget.classList.remove('drag');
    if (ev.dataTransfer) window.envoyerMedias(albumId, ev.dataTransfer.files);
  };
  window.dropPhotos = window.dropMedias;

  /* ============================================================
     5) ONGLET « CAMÉRA & FICHIERS »
     ============================================================ */
  function majSelectAlbum() {
    var sel = $('mediaAlbum'); if (!sel) return;
    var cur = sel.value, als = albums();
    var reu = (window.state.reunions || []).filter(function (r) { return !als.some(function (a) { return a.reunionId === r.id; }); }).sort(function (x, y) { return (y.date || '').localeCompare(x.date || ''); }).slice(0, 50)
      .map(function (r) { return '<option value="reu:' + r.id + '">🗓️ Réunion — ' + esc(r.titre) + (r.date ? ' (' + esc(r.date) + ')' : '') + '</option>'; }).join('');
    var html = als.slice().reverse().map(function (a) { return '<option value="' + a.id + '">' + (a.reunionId ? '🗓️ ' : '') + esc(a.titre) + '</option>'; }).join('') + reu || '<option value="">(aucun album — créez-en un)</option>';
    if (sel.getAttribute('data-sig') !== html) { sel.innerHTML = html; sel.setAttribute('data-sig', html); if (cur && (als.some(function (a) { return a.id === cur; }) || cur.indexOf('reu:') === 0)) sel.value = cur; }
  }
  window.creerAlbumRapide = function () {
    var t = (prompt('Nom du nouvel album :', 'Caméra ' + new Date().toLocaleDateString('fr-FR')) || '').trim(); if (!t) return;
    var id = 'alb' + Date.now(); albums().push({ id: id, titre: t, desc: '', date: Date.now(), items: [] });
    window.save(); window.renderAll(); majSelectAlbum(); var sel = $('mediaAlbum'); if (sel) sel.value = id; T('Album créé');
  };

  var CAM = { stream: null, rec: null, chunks: [], facing: 'environment', blob: null, kind: null, mime: '', t0: 0, timer: null, url: null };

  function camUI() {
    var host = $('camPane'); if (!host || host.getAttribute('data-ready')) return;
    host.setAttribute('data-ready', '1');
    host.innerHTML =
      '<div class="card"><h4>📂 Album de destination</h4>'
      + '<div style="display:flex;gap:8px;flex-wrap:wrap"><select id="mediaAlbum" style="flex:1;min-width:180px"></select><button class="btn alt" onclick="creerAlbumRapide()">+ Nouvel album</button></div>'
      + '<div class="muted" style="font-size:12px;margin-top:6px">Tout ce que vous ajoutez ci-dessous est gardé dans cet album et visible dans la page « Médias ».</div></div>'
      + '<div class="card" style="margin-top:14px"><h4>⬆️ Ajouter depuis l\'appareil</h4>'
      + '<div class="cam-btns" style="justify-content:flex-start">'
      + '<button class="btn" onclick="document.getElementById(\'fVideo\').click()">🎬 Choisir des vidéos</button>'
      + '<button class="btn" onclick="document.getElementById(\'fFichier\').click()">📎 Choisir des fichiers</button>'
      + '<button class="btn alt" onclick="document.getElementById(\'fPhoto\').click()">🖼️ Choisir des photos</button></div>'
      + '<input type="file" id="fVideo" accept="video/*" multiple style="display:none" onchange="choisirMedias(\'fVideo\',\'video\')"/>'
      + '<input type="file" id="fFichier" accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.rar,.7z,audio/*" multiple style="display:none" onchange="choisirMedias(\'fFichier\',\'file\')"/>'
      + '<input type="file" id="fPhoto" accept="image/*" multiple style="display:none" onchange="choisirMedias(\'fPhoto\',\'image\')"/>'
      + '<div class="muted" style="font-size:12px">Vidéos : ' + Math.round(MAX_VIDEO / 1048576) + ' Mo maximum · Fichiers : ' + Math.round(MAX_FILE / 1048576) + ' Mo maximum · Photos : réduites automatiquement.</div>'
      + '<div id="mediaUp" style="margin-top:8px"></div></div>'
      + '<div class="card" style="margin-top:14px"><h4>📷 Caméra</h4>'
      + '<div id="camMsg" class="muted" style="font-size:13px;margin-bottom:8px">Touchez « Démarrer la caméra » et autorisez l\'accès à la caméra et au micro.</div>'
      + '<div class="cam-wrap" id="camWrap" style="display:none"><video id="camVideo" autoplay playsinline muted></video><div class="cam-rec" id="camRec">● <span id="camTime">00:00</span></div></div>'
      + '<div class="cam-btns" id="camBtns">'
      + '<button class="btn" id="bCamStart" onclick="camStart()">▶️ Démarrer la caméra</button>'
      + '<button class="btn alt" id="bCamSwitch" onclick="camSwitch()" style="display:none">🔄 Changer de caméra</button>'
      + '<button class="btn gold" id="bCamRec" onclick="camRecord()" style="display:none">⏺ Filmer</button>'
      + '<button class="btn" id="bCamPhoto" onclick="camPhoto()" style="display:none">📸 Photo</button>'
      + '<button class="btn warn" id="bCamStop" onclick="camStop()" style="display:none">⏻ Éteindre</button></div>'
      + '<div id="camPreview" style="display:none;margin-top:10px;text-align:center"></div>'
      + '<hr class="s"/><div class="muted" style="font-size:12px;margin-bottom:6px">Si la caméra intégrée ne marche pas sur votre appareil, utilisez l\'application caméra du téléphone :</div>'
      + '<div class="cam-btns" style="justify-content:flex-start"><button class="btn alt" onclick="document.getElementById(\'cVideo\').click()">🎥 Filmer avec le téléphone</button>'
      + '<button class="btn alt" onclick="document.getElementById(\'cPhoto\').click()">📸 Photo avec le téléphone</button></div>'
      + '<input type="file" id="cVideo" accept="video/*" capture="environment" style="display:none" onchange="choisirMedias(\'cVideo\',\'video\')"/>'
      + '<input type="file" id="cPhoto" accept="image/*" capture="environment" style="display:none" onchange="choisirMedias(\'cPhoto\',\'image\')"/></div>';
    majSelectAlbum();
  }

  function camMsg(t) { var e = $('camMsg'); if (e) e.textContent = t; }
  function show(id, on, disp) { var e = $(id); if (e) e.style.display = on ? (disp || '') : 'none'; }
  function camButtons(live, recording) {
    show('camWrap', live); show('bCamStart', !live); show('bCamSwitch', live && !recording);
    show('bCamRec', live); show('bCamPhoto', live && !recording); show('bCamStop', live && !recording);
    var b = $('bCamRec'); if (b) b.textContent = recording ? '⏹ Arrêter' : '⏺ Filmer';
  }
  function bestMime() {
    if (!window.MediaRecorder) return '';
    return ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4;codecs=avc1,mp4a', 'video/mp4'].find(function (m) { try { return MediaRecorder.isTypeSupported(m); } catch (e) { return false; } }) || '';
  }
  function clearPreview() {
    if (CAM.url) { try { URL.revokeObjectURL(CAM.url); } catch (e) { } CAM.url = null; }
    CAM.blob = null; CAM.kind = null;
    var p = $('camPreview'); if (p) { p.style.display = 'none'; p.innerHTML = ''; }
  }
  window.camStart = function () {
    clearPreview();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { camMsg('⚠️ La caméra intégrée n\'est pas disponible ici (il faut une connexion sécurisée https). Utilisez les boutons « avec le téléphone » ci-dessous.'); return; }
    camMsg('Ouverture de la caméra…');
    var base = { video: { facingMode: CAM.facing, width: { ideal: 1280 }, height: { ideal: 720 } } };
    navigator.mediaDevices.getUserMedia(Object.assign({ audio: true }, base))
      .catch(function () { return navigator.mediaDevices.getUserMedia(base); })    // sans micro si refusé
      .then(function (s) {
        CAM.stream = s; var v = $('camVideo'); v.srcObject = s; v.muted = true; v.play().catch(function () { });
        camButtons(true, false);
        camMsg(s.getAudioTracks().length ? 'Caméra prête (micro actif).' : 'Caméra prête (sans micro).');
      }).catch(function (e) {
        var n = e && e.name;
        camMsg(n === 'NotAllowedError' ? '⚠️ Accès refusé : autorisez la caméra dans les réglages du navigateur, puis réessayez.' : n === 'NotFoundError' ? '⚠️ Aucune caméra détectée sur cet appareil.' : '⚠️ Impossible d\'ouvrir la caméra : ' + ((e && e.message) || n));
        camButtons(false, false);
      });
  };
  window.camStop = function () {
    if (CAM.rec && CAM.rec.state !== 'inactive') { try { CAM.rec.onstop = null; CAM.rec.stop(); } catch (e) { } }
    CAM.rec = null; clearInterval(CAM.timer);
    if (CAM.stream) { CAM.stream.getTracks().forEach(function (t) { t.stop(); }); CAM.stream = null; }
    var v = $('camVideo'); if (v) v.srcObject = null;
    var r = $('camRec'); if (r) r.style.display = 'none';
    camButtons(false, false);
  };
  window.camSwitch = function () {
    if (CAM.rec && CAM.rec.state === 'recording') return;
    CAM.facing = CAM.facing === 'user' ? 'environment' : 'user';
    if (CAM.stream) { CAM.stream.getTracks().forEach(function (t) { t.stop(); }); CAM.stream = null; }
    window.camStart();
  };
  function tick() {
    var s = Math.floor((Date.now() - CAM.t0) / 1000), e = $('camTime');
    if (e) e.textContent = String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
    if (s >= MAX_REC_SEC) window.camRecord();
  }
  window.camRecord = function () {
    if (!CAM.stream) return;
    if (CAM.rec && CAM.rec.state === 'recording') { CAM.rec.stop(); return; }
    if (!window.MediaRecorder) { camMsg('⚠️ L\'enregistrement vidéo n\'est pas pris en charge par ce navigateur. Utilisez « Filmer avec le téléphone ».'); return; }
    clearPreview();
    var mime = bestMime(), opts = { videoBitsPerSecond: 1200000 }; if (mime) opts.mimeType = mime;
    try { CAM.rec = new MediaRecorder(CAM.stream, opts); } catch (e) { try { CAM.rec = new MediaRecorder(CAM.stream); } catch (e2) { camMsg('⚠️ Enregistrement impossible : ' + e2.message); return; } }
    CAM.chunks = []; CAM.mime = (CAM.rec.mimeType || mime || 'video/webm').split(';')[0];
    CAM.size = 0;
    CAM.rec.ondataavailable = function (ev) {
      if (ev.data && ev.data.size) { CAM.chunks.push(ev.data); CAM.size += ev.data.size; }
      if (CAM.size >= MAX_VIDEO * 0.92 && CAM.rec && CAM.rec.state === 'recording') { camMsg('Taille maximale atteinte (' + taille(MAX_VIDEO) + ') : enregistrement arrêté.'); try { CAM.rec.stop(); } catch (e) { } }   // reste sous la limite du plan Supabase
    };
    CAM.rec.onstop = function () {
      clearInterval(CAM.timer); show('camRec', false); camButtons(true, false);
      CAM.blob = new Blob(CAM.chunks, { type: CAM.mime }); CAM.kind = 'video'; CAM.url = URL.createObjectURL(CAM.blob);
      showPreview();
    };
    CAM.rec.start(1000); CAM.t0 = Date.now(); CAM.timer = setInterval(tick, 500); tick();
    show('camRec', true, 'block'); camButtons(true, true); camMsg('Enregistrement en cours… (maximum ' + (MAX_REC_SEC / 60) + ' min ou ' + Math.round(MAX_VIDEO / 1048576) + ' Mo)');
  };
  window.camPhoto = function () {
    var v = $('camVideo'); if (!CAM.stream || !v || !v.videoWidth) { camMsg('⚠️ La caméra n\'est pas encore prête.'); return; }
    clearPreview();
    var w = v.videoWidth, h = v.videoHeight, k = Math.min(1, 1920 / Math.max(w, h));
    var cv = document.createElement('canvas'); cv.width = Math.round(w * k); cv.height = Math.round(h * k);
    cv.getContext('2d').drawImage(v, 0, 0, cv.width, cv.height);
    cv.toBlob(function (b) { CAM.blob = b; CAM.kind = 'image'; CAM.mime = 'image/jpeg'; CAM.url = URL.createObjectURL(b); showPreview(); }, 'image/jpeg', 0.9);
  };
  function showPreview() {
    var p = $('camPreview'); if (!p || !CAM.blob) return;
    p.style.display = 'block';
    p.innerHTML = '<div class="muted" style="font-size:13px;margin-bottom:6px">Aperçu (' + (CAM.kind === 'video' ? 'vidéo' : 'photo') + ', ' + taille(CAM.blob.size) + ') — pas encore enregistré :</div>'
      + (CAM.kind === 'video' ? '<video controls playsinline src="' + CAM.url + '" style="width:100%;max-width:640px;border-radius:10px;background:#000"></video>'
        : '<img src="' + CAM.url + '" style="width:100%;max-width:640px;border-radius:10px"/>')
      + '<div class="cam-btns"><button class="btn" onclick="camSauver()">💾 Garder dans le site</button>'
      + '<button class="btn alt" onclick="camTelecharger()">⬇️ Télécharger</button>'
      + '<button class="btn warn" onclick="camJeter()">🗑️ Refaire</button></div>';
    camMsg(CAM.kind === 'video' ? 'Vidéo prête : regardez-la, puis gardez-la dans le site.' : 'Photo prise : gardez-la dans le site ou refaites-la.');
  }
  window.camJeter = function () { clearPreview(); camMsg(CAM.stream ? 'Caméra prête.' : 'Touchez « Démarrer la caméra ».'); };
  window.camTelecharger = function () {
    if (!CAM.blob) return;
    var a = document.createElement('a'); a.href = CAM.url;
    a.download = 'RECAS-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + (CAM.kind === 'video' ? (/mp4/.test(CAM.mime) ? '.mp4' : '.webm') : '.jpg'); a.click();
  };
  window.camSauver = function () {
    if (!CAM.blob) return;
    var sel = $('mediaAlbum'), id = sel && sel.value;
    if (!id) { // aucun album : on en crée un automatiquement
      id = 'alb' + Date.now(); albums().push({ id: id, titre: 'Caméra', desc: 'Photos et vidéos prises avec la caméra du site', date: Date.now(), items: [] });
      window.save(); majSelectAlbum(); if ($('mediaAlbum')) $('mediaAlbum').value = id;
    }
    var ext = CAM.kind === 'video' ? (/mp4/.test(CAM.mime) ? 'mp4' : 'webm') : 'jpg';
    var f = new File([CAM.blob], 'camera-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.' + ext, { type: CAM.mime });
    camMsg('Envoi en cours…');
    window.envoyerMedias(id, [f], CAM.kind === 'video' ? 'video' : 'image').then(function () { clearPreview(); camMsg('✓ Gardé dans l\'album. Vous pouvez filmer ou photographier à nouveau.'); });
  };

  /* La caméra s'éteint quand on quitte l'onglet, la page ou le site */
  document.querySelectorAll('.admin-side button').forEach(function (b) { b.addEventListener('click', function () { if (b.dataset.adm !== 'camera') window.camStop(); }); });
  window.addEventListener('pagehide', function () { window.camStop(); });
  document.addEventListener('visibilitychange', function () { if (document.hidden && CAM.stream && !(CAM.rec && CAM.rec.state === 'recording')) window.camStop(); });


  /* ============================================================
     5) VIDÉO D'UNE ANNONCE / D'UN ÉVÉNEMENT
        lien (YouTube, TikTok, Facebook, Instagram, X, Vimeo, MP4)
        • fichier choisi • caméra du téléphone • enregistrement direct
        → apparaît automatiquement dans la page publique
     ============================================================ */
  var VP = {};   // état par formulaire : { item, busy, rec... }
  function vpBox(k) { return $('vp_' + k); }
  function vpPreview(k) {
    var v = VP[k], pv = $('vpPv_' + k); if (!pv) return;
    if (!v || !v.item) { pv.innerHTML = ''; return; }
    pv.innerHTML = '<div style="max-width:420px;margin-top:8px">' + window.mediaEmbed(Object.assign({ titre: 'Aperçu' }, v.item)) + '</div>'
      + '<button type="button" class="btn sm warn" style="margin-top:6px" onclick="vidRetirer(\'' + k + '\')">✖ Retirer la vidéo</button>';
  }
  window.vidMonter = function (k) {
    var el = $('vidSlot_' + k); if (!el || el.dataset.ok) return; el.dataset.ok = '1'; VP[k] = VP[k] || { item: null, busy: false };
    el.innerHTML = '<div id="vp_' + k + '" style="margin-top:12px;padding:12px;border:1px dashed var(--line);border-radius:12px">'
      + '<label style="font-weight:700">🎬 Vidéo (facultatif)</label>'
      + '<div class="muted" style="font-size:12px;margin:2px 0 8px">Elle s\'affichera automatiquement dans l\'espace public avec l\'annonce.</div>'
      + '<div class="row" style="gap:8px"><button type="button" class="btn sm" onclick="vidFilmer(\'' + k + '\')">🎥 Filmer ici</button>'
      + '<button type="button" class="btn sm alt" onclick="$id(\'vpCam_' + k + '\').click()">📱 Caméra du téléphone</button>'
      + '<button type="button" class="btn sm alt" onclick="$id(\'vpFile_' + k + '\').click()">📁 Choisir une vidéo</button></div>'
      + '<input type="file" id="vpCam_' + k + '" accept="video/*" capture="environment" style="display:none" onchange="vidFichier(\'' + k + '\',this)"/>'
      + '<input type="file" id="vpFile_' + k + '" accept="video/*" style="display:none" onchange="vidFichier(\'' + k + '\',this)"/>'
      + '<div style="margin-top:8px"><input type="url" id="vpLien_' + k + '" placeholder="… ou collez un lien YouTube, TikTok, Facebook, Instagram, X, Vimeo" oninput="vidLien(\'' + k + '\')" autocomplete="off" style="width:100%"/>'
      + '<div id="vpDet_' + k + '" style="font-size:12px;margin-top:2px"></div></div>'
      + '<div id="vpUp_' + k + '"></div><div id="vpPv_' + k + '"></div></div>';
  };
  window.$id = window.$id || function (i) { return document.getElementById(i); };
  window.vidLien = function (k) {
    var el = $('vpLien_' + k), det = $('vpDet_' + k), v = VP[k]; if (!el || !v) return;
    if (v.item && v.item.path) return;                    // une vidéo envoyée est déjà là
    var t = el.value.trim(); if (!t) { v.item = null; det.textContent = ''; vpPreview(k); return; }
    var p = parseLien(t);
    if (!p || p.type === 'link' || p.type === 'audio') { v.item = null; det.textContent = '⚠️ Lien vidéo non reconnu'; det.style.color = '#cf2e2e'; vpPreview(k); return; }
    p.id = uid('vl'); v.item = p; det.textContent = '✓ ' + (NOMS[p.type] || p.type) + ' détecté'; det.style.color = 'var(--vert)'; vpPreview(k);
  };
  window.vidRetirer = function (k) {
    var v = VP[k]; if (!v) return;
    if (v.item && v.item.path) window.vidSupprimerFichier(v.item);
    v.item = null; var l = $('vpLien_' + k); if (l) l.value = ''; var d = $('vpDet_' + k); if (d) d.textContent = ''; vpPreview(k);
  };
  window.vidSupprimerFichier = function (it) {
    if (!it || !it.path || !window.RECAS_SB_URL || !window.RECAS_isAdmin || !window.RECAS_isAdmin()) return;
    try { fetch(window.RECAS_SB_URL + '/storage/v1/object/' + BUCKET + '/' + it.path.split('/').map(encodeURIComponent).join('/'), { method: 'DELETE', headers: { apikey: window.RECAS_SB_KEY, Authorization: 'Bearer ' + window.RECAS_token() } }); } catch (e) { }
  };
  window.vidOccupe = function (k) { return !!(VP[k] && VP[k].busy); };
  window.vidPrendre = function (k) { var v = VP[k]; return v && v.item ? v.item : null; };
  window.vidReinit = function (k) { var v = VP[k]; if (v) v.item = null; var l = $('vpLien_' + k); if (l) l.value = ''; var d = $('vpDet_' + k); if (d) d.textContent = ''; vpPreview(k); var u = $('vpUp_' + k); if (u) u.innerHTML = ''; };

  function vidEnvoyer(k, file) {
    var v = VP[k]; if (!v) return;
    if (!/^video\//.test(file.type) && !/\.(mp4|webm|mov|m4v|3gp|mkv)$/i.test(file.name)) { T('⚠️ Ce fichier n\'est pas une vidéo'); return; }
    if (file.size > MAX_VIDEO) { T('⚠️ Vidéo trop lourde (' + taille(file.size) + ') : maximum ' + taille(MAX_VIDEO) + '. Publiez-la sur YouTube et collez le lien.'); return; }
    if (v.item && v.item.path) window.vidSupprimerFichier(v.item);
    var box = $('vpUp_' + k), row = document.createElement('div'); row.className = 'up-row';
    row.innerHTML = '<div>' + esc(file.name || 'vidéo') + ' (' + taille(file.size) + ')</div><div class="up-bar"><div>0%</div></div>'; box.innerHTML = ''; box.appendChild(row);
    var bar = row.querySelector('.up-bar>div'), prog = { set: function (p) { bar.style.width = p + '%'; bar.textContent = Math.round(p) + '%'; } };
    var ct = /^video\//.test(file.type) ? file.type.split(';')[0] : 'video/mp4', ext = /webm/.test(ct) ? 'webm' : /quicktime|mov/.test(ct) ? 'mov' : 'mp4';
    var path = 'annonces/' + k + '/' + uid('v') + '.' + ext;
    v.busy = true; v.item = null; vpPreview(k);
    return putFile(path, file, ct, prog).then(function (url) {
      v.item = { id: uid('vf'), type: 'video', url: url, path: path, mime: ct, size: file.size, titre: '' };
      bar.style.width = '100%'; bar.style.background = 'var(--vert,#1b7a39)'; bar.textContent = '✓ Vidéo prête';
      var l = $('vpLien_' + k); if (l) l.value = ''; var d = $('vpDet_' + k); if (d) d.textContent = '';
      vpPreview(k);
    }).catch(function (e) { bar.style.background = '#cf2e2e'; bar.textContent = 'Échec'; T('⚠️ ' + erreurUp(e)); })
      .then(function () { v.busy = false; });
  }
  window.vidFichier = function (k, input) { var f = input.files && input.files[0]; input.value = ''; if (f) vidEnvoyer(k, f); };

  /* enregistrement direct (webcam / caméra du téléphone) */
  window.vidFilmer = function (k) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) { T('⚠️ Enregistrement direct indisponible ici : utilisez « Caméra du téléphone ».'); return; }
    if (window.camStop) window.camStop();
    var facing = 'environment', stream = null, rec = null, chunks = [], size = 0, t0 = 0, timer = null, mime = '';
    var ov = document.createElement('div');
    ov.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.82);display:flex;align-items:center;justify-content:center;padding:12px';
    ov.innerHTML = '<div style="background:#fff;border-radius:14px;padding:14px;max-width:560px;width:100%"><div class="cam-wrap"><video id="vfV" autoplay playsinline muted></video><div class="cam-rec" id="vfRec" style="display:none">● <span id="vfT">00:00</span></div></div>'
      + '<div id="vfMsg" class="muted" style="font-size:13px;margin:8px 0;text-align:center">Ouverture de la caméra…</div>'
      + '<div class="cam-btns"><button type="button" class="btn alt" id="vfSw">🔄</button><button type="button" class="btn gold" id="vfGo">⏺ Filmer</button><button type="button" class="btn warn" id="vfX">Annuler</button></div></div>';
    document.body.appendChild(ov);
    function q(i) { return ov.querySelector('#' + i); }
    function fin() { clearInterval(timer); if (rec && rec.state !== 'inactive') { try { rec.onstop = null; rec.stop(); } catch (e) { } } if (stream) stream.getTracks().forEach(function (t) { t.stop(); }); ov.remove(); document.removeEventListener('visibilitychange', vis); }
    function vis() { if (document.hidden && !(rec && rec.state === 'recording')) fin(); }
    document.addEventListener('visibilitychange', vis);
    function ouvrir() {
      if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
      var base = { video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } } };
      navigator.mediaDevices.getUserMedia(Object.assign({ audio: true }, base)).catch(function () { return navigator.mediaDevices.getUserMedia(base); }).then(function (s) {
        stream = s; var vd = q('vfV'); vd.srcObject = s; vd.play().catch(function () { }); q('vfMsg').textContent = s.getAudioTracks().length ? 'Caméra prête (micro actif).' : 'Caméra prête (sans micro).';
      }).catch(function (e) { q('vfMsg').textContent = (e && e.name === 'NotAllowedError') ? '⚠️ Accès refusé : autorisez la caméra et le micro dans le navigateur.' : '⚠️ Caméra indisponible : utilisez « Caméra du téléphone ».'; });
    }
    q('vfX').onclick = fin;
    q('vfSw').onclick = function () { if (rec && rec.state === 'recording') return; facing = facing === 'user' ? 'environment' : 'user'; ouvrir(); };
    q('vfGo').onclick = function () {
      if (rec && rec.state === 'recording') { rec.stop(); return; }
      if (!stream) return;
      mime = bestMime(); var opts = { videoBitsPerSecond: 1200000 }; if (mime) opts.mimeType = mime;
      try { rec = new MediaRecorder(stream, opts); } catch (e) { try { rec = new MediaRecorder(stream); } catch (e2) { q('vfMsg').textContent = '⚠️ Enregistrement impossible'; return; } }
      chunks = []; size = 0; var mt = (rec.mimeType || mime || 'video/webm').split(';')[0];
      rec.ondataavailable = function (ev) { if (ev.data && ev.data.size) { chunks.push(ev.data); size += ev.data.size; } if (size >= MAX_VIDEO * 0.92 && rec.state === 'recording') rec.stop(); };
      rec.onstop = function () {
        var blob = new Blob(chunks, { type: mt }); fin();
        vidEnvoyer(k, new File([blob], 'annonce-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.' + (/mp4/.test(mt) ? 'mp4' : 'webm'), { type: mt }));
      };
      rec.start(1000); t0 = Date.now(); q('vfRec').style.display = 'block'; q('vfGo').textContent = '⏹ Arrêter et utiliser'; q('vfSw').style.display = 'none'; q('vfX').style.display = 'none';
      q('vfMsg').textContent = 'Enregistrement… (max ' + (MAX_REC_SEC / 60) + ' min ou ' + Math.round(MAX_VIDEO / 1048576) + ' Mo)';
      timer = setInterval(function () { var sec = Math.floor((Date.now() - t0) / 1000); q('vfT').textContent = String(Math.floor(sec / 60)).padStart(2, '0') + ':' + String(sec % 60).padStart(2, '0'); if (sec >= MAX_REC_SEC && rec.state === 'recording') rec.stop(); }, 500);
    };
    ouvrir();
  };
  ['an', 'ev'].forEach(function (k) { window.vidMonter(k); });

  camUI();
  console.log('RECAS : module médias prêt (liens, fichiers, vidéos, caméra).');
})();
