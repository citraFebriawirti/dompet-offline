// Logika keuangan murni (tanpa DOM / IndexedDB) — bisa diuji di Node.
// Semua nominal integer rupiah. Record dengan deleted_at dianggap tidak ada.
//
// Saldo wallet = saldo awal + income − (expense + biaya) + transfer masuk − transfer keluar
// Transfer BUKAN income/expense dan tidak mengubah total kekayaan.

export const alive = r => r && !r.deleted_at;
export const expenseTotal = t => (t.amount || 0) + (t.fee || 0);

// Simpanan = dompet berjenis Tabungan: tidak dihitung di total uang harian dan hanya
// bisa diisi/diambil lewat transfer. Dompet lainnya = uang harian.
export const isSavings = w => w?.type === 'savings';
export const dailyWallets = wallets => wallets.filter(w => !isSavings(w));

export function walletBalances(wallets, transactions, transfers) {
  const bal = new Map();
  for (const w of wallets) if (alive(w)) bal.set(w.id, w.opening_balance || 0);
  const add = (id, v) => { if (bal.has(id)) bal.set(id, bal.get(id) + v); };
  for (const t of transactions) {
    if (!alive(t)) continue;
    add(t.wallet_id, t.type === 'income' ? t.amount : -expenseTotal(t));
  }
  for (const f of transfers) {
    if (!alive(f)) continue;
    add(f.from_wallet_id, -f.amount);
    add(f.to_wallet_id, f.amount);
  }
  return bal;
}

export const totalBalance = (wallets, transactions, transfers) =>
  [...walletBalances(wallets, transactions, transfers).values()].reduce((a, b) => a + b, 0);

const inRange = (d, start, end) => d >= start && d <= end;

export function sumPeriod(transactions, start, end) {
  let income = 0, expense = 0;
  for (const t of transactions) {
    if (!alive(t) || !inRange(t.date, start, end)) continue;
    if (t.type === 'income') income += t.amount; else expense += expenseTotal(t);
  }
  return { income, expense, net: income - expense };
}

