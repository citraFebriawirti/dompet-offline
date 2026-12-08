// Autentikasi Supabase + kebijakan sesi offline.
// User ID SELALU berasal dari sesi Supabase Auth (atau sesi offline yang pernah terverifikasi),
// tidak pernah dari input form.
import { CONFIG } from './config.js';

export const configured = !!(CONFIG.supabaseUrl && CONFIG.supabaseAnonKey);
const STORAGE_KEY = 'pf-auth';
export const sb = configured && window.supabase
  ? window.supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: STORAGE_KEY },
    })
  : null;

const LAST = 'pf.lastUser';
export const LOCAL_USER = { id: 'local', email: 'Mode lokal (tanpa akun)', local: true };

function remember(u) { localStorage.setItem(LAST, JSON.stringify({ id: u.id, email: u.email, at: Date.now() })); }
export function lastUser() { try { return JSON.parse(localStorage.getItem(LAST)); } catch { return null; } }
function forget() { localStorage.removeItem(LAST); }

export function useLocalMode() { remember(LOCAL_USER); return LOCAL_USER; }

// Mengembalikan { id, email, offline } atau null bila harus login.
export async function currentUser() {
  const lu = lastUser();
  if (!configured) return lu?.id === 'local' ? LOCAL_USER : null;

  let session = null, netErr = false;
  try {
    const { data, error } = await sb.auth.getSession();
    session = data?.session || null;
    if (error) netErr = true;
  } catch { netErr = true; }

  if (session?.user) {
    if (navigator.onLine) {
      // Verifikasi ke server; bila token ditolak (bukan masalah jaringan) sesi dianggap tidak valid.
      try {
        const { data, error } = await sb.auth.getUser();
        if (error && error.status && error.status >= 400 && error.status < 500) { await signOut(); return null; }
        if (data?.user) { remember(data.user); return { id: data.user.id, email: data.user.email, offline: false }; }
      } catch { /* jaringan bermasalah: lanjut sebagai offline */ }
    }
    if (lu && lu.id === session.user.id && fresh(lu)) return { id: lu.id, email: lu.email, offline: true };
    remember(session.user);
    return { id: session.user.id, email: session.user.email, offline: !navigator.onLine };
  }

  // Tidak ada sesi yang bisa dipakai (mis. token kedaluwarsa & refresh gagal karena offline).
  // Izinkan pemakaian offline selama sesi lama belum di-logout dan masih dalam batas waktu.
  const stillSignedIn = !!localStorage.getItem(STORAGE_KEY);
  if (lu && lu.id !== 'local' && stillSignedIn && fresh(lu) && (!navigator.onLine || netErr)) {
    return { id: lu.id, email: lu.email, offline: true };
  }
  return null;
}
const fresh = lu => Date.now() - lu.at < CONFIG.offlineSessionDays * 864e5;

export async function hasLiveSession() {
  if (!sb) return false;
  try { const { data } = await sb.auth.getSession(); return !!data?.session; } catch { return false; }
}

const redirect = () => location.origin + location.pathname;

export async function signIn(email, password) {
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw error;
  remember(data.user);
  return data.user;
}
export async function signUp(email, password, displayName) {
  const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: redirect(), data: { display_name: displayName || '' } } });
  if (error) throw error;
  if (data.session) remember(data.user);
  return data; // data.session null => perlu verifikasi email
}
// Kirim ulang email verifikasi pendaftaran.
export async function resendVerification(email) {
  const { error } = await sb.auth.resend({ type: 'signup', email, options: { emailRedirectTo: redirect() } });
  if (error) throw error;
}
export async function resetPassword(email) {
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: redirect() });
  if (error) throw error;
}
export async function updatePassword(password) {
  const { error } = await sb.auth.updateUser({ password });
  if (error) throw error;
}
export async function signOut() {
  forget();
  if (sb) { try { await sb.auth.signOut({ scope: 'local' }); } catch {} localStorage.removeItem(STORAGE_KEY); }
}
export function onAuthChange(fn) { if (sb) sb.auth.onAuthStateChange((event, session) => fn(event, session)); }

export function authErrorText(e) {
  const m = String(e?.message || e || '');
  if (/invalid login credentials/i.test(m)) return 'Email atau password salah.';
  if (/email not confirmed/i.test(m)) return 'Email belum diverifikasi. Cek kotak masuk kamu.';
  if (/already registered|already exists/i.test(m)) return 'Email sudah terdaftar. Silakan login.';
  if (/password should be|at least/i.test(m)) return 'Password terlalu lemah (minimal 8 karakter).';
  if (/email rate limit/i.test(m)) return 'Batas kirim email dari Supabase tercapai (paket gratis hanya beberapa email per jam). Coba lagi nanti, atau pasang SMTP sendiri.';
  if (/rate limit|too many/i.test(m)) return 'Terlalu banyak percobaan. Coba lagi beberapa saat.';
  if (/not authorized/i.test(m)) return 'Email ini tidak diizinkan oleh server email bawaan Supabase (hanya mengirim ke anggota tim project). Pasang SMTP sendiri agar bisa mengirim ke email mana pun.';
  if (/error sending/i.test(m)) return 'Server gagal mengirim email. Periksa pengaturan SMTP di Supabase.';
  if (/fetch|network/i.test(m)) return 'Tidak ada koneksi internet. Login/daftar memerlukan internet.';
  return m || 'Terjadi kesalahan.';
}
