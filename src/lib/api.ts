import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { AdminData, PublicData, RecipeInput, Review } from './types';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
const schema = import.meta.env.VITE_SUPABASE_DB_SCHEMA || 'public';
export const proofBucket = import.meta.env.VITE_SUPABASE_PROOF_BUCKET || 'payment-proofs';
export const configured = Boolean(url && key);
// Customer requests must never inherit an owner's authenticated session.
export const publicDb: SupabaseClient | null = configured ? createClient(url, key, {db:{schema},auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}}) : null;
let adminDb: SupabaseClient | null = null;
export function openAdminSession() {
  // Remove the persistent session left by older builds on this browser.
  try { localStorage.removeItem('fake-cake-admin'); } catch { /* Storage may be disabled. */ }
  adminDb = configured ? createClient(url,key,{db:{schema},auth:{
    storageKey:'fake-cake-admin-' + crypto.randomUUID(),persistSession:false,detectSessionInUrl:false
  }}) : null;
  return adminDb;
}
export function closeAdminSession(client: SupabaseClient) {
  if (adminDb === client) adminDb = null;
  void client.auth.stopAutoRefresh();
  void client.auth.signOut({scope:'local'}).catch(()=>{});
}
export function requireDb(db = adminDb): SupabaseClient { if (!db) throw new Error('KONFIGURASI_BELUM_ADA'); return db; }
export async function rpc<T = unknown>(name: string, args: Record<string, unknown> = {}, db = adminDb): Promise<T> {
  const {data,error} = await requireDb(db).rpc(name,args); if(error) throw error; return data as T;
}
async function rows<T>(db: SupabaseClient, table: string, select = '*'): Promise<T[]> {
  const {data,error} = await db.from(table).select(select); if(error) throw error; return (data ?? []) as T[];
}
export async function loadPublic(): Promise<PublicData> {
  const db=requireDb(publicDb);
  const [menus,zones,pos,settings,options]=await Promise.all([rows<PublicData['menus'][number]>(db,'menu_items'),rows<PublicData['zones'][number]>(db,'zones'),rows<NonNullable<PublicData['po']>>(db,'public_po_status'),rows<NonNullable<PublicData['settings']>>(db,'shop_settings'),rows<NonNullable<PublicData['options']>[number]>(db,'public_option_availability')]);
  const {data:reviews,error:reviewError}=await db.from('reviews').select('id,display_name,comment,taste_rating,texture_rating,delivery_rating,published,sort,created_at').eq('published',true).order('sort').order('created_at',{ascending:false}).order('id').limit(5);
  if(reviewError)throw reviewError;
  return {menus:menus.sort((a,b)=>a.sort-b.sort),zones:zones.sort((a,b)=>a.sort-b.sort),po:pos[0]??null,settings:settings[0]??null,options:options.sort((a,b)=>a.sort-b.sort),reviews:(reviews??[]) as Review[]};
}
export async function loadAdmin(): Promise<AdminData> {
  const db=requireDb();
  if (!await rpc<boolean>('is_admin')) throw new Error('BUKAN_ADMIN');
  const [menus,zones,pos,orders,ingredients,recipes,stock,needs,finance,expenses,settings,reviews,glazes,toppings,glazeRecipes,toppingRecipes,combos,readySupplies] = await Promise.all([
    rows<AdminData['menus'][number]>(db,'menu_items'),rows<AdminData['zones'][number]>(db,'zones'),rows<AdminData['pos'][number]>(db,'po_sessions'),rows<AdminData['orders'][number]>(db,'orders','*, order_items(*), order_cakes(*)'),rows<AdminData['ingredients'][number]>(db,'ingredients'),rows<AdminData['recipes'][number]>(db,'recipes'),rows<AdminData['stock'][number]>(db,'v_stock'),rows<AdminData['needs'][number]>(db,'v_ingredient_status'),rows<AdminData['finance'][number]>(db,'v_po_finance'),rows<AdminData['expenses'][number]>(db,'expenses'),rows<NonNullable<AdminData['settings']>>(db,'shop_settings'),rpc<Review[]>('admin_reviews'),rows<NonNullable<AdminData['glazes']>[number]>(db,'glazes'),rows<NonNullable<AdminData['toppings']>[number]>(db,'toppings'),rows<NonNullable<AdminData['glazeRecipes']>[number]>(db,'glaze_recipes'),rows<NonNullable<AdminData['toppingRecipes']>[number]>(db,'topping_recipes'),rows<NonNullable<AdminData['combos']>[number]>(db,'v_po_cake_combos'),rpc<NonNullable<AdminData['readySupplies']>>('admin_ready_cake_supplies')
  ]);
  return {menus:menus.sort((a,b)=>a.sort-b.sort),zones:zones.sort((a,b)=>a.sort-b.sort),pos:pos.sort((a,b)=>b.opens_at.localeCompare(a.opens_at)),orders:orders.sort((a,b)=>a.seq-b.seq),ingredients,recipes,stock,needs,finance,expenses,glazes,toppings,glazeRecipes,toppingRecipes,combos,readySupplies,settings:settings[0]??null,reviews:reviews.sort((a,b)=>a.sort-b.sort||b.created_at.localeCompare(a.created_at)||a.id.localeCompare(b.id))};
}
export async function saveRecipes(ingredients: RecipeInput[]): Promise<void> { await rpc('save_recipes',{p_ingredients:ingredients}); }
export async function upsert(table: 'menu_items'|'zones'|'shop_settings'|'expenses'|'reviews', value: Record<string,unknown>): Promise<void> {
  const {error}=await requireDb().from(table).upsert(value); if(error)throw error;
}
export async function deleteReview(id:string):Promise<void>{
  const {data,error}=await requireDb().from('reviews').delete().eq('id',id).select('id');if(error)throw error;if(!data?.length)throw new Error('BUKAN_ADMIN');
}
export async function setReviewPublished(id:string,published:boolean):Promise<void>{
  const {data,error}=await requireDb().from('reviews').update({published}).eq('id',id).select('id');if(error)throw error;if(!data?.length)throw new Error('BUKAN_ADMIN');
}
