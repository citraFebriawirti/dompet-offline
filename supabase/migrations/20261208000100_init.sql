-- =====================================================================
-- Personal Finance — schema awal
-- Semua tabel privat: user_id + RLS. Uang = BIGINT (rupiah utuh, minor unit IDR).
-- Penghapusan = tombstone (deleted_at) agar bisa disinkronkan ke perangkat lain.
-- version + updated_at diisi server (trigger) untuk optimistic concurrency & pull cursor.
-- =====================================================================


-- ---------- Trigger umum: version, created_at, updated_at, user_id tidak boleh berubah ----------
create or replace function public.tg_row_meta()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.version := 1;
    new.created_at := now();
    new.updated_at := now();
  else
    new.version := old.version + 1;
    new.created_at := old.created_at;
    new.user_id := old.user_id;
    new.updated_at := now();
  end if;
  return new;
end
$$;

-- ---------- profiles ----------
create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  user_id      uuid not null unique references auth.users (id) on delete cascade,
  display_name text check (char_length(display_name) <= 80),
  currency     text not null default 'IDR' check (currency ~ '^[A-Z]{3}$'),
  timezone     text not null default 'Asia/Jakarta' check (char_length(timezone) <= 64),
  onboarded    boolean not null default false,
  version      integer not null default 1,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz,
  check (id = user_id)
);

