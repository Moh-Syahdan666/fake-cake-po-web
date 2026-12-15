// Run: node scripts/test-rakit-concurrency.mjs
// Uses only the named disposable Docker container, no published ports or volumes.
// Six real PostgreSQL races: three passes each in public and cake_po.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

const name = 'fake-cake-rakit-test-20261129';
const image = 'public.ecr.aws/supabase/postgres:17.6.1.171';
const label = 'fake-cake.rakit-concurrency-owner';
const owner = randomUUID();
const database = 'rakit_concurrency';
const root = new URL('../', import.meta.url);
const fixture = file => readFile(new URL(`tests/fixtures/${file}`, root),'utf8');
const read = file => readFile(new URL(`supabase/${file}.sql`, root),'utf8');
const results = [];
let containerId;

function launch(args, { input='', env=process.env, timeout=30000 }={}) {
  const child = spawn('docker', args, { shell:false, windowsHide:true, env,
    stdio:['pipe','pipe','pipe'] });
  const state = { stdout:'', stderr:'', finished:false, code:null };
  child.stdout.on('data', b => { state.stdout += b.toString(); });
  child.stderr.on('data', b => { state.stderr += b.toString(); });
  child.stdin.on('error', () => {}); // Preserve useful Docker errors if stdin closes early.
  const timer = setTimeout(() => { state.stderr += '\nDocker command timed out';child.kill(); }, timeout);
  const done = new Promise(resolve => {
    child.on('error', e => { state.stderr += e.message; });
    child.on('close', code => { clearTimeout(timer);state.finished=true;state.code=code;resolve(state); });
  });
  child.stdin.end(input);
  return { state, done };
}
async function checked(args, options) {
  const r=await launch(args,options).done;
  if(r.code!==0) throw new Error(`Docker command failed (${r.code}): ${r.stderr.trim()}`);
  return r.stdout.trim();
}
const sqlArgs = app => ['exec','-i','-e',`PGAPPNAME=${app}`,name,
  'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-h','/tmp','-U','postgres','-d',database];
const sql = (input, app='rakit-observer') => checked(sqlArgs(app), {input});
const json = async input => JSON.parse((await sql(input)).split(/\r?\n/).filter(Boolean).at(-1));
const scope = (text,schema) => schema==='public' ? text : text.replaceAll('public.','cake_po.')
  .replaceAll('schema public','schema cake_po').replaceAll('search_path = public','search_path = cake_po')
  .replaceAll('payment-proofs','cake-po-payment-proofs').replaceAll('proofs_upload','cake_po_proofs_upload')
  .replaceAll('proofs_admin_read','cake_po_proofs_admin_read').replaceAll('proofs_admin_delete','cake_po_proofs_admin_delete');
async function until(fn, timeout, message) {
  const end=Date.now()+timeout;
  while(Date.now()<end) { if(await fn())return;await delay(25); }
  throw new Error(message);
}
function order(schema, proof) {
  return scope(`select 'ORDER_OK:' || public.create_order(
    'Concurrency customer','081234567890','10000000-0000-4000-8000-000000000005',
    'Isolated test address','10-12','',
    jsonb_build_array(jsonb_build_object('menu_id','10000000-0000-4000-8000-000000000003',
      'qty',1,'cakes',jsonb_build_array(jsonb_build_object(
        'glaze_id',(select id from public.glazes where slug='dark'),
        'topping_id',(select id from public.toppings where slug='oreo'))))),
    '${proof}','10000000-0000-4000-8000-000000000006')::text;`,schema);
}
async function race(schema, pass) {
  await sql(scope(await fixture('rakit-stock.sql'),schema));
  const prefix=`rakit-${schema}-${pass}`;
  const start=Date.now();
  const first=launch(sqlArgs(`${prefix}-first`), {input:`begin;
    set local statement_timeout='8s';set local lock_timeout='5s';set local role anon;
    select 'FIRST_PID:'||pg_backend_pid();
    ${order(schema,'rakit-first.jpg')}
    select 'FIRST_INSERTED';select pg_sleep(1);commit;`});
  await until(() => {
    if(first.state.finished && !first.state.stdout.includes('FIRST_INSERTED'))
      throw new Error(`First order failed: ${first.state.stderr}`);
    return first.state.stdout.includes('FIRST_INSERTED');
  }, 10000, 'First order never reached its uncommitted hold point');
  const firstPid=Number(first.state.stdout.match(/FIRST_PID:(\d+)/)?.[1]);
  assert.ok(firstPid>0,'First backend PID missing');
  const secondStart=Date.now();
  const second=launch(sqlArgs(`${prefix}-second`), {input:`begin;
    set local statement_timeout='8s';set local lock_timeout='5s';set local role anon;
    select 'SECOND_PID:'||pg_backend_pid();
    ${order(schema,'rakit-second.jpg')}
    commit;`});
  let blocking;
  // This observer is a third live connection. Capture actual server wait evidence,
  // not elapsed-time inference or a source-code assertion about lock placement.
  await until(async()=> {
    const rows=await json(`select coalesce(jsonb_agg(jsonb_build_object(
      'pid',pid,'blocked_by',pg_blocking_pids(pid),'wait_event_type',wait_event_type,
      'wait_event',wait_event)), '[]'::jsonb)
      from pg_stat_activity where application_name='${prefix}-second'
        and ${firstPid}=any(pg_blocking_pids(pid));`);
    if(rows.length) { blocking=rows[0];return true; }
    if(second.state.finished)throw new Error(`Second session finished without observed blocking: ${second.state.stderr}`);
    return false;
  }, 3000, 'No live blocking observed while first transaction held its order');
  const [a,b]=await Promise.all([first.done,second.done]);
  const secondMs=Date.now()-secondStart;
  assert.equal(a.code,0,`First transaction must commit: ${a.stderr}`);
  assert.notEqual(b.code,0,'Second transaction must fail after the first commits');
  assert.match(b.stderr,/PILIHAN_HABIS/);
  assert.equal((a.stdout.match(/ORDER_OK:/g)||[]).length,1);
  assert.equal((b.stdout.match(/ORDER_OK:/g)||[]).length,0);
  assert.equal(blocking.wait_event_type,'Lock');
  assert.ok(blocking.blocked_by.includes(firstPid));
  assert.notEqual(blocking.pid,firstPid,'Must use separate PostgreSQL backends');
  const state=await json(scope(`select jsonb_build_object(
    'orders',(select count(*) from public.orders),
    'order_cakes',(select count(*) from public.order_cakes),
    'order_items',(select count(*) from public.order_items),
    'winner_proof',(select proof_path from public.orders limit 1),
    'topping_stock',(select stock from public.v_stock where ingredient_id='10000000-0000-4000-8000-000000000009'),
    'topping_need',(select need from public._ingredient_need_po('10000000-0000-4000-8000-000000000006') where ingredient_id='10000000-0000-4000-8000-000000000009'),
    'available',(select available from public.public_option_availability where slug='oreo'),
    'remaining_cakes',(select remaining_cakes from public.public_option_availability where slug='oreo'),
    'negative_reservations',(select count(*) from public.v_stock s
      left join (select n.ingredient_id,sum(n.need) as need from public.po_sessions p
        cross join lateral public._ingredient_need_po(p.id) n where p.finalized_at is null group by 1) r
      on r.ingredient_id=s.ingredient_id where s.stock-coalesce(r.need,0)<0));`,schema));
  assert.equal(state.orders,1);assert.equal(state.order_cakes,1);assert.equal(state.order_items,1);
  assert.equal(state.winner_proof,'rakit-first.jpg');assert.equal(state.topping_stock,2);
  assert.equal(state.topping_need,2);assert.equal(state.available,false);
  assert.equal(state.remaining_cakes,0);assert.equal(state.negative_reservations,0);
  const evidence={schema,pass,first_pid:firstPid,second_pid:blocking.pid,
    wait_event_type:blocking.wait_event_type,wait_event:blocking.wait_event,
    blocked_by:blocking.blocked_by,successes:1,rejections:1,error:'PILIHAN_HABIS',
    second_ms:secondMs,total_ms:Date.now()-start,...state};
  results.push(evidence);console.log(`PASS ${JSON.stringify(evidence)}`);
}

