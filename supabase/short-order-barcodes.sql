create or replace function cake_po.print_order_barcodes(p_orders uuid[])
returns table(order_id uuid,barcode text)
language plpgsql security definer set search_path='' as $$
begin
 perform cake_po.assert_admin();
 if cardinality(p_orders)>100 then raise exception 'Pilih maksimal 100 pesanan.'; end if;
 insert into cake_po.order_barcodes(order_id)
 select id from cake_po.orders where id=any(p_orders) and status<>'dibatalkan' on conflict do nothing;
 return query select b.order_id,o.code from cake_po.order_barcodes b join cake_po.orders o on o.id=b.order_id where b.order_id=any(p_orders);
end $$;

create or replace function cake_po.scan_order_barcode(p_barcode text,p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare oid uuid; o cake_po.orders; previous cake_po.order_scan_events;
 event cake_po.order_scan_events; a cake_po.delivery_assignments;
 is_owner boolean:=cake_po.is_admin(); courier uuid:=cake_po.my_courier_id();
 target smallint; wait_seconds integer;
begin
 if not is_owner and courier is null then raise exception 'Akses pemindai diperlukan.'; end if;
 if p_request is null or (p_barcode !~ '^FCB-[a-f0-9]{12}$' and p_barcode !~ '^FC-[A-Z0-9-]{4,32}$') then raise exception 'Barcode tidak valid.'; end if;
 select b.order_id into oid from cake_po.order_barcodes b join cake_po.orders o on o.id=b.order_id where 'FCB-'||b.token=p_barcode or o.code=p_barcode;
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


notify pgrst,'reload schema';
