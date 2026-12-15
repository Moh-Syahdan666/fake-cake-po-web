-- Fake Cake PRD v2.1: additive installation in an existing project.
-- Only cake_po objects and the dedicated cake-po-payment-proofs bucket/policies.
-- Does not change public application objects, existing bucket policies or Auth users.
create schema if not exists cake_po;
revoke create on schema cake_po from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 1. TABEL
-- ---------------------------------------------------------------------

create table if not exists cake_po.admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create table if not exists cake_po.menu_items (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  price integer not null check (price >= 0),
  quota_weight integer not null default 1 check (quota_weight >= 1),
  active boolean not null default true,
  sort integer not null default 0
);

create table if not exists cake_po.zones (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  fee integer not null check (fee >= 0),
  active boolean not null default true,
  sort integer not null default 0
);

create table if not exists cake_po.po_sessions (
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
create unique index if not exists one_active_po on cake_po.po_sessions ((true)) where is_active;

create table if not exists cake_po.orders (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  code text not null unique,
  po_id uuid not null references cake_po.po_sessions(id),
  customer_name text not null,
  wa text not null,
  zone_id uuid not null references cake_po.zones(id),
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
create unique index if not exists orders_proof_unique on cake_po.orders (proof_path);
create index if not exists orders_po_status on cake_po.orders (po_id, status);
create index if not exists orders_po_wa on cake_po.orders (po_id, wa);

create table if not exists cake_po.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references cake_po.orders(id) on delete cascade,
  menu_id uuid not null references cake_po.menu_items(id),
  qty integer not null check (qty > 0),
  unit_price integer not null check (unit_price >= 0),   -- harga disalin saat order dibuat
  quota_weight integer not null default 1 check (quota_weight >= 1) -- snapshot
);
create index if not exists order_items_order on cake_po.order_items (order_id);

create table if not exists cake_po.ingredients (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  unit text not null default 'g',
  pack_size numeric not null default 1 check (pack_size > 0),
  active boolean not null default true
);

create table if not exists cake_po.recipes (
  menu_id uuid not null references cake_po.menu_items(id) on delete cascade,
  ingredient_id uuid not null references cake_po.ingredients(id) on delete cascade,
  qty_per_unit numeric not null check (qty_per_unit >= 0),
  primary key (menu_id, ingredient_id)
);

create table if not exists cake_po.stock_movements (
  id uuid primary key default gen_random_uuid(),
  ingredient_id uuid not null references cake_po.ingredients(id),
  qty numeric not null,                                  -- plus = masuk, minus = keluar
  kind text not null check (kind in ('belanja','pemakaian','koreksi')),
  po_id uuid references cake_po.po_sessions(id),
  note text,
  created_at timestamptz not null default now()
);
create index if not exists stock_movements_ing on cake_po.stock_movements (ingredient_id);

create table if not exists cake_po.expenses (
  id uuid primary key default gen_random_uuid(),
  po_id uuid references cake_po.po_sessions(id),
  description text not null,
  amount integer not null check (amount >= 0),
  created_at timestamptz not null default now()
);

create table if not exists cake_po.shop_settings (
  id boolean primary key default true check (id),
  bank_name text not null default '',
  bank_account text not null default '',
  bank_holder text not null default '',
  qris_url text not null default '',
  admin_wa text not null default ''
);
insert into cake_po.shop_settings (id) values (true) on conflict do nothing;

-- One consumption snapshot per ingredient per PO; retains history after recipe edits.
create unique index if not exists stock_consumption_once
  on cake_po.stock_movements(po_id, ingredient_id) where kind = 'pemakaian';

-- ---------------------------------------------------------------------
-- 2. FUNGSI BANTU
-- ---------------------------------------------------------------------

create or replace function cake_po.is_admin()
returns boolean
language sql stable security definer set search_path = cake_po
as $$ select exists (select 1 from cake_po.admins where user_id = auth.uid()) $$;

create or replace function cake_po.assert_admin()
returns void
language plpgsql stable security definer set search_path = cake_po
as $$ begin
  if not cake_po.is_admin() then raise exception 'BUKAN_ADMIN'; end if;
end $$;

-- Jumlah paket terpakai pada satu PO (pesanan dibatalkan tidak dihitung).
create or replace function cake_po.po_used(p_po uuid)
returns integer
language sql stable security invoker set search_path = cake_po
as $$
  select coalesce(sum(oi.qty * oi.quota_weight), 0)::int
  from cake_po.orders o
  join cake_po.order_items oi on oi.order_id = o.id
  where o.po_id = p_po and o.status <> 'dibatalkan'
$$;

-- Kode pesanan acak, mis. FC-7K2P (tanpa huruf/angka yang mirip).
create or replace function cake_po.gen_order_code()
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
create or replace function cake_po.get_public_po_status()
returns table (id uuid, name text, opens_at timestamptz, closes_at timestamptz,
  quota integer, max_per_order integer, slots text[], is_active boolean,
  finalized_at timestamptz, used integer, remaining integer, is_open boolean)
language sql stable security definer set search_path = cake_po
as $$
  select p.id, p.name, p.opens_at, p.closes_at, p.quota, p.max_per_order,
    p.slots, p.is_active, p.finalized_at, u.used,
    greatest(p.quota - u.used, 0),
    (p.finalized_at is null and now() >= p.opens_at and now() < p.closes_at
      and p.quota > u.used)
  from cake_po.po_sessions p
  cross join lateral (select cake_po.po_used(p.id) as used) u
  where p.is_active
$$;
create or replace view cake_po.public_po_status with (security_invoker = true) as
select * from cake_po.get_public_po_status();

-- Admin: stok saat ini per bahan.
create or replace view cake_po.v_stock with (security_invoker = true) as
select i.id as ingredient_id, i.name, i.unit, i.pack_size,
       coalesce((select sum(qty) from cake_po.stock_movements s where s.ingredient_id = i.id), 0) as stock
from cake_po.ingredients i;

-- Admin: kebutuhan, kekurangan, dan jumlah kemasan yang perlu dibeli per PO.
create or replace view cake_po.v_ingredient_status with (security_invoker = true) as
select
  p.id as po_id, i.id as ingredient_id, i.name, i.unit, i.pack_size,
  case when p.finalized_at is null then coalesce(n.need, 0)
       else coalesce((select -sum(sm.qty) from cake_po.stock_movements sm
         where sm.po_id = p.id and sm.ingredient_id = i.id and sm.kind = 'pemakaian'), 0) end as need,
  coalesce(s.stock, 0) as stock,
  case when p.finalized_at is null then greatest(coalesce(n.need, 0) - coalesce(s.stock, 0), 0) else 0 end as shortage,
  case when p.finalized_at is null
       then ceil(greatest(coalesce(n.need, 0) - coalesce(s.stock, 0), 0) / i.pack_size)
       else 0 end as packs_to_buy
from cake_po.po_sessions p
cross join cake_po.ingredients i
left join lateral (
  select sum(oi.qty * r.qty_per_unit) as need
  from cake_po.orders o
  join cake_po.order_items oi on oi.order_id = o.id
  join cake_po.recipes r on r.menu_id = oi.menu_id and r.ingredient_id = i.id
  where o.po_id = p.id and o.status <> 'dibatalkan'
) n on true
left join lateral (
  select sum(qty) as stock from cake_po.stock_movements where ingredient_id = i.id
) s on true
where i.active or (p.finalized_at is null and coalesce(n.need, 0) > 0)
  or (p.finalized_at is not null and exists (select 1 from cake_po.stock_movements sm
  where sm.po_id = p.id and sm.ingredient_id = i.id and sm.kind = 'pemakaian'));

-- Admin: jumlah per menu per PO (untuk rekap Single/Couple yang dimasak).
create or replace view cake_po.v_po_menu_totals with (security_invoker = true) as
select o.po_id, m.id as menu_id, m.name, sum(oi.qty)::int as qty
from cake_po.orders o
join cake_po.order_items oi on oi.order_id = o.id
join cake_po.menu_items m on m.id = oi.menu_id
where o.status <> 'dibatalkan'
group by o.po_id, m.id, m.name;

-- Admin: keuangan per PO. Omzet dihitung dari pesanan lunas ke atas.
create or replace view cake_po.v_po_finance with (security_invoker = true) as
select
  p.id as po_id, p.name, p.opens_at,
  cake_po.po_used(p.id) as paket_terjual,
  coalesce(o.orders_active, 0) as orders_active,
  coalesce(o.orders_paid, 0) as orders_paid,
  coalesce(o.revenue_menu, 0) as omzet_menu,
  coalesce(o.revenue_shipping, 0) as omzet_ongkir,
  coalesce(e.spent, 0) as pengeluaran,
  coalesce(o.revenue_menu, 0) + coalesce(o.revenue_shipping, 0) - coalesce(e.spent, 0) as laba_bersih
from cake_po.po_sessions p
left join lateral (
  select
    count(*) filter (where status <> 'dibatalkan') as orders_active,
    count(*) filter (where status in ('lunas','dimasak','diantar','selesai')) as orders_paid,
    sum(subtotal) filter (where status in ('lunas','dimasak','diantar','selesai')) as revenue_menu,
    sum(shipping_fee) filter (where status in ('lunas','dimasak','diantar','selesai')) as revenue_shipping
  from cake_po.orders where po_id = p.id
) o on true
left join lateral (
  select sum(amount) as spent from cake_po.expenses where po_id = p.id
) e on true;

-- ---------------------------------------------------------------------
-- 4. FUNGSI PELANGGAN: create_order
-- ---------------------------------------------------------------------

create or replace function cake_po.create_order(
  p_name text, p_wa text, p_zone_id uuid, p_address text, p_slot text,
  p_note text, p_items jsonb, p_proof_path text, p_po_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = cake_po, storage
as $$
declare
  v_po cake_po.po_sessions%rowtype;
  v_zone cake_po.zones%rowtype;
  v_existing cake_po.orders%rowtype;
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
  select * into v_existing from cake_po.orders where proof_path = p_proof_path;
  if found then
    if v_existing.request_payload <> v_request then raise exception 'BUKTI_SUDAH_DIPAKAI'; end if;
    return v_existing.receipt;
  end if;
  if not exists (select 1 from storage.objects where bucket_id = 'cake-po-payment-proofs' and name = p_proof_path)
    then raise exception 'BUKTI_WAJIB'; end if;
  select * into v_po from cake_po.po_sessions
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
  from jsonb_array_elements(v_items) g join cake_po.menu_items m
    on m.id = (g->>'menu_id')::uuid and m.active;
  if v_snapshot is null or jsonb_array_length(v_snapshot) <> jsonb_array_length(v_items)
    then raise exception 'MENU_TIDAK_VALID'; end if;
  select sum((e->>'qty')::bigint * (e->>'weight')::int), sum((e->>'qty')::bigint * (e->>'price')::int)
    into v_units, v_subtotal from jsonb_array_elements(v_snapshot) e;
  if v_units > v_po.max_per_order then raise exception 'MAKS_PER_ORDER:%', v_po.max_per_order; end if;
  v_remaining := v_po.quota - cake_po.po_used(v_po.id);
  if v_units > v_remaining then raise exception 'KUOTA_KURANG:%', greatest(v_remaining, 0); end if;
  select * into v_zone from cake_po.zones where id = p_zone_id and active;
  if not found then raise exception 'ZONA_TIDAK_VALID'; end if;
  if p_slot is null or not (p_slot = any(v_po.slots)) then raise exception 'JAM_TIDAK_VALID'; end if;
  if v_subtotal + v_zone.fee > 2147483647 then raise exception 'TOTAL_TIDAK_VALID'; end if;
  if (select count(*) from cake_po.orders where po_id = v_po.id and wa = v_wa and status <> 'dibatalkan') >= 2
    then raise exception 'BATAS_WA'; end if;
  loop
    v_code := cake_po.gen_order_code();
    exit when not exists (select 1 from cake_po.orders where code = v_code);
  end loop;
  v_receipt := jsonb_build_object('code', v_code, 'status', 'baru', 'subtotal', v_subtotal,
    'shipping_fee', v_zone.fee, 'total', v_subtotal + v_zone.fee);
  insert into cake_po.orders (code, po_id, customer_name, wa, zone_id, zone_name, address,
    delivery_slot, note, subtotal, shipping_fee, total, proof_path, request_payload, receipt)
  values (v_code, v_po.id, p_name, v_wa, v_zone.id, v_zone.name, p_address, p_slot, p_note,
    v_subtotal, v_zone.fee, v_subtotal + v_zone.fee, p_proof_path, v_request, v_receipt)
  returning id into v_order_id;
  insert into cake_po.order_items(order_id, menu_id, qty, unit_price, quota_weight)
  select v_order_id, (e->>'menu_id')::uuid, (e->>'qty')::int, (e->>'price')::int, (e->>'weight')::int
    from jsonb_array_elements(v_snapshot) e;
  return v_receipt;
end $$;

-- ---------------------------------------------------------------------
-- 5. FUNGSI ADMIN
-- ---------------------------------------------------------------------

-- Internal only: never grant authenticated/anon direct execution.
create or replace function cake_po.lock_order_po(p_order uuid)
returns void language plpgsql security definer set search_path = cake_po as $$
declare v_po uuid; v_final timestamptz;
begin
  select po_id into v_po from cake_po.orders where id = p_order;
  if not found then raise exception 'ORDER_TIDAK_ADA'; end if;
  select finalized_at into v_final from cake_po.po_sessions where id = v_po for update;
  if v_final is not null then raise exception 'PO_SUDAH_FINAL'; end if;
  perform 1 from cake_po.orders where id = p_order for update;
end $$;

-- Maju satu tahap: baru -> lunas -> dimasak -> diantar.
create or replace function cake_po.advance_status(p_order uuid)
returns text
language plpgsql security definer set search_path = cake_po
as $$
declare v_cur text; v_next text;
begin
  perform cake_po.assert_admin();
  perform cake_po.lock_order_po(p_order);
  select status into v_cur from cake_po.orders where id = p_order for update;
  if not found then raise exception 'ORDER_TIDAK_ADA'; end if;
  v_next := case v_cur when 'baru' then 'lunas' when 'lunas' then 'dimasak' when 'dimasak' then 'diantar' when 'diantar' then 'selesai' else null end;
  if v_next is null then raise exception 'STATUS_FINAL'; end if;
  update cake_po.orders set status = v_next, status_changed_at = now() where id = p_order;
  return v_next;
end $$;

-- Aksi massal: majukan semua pesanan berstatus p_from dalam satu PO (opsional per zona).
-- p_order_ids: exact displayed selection; mandatory for payment confirmation.
-- Contoh: bulk_advance(po, 'baru', null, displayed_ids) = tandai pilihan lunas;
--         bulk_advance(po, 'lunas') = mulai dimasak semua;
--         bulk_advance(po, 'dimasak', zona) = satu zona sudah diantar.
create or replace function cake_po.bulk_advance(p_po uuid, p_from text, p_zone uuid default null, p_order_ids uuid[] default null)
returns integer
language plpgsql security definer set search_path = cake_po
as $$
declare v_next text; v_n int; v_final timestamptz; v_selected int;
begin
  perform cake_po.assert_admin();
  select finalized_at into v_final from cake_po.po_sessions where id = p_po for update;
  if not found then raise exception 'PO_TIDAK_ADA'; end if;
  if v_final is not null then raise exception 'PO_SUDAH_FINAL'; end if;
  if p_from = 'baru' and p_order_ids is null then raise exception 'PESANAN_BERUBAH'; end if;
  perform 1 from cake_po.orders where po_id = p_po
    and (p_order_ids is null or id = any(p_order_ids)) order by id for update;
  if p_order_ids is not null then
    select count(*) into v_selected from cake_po.orders where po_id = p_po and status = p_from
      and (p_zone is null or zone_id = p_zone) and id = any(p_order_ids);
    if v_selected <> cardinality(p_order_ids) then raise exception 'PESANAN_BERUBAH'; end if;
  end if;
  v_next := case p_from when 'baru' then 'lunas' when 'lunas' then 'dimasak' when 'dimasak' then 'diantar' when 'diantar' then 'selesai' else null end;
  if v_next is null then raise exception 'STATUS_TIDAK_VALID'; end if;
  with u as (
    update cake_po.orders
       set status = v_next, status_changed_at = now()
     where po_id = p_po and status = p_from and (p_zone is null or zone_id = p_zone)
       and (p_order_ids is null or id = any(p_order_ids))
    returning 1
  )
  select count(*) into v_n from u;
  return v_n;
end $$;

-- Batalkan pesanan; kuota otomatis kembali. Tidak bisa setelah PO difinalisasi.
create or replace function cake_po.cancel_order(p_order uuid)
returns void
language plpgsql security definer set search_path = cake_po
as $$
begin
  perform cake_po.assert_admin();
  perform cake_po.lock_order_po(p_order);
  update cake_po.orders set status = 'dibatalkan', status_changed_at = now() where id = p_order;
end $$;

-- Finalisasi PO: catat pemakaian bahan (sekali saja) lalu tutup sesi.
create or replace function cake_po.finalize_po(p_po uuid)
returns integer
language plpgsql security definer set search_path = cake_po
as $$
declare v_po cake_po.po_sessions%rowtype; v_n int;
begin
  perform cake_po.assert_admin();
  select * into v_po from cake_po.po_sessions where id = p_po for update;
  if not found then raise exception 'PO_TIDAK_ADA'; end if;
  if v_po.finalized_at is not null then raise exception 'SUDAH_FINAL'; end if;

  perform 1 from cake_po.orders where po_id = p_po order by id for update;
  perform pg_advisory_xact_lock(70121);
  perform 1 from cake_po.ingredients order by id for update;
  insert into cake_po.stock_movements (ingredient_id, qty, kind, po_id, note)
  select r.ingredient_id, -sum(oi.qty * r.qty_per_unit), 'pemakaian', p_po, 'Finalisasi ' || v_po.name
  from cake_po.orders o
  join cake_po.order_items oi on oi.order_id = o.id
  join cake_po.recipes r on r.menu_id = oi.menu_id
  where o.po_id = p_po and o.status <> 'dibatalkan'
  group by r.ingredient_id
  having sum(oi.qty * r.qty_per_unit) > 0;
  get diagnostics v_n = row_count;

  update cake_po.po_sessions
     set finalized_at = now(), is_active = false
   where id = p_po;
  return v_n;
end $$;

-- Catat belanja bahan (stok bertambah); biaya opsional dicatat sebagai pengeluaran PO.
create or replace function cake_po.record_purchase(
  p_ingredient uuid, p_qty numeric, p_po uuid default null, p_cost integer default null, p_note text default null
) returns void
language plpgsql security definer set search_path = cake_po
as $$
declare v_name text;
begin
  perform cake_po.assert_admin();
  if p_qty is null or p_qty <= 0 then raise exception 'QTY_TIDAK_VALID'; end if;
  if p_cost is not null and p_cost < 0 then raise exception 'BIAYA_TIDAK_VALID'; end if;
  if p_po is not null then
    perform 1 from cake_po.po_sessions where id = p_po for update;
    if not found then raise exception 'PO_TIDAK_ADA'; end if;
    if exists(select 1 from cake_po.po_sessions where id = p_po and finalized_at is not null)
      then raise exception 'PO_SUDAH_FINAL'; end if;
  end if;
  perform pg_advisory_xact_lock(70121);
  select name into v_name from cake_po.ingredients where id = p_ingredient for update;
  if not found then raise exception 'BAHAN_TIDAK_ADA'; end if;
  insert into cake_po.stock_movements (ingredient_id, qty, kind, po_id, note)
  values (p_ingredient, p_qty, 'belanja', p_po, p_note);
  if p_cost is not null and p_cost > 0 and p_po is not null then
    insert into cake_po.expenses (po_id, description, amount) values (p_po, 'Belanja: ' || v_name, p_cost);
  end if;
end $$;

-- Koreksi stok: set stok menjadi angka tertentu (selisihnya dicatat sebagai koreksi).
create or replace function cake_po.adjust_stock(p_ingredient uuid, p_new_total numeric, p_note text default null)
returns numeric
language plpgsql security definer set search_path = cake_po
as $$
declare v_cur numeric; v_delta numeric;
begin
  perform cake_po.assert_admin();
  if p_new_total is null or p_new_total < 0 then raise exception 'QTY_TIDAK_VALID'; end if;
  perform pg_advisory_xact_lock(70121);
  perform 1 from cake_po.ingredients where id = p_ingredient for update;
  if not found then raise exception 'BAHAN_TIDAK_ADA'; end if;
  select coalesce(sum(qty), 0) into v_cur from cake_po.stock_movements where ingredient_id = p_ingredient;
  v_delta := p_new_total - v_cur;
  if v_delta <> 0 then
    insert into cake_po.stock_movements (ingredient_id, qty, kind, note)
    values (p_ingredient, v_delta, 'koreksi', coalesce(p_note, 'Koreksi stok'));
  end if;
  return v_delta;
end $$;

-- Buat PO baru (belum aktif). Waktu buka/tutup menentukan status buka otomatis setelah diaktifkan.
create or replace function cake_po.create_po(
  p_name text,
  p_opens_at timestamptz,
  p_closes_at timestamptz,
  p_quota integer default 20,
  p_max_per_order integer default 5,
  p_slots text[] default array['10.00–12.00','15.00–17.00']
) returns uuid
language plpgsql security definer set search_path = cake_po
as $$
declare v_id uuid;
begin
  perform cake_po.assert_admin();
  if btrim(coalesce(p_name, '')) = '' then raise exception 'NAMA_TIDAK_VALID'; end if;
  if p_opens_at is null or p_closes_at is null or p_closes_at <= p_opens_at then raise exception 'JADWAL_TIDAK_VALID'; end if;
  if p_quota is null or p_quota <= 0 or p_max_per_order is null or p_max_per_order <= 0 then raise exception 'KUOTA_TIDAK_VALID'; end if;
  if p_slots is null or coalesce(array_length(p_slots, 1), 0) = 0 then raise exception 'JAM_TIDAK_VALID'; end if;
  insert into cake_po.po_sessions (name, is_active, opens_at, closes_at, quota, max_per_order, slots)
  values (btrim(p_name), false, p_opens_at, p_closes_at, p_quota, p_max_per_order, p_slots)
  returning id into v_id;
  return v_id;
end $$;

-- Aktifkan PO. Gagal dengan pesan jelas bila PO lain masih aktif (finalisasi dulu) atau PO sudah final.
create or replace function cake_po.activate_po(p_po uuid)
returns void
language plpgsql security definer set search_path = cake_po
as $$
declare v_po cake_po.po_sessions%rowtype;
begin
  perform cake_po.assert_admin();
  select * into v_po from cake_po.po_sessions where id = p_po for update;
  if not found then raise exception 'PO_TIDAK_ADA'; end if;
  if v_po.finalized_at is not null then raise exception 'SUDAH_FINAL'; end if;
  if exists (select 1 from cake_po.po_sessions where is_active and id <> p_po) then
    raise exception 'PO_LAIN_AKTIF';
  end if;
  update cake_po.po_sessions set is_active = true where id = p_po;
end $$;

-- Tutup PO sekarang (mempercepat waktu tutup). Finalisasi tetap dilakukan terpisah lewat finalize_po.
create or replace function cake_po.close_po_now(p_po uuid)
returns void
language plpgsql security definer set search_path = cake_po
as $$
declare v_po cake_po.po_sessions%rowtype;
begin
  perform cake_po.assert_admin();
  select * into v_po from cake_po.po_sessions where id = p_po for update;
  if not found then raise exception 'PO_TIDAK_ADA'; end if;
  if v_po.finalized_at is not null then raise exception 'SUDAH_FINAL'; end if;
  if now() <= v_po.opens_at then raise exception 'PO_BELUM_DIBUKA'; end if;
  update cake_po.po_sessions set closes_at = now() where id = p_po and closes_at > now();
end $$;

-- Atomic batch: active=false archives a material, preserving its supplied recipes.
-- Existing stock=null leaves stock untouched; numeric target requires expected_stock.
-- Existing stock ledger is retained; every desired stock total becomes a delta.
create or replace function cake_po.save_recipes(p_ingredients jsonb)
returns void language plpgsql security definer set search_path = cake_po as $$
declare e jsonb; r jsonb; v_id uuid; v_qty numeric; v_current numeric; v_new boolean;
begin
  perform cake_po.assert_admin();
  if p_ingredients is null or jsonb_typeof(p_ingredients) <> 'array' then raise exception 'RESEP_TIDAK_VALID'; end if;
  perform pg_advisory_xact_lock(70121);
  perform 1 from cake_po.ingredients order by id for update;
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
      insert into cake_po.ingredients(name, unit, pack_size, active)
      values (btrim(e->>'name'), btrim(e->>'unit'), (e->>'pack_size')::numeric, (e->>'active')::boolean)
      returning id into v_id;
    else
      update cake_po.ingredients set name = btrim(e->>'name'), unit = btrim(e->>'unit'),
        pack_size = (e->>'pack_size')::numeric, active = (e->>'active')::boolean where id = v_id;
      if not found then raise exception 'BAHAN_TIDAK_ADA'; end if;
    end if;
    delete from cake_po.recipes where ingredient_id = v_id;
    for r in select * from jsonb_array_elements(e->'recipes') loop
        if jsonb_typeof(r->'qty_per_unit') is distinct from 'number'
          or (r->>'qty_per_unit')::numeric < 0 then raise exception 'RESEP_TIDAK_VALID'; end if;
        insert into cake_po.recipes(menu_id, ingredient_id, qty_per_unit)
          values ((r->>'menu_id')::uuid, v_id, (r->>'qty_per_unit')::numeric);
    end loop;
    select coalesce(sum(qty), 0) into v_current from cake_po.stock_movements where ingredient_id = v_id;
    if not v_new and jsonb_typeof(e->'stock') = 'number'
      and (e->>'expected_stock')::numeric <> v_current then raise exception 'STOK_BERUBAH'; end if;
    v_qty := (e->>'stock')::numeric - v_current;
    if v_qty is not null and v_qty <> 0 then
      insert into cake_po.stock_movements(ingredient_id, qty, kind, note)
      values(v_id, v_qty, 'koreksi', 'Simpan resep dan stok');
    end if;
  end loop;
exception
  when invalid_text_representation or numeric_value_out_of_range or not_null_violation
    or foreign_key_violation or check_violation then raise exception 'RESEP_TIDAK_VALID';
end $$;

-- Direct expense edits also respect finalization and acquire the PO lock first.
create or replace function cake_po.guard_expense_final()
returns trigger language plpgsql security definer set search_path = cake_po as $$
declare v_po uuid;
begin
  perform cake_po.assert_admin();
  for v_po in select distinct x from unnest(array[
    case when TG_OP <> 'INSERT' then old.po_id end,
    case when TG_OP <> 'DELETE' then new.po_id end]) x where x is not null order by x loop
    perform 1 from cake_po.po_sessions where id = v_po for update;
    if exists(select 1 from cake_po.po_sessions where id = v_po and finalized_at is not null)
      then raise exception 'PO_SUDAH_FINAL'; end if;
  end loop;
  if TG_OP = 'DELETE' then return old; end if;
  return new;
end $$;
drop trigger if exists guard_expense_final on cake_po.expenses;
create trigger guard_expense_final before insert or update or delete on cake_po.expenses
  for each row execute function cake_po.guard_expense_final();

-- ---------------------------------------------------------------------
-- 6. ROW LEVEL SECURITY
-- ---------------------------------------------------------------------

alter table cake_po.admins          enable row level security;
alter table cake_po.menu_items      enable row level security;
alter table cake_po.zones           enable row level security;
alter table cake_po.po_sessions     enable row level security;
alter table cake_po.orders          enable row level security;
alter table cake_po.order_items     enable row level security;
alter table cake_po.ingredients     enable row level security;
alter table cake_po.recipes         enable row level security;
alter table cake_po.stock_movements enable row level security;
alter table cake_po.expenses        enable row level security;

alter table cake_po.shop_settings enable row level security;
-- All internal tables admin-readable only; writes go through guarded RPCs.
do $$
declare t text;
begin
  foreach t in array array['menu_items','zones','po_sessions','orders','order_items',
    'ingredients','recipes','stock_movements','expenses','admins','shop_settings'] loop
    execute format('drop policy if exists admin_read on cake_po.%I', t);
    execute format('create policy admin_read on cake_po.%I for select to authenticated using (cake_po.is_admin())', t);
    execute format('revoke all on cake_po.%I from public, anon, authenticated', t);
    execute format('grant select on cake_po.%I to authenticated', t);
  end loop;
  foreach t in array array['menu_items','zones','shop_settings','expenses'] loop
    execute format('drop policy if exists admin_write on cake_po.%I', t);
    execute format('create policy admin_write on cake_po.%I for all to authenticated using (cake_po.is_admin()) with check (cake_po.is_admin())', t);
    execute format('grant insert, update, delete on cake_po.%I to authenticated', t);
  end loop;
end $$;
drop policy if exists public_read_menu on cake_po.menu_items;
create policy public_read_menu on cake_po.menu_items for select to anon, authenticated using (active);
drop policy if exists public_read_zones on cake_po.zones;
create policy public_read_zones on cake_po.zones for select to anon, authenticated using (active);
drop policy if exists public_read_settings on cake_po.shop_settings;
create policy public_read_settings on cake_po.shop_settings for select to anon, authenticated using (true);
revoke all on cake_po.public_po_status from public, anon, authenticated;
grant usage on schema cake_po to anon, authenticated;
grant select on cake_po.menu_items, cake_po.zones, cake_po.shop_settings, cake_po.public_po_status to anon, authenticated;
revoke all on cake_po.v_stock, cake_po.v_ingredient_status, cake_po.v_po_menu_totals, cake_po.v_po_finance from public, anon, authenticated;
grant select on cake_po.v_stock, cake_po.v_ingredient_status, cake_po.v_po_menu_totals, cake_po.v_po_finance to authenticated;
revoke all on all sequences in schema cake_po from public, anon, authenticated;
revoke execute on all functions in schema cake_po from public, anon, authenticated;
grant execute on function cake_po.create_order(text, text, uuid, text, text, text, jsonb, text, uuid) to anon, authenticated;
grant execute on function cake_po.get_public_po_status() to anon, authenticated;
grant execute on function cake_po.is_admin(), cake_po.po_used(uuid) to authenticated;
grant execute on function cake_po.advance_status(uuid), cake_po.bulk_advance(uuid, text, uuid, uuid[]),
 cake_po.cancel_order(uuid), cake_po.finalize_po(uuid),
 cake_po.record_purchase(uuid, numeric, uuid, integer, text),
 cake_po.adjust_stock(uuid, numeric, text),
 cake_po.create_po(text, timestamptz, timestamptz, integer, integer, text[]),
 cake_po.activate_po(uuid), cake_po.close_po_now(uuid), cake_po.save_recipes(jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- 8. STORAGE: bucket bukti bayar (privat)
-- ---------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('cake-po-payment-proofs', 'cake-po-payment-proofs', false, 1572864, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update
  set public = false, file_size_limit = 1572864, allowed_mime_types = array['image/jpeg','image/png','image/webp'];

-- Publik hanya boleh mengunggah (tidak bisa membaca atau mengganti).
drop policy if exists cake_po_proofs_upload on storage.objects;
create policy cake_po_proofs_upload on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'cake-po-payment-proofs' and name ~ '^[A-Za-z0-9_./-]{5,200}$' and name not like '%..%');

-- Hanya admin yang boleh melihat dan menghapus.
drop policy if exists cake_po_proofs_admin_read on storage.objects;
create policy cake_po_proofs_admin_read on storage.objects for select to authenticated
  using (bucket_id = 'cake-po-payment-proofs' and cake_po.is_admin());

drop policy if exists cake_po_proofs_admin_delete on storage.objects;
create policy cake_po_proofs_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'cake-po-payment-proofs' and cake_po.is_admin());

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
-- insert into cake_po.po_sessions (name, is_active, opens_at, closes_at, quota, max_per_order)
-- values ('PO Uji Coba', true, now(), now() + interval '24 hours', 20, 5);

-- ---------------------------------------------------------------------
-- 12. BUAT ADMIN
-- ---------------------------------------------------------------------
-- 1) Authentication > Users > Add user (email + password kamu).
-- 2) Jalankan (ganti emailnya):
-- insert into cake_po.admins (user_id)
-- select id from auth.users where email = 'emailkamu@contoh.com'
-- on conflict do nothing;

