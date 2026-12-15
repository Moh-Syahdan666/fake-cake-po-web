export type Status = 'baru' | 'lunas' | 'dimasak' | 'diantar' | 'selesai' | 'dibatalkan';
export interface Menu { id: string; slug: string; name: string; price: number; quota_weight: number; active: boolean; sort: number; cakes_per_unit?:number }
export interface Zone { id: string; name: string; fee: number; active: boolean; sort: number }
export interface PO { id: string; name: string; opens_at: string; closes_at: string; quota: number; max_per_order: number; slots: string[]; is_active: boolean; finalized_at: string | null }
export interface PublicPO extends PO { remaining: number; used: number; is_open: boolean }
export interface Settings { id: boolean; bank_name: string; bank_account: string; bank_holder: string; qris_url: string; admin_wa: string; website_url?:string }
export interface Item { menu_id: string; qty: number; unit_price: number; quota_weight: number }
export interface Order { id: string; code: string; seq: number; po_id: string; customer_name: string; wa: string; zone_id: string; zone_name: string; address: string; delivery_slot: string; note: string | null; status: Status; subtotal: number; shipping_fee: number; total: number; proof_path: string; created_at: string; order_items: Item[]; order_cakes?:OrderCake[] }
export interface Ingredient { id: string; name: string; unit: string; pack_size: number; active: boolean }
export interface Recipe { menu_id: string; ingredient_id: string; qty_per_unit: number }
export interface Stock { ingredient_id: string; name: string; unit: string; pack_size: number; stock: number }
export interface Need extends Stock { po_id: string; need: number; shortage: number; packs_to_buy: number }
export interface Finance { po_id: string; name: string; opens_at: string; paket_terjual: number; orders_active: number; orders_paid: number; omzet_menu: number; omzet_ongkir: number; pengeluaran: number; laba_bersih: number }
export interface Expense { id: string; po_id: string | null; description: string; amount: number; created_at: string }
export interface Review { id: string; display_name: string; comment: string; taste_rating: number; texture_rating: number; delivery_rating: number; published: boolean; sort: number; created_at: string; order_id?:string|null; order_code?:string|null }
export interface PublicData { menus: Menu[]; zones: Zone[]; po: PublicPO | null; settings: Settings | null; reviews: Review[]; options?:CakeOption[] }
export interface AdminData { menus: Menu[]; zones: Zone[]; pos: PO[]; orders: Order[]; ingredients: Ingredient[]; recipes: Recipe[]; stock: Stock[]; needs: Need[]; finance: Finance[]; expenses: Expense[]; settings: Settings | null; reviews: Review[]; glazes?:CakeChoice[]; toppings?:CakeChoice[]; glazeRecipes?:CakeRecipe[]; toppingRecipes?:CakeRecipe[]; combos?:CakeCombo[]; readySupplies?:ReadyCakeSupply[] }
export interface RecipeInput { id: string | null; name: string; unit: string; pack_size: number; stock: number | null; expected_stock?: number; active: boolean; recipes: {menu_id: string; qty_per_unit: number}[] }
export interface Receipt { code: string; status: Status; subtotal: number; shipping_fee: number; total: number }
export interface Draft { name: string; wa: string; zone: string; address: string; landmark: string; slot: string; note: string; quantities: Record<string, number>; cakes?:Record<string,CakeSelection[]> }

export interface CakeSelection {glaze_id:string; topping_id:string}
export interface CakeChoice {id:string;slug:string;name:string;active:boolean;sort:number}
export interface CakeOption extends CakeChoice {kind:'glaze'|'topping';available:boolean;remaining_cakes:number}
export interface CakeRecipe {glaze_id?:string;topping_id?:string;ingredient_id:string;qty_per_cake:number}
export interface OrderCake extends CakeSelection {id:string;order_id:string;order_item_id:string;cake_no:number}
export interface CakeCombo {po_id:string;glaze:string;topping:string;cakes:number}

export interface ReadyCakeSupply {kind:"glaze"|"topping";option_id:string;ingredient_id:string;unit:string;stock:number;qty_per_cake:number}
