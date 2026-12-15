-- Customer submissions use a guarded RPC; order identity stays private.
alter table public.reviews add column if not exists order_id uuid references public.orders(id);
create unique index if not exists reviews_one_per_order on public.reviews(order_id);
revoke select on public.reviews from anon,authenticated;
grant select(id,display_name,comment,taste_rating,texture_rating,delivery_rating,published,sort,created_at)
  on public.reviews to anon,authenticated;
create or replace function public.submit_review(
  p_code text,p_wa text,p_display_name text,p_comment text,
  p_taste_rating integer,p_texture_rating integer,p_delivery_rating integer
) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_order uuid; v_wa text; v_existing public.reviews%rowtype;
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
  select id into v_order from public.orders where code=p_code and wa=v_wa and status='diantar' for update;
  if not found then raise exception 'PESANAN_ULASAN_TIDAK_VALID'; end if;
  select * into v_existing from public.reviews where order_id=v_order;
  if found then
    if v_existing.display_name=p_display_name and v_existing.comment=p_comment
      and v_existing.taste_rating=p_taste_rating and v_existing.texture_rating=p_texture_rating
      and v_existing.delivery_rating=p_delivery_rating then return jsonb_build_object('received',true); end if;
    raise exception 'ULASAN_SUDAH_ADA';
  end if;
  insert into public.reviews(order_id,display_name,comment,taste_rating,texture_rating,delivery_rating,published)
    values(v_order,p_display_name,p_comment,p_taste_rating,p_texture_rating,p_delivery_rating,false);
  return jsonb_build_object('received',true);
end $$;
revoke execute on function public.submit_review(text,text,text,text,integer,integer,integer) from public,anon,authenticated;
grant execute on function public.submit_review(text,text,text,text,integer,integer,integer) to anon,authenticated;
create or replace function public.admin_reviews()
returns jsonb language plpgsql security definer set search_path = public as $$
declare result jsonb;
begin
  perform public.assert_admin();
  select coalesce(jsonb_agg(to_jsonb(r)||jsonb_build_object('order_code',o.code)
    order by r.sort,r.created_at desc,r.id),'[]'::jsonb) into result
    from public.reviews r left join public.orders o on o.id=r.order_id;
  return result;
end $$;
revoke execute on function public.admin_reviews() from public,anon,authenticated;
grant execute on function public.admin_reviews() to authenticated;