-- Profil dibuat otomatis saat user mendaftar di Supabase Auth.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, user_id, display_name)
  values (new.id, new.id, coalesce(new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- wallets ----------
create table public.wallets (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name            text not null check (char_length(name) between 1 and 60),
  type            text not null default 'other' check (type in ('cash', 'bank', 'ewallet', 'savings', 'other')),
  currency        text not null default 'IDR' check (currency ~ '^[A-Z]{3}$'),
  opening_balance bigint not null default 0,
  archived        boolean not null default false,
  sort_order      integer not null default 0,
  version         integer not null default 1,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  deleted_at      timestamptz,
  unique (id, user_id)
);

-- ---------- categories ----------
create table public.categories (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 60),
  type       text not null check (type in ('income', 'expense')),
  icon       text check (char_length(icon) <= 16),
  is_default boolean not null default false,
  version    integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (id, user_id)
);

-- ---------- transactions (income / expense) ----------
-- Foreign key komposit (wallet_id, user_id) memastikan wallet & kategori milik user yang sama.
create table public.transactions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  wallet_id   uuid not null,
  category_id uuid,
  type        text not null check (type in ('income', 'expense')),
  amount      bigint not null check (amount > 0),
  fee         bigint not null default 0 check (fee >= 0),
  date        date not null,
  time        text check (time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  party       text check (char_length(party) <= 120),
  note        text check (char_length(note) <= 500),
  ref         text check (char_length(ref) <= 80),
  source      text not null default 'manual' check (source in ('manual', 'scan', 'import')),
  version     integer not null default 1,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz,
  unique (id, user_id),
  foreign key (wallet_id, user_id) references public.wallets (id, user_id),
  foreign key (category_id, user_id) references public.categories (id, user_id)
);

-- ---------- transfers ----------
-- Satu baris = satu operasi atomik: sumber berkurang & tujuan bertambah dengan nilai yang sama.
create table public.transfers (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  from_wallet_id uuid not null,
  to_wallet_id   uuid not null,
  amount         bigint not null check (amount > 0),
  date           date not null,
  time           text check (time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  note           text check (char_length(note) <= 500),
  version        integer not null default 1,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  deleted_at     timestamptz,
  check (from_wallet_id <> to_wallet_id),
  foreign key (from_wallet_id, user_id) references public.wallets (id, user_id),
  foreign key (to_wallet_id, user_id) references public.wallets (id, user_id)
);

-- ---------- budgets ----------
create table public.budgets (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name            text not null check (char_length(name) between 1 and 60),
  period_start    date not null,
  period_end      date not null,
  total_limit     bigint check (total_limit > 0),
  alert_threshold integer not null default 80 check (alert_threshold between 1 and 100),
  version         integer not null default 1,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  deleted_at      timestamptz,
  check (period_end >= period_start),
  unique (id, user_id)
);

create table public.budget_items (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  budget_id    uuid not null,
  category_id  uuid not null,
  limit_amount bigint not null check (limit_amount > 0),
  version      integer not null default 1,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz,
  foreign key (budget_id, user_id) references public.budgets (id, user_id) on delete cascade,
  foreign key (category_id, user_id) references public.categories (id, user_id)
);

-- ---------- attachments (bukti transaksi di private storage) ----------
create table public.attachments (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  transaction_id uuid,
  storage_path   text not null check (char_length(storage_path) <= 300),
  mime_type      text not null check (mime_type in ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes     integer check (size_bytes between 1 and 10485760),
  sha256         text check (sha256 ~ '^[0-9a-f]{64}$'),
  version        integer not null default 1,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  deleted_at     timestamptz,
  -- path wajib diawali folder milik user: <user_id>/...
  check (storage_path like (user_id::text || '/%') and storage_path not like '%..%'),
  foreign key (transaction_id, user_id) references public.transactions (id, user_id)
);

-- ---------- scan_jobs (dicatat oleh Edge Function) ----------
create table public.scan_jobs (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  attachment_id  uuid references public.attachments (id) on delete set null,
  storage_path   text not null,
  status         text not null default 'pending' check (status in ('pending', 'processing', 'done', 'failed')),
  engine         text,
  extracted_data jsonb,
  error          text,
  version        integer not null default 1,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  deleted_at     timestamptz
);

-- ---------- devices ----------
create table public.devices (
  id           uuid primary key,
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  device_name  text check (char_length(device_name) <= 120),
  user_agent   text check (char_length(user_agent) <= 400),
  last_sync_at timestamptz,
  revoked_at   timestamptz,
  version      integer not null default 1,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz
);

-- ---------- sync_operations (idempotency log) ----------
create table public.sync_operations (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  device_id    uuid,
  operation_id uuid not null,
  table_name   text not null,
  record_id    uuid not null,
  status       text not null,
  result       jsonb not null,
  created_at   timestamptz not null default now(),
  unique (user_id, operation_id)
);

-- ---------- audit_logs (hanya ditulis trigger) ----------
create table public.audit_logs (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users (id) on delete cascade,
  action      text not null,
  entity_type text not null,
  entity_id   uuid not null,
  detail      jsonb,
  created_at  timestamptz not null default now()
);

-- ---------- Index ----------
create index wallets_user_updated_idx      on public.wallets (user_id, updated_at);
create index categories_user_updated_idx   on public.categories (user_id, updated_at);
create index transactions_user_updated_idx on public.transactions (user_id, updated_at);
create index transactions_user_date_idx    on public.transactions (user_id, date);
create index transactions_wallet_idx       on public.transactions (wallet_id);
create index transactions_category_idx     on public.transactions (category_id);
create index transfers_user_updated_idx    on public.transfers (user_id, updated_at);
create index transfers_from_idx            on public.transfers (from_wallet_id);
create index transfers_to_idx              on public.transfers (to_wallet_id);
create index budgets_user_updated_idx      on public.budgets (user_id, updated_at);
create index budget_items_user_updated_idx on public.budget_items (user_id, updated_at);
create index budget_items_budget_idx       on public.budget_items (budget_id);
create index attachments_user_updated_idx  on public.attachments (user_id, updated_at);
create index attachments_tx_idx            on public.attachments (transaction_id);
create index scan_jobs_user_created_idx    on public.scan_jobs (user_id, created_at);
create index profiles_updated_idx          on public.profiles (user_id, updated_at);
create index audit_logs_user_idx           on public.audit_logs (user_id, created_at);

-- ---------- Trigger meta pada semua tabel yang bisa diedit ----------
do $$
declare t text;
begin
  foreach t in array array['profiles','wallets','categories','transactions','transfers','budgets','budget_items','attachments','scan_jobs','devices']
  loop
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.tg_row_meta()', t || '_row_meta', t);
  end loop;
end
$$;

-- Wallet yang sudah punya aktivitas tidak boleh dihapus (arsipkan saja).
create or replace function public.tg_wallet_delete_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.deleted_at is not null and old.deleted_at is null then
    if exists (select 1 from public.transactions t where t.wallet_id = new.id and t.deleted_at is null)
       or exists (select 1 from public.transfers f where (f.from_wallet_id = new.id or f.to_wallet_id = new.id) and f.deleted_at is null) then
      raise exception 'wallet_has_activity' using errcode = '23503',
        hint = 'Wallet yang sudah memiliki transaksi/transfer tidak dapat dihapus. Arsipkan wallet tersebut.';
    end if;
  end if;
  return new;
end
$$;

create trigger wallets_delete_guard before update on public.wallets
  for each row execute function public.tg_wallet_delete_guard();

-- Audit log perubahan penting (tanpa menyalin detail nominal).
create or replace function public.tg_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_action text;
begin
  if tg_op = 'INSERT' then v_action := 'create';
  elsif new.deleted_at is not null and old.deleted_at is null then v_action := 'delete';
  else v_action := 'update';
  end if;
  insert into public.audit_logs (user_id, action, entity_type, entity_id, detail)
  values (new.user_id, v_action, tg_table_name, new.id, jsonb_build_object('version', new.version));
  return null;
end
$$;

do $$
declare t text;
begin
  foreach t in array array['wallets','transactions','transfers','budgets']
  loop
    execute format('create trigger %I after insert or update on public.%I for each row execute function public.tg_audit()', t || '_audit', t);
  end loop;
end
$$;

-- ---------- Row Level Security ----------
-- Tabel yang disinkronkan tidak punya policy DELETE: penghapusan memakai tombstone (deleted_at).
do $$
declare t text;
begin
  foreach t in array array['profiles','wallets','categories','transactions','transfers','budgets','budget_items','attachments','scan_jobs','devices']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select auth.uid()) = user_id)', t || '_select_own', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select auth.uid()) = user_id)', t || '_insert_own', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t || '_update_own', t);
  end loop;
