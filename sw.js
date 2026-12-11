// アプリの外枠だけをキャッシュする（取りに行くときはブラウザのキャッシュを使わず毎回新しさを確かめ、電波が無いときだけキャッシュを使う）。データ（GitHub API）は一切キャッシュしない（常に最新・トークンを残さない）。
const CACHE = "kabu-ai-v4.4";
const SHELL = ["./", "index.html", "app.js", "style.css", "manifest.webmanifest", "icon-180.png"];
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || e.request.method !== "GET") return;
  e.respondWith(fetch(e.request, {cache: "no-cache"}).then(r => { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); return r; })
    .catch(() => caches.match(e.request)));
});
