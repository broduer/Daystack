/* Daystack service worker: offline app shell for the web/PWA build. */
const CACHE_NAME = "daystack-shell-v15";
const SHARE_CACHE = "daystack-share-v1";
const SHARE_META_KEY = "/__daystack-share-meta__";
const SHARE_IMAGE_KEY = "/__daystack-share-image__";
const MAX_SHARE_IMAGE_BYTES = 6 * 1024 * 1024;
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
  "/search",
  "/search/",
  "/settings",
  "/settings/",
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
  const isHtml = /text\/html/i.test(type) || pathname === "/" || /^\/(?:dump|pantry|vault|week|search|settings)\/?$/.test(pathname);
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
      .then((keys) =>
        Promise.all(
          keys
            // Keep an unread share waiting in its own cache when a new worker activates.
            .filter((key) => key !== CACHE_NAME && key !== SHARE_CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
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

async function handleShareTarget(request) {
  const meta = { title: "", text: "", url: "", imageName: "", hasImage: false, error: null };
  let imageBlob = null;
  try {
    const form = await request.formData();
    meta.title = typeof form.get("title") === "string" ? form.get("title") : "";
    meta.text = typeof form.get("text") === "string" ? form.get("text") : "";
    meta.url = typeof form.get("url") === "string" ? form.get("url") : "";
    const file = form.get("image");
    if (file && typeof file !== "string" && typeof file.size === "number" && file.size > 0) {
      if (!file.type || !file.type.startsWith("image/")) {
        meta.error = "Share a PNG, JPG, WebP, GIF, or HEIC photo.";
      } else if (file.size > MAX_SHARE_IMAGE_BYTES) {
        meta.error = "That photo is over 6 MB. Use a smaller photo or paste it in Dump.";
      } else {
        imageBlob = file;
        meta.imageName = typeof file.name === "string" && file.name ? file.name : "Shared image";
        meta.hasImage = true;
      }
    }
  } catch {
    meta.error = "Could not read the shared item. Try pasting it in Dump instead.";
  }
  let stored = false;
  try {
    const cache = await caches.open(SHARE_CACHE);
    await cache.delete(SHARE_META_KEY);
    await cache.delete(SHARE_IMAGE_KEY);
    if (imageBlob) {
      await cache.put(
        SHARE_IMAGE_KEY,
        new Response(imageBlob, { headers: { "Content-Type": imageBlob.type || "image/png" } }),
      );
    }
    await cache.put(
      SHARE_META_KEY,
      new Response(JSON.stringify(meta), { headers: { "Content-Type": "application/json" } }),
    );
    stored = true;
  } catch {
    // If storage is unavailable, send the user to Dump with a clear read error.
  }
  const destination = stored ? "/dump?shared=1" : "/dump?shareError=read";
  return Response.redirect(new URL(destination, self.location.origin).href, 303);
}

self.addEventListener("notificationclick", (event) => {
  const data = event.notification.data || {};
  if (!data || data.type !== "daystack-due-reminder") return;
  event.notification.close();
  const itemId = typeof data.itemId === "string" ? data.itemId : "";
  const targetUrl = typeof data.url === "string" && /^\/(?![/\\])/.test(data.url) ? data.url : "/";
  const rawAction = typeof event.action === "string" ? event.action : "";
  const knownAction =
    rawAction === "done" ||
    rawAction === "snooze-15" ||
    rawAction === "snooze-60" ||
    rawAction === "snooze-tomorrow";
  const action = itemId && knownAction ? rawAction : "";
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const matching = windows.filter((client) => {
        try {
          return new URL(client.url).origin === self.location.origin;
        } catch {
          return false;
        }
      });
      if (matching.length > 0) {
        const client = matching.find((entry) => entry.focused) ?? matching[0];
        try {
          await client.focus();
        } catch {
          // The window may already be closing; the message below is best-effort.
        }
        if ("postMessage" in client) {
          if (action) {
            client.postMessage({ type: "daystack:due-reminder-action", action, itemId });
          } else {
            client.postMessage({ type: "daystack:open-card", itemId });
          }
        }
        return;
      }
      if (action) {
        const actionUrl = new URL("/", self.location.origin);
        actionUrl.searchParams.set("reminderAction", action);
        actionUrl.searchParams.set("reminderItem", itemId);
        await self.clients.openWindow(actionUrl.href);
        return;
      }
      await self.clients.openWindow(targetUrl);
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname === "/share-target") {
    if (request.method === "POST") {
      event.respondWith(handleShareTarget(request));
    } else {
      event.respondWith(Response.redirect(new URL("/dump", self.location.origin).href, 303));
    }
    return;
  }

  if (request.method !== "GET") return;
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
              // Without the query: it can hold a shared note, and offline screens do not need it.
              await cache.put(url.pathname, copy);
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
