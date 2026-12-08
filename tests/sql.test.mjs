// Menguji migration Supabase di PGlite (Postgres WASM) dengan stub auth/storage minimal.
// Jalankan: npm run test:sql
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const MIG = new URL('../supabase/migrations/', import.meta.url);
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const uuid = () => crypto.randomUUID();
let db;

const STUB = `
create role authenticated nologin;
create role anon nologin;
create schema auth;
create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}');
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
create publication supabase_realtime;
`;
const GRANTS = `
grant usage on schema public, auth, storage to authenticated;
grant execute on function auth.uid() to authenticated;
grant select, insert, update, delete on storage.objects to authenticated;
`;

async function as(uid, fn) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid}', false); set role authenticated;`);
  try { return await fn(); } finally { await db.exec('reset role;'); }
}
const q = async (sql, params) => (await db.query(sql, params)).rows;
const push = (ops) => q('select public.sync_push($1, $2::jsonb) as r', [uuid(), JSON.stringify(ops)]).then(r => r[0].r);

before(async () => {
  db = new PGlite();
  await db.exec(STUB);
  for (const f of readdirSync(MIG).filter(f => f.endsWith('.sql')).sort()) await db.exec(readFileSync(new URL(f, MIG), 'utf8'));
  await db.exec(GRANTS);
  await db.query(`insert into auth.users (id, email) values ($1, 'a@example.com'), ($2, 'b@example.com')`, [A, B]);
});

test('grant: authenticated hanya lewat migrasi, tanpa DELETE; anon tanpa akses', async () => {
  const priv = async (role, t, p) => (await q(`select has_table_privilege($1, $2, $3) as ok`, [role, 'public.' + t, p]))[0].ok;
  for (const t of ['profiles', 'wallets', 'categories', 'transactions', 'transfers', 'budgets', 'budget_items', 'attachments', 'scan_jobs', 'devices']) {
    assert.equal(await priv('authenticated', t, 'SELECT'), true, t);
    assert.equal(await priv('authenticated', t, 'INSERT'), true, t);
    assert.equal(await priv('authenticated', t, 'UPDATE'), true, t);
    assert.equal(await priv('authenticated', t, 'DELETE'), false, t);
    assert.equal(await priv('anon', t, 'SELECT'), false, t);
  }
  assert.equal(await priv('authenticated', 'sync_operations', 'INSERT'), true);
  assert.equal(await priv('authenticated', 'sync_operations', 'UPDATE'), false);
  assert.equal(await priv('authenticated', 'audit_logs', 'INSERT'), false);
});

test('profil otomatis dibuat untuk user baru', async () => {
  const rows = await q('select id, display_name, onboarded from public.profiles order by display_name');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].display_name, 'a');
});

let walletA, walletA2, catA, txOp;
test('sync_push: create wallet, kategori, transaksi', async () => {
  walletA = uuid(); walletA2 = uuid(); catA = uuid(); txOp = uuid();
  const r = await as(A, () => push([
    { op_id: uuid(), table: 'wallets', id: walletA, kind: 'upsert', base_version: null, data: { name: 'Tunai', type: 'cash', opening_balance: 100000, user_id: B, version: 99 } },
    { op_id: uuid(), table: 'wallets', id: walletA2, kind: 'upsert', base_version: null, data: { name: 'BCA', type: 'bank', opening_balance: 0 } },
    { op_id: uuid(), table: 'categories', id: catA, kind: 'upsert', base_version: null, data: { name: 'Makan', type: 'expense' } },
    { op_id: txOp, table: 'transactions', id: uuid(), kind: 'upsert', base_version: null, data: { wallet_id: walletA, category_id: catA, type: 'expense', amount: 25000, date: '2026-12-08', time: '12:30' } },
  ]));
  assert.deepEqual(r.map(x => x.status), ['ok', 'ok', 'ok', 'ok'], JSON.stringify(r));
  assert.equal(r[0].record.user_id, A, 'user_id dari client diabaikan');
  assert.equal(r[0].record.version, 1, 'version dari client diabaikan');
});

