/* Endpaper PWA Service Worker — Offline App Shell & Static Asset Cache */
const STATIC_CACHE = "endpaper-static-v1";
const RUNTIME_CACHE = "endpaper-runtime-v1";

const PRECACHE_URLS = [
  "/",
  "/manifest.webmanifest",
  "/icon.svg",
  "/pdf.worker.min.mjs"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS).catch(() => undefined))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== STATIC_CACHE && k !== RUNTIME_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isStaticAsset(pathname) {
  return (
    pathname.startsWith("/_next/static/") ||
    pathname.startsWith("/pdfjs/") ||
    pathname === "/pdf.worker.min.mjs" ||
    pathname === "/icon.svg" ||
    pathname === "/manifest.webmanifest"
  );
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never cache auth or analytics or dynamic search/downloads/ebook streams (ebooks live in IndexedDB)
  if (
    url.pathname.startsWith("/api/auth") ||
    url.pathname.startsWith("/stats/") ||
    url.pathname.startsWith("/api/books/search") ||
    url.pathname.startsWith("/api/books/downloads") ||
    url.pathname.startsWith("/api/books/conversions") ||
    url.pathname.endsWith("/ebook")
  ) {
    return;
  }

  // Immutable static assets & PDF.js decoders: cache-first
  if (isStaticAsset(url.pathname)) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const fresh = await fetch(request);
        if (fresh.ok) cache.put(request, fresh.clone()).catch(() => {});
        return fresh;
      })
    );
    return;
  }

  // Navigation documents, covers, and /api/library snapshot: network-first with offline fallback
  if (
    request.mode === "navigate" ||
    url.pathname === "/api/library" ||
    url.pathname.startsWith("/api/covers/")
  ) {
    event.respondWith(
      fetch(request)
        .then((fresh) => {
          if (fresh.ok) {
            const copy = fresh.clone();
            caches
              .open(RUNTIME_CACHE)
              .then((cache) => cache.put(request, copy))
              .catch(() => {});
          }
          return fresh;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          if (cached) return cached;
          if (request.mode === "navigate") {
            const rootFallback = await caches.match("/");
            if (rootFallback) return rootFallback;
          }
          return new Response(
            JSON.stringify({ error: "Offline and no cached copy available." }),
            {
              status: 503,
              headers: { "Content-Type": "application/json" }
            }
          );
        })
    );
  }
});
