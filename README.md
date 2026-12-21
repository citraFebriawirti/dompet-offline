# Rangkiang --- Static Web Application

> **Simpan Kini, Sejahtera Nanti.** Rangkiang (lumbung padi Minangkabau) — simbol penyimpanan, ketahanan, dan kecukupan.
> (Sebelumnya bernama kerja "Personal Finance".)

> Aplikasi pengelolaan keuangan pribadi untuk pengguna umum. Dibangun
> menggunakan **HTML, CSS, dan Vanilla JavaScript**, menggunakan
> **Supabase** sebagai managed backend, mendukung **full offline mode**,
> sinkronisasi data, dan pemindaian bukti transaksi dengan pendekatan
> **OCR + AI**. Frontend di-deploy sebagai static site melalui
> **Vercel** atau **Netlify**.

------------------------------------------------------------------------

## 1. Product Overview

Personal Finance adalah aplikasi untuk membantu setiap pengguna
mencatat, mengelola, dan memahami keuangan pribadinya.

Aplikasi ini: - Bukan sistem keuangan rumah tangga bersama. - Bukan
aplikasi akuntansi operasional bisnis. - Menggunakan model akun pribadi:
setiap pengguna hanya dapat mengakses data miliknya. - Berjalan sebagai
website statis dan dapat di-install sebagai PWA. - Tetap menyediakan
fitur inti ketika perangkat offline. - Menyinkronkan perubahan ke
Supabase ketika koneksi tersedia kembali.

### 1.1 Keputusan teknologi

  -----------------------------------------------------------------------
  Area                                Teknologi / keputusan
  ----------------------------------- -----------------------------------
  Frontend                            HTML5, CSS3, Vanilla JavaScript

  UI architecture                     Multi-page atau modular static web
                                      app

  Hosting                             Vercel atau Netlify

  Database                            Supabase PostgreSQL

  Authentication                      Supabase Auth

  Authorization                       PostgreSQL Row Level Security (RLS)

  Realtime                            Supabase Realtime

  File storage                        Supabase Storage dengan private
                                      bucket

  Local database                      IndexedDB

  Offline app shell                   Service Worker + Cache Storage

  Local OCR                           Tesseract.js dengan model yang
                                      telah di-cache

  Cloud AI                            Supabase Edge Functions sebagai
                                      managed serverless function

  Sync                                Custom client-side outbox +
                                      Supabase APIs

  Currency default                    IDR

  Backend server sendiri              Tidak digunakan
  -----------------------------------------------------------------------

**Catatan arsitektur:** Vercel/Netlify meng-host file frontend statis.
Supabase menyediakan layanan backend terkelola. Supabase Edge Functions
dapat digunakan untuk menghubungkan layanan AI secara aman tanpa membuat
atau mengelola server backend sendiri. Secret AI provider tidak boleh
diletakkan di JavaScript frontend.

### 1.2 Prinsip produk

1.  **Private by default:** data finansial setiap akun terisolasi.
2.  **Offline-first:** transaksi dan data penting dapat dibuat/dibaca
    tanpa internet setelah aplikasi dan data terkait tersedia di
    perangkat.
3.  **Local-first interaction:** perubahan ditulis ke IndexedDB terlebih
    dahulu, kemudian disinkronkan.
4.  **Eventual consistency:** perangkat offline akan menyamakan data
    dengan cloud ketika online.
5.  **User-confirmed records:** hasil OCR/AI adalah draft sampai
    pengguna mengonfirmasi.
6.  **Financial correctness:** transfer, saldo, dan laporan tidak boleh
    dihitung ganda.
7.  **No exposed secrets:** anon/publishable key Supabase boleh
    digunakan sesuai panduan Supabase dengan RLS aktif; service-role key
    dan AI secret tidak boleh berada di frontend.

------------------------------------------------------------------------

# 2. Product Scope

## 2.1 MVP modules

-   Authentication: register, login, logout, password recovery.
-   User profile dan preferensi.
-   Dashboard keuangan.
-   Wallet/rekening.
-   Kategori pemasukan dan pengeluaran.
-   Pemasukan, pengeluaran, dan transfer.
-   Anggaran.
-   Laporan keuangan.
-   Scan bukti transaksi.
-   Offline transaction management.
-   Automatic/manual synchronization.
-   Real-time updates saat online.
-   Pengaturan perangkat dan data.

## 2.2 Future enhancements

-   Transaksi berulang.
-   Target tabungan.
-   Multi-currency.
-   Export PDF/CSV/XLSX.
-   Impor mutasi rekening.
-   Smart spending insights.
-   Item-level receipt extraction.
-   Backup/export mandiri.
-   Paket berlangganan bila aplikasi dikomersialkan.

Future features tidak boleh menghambat stabilitas MVP.

------------------------------------------------------------------------

# 3. Business Flow

## 3.1 Aktor

  -----------------------------------------------------------------------
  Aktor                   Fungsi                  Batas akses
  ----------------------- ----------------------- -----------------------
  Guest                   Membuka website dan     Tidak dapat melihat
                          mendaftar               data privat

  User                    Mengelola keuangan      Hanya data miliknya
                          pribadi                 

  Supabase Auth           Mengelola identitas dan Menyediakan identitas
                          sesi                    terverifikasi

  Supabase Database       Menyimpan data cloud    RLS membatasi akses per
                                                  user

  Edge Function           Menjalankan integrasi   Hanya menerima request
                          AI yang memerlukan      terautentikasi dan
                          secret                  tervalidasi

  Browser/PWA             Menyimpan cache dan     Data lokal hanya untuk
                          data kerja lokal        perangkat pengguna
  -----------------------------------------------------------------------

Tidak ada role admin yang otomatis boleh membaca detail transaksi
pribadi. Jika kelak ada admin operasional, aksesnya harus dibatasi pada
metadata operasional yang memang diperlukan.

## 3.2 Business flow utama

``` mermaid
flowchart TD
    A[User membuka website] --> B{Sudah punya akun?}
    B -->|Belum| C[Register]
    B -->|Sudah| D[Login]
    C --> E[Supabase Auth]
    D --> E
    E --> F[Load profil dan data akun]
    F --> G[Dashboard pribadi]

    G --> H[Wallet & rekening]
    G --> I[Income]
    G --> J[Expense]
    G --> K[Transfer]
    G --> L[Scan bukti transaksi]
    G --> M[Budget]
    G --> N[Reports]

    H --> O[Local IndexedDB]
    I --> O
    J --> O
    K --> O
    L --> P[OCR / AI draft]
    P --> Q[User review & confirm]
    Q --> O
    M --> O

    O --> R{Internet tersedia?}
    R -->|Tidak| S[Data tetap tersedia lokal]
    S --> T[Outbox menunggu sinkronisasi]
    T --> R
    R -->|Ya| U[Sync ke Supabase]
    U --> V[Cloud database]
    V --> W[Realtime update perangkat lain]
    V --> N
```

