-- Rakit Cake v2.3 additive upgrade; apply AFTER schema + review/status installers.
-- No production ingredients, recipe quantities or stock are invented here.
-- Recipes remain dynamic until finalize_po; finalization snapshots the stock ledger.
-- Existing orders keep their original request_payload and receipt unchanged.
-- Stock guards cover option materials, including any menu recipe sharing those materials.
-- Base-menu-only shopping shortages retain the original workflow.

alter table public.menu_items
  add column if not exists cakes_per_unit integer not null default 1 check (cakes_per_unit in (1,2));
alter table public.menu_items drop constraint if exists menu_items_cakes_per_unit_check;
alter table public.menu_items add constraint menu_items_cakes_per_unit_check check (cakes_per_unit in (1,2));
update public.menu_items set cakes_per_unit = 2 where slug = 'couple';

create table if not exists public.glazes (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  active boolean not null default true,
  sort integer not null default 0
);

create table if not exists public.toppings (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  active boolean not null default true,
  sort integer not null default 0
);

create table if not exists public.glaze_recipes (
  glaze_id uuid not null references public.glazes(id) on delete cascade,
  ingredient_id uuid not null references public.ingredients(id),
  qty_per_cake numeric not null check (qty_per_cake >= 0),
  primary key (glaze_id, ingredient_id)
);

create table if not exists public.topping_recipes (
  topping_id uuid not null references public.toppings(id) on delete cascade,
  ingredient_id uuid not null references public.ingredients(id),
  qty_per_cake numeric not null check (qty_per_cake >= 0),
  primary key (topping_id, ingredient_id)
);

create table if not exists public.order_cakes (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  order_item_id uuid not null references public.order_items(id) on delete cascade,
  cake_no integer not null check (cake_no >= 1),
  glaze_id uuid not null references public.glazes(id),
  topping_id uuid not null references public.toppings(id),
  unique (order_item_id, cake_no)
);
create index if not exists order_cakes_order on public.order_cakes (order_id);

create or replace function public._parse_cakes(p_items jsonb)
returns table (menu_id uuid, cake_no integer, glaze_id uuid, topping_id uuid)
language sql immutable set search_path = public
as $$
  select (e->>'menu_id')::uuid, c.ord::int, (c.val->>'glaze_id')::uuid, (c.val->>'topping_id')::uuid
  from jsonb_array_elements(p_items) e
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(e->'cakes') = 'array' then e->'cakes' else '[]'::jsonb end
  ) with ordinality as c(val, ord)
$$;

create or replace function public._ingredient_need_po(p_po uuid)
returns table (ingredient_id uuid, need numeric)
language sql stable security invoker set search_path = public
as $$
  select t.ingredient_id, sum(t.q) as need
  from (
    select r.ingredient_id, oi.qty * r.qty_per_unit as q
    from public.orders o
    join public.order_items oi on oi.order_id = o.id
    join public.recipes r on r.menu_id = oi.menu_id
    where o.po_id = p_po and o.status <> 'dibatalkan'
    union all
    select gr.ingredient_id, gr.qty_per_cake
    from public.orders o
    join public.order_cakes oc on oc.order_id = o.id
    join public.glaze_recipes gr on gr.glaze_id = oc.glaze_id
    where o.po_id = p_po and o.status <> 'dibatalkan'
    union all
    select tr.ingredient_id, tr.qty_per_cake
    from public.orders o
    join public.order_cakes oc on oc.order_id = o.id
    join public.topping_recipes tr on tr.topping_id = oc.topping_id
    where o.po_id = p_po and o.status <> 'dibatalkan'
  ) t
  group by t.ingredient_id
$$;

