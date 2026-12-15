import { describe,it,expect,beforeAll,afterAll,beforeEach,afterEach } from 'vitest';
import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
describe.each(['public','cake_po'])('order-verified customer reviews in %s',schema=>{
  let db;
  const admin='10000000-0000-4000-8000-000000000001';
  const q=(text,args=[])=>db.query(text,args);
  const role=async(name,uid='')=>{await db.exec(`set local role ${name}`);await q("select set_config('request.jwt.claim.sub',$1,true)",[uid]);};
  async function fails(work,pattern){await db.exec('savepoint expected');let error;try{await work();}catch(e){error=e;}await db.exec('rollback to savepoint expected;release savepoint expected');expect(error).toBeTruthy();expect(error.message).toMatch(pattern);}
  const invitation=async()=>{await role('authenticated',admin);return (await q(`select ${schema}.create_review_invitation((select id from ${schema}.orders limit 1)) as token`)).rows[0].token;};
  const send=(token,overrides={})=>{const p={name:'Pembeli',comment:'Ulasan pengujian',taste:4,texture:5,delivery:3,...overrides};return q(`select ${schema}.submit_invited_review($1,$2,$3,$4,$5,$6) as receipt`,[token,p.name,p.comment,p.taste,p.texture,p.delivery]);};
  beforeAll(async()=>{
    db=new PGlite();await db.exec(`create role anon nologin;create role authenticated nologin;create schema auth;create schema storage;create schema if not exists ${schema};
      create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      grant usage on schema auth,storage to anon,authenticated;grant execute on function auth.uid() to anon,authenticated;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,unique(bucket_id,name));
      alter table storage.objects enable row level security;grant select,insert,delete on storage.objects to anon,authenticated;`);
    for(const file of ['schema.sql','reviews.sql','customer-reviews.sql','review-links.sql']){
      let sql=await readFile(new URL('../supabase/'+file,import.meta.url),'utf8');sql=sql.replaceAll('public.',schema+'.').replaceAll('schema public','schema '+schema).replaceAll('search_path = public','search_path = '+schema);await db.exec(sql);
    }
  },60000);
  afterAll(async()=>await db?.close());
  beforeEach(async()=>{
    await db.exec('begin');await q('insert into auth.users values($1)',[admin]);await q(`insert into ${schema}.admins values($1)`,[admin]);
    await db.exec(`insert into ${schema}.zones(id,name,fee) values('30000000-0000-4000-8000-000000000001','Zone',0);
      insert into ${schema}.po_sessions(id,name,opens_at,closes_at) values('40000000-0000-4000-8000-000000000001','Old PO',now()-interval '2 days',now()-interval '1 day');
      insert into ${schema}.orders(code,po_id,customer_name,wa,zone_id,zone_name,address,delivery_slot,status,subtotal,shipping_fee,total,proof_path,request_payload,receipt)
      values('FC-ABCD','40000000-0000-4000-8000-000000000001','Customer','6281234567890','30000000-0000-4000-8000-000000000001','Zone','Address','10-12','selesai',1000,0,1000,'proof.jpg','{}','{}');`);
  });afterEach(async()=>db.exec('rollback'));
  it('issues a stable high-entropy link only to admins for completed orders',async()=>{
    const token=await invitation();expect(token).toMatch(/^[0-9a-f]{64}$/);expect(await invitation()).toBe(token);
    await role('postgres');await q(`update ${schema}.orders set status='diantar'`);await role('authenticated',admin);
    await fails(()=>q(`select ${schema}.create_review_invitation((select id from ${schema}.orders limit 1))`),/PESANAN_BELUM_SELESAI/);
  });
  it('status lookup reveals no customer details',async()=>{
    const token=await invitation();await role('anon');expect((await q(`select ${schema}.review_invitation_status($1) as info`,[token])).rows[0].info).toEqual({state:'available'});
  });
  it('a used invitation stays used even if its review is removed by the owner',async()=>{
    const token=await invitation();await role('anon');await send(token);await role('postgres');await q(`delete from ${schema}.reviews`);await role('anon');
    await fails(()=>send(token),/ULASAN_SUDAH_ADA/);expect((await q(`select ${schema}.review_invitation_status($1) as info`,[token])).rows[0].info).toEqual({state:'submitted'});
    await role('authenticated',admin);await fails(()=>q(`select ${schema}.create_review_invitation((select id from ${schema}.orders limit 1))`),/ULASAN_SUDAH_ADA/);
  });
  it('accepts one unpublished review and handles identical retries without duplication',async()=>{
    const token=await invitation();await role('anon');expect((await send(token)).rows[0].receipt).toEqual({received:true});await send(token);
    await fails(()=>send(token,{comment:'Different'}),/ULASAN_SUDAH_ADA/);
    expect((await q(`select ${schema}.review_invitation_status($1) as info`,[token])).rows[0].info).toEqual({state:'submitted'});
    await role('postgres');expect((await q(`select published from ${schema}.reviews`)).rows).toEqual([{published:false}]);
  });
  it('rejects invalid links and disables the old code/WhatsApp endpoint',async()=>{
    await role('anon');await fails(()=>send('a'.repeat(64)),/TAUTAN_ULASAN_TIDAK_VALID/);await fails(()=>send('bad'),/TAUTAN_ULASAN_TIDAK_VALID/);
    await fails(()=>q(`select ${schema}.submit_review('FC-ABCD','081234567890','N','C',4,4,4)`),/permission denied/);
    await fails(()=>q(`select * from ${schema}.review_invitations`),/permission denied/);
    await fails(()=>q(`select ${schema}.create_review_invitation(null)`),/permission denied/);
  });
  it('rejects an invitation if its order is cancelled or no longer completed',async()=>{
    const token=await invitation();for(const status of ['diantar','dibatalkan']){await role('postgres');await q(`update ${schema}.orders set status=$1`,[status]);await role('anon');await fails(()=>send(token),/TAUTAN_ULASAN_TIDAK_VALID/);}
  });
  it('retains order-link privacy and allows owner approval through the guarded admin list',async()=>{
    const token=await invitation();await role('anon');await send(token);await fails(()=>q(`select order_id from ${schema}.reviews`),/permission denied/);
    await role('authenticated','10000000-0000-4000-8000-000000000002');await fails(()=>q(`select ${schema}.admin_reviews()`),/BUKAN_ADMIN/);
    await role('authenticated',admin);expect((await q(`select ${schema}.admin_reviews() as reviews`)).rows[0].reviews[0].order_code).toBe('FC-ABCD');
    await q(`update ${schema}.reviews set published=true`);await role('anon');expect((await q(`select display_name from ${schema}.reviews`)).rows).toHaveLength(1);
  });
  it('validates every customer rating and text server-side',async()=>{
    const token=await invitation();await role('anon');await fails(()=>send(token,{name:' '}),/NAMA_ULASAN_TIDAK_VALID/);await fails(()=>send(token,{comment:' '}),/ISI_ULASAN_TIDAK_VALID/);
    for(const taste of [null,0,6])await fails(()=>send(token,{taste}),/PENILAIAN_TIDAK_VALID/);await fails(()=>send(token,{texture:0}),/PENILAIAN_TIDAK_VALID/);await fails(()=>send(token,{delivery:6}),/PENILAIAN_TIDAK_VALID/);
  });
  it('supports completed finalized POs and includes completed orders in paid revenue',async()=>{
    await q(`update ${schema}.po_sessions set finalized_at=now()`);const token=await invitation();await role('anon');await send(token);
    await role('authenticated',admin);expect((await q(`select omzet_menu from ${schema}.v_po_finance`)).rows[0].omzet_menu).toBe(1000);
  });
  it('advances delivery to completion as a separate step',async()=>{
    await q(`update ${schema}.orders set status='dimasak'`);await role('authenticated',admin);
    expect((await q(`select ${schema}.advance_status((select id from ${schema}.orders limit 1)) as status`)).rows[0].status).toBe('diantar');
    expect((await q(`select ${schema}.advance_status((select id from ${schema}.orders limit 1)) as status`)).rows[0].status).toBe('selesai');
    await fails(()=>q(`select ${schema}.advance_status((select id from ${schema}.orders limit 1))`),/STATUS_FINAL/);
  });
});
