// v4: only successful responses are cached, and /login is precached as the
// offline shell. Bump the version whenever the caching rules change so old
// caches (which may hold a cached error response) are dropped on activate.
const CACHE = "tidsrapport-v4";

self.addEventListener("install", (event) => {
  // Offline shell: pages are network-first and never cached (they carry
  // personal data), so without this the offline fallback had nothing to
  // serve. /login is public and contains no user data.
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.add("/login"))
      .catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
      )
  );
  self.clients.claim();
});

function cacheFirst(request) {
  return caches.match(request).then(
    (cached) =>
      cached ||
      fetch(request).then((res) => {
        // Never cache an error response: a transient 404/500 would otherwise
        // be served from cache until the next CACHE version bump.
        if (res.ok) {
          const clone = res.clone();
          caches.open(CACHE).then((cache) => cache.put(request, clone));
        }
        return res;
      })
  );
}

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);

  // Låt alltid API-anrop gå direkt till nätverket
  if (url.pathname.startsWith("/api/")) {
    return;
  }

  // Next.js statiska filer: cache-first (content-hashade)
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(event.request));
    return;
  }

  // SVG/ikoner: cache-first
  if (
    url.pathname.endsWith(".svg") ||
    url.pathname.endsWith(".png") ||
    url.pathname.endsWith(".ico")
  ) {
    event.respondWith(cacheFirst(event.request));
    return;
  }

  // Sidor: network-first, fall tillbaka på den cachade inloggningssidan offline
  event.respondWith(
    fetch(event.request).catch(
      async () => (await caches.match(event.request)) || caches.match("/login")
    )
  );
});
