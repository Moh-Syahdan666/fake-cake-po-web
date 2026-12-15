import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import Customer from './pages/Customer';
import './figma-theme.css';
const Courier=lazy(()=>import('./pages/Courier'));
const Admin=lazy(()=>import('./pages/Admin'));
const ReviewPage=lazy(()=>import('./pages/ReviewPage'));
class Boundary extends Component<{children:ReactNode},{failed:boolean}> {
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){return this.state.failed?<main className="page"><h1>Halaman belum bisa dibuka</h1><p>Muat ulang untuk mencoba lagi.</p><button onClick={()=>location.reload()}>Muat ulang</button></main>:this.props.children;}
}
export default function App(){
  const [route,setRoute]=useState(location.hash);
  const [contact,setContact]=useState('https://wa.me/6285723191484');
  const courier=route==='#/kurir';
  const admin=route.startsWith('#/admin'),review=route.startsWith('#/ulasan');
  const token=route.startsWith('#/ulasan/')?route.slice('#/ulasan/'.length):'';
  useEffect(()=>{const update=()=>setRoute(location.hash);window.addEventListener('hashchange',update);return()=>window.removeEventListener('hashchange',update);},[]);
  return <Boundary><div className={admin||courier?'admin-shell':'customer-shell'}><header className="site-header"><a href="#/" className="brand" aria-label="Fake Cake beranda">{admin?<><span className="brand-mark" aria-hidden="true">fc.</span> Fake Cake</>:<img src="/figma/souffle-logo.svg" width="170" height="44" alt="Souffle by FakeCake"/>}</a>{courier?<span className="header-note">Pengantaran</span>:admin?<span className="header-note">Japanese souffle pancake</span>:<nav className="header-socials" aria-label="Media sosial Fake Cake"><a href="https://www.instagram.com/souffle_fakecake/" target="_blank" rel="noopener noreferrer" aria-label="Instagram Souffle Fake Cake"><img src="/figma/instagram.svg" width="24" height="24" alt=""/></a><a href={contact} target="_blank" rel="noopener noreferrer" aria-label="WhatsApp Fake Cake"><img src="/figma/whatsapp.svg" width="29" height="29" alt=""/></a></nav>}</header><Suspense fallback={<main className="page" role="status">Memuat halaman…</main>}>{admin?<Admin/>:courier?<Courier/>:review?<ReviewPage key={token} token={token}/>:<Customer onContactChange={setContact}/>}</Suspense><footer className="site-footer"><span>Dibuat sedikit, dinikmati sepenuh hati.</span>{admin&&<a href="#/">Ke beranda</a>}</footer></div></Boundary>;
}
