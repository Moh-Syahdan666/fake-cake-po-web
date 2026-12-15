import {useState,useRef,useImperativeHandle,type Ref,type PointerEvent} from 'react';
import type {CakeOption,CakeSelection,Draft,Menu} from '../lib/types';
import {cakesPerUnit,cakeLabel} from '../lib/cakes';
import './cake-builder.css';
import Art from './CakeArt';

type Package={menu_id:string;cakes:CakeSelection[]};
const blank=():CakeSelection=>({glaze_id:'',topping_id:''});
function Icon({slug,kind}:{slug?:string;kind:string}){
  const [failed,setFailed]=useState('');
  const path=slug?`/rakit/ico_${kind}_${slug}.webp`:'';
  return path&&failed!==path?<img src={path} alt="" onError={()=>setFailed(path)}/>:<span aria-hidden="true">+</span>;
}
export default function CakeBuilder({ref,menus,options,max,draft,reviewing,setReviewing,onComplete}:{ref?:Ref<{resume:()=>void}>;menus:Menu[];options:CakeOption[];max:number;draft:Draft;reviewing:boolean;setReviewing:(value:boolean)=>void;onComplete:(quantities:Draft['quantities'],cakes:NonNullable<Draft['cakes']>)=>void}){
  const [cart,setCart]=useState<Package[]>(()=>menus.flatMap(m=>Array.from({length:draft.quantities[m.id]??0},(_,i)=>({menu_id:m.id,cakes:Array.from({length:cakesPerUnit(m)},(_,j)=>draft.cakes?.[m.id]?.[i*cakesPerUnit(m)+j]??blank())}))));
  const [editing,setEditing]=useState<number|null>(null);
  const [menuId,setMenuId]=useState(''),[cakes,setCakes]=useState<CakeSelection[]>([]),[selected,setSelected]=useState(0),[motion,setMotion]=useState('still'),[motionKey,setMotionKey]=useState(0);
  const pointer=useRef<{x:number;y:number;id:number}|null>(null),suppress=useRef(false),release=useRef<ReturnType<typeof setTimeout>|null>(null);
  const menu=menus.find(m=>m.id===menuId),current=cakes[selected]??blank();
  const available=(kind:'glaze'|'topping')=>options.filter(o=>o.kind===kind&&o.available).sort((a,b)=>a.sort-b.sort);
  function selectPackage(next:Menu){if(next.id===menuId)return;setMenuId(next.id);setCakes(Array.from({length:cakesPerUnit(next)},blank));setSelected(0);setMotion('still');setReviewing(false);}
  function cycle(kind:'glaze'|'topping'){const list=available(kind);if(!list.length)return;const key=kind==='glaze'?'glaze_id':'topping_id';const next=list[(list.findIndex(o=>o.id===current[key])+1)%list.length];setMotion(kind==='glaze'?'glaze':'topping');setMotionKey(k=>k+1);setCakes(old=>old.map((c,i)=>i===selected?{...c,[key]:next.id}:c));}
  function move(by:number){if(cakes.length<2)return;setSelected(i=>(i+by+cakes.length)%cakes.length);setMotion('still');}
  function down(e:PointerEvent<HTMLElement>){if((e.target as HTMLElement).closest('.cake-menu'))return;pointer.current={x:e.clientX,y:e.clientY,id:e.pointerId};if(!(e.target as HTMLElement).closest('button'))e.currentTarget.setPointerCapture(e.pointerId);}
  function up(e:PointerEvent<HTMLElement>){const p=pointer.current;pointer.current=null;if(!p||p.id!==e.pointerId)return;const dx=e.clientX-p.x,dy=e.clientY-p.y;if(Math.abs(dx)>40&&Math.abs(dx)>Math.abs(dy)&&cakes.length>1){suppress.current=true;if(release.current)clearTimeout(release.current);release.current=setTimeout(()=>{suppress.current=false;},350);move(dx<0?1:-1);}}
  const choiceValid=(c:CakeSelection,kind:'glaze'|'topping')=>available(kind).some(o=>o.id===c[kind==='glaze'?'glaze_id':'topping_id']);
  const complete=Boolean(menu)&&cakes.length>0&&cakes.every(c=>choiceValid(c,'glaze')&&choiceValid(c,'topping'));
  const lastEdited = useRef<Package | null>(null);
  function editPackage(index:number) {
    const item = cart[index];
    if (!item) return;
    setMenuId(item.menu_id);
    setCakes(structuredClone(item.cakes));
    setEditing(index);
    setSelected(0);
    setMotion('still');
    setReviewing(false);
  }
  useImperativeHandle(ref, () => ({
    resume() {
      const index = lastEdited.current ? cart.indexOf(lastEdited.current) : -1;
      editPackage(index >= 0 ? index : cart.length - 1);
    }
  }));
  function finish(){const item={menu_id:menuId,cakes:structuredClone(cakes)};lastEdited.current=item;updateCart(editing===null?[...cart,item]:cart.map((p,i)=>i===editing?item:p));setEditing(null);setReviewing(true);}
  function updateCart(next:Package[]){setCart(next);const quantities:Draft['quantities']={},selections:NonNullable<Draft['cakes']>={};next.forEach(p=>{quantities[p.menu_id]=(quantities[p.menu_id]??0)+1;selections[p.menu_id]=[...(selections[p.menu_id]??[]),...p.cakes];});onComplete(quantities,selections);}
  const art=(c:CakeSelection,animated=false)=><Art glaze={options.find(o=>o.id===c.glaze_id)?.slug} topping={options.find(o=>o.id===c.topping_id)?.slug} motion={animated?motion:'still'} motionKey={motionKey}/>;
  function menuIcon(kind:'glaze'|'topping'){
    const item=options.find(o=>o.id===current[kind==='glaze'?'glaze_id':'topping_id']);
    const choices=available(kind);
    const next=choices[(choices.findIndex(choice=>choice.id===item?.id)+1)%choices.length];
    const preview=next;
    const title=kind==='glaze'?'Glaze':'Topping';
    return <button type="button" className={`cake-menu-button cake-menu-${kind}`} disabled={!available(kind).length} onClick={()=>cycle(kind)} aria-label={`Ganti ${title}, sekarang ${item?.name??'belum dipilih'}`}><span className="cake-icon"><Icon kind={kind} slug={preview?.slug}/></span><span className="cake-sr-only">{item?.name??title}</span></button>;
  }
  return <section className={`cake-builder ${reviewing?'cake-review':'cake-assembly'}`} aria-label="Rakit Cake-mu">
    <h1>{reviewing?'Cake-mu siap!':menu?'Pilih glaze dan topping':'Pilih paketmu.'}</h1>
    {reviewing?<>
      <div className="stack">{cart.map((p,i)=><article className="card cake-cart" key={i}><div><h3>{menus.find(m=>m.id===p.menu_id)?.name} · Paket {i+1}</h3>{p.cakes.map((c,j)=><p key={j}>Cake {cart.slice(0,i).reduce((n,q)=>n+q.cakes.length,0)+j+1}: {cakeLabel(c,options)}</p>)}</div><div className="row"><button type="button" className="secondary" onClick={()=>editPackage(i)}>Ubah paket {i+1}</button><button type="button" className="text-button" onClick={()=>updateCart(cart.filter((_,j)=>j!==i))}>Hapus paket {i+1}</button></div></article>)}</div>
      <button type="button" className="secondary" disabled={cart.length>=max} onClick={()=>{setEditing(null);setMenuId('');setCakes([]);setSelected(0);setReviewing(false);}}>Tambah paket</button>
      <p className="muted">{cart.length} dari maksimal {max} paket</p>{cart.some(p=>p.cakes.some(c=>!choiceValid(c,'glaze')||!choiceValid(c,'topping')))&&<p className="notice">Ada pilihan yang habis. Ubah paket untuk memilih penggantinya.</p>}
    </>:<>
      <div className="cake-packages" role="group" aria-label="Pilih paket">{menus.map(m=><button type="button" key={m.id} data-menu={m.slug} aria-pressed={menuId===m.id} onClick={()=>selectPackage(m)}><span>{m.name}</span></button>)}</div>
      <div className={`cake-stage ${cakes.length>1?'cake-stage-couple':''}`} onPointerDown={down} onPointerUp={up} onPointerCancel={()=>{pointer.current=null;}} onClickCapture={e=>{if(suppress.current){e.preventDefault();e.stopPropagation();}}} onKeyDown={e=>{if(e.target instanceof HTMLButtonElement&&e.target.closest('.cake-menu'))return;if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();move(e.key==='ArrowRight'?1:-1);}}}>
        {menu&&<div className="cake-menu">{menuIcon('glaze')}{menuIcon('topping')}</div>}
        {cakes.length>1&&<button type="button" className="cake-back" aria-label={`Pilih Cake ${(selected+1)%cakes.length+1}`} onClick={()=>move(1)}>{art(cakes[(selected+1)%cakes.length])}</button>}
        <div className="cake-front" key={selected} tabIndex={0} aria-label={`Cake ${selected+1} dari ${cakes.length||1}`}><div role="img" aria-label={cakeLabel(current,options)}>{art(current,true)}</div></div>
      </div>
      <div className="cake-selection-card" aria-live="polite">
        <strong>Cake {selected+1}</strong>
        <p>Glaze: {options.find(o=>o.id===current.glaze_id)?.name??'Belum dipilih'}</p>
        <p>Topping: {options.find(o=>o.id===current.topping_id)?.name??'Belum dipilih'}</p>
      </div>
      {menu&&(['glaze','topping'] as const).map(kind=>!available(kind).length&&<p key={kind} className="notice">Pilihan {kind} sedang belum tersedia.</p>)}
      <div className="cake-nav">
        <button type="button" className="builder-back" aria-label="Kembali" onClick={()=>{
          setEditing(null);
          if(cart.length)setReviewing(true);
          else location.hash='/';
        }}><img src="/figma/rakit-back.png" alt=""/></button>
        <button type="button" disabled={!complete||(editing===null&&cart.length>=max)} onClick={finish}>Mau dikirim ke mana ? <img src="/figma/rakit-location.png" alt=""/></button>
      </div>
      {editing!==null&&<button type="button" className="secondary" onClick={()=>{setEditing(null);setReviewing(true);}}>Batalkan perubahan paket</button>}{cart.length>0&&<button type="button" className="text-button" onClick={()=>{setEditing(null);setReviewing(true);}}>Lihat {cart.length} paket yang sudah dirakit</button>}
    </>}
  </section>;
}
