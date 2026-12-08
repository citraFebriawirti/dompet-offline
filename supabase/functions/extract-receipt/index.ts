// Supabase Edge Function: extract-receipt
// Membaca bukti transaksi dari private storage milik user, lalu meminta Claude mengekstrak field-nya
// sebagai JSON terstruktur. Hasilnya DRAFT — client wajib meminta konfirmasi user.
//
// Secret (set lewat: supabase secrets set ANTHROPIC_API_KEY=...):
//   ANTHROPIC_API_KEY   — wajib, tidak pernah dikirim ke browser
//   SCAN_HOURLY_LIMIT   — opsional, default 30 scan / user / jam
//   ALLOWED_ORIGINS     — opsional, daftar origin dipisah koma (default *)
// SUPABASE_URL dan SUPABASE_ANON_KEY disediakan otomatis oleh runtime Edge Functions.
import Anthropic from "npm:@anthropic-ai/sdk";
import { createClient } from "npm:@supabase/supabase-js@2";
import { encodeBase64 } from "jsr:@std/encoding@1/base64";

const MODEL = "claude-opus-5-5";
const BUCKET = "receipts";
const MAX_BYTES = 10 * 1024 * 1024;
const HOURLY_LIMIT = Number(Deno.env.get("SCAN_HOURLY_LIMIT") ?? "30");
const ALLOWED_ORIGINS = (Deno.env.get("ALLOWED_ORIGINS") ?? "*").split(",").map((s) => s.trim()).filter(Boolean);

const DOC_TYPES = ["receipt", "bank_transfer", "ewallet_payment", "invoice", "other_payment", "not_a_transaction"] as const;
const DIRECTIONS = ["expense", "income", "unknown"] as const;

const nullable = (type: string) => ({ type: [type, "null"] });
const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "document_type", "transaction_direction", "merchant", "counterparty", "transaction_date", "transaction_time",
    "currency", "total_amount", "tax_amount", "fee_amount", "payment_method", "reference_number",
    "items", "suggested_category", "needs_user_review",
  ],
  properties: {
    document_type: { type: "string", enum: [...DOC_TYPES] },
    transaction_direction: { type: "string", enum: [...DIRECTIONS] },
    merchant: nullable("string"),
    counterparty: nullable("string"),
    transaction_date: { ...nullable("string"), description: "YYYY-MM-DD" },
    transaction_time: { ...nullable("string"), description: "HH:MM, 24 jam" },
    currency: { ...nullable("string"), description: "Kode ISO 4217, mis. IDR" },
    total_amount: { ...nullable("integer"), description: "Total dibayar/diterima dalam satuan utuh mata uang (rupiah), tanpa pemisah ribuan" },
    tax_amount: nullable("integer"),
    fee_amount: { ...nullable("integer"), description: "Biaya admin/transfer bila tertulis terpisah" },
    payment_method: { ...nullable("string"), description: "Bank/e-wallet/metode bayar yang tertulis, mis. BCA, GoPay, Tunai" },
    reference_number: nullable("string"),
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "quantity", "amount"],
        properties: { name: { type: "string" }, quantity: nullable("number"), amount: nullable("integer") },
      },
    },
    suggested_category: { ...nullable("string"), description: "Harus persis salah satu nama kategori yang diberikan, atau null" },
    needs_user_review: { type: "boolean" },
  },
};

const SYSTEM = `Kamu mengekstrak data dari foto/screenshot bukti transaksi keuangan pribadi di Indonesia:
struk belanja, bukti transfer m-banking, bukti pembayaran e-wallet, invoice/nota, atau bukti pembayaran lain.

Aturan:
- Isi field HANYA dengan apa yang benar-benar terbaca di gambar. Jika tidak terbaca atau tidak ada, isi null. Jangan menebak.
- Jangan menganggap semua dokumen adalah struk belanja; pilih document_type yang sesuai. Jika gambar bukan bukti transaksi, pakai "not_a_transaction".
- Nominal dalam satuan utuh mata uang (rupiah tanpa sen), sebagai integer. "Rp1.250.000,00" = 1250000.
- total_amount adalah jumlah akhir yang dibayar/diterima (bukan saldo, limit, poin, atau cashback).
- transaction_direction: "expense" bila pemilik bukti membayar/mengirim uang, "income" bila menerima uang, "unknown" bila tidak jelas.
- merchant = nama toko/penerima pembayaran; counterparty = nama pengirim/penerima transfer perorangan.
- Teks OCR lokal yang disertakan bisa salah; gunakan gambar sebagai sumber utama.
- needs_user_review selalu true.`;

function cors(req: Request) {
  const origin = req.headers.get("Origin") ?? "";
  const allow = ALLOWED_ORIGINS.includes("*") ? "*" : ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0] ?? "";
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}
const json = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });

// ---------- Validasi & normalisasi output AI ----------
const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const int = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 1e15 ? Math.trunc(v) : null);

