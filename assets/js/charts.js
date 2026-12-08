// Grafik SVG ringan tanpa library — aman offline.
// Warna dari CSS: --c-in / --c-out / --c-line (sudah divalidasi untuk buta warna, terang & gelap).
// Teks selalu memakai warna teks (bukan warna seri); identitas seri = legenda + swatch.
// Setiap grafik punya tooltip saat disentuh/hover dan tabel data (<details>) untuk aksesibilitas.
import { esc, rp } from './utils.js';

const NS = 'http://www.w3.org/2000/svg';

// Rupiah ringkas untuk sumbu: 1,2jt · 850rb · 1,5M
export function rpShort(n) {
  const a = Math.abs(n), s = n < 0 ? '−' : '';
  const f = (v, u) => s + (Math.round(v * 10) / 10).toLocaleString('id-ID') + u;
  if (a >= 1e9) return f(a / 1e9, 'M');
  if (a >= 1e6) return f(a / 1e6, 'jt');
  if (a >= 1e3) return f(a / 1e3, 'rb');
  return s + a;
}

// Skala "rapi": 0..max dibulatkan ke 1/2/2.5/5 × 10^k
function niceStep(range, ticks) {
  const raw = range / ticks, p = 10 ** Math.floor(Math.log10(raw || 1)), m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}
function niceDomain(lo, hi, ticks = 4) {
  if (lo === hi) { hi = lo + (Math.abs(lo) || 1); lo = Math.min(0, lo); }
  const st = niceStep(hi - lo, ticks);
  const a = Math.floor(lo / st) * st, b = Math.ceil(hi / st) * st;
  const t = []; for (let v = a; v <= b + st / 2; v += st) t.push(v);
  return { lo: a, hi: b, ticks: t };
}

// Batang: ujung data membulat 4px, sisi baseline siku.
function barPath(x, y0, w, y1) {
  const h = y0 - y1; if (h <= 0) return '';
  const r = Math.min(4, w / 2, h);
  return `M${x},${y0}V${y1 + r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 + r}V${y0}Z`;
}

function frame(el, h) {
  el.classList.add('chart');
  el.innerHTML = '';
  const w = Math.max(260, Math.round(el.clientWidth || el.parentElement?.clientWidth || 320));
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('width', w); svg.setAttribute('height', h);
  svg.setAttribute('role', 'img');
  const tip = document.createElement('div');
  tip.className = 'ctip'; tip.hidden = true;
  return { w, h, svg, tip };
}

// Tooltip: judul + baris [swatchVar|null, label, nilai]. Teks via textContent.
function showTip(el, tip, x, y, title, rows, xLeft = x) {
  tip.replaceChildren();
  const t = document.createElement('b'); t.textContent = title; tip.append(t);
  for (const [sw, k, v] of rows) {
    const r = document.createElement('div');
    if (sw) { const s = document.createElement('i'); s.style.background = `var(${sw})`; r.append(s); }
    const a = document.createElement('span'); a.textContent = k;
    const b = document.createElement('span'); b.className = 'num'; b.textContent = v;
    r.append(a, b); tip.append(r);
  }
  tip.hidden = false;
  const W = el.clientWidth, tw = tip.offsetWidth, th = tip.offsetHeight;
  let left = x + 12; if (left + tw > W - 4) left = xLeft - tw - 12; if (left < 4) left = 4;
  tip.style.left = left + 'px';
  tip.style.top = Math.max(0, y - th / 2) + 'px';
}

