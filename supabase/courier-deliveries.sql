create table cake_po.couriers(
 id uuid primary key default gen_random_uuid(), name text not null check(length(trim(name)) between 1 and 80),
 email text not null unique check(email=lower(trim(email)) and length(email)<=254 and email like '%@%.%'),
 active boolean not null default true
);
create table cake_po.delivery_assignments(
 order_id uuid primary key references cake_po.orders(id) on delete cascade,
 courier_id uuid not null references cake_po.couriers(id),
 proof_key uuid not null unique default gen_random_uuid(), received_at timestamptz
);
create index delivery_assignments_courier on cake_po.delivery_assignments(courier_id);
alter table cake_po.couriers enable row level security;
alter table cake_po.delivery_assignments enable row level security;
revoke all on cake_po.couriers,cake_po.delivery_assignments from public,anon,authenticated;
grant select,insert,update on cake_po.couriers to authenticated;
grant select on cake_po.delivery_assignments to authenticated;
create policy courier_admin on cake_po.couriers for all to authenticated using(cake_po.is_admin()) with check(cake_po.is_admin());
create policy delivery_admin on cake_po.delivery_assignments for select to authenticated using(cake_po.is_admin());
create function cake_po.my_courier_id() returns uuid language sql stable security definer set search_path='' as $$
 select c.id from cake_po.couriers c join auth.users u on lower(u.email)=c.email
 where u.id=auth.uid() and u.email_confirmed_at is not null and c.active and not cake_po.is_admin()
$$;
create function cake_po.assign_delivery(p_order uuid,p_courier uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 perform cake_po.assert_admin();
 perform cake_po.lock_order_po(p_order);
 perform 1 from cake_po.orders where id=p_order and status in ('lunas','dimasak','diantar') for update;
 if not found then raise exception 'Pesanan ini belum dapat ditugaskan.'; end if;
 if p_courier is null then delete from cake_po.delivery_assignments where order_id=p_order and received_at is null;return;end if;
 perform 1 from cake_po.couriers where id=p_courier and active for share;
 if not found then raise exception 'Kurir tidak aktif.'; end if;
 insert into cake_po.delivery_assignments(order_id,courier_id) values(p_order,p_courier)
 on conflict(order_id) do update set courier_id=excluded.courier_id,proof_key=gen_random_uuid()
 where delivery_assignments.received_at is null and delivery_assignments.courier_id<>excluded.courier_id;
end $$;
create function cake_po.my_deliveries() returns table(order_id uuid,code text,customer_name text,wa text,address text,zone_name text,delivery_slot text,items text,status text,proof_key uuid,received_at timestamptz)
 language sql stable security definer set search_path='' as $$
 select o.id,o.code,o.customer_name,o.wa,o.address,o.zone_name,o.delivery_slot,
 (select string_agg(i.qty::text||' × '||m.name,', ' order by m.sort) from cake_po.order_items i join cake_po.menu_items m on m.id=i.menu_id where i.order_id=o.id),
 o.status,a.proof_key,a.received_at from cake_po.delivery_assignments a join cake_po.orders o on o.id=a.order_id
 where a.courier_id=cake_po.my_courier_id() and (o.status in ('lunas','dimasak','diantar') or a.received_at>now()-interval '1 day')
 order by a.received_at nulls first,o.delivery_slot,o.seq
$$;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('cake-po-delivery-proofs','cake-po-delivery-proofs',false,1572864,array['image/jpeg']);
create function cake_po.can_use_delivery_photo(p_name text,p_write boolean) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from cake_po.delivery_assignments a join cake_po.orders o on o.id=a.order_id
 where a.proof_key::text||'.jpg'=p_name and a.courier_id=cake_po.my_courier_id()
 and (case when p_write then o.status='diantar' and a.received_at is null
 else o.status='diantar' or a.received_at>now()-interval '1 day' end))
$$;
create policy delivery_photo_upload on storage.objects for insert to authenticated with check(bucket_id='cake-po-delivery-proofs' and cake_po.can_use_delivery_photo(name,true));
create policy delivery_photo_read on storage.objects for select to authenticated using(bucket_id='cake-po-delivery-proofs' and (cake_po.is_admin() or cake_po.can_use_delivery_photo(name,false)));
create function cake_po.finish_delivery(p_order uuid,p_key uuid) returns void language plpgsql security definer set search_path='' as $$
declare a cake_po.delivery_assignments; courier uuid:=cake_po.my_courier_id();
begin
 if courier is null then raise exception 'Akses kurir diperlukan.'; end if;
 perform cake_po.lock_order_po(p_order);
 select * into a from cake_po.delivery_assignments where order_id=p_order and courier_id=courier and proof_key=p_key for update;
 if not found then raise exception 'Penugasan sudah berubah.'; end if;
 if a.received_at is not null then return; end if;
 if not exists(select 1 from storage.objects where bucket_id='cake-po-delivery-proofs' and name=p_key::text||'.jpg') then raise exception 'Unggah foto terlebih dahulu.'; end if;
 update cake_po.delivery_assignments set received_at=now() where order_id=p_order;
 update cake_po.orders set status='selesai',status_changed_at=now() where id=p_order and status='diantar';
 if not found then raise exception 'Pesanan belum dalam pengantaran.'; end if;
end $$;
revoke all on function cake_po.my_courier_id(),cake_po.assign_delivery(uuid,uuid),cake_po.my_deliveries(),cake_po.can_use_delivery_photo(text,boolean),cake_po.finish_delivery(uuid,uuid) from public,anon;
grant execute on function cake_po.my_courier_id(),cake_po.assign_delivery(uuid,uuid),cake_po.my_deliveries(),cake_po.can_use_delivery_photo(text,boolean),cake_po.finish_delivery(uuid,uuid) to authenticated;
notify pgrst,'reload schema';
create function cake_po.require_assigned_receipt() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from cake_po.delivery_assignments where order_id=new.id and received_at is null) then
 raise exception 'Kurir perlu mengonfirmasi foto serah terima terlebih dahulu.';
 end if;
 return new;
end $$;
create trigger assigned_receipt_before_completion before update of status on cake_po.orders
for each row when (new.status='selesai' and old.status is distinct from new.status)
execute function cake_po.require_assigned_receipt();
revoke all on function cake_po.require_assigned_receipt() from public,anon,authenticated;
