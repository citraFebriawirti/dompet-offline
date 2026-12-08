// Konfigurasi PUBLIK. File ini diunduh browser, jadi JANGAN isi secret apa pun di sini.
// - supabaseUrl & supabaseAnonKey (publishable/anon key) memang aman dipakai di client selama RLS aktif.
// - service_role key, password database, dan API key AI hanya boleh ada di Supabase Edge Function secrets.
// Kosongkan keduanya untuk menjalankan aplikasi dalam "mode lokal" (tanpa akun & tanpa sinkronisasi).
export const CONFIG = {
  supabaseUrl: "https://qjnqpdvllgswyvswmgqi.supabase.co", // contoh: 'https://abcdefgh.supabase.co'
  supabaseAnonKey: "sb_publishable_1m031SVtE-bBmmU1suypsA_X-bE29IG", // contoh: 'sb_publishable_...' atau anon key
  receiptBucket: "receipts",
  aiFunction: "extract-receipt",
  // Berapa lama sesi boleh dipakai offline sejak terakhir terverifikasi online.
  offlineSessionDays: 30,
};