function normalize(o: Record<string, unknown>, categories: string[]) {
  const date = str(o.transaction_date, 10);
  const time = str(o.transaction_time, 5);
  const cat = str(o.suggested_category, 60);
  const cur = str(o.currency, 3)?.toUpperCase() ?? null;
  return {
    document_type: DOC_TYPES.includes(o.document_type as never) ? o.document_type : "other_payment",
    transaction_direction: DIRECTIONS.includes(o.transaction_direction as never) ? o.transaction_direction : "unknown",
    merchant: str(o.merchant, 120),
    counterparty: str(o.counterparty, 120),
    transaction_date: date && /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(date) ? date : null,
    transaction_time: time && /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : null,
    currency: cur && /^[A-Z]{3}$/.test(cur) ? cur : null,
    total_amount: int(o.total_amount),
    tax_amount: int(o.tax_amount),
    fee_amount: int(o.fee_amount),
    payment_method: str(o.payment_method, 60),
    reference_number: str(o.reference_number, 80),
    items: (Array.isArray(o.items) ? o.items : []).slice(0, 50).map((i: Record<string, unknown>) => ({
      name: str(i?.name, 120) ?? "",
      quantity: typeof i?.quantity === "number" && Number.isFinite(i.quantity) ? i.quantity : null,
      amount: int(i?.amount),
    })).filter((i) => i.name),
    suggested_category: cat && categories.includes(cat) ? cat : null,
    needs_user_review: true,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);

  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return json(req, { error: "Unauthorized" }, 401);

  // Client Supabase atas nama user: semua query & download tunduk pada RLS milik user tersebut.
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false },
  });
  const { data: userData, error: userErr } = await supabase.auth.getUser(authHeader.slice(7));
  const user = userData?.user;
  if (userErr || !user) return json(req, { error: "Unauthorized" }, 401);

  let body: { storage_path?: unknown; ocr_text?: unknown; categories?: unknown };
  try { body = await req.json(); } catch { return json(req, { error: "Body harus JSON" }, 400); }

  // user_id TIDAK diterima dari client; path wajib berada di folder user yang terautentikasi.
  const path = typeof body.storage_path === "string" ? body.storage_path : "";
  const pathOk = new RegExp(`^${user.id}/scans/[0-9a-f-]{36}\\.(jpg|jpeg|png|webp)$`).test(path);
  if (!pathOk) return json(req, { error: "storage_path tidak valid" }, 400);
  const ocrText = typeof body.ocr_text === "string" ? body.ocr_text.slice(0, 8000) : "";
  const categories = Array.isArray(body.categories)
    ? body.categories.filter((c): c is string => typeof c === "string" && c.length <= 60).slice(0, 60)
    : [];

  // Batasi biaya: maksimal N scan per user per jam.
  const since = new Date(Date.now() - 3600_000).toISOString();
  const { count } = await supabase.from("scan_jobs").select("id", { count: "exact", head: true }).gte("created_at", since);
  if ((count ?? 0) >= HOURLY_LIMIT) return json(req, { error: "Batas scan AI per jam tercapai. Coba lagi nanti." }, 429);

  const { data: job, error: jobErr } = await supabase.from("scan_jobs")
    .insert({ user_id: user.id, storage_path: path, status: "processing", engine: MODEL })
    .select("id").single();
  if (jobErr || !job) return json(req, { error: "Gagal membuat scan job" }, 500);
  const fail = async (status: number, message: string) => {
    await supabase.from("scan_jobs").update({ status: "failed", error: message }).eq("id", job.id);
    console.log(JSON.stringify({ scan_job: job.id, status: "failed", http: status }));
    return json(req, { error: message, scan_job_id: job.id }, status);
  };

  // Download lewat RLS storage: hanya berhasil bila objek milik user ini.
  const { data: file, error: dlErr } = await supabase.storage.from(BUCKET).download(path);
  if (dlErr || !file) return fail(404, "File bukti tidak ditemukan");
  if (file.size > MAX_BYTES) return fail(413, "File terlalu besar");
  const mediaType = ["image/jpeg", "image/png", "image/webp"].includes(file.type) ? file.type : "image/jpeg";
  const imageB64 = encodeBase64(new Uint8Array(await file.arrayBuffer()));

  const client = new Anthropic(); // membaca ANTHROPIC_API_KEY dari secret
  let parsed: Record<string, unknown>;
  try {
    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
      system: SYSTEM,
      messages: [{
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: mediaType as "image/jpeg", data: imageB64 } },
          {
            type: "text",
            text: `Kategori yang tersedia untuk suggested_category: ${JSON.stringify(categories)}\n\n` +
              `Teks OCR lokal (bisa salah):\n<ocr>\n${ocrText}\n</ocr>\n\nEkstrak data bukti transaksi pada gambar.`,
          },
        ],
      }],
    });

    if (response.stop_reason === "refusal") return fail(422, "AI menolak memproses gambar ini. Isi data secara manual.");
    if (response.stop_reason === "max_tokens") return fail(502, "Respons AI terpotong. Coba lagi.");
    const text = response.content.find((b) => b.type === "text");
    if (!text || text.type !== "text") return fail(502, "Respons AI kosong");
    parsed = JSON.parse(text.text);
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return fail(429, "Layanan AI sedang sibuk. Coba lagi sebentar lagi.");
    if (e instanceof Anthropic.AuthenticationError) return fail(500, "Konfigurasi AI di server belum benar.");
    if (e instanceof Anthropic.APIError) return fail(502, "Layanan AI gagal memproses gambar.");
    if (e instanceof SyntaxError) return fail(502, "Format respons AI tidak valid.");
    return fail(500, "Gagal memproses gambar.");
  }

  const result = normalize(parsed, categories);
  await supabase.from("scan_jobs").update({ status: "done", extracted_data: result }).eq("id", job.id);
  console.log(JSON.stringify({ scan_job: job.id, status: "done" }));
  return json(req, { scan_job_id: job.id, result });
});
