-- Synthetic quantities for repeatable concurrency tests, never production seeds.
begin;
truncate public.orders,public.menu_items,public.zones,public.po_sessions,public.ingredients
  restart identity cascade;
delete from storage.objects where bucket_id='payment-proofs';
insert into auth.users values('10000000-0000-4000-8000-000000000001') on conflict do nothing;
insert into public.admins values('10000000-0000-4000-8000-000000000001') on conflict do nothing;
insert into public.menu_items(id,slug,name,price,cakes_per_unit) values
  ('10000000-0000-4000-8000-000000000003','single','Jomblo',35000,1),
  ('10000000-0000-4000-8000-000000000004','couple','Kembar',65000,2);
insert into public.zones(id,name,fee) values('10000000-0000-4000-8000-000000000005','Zona test',5000);
insert into public.po_sessions(id,name,is_active,opens_at,closes_at,quota,slots) values
  ('10000000-0000-4000-8000-000000000006','Concurrency test',true,
    now()-interval '1 hour',now()+interval '1 day',20,array['10-12']);
insert into storage.objects(bucket_id,name) values
  ('payment-proofs','rakit-first.jpg'),('payment-proofs','rakit-second.jpg');
insert into public.ingredients(id,name) values
  ('10000000-0000-4000-8000-000000000007','Synthetic flour'),
  ('10000000-0000-4000-8000-000000000008','Synthetic cream'),
  ('10000000-0000-4000-8000-000000000009','Synthetic crumb');
insert into public.recipes values
  ('10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000007',2),
  ('10000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000007',4);
insert into public.stock_movements(ingredient_id,qty,kind) values
  ('10000000-0000-4000-8000-000000000007',100,'koreksi'),
  ('10000000-0000-4000-8000-000000000008',100,'koreksi'),
  ('10000000-0000-4000-8000-000000000009',2,'koreksi');
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
select public.save_cake_option('glaze',(select id from public.glazes where slug='dark'),
  'dark','Dark Coklat',true,1,
  '[{"ingredient_id":"10000000-0000-4000-8000-000000000008","qty_per_cake":3}]'::jsonb);
select public.save_cake_option('topping',(select id from public.toppings where slug='oreo'),
  'oreo','Oreo',true,4,
  '[{"ingredient_id":"10000000-0000-4000-8000-000000000009","qty_per_cake":2}]'::jsonb);
commit;
