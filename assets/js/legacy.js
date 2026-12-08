// Impor data dari "Dompet Offline" versi lama (IndexedDB 'dompet-offline', store kv: tx & acc)
// atau dari file cadangan .json versi lama / baru.
import { uuid } from './utils.js';

const LEGACY_DB = 'dompet-offline';

export async function readLegacy() {
  try {
    if (indexedDB.databases) {
      const dbs = await indexedDB.databases();
      if (!dbs.some(d => d.name === LEGACY_DB)) return fromLocalStorage();
    } else return fromLocalStorage(); // jangan membuka DB yang mungkin tidak ada (akan terbuat kosong)
    const db = await new Promise((res, rej) => { const r = indexedDB.open(LEGACY_DB); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    if (!db.objectStoreNames.contains('kv')) { db.close(); return null; }
    const get = k => new Promise(res => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result ?? null); q.onerror = () => res(null); });
    const [tx, acc] = [await get('tx'), await get('acc')];
    db.close();
    if (!Array.isArray(tx) || !tx.length) return null;
    return { tx, acc: Array.isArray(acc) ? acc : [] };
  } catch { return null; }
}
function fromLocalStorage() {
  try {
    const tx = JSON.parse(localStorage.getItem('do_tx') || 'null');
    const acc = JSON.parse(localStorage.getItem('do_acc') || 'null');
    return Array.isArray(tx) && tx.length ? { tx, acc: acc || [] } : null;
  } catch { return null; }
}

const EWALLET = /gopay|ovo|dana|shopee|linkaja|flip/i;
const BANK = /bca|mandiri|bri|bni|bsi|cimb|jago|seabank|blu|permata|jenius|bank/i;
const guessType = n => (/tunai|cash/i.test(n) ? 'cash' : EWALLET.test(n) ? 'ewallet' : BANK.test(n) ? 'bank' : /tabung|saving/i.test(n) ? 'savings' : 'other');
const norm = s => String(s || '').trim().toLowerCase();

// Mengubah data lama menjadi daftar { table, rec } untuk repo.saveMany().
export async function mapLegacy(data, uid, existing) {
  const items = [];
  const wallets = [...existing.wallets], categories = [...existing.categories];
  const walletFor = (name, start = 0) => {
    name = String(name || 'Tunai').slice(0, 60);
    let w = wallets.find(x => norm(x.name) === norm(name));
    if (!w) {
      w = { id: uuid(), name, type: guessType(name), currency: 'IDR', opening_balance: Math.trunc(start || 0), archived: false, sort_order: wallets.length };
      wallets.push(w); items.push({ table: 'wallets', rec: w });
    }
    return w;
  };
  const catFor = (name, type) => {
    if (!name) return null;
    name = String(name).slice(0, 60);
    let c = categories.find(x => x.type === type && norm(x.name) === norm(name));
    if (!c) { c = { id: uuid(), name, type, icon: null, is_default: false }; categories.push(c); items.push({ table: 'categories', rec: c }); }
    return c;
  };
  for (const a of data.acc || []) walletFor(a.name, a.start);
  let skipped = 0;
  for (const t of data.tx || []) {
    const amount = Math.trunc(Number(t.amount) || 0);
    if (amount <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(t.date || '')) { skipped++; continue; }
    const type = t.type === 'in' ? 'income' : 'expense';
    const rec = {
      id: uuid(), wallet_id: walletFor(t.account).id, category_id: catFor(t.category, type)?.id ?? null, type, amount,
      fee: type === 'expense' ? Math.max(0, Math.trunc(Number(t.fee) || 0)) : 0,
      date: t.date, time: /^([01]\d|2[0-3]):[0-5]\d$/.test(t.time || '') ? t.time : null,
      party: (t.party || '').slice(0, 120) || null, note: (t.note || '').slice(0, 500) || null, ref: (t.ref || '').slice(0, 80) || null,
      source: 'import',
    };
    items.push({ table: 'transactions', rec });
    if (typeof t.img === 'string' && t.img.startsWith('data:image/')) {
      try {
        const blob = await (await fetch(t.img)).blob();
        const id = uuid();
        items.push({ table: 'attachments', rec: { id, transaction_id: rec.id, storage_path: `${uid}/legacy/${id}.jpg`, mime_type: 'image/jpeg', size_bytes: blob.size, sha256: null, _blob: blob, _uploaded: false } });
      } catch { /* abaikan gambar rusak */ }
    }
  }
  return { items, skipped, txCount: items.filter(i => i.table === 'transactions').length };
}

export async function deleteLegacy() {
  localStorage.removeItem('do_tx'); localStorage.removeItem('do_acc');
  await new Promise(res => { const r = indexedDB.deleteDatabase(LEGACY_DB); r.onsuccess = r.onerror = r.onblocked = () => res(); });
}
