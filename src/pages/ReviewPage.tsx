import {useEffect,useState} from 'react';
import {publicDb,rpc} from '../lib/api';
import {friendlyError} from '../lib/format';
import ReviewSubmission from '../components/ReviewSubmission';
import '../components/reviews.css';
export default function ReviewPage({token}:{token:string}){
  const [state,setState]=useState('loading'),[error,setError]=useState('');
  useEffect(()=>{let active=true;async function check(){try{
    if(!/^[0-9a-f]{64}$/.test(token))throw new Error('TAUTAN_ULASAN_TIDAK_VALID');
    const result=await rpc<{state:string}>('review_invitation_status',{p_token:token},publicDb);
    if(!['available','submitted'].includes(result.state))throw new Error('TAUTAN_ULASAN_TIDAK_VALID');
    if(active)setState(result.state);
  }catch(e){if(active){setState('error');setError(friendlyError(e));}}}void check();return()=>{active=false;};},[token]);
  return <main className="page customer"><p className="eyebrow">Pengalaman kamu berarti</p><h1>Bagaimana<br/>pancake-nya?</h1>{state==='loading'?<p role="status">Memeriksa tautan ulasan…</p>:state==='error'?<div className="error" role="alert">{error}</div>:state==='submitted'?<div className="notice">Pesanan ini sudah memberikan ulasan. Terima kasih sudah berbagi pengalamanmu.</div>:<><p className="muted">Setelah menikmati pancake, ceritakan pengalamanmu. Tidak perlu memasukkan kode pesanan atau nomor WhatsApp.</p><ReviewSubmission token={token}/></>}<a className="contact-link" href="#/">Kembali ke halaman PO</a></main>;
}
