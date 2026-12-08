// Scan bukti transaksi: gambar -> IndexedDB -> OCR lokal (Tesseract.js, offline) -> draft.
// Saat online: unggah ke private storage -> Edge Function AI -> draft diperkaya.
// Hasil OCR/AI SELALU draft; transaksi final hanya dibuat setelah user menekan "Konfirmasi & simpan".
import * as DB from './db.js';
import { sb, configured, hasLiveSession } from './auth.js';
import { CONFIG } from './config.js';
import { uuid, sha256Hex } from './utils.js';

const MAX_BYTES = 15 * 1024 * 1024;

let worker = null, workerPromise = null;
export const ocrState = { ready: false, loading: false, error: null };

export function getWorker(onProg) {
  if (worker) return Promise.resolve(worker);
  if (workerPromise) return workerPromise;
  if (!window.Tesseract) return Promise.reject(new Error('Mesin OCR tidak termuat'));
  ocrState.loading = true;
  workerPromise = Tesseract.createWorker(['ind', 'eng'], 1, {
    workerPath: 'vendor/worker.min.js', corePath: 'vendor/', langPath: 'lang', gzip: true, workerBlobURL: false,
    logger: m => onProg && onProg(m),
  }).then(w => { worker = w; ocrState.ready = true; ocrState.loading = false; return w; },
    e => { workerPromise = null; ocrState.loading = false; ocrState.error = e.message || String(e); throw e; });
  return workerPromise;
}

export function validate(file) {
  if (!file) throw new Error('Tidak ada file.');
  if (!/^image\//.test(file.type)) throw new Error('File harus berupa gambar (JPG/PNG/WebP).');
  if (file.size > MAX_BYTES) throw new Error('Ukuran gambar maksimal 15 MB.');
}

function loadImg(file) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(file), i = new Image();
    i.onload = () => { URL.revokeObjectURL(u); res(i); };
    i.onerror = () => { URL.revokeObjectURL(u); rej(new Error('Gambar tidak bisa dibuka.')); };
    i.src = u;
  });
}

// Perbesar, abu-abu, kontras, dan balik warna bila tema gelap (umum di e-wallet).
function prep(img) {
  const sc = Math.min(2, 2000 / Math.max(img.width, img.height)) || 1;
  const c = document.createElement('canvas'); c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
  const x = c.getContext('2d'); x.drawImage(img, 0, 0, c.width, c.height);
  const d = x.getImageData(0, 0, c.width, c.height), p = d.data; let sum = 0;
  for (let i = 0; i < p.length; i += 4) { const g = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2]; p[i] = p[i + 1] = p[i + 2] = g; sum += g; }
  const inv = sum / (p.length / 4) < 110;
  for (let i = 0; i < p.length; i += 4) { let g = p[i]; if (inv) g = 255 - g; g = Math.max(0, Math.min(255, (g - 128) * 1.35 + 128)); p[i] = p[i + 1] = p[i + 2] = g; }
  x.putImageData(d, 0, 0); return c;
}

