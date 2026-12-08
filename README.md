# Dompet Offline

Aplikasi pencatat keuangan pribadi yang berjalan 100% di perangkat (PWA).
Semua data (transaksi, akun, foto bukti) tersimpan di IndexedDB browser, tidak dikirim ke server mana pun.

## Fitur
- Scan bukti transfer / pembayaran (screenshot m-banking atau e-wallet) → nominal, biaya admin, tanggal, jam,
  bank/wallet, penerima/pengirim, catatan dan no. referensi terisi otomatis (OCR Tesseract, bahasa Indonesia + Inggris).
- Bisa pilih gambar, seret-lepas, atau tempel (Ctrl+V) screenshot.
- Gambar gelap (tema dark e-wallet) otomatis dibalik warnanya supaya terbaca.
- Deteksi transaksi ganda (no. referensi sama).
- Banyak akun (Tunai, BCA, Mandiri, BRI, BNI, BSI, GoPay, OVO, DANA, ShopeePay, + akun sendiri) dengan saldo awal.
- Kategori otomatis dari nama merchant (makan, transport, belanja, tagihan, dll).
- Laporan bulanan per kategori dan per akun.
- Cadangan & pulihkan (.json), ekspor CSV untuk Excel.

## Cara pakai offline
Service worker butuh HTTPS atau localhost, jadi:

**Di laptop**
```
cd dompet-offline
npx serve .          # atau: python3 -m http.server 8080
```
Buka http://localhost:3000 (atau :8080).

**Di HP (disarankan)**
1. Upload folder ini ke hosting statis HTTPS mana saja (Netlify Drop, GitHub Pages, Vercel, atau server sendiri).
2. Buka sekali di Chrome HP → menu ⋮ → "Tambahkan ke Layar utama".
3. Setelah terbuka sekali (semua file ±18 MB ter-cache), aplikasi bisa dipakai tanpa internet.

Data tetap hanya ada di HP itu. Gunakan menu Pengaturan → Unduh cadangan secara berkala.

## Struktur
- `index.html` – tampilan
- `app.js` – logika aplikasi & penyimpanan
- `parser.js` – pembaca teks bukti transfer (bisa diuji di Node: `require('./parser.js').parseReceipt(teks)`)
- `sw.js` – cache offline
- `vendor/` – Tesseract.js 5.1.1 (OCR WebAssembly)
- `lang/` – data bahasa ind + eng

Menambah pola bank/wallet baru: edit array `SOURCES` dan `CATS` di `parser.js`, lalu naikkan `CACHE` di `sw.js`.
