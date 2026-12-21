// UI utama. Data selalu dibaca dari IndexedDB (local-first); sync berjalan di latar belakang.
import { $, $$, esc, rp, parseAmount, fmtInput, today, nowTime, thisMonth, fmtDay, fmtShort, fmtDateTime, uuid, debounce } from './utils.js';
import * as DB from './db.js';
import * as Auth from './auth.js';
import * as Repo from './repo.js';
import * as Sync from './sync.js';
import * as Scanner from './scanner.js';
import * as F from './finance.js';
import * as Legacy from './legacy.js';
import * as Charts from './charts.js';
import { CONFIG } from './config.js';

const WALLET_TYPES = { cash: 'Tunai', bank: 'Rekening bank', ewallet: 'E-wallet', savings: 'Tabungan / simpanan', other: 'Lainnya' };
// Ikon per jenis dompet (garis, mengikuti warna teks)
const WALLET_ICONS = {
  cash: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><circle cx="12" cy="12" r="2.6"/><path d="M6 12h.01M18 12h.01"/>',
  bank: '<path d="M3 9.5 12 4l9 5.5z"/><path d="M5.5 12.5V17M10 12.5V17M14 12.5V17M18.5 12.5V17M3.5 20h17"/>',
  ewallet: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.8"/><path d="M10.5 5.5h3M9.8 13l1.7 1.7 3-3.2"/>',
  savings: '<path d="M4.5 11.5c0-3.3 3.1-5.5 7-5.5 1.2 0 2.3.2 3.3.6L17.5 5v3.2c.9.7 1.5 1.5 1.9 2.4H21v4h-2.1c-.5.8-1.2 1.5-2.1 2V19.500h-3v-1.700a11 11 0 0 1-4 0v1.700h-3v-2.900c-1.500-1.200-2.300-2.900-2.300-5.100z"/><path d="M9.500 9.300c1.200-.4 2.500-.4 3.700 0M15.800 11.300h.01M4.600 11.800C3.300 11.800 2.500 11 2.500 9.800"/>',
  other: '<path d="M4 7.500h14.500A1.500 1.500 0 0 1 20 9v9a2 2 0 0 1-2 2H5.500A2.500 2.500 0 0 1 3 17.500V6.500A2.500 2.500 0 0 1 5.500 4H17"/><path d="M20 11.500h-3.500a2 2 0 0 0 0 4H20"/>',
};
const walletIcon = type => { const k = WALLET_ICONS[type] ? type : 'other'; return `<span class="wic ${k}" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${WALLET_ICONS[k]}</svg></span>`; };
const DEFAULT_CATS = {
  expense: ['Makan & Minum', 'Transportasi', 'Belanja', 'Tagihan', 'Kesehatan', 'Pendidikan', 'Hiburan', 'Donasi & Sedekah', 'Lainnya'],
  income: ['Gaji', 'Usaha / Proyek', 'Pemasukan Lain'],
};
const DOC_LABEL = { receipt: 'Struk belanja', bank_transfer: 'Bukti transfer', ewallet_payment: 'Pembayaran e-wallet', invoice: 'Invoice / nota', other_payment: 'Bukti pembayaran', not_a_transaction: 'Bukan bukti transaksi' };

const S = {
  user: null, view: 'home', lastView: 'home', syncStatus: Sync.status(),
  d: { profile: null, wallets: [], categories: [], transactions: [], transfers: [], budgets: [], budget_items: [], attachments: [], drafts: [] },
  edit: { tx: null, type: 'expense', draft: null, transfer: null, wallet: null, budget: null },
  legacy: null,
  peek: false, // nominal simpanan sedang ditampilkan? Sengaja tidak disimpan: selalu mulai tersembunyi.
};
const syncOn = () => Repo.isSyncEnabled();

/* ================= UI kecil ================= */
let toastT;
function toast(m, ms = 2800) { const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, ms); }
function ask(msg, yes = 'Ya') {
  return new Promise(res => {
    $('#mTxt').textContent = msg; $('#mYes').textContent = yes; $('#modal').hidden = false; $('#mNo').focus();
    const done = v => { $('#modal').hidden = true; $('#mYes').onclick = $('#mNo').onclick = null; res(v); };
    $('#mYes').onclick = () => done(true); $('#mNo').onclick = () => done(false);
  });
}
const walletName = id => S.d.wallets.find(w => w.id === id)?.name || S.allWallets?.find(w => w.id === id)?.name || '(dompet terhapus)';
const catName = id => (id ? S.d.categories.find(c => c.id === id)?.name || S.allCats?.find(c => c.id === id)?.name || 'Tanpa kategori' : 'Tanpa kategori');
const activeWallets = () => S.d.wallets.filter(w => !w.archived).sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0) || a.name.localeCompare(b.name));
// Pengeluaran & pemasukan hanya boleh memakai dompet harian; simpanan lewat transfer.
const spendWallets = () => F.dailyWallets(activeWallets());
/* ---------- Simpanan tersembunyi ---------- */
const EYE = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18M10.6 5.1A10.6 10.6 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.2M6.6 6.6A17.4 17.4 0 0 0 2 12s3.5 7 10 7a10.4 10.4 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
const MASK = 'Rp ••••••';
const savingsId = id => F.isSavings(S.d.wallets.find(w => w.id === id));
const isSecret = r => !S.peek && [r.wallet_id, r.from_wallet_id, r.to_wallet_id].some(savingsId); // transaksi / transfer
const secretRp = (hide, n) => (hide ? MASK : rp(n));
const eyeBtn = () => `<button type="button" class="eye" data-peek aria-pressed="${S.peek}" aria-label="${S.peek ? 'Sembunyikan' : 'Tampilkan'} nominal simpanan">${S.peek ? EYE_OFF : EYE}</button>`;
const COPY = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11.500" height="11.500" rx="2.500"/><path d="M5.500 15H5a1.500 1.500 0 0 1-1.500-1.500V5A1.500 1.500 0 0 1 5 3.500h8.500A1.500 1.500 0 0 1 15 5v.500"/></svg>';
const copyBtn = w => `<button type="button" class="eye" data-copy="${esc(w.account_number)}" aria-label="Salin nomor ${esc(w.name)}" title="Salin nomor">${COPY}</button>`;
// Disalin tanpa spasi/titik/tanda hubung supaya langsung bisa ditempel di m-banking.
async function copyNumber(v) {
  const n = v.replace(/[ .-]/g, '');
  try { await navigator.clipboard.writeText(n); toast(`Nomor ${n} disalin`); }
  catch { toast('Gagal menyalin. Salin manual: ' + n, 5000); }
}
function setPeek(v) { S.peek = v; render(); }
// Membuka form simpanan ikut memperlihatkan nominalnya, jadi minta izin dulu.
async function allowPeek(secret) {
  if (!secret) return true;
  if (!(await ask('Nominal simpanan sedang disembunyikan. Tampilkan?', 'Tampilkan'))) return false;
  setPeek(true); return true;
}
function syncChip(r) {
  if (!r || !syncOn()) return '';
  if (r._sync === 'pending') return '<span class="chip mute">belum tersinkron</span>';
  if (r._sync === 'conflict') return '<span class="chip warn">konflik</span>';
  if (r._sync === 'failed') return '<span class="chip bad">gagal sinkron</span>';
  return '';
}
function timezones() {
  try { return Intl.supportedValuesOf('timeZone'); } catch { return ['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura', 'UTC']; }
}
function fillTz(sel, value) {
  const list = timezones(); if (!list.includes(value)) list.unshift(value);
  sel.innerHTML = list.map(z => `<option${z === value ? ' selected' : ''}>${esc(z)}</option>`).join('');
}

/* ================= Layar ================= */
function screen(name) {
  $('#v-auth').classList.toggle('on', name === 'auth');
  $('#v-onboard').classList.toggle('on', name === 'onboard');
  $('#app').hidden = name !== 'app';
  document.body.classList.toggle('noNav', name !== 'app');
}

function go(v) {
  if (!['form', 'transfer', 'wallets'].includes(v)) S.lastView = v;
  S.view = v;
  $$('main .view').forEach(e => e.classList.toggle('on', e.id === 'v-' + v));
  $$('nav.bottom button').forEach(b => b.setAttribute('aria-current', String(b.dataset.go === v)));
  window.scrollTo(0, 0);
  render();
}
const back = () => go(S.lastView || 'home');

/* ================= Data ================= */
async function reload() {
  if (!DB.isOpen()) return;
  const [profiles, wallets, categories, transactions, transfers, budgets, items, attachments, drafts] = await Promise.all(
    ['user_profile', 'wallets', 'categories', 'transactions', 'transfers', 'budgets', 'budget_items', 'attachments', 'scan_drafts'].map(s => DB.all(s)));
  S.allWallets = wallets; S.allCats = categories;
  S.d = {
    profile: profiles.find(p => p.id === S.user.id) || null,
    wallets: wallets.filter(F.alive), categories: categories.filter(F.alive), transactions: transactions.filter(F.alive),
    transfers: transfers.filter(F.alive), budgets: budgets.filter(F.alive), budget_items: items.filter(F.alive),
    attachments: attachments.filter(F.alive), drafts: drafts.sort((a, b) => b.created_at.localeCompare(a.created_at)),
  };
  render();
}
const reloadSoon = debounce(reload, 120);

/* ================= Render ================= */
function render() {
  if ($('#app').hidden) return;
  renderHeader();
  ({ home: renderHome, tx: renderTx, scan: renderScan, wallets: renderWallets, budgets: renderBudgets, report: renderReport, set: renderSettings }[S.view] || (() => {}))();
}

