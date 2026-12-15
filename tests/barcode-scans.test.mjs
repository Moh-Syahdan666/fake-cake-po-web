import {beforeAll,afterAll,it,expect} from 'vitest';
import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
let db,order,second,owner,driver,other,proof,barcode;
async function as(id){
 await db.exec('reset role');
 await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);
 await db.exec('set role authenticated');
}
async function scan(id=crypto.randomUUID(),value=barcode){
 return (await db.query('select cake_po.scan_order_barcode($1,$2) r',[value,id])).rows[0].r;
}
beforeAll(async()=>{
 db=new PGlite();
 owner=crypto.randomUUID();driver=crypto.randomUUID();other=crypto.randomUUID();order=crypto.randomUUID();second=crypto.randomUUID();proof=crypto.randomUUID();
 await db.exec(`create role anon;create role authenticated;
 create schema auth; create schema storage;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema auth,storage to authenticated,anon;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text,unique(bucket_id,name));
 alter table storage.objects enable row level security; grant select,insert on storage.objects to authenticated;
 `);
 for(const file of ['hosted-schema.sql','courier-deliveries.sql','barcode-status-scans.sql','short-order-barcodes.sql'])await db.exec(await readFile(new URL('../supabase/'+file,import.meta.url),'utf8'));
 await db.query("insert into auth.users values($1,'owner@example.test',now()),($2,'driver@example.test',now()),($3,'other@example.test',now())",[owner,driver,other]);
 await db.query('insert into cake_po.admins values($1)',[owner]);
 await db.query("insert into cake_po.couriers(id,name,email) values($1,'Driver','driver@example.test'),($2,'Other','other@example.test')",[driver,other]);
 const po=(await db.query("insert into cake_po.po_sessions(name,opens_at,closes_at) values('Test',now(),now()+interval '1 day') returning id")).rows[0].id;
 const zone=(await db.query("insert into cake_po.zones(name,fee) values('Test',0) returning id")).rows[0].id;
 for(const [id,code] of [[order,'FC-SCAN-A'],[second,'FC-SCAN-B']])await db.query("insert into cake_po.orders(id,code,po_id,customer_name,wa,zone_id,zone_name,address,delivery_slot,status,subtotal,shipping_fee,total,proof_path,request_payload,receipt) values($1::uuid,$2,$3,'Customer','0',$4,'Test','Test','10','lunas',0,0,0,$1::text,'{}','{}')",[id,code,po,zone]);
 await db.query('insert into cake_po.delivery_assignments(order_id,courier_id,proof_key) values($1,$2,$3)',[order,driver,proof]);
},60000);
afterAll(async()=>{await db?.close();});
it('enforces role checks, order-specific cooldown, retries, delivery scan and photographic completion',async()=>{
 await as(owner);
 const printed=(await db.query('select * from cake_po.print_order_barcodes($1)',[[order,second]])).rows;
 barcode=printed.find(p=>p.order_id===order).barcode;
 expect(barcode).toBe('FC-SCAN-A');
 expect((await db.query('select * from cake_po.print_order_barcodes($1)',[[order]])).rows[0].barcode).toBe(barcode);
 await expect(db.query("select cake_po.advance_status($1)",[order])).rejects.toThrow(/Scan Status/);
 const id=crypto.randomUUID();
 expect((await scan(id)).stage).toBe(1);
 expect((await scan(id)).replayed).toBe(true);
 expect((await scan()).wait_seconds).toBeGreaterThan(0);
 expect((await scan(crypto.randomUUID(),printed.find(p=>p.order_id===second).barcode)).stage).toBe(1);
 await as(other);
 await expect(scan()).rejects.toThrow(/ditugaskan/);
 expect((await db.query('select * from cake_po.orders')).rows).toEqual([]);
 await db.exec('reset role');
 await db.query("update cake_po.order_scan_events set scanned_at=clock_timestamp()-interval '10 minutes 1 second' where order_id=$1",[order]);
 await as(owner);expect((await scan()).stage).toBe(2);
 await as(driver);expect((await scan()).wait_seconds).toBeGreaterThan(0);
 await expect(db.query("insert into storage.objects(bucket_id,name) values('cake-po-delivery-proofs',$1)",[proof+'.jpg'])).rejects.toThrow();
 await db.exec('reset role');
 await db.query("update cake_po.order_scan_events set scanned_at=clock_timestamp()-interval '10 minutes 1 second' where order_id=$1",[order]);
 await as(driver);
 expect((await scan()).stage).toBe(3);
 expect((await scan()).replayed).toBe(true);
 await expect(db.query('select cake_po.finish_delivery($1,$2)',[order,proof])).rejects.toThrow(/foto/);
 await db.query("insert into storage.objects(bucket_id,name) values('cake-po-delivery-proofs',$1)",[proof+'.jpg']);
 await db.query('select cake_po.finish_delivery($1,$2)',[order,proof]);
 await db.query('select cake_po.finish_delivery($1,$2)',[order,proof]);
 expect((await db.query('select status from cake_po.my_deliveries()')).rows[0].status).toBe('selesai');
 await db.exec('reset role;set role anon');
 await expect(db.query('select cake_po.scan_order_barcode($1,$2)',[barcode,crypto.randomUUID()])).rejects.toThrow(/permission/);
});
