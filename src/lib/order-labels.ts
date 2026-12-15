import {cakesPerUnit} from './cakes';
import type {AdminData,Order} from './types';

type Choices=Pick<AdminData,'menus'|'glazes'|'toppings'>;
export function orderLabelPackages(order:Order,data:Choices){
 let number=0;
 return order.order_items.flatMap(item=>{
  const menu=data.menus.find(m=>m.id===item.menu_id);
  const id=(item as typeof item&{id?:string}).id;
  const cakes=(order.order_cakes??[]).filter(c=>id?c.order_item_id===id:order.order_items.length===1);
  const size=cakes.length>0&&cakes.length%item.qty===0?cakes.length/item.qty:menu?cakesPerUnit(menu):1;
  return Array.from({length:item.qty},(_,index)=>({
   heading:'Paket '+(++number)+' — '+(menu?.name??'Menu arsip'),
   details:Array.from({length:size},(_,n)=>{
    const cake=cakes.find(c=>c.cake_no===index*size+n+1);
    if(!cake)return 'Cake '+(n+1)+': Detail belum tercatat';
    const glaze=data.glazes?.find(g=>g.id===cake.glaze_id)?.name??'Glaze arsip';
    const topping=data.toppings?.find(t=>t.id===cake.topping_id)?.name??'Topping arsip';
    return 'Cake '+(n+1)+': '+glaze+' + '+topping;
   })
  }));
 });
}

export function paginateOrderLabels(groups:ReturnType<typeof orderLabelPackages>,width:(text:string)=>number){
 const pages:string[][]=[];
 let page:string[]=[];
 function flush(){if(page.length){pages.push(page);page=[];}}
 function wrap(text:string){
  const lines:string[]=[];
  while(width(text)>130){
   let end=1;
   while(end<text.length&&width(text.slice(0,end+1))<=130)end++;
   const space=text.lastIndexOf(' ',end);
   if(space>0)end=space;
   lines.push(text.slice(0,end));text=text.slice(end).trimStart();
  }
  if(text)lines.push(text);
  return lines;
 }
 for(const group of groups){
  let remaining=group.details.flatMap(wrap);
  let heading=wrap(group.heading);
  if(page.length+heading.length+remaining.length>5)flush();
  while(remaining.length){
   if(5-page.length<=heading.length)flush();
   page.push(...heading);
   page.push(...remaining.splice(0,5-page.length));
   if(remaining.length){flush();heading=wrap(group.heading+' (lanj.)');}
  }
 }
 flush();
 return pages;
}

