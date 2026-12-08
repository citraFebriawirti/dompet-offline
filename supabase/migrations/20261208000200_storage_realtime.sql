-- =====================================================================
-- Private storage untuk bukti transaksi + Realtime publication
-- =====================================================================

-- Bucket privat. Path objek: <user_id>/scans/<draft_id>.jpg
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy receipts_select_own on storage.objects
  for select to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy receipts_insert_own on storage.objects
  for insert to authenticated
  with check (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy receipts_update_own on storage.objects
  for update to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy receipts_delete_own on storage.objects
  for delete to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Realtime: perubahan hanya dikirim ke pemilik baris (Realtime menghormati RLS SELECT).
-- Client hanya memakai event sebagai sinyal untuk menjalankan pull sync.
alter publication supabase_realtime add table
  public.profiles, public.wallets, public.categories, public.transactions,
  public.transfers, public.budgets, public.budget_items, public.attachments;
