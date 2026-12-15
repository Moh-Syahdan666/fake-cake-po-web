-- Barcode is an opaque order reference. All scans require an authenticated role.
create table cake_po.order_barcodes (
 order_id uuid primary key references cake_po.orders(id) on delete cascade,
 token text not null unique default substr(replace(gen_random_uuid()::text,'-',''),1,12)
);
create table cake_po.order_scan_events (
 id uuid primary key,
 order_id uuid not null references cake_po.orders(id) on delete cascade,
 stage smallint not null check(stage between 1 and 3),
 actor uuid not null references auth.users(id),
 proof_key uuid,
 scanned_at timestamptz not null default clock_timestamp(),
 unique(order_id,stage)
);
alter table cake_po.order_barcodes enable row level security;
alter table cake_po.order_scan_events enable row level security;
revoke all on cake_po.order_barcodes,cake_po.order_scan_events from public,anon,authenticated;
grant select on cake_po.order_barcodes,cake_po.order_scan_events to authenticated;
create policy barcode_admin_read on cake_po.order_barcodes for select to authenticated using(cake_po.is_admin());
create policy scan_admin_read on cake_po.order_scan_events for select to authenticated using(cake_po.is_admin());

create function cake_po.print_order_barcodes(p_orders uuid[])
returns table(order_id uuid,barcode text)
language plpgsql security definer set search_path='' as $$
begin
 perform cake_po.assert_admin();
 if cardinality(p_orders)>100 then raise exception 'Pilih maksimal 100 pesanan.'; end if;
 insert into cake_po.order_barcodes(order_id)
 select id from cake_po.orders where id=any(p_orders) and status<>'dibatalkan' on conflict do nothing;
 return query select b.order_id,'FCB-'||b.token from cake_po.order_barcodes b where b.order_id=any(p_orders);
end $$;

create function cake_po.scan_order_barcode(p_barcode text,p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare oid uuid; o cake_po.orders; previous cake_po.order_scan_events;
 event cake_po.order_scan_events; a cake_po.delivery_assignments;
 is_owner boolean:=cake_po.is_admin(); courier uuid:=cake_po.my_courier_id();
 target smallint; wait_seconds integer;
begin
 if not is_owner and courier is null then raise exception 'Akses pemindai diperlukan.'; end if;
 if p_request is null or p_barcode !~ '^FCB-[a-f0-9]{12}$' then raise exception 'Barcode tidak valid.'; end if;
 select order_id into oid from cake_po.order_barcodes where 'FCB-'||token=p_barcode;
 if oid is null then raise exception 'Barcode tidak ditemukan.'; end if;
 perform cake_po.lock_order_po(oid);
 select * into o from cake_po.orders where id=oid for update;
 if not is_owner then
   select * into a from cake_po.delivery_assignments where order_id=oid and courier_id=courier for update;
   if not found then raise exception 'Pesanan ini tidak ditugaskan kepadamu.'; end if;
 end if;
 select * into event from cake_po.order_scan_events where id=p_request;
 if found then
   if event.order_id<>oid or event.actor<>auth.uid() then raise exception 'Permintaan scan tidak valid.'; end if;
   return jsonb_build_object('stage',event.stage,'code',o.code,'order_id',oid,'status',o.status,'replayed',true);
 end if;
 if o.status in ('selesai','dibatalkan') then
   return jsonb_build_object('code',o.code,'order_id',oid,'status',o.status,'done',true);
 end if;
 if is_owner then
   target:=case o.status when 'lunas' then 1 when 'dimasak' then 2 else null end;
   if target is null then raise exception 'Scan admin dimulai setelah pembayaran lunas. Scan ketiga dilakukan kurir.'; end if;
 else
   if o.status<>'diantar' then raise exception 'Pesanan belum dalam pengantaran.'; end if;
   target:=3;
   select * into event from cake_po.order_scan_events where order_id=oid and stage=3;
   if found and event.proof_key=a.proof_key and event.actor=auth.uid() then
     return jsonb_build_object('stage',3,'code',o.code,'order_id',oid,'status',o.status,'replayed',true);
   elsif found then
     -- A reassignment invalidates the earlier courier authorization.
     delete from cake_po.order_scan_events where id=event.id;
   end if;
 end if;
 select * into previous from cake_po.order_scan_events where order_id=oid and stage<target order by stage desc limit 1;
 -- Existing in-flight orders start their timer at the current status change.
 if target>1 then
   wait_seconds:=floor(extract(epoch from ((coalesce(previous.scanned_at,o.status_changed_at)+interval '10 minutes')-clock_timestamp())))::integer+1;
   if wait_seconds>0 then return jsonb_build_object('code',o.code,'order_id',oid,'wait_seconds',wait_seconds,'status',o.status); end if;
 end if;
 insert into cake_po.order_scan_events(id,order_id,stage,actor,proof_key)
 values(p_request,oid,target,auth.uid(),case when target=3 then a.proof_key else null end);
 if target in (1,2) then
   update cake_po.orders set status=case target when 1 then 'dimasak' else 'diantar' end,status_changed_at=clock_timestamp() where id=oid;
 end if;
 return jsonb_build_object('stage',target,'code',o.code,'order_id',oid,'status',case target when 1 then 'dimasak' when 2 then 'diantar' else o.status end);
end $$;

create function cake_po.valid_delivery_scan(p_order uuid,p_key uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from cake_po.order_scan_events e join cake_po.delivery_assignments a on a.order_id=e.order_id
 where e.order_id=p_order and e.stage=3 and e.actor=auth.uid() and e.proof_key=p_key
 and a.proof_key=p_key and a.courier_id=cake_po.my_courier_id())
$$;

create or replace function cake_po.can_use_delivery_photo(p_name text,p_write boolean) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from cake_po.delivery_assignments a join cake_po.orders o on o.id=a.order_id
 where a.proof_key::text||'.jpg'=p_name and a.courier_id=cake_po.my_courier_id()
 and (case when p_write then o.status='diantar' and a.received_at is null and cake_po.valid_delivery_scan(a.order_id,a.proof_key)
 else o.status='diantar' or a.received_at>now()-interval '1 day' end))
