-- =====================================================================
-- Fake Cake: skema database Supabase (PRD Final v2.1)
-- Cara pakai: buat project Supabase BARU untuk uji coba, buka SQL Editor,
-- Standalone NEW database bootstrap only; NOT an upgrade migration.
-- Run as database owner, never against an existing application database.
-- Same-version reruns are supported ONLY in this dedicated new-project setup;
-- this is not an upgrade path from older schemas or a shared-schema installer.
-- Setelah itu ikuti bagian 12 (buat admin) dan bagian 13 (uji coba).
--
-- Dari browser pelanggan (supabase-js, kunci anon):
--   1. unggah foto ke bucket 'payment-proofs' dengan nama acak (mis. crypto.randomUUID()+'.jpg')
--   2. supabase.rpc('create_order', { p_name, p_wa, p_zone_id, p_address,
--        p_slot, p_note, p_items: [{menu_id, qty}], p_proof_path, p_po_id })
-- Kode galat dari create_order berupa teks, mis. 'KUOTA_KURANG:3', 'PO_TUTUP'.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. TABEL
-- ---------------------------------------------------------------------

create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create table if not exists public.menu_items (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  price integer not null check (price >= 0),
  quota_weight integer not null default 1 check (quota_weight >= 1),
  active boolean not null default true,
  sort integer not null default 0
);

create table if not exists public.zones (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  fee integer not null check (fee >= 0),
  active boolean not null default true,
  sort integer not null default 0
);

create table if not exists public.po_sessions (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  is_active boolean not null default false,
  opens_at timestamptz not null,
  closes_at timestamptz not null,
  quota integer not null default 20 check (quota > 0),
  max_per_order integer not null default 5 check (max_per_order > 0),
  slots text[] not null default array['10.00–12.00','15.00–17.00'],
  finalized_at timestamptz,
  created_at timestamptz not null default now(),
  check (closes_at > opens_at)
);
-- Hanya boleh ada satu PO aktif pada satu waktu.
create unique index if not exists one_active_po on public.po_sessions ((true)) where is_active;

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  code text not null unique,
  po_id uuid not null references public.po_sessions(id),
  customer_name text not null,
  wa text not null,
  zone_id uuid not null references public.zones(id),
  zone_name text not null,
  address text not null,
  delivery_slot text not null,
  note text,
  status text not null default 'baru'
    check (status in ('baru','lunas','dimasak','diantar','selesai','selesai','dibatalkan')),
  subtotal integer not null check (subtotal >= 0),
  shipping_fee integer not null check (shipping_fee >= 0),
  total integer not null check (total >= 0),
  proof_path text not null,
  request_payload jsonb not null,
  receipt jsonb not null,
  created_at timestamptz not null default now(),
  status_changed_at timestamptz not null default now()
);
create unique index if not exists orders_proof_unique on public.orders (proof_path);
create index if not exists orders_po_status on public.orders (po_id, status);
create index if not exists orders_po_wa on public.orders (po_id, wa);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  menu_id uuid not null references public.menu_items(id),
  qty integer not null check (qty > 0),
  unit_price integer not null check (unit_price >= 0),   -- harga disalin saat order dibuat
  quota_weight integer not null default 1 check (quota_weight >= 1) -- snapshot
);
create index if not exists order_items_order on public.order_items (order_id);

create table if not exists public.ingredients (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  unit text not null default 'g',
  pack_size numeric not null default 1 check (pack_size > 0),
  active boolean not null default true
);

create table if not exists public.recipes (
  menu_id uuid not null references public.menu_items(id) on delete cascade,
  ingredient_id uuid not null references public.ingredients(id) on delete cascade,
  qty_per_unit numeric not null check (qty_per_unit >= 0),
  primary key (menu_id, ingredient_id)
);

create table if not exists public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  ingredient_id uuid not null references public.ingredients(id),
  qty numeric not null,                                  -- plus = masuk, minus = keluar
  kind text not null check (kind in ('belanja','pemakaian','koreksi')),
  po_id uuid references public.po_sessions(id),
  note text,
  created_at timestamptz not null default now()
);
create index if not exists stock_movements_ing on public.stock_movements (ingredient_id);

create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  po_id uuid references public.po_sessions(id),
  description text not null,
  amount integer not null check (amount >= 0),
  created_at timestamptz not null default now()
);

create table if not exists public.shop_settings (
  id boolean primary key default true check (id),
  bank_name text not null default '',
  bank_account text not null default '',
  bank_holder text not null default '',
  qris_url text not null default '',
  admin_wa text not null default ''
);
insert into public.shop_settings (id) values (true) on conflict do nothing;

-- One consumption snapshot per ingredient per PO; retains history after recipe edits.
create unique index if not exists stock_consumption_once
  on public.stock_movements(po_id, ingredient_id) where kind = 'pemakaian';

-- ---------------------------------------------------------------------
-- 2. FUNGSI BANTU
-- ---------------------------------------------------------------------

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.admins where user_id = auth.uid()) $$;

