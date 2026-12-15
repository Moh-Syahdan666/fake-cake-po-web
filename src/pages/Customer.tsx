import { useEffect, useRef, useState, type FormEvent } from 'react';

import { configured, loadPublic, publicDb, requireDb, rpc, proofBucket } from '../lib/api';

import { friendlyError, money, waLink } from '../lib/format';

import { estimate, validateDraft } from '../lib/order';

import { compressProof } from '../lib/proof';

import OpeningBell from '../components/OpeningBell';
import Reviews from '../components/Reviews';

import CakeBuilder from '../components/CakeBuilder';

import {cakeItems,cakeLabel,validCakes} from '../lib/cakes';

import type { Draft, PublicData, Receipt } from '../lib/types';



const empty:Draft={name:'',wa:'',zone:'',address:'',landmark:'',slot:'',note:'',quantities:{}};

type Step='home'|'form'|'pay'|'done';

type Saved={proofKey?:string;receipt:Receipt; lines:string; zone:string; slot:string};

type Pending={args:Record<string,unknown>;draft:Draft;lines:string;zone:string;slot:string;subtotal:number;shipping:number;total:number};

function readReceipt():Saved|null {try { const v=JSON.parse(sessionStorage.getItem('fc-receipt')||'null');return v?.receipt?.code&&typeof v.receipt.total==='number'?v:null;}catch{return null;}}

function readPending():Pending|null {try{const p=JSON.parse(sessionStorage.getItem('fc-pending-order')||'null');return p?.args?.p_proof_path&&p?.args?.p_po_id&&p?.draft?.quantities?p:null;}catch{return null;}}

function Pancake({open}:{open?:boolean}){
  return <picture>
    <source media="(prefers-reduced-motion: reduce)" srcSet="/home/cake-dark.webp"/>
    {open!==undefined&&<source type="image/webp" srcSet={open?'/home/po-open.webp':'/home/po-closed.webp'}/>}
    <img className="pancake" src="/home/cake-plain.webp" width="350" height="330" alt="Soufflé pancake Fake Cake" fetchPriority="high"/>
  </picture>;
}

function StepBack({label,disabled,onClick}:{label:string;disabled?:boolean;onClick:()=>void}){
  return <button type="button" className="step-back" aria-label={label} disabled={disabled} onClick={onClick}><img src="/figma/rakit-back.png" alt=""/></button>;
}

function PaymentIcon(){
  return <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="3"/><path d="M2 10h20M6 15h4"/></svg>;
}

function PaymentStatus({saved}:{saved:Saved}){
  const {code,status:initial}=saved.receipt;
  const [status,setStatus]=useState(initial);
  const [offline,setOffline]=useState(false);
  useEffect(()=>{
    if(!saved.proofKey)return;
    let active=true, reading=false;
    async function refreshStatus(){
      if(!active||reading||document.hidden)return;
      reading=true;
      try {
        const latest=await rpc<Receipt['status']|null>('receipt_status',{p_code:code,p_proof_path:saved.proofKey},publicDb);
        if(!latest||!['baru','lunas','dimasak','diantar','selesai','dibatalkan'].includes(latest))throw Error();
        if(active){setStatus(latest);setOffline(false);}
      }catch{if(active)setOffline(true);}
      finally{reading=false;}
    }
    void refreshStatus();
    const timer=window.setInterval(refreshStatus,5000);
    document.addEventListener('visibilitychange',refreshStatus);
    return()=>{active=false;clearInterval(timer);document.removeEventListener('visibilitychange',refreshStatus);};
  },[code,saved.proofKey]);
  if(status==='dibatalkan')return <h1 aria-live="polite">Pesanan dibatalkan</h1>;
  if(['dimasak','diantar','selesai'].includes(status)){
    const label=status==='dimasak'?'Proses Baking':status==='diantar'?'Delivery':'Diterima';
    return <section className="customer-order-status" aria-live="polite" data-status={status}>
      <div className="order-status-animation" data-animation={status} aria-hidden="true"/>
      <h1>{label}</h1><p role="status">{status==='dimasak'?'Cake-mu sedang dipanggang.':status==='diantar'?'Pesananmu sedang dalam pengantaran.':'Pesanan sudah diterima. Terima kasih!'}</p>
      {offline&&<p>Status belum bisa diperbarui. Mencoba kembali…</p>}
    </section>;
  }
  if(status==='lunas')return <><div className="confirmation-icon" aria-hidden="true">✓</div><h1>Pembayaran dikonfirmasi</h1><p role="status">Pesanan menunggu proses baking.</p></>;
  if(!saved.proofKey)return <><h1>Status pembayaran</h1><p>Hubungi admin dengan kode pesanan ini untuk mengecek pembayaran.</p></>;
  return <><div className="payment-spinner" aria-hidden="true"/><h1 aria-live="polite">Menunggu konfirmasi pembayaran</h1><p>{offline?'Status pembayaran belum dapat diperbarui. Halaman ini akan mencoba lagi.':'Bukti pembayaran sudah diterima. Halaman ini akan diperbarui setelah admin mengonfirmasi.'}</p></>;
}

