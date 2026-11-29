/* TradeBook PWA Service Worker - security and account isolation release v17 */
const CACHE_NAME = "tradebook-pwa-v17";
const BUILD = "20261129-tradebook-security-isolation-v17";
const APP_SHELL = [
  "./",
  "./index.html",
  `./style.css?v=${BUILD}`,
  `./app.js?v=${BUILD}`,
  `./firebase-config.js?v=${BUILD}`,
  "./verify.html",
  `./manifest.json?v=${BUILD}`,
  "./icon-192.png",
  "./icon-512.png",
  "./favicon-64.png"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      // GitHub Pages can host multiple projects on one origin. Delete only
      // obsolete TradeBook caches, never caches belonging to other projects.
      .then(keys => Promise.all(keys
        .filter(key => key.startsWith("tradebook-pwa-") && key !== CACHE_NAME)
        .map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Do not handle requests outside this application's GitHub Pages scope.
  const appBase = new URL(self.registration.scope).pathname;
  if (!url.pathname.startsWith(appBase)) return;

  const path = url.pathname;
  const isAppCode = /\/(app\.js|firebase-config\.js|style\.css|index\.html)$/.test(path);

  if (isAppCode || request.mode === "navigate") {
    event.respondWith(
      fetch(request, { cache: "no-store" })
        .then(response => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME);
          const cached = await cache.match(request);
          return cached || cache.match(new URL("./index.html", self.registration.scope).href);
        })
    );
    return;
  }

  event.respondWith(
    caches.open(CACHE_NAME).then(async cache => {
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) cache.put(request, response.clone());
      return response;
    })
  );
});
