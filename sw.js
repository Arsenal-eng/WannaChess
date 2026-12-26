const CACHE_NAME = "wannachess-offline-v171";
const APP_FILES = ["./index.html", "./analysis.html", "./manifest.webmanifest", "./icon.svg", "./assets/weyt.svg", "./assets/weyt-mascot.webp", "./engine/wge.js", "./engine/wge-trained-params.js", "./engine/training/latest-report.json", "./engine/wge-worker.js", "./engine/wge-shared-worker.js", "./engine/wge-bestmoves-worker.js", "./engine/black-openings.js", "./engine/stockfish-bridge.js", "./engine/wge-training-worker.js", "./engine/training-game-setup.js"];

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(APP_FILES);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith("wannachess-offline-") && key !== CACHE_NAME).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  const basePath = new URL("./", self.registration.scope).pathname;
  if (url.origin !== self.location.origin || !url.pathname.startsWith(basePath)) return;

  if (request.mode === "navigate") {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      try {
        const response = await fetch(request);
        if (response.ok) await cache.put("./index.html", response.clone());
        return response;
      } catch (error) {
        return (await cache.match("./index.html")) || Response.error();
      }
    })());
    return;
  }

  if (url.pathname.endsWith("/engine/training/latest-report.json")) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      try {
        const response = await fetch(request, {cache:"no-store"});
        if (response.ok) await cache.put(new Request(request.url), response.clone());
        return response;
      } catch (error) {
        return (await cache.match(request)) || Response.error();
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);
    if (cached) return cached;
    try {
      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone());
      return response;
    } catch (error) {
      return Response.error();
    }
  })());
});
