self.addEventListener("notificationclick", event => {
  const data = event.notification && event.notification.data ? event.notification.data : {};
  // FCM includes the data object in notification.data; foreground notifications
  // are tagged explicitly. Accept both formats for consistent tap handling.
  const notificationId = data.notificationId || (data.FCM_MSG && data.FCM_MSG.data && data.FCM_MSG.data.notificationId);
  const tradeBookLocal = data.tradeBookLocal || notificationId || (data.FCM_MSG && data.FCM_MSG.data && data.FCM_MSG.data.tradeBookLocal);
  if (!tradeBookLocal) return;
  // Stop Firebase's default click handler from also navigating to the root
  // page; TradeBook must open its own in-app Notification Detail view.
  event.stopImmediatePropagation();
  event.notification.close();
  const id = notificationId || "";
  const target = new URL("./?notificationId=" + encodeURIComponent(id), self.registration.scope).href;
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

/* Firebase Cloud Messaging background support + durable notification inbox. */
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
  const TRADEBOOK_NOTIFICATION_DB = "TradeBookNotificationInboxDB";
  const TRADEBOOK_NOTIFICATION_STORE = "notifications";

  function saveBackgroundTradeBookNotification(payload) {
    const data = payload && payload.data ? payload.data : {};
    const notification = payload && payload.notification ? payload.notification : {};
    const record = {
      id: String(data.notificationId || (Date.now() + "-" + Math.random().toString(36).slice(2, 9))),
      targetUid: String(data.targetUid || "*"),
      title: String(notification.title || data.title || "TradeBook Notification").slice(0, 100),
      body: String(notification.body || data.body || "You have a new TradeBook update.").slice(0, 1000),
      url: String(data.url || data.link || "").slice(0, 500),
      receivedAt: new Date().toISOString(),
      read: false,
      source: "push"
    };
    return new Promise((resolve) => {
      try {
        const request = indexedDB.open(TRADEBOOK_NOTIFICATION_DB, 1);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(TRADEBOOK_NOTIFICATION_STORE)) {
            db.createObjectStore(TRADEBOOK_NOTIFICATION_STORE, { keyPath: "id" });
          }
        };
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction(TRADEBOOK_NOTIFICATION_STORE, "readwrite");
          tx.objectStore(TRADEBOOK_NOTIFICATION_STORE).put(record);
          tx.oncomplete = () => { db.close(); resolve(record); };
          tx.onerror = () => { db.close(); resolve(record); };
        };
        request.onerror = () => resolve(record);
      } catch (_) { resolve(record); }
    });
  }

  tradeBookMessaging.onBackgroundMessage(async payload => {
    const data = payload && payload.data ? payload.data : {};
    const notification = payload && payload.notification ? payload.notification : {};
    const record = await saveBackgroundTradeBookNotification(payload);
    const title = notification.title || data.title || "TradeBook Notification";
    const body = notification.body || data.body || "You have a new TradeBook update.";
    // FCM automatically displays notification-payload messages. Data-only
    // messages are displayed here so both types are saved and tappable.
    if (!notification.title && !notification.body) {
      await self.registration.showNotification(title, {
        body,
        icon: "./icon-192.png",
        badge: "./favicon-64.png",
        tag: "tradebook-" + record.id,
        data: { tradeBookLocal: true, notificationId: record.id, targetUid: record.targetUid }
      });
    }
    return record;
  });
} catch (error) {
  console.warn("TradeBook FCM background handler could not initialize:", error);
}



/* TradeBook PWA Service Worker - v39 Icon Consistency + Initial Splash */
const CACHE_NAME = "tradebook-pwa-v39-icons-loader";
const BUILD = "20261211-icons-loader-v1";
const APP_SHELL = [
  "./",
  "./index.html",
  `./style.css?v=${BUILD}`,
  `./app.js?v=${BUILD}`,
  "./pdf.mjs",
  "./pdf.worker.mjs",
  "./pdf.worker-compat.mjs",
  "./browser-ghostscript.js",
  "./gs-core.js",
  "./firebase-config.js?v=20261210-custom-report-builder-v1",
  "./fcm-config.js?v=20261210-custom-report-builder-v1",
  "./verify.html",
  "./manifest.json?v=20261210-custom-report-builder-v1",
  "./version-info.json",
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
  const isAppCode = /\/(app\.js|firebase-config\.js|fcm-config\.js|style\.css|index\.html|version-info\.json)$/.test(path);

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
          if (cached) return cached;
          if (path.endsWith("/version-info.json")) {
            const bundledVersionFeed = await cache.match(new URL("./version-info.json", self.registration.scope).href);
            if (bundledVersionFeed) return bundledVersionFeed;
          }
          return cache.match(new URL("./index.html", self.registration.scope).href);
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