function renderHeader() {
  const { wallets, transactions, transfers } = S.d;
  const m = F.periodRange('month', today());
  const s = F.sumPeriod(transactions, m.start, m.end);
  const daily = F.dailyWallets(wallets);
  $('#hdrNote').textContent = daily.length < wallets.length ? 'Uang harian · di luar simpanan' : 'Total saldo semua dompet';
  $('#hdrBal').textContent = rp(F.totalBalance(daily, transactions, transfers));
  $('#hdrIn').textContent = rp(s.income); $('#hdrOut').textContent = rp(s.expense);
  // Sapaan dengan nama panggilan (kalau ada) + waktu setempat
  const h = new Date().getHours(), name = (S.d.profile?.display_name || '').trim();
  const salam = h >= 4 && h < 11 ? 'Selamat pagi' : h < 15 && h >= 11 ? 'Selamat siang' : h < 18 && h >= 15 ? 'Selamat sore' : 'Selamat malam';
  const hello = $('#hdrHello'), hk = salam + '|' + name;
  if (hello.dataset.k !== hk) hello.dataset.k = hk, hello.replaceChildren(document.createTextNode(salam + (name ? ', ' : '')), ...(name ? [Object.assign(document.createElement('b'), { textContent: name })] : []), Object.assign(document.createElement('span'), { className: 'wave', textContent: ' 👋' }));
  const t = today(), from = new Date(); from.setDate(from.getDate() - 29);
  const days = F.daysBetween(isoOf(from), t), series = F.balanceSeries(daily, transactions, transfers, days);
  Charts.sparkline($('#hdrSpark'), series);
  const dlt = series.at(-1) - series[0];
  $('#hdrTrend').textContent = (dlt > 0 ? '▲ ' : dlt < 0 ? '▼ ' : '') + Charts.rpShort(Math.abs(dlt)) + ' · 30 hari';
  renderSyncChip();
}

const isoOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const dParts = s => s.split('-').map(Number);
// Label sumbu (pendek) & judul tooltip (lengkap) untuk satu periode
function periodLabel(kind, r) {
  const [y, m, d] = dParts(r.start);
  if (kind === 'year') return { label: String(y), title: `Tahun ${y}` };
  if (kind === 'month') return { label: MON[m - 1], title: `${MON[m - 1]} ${y}` };
  if (kind === 'week') return { label: `${d}/${m}`, title: `${fmtShort(r.start)} – ${fmtShort(r.end)}` };
  return { label: `${d}/${m}`, title: fmtDay(r.start) };
}
function flowData(kind, ref, n) {
  return F.flowSeries(S.d.transactions, F.lastPeriods(kind, ref, n)).map(p => ({ ...p, ...periodLabel(kind, p) }));
}

function renderSyncChip() {
  const st = S.syncStatus, dot = $('#syncDot'), txt = $('#syncTxt');
  $('#offbar').hidden = navigator.onLine || $('#app').hidden;
  if (!syncOn()) { dot.className = 'dot busy'; txt.textContent = 'Mode lokal'; return; }
  const issues = st.failed + st.conflicts;
  if (!navigator.onLine) { dot.className = 'dot off'; txt.textContent = st.pending ? `Offline · ${st.pending}` : 'Offline'; }
  else if (st.needsLogin) { dot.className = 'dot off'; txt.textContent = 'Perlu login'; }
  else if (st.running) { dot.className = 'dot busy'; txt.textContent = 'Sinkron…'; }
  else if (issues) { dot.className = 'dot off'; txt.textContent = `⚠ ${issues} masalah`; }
  else if (st.pending) { dot.className = 'dot busy'; txt.textContent = `${st.pending} tertunda`; }
  else if (st.error) { dot.className = 'dot off'; txt.textContent = 'Gagal sinkron'; }
  else { dot.className = 'dot'; txt.textContent = 'Tersinkron'; }
}

// ---------- Aktivitas (transaksi + transfer) ----------
function activity() {
  const a = S.d.transactions.map(t => ({ kind: 'tx', date: t.date, time: t.time || '', at: t.created_at || '', r: t }))
    .concat(S.d.transfers.map(f => ({ kind: 'tr', date: f.date, time: f.time || '', at: f.created_at || '', r: f })));
  return a.sort((x, y) => (y.date + y.time + y.at).localeCompare(x.date + x.time + x.at));
}
function rowHtml(it) {
  if (it.kind === 'tr') {
    const f = it.r;
    return `<button class="tx" data-transfer="${esc(f.id)}"><span class="ic t">⇄</span>
      <span class="t"><b>${esc(walletName(f.from_wallet_id))} → ${esc(walletName(f.to_wallet_id))}</b><span class="muted">Transfer${f.time ? ' · ' + esc(f.time) : ''}${f.note ? ' · ' + esc(f.note) : ''} ${syncChip(f)}</span></span>
      <span class="num trf">${secretRp(isSecret(f), f.amount)}</span></button>`;
  }
  const t = it.r, title = t.party || catName(t.category_id);
  const hasAtt = S.d.attachments.some(a => a.transaction_id === t.id);
  return `<button class="tx" data-tx="${esc(t.id)}"><span class="ic ${t.type === 'expense' ? 'o' : ''}">${esc(title.trim().slice(0, 2).toUpperCase())}</span>
    <span class="t"><b>${esc(title)}</b><span class="muted">${esc(catName(t.category_id))} · ${esc(walletName(t.wallet_id))}${t.time ? ' · ' + esc(t.time) : ''}${hasAtt ? ' · ada bukti' : ''} ${syncChip(t)}</span></span>
    <span class="num ${t.type === 'income' ? 'in' : 'out'}">${t.type === 'income' ? '+' : '−'}${secretRp(isSecret(t), t.type === 'income' ? t.amount : F.expenseTotal(t))}</span></button>`;
}
function grouped(list, emptyMsg) {
  if (!list.length) return `<div class="empty">${emptyMsg}</div>`;
  let out = '', day = '';
  for (const it of list) { if (it.date !== day) { day = it.date; out += `<div class="day">${esc(fmtDay(day))}</div>`; } out += rowHtml(it); }
  return out;
}

function renderHome() {
  const bal = F.walletBalances(S.d.wallets, S.d.transactions, S.d.transfers);
  const ws = [...spendWallets(), ...activeWallets().filter(F.isSavings)]; // harian dulu, simpanan di belakang
  // Tombol utama menutupi seluruh kartu; tombol mata & salin berada di atasnya (tombol tidak boleh bersarang).
  $('#accList').innerHTML = ws.length ? ws.map(w => {
    const sav = F.isSavings(w);
    return `<div class="card wcard"><button type="button" class="open" data-go="wallets" aria-label="Kelola dompet ${esc(w.name)}"></button>
      <div class="wtop">${walletIcon(w.type)}${sav ? eyeBtn() : ''}</div>
      <span class="wname" title="${esc(w.name)}">${esc(w.name)}</span>
      <div class="wno">${w.account_number ? `<span class="num">${esc(w.account_number)}</span>${copyBtn(w)}` : '<span>Tanpa nomor</span>'}</div>
      <b class="num">${secretRp(sav && !S.peek, bal.get(w.id))}</b><span class="muted small">${esc(WALLET_TYPES[w.type] || '')}</span></div>`;
  }).join('')
    : '<div class="empty">Belum ada dompet.</div>';
  Charts.flowColumns($('#homeFlow'), flowData('month', today(), 6));
  $('#recent').innerHTML = grouped(activity().slice(0, 8), 'Belum ada transaksi. Coba scan bukti pembayaran pertamamu.');

  const alerts = [];
  const t = today();
  for (const b of S.d.budgets.filter(b => b.period_start <= t && b.period_end >= t)) {
    const u = F.budgetUsage(b, S.d.budget_items, S.d.transactions);
    const bad = [u.total && { name: 'total', ...u.total }, ...u.lines.map(l => ({ name: catName(l.category_id), ...l }))].filter(x => x && (x.status === 'warn' || x.status === 'over'));
    for (const x of bad) alerts.push(`<div class="warn">Anggaran <b>${esc(b.name)}</b> (${esc(x.name)}): ${x.status === 'over' ? 'melebihi batas' : 'mendekati batas'} — terpakai ${rp(x.spent)} dari ${rp(x.limit)}. <button class="link" data-go="budgets">Lihat</button></div>`);
  }
  const pendingDrafts = S.d.drafts.length;
  if (pendingDrafts) alerts.push(`<div class="note">${pendingDrafts} draft scan menunggu konfirmasi. <button class="link" data-go="scan">Periksa</button></div>`);
  const st = S.syncStatus;
  if (syncOn() && st.failed + st.conflicts) alerts.push(`<div class="warn">${st.failed + st.conflicts} perubahan perlu ditinjau sebelum bisa disinkronkan. <button class="link" data-go="set">Tinjau</button></div>`);
  if (S.legacy && !S.legacyDone) alerts.push(`<div class="note">Ditemukan ${S.legacy.tx.length} transaksi dari aplikasi Dompet Offline versi lama di perangkat ini. <button class="link" data-go="set">Impor</button></div>`);
  $('#homeAlerts').innerHTML = alerts.join('');
}

function renderTx() {
  const fw = $('#fWallet'), cur = fw.value;
  fw.innerHTML = '<option value="">Semua dompet</option>' + S.d.wallets.map(w => `<option value="${esc(w.id)}">${esc(w.name)}</option>`).join('');
  fw.value = cur;
  const q = $('#q').value.trim().toLowerCase(), fm = $('#fMonth').value, ft = $('#fType').value, wid = fw.value;
  const list = activity().filter(it => {
    if (fm && !it.date.startsWith(fm)) return false;
    if (it.kind === 'tr') {
      const f = it.r;
      if (ft && ft !== 'transfer') return false;
      if (wid && f.from_wallet_id !== wid && f.to_wallet_id !== wid) return false;
      return !q || [walletName(f.from_wallet_id), walletName(f.to_wallet_id), f.note].join(' ').toLowerCase().includes(q);
    }
    const t = it.r;
    if (ft && t.type !== ft) return false;
    if (wid && t.wallet_id !== wid) return false;
    return !q || [t.party, t.note, t.ref, catName(t.category_id), walletName(t.wallet_id)].join(' ').toLowerCase().includes(q);
  });
  $('#txList').innerHTML = grouped(list, 'Tidak ada transaksi yang cocok.');
}