create or replace function public.ingredient_need_po(p_po uuid)
returns table(ingredient_id uuid, need numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.assert_admin();
  return query select * from public._ingredient_need_po(p_po);
end $$;

-- Deliberate definer boundary: expose option metadata and availability, never recipes,
-- ingredient identities, customer rows or stock quantities.
create or replace function public.get_public_option_availability()
returns table(kind text,id uuid,slug text,name text,sort integer,remaining_cakes numeric,available boolean)
language sql stable security definer set search_path = public as $$
  with st as (select ingredient_id,sum(qty) as stock from public.stock_movements group by 1),
  nd as (select n.ingredient_id,sum(n.need) as need from public.po_sessions p
    cross join lateral public._ingredient_need_po(p.id) n where p.finalized_at is null group by 1),
  opts as (
    select 'glaze'::text as kind,id,slug,name,sort from public.glazes where active
    union all select 'topping',id,slug,name,sort from public.toppings where active),
  rs as (
    select 'glaze'::text as kind,glaze_id as id,ingredient_id,qty_per_cake from public.glaze_recipes
    union all select 'topping',topping_id,ingredient_id,qty_per_cake from public.topping_recipes),
  amounts as (
    select o.*, greatest(coalesce((select min(case when i.active then
      floor((coalesce(st.stock,0)-coalesce(nd.need,0))/r.qty_per_cake) else 0 end)
      from rs r join public.ingredients i on i.id=r.ingredient_id
      left join st on st.ingredient_id=r.ingredient_id left join nd on nd.ingredient_id=r.ingredient_id
      where r.kind=o.kind and r.id=o.id and r.qty_per_cake>0),0),0) as remaining
    from opts o)
  select kind,id,slug,name,sort,remaining,remaining>=1 from amounts;
$$;
create or replace view public.public_option_availability with (security_invoker = true) as
select * from public.get_public_option_availability();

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
  select e.need from public.ingredient_need_po(p.id) e where e.ingredient_id = i.id
) n on true
left join lateral (
  select sum(qty) as stock from public.stock_movements where ingredient_id = i.id
) s on true
where i.active or (p.finalized_at is null and coalesce(n.need, 0) > 0)
  or (p.finalized_at is not null and exists (select 1 from public.stock_movements sm
  where sm.po_id = p.id and sm.ingredient_id = i.id and sm.kind = 'pemakaian'));