create or replace function public.assert_admin()
returns void
language plpgsql stable security definer set search_path = public
as $$ begin
  if not public.is_admin() then raise exception 'BUKAN_ADMIN'; end if;
end $$;

-- Jumlah paket terpakai pada satu PO (pesanan dibatalkan tidak dihitung).
create or replace function public.po_used(p_po uuid)
returns integer
language sql stable security invoker set search_path = public
as $$
  select coalesce(sum(oi.qty * oi.quota_weight), 0)::int
  from public.orders o
  join public.order_items oi on oi.order_id = o.id
  where o.po_id = p_po and o.status <> 'dibatalkan'
$$;

-- Kode pesanan acak, mis. FC-7K2P (tanpa huruf/angka yang mirip).
create or replace function public.gen_order_code()
returns text
language plpgsql volatile set search_path = pg_catalog
as $$
declare
  chars constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  r text := 'FC-';
  i int;
begin
  for i in 1..4 loop
    r := r || substr(chars, 1 + floor(random() * length(chars))::int, 1);
  end loop;
  return r;
end $$;

-- ---------------------------------------------------------------------
-- 3. VIEW
-- ---------------------------------------------------------------------

-- Publik: status PO aktif dan sisa kuota (tanpa data pelanggan).
-- Narrow definer RPC exposes aggregates only. po_used remains inaccessible to anon.
create or replace function public.get_public_po_status()
returns table (id uuid, name text, opens_at timestamptz, closes_at timestamptz,
  quota integer, max_per_order integer, slots text[], is_active boolean,
  finalized_at timestamptz, used integer, remaining integer, is_open boolean)
language sql stable security definer set search_path = public
as $$
  select p.id, p.name, p.opens_at, p.closes_at, p.quota, p.max_per_order,
    p.slots, p.is_active, p.finalized_at, u.used,
    greatest(p.quota - u.used, 0),
    (p.finalized_at is null and now() >= p.opens_at and now() < p.closes_at
      and p.quota > u.used)
  from public.po_sessions p
  cross join lateral (select public.po_used(p.id) as used) u
  where p.is_active
$$;
create or replace view public.public_po_status with (security_invoker = true) as
select * from public.get_public_po_status();

-- Admin: stok saat ini per bahan.
create or replace view public.v_stock with (security_invoker = true) as
select i.id as ingredient_id, i.name, i.unit, i.pack_size,
       coalesce((select sum(qty) from public.stock_movements s where s.ingredient_id = i.id), 0) as stock
from public.ingredients i;

-- Admin: kebutuhan, kekurangan, dan jumlah kemasan yang perlu dibeli per PO.
create or replace view public.v_ingredient_status with (security_invoker = true) as
select
  p.id as po_id, i.id as ingredient_id, i.name, i.unit, i.pack_size,
  case when p.finalized_at is null then coalesce(n.need, 0)
       else coalesce((select -sum(sm.qty) from public.stock_movements sm
         where sm.po_id = p.id and sm.ingredient_id = i.id and sm.kind = 'pemakaian'), 0) end as need,
  coalesce(s.stock, 0) as stock,
  case when p.finalized_at is null then greatest(coalesce(n.need, 0) - coalesce(s.stock, 0), 0) else 0 end as shortage,
  case when p.finalized_at is null
       then ceil(greatest(coalesce(n.need, 0) - coalesce(s.stock, 0), 0) / i.pack_size)
       else 0 end as packs_to_buy
from public.po_sessions p
cross join public.ingredients i
left join lateral (
  select sum(oi.qty * r.qty_per_unit) as need
  from public.orders o
  join public.order_items oi on oi.order_id = o.id
  join public.recipes r on r.menu_id = oi.menu_id and r.ingredient_id = i.id
  where o.po_id = p.id and o.status <> 'dibatalkan'
) n on true
left join lateral (
  select sum(qty) as stock from public.stock_movements where ingredient_id = i.id
) s on true
where i.active or (p.finalized_at is null and coalesce(n.need, 0) > 0)
  or (p.finalized_at is not null and exists (select 1 from public.stock_movements sm
  where sm.po_id = p.id and sm.ingredient_id = i.id and sm.kind = 'pemakaian'));

-- Admin: jumlah per menu per PO (untuk rekap Single/Couple yang dimasak).
create or replace view public.v_po_menu_totals with (security_invoker = true) as
select o.po_id, m.id as menu_id, m.name, sum(oi.qty)::int as qty
from public.orders o
join public.order_items oi on oi.order_id = o.id
join public.menu_items m on m.id = oi.menu_id
where o.status <> 'dibatalkan'
group by o.po_id, m.id, m.name;

