// Keeps a copy of the app on the phone so it opens without internet.
// Your songs are not stored here. They live in IndexedDB (see app.js).
const CACHE = "my-432-player-v1";
const FILES = ["./", "index.html", "style.css", "app.js", "transfer.js", "peerjs.min.js", "manifest.json", "icon-192.png", "icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// Online: get the newest version and save it. Offline: use the saved copy.
self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || !request.url.startsWith(self.registration.scope)) return;

  event.respondWith(
    fetch(request.url, { cache: "no-cache" })
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          event.waitUntil(caches.open(CACHE).then((cache) => cache.put(request.url, copy)));
        }
        return response;
      })
      .catch(async () => (await caches.match(request.url)) || Response.error())
  );
});