## 3.3 Register, login, dan onboarding

1.  Pengguna membuka website.
2.  Pengguna memilih Register atau Login.
3.  Supabase Auth memproses autentikasi.
4.  Setelah autentikasi berhasil, aplikasi mengambil profil pengguna.
5.  Pengguna menyelesaikan onboarding: mata uang, timezone, preferensi,
    dan dompet pertama.
6.  Aplikasi mengambil data cloud yang diizinkan.
7.  Data yang dibutuhkan disimpan ke IndexedDB.
8.  Dashboard ditampilkan.

Aturan: - Register, login pertama, verifikasi email, dan reset password
memerlukan internet. - Sesi offline hanya boleh digunakan sesuai masa
berlaku dan kebijakan sesi lokal. - Logout harus mengunci/menghapus data
lokal sensitif sesuai pilihan keamanan. - User ID berasal dari sesi
Supabase Auth, bukan nilai `user_id` yang dikirim bebas dari form. -
Setiap tabel privat memakai RLS.

## 3.4 Wallet dan saldo awal

1.  User membuat wallet.
2.  User menentukan nama, jenis, mata uang, dan saldo awal.
3.  Aplikasi menyimpan perubahan lokal.
4.  Jika online, perubahan dikirim ke Supabase.
5.  Dashboard menghitung saldo dari catatan keuangan yang valid.

Jenis wallet: - Cash. - Bank account. - E-wallet. - Savings. - Other.

Saldo awal adalah nilai pembuka, bukan income pada periode berjalan.
Wallet yang telah memiliki aktivitas tidak boleh dihapus tanpa aturan
rekonsiliasi.

## 3.5 Income dan expense

1.  User memilih jenis transaksi.
2.  User memilih wallet.
3.  User mengisi nominal, tanggal, kategori, dan deskripsi.
4.  Client memvalidasi input.
5.  Transaksi disimpan ke IndexedDB terlebih dahulu.
6.  UI langsung memperlihatkan transaksi dengan status lokal/pending.
7.  Sync engine mengirim operasi ke Supabase ketika online.
8.  Setelah server mengakui operasi, status menjadi synced.
9.  Ringkasan, saldo, dan laporan diperbarui.

Aturan: - Nominal harus lebih besar dari nol. - Gunakan integer minor
units untuk mata uang tanpa pecahan seperti IDR, atau format
decimal/string yang konsisten; jangan gunakan floating point untuk
perhitungan uang. - Income menambah saldo. - Expense mengurangi saldo. -
Edit/delete harus memperhitungkan dampak terhadap saldo dan anggaran. -
Perubahan penting harus dapat ditelusuri.

## 3.6 Transfer antar-wallet

1.  User memilih wallet sumber dan tujuan.
2.  User memasukkan nominal dan tanggal.
3.  Aplikasi memvalidasi kepemilikan kedua wallet.
4.  Sistem menyimpan transfer sebagai satu operasi bisnis yang
    terhubung.
5.  Saldo sumber berkurang dan tujuan bertambah.
6.  Laporan tidak menghitung transfer sebagai income atau expense.

Aturan: - Wallet sumber dan tujuan tidak boleh sama. - Transfer tidak
boleh membuat total kekayaan bertambah/berkurang untuk mata uang yang
sama. - Transfer harus diproses secara atomik di cloud. - Operasi
transfer offline harus disimpan sebagai satu unit outbox agar tidak
hanya satu sisi yang tersinkronisasi. - Untuk lintas mata uang, simpan
nilai, mata uang sumber/tujuan, kurs, dan nilai hasil secara eksplisit;
fitur ini dapat ditunda dari MVP.

## 3.7 Scan bukti transaksi --- Hybrid OCR + AI

Jenis dokumen: - Struk belanja. - Bukti transfer. - Bukti pembayaran
e-wallet. - Invoice/nota. - Bukti pembayaran lainnya.

Alur: 1. User membuka Scan. 2. User mengambil foto atau memilih gambar.
3. Aplikasi memvalidasi format dan ukuran. 4. Gambar disimpan ke
IndexedDB agar tidak hilang ketika offline. 5. Jika offline,
Tesseract.js menjalankan OCR lokal apabila library dan language model
tersedia di cache. 6. Hasil lokal disimpan sebagai draft dan diberi
status `pending_cloud_processing` bila perlu AI. 7. Jika online, gambar
diunggah ke private Supabase Storage. 8. Aplikasi memanggil Supabase
Edge Function untuk integrasi AI. 9. OCR/AI mengekstrak jenis dokumen,
merchant, tanggal, nominal, pajak, item, metode pembayaran, dan kategori
yang disarankan. 10. Hasil ditampilkan sebagai draft. 11. User memeriksa
dan mengoreksi. 12. User memilih wallet dan mengonfirmasi jenis
transaksi. 13. Hanya setelah user menekan Confirm & Save, transaksi
final dibuat. 14. Bukti dihubungkan ke transaksi.

Aturan: - OCR/AI tidak boleh langsung membuat transaksi final. - Field
yang tidak terbaca harus kosong/tidak diketahui, bukan ditebak. -
Confidence hanya ditampilkan bila benar-benar disediakan
engine/provider. - Tampilkan peringatan kemungkinan duplikat berdasarkan
hash file, merchant, tanggal, nominal, dan nomor referensi. - Jangan
menganggap semua dokumen sebagai struk belanja. - Local OCR dapat
berjalan offline jika aset/model sudah di-cache. - AI cloud memerlukan
internet. - Bukti transaksi disimpan privat.

## 3.8 Budget dan laporan

Budget: 1. User membuat budget berdasarkan periode. 2. User menetapkan
total atau batas per kategori. 3. Sistem menghitung expense yang
memenuhi periode/kategori. 4. UI menunjukkan terpakai, sisa, dan status.
5. Notifikasi diberikan pada ambang yang ditentukan.