try {
  const existing=await checked(['ps','-aq','--filter',`name=^/${name}$`]);
  assert.equal(existing,'',`Refusing to touch an existing container named ${name}`);
  const imageId=await checked(['image','inspect',image,'--format','{{.Id}}']);
  console.log(`Cached image: ${imageId}`);
  const password=randomBytes(32).toString('hex');
  containerId=await checked(['run','--detach','--pull=never','--name',name,
    '--label',`${label}=${owner}`,'--network','none','--no-healthcheck','--user','postgres',
    '--env','POSTGRES_PASSWORD','--entrypoint','/bin/sh',image,'-ec',
    'umask 077; printf %s "$POSTGRES_PASSWORD" > /tmp/rakit-password; '+
    'initdb -D /tmp/rakit-pg -U postgres --locale=C --encoding=UTF8 '+
    '--auth-local=trust --auth-host=scram-sha-256 --pwfile=/tmp/rakit-password; '+
    'rm /tmp/rakit-password; exec postgres -D /tmp/rakit-pg -k /tmp -c listen_addresses='],
    {env:{...process.env,POSTGRES_PASSWORD:password}});
  const isolation=JSON.parse(await checked(['inspect',name,'--format','{{json .}}']));
  assert.equal(isolation.Id,containerId);assert.equal(isolation.Config.Labels[label],owner);
  assert.equal(isolation.HostConfig.NetworkMode,'none');assert.equal(isolation.Mounts.length,0);
  assert.equal(Object.keys(isolation.HostConfig.PortBindings??{}).length,0);
  await until(async()=> (await launch(['exec',name,'pg_isready','-h','/tmp','-U','postgres']).done).code===0,
    30000,'Disposable PostgreSQL did not become ready');
  await checked(['exec',name,'createdb','-h','/tmp','-U','postgres',database]);
  console.log(`PostgreSQL: ${await sql('select version();')}`);
  console.log('Isolation verified: network=none, mounts=0, published ports=0.');
  await sql(await fixture('rakit-scaffold.sql'));
  const sources=await Promise.all(['schema','reviews','customer-reviews','review-links','rakit-cake'].map(read));
  for(const schema of ['public','cake_po']) {
    if(schema==='cake_po')await sql('create schema cake_po;revoke create on schema cake_po from public,anon,authenticated;');
    for(const source of sources)await sql(scope(source,schema));
    for(let pass=1;pass<=3;pass++)await race(schema,pass);
  }
  console.log(`PASS: ${results.length} real concurrent-session races; one committed order and one PILIHAN_HABIS per pass.`);
} finally {
  if(containerId) {
    // Guard both immutable ID and per-run ownership label before deleting by name.
    const state=JSON.parse(await checked(['inspect',name,'--format','{{json .}}']));
    assert.equal(state.Id,containerId,'Container identity changed; refusing cleanup');
    assert.equal(state.Config.Labels[label],owner,'Container ownership changed; refusing cleanup');
    await checked(['rm','--force',name]);
    assert.equal(await checked(['ps','-aq','--filter',`name=^/${name}$`]),'');
    console.log(`Removed only disposable container ${name}.`);
  }
}
