/* RECAS — service worker (v20).
   N'intercepte QUE les fichiers du site (jamais Supabase/Google).
   Scripts et pages : réseau d'abord (toujours la dernière version), cache si hors-ligne.
   Images/icônes : cache d'abord. */
const CACHE = 'recas-v20';
const ASSETS = ['./', './index.html', './css/style.css', './img/logo.png', './supabase-config.js', './vendor/supabase-2.120.0.js',
  './js/app.js', './js/recas-scale.js', './js/recas-media.js', './js/recas-recu.js', './js/recas-docs.js', './js/recas-modern.js',
  './manifest.json', './icon-192.png', './icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(c =>
      Promise.all(ASSETS.map(u => c.add(u).catch(() => {})))  // chaque fichier est indépendant : un échec ne bloque pas les autres
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== 'recas-share').map(k => caches.delete(k)))));
  self.clients.claim();
});

/* Réception de fichiers partagés depuis une autre application (Web Share Target) */
self.addEventListener('fetch', e => {
  const req = e.request, u = new URL(req.url);
  if (req.method === 'POST' && u.origin === location.origin && u.searchParams.has('share')) {
    e.respondWith((async () => {
      try {
        const fd = await req.formData();
        const files = fd.getAll('media').filter(f => f && f.size);
        const c = await caches.open('recas-share');
        for (const k of await c.keys()) await c.delete(k);
        let i = 0;
        for (const f of files) await c.put(new Request('./shared/' + (i++) + '-' + encodeURIComponent(f.name || 'fichier')), new Response(f, { headers: { 'Content-Type': f.type || 'application/octet-stream' } }));
      } catch (err) { /* on redirige quand même */ }
      return Response.redirect('./?shared=1', 303);
    })());
  }
});

/* Notifications push */
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data.json(); } catch (_) { d = { title: 'RECAS', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'RECAS', { body: d.body || '', icon: 'icon-192.png', badge: 'icon-192.png', data: { url: d.url || './' } }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || './';
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    for (const c of cs) { if ('focus' in c) { return c.focus(); } }
    return clients.openWindow(url);
  }));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;   // laisse passer Supabase, Google, YouTube…
  const reseauDabord = req.mode === 'navigate' || (/\.(js|css|json|html)$/.test(url.pathname) && !url.pathname.includes('/vendor/'));
  if (reseauDabord) {
    e.respondWith(
      fetch(req).then(res => {
        if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {}); }
        return res;
      }).catch(() => caches.match(req).then(r => r || caches.match('./index.html')))
    );
    return;
  }
  e.respondWith(caches.match(req).then(r => r || fetch(req).then(res => {
    if (res && res.ok && url.pathname.includes('/vendor/')) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {}); }
    return res;
  })));
});