Laporan: - Harian, mingguan, bulanan, tahunan. - Income vs expense. -
Expense per kategori. - Saldo per wallet. - Riwayat transfer. -
Perbandingan periode.

Saat offline, laporan boleh dihitung dari data lokal yang tersedia dan
harus menampilkan indikator bahwa data mungkin belum mencakup perubahan
cloud terbaru.

------------------------------------------------------------------------

# 4. Technical Architecture

## 4.1 Arsitektur keseluruhan

``` mermaid
flowchart TB
    subgraph HOST["STATIC HOSTING"]
        HOSTING[Vercel or Netlify]
        FILES[HTML / CSS / JS / Assets]
        HOSTING --> FILES
    end

    subgraph BROWSER["BROWSER — PWA"]
        UI[Vanilla JS UI]
        SW[Service Worker]
        CACHE[(Cache Storage)]
        IDB[(IndexedDB)]
        OUTBOX[Sync Outbox]
        OCR[Tesseract.js Local OCR]
        UI <--> IDB
        SW <--> CACHE
        UI --> OCR
        OCR --> IDB
        UI --> OUTBOX
        OUTBOX --> IDB
    end

    subgraph SUPABASE["MANAGED SUPABASE SERVICES"]
        AUTH[Supabase Auth]
        DB[(PostgreSQL)]
        RLS[Row Level Security]
        STORAGE[Private Storage]
        REALTIME[Supabase Realtime]
        EDGE[Supabase Edge Functions]
        DB --- RLS
        AUTH --> RLS
        EDGE --> DB
        EDGE --> STORAGE
    end

    FILES --> UI
    OUTBOX -->|Online push/pull| AUTH
    OUTBOX --> DB
    DB -->|Authorized realtime changes| REALTIME
    REALTIME --> UI
    UI --> STORAGE
    UI --> EDGE
```

## 4.2 Komponen dan tanggung jawab

  -----------------------------------------------------------------------
  Komponen                            Tanggung jawab
  ----------------------------------- -----------------------------------
  HTML                                Struktur halaman

  CSS                                 Styling, responsive layout,
                                      accessibility

  Vanilla JavaScript                  UI state, validasi, business logic
                                      client

  Supabase JS SDK                     Auth, database, storage, realtime

  Service Worker                      Cache app shell, aset, dan strategi
                                      request

  Cache Storage                       Menyimpan file statis untuk membuka
                                      aplikasi

  IndexedDB                           Data transaksi lokal, wallet,
                                      kategori, draft scan, outbox

  Sync Engine                         Push/pull, retry, deduplication,
                                      conflict handling

  Tesseract.js                        OCR lokal

  Supabase Auth                       Identitas dan sesi

  Supabase PostgreSQL                 Database cloud utama

  Supabase RLS                        Isolasi data per pengguna

  Supabase Storage                    Bukti transaksi privat

  Supabase Realtime                   Update antar-perangkat ketika
                                      online

  Supabase Edge Functions             Integrasi AI yang membutuhkan
                                      secret

  Vercel/Netlify                      Static hosting, HTTPS, custom
                                      domain
  -----------------------------------------------------------------------

## 4.3 Batasan "tanpa backend server sendiri"

Aplikasi tidak mengelola server Laravel/Node/PHP sendiri. Operasi data
standar memakai Supabase SDK langsung dari browser dengan RLS.

Supabase Edge Functions adalah fungsi serverless terkelola, bukan server
backend yang harus dioperasikan sendiri. Fungsi ini dipakai hanya untuk
kebutuhan yang tidak aman dilakukan di browser, seperti: - Memanggil AI
provider dengan secret API key. - Memvalidasi dan menormalkan hasil
AI. - Operasi sensitif yang perlu dijalankan di lingkungan tepercaya.

Jangan pernah menaruh `service_role` key, database password, atau AI
provider secret di file frontend, repository, atau environment variable
yang diekspos ke browser.

## 4.4 Struktur request

``` text
Browser
  ├── Supabase Auth
  │     └── Sign in / sign out / session
  ├── Supabase Database
  │     └── CRUD dengan RLS
  ├── Supabase Storage
  │     └── Upload / download private receipt
  ├── Supabase Realtime
  │     └── Listen perubahan yang diizinkan
  └── Supabase Edge Function
        └── AI processing menggunakan secret di serverless environment
```

------------------------------------------------------------------------

# 5. Full Offline Architecture

## 5.1 Apa arti full offline pada aplikasi ini?

Setelah website pertama kali dibuka secara online, service worker telah
terpasang, aset aplikasi dan model OCR yang dibutuhkan sudah tersimpan,
serta user pernah login dan melakukan initial sync, pengguna dapat: -
Membuka app shell tanpa internet. - Melihat data yang telah tersimpan di
perangkat. - Membuat pemasukan, pengeluaran, dan transfer. -
Mengubah/menghapus data lokal. - Membuat draft scan dan menjalankan OCR
lokal jika model tersedia. - Melihat dashboard/laporan dari data
lokal. - Menaruh operasi ke antrean sinkronisasi.

Ketika offline: - Login baru dan verifikasi akun tidak tersedia. - AI
cloud tidak tersedia. - Perangkat lain tidak menerima update. - Data
cloud terbaru tidak dapat diambil. - Upload bukti ke cloud menunggu
koneksi.

**Full offline bukan berarti seluruh layanan cloud dapat bekerja tanpa
internet.** Artinya alur kerja inti yang sudah diunduh/diinisialisasi
dapat digunakan secara lokal dan disinkronkan kemudian.

## 5.2 Service Worker caching strategy

  -----------------------------------------------------------------------
  Resource                            Strategi
  ----------------------------------- -----------------------------------
  App shell HTML                      Precache / cache-first dengan
                                      versioning

  CSS dan JS versioned                Cache-first

  Icon dan font lokal                 Cache-first

  OCR library                         Cache-first

  OCR language model                  Cache-first setelah pre-download

  Supabase API                        Jangan cache response privat secara
                                      umum

  Auth/session response               Network-only; jangan cache di Cache
                                      Storage

  Receipt/private files               IndexedDB atau private storage
                                      dengan aturan khusus

  Realtime WebSocket                  Tidak tersedia offline
  -----------------------------------------------------------------------

Jangan menggunakan cache-first secara umum untuk endpoint data keuangan
atau autentikasi. Data privat dikelola melalui IndexedDB dan mekanisme
sync yang eksplisit.