-- Admin: keuangan per PO. Omzet dihitung dari pesanan lunas ke atas.
create or replace view public.v_po_finance with (security_invoker = true) as
select
  p.id as po_id, p.name, p.opens_at,
  public.po_used(p.id) as paket_terjual,
  coalesce(o.orders_active, 0) as orders_active,
  coalesce(o.orders_paid, 0) as orders_paid,
  coalesce(o.revenue_menu, 0) as omzet_menu,
  coalesce(o.revenue_shipping, 0) as omzet_ongkir,
  coalesce(e.spent, 0) as pengeluaran,
  coalesce(o.revenue_menu, 0) + coalesce(o.revenue_shipping, 0) - coalesce(e.spent, 0) as laba_bersih
from public.po_sessions p
left join lateral (
  select
    count(*) filter (where status <> 'dibatalkan') as orders_active,
    count(*) filter (where status in ('lunas','dimasak','diantar','selesai')) as orders_paid,
    sum(subtotal) filter (where status in ('lunas','dimasak','diantar','selesai')) as revenue_menu,
    sum(shipping_fee) filter (where status in ('lunas','dimasak','diantar','selesai')) as revenue_shipping
  from public.orders where po_id = p.id
) o on true
left join lateral (
  select sum(amount) as spent from public.expenses where po_id = p.id
) e on true;

-- ---------------------------------------------------------------------
-- 4. FUNGSI PELANGGAN: create_order
-- ---------------------------------------------------------------------

