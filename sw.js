// 离线也能打开。改了网站内容后不用动这里：联网时总会先取最新的
const V = 'techo-1';
const SHELL = ['./', './css/app.css', './js/app.js', './js/config.js', './js/store.js', './js/pdf.js', './js/planner.js', './js/templates.js', './js/export.js', './js/ink.js', './vendor/pdfjs/pdf.min.mjs', './vendor/pdfjs/pdf.worker.min.mjs', './icon-192.png', './manifest.webmanifest'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('techo-') && k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const save = r => { if (r.ok) { const c = r.clone(); caches.open(V).then(x => x.put(e.request, c)); } return r; };
  const cached = () => caches.match(e.request, { ignoreSearch: true });
  if (u.pathname.includes('/vendor/')) e.respondWith(cached().then(r => r || fetch(e.request).then(save)));
  else e.respondWith(new Promise(done => {
    // 网络慢（3 秒没反应）就先用存好的
    const t = setTimeout(() => cached().then(r => r && done(r)), 3000);
    fetch(e.request).then(save).then(r => { clearTimeout(t); done(r); }, () => cached().then(r => done(r || Response.error())));
  }));
});
