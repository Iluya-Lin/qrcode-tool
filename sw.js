// QR Code 工具：離線快取。
// 程式和網頁：每次先上網確認最新版（沒變只會回傳很小的 304），沒網路才用快取。
// 字型和圖示：檔案大又很少變，先用快取，背景再更新。
const CACHE = 'qr-tool-v10';
const CORE = ['./', './index.html', './app.js', './manifest.webmanifest', './icon-192.png', './icon-512.png', './apple-touch-icon.png',
  './qrcode.js', './jsQR.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(CORE.map(u => c.add(new Request(u, {cache: 'reload'})).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
const isStatic = url => /\.(woff2|png|jpg|svg)$/i.test(url.pathname);
self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  const key = req.mode === 'navigate' ? './' : req;
  if (!isStatic(url)){
    e.respondWith(fetch(req.mode === 'navigate' ? new Request(url.href, {cache: 'no-cache'}) : new Request(req, {cache: 'no-cache'})).then(res => {
      if (res && res.ok){ const copy = res.clone(); caches.open(CACHE).then(c => c.put(key, copy)) }
      return res;
    }).catch(() => caches.match(key, {ignoreSearch: true})));
    return;
  }
  e.respondWith(caches.match(req).then(hit => {
    const net = fetch(req).then(res => {
      if (res && res.ok){ const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)) }
      return res;
    }).catch(() => hit);
    return hit || net;
  }));
});
