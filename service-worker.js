/* Firebase Cloud Messaging background support. Uses the existing TradeBook SW. */
try {
  importScripts("https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js");
  importScripts("https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js");
  firebase.initializeApp({
    apiKey: "AIzaSyCh4hrI1N8OEvlr1Xmsq9Lx4Owd9Mwg2qE",
    authDomain: "trade-book-aee0a.firebaseapp.com",
    projectId: "trade-book-aee0a",
    storageBucket: "trade-book-aee0a.firebasestorage.app",
    messagingSenderId: "829912967327",
    appId: "1:829912967327:web:759b0b2d09d6f3c30d9aaa"
  });
  const tradeBookMessaging = firebase.messaging();
  tradeBookMessaging.onBackgroundMessage(payload => {
    // FCM automatically displays messages containing a notification payload.
    // Only data-only messages need a notification created here.
    if (payload && payload.notification) return;
    const data = payload && payload.data ? payload.data : {};
    const title = data.title || "TradeBook Notification";
    return self.registration.showNotification(title, {
      body: data.body || "You have a new TradeBook update.",
      icon: "./icon-192.png",
      badge: "./favicon-64.png",
      tag: "tradebook-notification",
      data: { url: data.url || "./", tradeBookLocal: true }
    });
  });
} catch (error) {
  // Keep the offline application shell available if FCM is unavailable.
  console.warn("TradeBook FCM background handler could not initialize:", error);
}

self.addEventListener("notificationclick", event => {
  const data = event.notification && event.notification.data ? event.notification.data : {};
  if (!data.tradeBookLocal) return;
  event.notification.close();
  const target = new URL(data.url || "./", self.registration.scope).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if ("focus" in client) {
        await client.focus();
        if ("navigate" in client) await client.navigate(target);
        return;
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(target);
  })());
});

/* TradeBook PWA Service Worker - v22 notification-only update */
const CACHE_NAME = "tradebook-pwa-v22-notifications";
const BUILD = "20261208-notification-v22.1";
const APP_SHELL = [
  "./",
  "./index.html",
  `./style.css?v=${BUILD}`,
  `./app.js?v=${BUILD}`,
  `./firebase-config.js?v=${BUILD}`,
  `./fcm-config.js?v=${BUILD}`,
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
  const isAppCode = /\/(app\.js|firebase-config\.js|fcm-config\.js|style\.css|index\.html)$/.test(path);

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
