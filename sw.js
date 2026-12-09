// Keeps the app itself on the phone so it opens without internet. Books and photos are not here: they are in
// the phone's database (db.js). Change VERSION whenever any app file changes, so phones pick up the new files.
const VERSION = "refpad-1.0.0";
const FILES = ["./", "index.html", "app.css", "app.js", "zip.js", "db.js", "manifest.webmanifest",
               "icon-180.png", "icon-192.png", "icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  e.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req)));
});
