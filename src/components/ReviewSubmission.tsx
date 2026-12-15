import { useRef, useState, type FormEvent } from 'react';
import { publicDb,rpc } from '../lib/api';
import { friendlyError } from '../lib/format';
import { ratingCategories } from './ReviewRatings';
export default function ReviewSubmission({token}:{token:string}){
  const [ratings,setRatings]=useState<Record<string,number>>({}),[busy,setBusy]=useState(false),[error,setError]=useState(''),[sent,setSent]=useState(false);
  const lock=useRef(false);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(lock.current)return;const form=event.currentTarget,values=new FormData(form);lock.current=true;setBusy(true);setError('');
    try{
      const result=await rpc<{received:boolean}>('submit_invited_review',{p_token:token,p_display_name:String(values.get('name')??'').trim(),p_comment:String(values.get('comment')??'').trim(),p_taste_rating:ratings.taste_rating,p_texture_rating:ratings.taste_rating,p_delivery_rating:ratings.taste_rating},publicDb);
      if(!result.received)throw new Error('REVIEW_FAILED');form.reset();setRatings({});setSent(true);
    }catch(e){setError(friendlyError(e));}finally{lock.current=false;setBusy(false);}
  }
  return <div className="card review-submit">{sent?<div className="success" role="status">Terima kasih! Ulasanmu sudah diterima dan menunggu persetujuan admin sebelum ditampilkan.</div>:<form className="stack review-form" onSubmit={submit}><fieldset disabled={busy} className="stack"><legend className="sr-only">Ulasan untuk pesanan sebelumnya</legend><label className="field">Nama tampilan<input name="name" required maxLength={80} autoComplete="off"/><small className="muted">Boleh pakai nama depan atau inisial.</small></label><label className="field">Ulasan kamu<textarea name="comment" required maxLength={600} rows={3}/></label>{ratingCategories.map(c=><fieldset key={c.key}><legend>{c.label}</legend><div className="rating-choice">{[1,2,3,4,5].map(n=><label key={n}><input type="radio" name={c.key} required value={n} checked={ratings[c.key]===n} onChange={()=>setRatings(old=>({...old,[c.key]:n}))} aria-label={`${c.label} ${n} bintang`}/><span aria-hidden="true">{n} ★</span></label>)}</div></fieldset>)}<p className="muted">Nama tampilan, teks ulasan, dan penilaian akan tampil setelah disetujui admin. Hindari menuliskan alamat atau nomor pribadi di isi ulasan.</p><button type="submit">{busy?'Mengirim ulasan…':'Kirim ulasan'}</button></fieldset>{error&&<p className="error" role="alert">{error}</p>}</form>}</div>;
}
