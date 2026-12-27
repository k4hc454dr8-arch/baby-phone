// Toujours la version en ligne si possible ; sinon la copie gardée sur le téléphone.
const CACHE = 'baby-phone-v20';
const FILES = ['./', 'style.css', 'manifest.webmanifest', 'js/app.js', 'js/account.js', 'js/scan.js', 'vendor/jsqr.mjs', 'fonts/gabarito.woff2', 'js/config.js', 'js/crypto.js', 'js/mqtt.js', 'js/signal.js',
  'js/wake.js', 'js/baby.js', 'js/parent.js', 'js/sound.js', 'js/siren.js', 'js/alert.js', 'js/alerte-page.js', 'alerte.html', 'vendor/qrcode.mjs', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k.startsWith('baby-phone-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = () => cache.match(e.request, { ignoreSearch: true });
    try {
      const r = await fetch(e.request, { cache: 'no-cache', signal: AbortSignal.timeout(5000) });
      if (r.ok) return r;
      return (await saved()) || r;
    } catch {
      return (await saved()) || (e.request.mode === 'navigate' && await cache.match('./')) || Response.error();
    }
  })());
});

// Notification envoyée par le serveur d'alerte. Il faut toujours l'afficher, sinon l'iPhone retire l'autorisation.
self.addEventListener('push', (e) => {
  e.waitUntil(self.registration.showNotification('Alarme Baby Phone', {
    body: "L'écoute est coupée. Va voir le bébé, puis ouvre Baby Phone dans Safari.", icon: 'icons/icon-192.png', silent: false,
  }));
});
self.addEventListener('notificationclick', (e) => { e.notification.close(); e.waitUntil(self.clients.openWindow('./alerte.html')); });
