import {useEffect,useState,type FormEvent} from 'react';
import {requireDb} from '../lib/api';
import type {Order} from '../lib/types';
import {PhotoLink} from './Courier';

type Driver={id:string;name:string;email:string;active:boolean};
type Assignment={order_id:string;courier_id:string;proof_key:string;received_at:string|null};
export default function CourierAssignments({orders}:{orders:Order[]}){
  const [drivers,setDrivers]=useState<Driver[]>([]),[jobs,setJobs]=useState<Assignment[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  async function load(){
    const db=requireDb();
    const [d,a]=await Promise.all([db.from('couriers').select('id,name,email,active').order('name'),
      orders.length?db.from('delivery_assignments').select('order_id,courier_id,proof_key,received_at').in('order_id',orders.map(o=>o.id)):Promise.resolve({data:[],error:null})]);
    if(d.error||a.error)throw new Error('Daftar kurir belum dapat dimuat.');
    setDrivers(d.data??[]);setJobs(a.data??[]);
  }
  useEffect(()=>{void load().catch(e=>setError(e.message));},[orders.map(o=>o.id+o.status).join(',')]);
  async function change(work:()=>PromiseLike<{error:unknown}>){
    setBusy(true);setError('');
    try{const {error}=await work();if(error)throw error;await load();return true;}
    catch{setError('Perubahan gagal. Periksa email atau status pesanan, lalu coba lagi.');return false;}finally{setBusy(false);}
  }
  async function add(e:FormEvent<HTMLFormElement>){
    e.preventDefault();const form=e.currentTarget,fields=new FormData(form);
    if(await change(()=>requireDb().from('couriers').insert({name:String(fields.get('name')).trim(),email:String(fields.get('email')).trim().toLowerCase()})))form.reset();
  }
  const assignable=orders.filter(o=>['lunas','dimasak','diantar'].includes(o.status)||jobs.some(j=>j.order_id===o.id&&j.received_at));
  return <section className="card stack"><h3>Penugasan kurir</h3><a href="#/kurir" target="_blank" rel="noreferrer">Buka halaman kurir ↗</a>
    <details><summary>Kelola kurir</summary><form className="stack" onSubmit={add}><label className="field">Nama kurir<input name="name" required maxLength={80}/></label><label className="field">Email kurir<input name="email" type="email" required maxLength={254}/></label><button disabled={busy}>Daftarkan kurir</button></form>
    {drivers.map(d=><div className="admin-line" key={d.id}><span>{d.name}<small>{d.email}</small></span><button className="secondary" disabled={busy} onClick={()=>void change(()=>requireDb().from('couriers').update({active:!d.active}).eq('id',d.id))}>{d.active?'Nonaktifkan':'Aktifkan'}</button></div>)}</details>
    {assignable.map(o=>{const job=jobs.find(j=>j.order_id===o.id);return <div className="stack" key={o.id}>{job?.received_at?<><strong>{o.code} · Diterima</strong><PhotoLink db={requireDb()} photoKey={job.proof_key}/></>:<label className="field">{o.code} · {o.customer_name}<select disabled={busy} value={job?.courier_id??''} onChange={e=>{const id=e.target.value;void change(()=>requireDb().rpc('assign_delivery',{p_order:o.id,p_courier:id||null}));}}><option value="">Belum ditugaskan</option>{drivers.filter(d=>d.active||d.id===job?.courier_id).map(d=><option key={d.id} value={d.id} disabled={!d.active}>{d.name}{d.active?'':' (nonaktif)'}</option>)}</select></label>}</div>;})}
    {error&&<p role="alert">{error}</p>}</section>;
}