test('sync_push idempotent: op_id sama tidak membuat duplikat', async () => {
  const again = await as(A, () => push([{ op_id: txOp, table: 'transactions', id: uuid(), kind: 'upsert', base_version: null, data: { wallet_id: walletA, type: 'expense', amount: 25000, date: '2026-12-08' } }]));
  assert.equal(again[0].status, 'ok');
  assert.equal(again[0].replayed, true);
  const n = await as(A, () => q('select count(*)::int n from public.transactions'));
  assert.equal(n[0].n, 1);
});

test('RLS: user B tidak bisa membaca / mengubah data user A', async () => {
  const seen = await as(B, () => q('select * from public.wallets'));
  assert.equal(seen.length, 0);
  const upd = await as(B, () => q(`update public.wallets set name = 'hack' where id = $1 returning id`, [walletA]));
  assert.equal(upd.length, 0);
  // Mengirim id wallet milik A lewat sync -> gagal (PK sudah ada, tidak terlihat)
  const r = await as(B, () => push([{ op_id: uuid(), table: 'wallets', id: walletA, kind: 'upsert', base_version: null, data: { name: 'ambil alih', type: 'cash' } }]));
  assert.equal(r[0].status, 'error');
  const still = await q('select name, user_id from public.wallets where id = $1', [walletA]);
  assert.equal(still[0].name, 'Tunai');
  assert.equal(still[0].user_id, A);
});

test('RLS: B tidak bisa membuat transaksi di wallet milik A', async () => {
  const r = await as(B, () => push([{ op_id: uuid(), table: 'transactions', id: uuid(), kind: 'upsert', base_version: null, data: { wallet_id: walletA, type: 'income', amount: 1, date: '2026-12-08' } }]));
  assert.equal(r[0].status, 'error');
  assert.equal(r[0].code, '23503'); // foreign key komposit (wallet_id, user_id)
});

test('RLS: B tidak bisa insert langsung dengan user_id milik A', async () => {
  await assert.rejects(as(B, () => q(`insert into public.wallets (name, user_id) values ('x', $1)`, [A])));
});

test('konflik: update dengan base_version lama', async () => {
  const ok = await as(A, () => push([{ op_id: uuid(), table: 'wallets', id: walletA, kind: 'upsert', base_version: 1, data: { name: 'Dompet' } }]));
  assert.equal(ok[0].status, 'ok');
  assert.equal(ok[0].record.version, 2);
  const c = await as(A, () => push([{ op_id: uuid(), table: 'wallets', id: walletA, kind: 'upsert', base_version: 1, data: { name: 'Perangkat lain' } }]));
  assert.equal(c[0].status, 'conflict');
  assert.equal(c[0].record.name, 'Dompet');
});

test('transfer: wallet sama ditolak, transfer valid diterima', async () => {
  const bad = await as(A, () => push([{ op_id: uuid(), table: 'transfers', id: uuid(), kind: 'upsert', base_version: null, data: { from_wallet_id: walletA, to_wallet_id: walletA, amount: 5000, date: '2026-12-08' } }]));
  assert.equal(bad[0].status, 'error');
  const good = await as(A, () => push([{ op_id: uuid(), table: 'transfers', id: uuid(), kind: 'upsert', base_version: null, data: { from_wallet_id: walletA, to_wallet_id: walletA2, amount: 5000, date: '2026-12-08' } }]));
  assert.equal(good[0].status, 'ok');
});

test('nominal harus > 0', async () => {
  const r = await as(A, () => push([{ op_id: uuid(), table: 'transactions', id: uuid(), kind: 'upsert', base_version: null, data: { wallet_id: walletA, type: 'expense', amount: 0, date: '2026-12-08' } }]));
  assert.equal(r[0].status, 'error');
  assert.equal(r[0].code, '23514');
});