## 5.3 IndexedDB stores

  Store              Isi
  ------------------ --------------------------------------------
  `user_profile`     Profil minimum akun aktif
  `wallets`          Wallet lokal
  `categories`       Kategori lokal
  `transactions`     Transaksi lokal
  `transfers`        Transfer lokal
  `budgets`          Budget lokal
  `attachments`      Blob bukti yang belum/atau sedang diunggah
  `scan_drafts`      Hasil OCR/AI draft
  `outbox`           Operasi yang menunggu push
  `sync_meta`        Cursor, versi, waktu sync terakhir
  `reference_data`   Data referensi yang diperlukan UI

Pisahkan data berdasarkan user ID aktif. Saat pergantian akun/logout,
jangan pernah menampilkan data akun sebelumnya. Terapkan kebijakan
clear/lock local data.

## 5.4 Local-first write flow

``` mermaid
flowchart TD
    A[User membuat transaksi] --> B[Client validation]
    B --> C[Generate UUID + operation ID]
    C --> D[IndexedDB transaction]
    D --> E[Update UI immediately]
    E --> F[Add operation to Outbox]
    F --> G{Online?}
    G -->|No| H[Keep pending locally]
    H --> I[Wait for reconnect / manual sync]
    I --> G
    G -->|Yes| J[Push to Supabase]
    J --> K[Auth + RLS + business validation]
    K --> L{Accepted?}
    L -->|No| M[Mark failed/conflict]
    L -->|Yes| N[Save cloud record]
    N --> O[Acknowledge operation]
    O --> P[Mark local record synced]
```

## 5.5 Sinkronisasi push/pull

### Push

1.  Pilih operasi `pending` dari outbox.
2.  Urutkan operasi yang saling bergantung.
3.  Kirim batch ke Supabase.
4.  Pastikan setiap operasi mempunyai UUID/idempotency key.
5.  Server-side operation yang perlu atomik harus menggunakan database
    function/RPC dengan validasi dan transaksi database.
6.  Setelah acknowledgement valid, tandai operasi lokal `synced`.
7.  Jangan hapus outbox sebelum acknowledgement diterima.

### Pull

1.  Ambil cursor sync terakhir.
2.  Ambil data cloud yang berubah sejak cursor tersebut.
3.  RLS membatasi hasil berdasarkan user aktif.
4.  Terapkan perubahan ke IndexedDB dalam satu transaksi lokal.
5.  Perbarui cursor setelah seluruh perubahan berhasil diterapkan.
6.  Refresh UI dari IndexedDB.

### Retry

-   Retry dengan exponential backoff dan jitter.
-   Jangan retry error validasi permanen tanpa perubahan payload.
-   Tampilkan tindakan untuk operasi gagal.
-   Sediakan tombol Sync Now.
-   Jalankan sync ketika app dibuka dan ketika event online terdeteksi.
-   Background Sync dapat dipakai sebagai enhancement jika browser
    mendukung, bukan satu-satunya mekanisme.

## 5.6 Conflict resolution

Jangan menerapkan Last Write Wins secara membabi buta.

  -----------------------------------------------------------------------
  Situasi                             Penanganan
  ----------------------------------- -----------------------------------
  Create dengan operation ID sama     Idempotency; jangan membuat
                                      duplikat

  Update pada record yang belum       Terima perubahan
  berubah di cloud                    

  Update berdasarkan versi lama       Conflict

  Dua perangkat mengubah nominal yang Minta user meninjau
  sama                                

  Delete offline                      Simpan tombstone dan sync kemudian

  Transfer offline                    Sinkronkan sebagai satu operasi
                                      atomik

  Koneksi terputus setelah server     Retry dengan operation ID yang sama
  commit                              
  -----------------------------------------------------------------------

Setiap record yang dapat diedit sebaiknya memiliki `version` atau
`updated_at` server yang tervalidasi. Operasi update mengirim
`base_version`. Untuk operasi finansial, konflik nominal, tipe, wallet,
tanggal, dan kategori harus dapat ditinjau.

------------------------------------------------------------------------

# 6. Real-Time Architecture

Supabase Realtime digunakan hanya saat perangkat online.

Alur: 1. User A menyimpan transaksi ke Supabase. 2. Database mengirim
perubahan yang diizinkan. 3. User A pada perangkat lain menerima event.
4. Client memeriksa bahwa event berkaitan dengan akun aktif. 5. Client
mengambil/menerapkan data melalui alur yang aman. 6. IndexedDB
diperbarui. 7. UI menampilkan perubahan.

Ketentuan: - Subscribe hanya pada channel/tabel yang diperlukan. -
Aktifkan dan uji RLS untuk tabel yang di-subscribe. - Jangan mengirim
detail finansial sensitif dalam broadcast yang tidak diperlukan. - Event
realtime bukan pengganti pull sync. - Jika event terlewat ketika
offline, pull sync akan mengejar perubahan saat online. - Unsubscribe
saat logout atau pergantian akun.

------------------------------------------------------------------------

# 7. Hybrid OCR + AI Technical Flow

## 7.1 Pipeline

``` mermaid
flowchart TD
    A[Camera / File Picker] --> B[Validate image]
    B --> C[Save image Blob to IndexedDB]
    C --> D{Online?}
    D -->|No| E[Run Tesseract.js local OCR]
    E --> F[Save local scan draft]
    F --> G[Pending cloud AI]
    D -->|Yes| H[Upload to private Supabase Storage]
    G -->|Reconnect| H
    H --> I[Call Supabase Edge Function]
    I --> J[AI document extraction]
    J --> K[Normalize and validate]
    K --> L[Duplicate warning]
    L --> M[User review]
    M --> N{Confirmed?}
    N -->|No| O[Edit or discard draft]
    O --> M
    N -->|Yes| P[Create final transaction]
    P --> Q[Update wallet and reports]
```

## 7.2 Field extraction

Field yang dapat diusulkan: - Document type. - Merchant. - Transaction
date/time. - Currency. - Total amount. - Tax. - Items. - Payment
method. - Reference number. - Suggested category. - Confidence score
jika disediakan engine.

Contoh hasil JSON:

``` json
{
  "document_type": "receipt",
  "merchant": "Example Store",
  "transaction_date": "2026-12-08",
  "currency": "IDR",
  "total_amount": "125000",
  "tax_amount": null,
  "payment_method": null,
  "reference_number": null,
  "items": [],
  "suggested_category": "groceries",
  "needs_user_review": true
}
```

Ini hanya contoh struktur data, bukan hasil scan nyata.

