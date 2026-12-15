import { describe, expect, it } from 'vitest';
import { estimate, validateDraft } from '../src/lib/order';
import { csvText, friendlyError, waLink } from '../src/lib/format';
import type { Draft, Menu, PublicPO, Zone } from '../src/lib/types';
const menus:Menu[]=[{id:'one',slug:'single',name:'Single',price:35000,quota_weight:1,active:true,sort:1},{id:'two',slug:'couple',name:'Couple',price:65000,quota_weight:1,active:true,sort:2}];
const zones:Zone[]=[{id:'zone',name:'Cidahu',fee:5000,active:true,sort:1}];
const po:PublicPO={id:'po',name:'PO',quota:20,used:17,remaining:3,max_per_order:5,is_active:true,is_open:true,finalized_at:null,opens_at:new Date(Date.now()-3600000).toISOString(),closes_at:new Date(Date.now()+3600000).toISOString(),slots:['10–12']};
const draft:Draft={name:'Pembeli',wa:'081234567890',zone:'zone',address:'Jalan contoh 12',landmark:'Depan toko',slot:'10–12',note:'',quantities:{one:1,two:1}};
describe('customer estimates and validation',()=>{
  it('counts Single and Couple each as one package, with zonal shipping',()=>expect(estimate(draft,menus,zones)).toEqual({units:2,subtotal:100000,shipping:5000,total:105000}));
  it('accepts valid no-account customer data',()=>expect(validateDraft(draft,menus,zones,po)).toBeNull());
  it('rejects excess capacity and per-order maximum independently',()=>{
    expect(validateDraft({...draft,quantities:{one:4}},menus,zones,po)).toBe('KUOTA_KURANG:3');
    expect(validateDraft({...draft,quantities:{one:6}},menus,zones,po)).toBe('MAKS_PER_ORDER:5');
  });
  it('does not mutate form data on quota rejection',()=>{const before=structuredClone(draft);validateDraft(draft,menus,zones,{...po,remaining:0});expect(draft).toEqual(before);});
  it('rejects closed or expired PO despite a stale open flag',()=>{
    expect(validateDraft(draft,menus,zones,null)).toBe('PO_TUTUP');
    expect(validateDraft(draft,menus,zones,{...po,closes_at:new Date(0).toISOString()})).toBe('PO_TUTUP');
  });
  it('requires actual zone and allowed delivery slot',()=>{
    expect(validateDraft({...draft,zone:'outside'},menus,zones,po)).toBe('ZONA_TIDAK_VALID');
    expect(validateDraft({...draft,slot:'not-allowed'},menus,zones,po)).toBe('JAM_TIDAK_VALID');
  });
  it('rejects fractional quantities and malformed customer fields',()=>{
    expect(validateDraft({...draft,quantities:{one:1.5}},menus,zones,po)).toBe('QTY_TIDAK_VALID');
    expect(validateDraft({...draft,name:''},menus,zones,po)).toBe('NAMA_TIDAK_VALID');
    expect(validateDraft({...draft,wa:'12'},menus,zones,po)).toBe('WA_TIDAK_VALID');
    expect(validateDraft({...draft,note:'x'.repeat(301)},menus,zones,po)).toBe('CATATAN_TERLALU_PANJANG');
  });
});
describe('safe user output',()=>{
  it('formats a capacity error with remaining count',()=>expect(friendlyError({message:'KUOTA_KURANG:3'})).toContain('3 paket'));
  it('never shows raw database errors to customers',()=>expect(friendlyError({message:'permission denied for relation secret'})).not.toContain('secret'));
  it('normalizes Indonesian WhatsApp and encodes message',()=>expect(waLink('0812 3456 7890','Halo & pesan')).toBe('https://wa.me/6281234567890?text=Halo%20%26%20pesan'));
  it('does not fabricate a link for missing business number',()=>expect(waLink('','Halo')).toBe(''));
  it('escapes CSV formula injection, quotes and linebreaks',()=>{
    const csv=csvText([['name','note'],['=1+1','test "quote"\nnew'],[' @SUM(A1)','normal']]);
    expect(csv).toContain('"\'=1+1"');expect(csv).toContain('"test ""quote""\nnew"');expect(csv).toContain('"\' @SUM(A1)"');
  });
});