test('wallet dengan aktivitas tidak bisa dihapus; satu op gagal tidak menggagalkan batch', async () => {
  const freshCat = uuid();
  const r = await as(A, () => push([
    { op_id: uuid(), table: 'wallets', id: walletA, kind: 'delete', base_version: null },
    { op_id: uuid(), table: 'categories', id: freshCat, kind: 'upsert', base_version: null, data: { name: 'Gaji', type: 'income' } },
  ]));
  assert.equal(r[0].status, 'error');
  assert.equal(r[1].status, 'ok');
});

test('delete = tombstone; upsert ke record terhapus = conflict', async () => {
  const id = uuid();
  await as(A, () => push([{ op_id: uuid(), table: 'categories', id, kind: 'upsert', base_version: null, data: { name: 'Hapus aku', type: 'expense' } }]));
  const d = await as(A, () => push([{ op_id: uuid(), table: 'categories', id, kind: 'delete', base_version: 1 }]));
  assert.equal(d[0].status, 'ok');
  assert.ok(d[0].record.deleted_at);
  const u = await as(A, () => push([{ op_id: uuid(), table: 'categories', id, kind: 'upsert', base_version: null, data: { name: 'hidup lagi' } }]));
  assert.equal(u[0].status, 'conflict');
});

test('tabel tidak diizinkan & kolom tak dikenal', async () => {
  const r = await as(A, () => push([
    { op_id: uuid(), table: 'audit_logs', id: uuid(), kind: 'upsert', data: {} },
    { op_id: uuid(), table: 'categories', id: uuid(), kind: 'upsert', data: { name: 'X', type: 'expense', bogus: 1, '"; drop table x; --': 1 } },
  ]));
  assert.equal(r[0].status, 'error');
  assert.equal(r[1].status, 'ok');
});

test('audit log terbaca hanya oleh pemilik', async () => {
  const a = await as(A, () => q('select count(*)::int n from public.audit_logs'));
  const b = await as(B, () => q('select count(*)::int n from public.audit_logs'));
  assert.ok(a[0].n > 0);
  assert.equal(b[0].n, 0);
});

test('storage policy: hanya folder milik sendiri', async () => {
  await as(A, () => q(`insert into storage.objects (bucket_id, name) values ('receipts', $1)`, [`${A}/scans/x.jpg`]));
  await assert.rejects(as(A, () => q(`insert into storage.objects (bucket_id, name) values ('receipts', $1)`, [`${B}/scans/x.jpg`])));
  const seenByB = await as(B, () => q(`select * from storage.objects`));
  assert.equal(seenByB.length, 0);
});

test('attachment path wajib di folder user', async () => {
  const r = await as(A, () => push([{ op_id: uuid(), table: 'attachments', id: uuid(), kind: 'upsert', data: { storage_path: `${B}/scans/x.jpg`, mime_type: 'image/jpeg' } }]));
  assert.equal(r[0].status, 'error');
});

test('tanpa login: sync_push ditolak', async () => {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false); set role authenticated;`);
  await assert.rejects(db.query(`select public.sync_push($1, '[]'::jsonb)`, [uuid()]));
  await db.exec('reset role;');
});

test('sync_push: op hapus dengan data {} diterima (data null = invalid_data)', async () => {
  const id = uuid();
  const [c] = await as(A, () => push([{ op_id: uuid(), table: 'wallets', id, kind: 'upsert', base_version: null, data: { name: 'Hapus Saya', type: 'cash', opening_balance: 0 } }]));
  assert.equal(c.status, 'ok');
  const [bad] = await as(A, () => push([{ op_id: uuid(), table: 'wallets', id, kind: 'delete', base_version: c.record.version, data: null }]));
  assert.equal(bad.status, 'error'); assert.match(bad.message, /invalid_data/);
  const [ok] = await as(A, () => push([{ op_id: uuid(), table: 'wallets', id, kind: 'delete', base_version: c.record.version, data: {} }]));
  assert.equal(ok.status, 'ok'); assert.ok(ok.record.deleted_at);
});
