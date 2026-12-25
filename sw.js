// アプリの外枠だけをキャッシュする（取りに行くときはブラウザのキャッシュを使わず毎回新しさを確かめ、電波が無いときだけキャッシュを使う）。データ（GitHub API）は一切キャッシュしない（常に最新・トークンを残さない）。
// 同じ住所（github.io）に別のアプリもあるため、消すのは kabu-ai- で始まるキャッシュだけ。
const CACHE = "kabu-ai-v5.1";
const SHELL = ["./", "index.html", "app.js", "style.css", "manifest.webmanifest", "icon-180.png", "icon-192.png"];
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("kabu-ai-") && k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || e.request.method !== "GET") return;
  e.respondWith(fetch(e.request, {cache: "no-cache"}).then(r => { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); return r; })
    .catch(() => caches.match(e.request)));
});
// GitHub Actions から届いた通知を出す（src/push.py）。押したら、その画面を開く
self.addEventListener("push", e => {
  let d = {};
  try { d = e.data.json(); } catch {}
  e.waitUntil(self.registration.showNotification(d.title || "株AI", {body: d.body || "", icon: "icon-192.png", silent: !!d.quiet, data: {url: d.url}}));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = /^#[\w/-]+$/.test(e.notification.data?.url || "") ? e.notification.data.url : "#orders";
  e.waitUntil((async () => {
    const open = (await self.clients.matchAll({type: "window", includeUncontrolled: true})).find(c => c.url.startsWith(self.registration.scope));
    if (!open) return self.clients.openWindow(self.registration.scope + url);
    await open.focus().catch(() => {});
    open.postMessage({go: url});
  })());
});
