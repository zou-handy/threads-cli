/* Offline shell Service Worker for threads-cli (strictly same-origin GET, network-first with cache fallback). */
"use strict";

const CACHE_NAME = "threads-cli-shell-v11-9";
const PRECACHE_URLS = [
  "./",
  "./index.html",
  "./search.html",
  "./han.js",
  "./local.js",
  "./phrase.js",
  "./search.js",
  "./styles.css",
  "./app.js",
  "./parser.js",
  "./manifest.webmanifest",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
];
const SHELL_SUFFIXES = ["/", "/index.html", "/search.html", "/search.js", "/han.js", "/local.js", "/phrase.js", "/styles.css", "/app.js", "/parser.js", "/manifest.webmanifest"];

function isShellAsset(req, url) {
  if (req && req.mode === "navigate") return true;
  const p = url && url.pathname ? url.pathname : "";
  for (let i = 0; i < SHELL_SUFFIXES.length; i++) {
    if (p.endsWith(SHELL_SUFFIXES[i])) return true;
  }
  return false;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          PRECACHE_URLS.map((u) =>
            fetch(u, { cache: "no-cache" }).then((res) => {
              if (res && res.ok) return cache.put(u, res);
              return undefined;
            })
          )
        )
      )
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
            .filter((k) => k.startsWith("threads-cli-shell-") && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (!req || req.method !== "GET") return;

  let url;
  try {
    url = new URL(req.url);
  } catch (_) {
    return;
  }

  // Strictly same-origin HTTP(S) only; never touch external origins or blob:/data: URLs
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.origin !== self.location.origin) {
    return;
  }

  // Revalidate shell assets with HTTP ETag (cache: "no-cache") to avoid 10-minute stale CDN/Pages cache
  const networkPromise = isShellAsset(req, url) ? fetch(req, { cache: "no-cache" }) : fetch(req);

  event.respondWith(
    networkPromise
      .then((res) => {
        if (res && res.ok && res.type === "basic") {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(req);
        if (cached) return cached;
        if (req.mode === "navigate") {
          const fallback = await caches.match("./index.html");
          if (fallback) return fallback;
        }
        return new Response("Offline", { status: 503, statusText: "Offline" });
      })
  );
});
