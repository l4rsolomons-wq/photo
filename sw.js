/* Prism service worker — offline app shell (cache-first for same-origin assets).
   No photo data is ever cached or sent anywhere; only the editor's own files.
   Updates are session-safe: a new worker WAITS until the page/user asks it to
   activate (SKIP_WAITING message), so an in-progress editing session is never
   interrupted by an automatic reload. */
var CACHE = 'prism-v21';
var ASSETS = [
  './',
  './index.html',
  './css/styles.css',
  './js/presets.js',
  './js/collections.js',
  './js/looks.js',
  './js/engine.js',
  './js/enhance.js',
  './js/resize.js',
  './js/studio.js',
  './js/dodgeburn.js', './js/skin.js', './js/retouch.js',
  './js/retouch-ui.js', './js/creative.js', './js/creative-ui.js',
  './js/curves.js', './js/curves-ui.js',
  './js/hsl.js', './js/hsl-ui.js',
  './js/matte.js', './js/background.js', './js/silhouette.js', './js/scene.js', './js/scene-ui.js',
  './js/lighting.js', './js/lighting-ui.js',
 './js/fabric.js', './js/fabric-ui.js',
 './js/atmosphere.js', './js/atmosphere-ui.js',
 './js/contour.js', './js/contour-ui.js',
  './js/pipeline.js', './js/accurate.js', './js/accurate-worker.js',
  './js/sample.js',
  './js/app.js',
  './js/worker.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      // bypass the HTTP cache so an upgrade never precaches stale files
      return cache.addAll(ASSETS.map(function (url) {
        return new Request(url, { cache: 'reload' });
      }));
    }).then(function () {
      /* Intentionally no skipWaiting(): the new version waits until the user
         chooses to reload, preserving the current editing session. */
    })
  );
});

self.addEventListener('message', function (event) {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        if (key !== CACHE) return caches.delete(key);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // never proxy anything external

  if (req.mode === 'navigate') {
    // Network-first for fresh HTML when online; cached shell when offline,
    // so the app reopens and refreshes fully offline after caching.
    event.respondWith(
      fetch(req).then(function (res) {
        var copy = res.clone();
        caches.open(CACHE).then(function (cache) { cache.put('./index.html', copy); });
        return res;
      }).catch(function () {
        return caches.match('./index.html', { ignoreSearch: true });
      })
    );
    return;
  }

  // Cache-first for static assets (CSS/JS/icons/manifest/preset definitions):
  // after the first load these never touch the network again.
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(function (cached) {
      if (cached) return cached;
      return fetch(req).then(function (res) {
        if (res && res.status === 200) {
          var copy = res.clone();
          caches.open(CACHE).then(function (cache) { cache.put(req, copy); });
        }
        return res;
      });
    })
  );
});
