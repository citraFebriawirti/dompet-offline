// Sync engine: outbox push (RPC sync_push, idempotent) + pull per tabel (cursor updated_at)
// + retry exponential backoff dengan jitter + Supabase Realtime sebagai pemicu pull.
import * as DB from './db.js';
import { sb, hasLiveSession } from './auth.js';
import { CONFIG } from './config.js';
import { SYNC_TABLES, storeOf, inflight, emit, save as repoSave } from './repo.js';
import { uuid } from './utils.js';

const PAGE = 500;
const PULL_OVERLAP_MS = 60_000; // pull mundur 1 menit untuk menutup celah commit yang berurutan tidak rapi
const PERMANENT = /^(22|23|42|P0)/; // data invalid, constraint, kolom/tabel, raise exception

const state = { online: navigator.onLine, running: false, lastSync: null, error: null, needsLogin: false, pending: 0, failed: 0, conflicts: 0, realtime: false };
const statusListeners = new Set();
export const onStatus = fn => { statusListeners.add(fn); fn({ ...state }); return () => statusListeners.delete(fn); };
const notify = () => statusListeners.forEach(f => f({ ...state }));
export const status = () => ({ ...state });

let uid = null, deviceId = null, timer = null, interval = null, channel = null, failures = 0;
const hooks = [];
export const addHook = fn => hooks.push(fn); // dijalankan sebelum push (mis. proses scan tertunda)

const onOnline = () => { state.online = true; notify(); schedule(300); };
const onOffline = () => { state.online = false; notify(); };
const onVisible = () => { if (document.visibilityState === 'visible') schedule(500); };

export async function start(userId) {
  uid = userId;
  deviceId = localStorage.getItem(`pf.device.${uid}`) || uuid();
  localStorage.setItem(`pf.device.${uid}`, deviceId);
  state.lastSync = await DB.meta('last_sync');
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  document.addEventListener('visibilitychange', onVisible);
  interval = setInterval(() => schedule(0), 5 * 60_000);
  subscribeRealtime();
  await refreshCounts();
  notify();
}

export function stop() {
  window.removeEventListener('online', onOnline);
  window.removeEventListener('offline', onOffline);
  document.removeEventListener('visibilitychange', onVisible);
  clearTimeout(timer); clearInterval(interval);
  if (channel && sb) { sb.removeChannel(channel); channel = null; }
  state.realtime = false; uid = null; failures = 0;
}

export function schedule(ms = 1500) {
  if (!uid) return;
  clearTimeout(timer);
  timer = setTimeout(() => { syncNow().catch(() => {}); }, ms);
}

function scheduleRetry() {
  failures++;
  const base = Math.min(5 * 60_000, 2000 * 2 ** (failures - 1));
  schedule(base / 2 + Math.random() * base / 2); // jitter
}

export async function syncNow() {
  if (!uid || !sb) return;
  if (state.running) return;
  state.online = navigator.onLine;
  if (!state.online) { notify(); return; }
  if (!(await hasLiveSession())) { state.needsLogin = true; notify(); return; }
  state.needsLogin = false; state.running = true; state.error = null; notify();
  let transient = false;
  try {
    await registerDevice();
    for (const h of hooks) { try { await h(); } catch (e) { console.warn('sync hook', e); } }
    await uploadAttachments();
    transient = await push();
    await pull();
    state.lastSync = new Date().toISOString();
    await DB.setMeta('last_sync', state.lastSync);
    touchDevice();
    if (transient) scheduleRetry(); else failures = 0;
  } catch (e) {
    console.warn('sync gagal', e);
    state.error = e?.message || String(e);
    scheduleRetry();
  } finally {
    state.running = false;
    await refreshCounts();
    notify();
  }
}

export async function refreshCounts() {
  if (!DB.isOpen()) return;
  const ops = await DB.all('outbox');
  state.pending = ops.filter(o => o.status === 'pending').length;
  state.failed = ops.filter(o => o.status === 'failed').length;
  state.conflicts = ops.filter(o => o.status === 'conflict').length;
}
// Dipanggil setelah perubahan lokal agar jumlah "tertunda" akurat walau sedang offline.
export async function refreshStatus() { await refreshCounts(); state.online = navigator.onLine; notify(); }