## 7.3 Offline scanner behavior

-   Pastikan library Tesseract.js tersedia di cache.
-   Unduh language model yang dibutuhkan ketika online dan sediakan
    status kesiapan OCR.
-   Simpan gambar sebagai Blob di IndexedDB.
-   Simpan hasil OCR sebagai draft.
-   Tampilkan bahwa AI cloud belum diproses.
-   Ketika online, unggah bukti dan lanjutkan AI processing.
-   Pengguna tetap harus mengonfirmasi hasil akhir.

## 7.4 Edge Function security

-   Validasi JWT/session pengguna.
-   Verifikasi kepemilikan objek storage.
-   Batasi ukuran dan tipe file.
-   Simpan AI secret di Supabase Edge Function secrets.
-   Batasi request dan biaya pemrosesan.
-   Validasi output AI dengan schema.
-   Jangan menerima `user_id` dari client sebagai sumber otorisasi.
-   Catat status job tanpa mengekspos secret atau data sensitif ke log.

------------------------------------------------------------------------

# 8. Database Design --- Supabase PostgreSQL

## 8.1 ERD

``` mermaid
erDiagram
    AUTH_USERS ||--|| PROFILES : has
    AUTH_USERS ||--o{ WALLETS : owns
    AUTH_USERS ||--o{ CATEGORIES : owns
    AUTH_USERS ||--o{ TRANSACTIONS : owns
    AUTH_USERS ||--o{ TRANSFERS : owns
    AUTH_USERS ||--o{ BUDGETS : owns
    AUTH_USERS ||--o{ DEVICES : registers
    AUTH_USERS ||--o{ SYNC_OPERATIONS : submits

    WALLETS ||--o{ TRANSACTIONS : contains
    CATEGORIES ||--o{ TRANSACTIONS : classifies
    TRANSACTIONS ||--o{ ATTACHMENTS : has
    ATTACHMENTS ||--o| SCAN_JOBS : processed_by
    BUDGETS ||--o{ BUDGET_ITEMS : contains
    CATEGORIES ||--o{ BUDGET_ITEMS : limits
    TRANSFERS }o--|| WALLETS : source_and_destination
```

## 8.2 Tabel yang disarankan

  -----------------------------------------------------------------------
  Tabel                               Kolom utama
  ----------------------------------- -----------------------------------
  `profiles`                          id (auth user ID), display_name,
                                      currency, timezone

  `wallets`                           id, user_id, name, type, currency,
                                      opening_balance

  `categories`                        id, user_id, name, type, icon,
                                      is_default

  `transactions`                      id, user_id, wallet_id,
                                      category_id, type, amount, date,
                                      version

  `transfers`                         id, user_id, from_wallet_id,
                                      to_wallet_id, amount, date, version

  `attachments`                       id, user_id, transaction_id,
                                      storage_path, mime_type

  `scan_jobs`                         id, user_id, attachment_id, status,
                                      extracted_data

  `budgets`                           id, user_id, name, period_start,
                                      period_end

  `budget_items`                      id, budget_id, category_id,
                                      limit_amount

  `devices`                           id, user_id, device_name,
                                      last_sync_at, revoked_at

  `sync_operations`                   id, user_id, device_id,
                                      operation_id, status

  `audit_logs`                        id, user_id, action, entity_type,
                                      entity_id
  -----------------------------------------------------------------------

Tabel `auth.users` dikelola oleh Supabase Auth. Jangan membuat salinan
tabel password sendiri.

Tabel tambahan dapat dibuat untuk ledger entries, recurring
transactions, notifications, dan export jobs.

## 8.3 Database rules

-   Gunakan UUID untuk ID yang perlu dibuat offline.
-   Gunakan `NUMERIC/DECIMAL` atau integer minor units untuk uang;
    jangan gunakan floating point.
-   Simpan timestamp server dalam UTC.
-   Gunakan foreign key dan index yang sesuai.
-   Setiap tabel milik pengguna harus mempunyai `user_id` dan RLS.
-   Validasi bahwa wallet/category yang direferensikan juga milik user
    yang sama.
-   Gunakan database function/RPC untuk operasi yang harus atomik,
    seperti transfer dan batch sync.
-   Gunakan `version`/optimistic concurrency untuk update.
-   Gunakan tombstone/soft delete untuk sinkronisasi penghapusan.
-   Sediakan rekonsiliasi saldo.

## 8.4 RLS policy principles

Contoh prinsip policy untuk tabel `transactions`:

``` sql
alter table public.transactions enable row level security;

create policy "Users can read their own transactions"
on public.transactions
for select
to authenticated
using (auth.uid() = user_id);

create policy "Users can insert their own transactions"
on public.transactions
for insert
to authenticated
with check (auth.uid() = user_id);

create policy "Users can update their own transactions"
on public.transactions
for update
to authenticated
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

create policy "Users can delete their own transactions"
on public.transactions
for delete
to authenticated
using (auth.uid() = user_id);
```

Policy di atas adalah contoh dasar. Terapkan pola serupa ke seluruh
tabel privat dan tambahkan validasi relasi kepemilikan wallet/category.
Uji RLS dengan dua akun berbeda sebelum production. Jangan menganggap
RLS pada satu tabel otomatis melindungi semua tabel terkait.

## 8.5 Saldo dan transfer

Rumus konseptual:

``` text
Wallet Balance =
Opening Balance
+ Confirmed Income
- Confirmed Expense
+ Transfer In
- Transfer Out
```

Transfer bukan income atau expense. Tentukan apakah saldo dihitung dari
ledger atau disimpan sebagai cached balance. Jika cached balance
digunakan, update harus atomik dan dapat direkonsiliasi.

------------------------------------------------------------------------

# 9. Suggested Static Project Structure

