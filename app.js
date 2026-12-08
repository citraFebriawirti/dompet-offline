{
'use strict';
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rp = n => (n < 0 ? '−' : '') + 'Rp' + Math.abs(Math.round(n || 0)).toLocaleString('id-ID');
const pad = n => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const nowTime = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const thisMonth = () => today().slice(0, 7);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const fmtDay = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); };
const OUT_CATS = ['Makan & Minum', 'Transportasi', 'Belanja', 'Tagihan', 'Kesehatan', 'Pendidikan', 'Hiburan', 'Donasi & Sedekah', 'Top Up / Transfer', 'Lainnya'];
const IN_CATS = ['Gaji', 'Usaha / Proyek', 'Pemasukan Lain', 'Top Up / Transfer'];
const DEF_ACC = ['Tunai', 'BCA', 'Mandiri', 'BRI', 'BNI', 'BSI', 'GoPay', 'OVO', 'DANA', 'ShopeePay'];

/* ---------- Penyimpanan: IndexedDB, cadangan localStorage ---------- */
const DB = (() => {
  let db = null;
  const open = () => new Promise(res => {
    try {
      const r = indexedDB.open('dompet-offline', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('kv'); };
      r.onsuccess = () => { db = r.result; res(); };
      r.onerror = () => res();
    } catch { res(); }
  });
  const get = k => new Promise(res => {
    if (!db) { try { return res(JSON.parse(localStorage.getItem('do_' + k))); } catch { return res(null); } }
    const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result ?? null); q.onerror = () => res(null);
  });
  const set = (k, v) => new Promise(res => {
    if (!db) { try { localStorage.setItem('do_' + k, JSON.stringify(v)); } catch {} return res(); }
    const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = res;
  });
  return { open, get, set };
})();

const S = { tx: [], acc: [], editing: null, img: null, ocr: '', type: 'out' };
const save = () => Promise.all([DB.set('tx', S.tx), DB.set('acc', S.acc)]);

/* ---------- UI kecil ---------- */
let tT;
function toast(m) { const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(tT); tT = setTimeout(() => t.hidden = true, 2600); }
function ask(msg) {
  return new Promise(res => {
    $('#mTxt').textContent = msg; $('#modal').hidden = false;
    const done = v => { $('#modal').hidden = true; $('#mYes').onclick = $('#mNo').onclick = null; res(v); };
    $('#mYes').onclick = () => done(true); $('#mNo').onclick = () => done(false);
  });
}
let lastView = 'home';
function go(v) {
  if (v !== 'form') lastView = v;
  $$('.view').forEach(e => e.classList.toggle('on', e.id === 'v-' + v));
  $$('nav button').forEach(b => b.setAttribute('aria-current', b.dataset.go === v));
  window.scrollTo(0, 0);
  render();
}

/* ---------- Hitungan ---------- */
const total = t => (t.amount || 0) + (t.type === 'out' ? (t.fee || 0) : 0);
function accBalance(name) {
  const a = S.acc.find(x => x.name === name); let b = a ? a.start || 0 : 0;
  S.tx.forEach(t => { if (t.account === name) b += t.type === 'in' ? t.amount : -total(t); });
  return b;
}
function monthSum(m) {
  let i = 0, o = 0;
  S.tx.forEach(t => { if (t.date.startsWith(m)) t.type === 'in' ? i += t.amount : o += total(t); });
  return { i, o };
}
const sorted = () => [...S.tx].sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || '')));

