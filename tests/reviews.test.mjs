import { describe, it, beforeAll, afterAll, beforeEach, afterEach, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
describe.each(['public','cake_po'])('review policies in %s',schema=>{
  let db;
  const admin='10000000-0000-4000-8000-000000000001';
  const query=(sql,args=[])=>db.query(sql,args);
  const setRole=async(role,id='')=>{await db.exec(`set local role ${role}`);await query("select set_config('request.jwt.claim.sub',$1,true)",[id]);};
  const insert=(name='Pelanggan uji',published=false,taste=4)=>query(`insert into ${schema}.reviews(display_name,comment,taste_rating,texture_rating,delivery_rating,published) values($1,'Ulasan untuk pengujian saja',$2,5,3,$3) returning id`,[name,taste,published]);
  const fails=async(work,pattern)=>{await db.exec('savepoint denied');let caught;try{await work();}catch(e){caught=e;}await db.exec('rollback to savepoint denied;release savepoint denied');expect(caught).toBeTruthy();expect(caught.message).toMatch(pattern);};
  beforeAll(async()=>{
    db=new PGlite();await db.exec(`create role anon nologin;create role authenticated nologin;create schema auth;create schema if not exists ${schema};
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      create table ${schema}.admins(user_id uuid primary key);insert into ${schema}.admins values('${admin}');
      create function ${schema}.is_admin() returns boolean language sql stable security definer set search_path=${schema} as $$select exists(select 1 from ${schema}.admins where user_id=auth.uid())$$;
      revoke execute on function ${schema}.is_admin() from public;grant execute on function ${schema}.is_admin() to authenticated;
      grant usage on schema ${schema},auth to anon,authenticated;grant execute on function auth.uid() to anon,authenticated;`);
    const source=await readFile(new URL('../supabase/reviews.sql',import.meta.url),'utf8');await db.exec(source.replaceAll('public.',schema+'.'));
  },60000);
  afterAll(async()=>await db?.close());beforeEach(async()=>db.exec('begin'));afterEach(async()=>db.exec('rollback'));
  it('shows only published reviews to visitors and hides drafts',async()=>{
    await insert('Tampil',true);await insert('Draf',false);await setRole('anon');
    expect((await query(`select display_name from ${schema}.reviews`)).rows).toEqual([{display_name:'Tampil'}]);
  });
  it('forbids visitor inserts, updates and deletes',async()=>{
    await setRole('anon');await fails(()=>insert(),/permission denied/);
    await fails(()=>query(`update ${schema}.reviews set published=true`),/permission denied/);
    await fails(()=>query(`delete from ${schema}.reviews`),/permission denied/);
  });
  it('signed-in non-admin cannot write or see draft reviews',async()=>{
    await insert('Draf');await setRole('authenticated','10000000-0000-4000-8000-000000000002');
    expect((await query(`select * from ${schema}.reviews`)).rows).toHaveLength(0);await fails(()=>insert(),/row-level security/);
  });
  it('lets owner create, rate, edit, publish, hide and delete',async()=>{
    await setRole('authenticated',admin);const id=(await insert()).rows[0].id;
    await query(`update ${schema}.reviews set published=true,taste_rating=5 where id=$1`,[id]);
    const row=(await query(`select taste_rating,texture_rating,delivery_rating,published from ${schema}.reviews where id=$1`,[id])).rows[0];
    expect(row).toEqual({taste_rating:5,texture_rating:5,delivery_rating:3,published:true});
    await query(`update ${schema}.reviews set published=false where id=$1`,[id]);
    await query(`delete from ${schema}.reviews where id=$1`,[id]);expect((await query(`select * from ${schema}.reviews`)).rows).toHaveLength(0);
  });
  it('enforces real 1–5 star values and nonempty content in the database',async()=>{
    await setRole('authenticated',admin);for(const rating of [0,6])await fails(()=>insert('Pelanggan',false,rating),/check constraint/);
    await fails(()=>insert('   '),/check constraint/);
    await fails(()=>query(`insert into ${schema}.reviews(display_name,comment,taste_rating,texture_rating,delivery_rating) values('Uji',' ',4,4,4)`),/check constraint/);
  });
});
