// Jafri Voice Cloner service worker
// Cache-first with background refresh (stale-while-revalidate):
// the saved page opens instantly, so the installed app never sits
// on a long splash screen waiting for a slow network. A fresh copy
// is fetched in the background and the page's own version check
// reloads once (when the user is not busy) to pick it up.
// Adds cross-origin isolation headers so the voice engine can use
// multiple WASM threads. Never deletes the saved voice-maker cache.
const PAGE_CACHE = "jvc-page-v12";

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
  // Voice-engine code (ONNX runtime + phoneme engine) from jsDelivr:
  // cache-first so generation keeps working with no internet after
  // the first download. Models themselves live in the page's own
  // saved-engine cache and are untouched here.
  if (!sameOrigin) {
    if (url.hostname === "cdn.jsdelivr.net" &&
        (url.pathname.includes("onnxruntime-web") ||
         url.pathname.includes("spellophone") ||
         url.pathname.includes("espeak"))) {
      event.respondWith((async () => {
        const cache = await caches.open("jvc-engine-code-v1");
        const cached = await cache.match(req);
        if (cached) return cached;
        const fresh = await fetch(req);
        if (fresh && (fresh.ok || fresh.type === "opaque"))
          cache.put(req, fresh.clone());
        return fresh;
      })());
    }
    return;
  }

  // Version checks must always see the live page, never the cache.
  if (url.searchParams.has("vcheck")) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(PAGE_CACHE);
      const cached = await cache.match(req, { ignoreSearch: true });
      const network = fetch(req, { cache: "no-store" })
        .then((fresh) => {
          if (fresh && fresh.ok) cache.put(req, fresh.clone());
          return fresh;
        })
        .catch(() => null);
      if (cached) {
        // Dashboard right away; fresh copy lands in the background.
        event.waitUntil(network);
        return withIsolationHeaders(cached);
      }
      const fresh = await network;
      if (fresh) return withIsolationHeaders(fresh);
      throw new Error("offline and nothing saved yet");
    })()
  );
});
