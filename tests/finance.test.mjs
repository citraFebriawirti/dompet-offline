import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as F from '../assets/js/finance.js';
await import('../assets/js/parser.js'); // classic script: memasang parseReceipt ke globalThis
const { parseReceipt } = globalThis;

const W = [
  { id: 'cash', opening_balance: 100_000 },
  { id: 'bca', opening_balance: 1_000_000 },
  { id: 'old', opening_balance: 50_000, deleted_at: '2026-01-01' },
];
const TX = [
  { id: 't1', wallet_id: 'cash', type: 'income', amount: 200_000, fee: 0, date: '2026-12-01', category_id: 'gaji' },
  { id: 't2', wallet_id: 'cash', type: 'expense', amount: 25_000, fee: 0, date: '2026-12-02', category_id: 'makan' },
  { id: 't3', wallet_id: 'bca', type: 'expense', amount: 100_000, fee: 2_500, date: '2026-12-03', category_id: 'belanja' },
  { id: 't4', wallet_id: 'bca', type: 'expense', amount: 999_999, fee: 0, date: '2026-12-03', deleted_at: 'x' },
  { id: 't5', wallet_id: 'cash', type: 'expense', amount: 10_000, fee: 0, date: '2026-11-30', category_id: 'makan' },
];
const TR = [{ id: 'f1', from_wallet_id: 'bca', to_wallet_id: 'cash', amount: 300_000, date: '2026-12-04' }];

test('income menambah, expense (+biaya) mengurangi saldo tepat sekali', () => {
  const b = F.walletBalances(W, TX, []);
  assert.equal(b.get('cash'), 100_000 + 200_000 - 25_000 - 10_000);
  assert.equal(b.get('bca'), 1_000_000 - 102_500);
  assert.equal(b.has('old'), false);
});

test('transfer mengurangi sumber, menambah tujuan, total kekayaan tetap', () => {
  const before = F.totalBalance(W, TX, []);
  const b = F.walletBalances(W, TX, TR);
  assert.equal(b.get('bca'), 1_000_000 - 102_500 - 300_000);
  assert.equal(b.get('cash'), 265_000 + 300_000);
  assert.equal(F.totalBalance(W, TX, TR), before);
});

test('transfer tidak dihitung sebagai income/expense', () => {
  const s = F.sumPeriod(TX, '2026-12-01', '2026-12-31');
  assert.deepEqual(s, { income: 200_000, expense: 127_500, net: 72_500 });
});

test('pengeluaran per kategori dalam periode', () => {
  assert.deepEqual(F.expenseByCategory(TX, '2026-12-01', '2026-12-31'), [['belanja', 102_500], ['makan', 25_000]]);
});

test('budget: total & per kategori, status ambang, transfer tidak dihitung', () => {
  const budget = { id: 'b1', period_start: '2026-12-01', period_end: '2026-12-31', total_limit: 150_000, alert_threshold: 80 };
  const items = [{ id: 'i1', budget_id: 'b1', category_id: 'makan', limit_amount: 20_000 }, { id: 'i2', budget_id: 'b1', category_id: 'belanja', limit_amount: 500_000 }];
  const u = F.budgetUsage(budget, items, TX);
  assert.equal(u.total.spent, 127_500);
  assert.equal(u.total.status, 'warn'); // 85% dari 150rb
  assert.equal(u.lines.find(l => l.category_id === 'makan').status, 'over');
  assert.equal(u.lines.find(l => l.category_id === 'belanja').status, 'ok');
});

test('periode laporan', () => {
  assert.deepEqual(F.periodRange('month', '2026-02-15'), { start: '2026-02-01', end: '2026-02-28' });
  assert.deepEqual(F.periodRange('week', '2026-12-08'), { start: '2026-12-07', end: '2026-12-13' }); // Senin–Minggu
  assert.deepEqual(F.periodRange('year', '2026-12-08'), { start: '2026-01-01', end: '2026-12-31' });
  assert.deepEqual(F.previousRange('month', '2026-03-31'), { start: '2026-02-01', end: '2026-02-28' });
  assert.deepEqual(F.previousRange('day', '2026-01-01'), { start: '2025-12-31', end: '2025-12-31' });
});

test('deteksi duplikat: ref, hash file, nominal+tanggal+penerima', () => {
  const txs = [{ id: 'a', ref: 'REF123', amount: 50_000, date: '2026-12-08', party: 'Toko A' }];
  assert.equal(F.findDuplicates({ ref: 'REF123' }, txs)[0].reason, 'ref');
  assert.equal(F.findDuplicates({ amount: 50_000, date: '2026-12-08', party: 'toko a' }, txs)[0].reason, 'match');
  assert.equal(F.findDuplicates({ sha256: 'h' }, txs, [{ sha256: 'h', transaction_id: 'a' }])[0].reason, 'file');
  assert.equal(F.findDuplicates({ id: 'a', ref: 'REF123' }, txs).length, 0);
});

test('parser OCR: bukti transfer', () => {
  const r = parseReceipt(`BCA\nTransfer Berhasil\n08 Des 2026 14:22 WIB\nPenerima\nBUDI SANTOSO\nNominal Rp 150.000\nBiaya Admin Rp 2.500\nNo. Referensi 98765ABCDE`);
  assert.equal(r.amount, 150_000);
  assert.equal(r.fee, 2_500);
  assert.equal(r.date, '2026-12-08');
  assert.equal(r.time, '14:22');
  assert.equal(r.source, 'BCA');
  assert.equal(r.party, 'BUDI SANTOSO');
  assert.equal(r.ref, '98765ABCDE');
});

test('deret grafik: lastPeriods, flowSeries, balanceSeries konsisten dengan saldo', () => {
  const ps = F.lastPeriods('month', '2026-12-15', 3);
  assert.deepEqual(ps.map(p => p.start), ['2026-10-01', '2026-11-01', '2026-12-01']);
  const fl = F.flowSeries(TX, ps);
  assert.equal(fl[1].expense, 10_000);
  assert.equal(fl[2].income, 200_000);
  const dates = F.daysBetween('2026-11-29', '2026-12-05');
  assert.equal(dates.length, 7);
  const bs = F.balanceSeries(W, TX, TR, dates);
  assert.equal(bs[0], 1_100_000);                         // sebelum ada transaksi
  assert.equal(bs[1], 1_090_000);                         // 30 Nov: −10rb
  assert.equal(bs.at(-1), F.totalBalance(W, TX, TR));     // akhir = saldo sekarang
  assert.equal(bs[5], bs[6]);                              // transfer tidak mengubah total
});

test('simpanan tidak masuk total harian; menabung mengurangi uang harian', () => {
  const ws = [{ id: 'bca', type: 'bank', opening_balance: 5_000_000 }, { id: 'tab', type: 'savings', opening_balance: 2_000_000 }];
  const tr = [{ id: 'f', from_wallet_id: 'bca', to_wallet_id: 'tab', amount: 1_000_000, date: '2026-12-02' }];
  const daily = F.dailyWallets(ws);
  assert.deepEqual(daily.map(w => w.id), ['bca']);
  assert.equal(F.totalBalance(daily, [], tr), 4_000_000);
  assert.deepEqual(F.balanceSeries(daily, [], tr, ['2026-12-01', '2026-12-02']), [5_000_000, 4_000_000]);
  assert.equal(F.walletBalances(ws, [], tr).get('tab'), 3_000_000);
});
