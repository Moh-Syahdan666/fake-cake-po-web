import {useEffect,useRef,useState,type FormEvent} from 'react';
import {createClient,type SupabaseClient} from '@supabase/supabase-js';
import {compressProof} from '../lib/proof';
import {waLink} from '../lib/format';
import './admin.css';
import BarcodeScanner from '../components/BarcodeScanner';
import DeliveryCamera from '../components/DeliveryCamera';

const bucket='cake-po-delivery-proofs';
type Stop={order_id:string;code:string;customer_name:string;wa:string;address:string;zone_name:string;delivery_slot:string;items:string;status:string;proof_key:string;received_at:string|null};
export function PhotoLink({db,photoKey}:{db:SupabaseClient;photoKey:string}){
  const [url,setUrl]=useState(''),[error,setError]=useState('');
  useEffect(()=>{if(!url)return;const timer=setTimeout(()=>setUrl(''),55000);return()=>clearTimeout(timer);},[url]);
  async function show(){
    const result=await db.storage.from(bucket).createSignedUrl(photoKey+'.jpg',60);
    if(result.error)setError('Foto belum bisa dibuka.');else {setUrl(result.data.signedUrl);setError('');}
  }
  return <div>{url?<img src={url} alt="Bukti pesanan diterima" style={{maxWidth:'100%',maxHeight:320}}/>:<button type="button" className="secondary" onClick={()=>void show()}>Lihat foto bukti</button>}{error&&<p role="alert">{error}</p>}</div>;
}
function StopCard({stop,db,refresh,scanned}:{stop:Stop;db:SupabaseClient;refresh:()=>Promise<void>;scanned:boolean}){
  const [file,setFile]=useState<File|null>(null),[busy,setBusy]=useState(false),[saved,setSaved]=useState(false),[error,setError]=useState('');
  const path=stop.proof_key+'.jpg';
  useEffect(()=>{let current=true;if(stop.status==='diantar')void db.storage.from(bucket).exists(path).then(({data})=>{if(current)setSaved(data===true);});return()=>{current=false;};},[db,path,stop.status]);
  async function finish(){
    if(busy||!scanned)return;setBusy(true);setError('');
    try{
      if(!saved){
        if(!file)throw new Error('Pilih foto bukti terlebih dahulu.');
        const blob=await compressProof(file);
        const upload=await db.storage.from(bucket).upload(path,blob,{contentType:'image/jpeg',upsert:false});
        if(upload.error && !(await db.storage.from(bucket).exists(path)).data)throw new Error('Unggah foto gagal. Coba lagi.');
        setSaved(true);
      }
      const result=await db.rpc('finish_delivery',{p_order:stop.order_id,p_key:stop.proof_key});
      if(result.error)throw result.error;
      await refresh();
    }catch(e){setError(e instanceof Error?e.message:'Konfirmasi gagal. Muat ulang tugas lalu coba lagi.');}
    finally{setBusy(false);}
  }
  return <article className="card stack"><div className="row"><strong>{stop.code}</strong><span className="badge">{stop.received_at?'Diterima':stop.status==='diantar'?'Dalam pengantaran':'Menunggu keberangkatan'}</span></div>
    <h2>{stop.customer_name}</h2><p>{stop.zone_name} · {stop.delivery_slot}</p><p style={{whiteSpace:'pre-line'}}>{stop.address}</p><p>{stop.items}</p>
    {stop.received_at?<PhotoLink db={db} photoKey={stop.proof_key}/>:<a href={waLink(stop.wa,'Halo, saya kurir Fake Cake untuk pesanan '+stop.code+'.')} target="_blank" rel="noreferrer">Hubungi penerima</a>}
    {stop.status==='diantar'&&scanned&&<>{saved?<p>Foto sudah tersimpan.</p>:<DeliveryCamera disabled={busy} onPhoto={setFile}/>}
    <button disabled={busy||(!saved&&!file)} onClick={()=>void finish()}>{busy?'Menyimpan…':'Kirim bukti & selesaikan'}</button></>}
    {error&&<p role="alert">{error}</p>}</article>;
}
export default function Courier(){
  const [db]=useState(()=>createClient(import.meta.env.VITE_SUPABASE_URL,import.meta.env.VITE_SUPABASE_ANON_KEY,{db:{schema:import.meta.env.VITE_SUPABASE_DB_SCHEMA||'public'},auth:{storageKey:'fake-cake-courier-'+crypto.randomUUID(),persistSession:false,detectSessionInUrl:false}}));
  const [signed,setSigned]=useState(false),[register,setRegister]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[stops,setStops]=useState<Stop[]>([]);
  const [email,setEmail]=useState('');
  const [registered,setRegistered]=useState(false);
  const [needsConfirmation,setNeedsConfirmation]=useState(false);
  const [canResend,setCanResend]=useState(false);
  const [scanBusy,setScanBusy]=useState(false),[scanned,setScanned]=useState<{id:string;key:string}|null>(null),[scanMessage,setScanMessage]=useState('');
  const scanRequest=useRef<{barcode:string;id:string}|null>(null),scanLock=useRef(false);
  async function scan(barcode:string,retry=false){
    if(scanLock.current)return;scanLock.current=true;setScanBusy(true);setScanned(null);setScanMessage('');
    if(!retry)scanRequest.current={barcode,id:crypto.randomUUID()};
    try{
      const r=await db.rpc('scan_order_barcode',{p_barcode:barcode,p_request:scanRequest.current!.id});
      if(r.error)throw r.error;
      scanRequest.current=null;
      if(r.data.wait_seconds){setScanMessage('Tunggu '+Math.ceil(r.data.wait_seconds/60)+' menit lagi sebelum scan pesanan '+r.data.code);return;}
      await refresh();
      if(r.data.stage===3&&!r.data.done){
        const tasks=await db.rpc('my_deliveries');if(tasks.error)throw tasks.error;
        const stop=(tasks.data as Stop[]).find(s=>s.order_id===r.data.order_id);
        if(!stop)throw new Error('Penugasan tidak ditemukan. Muat ulang tugas.');
        setStops(tasks.data);setScanned({id:stop.order_id,key:stop.proof_key});
        setScanMessage('Scan diterima. Periksa detail, ambil foto lalu konfirmasi.');
      }else setScanMessage('Status pesanan: '+r.data.status);
    }catch(e){setScanMessage(typeof e==='object'&&e&&'message' in e?String(e.message):'Scan gagal. Coba lagi.');}
    finally{scanLock.current=false;setScanBusy(false);}
  }
  const generation=useRef(0);
  function openLogin(){
    setRegistered(false);setRegister(false);setMessage('');setCanResend(needsConfirmation);
  }
  async function resend(){
    if(busy)return;
    setBusy(true);setMessage('');
    try{
      const {error}=await db.auth.resend({type:'signup',email:email.trim().toLowerCase()});
      if(error)throw error;
      setMessage('Permintaan terkirim. Periksa kotak masuk atau folder spam.');
    }catch{setMessage('Email belum berhasil dikirim ulang. Tunggu sebentar lalu coba lagi.');}
    finally{setBusy(false);}
  }
  useEffect(()=>{const {data}=db.auth.onAuthStateChange((event)=>{if(event==='SIGNED_OUT'){generation.current++;setSigned(false);setStops([]);setScanned(null);scanRequest.current=null;setScanMessage('');}});return()=>{generation.current++;data.subscription.unsubscribe();void db.auth.stopAutoRefresh();void db.auth.signOut({scope:'local'});};},[db]);
  async function refresh(){
    const version=generation.current;
    const {data,error}=await db.rpc('my_deliveries');
    if(version!==generation.current)return;
    if(error){setStops([]);setMessage('Tugas belum berhasil dimuat. Coba muat ulang.');return;}
    setStops(data??[]);setMessage('');
  }
  useEffect(()=>{if(!signed)return;const timer=setInterval(()=>void refresh(),30000);return()=>clearInterval(timer);},[signed]);
  async function login(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(busy)return;setBusy(true);setMessage('');
    const form=new FormData(e.currentTarget),credentials={email:email.trim().toLowerCase(),password:String(form.get('password'))};
    setEmail(credentials.email);setCanResend(false);
    try{
      if(register){
        const {data,error}=await db.auth.signUp(credentials);if(error)throw error;
        if(!data.user)throw new Error('Pendaftaran belum selesai. Coba lagi.');
        if(data.user.identities?.length===0){
          setRegister(false);setMessage('Silakan masuk jika sudah memiliki akun, atau periksa email konfirmasi.');setCanResend(true);return;
        }
        if(data.session)await db.auth.signOut({scope:'local'});
        setNeedsConfirmation(!data.session);setRegistered(true);return;
      }
      const {error}=await db.auth.signInWithPassword(credentials);if(error)throw error;
      const role=await db.rpc('my_courier_id');
      if(role.error||!role.data){
        await db.auth.signOut({scope:'local'});
        throw new Error(role.error?'Akses belum bisa diperiksa. Coba masuk lagi.':'Email ini belum terdaftar sebagai kurir aktif.');
      }
      setSigned(true);await refresh();
    }catch(e){
      const code=(e as {code?:string})?.code;
      if(code==='email_not_confirmed' || (e instanceof Error && /^email not confirmed$/i.test(e.message.trim()))){
        setMessage('Email belum dikonfirmasi. Buka tautan konfirmasi di kotak masuk atau folder spam, lalu masuk kembali.');setCanResend(true);
      }else if(code==='invalid_credentials')setMessage('Email atau kata sandi salah. Periksa kembali lalu coba masuk.');
      else if(code==='user_already_exists'){setRegister(false);setMessage('Silakan masuk dengan akun yang sudah terdaftar.');}
      else setMessage(e instanceof Error?e.message:'Permintaan gagal. Coba lagi.');
    }finally{setBusy(false);}
  }
  return <main className="page admin-page">{signed?<><header className="section-heading"><h1>Pengantaran saya</h1><button className="secondary" onClick={()=>{generation.current++;setSigned(false);setStops([]);setScanned(null);scanRequest.current=null;setScanMessage('');void db.auth.signOut({scope:'local'});}}>Keluar</button></header>
    <BarcodeScanner disabled={scanBusy} onRead={code=>void scan(code)}/>
    {scanMessage&&<p role="status">{scanMessage}</p>}{scanRequest.current&&<button disabled={scanBusy} onClick={()=>void scan(scanRequest.current!.barcode,true)}>Coba konfirmasi scan yang sama</button>}
    <button className="secondary" onClick={()=>void refresh()}>Muat ulang tugas</button>{!stops.length&&<p>Belum ada pengantaran yang ditugaskan.</p>}
    {stops.map(s=><StopCard key={s.proof_key} stop={s} db={db} refresh={refresh} scanned={scanned?.id===s.order_id&&scanned?.key===s.proof_key}/>)}</>:registered?<section className="card admin-login stack" aria-live="polite"><h1>Akun kurir berhasil dibuat</h1><p>Email <strong>{email}</strong> sudah terdaftar.</p>{needsConfirmation&&<p>Buka tautan konfirmasi di kotak masuk atau folder spam sebelum masuk.</p>}<button type="button" onClick={openLogin}>Masuk ke akun kurir</button></section>:<section className="card admin-login stack">
    <h1>{register?'Buat akun kurir':'Masuk kurir'}</h1><p>Gunakan email yang didaftarkan pemilik toko.</p>
    <form key={register?'daftar':'masuk'} className="stack" onSubmit={login}><label className="field">Email<input name="email" type="email" autoComplete="username" autoCapitalize="none" spellCheck={false} value={email} onChange={e=>{setEmail(e.target.value);setCanResend(false);setMessage('');}} required/></label><label className="field">Kata sandi<input name="password" type="password" autoComplete={register?'new-password':'current-password'} required/></label><button disabled={busy}>{busy?'Memproses…':register?'Daftar':'Masuk'}</button></form>
    {message&&<p role="status" className="notice">{message}</p>}{canResend&&!register&&<button type="button" className="secondary" disabled={busy} onClick={()=>void resend()}>Kirim ulang email konfirmasi</button>}
    <button className="text-button" disabled={busy} onClick={()=>{setRegister(!register);setCanResend(false);setMessage('');}}>{register?'Sudah punya akun? Masuk':'Pertama kali? Buat akun'}</button></section>}
    {signed&&message&&<p role="status" className="notice">{message}</p>}</main>;
}
