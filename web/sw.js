// Caches the app so it opens offline once installed.
const CACHE = "myndset-v3";
const FILES = ["./", "index.html", "app.js", "thinkgear.js", "star.js", "manifest.webmanifest", "icon.svg"];
self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))));
self.addEventListener("activate", (e) => e.waitUntil(
  caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))));
self.addEventListener("fetch", (e) => e.respondWith(
  fetch(e.request).catch(() => caches.match(e.request))));
