// Jalankan: CHROME_PATH=... npm run test:e2e   (butuh Chrome/Edge terpasang)
// E2E: app nyata di Chrome headless + Supabase palsu yang meneruskan ke PGlite (migration + RLS asli).
import http from 'node:http';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import puppeteer from 'puppeteer-core';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(HERE, '..', '..');
const MODE = process.argv[2] || 'sync'; // 'sync' | 'local'
const { PGlite } = await import(new URL('file:///' + join(ROOT, 'node_modules/@electric-sql/pglite/dist/index.js').replace(/\\/g, '/')));
const A = '11111111-1111-4111-8111-111111111111';
const PORT = MODE === 'sync' ? 4173 : 4174;

// ---------- PGlite ----------
const db = new PGlite();
await db.exec(`
create role authenticated nologin; create role anon nologin;
create schema auth; create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}');
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text); alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
create publication supabase_realtime;`);
const mig = join(ROOT, 'supabase/migrations');
for (const f of readdirSync(mig).sort()) await db.exec(readFileSync(join(mig, f), 'utf8'));
await db.exec(`grant usage on schema public, auth, storage to authenticated; grant execute on function auth.uid() to authenticated;`); // grant tabel HANYA dari migrasi
await db.query(`insert into auth.users (id, email) values ($1, 'a@example.com')`, [A]);

let lock = Promise.resolve();
const asUser = (fn) => (lock = lock.then(async () => {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${A}', false); set role authenticated;`);
  try { return await fn(); } finally { await db.exec('reset role;'); }
}));
const TABLES = ['profiles', 'wallets', 'categories', 'transactions', 'transfers', 'budgets', 'budget_items', 'attachments', 'devices'];
const sql = async (q, p) => (await asUser(() => db.query(q, p))).rows;

