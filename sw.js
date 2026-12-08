// Service worker: precache app shell + mesin OCR + model bahasa (cache-first, berversi).
// TIDAK meng-cache request lintas origin (Supabase API, Auth, Storage, Realtime):
// data privat dikelola lewat IndexedDB + sync engine, bukan Cache Storage.
const CACHE = 'pf-shell-v22';
const SHELL = './';
const FILES = [
  SHELL, 'manifest.json', 'icon.svg',
  'assets/icons/icon-192.png', 'assets/icons/icon-512.png', 'assets/icons/maskable-512.png', 'assets/icons/apple-touch-icon.png', 'assets/icons/favicon-32.png',
  'assets/css/app.css',
  'assets/js/app.js', 'assets/js/auth.js', 'assets/js/charts.js', 'assets/js/config.js', 'assets/js/db.js', 'assets/js/finance.js',
  'assets/js/legacy.js', 'assets/js/parser.js', 'assets/js/repo.js', 'assets/js/scanner.js', 'assets/js/sync.js', 'assets/js/utils.js',
  'vendor/supabase.js', 'vendor/tesseract.min.js', 'vendor/worker.min.js',
  'vendor/tesseract-core-simd-lstm.wasm.js', 'vendor/tesseract-core-lstm.wasm.js',
  'lang/ind.traineddata.gz', 'lang/eng.traineddata.gz',
];

// Beberapa static server me-redirect (mis. "serve": /index.html -> /index). Respons hasil redirect
// tidak boleh dipakai untuk navigasi, jadi simpan salinan "bersih" tanpa status redirect.
async function clean(res) {
  if (!res.redirected) return res;
  return new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers: res.headers });
}

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.all(FILES.map(async f => {
      const res = await fetch(new Request(f, { cache: 'reload' }));
      if (!res.ok) throw new Error(`Gagal cache ${f}: ${res.status}`);
      await c.put(f, await clean(res));
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Supabase & pihak ketiga: network-only

  // Navigasi (termasuk ?query / #hash dari link verifikasi email): app shell dari cache, jaringan sebagai cadangan.
  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      const cached = await caches.match(SHELL);
      if (cached) return cached;
      return clean(await fetch(req));
    })());
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(r => r || fetch(req)));
});
