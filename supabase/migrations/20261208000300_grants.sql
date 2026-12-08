-- =====================================================================
-- Hak akses tabel untuk role `authenticated`.
-- Project Supabase baru TIDAK lagi memberi GRANT otomatis ke anon/authenticated
-- pada tabel di schema public, sehingga tanpa file ini client mendapat
-- "permission denied for table ...".
--
-- GRANT hanya membuka pintu; baris mana yang boleh dilihat/diubah tetap
-- dibatasi RLS (user_id = auth.uid()). Sengaja:
--   * tidak ada GRANT untuk anon (semua data privat, wajib login);
--   * tidak ada DELETE (penghapusan = tombstone deleted_at);
--   * audit_logs hanya SELECT (ditulis trigger SECURITY DEFINER);
--   * sync_operations hanya SELECT + INSERT (log idempotensi, tidak diubah).
-- =====================================================================

grant usage on schema public to authenticated;

grant select, insert, update on table
  public.profiles, public.wallets, public.categories, public.transactions,
  public.transfers, public.budgets, public.budget_items, public.attachments,
  public.scan_jobs, public.devices
to authenticated;

grant select, insert on table public.sync_operations to authenticated;
grant select on table public.audit_logs to authenticated;

-- Pastikan anon tidak punya akses apa pun ke tabel aplikasi.
revoke all on table
  public.profiles, public.wallets, public.categories, public.transactions,
  public.transfers, public.budgets, public.budget_items, public.attachments,
  public.scan_jobs, public.devices, public.sync_operations, public.audit_logs
from anon;