end
$$;

alter table public.sync_operations enable row level security;
create policy sync_operations_select_own on public.sync_operations for select to authenticated using ((select auth.uid()) = user_id);
create policy sync_operations_insert_own on public.sync_operations for insert to authenticated with check ((select auth.uid()) = user_id);

alter table public.audit_logs enable row level security;
create policy audit_logs_select_own on public.audit_logs for select to authenticated using ((select auth.uid()) = user_id);

-- Profil tidak boleh di-insert manual oleh client (dibuat trigger auth), hanya diubah.
drop policy profiles_insert_own on public.profiles;

-- ---------- RPC: sync_push ----------
-- Menerima batch operasi dari outbox. Setiap operasi:
--   { op_id uuid, table text, id uuid, kind 'upsert'|'delete', base_version int|null, data {...} }
-- - op_id yang sudah pernah sukses -> hasil lama dikembalikan (idempotent, retry aman).
-- - base_version berbeda dengan versi server -> 'conflict' + record server.
-- - Setiap operasi berjalan di subtransaksi: satu gagal tidak menggagalkan yang lain.
-- SECURITY INVOKER: semua baca/tulis tetap tunduk pada RLS user yang memanggil.
create or replace function public.sync_push(p_device_id uuid, p_ops jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid        uuid := auth.uid();
  v_op         jsonb;
  v_results    jsonb := '[]'::jsonb;
  v_result     jsonb;
  v_op_id      uuid;
  v_table      text;
  v_id         uuid;
  v_kind       text;
  v_base       integer;
  v_data       jsonb;
  v_cur_ver    integer;
  v_cur_del    timestamptz;
  v_cols       text;
  v_row        jsonb;
  c_tables     constant text[] := array['profiles','wallets','categories','transactions','transfers','budgets','budget_items','attachments','devices'];
  c_protected  constant text[] := array['id','user_id','version','created_at','updated_at','deleted_at'];
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if jsonb_typeof(p_ops) is distinct from 'array' or jsonb_array_length(p_ops) > 200 then
    raise exception 'invalid_batch' using errcode = '22023';
  end if;

  for v_op in select value from jsonb_array_elements(p_ops)
  loop
    v_result := null;
    v_op_id := null;
    begin
      v_op_id := (v_op ->> 'op_id')::uuid;
      v_table := v_op ->> 'table';
      v_id    := (v_op ->> 'id')::uuid;
      v_kind  := v_op ->> 'kind';
      v_base  := nullif(v_op ->> 'base_version', '')::integer;
      v_data  := coalesce(v_op -> 'data', '{}'::jsonb);

      if v_op_id is null or v_id is null then
        raise exception 'invalid_operation' using errcode = '22023';
      end if;

      -- Idempotency
      select so.result into v_result
      from public.sync_operations so
      where so.user_id = v_uid and so.operation_id = v_op_id;
      if found then
        v_results := v_results || jsonb_build_array(v_result || jsonb_build_object('replayed', true));
        continue;
      end if;

      if not (v_table = any (c_tables)) then
        raise exception 'table_not_allowed' using errcode = '22023';
      end if;
      if v_kind is null or v_kind not in ('upsert', 'delete') then
        raise exception 'invalid_kind' using errcode = '22023';
      end if;
      if jsonb_typeof(v_data) <> 'object' then
        raise exception 'invalid_data' using errcode = '22023';
      end if;

      -- Versi saat ini (RLS: baris milik user lain tidak terlihat)
      execute format('select version, deleted_at from public.%I where id = $1 for update', v_table)
        into v_cur_ver, v_cur_del using v_id;

      if v_cur_ver is not null and (
           (v_base is not null and v_cur_ver <> v_base)
           or (v_kind = 'upsert' and v_cur_del is not null)
         ) then
        execute format('select to_jsonb(t) from public.%I t where id = $1', v_table) into v_row using v_id;
        v_result := jsonb_build_object('op_id', v_op_id, 'status', 'conflict', 'record', v_row);

      elsif v_kind = 'delete' then
        if v_cur_ver is null then
          v_row := null; -- belum pernah ada di server: tidak ada yang perlu dihapus
        else
          execute format('update public.%1$I set deleted_at = coalesce(deleted_at, now()) where id = $1 returning to_jsonb(%1$I)', v_table)
            into v_row using v_id;
        end if;
        v_result := jsonb_build_object('op_id', v_op_id, 'status', 'ok', 'record', v_row);

      else
        -- Hanya kolom yang benar-benar ada & tidak dilindungi
        select string_agg(quote_ident(k), ', ' order by k) into v_cols
        from jsonb_object_keys(v_data) as k
        where k <> all (c_protected)
          and exists (
            select 1 from information_schema.columns c
            where c.table_schema = 'public' and c.table_name = v_table and c.column_name = k
          );

        v_data := v_data || jsonb_build_object('id', v_id, 'user_id', v_uid);

        if v_cur_ver is null then
          execute format(
            'insert into public.%1$I (id, user_id%2$s) select id, user_id%2$s from jsonb_populate_record(null::public.%1$I, $1) returning to_jsonb(%1$I)',
            v_table, coalesce(', ' || v_cols, ''))
            into v_row using v_data;
        elsif v_cols is not null then
          execute format(
            'update public.%1$I set (user_id, %2$s) = (select user_id, %2$s from jsonb_populate_record(null::public.%1$I, $1)) where id = $2 returning to_jsonb(%1$I)',
            v_table, v_cols)
            into v_row using v_data, v_id;
        else
          execute format('select to_jsonb(t) from public.%I t where id = $1', v_table) into v_row using v_id;
        end if;
        v_result := jsonb_build_object('op_id', v_op_id, 'status', 'ok', 'record', v_row);
      end if;

      if v_result ->> 'status' = 'ok' then
        insert into public.sync_operations (user_id, device_id, operation_id, table_name, record_id, status, result)
        values (v_uid, p_device_id, v_op_id, v_table, v_id, 'ok', v_result);
      end if;

    exception when others then
      v_result := jsonb_build_object('op_id', v_op_id, 'status', 'error', 'code', sqlstate, 'message', sqlerrm);
    end;

    v_results := v_results || jsonb_build_array(v_result);
  end loop;

  return v_results;
end
$$;

revoke all on function public.sync_push(uuid, jsonb) from public, anon;
grant execute on function public.sync_push(uuid, jsonb) to authenticated;
