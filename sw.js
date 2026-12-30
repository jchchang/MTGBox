// Shell-first caching so MTGBox opens on a train with no signal. Card data
// and prices stay network-first: a stale price presented as current would
// be worse than an honest "couldn't reach it".
const CACHE = 'mtgbox-shell-v1';
const SHELL = ['./', 'index.html', 'app.css', 'manifest.webmanifest',
  'js/app.js', 'js/util.js', 'js/store.js', 'js/card.js', 'js/views.js',
  'js/scan.js', 'js/prices.js', 'js/scryfall.js', 'js/names.js',
  'js/rules.js', 'js/interop.js', 'icons/icon-180.png'];
self.addEventListener('install', e => e.waitUntil(
  caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.includes('/data/')) {
    e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
    return;
  }
  e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request)));
});
