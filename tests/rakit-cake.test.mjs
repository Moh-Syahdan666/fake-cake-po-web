import { beforeAll, afterAll, beforeEach, afterEach, describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';

const read = name => readFile(new URL(`../supabase/${name}.sql`, import.meta.url), 'utf8');
const uid = n => `10000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const admin = uid(1), outsider = uid(2), single = uid(3), couple = uid(4), zone = uid(5), po = uid(6);
const flour = uid(7), cream = uid(8), crumb = uid(9);
// Never run the generator here: it writes shared generated files. Build its exact
// schema transformation in memory so public and hosted installations are isolated.
const scope = (s, schema) => schema === 'public' ? s : s.replaceAll('public.','cake_po.')
  .replaceAll('schema public','schema cake_po').replaceAll('search_path = public','search_path = cake_po')
  .replaceAll('payment-proofs','cake-po-payment-proofs').replaceAll('proofs_upload','cake_po_proofs_upload')
  .replaceAll('proofs_admin_read','cake_po_proofs_admin_read').replaceAll('proofs_admin_delete','cake_po_proofs_admin_delete');

for (const schema of ['public','cake_po']) describe(`Rakit Cake PostgreSQL / ${schema}`, () => {
  let db, glaze, topping, other;
  const bucket = schema === 'public' ? 'payment-proofs' : 'cake-po-payment-proofs';
  const query = async (s, p=[]) => (await db.query(scope(s,schema),p)).rows;
  const scalar = async (s,p=[]) => Object.values((await query(s,p))[0])[0];
  const role = async (r, id='') => {
    await db.exec(`set local role ${r}`);
    await db.query("select set_config('request.jwt.claim.sub',$1,true)",[id]);
  };
  const owner = () => role('postgres',admin);
  const staff = () => role('authenticated',admin);
  async function fails(fn, message) {
    await db.exec('savepoint expected_error');
    let err; try { await fn(); } catch(e) { err=e; }
    await db.exec('rollback to savepoint expected_error;release savepoint expected_error');
    expect(err,`expected ${message}`).toBeTruthy(); expect(err.message).toMatch(message);
  }
  const cake = (g=glaze,t=topping) => ({glaze_id:g,topping_id:t});
  const item = (count=1,menu=single,qty=count) => ({menu_id:menu,qty,cakes:Array.from({length:count},()=>cake())});
  const order = (items=[item()],proof='proof-one.jpg',expected=po) => scalar(
    "select public.create_order('Nama','081234567890',$1,'Alamat lengkap','10-12','',$2::jsonb,$3,$4)",
    [zone,JSON.stringify(items),proof,expected]);
  const save = (kind,id,recipes,extra={}) => scalar('select public.save_cake_option($1,$2,$3,$4,$5,$6,$7::jsonb)',
    [kind,id,extra.slug??'configured',extra.name??'Configured',extra.active??true,extra.sort??1,JSON.stringify(recipes)]);
  const recipe = (id,qty=1) => ({ingredient_id:id,qty_per_cake:qty});
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`create role anon nologin;create role authenticated nologin;
      create schema auth;create schema storage;create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      grant usage on schema auth,storage to anon,authenticated;
      grant execute on function auth.uid() to anon,authenticated;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,unique(bucket_id,name));
      alter table storage.objects enable row level security;grant select,insert,delete on storage.objects to anon,authenticated;`);
    if(schema==='cake_po') await db.exec(`create schema cake_po;
      create table public.orders(id integer primary key,note text);insert into public.orders values(1,'untouched');
      create function public.is_admin() returns boolean language sql as $$select false$$;`);
    for(const name of ['schema','reviews','customer-reviews','review-links','rakit-cake']) await db.exec(scope(await read(name),schema));
  },60000);
  afterAll(async()=>{await db?.close();});
  beforeEach(async()=>{
    await db.exec('begin');
    await db.query('insert into auth.users values($1),($2)',[admin,outsider]);
    await query('insert into public.admins values($1)',[admin]);
    await owner();
    glaze = await scalar("select id from public.glazes where slug='dark'");
    topping = await scalar("select id from public.toppings where slug='oreo'");
    other = await scalar("select id from public.toppings where slug='keju'");
  });
  afterEach(async()=>{await db.exec('rollback');});
  async function fixture() {
    await query(`insert into public.menu_items(id,slug,name,price,cakes_per_unit) values
      ($1,'single','Single',35000,1),($2,'couple','Couple',65000,2)`,[single,couple]);
    await query("insert into public.zones(id,name,fee) values($1,'Zona',5000)",[zone]);
    await query(`insert into public.po_sessions(id,name,is_active,opens_at,closes_at,quota,slots)
      values($1,'PO',true,now()-interval '1 hour',now()+interval '1 day',20,array['10-12'])`,[po]);
    for(const proof of ['proof-one.jpg','proof-two.jpg','proof-three.jpg'])
      await db.query('insert into storage.objects(bucket_id,name) values($1,$2)',[bucket,proof]);
    // Explicit synthetic test quantities, never included in the migration.
    await query("insert into public.ingredients(id,name) values($1,'Test flour'),($2,'Test cream'),($3,'Test crumb')",[flour,cream,crumb]);
    await query('insert into public.recipes values($1,$3,2),($2,$3,4)',[single,couple,flour]);
    for(const id of [flour,cream,crumb]) await query("insert into public.stock_movements(ingredient_id,qty,kind) values($1,100,'koreksi')",[id]);
    await staff();
    await save('glaze',glaze,[recipe(cream,3)],{slug:'dark',name:'Dark Coklat'});
    await save('topping',topping,[recipe(crumb,2)],{slug:'oreo',name:'Oreo'});
    await save('topping',other,[recipe(crumb,1)],{slug:'keju',name:'Keju'});
  }
  it('seeds fixed options only, unconfigured recipes unavailable; preserves a neighboring schema',async()=>{
    expect(await scalar('select count(*)::int from public.glazes')).toBe(2);
    expect(await scalar('select count(*)::int from public.toppings')).toBe(5);
    for(const table of ['ingredients','stock_movements','glaze_recipes','topping_recipes'])
      expect(await scalar(`select count(*)::int from public.${table}`)).toBe(0);
    await role('anon');
    const options=await query('select * from public.public_option_availability');
    expect(options).toHaveLength(7);
    expect(options.every(o=>!o.available && Number(o.remaining_cakes)===0)).toBe(true);
    expect(Object.keys(options[0]).sort()).toEqual(['kind','id','slug','name','sort','remaining_cakes','available'].sort());
    if(schema==='cake_po') {await owner();expect((await db.query('select note from public.orders')).rows[0].note).toBe('untouched');}
  });
  for(const [label,count,menu,qty,total] of [['Single',1,single,1,40000],['Couple',2,couple,1,70000],['3 Singles',3,single,3,110000]])
    it(`${label} stores ${count} cake choices and unchanged price totals`,async()=>{
      await fixture(); const input=item(count,menu,qty); if(count>1)input.cakes[1]=cake(glaze,other);
      await role('anon'); const receipt=await order([input]);
      expect(receipt).toMatchObject({status:'baru',subtotal:total-5000,shipping_fee:5000,total});
      expect(Object.keys(receipt).sort()).toEqual(['code','status','subtotal','shipping_fee','total'].sort());
      await staff(); expect(await scalar('select count(*)::int from public.order_cakes')).toBe(count);
      expect(await scalar('select sum(cakes)::int from public.v_po_cake_combos')).toBe(count);
      expect((await query('select cake_no from public.order_cakes order by cake_no')).map(x=>x.cake_no))
        .toEqual(Array.from({length:count},(_,i)=>i+1));
    });
  it('rejects missing/wrong cake counts, duplicates, malformed IDs and inactive choices',async()=>{
    await fixture(); await role('anon');
    for(const cakes of [undefined,[],[cake(),cake()],{},null])
      await fails(()=>order([{menu_id:single,qty:1,cakes}]),/CAKE_TIDAK_LENGKAP/);
    await fails(()=>order([item(),item()]),/MENU_DUPLIKAT/);
    for(const c of [{},{glaze_id:glaze},cake('bad'),null,1])
      await fails(()=>order([{...item(),cakes:[c]}]),/PILIHAN_TIDAK_VALID/);
    await owner();await query('update public.glazes set active=false where id=$1',[glaze]);await role('anon');
    await fails(()=>order(),/PILIHAN_TIDAK_VALID/);
    await owner();await query('update public.glazes set active=true where id=$1',[glaze]);
    await query('update public.toppings set active=false where id=$1',[topping]);await role('anon');
    await fails(()=>order(),/PILIHAN_TIDAK_VALID/);
  });
  it('missing/zero recipes and archived materials fail closed',async()=>{
    await fixture();await owner();await query('delete from public.glaze_recipes');await role('anon');
    await fails(()=>order(),/PILIHAN_HABIS/);
    await owner();await query('insert into public.glaze_recipes values($1,$2,0)',[glaze,cream]);await role('anon');
    expect((await query('select available from public.public_option_availability where id=$1',[glaze]))[0].available).toBe(false);
    await fails(()=>order(),/PILIHAN_HABIS/);
    await owner();await query('update public.glaze_recipes set qty_per_cake=3');
    await query('update public.ingredients set active=false where id=$1',[cream]);await role('anon');
    await fails(()=>order(),/PILIHAN_HABIS/);
  });
  it('last stock can be reserved only once; cancellation returns quota and availability',async()=>{
    await fixture();await query('select public.adjust_stock($1,2)',[crumb]);await role('anon');
    await order();
    expect((await query('select available from public.public_option_availability where id=$1',[topping]))[0].available).toBe(false);
    await fails(()=>order([item()],'proof-two.jpg'),/PILIHAN_HABIS/);
    expect(await scalar('select remaining from public.public_po_status')).toBe(19);
    await staff();const id=await scalar('select id from public.orders');await query('select public.cancel_order($1)',[id]);
    expect(await scalar('select count(*)::int from public.v_po_cake_combos')).toBe(0);
    expect(await scalar('select count(*)::int from public.ingredient_need_po($1) where need>0',[po])).toBe(0);
    await role('anon');expect(await scalar('select remaining from public.public_po_status')).toBe(20);
    expect((await query('select available from public.public_option_availability where id=$1',[topping]))[0].available).toBe(true);
    await order([item()],'proof-two.jpg');
  });
  it('aggregates glaze+topping+shared menu material demand before accepting',async()=>{
    await fixture();await save('glaze',glaze,[recipe(crumb,2)],{slug:'dark'});
    await owner();await query('insert into public.recipes values($1,$2,1)',[single,crumb]);await staff();
    await query('select public.adjust_stock($1,4)',[crumb]);await role('anon');
    await fails(()=>order(),/PILIHAN_HABIS/);
    await staff();await query('select public.adjust_stock($1,5)',[crumb]);await role('anon');await order();
  });
  it('counts pending closed POs against shared stock',async()=>{
    await fixture();await query('select public.adjust_stock($1,2)',[crumb]);await role('anon');await order();
    await owner();await query('update public.po_sessions set is_active=false where id=$1',[po]);
    await query(`insert into public.po_sessions(id,name,is_active,opens_at,closes_at,quota,slots)
      values($1,'Other PO',true,now()-interval '1 hour',now()+interval '1 day',20,array['10-12'])`,[uid(90)]);
    await role('anon');await fails(()=>order([item()],'proof-two.jpg',uid(90)),/PILIHAN_HABIS/);
  });
  it('preserves idempotency, immutable receipt, PO expectation and changed-selection rejection',async()=>{
    await fixture();await role('anon');const original=await order();
    expect(await order()).toEqual(original);
    await fails(()=>order([{...item(),cakes:[cake(glaze,other)]}]),/BUKTI_SUDAH_DIPAKAI/);
    await fails(()=>order([item()],'proof-two.jpg',uid(99)),/PO_BERUBAH/);
    await staff();const id=await scalar('select id from public.orders');
    for(let i=0;i<4;i++)await query('select public.advance_status($1)',[id]);
    expect(await scalar('select status from public.orders')).toBe('selesai');
    await query('select public.finalize_po($1)',[po]);await role('anon');
    expect(await order()).toEqual(original);
    await staff();expect(await scalar('select count(*)::int from public.orders')).toBe(1);
    const payload=await scalar('select request_payload from public.orders');expect(payload.items[0].cakes).toEqual([cake()]);
  });
  it('canonicalizes item ordering for retries and enforces proof existence',async()=>{
    await fixture();await role('anon');
    await fails(()=>order([item()],'missing.jpg'),/BUKTI_WAJIB/);
    const a=item(),b=item(2,couple,1);const receipt=await order([a,b]);expect(await order([b,a])).toEqual(receipt);
  });
  it('finalization consumes all three recipe layers once and freezes historical need',async()=>{
    await fixture();await role('anon');await order([item(2,couple,1)]);await staff();
    const expected={[flour]:4,[cream]:6,[crumb]:4};
    for(const [id,n]of Object.entries(expected))expect(Number(await scalar('select need from public.v_ingredient_status where po_id=$1 and ingredient_id=$2',[po,id]))).toBe(n);
    expect(await scalar('select public.finalize_po($1)',[po])).toBe(3);
    await fails(()=>query('select public.finalize_po($1)',[po]),/SUDAH_FINAL/);
    await save('glaze',glaze,[recipe(cream,30)],{slug:'dark'});
    await owner();await query('update public.recipes set qty_per_unit=999');
    await query('update public.ingredients set active=false');await staff();
    for(const [id,n]of Object.entries(expected)) {
      const row=(await query('select need,shortage,packs_to_buy from public.v_ingredient_status where po_id=$1 and ingredient_id=$2',[po,id]))[0];
      expect(Number(row.need)).toBe(n);expect(Number(row.shortage)).toBe(0);expect(Number(row.packs_to_buy)).toBe(0);
      expect(Number(await scalar("select -sum(qty) from public.stock_movements where po_id=$1 and ingredient_id=$2 and kind='pemakaian'",[po,id]))).toBe(n);
    }
    const id=await scalar('select id from public.orders');await fails(()=>query('select public.cancel_order($1)',[id]),/PO_SUDAH_FINAL/);
  });
  it('atomic option save validates ingredients and preserves historic choice IDs',async()=>{
    await fixture();await role('anon');await order();await staff();
    const id=await save('topping',null,[recipe(crumb,4)],{slug:'new-option'});expect(id).toBeTruthy();
    await fails(()=>save('topping',id,[recipe(uid(999))],{slug:'bad'}),/BAHAN_TIDAK_ADA/);
    expect(await scalar('select slug from public.toppings where id=$1',[id])).toBe('new-option');
    expect(Number(await scalar('select qty_per_cake from public.topping_recipes where topping_id=$1',[id]))).toBe(4);
    await fails(()=>save('topping',id,[recipe(crumb,0)]),/RESEP_TIDAK_VALID/);
    await fails(()=>save('topping',id,[recipe(crumb),recipe(crumb)]),/BAHAN_DUPLIKAT/);
    await fails(()=>save('wrong',id,[]),/PILIHAN_TIDAK_VALID/);
    await owner();await query('update public.ingredients set active=false where id=$1',[cream]);await staff();
    await fails(()=>save('glaze',glaze,[recipe(cream)]),/BAHAN_TIDAK_ADA/);
    await save('topping',topping,[],{slug:'oreo',active:false});
    expect(await scalar('select topping_id from public.order_cakes')).toBe(topping);
    await fails(()=>query('delete from public.toppings where id=$1',[topping]),/foreign key/);
  });
  it('privacy boundaries reject anonymous helpers and non-admin guarded reads and writes',async()=>{
    await fixture();await role('anon');await order();
    for(const t of ['order_cakes','glaze_recipes','topping_recipes','v_po_cake_combos'])
      await fails(()=>query(`select * from public.${t}`),/permission denied/);
    for(const f of ['ingredient_need_po','_ingredient_need_po'])
      await fails(()=>query(`select * from public.${f}($1)`,[po]),/permission denied/);
    await fails(()=>save('glaze',glaze,[]),/permission denied/);
    await role('authenticated',outsider);
    for(const t of ['order_cakes','glaze_recipes','topping_recipes','v_po_cake_combos'])expect(await query(`select * from public.${t}`)).toEqual([]);
    await fails(()=>query('select * from public.ingredient_need_po($1)',[po]),/BUKAN_ADMIN/);
    await fails(()=>query('select * from public._ingredient_need_po($1)',[po]),/permission denied/);
    await fails(()=>save('glaze',glaze,[]),/BUKAN_ADMIN/);
    await fails(()=>query("insert into public.glazes(slug,name) values('bad','Bad')"),/row-level security/);
    await staff();expect(await scalar('select count(*)::int from public.order_cakes')).toBe(1);
    expect((await query('select * from public.ingredient_need_po($1)',[po])).length).toBe(3);
  });
  it('migration rerun keeps historical receipts, recipe config, reviews and the single 9-arg overload',async()=>{
    await fixture();await role('anon');const receipt=await order();await owner();
    await query("insert into public.reviews(display_name,comment,taste_rating,texture_rating,delivery_rating) values('Test','Review',5,5,5)");
    await db.exec(scope(await read('rakit-cake'),schema));
    expect(await scalar('select count(*)::int from public.reviews')).toBe(1);
    expect(await scalar('select receipt from public.orders')).toEqual(receipt);
    expect(await scalar('select count(*)::int from public.glaze_recipes')).toBe(1);
    const procs=(await db.query("select pronargs from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname=$1 and proname='create_order'",[schema])).rows;
    expect(procs).toEqual([{pronargs:9}]);
    await role('anon');expect(await order()).toEqual(receipt);
  });
  it('preserves legacy proof retry and receipt when the original request predates cake choices',async()=>{
    await fixture();await owner();
    const core=await read('schema');const start=core.indexOf('create or replace function public.create_order(');
    await db.exec(scope(core.slice(start,core.indexOf('end $$;',start)+7),schema));
    await role('anon');const receipt=await order([{menu_id:single,qty:1}]);
    await owner();await db.exec(scope(await read('rakit-cake'),schema));await role('anon');
    expect(await order([{menu_id:single,qty:1}])).toEqual(receipt);
    await fails(()=>order([{menu_id:single,qty:1}],'proof-two.jpg'),/CAKE_TIDAK_LENGKAP/);
  });
  it('validates counts even when menu UUID uses uppercase hexadecimal',async()=>{
    await fixture();await owner();
    const upper='ABCDEFAB-ABCD-4ABC-8ABC-ABCDEFABCDEF';
    await query("insert into public.menu_items(id,slug,name,price,cakes_per_unit) values($1,'upper','Upper',35000,2)",[upper]);
    await role('anon');await fails(()=>order([{menu_id:upper,qty:1,cakes:[cake()]}]),/CAKE_TIDAK_LENGKAP/);
  });
  it('enforces the absolute five-package cap and restricts cake units to Single/Couple',async()=>{
    await fixture();await owner();await query('update public.po_sessions set max_per_order=100');
    await fails(()=>query('update public.menu_items set cakes_per_unit=3'),/check constraint/);
    await role('anon');await fails(()=>order([item(6)]),/MAKS_PER_ORDER:5/);
    const receipt=await order([item(10,couple,5)]);expect(receipt.total).toBe(330000);
  });
  it('migration preserves existing Jomblo/Kembar names and historical cake rows are read-only',async()=>{
    await fixture();await owner();await query("update public.menu_items set name=case slug when 'single' then 'Jomblo' else 'Kembar' end");
    await db.exec(scope(await read('rakit-cake'),schema));
    expect((await query('select name from public.menu_items order by cakes_per_unit')).map(x=>x.name)).toEqual(['Jomblo','Kembar']);
    await role('anon');await order();await staff();
    await fails(()=>query('delete from public.order_cakes'),/permission denied/);
  });
  it('uses the shared stock serialization lock and deterministic ingredient locks',async()=>{
    // PGlite is one connection: verify lock placement, do not claim parallel-session coverage.
    for(const name of ['create_order','finalize_po','adjust_stock','record_purchase','save_recipes','save_cake_option']) {
      const def=await scalar('select pg_get_functiondef(p.oid) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname=$1 and p.proname=$2',[schema,name]);
      expect(def).toContain('pg_advisory_xact_lock(70121)');expect(def).toMatch(/ingredients[\s\S]*for update/);
      if(['create_order','finalize_po'].includes(name))expect(def.indexOf('po_sessions')).toBeLessThan(def.indexOf('pg_advisory_xact_lock(70121)'));
    }
  });
});

it('hosted generator includes Rakit Cake after reviews and before ready-made supplies',async()=>{
  const generator=await readFile(new URL('../scripts/generate-hosted.mjs',import.meta.url),'utf8');
  const sources=[...generator.slice(0,generator.indexOf('let sql=')).matchAll(/\.\.\/supabase\/([\w-]+)\.sql/g)].map(x=>x[1]);
  expect(sources).toEqual(['schema','reviews','customer-reviews','review-links','rakit-cake','ready-cake-supplies']);
});
