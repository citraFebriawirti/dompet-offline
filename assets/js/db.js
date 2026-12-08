// IndexedDB — satu database per user ("pf-<userId>") agar data akun lain tidak pernah tercampur.
// Field yang diawali "_" hanya ada di perangkat (status sync, blob, dsb.) dan tidak dikirim ke server.

const VERSION = 1;
export const STORES = {
  user_profile: 'id', wallets: 'id', categories: 'id', transactions: 'id', transfers: 'id',
  budgets: 'id', budget_items: 'id', attachments: 'id', scan_drafts: 'id',
  outbox: 'op_id', sync_meta: 'key', reference_data: 'key',
};

let db = null;
let dbName = null;

const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const done = t => new Promise((res, rej) => { t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('IDB abort')); });

export const nameFor = uid => `pf-${uid}`;

export async function open(uid) {
  close();
  const name = nameFor(uid);
  const r = indexedDB.open(name, VERSION);
  r.onupgradeneeded = () => {
    const d = r.result;
    for (const [s, key] of Object.entries(STORES)) {
      if (d.objectStoreNames.contains(s)) continue;
      const os = d.createObjectStore(s, { keyPath: key });
      if (s === 'outbox') { os.createIndex('seq', 'seq'); os.createIndex('record', ['table', 'record_id']); }
      if (s === 'transactions') os.createIndex('date', 'date');
    }
  };
  db = await req(r);
  dbName = name;
  db.onversionchange = () => close();
  return db;
}

export function close() { if (db) { db.close(); db = null; dbName = null; } }
export const isOpen = () => !!db;

export async function destroy(uid) {
  if (dbName === nameFor(uid)) close();
  await new Promise(res => { const r = indexedDB.deleteDatabase(nameFor(uid)); r.onsuccess = r.onerror = r.onblocked = () => res(); });
}

function need() { if (!db) throw new Error('Database lokal belum dibuka'); return db; }

export async function get(store, key) { return req(need().transaction(store).objectStore(store).get(key)); }
export async function all(store) { return req(need().transaction(store).objectStore(store).getAll()); }
export async function put(store, value) { const t = need().transaction(store, 'readwrite'); t.objectStore(store).put(value); await done(t); return value; }
export async function del(store, key) { const t = need().transaction(store, 'readwrite'); t.objectStore(store).delete(key); await done(t); }
export async function clear(store) { const t = need().transaction(store, 'readwrite'); t.objectStore(store).clear(); await done(t); }

// Jalankan beberapa operasi dalam SATU transaksi IndexedDB (atomik secara lokal).
// fn menerima { get, getAll, put, del, index } yang semuanya mengembalikan Promise.
export async function tx(stores, fn) {
  const t = need().transaction(stores, 'readwrite');
  const api = {
    get: (s, k) => req(t.objectStore(s).get(k)),
    getAll: s => req(t.objectStore(s).getAll()),
    put: (s, v) => req(t.objectStore(s).put(v)),
    del: (s, k) => req(t.objectStore(s).delete(k)),
    index: (s, i, q) => req(t.objectStore(s).index(i).getAll(q)),
  };
  let result;
  try { result = await fn(api); } catch (e) { try { t.abort(); } catch {} throw e; }
  await done(t);
  return result;
}

export async function meta(key, fallback = null) { const r = await get('sync_meta', key); return r ? r.value : fallback; }
export async function setMeta(key, value) { return put('sync_meta', { key, value }); }