create or replace view public.v_po_cake_combos with (security_invoker = true) as
select o.po_id, g.name as glaze, t.name as topping, count(*)::int as cakes
from public.orders o
join public.order_cakes oc on oc.order_id = o.id
join public.glazes g on g.id = oc.glaze_id
join public.toppings t on t.id = oc.topping_id
where o.status <> 'dibatalkan'
group by o.po_id, g.name, t.name;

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
    'price', m.price, 'weight', m.quota_weight, 'cakes_per_unit', m.cakes_per_unit)) into v_snapshot
  from jsonb_array_elements(v_items) g join public.menu_items m
    on m.id = (g->>'menu_id')::uuid and m.active;
  if v_snapshot is null or jsonb_array_length(v_snapshot) <> jsonb_array_length(v_items)
    then raise exception 'MENU_TIDAK_VALID'; end if;
  select sum((e->>'qty')::bigint * (e->>'weight')::int), sum((e->>'qty')::bigint * (e->>'price')::int)
    into v_units, v_subtotal from jsonb_array_elements(v_snapshot) e;
  if v_units > v_po.max_per_order or
    (select sum((e->>'qty')::int) from jsonb_array_elements(v_items) e) > 5
    then raise exception 'MAKS_PER_ORDER:%', least(v_po.max_per_order,5); end if;
  v_remaining := v_po.quota - public.po_used(v_po.id);
  if v_units > v_remaining then raise exception 'KUOTA_KURANG:%', greatest(v_remaining, 0); end if;
  perform pg_advisory_xact_lock(70121);
  perform 1 from public.ingredients order by id for update;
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
    select 1 from public._parse_cakes(v_items) ck
    left join public.glazes g on g.id = ck.glaze_id and g.active
    left join public.toppings t on t.id = ck.topping_id and t.active
    where g.id is null or t.id is null
  ) then raise exception 'PILIHAN_TIDAK_VALID'; end if;

  -- An option without a positive, active-material recipe is not configured.
  if exists (select 1 from public._parse_cakes(v_items) ck where
    not exists (select 1 from public.glaze_recipes r where r.glaze_id=ck.glaze_id and r.qty_per_cake>0)
    or not exists (select 1 from public.topping_recipes r where r.topping_id=ck.topping_id and r.qty_per_cake>0)
    or exists (select 1 from public.glaze_recipes r join public.ingredients i on i.id=r.ingredient_id
      where r.glaze_id=ck.glaze_id and r.qty_per_cake>0 and not i.active)
    or exists (select 1 from public.topping_recipes r join public.ingredients i on i.id=r.ingredient_id
      where r.topping_id=ck.topping_id and r.qty_per_cake>0 and not i.active))
    then raise exception 'PILIHAN_HABIS'; end if;

  -- Stok bahan untuk glaze/topping terpilih harus cukup (di atas kebutuhan pesanan yang sudah ada)
  if exists (
    with chosen as (
      select gr.ingredient_id from public._parse_cakes(v_items) ck
        join public.glaze_recipes gr on gr.glaze_id = ck.glaze_id
      union
      select tr.ingredient_id from public._parse_cakes(v_items) ck
        join public.topping_recipes tr on tr.topping_id = ck.topping_id
    ),
    new_need as (
      select x.ingredient_id, sum(x.q) as q from (
        select r.ingredient_id, (e->>'qty')::int * r.qty_per_unit as q
          from jsonb_array_elements(v_items) e
          join public.recipes r on r.menu_id = (e->>'menu_id')::uuid
        union all
        select gr.ingredient_id, gr.qty_per_cake from public._parse_cakes(v_items) ck
          join public.glaze_recipes gr on gr.glaze_id = ck.glaze_id
        union all
        select tr.ingredient_id, tr.qty_per_cake from public._parse_cakes(v_items) ck
          join public.topping_recipes tr on tr.topping_id = ck.topping_id
      ) x group by x.ingredient_id
    )
    select 1 from chosen c
    left join new_need n on n.ingredient_id = c.ingredient_id
    left join lateral (
      select sum(e.need) as need from public.po_sessions p
      cross join lateral public._ingredient_need_po(p.id) e
      where p.finalized_at is null and e.ingredient_id = c.ingredient_id
    ) ex on true
    where coalesce((select sum(s.qty) from public.stock_movements s where s.ingredient_id = c.ingredient_id), 0)
          < coalesce(n.q, 0) + coalesce(ex.need, 0)
  ) then raise exception 'PILIHAN_HABIS'; end if;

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
  insert into public.order_cakes(order_id,order_item_id,cake_no,glaze_id,topping_id)
  select v_order_id, oi.id, ck.cake_no, ck.glaze_id, ck.topping_id
  from public._parse_cakes(v_items) ck join public.order_items oi
    on oi.order_id=v_order_id and oi.menu_id=ck.menu_id;
  return v_receipt;
end $$;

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
  select n.ingredient_id, -n.need, 'pemakaian', p_po, 'Finalisasi ' || v_po.name
  from public._ingredient_need_po(p_po) n where n.need > 0;
  get diagnostics v_n = row_count;

  update public.po_sessions
     set finalized_at = now(), is_active = false
   where id = p_po;
  return v_n;
end $$;