``` text
personal-finance/
│
├── index.html
├── login.html
├── register.html
├── dashboard.html
├── transactions.html
├── wallets.html
├── scan.html
├── budgets.html
├── reports.html
├── settings.html
│
├── assets/
│   ├── css/
│   │   ├── main.css
│   │   ├── components.css
│   │   └── responsive.css
│   │
│   ├── js/
│   │   ├── app.js
│   │   ├── config/
│   │   │   └── supabase-client.js
│   │   ├── auth/
│   │   │   └── auth.js
│   │   ├── db/
│   │   │   └── indexeddb.js
│   │   ├── services/
│   │   │   ├── wallets.js
│   │   │   ├── transactions.js
│   │   │   ├── budgets.js
│   │   │   ├── reports.js
│   │   │   ├── receipts.js
│   │   │   └── sync.js
│   │   ├── modules/
│   │   │   ├── dashboard.js
│   │   │   ├── transaction-form.js
│   │   │   ├── scanner.js
│   │   │   └── charts.js
│   │   └── utils/
│   │       ├── currency.js
│   │       ├── validation.js
│   │       └── uuid.js
│   │
│   └── images/
│
├── vendor/
│   └── tesseract/                 # Jika menggunakan aset lokal
│
├── icons/
│
├── manifest.webmanifest
├── sw.js
├── offline.html
├── package.json
├── vercel.json                    # Jika diperlukan
├── netlify.toml                   # Jika diperlukan
├── .gitignore
└── README.md
```

Struktur ini dapat disesuaikan dengan struktur repository yang sudah
ada. Jangan menghapus file/folder existing tanpa memeriksa kegunaannya.

------------------------------------------------------------------------

# 10. Deployment: Vercel / Netlify

## 10.1 Deployment model

Frontend di-deploy sebagai static files: - HTML. - CSS. - JavaScript. -
Images/icons. - Manifest. - Service Worker.

Supabase tetap menjadi managed backend terpisah.

## 10.2 Environment configuration

Contoh konfigurasi frontend:

``` text
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_ANON_KEY=your-publishable-or-anon-key
```

Jika menggunakan bundler, environment variable yang diekspos ke browser
bukan secret. Nilai Supabase publishable/anon key memang digunakan pada
client dengan RLS yang benar. Jangan pernah mengekspos: - Supabase
service-role key. - Database password. - AI provider secret. - Secret
signing key.

Untuk static site tanpa bundler, konfigurasi publik dapat dimuat melalui
file config yang tidak berisi secret. Jangan menganggap `.env` otomatis
aman jika nilainya dimasukkan ke file JavaScript yang diunduh browser.

## 10.3 Hosting checklist

-   Build command: kosong atau sesuai tool yang digunakan.
-   Output/publish directory: root project atau folder static yang
    dipilih.
-   HTTPS aktif.
-   SPA fallback hanya jika memakai client-side routing; multi-page HTML
    tidak memerlukan fallback universal.
-   Pastikan `sw.js` berada pada scope yang tepat.
-   Jangan cache halaman login/API privat dengan aturan cache publik.
-   Set cache headers yang sesuai untuk aset versioned.
-   Konfigurasi custom domain dan redirect HTTPS.
-   Uji service worker pada domain deployment, bukan hanya localhost.

## 10.4 Vercel

1.  Push repository ke Git provider.
2.  Import project di Vercel.
3.  Pilih framework preset Other/static.
4.  Atur root/output directory sesuai struktur proyek.
5.  Deploy.
6.  Tambahkan domain Supabase Auth redirect URL dan allowed origins.
7.  Uji PWA dan offline mode.

## 10.5 Netlify

1.  Hubungkan repository.
2.  Pilih static site.
3.  Atur publish directory.
4.  Deploy.
5.  Atur environment variables publik yang diperlukan.
6.  Tambahkan domain deployment ke Supabase Auth URL configuration.
7.  Uji PWA dan offline mode.

------------------------------------------------------------------------

# 11. Testing Strategy

## 11.1 Business tests

-   Income menambah saldo satu kali.
-   Expense mengurangi saldo satu kali.
-   Transfer mengurangi sumber dan menambah tujuan.
-   Transfer tidak mengubah total kekayaan untuk mata uang yang sama.
-   Budget tidak menghitung transfer sebagai expense.
-   OCR draft tidak menjadi transaksi sebelum konfirmasi.

## 11.2 Multi-user and security tests

-   User A tidak dapat membaca data User B.
-   User A tidak dapat mengubah wallet User B.
-   User A tidak dapat mengunduh attachment User B.
-   User A tidak dapat membaca scan job User B.
-   User tidak dapat mengubah `user_id` untuk mengambil alih data.
-   Storage bucket private dan policy diuji.
-   Realtime subscription tidak membocorkan data akun lain.
-   Service-role key dan AI secret tidak ditemukan dalam source/frontend
    bundle.

## 11.3 Offline tests

-   Buka aplikasi online untuk pertama kali.
-   Pastikan app shell, CSS, JS, icon, OCR library/model sudah
    ter-cache.
-   Putuskan internet.
-   Reload/reopen aplikasi.
-   Buat income, expense, dan transfer.
-   Tutup dan buka kembali browser.
-   Pastikan data lokal tetap tersedia.
-   Pulihkan internet.
-   Pastikan outbox terkirim satu kali.
-   Simulasikan koneksi terputus setelah server menerima operasi.
-   Pastikan retry tidak membuat duplikasi.
-   Uji pergantian akun dan logout agar data lokal tidak bocor.

## 11.4 Scanner tests

-   Foto struk jelas dan buram.
-   Bukti transfer.
-   Bukti e-wallet.
-   Gambar yang tidak berisi transaksi.
-   Nominal tidak terbaca.
-   Tanggal tidak terbaca.
-   OCR lokal saat offline.
-   AI cloud saat online.
-   User mengoreksi hasil.
-   Deteksi kemungkinan duplikasi.

------------------------------------------------------------------------

# 12. Development Roadmap

  -----------------------------------------------------------------------
  Phase                   Fokus                   Hasil
  ----------------------- ----------------------- -----------------------
  0                       Repository audit &      Struktur file, UI
                          design foundation       guideline, Supabase
                                                  project

  1                       Static app shell &      Halaman, login,
                          authentication          register, session

  2                       Core finance            Wallet, category,
                                                  income, expense,
                                                  transfer

  3                       Dashboard & reports     Ringkasan, budget,
                                                  analitik

  4                       Receipt scanner         Local OCR, upload, AI
                                                  draft, confirmation

  5                       PWA & offline database  Manifest, service
                                                  worker, IndexedDB

  6                       Sync engine             Outbox, push/pull,
                                                  retry, conflict

  7                       Realtime                Update antar-perangkat

  8                       Security & production   RLS audit, testing,
                                                  backup, deployment
  -----------------------------------------------------------------------

### Definition of Done

**Phase 1** - User dapat register/login/logout. - User profile dibuat
dengan aman. - RLS membatasi data akun.

**Phase 2** - CRUD wallet dan transaksi berjalan. - Transfer atomik. -
Perhitungan saldo benar.

