import { beforeAll, afterAll, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
let db;
const uid='10000000-0000-4000-8000-000000000001';
beforeAll(async()=>{
  db=new PGlite();
  await db.exec(`create role anon nologin;create role authenticated nologin;
    create schema auth;create schema storage;create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth,storage to anon,authenticated;grant execute on function auth.uid() to anon,authenticated;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,unique(bucket_id,name));
    alter table storage.objects enable row level security;grant select,insert,delete on storage.objects to anon,authenticated;
    create table public.orders(id integer primary key,note text);insert into public.orders values(1,'legacy order preserved');
    grant select on public.orders to anon;
    create function public.is_admin() returns boolean language sql as $$select false$$;
    grant execute on function public.is_admin() to anon;
    insert into storage.buckets(id,name,public) values('payment-proofs','payment-proofs',false);
    insert into storage.objects(bucket_id,name) values('payment-proofs','old-proof.jpg');
    create policy legacy_policy on storage.objects for select to authenticated using(false);
  `);
  await db.exec(await readFile(new URL('../supabase/hosted-schema.sql',import.meta.url),'utf8'));
},60000);
afterAll(async()=>{await db?.close();});
it('installs in a separate schema without changing existing tables, privileges, helpers or proofs',async()=>{
  expect((await db.query('select * from public.orders')).rows).toEqual([{id:1,note:'legacy order preserved'}]);
  expect((await db.query("select has_table_privilege('anon','public.orders','SELECT') as allowed")).rows[0].allowed).toBe(true);
  expect((await db.query("select has_function_privilege('anon','public.is_admin()','EXECUTE') as allowed")).rows[0].allowed).toBe(true);
  expect((await db.query("select name from storage.objects where bucket_id='payment-proofs'")).rows).toEqual([{name:'old-proof.jpg'}]);
  expect((await db.query("select count(*)::int as count from pg_policies where policyname='legacy_policy'")).rows[0].count).toBe(1);
});
it('allows public PO/settings reads while denying customer data in the new schema',async()=>{
  await db.exec('begin;set local role anon');
  try{
    expect((await db.query('select * from cake_po.public_po_status')).rows).toEqual([]);
    expect((await db.query('select bank_account from cake_po.shop_settings')).rows).toEqual([{bank_account:''}]);
    await expect(db.query('select * from cake_po.orders')).rejects.toThrow(/permission denied/);
  }finally{await db.exec('rollback');}
});
it('uses the new admin check in private proof policies without modifying the legacy helper',async()=>{
  await db.query('insert into auth.users values($1)',[uid]);
  await db.query('insert into cake_po.admins values($1)',[uid]);
  await db.exec('begin;set local role authenticated');
  try{
    await db.query("select set_config('request.jwt.claim.sub',$1,true)",[uid]);
    expect((await db.query('select cake_po.is_admin() as allowed')).rows[0].allowed).toBe(true);
    expect((await db.query('select public.is_admin() as allowed')).rows[0].allowed).toBe(false);
  }finally{await db.exec('rollback');}
  const policy=(await db.query("select qual from pg_policies where policyname='cake_po_proofs_admin_read'")).rows[0].qual;
  expect(policy).toContain('cake_po.is_admin');expect(policy).toContain('cake-po-payment-proofs');
});
it('reapplying the scoped installer preserves old data and creates no demo orders',async()=>{
  await db.exec(await readFile(new URL('../supabase/hosted-schema.sql',import.meta.url),'utf8'));
  expect((await db.query('select count(*)::int as count from public.orders')).rows[0].count).toBe(1);
  expect((await db.query('select count(*)::int as count from cake_po.orders')).rows[0].count).toBe(0);
  expect((await db.query("select count(*)::int as count from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='cake_po' and c.relkind='r' and not c.relrowsecurity")).rows[0].count).toBe(0);
});

it('limits courier reads and photo uploads to assigned deliveries and requires a receipt',async()=>{
  await db.exec('alter table auth.users add column email text,add column email_confirmed_at timestamptz');
  await db.exec(await readFile(new URL('../supabase/courier-deliveries.sql',import.meta.url),'utf8'));
  const driver=crypto.randomUUID(),other=crypto.randomUUID(),order=crypto.randomUUID(),key=crypto.randomUUID();
  await db.query("insert into auth.users(id,email,email_confirmed_at) values ($1,'driver@example.test',now()),($2,'other@example.test',now())",[driver,other]);
  await db.query("insert into cake_po.couriers(id,name,email) values ($1,'Driver','driver@example.test'),($2,'Other','other@example.test')",[driver,other]);
  const po=(await db.query("insert into cake_po.po_sessions(name,opens_at,closes_at) values('Delivery test',now(),now()+interval '1 day') returning id")).rows[0].id;
  const zone=(await db.query("insert into cake_po.zones(name,fee) values('Delivery test',0) returning id")).rows[0].id;
  await db.query("insert into cake_po.orders(id,code,po_id,customer_name,wa,zone_id,zone_name,address,delivery_slot,status,subtotal,shipping_fee,total,proof_path,request_payload,receipt) values($1,'TEST-DELIVERY',$2,'Test','0',$3,'Test','Test','10','diantar',0,0,0,'courier-test.jpg','{}','{}')",[order,po,zone]);
  await db.query('insert into cake_po.delivery_assignments(order_id,courier_id,proof_key) values($1,$2,$3)',[order,driver,key]);
  await db.exec('set role authenticated');
  try{
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[other]);
    expect((await db.query('select * from cake_po.my_deliveries()')).rows).toHaveLength(0);
    await expect(db.query("insert into storage.objects(bucket_id,name) values('cake-po-delivery-proofs',$1)",[key+'.jpg'])).rejects.toThrow();
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[driver]);
    expect((await db.query('select code from cake_po.my_deliveries()')).rows).toEqual([{code:'TEST-DELIVERY'}]);
    await expect(db.query('select cake_po.finish_delivery($1,$2)',[order,key])).rejects.toThrow(/foto/);
    await db.query("insert into storage.objects(bucket_id,name) values('cake-po-delivery-proofs',$1)",[key+'.jpg']);
    await db.query('select cake_po.finish_delivery($1,$2)',[order,key]);
    expect((await db.query('select status from cake_po.my_deliveries()')).rows).toEqual([{status:'selesai'}]);
  }finally{await db.exec('reset role');}
});