function toJpeg(img, maxSide = 1600, q = 0.82) {
  const sc = Math.min(1, maxSide / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return new Promise(res => c.toBlob(res, 'image/jpeg', q));
}

export async function createDraft(file, onProg = () => {}) {
  validate(file);
  onProg(0.05, 'Membuka gambar…');
  const [sha, img] = await Promise.all([sha256Hex(file), loadImg(file)]);
  const blob = await toJpeg(img);
  const draft = {
    id: uuid(), created_at: new Date().toISOString(), sha256: sha, _blob: blob, mime_type: 'image/jpeg', size_bytes: blob.size,
    status: 'ocr', ocr_text: '', local: null, ai: null, storage_path: null, uploaded: false, error: null, ocr_error: null,
  };
  await DB.put('scan_drafts', draft); // gambar tersimpan dulu agar tidak hilang saat offline

  try {
    const w = await getWorker(m => {
      if (m.status === 'recognizing text') onProg(0.3 + m.progress * 0.6, `Membaca teks di perangkat… ${Math.round(m.progress * 100)}%`);
      else onProg(0.15, 'Menyiapkan mesin OCR lokal (pertama kali agak lama)…');
    });
    const { data } = await w.recognize(prep(img));
    draft.ocr_text = data.text || '';
    draft.local = window.parseReceipt ? window.parseReceipt(draft.ocr_text) : null;
  } catch (e) {
    draft.ocr_error = 'OCR lokal tidak tersedia: ' + (e.message || e);
  }
  draft.status = configured ? 'pending_cloud_processing' : 'ready';
  await DB.put('scan_drafts', draft);
  onProg(1, 'Selesai');
  return draft;
}

// Unggah ke private storage + panggil Edge Function AI. Aman dipanggil ulang.
export async function cloudProcess(draftId, uid, categoryNames = []) {
  let draft = await DB.get('scan_drafts', draftId);
  if (!draft || !configured || !navigator.onLine || !(await hasLiveSession())) return draft;
  draft.status = 'cloud_processing'; draft.error = null;
  await DB.put('scan_drafts', draft);
  try {
    if (!draft.uploaded) {
      const path = `${uid}/scans/${draft.id}.jpg`;
      const { error } = await sb.storage.from(CONFIG.receiptBucket).upload(path, draft._blob, { contentType: 'image/jpeg', upsert: true });
      if (error) throw error;
      draft.storage_path = path; draft.uploaded = true;
      await DB.put('scan_drafts', draft);
    }
    const { data, error } = await sb.functions.invoke(CONFIG.aiFunction, {
      body: { storage_path: draft.storage_path, ocr_text: (draft.ocr_text || '').slice(0, 8000), categories: categoryNames.slice(0, 60) },
    });
    if (error) throw error;
    if (!data?.result) throw new Error(data?.error || 'Respons AI kosong');
    draft = { ...(await DB.get('scan_drafts', draftId)), ai: data.result, scan_job_id: data.scan_job_id || null, status: 'ai_done', error: null };
  } catch (e) {
    draft = { ...(await DB.get('scan_drafts', draftId)), status: 'ai_failed', error: await errText(e) };
  }
  await DB.put('scan_drafts', draft);
  return draft;
}

async function errText(e) {
  try { if (e?.context?.json) { const j = await e.context.json(); if (j?.error) return j.error; } } catch {}
  return e?.message || String(e);
}

// Dipanggil sync engine saat online: proses draft yang tertunda karena offline.
export async function processPending(uid, categoryNames) {
  const drafts = (await DB.all('scan_drafts')).filter(d => d.status === 'pending_cloud_processing');
  for (const d of drafts) await cloudProcess(d.id, uid, categoryNames);
  return drafts.length;
}

export async function discard(id) {
  const d = await DB.get('scan_drafts', id);
  await DB.del('scan_drafts', id);
  if (d?.uploaded && d.storage_path && sb && navigator.onLine) sb.storage.from(CONFIG.receiptBucket).remove([d.storage_path]).catch(() => {});
}

const norm = s => String(s || '').trim().toLowerCase();

// Gabungkan hasil AI (prioritas) dan OCR lokal menjadi nilai form. Field yang tidak terbaca dibiarkan kosong.
export function mergeFields(draft, categories, wallets) {
  const L = draft.local || {}, A = draft.ai || {};
  const src = {};
  const pick = (key, a, l) => {
    if (a !== null && a !== undefined && a !== '') { src[key] = 'AI'; return a; }
    if (l !== null && l !== undefined && l !== '' && l !== 0) { src[key] = 'OCR'; return l; }
    return null;
  };
  const dir = A.transaction_direction === 'income' || A.transaction_direction === 'expense' ? A.transaction_direction : null;
  const type = dir || (L.type === 'in' ? 'income' : 'expense');
  const toInt = v => (v === null || v === undefined || v === '' ? null : Number.isFinite(+v) ? Math.trunc(+v) : null);
  const v = {
    type,
    amount: pick('amount', toInt(A.total_amount), L.amount),
    fee: pick('fee', toInt(A.fee_amount), L.fee),
    date: pick('date', A.transaction_date, L.date),
    time: pick('time', A.transaction_time, L.time),
    party: pick('party', A.merchant || A.counterparty, L.party),
    ref: pick('ref', A.reference_number, L.ref),
    note: pick('note', null, L.note),
  };
  const catName = pick('category', A.suggested_category, L.category);
  const cat = categories.find(c => c.type === type && norm(c.name) === norm(catName));
  v.category_id = cat ? cat.id : null;
  if (!cat) delete src.category;
  const walletHint = [A.payment_method, L.source].filter(Boolean).map(norm);
  const w = wallets.find(w => walletHint.some(h => h && (norm(w.name) === h || h.includes(norm(w.name)) || norm(w.name).includes(h))));
  v.wallet_id = w ? w.id : null;
  if (w) src.wallet = A.payment_method && norm(A.payment_method).includes(norm(w.name)) ? 'AI' : 'OCR';
  return { values: v, sources: src, documentType: A.document_type || null, items: Array.isArray(A.items) ? A.items : [], notTransaction: A.document_type === 'not_a_transaction' };
}