/* ---------- Render ---------- */
function txRow(t) {
  const ini = (t.party || t.category || '?').trim().slice(0, 2).toUpperCase();
  return `<button class="tx" data-id="${esc(t.id)}"><span class="ic ${t.type === 'out' ? 'o' : ''}">${esc(ini)}</span>
  <span class="t"><b>${esc(t.party || t.category)}</b><span class="muted">${esc(t.category)} · ${esc(t.account)}${t.time ? ' · ' + esc(t.time) : ''}${t.img ? ' · ada bukti' : ''}</span></span>
  <span class="num ${t.type}">${t.type === 'in' ? '+' : '−'}${rp(total(t)).replace('−', '')}</span></button>`;
}
function grouped(list) {
  if (!list.length) return '<div class="empty">Belum ada transaksi. Coba scan bukti pembayaran pertama kamu.</div>';
  let out = '', day = '';
  list.forEach(t => { if (t.date !== day) { day = t.date; out += `<div class="day">${esc(fmtDay(day))}</div>`; } out += txRow(t); });
  return out;
}
function render() {
  const tot = S.acc.reduce((s, a) => s + accBalance(a.name), 0);
  const ms = monthSum(thisMonth());
  $('#hdrBal').textContent = rp(tot); $('#hdrIn').textContent = rp(ms.i); $('#hdrOut').textContent = rp(ms.o);

  $('#accList').innerHTML = S.acc.map(a => `<div class="card"><span class="muted">${esc(a.name)}</span><b class="num">${rp(accBalance(a.name))}</b></div>`).join('');
  $('#recent').innerHTML = grouped(sorted().slice(0, 6));

  const opts = S.acc.map(a => `<option>${esc(a.name)}</option>`).join('');
  const fa = $('#fAcc'), cur = fa.value; fa.innerHTML = '<option value="">Semua akun</option>' + opts; fa.value = cur;
  const q = $('#q').value.trim().toLowerCase(), fm = $('#fMonth').value, ft = $('#fType').value;
  const list = sorted().filter(t => (!fm || t.date.startsWith(fm)) && (!ft || t.type === ft) && (!fa.value || t.account === fa.value) &&
    (!q || [t.party, t.note, t.ref, t.category, t.account].join(' ').toLowerCase().includes(q)));
  $('#txList').innerHTML = grouped(list);

  const rm = $('#rMonth').value || thisMonth(), rs = monthSum(rm);
  $('#rIn').textContent = rp(rs.i); $('#rOut').textContent = rp(rs.o);
  $('#rNet').textContent = 'Selisih: ' + rp(rs.i - rs.o) + (rs.i ? ` · ${Math.round((rs.o / rs.i) * 100)}% pemasukan terpakai` : '');
  const cats = {};
  S.tx.forEach(t => { if (t.type === 'out' && t.date.startsWith(rm)) cats[t.category] = (cats[t.category] || 0) + total(t); });
  const ce = Object.entries(cats).sort((a, b) => b[1] - a[1]), mx = ce[0] ? ce[0][1] : 1;
  $('#rCats').innerHTML = ce.length ? ce.map(([c, v]) => `<div class="cat"><div class="row" style="flex-wrap:nowrap"><span>${esc(c)}</span><span class="num" style="text-align:right">${rp(v)} <span class="muted">${Math.round(v / rs.o * 100)}%</span></span></div><div class="bar"><i style="width:${(v / mx) * 100}%"></i></div></div>`).join('') : '<div class="empty">Tidak ada pengeluaran di bulan ini.</div>';
  const ac = {};
  S.tx.forEach(t => { if (t.date.startsWith(rm)) { const a = ac[t.account] ||= { i: 0, o: 0 }; t.type === 'in' ? a.i += t.amount : a.o += total(t); } });
  $('#rAcc').innerHTML = Object.keys(ac).length ? Object.entries(ac).map(([n, v]) => `<div class="row cat" style="flex-wrap:nowrap"><span>${esc(n)}</span><span class="num in" style="text-align:right">+${rp(v.i)}</span><span class="num out" style="text-align:right">−${rp(v.o).replace('−', '')}</span></div>`).join('') : '<div class="empty">—</div>';

  $('#accEdit').innerHTML = S.acc.map((a, i) => `<div class="row" style="margin-bottom:8px;flex-wrap:nowrap"><span style="flex:1 1 90px">${esc(a.name)}</span><input data-start="${i}" inputmode="numeric" value="${a.start ? a.start.toLocaleString('id-ID') : ''}" placeholder="Saldo awal" style="flex:1 1 120px"><button style="flex:none" class="dan" data-delacc="${i}" aria-label="Hapus akun ${esc(a.name)}">✕</button></div>`).join('');
}

/* ---------- Form transaksi ---------- */
function setType(t) {
  S.type = t;
  $$('[data-type]').forEach(b => b.setAttribute('aria-pressed', b.dataset.type === t));
  const cur = $('#category').value, list = t === 'in' ? IN_CATS : OUT_CATS;
  $('#category').innerHTML = list.map(c => `<option>${esc(c)}</option>`).join('');
  if (list.includes(cur)) $('#category').value = cur;
}
const numIn = el => toNumber(el.value) || 0;
function openForm(t = {}, title) {
  S.editing = t.id || null; S.img = t.img || null; S.ocr = t.ocr || '';
  $('#formTitle').textContent = title || (t.id ? 'Ubah transaksi' : 'Catat transaksi');
  $('#account').innerHTML = S.acc.map(a => `<option>${esc(a.name)}</option>`).join('');
  setType(t.type || 'out');
  $('#amount').value = t.amount ? t.amount.toLocaleString('id-ID') : '';
  $('#fee').value = t.fee ? t.fee.toLocaleString('id-ID') : '';
  $('#date').value = t.date || today(); $('#time').value = t.time || nowTime();
  if (t.account && !S.acc.some(a => a.name === t.account)) { S.acc.push({ name: t.account, start: 0 }); $('#account').innerHTML += `<option>${esc(t.account)}</option>`; }
  $('#account').value = t.account || S.acc[0]?.name || '';
  if (t.category) $('#category').value = t.category;
  $('#party').value = t.party || ''; $('#note').value = t.note || ''; $('#ref').value = t.ref || '';
  $('#fImg').hidden = !S.img; if (S.img) $('#fImg').src = S.img;
  $('#ocrBox').hidden = !S.ocr; $('#ocrTxt').textContent = S.ocr;
  $('#delBtn').hidden = !t.id;
  checkDup();
  go('form');
}
function checkDup() {
  const ref = $('#ref').value.trim(), amt = numIn($('#amount')), d = $('#date').value;
  const dup = S.tx.find(x => x.id !== S.editing && ((ref && x.ref === ref) || (!ref && amt && x.amount === amt && x.date === d && x.party && x.party === $('#party').value.trim())));
  $('#dupWarn').hidden = !dup;
  if (dup) $('#dupWarn').textContent = `Sepertinya sudah pernah dicatat: ${dup.party || dup.category}, ${rp(dup.amount)} pada ${dup.date}. Periksa lagi sebelum menyimpan.`;
}