function table(head, rows) {
  return `<details class="ctable"><summary>Lihat tabel</summary><table><thead><tr>${head.map((h, i) => `<th${i ? ' class="num"' : ''}>${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td${i ? ' class="num"' : ''}>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></details>`;
}

function legend(items) {
  return `<div class="clegend">${items.map(([v, l]) => `<span><i style="background:var(${v})"></i>${esc(l)}</span>`).join('')}</div>`;
}

/**
 * Kolom berkelompok pemasukan vs pengeluaran.
 * data: [{label, title, income, expense}] · opts.active: indeks yang ditebalkan (periode terpilih)
 */
export function flowColumns(el, data, opts = {}) {
  const H = 210, M = { t: 12, r: 6, b: 26, l: 46 };
  const { w, svg, tip } = frame(el, H);
  const max = Math.max(0, ...data.flatMap(d => [d.income, d.expense]));
  const dom = niceDomain(0, max || 100_000);
  const pw = w - M.l - M.r, ph = H - M.t - M.b;
  const y = v => M.t + ph - (v - dom.lo) / (dom.hi - dom.lo) * ph;
  const gw = pw / data.length, bw = Math.max(4, Math.min(24, (gw * 0.72 - 2) / 2));
  const active = opts.active ?? data.length - 1;

  let s = '';
  for (const v of dom.ticks) s += `<line class="grid" x1="${M.l}" x2="${w - M.r}" y1="${y(v)}" y2="${y(v)}"/><text class="ax" x="${M.l - 6}" y="${y(v) + 4}" text-anchor="end">${esc(rpShort(v))}</text>`;
  data.forEach((d, i) => {
    const cx = M.l + gw * i + gw / 2, x1 = cx - bw - 1, x2 = cx + 1;
    s += `<path class="m-in" d="${barPath(x1, y(0), bw, Math.min(y(d.income), d.income ? y(0) - 2 : y(0)))}"/>`;
    s += `<path class="m-out" d="${barPath(x2, y(0), bw, Math.min(y(d.expense), d.expense ? y(0) - 2 : y(0)))}"/>`;
    s += `<text class="ax${i === active ? ' on' : ''}" x="${cx}" y="${H - 8}" text-anchor="middle">${esc(d.label)}</text>`;
    s += `<rect class="hit" data-i="${i}" x="${M.l + gw * i}" y="${M.t}" width="${gw}" height="${ph}"/>`;
  });
  s += `<line class="base" x1="${M.l}" x2="${w - M.r}" y1="${y(0)}" y2="${y(0)}"/>`;
  svg.innerHTML = s;
  svg.setAttribute('aria-label', `Grafik pemasukan dan pengeluaran, ${data.length} periode`);

  const hits = [...svg.querySelectorAll('.hit')];
  const on = e => {
    const r = e.target.closest('.hit'); if (!r) return;
    const i = +r.dataset.i, d = data[i];
    hits.forEach(h => h.classList.toggle('hov', h === r));
    const box = el.getBoundingClientRect();
    showTip(el, tip, M.l + gw * (i + 1), (e.clientY ?? box.top + H / 2) - box.top, d.title, [
      ['--c-in', 'Pemasukan', rp(d.income)], ['--c-out', 'Pengeluaran', rp(d.expense)], [null, 'Selisih', rp(d.income - d.expense)],
    ], M.l + gw * i);
  };
  svg.addEventListener('pointermove', on);
  svg.addEventListener('pointerdown', on);
  svg.addEventListener('pointerleave', () => { tip.hidden = true; hits.forEach(h => h.classList.remove('hov')); });

  el.insertAdjacentHTML('afterbegin', legend([['--c-in', 'Pemasukan'], ['--c-out', 'Pengeluaran']]));
  el.append(svg, tip);
  el.insertAdjacentHTML('beforeend', table(['Periode', 'Pemasukan', 'Pengeluaran', 'Selisih'],
    data.map(d => [d.title, rp(d.income), rp(d.expense), rp(d.income - d.expense)])));
}

/**
 * Tren saldo (garis + area) dengan crosshair.
 * pts: [{label, title, value}] — label sumbu x boleh kosong untuk dilewati.
 */
export function balanceArea(el, pts) {
  const H = 190, M = { t: 16, r: 14, b: 26, l: 46 };
  const { w, svg, tip } = frame(el, H);
  if (!pts.length) { el.innerHTML = '<div class="empty">Belum ada data untuk periode ini.</div>'; return; }
  const vals = pts.map(p => p.value);
  const lo = Math.min(...vals), hi = Math.max(...vals), pad = (hi - lo) * 0.15 || Math.abs(hi) * 0.1 || 1;
  const dom = niceDomain(lo >= 0 && lo - pad < 0 ? 0 : lo - pad, hi + pad);
  const pw = w - M.l - M.r, ph = H - M.t - M.b;
  const x = i => M.l + (pts.length === 1 ? pw / 2 : (i / (pts.length - 1)) * pw);
  const y = v => M.t + ph - (v - dom.lo) / (dom.hi - dom.lo) * ph;
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join('');
  const base = y(Math.max(dom.lo, Math.min(0, dom.hi)));
  const gid = 'g' + Math.random().toString(36).slice(2, 8);

  let s = `<defs><linearGradient id="${gid}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="var(--c-line)" stop-opacity=".22"/><stop offset="1" stop-color="var(--c-line)" stop-opacity="0"/></linearGradient></defs>`;
  for (const v of dom.ticks) s += `<line class="${v === 0 ? 'base' : 'grid'}" x1="${M.l}" x2="${w - M.r}" y1="${y(v)}" y2="${y(v)}"/><text class="ax" x="${M.l - 6}" y="${y(v) + 4}" text-anchor="end">${esc(rpShort(v))}</text>`;
  s += `<path d="${line}L${x(pts.length - 1)},${base}L${x(0)},${base}Z" fill="url(#${gid})"/>`;
  s += `<path class="m-line" d="${line}"/>`;
  // label sumbu x: maksimal ~6 supaya tidak bertabrakan
  const every = Math.max(1, Math.ceil(pts.length / 6));
  pts.forEach((p, i) => { if (p.label && (i % every === 0 || i === pts.length - 1) && (i === pts.length - 1 || pts.length - 1 - i >= Math.max(2, every))) s += `<text class="ax" x="${x(i)}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : i === pts.length - 1 ? 'end' : 'middle'}">${esc(p.label)}</text>`; });
  const lx = x(pts.length - 1), ly = y(vals.at(-1));
  s += `<circle class="m-dot" cx="${lx}" cy="${ly}" r="4"/>`;
  s += `<g class="xh" visibility="hidden"><line x1="0" x2="0" y1="${M.t}" y2="${M.t + ph}"/><circle r="4" class="m-dot"/></g>`;
  s += `<rect class="hit" x="${M.l}" y="0" width="${pw}" height="${H}"/>`;
  svg.innerHTML = s;
  svg.setAttribute('aria-label', `Tren total saldo, ${pts[0].title} sampai ${pts.at(-1).title}, terakhir ${rp(vals.at(-1))}`);

  const xh = svg.querySelector('.xh'), xl = xh.querySelector('line'), xc = xh.querySelector('circle');
  const on = e => {
    const box = svg.getBoundingClientRect();
    const px = (e.clientX - box.left) * (w / box.width);
    const i = Math.max(0, Math.min(pts.length - 1, Math.round(pts.length === 1 ? 0 : ((px - M.l) / pw) * (pts.length - 1))));
    const cx = x(i), cy = y(pts[i].value);
    xl.setAttribute('x1', cx); xl.setAttribute('x2', cx); xc.setAttribute('cx', cx); xc.setAttribute('cy', cy);
    xh.setAttribute('visibility', 'visible');
    const d = i ? pts[i].value - pts[i - 1].value : 0;
    showTip(el, tip, cx, cy, pts[i].title, [['--c-line', 'Saldo', rp(pts[i].value)], ...(i ? [[null, 'Perubahan', (d > 0 ? '+' : '') + rp(d)]] : [])]);
  };
  svg.addEventListener('pointermove', on);
  svg.addEventListener('pointerdown', on);
  svg.addEventListener('pointerleave', () => { tip.hidden = true; xh.setAttribute('visibility', 'hidden'); });

  el.append(svg, tip);
  // label langsung untuk nilai terakhir (satu-satunya label data)
  const lab = document.createElement('div');
  lab.className = 'clast'; lab.textContent = rp(vals.at(-1));
  el.prepend(lab);
  el.insertAdjacentHTML('beforeend', table(['Tanggal', 'Saldo'], pts.map(p => [p.title, rp(p.value)])));
}

// Sparkline dekoratif untuk kartu header (angka lengkap ada di teks sebelahnya).
export function sparkline(el, values) {
  if (values.length < 2) { el.innerHTML = ''; return; }
  const w = 120, h = 40, p = 3;
  const lo = Math.min(...values), hi = Math.max(...values), rg = hi - lo || 1;
  const x = i => p + (i / (values.length - 1)) * (w - 2 * p);
  const y = v => h - p - ((v - lo) / rg) * (h - 2 * p);
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  el.innerHTML = `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true">
    <path d="${d}L${x(values.length - 1)},${h}L${x(0)},${h}Z" fill="currentColor" opacity=".16"/>
    <path d="${d}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="${x(values.length - 1)}" cy="${y(values.at(-1))}" r="3.5" fill="currentColor"/></svg>`;
}