-- ---------------------------------------------------------------------
-- 13. PERIKSA HASIL (jalankan satu per satu, setelah bagian 11 dan 12)
-- ---------------------------------------------------------------------
-- select * from cake_po.public_po_status;           -- sisa kuota dan is_open
-- select * from cake_po.v_ingredient_status;        -- kebutuhan dan kekurangan (login sebagai admin)
-- select * from cake_po.v_po_finance;               -- keuangan per PO (login sebagai admin)
-- Uji create_order dari aplikasi dengan unggahan bukti sungguhan, karena fungsi
-- memeriksa bahwa file ada di bucket 'cake-po-payment-proofs'.

-- Curated customer reviews. Only published reviews are public; no sample reviews.
create table if not exists cake_po.reviews (
  id uuid primary key default gen_random_uuid(),
  display_name text not null check (char_length(btrim(display_name)) between 1 and 80),
  comment text not null check (char_length(btrim(comment)) between 1 and 600),
  taste_rating smallint not null check (taste_rating between 1 and 5),
  texture_rating smallint not null check (texture_rating between 1 and 5),
  delivery_rating smallint not null check (delivery_rating between 1 and 5),
  published boolean not null default false,
  sort integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists reviews_public_order on cake_po.reviews(sort,created_at desc,id) where published;
alter table cake_po.reviews enable row level security;
revoke all on cake_po.reviews from public,anon,authenticated;
grant select on cake_po.reviews to anon,authenticated;
grant insert,update,delete on cake_po.reviews to authenticated;
drop policy if exists reviews_public_read on cake_po.reviews;
create policy reviews_public_read on cake_po.reviews for select to anon,authenticated using(published);
drop policy if exists reviews_admin_all on cake_po.reviews;
create policy reviews_admin_all on cake_po.reviews for all to authenticated
  using((select cake_po.is_admin())) with check((select cake_po.is_admin()));

-- Customer submissions use a guarded RPC; order identity stays private.
alter table cake_po.reviews add column if not exists order_id uuid references cake_po.orders(id);
create unique index if not exists reviews_one_per_order on cake_po.reviews(order_id);
revoke select on cake_po.reviews from anon,authenticated;
grant select(id,display_name,comment,taste_rating,texture_rating,delivery_rating,published,sort,created_at)
  on cake_po.reviews to anon,authenticated;
create or replace function cake_po.submit_review(
  p_code text,p_wa text,p_display_name text,p_comment text,
  p_taste_rating integer,p_texture_rating integer,p_delivery_rating integer
) returns jsonb language plpgsql security definer set search_path = cake_po as $$
declare v_order uuid; v_wa text; v_existing cake_po.reviews%rowtype;
begin
  p_code := upper(btrim(coalesce(p_code,'')));
  v_wa := regexp_replace(coalesce(p_wa,''),'\D','','g');
  if v_wa like '0%' then v_wa := '62'||substr(v_wa,2); end if;
  if p_code !~ '^FC-[A-Z0-9]{4}$' or v_wa !~ '^62[0-9]{7,13}$' then raise exception 'PESANAN_ULASAN_TIDAK_VALID'; end if;
  p_display_name := btrim(coalesce(p_display_name,''));p_comment := btrim(coalesce(p_comment,''));
  if char_length(p_display_name) not between 1 and 80 then raise exception 'NAMA_ULASAN_TIDAK_VALID'; end if;
  if char_length(p_comment) not between 1 and 600 then raise exception 'ISI_ULASAN_TIDAK_VALID'; end if;
  if p_taste_rating is null or p_texture_rating is null or p_delivery_rating is null
    or p_taste_rating not between 1 and 5 or p_texture_rating not between 1 and 5
    or p_delivery_rating not between 1 and 5 then raise exception 'PENILAIAN_TIDAK_VALID'; end if;
  select id into v_order from cake_po.orders where code=p_code and wa=v_wa and status='diantar' for update;
  if not found then raise exception 'PESANAN_ULASAN_TIDAK_VALID'; end if;
  select * into v_existing from cake_po.reviews where order_id=v_order;
  if found then
    if v_existing.display_name=p_display_name and v_existing.comment=p_comment
      and v_existing.taste_rating=p_taste_rating and v_existing.texture_rating=p_texture_rating
      and v_existing.delivery_rating=p_delivery_rating then return jsonb_build_object('received',true); end if;
    raise exception 'ULASAN_SUDAH_ADA';
  end if;
  insert into cake_po.reviews(order_id,display_name,comment,taste_rating,texture_rating,delivery_rating,published)
    values(v_order,p_display_name,p_comment,p_taste_rating,p_texture_rating,p_delivery_rating,false);
  return jsonb_build_object('received',true);
end $$;
revoke execute on function cake_po.submit_review(text,text,text,text,integer,integer,integer) from public,anon,authenticated;
grant execute on function cake_po.submit_review(text,text,text,text,integer,integer,integer) to anon,authenticated;
create or replace function cake_po.admin_reviews()
returns jsonb language plpgsql security definer set search_path = cake_po as $$
declare result jsonb;
begin
  perform cake_po.assert_admin();
  select coalesce(jsonb_agg(to_jsonb(r)||jsonb_build_object('order_code',o.code)
    order by r.sort,r.created_at desc,r.id),'[]'::jsonb) into result
    from cake_po.reviews r left join cake_po.orders o on o.id=r.order_id;
  return result;
end $$;
revoke execute on function cake_po.admin_reviews() from public,anon,authenticated;
grant execute on function cake_po.admin_reviews() to authenticated;

-- Add the explicit received/completed status without rewriting existing orders.
alter table cake_po.orders drop constraint if exists orders_status_check;
alter table cake_po.orders add constraint orders_status_check check(status in ('baru','lunas','dimasak','diantar','selesai','dibatalkan'));
create or replace function cake_po.advance_status(p_order uuid)
returns text
language plpgsql security definer set search_path = cake_po
as $$
declare v_cur text; v_next text;
begin
  perform cake_po.assert_admin();
  perform cake_po.lock_order_po(p_order);
  select status into v_cur from cake_po.orders where id = p_order for update;
  if not found then raise exception 'ORDER_TIDAK_ADA'; end if;
  v_next := case v_cur when 'baru' then 'lunas' when 'lunas' then 'dimasak' when 'dimasak' then 'diantar' when 'diantar' then 'selesai' else null end;
  if v_next is null then raise exception 'STATUS_FINAL'; end if;
  update cake_po.orders set status = v_next, status_changed_at = now() where id = p_order;
  return v_next;
end $$;
create or replace function cake_po.bulk_advance(p_po uuid, p_from text, p_zone uuid default null, p_order_ids uuid[] default null)
returns integer
language plpgsql security definer set search_path = cake_po
as $$
declare v_next text; v_n int; v_final timestamptz; v_selected int;
begin
  perform cake_po.assert_admin();
  select finalized_at into v_final from cake_po.po_sessions where id = p_po for update;
  if not found then raise exception 'PO_TIDAK_ADA'; end if;
  if v_final is not null then raise exception 'PO_SUDAH_FINAL'; end if;
  if p_from = 'baru' and p_order_ids is null then raise exception 'PESANAN_BERUBAH'; end if;
  perform 1 from cake_po.orders where po_id = p_po
    and (p_order_ids is null or id = any(p_order_ids)) order by id for update;
  if p_order_ids is not null then
    select count(*) into v_selected from cake_po.orders where po_id = p_po and status = p_from
      and (p_zone is null or zone_id = p_zone) and id = any(p_order_ids);
    if v_selected <> cardinality(p_order_ids) then raise exception 'PESANAN_BERUBAH'; end if;
  end if;
  v_next := case p_from when 'baru' then 'lunas' when 'lunas' then 'dimasak' when 'dimasak' then 'diantar' when 'diantar' then 'selesai' else null end;
  if v_next is null then raise exception 'STATUS_TIDAK_VALID'; end if;
  with u as (
    update cake_po.orders
       set status = v_next, status_changed_at = now()
     where po_id = p_po and status = p_from and (p_zone is null or zone_id = p_zone)
       and (p_order_ids is null or id = any(p_order_ids))
    returning 1
  )
  select count(*) into v_n from u;
  return v_n;
end $$;
create or replace view cake_po.v_po_finance with (security_invoker = true) as
select
  p.id as po_id, p.name, p.opens_at,
  cake_po.po_used(p.id) as paket_terjual,
  coalesce(o.orders_active, 0) as orders_active,
  coalesce(o.orders_paid, 0) as orders_paid,
  coalesce(o.revenue_menu, 0) as omzet_menu,
  coalesce(o.revenue_shipping, 0) as omzet_ongkir,
  coalesce(e.spent, 0) as pengeluaran,
  coalesce(o.revenue_menu, 0) + coalesce(o.revenue_shipping, 0) - coalesce(e.spent, 0) as laba_bersih
from cake_po.po_sessions p
left join lateral (
  select
    count(*) filter (where status <> 'dibatalkan') as orders_active,
    count(*) filter (where status in ('lunas','dimasak','diantar','selesai')) as orders_paid,
    sum(subtotal) filter (where status in ('lunas','dimasak','diantar','selesai')) as revenue_menu,
    sum(shipping_fee) filter (where status in ('lunas','dimasak','diantar','selesai')) as revenue_shipping
  from cake_po.orders where po_id = p.id
) o on true
left join lateral (
  select sum(amount) as spent from cake_po.expenses where po_id = p.id
) e on true;

alter table cake_po.shop_settings add column if not exists website_url text not null default '';
create table if not exists cake_po.review_invitations(
  order_id uuid primary key references cake_po.orders(id),
  token text not null unique check(token ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  submitted_at timestamptz
);
alter table cake_po.review_invitations add column if not exists submitted_at timestamptz;
alter table cake_po.review_invitations enable row level security;
revoke all on cake_po.review_invitations from public,anon,authenticated;

create or replace function cake_po.create_review_invitation(p_order uuid)
returns text language plpgsql security definer set search_path = cake_po as $$
declare v_status text; v_token text;
begin
  perform cake_po.assert_admin();
  select status into v_status from cake_po.orders where id=p_order for update;
  if not found then raise exception 'ORDER_TIDAK_ADA'; end if;
  if v_status <> 'selesai' then raise exception 'PESANAN_BELUM_SELESAI'; end if;
  if exists(select 1 from cake_po.reviews where order_id=p_order) then raise exception 'ULASAN_SUDAH_ADA'; end if;
  if exists(select 1 from cake_po.review_invitations where order_id=p_order and submitted_at is not null) then raise exception 'ULASAN_SUDAH_ADA'; end if;
  select token into v_token from cake_po.review_invitations where order_id=p_order;
  if not found then
    v_token := replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
    insert into cake_po.review_invitations(order_id,token) values(p_order,v_token);
  end if;
  return v_token;
end $$;

create or replace function cake_po.review_invitation_status(p_token text)
returns jsonb language plpgsql security definer set search_path = cake_po as $$
declare v_order uuid;
begin
  if coalesce(p_token,'') !~ '^[0-9a-f]{64}$' then raise exception 'TAUTAN_ULASAN_TIDAK_VALID'; end if;
  select o.id into v_order from cake_po.review_invitations i join cake_po.orders o on o.id=i.order_id
    where i.token=p_token and o.status='selesai';
  if not found then raise exception 'TAUTAN_ULASAN_TIDAK_VALID'; end if;
  return jsonb_build_object('state',case when exists(select 1 from cake_po.reviews where order_id=v_order)
    or exists(select 1 from cake_po.review_invitations where order_id=v_order and submitted_at is not null) then 'submitted' else 'available' end);
end $$;

create or replace function cake_po.submit_invited_review(p_token text,p_display_name text,p_comment text,
  p_taste_rating integer,p_texture_rating integer,p_delivery_rating integer)
returns jsonb language plpgsql security definer set search_path = cake_po as $$
declare v_order uuid; v_status text; v_existing cake_po.reviews%rowtype;
begin
  if coalesce(p_token,'') !~ '^[0-9a-f]{64}$' then raise exception 'TAUTAN_ULASAN_TIDAK_VALID'; end if;
  select order_id into v_order from cake_po.review_invitations where token=p_token;
  if not found then raise exception 'TAUTAN_ULASAN_TIDAK_VALID'; end if;
  select status into v_status from cake_po.orders where id=v_order for update;
  if v_status is distinct from 'selesai' then raise exception 'TAUTAN_ULASAN_TIDAK_VALID'; end if;
  p_display_name:=btrim(coalesce(p_display_name,''));p_comment:=btrim(coalesce(p_comment,''));
  if char_length(p_display_name) not between 1 and 80 then raise exception 'NAMA_ULASAN_TIDAK_VALID'; end if;
  if char_length(p_comment) not between 1 and 600 then raise exception 'ISI_ULASAN_TIDAK_VALID'; end if;
  if p_taste_rating is null or p_texture_rating is null or p_delivery_rating is null
    or p_taste_rating not between 1 and 5 or p_texture_rating not between 1 and 5
    or p_delivery_rating not between 1 and 5 then raise exception 'PENILAIAN_TIDAK_VALID'; end if;
  select * into v_existing from cake_po.reviews where order_id=v_order;
  if found then
    if v_existing.display_name=p_display_name and v_existing.comment=p_comment and v_existing.taste_rating=p_taste_rating
      and v_existing.texture_rating=p_texture_rating and v_existing.delivery_rating=p_delivery_rating then return jsonb_build_object('received',true); end if;
    raise exception 'ULASAN_SUDAH_ADA';
  end if;
  if exists(select 1 from cake_po.review_invitations where order_id=v_order and submitted_at is not null) then raise exception 'ULASAN_SUDAH_ADA'; end if;
  insert into cake_po.reviews(order_id,display_name,comment,taste_rating,texture_rating,delivery_rating,published)
    values(v_order,p_display_name,p_comment,p_taste_rating,p_texture_rating,p_delivery_rating,false);
  update cake_po.review_invitations set submitted_at=now() where order_id=v_order;
  return jsonb_build_object('received',true);
end $$;
revoke execute on function cake_po.create_review_invitation(uuid),cake_po.review_invitation_status(text),
  cake_po.submit_invited_review(text,text,text,integer,integer,integer) from public,anon,authenticated;
grant execute on function cake_po.create_review_invitation(uuid) to authenticated;
grant execute on function cake_po.review_invitation_status(text),cake_po.submit_invited_review(text,text,text,integer,integer,integer) to anon,authenticated;
-- The previous order-code/WhatsApp form is no longer an accepted public entry point.
revoke execute on function cake_po.submit_review(text,text,text,text,integer,integer,integer) from public,anon,authenticated;

-- Rakit Cake v2.3 additive upgrade; apply AFTER schema + review/status installers.
-- No production ingredients, recipe quantities or stock are invented here.
-- Recipes remain dynamic until finalize_po; finalization snapshots the stock ledger.
-- Existing orders keep their original request_payload and receipt unchanged.
-- Stock guards cover option materials, including any menu recipe sharing those materials.
-- Base-menu-only shopping shortages retain the original workflow.

alter table cake_po.menu_items
  add column if not exists cakes_per_unit integer not null default 1 check (cakes_per_unit in (1,2));
alter table cake_po.menu_items drop constraint if exists menu_items_cakes_per_unit_check;
alter table cake_po.menu_items add constraint menu_items_cakes_per_unit_check check (cakes_per_unit in (1,2));
update cake_po.menu_items set cakes_per_unit = 2 where slug = 'couple';

create table if not exists cake_po.glazes (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  active boolean not null default true,
  sort integer not null default 0
);

create table if not exists cake_po.toppings (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  active boolean not null default true,
  sort integer not null default 0
);

create table if not exists cake_po.glaze_recipes (
  glaze_id uuid not null references cake_po.glazes(id) on delete cascade,
  ingredient_id uuid not null references cake_po.ingredients(id),
  qty_per_cake numeric not null check (qty_per_cake >= 0),
  primary key (glaze_id, ingredient_id)
);

create table if not exists cake_po.topping_recipes (
  topping_id uuid not null references cake_po.toppings(id) on delete cascade,
  ingredient_id uuid not null references cake_po.ingredients(id),
  qty_per_cake numeric not null check (qty_per_cake >= 0),
  primary key (topping_id, ingredient_id)
);

create table if not exists cake_po.order_cakes (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references cake_po.orders(id) on delete cascade,
  order_item_id uuid not null references cake_po.order_items(id) on delete cascade,
  cake_no integer not null check (cake_no >= 1),
  glaze_id uuid not null references cake_po.glazes(id),
  topping_id uuid not null references cake_po.toppings(id),
  unique (order_item_id, cake_no)
);
create index if not exists order_cakes_order on cake_po.order_cakes (order_id);

create or replace function cake_po._parse_cakes(p_items jsonb)
returns table (menu_id uuid, cake_no integer, glaze_id uuid, topping_id uuid)
language sql immutable set search_path = cake_po
as $$
  select (e->>'menu_id')::uuid, c.ord::int, (c.val->>'glaze_id')::uuid, (c.val->>'topping_id')::uuid
  from jsonb_array_elements(p_items) e
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(e->'cakes') = 'array' then e->'cakes' else '[]'::jsonb end
  ) with ordinality as c(val, ord)
$$;

create or replace function cake_po._ingredient_need_po(p_po uuid)
returns table (ingredient_id uuid, need numeric)
language sql stable security invoker set search_path = cake_po
as $$
  select t.ingredient_id, sum(t.q) as need
  from (
    select r.ingredient_id, oi.qty * r.qty_per_unit as q
    from cake_po.orders o
    join cake_po.order_items oi on oi.order_id = o.id
    join cake_po.recipes r on r.menu_id = oi.menu_id
    where o.po_id = p_po and o.status <> 'dibatalkan'
    union all
    select gr.ingredient_id, gr.qty_per_cake
    from cake_po.orders o
    join cake_po.order_cakes oc on oc.order_id = o.id
    join cake_po.glaze_recipes gr on gr.glaze_id = oc.glaze_id
    where o.po_id = p_po and o.status <> 'dibatalkan'
    union all
    select tr.ingredient_id, tr.qty_per_cake
    from cake_po.orders o
    join cake_po.order_cakes oc on oc.order_id = o.id
    join cake_po.topping_recipes tr on tr.topping_id = oc.topping_id
    where o.po_id = p_po and o.status <> 'dibatalkan'
  ) t
  group by t.ingredient_id
$$;

create or replace function cake_po.ingredient_need_po(p_po uuid)
returns table(ingredient_id uuid, need numeric)
language plpgsql stable security definer set search_path = cake_po as $$
begin
  perform cake_po.assert_admin();
  return query select * from cake_po._ingredient_need_po(p_po);
end $$;

-- Deliberate definer boundary: expose option metadata and availability, never recipes,
-- ingredient identities, customer rows or stock quantities.
create or replace function cake_po.get_public_option_availability()
returns table(kind text,id uuid,slug text,name text,sort integer,remaining_cakes numeric,available boolean)
language sql stable security definer set search_path = cake_po as $$
  with st as (select ingredient_id,sum(qty) as stock from cake_po.stock_movements group by 1),
  nd as (select n.ingredient_id,sum(n.need) as need from cake_po.po_sessions p
    cross join lateral cake_po._ingredient_need_po(p.id) n where p.finalized_at is null group by 1),
  opts as (
    select 'glaze'::text as kind,id,slug,name,sort from cake_po.glazes where active
    union all select 'topping',id,slug,name,sort from cake_po.toppings where active),
  rs as (
    select 'glaze'::text as kind,glaze_id as id,ingredient_id,qty_per_cake from cake_po.glaze_recipes
    union all select 'topping',topping_id,ingredient_id,qty_per_cake from cake_po.topping_recipes),
  amounts as (
    select o.*, greatest(coalesce((select min(case when i.active then
      floor((coalesce(st.stock,0)-coalesce(nd.need,0))/r.qty_per_cake) else 0 end)
      from rs r join cake_po.ingredients i on i.id=r.ingredient_id
      left join st on st.ingredient_id=r.ingredient_id left join nd on nd.ingredient_id=r.ingredient_id
      where r.kind=o.kind and r.id=o.id and r.qty_per_cake>0),0),0) as remaining
    from opts o)
  select kind,id,slug,name,sort,remaining,remaining>=1 from amounts;
$$;
create or replace view cake_po.public_option_availability with (security_invoker = true) as
select * from cake_po.get_public_option_availability();

create or replace view cake_po.v_ingredient_status with (security_invoker = true) as
select
  p.id as po_id, i.id as ingredient_id, i.name, i.unit, i.pack_size,
  case when p.finalized_at is null then coalesce(n.need, 0)
       else coalesce((select -sum(sm.qty) from cake_po.stock_movements sm
         where sm.po_id = p.id and sm.ingredient_id = i.id and sm.kind = 'pemakaian'), 0) end as need,
  coalesce(s.stock, 0) as stock,
  case when p.finalized_at is null then greatest(coalesce(n.need, 0) - coalesce(s.stock, 0), 0) else 0 end as shortage,
  case when p.finalized_at is null
       then ceil(greatest(coalesce(n.need, 0) - coalesce(s.stock, 0), 0) / i.pack_size)
       else 0 end as packs_to_buy
from cake_po.po_sessions p
cross join cake_po.ingredients i
left join lateral (
  select e.need from cake_po.ingredient_need_po(p.id) e where e.ingredient_id = i.id
) n on true
left join lateral (
  select sum(qty) as stock from cake_po.stock_movements where ingredient_id = i.id
) s on true
where i.active or (p.finalized_at is null and coalesce(n.need, 0) > 0)
  or (p.finalized_at is not null and exists (select 1 from cake_po.stock_movements sm
  where sm.po_id = p.id and sm.ingredient_id = i.id and sm.kind = 'pemakaian'));

create or replace view cake_po.v_po_cake_combos with (security_invoker = true) as
select o.po_id, g.name as glaze, t.name as topping, count(*)::int as cakes
from cake_po.orders o
join cake_po.order_cakes oc on oc.order_id = o.id
join cake_po.glazes g on g.id = oc.glaze_id
join cake_po.toppings t on t.id = oc.topping_id
where o.status <> 'dibatalkan'
group by o.po_id, g.name, t.name;

create or replace function cake_po.create_order(
  p_name text, p_wa text, p_zone_id uuid, p_address text, p_slot text,
  p_note text, p_items jsonb, p_proof_path text, p_po_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = cake_po, storage
as $$
declare
  v_po cake_po.po_sessions%rowtype;
  v_zone cake_po.zones%rowtype;
  v_existing cake_po.orders%rowtype;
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
  if exists (select 1 from jsonb_array_elements(p_items) e
    group by (e->>'menu_id')::uuid having count(*) > 1) then raise exception 'MENU_DUPLIKAT'; end if;
  select jsonb_agg((jsonb_build_object('menu_id', (e->>'menu_id')::uuid,
    'qty', (e->>'qty')::int) || case when e ? 'cakes' then jsonb_build_object('cakes',e->'cakes')
      else '{}'::jsonb end) order by (e->>'menu_id')::uuid)
    into v_items from jsonb_array_elements(p_items) e;
  v_request := jsonb_build_object('name', p_name, 'wa', v_wa, 'zone_id', p_zone_id,
    'address', p_address, 'slot', p_slot, 'note', p_note, 'items', v_items, 'expected_po_id', p_po_id);
  -- Serialize retries even before a PO exists. Hash collisions only serialize unrelated requests.
  perform pg_advisory_xact_lock(hashtextextended(p_proof_path, 9181));
  select * into v_existing from cake_po.orders where proof_path = p_proof_path;
  if found then
    if v_existing.request_payload <> v_request then raise exception 'BUKTI_SUDAH_DIPAKAI'; end if;
    return v_existing.receipt;
  end if;
  if not exists (select 1 from storage.objects where bucket_id = 'cake-po-payment-proofs' and name = p_proof_path)
    then raise exception 'BUKTI_WAJIB'; end if;
  select * into v_po from cake_po.po_sessions
    where is_active and (p_po_id is null or id = p_po_id) for update;
  if not found then
    if p_po_id is not null then raise exception 'PO_BERUBAH'; end if;
    raise exception 'PO_TIDAK_ADA';
  end if;
  if v_po.finalized_at is not null or now() < v_po.opens_at or now() >= v_po.closes_at
    then raise exception 'PO_TUTUP'; end if;
  -- Exactly one menu read: use the same prices/weights for totals AND persisted items.
  select jsonb_agg(jsonb_build_object('menu_id', m.id, 'qty', (g->>'qty')::int,
    'price', m.price, 'weight', m.quota_weight, 'cakes_per_unit', m.cakes_per_unit)) into v_snapshot
  from jsonb_array_elements(v_items) g join cake_po.menu_items m
    on m.id = (g->>'menu_id')::uuid and m.active;
  if v_snapshot is null or jsonb_array_length(v_snapshot) <> jsonb_array_length(v_items)
    then raise exception 'MENU_TIDAK_VALID'; end if;
  select sum((e->>'qty')::bigint * (e->>'weight')::int), sum((e->>'qty')::bigint * (e->>'price')::int)
    into v_units, v_subtotal from jsonb_array_elements(v_snapshot) e;
  if v_units > v_po.max_per_order or
    (select sum((e->>'qty')::int) from jsonb_array_elements(v_items) e) > 5
    then raise exception 'MAKS_PER_ORDER:%', least(v_po.max_per_order,5); end if;
  v_remaining := v_po.quota - cake_po.po_used(v_po.id);
  if v_units > v_remaining then raise exception 'KUOTA_KURANG:%', greatest(v_remaining, 0); end if;
  perform pg_advisory_xact_lock(70121);
  perform 1 from cake_po.ingredients order by id for update;
  -- Validasi cake: jumlah cake per item harus = qty x cakes_per_unit
  if exists (
    select 1 from jsonb_array_elements(v_items) e
    join jsonb_array_elements(v_snapshot) m on m->>'menu_id' = e->>'menu_id'
    where (case when jsonb_typeof(e->'cakes') = 'array' then jsonb_array_length(e->'cakes') else -1 end)
          <> (e->>'qty')::int * (m->>'cakes_per_unit')::int
  ) then raise exception 'CAKE_TIDAK_LENGKAP'; end if;
  if exists (select 1 from jsonb_array_elements(v_items) e,
    lateral jsonb_array_elements(e->'cakes') c where jsonb_typeof(c) <> 'object'
    or coalesce(c->>'glaze_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or coalesce(c->>'topping_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    then raise exception 'PILIHAN_TIDAK_VALID'; end if;

  -- Glaze dan topping wajib, aktif, dan valid untuk tiap cake
  if exists (
    select 1 from cake_po._parse_cakes(v_items) ck
    left join cake_po.glazes g on g.id = ck.glaze_id and g.active
    left join cake_po.toppings t on t.id = ck.topping_id and t.active
    where g.id is null or t.id is null
  ) then raise exception 'PILIHAN_TIDAK_VALID'; end if;

  -- An option without a positive, active-material recipe is not configured.
  if exists (select 1 from cake_po._parse_cakes(v_items) ck where
    not exists (select 1 from cake_po.glaze_recipes r where r.glaze_id=ck.glaze_id and r.qty_per_cake>0)
    or not exists (select 1 from cake_po.topping_recipes r where r.topping_id=ck.topping_id and r.qty_per_cake>0)
    or exists (select 1 from cake_po.glaze_recipes r join cake_po.ingredients i on i.id=r.ingredient_id
      where r.glaze_id=ck.glaze_id and r.qty_per_cake>0 and not i.active)
    or exists (select 1 from cake_po.topping_recipes r join cake_po.ingredients i on i.id=r.ingredient_id
      where r.topping_id=ck.topping_id and r.qty_per_cake>0 and not i.active))
    then raise exception 'PILIHAN_HABIS'; end if;

  -- Stok bahan untuk glaze/topping terpilih harus cukup (di atas kebutuhan pesanan yang sudah ada)
  if exists (
    with chosen as (
      select gr.ingredient_id from cake_po._parse_cakes(v_items) ck
        join cake_po.glaze_recipes gr on gr.glaze_id = ck.glaze_id
      union
      select tr.ingredient_id from cake_po._parse_cakes(v_items) ck
        join cake_po.topping_recipes tr on tr.topping_id = ck.topping_id
    ),
    new_need as (
      select x.ingredient_id, sum(x.q) as q from (
        select r.ingredient_id, (e->>'qty')::int * r.qty_per_unit as q
          from jsonb_array_elements(v_items) e
          join cake_po.recipes r on r.menu_id = (e->>'menu_id')::uuid
        union all
        select gr.ingredient_id, gr.qty_per_cake from cake_po._parse_cakes(v_items) ck
          join cake_po.glaze_recipes gr on gr.glaze_id = ck.glaze_id
        union all
        select tr.ingredient_id, tr.qty_per_cake from cake_po._parse_cakes(v_items) ck
          join cake_po.topping_recipes tr on tr.topping_id = ck.topping_id
      ) x group by x.ingredient_id
    )
    select 1 from chosen c
    left join new_need n on n.ingredient_id = c.ingredient_id
    left join lateral (
      select sum(e.need) as need from cake_po.po_sessions p
      cross join lateral cake_po._ingredient_need_po(p.id) e
      where p.finalized_at is null and e.ingredient_id = c.ingredient_id
    ) ex on true
    where coalesce((select sum(s.qty) from cake_po.stock_movements s where s.ingredient_id = c.ingredient_id), 0)
          < coalesce(n.q, 0) + coalesce(ex.need, 0)
  ) then raise exception 'PILIHAN_HABIS'; end if;

  select * into v_zone from cake_po.zones where id = p_zone_id and active;
  if not found then raise exception 'ZONA_TIDAK_VALID'; end if;
  if p_slot is null or not (p_slot = any(v_po.slots)) then raise exception 'JAM_TIDAK_VALID'; end if;
  if v_subtotal + v_zone.fee > 2147483647 then raise exception 'TOTAL_TIDAK_VALID'; end if;
  if (select count(*) from cake_po.orders where po_id = v_po.id and wa = v_wa and status <> 'dibatalkan') >= 2
    then raise exception 'BATAS_WA'; end if;
  loop
    v_code := cake_po.gen_order_code();
    exit when not exists (select 1 from cake_po.orders where code = v_code);
  end loop;
  v_receipt := jsonb_build_object('code', v_code, 'status', 'baru', 'subtotal', v_subtotal,
    'shipping_fee', v_zone.fee, 'total', v_subtotal + v_zone.fee);
  insert into cake_po.orders (code, po_id, customer_name, wa, zone_id, zone_name, address,
    delivery_slot, note, subtotal, shipping_fee, total, proof_path, request_payload, receipt)
  values (v_code, v_po.id, p_name, v_wa, v_zone.id, v_zone.name, p_address, p_slot, p_note,
    v_subtotal, v_zone.fee, v_subtotal + v_zone.fee, p_proof_path, v_request, v_receipt)
  returning id into v_order_id;
  insert into cake_po.order_items(order_id, menu_id, qty, unit_price, quota_weight)
  select v_order_id, (e->>'menu_id')::uuid, (e->>'qty')::int, (e->>'price')::int, (e->>'weight')::int
    from jsonb_array_elements(v_snapshot) e;
  insert into cake_po.order_cakes(order_id,order_item_id,cake_no,glaze_id,topping_id)
  select v_order_id, oi.id, ck.cake_no, ck.glaze_id, ck.topping_id
  from cake_po._parse_cakes(v_items) ck join cake_po.order_items oi
    on oi.order_id=v_order_id and oi.menu_id=ck.menu_id;
  return v_receipt;
end $$;

create or replace function cake_po.finalize_po(p_po uuid)
returns integer
language plpgsql security definer set search_path = cake_po
as $$
declare v_po cake_po.po_sessions%rowtype; v_n int;
begin
  perform cake_po.assert_admin();
  select * into v_po from cake_po.po_sessions where id = p_po for update;
  if not found then raise exception 'PO_TIDAK_ADA'; end if;
  if v_po.finalized_at is not null then raise exception 'SUDAH_FINAL'; end if;

  perform 1 from cake_po.orders where po_id = p_po order by id for update;
  perform pg_advisory_xact_lock(70121);
  perform 1 from cake_po.ingredients order by id for update;
  insert into cake_po.stock_movements (ingredient_id, qty, kind, po_id, note)
  select n.ingredient_id, -n.need, 'pemakaian', p_po, 'Finalisasi ' || v_po.name
  from cake_po._ingredient_need_po(p_po) n where n.need > 0;
  get diagnostics v_n = row_count;

  update cake_po.po_sessions
     set finalized_at = now(), is_active = false
   where id = p_po;
  return v_n;
end $$;

-- Atomic option editor. Archive options rather than deleting historical choices.
-- p_recipes: [{ingredient_id,qty_per_cake}]; [] intentionally leaves unavailable.
create or replace function cake_po.save_cake_option(
  p_kind text,p_id uuid,p_slug text,p_name text,p_active boolean,p_sort integer,p_recipes jsonb
) returns uuid language plpgsql security definer set search_path = cake_po as $$
declare v_id uuid; v_table text; v_recipes text; v_key text; r jsonb;
begin
  perform cake_po.assert_admin();
  if p_kind is null or p_kind not in ('glaze','topping') then raise exception 'PILIHAN_TIDAK_VALID'; end if;
  if coalesce(p_slug,'') !~ '^[a-z0-9][a-z0-9_-]{0,79}$'
    or char_length(btrim(coalesce(p_name,''))) not between 1 and 80
    or p_active is null or p_sort is null then raise exception 'PILIHAN_TIDAK_VALID'; end if;
  if p_recipes is null or jsonb_typeof(p_recipes)<>'array' then raise exception 'RESEP_TIDAK_VALID'; end if;
  if exists(select 1 from jsonb_array_elements(p_recipes) e where jsonb_typeof(e)<>'object'
    or coalesce(e->>'ingredient_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or jsonb_typeof(e->'qty_per_cake') is distinct from 'number') then raise exception 'RESEP_TIDAK_VALID'; end if;
  if exists(select 1 from jsonb_array_elements(p_recipes) e where (e->>'qty_per_cake')::numeric<=0)
    then raise exception 'RESEP_TIDAK_VALID'; end if;
  if exists(select 1 from jsonb_array_elements(p_recipes) e group by (e->>'ingredient_id')::uuid having count(*)>1)
    then raise exception 'BAHAN_DUPLIKAT'; end if;
  perform pg_advisory_xact_lock(70121);
  perform 1 from cake_po.ingredients order by id for update;
  if exists(select 1 from jsonb_array_elements(p_recipes) e left join cake_po.ingredients i
    on i.id=(e->>'ingredient_id')::uuid where i.id is null or not i.active)
    then raise exception 'BAHAN_TIDAK_ADA'; end if;
  v_table := case p_kind when 'glaze' then 'glazes' else 'toppings' end;
  v_recipes := case p_kind when 'glaze' then 'glaze_recipes' else 'topping_recipes' end;
  v_key := case p_kind when 'glaze' then 'glaze_id' else 'topping_id' end;
  if p_id is null then
    execute format('insert into cake_po.%I(slug,name,active,sort) values($1,$2,$3,$4) returning id',v_table)
      into v_id using p_slug,btrim(p_name),p_active,p_sort;
  else
    execute format('update cake_po.%I set slug=$1,name=$2,active=$3,sort=$4 where id=$5 returning id',v_table)
      into v_id using p_slug,btrim(p_name),p_active,p_sort,p_id;
    if v_id is null then raise exception 'PILIHAN_TIDAK_VALID'; end if;
  end if;
  execute format('delete from cake_po.%I where %I=$1',v_recipes,v_key) using v_id;
  for r in select * from jsonb_array_elements(p_recipes) loop
    execute format('insert into cake_po.%I(%I,ingredient_id,qty_per_cake) values($1,$2,$3)',v_recipes,v_key)
      using v_id,(r->>'ingredient_id')::uuid,(r->>'qty_per_cake')::numeric;
  end loop;
  return v_id;
end $$;

insert into cake_po.glazes (slug, name, sort) values
  ('dark', 'Dark Coklat', 1),
  ('tiramisu', 'Tiramisu', 2)
on conflict (slug) do nothing;

insert into cake_po.toppings (slug, name, sort) values
  ('almond', 'Almond', 1),
  ('scrumble_redvelvet', 'Scrumble Red Velvet', 2),
  ('scrumble_greentea', 'Scrumble Greentea', 3),
  ('oreo', 'Oreo', 4),
  ('keju', 'Keju', 5)
on conflict (slug) do nothing;

alter table cake_po.glazes          enable row level security;
alter table cake_po.toppings        enable row level security;
alter table cake_po.glaze_recipes   enable row level security;
alter table cake_po.topping_recipes enable row level security;
alter table cake_po.order_cakes     enable row level security;

do $$
declare t text;
begin
  foreach t in array array['glazes','toppings','glaze_recipes','topping_recipes','order_cakes']
  loop
    execute format('drop policy if exists admin_all on cake_po.%I', t);
    execute format('create policy admin_all on cake_po.%I for all to authenticated
                    using (cake_po.is_admin()) with check (cake_po.is_admin())', t);
  end loop;
end $$;

drop policy if exists public_read_glazes on cake_po.glazes;
create policy public_read_glazes on cake_po.glazes for select to anon, authenticated using (active);
drop policy if exists public_read_toppings on cake_po.toppings;
create policy public_read_toppings on cake_po.toppings for select to anon, authenticated using (active);

revoke all on cake_po.glazes,cake_po.toppings,cake_po.glaze_recipes,cake_po.topping_recipes,cake_po.order_cakes from public,anon,authenticated;
grant select on cake_po.glazes,cake_po.toppings to anon;
grant select,insert,update,delete on cake_po.glazes,cake_po.toppings,cake_po.glaze_recipes,cake_po.topping_recipes to authenticated;
-- Cake choices are written only by create_order, preserving finalized order history.
grant select on cake_po.order_cakes to authenticated;
revoke all on cake_po.public_option_availability,cake_po.v_po_cake_combos from public,anon,authenticated;
grant select on cake_po.public_option_availability to anon,authenticated;
grant select on cake_po.v_po_cake_combos,cake_po.v_ingredient_status to authenticated;
revoke all on function cake_po._parse_cakes(jsonb),cake_po._ingredient_need_po(uuid),cake_po.ingredient_need_po(uuid),
  cake_po.get_public_option_availability(),cake_po.save_cake_option(text,uuid,text,text,boolean,integer,jsonb) from public,anon,authenticated;
grant execute on function cake_po.ingredient_need_po(uuid),cake_po.save_cake_option(text,uuid,text,text,boolean,integer,jsonb) to authenticated;
grant execute on function cake_po.get_public_option_availability() to anon,authenticated;
revoke all on function cake_po.create_order(text,text,uuid,text,text,text,jsonb,text,uuid) from public,anon,authenticated;
grant execute on function cake_po.create_order(text,text,uuid,text,text,text,jsonb,text,uuid) to anon,authenticated;
revoke all on function cake_po.finalize_po(uuid) from public,anon,authenticated;
grant execute on function cake_po.finalize_po(uuid) to authenticated;

-- Ready-made glaze and topping supplies. Apply AFTER rakit-cake.sql.
-- Adds no options, ingredients, recipes or stock until an admin configures them.
-- Existing order/availability/finalization functions remain unchanged.
-- Inventory recipes are internal one-material mappings; quantities stay dynamic
-- until the existing finalization ledger snapshot, as in the Rakit installer.
create table if not exists cake_po.ready_cake_supplies (
  kind text not null check (kind in ('glaze','topping')),
  option_id uuid not null,
  ingredient_id uuid not null unique references cake_po.ingredients(id),
  glaze_id uuid generated always as (case when kind='glaze' then option_id end) stored
    references cake_po.glazes(id),
  topping_id uuid generated always as (case when kind='topping' then option_id end) stored
    references cake_po.toppings(id),
  primary key(kind,option_id)
);
alter table cake_po.ready_cake_supplies enable row level security;
revoke all on cake_po.ready_cake_supplies from public,anon,authenticated;
grant select on cake_po.ready_cake_supplies to authenticated;
drop policy if exists ready_supplies_admin_read on cake_po.ready_cake_supplies;
create policy ready_supplies_admin_read on cake_po.ready_cake_supplies for select to authenticated
  using ((select cake_po.is_admin()));

create or replace function cake_po.admin_ready_cake_supplies()
returns table(kind text,option_id uuid,ingredient_id uuid,unit text,stock numeric,qty_per_cake numeric)
language plpgsql stable security definer set search_path = cake_po as $$
begin
  perform cake_po.assert_admin();
  return query
    select m.kind,m.option_id,m.ingredient_id,i.unit,
      coalesce((select sum(s.qty) from cake_po.stock_movements s where s.ingredient_id=i.id),0),r.qty_per_cake
    from cake_po.ready_cake_supplies m join cake_po.ingredients i on i.id=m.ingredient_id
    join lateral (
      select gr.ingredient_id,gr.qty_per_cake from cake_po.glaze_recipes gr
        where m.kind='glaze' and gr.glaze_id=m.option_id
      union all
      select tr.ingredient_id,tr.qty_per_cake from cake_po.topping_recipes tr
        where m.kind='topping' and tr.topping_id=m.option_id
    ) r on r.ingredient_id=m.ingredient_id and r.qty_per_cake>0
    where (case when m.kind='glaze' then
      (select count(*) from cake_po.glaze_recipes gr where gr.glaze_id=m.option_id)
      else (select count(*) from cake_po.topping_recipes tr where tr.topping_id=m.option_id) end)=1
    order by m.kind,m.option_id;
end $$;

-- Units are inventory base units. No automatic conversion of an existing ledger.
-- Per-cake quantity is finite, positive and at most 1,000,000 base units.
-- New setup requires an explicit stock (zero is valid and creates no movement).
-- Existing p_stock=NULL, or p_stock=p_expected_stock, means stock was not edited:
-- ignore a stale expected value and preserve the actual ledger after finalization.
-- A changed stock requires its expected value to equal the locked current balance.
create or replace function cake_po.save_ready_cake_option(
  p_kind text,p_id uuid,p_slug text,p_name text,p_active boolean,p_sort integer,
  p_unit text,p_qty_per_cake numeric,p_stock numeric,p_expected_stock numeric
) returns uuid language plpgsql security definer set search_path = cake_po as $$
declare
  v_id uuid; v_ingredient uuid; v_unit text; v_current numeric; v_new boolean;
  v_exists boolean; v_count bigint; v_matches bigint; v_table text; v_recipes text; v_key text;
begin
  perform cake_po.assert_admin();
  if p_kind is null or p_kind not in ('glaze','topping') then raise exception 'PILIHAN_TIDAK_VALID'; end if;
  if coalesce(p_slug,'') !~ '^[a-z0-9][a-z0-9_-]{0,79}$'
    or char_length(btrim(coalesce(p_name,''))) not between 1 and 80
    or p_active is null or p_sort is null then raise exception 'PILIHAN_TIDAK_VALID'; end if;
  p_unit := lower(btrim(coalesce(p_unit,'')));
  if p_unit not in ('g','ml','pcs','keping') then raise exception 'SATUAN_TIDAK_VALID'; end if;
  if p_qty_per_cake is null or p_qty_per_cake::text in ('NaN','Infinity','-Infinity')
    or p_qty_per_cake<=0 or p_qty_per_cake>1000000 then raise exception 'QTY_TIDAK_VALID'; end if;
  if p_stock is not null and (p_stock::text in ('NaN','Infinity','-Infinity') or p_stock<0 or p_stock>1000000000)
    then raise exception 'STOK_TIDAK_VALID'; end if;
  perform pg_advisory_xact_lock(70121);
  perform 1 from cake_po.ingredients order by id for update;
  v_table := case p_kind when 'glaze' then 'glazes' else 'toppings' end;
  v_recipes := case p_kind when 'glaze' then 'glaze_recipes' else 'topping_recipes' end;
  v_key := case p_kind when 'glaze' then 'glaze_id' else 'topping_id' end;
  v_id := p_id;
  if v_id is not null then
    execute format('select exists(select 1 from cake_po.%I where id=$1)',v_table) into v_exists using v_id;
    if not v_exists then raise exception 'PILIHAN_TIDAK_VALID'; end if;
    select m.ingredient_id into v_ingredient from cake_po.ready_cake_supplies m
      where m.kind=p_kind and m.option_id=v_id;
    execute format('select count(*),count(*) filter(where ingredient_id=$2) from cake_po.%I where %I=$1',v_recipes,v_key)
      into v_count,v_matches using v_id,v_ingredient;
    if (v_ingredient is null and v_count>0) or
      (v_ingredient is not null and (v_count<>1 or v_matches<>1))
      then raise exception 'PILIHAN_PERLU_KONVERSI'; end if;
  end if;
  v_new := v_ingredient is null;
  if v_new then
    if p_stock is null then raise exception 'STOK_WAJIB'; end if;
    -- Create metadata only; no legacy recipe is ever cleared by this branch.
    if v_id is null then
      v_id := cake_po.save_cake_option(p_kind,null,p_slug,p_name,p_active,p_sort,'[]'::jsonb);
    end if;
    v_ingredient := gen_random_uuid();
    insert into cake_po.ingredients(id,name,unit,pack_size,active)
      values(v_ingredient,(case p_kind when 'glaze' then 'Glaze' else 'Topping' end)||
        ' siap pakai: '||btrim(p_name)||' ['||p_slug||']',p_unit,1,true);
    insert into cake_po.ready_cake_supplies(kind,option_id,ingredient_id) values(p_kind,v_id,v_ingredient);
    v_current := 0;
  else
    -- A mapped ingredient must remain dedicated to this exact option.
    if exists(select 1 from cake_po.recipes r where r.ingredient_id=v_ingredient)
      or exists(select 1 from cake_po.glaze_recipes r where r.ingredient_id=v_ingredient
        and (p_kind<>'glaze' or r.glaze_id<>v_id))
      or exists(select 1 from cake_po.topping_recipes r where r.ingredient_id=v_ingredient
        and (p_kind<>'topping' or r.topping_id<>v_id))
      then raise exception 'PILIHAN_PERLU_KONVERSI'; end if;
    select i.unit into v_unit from cake_po.ingredients i where i.id=v_ingredient;
    if p_unit<>v_unit and exists(select 1 from cake_po.stock_movements s where s.ingredient_id=v_ingredient)
      then raise exception 'SATUAN_TIDAK_BISA_DIUBAH'; end if;
    select coalesce(sum(s.qty),0) into v_current from cake_po.stock_movements s where s.ingredient_id=v_ingredient;
    update cake_po.ingredients set unit=p_unit,active=true,
      name=(case p_kind when 'glaze' then 'Glaze' else 'Topping' end)||
        ' siap pakai: '||btrim(p_name)||' ['||p_slug||']' where id=v_ingredient;
    if p_stock is not null and p_stock is distinct from p_expected_stock then
      if p_expected_stock is null or p_expected_stock::text in ('NaN','Infinity','-Infinity')
        or p_expected_stock<0 or p_expected_stock<>v_current then raise exception 'STOK_BERUBAH'; end if;
    end if;
  end if;
  -- Reentrant global/ingredient locks in the existing helper use the same order.
  perform cake_po.save_cake_option(p_kind,v_id,p_slug,p_name,p_active,p_sort,
    jsonb_build_array(jsonb_build_object('ingredient_id',v_ingredient,'qty_per_cake',p_qty_per_cake)));
  if p_stock is not null and (v_new or p_stock is distinct from p_expected_stock) and p_stock<>v_current then
    insert into cake_po.stock_movements(ingredient_id,qty,kind,note)
      values(v_ingredient,p_stock-v_current,'koreksi','Stok pilihan siap pakai: '||btrim(p_name));
  end if;
  return v_id;
end $$;

revoke all on function cake_po.admin_ready_cake_supplies(),
  cake_po.save_ready_cake_option(text,uuid,text,text,boolean,integer,text,numeric,numeric,numeric)
  from public,anon,authenticated;
grant execute on function cake_po.admin_ready_cake_supplies(),
  cake_po.save_ready_cake_option(text,uuid,text,text,boolean,integer,text,numeric,numeric,numeric)
  to authenticated;