$$;

create or replace function cake_po.finish_delivery(p_order uuid,p_key uuid) returns void language plpgsql security definer set search_path='' as $$
declare a cake_po.delivery_assignments; courier uuid:=cake_po.my_courier_id();
begin
 if courier is null then raise exception 'Akses kurir diperlukan.'; end if;
 perform cake_po.lock_order_po(p_order);
 perform 1 from cake_po.orders where id=p_order for update;
 select * into a from cake_po.delivery_assignments where order_id=p_order and courier_id=courier and proof_key=p_key for update;
 if not found then raise exception 'Penugasan sudah berubah.'; end if;
 if a.received_at is not null then return; end if;
 if not cake_po.valid_delivery_scan(p_order,p_key) then raise exception 'Scan barcode pesanan terlebih dahulu.'; end if;
 if not exists(select 1 from storage.objects where bucket_id='cake-po-delivery-proofs' and name=p_key::text||'.jpg') then raise exception 'Unggah foto terlebih dahulu.'; end if;
 update cake_po.delivery_assignments set received_at=clock_timestamp() where order_id=p_order;
 update cake_po.orders set status='selesai',status_changed_at=clock_timestamp() where id=p_order and status='diantar';
 if not found then raise exception 'Pesanan belum dalam pengantaran.'; end if;
end $$;

create function cake_po.require_status_scan() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.status in ('dimasak','diantar') and not exists(
   select 1 from cake_po.order_scan_events e where e.order_id=new.id
   and e.stage=case new.status when 'dimasak' then 1 else 2 end and e.actor=auth.uid()
   and e.scanned_at>=statement_timestamp()-interval '1 second'
 ) then raise exception 'Gunakan menu Scan Status untuk tahap ini.'; end if;
 if new.status='selesai' and not exists(
   select 1 from cake_po.delivery_assignments a where a.order_id=new.id and a.received_at is not null
 ) then raise exception 'Kurir perlu scan dan mengirim foto serah terima.'; end if;
 return new;
end $$;
create trigger order_status_requires_scan before update of status on cake_po.orders
 for each row when(old.status is distinct from new.status) execute function cake_po.require_status_scan();
revoke all on function cake_po.print_order_barcodes(uuid[]),cake_po.scan_order_barcode(text,uuid),cake_po.valid_delivery_scan(uuid,uuid),cake_po.require_status_scan() from public,anon,authenticated;
grant execute on function cake_po.print_order_barcodes(uuid[]),cake_po.scan_order_barcode(text,uuid) to authenticated;
notify pgrst,'reload schema';