create or replace function public.create_order(
  p_name text, p_wa text, p_zone_id uuid, p_address text, p_slot text,
  p_note text, p_items jsonb, p_proof_path text, p_po_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = public, storage
as $$
declare
  v_po public.po_sessions%rowtype;
  v_zone public.zones%rowtype;
  v_existing public.orders%rowtype;
  v_wa text; v_units bigint; v_subtotal bigint; v_remaining int;
  v_code text; v_order_id uuid; v_items jsonb; v_snapshot jsonb;
  v_request jsonb; v_receipt jsonb;
begin
  p_name := btrim(coalesce(p_name, ''));
  p_address := btrim(coalesce(p_address, ''));
  p_note := nullif(btrim(coalesce(p_note, '')), '');
  if char_length(p_name) not between 1 and 80 then raise exception 'NAMA_TIDAK_VALID'; end if;
  if char_length(p_address) not between 5 and 300 then raise exception 'ALAMAT_TIDAK_VALID'; end if;
  if char_length(coalesce(p_note, '')) > 300 then raise exception 'CATATAN_TERLALU_PANJANG'; end if;
  v_wa := regexp_replace(coalesce(p_wa, ''), '\D', '', 'g');
  if v_wa like '0%' then v_wa := '62' || substr(v_wa, 2); end if;
  if v_wa !~ '^62[0-9]{7,13}$' then raise exception 'WA_TIDAK_VALID'; end if;
  if p_proof_path is null or p_proof_path !~ '^[A-Za-z0-9_./-]{5,200}$'
     or p_proof_path like '%..%' then raise exception 'BUKTI_WAJIB'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then raise exception 'ITEM_KOSONG'; end if;
  if jsonb_array_length(p_items) = 0 then raise exception 'ITEM_KOSONG'; end if;
  if jsonb_array_length(p_items) > 100 then raise exception 'QTY_TIDAK_VALID'; end if;
  if exists (select 1 from jsonb_array_elements(p_items) e where jsonb_typeof(e) <> 'object'
    or coalesce(e->>'menu_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    then raise exception 'MENU_TIDAK_VALID'; end if;
  if exists (select 1 from jsonb_array_elements(p_items) e where
    jsonb_typeof(e->'qty') is distinct from 'number' or coalesce(e->>'qty', '') !~ '^[1-9][0-9]?$')
    then raise exception 'QTY_TIDAK_VALID'; end if;
  if exists (select 1 from jsonb_array_elements(p_items) e where (e->>'qty')::int > 50)
    then raise exception 'QTY_TIDAK_VALID'; end if;
  select jsonb_agg(jsonb_build_object('menu_id', menu_id, 'qty', qty) order by menu_id)
    into v_items from (select (e->>'menu_id')::uuid as menu_id, sum((e->>'qty')::int)::int as qty
    from jsonb_array_elements(p_items) e group by 1) g;
  v_request := jsonb_build_object('name', p_name, 'wa', v_wa, 'zone_id', p_zone_id,
    'address', p_address, 'slot', p_slot, 'note', p_note, 'items', v_items, 'expected_po_id', p_po_id);
  -- Serialize retries even before a PO exists. Hash collisions only serialize unrelated requests.
  perform pg_advisory_xact_lock(hashtextextended(p_proof_path, 9181));
  select * into v_existing from public.orders where proof_path = p_proof_path;
  if found then
    if v_existing.request_payload <> v_request then raise exception 'BUKTI_SUDAH_DIPAKAI'; end if;
    return v_existing.receipt;
  end if;
  if not exists (select 1 from storage.objects where bucket_id = 'payment-proofs' and name = p_proof_path)
    then raise exception 'BUKTI_WAJIB'; end if;
  select * into v_po from public.po_sessions
    where is_active and (p_po_id is null or id = p_po_id) for update;
  if not found then
    if p_po_id is not null then raise exception 'PO_BERUBAH'; end if;
    raise exception 'PO_TIDAK_ADA';
  end if;
  if v_po.finalized_at is not null or now() < v_po.opens_at or now() >= v_po.closes_at
    then raise exception 'PO_TUTUP'; end if;
  -- Exactly one menu read: use the same prices/weights for totals AND persisted items.
  select jsonb_agg(jsonb_build_object('menu_id', m.id, 'qty', (g->>'qty')::int,
    'price', m.price, 'weight', m.quota_weight)) into v_snapshot
  from jsonb_array_elements(v_items) g join public.menu_items m
    on m.id = (g->>'menu_id')::uuid and m.active;
  if v_snapshot is null or jsonb_array_length(v_snapshot) <> jsonb_array_length(v_items)
    then raise exception 'MENU_TIDAK_VALID'; end if;
  select sum((e->>'qty')::bigint * (e->>'weight')::int), sum((e->>'qty')::bigint * (e->>'price')::int)
    into v_units, v_subtotal from jsonb_array_elements(v_snapshot) e;
  if v_units > v_po.max_per_order then raise exception 'MAKS_PER_ORDER:%', v_po.max_per_order; end if;
  v_remaining := v_po.quota - public.po_used(v_po.id);
  if v_units > v_remaining then raise exception 'KUOTA_KURANG:%', greatest(v_remaining, 0); end if;
  select * into v_zone from public.zones where id = p_zone_id and active;
  if not found then raise exception 'ZONA_TIDAK_VALID'; end if;
  if p_slot is null or not (p_slot = any(v_po.slots)) then raise exception 'JAM_TIDAK_VALID'; end if;
  if v_subtotal + v_zone.fee > 2147483647 then raise exception 'TOTAL_TIDAK_VALID'; end if;
  if (select count(*) from public.orders where po_id = v_po.id and wa = v_wa and status <> 'dibatalkan') >= 2
    then raise exception 'BATAS_WA'; end if;
  loop
    v_code := public.gen_order_code();
    exit when not exists (select 1 from public.orders where code = v_code);
  end loop;
  v_receipt := jsonb_build_object('code', v_code, 'status', 'baru', 'subtotal', v_subtotal,
    'shipping_fee', v_zone.fee, 'total', v_subtotal + v_zone.fee);
  insert into public.orders (code, po_id, customer_name, wa, zone_id, zone_name, address,
    delivery_slot, note, subtotal, shipping_fee, total, proof_path, request_payload, receipt)
  values (v_code, v_po.id, p_name, v_wa, v_zone.id, v_zone.name, p_address, p_slot, p_note,
    v_subtotal, v_zone.fee, v_subtotal + v_zone.fee, p_proof_path, v_request, v_receipt)
  returning id into v_order_id;
  insert into public.order_items(order_id, menu_id, qty, unit_price, quota_weight)
  select v_order_id, (e->>'menu_id')::uuid, (e->>'qty')::int, (e->>'price')::int, (e->>'weight')::int
    from jsonb_array_elements(v_snapshot) e;
  return v_receipt;
end $$;

-- ---------------------------------------------------------------------
-- 5. FUNGSI ADMIN
-- ---------------------------------------------------------------------

-- Internal only: never grant authenticated/anon direct execution.
create or replace function public.lock_order_po(p_order uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_po uuid; v_final timestamptz;
begin
  select po_id into v_po from public.orders where id = p_order;
  if not found then raise exception 'ORDER_TIDAK_ADA'; end if;
  select finalized_at into v_final from public.po_sessions where id = v_po for update;
  if v_final is not null then raise exception 'PO_SUDAH_FINAL'; end if;
  perform 1 from public.orders where id = p_order for update;
end $$;

-- Maju satu tahap: baru -> lunas -> dimasak -> diantar.
create or replace function public.advance_status(p_order uuid)
returns text
language plpgsql security definer set search_path = public
as $$
declare v_cur text; v_next text;
begin
  perform public.assert_admin();
  perform public.lock_order_po(p_order);
  select status into v_cur from public.orders where id = p_order for update;
  if not found then raise exception 'ORDER_TIDAK_ADA'; end if;
  v_next := case v_cur when 'baru' then 'lunas' when 'lunas' then 'dimasak' when 'dimasak' then 'diantar' when 'diantar' then 'selesai' else null end;
  if v_next is null then raise exception 'STATUS_FINAL'; end if;
  update public.orders set status = v_next, status_changed_at = now() where id = p_order;
  return v_next;
end $$;

-- Aksi massal: majukan semua pesanan berstatus p_from dalam satu PO (opsional per zona).
-- p_order_ids: exact displayed selection; mandatory for payment confirmation.
-- Contoh: bulk_advance(po, 'baru', null, displayed_ids) = tandai pilihan lunas;
--         bulk_advance(po, 'lunas') = mulai dimasak semua;
--         bulk_advance(po, 'dimasak', zona) = satu zona sudah diantar.
create or replace function public.bulk_advance(p_po uuid, p_from text, p_zone uuid default null, p_order_ids uuid[] default null)
returns integer
language plpgsql security definer set search_path = public
as $$
declare v_next text; v_n int; v_final timestamptz; v_selected int;
begin
  perform public.assert_admin();
  select finalized_at into v_final from public.po_sessions where id = p_po for update;
  if not found then raise exception 'PO_TIDAK_ADA'; end if;
  if v_final is not null then raise exception 'PO_SUDAH_FINAL'; end if;
  if p_from = 'baru' and p_order_ids is null then raise exception 'PESANAN_BERUBAH'; end if;
  perform 1 from public.orders where po_id = p_po
    and (p_order_ids is null or id = any(p_order_ids)) order by id for update;
  if p_order_ids is not null then
    select count(*) into v_selected from public.orders where po_id = p_po and status = p_from
      and (p_zone is null or zone_id = p_zone) and id = any(p_order_ids);
    if v_selected <> cardinality(p_order_ids) then raise exception 'PESANAN_BERUBAH'; end if;
  end if;
  v_next := case p_from when 'baru' then 'lunas' when 'lunas' then 'dimasak' when 'dimasak' then 'diantar' when 'diantar' then 'selesai' else null end;
  if v_next is null then raise exception 'STATUS_TIDAK_VALID'; end if;
  with u as (
    update public.orders
       set status = v_next, status_changed_at = now()
     where po_id = p_po and status = p_from and (p_zone is null or zone_id = p_zone)
       and (p_order_ids is null or id = any(p_order_ids))
    returning 1
  )
  select count(*) into v_n from u;
  return v_n;
end $$;

-- Batalkan pesanan; kuota otomatis kembali. Tidak bisa setelah PO difinalisasi.
create or replace function public.cancel_order(p_order uuid)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  perform public.assert_admin();
  perform public.lock_order_po(p_order);
  update public.orders set status = 'dibatalkan', status_changed_at = now() where id = p_order;
end $$;

-- Finalisasi PO: catat pemakaian bahan (sekali saja) lalu tutup sesi.
create or replace function public.finalize_po(p_po uuid)
returns integer
language plpgsql security definer set search_path = public
as $$
declare v_po public.po_sessions%rowtype; v_n int;
begin
  perform public.assert_admin();
  select * into v_po from public.po_sessions where id = p_po for update;
  if not found then raise exception 'PO_TIDAK_ADA'; end if;
  if v_po.finalized_at is not null then raise exception 'SUDAH_FINAL'; end if;

  perform 1 from public.orders where po_id = p_po order by id for update;
  perform pg_advisory_xact_lock(70121);
  perform 1 from public.ingredients order by id for update;
  insert into public.stock_movements (ingredient_id, qty, kind, po_id, note)
  select r.ingredient_id, -sum(oi.qty * r.qty_per_unit), 'pemakaian', p_po, 'Finalisasi ' || v_po.name
  from public.orders o
  join public.order_items oi on oi.order_id = o.id
  join public.recipes r on r.menu_id = oi.menu_id
  where o.po_id = p_po and o.status <> 'dibatalkan'
  group by r.ingredient_id
  having sum(oi.qty * r.qty_per_unit) > 0;
  get diagnostics v_n = row_count;

  update public.po_sessions
     set finalized_at = now(), is_active = false
   where id = p_po;
  return v_n;
end $$;

-- Catat belanja bahan (stok bertambah); biaya opsional dicatat sebagai pengeluaran PO.
create or replace function public.record_purchase(
  p_ingredient uuid, p_qty numeric, p_po uuid default null, p_cost integer default null, p_note text default null
) returns void
language plpgsql security definer set search_path = public
as $$
declare v_name text;
begin
  perform public.assert_admin();
  if p_qty is null or p_qty <= 0 then raise exception 'QTY_TIDAK_VALID'; end if;
  if p_cost is not null and p_cost < 0 then raise exception 'BIAYA_TIDAK_VALID'; end if;
  if p_po is not null then
    perform 1 from public.po_sessions where id = p_po for update;
    if not found then raise exception 'PO_TIDAK_ADA'; end if;
    if exists(select 1 from public.po_sessions where id = p_po and finalized_at is not null)
      then raise exception 'PO_SUDAH_FINAL'; end if;
  end if;
  perform pg_advisory_xact_lock(70121);
  select name into v_name from public.ingredients where id = p_ingredient for update;
  if not found then raise exception 'BAHAN_TIDAK_ADA'; end if;
  insert into public.stock_movements (ingredient_id, qty, kind, po_id, note)
  values (p_ingredient, p_qty, 'belanja', p_po, p_note);
  if p_cost is not null and p_cost > 0 and p_po is not null then
    insert into public.expenses (po_id, description, amount) values (p_po, 'Belanja: ' || v_name, p_cost);
  end if;
end $$;

-- Koreksi stok: set stok menjadi angka tertentu (selisihnya dicatat sebagai koreksi).
create or replace function public.adjust_stock(p_ingredient uuid, p_new_total numeric, p_note text default null)
returns numeric
language plpgsql security definer set search_path = public
as $$
declare v_cur numeric; v_delta numeric;
begin
  perform public.assert_admin();
  if p_new_total is null or p_new_total < 0 then raise exception 'QTY_TIDAK_VALID'; end if;
  perform pg_advisory_xact_lock(70121);
  perform 1 from public.ingredients where id = p_ingredient for update;
  if not found then raise exception 'BAHAN_TIDAK_ADA'; end if;
  select coalesce(sum(qty), 0) into v_cur from public.stock_movements where ingredient_id = p_ingredient;
  v_delta := p_new_total - v_cur;
  if v_delta <> 0 then
    insert into public.stock_movements (ingredient_id, qty, kind, note)
    values (p_ingredient, v_delta, 'koreksi', coalesce(p_note, 'Koreksi stok'));
  end if;
  return v_delta;
end $$;

-- Buat PO baru (belum aktif). Waktu buka/tutup menentukan status buka otomatis setelah diaktifkan.
create or replace function public.create_po(
  p_name text,
  p_opens_at timestamptz,
  p_closes_at timestamptz,
  p_quota integer default 20,
  p_max_per_order integer default 5,
  p_slots text[] default array['10.00–12.00','15.00–17.00']
) returns uuid
language plpgsql security definer set search_path = public
as $$
declare v_id uuid;
begin
  perform public.assert_admin();
  if btrim(coalesce(p_name, '')) = '' then raise exception 'NAMA_TIDAK_VALID'; end if;
  if p_opens_at is null or p_closes_at is null or p_closes_at <= p_opens_at then raise exception 'JADWAL_TIDAK_VALID'; end if;
  if p_quota is null or p_quota <= 0 or p_max_per_order is null or p_max_per_order <= 0 then raise exception 'KUOTA_TIDAK_VALID'; end if;
  if p_slots is null or coalesce(array_length(p_slots, 1), 0) = 0 then raise exception 'JAM_TIDAK_VALID'; end if;
  insert into public.po_sessions (name, is_active, opens_at, closes_at, quota, max_per_order, slots)
  values (btrim(p_name), false, p_opens_at, p_closes_at, p_quota, p_max_per_order, p_slots)
  returning id into v_id;
  return v_id;
end $$;

-- Aktifkan PO. Gagal dengan pesan jelas bila PO lain masih aktif (finalisasi dulu) atau PO sudah final.
create or replace function public.activate_po(p_po uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare v_po public.po_sessions%rowtype;
begin
  perform public.assert_admin();
  select * into v_po from public.po_sessions where id = p_po for update;
  if not found then raise exception 'PO_TIDAK_ADA'; end if;
  if v_po.finalized_at is not null then raise exception 'SUDAH_FINAL'; end if;
  if exists (select 1 from public.po_sessions where is_active and id <> p_po) then
    raise exception 'PO_LAIN_AKTIF';
  end if;
  update public.po_sessions set is_active = true where id = p_po;
end $$;

-- Tutup PO sekarang (mempercepat waktu tutup). Finalisasi tetap dilakukan terpisah lewat finalize_po.
create or replace function public.close_po_now(p_po uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare v_po public.po_sessions%rowtype;
begin
  perform public.assert_admin();
  select * into v_po from public.po_sessions where id = p_po for update;
  if not found then raise exception 'PO_TIDAK_ADA'; end if;
  if v_po.finalized_at is not null then raise exception 'SUDAH_FINAL'; end if;
  if now() <= v_po.opens_at then raise exception 'PO_BELUM_DIBUKA'; end if;
  update public.po_sessions set closes_at = now() where id = p_po and closes_at > now();
end $$;

-- Atomic batch: active=false archives a material, preserving its supplied recipes.
-- Existing stock=null leaves stock untouched; numeric target requires expected_stock.
-- Existing stock ledger is retained; every desired stock total becomes a delta.
create or replace function public.save_recipes(p_ingredients jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare e jsonb; r jsonb; v_id uuid; v_qty numeric; v_current numeric; v_new boolean;
begin
  perform public.assert_admin();
  if p_ingredients is null or jsonb_typeof(p_ingredients) <> 'array' then raise exception 'RESEP_TIDAK_VALID'; end if;
  perform pg_advisory_xact_lock(70121);
  perform 1 from public.ingredients order by id for update;
  if exists (select 1 from jsonb_array_elements(p_ingredients) j where j->>'id' is not null
    group by j->>'id' having count(*) > 1) then raise exception 'BAHAN_DUPLIKAT'; end if;
  for e in select * from jsonb_array_elements(p_ingredients) loop
    if jsonb_typeof(e) <> 'object' or btrim(coalesce(e->>'name', '')) = ''
      or btrim(coalesce(e->>'unit', '')) = '' or jsonb_typeof(e->'active') is distinct from 'boolean'
      or coalesce(jsonb_typeof(e->'stock'), '') not in ('number', 'null') or jsonb_typeof(e->'pack_size') is distinct from 'number'
      or (e->>'stock')::numeric < 0 or (e->>'pack_size')::numeric <= 0
      or jsonb_typeof(e->'recipes') is distinct from 'array' then raise exception 'RESEP_TIDAK_VALID'; end if;
    v_id := (e->>'id')::uuid;
    v_new := v_id is null;
    if v_new and jsonb_typeof(e->'stock') is distinct from 'number' then raise exception 'QTY_TIDAK_VALID'; end if;
    if not v_new and jsonb_typeof(e->'stock') = 'number'
      and jsonb_typeof(e->'expected_stock') is distinct from 'number' then raise exception 'STOK_BERUBAH'; end if;
    if v_id is null then
      insert into public.ingredients(name, unit, pack_size, active)
      values (btrim(e->>'name'), btrim(e->>'unit'), (e->>'pack_size')::numeric, (e->>'active')::boolean)
      returning id into v_id;
    else
      update public.ingredients set name = btrim(e->>'name'), unit = btrim(e->>'unit'),
        pack_size = (e->>'pack_size')::numeric, active = (e->>'active')::boolean where id = v_id;
      if not found then raise exception 'BAHAN_TIDAK_ADA'; end if;
    end if;
    delete from public.recipes where ingredient_id = v_id;
    for r in select * from jsonb_array_elements(e->'recipes') loop
        if jsonb_typeof(r->'qty_per_unit') is distinct from 'number'
          or (r->>'qty_per_unit')::numeric < 0 then raise exception 'RESEP_TIDAK_VALID'; end if;
        insert into public.recipes(menu_id, ingredient_id, qty_per_unit)
          values ((r->>'menu_id')::uuid, v_id, (r->>'qty_per_unit')::numeric);
    end loop;
    select coalesce(sum(qty), 0) into v_current from public.stock_movements where ingredient_id = v_id;
    if not v_new and jsonb_typeof(e->'stock') = 'number'
      and (e->>'expected_stock')::numeric <> v_current then raise exception 'STOK_BERUBAH'; end if;
    v_qty := (e->>'stock')::numeric - v_current;
    if v_qty is not null and v_qty <> 0 then
      insert into public.stock_movements(ingredient_id, qty, kind, note)
      values(v_id, v_qty, 'koreksi', 'Simpan resep dan stok');
    end if;
  end loop;
exception
  when invalid_text_representation or numeric_value_out_of_range or not_null_violation
    or foreign_key_violation or check_violation then raise exception 'RESEP_TIDAK_VALID';
end $$;

-- Direct expense edits also respect finalization and acquire the PO lock first.
create or replace function public.guard_expense_final()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_po uuid;
begin
  perform public.assert_admin();
  for v_po in select distinct x from unnest(array[
    case when TG_OP <> 'INSERT' then old.po_id end,
    case when TG_OP <> 'DELETE' then new.po_id end]) x where x is not null order by x loop
    perform 1 from public.po_sessions where id = v_po for update;
    if exists(select 1 from public.po_sessions where id = v_po and finalized_at is not null)
      then raise exception 'PO_SUDAH_FINAL'; end if;
  end loop;
  if TG_OP = 'DELETE' then return old; end if;
  return new;
end $$;
drop trigger if exists guard_expense_final on public.expenses;
create trigger guard_expense_final before insert or update or delete on public.expenses
  for each row execute function public.guard_expense_final();

-- ---------------------------------------------------------------------
-- 6. ROW LEVEL SECURITY
-- ---------------------------------------------------------------------

alter table public.admins          enable row level security;
alter table public.menu_items      enable row level security;
alter table public.zones           enable row level security;
alter table public.po_sessions     enable row level security;
alter table public.orders          enable row level security;
alter table public.order_items     enable row level security;
alter table public.ingredients     enable row level security;
alter table public.recipes         enable row level security;
alter table public.stock_movements enable row level security;
alter table public.expenses        enable row level security;

alter table public.shop_settings enable row level security;
-- All internal tables admin-readable only; writes go through guarded RPCs.
do $$
declare t text;
begin
  foreach t in array array['menu_items','zones','po_sessions','orders','order_items',
    'ingredients','recipes','stock_movements','expenses','admins','shop_settings'] loop
    execute format('drop policy if exists admin_read on public.%I', t);
    execute format('create policy admin_read on public.%I for select to authenticated using (public.is_admin())', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
  foreach t in array array['menu_items','zones','shop_settings','expenses'] loop
    execute format('drop policy if exists admin_write on public.%I', t);
    execute format('create policy admin_write on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t);
    execute format('grant insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;
drop policy if exists public_read_menu on public.menu_items;
create policy public_read_menu on public.menu_items for select to anon, authenticated using (active);
drop policy if exists public_read_zones on public.zones;
create policy public_read_zones on public.zones for select to anon, authenticated using (active);
drop policy if exists public_read_settings on public.shop_settings;
create policy public_read_settings on public.shop_settings for select to anon, authenticated using (true);
revoke all on public.public_po_status from public, anon, authenticated;
grant usage on schema public to anon, authenticated;
grant select on public.menu_items, public.zones, public.shop_settings, public.public_po_status to anon, authenticated;
revoke all on public.v_stock, public.v_ingredient_status, public.v_po_menu_totals, public.v_po_finance from public, anon, authenticated;
grant select on public.v_stock, public.v_ingredient_status, public.v_po_menu_totals, public.v_po_finance to authenticated;
revoke all on all sequences in schema public from public, anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.create_order(text, text, uuid, text, text, text, jsonb, text, uuid) to anon, authenticated;
grant execute on function public.get_public_po_status() to anon, authenticated;
grant execute on function public.is_admin(), public.po_used(uuid) to authenticated;
grant execute on function public.advance_status(uuid), public.bulk_advance(uuid, text, uuid, uuid[]),
 public.cancel_order(uuid), public.finalize_po(uuid),
 public.record_purchase(uuid, numeric, uuid, integer, text),
 public.adjust_stock(uuid, numeric, text),
 public.create_po(text, timestamptz, timestamptz, integer, integer, text[]),
 public.activate_po(uuid), public.close_po_now(uuid), public.save_recipes(jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- 8. STORAGE: bucket bukti bayar (privat)
-- ---------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('payment-proofs', 'payment-proofs', false, 1572864, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update
  set public = false, file_size_limit = 1572864, allowed_mime_types = array['image/jpeg','image/png','image/webp'];

-- Publik hanya boleh mengunggah (tidak bisa membaca atau mengganti).
drop policy if exists proofs_upload on storage.objects;
create policy proofs_upload on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'payment-proofs' and name ~ '^[A-Za-z0-9_./-]{5,200}$' and name not like '%..%');

-- Hanya admin yang boleh melihat dan menghapus.
drop policy if exists proofs_admin_read on storage.objects;
create policy proofs_admin_read on storage.objects for select to authenticated
  using (bucket_id = 'payment-proofs' and public.is_admin());

drop policy if exists proofs_admin_delete on storage.objects;
create policy proofs_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'payment-proofs' and public.is_admin());

-- ---------------------------------------------------------------------
-- 9. Example data is separate: seed.sql (explicit opt-in only)
-- ---------------------------------------------------------------------

-- ---------------------------------------------------------------------
-- 10. CATATAN OPERASIONAL
-- ---------------------------------------------------------------------
-- * Hanya satu PO yang boleh aktif. Urutan kerja dari halaman admin:
--   create_po -> activate_po -> (close_po_now bila ingin menutup lebih cepat)
--   -> finalize_po setelah selesai. PO baru baru bisa diaktifkan setelah PO lama final.
-- * Status buka/tutup dihitung dari waktu dan kuota (view public_po_status),
--   jadi tidak butuh pekerjaan terjadwal.
-- * Paket gratis Supabase tidak punya backup otomatis: ekspor CSV tiap PO.
-- * Jangan pernah menaruh kunci service_role di kode frontend.

-- ---------------------------------------------------------------------
-- 11. (OPSIONAL) PO CONTOH UNTUK UJI COBA sebelum halaman admin ada.
--     Di aplikasi final, PO dibuat dan dibuka lewat create_po / activate_po.
-- ---------------------------------------------------------------------
-- insert into public.po_sessions (name, is_active, opens_at, closes_at, quota, max_per_order)
-- values ('PO Uji Coba', true, now(), now() + interval '24 hours', 20, 5);

-- ---------------------------------------------------------------------
-- 12. BUAT ADMIN
-- ---------------------------------------------------------------------
-- 1) Authentication > Users > Add user (email + password kamu).
-- 2) Jalankan (ganti emailnya):
-- insert into public.admins (user_id)
-- select id from auth.users where email = 'emailkamu@contoh.com'
-- on conflict do nothing;

-- ---------------------------------------------------------------------
-- 13. PERIKSA HASIL (jalankan satu per satu, setelah bagian 11 dan 12)
-- ---------------------------------------------------------------------
-- select * from public.public_po_status;           -- sisa kuota dan is_open
-- select * from public.v_ingredient_status;        -- kebutuhan dan kekurangan (login sebagai admin)
-- select * from public.v_po_finance;               -- keuangan per PO (login sebagai admin)
-- Uji create_order dari aplikasi dengan unggahan bukti sungguhan, karena fungsi
-- memeriksa bahwa file ada di bucket 'payment-proofs'.
