import {createClient} from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const db = createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{db:{schema:'cake_po'},auth:{persistSession:false}});
const headers = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, apikey, x-client-info, content-type','Access-Control-Allow-Methods':'GET, POST, OPTIONS','Cache-Control':'no-store'};
const reply = (data:unknown,status=200)=>Response.json(data,{status,headers});
let cached:Promise<any>|undefined;
function config(){
  if(!cached) cached=db.rpc('po_push_config',{candidate:webpush.generateVAPIDKeys()}).then(({data,error})=>{
    if(error){cached=undefined;throw error;}return data;
  });
  return cached;
}
function allowedEndpoint(raw:string){
  try {
    const u=new URL(raw);
    return u.protocol==='https:' && !u.port && !u.username && !u.password && !u.hash && u.pathname.length>1 &&
      ['fcm.googleapis.com','updates.push.services.mozilla.com','web.push.apple.com','notify.windows.com'].some(host=>u.hostname===host || ((host==='notify.windows.com'||host==='web.push.apple.com')&&u.hostname.endsWith('.'+host)));
  }catch{return false;}
}
Deno.serve(async req=>{
  if(req.method==='OPTIONS')return new Response(null,{headers});
  try{
    const path=new URL(req.url).pathname.split('/').pop();
    if(req.method==='GET' && path==='key')return reply({publicKey:(await config()).publicKey});
    if(req.method!=='POST')return reply({},405);
    if(path==='dispatch'){
      const token=req.headers.get('x-dispatch-token');
      if(!token)return reply({},403);
      const keys=await config();
      if(token!==keys.dispatch)return reply({},403);
      const {data,error}=await db.rpc('po_push_claim');if(error)throw error;
      await Promise.all((data||[]).map(async s=>{
        try{
          await webpush.sendNotification({endpoint:s.endpoint,keys:{auth:s.auth_key,p256dh:s.p256dh}},JSON.stringify({po:s.po}),{
            TTL:60,timeout:9000,vapidDetails:{subject:'https://www.instagram.com/souffle_fakecake/',publicKey:keys.publicKey,privateKey:keys.privateKey}
          });
          const result=await db.from('po_push_subscriptions').update({last_po:s.po}).eq('endpoint',s.endpoint);
          if(result.error)throw result.error;
        }catch(e){
          if(e.statusCode===410 || e.statusCode===404)await db.from('po_push_subscriptions').delete().eq('endpoint',s.endpoint);
        }
      }));
      return reply({processed:data?.length||0});
    }
    if(!['subscribe','unsubscribe'].includes(path||''))return reply({},404);
    const raw=await req.text();if(raw.length>4096)return reply({},413);
    const {endpoint,keys}=JSON.parse(raw);
    if(typeof endpoint!=='string'||endpoint.length>2048||!allowedEndpoint(endpoint)||!/^[-_\w]{22}$/.test(keys?.auth)||!/^[-_\w]{87}$/.test(keys?.p256dh))return reply({},400);
    if(path==='unsubscribe'){
      const {error}=await db.from('po_push_subscriptions').delete().eq('endpoint',endpoint).eq('auth_key',keys.auth);
      if(error)throw error;
    }else{
      const {error}=await db.from('po_push_subscriptions').upsert({endpoint,auth_key:keys.auth,p256dh:keys.p256dh},{onConflict:'endpoint',ignoreDuplicates:true});
      if(error)throw error;
    }
    return reply({ok:true});
  }catch{return reply({error:'Layanan notifikasi belum tersedia.'},503);}
});
