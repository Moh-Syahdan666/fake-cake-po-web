import {useRef,useState} from 'react';
import BarcodeScanner from '../components/BarcodeScanner';
import {rpc} from '../lib/api';
type Result={stage?:number;code:string;order_id:string;status:string;wait_seconds?:number;done?:boolean;replayed?:boolean};
export default function ScanStatus({onChanged}:{onChanged:()=>Promise<void>}){
 const [busy,setBusy]=useState(false),[result,setResult]=useState<Result|null>(null),[error,setError]=useState('');
 const pending=useRef<{barcode:string;id:string}|null>(null),locked=useRef(false);
 async function scan(barcode:string,retry=false){
  if(locked.current)return;locked.current=true;setBusy(true);setError('');setResult(null);
  if(!retry)pending.current={barcode,id:crypto.randomUUID()};
  try{
   const r=await rpc<Result>('scan_order_barcode',{p_barcode:barcode,p_request:pending.current!.id});
   setResult(r);pending.current=null;
   if(!r.wait_seconds)await onChanged();
  }catch(e){setError(typeof e==='object'&&e&&'message' in e?String(e.message):'Scan belum terkonfirmasi. Coba ulang permintaan yang sama.');}
  finally{locked.current=false;setBusy(false);}
 }
 return <><h2>Scan Status</h2><p>Scan pesanan lunas untuk mulai baking. Scan berikutnya mengubah status menjadi Delivery setelah lebih dari 10 menit.</p>
  <BarcodeScanner disabled={busy} onRead={code=>void scan(code)}/>
  {busy&&<p role="status">Memeriksa pesanan…</p>}
  {result&&<section className="card stack" role="status"><strong>{result.code}</strong>
   <p>{result.wait_seconds?'Scan belum diterima. Tunggu '+Math.ceil(result.wait_seconds/60)+' menit lagi untuk barcode ini.':
    result.done?'Status pesanan: '+(result.status==='selesai'?'Diterima':'Dibatalkan'):
    result.stage===1?'Proses Baking':result.stage===2?'Delivery':'Periksa detail serah terima.'}</p>
   {!result.wait_seconds&&<p>Status pelanggan sudah diperbarui.</p>}</section>}
  {error&&<div role="alert" className="notice"><p>{error}</p>{pending.current&&<button disabled={busy} onClick={()=>void scan(pending.current!.barcode,true)}>Coba konfirmasi scan yang sama</button>}</div>}
 </>;
}
