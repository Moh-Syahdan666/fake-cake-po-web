import {useEffect,useState} from 'react';
import QRCode from 'qrcode';
import {createPortal} from 'react-dom';
import type {AdminData,Order} from '../lib/types';
import {rpc} from '../lib/api';
import {orderLabelPackages,paginateOrderLabels} from '../lib/order-labels';

function QRCodeImage({value}:{value:string}){
 const [src,setSrc]=useState('');
 useEffect(()=>{let active=true;void QRCode.toDataURL(value,{errorCorrectionLevel:'M',width:256,margin:4,color:{dark:'#000000',light:'#ffffff'}}).then(url=>{if(active)setSrc(url);});return()=>{active=false;};},[value]);
 return <img className="label-qr" src={src||undefined} alt="QR pesanan"/>;
}

export default function OrderLabels({orders,data}:{orders:Order[];data:AdminData}){
 const [selected,setSelected]=useState<string[]>([]),[labels,setLabels]=useState<{order:Order;barcode:string;lines:string[];part:number;count:number}[]>([]);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[offset,setOffset]=useState(0);
 const available=orders.filter(o=>o.status!=='dibatalkan');
 async function prepare(){
  setBusy(true);setError('');
  try{
   const ids=selected.filter(id=>available.some(o=>o.id===id));
   if(!ids.length)throw new Error('Pilih pesanan yang akan dicetak.');
   const codes=await rpc<{order_id:string;barcode:string}[]>('print_order_barcodes',{p_orders:ids});
   const next=ids.flatMap(id=>{
    const order=available.find(o=>o.id===id)!,barcode=codes.find(c=>c.order_id===id)?.barcode;
    if(!barcode)throw new Error('QR belum tersedia. Muat ulang pesanan.');
    const measure=document.createElement('canvas').getContext('2d');
    if(!measure)throw new Error('Pratinjau cetak belum didukung browser ini.');
    measure.font='6.6pt Arial';
    const chunks=paginateOrderLabels(orderLabelPackages(order,data),text=>measure.measureText(text).width);
    return chunks.map((part,i)=>({order,barcode,lines:part,part:i+1,count:chunks.length}));
   });
   setLabels(next);
  }catch(e){setError(e instanceof Error?e.message:'Label belum dapat disiapkan.');}finally{setBusy(false);}
 }
 const slots=[...Array.from({length:offset},()=>null),...labels];
 const sheets=Array.from({length:Math.ceil(slots.length/12)},(_,i)=>slots.slice(i*12,(i+1)*12));
 return <><h2>Cetak label pesanan</h2><p>Kertas stiker 20 × 14 cm · 3 kolom × 4 baris. Atur skala cetak 100%, matikan header dan footer printer. Detail ditulis per paket. Pesanan panjang memakai label lanjutan.</p>
  <label className="field">Mulai dari stiker ke<select value={offset} onChange={e=>{setOffset(Number(e.target.value));setLabels([]);}}>{Array.from({length:12},(_,i)=><option key={i} value={i}>{i+1}</option>)}</select></label>
  <div className="row"><button className="secondary" onClick={()=>{setSelected(available.map(o=>o.id));setLabels([]);}}>Pilih semua</button><button className="secondary" onClick={()=>{setSelected([]);setLabels([]);}}>Hapus pilihan</button></div>
  {available.map(o=><label key={o.id} className="admin-check"><input type="checkbox" checked={selected.includes(o.id)} onChange={e=>{setSelected(old=>e.target.checked?[...old,o.id]:old.filter(id=>id!==o.id));setLabels([]);}}/>{o.code} · {o.customer_name}</label>)}
  <button disabled={busy||!selected.length||selected.length>100} onClick={()=>void prepare()}>{busy?'Menyiapkan…':'Siapkan label'}</button>
  {error&&<p role="alert">{error}</p>}
  {labels.length>0&&<><p>{labels.length} stiker · {sheets.length} lembar. Pesanan panjang memakai label lanjutan.</p><button onClick={async()=>{await Promise.all(Array.from(document.querySelectorAll<HTMLImageElement>('.order-label-print img')).map(img=>img.decode()));window.print();}}>Cetak label</button>
  {createPortal(<div className="order-label-print">{sheets.map((sheet,i)=><section className="label-sheet" key={i}>{sheet.map((label,j)=><article className="order-label" key={j}>{label&&<>
   <strong className="label-name">{label.order.customer_name}{label.count>1?' · Label '+label.part+'/'+label.count:''}</strong>
   <div className="label-content"><div className="label-copy">
   <span className="label-code">{label.order.code}{label.part>1?' · Lanjutan':''}</span>
   {label.lines.map((text,k)=><span className={text.startsWith('Paket ')?'label-detail label-summary':'label-detail'} key={k}>{text}</span>)}
   {label.count>label.part&&<small className="label-note">Detail lengkap di label {label.part+1}/{label.count}</small>}</div>
   <QRCodeImage value={label.barcode}/></div>
  </>}</article>)}</section>)}</div>,document.body)}</>}
 </>;
}
