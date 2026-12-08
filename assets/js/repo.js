// Repositori local-first: setiap perubahan ditulis ke IndexedDB DAN dicatat di outbox
// dalam satu transaksi IndexedDB. Sync engine yang kemudian mengirim outbox ke Supabase.
import * as DB from './db.js';
import { uuid } from './utils.js';

export const SYNC_TABLES = ['profiles', 'wallets', 'categories', 'transactions', 'transfers', 'budgets', 'budget_items', 'attachments'];
export const storeOf = t => (t === 'profiles' ? 'user_profile' : t);
const PROTECTED = new Set(['id', 'user_id', 'version', 'created_at', 'updated_at', 'deleted_at']);

let syncEnabled = false;
export const setSyncEnabled = v => { syncEnabled = v; };
export const isSyncEnabled = () => syncEnabled;

// Operasi yang sedang dikirim — tidak boleh diubah sampai ada acknowledgement.
export const inflight = new Set();

let seqN = 0;
const nextSeq = () => Date.now() * 1000 + (seqN++ % 1000);

const listeners = new Set();
export const onChange = fn => { listeners.add(fn); return () => listeners.delete(fn); };
export const emit = tables => listeners.forEach(f => { try { f(tables); } catch (e) { console.error(e); } });

export function payloadOf(rec) {
  const out = {};
  for (const [k, v] of Object.entries(rec)) if (!k.startsWith('_') && !PROTECTED.has(k)) out[k] = v === undefined ? null : v;
  return out;
}

// Tambah operasi ke outbox. Perubahan beruntun pada record yang sama digabung selama
// operasi sebelumnya BELUM PERNAH dikirim (attempts = 0), sehingga aman terhadap retry.
async function enqueue(x, table, rec, kind) {
  const ops = (await x.index('outbox', 'record', [table, rec.id])).sort((a, b) => a.seq - b.seq);
  const last = ops[ops.length - 1];
  const editable = last && last.status === 'pending' && !last.attempts && !inflight.has(last.op_id);
  if (editable) {
    if (kind === 'delete' && ops.length === 1 && last.kind === 'upsert' && rec.version == null) {
      await x.del('outbox', last.op_id); // belum pernah sampai server: cukup buang
      return 'dropped';
    }
    last.kind = kind;
    last.data = kind === 'delete' ? null : payloadOf(rec);
    last.updated_at = new Date().toISOString();
    await x.put('outbox', last);
    return 'merged';
  }
  await x.put('outbox', {
    op_id: uuid(), seq: nextSeq(), table, record_id: rec.id, kind,
    base_version: rec.version ?? null,
    data: kind === 'delete' ? null : payloadOf(rec),
    status: 'pending', attempts: 0, error: null, created_at: new Date().toISOString(),
  });
  return 'queued';
}

export async function save(table, rec) {
  const store = storeOf(table);
  let saved;
  await DB.tx([store, 'outbox'], async x => {
    const prev = await x.get(store, rec.id);
    saved = { ...(prev || {}), ...rec, version: prev ? prev.version ?? null : null, _sync: syncEnabled ? 'pending' : 'local', _local_updated: new Date().toISOString() };
    if (prev?.created_at) saved.created_at = prev.created_at;
    else if (!saved.created_at) saved.created_at = new Date().toISOString();
    await x.put(store, saved);
    if (syncEnabled) await enqueue(x, table, saved, 'upsert');
  });
  emit([table]);
  return saved;
}

export async function remove(table, id) {
  const store = storeOf(table);
  await DB.tx([store, 'outbox'], async x => {
    const prev = await x.get(store, id);
    if (!prev || prev.deleted_at) return;
    const next = { ...prev, deleted_at: new Date().toISOString(), _sync: syncEnabled ? 'pending' : 'local' };
    const r = syncEnabled ? await enqueue(x, table, next, 'delete') : 'local';
    if (r === 'dropped' || (!syncEnabled && prev.version == null)) await x.del(store, id);
    else await x.put(store, next);
  });
  emit([table]);
}

// Simpan banyak record sekaligus (mis. impor data lama) dalam satu transaksi.
export async function saveMany(items) {
  const stores = [...new Set(items.map(i => storeOf(i.table))), 'outbox'];
  await DB.tx(stores, async x => {
    for (const { table, rec } of items) {
      const saved = { ...rec, version: null, _sync: syncEnabled ? 'pending' : 'local', created_at: rec.created_at || new Date().toISOString() };
      await x.put(storeOf(table), saved);
      if (syncEnabled) await enqueue(x, table, saved, 'upsert');
    }
  });
  emit([...new Set(items.map(i => i.table))]);
}

export const alive = r => r && !r.deleted_at;
export async function list(table) { return (await DB.all(storeOf(table))).filter(alive); }
export async function pendingCount() { return (await DB.all('outbox')).filter(o => o.status === 'pending').length; }
