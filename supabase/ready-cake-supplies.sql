-- Ready-made glaze and topping supplies. Apply AFTER rakit-cake.sql.
-- Adds no options, ingredients, recipes or stock until an admin configures them.
-- Existing order/availability/finalization functions remain unchanged.
-- Inventory recipes are internal one-material mappings; quantities stay dynamic
-- until the existing finalization ledger snapshot, as in the Rakit installer.
create table if not exists public.ready_cake_supplies (
  kind text not null check (kind in ('glaze','topping')),
  option_id uuid not null,
  ingredient_id uuid not null unique references public.ingredients(id),
  glaze_id uuid generated always as (case when kind='glaze' then option_id end) stored
    references public.glazes(id),
  topping_id uuid generated always as (case when kind='topping' then option_id end) stored
    references public.toppings(id),
  primary key(kind,option_id)
);
alter table public.ready_cake_supplies enable row level security;
revoke all on public.ready_cake_supplies from public,anon,authenticated;
grant select on public.ready_cake_supplies to authenticated;
drop policy if exists ready_supplies_admin_read on public.ready_cake_supplies;
create policy ready_supplies_admin_read on public.ready_cake_supplies for select to authenticated
  using ((select public.is_admin()));

create or replace function public.admin_ready_cake_supplies()
returns table(kind text,option_id uuid,ingredient_id uuid,unit text,stock numeric,qty_per_cake numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.assert_admin();
  return query
    select m.kind,m.option_id,m.ingredient_id,i.unit,
      coalesce((select sum(s.qty) from public.stock_movements s where s.ingredient_id=i.id),0),r.qty_per_cake
    from public.ready_cake_supplies m join public.ingredients i on i.id=m.ingredient_id
    join lateral (
      select gr.ingredient_id,gr.qty_per_cake from public.glaze_recipes gr
        where m.kind='glaze' and gr.glaze_id=m.option_id
      union all
      select tr.ingredient_id,tr.qty_per_cake from public.topping_recipes tr
        where m.kind='topping' and tr.topping_id=m.option_id
    ) r on r.ingredient_id=m.ingredient_id and r.qty_per_cake>0
    where (case when m.kind='glaze' then
      (select count(*) from public.glaze_recipes gr where gr.glaze_id=m.option_id)
      else (select count(*) from public.topping_recipes tr where tr.topping_id=m.option_id) end)=1
    order by m.kind,m.option_id;
end $$;

-- Units are inventory base units. No automatic conversion of an existing ledger.
-- Per-cake quantity is finite, positive and at most 1,000,000 base units.
-- New setup requires an explicit stock (zero is valid and creates no movement).
-- Existing p_stock=NULL, or p_stock=p_expected_stock, means stock was not edited:
-- ignore a stale expected value and preserve the actual ledger after finalization.
-- A changed stock requires its expected value to equal the locked current balance.
create or replace function public.save_ready_cake_option(
  p_kind text,p_id uuid,p_slug text,p_name text,p_active boolean,p_sort integer,
  p_unit text,p_qty_per_cake numeric,p_stock numeric,p_expected_stock numeric
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid; v_ingredient uuid; v_unit text; v_current numeric; v_new boolean;
  v_exists boolean; v_count bigint; v_matches bigint; v_table text; v_recipes text; v_key text;
begin
  perform public.assert_admin();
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
  perform 1 from public.ingredients order by id for update;
  v_table := case p_kind when 'glaze' then 'glazes' else 'toppings' end;
  v_recipes := case p_kind when 'glaze' then 'glaze_recipes' else 'topping_recipes' end;
  v_key := case p_kind when 'glaze' then 'glaze_id' else 'topping_id' end;
  v_id := p_id;
  if v_id is not null then
    execute format('select exists(select 1 from public.%I where id=$1)',v_table) into v_exists using v_id;
    if not v_exists then raise exception 'PILIHAN_TIDAK_VALID'; end if;
    select m.ingredient_id into v_ingredient from public.ready_cake_supplies m
      where m.kind=p_kind and m.option_id=v_id;
    execute format('select count(*),count(*) filter(where ingredient_id=$2) from public.%I where %I=$1',v_recipes,v_key)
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
      v_id := public.save_cake_option(p_kind,null,p_slug,p_name,p_active,p_sort,'[]'::jsonb);
    end if;
    v_ingredient := gen_random_uuid();
    insert into public.ingredients(id,name,unit,pack_size,active)
      values(v_ingredient,(case p_kind when 'glaze' then 'Glaze' else 'Topping' end)||
        ' siap pakai: '||btrim(p_name)||' ['||p_slug||']',p_unit,1,true);
    insert into public.ready_cake_supplies(kind,option_id,ingredient_id) values(p_kind,v_id,v_ingredient);
    v_current := 0;
  else
    -- A mapped ingredient must remain dedicated to this exact option.
    if exists(select 1 from public.recipes r where r.ingredient_id=v_ingredient)
      or exists(select 1 from public.glaze_recipes r where r.ingredient_id=v_ingredient
        and (p_kind<>'glaze' or r.glaze_id<>v_id))
      or exists(select 1 from public.topping_recipes r where r.ingredient_id=v_ingredient
        and (p_kind<>'topping' or r.topping_id<>v_id))
      then raise exception 'PILIHAN_PERLU_KONVERSI'; end if;
    select i.unit into v_unit from public.ingredients i where i.id=v_ingredient;
    if p_unit<>v_unit and exists(select 1 from public.stock_movements s where s.ingredient_id=v_ingredient)
      then raise exception 'SATUAN_TIDAK_BISA_DIUBAH'; end if;
    select coalesce(sum(s.qty),0) into v_current from public.stock_movements s where s.ingredient_id=v_ingredient;
    update public.ingredients set unit=p_unit,active=true,
      name=(case p_kind when 'glaze' then 'Glaze' else 'Topping' end)||
        ' siap pakai: '||btrim(p_name)||' ['||p_slug||']' where id=v_ingredient;
    if p_stock is not null and p_stock is distinct from p_expected_stock then
      if p_expected_stock is null or p_expected_stock::text in ('NaN','Infinity','-Infinity')
        or p_expected_stock<0 or p_expected_stock<>v_current then raise exception 'STOK_BERUBAH'; end if;
    end if;
  end if;
  -- Reentrant global/ingredient locks in the existing helper use the same order.
  perform public.save_cake_option(p_kind,v_id,p_slug,p_name,p_active,p_sort,
    jsonb_build_array(jsonb_build_object('ingredient_id',v_ingredient,'qty_per_cake',p_qty_per_cake)));
  if p_stock is not null and (v_new or p_stock is distinct from p_expected_stock) and p_stock<>v_current then
    insert into public.stock_movements(ingredient_id,qty,kind,note)
      values(v_ingredient,p_stock-v_current,'koreksi','Stok pilihan siap pakai: '||btrim(p_name));
  end if;
  return v_id;
end $$;

revoke all on function public.admin_ready_cake_supplies(),
  public.save_ready_cake_option(text,uuid,text,text,boolean,integer,text,numeric,numeric,numeric)
  from public,anon,authenticated;
grant execute on function public.admin_ready_cake_supplies(),
  public.save_ready_cake_option(text,uuid,text,text,boolean,integer,text,numeric,numeric,numeric)
  to authenticated;
