const CACHE_NAME = "personal-os-v10";
const PRECACHE_URLS = [
  "/manifest.json",
  "/offline.html",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/apple-touch-icon.png",
];

function isPublicStaticAsset(pathname) {
  return (
    pathname === "/manifest.json" ||
    pathname === "/offline.html" ||
    pathname === "/favicon.ico" ||
    pathname.startsWith("/icons/") ||
    pathname.startsWith("/_next/static/")
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS).catch(() => undefined))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => {
        const fallback = await caches.match("/offline.html");
        return fallback || Response.error();
      })
    );
    return;
  }

  if (
    url.pathname.startsWith("/api/") ||
    url.pathname === "/login" ||
    url.pathname.startsWith("/login/") ||
    url.pathname.includes("webpack-hmr") ||
    url.searchParams.has("_rsc") ||
    request.headers.has("RSC") ||
    request.headers.has("Next-Router-Prefetch")
  ) {
    return;
  }

  if (!isPublicStaticAsset(url.pathname)) {
    return;
  }

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok && response.type === "basic" && !response.redirected) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return response;
      })
      .catch(() => caches.match(request).then((cached) => cached || Response.error()))
  );
});

function sanitizeNotificationUrl(raw) {
  if (typeof raw !== "string") return "/flashcards?autostart=1";
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\")) {
    return "/flashcards?autostart=1";
  }
  return trimmed;
}

self.addEventListener("push", (event) => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json();
    } catch {
      const text = event.data.text();
      payload = { body: text };
    }
  }

  const title =
    typeof payload.title === "string" && payload.title.trim()
      ? payload.title.trim()
      : "Recordatorio de Flashcards";
  const body =
    typeof payload.body === "string" && payload.body.trim()
      ? payload.body.trim()
      : "Tienes flashcards listas para repasar en Personal OS.";
  const url = sanitizeNotificationUrl(payload.url);
  const tag =
    typeof payload.tag === "string" && payload.tag.trim()
      ? payload.tag.trim()
      : "flashcards-reminder";
  const icon = typeof payload.icon === "string" ? payload.icon : "/icons/icon-192.png";
  const badge = typeof payload.badge === "string" ? payload.badge : "/icons/icon-192.png";

  const baseOptions = {
    body,
    icon,
    badge,
    tag,
    renotify: true,
    vibrate: [100, 50, 100],
    data: { url },
  };

  event.waitUntil(
    Promise.all([
      self.registration
        .showNotification(title, {
          ...baseOptions,
          actions: [{ action: "open", title: "Repasar ahora" }],
        })
        .catch(() => self.registration.showNotification(title, baseOptions)),
      self.clients
        .matchAll({ type: "window", includeUncontrolled: true })
        .then((clientList) => {
          for (const client of clientList) {
            client.postMessage({ type: "PUSH_RECEIVED", tag, title });
          }
        })
        .catch(() => undefined),
    ])
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetPath = sanitizeNotificationUrl(event.notification?.data?.url);
  const targetUrl = new URL(targetPath, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ("focus" in client) {
          return client.focus().then((focused) => {
            if (focused && "navigate" in focused && focused.url !== targetUrl) {
              return focused.navigate(targetUrl).catch(() => focused);
            }
            return focused;
          });
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});

self.addEventListener("pushsubscriptionchange", (event) => {
  const appServerKey = event.oldSubscription?.options?.applicationServerKey;
  if (!appServerKey) return;
  event.waitUntil(
    self.registration.pushManager
      .subscribe({
        userVisibleOnly: true,
        applicationServerKey: appServerKey,
      })
      .catch(() => undefined)
  );
});