export default function Customer({onContactChange}:{onContactChange?:(url:string)=>void}){

  const [recovery]=useState(readPending);

  const [data,setData]=useState<PublicData|null>(null),[loading,setLoading]=useState(true),[loadError,setLoadError]=useState('');

  const [step,setStep]=useState<Step>('home'),[draft,setDraft]=useState<Draft>(recovery?.draft??empty),[method,setMethod]=useState<'bank'|'qris'>('bank');

  const [proof,setProof]=useState<Blob|null>(null),[proofName,setProofName]=useState(''),[proofBusy,setProofBusy]=useState(false),[busy,setBusy]=useState(false);

  const [error,setError]=useState(''),[copied,setCopied]=useState(''),[saved,setSaved]=useState<Saved|null>(readReceipt);

  const builder = useRef<{resume:()=>void}>(null);
  const [builderDone,setBuilderDone]=useState(Boolean(recovery));

  const [uncertain,setUncertain]=useState(Boolean(recovery));

  const gate=useRef(false),proofPath=useRef<string|null>(recovery?.args.p_proof_path as string??null),pending=useRef<Record<string,unknown>|null>(recovery?.args??null),pendingMeta=useRef<Pending|null>(recovery),proofGeneration=useRef(0),checkoutPo=useRef<string|null>(recovery?.args.p_po_id as string??null);

  async function refresh(initial=false){

    if(!configured){setLoading(false);return;}

    try{const latest=await loadPublic();setData(latest);setLoadError('');}catch(e){setLoadError(friendlyError(e));}finally{if(initial)setLoading(false);}

  }

  useEffect(()=>{void refresh(true);const timer=window.setInterval(()=>void refresh(),30000);return()=>clearInterval(timer);},[]);

  useEffect(()=>{

    if(recovery)location.hash='/bayar';

    const route=()=>{const hash=location.hash;setStep(hash==='#/pesan'?'form':hash==='#/bayar'?'pay':hash==='#/selesai'?'done':'home');window.scrollTo({top:0,behavior:'instant'});};

    route();window.addEventListener('hashchange',route);return()=>window.removeEventListener('hashchange',route);

  },[]);

  useEffect(()=>{if(step==='done'&&!saved)location.hash='/';if(step==='pay'&& !Object.keys(draft.quantities).length)location.hash='/pesan';},[step,saved,draft.quantities]);

  // Commit the screen with the draft reset; hashchange may arrive in a later browser task.
  const go=(s:Step)=>{setError('');setStep(s);location.hash=s==='home'?'/':s==='form'?'/pesan':s==='pay'?'/bayar':'/selesai';};

  const change=(key:keyof Draft,value:Draft[keyof Draft])=>{setDraft(d=>({...d,[key]:value}));};

  const totals=estimate(draft,data?.menus??[],data?.zones??[]);

  const po=data?.po,settings=data?.settings;

  const contact=(message:string)=>waLink(settings?.admin_wa??'',message);

  const contactUrl=contact('Halo Fake Cake, saya ingin bertanya tentang pre-order.');

  useEffect(()=>{if(contactUrl)onContactChange?.(contactUrl);},[contactUrl,onContactChange]);

  const bankReady=Boolean(settings?.bank_name&&settings.bank_account&&settings.bank_holder);

  const qrisReady=Boolean(settings?.qris_url && /^https:\/\//.test(settings.qris_url));

  const open=Boolean(po?.is_open&&Date.now()>=Date.parse(po.opens_at)&&Date.now()<=Date.parse(po.closes_at));

  const ready=Boolean(contactUrl && (bankReady||qrisReady));

  async function copy(text:string,label:string){try{await navigator.clipboard.writeText(text);setCopied(label);}catch{setCopied('Salin secara manual dengan menekan lama teks.');}}

  function next(e:FormEvent){

    e.preventDefault();if(draft.zone==='outside')return;

    const unavailable=cakeItems(draft,data?.menus??[]).some(item=>item.cakes.some(c=>
      ![c.glaze_id,c.topping_id].every(id=>data?.options?.some(option=>option.id===id&&option.available))));
    if(unavailable){setError('Ada pilihan yang habis. Ubah paket untuk memilih penggantinya.');return;}
    const problem=validateDraft(draft,data?.menus??[],data?.zones??[],po??null);

    if(problem){setError(friendlyError(new Error(problem)));return;}

    if(!validCakes(draft,data?.menus??[])){setBuilderDone(true);setError('Periksa pilihan cake-mu.');return;}

    if(!ready){setError('Pembayaran sedang disiapkan. Silakan hubungi Fake Cake.');return;}

    checkoutPo.current=po?.id??null;setMethod(bankReady?'bank':'qris');go('pay');

  }

  async function chooseProof(file?:File){

    if(!file)return;

    const generation=++proofGeneration.current;setProofBusy(true);setError('');setProof(null);proofPath.current=null;

    try{const result=await compressProof(file);if(generation===proofGeneration.current){setProof(result);setProofName(file.name);}}

    catch(e){if(generation===proofGeneration.current)setError(e instanceof Error?e.message:'Foto belum bisa diproses.');}

    finally{if(generation===proofGeneration.current)setProofBusy(false);}

  }

  async function submit(){

    if(gate.current)return;gate.current=true;setBusy(true);setError('');

    try{

      if(!pending.current){

        if(!proof)throw new Error('BUKTI_WAJIB');

        const fresh=await loadPublic();setData(fresh);

        if(!checkoutPo.current || fresh.po?.id!==checkoutPo.current)throw new Error('PO_BERUBAH');

        const problem=validateDraft(draft,fresh.menus,fresh.zones,fresh.po);if(problem)throw new Error(problem);

        if(!proofPath.current){

          const path=`${crypto.randomUUID()}.jpg`;

          const {error:uploadError}=await requireDb(publicDb).storage.from(proofBucket).upload(path,proof,{contentType:'image/jpeg',upsert:false});

          if(uploadError)throw uploadError;proofPath.current=path;

        }

        const args={p_name:draft.name.trim(),p_wa:draft.wa,p_zone_id:draft.zone,p_address:[draft.address.trim(),draft.landmark.trim()].filter(Boolean).join('\nPatokan: '),p_slot:draft.slot,p_note:draft.note,p_items:cakeItems(draft,fresh.menus),p_proof_path:proofPath.current,p_po_id:checkoutPo.current};

        const metadata:Pending={args,draft:structuredClone(draft),lines:(data?.menus??[]).filter(m=>draft.quantities[m.id]).map(m=>`${m.name} × ${draft.quantities[m.id]}`).join(', '),zone:data?.zones.find(z=>z.id===draft.zone)?.name??'',slot:draft.slot,...totals};

        try{sessionStorage.setItem('fc-pending-order',JSON.stringify(metadata));}catch{throw new Error('PENYIMPANAN_TIDAK_TERSEDIA');}

        pending.current=args;pendingMeta.current=metadata;

      }

      const receipt=await rpc<Receipt>('create_order',pending.current,publicDb);

      const result:Saved={proofKey:proofPath.current??undefined,receipt,lines:pendingMeta.current?.lines??'',zone:pendingMeta.current?.zone??'',slot:pendingMeta.current?.slot??draft.slot};

      setSaved(result);try{sessionStorage.setItem('fc-receipt',JSON.stringify(result));}catch{/* Receipt stays available in memory. */}

      try{sessionStorage.removeItem('fc-pending-order');}catch{/* Any stale retry still returns the same receipt. */}

      pending.current=null;pendingMeta.current=null;proofPath.current=null;setUncertain(false);setProof(null);setProofName('');setDraft(empty);setBuilderDone(false);go('done');void refresh();

    }catch(e){

      const message=typeof e==='object'&&e&&'message'in e?String(e.message):'';

      const known=/^(KUOTA_KURANG|MAKS_PER_ORDER|PO_|ITEM_|MENU_|QTY_|ZONA_|JAM_|NAMA_|ALAMAT_|CATATAN_|WA_|BATAS_WA|BUKTI_|CAKE_|PILIHAN_)/.test(message);

      if(known){pending.current=null;pendingMeta.current=null;try{sessionStorage.removeItem('fc-pending-order');}catch{/* No successful order for a validation error. */}setUncertain(false);if(/^(PILIHAN_|CAKE_)/.test(message)){setBuilderDone(true);go('form');}void refresh();}else if(pending.current){setUncertain(true);}

      setError(friendlyError(e));

    }finally{gate.current=false;setBusy(false);}

  }

  function summary(){const held=uncertain?pendingMeta.current:null;return <div className="summary"><p className="eyebrow">Ringkasan pesanan</p>{held?<p>{held.lines}</p>:data?.menus.filter(m=>draft.quantities[m.id]>0).map(m=><div className="row" key={m.id}><span>{m.name} × {draft.quantities[m.id]}</span><span>{money(m.price*draft.quantities[m.id])}</span></div>)}{!held&&cakeItems(draft,data?.menus??[]).flatMap(i=>i.cakes.map((c,j)=><p className="muted" key={i.menu_id+j}>{data?.menus.find(m=>m.id===i.menu_id)?.name} · Cake {j+1}: {cakeLabel(c,data?.options??[])}</p>))}<div className="row"><span>Ongkir</span><span>{money(held?.shipping??totals.shipping)}</span></div><div className="row summary-total"><strong>Total estimasi</strong><strong>{money(held?.total??totals.total)}</strong></div><small className="muted">Harga resmi dikonfirmasi saat pesanan diterima.</small></div>;}

  if(loading)return <main className="page customer" role="status"><p>Menyiapkan pancake untukmu…</p></main>;

  if(!configured)return <main className="page customer"><Pancake/><p className="eyebrow">Segera hadir</p><h1>Sedikit lagi,<br/>siap mengembang.</h1><p>Halaman pre-order Fake Cake sedang disiapkan. Kembali lagi untuk jadwal PO berikutnya.</p></main>;

  if(!data)return <main className="page customer"><h1>Halaman belum bisa dimuat</h1><p role="alert">{loadError}</p><button onClick={()=>void refresh(true)}>Coba lagi</button></main>;

  return <main className={`page customer customer-${step}`}>

    {loadError&&<div className="notice" role="status">Informasi belum berhasil diperbarui. <button className="text-button" onClick={()=>void refresh()}>Coba lagi</button></div>}

    {step!=='home'&&<div className="progress" aria-label="Tahapan pemesanan">{['Pesanan','Pembayaran','Selesai'].map((label,i)=><span key={label} className={i===(step==='form'?0:step==='pay'?1:2)?'current':''}>{i+1}. {label}</span>)}</div>}

    {step==='home'&&<>

      <div className="hero"><h1 className="sr-only">Souffle pancake by Fake Cake</h1><Pancake open={open && (po?.remaining ?? 0)>0}/>{open&&<p>Japanese souffle pancake, dibuat sesuai pesanan dan diantar ke rumahmu.</p>}</div>

      {open?<><section className="card po-card" aria-label="Status pre-order"><div className="row"><span className="badge available">PO dibuka</span>{po&&<strong>{po.remaining} paket tersisa</strong>}</div>{po&&<><h2>{po.name}</h2><progress max={po.quota} value={po.used} aria-label="Kuota terisi"/><p className="muted">{po.used} dari {po.quota} paket terisi</p><p className="muted">Antar: {po.slots.join(' / ')}</p><small className="muted">Tutup {new Date(po.closes_at).toLocaleString('id-ID',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Jakarta'})} WIB</small></>}</section>

      <section className="home-menu" aria-label="Pilihan paket">{data.menus.map((m,i)=><article className="card menu-card" key={m.id}><div className="menu-number" aria-hidden="true">0{i+1}</div><div><h3>{m.name}</h3><span className="muted">{m.slug==='single'?'Satu cake, untuk dirimu':m.slug==='couple'?'Dua cake, nikmati berdua':'Dibuat sesuai pesanan'}</span></div></article>)}</section>

      <button className="button order-cta" aria-label="Pesan pancake" disabled={!ready||!data.menus.length} onClick={()=>go('form')}>{!ready?'Pemesanan sedang disiapkan':'Pesan Sekarang'} <img src="/figma/basket.svg" width="24" height="24" alt=""/></button></>:<section className="po-closed" aria-label="Status pre-order"><h2>PO sedang tutup</h2>
        {po?.remaining===0&&<p>Kuota kali ini sudah habis.</p>}
        <div className="closed-actions"><OpeningBell/>
          {contactUrl&&<a className="contact-link" href={contact('Halo Fake Cake, kapan PO berikutnya dibuka?')} target="_blank" rel="noopener noreferrer">Tanya jadwal PO berikutnya ↗</a>}
        </div></section>}

      <Reviews reviews={data.reviews}/>
      {open&&<><div className="delivery-info"><p className="eyebrow">Sampai ke depan rumah</p><p>{data.zones.map(z=>z.name).join(' · ')||'Zona antar sedang disiapkan'}</p><small className="muted">Ongkir mengikuti zona. Transfer bank atau QRIS.</small></div>
      {contactUrl&&<a className="contact-link" href={contactUrl} target="_blank" rel="noopener noreferrer">Ada pertanyaan? Hubungi lewat WhatsApp ↗</a>}</>}

    </>}

    {step==='form'&&<><fieldset className="builder-fields" disabled={busy||uncertain} style={{border:0,padding:0,margin:0,minWidth:0}}>
      <CakeBuilder ref={builder} menus={data.menus} options={data.options??[]} max={Math.min(5,po?.max_per_order??5)} draft={draft}
        reviewing={builderDone} setReviewing={value=>{setBuilderDone(value);window.scrollTo(0,0);}}
        onComplete={(quantities,cakes)=>setDraft(d=>({...d,quantities,cakes}))}/>
    </fieldset>{!builderDone&&error&&<p className="error" role="alert">{error}</p>}</>}

    {step==='form'&&builderDone&&Object.values(draft.quantities).some(q=>q>0)&&<><form onSubmit={next} className="stack"><fieldset disabled={busy||uncertain}><legend className="sr-only">Informasi pengiriman</legend><h2 className="address-heading">Alamatnya Dimana?</h2>

      <label className="field">Zona antar<select required value={draft.zone} onChange={e=>change('zone',e.target.value)}><option value="">Pilih zona</option>{data.zones.map(z=><option key={z.id} value={z.id}>{z.name}</option>)}<option value="outside">Di luar zona</option></select></label>

      {draft.zone==='outside'?<div className="notice"><p>Alamat di luar zona perlu dikonfirmasi dahulu.</p>{contact('Halo Fake Cake, saya ingin tanya pengiriman ke luar zona.')&&<a href={contact('Halo Fake Cake, saya ingin tanya pengiriman ke luar zona.')} target="_blank" rel="noopener noreferrer">Tanya ongkir lewat WhatsApp ↗</a>}</div>:<>

      <label className="field">Alamat lengkap<textarea required minLength={5} maxLength={260} rows={3} autoComplete="street-address" value={draft.address} onChange={e=>change('address',e.target.value)}/></label><label className="field">Patokan <span className="muted">(opsional)</span><input maxLength={80} value={draft.landmark} onChange={e=>change('landmark',e.target.value)}/></label>

      <label className="field">Jam antar<select required value={draft.slot} onChange={e=>change('slot',e.target.value)}><option value="">Pilih jam antar</option>{po?.slots.map(s=><option key={s}>{s}</option>)}</select></label>

      <label className="field">Nama<input required maxLength={80} autoComplete="name" value={draft.name} onChange={e=>change('name',e.target.value)}/></label><label className="field">Nomor WhatsApp<input required type="tel" inputMode="tel" autoComplete="tel" placeholder="08…" maxLength={22} value={draft.wa} onChange={e=>change('wa',e.target.value)}/></label><label className="field">Catatan <span className="muted">(opsional)</span><textarea maxLength={300} rows={2} value={draft.note} onChange={e=>change('note',e.target.value)}/></label></>}

      </fieldset>{error&&<p className="error" role="alert">{error}</p>}<div className="order-actions"><StepBack label="Kembali ke rakitan" disabled={busy||uncertain} onClick={()=>builder.current?.resume()}/>{draft.zone!=='outside'&&<button type="submit" disabled={uncertain||busy}>Lanjut ke pembayaran <PaymentIcon/></button>}{uncertain&&<button type="button" onClick={()=>go('pay')}>Kembali untuk memeriksa pengiriman</button>}</div></form></>}

    {step==='pay'&&<><h1 className="checkout-heading">Bayar dulu ya!</h1>{summary()}<div className="notice"><p>Bayar sesuai total, lalu unggah bukti. Kuota dikonfirmasi saat kamu menekan Kirim pesanan.</p><p>Jika kuota habis setelah kamu membayar, hubungi admin dengan bukti transfer untuk penyelesaian.</p></div><div className="tabs" aria-label="Metode pembayaran">{bankReady&&<button disabled={busy||uncertain} className={method==='bank'?'selected':'secondary'} onClick={()=>setMethod('bank')}>Transfer bank</button>}{qrisReady&&<button disabled={busy||uncertain} className={method==='qris'?'selected':'secondary'} onClick={()=>setMethod('qris')}>QRIS</button>}</div>

      <section className="card payment-details">{method==='bank'&&bankReady?<><p className="eyebrow">{settings?.bank_name}</p><strong className="account-number">{settings?.bank_account}</strong><p>a.n. {settings?.bank_holder}</p><button className="secondary" onClick={()=>void copy(settings!.bank_account,'Nomor rekening disalin')}>Salin nomor rekening</button></>:qrisReady?<><img className="qris" src={settings!.qris_url} alt="QRIS pembayaran Fake Cake"/><p className="muted">Bayar sejumlah {money(totals.total)}.</p></>:<p>Pembayaran sedang disiapkan. Hubungi admin.</p>}</section>

      <label className="field">Foto bukti pembayaran<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy||proofBusy||uncertain} onChange={e=>void chooseProof(e.target.files?.[0])}/></label><p className="muted" role="status">{proofBusy?'Mengecilkan foto…':proof?`${proofName} · ${Math.ceil(proof.size/1024)} KB · siap dikirim`:'JPEG, PNG, atau WebP. Foto akan dikecilkan otomatis.'}</p>

      {error&&<p className="error" role="alert">{error}</p>}{uncertain&&<div className="notice">Hasil pengiriman belum dapat dipastikan. Tekan Coba kirim ulang untuk memeriksa pesanan yang sama tanpa membuat duplikat.</div>}

      <div className="order-actions"><StepBack label="Ubah pesanan" disabled={busy||uncertain} onClick={()=>go('form')}/><button disabled={busy||proofBusy||(!proof&&!uncertain)||(!uncertain&&!(bankReady||qrisReady))} onClick={()=>void submit()}>{busy?'Mengirim pesanan…':uncertain?'Coba kirim ulang':'Kirim pesanan'} <PaymentIcon/></button></div>{contactUrl&&<a className="contact-link" href={contactUrl} target="_blank" rel="noopener noreferrer">Hubungi admin lewat WhatsApp ↗</a>}</>}

    {step==='done'&&saved&&<><PaymentStatus key={saved.receipt.code} saved={saved}/><p>Simpan kode ini atau ambil tangkapan layar sebagai catatan pesananmu.</p><div className="card"><p className="eyebrow">Kode pesanan</p><p className="order-code">{saved.receipt.code}</p><button className="secondary" onClick={()=>void copy(saved.receipt.code,'Kode pesanan disalin')}>Salin kode</button><p>{saved.lines}</p><p className="muted">{saved.zone} · {saved.slot}</p></div>{contact(`Halo Fake Cake, pesanan saya ${saved.receipt.code}: ${saved.lines}. Zona ${saved.zone}, jam ${saved.slot}, total ${money(saved.receipt.total)}. Bukti pembayaran sudah saya unggah.`)&&<a className="button receipt-action" href={contact(`Halo Fake Cake, pesanan saya ${saved.receipt.code}: ${saved.lines}. Zona ${saved.zone}, jam ${saved.slot}, total ${money(saved.receipt.total)}. Bukti pembayaran sudah saya unggah.`)} target="_blank" rel="noopener noreferrer">Konfirmasi lewat WhatsApp <img src="/figma/whatsapp.svg" width="24" height="24" alt=""/></a>}<p className="muted">Perubahan atau pembatalan dapat kamu tanyakan melalui WhatsApp.</p></>}

    {copied&&<p role="status" className="success">{copied}</p>}

  </main>;

}

