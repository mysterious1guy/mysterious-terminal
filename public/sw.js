/* eslint-disable no-restricted-globals */
/**
 * Mysterious Terminal — Service Worker Offline-First
 *
 * Met en cache l'interface web Next.js et les binaires clients v86/BIOS
 * pour permettre un fonctionnement 100% hors-ligne (mode avion).
 * Les images disque Debian lourdes (>50 Mo) et snapshots sont gérés dans OPFS.
 */

const CACHE_VERSION = "mt-shell-v11";
const V86_CACHE = "mt-v86-runtime-v2";
const RUNTIME_CACHE = "mt-runtime-v11";

const PRECACHE_SHELL = [
  "/",
  "/terminal",
  "/manifest.json",
  "/favicon.svg",
  "/apple-touch-icon.png",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/wallpapers/debian-light.svg",
  "/wallpapers/debian-dark.svg",
];

const PRECACHE_V86 = [
  "/v86/libv86.js",
  "/v86/v86.wasm",
  "/v86/v86-fallback.wasm",
  "/v86/seabios.bin",
  "/v86/vgabios.bin",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const shellCache = await caches.open(CACHE_VERSION);
      await Promise.allSettled(
        PRECACHE_SHELL.map((url) =>
          shellCache.add(new Request(url, { cache: "reload" }))
        )
      );

      const v86Cache = await caches.open(V86_CACHE);
      await Promise.allSettled(
        PRECACHE_V86.map((url) =>
          v86Cache.add(new Request(url, { cache: "reload" }))
        )
      );

      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  const validCaches = new Set([CACHE_VERSION, V86_CACHE, RUNTIME_CACHE]);
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => !validCaches.has(key))
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    void self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // Ne jamais intercepter les requêtes cross-origin (CDN images Debian / relais / DoH) :
  // les assets lourds sont téléchargés en streaming et stockés dans OPFS.
  if (url.origin !== self.location.origin) {
    return;
  }

  // 1. Binaires v86 & BIOS : Cache-First (immuables, critiques pour le boot hors-ligne)
  if (url.pathname.startsWith("/v86/")) {
    event.respondWith(cacheFirst(request, V86_CACHE));
    return;
  }

  // 2. Chunks statiques Next.js (hashés) & icônes : Cache-First
  if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname.startsWith("/wallpapers/") ||
    url.pathname === "/favicon.svg" ||
    url.pathname === "/apple-touch-icon.png" ||
    url.pathname === "/manifest.json"
  ) {
    event.respondWith(cacheFirst(request, RUNTIME_CACHE));
    return;
  }

  // 3. Navigations HTML (/ et /terminal) : Network-First avec repli cache instantané hors-ligne
  if (request.mode === "navigate") {
    event.respondWith(networkFirstNavigation(request));
    return;
  }

  // 4. Autres ressources same-origin (RSC payloads, polices locales, etc.) : Stale-While-Revalidate
  event.respondWith(staleWhileRevalidate(request, RUNTIME_CACHE));
});

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (response && response.ok && response.status === 200) {
    await cache.put(request, response.clone());
  }
  return response;
}

async function networkFirstNavigation(request) {
  const cache = await caches.open(CACHE_VERSION);
  try {
    const response = await fetch(request, { cache: "no-cache" });
    if (response && response.ok && response.status === 200) {
      await cache.put(request, response.clone());
    }
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;

    const url = new URL(request.url);
    const exactPathMatch = await cache.match(url.pathname);
    if (exactPathMatch) return exactPathMatch;

    const fallbackHome = await cache.match("/");
    if (fallbackHome) return fallbackHome;

    return new Response(
      "<!doctype html><html lang='fr'><meta charset='utf-8'><title>Hors-ligne — SIMPLE VM</title><body style='background:#070709;color:#f8f5f5;font-family:monospace;padding:2rem'><h1>SIMPLE VM (Hors-ligne)</h1><p>Cette page n'est pas encore en cache. Reconnectez-vous une fois pour activer le mode hors-ligne complet.</p></body></html>",
      {
        status: 503,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      }
    );
  }
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const networkPromise = fetch(request)
    .then(async (response) => {
      if (response && response.ok && response.status === 200) {
        await cache.put(request, response.clone());
      }
      return response;
    })
    .catch(() => null);

  if (cached) {
    void networkPromise;
    return cached;
  }
  const fresh = await networkPromise;
  if (fresh) return fresh;

  return new Response("", { status: 504, statusText: "Offline" });
}
