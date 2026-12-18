// Jafri Voice Cloner service worker
// Network-first: a newly pushed version is picked up automatically on the
// next open. Adds cross-origin isolation headers so the voice engine can
// use multiple WASM threads. Never deletes the saved voice-maker cache.
const PAGE_CACHE = "jvc-page-v7";

self.addEventListener("install", (event) => {
  self.skipWaiting();
});

// The page's "New update ready -> Refresh" button asks a waiting
// worker to take over right away.
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => k.startsWith("jvc-page-") && k !== PAGE_CACHE)
          .map((k) => caches.delete(k))
      );
      await self.clients.claim();
    })()
  );
});

function withIsolationHeaders(response) {
  if (!response || response.type === "opaque") return response;
  const headers = new Headers(response.headers);
  headers.set("Cross-Origin-Opener-Policy", "same-origin");
  headers.set("Cross-Origin-Embedder-Policy", "credentialless");
  headers.set("Cross-Origin-Resource-Policy", "cross-origin");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;

  if (sameOrigin && (req.mode === "navigate" || url.pathname.endsWith(".html") || url.pathname.endsWith("/"))) {
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(req, { cache: "no-store" });
          const cache = await caches.open(PAGE_CACHE);
          cache.put(req, fresh.clone());
          return withIsolationHeaders(fresh);
        } catch (e) {
          const cached = await caches.match(req, { ignoreSearch: true });
          if (cached) return withIsolationHeaders(cached);
          throw e;
        }
      })()
    );
    return;
  }

  if (sameOrigin) {
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(req);
          // keep a saved copy of app files (icon, manifest) so the
          // installed owner app also opens offline
          const cache = await caches.open(PAGE_CACHE);
          cache.put(req, fresh.clone());
          return withIsolationHeaders(fresh);
        } catch (e) {
          const cached = await caches.match(req, { ignoreSearch: true });
          if (cached) return withIsolationHeaders(cached);
          throw e;
        }
      })()
    );
  }
  // Cross-origin requests (voice engine models) pass through untouched so
  // their own persistent cache keeps working.
});
