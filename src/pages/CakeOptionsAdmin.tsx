import {useEffect,useState,type FormEvent} from 'react';
import {rpc} from '../lib/api';
import {friendlyError} from '../lib/format';
import type {AdminData,CakeChoice,Order,ReadyCakeSupply} from '../lib/types';
type Run=(work:()=>Promise<unknown>,message?:string,refresh?:boolean)=>Promise<boolean>;
type Kind='glaze'|'topping';
type DirtyChange=(id:string,dirty:boolean)=>void;
function OptionForm({kind,option,data,run,onDirtyChange}:{kind:Kind;option?:CakeChoice;data:AdminData;run:Run;onDirtyChange:DirtyChange}){
 const label=kind==='glaze'?'glaze':'topping';
 const supply=data.readySupplies?.find(s=>s.kind===kind&&s.option_id===option?.id);
 const [name,setName]=useState(option?.name??''),[active,setActive]=useState(option?.active??true),[sort,setSort]=useState(String(option?.sort??0));
 const [unit,setUnit]=useState(supply?.unit??'g'),[stock,setStock]=useState(supply?String(supply.stock):''),[perCake,setPerCake]=useState(supply?String(supply.qty_per_cake):'');
 const [expectedStock,setExpectedStock]=useState<number|null>(supply?Number(supply.stock):null),[stockEdited,setStockEdited]=useState(false),[dirty,setDirty]=useState(false),[error,setError]=useState(''),[loadingStock,setLoadingStock]=useState(false);
 useEffect(()=>{if(dirty)return;setName(option?.name??'');setActive(option?.active??true);setSort(String(option?.sort??0));setUnit(supply?.unit??'g');setStock(supply?String(supply.stock):'');setPerCake(supply?String(supply.qty_per_cake):'');setExpectedStock(supply?Number(supply.stock):null);setStockEdited(false);},[data,option,supply,dirty]);
 useEffect(()=>{const id=`${kind}:${option?.id??'new'}`;onDirtyChange(id,dirty);return()=>onDirtyChange(id,false);},[kind,option?.id,dirty,onDirtyChange]);
 useEffect(()=>{const warn=(e:BeforeUnloadEvent)=>{if(dirty)e.preventDefault();};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[dirty]);
 async function reloadStock(){setLoadingStock(true);setError('');try{const rows=await rpc<ReadyCakeSupply[]>('admin_ready_cake_supplies');const latest=rows.find(s=>s.kind===kind&&s.option_id===option?.id);if(!latest)throw new Error('PILIHAN_TIDAK_VALID');setStock(String(latest.stock));setExpectedStock(Number(latest.stock));setStockEdited(false);}catch(e){setError(friendlyError(e));}finally{setLoadingStock(false);}}
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();setError('');const slug=option?.slug??name.trim().toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
  if(!name.trim()||name.trim().length>80||!slug||slug.length>80||!sort.trim()||!Number.isInteger(Number(sort))||Math.abs(Number(sort))>2147483647||!perCake.trim()||!Number.isFinite(Number(perCake))||Number(perCake)<=0||Number(perCake)>1000000||!stock.trim()||!Number.isFinite(Number(stock))||Number(stock)<0||Number(stock)>1000000000){setError('Isi stok nol atau lebih dan pemakaian per cake lebih dari nol. Gunakan satuan yang sama.');return;}
  if(((kind==='glaze'?data.glazes:data.toppings)??[]).some(o=>o.id!==option?.id&&o.slug===slug)){setError('Nama ini sudah digunakan. Pilih nama lain.');return;}
  const ok=await run(()=>rpc('save_ready_cake_option',{p_kind:kind,p_id:option?.id??null,p_slug:slug,p_name:name.trim(),p_active:active,p_sort:Number(sort),p_unit:unit,p_qty_per_cake:Number(perCake),p_stock:!supply||stockEdited?Number(stock):null,p_expected_stock:expectedStock}),`${kind==='glaze'?'Glaze':'Topping'} siap pakai disimpan.`);
  if(ok)setDirty(false);
 }
 return <form className={`card stack ${active?'':'admin-archived'}`} onSubmit={e=>void submit(e)}>
  <h3>{option?.name??`Tambah ${label}`}</h3>{error&&<p className="error" role="alert">{error}</p>}
  <div className="admin-grid"><label className="field"><span>Nama {label}</span><input value={name} required maxLength={80} onChange={e=>{setName(e.target.value);setDirty(true);}}/></label><label className="field"><span>Urutan tampil</span><input type="number" value={sort} step={1} required onChange={e=>{setSort(e.target.value);setDirty(true);}}/></label></div>
  <label className="admin-check"><input type="checkbox" checked={active} onChange={e=>{setActive(e.target.checked);setDirty(true);}}/><span>{kind==='glaze'?'Glaze':'Topping'} aktif</span></label>
  <div className="admin-grid"><label className="field"><span>Satuan stok & pemakaian</span><select value={unit} disabled={Boolean(supply)} onChange={e=>{setUnit(e.target.value);setDirty(true);}}><option value="g">Gram (g)</option><option value="ml">Mililiter (ml)</option><option value="pcs">Buah (pcs)</option><option value="keping">Keping</option></select></label>
  <label className="field"><span>Stok {label} saat ini ({unit})</span><input type="number" value={stock} min={0} max={1000000000} step="any" required onChange={e=>{setStock(e.target.value);setStockEdited(true);setDirty(true);}}/></label>
  <label className="field"><span>Pemakaian {label} per 1 cake ({unit})</span><input type="number" value={perCake} min="0.000001" max={1000000} step="any" required onChange={e=>{setPerCake(e.target.value);setDirty(true);}}/></label></div>
  <p className="muted">Catat produk siap pakai yang kamu beli. Stok dan pemakaian per cake memakai satuan yang sama. Perubahan stok dicatat sebagai koreksi; stok yang tidak diedit tetap mengikuti saldo terbaru.</p>
  {!supply&&<p className="notice">Isi stok dan pemakaian per cake untuk mengaktifkan pilihan ini. Tidak perlu membuat resep {label}.</p>}
  {supply&&dirty&&<><button className="secondary" type="button" disabled={loadingStock} onClick={()=>void reloadStock()}>{loadingStock?'Memuat stok…':'Muat saldo stok terbaru'}</button><small className="muted">Memperbarui kolom stok tanpa menghapus nama dan pemakaian per cake. Setelah itu, masukkan koreksi stok lagi bila diperlukan.</small></>}
  <button className="button" type="submit" disabled={!dirty||loadingStock}>Simpan {label}</button>
 </form>;
}
export default function CakeOptionsAdmin({data,run,onDirtyChange}:{data:AdminData;run:Run;onDirtyChange:DirtyChange}){
 return <section className="stack" aria-label="Kelola pilihan Rakit Cake"><h2>Stok glaze & topping siap pakai</h2><p className="notice">Glaze dan topping dibeli jadi. Cukup isi stok, satuan, dan jumlah yang dipakai untuk satu cake. Pilihan yang stoknya tidak cukup akan otomatis dilewati pelanggan.</p>
 {(['glaze','topping'] as const).map(kind=><section className="stack" key={kind}><h3>{kind==='glaze'?'Glaze':'Topping'}</h3>{[...((kind==='glaze'?data.glazes:data.toppings)??[])].sort((a,b)=>a.sort-b.sort||a.name.localeCompare(b.name)).map(option=><OptionForm key={option.id} kind={kind} option={option} data={data} run={run} onDirtyChange={onDirtyChange}/>)}<details><summary className="admin-add">Tambah {kind}</summary><OptionForm kind={kind} data={data} run={run} onDirtyChange={onDirtyChange}/></details></section>)}
 </section>;
}