**Phase 3** - Dashboard dan laporan cocok dengan data sumber. - Budget
menghitung transaksi yang benar.

**Phase 4** - OCR lokal berjalan setelah model tersedia. - AI cloud
berjalan melalui Edge Function. - User mengonfirmasi sebelum finalisasi.

**Phase 5** - App shell dapat dibuka offline. - Data inti tersimpan di
IndexedDB. - Data bertahan setelah reload/reopen.

**Phase 6** - Outbox bekerja. - Retry idempotent. - Conflict dapat
dideteksi. - Tidak ada data yang hilang karena acknowledgement belum
diterima.

**Phase 7** - Perangkat lain menerima update saat online. - Event hanya
tersedia untuk user yang berhak. - Pull sync dapat mengejar event yang
terlewat.

**Phase 8** - RLS test lulus. - Backup/restore diuji. - HTTPS dan
monitoring aktif. - Tidak ada secret di frontend.

------------------------------------------------------------------------

# 13. Non-Negotiable Rules

1.  Frontend hanya menggunakan HTML, CSS, dan Vanilla JavaScript.
2.  Tidak menggunakan Laravel, Vue, Inertia, atau backend server yang
    dikelola sendiri.
3.  Supabase menjadi managed backend.
4.  Vercel/Netlify hanya menjadi static hosting frontend.
5.  Semua tabel privat harus dilindungi RLS.
6.  Tidak ada service-role key atau AI secret di frontend.
7.  IndexedDB menjadi penyimpanan kerja offline.
8.  Service Worker meng-cache app shell dan aset, bukan semua response
    privat.
9.  Transaksi offline menggunakan UUID dan operation ID unik.
10. Retry sync tidak boleh menggandakan transaksi.
11. Transfer harus diproses atomik.
12. OCR/AI menghasilkan draft, bukan transaksi final.
13. AI cloud memerlukan koneksi internet.
14. Bukti transaksi disimpan privat.
15. Konflik perubahan finansial harus dideteksi.
16. Logout/pergantian akun harus mencegah kebocoran data lokal.
17. Fitur dinyatakan selesai hanya setelah acceptance test lulus.

------------------------------------------------------------------------

# 14. Official Documentation

