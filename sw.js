/* RECAS — service worker (v7).
   N'intercepte QUE les fichiers du site (jamais Firebase/Google).
   Scripts et pages : réseau d'abord (toujours la dernière version), cache si hors-ligne.
   Images/icônes : cache d'abord. */
const CACHE = 'recas-v7';
const ASSETS = ['./', './index.html', './firebase-config.js', './recas-scale.js', './recas-media.js', './manifest.json', './icon-192.png', './icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(c =>
      Promise.all(ASSETS.map(u => c.add(u).catch(() => {})))  // chaque fichier est indépendant : un échec ne bloque pas les autres
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;   // laisse passer Firebase, gstatic, googleapis…
  const reseauDabord = req.mode === 'navigate' || /\.(js|json|html)$/.test(url.pathname);
  if (reseauDabord) {
    e.respondWith(
      fetch(req).then(res => {
        if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {}); }
        return res;
      }).catch(() => caches.match(req).then(r => r || caches.match('./index.html')))
    );
    return;
  }
  e.respondWith(caches.match(req).then(r => r || fetch(req).catch(() => r)));
});
