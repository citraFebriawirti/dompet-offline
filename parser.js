/* Pembaca teks bukti transfer / pembayaran (bank & e-wallet Indonesia).
   Input: teks hasil OCR. Output: { amount, fee, date, time, type, source, party, ref, category, note } */
(function (root) {
  const SOURCES = [
    ['BCA', /\b(bca|m-?bca|klikbca|mybca)\b/i],
    ['Mandiri', /\b(mandiri|livin)\b/i],
    ['BRI', /\b(bri|brimo)\b/i],
    ['BNI', /\b(bni|wondr)\b/i],
    ['BSI', /\b(bsi|bank syariah indonesia)\b/i],
    ['CIMB Niaga', /\b(cimb|octo)\b/i],
    ['Bank Jago', /\bjago\b/i],
    ['SeaBank', /\bseabank\b/i],
    ['blu', /\bblu\s?(by|bca)/i],
    ['Permata', /\bpermata\b/i],
    ['GoPay', /\bgo-?pay\b/i],
    ['OVO', /\bovo\b/i],
    ['DANA', /\bdana\b/i],
    ['ShopeePay', /\bshopee\s?pay\b/i],
    ['LinkAja', /\blink\s?aja\b/i],
    ['Flip', /\bflip\b/i],
  ];

  const CATS = [
    ['Makan & Minum', /(resto|restoran|warung|kopi|coffee|cafe|bakso|ayam|mie|nasi|martabak|gofood|grabfood|shopeefood|kfc|mcd|starbucks|janji jiwa|kenangan|sate|makan)/i],
    ['Transportasi', /(gojek|goride|gocar|grab(?!food)|maxim|bensin|pertamina|shell|spbu|parkir|tol|e-?toll|krl|mrt|transjakarta|kai|tiket kereta)/i],
    ['Belanja', /(tokopedia|shopee(?!\s?pay|food)|lazada|blibli|indomaret|alfamart|alfamidi|superindo|hypermart|transmart|toko|mart)/i],
    ['Tagihan', /(pln|token listrik|listrik|pdam|bpjs|indihome|internet|wifi|pulsa|paket data|telkomsel|xl|indosat|tri|smartfren|tagihan|cicilan|asuransi|kos|sewa)/i],
    ['Kesehatan', /(apotek|apotik|klinik|rumah sakit|rs |dokter|halodoc|kimia farma|guardian|century)/i],
    ['Pendidikan', /(sekolah|kampus|kursus|spp|ukt|buku|udemy)/i],
    ['Hiburan', /(netflix|spotify|youtube|disney|bioskop|cgv|xxi|game|steam|google play|app store)/i],
    ['Donasi & Sedekah', /(infaq|infak|sedekah|zakat|donasi|masjid|kitabisa|wakaf)/i],
    ['Top Up / Transfer', /(top ?up|isi saldo|transfer antar)/i],
  ];

  const MONTHS = {
    jan: 1, januari: 1, january: 1, feb: 2, februari: 2, february: 2, mar: 3, maret: 3, march: 3,
    apr: 4, april: 4, mei: 5, may: 5, jun: 6, juni: 6, june: 6, jul: 7, juli: 7, july: 7,
    agu: 8, agt: 8, agus: 8, agustus: 8, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
    okt: 10, oktober: 10, oct: 10, october: 10, nov: 11, nop: 11, november: 11,
    des: 12, desember: 12, dec: 12, december: 12,
  };

  // "150.000" | "150.000,00" | "1,500,000.00" | "150000" -> 150000
  function toNumber(raw) {
    let s = String(raw).replace(/[^\d.,]/g, '');
    if (!s) return null;
    // sen di belakang: ,00 atau .00 (2 digit terakhir)
    const m = s.match(/^(.*)[.,](\d{2})$/);
    let cents = 0;
    if (m && /[.,]/.test(m[1]) === false && m[1].length <= 3 && s.length <= 6) {
      // angka kecil seperti "12,50": anggap desimal
      cents = +m[2] / 100; s = m[1];
    } else if (m && (/[.,]\d{3}$/.test(m[1]) || m[1].length > 3)) {
      cents = +m[2] / 100; s = m[1];
    }
    s = s.replace(/[.,]/g, '');
    if (!s) return null;
    const n = parseInt(s, 10) + cents;
    return isFinite(n) ? Math.round(n) : null;
  }

  const AMT = /(?:rp\.?|idr)\s*[:\-]?\s*(\d{1,3}(?:[.,\s]\d{3})+(?:[.,]\d{2})?|\d{3,}(?:[.,]\d{2})?)/gi;
  const BARE = /(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{2})?)/g;

  function findAmounts(line) {
    const out = [];
    let m;
    AMT.lastIndex = 0;
    while ((m = AMT.exec(line))) {
      const n = toNumber(m[1].replace(/\s/g, '.'));
      if (n) out.push(n);
    }
    if (!out.length) {
      BARE.lastIndex = 0;
      while ((m = BARE.exec(line))) {
        const n = toNumber(m[1]);
        if (n) out.push(n);
      }
    }
    return out;
  }

  function pad(n) { return String(n).padStart(2, '0'); }

  function findDate(text) {
    let m = text.match(/\b(\d{1,2})\s*[\-\/ ]\s*([A-Za-z]{3,9})\.?\s*[\-\/ ]\s*(\d{4}|\d{2})\b/);
    if (m && MONTHS[m[2].toLowerCase()]) {
      let y = +m[3]; if (y < 100) y += 2000;
      return `${y}-${pad(MONTHS[m[2].toLowerCase()])}-${pad(+m[1])}`;
    }
    m = text.match(/\b([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})\b/);
    if (m && MONTHS[m[1].toLowerCase()]) return `${m[3]}-${pad(MONTHS[m[1].toLowerCase()])}-${pad(+m[2])}`;
    m = text.match(/\b(\d{4})[\-\/](\d{1,2})[\-\/](\d{1,2})\b/);
    if (m) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
    m = text.match(/\b(\d{1,2})[\-\/.](\d{1,2})[\-\/.](\d{4}|\d{2})\b/);
    if (m && +m[2] <= 12) { let y = +m[3]; if (y < 100) y += 2000; return `${y}-${pad(+m[2])}-${pad(+m[1])}`; }
    return null;
  }

  function findTime(text) {
    const m = text.match(/\b([01]?\d|2[0-3])[:.]([0-5]\d)(?:[:.][0-5]\d)?\s*(wib|wita|wit)?\b/i);
    return m ? `${pad(+m[1])}:${m[2]}` : null;
  }

  function valueAfter(lines, i, re, textOnly) {
    const same = lines[i].replace(re, '').replace(/^[\s:.\-]+/, '').trim();
    const ok = v => v.length > 1 && (!textOnly || /[a-z]{2,}/i.test(v) && !/^(rp|idr)\b/i.test(v) && !/^[\d\s\-*x]+$/i.test(v));
    if (ok(same)) return same;
    for (let k = 1; k <= 3 && lines[i + k]; k++) {
      const v = lines[i + k].trim();
      if (ok(v)) return v;
      if (!textOnly) break;
    }
    return '';
  }

  function parseReceipt(text) {
    const raw = String(text || '');
    const lines = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const low = raw.toLowerCase();
    const r = { amount: null, fee: 0, date: null, time: null, type: 'out', source: null, party: '', ref: '', category: 'Lainnya', note: '' };

    // Nominal: utamakan baris berkata kunci total/nominal/jumlah
    const KEY_TOTAL = /(total\s*(bayar|pembayaran|transaksi|transfer)?|nominal|jumlah|amount|nilai transaksi|total debit)/i;
    const KEY_FEE = /(biaya|admin|fee)/i;
    const KEY_SKIP = /(saldo|balance|sisa|limit|poin|cashback|diskon)/i;
    let best = null, bestScore = -1, fallbackMax = 0;
    lines.forEach((ln, i) => {
      let nums = findAmounts(ln);
      // kata kunci di baris ini, angka di baris berikutnya
      if (!nums.length && KEY_TOTAL.test(ln) && lines[i + 1]) nums = findAmounts(lines[i + 1]);
      if (!nums.length) return;
      if (KEY_FEE.test(ln) && !/total/i.test(ln)) { if (!r.fee) r.fee = nums[0]; return; }
      if (KEY_SKIP.test(ln)) return;
      const n = Math.max(...nums);
      if (n > fallbackMax) fallbackMax = n;
      let score = 0;
      if (/^\s*total/i.test(ln)) score = 3;
      else if (KEY_TOTAL.test(ln)) score = 2;
      else if (/rp|idr/i.test(ln)) score = 1;
      if (score > bestScore || (score === bestScore && n > best)) { best = n; bestScore = score; }
    });
    r.amount = best || fallbackMax || null;
    // Jika "total" sudah termasuk biaya, jangan dobel
    if (r.fee && r.amount && bestScore === 3) r.fee = 0;

    r.date = findDate(raw);
    r.time = findTime(raw.replace(/\d{1,2}[\-\/.]\d{1,2}[\-\/.]\d{2,4}/g, ''));

    // Sumber = nama bank/wallet yang muncul paling awal (biasanya logo/judul di atas)
    let firstAt = Infinity;
    for (const [name, re] of SOURCES) { const m = raw.match(re); if (m && m.index < firstAt) { firstAt = m.index; r.source = name; } }

    if (/(diterima|uang masuk|dana masuk|menerima|terima uang|incoming|transfer masuk|you received|kredit\b)/i.test(low)) r.type = 'in';

    const KEY_PARTY = /^(nama penerima|penerima|tujuan|ke rekening|ke|kepada|merchant|nama merchant|dibayar ke|bayar ke|to|recipient|dari|pengirim|from)\b\s*:?/i;
    const KEY_REF = /^(no\.?\s*ref(erensi)?|ref(erence)?\s*(no|number)?|id transaksi|no\.?\s*transaksi|transaction id|kode transaksi|order id)\b\s*:?/i;
    lines.forEach((ln, i) => {
      if (!r.party && KEY_PARTY.test(ln)) {
        const isFrom = /^(dari|pengirim|from)/i.test(ln);
        if (isFrom === (r.type === 'in')) {
          const v = valueAfter(lines, i, KEY_PARTY, true);
          if (v) r.party = v.replace(/^(bank|rekening)\s*[:\-]?\s*/i, '').slice(0, 60);
        }
      }
      if (!r.ref && KEY_REF.test(ln)) {
        const v = valueAfter(lines, i, KEY_REF).replace(/\s+/g, '');
        if (/[0-9A-Z]{5,}/i.test(v)) r.ref = v.slice(0, 40);
      }
    });
    if (!r.party) {
      const bi = lines.findIndex(l => /(berhasil|sukses|success)/i.test(l));
      const cand = bi >= 0 && lines[bi + 1];
      if (cand && /[a-z]{3,}/i.test(cand) && !/(rp|idr|total|nominal|\d{1,2}[:.]\d{2})/i.test(cand) && !SOURCES.some(([, re]) => re.test(cand))) r.party = cand.slice(0, 60);
    }
    const KEY_NOTE = /^(berita|catatan|keterangan|deskripsi|pesan|note|remark)\b\s*:?/i;
    const ni = lines.findIndex(l => KEY_NOTE.test(l));
    if (ni >= 0) { const v = valueAfter(lines, ni, KEY_NOTE); if (v && !/^-+$/.test(v)) r.note = v.slice(0, 80); }

    const hay = [r.party, r.note, raw].join(' ');
    if (r.type === 'in') r.category = /(gaji|salary|payroll)/i.test(hay) ? 'Gaji' : 'Pemasukan Lain';
    else for (const [c, re] of CATS) { if (re.test(r.party + ' ' + r.note) || re.test(raw)) { r.category = c; break; } }
    return r;
  }

  root.parseReceipt = parseReceipt;
  root.toNumber = toNumber;
  if (typeof module !== 'undefined') module.exports = { parseReceipt, toNumber };
})(typeof window !== 'undefined' ? window : globalThis);
