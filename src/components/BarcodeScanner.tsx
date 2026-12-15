import {useEffect,useRef,useState} from 'react';
import {BrowserMultiFormatReader,type IScannerControls} from '@zxing/browser';
import {BarcodeFormat,DecodeHintType} from '@zxing/library';

export default function BarcodeScanner({onRead,disabled=false}:{onRead:(barcode:string)=>void;disabled?:boolean}){
  const video=useRef<HTMLVideoElement>(null),controls=useRef<IScannerControls|null>(null);
  const [running,setRunning]=useState(false),[error,setError]=useState('');
  const callback=useRef(onRead);callback.current=onRead;
  useEffect(()=>{
    if(!running||disabled||!video.current)return;
    let active=true,read=false;
    const reader=new BrowserMultiFormatReader(new Map<DecodeHintType,unknown>([[DecodeHintType.POSSIBLE_FORMATS,[BarcodeFormat.QR_CODE,BarcodeFormat.CODE_128]],[DecodeHintType.TRY_HARDER,true]]),{delayBetweenScanAttempts:150});
    reader.decodeFromConstraints({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}}},video.current,(result)=>{
      if(!active||!result||read)return;
      read=true;controls.current?.stop();setRunning(false);callback.current(result.getText());
    }).then(control=>{if(!active||read)control.stop();else controls.current=control;}).catch(()=>{
      if(active){setError('Kamera belum bisa dibuka. Izinkan akses kamera di pengaturan situs lalu coba lagi.');setRunning(false);}
    });
    return()=>{active=false;controls.current?.stop();controls.current=null;};
  },[running,disabled]);
  return <section className="scanner-camera stack">
    {running?<><video ref={video} muted playsInline autoPlay aria-label="Kamera pemindai barcode" style={{width:'100%',maxHeight:320,objectFit:'contain',borderRadius:12}}/>
      <p>Arahkan kamera ke QR pada stiker pesanan.</p><button className="secondary" type="button" onClick={()=>setRunning(false)}>Tutup kamera</button></>
      :<button type="button" disabled={disabled} onClick={()=>{setError('');setRunning(true);}}>Scan QR dengan kamera</button>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}
