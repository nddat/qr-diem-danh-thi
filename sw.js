// Service worker: cache giao diện app (dữ liệu sinh viên luôn lấy từ máy chủ, không cache)
const CACHE = 'diem-danh-thi-v2.2.0';
const ASSETS = ['./', 'index.html', 'admin.html', 'style.css', 'common.js', 'scan.js', 'admin.js', 'excel.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'lib/html5-qrcode.min.js', 'lib/qrcode.js', 'lib/xlsx.full.min.js', 'lib/jszip.min.js'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  // Mạng trước, lỗi mạng mới dùng cache → luôn nhận bản mới nhất khi có mạng
  e.respondWith(fetch(e.request).then(res => { if (res.ok) { const cp = res.clone(); caches.open(CACHE).then(c => c.put(e.request, cp)); } return res; })
    .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
});
