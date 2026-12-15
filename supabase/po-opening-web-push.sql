create extension if not exists pg_cron;
create extension if not exists pg_net;
create table cake_po.po_push_subscriptions (
 endpoint text primary key, p256dh text not null, auth_key text not null,
 last_po uuid, retry_after timestamptz not null default now()
);
alter table cake_po.po_push_subscriptions enable row level security;
revoke all on cake_po.po_push_subscriptions from public,anon,authenticated;
grant select,insert,update,delete on cake_po.po_push_subscriptions to service_role;

create function cake_po.po_push_config(candidate jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare keys jsonb; token text;
begin
 perform pg_advisory_xact_lock(hashtext('cake_po_webpush_config'));
 select decrypted_secret::jsonb into keys from vault.decrypted_secrets where name='cake_po_vapid';
 if keys is null then
   perform vault.create_secret(candidate::text,'cake_po_vapid'); keys:=candidate;
 end if;
 select decrypted_secret into token from vault.decrypted_secrets where name='cake_po_push_dispatch';
 return keys || jsonb_build_object('dispatch',token);
end $$;

create function cake_po.po_push_claim() returns table(endpoint text,p256dh text,auth_key text,po uuid)
language sql security definer set search_path='' as $$
 with opened as (select id from cake_po.get_public_po_status() where is_open limit 1),
 batch as (select s.endpoint,o.id from cake_po.po_push_subscriptions s cross join opened o
 where s.last_po is distinct from o.id and s.retry_after<=now()
 order by s.retry_after limit 60 for update of s skip locked)
 update cake_po.po_push_subscriptions s set retry_after=now()+interval '5 minutes'
 from batch b where s.endpoint=b.endpoint returning s.endpoint,s.p256dh,s.auth_key,b.id
$$;
revoke all on function cake_po.po_push_config(jsonb),cake_po.po_push_claim() from public,anon,authenticated;
grant execute on function cake_po.po_push_config(jsonb),cake_po.po_push_claim() to service_role;
select vault.create_secret(gen_random_uuid()::text||gen_random_uuid()::text,'cake_po_push_dispatch');
select cron.schedule('fake-cake-po-opening','* * * * *',$job$
 select net.http_post(
 url:='https://YOUR_PROJECT_REF.supabase.co/functions/v1/po-opening/dispatch',
 headers:=jsonb_build_object('Content-Type','application/json','x-dispatch-token',
 (select decrypted_secret from vault.decrypted_secrets where name='cake_po_push_dispatch')),
 body:='{}'::jsonb,timeout_milliseconds:=45000)
 where exists(select 1 from cake_po.po_push_subscriptions s cross join cake_po.get_public_po_status() p
 where p.is_open and s.last_po is distinct from p.id and s.retry_after<=now())
$job$);
notify pgrst,'reload schema';
grant usage on schema cake_po to service_role;