export function cakeSelectionText(order: Order, data: Pick<AdminData, 'glazes' | 'toppings' | 'menus'>) {
  if (!order.order_cakes?.length) return 'Pesanan lama · pilihan per cake belum tercatat';
  const itemNumbers = new Map<string, number>();
  return [...order.order_cakes].sort((a, b) => a.order_item_id.localeCompare(b.order_item_id) || a.cake_no - b.cake_no).map(cake => {
    if (!itemNumbers.has(cake.order_item_id)) itemNumbers.set(cake.order_item_id, itemNumbers.size + 1);
    const glaze = data.glazes?.find(g => g.id === cake.glaze_id)?.name ?? `Glaze arsip (${cake.glaze_id})`;
    const topping = data.toppings?.find(t => t.id === cake.topping_id)?.name ?? `Topping arsip (${cake.topping_id})`;
    // Nested order_items includes its database ID even when older shared types omit it.
    const item = order.order_items.find(i => 'id' in i && i.id === cake.order_item_id);
    const menu = data.menus.find(m => m.id === item?.menu_id);
    return `${menu?.name ?? `Item ${itemNumbers.get(cake.order_item_id)}`} · Cake ${cake.cake_no}: ${glaze} + ${topping}`;
  }).join('; ');
}

export function CakeKitchenSummary({ data, orders, poId }: { data: AdminData; orders: Order[]; poId: string }) {
  const combos = data.combos?.filter(c => c.po_id === poId) ?? [];
  const legacy = orders.filter(o => o.status !== 'dibatalkan' && !o.order_cakes?.length).length;
  return <section className="card stack"><h3>Rekap dapur · glaze + topping</h3>
    <p className="muted">Kombinasi tercatat dari server untuk PO terpilih, termasuk pesanan selesai. Pesanan dibatalkan tidak dihitung.</p>
    {combos.map((c, index) => <p className="admin-line" key={`${c.glaze}-${c.topping}-${index}`}><span>{c.glaze} + {c.topping}</span><strong>{c.cakes} cake</strong></p>)}
    {!combos.length && <p className="muted">Belum ada kombinasi cake tercatat untuk PO ini.</p>}
    {legacy > 0 && <p className="notice">{legacy} pesanan lama belum memiliki pilihan per cake. Paketnya tetap dihitung pada total menu; pilihan glaze dan topping tidak disimpulkan.</p>}
  </section>;
}