-- Atomic option editor. Archive options rather than deleting historical choices.
-- p_recipes: [{ingredient_id,qty_per_cake}]; [] intentionally leaves unavailable.
create or replace function public.save_cake_option(
  p_kind text,p_id uuid,p_slug text,p_name text,p_active boolean,p_sort integer,p_recipes jsonb
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_table text; v_recipes text; v_key text; r jsonb;
begin
  perform public.assert_admin();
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
  perform 1 from public.ingredients order by id for update;
  if exists(select 1 from jsonb_array_elements(p_recipes) e left join public.ingredients i
    on i.id=(e->>'ingredient_id')::uuid where i.id is null or not i.active)
    then raise exception 'BAHAN_TIDAK_ADA'; end if;
  v_table := case p_kind when 'glaze' then 'glazes' else 'toppings' end;
  v_recipes := case p_kind when 'glaze' then 'glaze_recipes' else 'topping_recipes' end;
  v_key := case p_kind when 'glaze' then 'glaze_id' else 'topping_id' end;
  if p_id is null then
    execute format('insert into public.%I(slug,name,active,sort) values($1,$2,$3,$4) returning id',v_table)
      into v_id using p_slug,btrim(p_name),p_active,p_sort;
  else
    execute format('update public.%I set slug=$1,name=$2,active=$3,sort=$4 where id=$5 returning id',v_table)
      into v_id using p_slug,btrim(p_name),p_active,p_sort,p_id;
    if v_id is null then raise exception 'PILIHAN_TIDAK_VALID'; end if;
  end if;
  execute format('delete from public.%I where %I=$1',v_recipes,v_key) using v_id;
  for r in select * from jsonb_array_elements(p_recipes) loop
    execute format('insert into public.%I(%I,ingredient_id,qty_per_cake) values($1,$2,$3)',v_recipes,v_key)
      using v_id,(r->>'ingredient_id')::uuid,(r->>'qty_per_cake')::numeric;
  end loop;
  return v_id;
end $$;

insert into public.glazes (slug, name, sort) values
  ('dark', 'Dark Coklat', 1),
  ('tiramisu', 'Tiramisu', 2)
on conflict (slug) do nothing;

insert into public.toppings (slug, name, sort) values
  ('almond', 'Almond', 1),
  ('scrumble_redvelvet', 'Scrumble Red Velvet', 2),
  ('scrumble_greentea', 'Scrumble Greentea', 3),
  ('oreo', 'Oreo', 4),
  ('keju', 'Keju', 5)
on conflict (slug) do nothing;

alter table public.glazes          enable row level security;
alter table public.toppings        enable row level security;
alter table public.glaze_recipes   enable row level security;
alter table public.topping_recipes enable row level security;
alter table public.order_cakes     enable row level security;

do $$
declare t text;
begin
  foreach t in array array['glazes','toppings','glaze_recipes','topping_recipes','order_cakes']
  loop
    execute format('drop policy if exists admin_all on public.%I', t);
    execute format('create policy admin_all on public.%I for all to authenticated
                    using (public.is_admin()) with check (public.is_admin())', t);
  end loop;
end $$;

drop policy if exists public_read_glazes on public.glazes;
create policy public_read_glazes on public.glazes for select to anon, authenticated using (active);
drop policy if exists public_read_toppings on public.toppings;
create policy public_read_toppings on public.toppings for select to anon, authenticated using (active);

revoke all on public.glazes,public.toppings,public.glaze_recipes,public.topping_recipes,public.order_cakes from public,anon,authenticated;
grant select on public.glazes,public.toppings to anon;
grant select,insert,update,delete on public.glazes,public.toppings,public.glaze_recipes,public.topping_recipes to authenticated;
-- Cake choices are written only by create_order, preserving finalized order history.
grant select on public.order_cakes to authenticated;
revoke all on public.public_option_availability,public.v_po_cake_combos from public,anon,authenticated;
grant select on public.public_option_availability to anon,authenticated;
grant select on public.v_po_cake_combos,public.v_ingredient_status to authenticated;
revoke all on function public._parse_cakes(jsonb),public._ingredient_need_po(uuid),public.ingredient_need_po(uuid),
  public.get_public_option_availability(),public.save_cake_option(text,uuid,text,text,boolean,integer,jsonb) from public,anon,authenticated;
grant execute on function public.ingredient_need_po(uuid),public.save_cake_option(text,uuid,text,text,boolean,integer,jsonb) to authenticated;
grant execute on function public.get_public_option_availability() to anon,authenticated;
revoke all on function public.create_order(text,text,uuid,text,text,text,jsonb,text,uuid) from public,anon,authenticated;
grant execute on function public.create_order(text,text,uuid,text,text,text,jsonb,text,uuid) to anon,authenticated;
revoke all on function public.finalize_po(uuid) from public,anon,authenticated;
grant execute on function public.finalize_po(uuid) to authenticated;