/* ---------- Scan (OCR di perangkat) ---------- */
let worker = null;
async function getWorker(onProg) {
  if (worker) return worker;
  if (!window.Tesseract) throw new Error('Mesin OCR tidak termuat');
  worker = await Tesseract.createWorker(['ind', 'eng'], 1, {
    workerPath: 'vendor/worker.min.js', corePath: 'vendor/', langPath: 'lang', gzip: true, workerBlobURL: false,
    logger: m => onProg && onProg(m),
  });
  return worker;
}
function loadImg(file) {
  return new Promise((res, rej) => { const u = URL.createObjectURL(file), i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = u; });
}
// Perbesar, ubah ke abu-abu, naikkan kontras, dan balik warna bila tema gelap (umum di e-wallet)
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
function thumb(img) {
  const sc = Math.min(1, 900 / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.72);
}
async function scan(file) {
  if (!file || !/^image\//.test(file.type)) { toast('Pilih file gambar (PNG/JPG).'); return; }
  $('#scanState').hidden = false; const bar = $('#progBar'), txt = $('#progTxt');
  const prog = (p, m) => { bar.style.width = Math.round(p * 100) + '%'; txt.textContent = m; };
  try {
    prog(0.05, 'Membuka gambar…');
    const img = await loadImg(file), small = thumb(img), canvas = prep(img);
    const w = await getWorker(m => {
      if (m.status === 'recognizing text') prog(0.3 + m.progress * 0.7, `Membaca teks… ${Math.round(m.progress * 100)}%`);
      else prog(0.15, 'Menyiapkan mesin OCR (pertama kali agak lama)…');
    });
    const { data } = await w.recognize(canvas);
    prog(1, 'Selesai');
    const r = parseReceipt(data.text);
    const acc = r.source && (S.acc.find(a => a.name.toLowerCase() === r.source.toLowerCase())?.name || r.source);
    openForm({ ...r, account: acc || undefined, img: small, ocr: data.text, amount: r.amount || 0 },
      r.amount ? 'Periksa hasil scan' : 'Nominal tidak terbaca — isi manual');
    toast(r.amount ? `Terbaca ${rp(r.amount)}${r.source ? ' dari ' + r.source : ''}` : 'Teks terbaca, tapi nominal belum ketemu.');
  } catch (e) {
    console.error(e); toast('Gagal membaca gambar. Kamu tetap bisa isi manual.');
    openForm({}, 'Catat transaksi');
  } finally { $('#scanState').hidden = true; $('#file').value = ''; }
}

/* ---------- Cadangan ---------- */
function download(name, text, type) {
  try {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
  } catch {}
  const o = $('#expOut'); o.hidden = false; o.value = text.length > 200000 ? text.slice(0, 200000) + '\n…(terpotong)' : text;
}
const csvCell = v => /[",\n;]/.test(String(v ?? '')) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v ?? '');

/* ---------- Event ---------- */
document.addEventListener('click', async e => {
  const b = e.target.closest('button,[data-go]'); if (!b) return;
  if (b.dataset.go) go(b.dataset.go);
  else if ('new' in b.dataset) openForm({});
  else if ('back' in b.dataset) go(lastView);
  else if (b.dataset.type) setType(b.dataset.type);
  else if (b.dataset.id) { const t = S.tx.find(x => x.id === b.dataset.id); if (t) openForm(t); }
  else if (b.dataset.delacc) {
    const a = S.acc[+b.dataset.delacc], used = S.tx.some(t => t.account === a.name);
    if (await ask(used ? `Akun ${a.name} masih dipakai di transaksi. Tetap hapus dari daftar? Transaksinya tidak ikut terhapus.` : `Hapus akun ${a.name}?`)) { S.acc.splice(+b.dataset.delacc, 1); await save(); render(); }
  }
});
$('#form').addEventListener('submit', async e => {
  e.preventDefault();
  const amount = numIn($('#amount'));
  if (!amount) { toast('Nominal belum diisi.'); $('#amount').focus(); return; }
  const t = { id: S.editing || uid(), type: S.type, amount, fee: numIn($('#fee')), date: $('#date').value, time: $('#time').value,
    account: $('#account').value, category: $('#category').value, party: $('#party').value.trim(), note: $('#note').value.trim(),
    ref: $('#ref').value.trim(), img: S.img, ocr: S.ocr, created: S.editing ? (S.tx.find(x => x.id === S.editing)?.created || Date.now()) : Date.now() };
  const i = S.tx.findIndex(x => x.id === t.id); i >= 0 ? S.tx[i] = t : S.tx.push(t);
  await save(); toast('Tersimpan'); go(lastView === 'scan' ? 'home' : lastView);
});
$('#delBtn').addEventListener('click', async () => {
  if (!(await ask('Hapus transaksi ini? Tindakan ini tidak bisa dibatalkan.'))) return;
  S.tx = S.tx.filter(x => x.id !== S.editing); await save(); toast('Transaksi dihapus'); go(lastView);
});
['#amount', '#fee'].forEach(s => $(s).addEventListener('input', e => { const n = toNumber(e.target.value); e.target.value = n ? n.toLocaleString('id-ID') : ''; checkDup(); }));
['#ref', '#date', '#party'].forEach(s => $(s).addEventListener('input', checkDup));
['#q', '#fMonth', '#fType', '#fAcc', '#rMonth'].forEach(s => $(s).addEventListener('input', render));
$('#file').addEventListener('change', e => scan(e.target.files[0]));
const drop = $('#drop');
drop.addEventListener('dragover', e => { e.preventDefault(); drop.style.borderColor = 'var(--in)'; });
drop.addEventListener('dragleave', () => drop.style.borderColor = '');
drop.addEventListener('drop', e => { e.preventDefault(); drop.style.borderColor = ''; scan(e.dataTransfer.files[0]); });
document.addEventListener('paste', e => { const f = [...(e.clipboardData?.files || [])].find(f => /^image\//.test(f.type)); if (f) { go('scan'); scan(f); } });
$('#accEdit').addEventListener('change', async e => { const i = e.target.dataset.start; if (i != null) { S.acc[+i].start = toNumber(e.target.value) || 0; await save(); render(); } });
$('#addAcc').addEventListener('click', async () => {
  const n = $('#newAcc').value.trim(); if (!n) return;
  if (S.acc.some(a => a.name.toLowerCase() === n.toLowerCase())) { toast('Akun sudah ada'); return; }
  S.acc.push({ name: n, start: 0 }); $('#newAcc').value = ''; await save(); render();
});
$('#expJson').addEventListener('click', () => download(`dompet-offline-${today()}.json`, JSON.stringify({ app: 'dompet-offline', v: 1, acc: S.acc, tx: S.tx }), 'application/json'));
$('#expCsv').addEventListener('click', () => {
  const h = ['tanggal', 'jam', 'jenis', 'nominal', 'biaya', 'akun', 'kategori', 'penerima_pengirim', 'catatan', 'no_ref'];
  const rows = sorted().map(t => [t.date, t.time, t.type === 'in' ? 'pemasukan' : 'pengeluaran', t.amount, t.fee || 0, t.account, t.category, t.party, t.note, t.ref].map(csvCell).join(','));
  download(`dompet-offline-${today()}.csv`, '﻿' + [h.join(','), ...rows].join('\n'), 'text/csv');
});
$('#impJson').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (!Array.isArray(d.tx) || !Array.isArray(d.acc)) throw 0;
    if (!(await ask(`Pulihkan ${d.tx.length} transaksi dan ${d.acc.length} akun? Data sekarang akan diganti.`))) return;
    S.tx = d.tx; S.acc = d.acc; await save(); toast('Data dipulihkan'); render();
  } catch { toast('File cadangan tidak valid.'); } finally { e.target.value = ''; }
});
$('#wipe').addEventListener('click', async () => {
  if (!(await ask('Hapus SEMUA transaksi dan akun di perangkat ini? Pastikan sudah unduh cadangan.'))) return;
  S.tx = []; S.acc = DEF_ACC.map(name => ({ name, start: 0 })); await save(); toast('Semua data dihapus'); render();
});

/* ---------- Mulai ---------- */
(async () => {
  await DB.open();
  S.tx = (await DB.get('tx')) || [];
  S.acc = (await DB.get('acc')) || DEF_ACC.map(name => ({ name, start: 0 }));
  $('#rMonth').value = thisMonth();
  render();
  try { if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {}); } catch {}
})();
}