export function expenseByCategory(transactions, start, end) {
  const m = new Map();
  for (const t of transactions) {
    if (!alive(t) || t.type !== 'expense' || !inRange(t.date, start, end)) continue;
    const k = t.category_id || null;
    m.set(k, (m.get(k) || 0) + expenseTotal(t));
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

export function walletFlows(transactions, transfers, start, end) {
  const m = new Map();
  const g = id => { if (!m.has(id)) m.set(id, { income: 0, expense: 0, tin: 0, tout: 0 }); return m.get(id); };
  for (const t of transactions) {
    if (!alive(t) || !inRange(t.date, start, end)) continue;
    if (t.type === 'income') g(t.wallet_id).income += t.amount; else g(t.wallet_id).expense += expenseTotal(t);
  }
  for (const f of transfers) {
    if (!alive(f) || !inRange(f.date, start, end)) continue;
    g(f.from_wallet_id).tout += f.amount; g(f.to_wallet_id).tin += f.amount;
  }
  return m;
}

// Pemakaian budget: total (semua expense dalam periode) dan per kategori.
export function budgetUsage(budget, items, transactions) {
  const { period_start: s, period_end: e } = budget;
  const exp = transactions.filter(t => alive(t) && t.type === 'expense' && inRange(t.date, s, e));
  const spentAll = exp.reduce((a, t) => a + expenseTotal(t), 0);
  const th = (budget.alert_threshold || 80) / 100;
  const status = (spent, limit) => (!limit ? 'none' : spent > limit ? 'over' : spent >= limit * th ? 'warn' : 'ok');
  const lines = items.filter(i => alive(i) && i.budget_id === budget.id).map(i => {
    const spent = exp.filter(t => t.category_id === i.category_id).reduce((a, t) => a + expenseTotal(t), 0);
    return { item: i, category_id: i.category_id, limit: i.limit_amount, spent, remaining: i.limit_amount - spent, status: status(spent, i.limit_amount) };
  });
  const total = budget.total_limit
    ? { limit: budget.total_limit, spent: spentAll, remaining: budget.total_limit - spentAll, status: status(spentAll, budget.total_limit) }
    : null;
  return { total, lines, spentAll };
}

// ---------- Periode laporan ----------
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };

// kind: 'day' | 'week' (Senin–Minggu) | 'month' | 'year'
export function periodRange(kind, ref) {
  const d = parse(ref);
  if (kind === 'day') return { start: iso(d), end: iso(d) };
  if (kind === 'week') {
    const s = new Date(d); s.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    const e = new Date(s); e.setDate(s.getDate() + 6);
    return { start: iso(s), end: iso(e) };
  }
  if (kind === 'year') return { start: `${d.getFullYear()}-01-01`, end: `${d.getFullYear()}-12-31` };
  const s = new Date(d.getFullYear(), d.getMonth(), 1), e = new Date(d.getFullYear(), d.getMonth() + 1, 0);
  return { start: iso(s), end: iso(e) };
}

export function previousRange(kind, ref) {
  const d = parse(ref);
  if (kind === 'day') d.setDate(d.getDate() - 1);
  else if (kind === 'week') d.setDate(d.getDate() - 7);
  else if (kind === 'year') d.setFullYear(d.getFullYear() - 1);
  else d.setDate(0); // hari terakhir bulan sebelumnya
  return periodRange(kind, iso(d));
}

// Kemungkinan duplikat (untuk hasil scan / input manual).
export function findDuplicates(candidate, transactions, attachments = []) {
  const out = [];
  if (candidate.sha256) {
    const a = attachments.find(x => alive(x) && x.sha256 === candidate.sha256);
    if (a) out.push({ reason: 'file', attachment: a, tx: transactions.find(t => t.id === a.transaction_id) });
  }
  for (const t of transactions) {
    if (!alive(t) || t.id === candidate.id) continue;
    if (candidate.ref && t.ref && t.ref === candidate.ref) out.push({ reason: 'ref', tx: t });
    else if (candidate.amount && t.amount === candidate.amount && t.date === candidate.date &&
      candidate.party && t.party && t.party.trim().toLowerCase() === candidate.party.trim().toLowerCase()) out.push({ reason: 'match', tx: t });
  }
  return out;
}

// ---------- Deret untuk grafik ----------

// n periode berurutan (terlama → terbaru) yang berakhir di periode `ref`.
export function lastPeriods(kind, ref, n) {
  const out = [periodRange(kind, ref)];
  while (out.length < n) out.unshift(previousRange(kind, out[0].start));
  return out;
}

// Pemasukan & pengeluaran per periode. ranges: [{start, end}]
export const flowSeries = (transactions, ranges) =>
  ranges.map(r => ({ ...r, ...sumPeriod(transactions, r.start, r.end) }));

// Total saldo semua dompet aktif pada AKHIR setiap tanggal di `dates` (ISO, urut naik).
// Transfer antar dompet aktif saling meniadakan; transfer ke/dari dompet terhapus diabaikan
// di sisi dompet itu, sama seperti walletBalances.
export function balanceSeries(wallets, transactions, transfers, dates) {
  const ids = new Set(wallets.filter(alive).map(w => w.id));
  let base = 0;
  for (const w of wallets) if (alive(w)) base += w.opening_balance || 0;
  const ev = [];
  for (const t of transactions) if (alive(t) && ids.has(t.wallet_id)) ev.push([t.date, t.type === 'income' ? t.amount : -expenseTotal(t)]);
  for (const f of transfers) {
    if (!alive(f)) continue;
    if (ids.has(f.from_wallet_id)) ev.push([f.date, -f.amount]);
    if (ids.has(f.to_wallet_id)) ev.push([f.date, f.amount]);
  }
  ev.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  let i = 0, acc = base;
  return dates.map(d => { while (i < ev.length && ev[i][0] <= d) acc += ev[i++][1]; return acc; });
}

// Daftar tanggal ISO dari start s/d end (inklusif).
export function daysBetween(start, end) {
  const out = [], d = parse(start), e = parse(end);
  while (d <= e && out.length < 400) { out.push(iso(d)); d.setDate(d.getDate() + 1); }
  return out;
}
