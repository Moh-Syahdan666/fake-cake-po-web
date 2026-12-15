import {useRef,useState} from 'react';
import {rpc} from '../lib/api';
import {friendlyError,waLink} from '../lib/format';
import {reviewLinks} from '../lib/review-links';
import type {Order} from '../lib/types';
export default function ReviewInvitation({order,website}:{order:Order;website:string}){
  const [links,setLinks]=useState<{preview:string;share:string|null}|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');const lock=useRef(false);
  async function prepare(){if(lock.current)return;lock.current=true;setBusy(true);setError('');try{const token=await rpc<string>('create_review_invitation',{p_order:order.id});setLinks(reviewLinks(token,website,location.href));}catch(e){setError(friendlyError(e));}finally{lock.current=false;setBusy(false);}}
  if(order.status!=='selesai')return null;
  const whatsapp=links?.share?waLink(order.wa,`Halo ${order.customer_name}, terima kasih sudah memesan Fake Cake (${order.code})! Setelah mencoba pancake-nya, boleh bagikan pengalamanmu di sini? ${links.share}`):'';
  return <section className="stack"><h3>Minta ulasan pelanggan</h3><button type="button" className="secondary" disabled={busy} onClick={()=>void prepare()}>{busy?'Menyiapkan tautan…':'Siapkan tautan ulasan'}</button>{error&&<p className="error" role="alert">{error}</p>}{links&&<><a className="button secondary" href={links.preview} target="_blank" rel="noreferrer">Pratinjau halaman penilaian</a>{whatsapp?<><a className="button" href={whatsapp} target="_blank" rel="noreferrer">Buka WhatsApp untuk minta ulasan</a><p className="muted">Pesan sudah disiapkan. Kamu tetap memilih sendiri kapan mengirimnya.</p></>:<p className="notice">Ini masih pratinjau lokal. Isi URL website publik di Pengaturan agar tautannya dapat dibuka pelanggan dan tombol WhatsApp tersedia.</p>}</>}</section>;
}