-   [Supabase Documentation](https://supabase.com/docs)
-   [Supabase JavaScript
    Client](https://supabase.com/docs/reference/javascript/introduction)
-   [Supabase Auth](https://supabase.com/docs/guides/auth)
-   [Supabase Row Level
    Security](https://supabase.com/docs/guides/database/postgres/row-level-security)
-   [Supabase Realtime](https://supabase.com/docs/guides/realtime)
-   [Supabase Storage](https://supabase.com/docs/guides/storage)
-   [Supabase Edge
    Functions](https://supabase.com/docs/guides/functions)
-   [MDN Progressive Web
    Apps](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps)
-   [MDN Service
    Workers](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API)
-   [MDN
    IndexedDB](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API)
-   [MDN Cache](https://developer.mozilla.org/en-US/docs/Web/API/Cache)
-   [Tesseract.js](https://tesseract.projectnaptha.com/)
-   [Vercel Documentation](https://vercel.com/docs)
-   [Netlify Documentation](https://docs.netlify.com/)

------------------------------------------------------------------------

# 15. AI Coding / Project Development Instructions

Saat mengembangkan repository:

1.  Baca README ini dan periksa struktur repository yang sudah ada.
2.  Pertahankan HTML, CSS, dan Vanilla JavaScript.
3.  Jangan menambahkan framework frontend atau backend server tanpa
    persetujuan.
4.  Jangan menghapus file existing tanpa mengetahui fungsinya.
5.  Bangun satu phase pada satu waktu.
6.  Pisahkan UI, data access, offline storage, sync engine, dan business
    logic.
7.  Terapkan RLS sejak tabel privat pertama dibuat.
8.  Uji akses menggunakan minimal dua akun berbeda.
9.  Jangan menaruh secret pada source frontend.
10. Jangan mengklaim offline, realtime, OCR, atau sync sudah selesai
    sebelum diuji di browser target.
11. Dokumentasikan keterbatasan browser dan strategi fallback.
12. Setiap perubahan schema Supabase harus disimpan sebagai SQL
    migration/versioned script di repository.

**Prinsip akhir:** bangun aplikasi keuangan statis yang dapat di-host
dengan mudah, aman untuk banyak akun pribadi, tetap berguna saat
offline, dan menyinkronkan data secara konsisten ketika koneksi kembali
tersedia.

------------------------------------------------------------------------

# 16. Status Implementasi Repository Ini

Repository ini sebelumnya berisi **Dompet Offline** (PWA 100% lokal). Kode
telah dimigrasikan ke arsitektur di atas sebagai satu aplikasi statis
modular (SPA, satu `index.html`) agar seluruh app shell mudah di-cache
offline.

## 16.1 Struktur aktual

``` text
index.html                     App shell (auth, onboarding, semua view)
assets/css/app.css             Styling
assets/js/
  config.js                    Konfigurasi PUBLIK (URL + anon key Supabase)
  app.js                       UI & alur layar
  auth.js                      Supabase Auth + kebijakan sesi offline
  db.js                        IndexedDB, satu database per user (pf-<userId>)
  repo.js                      Penulisan local-first + outbox (satu transaksi IDB)
  sync.js                      Push (RPC sync_push) / pull (cursor) / retry / realtime / konflik
  finance.js                   Saldo, ringkasan, budget, periode, duplikat (fungsi murni)
  scanner.js                   OCR lokal → draft → upload privat → AI
  parser.js                    Pembaca teks bukti transfer (dari versi lama)
  legacy.js                    Impor data Dompet Offline versi lama
  utils.js
vendor/                        supabase.js (UMD 2.120.0), Tesseract.js 5.1.1
lang/                          Model OCR ind + eng
sw.js                          Service worker (precache app shell + OCR)
supabase/migrations/           Schema, RLS, RPC sync_push, storage, realtime
supabase/functions/extract-receipt/   Edge Function AI (Claude)
tests/                         Unit (finance/parser), SQL (PGlite), E2E (browser)
vercel.json / netlify.toml     Header cache & keamanan
```

## 16.2 Yang sudah dibangun & diuji

| Fitur | Status |
|---|---|
| Register / login / logout / reset password (Supabase Auth) | Dibangun; diuji dengan Supabase tiruan |
| Onboarding (profil, zona waktu, dompet pertama, kategori default) | Diuji E2E |
| Dompet (jenis, no. rekening/HP opsional, saldo awal, arsip; tidak bisa dihapus bila sudah ada aktivitas) | Diuji E2E + SQL |
| Pemasukan / pengeluaran (+ biaya admin), kategori | Diuji |
| Dompet simpanan (jenis Tabungan): di luar total uang harian, nominal disamarkan + tombol mata, hanya lewat transfer. Hanya menyamarkan tampilan — ekspor CSV/JSON tetap lengkap | Diuji E2E |
| Transfer antar-dompet (satu baris atomik, tidak mengubah total kekayaan) | Diuji |
| Anggaran per periode (total & per kategori, ambang peringatan) | Diuji |
| Laporan harian/mingguan/bulanan/tahunan, per kategori, per dompet, riwayat transfer, perbandingan periode, indikator data lokal | Diuji |
| Scan: OCR lokal offline → draft → AI saat online → konfirmasi user → transaksi + bukti privat | Alur diuji E2E dengan AI tiruan |
| Deteksi duplikat (hash file, no. referensi, nominal+tanggal+penerima) | Diuji |
| Offline: app shell dari cache, data di IndexedDB, antrean outbox | Diuji E2E (server dimatikan, reload) |
| Sync idempotent (op_id), retry backoff + jitter, koneksi putus setelah commit tidak menggandakan | Diuji E2E |
| Konflik (base_version) + UI "pakai versi saya / versi server" | Diuji E2E |
| Pull perubahan dari perangkat lain; realtime sebagai pemicu pull | Pull diuji; Realtime belum diuji dengan Supabase asli |
| RLS dua akun, storage per folder user, audit log | Diuji SQL (PGlite) |
| Logout menghapus data lokal; data per akun terpisah | Diuji E2E |
| Impor data Dompet Offline versi lama | Diuji E2E |

**Belum diverifikasi di lingkungan asli:** proyek Supabase sungguhan
(Auth email, Storage, Realtime), Edge Function dengan Claude API, dan
deployment Vercel/Netlify. Tes memakai PGlite (Postgres WASM) dengan stub
`auth`/`storage` serta klien Supabase tiruan di browser. Jalankan checklist
§11 di proyek Supabase asli dengan dua akun sebelum production.

## 16.3 Keputusan desain yang menyimpang dari contoh di atas

- **Tidak ada policy DELETE** pada tabel yang disinkronkan. Penghapusan
  memakai tombstone `deleted_at` agar perangkat lain ikut menghapus.
- **Transfer tanpa kolom biaya**, supaya transfer tidak mengubah total
  kekayaan. Biaya admin transfer dicatat sebagai pengeluaran terpisah.
- **Uang = `BIGINT` rupiah utuh** (IDR tidak memakai pecahan).
- **`profiles` punya kolom `user_id` (= `id`)** agar mengikuti pola
  sync/RLS yang sama dengan tabel lain; profil dibuat trigger saat signup.
- **SPA satu halaman**, bukan multi-page, agar shell offline sederhana.
- **Sesi offline**: diizinkan sampai `offlineSessionDays` (default 30 hari)
  sejak terakhir terverifikasi online, selama user belum logout.

## 16.4 Cara kerja sync (ringkas)

1. Setiap perubahan ditulis ke store IndexedDB **dan** ke `outbox` dalam
   satu transaksi IndexedDB, dengan `op_id` UUID.
2. Push mengirim batch ke RPC `sync_push` (SECURITY INVOKER, tunduk RLS).
   Setiap operasi berjalan di subtransaksi; `op_id` yang pernah sukses
   mengembalikan hasil lama (idempotent).
3. `base_version` ≠ versi server → `conflict`; user memilih versi.
4. Outbox dihapus **hanya** setelah acknowledgement.
5. Pull per tabel dengan cursor `updated_at` (mundur 60 detik untuk
   menutup celah commit), diterapkan dalam satu transaksi IndexedDB.
6. Realtime hanya memicu pull; tidak menerapkan payload langsung.
7. Sync berjalan saat app dibuka, event `online`, tab kembali aktif,
   setelah perubahan lokal, tiap 5 menit, dan tombol **Sinkron sekarang**.

## 16.5 Setup

### a. Supabase

```bash
npx supabase login
npx supabase link --project-ref <project-ref>
npx supabase db push             # menjalankan supabase/migrations/*.sql
npx supabase secrets set ANTHROPIC_API_KEY=<key>
# opsional: npx supabase secrets set SCAN_HOURLY_LIMIT=30 ALLOWED_ORIGINS=https://domainmu.app
npx supabase functions deploy extract-receipt
```

Lalu di dashboard Supabase:
- **Authentication → URL Configuration**: isi *Site URL* dan *Redirect
  URLs* dengan domain deployment (dan `http://localhost:3000` untuk dev).
- Pastikan bucket `receipts` privat (dibuat oleh migration).

### b. Frontend

Isi `assets/js/config.js`:

```js
supabaseUrl: 'https://<project-ref>.supabase.co',
supabaseAnonKey: '<publishable / anon key>',
```

Anon/publishable key memang publik (dibatasi RLS). **Jangan** menaruh
service-role key atau API key AI di file frontend mana pun.

Tanpa konfigurasi, aplikasi berjalan dalam **mode lokal** (tanpa akun,
tanpa sync).

### c. Jalankan lokal

```bash
npm run serve                # http://localhost:3000 (service worker butuh localhost/HTTPS)
```

### d. Deploy

Vercel: framework preset *Other*, tanpa build command, output = root.
Netlify: publish directory `.`. Header cache untuk `sw.js` sudah diatur.
Setiap mengubah file app shell, naikkan `CACHE` di `sw.js`.

## 16.6 Tes

```bash
npm install
npm test                     # unit (saldo, transfer, budget, periode, parser) + SQL/RLS di PGlite
npm run test:e2e             # browser headless; set CHROME_PATH bila Chrome tidak di lokasi default
```

## 16.7 Keterbatasan browser

- Service worker & `crypto.randomUUID` membutuhkan HTTPS atau localhost.
- Deteksi data versi lama memakai `indexedDB.databases()`; browser yang
  tidak mendukungnya hanya memeriksa cadangan `localStorage` lama.
- Background Sync API tidak dipakai; sync berjalan saat app terbuka.
- Model OCR (~18 MB total aset) diunduh saat service worker terpasang.
