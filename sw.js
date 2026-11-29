/* HuntPal service worker
   Network-first: always tries to get the newest files, so updates from GitHub
   show up right away. If there is no signal, it falls back to the last copy
   saved on the device (season data, WMUs and the app itself).
   Map tiles and Ontario's land layers come from other sites and need a connection. */
const CACHE = "huntpal-v1";
const APP_SHELL = [
  "/",
  "/index.html",
  "/app.js",
  "/styles.css",
  "/manifest.json",
  "/deer_seasons.json",
  "/moose_seasons.json",
  "/bear_seasons.json",
  "/wolf_coyote_seasons.json",
  "/small_game_seasons.json",
  "/icon-192.png",
  "/icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  // Only handle this site's own files; leave map tiles, Ontario's servers etc. alone.
  if (req.method !== "GET" || url.origin !== self.location.origin || req.headers.has("range")) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match("/index.html"))
      )
  );
});
