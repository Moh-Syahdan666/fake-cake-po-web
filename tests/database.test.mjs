import { beforeAll, afterAll, beforeEach, afterEach, describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';

// Real PostgreSQL execution in WASM; isolated from every hosted database.
const ids = {
  admin: '10000000-0000-4000-8000-000000000001',
  user: '10000000-0000-4000-8000-000000000002',
  single: '20000000-0000-4000-8000-000000000001',
  couple: '20000000-0000-4000-8000-000000000002',
  inactive: '20000000-0000-4000-8000-000000000003',
  zone: '30000000-0000-4000-8000-000000000001',
  po: '40000000-0000-4000-8000-000000000001',
};
let db;
const sql = async (text, params = []) => (await db.query(text, params)).rows;
const scalar = async (text, params = []) => Object.values((await sql(text, params))[0])[0];
const as = async (role, uid = '') => {
  await db.exec(`set local role ${role}`);
  await sql("select set_config('request.jwt.claim.sub', $1, true)", [uid]);
};
const admin = () => as('authenticated', ids.admin);
const owner = () => as('postgres', ids.admin);
// Savepoint makes expected SQL errors recoverable while preserving the test's transaction.
async function fails(fn, message) {
  await db.exec('savepoint expected_error');
  let error;
  try { await fn(); } catch (e) { error = e; }
  await db.exec('rollback to savepoint expected_error; release savepoint expected_error');
  expect(error, `Expected SQL error: ${message}`).toBeTruthy();
  expect(error.message).toMatch(message);
}
async function order({ proof = 'proof-one.jpg', name = 'Pelanggan', wa = '081234567890', qty = 1,
  items = [{ menu_id: ids.single, qty }], zone = ids.zone, address = 'Alamat lengkap', slot = '10-12', po = null } = {}) {
  return scalar('select public.create_order($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)',
    [name, wa, zone, address, slot, '', JSON.stringify(items), proof, po]);
}
const orderId = () => scalar('select id from public.orders order by seq limit 1');
const stock = id => scalar('select coalesce(sum(qty),0)::float8 from public.stock_movements where ingredient_id=$1', [id]);
const ingredientInput = (overrides = {}) => ({ id: null, name: 'Tepung', unit: 'g', pack_size: 1000,
  stock: 100, active: true, recipes: [{ menu_id: ids.single, qty_per_unit: 20 }, { menu_id: ids.couple, qty_per_unit: 40 }], ...overrides });
const save = rows => sql('select public.save_recipes($1::jsonb)', [JSON.stringify(rows)]);

describe('database bootstrap, RLS and PRD business rules', () => {
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      create role anon nologin; create role authenticated nologin;
      create schema auth; create schema storage;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth, storage to anon, authenticated;
      grant execute on function auth.uid() to anon, authenticated;
      create table storage.buckets (id text primary key, name text, public boolean,
        file_size_limit bigint, allowed_mime_types text[]);
      create table storage.objects (id uuid primary key default gen_random_uuid(),
        bucket_id text references storage.buckets(id), name text, unique(bucket_id,name));
      alter table storage.objects enable row level security;
      grant select, insert, delete on storage.objects to anon, authenticated;
    `);
    await db.exec(await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
  }, 60000);
  afterAll(async () => { await db?.close(); });
  beforeEach(async () => {
    await db.exec('begin');
    await sql("select set_config('request.jwt.claim.sub', $1, true)", [ids.admin]);
    await sql('insert into auth.users values ($1),($2)', [ids.admin, ids.user]);
    await sql('insert into public.admins values ($1)', [ids.admin]);
  });
  afterEach(async () => { await db.exec('rollback'); });

  async function fixture(quota = 20, max = 5) {
    await sql(`insert into public.menu_items(id,slug,name,price,active) values
      ($1,'single','Single',35000,true),($2,'couple','Couple',65000,true),($3,'hidden','Hidden',1,false)`,
    [ids.single, ids.couple, ids.inactive]);
    await sql("insert into public.zones(id,name,fee) values($1,'Cidahu',5000)", [ids.zone]);
    await sql(`insert into public.po_sessions(id,name,is_active,opens_at,closes_at,quota,max_per_order,slots)
      values($1,'PO test',true,now()-interval '1 hour',now()+interval '1 day',$2,$3,array['10-12'])`, [ids.po, quota, max]);
    await db.exec("insert into storage.objects(bucket_id,name) values ('payment-proofs','proof-one.jpg'),('payment-proofs','proof-two.jpg'),('payment-proofs','proof-three.jpg')");
  }

  it('seeds only empty settings, enables RLS, and keeps internal privileged helpers private', async () => {
    expect(await scalar('select count(*)::int from public.menu_items')).toBe(0);
    expect(await scalar('select count(*)::int from public.ingredients')).toBe(0);
    expect(await sql('select * from public.shop_settings')).toEqual([{id:true,bank_name:'',bank_account:'',bank_holder:'',qris_url:'',admin_wa:''}]);
    expect(await scalar(`select count(*)::int from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relkind='r' and not c.relrowsecurity`)).toBe(0);
    for (const fn of ['po_used(uuid)','assert_admin()','lock_order_po(uuid)','gen_order_code()','guard_expense_final()']) {
      expect(await scalar('select has_function_privilege($1,$2,$3)', ['anon',`public.${fn}`,'EXECUTE'])).toBe(false);
    }
    expect(await scalar("select has_function_privilege('authenticated','public.assert_admin()','EXECUTE')")).toBe(false);
  });

  it('reapplying the same bootstrap preserves narrow grants and default-argument RPC resolution', async () => {
    await db.exec(await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
    for (const fn of ['create_order','bulk_advance']) {
      expect(await scalar("select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=$1",[fn])).toBe(1);
    }
    expect(await scalar("select has_function_privilege('anon','public.create_order(text,text,uuid,text,text,text,jsonb,text,uuid)','EXECUTE')")).toBe(true);
    expect(await scalar("select has_function_privilege('authenticated','public.bulk_advance(uuid,text,uuid,uuid[])','EXECUTE')")).toBe(true);
    expect(await scalar("select has_function_privilege('anon','public.bulk_advance(uuid,text,uuid,uuid[])','EXECUTE')")).toBe(false);
    await fixture(); await as('anon');
    expect(await scalar('select remaining from public.public_po_status')).toBe(20);
    await fails(() => sql('select public.po_used($1)',[ids.po]),/permission denied/);
    // Old callers may omit the new trailing default without creating another overload.
    const receipt = await scalar("select public.create_order('Pelanggan','081234567890',$1,'Alamat lengkap','10-12','',$2::jsonb,'proof-one.jpg')",[ids.zone,JSON.stringify([{menu_id:ids.single,qty:1}])]);
    expect(receipt.total).toBe(40000);
    await fails(() => sql('select * from public.orders'),/permission denied/);
  });

  it('demo seed is opt-in and repeatable without duplicating stock', async () => {
    const seed = await readFile(new URL('../supabase/seed.sql', import.meta.url), 'utf8');
    await db.exec(seed);
    expect(await scalar('select count(*)::int from public.menu_items')).toBe(2);
    expect(await scalar('select count(*)::int from public.zones')).toBe(4);
    expect(await scalar('select count(*)::int from public.ingredients')).toBe(6);
    expect(await scalar('select count(*)::int from public.recipes')).toBe(12);
    expect(await scalar('select count(*)::int from public.stock_movements')).toBe(6);
    await db.exec(seed);
    expect(await scalar('select count(*)::int from public.stock_movements')).toBe(6);
    expect((await sql("select public,file_size_limit,allowed_mime_types from storage.buckets where id='payment-proofs'"))[0])
      .toMatchObject({public:false,file_size_limit:1572864,allowed_mime_types:['image/jpeg','image/png','image/webp']});
  });

  it('anonymous status view works without po_used permission or customer/table access', async () => {
    await fixture(); await as('anon');
    expect(await scalar('select count(*)::int from public.menu_items')).toBe(2);
    expect((await sql('select * from public.public_po_status'))[0]).toMatchObject({remaining:20,used:0,is_open:true,is_active:true,finalized_at:null});
    expect(await scalar('select count(*)::int from public.shop_settings')).toBe(1);
    for (const table of ['orders','order_items','po_sessions','admins','ingredients','recipes','stock_movements','expenses','v_stock','v_po_finance']) {
      await fails(() => sql(`select * from public.${table}`), /permission denied/);
    }
    await fails(() => sql('select public.po_used($1)', [ids.po]), /permission denied/);
  });

  it('authenticated non-admin gets no internal data and cannot call any admin action', async () => {
    await fixture(); await as('authenticated', ids.user);
    for (const table of ['orders','order_items','po_sessions','admins','ingredients','recipes','stock_movements','expenses','v_stock','v_po_finance']) {
      expect(await sql(`select * from public.${table}`)).toEqual([]);
    }
    const calls = [
      ['advance_status($1)', [ids.po]], ['bulk_advance($1, $2)', [ids.po,'baru']],
      ['cancel_order($1)', [ids.po]], ['finalize_po($1)', [ids.po]],
      ['record_purchase($1,1)', [ids.po]], ['adjust_stock($1,1)', [ids.po]],
      ["create_po('x',now(),now()+interval '1 day')", []],
      ['activate_po($1)', [ids.po]], ['close_po_now($1)', [ids.po]], ['save_recipes($1::jsonb)', ['[]']],
    ];
    for (const [q,args] of calls) await fails(() => sql(`select public.${q}`, args), /BUKAN_ADMIN/);
    expect(await sql("update public.shop_settings set bank_name='evil' returning *")).toEqual([]);
    expect(await scalar('select bank_name from public.shop_settings')).toBe('');
  });

  it('even admins cannot directly write orders, recipes, stock, POs, or admin membership', async () => {
    await fixture(); await admin();
    for (const table of ['orders','order_items','recipes','stock_movements','po_sessions','ingredients','admins']) {
      await fails(() => sql(`delete from public.${table}`), /permission denied/);
    }
    await sql("update public.shop_settings set bank_name='Bank asli',bank_account='123',bank_holder='Owner',admin_wa='6281234567890',qris_url='https://example.com/qris.png'");
    await as('anon');
    expect((await sql('select * from public.shop_settings'))[0]).toMatchObject({bank_name:'Bank asli',bank_account:'123',bank_holder:'Owner',admin_wa:'6281234567890'});
    await fails(() => sql("update public.shop_settings set bank_name='evil'"), /permission denied/);
  });

  it('private proof storage permits upload but forbids anonymous reads, replaces and deletes', async () => {
    await fixture(); await as('anon');
    await sql("insert into storage.objects(bucket_id,name) values('payment-proofs','fresh-proof.jpg')");
    expect(await sql('select * from storage.objects')).toEqual([]);
    expect(await sql("delete from storage.objects where name='fresh-proof.jpg' returning *")).toEqual([]);
    await fails(() => sql("update storage.objects set name='changed.jpg'"), /permission denied/);
    await fails(() => sql("insert into storage.objects(bucket_id,name) values('payment-proofs','../bad.jpg')"), /row-level security/);
    await admin(); expect((await sql('select * from storage.objects')).length).toBe(4);
  });

  it('snapshots authoritative menu and shipping totals and replays an identical normalized request', async () => {
    await fixture(); await as('anon');
    const receipt = await order({items:[{menu_id:ids.couple,qty:1},{menu_id:ids.single,qty:2}]});
    expect(receipt).toMatchObject({subtotal:135000,shipping_fee:5000,total:140000,status:'baru'});
    await admin(); const id = await orderId();
    await sql('select public.advance_status($1)', [id]);
    await sql('update public.menu_items set price=1,quota_weight=2');
    await sql('update public.zones set fee=1');
    await sql('select public.close_po_now($1)', [ids.po]);
    await as('anon');
    expect(await order({wa:'+6281234567890',items:[{menu_id:ids.single,qty:1},{menu_id:ids.single,qty:1},{menu_id:ids.couple,qty:1}]})).toEqual(receipt);
    await fails(() => order({name:'Someone else'}), /BUKTI_SUDAH_DIPAKAI/);
    await admin();
    expect(await scalar('select count(*)::int from public.orders')).toBe(1);
    expect(await sql('select qty,unit_price,quota_weight from public.order_items order by unit_price')).toEqual([
      {qty:2,unit_price:35000,quota_weight:1},{qty:1,unit_price:65000,quota_weight:1}]);
  });

  it('friendly errors reject malformed item JSON without leaking PostgreSQL casts', async () => {
    await fixture(); await as('anon');
    for (const items of [null,{},[], 'bad']) await fails(() => order({items}), /ITEM_KOSONG/);
    for (const items of [[null],[{}],[{menu_id:'bad',qty:1}]]) await fails(() => order({items}), /MENU_TIDAK_VALID/);
    for (const qty of [null,0,-1,1.2,'1','oops',{},999999999999]) {
      await fails(() => order({items:[{menu_id:ids.single,qty}]}), /QTY_TIDAK_VALID/);
    }
    await fails(() => order({items:[{menu_id:ids.inactive,qty:1}]}), /MENU_TIDAK_VALID/);
    await fails(() => order({proof:'missing.jpg'}), /BUKTI_WAJIB/);
    await fails(() => order({slot:'wrong'}), /JAM_TIDAK_VALID/);
    await fails(() => order({zone:ids.po}), /ZONA_TIDAK_VALID/);
    await fails(() => order({wa:'12345'}), /WA_TIDAK_VALID/);
  });

  it('enforces quota and per-order limits and returns quota after cancelling diantar', async () => {
    await fixture(2,2); await as('anon');
    await fails(() => order({qty:3}), /MAKS_PER_ORDER:2/);
    await order({qty:2});
    await fails(() => order({proof:'proof-two.jpg',wa:'081234567899'}), /KUOTA_KURANG:0/);
    await admin(); const id = await orderId();
    for (const status of ['lunas','dimasak','diantar','selesai']) expect(await scalar('select public.advance_status($1)',[id])).toBe(status);
    await fails(() => sql('select public.advance_status($1)',[id]), /STATUS_FINAL/);
    await sql('select public.cancel_order($1)', [id]);
    await as('anon'); expect(await scalar('select remaining from public.public_po_status')).toBe(2);
    await order({proof:'proof-two.jpg',qty:2});
  });

  it('limits each normalized WhatsApp to two active orders per PO', async () => {
    await fixture(); await as('anon');
    await order(); await order({proof:'proof-two.jpg',wa:'+6281234567890'});
    await fails(() => order({proof:'proof-three.jpg'}), /BATAS_WA/);
    await admin(); await sql('select public.cancel_order($1)', [await orderId()]);
    await as('anon'); await order({proof:'proof-three.jpg'});
  });

  it('saves recipes and every stock delta atomically; null IDs insert, false deactivates', async () => {
    await fixture(); await admin();
    await save([ingredientInput(),ingredientInput({name:'Susu',stock:55})]);
    const rows = await sql('select * from public.ingredients order by name');
    expect(rows).toHaveLength(2); expect(await scalar('select count(*)::int from public.recipes')).toBe(4);
    const ing = rows.find(x=>x.name==='Tepung');
    await save([ingredientInput({id:ing.id,stock:150,expected_stock:100,recipes:[{menu_id:ids.single,qty_per_unit:25}]})]);
    expect(Number(await stock(ing.id))).toBe(150);
    expect(await scalar("select count(*)::int from public.stock_movements where ingredient_id=$1",[ing.id])).toBe(2);
    await fails(() => save([ingredientInput({id:ing.id,stock:900,expected_stock:150}),ingredientInput({name:'Broken',pack_size:0})]), /RESEP_TIDAK_VALID/);
    expect(Number(await stock(ing.id))).toBe(150);
    expect(await scalar('select qty_per_unit::float8 from public.recipes where ingredient_id=$1',[ing.id])).toBe(25);
    await save([ingredientInput({id:ing.id,stock:null,active:false})]);
    expect(await scalar('select active from public.ingredients where id=$1',[ing.id])).toBe(false);
    expect(await scalar('select count(*)::int from public.recipes where ingredient_id=$1',[ing.id])).toBe(2);
    expect(Number(await stock(ing.id))).toBe(150);
  });

  it('archiving and reactivating preserve recipes, balances, open needs and final consumption', async () => {
    await fixture(); await admin(); await save([ingredientInput({stock:10})]);
    const id = await scalar('select id from public.ingredients');
    const recipes = [{menu_id:ids.single,qty_per_unit:25},{menu_id:ids.couple,qty_per_unit:45}];
    await save([ingredientInput({id,stock:null,recipes})]);
    await as('anon'); await order({qty:2}); await admin();
    await save([ingredientInput({id,stock:null,active:false,recipes})]);
    expect(await scalar('select count(*)::int from public.recipes where ingredient_id=$1',[id])).toBe(2);
    expect(Number(await scalar('select stock from public.v_stock where ingredient_id=$1',[id]))).toBe(10);
    expect((await sql('select need::float8,stock::float8,shortage::float8,packs_to_buy::float8 from public.v_ingredient_status where ingredient_id=$1',[id]))[0])
      .toEqual({need:50,stock:10,shortage:40,packs_to_buy:1});
    await save([ingredientInput({id,stock:null,active:true,recipes})]);
    expect(await scalar('select active from public.ingredients where id=$1',[id])).toBe(true);
    expect(Number(await scalar('select qty_per_unit from public.recipes where ingredient_id=$1 and menu_id=$2',[id,ids.single]))).toBe(25);
    await save([ingredientInput({id,stock:null,active:false,recipes})]);
    expect(await scalar('select public.finalize_po($1)',[ids.po])).toBe(1);
    expect(Number(await scalar("select qty from public.stock_movements where kind='pemakaian' and ingredient_id=$1",[id]))).toBe(-50);
    expect(Number(await scalar('select need from public.v_ingredient_status where ingredient_id=$1',[id]))).toBe(50);
    expect(Number(await scalar('select stock from public.v_stock where ingredient_id=$1',[id]))).toBe(-40);
  });

  it('recipe edits leave stock untouched; edited totals use expected stock and reject stale atomic saves', async () => {
    await fixture(); await admin(); await save([ingredientInput()]);
    const id = await scalar('select id from public.ingredients');
    // A purchase arriving while the form is open must survive a recipe-only save.
    await sql('select public.record_purchase($1,20)',[id]);
    await save([ingredientInput({id,stock:null,name:'New name'})]);
    expect(Number(await stock(id))).toBe(120);
    await fails(() => save([ingredientInput({id,stock:150})]),/STOK_BERUBAH/);
    await fails(() => save([ingredientInput({id,stock:150,expected_stock:100,name:'Wrong name'})]),/STOK_BERUBAH/);
    expect(await scalar('select name from public.ingredients where id=$1',[id])).toBe('New name');
    expect(Number(await stock(id))).toBe(120);
    await save([ingredientInput({id,stock:150,expected_stock:120})]);
    expect(Number(await stock(id))).toBe(150);
    const corrections=await sql("select qty::float8 from public.stock_movements where ingredient_id=$1 and kind='koreksi' order by qty",[id]);
    expect(corrections).toEqual([{qty:30},{qty:100}]);
    await fails(() => save([ingredientInput({id,stock:175,expected_stock:150}),ingredientInput({name:'Broken',stock:null})]),/QTY_TIDAK_VALID/);
    expect(Number(await stock(id))).toBe(150);
  });

  it('checkout binds to the expected PO and retries only the same PO request', async () => {
    await fixture(); await as('anon');
    await fails(() => order({po:ids.zone}),/PO_BERUBAH/);
    const receipt=await order({po:ids.po});
    await admin(); await sql('select public.finalize_po($1)',[ids.po]);
    const next=await scalar("select public.create_po('Next',now()-interval '1 hour',now()+interval '1 day',20,5,array['10-12'])");
    await sql('select public.activate_po($1)',[next]);
    await as('anon');
    expect(await order({po:ids.po})).toEqual(receipt);
    await fails(() => order({po:next}),/BUKTI_SUDAH_DIPAKAI/);
    await fails(() => order({po:ids.po,proof:'proof-two.jpg'}),/PO_BERUBAH/);
    await order({po:next,proof:'proof-two.jpg'});
    await admin();
    expect(await scalar('select count(*)::int from public.orders where po_id=$1',[ids.po])).toBe(1);
    expect(await scalar('select count(*)::int from public.orders where po_id=$1',[next])).toBe(1);
  });

  it('bulk payment uses only displayed IDs and rejects changed selections atomically', async () => {
    await fixture(); await as('anon'); await order(); await admin();
    const displayed=await orderId();
    await as('anon'); await order({proof:'proof-two.jpg'}); await admin();
    const incoming=await scalar('select id from public.orders where id<>$1',[displayed]);
    await fails(() => sql("select public.bulk_advance($1,'baru')",[ids.po]),/PESANAN_BERUBAH/);
    expect(await scalar("select public.bulk_advance($1,'baru',null,$2)",[ids.po,[displayed]])).toBe(1);
    expect(await scalar('select status from public.orders where id=$1',[incoming])).toBe('baru');
    await fails(() => sql("select public.bulk_advance($1,'baru',null,$2)",[ids.po,[displayed,incoming]]),/PESANAN_BERUBAH/);
    expect(await scalar('select status from public.orders where id=$1',[incoming])).toBe('baru');
    await fails(() => sql("select public.bulk_advance($1,'baru',$2,$3)",[ids.po,ids.po,[incoming]]),/PESANAN_BERUBAH/);
    await fails(() => sql("select public.bulk_advance($1,'baru',null,$2)",[ids.po,[incoming,incoming]]),/PESANAN_BERUBAH/);
    await fails(() => sql("select public.bulk_advance($1,'baru',null,$2)",[ids.po,[ids.zone]]),/PESANAN_BERUBAH/);
    await fails(() => sql("select public.bulk_advance($1,'baru',null,$2)",[ids.po,[null]]),/PESANAN_BERUBAH/);
    expect(await scalar("select public.bulk_advance($1,'lunas',null,$2)",[ids.po,[displayed]])).toBe(1);
    expect(await scalar('select status from public.orders where id=$1',[incoming])).toBe('baru');
  });

  it('purchase and correction use a ledger, with exact deltas and atomic expense creation', async () => {
    await fixture(); await admin(); await save([ingredientInput({stock:0})]);
    const id = await scalar('select id from public.ingredients');
    await sql('select public.record_purchase($1,50,$2,10000,$3)', [id,ids.po,'Purchase']);
    expect(Number(await stock(id))).toBe(50);
    expect(await scalar('select sum(amount)::int from public.expenses')).toBe(10000);
    expect(Number(await scalar('select public.adjust_stock($1,35)',[id]))).toBe(-15);
    expect(Number(await scalar('select public.adjust_stock($1,35)',[id]))).toBe(0);
    expect(Number(await stock(id))).toBe(35);
    await fails(() => sql('select public.adjust_stock($1,5)',[ids.po]), /BAHAN_TIDAK_ADA/);
    await fails(() => sql('select public.record_purchase($1,50,$2,-1)',[id,ids.po]), /BIAYA_TIDAK_VALID/);
    expect(Number(await stock(id))).toBe(35);
  });

  it('finalizes usage once, freezes orders and expenses, and preserves history after recipe deletion', async () => {
    await fixture(); await admin(); await save([ingredientInput()]);
    const ing = await scalar('select id from public.ingredients');
    await as('anon'); const receipt=await order({qty:2});
    await order({proof:'proof-two.jpg'});
    await admin(); const orders = await sql('select id from public.orders order by seq');
    await sql('select public.cancel_order($1)',[orders[1].id]);
    await sql('select public.advance_status($1)',[orders[0].id]);
    await sql("insert into public.expenses(po_id,description,amount) values($1,'Kemasan',1000)",[ids.po]);
    expect(Number(await scalar('select need from public.v_ingredient_status where ingredient_id=$1',[ing]))).toBe(40);
    expect(await scalar('select public.finalize_po($1)',[ids.po])).toBe(1);
    expect(Number(await stock(ing))).toBe(60);
    await fails(() => sql('select public.finalize_po($1)',[ids.po]),/SUDAH_FINAL/);
    for (const q of ['advance_status($1)','cancel_order($1)']) await fails(() => sql(`select public.${q}`,[orders[0].id]),/PO_SUDAH_FINAL/);
    await fails(() => sql("select public.bulk_advance($1,'lunas')",[ids.po]),/PO_SUDAH_FINAL/);
    await fails(() => sql("update public.expenses set amount=2 where po_id=$1",[ids.po]),/PO_SUDAH_FINAL/);
    await fails(() => sql('select public.record_purchase($1,5,$2,10)',[ing,ids.po]),/PO_SUDAH_FINAL/);
    const finance = (await sql('select * from public.v_po_finance'))[0];
    expect(Number(finance.omzet_menu)).toBe(70000); expect(Number(finance.omzet_ongkir)).toBe(5000);
    expect(Number(finance.laba_bersih)).toBe(74000);
    await save([ingredientInput({id:ing,stock:null,recipes:[{menu_id:ids.single,qty_per_unit:999}]})]);
    expect(Number(await scalar('select need from public.v_ingredient_status where ingredient_id=$1',[ing]))).toBe(40);
    await save([ingredientInput({id:ing,stock:null,active:false,recipes:[]})]);
    expect(Number(await scalar('select need from public.v_ingredient_status where ingredient_id=$1',[ing]))).toBe(40);
    expect(await scalar("select count(*)::int from public.stock_movements where kind='pemakaian'")).toBe(1);
    await as('anon'); expect(await sql('select * from public.public_po_status')).toEqual([]);
    expect(await order({qty:2})).toEqual(receipt);
  });

  it('PO lifecycle blocks a second active session and handles a future PO finalization safely', async () => {
    await fixture(); await admin();
    const next = await scalar("select public.create_po('Future',now()+interval '1 day',now()+interval '2 days')");
    await fails(() => sql('select public.activate_po($1)',[next]),/PO_LAIN_AKTIF/);
    await sql('select public.close_po_now($1)',[ids.po]);
    await as('anon'); expect(await scalar('select is_open from public.public_po_status')).toBe(false);
    await admin(); await sql('select public.finalize_po($1)',[ids.po]);
    await sql('select public.activate_po($1)',[next]);
    await fails(() => sql('select public.close_po_now($1)',[next]),/PO_BELUM_DIBUKA/);
    expect(await scalar('select public.finalize_po($1)',[next])).toBe(0);
    await fails(() => sql('select public.activate_po($1)',[next]),/SUDAH_FINAL/);
  });

  it('bulk progression advances only the selected stage and zone, exactly one stage', async () => {
    await fixture(); await as('anon'); await order(); await order({proof:'proof-two.jpg'});
    await admin();
    const selected = (await sql('select id from public.orders order by id')).map(o=>o.id);
    expect(await scalar("select public.bulk_advance($1,'baru',$2,$3)",[ids.po,ids.zone,selected])).toBe(2);
    expect(await scalar("select public.bulk_advance($1,'baru',null,$2)",[ids.po,[]])).toBe(0);
    expect(await scalar("select public.bulk_advance($1,'lunas',$2)",[ids.po,ids.po])).toBe(0);
    expect(await scalar("select public.bulk_advance($1,'lunas')",[ids.po])).toBe(2);
    expect(await scalar("select public.bulk_advance($1,'dimasak')",[ids.po])).toBe(2);
    expect(await scalar("select public.bulk_advance($1,'diantar')",[ids.po])).toBe(2);
    await fails(() => sql("select public.bulk_advance($1,'selesai')",[ids.po]),/STATUS_TIDAK_VALID/);
  });
});