// ---------- server statis ----------
const FAKE = readFileSync(join(HERE, 'fake-supabase.js'), 'utf8').replace('__UID__', A);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.gz': 'application/gzip', '.wasm': 'application/wasm' };
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (MODE === 'sync' && p === '/vendor/supabase.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(FAKE); }
  if (p === '/assets/js/config.js') {
    const [u, k] = MODE === 'sync' ? ['https://fake.supabase.co', 'anon'] : ['', ''];
    res.writeHead(200, { 'content-type': 'text/javascript' });
    return res.end(readFileSync(join(ROOT, 'assets/js/config.js'), 'utf8')
      .replace(/supabaseUrl:\s*(['"]).*?\1/, `supabaseUrl: '${u}'`).replace(/supabaseAnonKey:\s*(['"]).*?\1/, `supabaseAnonKey: '${k}'`));
  }
  // Tiru "npx serve" (cleanUrls): /index.html -> 301 /index
  if (p === '/index.html') { res.writeHead(301, { location: '/index' }); return res.end(); }
  const f = join(ROOT, p === '/' || p === '/index' ? 'index.html' : p);
  if (!f.startsWith(ROOT) || !existsSync(f) || statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[extname(f)] || 'application/octet-stream' });
  res.end(readFileSync(f));
});
const listen = () => new Promise(r => server.listen(PORT, r));
const stopServer = () => new Promise(r => { server.close(r); server.closeAllConnections(); });
await listen();

// ---------- browser ----------
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-first-run'] });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
page.on('dialog', d => d.accept());

await page.exposeFunction('__pgRpc', async (paramsJson) => {
  const p = JSON.parse(paramsJson);
  const r = await sql('select public.sync_push($1, $2::jsonb) as r', [p.p_device_id, JSON.stringify(p.p_ops)]);
  return JSON.stringify({ data: r[0].r, error: null });
});
await page.exposeFunction('__pgQuery', async (stJson) => {
  const st = JSON.parse(stJson);
  if (!TABLES.includes(st.table)) return JSON.stringify({ data: null, error: { message: 'bad table' } });
  try {
    if (st.op === 'select') {
      const rows = await sql(`select coalesce(jsonb_agg(x order by x->>'updated_at', x->>'id'), '[]'::jsonb) as d from (select to_jsonb(t) x from public.${st.table} t where ($1::timestamptz is null or updated_at >= $1) order by updated_at, id offset $2 limit $3) s`, [st.gte, st.from, st.to - st.from + 1]);
      return JSON.stringify({ data: rows[0].d, error: null });
    }
    if (st.op === 'upsert') { await sql(`insert into public.${st.table} (id, device_name, user_agent) values ($1,$2,$3) on conflict (id) do nothing`, [st.obj.id, st.obj.device_name, st.obj.user_agent]); return JSON.stringify({ data: null, error: null }); }
    if (st.op === 'update') { await sql(`update public.${st.table} set last_sync_at = $1 where id = $2`, [st.obj.last_sync_at, st.eq]); return JSON.stringify({ data: null, error: null }); }
  } catch (e) { return JSON.stringify({ data: null, error: { message: e.message } }); }
  return JSON.stringify({ data: null, error: { message: 'unsupported' } });
});

const URL0 = `http://localhost:${PORT}/`;
let passed = 0, failed = 0;
async function step(name, fn) {
  try { await fn(); passed++; console.log('✔', name); }
  catch (e) { failed++; console.log('✖', name, '\n   ', e.message.split('\n')[0]); await page.screenshot({ path: join(HERE, `fail-${MODE}-${passed + failed}.png`) }).catch(() => {}); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };
const wait = (fn, arg, t = 15000) => page.waitForFunction(fn, { timeout: t, polling: 100 }, arg);
const click = async sel => { await page.waitForSelector(sel, { visible: true, timeout: 10000 }); await page.$eval(sel, e => e.click()); };
const type = async (sel, v) => { await page.waitForSelector(sel, { visible: true }); await page.$eval(sel, e => { e.value = ''; e.focus(); }); await page.keyboard.type(String(v)); };
const idb = (store, uid = MODE === 'sync' ? A : 'local') => page.evaluate((store, uid) => new Promise((res, rej) => {
  const r = indexedDB.open('pf-' + uid); r.onsuccess = () => { const q = r.result.transaction(store).objectStore(store).getAll(); q.onsuccess = () => { res(q.result.map(x => ({ ...x, _blob: undefined }))); r.result.close(); }; q.onerror = () => rej(q.error); };
}), store, uid);
const count = async (table, where = 'true') => (await sql(`select count(*)::int n from public.${table} where ${where}`))[0].n;
const syncIdle = () => wait(() => !document.querySelector('#syncTxt').textContent.includes('Sinkron…'));
const syncNow = async () => { await page.evaluate(() => document.querySelector('#syncBtn').click()); await new Promise(r => setTimeout(r, 300)); await syncIdle(); };

async function addTx({ type: t = 'expense', amount, party, wallet }) {
  await click('[data-new="expense"]');
  await click(`#v-form [data-type="${t}"]`);
  await type('#amount', amount);
  if (party) await type('#party', party);
  if (wallet) await page.select('#wallet', await page.evaluate(n => [...document.querySelectorAll('#wallet option')].find(o => o.textContent.startsWith(n)).value, wallet));
  await click('#saveBtn');
  await wait(() => document.querySelector('#v-home').classList.contains('on'));
}

// ================= Skenario =================
await page.goto(URL0, { waitUntil: 'networkidle0' });

if (MODE === 'local') {
  // Data aplikasi versi lama
  await page.evaluate(() => new Promise(res => { const r = indexedDB.open('dompet-offline', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => { const t = r.result.transaction('kv', 'readwrite'); const s = t.objectStore('kv');
      s.put([{ name: 'Tunai', start: 0 }, { name: 'BCA', start: 250000 }], 'acc');
      s.put([{ id: 'x1', type: 'out', amount: 15000, fee: 1000, date: '2026-12-01', time: '08:00', account: 'BCA', category: 'Makan & Minum', party: 'Kopi', ref: '' },
             { id: 'x2', type: 'in', amount: 40000, date: '2026-12-02', account: 'GoPay', category: 'Pemasukan Lain', party: 'Teman' }], 'tx');
      t.oncomplete = () => { r.result.close(); res(); }; }; }));
  await page.reload({ waitUntil: 'networkidle0' });
  await step('tanpa konfigurasi: tampil pilihan mode lokal', async () => {
    await page.waitForSelector('#v-auth .brand', { visible: true });
    await page.screenshot({ path: join(HERE, 'brand.png') });
    await click('#btnLocalMode');
  });
  await step('onboarding mode lokal', async () => {
    await page.waitForSelector('#obSkip', { visible: true });
    await (await page.$('#fOnboard')).screenshot({ path: join(HERE, 'onboard.png') });
    await type('#obName', 'Citra'); await type('#obWOpen', '100000'); await click('#fOnboard button[type=submit]');
    await wait(() => document.querySelector('#hdrBal').textContent === 'Rp100.000');
  });
  await step('catat pengeluaran → saldo berkurang, tanpa outbox', async () => {
    await addTx({ amount: 25000, party: 'Warung' });
    await wait(() => document.querySelector('#hdrBal').textContent === 'Rp75.000');
    assert((await idb('outbox')).length === 0, 'mode lokal tidak boleh mengisi outbox');
    const txt = await page.$eval('#syncTxt', e => e.textContent); assert(txt === 'Mode lokal', txt);
  });
  await step('impor data versi lama: dompet, kategori, transaksi', async () => {
    await wait(() => document.querySelector('#homeAlerts').textContent.includes('versi lama'));
    await click('header [data-go="set"]'); await click('#legacyImport'); await click('#mYes');
    await wait(() => document.querySelector('#hdrBal').textContent === 'Rp349.000'); // 75rb + 250rb − 16rb + 40rb
    const ws = (await idb('wallets')).map(w => w.name).sort().join(','); assert(ws === 'BCA,GoPay,Tunai', ws);
    const tx = await idb('transactions'); assert(tx.filter(t => t.source === 'import').length === 2, 'tx impor');
    await click('nav [data-go="home"]');
  });
  await step('simpanan: di luar total, nominal disamarkan, tidak bisa untuk pengeluaran', async () => {
    const text = sel => page.$eval(sel, e => e.textContent);
    await click('#v-home [data-go="wallets"]');
    await type('#wName', 'Dana Darurat'); await type('#wNo', '9876 5432 10'); await page.select('#wType', 'savings'); await type('#wOpen', '700000');
    await click('#wForm button[type=submit]');
    await wait(() => document.querySelector('#walletList').textContent.includes('Dana Darurat'));
    assert(!(await text('#walletList')).includes('700.000'), 'saldo simpanan bocor di daftar dompet');
    await page.evaluate(() => [...document.querySelectorAll('#walletList [data-wallet]')].find(b => b.textContent.includes('Dana Darurat')).click());
    await click('#mNo');
    assert(await page.$eval('#wName', e => e.value) === '', 'form simpanan terbuka tanpa izin');
    await click('#v-wallets [data-back]');
    assert(await text('#hdrBal') === 'Rp349.000', 'simpanan masuk total');
    await click('[data-new="expense"]');
    const opts = await text('#wallet'); assert(!opts.includes('Dana Darurat') && opts.includes('BCA'), opts);
    await click('#v-form [data-back]');
    await click('[data-new-transfer]');
    assert(await page.$eval('#trTo', e => e.selectedOptions[0].textContent) === 'Dana Darurat', 'tujuan bawaan');
    await type('#trAmount', '51000'); await click('#trForm button[type=submit]');
    await wait(() => document.querySelector('#hdrBal').textContent === 'Rp298.000');
    assert(!/51\.000|751/.test(await text('#v-home')), 'nominal bocor di beranda');
    await click('nav [data-go="report"]');
    await wait(() => document.querySelector('#rWallets').textContent.includes('Dana Darurat'));
    assert(!/51\.000/.test(await text('#rWallets') + await text('#rTransfers')), 'nominal bocor di laporan');
    await click('nav [data-go="home"]');
    await page.setViewport({ width: 390, height: 844 });
    await page.screenshot({ path: join(HERE, 'savings-hidden.png') });
    await click('#accList [data-peek]');
    assert((await text('#accList')).includes('Rp751.000') && (await text('#recent')).includes('Rp51.000'), 'tombol mata tidak menampilkan');
    await browser.defaultBrowserContext().overridePermissions(URL0, ['clipboard-read', 'clipboard-sanitized-write']);
    await click('#accList [data-copy]'); await wait(() => document.querySelector('#toast').textContent.includes('disalin'));
    assert(await page.evaluate(() => navigator.clipboard.readText()) === '9876543210', 'nomor tidak tersalin');
    const sizes = await page.$$eval('#accList .wcard', c => c.map(e => Math.round(e.offsetWidth) + 'x' + Math.round(e.offsetHeight))); assert(new Set(sizes).size === 1, 'ukuran kartu beda: ' + sizes);
    await click('nav [data-go="home"]'); await click('#v-home [data-go="wallets"]'); await new Promise(r => setTimeout(r, 700)); await page.screenshot({ path: join(HERE, 'wallets-mobile.png') }); await click('#v-wallets [data-back]');
    await page.setViewport({ width: 1000, height: 900, deviceScaleFactor: 2 }); await page.$eval('#accList', e => { e.scrollLeft = 9999; }); await new Promise(r => setTimeout(r, 1000));
    await (await page.$('#accList')).screenshot({ path: join(HERE, 'savings-shown.png') }); await (await page.$('#recent')).screenshot({ path: join(HERE, 'recent-icons.png') });
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]); await new Promise(r => setTimeout(r, 400)); await (await page.$('#accList')).screenshot({ path: join(HERE, 'savings-dark.png') }); await page.emulateMediaFeatures([]);
    await page.setViewport({ width: 390, height: 844 });
    await click('#accList [data-peek]');
    assert(!(await text('#accList')).includes('751.000'), 'tombol mata tidak menyembunyikan');
    await click('#accList [data-peek]'); // biarkan terlihat → reload harus menyembunyikan lagi
  });
  await step('data bertahan setelah reload (server dimatikan → dari cache SW)', async () => {
    await page.evaluate(() => navigator.serviceWorker.ready);
    await stopServer();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await wait(() => document.querySelector('#hdrBal')?.textContent === 'Rp298.000', null, 20000);
    assert(!(await page.$eval('#accList', e => e.textContent)).includes('751.000'), 'simpanan masih terlihat setelah reload');
    await listen();
  });
} else {
  await step('sesi ada → pull profil → onboarding', async () => { await wait(() => document.querySelector('#v-onboard').classList.contains('on')); });
  await step('onboarding: profil, dompet, kategori default tersinkron ke server', async () => {
    await type('#obName', 'Citra'); await type('#obWName', 'Tunai'); await type('#obWOpen', '500000');
    await click('#fOnboard button[type=submit]');
    await wait(() => document.querySelector('#hdrBal').textContent === 'Rp500.000');
    await syncNow();
    await wait(() => document.querySelector('#syncTxt').textContent === 'Tersinkron', null, 15000);
    assert(await count('wallets') === 1, 'wallet server'); assert(await count('categories') === 12, 'kategori server = ' + await count('categories'));
    assert((await sql('select onboarded from public.profiles'))[0].onboarded === true, 'profil onboarded');
    assert(await count('devices') === 1, 'device terdaftar');
  });
  await step('tambah dompet BCA + pengeluaran → tersinkron', async () => {
    await click('[data-go="wallets"]'); await type('#wName', 'BCA'); await type('#wNo', '1234567890'); await type('#wOpen', '1000000'); await click('#wForm button[type=submit]');
    await wait(() => document.querySelector('#walletList').textContent.includes('BCA'));
    await click('#v-wallets [data-back]');
    await addTx({ amount: 50000, party: 'Indomaret', wallet: 'Tunai' });
    await syncNow();
    assert(await count('transactions') === 1, 'tx server'); assert(await count('wallets') === 2, 'wallet server');
    assert(await count('wallets', "account_number = '1234567890'") === 1, 'nomor rekening tidak sampai server');
    assert((await page.$eval('#accList', e => e.textContent)).includes('1234567890'), 'nomor rekening tidak tampil');
    const local = await idb('transactions'); assert(local[0]._sync === 'synced' && local[0].version === 1, JSON.stringify(local[0]));
  });
  await step('server belum punya kolom nomor → nomor lokal tidak hilang setelah sync', async () => {
    await db.exec('alter table public.wallets drop column account_number');
    await click('[data-go="wallets"]');
    await page.evaluate(() => [...document.querySelectorAll('#walletList [data-wallet]')].find(b => b.textContent.includes('Tunai')).click());
    await type('#wNo', 'abc'); await click('#wForm button[type=submit]');
    assert((await page.$eval('#wErr', e => e.textContent)).includes('Nomor'), 'nomor tidak valid diterima');
    await type('#wNo', '0812-3456'); await click('#wForm button[type=submit]');
    await wait(() => document.querySelector('#walletList').textContent.includes('0812-3456'));
    await syncNow(); await syncNow();
    const w = (await idb('wallets')).find(w => w.name === 'Tunai');
    assert(w._sync === 'synced' && w.account_number === '0812-3456', JSON.stringify(w));
    await db.exec(readFileSync(join(mig, '20261221000100_wallet_account_number.sql'), 'utf8'));
    await click('#v-wallets [data-back]');
  });
  await step('hapus dompet yang sudah tersinkron → terhapus di server, tanpa gagal sinkron', async () => {
    await click('[data-go="wallets"]'); await type('#wName', 'Dompet Sementara'); await click('#wForm button[type=submit]');
    await wait(() => document.querySelector('#walletList').textContent.includes('Dompet Sementara'));
    await syncNow();
    assert(await count('wallets', "name = 'Dompet Sementara' and deleted_at is null") === 1, 'wallet belum di server');
    await page.evaluate(() => [...document.querySelectorAll('#walletList [data-wallet]')].find(b => b.textContent.includes('Dompet Sementara')).click());
    await click('#wDel'); await click('#mYes');
    await wait(() => !document.querySelector('#walletList').textContent.includes('Dompet Sementara'));
    await click('#v-wallets [data-back]');
    await syncNow();
    assert(await count('wallets', "name = 'Dompet Sementara' and deleted_at is not null") === 1, 'wallet tidak terhapus di server');
    const bad = (await idb('outbox')).filter(o => o.status !== 'pending');
    assert(bad.length === 0, 'outbox bermasalah: ' + JSON.stringify(bad.map(o => [o.kind, o.status, o.error])));
  });
  await step('OFFLINE: catat pemasukan + transfer → antre di outbox', async () => {
    await page.setOfflineMode(true);
    await wait(() => !navigator.onLine);
    await addTx({ type: 'income', amount: 2000000, party: 'Kantor', wallet: 'BCA' });
    await click('[data-new-transfer]');
    await page.select('#trFrom', await page.evaluate(() => [...document.querySelectorAll('#trFrom option')].find(o => o.textContent === 'BCA').value));
    await page.select('#trTo', await page.evaluate(() => [...document.querySelectorAll('#trTo option')].find(o => o.textContent === 'Tunai').value));
    await type('#trAmount', '300000'); await click('#trForm button[type=submit]');
    await wait(() => document.querySelector('#v-home').classList.contains('on'));
    const ob = (await idb('outbox')).filter(o => o.status === 'pending');
    assert(ob.length === 2, 'outbox pending = ' + ob.length);
    const chip = await page.$eval('#syncTxt', e => e.textContent); assert(chip === 'Offline · 2', chip);
    assert(await count('transactions') === 1, 'server belum berubah');
    // total kekayaan: 500rb + 1jt − 50rb + 2jt = 3.450.000 (transfer tidak mengubah total)
    const bal = await page.$eval('#hdrBal', e => e.textContent); assert(bal === 'Rp3.450.000', bal);
  });
  await step('OFFLINE: reload (server mati) → app shell dari SW, data tetap ada', async () => {
    await stopServer();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await wait(() => document.querySelector('#hdrBal')?.textContent === 'Rp3.450.000', null, 20000);
    const off = await page.$eval('#offbar', e => !e.hidden); assert(off, 'banner offline');
    await listen();
  });
  await step('ONLINE lagi → outbox terkirim satu kali', async () => {
    await page.setOfflineMode(false);
    await wait(() => document.querySelector('#syncTxt').textContent === 'Tersinkron', null, 20000);
    assert(await count('transactions') === 2, 'tx server = ' + await count('transactions'));
    assert(await count('transfers') === 1, 'transfer server');
    assert((await idb('outbox')).length === 0, 'outbox kosong');
  });
  await step('koneksi putus SETELAH server commit → retry tidak menggandakan', async () => {
    await page.evaluate(() => { window.__failAfterCommit = true; });
    await addTx({ amount: 12345, party: 'Ack hilang' });
    await syncNow();
    let ob = await idb('outbox'); assert(ob.length === 1 && ob[0].attempts === 1, 'op masih pending setelah gagal: ' + JSON.stringify(ob.map(o => [o.status, o.attempts])));
    assert(await count('transactions', 'amount = 12345') === 1, 'server sudah commit');
    await syncNow();
    ob = await idb('outbox'); assert(ob.length === 0, 'outbox kosong setelah retry');
    assert(await count('transactions', 'amount = 12345') === 1, 'tidak ada duplikat');
  });
  await step('edit setelah sync → update dengan base_version, versi naik', async () => {
    await page.evaluate(() => [...document.querySelectorAll('#recent [data-tx]')].find(b => b.textContent.includes('Ack hilang')).click());
    await type('#note', 'diedit'); await click('#saveBtn');
    await syncNow();
    const r = (await sql(`select version, note from public.transactions where amount = 12345`))[0];
    assert(r.version === 2 && r.note === 'diedit', JSON.stringify(r));
  });
  await step('perubahan dari perangkat lain ter-pull', async () => {
    const w = (await sql(`select id from public.wallets where name = 'Tunai'`))[0].id;
    await sql(`insert into public.transactions (user_id, wallet_id, type, amount, date, party) values ($1, $2, 'expense', 777, current_date, 'Dari HP lain')`, [A, w]);
    await syncNow();
    await wait(() => document.querySelector('#recent').textContent.includes('Dari HP lain'));
  });
  await step('konflik terdeteksi & bisa diselesaikan ("pakai versi saya")', async () => {
    await sql(`update public.wallets set name = 'BCA Utama' where name = 'BCA'`); // perangkat lain
    await click('[data-go="wallets"]');
    await page.evaluate(() => [...document.querySelectorAll('#walletList [data-wallet]')].find(b => b.textContent.includes('BCA')).click());
    await type('#wName', 'BCA Saya'); await click('#wForm button[type=submit]');
    await syncNow();
    const ob = await idb('outbox'); assert(ob.length === 1 && ob[0].status === 'conflict', 'status: ' + JSON.stringify(ob.map(o => o.status)));
    await click('#v-wallets [data-back]'); await click('[data-go="set"]');
    await click('[data-keep-mine]');
    await syncNow();
    const n = (await sql(`select name, version from public.wallets where name like 'BCA%'`))[0];
    assert(n.name === 'BCA Saya' && n.version === 3, JSON.stringify(n));
    assert((await idb('outbox')).length === 0, 'outbox kosong');
  });
  await step('wallet yang punya aktivitas tidak bisa dihapus', async () => {
    await click('nav [data-go="home"]'); await click('#v-home [data-go="wallets"]');
    await page.evaluate(() => [...document.querySelectorAll('#walletList [data-wallet]')].find(b => b.textContent.includes('Tunai')).click());
    await click('#wDel');
    const e = await page.$eval('#wErr', e => e.textContent); assert(e.includes('tidak bisa dihapus'), e);
    await click('#v-wallets [data-back]');
  });
  await step('anggaran: peringatan muncul di beranda', async () => {
    await click('[data-go="budgets"]'); await click('#bNew');
    await type('#bName', 'Bulanan'); await type('#bTotal', '60000');
    await click('#bForm button[type=submit]');
    await wait(() => document.querySelector('#budgetList').textContent.includes('Bulanan'));
    await click('[data-go="home"]');
    await wait(() => document.querySelector('#homeAlerts').textContent.includes('melebihi batas') || document.querySelector('#homeAlerts').textContent.includes('mendekati batas'));
    await syncNow();
    assert(await count('budgets') === 1, 'budget server');
  });
  await step('laporan: income vs expense, transfer terpisah', async () => {
    await click('[data-go="report"]');
    await wait(() => document.querySelector('#rIn').textContent === 'Rp2.000.000');
    const out = await page.$eval('#rOut', e => e.textContent); assert(out === 'Rp63.122', out); // 50.000 + 12.345 + 777
    const trf = await page.$eval('#rTransfers', e => e.textContent); assert(trf.includes('BCA Saya → Tunai'), trf);
  });
  await step('scan: draft dari gambar, AI (fake) mengisi, konfirmasi membuat transaksi + bukti', async () => {
    await click('nav [data-go="scan"]');
    const input = await page.$('#file');
    await input.uploadFile(join(HERE, 'receipt.png'));
    await wait(() => document.querySelector('#v-form').classList.contains('on'), null, 90000);
    const amt = await page.$eval('#amount', e => e.value); assert(amt === '87.500', 'amount ' + amt);
    const btn = await page.$eval('#saveBtn', e => e.textContent); assert(btn === 'Konfirmasi & simpan', btn);
    assert(await count('transactions', `party = 'Toko Fake'`) === 0, 'belum jadi transaksi sebelum konfirmasi');
    await page.$eval('#date', e => { e.value = '2026-12-08'; });
    await click('#saveBtn');
    await syncNow();
    assert(await count('transactions', `party = 'Toko Fake' and source = 'scan'`) === 1, 'tx scan');
    assert(await count('attachments') === 1, 'attachment');
    assert((await idb('scan_drafts')).length === 0, 'draft terhapus');
  });
  await step('logout + hapus data lokal → database lokal dihapus', async () => {
    await click('header [data-go="set"]'); await click('#logout'); await click('#mYes');
    await wait(() => document.querySelector('#v-auth').classList.contains('on'));
    const dbs = await page.evaluate(() => indexedDB.databases().then(d => d.map(x => x.name)));
    assert(!dbs.includes('pf-' + A), 'db masih ada: ' + dbs);
  });
  await step('daftar → diminta verifikasi email, email terisi, bisa kirim ulang', async () => {
    await click('[data-auth-tab="register"]');
    await type('#reName', 'Baru'); await type('#reEmail', 'baru@example.com'); await type('#rePass', 'password123');
    await click('#fRegister button[type=submit]');
    await wait(() => !document.querySelector('#authMsg').hidden && !document.querySelector('#fLogin').hidden);
    const r = await page.evaluate(() => ({ msg: document.querySelector('#authMsg').textContent, email: document.querySelector('#liEmail').value, resend: !document.querySelector('#btnResend').hidden }));
    assert(/verifikasi/.test(r.msg) && r.email === 'baru@example.com' && r.resend, JSON.stringify(r));
    await click('#btnResend');
    await wait(() => window.__resent === 1 && document.querySelector('#btnResend').disabled);
    await (await page.$('#v-auth .card')).screenshot({ path: join(HERE, 'register-verify.png') });
    await page.evaluate(() => { document.querySelector('#liEmail').value = ''; });
  });
  await step('login lagi → data ditarik ulang dari cloud', async () => {
    await type('#liEmail', 'a@example.com'); await type('#liPass', 'password123');
    await click('#liPass + .eye');
    assert(await page.$eval('#liPass', e => e.type) === 'text', 'tombol mata tidak menampilkan password');
    await (await page.$('#fLogin')).screenshot({ path: join(HERE, 'login-eye.png') });
    await click('#liPass + .eye');
    assert(await page.$eval('#liPass', e => e.type) === 'password', 'tombol mata tidak menyembunyikan lagi');
    await click('#fLogin button[type=submit]');
    await wait(() => document.querySelector('#fLogin button[type=submit]').classList.contains('loading'), null, 3000);
    await (await page.$('#fLogin')).screenshot({ path: join(HERE, 'login-loading.png') });
    await click('#fLogin button[type=submit]'); // klik ganda saat loading diabaikan
    await wait(() => document.querySelector('#v-home').classList.contains('on'), null, 20000);
    await wait(() => document.querySelector('#recent').textContent.includes('Toko Fake'));
    await wait(() => !document.querySelector('#fLogin button[type=submit]').classList.contains('loading'));
  });
}

if (MODE === 'local') {
  await page.setViewport({ width: 390, height: 844 });
  await page.evaluate(() => document.querySelector('nav [data-go="home"]').click()); await new Promise(r => setTimeout(r, 400)); await page.screenshot({ path: join(HERE, 'home-mobile.png') });
  await page.evaluate(() => document.querySelector('[data-new-transfer]').click()); await new Promise(r => setTimeout(r, 300)); await page.screenshot({ path: join(HERE, 'transfer-mobile.png') });
  const charts = await page.evaluate(async () => {
    document.querySelector('nav [data-go="report"]').click(); await new Promise(r => setTimeout(r, 400));
    return ['#homeFlow', '#rBalChart', '#rFlowChart', '#hdrSpark'].map(s => !!document.querySelector(s + ' svg path'));
  });
  if (charts.includes(false)) { failed++; console.log('✖ grafik tidak tergambar', charts); } else { passed++; console.log('✔ grafik tergambar (beranda, header, laporan)'); }
  await page.screenshot({ path: join(HERE, 'report-light.png'), fullPage: true });
  for (const [sel, file] of [['#rFlowChart', 'tip-flow.png'], ['#rBalChart', 'tip-balance.png']]) {
    const hit = await page.$(sel + ' .hit:last-of-type'); await hit.scrollIntoView();
    const b = await hit.boundingBox(); await page.mouse.move(b.x + b.width * 0.85, b.y + b.height * 0.5);
    await new Promise(r => setTimeout(r, 150)); await (await page.$(sel)).screenshot({ path: join(HERE, file) });
  }
  await page.evaluate(() => document.querySelector('header [data-go="set"]').click()); await new Promise(r => setTimeout(r, 400));
  await (await page.$('#v-set .credit')).screenshot({ path: join(HERE, 'credit.png') });
  await step('kategori: tab, maks 12 chip + tampilkan semua, cari', async () => {
    await page.evaluate(() => document.querySelector('header [data-go="set"]').click());
    await page.waitForSelector('#catForm', { visible: true });
    const names = ['Beli ikan', 'Cicilan indodana', 'Claude', 'Donasi & Sedekah', 'Kuota internet', 'Listrik', 'Air PDAM', 'Bensin', 'Parkir', 'Kopi', 'Laundry', 'Pulsa', 'Skincare', 'Langganan musik', 'Hadiah'];
    for (const n of names) {
      await page.evaluate(n => { document.querySelector('#catName').value = n; document.querySelector('#catType').value = 'expense'; document.querySelector('#catForm').requestSubmit(); }, n);
      await wait(n => [...document.querySelectorAll('#catList .nm')].some(e => e.textContent === n) || !document.querySelector('#catMore').hidden, n);
    }
    const st = await page.evaluate(() => ({ chips: document.querySelectorAll('#catList .catchip').length, more: !document.querySelector('#catMore').hidden, search: !document.querySelector('#catSearch').hidden }));
    assert(st.chips === 12 && st.more && st.search, JSON.stringify(st));
    const card = await page.evaluateHandle(() => document.querySelector('#catList').closest('.card'));
    await card.screenshot({ path: join(HERE, 'categories.png') });
    await click('#catMore');
    assert(await page.$$eval('#catList .catchip', e => e.length) > 12, 'tampilkan semua tidak menambah');
    await type('#catSearch', 'kopi');
    await wait(() => document.querySelectorAll('#catList .catchip').length === 1);
    await page.$eval('#catSearch', e => { e.value = ''; e.dispatchEvent(new Event('input')); });
    await click('[data-cat-tab="income"]');
    await wait(() => [...document.querySelectorAll('#catList .catchip')].every(e => e.classList.contains('inc')));
  });
  await step('PWA: ikon manifest termuat & banner pasang muncul otomatis', async () => {
    const icons = await page.evaluate(async () => {
      const m = await (await fetch('manifest.json')).json();
      return Promise.all(m.icons.map(async i => { const r = await fetch(i.src); return [i.src, r.status, r.headers.get('content-type')]; }));
    });
    assert(icons.every(([, st, ct]) => st === 200 && /image/.test(ct)), JSON.stringify(icons));
    await page.evaluate(() => {
      const e = new Event('beforeinstallprompt', { cancelable: true });
      e.prompt = () => { window.__prompted = true; }; e.userChoice = Promise.resolve({ outcome: 'accepted' });
      dispatchEvent(e);
    });
    await wait(() => !document.querySelector('#installBar').hidden, null, 6000);
    await new Promise(r => setTimeout(r, 600)); await page.screenshot({ path: join(HERE, 'install-banner.png') });
    await click('#installYes');
    await wait(() => window.__prompted === true && document.querySelector('#installBar').hidden);
  });
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  await page.evaluate(() => document.querySelector('nav [data-go="home"]').click()); await new Promise(r => setTimeout(r, 400)); await page.screenshot({ path: join(HERE, 'home-dark.png'), fullPage: true });
  await page.evaluate(() => document.querySelector('nav [data-go="report"]').click()); await new Promise(r => setTimeout(r, 400)); await page.screenshot({ path: join(HERE, 'report-dark.png'), fullPage: true });
}
console.log(`\n${passed} lulus, ${failed} gagal`);
if (errors.length) console.log('Error di halaman:\n  ' + [...new Set(errors)].slice(0, 15).join('\n  '));
await browser.close(); await stopServer().catch(() => {});
process.exit(failed ? 1 : 0);
