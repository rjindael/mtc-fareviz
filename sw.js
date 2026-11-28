/* Service worker: network first, cache as fallback (offline and flaky connections).
 * Fresh files are always used when the network is available. */
const CACHE = "mtc-fareviz-dev"; // replaced with a content hash when deployed
const FILES = [
  "./", "index.html", "style.css", "app.js", "planner.js", "layout.js", "data.js", "map.js", "transit.js", "overlay.js",
  "assets/mtc-logo.svg", "assets/bart-logo.svg", "assets/favicon.svg", "assets/caltrain-logo.svg", "assets/capitol-corridor-icon.png",
  "assets/smart-logo.svg", "assets/vta-logo.svg", "assets/golden-gate-logo.png", "assets/muni-logo.svg",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  if (url.origin !== location.origin && !/fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok || res.type === "opaque") { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: url.origin === location.origin }))
  );
});
