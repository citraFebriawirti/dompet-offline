-- Nomor rekening / nomor HP e-wallet (opsional), hanya sebagai keterangan dompet.
-- Tidak perlu GRANT/RLS baru: mengikuti hak akses tabel wallets.
alter table public.wallets
  add column if not exists account_number text
  check (account_number is null or char_length(account_number) between 3 and 34);
