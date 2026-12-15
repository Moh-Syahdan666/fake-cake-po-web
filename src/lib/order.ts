import type { Draft, Menu, PublicPO, Zone } from './types';
export function estimate(draft: Draft, menus: Menu[], zones: Zone[]) {
  const units=menus.reduce((n,m)=>n+(draft.quantities[m.id]||0)*m.quota_weight,0);
  const subtotal=menus.reduce((n,m)=>n+(draft.quantities[m.id]||0)*m.price,0);
  const shipping=zones.find(z=>z.id===draft.zone)?.fee??0;
  return {units,subtotal,shipping,total:subtotal+shipping};
}
export function validateDraft(draft: Draft, menus: Menu[], zones: Zone[], po: PublicPO | null): string | null {
  if(!po?.is_open || Date.now()<Date.parse(po.opens_at) || Date.now()>Date.parse(po.closes_at))return 'PO_TUTUP';
  const {units}=estimate(draft,menus,zones);
  if(Object.values(draft.quantities).some(q=>!Number.isInteger(q)||q<0))return 'QTY_TIDAK_VALID';
  if(units<1)return 'ITEM_KOSONG';
  if(units>po.max_per_order)return `MAKS_PER_ORDER:${po.max_per_order}`;
  if(units>po.remaining)return `KUOTA_KURANG:${po.remaining}`;
  if(!zones.some(z=>z.id===draft.zone))return 'ZONA_TIDAK_VALID';
  if(!po.slots.includes(draft.slot))return 'JAM_TIDAK_VALID';
  if(!draft.name.trim() || draft.name.trim().length>80)return 'NAMA_TIDAK_VALID';
  const address=[draft.address.trim(),draft.landmark.trim()].filter(Boolean).join('\nPatokan: ');
  if(address.length<5 || address.length>300)return 'ALAMAT_TIDAK_VALID';
  let wa=draft.wa.replace(/\D/g,'');if(wa.startsWith('0'))wa='62'+wa.slice(1);
  if(!/^\d{9,15}$/.test(wa))return 'WA_TIDAK_VALID';
  if(draft.note.length>300)return 'CATATAN_TERLALU_PANJANG';
  return null;
}
