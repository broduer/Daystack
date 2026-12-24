/* Daystack service worker: offline app shell for the web/PWA build. */
const CACHE_NAME = "daystack-shell-v3";
const CORE_ASSETS = [
  "/",
  "/manifest.json",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
  "/icons/apple-touch-icon.png",
  // Every screen shell, so an offline launch on a home-screen shortcut opens the right screen.
  "/dump",
  "/dump/",
  "/pantry",
  "/pantry/",
  "/vault",
  "/vault/",
  "/week",
  "/week/",
];
const OFFLINE_HTML =
  "<!doctype html><title>Daystack is offline</title><body style='background:#080907;color:#f4f3ea;font-family:system-ui;padding:2rem'><h1>Daystack is offline</h1><p>Open the app once while online to save the shell for offline use.</p></body>";

async function fetchFresh(url) {
  try {
    const response = await fetch(new Request(url, { cache: "reload" }));
    if (!response.ok) return null;
    // Store a clean copy without redirect flags, so offline navigations never
    // receive a redirected response (some hosts redirect /dump to /dump/).
    if (response.redirected) {
      const body = await response.arrayBuffer();
      return new Response(body, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    }
    return response;
  } catch {
    return null;
  }
}

function extractStaticAssets(text, baseUrl) {
  const found = new Set();
  const staticRe = /\/_next\/static\/[^"'\s<>)#\\]+/g;
  let match;
  while ((match = staticRe.exec(text)) !== null) {
    try {
      const url = new URL(match[0], self.location.origin);
      if (url.origin === self.location.origin) found.add(url.pathname + url.search);
    } catch {
      // Ignore malformed URLs in HTML or CSS.
    }
  }
  const urlRe = /url\(\s*(['"]?)([^'")]+)\1\s*\)/g;
  while ((match = urlRe.exec(text)) !== null) {
    const raw = match[2].trim();
    if (!raw || raw.startsWith("data:") || raw.startsWith("#")) continue;
    try {
      const url = new URL(raw, baseUrl);
      if (url.origin === self.location.origin && url.pathname.startsWith("/_next/static/")) {
        found.add(url.pathname + url.search);
      }
    } catch {
      // Ignore malformed CSS URLs.
    }
  }
  return [...found];
}

async function cacheAsset(cache, url, seen) {
  if (seen.has(url)) return;
  seen.add(url);
  const response = await fetchFresh(url);
  if (!response) return;

  const type = response.headers.get("content-type") ?? "";
  const pathname = url.split("?")[0];
  const isHtml = /text\/html/i.test(type) || pathname === "/" || /^\/(?:dump|pantry|vault|week)\/?$/.test(pathname);
  const isCss = /text\/css/i.test(type) || pathname.endsWith(".css");

  await cache.put(url, response.clone());

  if (isHtml || isCss) {
    try {
      const text = await response.text();
      const base = new URL(url, self.location.origin).href;
      const assets = extractStaticAssets(text, base);
      await Promise.all(assets.map((asset) => cacheAsset(cache, asset, seen)));
    } catch {
      // A parse failure must not block the rest of the offline cache.
    }
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then(async (cache) => {
        // Cache every screen shell plus the JS/CSS/font chunks each shell needs.
        const seen = new Set();
        await Promise.all(CORE_ASSETS.map((url) => cacheAsset(cache, url, seen)));
      })
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

function isCacheableAsset(url) {
  return (
    url.pathname.startsWith("/_next/static/") ||
    /\.(?:css|js|woff2?|png|svg|ico|json|webmanifest)$/.test(url.pathname)
  );
}

async function cachedNavigation(url) {
  const direct = await caches.match(url.pathname);
  if (direct) return direct;
  const normalized = url.pathname.replace(/\/$/, "") || "/";
  const candidates = normalized === "/" ? ["/"] : [normalized, `${normalized}/`];
  for (const candidate of candidates) {
    const hit = await caches.match(candidate);
    if (hit) return hit;
  }
  return caches.match("/");
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then(async (response) => {
          if (response.ok) {
            try {
              let copy;
              if (response.redirected) {
                const body = await response.clone().arrayBuffer();
                copy = new Response(body, {
                  status: response.status,
                  statusText: response.statusText,
                  headers: response.headers,
                });
              } else {
                copy = response.clone();
              }
              const cache = await caches.open(CACHE_NAME);
              await cache.put(request, copy);
            } catch {
              // Ignore cache write failures (for example private browsing quotas).
            }
          }
          return response;
        })
        .catch(async () => {
          const cached = await cachedNavigation(url);
          if (cached) return cached;
          return new Response(OFFLINE_HTML, {
            status: 503,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          });
        }),
    );
    return;
  }

  if (!isCacheableAsset(url)) return;

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response && response.ok) {
          const copy = response.clone();
          caches
            .open(CACHE_NAME)
            .then((cache) => cache.put(request, copy))
            .catch(() => undefined);
        }
        return response;
      });
    }),
  );
});
