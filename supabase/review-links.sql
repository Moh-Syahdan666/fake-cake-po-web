-- Add the explicit received/completed status without rewriting existing orders.
alter table public.orders drop constraint if exists orders_status_check;
alter table public.orders add constraint orders_status_check check(status in ('baru','lunas','dimasak','diantar','selesai','dibatalkan'));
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

alter table public.shop_settings add column if not exists website_url text not null default '';
create table if not exists public.review_invitations(
  order_id uuid primary key references public.orders(id),
  token text not null unique check(token ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  submitted_at timestamptz
);
alter table public.review_invitations add column if not exists submitted_at timestamptz;
alter table public.review_invitations enable row level security;
revoke all on public.review_invitations from public,anon,authenticated;

create or replace function public.create_review_invitation(p_order uuid)
returns text language plpgsql security definer set search_path = public as $$
declare v_status text; v_token text;
begin
  perform public.assert_admin();
  select status into v_status from public.orders where id=p_order for update;
  if not found then raise exception 'ORDER_TIDAK_ADA'; end if;
  if v_status <> 'selesai' then raise exception 'PESANAN_BELUM_SELESAI'; end if;
  if exists(select 1 from public.reviews where order_id=p_order) then raise exception 'ULASAN_SUDAH_ADA'; end if;
  if exists(select 1 from public.review_invitations where order_id=p_order and submitted_at is not null) then raise exception 'ULASAN_SUDAH_ADA'; end if;
  select token into v_token from public.review_invitations where order_id=p_order;
  if not found then
    v_token := replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
    insert into public.review_invitations(order_id,token) values(p_order,v_token);
  end if;
  return v_token;
end $$;

create or replace function public.review_invitation_status(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_order uuid;
begin
  if coalesce(p_token,'') !~ '^[0-9a-f]{64}$' then raise exception 'TAUTAN_ULASAN_TIDAK_VALID'; end if;
  select o.id into v_order from public.review_invitations i join public.orders o on o.id=i.order_id
    where i.token=p_token and o.status='selesai';
  if not found then raise exception 'TAUTAN_ULASAN_TIDAK_VALID'; end if;
  return jsonb_build_object('state',case when exists(select 1 from public.reviews where order_id=v_order)
    or exists(select 1 from public.review_invitations where order_id=v_order and submitted_at is not null) then 'submitted' else 'available' end);
end $$;

create or replace function public.submit_invited_review(p_token text,p_display_name text,p_comment text,
  p_taste_rating integer,p_texture_rating integer,p_delivery_rating integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_order uuid; v_status text; v_existing public.reviews%rowtype;
begin
  if coalesce(p_token,'') !~ '^[0-9a-f]{64}$' then raise exception 'TAUTAN_ULASAN_TIDAK_VALID'; end if;
  select order_id into v_order from public.review_invitations where token=p_token;
  if not found then raise exception 'TAUTAN_ULASAN_TIDAK_VALID'; end if;
  select status into v_status from public.orders where id=v_order for update;
  if v_status is distinct from 'selesai' then raise exception 'TAUTAN_ULASAN_TIDAK_VALID'; end if;
  p_display_name:=btrim(coalesce(p_display_name,''));p_comment:=btrim(coalesce(p_comment,''));
  if char_length(p_display_name) not between 1 and 80 then raise exception 'NAMA_ULASAN_TIDAK_VALID'; end if;
  if char_length(p_comment) not between 1 and 600 then raise exception 'ISI_ULASAN_TIDAK_VALID'; end if;
  if p_taste_rating is null or p_texture_rating is null or p_delivery_rating is null
    or p_taste_rating not between 1 and 5 or p_texture_rating not between 1 and 5
    or p_delivery_rating not between 1 and 5 then raise exception 'PENILAIAN_TIDAK_VALID'; end if;
  select * into v_existing from public.reviews where order_id=v_order;
  if found then
    if v_existing.display_name=p_display_name and v_existing.comment=p_comment and v_existing.taste_rating=p_taste_rating
      and v_existing.texture_rating=p_texture_rating and v_existing.delivery_rating=p_delivery_rating then return jsonb_build_object('received',true); end if;
    raise exception 'ULASAN_SUDAH_ADA';
  end if;
  if exists(select 1 from public.review_invitations where order_id=v_order and submitted_at is not null) then raise exception 'ULASAN_SUDAH_ADA'; end if;
  insert into public.reviews(order_id,display_name,comment,taste_rating,texture_rating,delivery_rating,published)
    values(v_order,p_display_name,p_comment,p_taste_rating,p_texture_rating,p_delivery_rating,false);
  update public.review_invitations set submitted_at=now() where order_id=v_order;
  return jsonb_build_object('received',true);
end $$;
revoke execute on function public.create_review_invitation(uuid),public.review_invitation_status(text),
  public.submit_invited_review(text,text,text,integer,integer,integer) from public,anon,authenticated;
grant execute on function public.create_review_invitation(uuid) to authenticated;
grant execute on function public.review_invitation_status(text),public.submit_invited_review(text,text,text,integer,integer,integer) to anon,authenticated;
-- The previous order-code/WhatsApp form is no longer an accepted public entry point.
revoke execute on function public.submit_review(text,text,text,text,integer,integer,integer) from public,anon,authenticated;