// ---------- Device ----------
async function registerDevice() {
  if (await DB.meta('device_registered')) return;
  const { error } = await sb.from('devices').upsert({ id: deviceId, device_name: deviceName(), user_agent: navigator.userAgent.slice(0, 400) });
  if (!error) await DB.setMeta('device_registered', deviceId);
}
let lastTouch = 0;
function touchDevice() {
  if (Date.now() - lastTouch < 10 * 60_000) return;
  lastTouch = Date.now();
  sb.from('devices').update({ last_sync_at: new Date().toISOString() }).eq('id', deviceId).then(() => {}, () => {});
}
function deviceName() {
  const ua = navigator.userAgent;
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Perangkat';
  const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${br} di ${os}`;
}

// ---------- Upload bukti ke private storage ----------
async function uploadAttachments() {
  const list = (await DB.all('attachments')).filter(a => a._blob && !a._uploaded && !a.deleted_at);
  for (const a of list) {
    const { error } = await sb.storage.from(CONFIG.receiptBucket).upload(a.storage_path, a._blob, { contentType: a.mime_type, upsert: true });
    const cur = await DB.get('attachments', a.id);
    if (!cur) continue;
    if (error) { cur._upload_error = error.message; await DB.put('attachments', cur); continue; }
    cur._uploaded = true; delete cur._upload_error;
    await DB.put('attachments', cur);
  }
}

// ---------- Push ----------
const keyOf = o => `${o.table}:${o.record_id}`;
// Data lokal yang dipertahankan saat record server diterapkan di atasnya. Kolom biasa ikut dibawa supaya
// kolom yang belum ada di server (migrasi belum dijalankan) tidak hilang; kolom yang ada tetap ditimpa server.
const localOnly = rec => Object.fromEntries(Object.entries(rec || {}).filter(([k]) => !['_sync', '_server', '_error'].includes(k)));

async function push() {
  let transient = false;
  // Perubahan yang dulu gagal karena izin server (mis. GRANT belum dipasang) dicoba ulang otomatis.
  for (const op of await DB.all('outbox')) {
    // Juga: operasi hapus versi lama mengirim data null → server menjawab invalid_data.
    if (op.status === 'failed' && (/permission denied/i.test(op.error || '') || (op.kind === 'delete' && /invalid_data/.test(op.error || '')))) {
      if (op.data == null) op.data = {};
      op.status = 'pending'; op.error = null; await DB.put('outbox', op);
      const store = storeOf(op.table), rec = await DB.get(store, op.record_id);
      if (rec && rec._sync === 'failed') { rec._sync = 'pending'; delete rec._error; await DB.put(store, rec); }
    }
  }
  for (let round = 0; round < 50; round++) {
    const all = (await DB.all('outbox')).sort((a, b) => a.seq - b.seq);
    const blocked = new Set(all.filter(o => o.status !== 'pending').map(keyOf));
    const seen = new Set(), chosen = [];
    for (const op of all) {
      if (op.status !== 'pending') continue;
      const k = keyOf(op);
      if (blocked.has(k) || seen.has(k)) { seen.add(k); continue; } // satu operasi per record per batch, urut
      seen.add(k);
      if (op.table === 'attachments' && op.kind === 'upsert') {
        const a = await DB.get('attachments', op.record_id);
        if (a && a._blob && !a._uploaded) continue; // tunggu file terunggah
      }
      chosen.push(op);
      if (chosen.length >= 100) break;
    }
    if (!chosen.length) return transient;

    for (const op of chosen) { op.attempts = (op.attempts || 0) + 1; op.last_attempt = new Date().toISOString(); inflight.add(op.op_id); await DB.put('outbox', op); }
    let results;
    try {
      const { data, error } = await sb.rpc('sync_push', {
        p_device_id: deviceId,
        p_ops: chosen.map(o => ({ op_id: o.op_id, table: o.table, id: o.record_id, kind: o.kind, base_version: o.base_version, data: o.data ?? {} })),
      });
      if (error) throw error;
      results = data;
    } finally { chosen.forEach(o => inflight.delete(o.op_id)); }

    const touched = new Set();
    for (const r of results) {
      const op = chosen.find(o => o.op_id === r.op_id);
      if (!op) continue;
      touched.add(op.table);
      if (r.status === 'ok') await acknowledge(op, r.record);
      else if (r.status === 'conflict') await markIssue(op, 'conflict', null, r.record);
      // 23503 (foreign key) bisa berarti wallet/kategori induknya belum tersinkron: coba lagi beberapa kali dulu.
      // 42501 (permission denied) = pengaturan server, bukan data rusak: tetap antre & dicoba lagi.
      else if (PERMANENT.test(r.code || '') && r.code !== '42501' && !(r.code === '23503' && op.attempts < 5)) await markIssue(op, 'failed', r.message);
      else { transient = true; op.error = r.message; await DB.put('outbox', op); }
    }
    emit([...touched]);
    if (transient) return transient;
  }
  return transient;
}

async function acknowledge(op, serverRec) {
  const store = storeOf(op.table);
  await DB.tx([store, 'outbox'], async x => {
    await x.del('outbox', op.op_id); // hapus HANYA setelah acknowledgement
    const later = await x.index('outbox', 'record', [op.table, op.record_id]);
    if (serverRec) for (const l of later) if (l.base_version === op.base_version) { l.base_version = serverRec.version; await x.put('outbox', l); }
    const local = await x.get(store, op.record_id);
    if (!serverRec) { if (!later.length && local) await x.del(store, op.record_id); return; }
    if (later.length && local) { local.version = serverRec.version; local.updated_at = serverRec.updated_at; await x.put(store, local); return; }
    await x.put(store, { ...localOnly(local), ...serverRec, _sync: 'synced' });
  });
}

async function markIssue(op, kind, message, serverRec = null) {
  const store = storeOf(op.table);
  await DB.tx([store, 'outbox'], async x => {
    op.status = kind; op.error = message; op.server = serverRec;
    await x.put('outbox', op);
    const local = await x.get(store, op.record_id);
    if (local) { local._sync = kind; local._error = message; local._server = serverRec; await x.put(store, local); }
  });
}

// ---------- Pull ----------
async function pull() {
  for (const table of SYNC_TABLES) {
    const cursor = await DB.meta(`cursor:${table}`);
    const from = cursor ? new Date(new Date(cursor).getTime() - PULL_OVERLAP_MS).toISOString() : null;
    let maxTs = cursor, page = 0;
    for (;;) {
      let q = sb.from(table).select('*').order('updated_at', { ascending: true }).order('id', { ascending: true }).range(page * PAGE, page * PAGE + PAGE - 1);
      if (from) q = q.gte('updated_at', from);
      const { data, error } = await q;
      if (error) throw error;
      if (data.length) await applyRemote(table, data);
      for (const r of data) if (!maxTs || r.updated_at > maxTs) maxTs = r.updated_at;
      if (data.length < PAGE) break;
      page++;
    }
    if (maxTs) await DB.setMeta(`cursor:${table}`, maxTs); // cursor maju setelah semua halaman diterapkan
  }
  emit(SYNC_TABLES);
}

async function applyRemote(table, rows) {
  const store = storeOf(table);
  await DB.tx([store, 'outbox'], async x => {
    for (const row of rows) {
      const local = await x.get(store, row.id);
      const pending = await x.index('outbox', 'record', [table, row.id]);
      if (pending.length) continue; // perubahan lokal belum terkirim: konflik dideteksi saat push (base_version)
      if (local && local.version != null && row.version < local.version) continue;
      await x.put(store, { ...localOnly(local), ...row, _sync: 'synced' });
    }
  });
}

// ---------- Realtime ----------
function subscribeRealtime() {
  if (!sb || channel) return;
  channel = sb.channel(`pf-${uid}`);
  for (const t of SYNC_TABLES) {
    // Event hanya dipakai sebagai sinyal; data diambil lewat pull yang dibatasi RLS.
    channel.on('postgres_changes', { event: '*', schema: 'public', table: t, filter: `user_id=eq.${uid}` }, () => schedule(800));
  }
  channel.subscribe(s => { state.realtime = s === 'SUBSCRIBED'; notify(); });
}

// ---------- Penanganan operasi gagal / konflik ----------
export async function issues() { return (await DB.all('outbox')).filter(o => o.status !== 'pending').sort((a, b) => a.seq - b.seq); }

export async function retry(opId) {
  const op = await DB.get('outbox', opId); if (!op) return;
  op.status = 'pending'; op.error = null; await DB.put('outbox', op);
  const store = storeOf(op.table), rec = await DB.get(store, op.record_id);
  if (rec) { rec._sync = 'pending'; delete rec._error; await DB.put(store, rec); }
  await refreshCounts(); emit([op.table]); schedule(0);
}

// Konflik: pertahankan versi perangkat ini (ditimpa ke server berdasar versi server terbaru).
export async function keepMine(opId) {
  const op = await DB.get('outbox', opId); if (!op || !op.server) return;
  const store = storeOf(op.table);
  if (op.server.deleted_at) {
    // Record sudah dihapus di perangkat lain: simpan perubahan saya sebagai record baru.
    const rec = await DB.get(store, op.record_id);
    await dropOps(op);
    await DB.put(store, { ...op.server, _sync: 'synced' });
    if (rec && op.kind === 'upsert') await repoSave(op.table, { ...Object.fromEntries(Object.entries(rec).filter(([k]) => !k.startsWith('_'))), id: uuid(), version: null, deleted_at: null });
  } else {
    op.base_version = op.server.version; op.status = 'pending'; op.server = null; op.error = null;
    await DB.put('outbox', op);
    const rec = await DB.get(store, op.record_id);
    if (rec) { rec._sync = 'pending'; delete rec._server; delete rec._error; await DB.put(store, rec); }
  }
  await refreshCounts(); emit([op.table]); schedule(0);
}

// Konflik: pakai versi server. Operasi gagal: batalkan perubahan lokal.
export async function useServer(opId) {
  const op = await DB.get('outbox', opId); if (!op) return;
  const store = storeOf(op.table);
  await dropOps(op);
  if (op.server) await DB.put(store, { ...op.server, _sync: 'synced' });
  else {
    const rec = await DB.get(store, op.record_id);
    if (rec && rec.version == null) await DB.del(store, op.record_id);
    else { await DB.setMeta(`cursor:${op.table}`, null); if (rec) { rec._sync = 'synced'; delete rec._error; await DB.put(store, rec); } }
  }
  await refreshCounts(); emit([op.table]); schedule(0);
}

async function dropOps(op) {
  await DB.tx(['outbox'], async x => {
    for (const o of await x.index('outbox', 'record', [op.table, op.record_id])) await x.del('outbox', o.op_id);
  });
}
