import {useEffect,useRef,useState} from 'react';
export default function DeliveryCamera({disabled,onPhoto}:{disabled:boolean;onPhoto:(file:File|null)=>void}){
 const video=useRef<HTMLVideoElement>(null);
 const [open,setOpen]=useState(false),[preview,setPreview]=useState(''),[error,setError]=useState(''),[ready,setReady]=useState(false);
 useEffect(()=>{
   if(!open)return;let active=true;let stream:MediaStream|undefined;
   if(!navigator.mediaDevices?.getUserMedia){setError('Kamera membutuhkan browser yang mendukung dan koneksi HTTPS.');setOpen(false);return;}
   navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1600},height:{ideal:1200}}})
    .then(s=>{stream=s;if(!active){s.getTracks().forEach(t=>t.stop());return;}if(video.current)video.current.srcObject=s;})
    .catch(()=>{if(active){setError('Izinkan kamera di pengaturan situs lalu coba lagi.');setOpen(false);}});
   return()=>{active=false;stream?.getTracks().forEach(t=>t.stop());};
 },[open]);
 useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview);},[preview]);
 async function capture(){
   const v=video.current;if(!v?.videoWidth)return;
   const canvas=document.createElement('canvas');canvas.width=v.videoWidth;canvas.height=v.videoHeight;
   canvas.getContext('2d')?.drawImage(v,0,0);
   const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',.85));
   if(!blob)return;onPhoto(new File([blob],'serah-terima.jpg',{type:'image/jpeg'}));
   setPreview(URL.createObjectURL(blob));setOpen(false);
 }
 return <div className="stack">{open?<><video ref={video} onCanPlay={()=>setReady(true)} autoPlay muted playsInline aria-label="Kamera foto serah terima" style={{width:'100%',maxHeight:360}}/>
   <button type="button" disabled={!ready} onClick={()=>void capture()}>Ambil foto</button><button type="button" className="secondary" onClick={()=>setOpen(false)}>Tutup kamera</button></>
   :<>{preview&&<img src={preview} alt="Pratinjau foto serah terima" style={{maxWidth:'100%',maxHeight:320,objectFit:'contain'}}/>}
   <button type="button" disabled={disabled} className="secondary" onClick={()=>{setError('');onPhoto(null);setPreview('');setReady(false);setOpen(true);}}>{preview?'Foto ulang':'Ambil foto bukti'}</button></>}
   {error&&<p role="alert">{error}</p>}</div>;
}
