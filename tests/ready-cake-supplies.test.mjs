import { beforeAll, afterAll, beforeEach, afterEach, describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';

const read = n => readFile(new URL(`../supabase/${n}.sql`,import.meta.url),'utf8');
const uid = n => `10000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const admin=uid(1),other=uid(2),single=uid(3),zone=uid(5),po=uid(6);
const scope = (s,schema) => schema==='public' ? s : s.replaceAll('public.','cake_po.')
  .replaceAll('schema public','schema cake_po').replaceAll('search_path = public','search_path = cake_po')
  .replaceAll('payment-proofs','cake-po-payment-proofs').replaceAll('proofs_upload','cake_po_proofs_upload')
  .replaceAll('proofs_admin_read','cake_po_proofs_admin_read').replaceAll('proofs_admin_delete','cake_po_proofs_admin_delete');

for(const schema of ['public','cake_po']) describe(`Ready-made cake supplies / ${schema}`,()=>{
  let db,glaze,topping,originalFunctions;
  const query = async(s,p=[]) => (await db.query(scope(s,schema),p)).rows;
  const scalar = async(s,p=[]) => Object.values((await query(s,p))[0])[0];
  const role = async(r,id='') => {await db.exec(`set local role ${r}`);await db.query("select set_config('request.jwt.claim.sub',$1,true)",[id]);};
  const owner=()=>role('postgres',admin),staff=()=>role('authenticated',admin);
  async function fails(fn,re){
    await db.exec('savepoint expected_error');let e;
    try{await fn();}catch(err){e=err;}
    await db.exec('rollback to savepoint expected_error;release savepoint expected_error');
    expect(e,`expected ${re}`).toBeTruthy();expect(e.message).toMatch(re);
  }
  const save=(kind='glaze',id=glaze,opts={})=>scalar(
    'select public.save_ready_cake_option($1,$2,$3,$4,$5,$6,$7,$8::numeric,$9::numeric,$10::numeric)',
    [kind,id,opts.slug??(kind==='glaze'?'dark':'oreo'),opts.name??(kind==='glaze'?'Dark Coklat':'Oreo'),
      opts.active??true,opts.sort??1,opts.unit??'g',opts.qty===undefined?3:opts.qty,
      opts.stock===undefined?null:opts.stock,opts.expected===undefined?null:opts.expected]);
  const supplies=()=>query('select * from public.admin_ready_cake_supplies()');
  const material=()=>scalar('select ingredient_id from public.ready_cake_supplies where kind=$1 and option_id=$2',['glaze',glaze]);
  const funcs=()=>query("select p.proname,pg_get_functiondef(p.oid) as source from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname=$1 and p.proname in ('create_order','get_public_option_availability','finalize_po') order by p.proname",[schema]);
  const order=(proof='first-proof.jpg')=>scalar(
    "select public.create_order('Nama','081234567890',$1,'Alamat lengkap','10-12','',$2::jsonb,$3,$4)",
    [zone,JSON.stringify([{menu_id:single,qty:1,cakes:[{glaze_id:glaze,topping_id:topping}]}]),proof,po]);
  beforeAll(async()=>{
    db=new PGlite();
    await db.exec(await readFile(new URL('./fixtures/rakit-scaffold.sql',import.meta.url),'utf8'));
    if(schema==='cake_po')await db.exec("create schema cake_po;create table public.legacy_sentinel(note text);insert into public.legacy_sentinel values('untouched');");
    for(const n of ['schema','reviews','customer-reviews','review-links','rakit-cake'])await db.exec(scope(await read(n),schema));
    originalFunctions=await funcs();
    await db.exec(scope(await read('ready-cake-supplies'),schema));
  },60000);
  afterAll(async()=>{await db?.close();});
  beforeEach(async()=>{
    await db.exec('begin');await db.query('insert into auth.users values($1),($2)',[admin,other]);
    await query('insert into public.admins values($1)',[admin]);await owner();
    glaze=await scalar("select id from public.glazes where slug='dark'");
    topping=await scalar("select id from public.toppings where slug='oreo'");
    await staff();
  });
  afterEach(async()=>{await db.exec('rollback');});
  async function orderFixture(){
    await owner();
    await query("insert into public.menu_items(id,slug,name,price,cakes_per_unit) values($1,'single','Jomblo',35000,1)",[single]);
    await query("insert into public.zones(id,name,fee) values($1,'Test zone',5000)",[zone]);
    await query(`insert into public.po_sessions(id,name,is_active,opens_at,closes_at,quota,slots)
      values($1,'Ready supply test',true,now()-interval '1 hour',now()+interval '1 day',20,array['10-12'])`,[po]);
    for(const p of ['first-proof.jpg','second-proof.jpg'])await query("insert into storage.objects(bucket_id,name) values('payment-proofs',$1)",[p]);
    await staff();await save('glaze',glaze,{qty:3,stock:30});await save('topping',topping,{qty:2,stock:2});
  }
  it('installer seeds no mapping, recipe, ingredient or ledger and leaves core functions unchanged',async()=>{
    expect(await supplies()).toEqual([]);
    for(const t of ['ready_cake_supplies','ingredients','glaze_recipes','topping_recipes','stock_movements'])
      expect(await scalar(`select count(*)::int from public.${t}`)).toBe(0);
    expect(await funcs()).toEqual(originalFunctions);
    if(schema==='cake_po'){await owner();expect((await db.query('select note from public.legacy_sentinel')).rows).toEqual([{note:'untouched'}]);}
  });
  it('sets up ready supplies with one material and no manual recipe selection',async()=>{
    expect(await save('glaze',glaze,{qty:3,stock:12,unit:'ml'})).toBe(glaze);
    const rows=await supplies();expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({kind:'glaze',option_id:glaze,unit:'ml'});
    expect(Number(rows[0].stock)).toBe(12);expect(Number(rows[0].qty_per_cake)).toBe(3);
    expect(Object.keys(rows[0]).sort()).toEqual(['kind','option_id','ingredient_id','unit','stock','qty_per_cake'].sort());
    const i=(await query('select name,unit,active,pack_size from public.ingredients'))[0];
    expect(i).toMatchObject({name:'Glaze siap pakai: Dark Coklat [dark]',unit:'ml',active:true});expect(Number(i.pack_size)).toBe(1);
    expect(await scalar('select count(*)::int from public.glaze_recipes where glaze_id=$1',[glaze])).toBe(1);
    expect(await scalar('select count(*)::int from public.stock_movements')).toBe(1);
  });
  it('new option creates atomic metadata, friendly distinct names and exactly one mapping',async()=>{
    const a=await save('glaze',null,{slug:'new-one',name:'Same name',stock:0});
    const b=await save('glaze',null,{slug:'new-two',name:'Same name',stock:0});
    const c=await save('topping',null,{slug:'new-one',name:'Same name',stock:0});
    expect(new Set([a,b,c]).size).toBe(3);
    expect(await scalar('select count(distinct ingredient_id)::int from public.ready_cake_supplies')).toBe(3);
    const names=(await query('select name from public.ingredients order by name')).map(r=>r.name);
    expect(names).toEqual(['Glaze siap pakai: Same name [new-one]','Glaze siap pakai: Same name [new-two]','Topping siap pakai: Same name [new-one]']);
    expect(await scalar('select count(*)::int from public.stock_movements')).toBe(0);
  });
  it('new setup requires explicit stock; invalid metadata rolls everything back',async()=>{
    await fails(()=>save(),/STOK_WAJIB/);
    await fails(()=>save('glaze',null,{slug:'bad slug',stock:3}),/PILIHAN_TIDAK_VALID/);
    await fails(()=>save('glaze',glaze,{name:'',stock:3}),/PILIHAN_TIDAK_VALID/);
    expect(await supplies()).toEqual([]);expect(await scalar('select count(*)::int from public.ingredients')).toBe(0);
  });
  it('zero initial stock records no movement and allows unit choice before use',async()=>{
    await save('glaze',glaze,{stock:0,unit:'g'});expect(await scalar('select count(*)::int from public.stock_movements')).toBe(0);
    await save('glaze',glaze,{unit:'pcs',qty:1});expect((await supplies())[0].unit).toBe('pcs');
  });
  it('validates four units, finite bounded quantities, and finite bounded stock',async()=>{
    for(const unit of ['kg','l','box',''])await fails(()=>save('glaze',glaze,{unit,stock:0}),/SATUAN_TIDAK_VALID/);
    for(const qty of [0,-1,null,'NaN','Infinity','-Infinity',1000001])await fails(()=>save('glaze',glaze,{qty,stock:0}),/QTY_TIDAK_VALID/);
    for(const stock of [-1,'NaN','Infinity','-Infinity',1000000001])await fails(()=>save('glaze',glaze,{stock}),/STOK_TIDAK_VALID/);
    const ids=[];
    for(const unit of ['g','ml','pcs','keping'])ids.push(await save('topping',null,{unit,slug:`unit-${unit}`,stock:0,qty:0.25}));
    expect(ids).toHaveLength(4);
    await save('glaze',glaze,{stock:1000000000,qty:1000000});
    expect(Number((await supplies()).find(r=>r.option_id===glaze).stock)).toBe(1000000000);
  });
  it('public availability uses supplied stock and per-cake quantity; depletion rejects order',async()=>{
    await orderFixture();await role('anon');
    expect((await query('select available,remaining_cakes from public.public_option_availability where id=$1',[topping]))[0].available).toBe(true);
    expect((await order()).total).toBe(40000);
    expect((await query('select available from public.public_option_availability where id=$1',[topping]))[0].available).toBe(false);
    await fails(()=>order('second-proof.jpg'),/PILIHAN_HABIS/);
    await staff();expect(await scalar('select count(*)::int from public.order_cakes')).toBe(1);
  });
  it('finalization consumes configured quantities once and stale unedited stock preserves the ledger',async()=>{
    await orderFixture();await role('anon');await order();await staff();
    expect(await scalar('select public.finalize_po($1)',[po])).toBe(2);
    const rows=await supplies();expect(Number(rows.find(r=>r.kind==='glaze').stock)).toBe(27);
    expect(Number(rows.find(r=>r.kind==='topping').stock)).toBe(0);
    await save('glaze',glaze,{stock:null,expected:30,name:'Renamed glaze',qty:4});
    expect(Number((await supplies()).find(r=>r.kind==='glaze').stock)).toBe(27);
    await save('glaze',glaze,{stock:30,expected:30,qty:4}); // echoed but not edited
    expect(Number((await supplies()).find(r=>r.kind==='glaze').stock)).toBe(27);
    await fails(()=>save('glaze',glaze,{stock:40,expected:30}),/STOK_BERUBAH/);
    await fails(()=>query('select public.finalize_po($1)',[po]),/SUDAH_FINAL/);
    expect(Number(await scalar("select need from public.v_ingredient_status where po_id=$1 and ingredient_id=$2",[po,await material()]))).toBe(3);
  });
  it('edited stock checks expected balance and records only its delta atomically',async()=>{
    await save('glaze',glaze,{stock:10});const ing=await material();
    await query('select public.adjust_stock($1,8)',[ing]);
    await fails(()=>save('glaze',glaze,{stock:15,expected:10,name:'Must rollback',qty:7}),/STOK_BERUBAH/);
    expect(await scalar('select name from public.glazes where id=$1',[glaze])).toBe('Dark Coklat');
    expect(Number((await supplies())[0].qty_per_cake)).toBe(3);
    await fails(()=>save('glaze',glaze,{stock:15}),/STOK_BERUBAH/);
    await save('glaze',glaze,{stock:15,expected:8});expect(Number((await supplies())[0].stock)).toBe(15);
    expect((await query('select qty from public.stock_movements where ingredient_id=$1',[ing])).map(r=>Number(r.qty)).sort((a,b)=>a-b)).toEqual([-2,7,10]);
  });
  it('unit conversion is rejected after any movement even if stock returns to zero',async()=>{
    await save('glaze',glaze,{stock:10});const ing=await material();await query('select public.adjust_stock($1,0)',[ing]);
    await fails(()=>save('glaze',glaze,{unit:'ml'}),/SATUAN_TIDAK_BISA_DIUBAH/);
    expect((await supplies())[0].unit).toBe('g');
  });
  it('updates friendly ingredient name with option metadata and preserves pack size',async()=>{
    await save('glaze',glaze,{stock:0});const ing=await material();
    await owner();await query('update public.ingredients set pack_size=500 where id=$1',[ing]);await staff();
    await save('glaze',glaze,{slug:'dark-new',name:'New display'});
    expect((await query('select name,pack_size from public.ingredients where id=$1',[ing]))[0].name).toBe('Glaze siap pakai: New display [dark-new]');
    expect(Number(await scalar('select pack_size from public.ingredients where id=$1',[ing]))).toBe(500);
  });
  it('preserves legacy recipes without mapping and explicitly requires conversion',async()=>{
    await owner();await query("insert into public.ingredients(id,name) values($1,'Legacy ready material'),($2,'Other material')",[uid(90),uid(91)]);
    await query('insert into public.glaze_recipes values($1,$2,3)',[glaze,uid(90)]);await staff();
    await fails(()=>save('glaze',glaze,{stock:10}),/PILIHAN_PERLU_KONVERSI/);
    await owner();await query('insert into public.glaze_recipes values($1,$2,2)',[glaze,uid(91)]);await staff();
    await fails(()=>save('glaze',glaze,{stock:10}),/PILIHAN_PERLU_KONVERSI/);
    expect(await scalar('select count(*)::int from public.glaze_recipes')).toBe(2);
    expect(await supplies()).toEqual([]);expect(await scalar('select count(*)::int from public.stock_movements')).toBe(0);
  });
  it('rejects inconsistent or shared mapped materials instead of overwriting real recipes',async()=>{
    await save('glaze',glaze,{stock:10});const ing=await material();
    await owner();await query('insert into public.topping_recipes values($1,$2,1)',[topping,ing]);await staff();
    await fails(()=>save('glaze',glaze,{qty:4}),/PILIHAN_PERLU_KONVERSI/);
    await owner();await query('delete from public.topping_recipes');await query('delete from public.glaze_recipes');await staff();
    await fails(()=>save('glaze',glaze,{qty:4}),/PILIHAN_PERLU_KONVERSI/);
    expect(await supplies()).toEqual([]);
  });
  it('admin RPCs and mapping deny anon and non-admin; direct writes stay revoked',async()=>{
    await save('glaze',glaze,{stock:10});await role('anon');
    await fails(()=>supplies(),/permission denied/);await fails(()=>save(),/permission denied/);
    await fails(()=>query('select * from public.ready_cake_supplies'),/permission denied/);
    await role('authenticated',other);expect(await query('select * from public.ready_cake_supplies')).toEqual([]);
    await fails(()=>supplies(),/BUKAN_ADMIN/);await fails(()=>save(),/BUKAN_ADMIN/);
    await staff();await fails(()=>query('delete from public.ready_cake_supplies'),/permission denied/);
    expect(await supplies()).toHaveLength(1);
  });
  it('installer rerun preserves configuration and ledger and never modifies order functions',async()=>{
    await save('glaze',glaze,{stock:10});const before=await supplies();await owner();
    await db.exec(scope(await read('ready-cake-supplies'),schema));await staff();
    expect(await supplies()).toEqual(before);expect(await scalar('select count(*)::int from public.stock_movements')).toBe(1);
    expect(await funcs()).toEqual(originalFunctions);
    const def=await scalar("select pg_get_functiondef(p.oid) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname=$1 and proname='save_ready_cake_option'",[schema]);
    expect(def.indexOf('pg_advisory_xact_lock(70121)')).toBeLessThan(def.indexOf('ingredients order by id for update'));
  });
});

it('hosted generator appends the ready-made supply installer last',async()=>{
  const s=await readFile(new URL('../scripts/generate-hosted.mjs',import.meta.url),'utf8');
  const files=[...s.slice(0,s.indexOf('let sql=')).matchAll(/\.\.\/supabase\/([\w-]+)\.sql/g)].map(m=>m[1]);
  expect(files.at(-2)).toBe('rakit-cake');expect(files.at(-1)).toBe('ready-cake-supplies');
});
