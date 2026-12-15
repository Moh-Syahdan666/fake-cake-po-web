import type {CakeSelection,Draft,Menu} from './types';
export const cakesPerUnit=(m:Menu)=>m.cakes_per_unit??(m.slug==='couple'?2:1);
export function cakeItems(draft:Draft,menus:Menu[]){return menus.filter(m=>(draft.quantities[m.id]??0)>0).map(m=>({menu_id:m.id,qty:draft.quantities[m.id],cakes:draft.cakes?.[m.id]??[]}));}
export function validCakes(draft:Draft,menus:Menu[]){return cakeItems(draft,menus).every(i=>i.cakes.length===i.qty*cakesPerUnit(menus.find(m=>m.id===i.menu_id)!)&&i.cakes.every(c=>c.glaze_id&&c.topping_id));}
export function cakeLabel(c:CakeSelection,options:{id:string;name:string}[]){return [options.find(o=>o.id===c.glaze_id)?.name,options.find(o=>o.id===c.topping_id)?.name].filter(Boolean).join(' + ')||'Belum dipilih';}