/* ================= Form transaksi / review scan ================= */
function setType(t) {
  S.edit.type = t;
  $$('[data-type]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.type === t)));
  $('#feeWrap').hidden = t !== 'expense';
  const cur = $('#category').value;
  const cats = S.d.categories.filter(c => c.type === t).sort((a, b) => a.name.localeCompare(b.name));
  $('#category').innerHTML = '<option value="">— Tanpa kategori —</option>' + cats.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
  if (cats.some(c => c.id === cur)) $('#category').value = cur;
}
function fillWalletSelect(sel, keepId, ws = activeWallets()) {
  const extra = keepId && !ws.some(w => w.id === keepId) ? S.d.wallets.filter(w => w.id === keepId) : [];
  sel.innerHTML = [...ws, ...extra].map(w => `<option value="${esc(w.id)}">${esc(w.name)}${w.archived ? ' (arsip)' : ''}</option>`).join('');
}

let imgUrl = null;
async function showImage(blob, att) {
  const img = $('#fImg');
  if (imgUrl) { URL.revokeObjectURL(imgUrl); imgUrl = null; }
  img.hidden = true;
  if (blob) { imgUrl = URL.createObjectURL(blob); img.src = imgUrl; img.hidden = false; return; }
  if (att && Auth.sb && navigator.onLine) {
    const { data } = await Auth.sb.storage.from(CONFIG.receiptBucket).createSignedUrl(att.storage_path, 300);
    if (data?.signedUrl) { img.src = data.signedUrl; img.hidden = false; }
  }
}

async function openTx(t = null, opts = {}) {
  const { draft = null, merged = null } = opts;
  if (!t && !spendWallets().length) { toast('Belum ada dompet harian. Tambahkan dompet selain jenis Tabungan dulu.', 4000); go('wallets'); return; }
  S.edit.tx = t?.id || null; S.edit.draft = draft?.id || null;
  const v = merged ? merged.values : t || {};
  $('#formTitle').textContent = draft ? 'Periksa hasil scan' : t ? 'Ubah transaksi' : 'Catat transaksi';
  $('#saveBtn').textContent = draft ? 'Konfirmasi & simpan' : 'Simpan';
  $('#delBtn').hidden = !t && !draft;
  $('#delBtn').textContent = draft ? 'Buang draft' : 'Hapus';
  fillWalletSelect($('#wallet'), v.wallet_id, spendWallets()); // transaksi lama di simpanan tetap bisa diedit
  setType(v.type || opts.type || 'expense');
  $('#amount').value = fmtInput(v.amount); $('#fee').value = fmtInput(v.fee);
  $('#date').value = v.date || (draft ? '' : today());
  $('#time').value = v.time || (draft || t ? '' : nowTime());
  $('#wallet').value = v.wallet_id || spendWallets()[0]?.id || '';
  $('#category').value = v.category_id || '';
  $('#party').value = v.party || ''; $('#note').value = v.note || ''; $('#ref').value = v.ref || '';
  $('#formErr').textContent = '';
  $$('[data-src]').forEach(e => { e.textContent = merged?.sources[e.dataset.src] ? ' · ' + merged.sources[e.dataset.src] : ''; });
  $('#formSync').innerHTML = t ? syncChip(t) : '';

  const info = $('#scanInfo');
  info.hidden = !draft;
  if (draft) {
    const parts = [];
    if (merged.documentType) parts.push(`<span class="chip">${esc(DOC_LABEL[merged.documentType] || merged.documentType)}</span>`);
    const aiTxt = { ai_done: '<span class="chip">Dianalisis AI</span>', ai_failed: '<span class="chip bad">AI gagal</span>', pending_cloud_processing: '<span class="chip mute">AI menunggu koneksi</span>', cloud_processing: '<span class="chip mute">AI sedang memproses</span>', ready: '<span class="chip mute">OCR lokal saja</span>' }[draft.status] || '';
    parts.push(aiTxt);
    let html = `<div class="row" style="gap:6px;margin-top:8px">${parts.join(' ')}</div>`;
    html += '<div class="note">Ini masih <b>draft</b>. Periksa dan koreksi setiap kolom — kolom yang tidak terbaca sengaja dibiarkan kosong. Label AI/OCR menunjukkan asal nilai.</div>';
    if (merged.notTransaction) html += '<div class="warn">AI menilai gambar ini bukan bukti transaksi. Pastikan sebelum menyimpan.</div>';
    if (draft.status === 'ai_failed') html += `<div class="warn">AI gagal: ${esc(draft.error || '')} <button type="button" class="link" data-ai-retry="${esc(draft.id)}">Coba lagi</button></div>`;
    if (draft.status === 'pending_cloud_processing' && navigator.onLine && syncOn()) html += `<div class="note"><button type="button" class="link" data-ai-retry="${esc(draft.id)}">Analisis dengan AI sekarang</button></div>`;
    if (draft.ocr_error) html += `<div class="warn">${esc(draft.ocr_error)}</div>`;
    if (merged.items.length) html += `<details><summary class="muted" style="cursor:pointer;margin-top:8px">${merged.items.length} item terbaca</summary><pre>${esc(merged.items.map(i => `${i.quantity ?? ''} ${i.name}  ${i.amount != null ? rp(i.amount) : ''}`).join('\n'))}</pre></details>`;
    info.innerHTML = html;
    $('#ocrBox').hidden = !draft.ocr_text; $('#ocrTxt').textContent = draft.ocr_text || '';
    await showImage(draft._blob);
  } else {
    $('#ocrBox').hidden = true;
    const att = t && S.d.attachments.find(a => a.transaction_id === t.id);
    await showImage(att?._blob, att);
  }
  if (S.view !== 'form') go('form');
  checkDup();
}

function checkDup() {
  const draft = S.edit.draft && S.d.drafts.find(d => d.id === S.edit.draft);
  const cand = { id: S.edit.tx, ref: $('#ref').value.trim(), amount: parseAmount($('#amount').value), date: $('#date').value, party: $('#party').value.trim(), sha256: draft?.sha256 };
  const dups = F.findDuplicates(cand, S.d.transactions, S.d.attachments);
  const box = $('#dupWarn');
  box.hidden = !dups.length;
  if (dups.length) {
    const d = dups[0], tx = d.tx;
    const why = { file: 'Gambar yang sama sudah pernah disimpan', ref: 'No. referensi sama dengan transaksi lain', match: 'Nominal, tanggal & penerima sama dengan transaksi lain' }[d.reason];
    box.textContent = `Kemungkinan duplikat — ${why}${tx ? `: ${tx.party || catName(tx.category_id)}, ${secretRp(isSecret(tx), tx.amount)} pada ${fmtShort(tx.date)}` : ''}. Periksa sebelum menyimpan.`;
  }
}

async function submitTx(e) {
  e.preventDefault();
  const err = m => { $('#formErr').textContent = m; };
  const amount = parseAmount($('#amount').value), fee = parseAmount($('#fee').value);
  const date = $('#date').value, time = $('#time').value, wallet_id = $('#wallet').value;
  if (!(amount > 0)) return err('Nominal harus lebih dari nol.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return err('Tanggal belum diisi.');
  if (!S.d.wallets.some(w => w.id === wallet_id)) return err('Pilih dompet.');
  if (fee < 0) return err('Biaya admin tidak valid.');
  const prev = S.edit.tx && S.d.transactions.find(t => t.id === S.edit.tx);
  if (savingsId(wallet_id) && prev?.wallet_id !== wallet_id) return err('Dompet simpanan hanya bisa dipakai lewat Transfer.');
  const type = S.edit.type;
  const rec = {
    id: S.edit.tx || uuid(), wallet_id, category_id: $('#category').value || null, type, amount, fee: type === 'expense' ? fee : 0,
    date, time: time || null, party: $('#party').value.trim() || null, note: $('#note').value.trim() || null, ref: $('#ref').value.trim() || null,
    source: S.edit.draft ? 'scan' : prev?.source || 'manual',
  };
  await Repo.save('transactions', rec);
  if (S.edit.draft) {
    const draft = await DB.get('scan_drafts', S.edit.draft);
    if (draft) {
      await Repo.save('attachments', {
        id: uuid(), transaction_id: rec.id, storage_path: draft.storage_path || `${S.user.id}/scans/${draft.id}.jpg`, mime_type: 'image/jpeg',
        size_bytes: draft.size_bytes, sha256: draft.sha256, _blob: draft._blob, _uploaded: !!draft.uploaded,
      });
      await DB.del('scan_drafts', draft.id); // file di storage tetap: kini menjadi bukti transaksi
    }
  }
  toast(S.edit.draft ? 'Transaksi dibuat dari hasil scan' : 'Tersimpan');
  S.edit.draft = null;
  if (syncOn()) Sync.schedule();
  await reload();
  go(S.lastView === 'scan' ? 'home' : S.lastView);
}

async function deleteTxOrDraft() {
  if (S.edit.draft) {
    if (!(await ask('Buang draft scan ini? Gambar juga dihapus.', 'Buang'))) return;
    await Scanner.discard(S.edit.draft); S.edit.draft = null; toast('Draft dibuang'); await reload(); go('scan'); return;
  }
  if (!(await ask('Hapus transaksi ini? Saldo dan laporan akan dihitung ulang.', 'Hapus'))) return;
  for (const a of S.d.attachments.filter(a => a.transaction_id === S.edit.tx)) await Repo.remove('attachments', a.id);
  await Repo.remove('transactions', S.edit.tx);
  toast('Transaksi dihapus'); if (syncOn()) Sync.schedule(); await reload(); back();
}

/* ================= Transfer ================= */
function openTransfer(f = null) {
  if (activeWallets().length < 2 && !f) { toast('Butuh minimal dua dompet untuk transfer.'); go('wallets'); return; }
  S.edit.transfer = f?.id || null;
  $('#trTitle').textContent = f ? 'Ubah transfer' : 'Transfer antar-dompet';
  fillWalletSelect($('#trFrom'), f?.from_wallet_id); fillWalletSelect($('#trTo'), f?.to_wallet_id);
  // Bawaan: dari dompet harian ke simpanan (menabung)
  const ws = activeWallets(), from = spendWallets()[0] || ws[0], rest = ws.filter(w => w !== from);
  $('#trFrom').value = f?.from_wallet_id || from?.id || '';
  $('#trTo').value = f?.to_wallet_id || (rest.find(F.isSavings) || rest[0])?.id || '';
  $('#trAmount').value = fmtInput(f?.amount); $('#trDate').value = f?.date || today(); $('#trTime').value = f?.time || (f ? '' : nowTime());
  $('#trNote').value = f?.note || ''; $('#trErr').textContent = ''; $('#trDel').hidden = !f;
  $('#trSync').innerHTML = f ? syncChip(f) : '';
  go('transfer');
}
async function submitTransfer(e) {
  e.preventDefault();
  const err = m => { $('#trErr').textContent = m; };
  const from = $('#trFrom').value, to = $('#trTo').value, amount = parseAmount($('#trAmount').value), date = $('#trDate').value;
  if (!from || !to) return err('Pilih dompet sumber dan tujuan.');
  if (from === to) return err('Dompet sumber dan tujuan tidak boleh sama.');
  if (!(amount > 0)) return err('Nominal harus lebih dari nol.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return err('Tanggal belum diisi.');
  if (![from, to].every(id => S.d.wallets.some(w => w.id === id))) return err('Dompet tidak ditemukan.');
  // Satu record = satu operasi outbox = satu baris atomik di server.
  await Repo.save('transfers', { id: S.edit.transfer || uuid(), from_wallet_id: from, to_wallet_id: to, amount, date, time: $('#trTime').value || null, note: $('#trNote').value.trim() || null });
  toast('Transfer tersimpan'); if (syncOn()) Sync.schedule(); await reload(); back();
}

/* ================= Scan ================= */
function renderScan() {
  const st = Scanner.ocrState;
  const txt = st.ready ? 'OCR lokal: siap (bisa offline)' : st.loading ? 'OCR lokal: memuat…' : st.error ? 'OCR lokal: gagal dimuat' : 'OCR lokal: belum dimuat';
  $('#ocrStatus').textContent = txt; $('#ocrStatus2') && ($('#ocrStatus2').textContent = txt);
  const label = { ocr: 'Membaca…', ready: 'Siap diperiksa', pending_cloud_processing: 'Menunggu koneksi untuk AI', cloud_processing: 'AI memproses…', ai_done: 'Siap diperiksa (AI)', ai_failed: 'AI gagal — bisa diperiksa manual' };
  $('#draftList').innerHTML = S.d.drafts.length ? S.d.drafts.map(d => {
    const amt = d.ai?.total_amount ?? d.local?.amount;
    const who = d.ai?.merchant || d.ai?.counterparty || d.local?.party || 'Bukti transaksi';
    return `<button class="tx" data-draft="${esc(d.id)}"><span class="ic">📄</span><span class="t"><b>${esc(who)}</b><span class="muted">${esc(fmtDateTime(d.created_at))} · ${esc(label[d.status] || d.status)}</span></span><span class="num">${amt ? rp(amt) : '—'}</span></button>`;
  }).join('') : '<div class="empty">Tidak ada draft.</div>';
}

async function openDraft(id) {
  const d = await DB.get('scan_drafts', id);
  if (!d) return;
  await openTx(null, { draft: d, merged: Scanner.mergeFields(d, S.d.categories, spendWallets()) });
}

const catNames = () => S.d.categories.map(c => c.name);
let scanning = false;
async function scan(file) {
  if (scanning) return;
  try { Scanner.validate(file); } catch (e) { toast(e.message); return; }
  scanning = true;
  $('#scanState').hidden = false;
  const prog = (p, m) => { $('#progBar').style.width = Math.round(p * 100) + '%'; $('#progTxt').textContent = m; };
  try {
    let d = await Scanner.createDraft(file, prog);
    if (syncOn() && navigator.onLine) {
      prog(0.95, 'Mengunggah ke penyimpanan privat & menganalisis dengan AI…');
      d = await Scanner.cloudProcess(d.id, S.user.id, catNames());
    }
    await reload();
    await openDraft(d.id);
    if (d.status === 'pending_cloud_processing') toast('Offline: hasil OCR lokal ditampilkan. AI diproses saat online.', 4000);
  } catch (e) {
    console.error(e); toast(e.message || 'Gagal membaca gambar.');
  } finally { scanning = false; $('#scanState').hidden = true; $('#file').value = ''; }
}

async function warmOcr() {
  Scanner.getWorker().then(() => { toast('OCR offline siap'); render(); }, e => toast('OCR gagal dimuat: ' + e.message));
  render();
}

/* ================= Dompet ================= */
function renderWallets() {
  const bal = F.walletBalances(S.d.wallets, S.d.transactions, S.d.transfers);
  const ws = [...S.d.wallets].sort((a, b) => Number(a.archived) - Number(b.archived) || a.name.localeCompare(b.name));
  $('#walletList').innerHTML = ws.length ? ws.map(w => {
    const sav = F.isSavings(w), hide = sav && !S.peek;
    const row = `<button class="tx" data-wallet="${esc(w.id)}">${walletIcon(w.type)}
    <span class="t"><b>${esc(w.name)}${w.archived ? ' <span class="chip mute">arsip</span>' : ''}</b><span class="muted">${esc(WALLET_TYPES[w.type] || w.type)}${w.account_number ? ` · <span class="num">${esc(w.account_number)}</span>` : ''} · saldo awal ${secretRp(hide, w.opening_balance)} ${syncChip(w)}</span></span>
    <span class="num">${secretRp(hide, bal.get(w.id))}</span></button>`;
    return `<div class="wrow">${row}${w.account_number ? copyBtn(w) : ''}${sav ? eyeBtn() : ''}</div>`;
  }).join('') : '<div class="empty">Belum ada dompet.</div>';
}
function editWallet(w = null) {
  S.edit.wallet = w?.id || null;
  $('#wTitle').textContent = w ? 'Ubah dompet' : 'Tambah dompet';
  $('#wName').value = w?.name || ''; $('#wType').value = w?.type || 'bank'; $('#wNo').value = w?.account_number || ''; $('#wOpen').value = fmtInput(w?.opening_balance);
  $('#wArch').checked = !!w?.archived; $('#wArchWrap').hidden = !w; $('#wDel').hidden = !w; $('#wCancel').hidden = !w; $('#wErr').textContent = '';
  if (w) $('#wForm').scrollIntoView({ behavior: 'smooth' });
}
async function submitWallet(e) {
  e.preventDefault();
  const name = $('#wName').value.trim();
  if (!name) { $('#wErr').textContent = 'Nama dompet wajib diisi.'; return; }
  if (S.d.wallets.some(w => w.id !== S.edit.wallet && w.name.toLowerCase() === name.toLowerCase())) { $('#wErr').textContent = 'Nama dompet sudah dipakai.'; return; }
  const account_number = $('#wNo').value.trim() || null;
  if (account_number && !/^[\d+][\d .-]{2,33}$/.test(account_number)) { $('#wErr').textContent = 'Nomor rekening/HP hanya boleh berisi angka (minimal 3), spasi, titik, atau tanda hubung.'; return; }
  const prev = S.edit.wallet && S.d.wallets.find(w => w.id === S.edit.wallet);
  await Repo.save('wallets', { id: S.edit.wallet || uuid(), name, type: $('#wType').value, account_number, currency: 'IDR', opening_balance: parseAmount($('#wOpen').value), archived: $('#wArch').checked, sort_order: prev?.sort_order ?? S.d.wallets.length });
  toast('Dompet tersimpan'); editWallet(null); if (syncOn()) Sync.schedule(); await reload();
}
async function deleteWallet() {
  const id = S.edit.wallet;
  const used = S.d.transactions.some(t => t.wallet_id === id) || S.d.transfers.some(f => f.from_wallet_id === id || f.to_wallet_id === id);
  if (used) { $('#wErr').textContent = 'Dompet ini sudah memiliki transaksi/transfer sehingga tidak bisa dihapus. Centang "Arsipkan" untuk menyembunyikannya.'; return; }
  if (!(await ask('Hapus dompet ini?', 'Hapus'))) return;
  await Repo.remove('wallets', id); editWallet(null); toast('Dompet dihapus'); if (syncOn()) Sync.schedule(); await reload();
}

/* ================= Anggaran ================= */
function monthBounds(m) { return F.periodRange('month', m + '-01'); }
function renderBudgets() {
  if (!$('#bMonth').value) $('#bMonth').value = thisMonth();
  const { start, end } = monthBounds($('#bMonth').value);
  const list = S.d.budgets.filter(b => b.period_start <= end && b.period_end >= start).sort((a, b) => a.period_start.localeCompare(b.period_start));
  const bar = x => `<div class="bar ${x.status}"><i style="width:${Math.min(100, x.limit ? (x.spent / x.limit) * 100 : 0)}%"></i></div>`;
  const label = x => `${rp(x.spent)} / ${rp(x.limit)} · ${x.remaining >= 0 ? 'sisa ' + rp(x.remaining) : '<b class="out">lebih ' + rp(-x.remaining) + '</b>'}`;
  $('#budgetList').innerHTML = list.length ? list.map(b => {
    const u = F.budgetUsage(b, S.d.budget_items, S.d.transactions);
    let html = `<div class="line"><div class="spread"><div><b>${esc(b.name)}</b> ${syncChip(b)}<div class="muted small">${esc(fmtShort(b.period_start))} – ${esc(fmtShort(b.period_end))} · peringatan ${b.alert_threshold}%</div></div><button class="sm none" data-budget="${esc(b.id)}">Ubah</button></div>`;
    if (u.total) html += `<div class="muted small" style="margin-top:6px">Total: ${label(u.total)}</div>${bar(u.total)}`;
    else html += `<div class="muted small" style="margin-top:6px">Total pengeluaran periode: ${rp(u.spentAll)}</div>`;
    for (const l of u.lines) html += `<div class="muted small" style="margin-top:6px">${esc(catName(l.category_id))}: ${label(l)}</div>${bar(l)}`;
    return html + '</div>';
  }).join('') : '<div class="empty">Belum ada anggaran untuk bulan ini.</div>';
}
function itemRow(it = {}) {
  const cats = S.d.categories.filter(c => c.type === 'expense').sort((a, b) => a.name.localeCompare(b.name));
  return `<div class="row" data-item="${esc(it.id || '')}" style="margin-top:6px;flex-wrap:nowrap">
    <select aria-label="Kategori">${cats.map(c => `<option value="${esc(c.id)}"${c.id === it.category_id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
    <input inputmode="numeric" data-money aria-label="Batas" placeholder="Batas (Rp)" value="${esc(fmtInput(it.limit_amount))}">
    <button type="button" class="none sm dan" data-rm-item aria-label="Hapus baris">✕</button></div>`;
}
function editBudget(b = null) {
  S.edit.budget = b?.id || null;
  const m = monthBounds($('#bMonth').value || thisMonth());
  $('#bTitle').textContent = b ? 'Ubah anggaran' : 'Anggaran baru';
  $('#bName').value = b?.name || ''; $('#bStart').value = b?.period_start || m.start; $('#bEnd').value = b?.period_end || m.end;
  $('#bTotal').value = fmtInput(b?.total_limit); $('#bThr').value = b?.alert_threshold || 80;
  const items = b ? S.d.budget_items.filter(i => i.budget_id === b.id) : [];
  $('#bItems').innerHTML = items.map(itemRow).join('');
  $('#bErr').textContent = ''; $('#bDel').hidden = !b; $('#bForm').hidden = false;
  $('#bForm').scrollIntoView({ behavior: 'smooth' });
}
async function submitBudget(e) {
  e.preventDefault();
  const err = m => { $('#bErr').textContent = m; };
  const name = $('#bName').value.trim(), s = $('#bStart').value, en = $('#bEnd').value;
  const total = parseAmount($('#bTotal').value), thr = Math.trunc(+$('#bThr').value || 80);
  if (!name) return err('Nama anggaran wajib diisi.');
  if (!s || !en || en < s) return err('Periode tidak valid.');
  if (thr < 1 || thr > 100) return err('Ambang peringatan harus 1–100%.');
  const rows = $$('#bItems [data-item]').map(r => ({ id: r.dataset.item || null, category_id: $('select', r).value, limit_amount: parseAmount($('input', r).value) }));
  if (rows.some(r => !(r.limit_amount > 0))) return err('Setiap batas kategori harus lebih dari nol.');
  if (new Set(rows.map(r => r.category_id)).size !== rows.length) return err('Kategori tidak boleh dobel.');
  if (!total && !rows.length) return err('Isi batas total atau minimal satu batas kategori.');
  const id = S.edit.budget || uuid();
  await Repo.save('budgets', { id, name, period_start: s, period_end: en, total_limit: total || null, alert_threshold: thr });
  const keep = new Set();
  for (const r of rows) { const rid = r.id || uuid(); keep.add(rid); await Repo.save('budget_items', { id: rid, budget_id: id, category_id: r.category_id, limit_amount: r.limit_amount }); }
  for (const old of S.d.budget_items.filter(i => i.budget_id === id && !keep.has(i.id))) await Repo.remove('budget_items', old.id);
  $('#bForm').hidden = true; toast('Anggaran tersimpan'); if (syncOn()) Sync.schedule(); await reload();
}
async function deleteBudget() {
  if (!(await ask('Hapus anggaran ini?', 'Hapus'))) return;
  for (const i of S.d.budget_items.filter(i => i.budget_id === S.edit.budget)) await Repo.remove('budget_items', i.id);
  await Repo.remove('budgets', S.edit.budget);
  $('#bForm').hidden = true; toast('Anggaran dihapus'); if (syncOn()) Sync.schedule(); await reload();
}

/* ================= Laporan ================= */
function renderReport() {
  if (!$('#rDate').value) $('#rDate').value = today();
  const kind = $('#rKind').value, ref = $('#rDate').value;
  const { start, end } = F.periodRange(kind, ref), prev = F.previousRange(kind, ref);
  const cur = F.sumPeriod(S.d.transactions, start, end), old = F.sumPeriod(S.d.transactions, prev.start, prev.end);
  $('#rRange').textContent = start === end ? fmtDay(start) : `${fmtShort(start)} – ${fmtShort(end)}`;
  $('#rIn').textContent = rp(cur.income); $('#rOut').textContent = rp(cur.expense);
  const cmp = (a, b) => (!b ? (a ? 'baru di periode ini' : '—') : `${a >= b ? '▲' : '▼'} ${Math.abs(Math.round(((a - b) / b) * 100))}% vs periode lalu`);
  $('#rInCmp').textContent = cmp(cur.income, old.income); $('#rOutCmp').textContent = cmp(cur.expense, old.expense);
  $('#rNet').textContent = 'Selisih: ' + rp(cur.net) + (cur.income ? ` · ${Math.round((cur.expense / cur.income) * 100)}% pemasukan terpakai` : '');

  const st = S.syncStatus, stale = $('#rStale');
  const old1h = !st.lastSync || Date.now() - new Date(st.lastSync).getTime() > 3600_000;
  stale.hidden = !syncOn() || (navigator.onLine && !st.pending && !old1h);
  stale.textContent = `Dihitung dari data di perangkat ini. ${!navigator.onLine ? 'Kamu offline — ' : ''}data mungkin belum mencakup perubahan terbaru dari perangkat lain. Sinkron terakhir: ${fmtDateTime(st.lastSync)}.`;

  // Tren saldo: harian (tahun → akhir tiap bulan), tidak melewati hari ini
  const t = today();
  let pts = [];
  if (kind === 'year') {
    pts = F.lastPeriods('month', end, 12).filter(r => r.start <= t).map(r => ({ d: r.end < t ? r.end : t, label: MON[dParts(r.start)[1] - 1], title: `Akhir ${MON[dParts(r.start)[1] - 1]} ${dParts(r.start)[0]}` }));
  } else {
    let from = start;
    if (kind === 'day') { const [y, m, d] = dParts(ref); from = isoOf(new Date(y, m - 1, d - 13)); }
    pts = F.daysBetween(from, end < t ? end : t).map(d => ({ d, label: `${dParts(d)[2]}/${dParts(d)[1]}`, title: fmtDay(d) }));
  }
  const bvals = F.balanceSeries(F.dailyWallets(S.d.wallets), S.d.transactions, S.d.transfers, pts.map(p => p.d));
  $('#rBalNote').textContent = pts.length ? `${S.d.wallets.some(F.isSavings) ? 'Uang harian, di luar simpanan' : 'Total saldo semua dompet'}${kind === 'day' ? ' · 14 hari terakhir' : kind === 'year' ? ' · akhir tiap bulan' : ''}` : '';
  Charts.balanceArea($('#rBalChart'), pts.map((p, i) => ({ label: p.label, title: p.title, value: bvals[i] })));

  const n = { day: 7, week: 6, month: 6, year: 5 }[kind];
  $('#rFlowNote').textContent = `${n} ${({ day: 'hari', week: 'minggu', month: 'bulan', year: 'tahun' })[kind]} terakhir · ketuk batang untuk detail`;
  Charts.flowColumns($('#rFlowChart'), flowData(kind, ref, n));

  const cats = F.expenseByCategory(S.d.transactions, start, end), mx = cats[0]?.[1] || 1;
  $('#rCats').innerHTML = cats.length ? cats.map(([c, v]) => `<div class="line"><div class="spread"><span>${esc(catName(c))}</span><span class="num">${rp(v)} <span class="muted">${cur.expense ? Math.round((v / cur.expense) * 100) : 0}%</span></span></div><div class="bar"><i style="width:${(v / mx) * 100}%"></i></div></div>`).join('')
    : '<div class="empty">Tidak ada pengeluaran di periode ini.</div>';

  const bal = F.walletBalances(S.d.wallets, S.d.transactions, S.d.transfers), flows = F.walletFlows(S.d.transactions, S.d.transfers, start, end);
  // Jumlah transfer dompet harian juga disamarkan bila di dalamnya ada transfer simpanan
  const secretTr = new Set(S.d.transfers.filter(f => f.date >= start && f.date <= end && isSecret(f)).flatMap(f => [f.from_wallet_id, f.to_wallet_id]));
  $('#rWallets').innerHTML = S.d.wallets.length ? S.d.wallets.map(w => {
    const f = flows.get(w.id) || { income: 0, expense: 0, tin: 0, tout: 0 };
    const sav = F.isSavings(w), hide = sav && !S.peek, hideTr = hide || secretTr.has(w.id);
    return `<div class="line"><div class="spread"><b>${esc(w.name)}</b><span class="num${sav ? ' sav inl' : ''}">${secretRp(hide, bal.get(w.id))}${sav ? eyeBtn() : ''}</span></div>
      <div class="muted small">Masuk <span class="in num">${secretRp(hide, f.income)}</span> · Keluar <span class="out num">${secretRp(hide, f.expense)}</span> · Transfer masuk ${secretRp(hideTr, f.tin)} · keluar ${secretRp(hideTr, f.tout)}</div></div>`;
  }).join('') : '<div class="empty">—</div>';

  const trs = S.d.transfers.filter(f => f.date >= start && f.date <= end).sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || '')));
  $('#rTransfers').innerHTML = trs.length ? trs.map(f => rowHtml({ kind: 'tr', r: f })).join('') : '<div class="empty">Tidak ada transfer di periode ini.</div>';
}

/* ================= Pengaturan ================= */
async function renderSettings() {
  const p = S.d.profile || {};
  $('#setAccount').textContent = S.user.local ? 'Mode lokal — data hanya tersimpan di perangkat ini, tanpa sinkronisasi.' : `Masuk sebagai ${S.user.email}${S.user.offline ? ' (sesi offline)' : ''}`;
  if (document.activeElement?.closest('#pForm') == null) { $('#pName').value = p.display_name || ''; fillTz($('#pTz'), p.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Jakarta'); }

  const st = S.syncStatus;
  $('#syncNow').hidden = !syncOn();
  $('#syncPanel').innerHTML = !syncOn() ? 'Sinkronisasi nonaktif (mode lokal).' : [
    `Status: ${!navigator.onLine ? 'offline' : st.running ? 'menyinkronkan…' : st.needsLogin ? 'sesi kedaluwarsa — silakan keluar lalu login lagi' : 'online'}`,
    `Sinkron terakhir: ${fmtDateTime(st.lastSync)}`,
    `Perubahan tertunda: ${st.pending}`,
    `Realtime: ${st.realtime ? 'aktif' : 'tidak aktif'}`,
    st.error ? `<span class="out">Error terakhir: ${esc(st.error)}</span>` : '',
  ].filter(Boolean).join('<br>');
  const issues = syncOn() ? await Sync.issues() : [];
  const tname = { wallets: 'Dompet', categories: 'Kategori', transactions: 'Transaksi', transfers: 'Transfer', budgets: 'Anggaran', budget_items: 'Item anggaran', attachments: 'Bukti', profiles: 'Profil' };
  $('#issueList').innerHTML = issues.map(o => {
    const loc = ({ wallets: S.allWallets, categories: S.allCats }[o.table] || []).find(r => r.id === o.record_id)
      || S.d.transactions.find(r => r.id === o.record_id) || S.d.transfers.find(r => r.id === o.record_id) || {};
    const src = o.data && Object.keys(o.data).length ? o.data : loc;
    const desc = (o.kind === 'delete' ? 'hapus · ' : '') + (src.name || src.party || (src.amount ? rp(src.amount) : '') || o.record_id.slice(0, 8));
    if (o.status === 'conflict') {
      const sv = o.server || {};
      return `<div class="warn"><b>Konflik ${esc(tname[o.table] || o.table)}</b>: ${esc(desc)}. Data ini diubah di perangkat lain${sv.deleted_at ? ' (dan sudah dihapus di sana)' : ''}.
        <div class="muted small">Versi saya: ${esc(summ(o.data))}<br>Versi server: ${esc(summ(sv))}</div>
        <div class="row" style="margin-top:6px"><button class="sm" data-keep-mine="${esc(o.op_id)}">${sv.deleted_at ? 'Simpan versi saya sebagai baru' : 'Pakai versi saya'}</button><button class="sm" data-use-server="${esc(o.op_id)}">Pakai versi server</button></div></div>`;
    }
    return `<div class="warn"><b>Gagal sinkron ${esc(tname[o.table] || o.table)}</b>: ${esc(desc)}<div class="muted small">${esc(o.error || '')}</div>
      <div class="row" style="margin-top:6px"><button class="sm" data-retry="${esc(o.op_id)}">Coba lagi</button><button class="sm dan" data-use-server="${esc(o.op_id)}">Batalkan perubahan</button></div></div>`;
  }).join('');

  renderCats();

  const lb = $('#legacyBox');
  lb.hidden = !S.legacy || S.legacyDone;
  if (S.legacy && !S.legacyDone) lb.innerHTML = `Ditemukan data Dompet Offline versi lama: ${S.legacy.tx.length} transaksi, ${S.legacy.acc.length} akun. <div class="row" style="margin-top:8px"><button class="sm pri none" id="legacyImport">Impor ke akun ini</button><button class="sm none" id="legacyDismiss">Abaikan</button></div>`;
  renderScan();
}
// Kategori: tab per jenis, chip ringkas, yang paling sering dipakai di depan, maks. 12 lalu "Tampilkan semua".
const CAT_LIMIT = 12;
function renderCats() {
  const tab = S.catTab || 'expense', q = ($('#catSearch').value || '').trim().toLowerCase();
  const used = new Map();
  for (const t of S.d.transactions) if (t.category_id) used.set(t.category_id, (used.get(t.category_id) || 0) + 1);
  const byType = ty => S.d.categories.filter(c => c.type === ty);
  const exp = byType('expense'), inc = byType('income');
  $('#catCntExp').textContent = exp.length; $('#catCntInc').textContent = inc.length;
  $('#catTotal').textContent = `${exp.length + inc.length} kategori`;
  $$('[data-cat-tab]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.catTab === tab)));
  const all = (tab === 'income' ? inc : exp).sort((a, b) => (used.get(b.id) || 0) - (used.get(a.id) || 0) || a.name.localeCompare(b.name, 'id'));
  $('#catSearch').hidden = all.length <= 8 && !q;
  const list = q ? all.filter(c => c.name.toLowerCase().includes(q)) : all;
  const show = q || S.catAll ? list : list.slice(0, CAT_LIMIT);
  $('#catList').innerHTML = show.map(c => {
    const n = used.get(c.id) || 0;
    return `<span class="catchip ${tab === 'income' ? 'inc' : 'exp'}" title="${esc(c.name)} · ${n} transaksi"><span class="nm">${esc(c.name)}</span>`
      + `<span class="n" aria-label="${n} transaksi">${n}</span>${syncChip(c)}`
      + `<button type="button" class="x" data-del-cat="${esc(c.id)}" aria-label="Hapus kategori ${esc(c.name)}">✕</button></span>`;
  }).join('') || `<div class="empty">${q ? 'Tidak ada kategori yang cocok.' : 'Belum ada kategori di sini.'}</div>`;
  const more = $('#catMore'), hidden = list.length - show.length;
  more.hidden = !!q || list.length <= CAT_LIMIT;
  more.textContent = S.catAll ? 'Tampilkan lebih sedikit' : `Tampilkan semua (${hidden} lagi)`;
  if (document.activeElement !== $('#catType')) $('#catType').value = tab;
}
const summ = r => (r ? [r.name, r.party, r.amount != null ? rp(r.amount) : null, r.date, r.type].filter(Boolean).join(' · ') : '—');

async function logout() {
  const wipe = $('#wipeOnLogout').checked;
  const pend = syncOn() ? (await DB.all('outbox')).length : 0;
  let msg = S.user.local ? 'Keluar dari mode lokal?' : 'Keluar dari akun?';
  if (wipe && pend) msg = `Ada ${pend} perubahan yang BELUM tersinkron ke cloud dan akan hilang jika data lokal dihapus. Tetap keluar?`;
  else if (wipe && S.user.local) msg = 'Semua data mode lokal di perangkat ini akan dihapus. Lanjutkan?';
  if (!(await ask(msg, 'Keluar'))) return;
  Sync.stop();
  const uid = S.user.id;
  if (wipe) await DB.destroy(uid); else DB.close();
  await Auth.signOut();
  S.user = null; S.peek = false; S.d = { profile: null, wallets: [], categories: [], transactions: [], transfers: [], budgets: [], budget_items: [], attachments: [], drafts: [] };
  showAuth('login');
}

/* ================= Ekspor / impor ================= */
function download(name, text, type) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const clean = r => Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith('_')));
const csvCell = v => (/[",\n;]/.test(String(v ?? '')) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v ?? ''));
function exportCsv() {
  const h = ['tanggal', 'jam', 'jenis', 'nominal', 'biaya', 'dompet', 'dompet_tujuan', 'kategori', 'penerima_pengirim', 'catatan', 'no_ref'];
  const rows = activity().map(({ kind, r }) => (kind === 'tr'
    ? [r.date, r.time, 'transfer', r.amount, 0, walletName(r.from_wallet_id), walletName(r.to_wallet_id), '', '', r.note, '']
    : [r.date, r.time, r.type === 'income' ? 'pemasukan' : 'pengeluaran', r.amount, r.fee || 0, walletName(r.wallet_id), '', catName(r.category_id), r.party, r.note, r.ref]).map(csvCell).join(','));
  download(`personal-finance-${today()}.csv`, '﻿' + [h.join(','), ...rows].join('\n'), 'text/csv');
}
function exportJson() {
  const d = S.d;
  download(`personal-finance-${today()}.json`, JSON.stringify({
    app: 'personal-finance', version: 2, exported_at: new Date().toISOString(),
    wallets: d.wallets.map(clean), categories: d.categories.map(clean), transactions: d.transactions.map(clean),
    transfers: d.transfers.map(clean), budgets: d.budgets.map(clean), budget_items: d.budget_items.map(clean),
  }), 'application/json');
}
async function importFile(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { toast('File tidak valid.'); return; }
  if (Array.isArray(data.tx)) return importLegacy(data);
  if (data.app !== 'personal-finance') { toast('Format cadangan tidak dikenali.'); return; }
  const items = [];
  for (const table of ['wallets', 'categories', 'transactions', 'transfers', 'budgets', 'budget_items']) {
    const have = new Set((await DB.all(table)).map(r => r.id));
    for (const r of data[table] || []) if (r?.id && !have.has(r.id) && !r.deleted_at) {
      const { user_id, version, updated_at, deleted_at, ...rest } = r; // eslint-disable-line no-unused-vars
      items.push({ table, rec: rest });
    }
  }
  if (!items.length) { toast('Tidak ada data baru di file ini.'); return; }
  if (!(await ask(`Tambahkan ${items.length} data dari cadangan? Data yang sudah ada tidak diubah.`, 'Impor'))) return;
  await Repo.saveMany(items); toast('Cadangan diimpor'); if (syncOn()) Sync.schedule(); await reload();
}
async function importLegacy(data) {
  const { items, skipped, txCount } = await Legacy.mapLegacy(data, S.user.id, { wallets: S.d.wallets, categories: S.d.categories });
  if (!txCount && !items.length) { toast('Tidak ada data yang bisa diimpor.'); return false; }
  if (!(await ask(`Impor ${txCount} transaksi${skipped ? ` (${skipped} dilewati karena tidak valid)` : ''}? Dompet dan kategori yang belum ada akan dibuat.`, 'Impor'))) return false;
  await Repo.saveMany(items);
  toast(`${txCount} transaksi diimpor`); if (syncOn()) Sync.schedule(); await reload();
  return true;
}

/* ================= Auth & onboarding ================= */
function authTab(tab) {
  $$('[data-auth-tab]').forEach(b => b.getAttribute('aria-pressed') !== null && b.setAttribute('aria-pressed', String(b.dataset.authTab === tab)));
  $('#fLogin').hidden = tab !== 'login'; $('#fRegister').hidden = tab !== 'register'; $('#fForgot').hidden = tab !== 'forgot'; $('#fNewPass').hidden = tab !== 'newpass';
  $('.tabs').hidden = tab === 'newpass';
  $('#authErr').textContent = ''; $('#authMsg').hidden = true; $('#btnResend').hidden = true;
}
function showAuth(tab = 'login') {
  screen('auth');
  $('#authNotConfigured').hidden = Auth.configured;
  $('#authForms').hidden = !Auth.configured;
  authTab(tab);
}
// ---------- Loading pada tombol ----------
// Spinner muncul bila proses > 120 ms (tombol navigasi cepat tidak berkedip), tampil minimal 350 ms,
// dan selama berjalan tombol tidak bisa diklik dua kali. `disabled` tidak disentuh supaya
// handler yang sengaja menonaktifkan tombol (mis. jeda "Kirim ulang") tetap berlaku.
function track(btn, p) {
  if (!btn || !p || typeof p.then !== 'function') return p;
  btn._busy = (btn._busy || 0) + 1;
  let shownAt = 0;
  const t = setTimeout(() => { shownAt = Date.now(); btn.classList.add('loading'); btn.setAttribute('aria-busy', 'true'); }, 120);
  const done = async () => {
    clearTimeout(t);
    if (shownAt) { const left = 350 - (Date.now() - shownAt); if (left > 0) await new Promise(r => setTimeout(r, left)); }
    if (--btn._busy <= 0) { btn._busy = 0; btn.classList.remove('loading'); btn.removeAttribute('aria-busy'); }
  };
  p.then(done, done);
  return p;
}
// Bungkus listener: tombol = tombol submit (untuk form) atau tombol yang diklik.
const withLoading = fn => function (e) {
  const btn = e.type === 'submit' ? (e.submitter || $('button[type=submit]', e.target)) : (e.target.closest?.('button') || e.currentTarget);
  if (btn?._busy) { e.preventDefault(); return; }
  return track(btn, fn.call(this, e));
};

async function authAction(btnForm, fn) {
  const btn = $('button[type=submit]', btnForm);
  if (btn._busy) return;
  $('#authErr').textContent = '';
  await track(btn, (async () => {
    try { await fn(); } catch (e) {
      $('#authErr').textContent = Auth.authErrorText(e);
      if (/email not confirmed/i.test(String(e?.message || e))) $('#btnResend').hidden = false;
    }
  })());
}
function authMsg(m) { const b = $('#authMsg'); b.textContent = m; b.hidden = false; }

async function enter(user) {
  S.user = user;
  await DB.open(user.id);
  Repo.setSyncEnabled(!user.local && Auth.configured);
  S.legacy = await Legacy.readLegacy();
  S.legacyDone = !!(await DB.meta('legacy_imported'));
  if (syncOn()) {
    await Sync.start(user.id);
    if (navigator.onLine) await Sync.syncNow(); // initial / catch-up sync
  }
  await reload();
  if (!S.d.profile?.onboarded) return showOnboarding();
  screen('app'); go('home');
  // Pintasan dari ikon aplikasi (manifest shortcuts): #scan / #catat
  const sc = location.hash.slice(1);
  if (sc === 'scan' || sc === 'catat') {
    history.replaceState(null, '', location.pathname);
    if (sc === 'scan') go('scan'); else $('[data-new="expense"]')?.click();
  }
}

function showOnboarding() {
  screen('onboard');
  $('#obName').value = S.d.profile?.display_name || '';
  fillTz($('#obTz'), S.d.profile?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Jakarta');
  const hasWallet = S.d.wallets.length > 0;
  $('#obWallet').hidden = hasWallet;
  $('#obWName').required = !hasWallet;
}
async function submitOnboarding(e) {
  e.preventDefault();
  const uid = S.user.id;
  await Repo.save('profiles', { ...(S.d.profile ? clean(S.d.profile) : {}), id: uid, display_name: $('#obName').value.trim() || null, currency: $('#obCurrency').value, timezone: $('#obTz').value, onboarded: true });
  if (!S.d.wallets.length) {
    const name = $('#obWName').value.trim() || 'Tunai';
    await Repo.save('wallets', { id: uuid(), name, type: $('#obWType').value, currency: 'IDR', opening_balance: parseAmount($('#obWOpen').value), archived: false, sort_order: 0 });
  }
  await ensureDefaultCategories();
  if (syncOn()) Sync.schedule(0);
  await reload();
  screen('app'); go('home');
}
async function ensureDefaultCategories() {
  if (S.d.categories.length) return;
  const items = [];
  for (const [type, names] of Object.entries(DEFAULT_CATS)) for (const name of names) items.push({ table: 'categories', rec: { id: uuid(), name, type, icon: null, is_default: true } });
  await Repo.saveMany(items);
}

/* ================= Event ================= */
document.addEventListener('click', async e => {
  const b = e.target.closest('button,[data-go]'); if (!b) return;
  const ds = b.dataset;
  if (ds.go) { if (ds.go === 'wallets') editWallet(null); go(ds.go); }
  else if (ds.new) openTx(null, { type: ds.new });
  else if (ds.copy) copyNumber(ds.copy);
  else if ('peek' in ds) setPeek(!S.peek);
  else if ('newTransfer' in ds) openTransfer();
  else if ('back' in ds) back();
  else if (ds.type) { setType(ds.type); }
  else if (ds.tx) { const t = S.d.transactions.find(x => x.id === ds.tx); if (t && await allowPeek(isSecret(t))) openTx(t); }
  else if (ds.transfer) { const f = S.d.transfers.find(x => x.id === ds.transfer); if (f && await allowPeek(isSecret(f))) openTransfer(f); }
  else if (ds.draft) openDraft(ds.draft);
  else if (ds.aiRetry) {
    if (b._busy) return; toast('Menganalisis dengan AI…');
    await track(b, (async () => { await Scanner.cloudProcess(ds.aiRetry, S.user.id, catNames()); await reload(); await openDraft(ds.aiRetry); })());
  }
  else if (ds.wallet) { const w = S.d.wallets.find(x => x.id === ds.wallet); if (await allowPeek(!S.peek && F.isSavings(w))) editWallet(w); }
  else if (ds.budget) editBudget(S.d.budgets.find(x => x.id === ds.budget));
  else if ('rmItem' in ds) b.closest('[data-item]').remove();
  else if (ds.delCat) {
    const c = S.d.categories.find(x => x.id === ds.delCat); if (!c) return;
    const n = S.d.transactions.filter(t => t.category_id === c.id).length;
    if (S.d.budget_items.some(i => i.category_id === c.id)) { toast('Kategori dipakai di anggaran. Hapus dari anggaran dulu.'); return; }
    if (!(await ask(n ? `Kategori "${c.name}" dipakai ${n} transaksi. Transaksi tetap ada, tetapi tampil sebagai kategori lama yang dihapus. Hapus?` : `Hapus kategori "${c.name}"?`, 'Hapus'))) return;
    await track(b, (async () => { await Repo.remove('categories', c.id); if (syncOn()) Sync.schedule(); await reload(); })());
  }
  else if (ds.retry) { if (!b._busy) await track(b, Sync.retry(ds.retry).then(reload)); }
  else if (ds.keepMine) { if (!b._busy) await track(b, Sync.keepMine(ds.keepMine).then(reload)); }
  else if (ds.useServer) { if (await ask('Buang perubahan dari perangkat ini untuk data tersebut?', 'Buang')) await track(b, Sync.useServer(ds.useServer).then(reload)); }
  else if (ds.authTab) authTab(ds.authTab);
  else if (ds.catTab) { S.catTab = ds.catTab; S.catAll = false; $('#catSearch').value = ''; renderCats(); }
  else if (b.id === 'catMore') { S.catAll = !S.catAll; renderCats(); }
  else if (b.id === 'legacyImport') { if (b._busy) return; await track(b, (async () => { if (await importLegacy(S.legacy)) { await DB.setMeta('legacy_imported', true); S.legacyDone = true; render(); } })()); }
  else if (b.id === 'legacyDismiss') { await DB.setMeta('legacy_imported', true); S.legacyDone = true; render(); }
});

// Aplikasi ditinggalkan (pindah aplikasi/tab) → simpanan disembunyikan lagi
document.addEventListener('visibilitychange', () => { if (document.hidden && S.peek) setPeek(false); });

$('#txForm').addEventListener('submit', withLoading(submitTx));
$('#delBtn').addEventListener('click', withLoading(deleteTxOrDraft));
$('#trForm').addEventListener('submit', withLoading(submitTransfer));
$('#trDel').addEventListener('click', withLoading(async () => {
  if (!(await ask('Hapus transfer ini? Saldo kedua dompet akan dihitung ulang.', 'Hapus'))) return;
  await Repo.remove('transfers', S.edit.transfer); toast('Transfer dihapus'); if (syncOn()) Sync.schedule(); await reload(); back();
}));
$('#wForm').addEventListener('submit', withLoading(submitWallet));
$('#wCancel').addEventListener('click', () => editWallet(null));
$('#wDel').addEventListener('click', withLoading(deleteWallet));
$('#bNew').addEventListener('click', () => editBudget(null));
$('#bCancel').addEventListener('click', () => { $('#bForm').hidden = true; });
$('#bAddItem').addEventListener('click', () => $('#bItems').insertAdjacentHTML('beforeend', itemRow()));
$('#bForm').addEventListener('submit', withLoading(submitBudget));
$('#bDel').addEventListener('click', withLoading(deleteBudget));
$('#pForm').addEventListener('submit', withLoading(async e => {
  e.preventDefault();
  await Repo.save('profiles', { ...clean(S.d.profile || { id: S.user.id }), display_name: $('#pName').value.trim() || null, timezone: $('#pTz').value });
  $('#pName').blur(); toast('Profil tersimpan'); if (syncOn()) Sync.schedule(); await reload();
}));
$('#catSearch').addEventListener('input', debounce(renderCats, 120));
$('#catForm').addEventListener('submit', withLoading(async e => {
  e.preventDefault();
  const name = $('#catName').value.trim(), type = $('#catType').value;
  if (!name) return;
  if (S.d.categories.some(c => c.type === type && c.name.toLowerCase() === name.toLowerCase())) { toast('Kategori sudah ada.'); return; }
  await Repo.save('categories', { id: uuid(), name, type, icon: null, is_default: false });
  S.catTab = type;
  $('#catName').value = ''; if (syncOn()) Sync.schedule(); await reload();
}));
$('#syncBtn').addEventListener('click', () => { if (!syncOn()) { go('set'); return; } if (!navigator.onLine) { toast('Offline — sinkronisasi berjalan otomatis saat online.'); return; } Sync.syncNow(); });
$('#syncNow').addEventListener('click', withLoading(() => Sync.syncNow()));
$('#logout').addEventListener('click', withLoading(logout));
$('#expCsv').addEventListener('click', withLoading(async () => exportCsv()));
$('#expJson').addEventListener('click', withLoading(async () => exportJson()));
$('#impJson').addEventListener('change', async e => { const f = e.target.files[0]; e.target.value = ''; if (f) await importFile(f); });
$('#ocrWarm').addEventListener('click', withLoading(async () => warmOcr()));
$('#ocrWarm2').addEventListener('click', warmOcr);

// Nominal: format ribuan saat mengetik
document.addEventListener('input', e => {
  if (e.target.matches('[data-money]')) { const n = parseAmount(e.target.value); e.target.value = n ? n.toLocaleString('id-ID') : ''; }
  if (e.target.closest('#txForm') && ['amount', 'date', 'party', 'ref'].includes(e.target.id)) checkDup();
});
['#q', '#fMonth', '#fType', '#fWallet'].forEach(s => $(s).addEventListener('input', renderTx));
// Tombol mata: tampilkan / sembunyikan password
for (const inp of document.querySelectorAll('input[type="password"]')) {
  const wrap = document.createElement('div'); wrap.className = 'pw';
  inp.replaceWith(wrap); wrap.append(inp);
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'eye'; b.innerHTML = EYE;
  b.setAttribute('aria-label', 'Tampilkan password'); b.setAttribute('aria-pressed', 'false');
  b.addEventListener('click', () => {
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    b.innerHTML = show ? EYE_OFF : EYE;
    b.setAttribute('aria-label', show ? 'Sembunyikan password' : 'Tampilkan password');
    b.setAttribute('aria-pressed', String(show));
    inp.focus();
  });
  // setelah form dikirim, kembalikan ke tersembunyi
  inp.form?.addEventListener('submit', () => { if (inp.type === 'text') b.click(); });
  wrap.append(b);
}
// ---------- Pasang PWA (banner otomatis) ----------
{
  const KEY = 'pf-install-dismissed', DAYS = 7;
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const snoozed = () => Date.now() - Number(localStorage.getItem(KEY) || 0) < DAYS * 864e5;
  let deferred = null;
  const bar = $('#installBar');
  const show = (iosMode = false) => {
    if (standalone() || snoozed()) return;
    $('#installText').textContent = iosMode
      ? 'Di Safari: ketuk tombol Bagikan (kotak dengan panah ↑), lalu pilih "Tambah ke Layar Utama".'
      : 'Buka lebih cepat dari layar utama & tetap jalan offline.';
    $('#installYes').hidden = iosMode;
    bar.hidden = false;
  };
  const hide = () => { bar.hidden = true; };
  addEventListener('beforeinstallprompt', e => {
    e.preventDefault(); deferred = e;
    $('#installCard').hidden = false;
    setTimeout(() => show(false), 2500); // muncul otomatis sebentar setelah aplikasi terbuka
  });
  const install = async () => {
    if (!deferred) return;
    hide(); deferred.prompt();
    const { outcome } = await deferred.userChoice.catch(() => ({ outcome: 'dismissed' }));
    deferred = null; $('#installCard').hidden = true;
    if (outcome !== 'accepted') localStorage.setItem(KEY, String(Date.now()));
  };
  $('#installYes').addEventListener('click', install);
  $('#installBtn').addEventListener('click', install);
  $('#installNo').addEventListener('click', () => { hide(); localStorage.setItem(KEY, String(Date.now())); });
  addEventListener('appinstalled', () => { hide(); $('#installCard').hidden = true; toast('Rangkiang terpasang ✓ Buka dari layar utama.', 4000); });
  if (ios && !standalone()) setTimeout(() => show(true), 2500); // iOS tidak punya beforeinstallprompt
}
['#rKind', '#rDate'].forEach(s => $(s).addEventListener('input', renderReport));
{ let lastW = innerWidth; addEventListener('resize', debounce(() => { if (innerWidth !== lastW) { lastW = innerWidth; render(); } }, 200)); }
$('#bMonth').addEventListener('input', renderBudgets);

// Scan: pilih, seret, tempel
$('#file').addEventListener('change', e => scan(e.target.files[0]));
const drop = $('#drop');
drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); scan(e.dataTransfer.files[0]); });
document.addEventListener('paste', e => {
  if ($('#app').hidden) return;
  const f = [...(e.clipboardData?.files || [])].find(x => /^image\//.test(x.type));
  if (f) { go('scan'); scan(f); }
});

// Auth forms
// Minta browser menyimpan email+password (Chrome/Edge/Android). Login di sini tanpa reload halaman,
// jadi tanpa ini pengelola password sering tidak menawarkan "Simpan password?".
async function savePassword(email, password) {
  try {
    if (window.PasswordCredential && navigator.credentials?.store)
      await navigator.credentials.store(new PasswordCredential({ id: email, password, name: email }));
  } catch { /* ditolak / tidak didukung: abaikan */ }
}
$('#fLogin').addEventListener('submit', e => { e.preventDefault(); authAction(e.target, async () => {
  const email = $('#liEmail').value.trim(), pass = $('#liPass').value;
  const u = await Auth.signIn(email, pass);
  await savePassword(email, pass);
  $('#liPass').value = '';
  await enter({ id: u.id, email: u.email, offline: false });
}); });
$('#fRegister').addEventListener('submit', e => { e.preventDefault(); authAction(e.target, async () => {
  if ($('#rePass').value.length < 8) throw new Error('Password should be at least 8 characters');
  const r = await Auth.signUp($('#reEmail').value.trim(), $('#rePass').value, $('#reName').value.trim());
  await savePassword($('#reEmail').value.trim(), $('#rePass').value);
  $('#rePass').value = '';
  if (r.session) await enter({ id: r.user.id, email: r.user.email, offline: false });
  else {
    const email = $('#reEmail').value.trim();
    authTab('login'); $('#liEmail').value = email;
    authMsg(`Akun dibuat. Kami sudah mengirim email verifikasi ke ${email}. Buka email itu dan klik tautannya — setelah itu kamu bisa login. Tidak ada? Cek folder Spam/Promosi.`);
    $('#btnResend').hidden = false;
  }
}); });
$('#btnResend').addEventListener('click', withLoading(async () => {
  const b = $('#btnResend'), email = $('#liEmail').value.trim();
  if (!email) { $('#authErr').textContent = 'Isi email kamu dulu di kolom Email.'; return; }
  b.disabled = true; $('#authErr').textContent = '';
  try {
    await Auth.resendVerification(email);
    authMsg(`Email verifikasi dikirim ulang ke ${email}. Cek kotak masuk & folder Spam.`);
    let n = 60; b.textContent = `Kirim ulang (${n} dtk)`;
    const iv = setInterval(() => { n--; b.textContent = `Kirim ulang (${n} dtk)`; if (n <= 0) { clearInterval(iv); b.disabled = false; b.textContent = 'Kirim ulang email verifikasi'; } }, 1000);
  } catch (e) { $('#authErr').textContent = Auth.authErrorText(e); b.disabled = false; }
}));
$('#fForgot').addEventListener('submit', e => { e.preventDefault(); authAction(e.target, async () => {
  await Auth.resetPassword($('#fgEmail').value.trim());
  authMsg('Jika email terdaftar, tautan reset password sudah dikirim.');
}); });
$('#fNewPass').addEventListener('submit', e => { e.preventDefault(); authAction(e.target, async () => {
  if ($('#npPass').value.length < 8) throw new Error('Password should be at least 8 characters');
  await Auth.updatePassword($('#npPass').value); $('#npPass').value = '';
  toast('Password diperbarui');
  const u = await Auth.currentUser(); if (u) await enter(u); else authTab('login');
}); });
$('#btnLocalMode').addEventListener('click', withLoading(async () => enter(Auth.useLocalMode())));
$('#fOnboard').addEventListener('submit', withLoading(submitOnboarding));
// Lewati: pakai isian bawaan (dompet "Tunai", saldo Rp0) — semua bisa diubah nanti
$('#obSkip').addEventListener('click', () => {
  if (!$('#obWName').value.trim()) $('#obWName').value = 'Tunai';
  $('#fOnboard').requestSubmit();
});

// Perubahan data & status sync -> render ulang
Repo.onChange(() => { reloadSoon(); if (syncOn()) Sync.refreshStatus(); });
Sync.onStatus(st => { S.syncStatus = st; if (!$('#app').hidden) { renderSyncChip(); if (S.view === 'set') renderSettings(); } });
Sync.addHook(async () => {
  if (!S.user) return;
  const n = await Scanner.processPending(S.user.id, catNames());
  if (n) reloadSoon();
});
window.addEventListener('online', renderSyncChip);
window.addEventListener('offline', renderSyncChip);

/* ================= Mulai ================= */
(async () => {
  $$('[data-wallet-types]').forEach(sel => { sel.innerHTML = Object.entries(WALLET_TYPES).map(([k, v]) => `<option value="${k}">${v}</option>`).join(''); });
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
    let had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) toast('Versi baru aplikasi tersedia — muat ulang untuk memakai.', 6000); had = true; });
  }
  let recovery = /type=recovery/.test(location.hash);
  // Kembali dari tautan verifikasi email (atau tautannya kedaluwarsa)
  const hp = new URLSearchParams(location.hash.slice(1) + '&' + location.search.slice(1));
  const verified = /^(signup|email)$/.test(hp.get('type') || '');
  const linkErr = hp.get('error_description');
  Auth.onAuthChange(event => { if (event === 'PASSWORD_RECOVERY') { recovery = true; showAuth('newpass'); } });
  const user = await Auth.currentUser();
  if (recovery && Auth.configured) return showAuth('newpass');
  if (verified || linkErr) history.replaceState(null, '', location.pathname);
  if (!user) {
    showAuth('login');
    if (linkErr) { $('#authErr').textContent = 'Tautan verifikasi tidak valid atau sudah kedaluwarsa. Login untuk meminta tautan baru.'; $('#btnResend').hidden = false; }
    else if (verified) authMsg('Email berhasil diverifikasi. Silakan login.');
    return;
  }
  await enter(user);
  if (verified) toast('Email berhasil diverifikasi ✓ Selamat datang!', 4000);
})();
