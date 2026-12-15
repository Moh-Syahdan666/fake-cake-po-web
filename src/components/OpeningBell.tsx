import {useEffect,useRef,useState} from 'react';

const api = import.meta.env.VITE_SUPABASE_URL + '/functions/v1/po-opening/';
async function save(path:string, subscription:PushSubscription) {
  const response = await fetch(api + path, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(subscription)});
  if (!response.ok) throw new Error();
}
export default function OpeningBell() {
  const supported = window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const [active,setActive] = useState(false);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const locked = useRef(false);
  useEffect(() => {
    if (!supported) return;
    let mounted = true;
    navigator.serviceWorker.getRegistration().then(reg => reg?.pushManager.getSubscription()).then(sub => {
      if (mounted && !locked.current && sub) setActive(true);
    }).catch(()=>{});
    return () => { mounted = false; };
  },[supported]);
  async function toggle() {
    if (locked.current) return;
    locked.current=true;setBusy(true);setMessage('');
    try {
      if (!supported) { setMessage('Browser ini belum mendukung notifikasi. Gunakan tombol tanya jadwal.'); return; }
      if (!active && await Notification.requestPermission() !== 'granted') {
        setMessage('Untuk menerima kabar PO, izinkan notifikasi di pengaturan situs.');return;
      }
      await navigator.serviceWorker.register('/po-notifications.js');
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (active && sub) {
        await save('unsubscribe',sub);await sub.unsubscribe();setActive(false);return;
      }
      if (!sub) {
        const response = await fetch(api+'key');
        if (!response.ok) throw new Error();
        const {publicKey} = await response.json();
        sub = await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:publicKey});
      }
      try { await save('subscribe',sub); } catch (error) { await sub.unsubscribe();throw error; }
      setActive(true);
    } catch {setMessage('Notifikasi belum tersimpan. Coba lagi sebentar.');}
    finally {locked.current=false;setBusy(false);}
  }
  return <><button type="button" className="opening-bell" aria-pressed={active} disabled={busy} onClick={toggle}>
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 8-3 10h18c0-2-3-3-3-10ZM10 21a2.3 2.3 0 0 0 4 0"/></svg>
    {busy?'Memproses…':active?'Pengingat aktif':'Ingatkan saat PO buka'}
  </button>{message&&<p role="status">{message}</p>}</>;
}
