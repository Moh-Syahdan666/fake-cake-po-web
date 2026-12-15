import {describe,it,expect} from 'vitest';
import {cakeItems,validCakes,cakesPerUnit} from '../src/lib/cakes';
import type {Draft,Menu} from '../src/lib/types';
const menus:Menu[]=[{id:'s',slug:'single',name:'Jomblo',price:35,sort:1,quota_weight:1,active:true,cakes_per_unit:1},{id:'c',slug:'couple',name:'Kembar',price:65,sort:2,quota_weight:1,active:true,cakes_per_unit:2}];
const cake={glaze_id:'g',topping_id:'t'};
const draft:Draft={name:'',wa:'',zone:'',address:'',landmark:'',note:'',slot:'',quantities:{s:3,c:1},cakes:{s:[cake,{...cake,topping_id:'other'},cake],c:[cake,cake]}};
describe('per-cake checkout payload',()=>{
 it('aggregates menu items without losing individual selections',()=>{const items=cakeItems(draft,menus);expect(items).toHaveLength(2);expect(items[0].qty).toBe(3);expect(items[0].cakes).toHaveLength(3);expect(items[0].cakes[1].topping_id).toBe('other');expect(items[1].cakes).toHaveLength(2);expect(validCakes(draft,menus)).toBe(true);});
 it('rejects missing or incomplete per-cake selections',()=>{expect(validCakes({...draft,cakes:{}},menus)).toBe(false);expect(validCakes({...draft,cakes:{...draft.cakes,c:[{glaze_id:'g',topping_id:''},cake]}},menus)).toBe(false);});
 it('retains legacy menu names and uses the server cake count',()=>{expect(cakesPerUnit(menus[1])).toBe(2);expect(cakeItems(draft,menus)[1].menu_id).toBe('c');});
});
