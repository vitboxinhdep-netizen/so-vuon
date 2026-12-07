/* Lưu sẵn các tệp của ứng dụng để mở được khi không có sóng. Đổi PHIEN_BAN mỗi lần cập nhật. */
const PHIEN_BAN = 'so-vuon-1.0.0';
const TEP = ['./', 'index.html', 'style.css', 'app.js', 'seed.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'huong-dan.html'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(PHIEN_BAN).then((c) => c.addAll(TEP)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== PHIEN_BAN).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // Google Sheets đi thẳng ra mạng
  // Có mạng: lấy bản mới và cập nhật bộ nhớ; mất mạng: dùng bản đã lưu
  e.respondWith(
    fetch(e.request).then((r) => {
      if (r.ok) { const sao = r.clone(); caches.open(PHIEN_BAN).then((c) => c.put(e.request, sao)); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html')))
  );
});
