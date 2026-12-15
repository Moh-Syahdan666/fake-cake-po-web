import { test, expect, type Page } from '@playwright/test';
const single='20000000-0000-4000-8000-000000000001',zone='30000000-0000-4000-8000-000000000001';
const menu=[{id:single,slug:'single',name:'Single',price:35000,quota_weight:1,active:true,sort:1,cakes_per_unit:1},{id:'20000000-0000-4000-8000-000000000002',slug:'couple',name:'Couple',price:65000,quota_weight:1,active:true,sort:2,cakes_per_unit:2}];
const options=[{kind:'glaze',id:'70000000-0000-4000-8000-000000000001',slug:'dark',name:'Dark Coklat',sort:1,available:true,remaining_cakes:10},{kind:'glaze',id:'70000000-0000-4000-8000-000000000002',slug:'tiramisu',name:'Tiramisu',sort:2,available:true,remaining_cakes:10},{kind:'topping',id:'80000000-0000-4000-8000-000000000001',slug:'oreo',name:'Oreo',sort:1,available:true,remaining_cakes:10},{kind:'topping',id:'80000000-0000-4000-8000-000000000002',slug:'almond',name:'Almond',sort:2,available:false,remaining_cakes:0},{kind:'topping',id:'80000000-0000-4000-8000-000000000003',slug:'keju',name:'Keju',sort:3,available:true,remaining_cakes:10}];
const settings={id:true,bank_name:'Bank uji',bank_account:'1234567890',bank_holder:'Pemilik uji',qris_url:'',admin_wa:'6281234567890'};
const po={id:'40000000-0000-4000-8000-000000000001',name:'PO pengujian',opens_at:new Date(Date.now()-3600000).toISOString(),closes_at:new Date(Date.now()+3600000).toISOString(),quota:20,max_per_order:5,remaining:10,used:10,slots:['10–12'],is_open:true,is_active:true,finalized_at:null};
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
const reviewToken='a'.repeat(64);
async function selectAdminPage(page:Page,name:string) {
  const nav=page.getByRole('navigation',{name:'Halaman admin'});
  await nav.waitFor();
  const direct=nav.getByRole('button',{name,exact:true});
  if(await direct.count()){await direct.click();return;}
  await nav.getByRole('button',{name:'Lainnya'}).click();
  await page.getByRole('dialog').getByRole('button',{name,exact:true}).click();
}
async function fixtures(page:Page,{quotaError=false,stockError=false,admin=false,networkFailOnce=false,withReviews=false,invalidReview=false,closedPO=false,orderStatus='',orderRows,website=''}:{quotaError?:boolean;stockError?:boolean;admin?:boolean;networkFailOnce?:boolean;withReviews?:boolean;invalidReview?:boolean;closedPO?:boolean;orderStatus?:string;orderRows?:{id:string;code:string;status:string;created_at:string}[];website?:string}={}){
  const availableOptions=structuredClone(options);
  const readySupplies:Record<string,unknown>[]=[];
  const orders:Record<string,unknown>[]=[];let privateReads=0,uploads=0;const writes:Record<string,unknown>[]=[];
  let reviews:Record<string,unknown>[]=withReviews?[{id:'50000000-0000-4000-8000-000000000001',display_name:'Pelanggan uji',comment:'Ulasan khusus pengujian tampilan.',taste_rating:4,texture_rating:5,delivery_rating:3,published:true,sort:0,created_at:new Date().toISOString()}]:[];
  const reviewWrites:Record<string,unknown>[]=[];
  let used=false;
  const existingOrder={id:'60000000-0000-4000-8000-000000000001',code:'FC-ABCD',seq:1,po_id:po.id,customer_name:'Pembeli uji',wa:'6281234567890',zone_id:zone,zone_name:'Cidahu',address:'Alamat uji',delivery_slot:'10–12',note:null,status:orderStatus,subtotal:35000,shipping_fee:5000,total:40000,proof_path:'proof.jpg',created_at:new Date().toISOString(),order_items:[{menu_id:single,qty:1,unit_price:35000,quota_weight:1}]};
  await page.route('https://fake-cake.supabase.test/**',async route=>{
    const request=route.request(),path=new URL(request.url()).pathname;
    const ok=(body:unknown,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
    if(path.includes('/auth/v1/token')){
      const jwt=`eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({sub:'10000000-0000-4000-8000-000000000001',role:'authenticated',exp:Math.floor(Date.now()/1000)+3600})).toString('base64url')}.fixture`;
      return ok({access_token:jwt,refresh_token:'fixture',token_type:'bearer',expires_in:3600,user:{id:'10000000-0000-4000-8000-000000000001',aud:'authenticated',role:'authenticated',email:'owner@example.test',app_metadata:{provider:'email'},user_metadata:{}}});
    }
    if(path.endsWith('/rpc/admin_ready_cake_supplies'))return ok(readySupplies);
    if(path.endsWith('/rpc/save_ready_cake_option')){const b=request.postDataJSON();writes.push(b);const previous=readySupplies.find(s=>s.option_id===b.p_id);if(previous&&b.p_stock!==null&&b.p_stock!==b.p_expected_stock&&b.p_expected_stock!==previous.stock)return ok({message:'STOK_BERUBAH',code:'P0001'},400);const row={kind:b.p_kind,option_id:b.p_id,ingredient_id:'90000000-0000-4000-8000-000000000002',unit:b.p_unit,stock:b.p_stock??previous?.stock??0,qty_per_cake:b.p_qty_per_cake};if(previous)Object.assign(previous,row);else readySupplies.push(row);return ok(b.p_id);}
    if(path.endsWith('/rpc/is_admin'))return ok(admin);
    if(path.endsWith('/rpc/admin_reviews'))return admin?ok(reviews):ok({message:'BUKAN_ADMIN'},403);
    if(path.endsWith('/rpc/create_review_invitation'))return existingOrder.status==='selesai'?ok(reviewToken):ok({message:'PESANAN_BELUM_SELESAI'},400);
    if(path.endsWith('/rpc/advance_status')){existingOrder.status='selesai';return ok('selesai');}
    if(path.endsWith('/rpc/review_invitation_status'))return request.postDataJSON().p_token===reviewToken?ok({state:used?'submitted':'available'}):ok({message:'TAUTAN_ULASAN_TIDAK_VALID'},400);
    if(path.endsWith('/rpc/submit_invited_review')){
      const body=request.postDataJSON();reviewWrites.push(body);
      if(invalidReview)return ok({message:'TAUTAN_ULASAN_TIDAK_VALID',code:'P0001'},400);
      used=true;reviews.push({id:'50000000-0000-4000-8000-000000000002',display_name:body.p_display_name,comment:body.p_comment,taste_rating:body.p_taste_rating,texture_rating:body.p_texture_rating,delivery_rating:body.p_delivery_rating,published:false,order_id:existingOrder.id,order_code:'FC-ABCD',sort:0,created_at:new Date().toISOString()});
      return ok({received:true});
    }
    if(path.includes('/storage/v1/object/')){uploads++;return ok({Key:'payment-proofs/test.jpg'});}
    if(path.endsWith('/rpc/create_order')){
      orders.push(request.postDataJSON());
      if(networkFailOnce&&orders.length===1)return route.abort('failed');
      if(stockError){availableOptions.find(o=>o.slug==='oreo')!.available=false;return ok({message:'PILIHAN_HABIS',code:'P0001'},400);}
      if(quotaError)return ok({message:'KUOTA_KURANG:0',code:'P0001'},400);
      return ok({code:'FC-TEST',status:'baru',subtotal:35000,shipping_fee:5000,total:40000});
    }
    const table=path.split('/').at(-1);
    if(table==='reviews'){
      if(request.method()==='POST'){const body=request.postDataJSON();reviewWrites.push(body);reviews.push({...body,id:body.id??'50000000-0000-4000-8000-000000000002',created_at:new Date().toISOString()});return ok(null,201);}
      if(request.method()==='PATCH'){const id=new URL(request.url()).searchParams.get('id')?.replace('eq.','');const body=request.postDataJSON();reviews=reviews.map(r=>r.id===id?{...r,...body}:r);return ok([{id}]);}
      return ok(new URL(request.url()).searchParams.has('published')?reviews.filter(r=>r.published):reviews);
    }
    if(table==='orders'){privateReads++;return ok(orderRows?.map(row=>({...existingOrder,...row})) ?? (orderStatus?[existingOrder]:[]));}
    if(table==='po_sessions')return ok(orderStatus?[po]:[]);
    if(request.method()==='POST'&&table==='shop_settings'){writes.push(request.postDataJSON());return ok(null,201);}
    if(table==='glazes')return ok(availableOptions.filter(o=>o.kind==='glaze').map(o=>({...o,active:true})));
    if(table==='toppings')return ok(availableOptions.filter(o=>o.kind==='topping').map(o=>({...o,active:true})));
    if(table==='ingredients')return ok([{id:'90000000-0000-4000-8000-000000000001',name:'Bahan uji',unit:'g',pack_size:100,active:true}]);
    if(table==='public_option_availability')return ok(availableOptions);
    if(table==='menu_items')return ok(menu);
    if(table==='zones')return ok([{id:zone,name:'Cidahu',fee:5000,active:true,sort:1}]);
    if(table==='public_po_status')return ok(closedPO?[]:[po]);
    if(table==='shop_settings')return ok([{...settings,website_url:website}]);
    return ok([]);
  });
  return {orders,writes,privateReads:()=>privateReads,uploads:()=>uploads,reviewWrites,changeSupplyStock:(stock:number)=>{if(readySupplies[0])readySupplies[0].stock=stock;}};
}
async function buildSingle(page:Page){
 await page.getByRole('button',{name:'Single',exact:true}).click();await page.getByRole('button',{name:/Ganti Glaze/}).click();await page.getByRole('button',{name:/Ganti Topping/}).click();await page.getByRole('button',{name:'Mau dikirim ke mana ?',exact:true}).click();await expect(page.getByLabel('Zona antar')).toBeVisible();await expect(page.getByText(/Rp\s*[\d.]+/)).toHaveCount(0);
}
async function fillOrder(page:Page){
  await page.goto('/');await page.getByRole('button',{name:'Pesan pancake',exact:true}).click();
  await buildSingle(page);
  await page.getByLabel('Zona antar').selectOption(zone);
  await page.getByRole('textbox',{name:'Alamat lengkap',exact:true}).fill('Jalan pengujian nomor 12');
  await page.getByLabel('Jam antar').selectOption('10–12');
  await page.getByLabel('Nama',{exact:true}).fill('Pembeli uji');
  await page.getByLabel('Nomor WhatsApp',{exact:true}).fill('081234567890');
  await page.getByRole('button',{name:'Lanjut ke pembayaran'}).click();
  await page.getByLabel('Foto bukti pembayaran').setInputFiles({name:'bukti.png',mimeType:'image/png',buffer:png});
  await expect(page.getByText(/siap dikirim/)).toBeVisible();
}
test('mobile customer completes order with compressed proof and server receipt',async({page})=>{
  const fixture=await fixtures(page);await fillOrder(page);
  await page.getByRole('button',{name:'Kirim pesanan',exact:true}).dblclick();
  await expect(page.getByText('FC-TEST',{exact:true})).toBeVisible();
  expect(fixture.orders).toHaveLength(1);expect(fixture.orders[0]).not.toHaveProperty('total');
  expect(fixture.orders[0].p_proof_path).toMatch(/\.jpg$/);
  expect(fixture.orders[0].p_po_id).toBe(po.id);
  await expect(page.getByRole('link',{name:'Konfirmasi lewat WhatsApp'})).toHaveAttribute('href',/FC-TEST/);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:'docs/evidence/customer-confirmation-360.png',fullPage:true});
  await page.reload();await expect(page.getByText('FC-TEST',{exact:true})).toBeVisible();
});
test('homepage shows one accessible Rate and fits mobile',async({page})=>{
  await fixtures(page,{withReviews:true});await page.goto('/');
  await expect(page.getByRole('heading',{name:'Kata mereka tentang Fake Cake'})).toBeVisible();
  await expect(page.locator('.review-ratings dt')).toHaveText(['Rate']);
  await expect(page.getByRole('img',{name:'Rate: 4 dari 5 bintang',exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:'docs/evidence/reviews-360.png',fullPage:true});
});
test('empty reviews do not invent testimonials or stars',async({page})=>{
  await fixtures(page);await page.goto('/');await expect(page.getByRole('button',{name:'Pesan pancake',exact:true})).toBeVisible();await expect(page.getByText('Tulis ulasan',{exact:true})).toHaveCount(0);await expect(page.getByRole('heading',{name:'Kata mereka tentang Fake Cake'})).toHaveCount(0);
});
async function fillReview(page:Page){
  await page.goto('/#/ulasan/'+reviewToken);
  await expect(page.getByLabel('Kode pesanan sebelumnya')).toHaveCount(0);
  await expect(page.getByRole('textbox',{name:/WhatsApp/})).toHaveCount(0);
  await page.getByRole('textbox',{name:/^Nama tampilan/}).fill('Pembeli uji');await page.getByRole('textbox',{name:'Ulasan kamu',exact:true}).fill('Isi khusus pengujian ulasan pelanggan.');
  await expect(page.getByRole('radio')).toHaveCount(5);
  await page.getByRole('radio',{name:'Rate 4 bintang',exact:true}).check();
}
test('private link accepts rating without order code or phone; homepage awaits moderation',async({page})=>{
  const fixture=await fixtures(page,{admin:true,closedPO:true});await fillReview(page);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:'docs/evidence/customer-review-form-360.png',fullPage:true});
  await page.getByRole('button',{name:'Kirim ulasan',exact:true}).dblclick();await expect(page.getByRole('status')).toContainText('menunggu persetujuan admin');
  expect(fixture.reviewWrites).toHaveLength(1);expect(fixture.reviewWrites[0]).toMatchObject({p_token:reviewToken,p_taste_rating:4,p_texture_rating:4,p_delivery_rating:4});expect(fixture.reviewWrites[0]).not.toHaveProperty('p_wa');expect(fixture.reviewWrites[0]).not.toHaveProperty('published');
  await expect(page.getByRole('heading',{name:'Kata mereka tentang Fake Cake'})).toHaveCount(0);
  await page.goto('/#/admin');await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Kata sandi').fill('test-password-only');await page.getByRole('button',{name:'Masuk',exact:true}).click();await selectAdminPage(page,'Ulasan');
  await expect(page.getByText(/Pesanan: FC-ABCD/)).toBeVisible();await page.getByRole('button',{name:'Tampilkan',exact:true}).click();await expect(page.getByText('Ditampilkan',{exact:true})).toBeVisible();
  await page.goto('/');await expect(page.getByRole('heading',{name:'Kata mereka tentang Fake Cake'})).toBeVisible();
});
test('admin separates delivery from completion and prepares a public WhatsApp link',async({page})=>{
  await fixtures(page,{admin:true,orderStatus:'selesai',website:'https://fake-cake.pages.dev/'});await page.goto('/#/admin');await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Kata sandi').fill('test-password-only');await page.getByRole('button',{name:'Masuk',exact:true}).click();await selectAdminPage(page,'Pesanan');
  await page.getByText('FC-ABCD · Pembeli uji',{exact:true}).click();await expect(page.getByRole('button',{name:'Siapkan tautan ulasan'})).toHaveCount(1);
  await expect(page.getByRole('button',{name:'Tandai selesai',exact:true})).toHaveCount(0);await page.getByRole('button',{name:'Siapkan tautan ulasan'}).click();
  const whatsapp=page.getByRole('link',{name:'Buka WhatsApp untuk minta ulasan'});await expect(whatsapp).toHaveAttribute('href',/wa\.me/);const href=await whatsapp.getAttribute('href');expect(decodeURIComponent(href!)).toContain('https://fake-cake.pages.dev/#/ulasan/'+reviewToken);
});
test('localhost invitations remain previews and are not offered as WhatsApp links',async({page})=>{
  await fixtures(page,{admin:true,orderStatus:'selesai'});await page.goto('/#/admin');await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Kata sandi').fill('test-password-only');await page.getByRole('button',{name:'Masuk',exact:true}).click();await selectAdminPage(page,'Pesanan');await page.getByText('FC-ABCD · Pembeli uji',{exact:true}).click();await page.getByRole('button',{name:'Siapkan tautan ulasan'}).click();
  await expect(page.getByRole('link',{name:'Pratinjau halaman penilaian'})).toBeVisible();await expect(page.getByRole('link',{name:'Buka WhatsApp untuk minta ulasan'})).toHaveCount(0);await expect(page.getByText(/Isi URL website publik di Pengaturan/)).toBeVisible();
});
test('invalid and already-used invitations never show a fresh submission form',async({page})=>{
  await fixtures(page);await page.goto('/#/ulasan/not-valid');await expect(page.getByRole('alert')).toContainText('Tautan ulasan tidak valid');await expect(page.getByRole('button',{name:'Kirim ulasan'})).toHaveCount(0);
  await fillReview(page);await page.getByRole('button',{name:'Kirim ulasan',exact:true}).click();await expect(page.getByRole('status')).toContainText('menunggu persetujuan');await page.reload();await expect(page.getByText(/Pesanan ini sudah memberikan ulasan/)).toBeVisible();await expect(page.getByRole('button',{name:'Kirim ulasan'})).toHaveCount(0);
});
test('rejected invitation preserves text without creating an order',async({page})=>{
  const fixture=await fixtures(page,{invalidReview:true});await fillReview(page);await page.getByRole('button',{name:'Kirim ulasan',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('Tautan ulasan tidak valid');
  await expect(page.getByRole('textbox',{name:'Ulasan kamu',exact:true})).toHaveValue('Isi khusus pengujian ulasan pelanggan.');expect(fixture.orders).toHaveLength(0);
});
test('quota conflict keeps all form fields after payment rejection',async({page})=>{
  await fixtures(page,{quotaError:true});await fillOrder(page);await page.getByRole('button',{name:'Kirim pesanan',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('Sisa kuota 0 paket');
  await page.getByRole('button',{name:'Ubah pesanan'}).click();
  await expect(page.getByLabel('Nama',{exact:true})).toHaveValue('Pembeli uji');
  await expect(page.getByRole('textbox',{name:'Alamat lengkap',exact:true})).toHaveValue('Jalan pengujian nomor 12');
  await expect(page.getByLabel('Zona antar')).toHaveValue(zone);
});
test('network ambiguity survives reload and replays the exact request without another upload',async({page})=>{
  const fixture=await fixtures(page,{networkFailOnce:true});await fillOrder(page);
  await page.getByRole('button',{name:'Kirim pesanan',exact:true}).click();
  await expect(page.getByRole('button',{name:'Coba kirim ulang',exact:true})).toBeVisible();
  await page.reload();
  await page.getByRole('button',{name:'Coba kirim ulang',exact:true}).click();
  await expect(page.getByText('FC-TEST',{exact:true})).toBeVisible();
  expect(fixture.orders).toHaveLength(2);expect(fixture.orders[1]).toEqual(fixture.orders[0]);expect(fixture.uploads()).toBe(1);
  expect(await page.evaluate(()=>sessionStorage.getItem('fc-pending-order'))).toBeNull();
});
test('outside zone leads to WhatsApp without creating an order',async({page})=>{
  const fixture=await fixtures(page);await page.goto('/#/pesan');await buildSingle(page);await page.getByLabel('Zona antar').selectOption('outside');
  await expect(page.getByRole('link',{name:'Tanya ongkir lewat WhatsApp'})).toHaveAttribute('href',/wa\.me/);
  await expect(page.getByRole('button',{name:'Lanjut ke pembayaran'})).toHaveCount(0);expect(fixture.orders).toHaveLength(0);
});
test('authenticated non-admin cannot see workspace or query customer data',async({page})=>{
  const fixture=await fixtures(page);await page.goto('/#/admin');await page.getByLabel('Email',{exact:true}).fill('other@example.test');await page.getByLabel('Kata sandi').fill('test-password-only');await page.getByRole('button',{name:'Masuk',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('tidak memiliki akses admin');
  await expect(page.getByRole('heading',{name:'Kelola pre-order'})).toHaveCount(0);expect(fixture.privateReads()).toBe(0);
});
test('owner can open business settings form on 360px screen',async({page})=>{
  const fixture=await fixtures(page,{admin:true});await page.goto('/#/admin');await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Kata sandi').fill('test-password-only');await page.getByRole('button',{name:'Masuk',exact:true}).click();
  await selectAdminPage(page,'Pengaturan');
  await expect(page.getByLabel('Nama bank')).toHaveValue('Bank uji');
  await expect(page.getByLabel('Nomor WhatsApp admin')).toHaveValue('6281234567890');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:'docs/evidence/admin-settings-360.png',fullPage:true});
  await page.getByRole('button',{name:'Simpan pengaturan',exact:true}).click();
  await expect(page.getByRole('status')).toContainText('Pengaturan disimpan.');
  expect(fixture.writes).toHaveLength(1);expect(fixture.writes[0].qris_url).toBe('');
});


test('couple has individual cake choices, skips sold-out options and supports keyboard',async({page})=>{
 await fixtures(page);await page.goto('/#/pesan');
 await page.getByRole('button',{name:'Couple',exact:true}).click();
 await expect(page.getByRole('button',{name:/Ganti Topping/})).toBeEnabled();
 await expect(page.getByRole('button',{name:/Ganti Glaze/})).toBeEnabled();
 await expect(page.getByRole('button',{name:'Lanjut',exact:true})).toHaveCount(0);
 await expect(page.getByText('Cake 1',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:/Ganti Glaze/}).click();await expect(page.getByRole('button',{name:'Mau dikirim ke mana ?',exact:true})).toBeDisabled();
 await page.getByRole('button',{name:'Pilih Cake 2',exact:true}).focus();await page.keyboard.press('Enter');await page.getByRole('button',{name:/Ganti Glaze/}).click();await page.getByRole('button',{name:/Ganti Glaze/}).click();
 await page.getByRole('button',{name:'Pilih Cake 1',exact:true}).click();await page.getByRole('button',{name:/Ganti Topping/}).click();await page.getByRole('button',{name:/Ganti Topping/}).click();
 await expect(page.getByRole('button',{name:/Ganti Topping/})).toHaveAccessibleName('Ganti Topping, sekarang Keju');
 await page.getByRole('button',{name:'Pilih Cake 2',exact:true}).click();await page.getByRole('button',{name:/Ganti Topping/}).click();
 await page.screenshot({path:'docs/evidence/rakit-couple-360.png',fullPage:true,animations:'disabled'});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.getByRole('button',{name:'Mau dikirim ke mana ?',exact:true}).click();
 await expect(page.getByText('Cake 1: Dark Coklat + Keju',{exact:true})).toBeVisible();await expect(page.getByText('Cake 2: Tiramisu + Oreo',{exact:true})).toBeVisible();
});

test('swipe changes cake once and reduced motion is respected',async({page})=>{
 await fixtures(page);await page.emulateMedia({reducedMotion:'reduce'});await page.goto('/#/pesan');await page.getByRole('button',{name:'Couple',exact:true}).click();
 const stage=page.locator('.cake-stage');const box=await stage.boundingBox();if(!box)throw Error('stage missing');
 await page.mouse.move(box.x+box.width-20,box.y+180);await page.mouse.down();await page.mouse.move(box.x+90,box.y+180,{steps:8});await page.mouse.up();
 await expect(page.getByText('Cake 2',{exact:true})).toBeVisible();
 expect(await page.locator('.cake-front').evaluate(el=>getComputedStyle(el).animationName)).toBe('none');
 await expect(page.getByRole('button',{name:'Mau dikirim ke mana ?',exact:true})).toBeDisabled();
});


test('stock rejection keeps customer details and lets the same cake be changed',async({page})=>{
 const fixture=await fixtures(page,{stockError:true});await fillOrder(page);await page.getByRole('button',{name:'Kirim pesanan',exact:true}).click();
 await expect(page.getByRole('alert')).toContainText('Ada pilihan yang baru saja habis');
 await expect(page.getByText('Ada pilihan yang habis. Ubah paket untuk memilih penggantinya.')).toBeVisible();
 await page.getByRole('button',{name:'Ubah paket 1',exact:true}).click();await page.getByRole('button',{name:/Ganti Topping/}).click();await page.getByRole('button',{name:'Mau dikirim ke mana ?',exact:true}).click();await expect(page.getByLabel('Zona antar')).toBeVisible();
 await expect(page.getByLabel('Nama',{exact:true})).toHaveValue('Pembeli uji');await expect(page.getByRole('textbox',{name:'Alamat lengkap',exact:true})).toHaveValue('Jalan pengujian nomor 12');expect(fixture.orders).toHaveLength(1);
});

test('three Single packages can each have different cake selections',async({page})=>{
 await fixtures(page);await page.goto('/#/pesan');
 for(let n=0;n<3;n++){
  await page.getByRole('button',{name:'Single',exact:true}).click();await page.getByRole('button',{name:/Ganti Glaze/}).click();if(n===1)await page.getByRole('button',{name:/Ganti Glaze/}).click();await page.getByRole('button',{name:/Ganti Topping/}).click();if(n===2)await page.getByRole('button',{name:/Ganti Topping/}).click();await page.getByRole('button',{name:'Mau dikirim ke mana ?',exact:true}).click();if(n<2)await page.getByRole('button',{name:'Tambah paket',exact:true}).click();
 }
 await expect(page.getByText('Cake 1: Dark Coklat + Oreo',{exact:true})).toBeVisible();await expect(page.getByText('Cake 2: Tiramisu + Oreo',{exact:true})).toBeVisible();await expect(page.getByText('Cake 3: Dark Coklat + Keju',{exact:true})).toBeVisible();
});


test('admin sets ready-made glaze stock and consumption without a recipe',async({page})=>{
 const fixture=await fixtures(page,{admin:true});await page.goto('/#/admin');await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Kata sandi').fill('test-password-only');await page.getByRole('button',{name:'Masuk',exact:true}).click();await selectAdminPage(page,'Resep & stok');
 const form=page.locator('form').filter({has:page.getByRole('heading',{name:'Dark Coklat',exact:true})});
 await expect(form.getByLabel(/Bahan uji/)).toHaveCount(0);await form.getByLabel('Stok glaze saat ini (g)',{exact:true}).fill('1000');await form.getByLabel('Pemakaian glaze per 1 cake (g)',{exact:true}).fill('25');await form.getByRole('button',{name:'Simpan glaze',exact:true}).click();await expect(page.getByRole('status')).toContainText('Glaze siap pakai disimpan.');
 expect(fixture.writes[0]).toMatchObject({p_kind:'glaze',p_slug:'dark',p_unit:'g',p_qty_per_cake:25,p_stock:1000,p_expected_stock:null});expect(fixture.writes[0]).not.toHaveProperty('p_recipes');
 await form.getByLabel('Pemakaian glaze per 1 cake (g)',{exact:true}).fill('20');await form.getByRole('button',{name:'Simpan glaze',exact:true}).click();await expect(page.getByRole('status')).toContainText('Glaze siap pakai disimpan.');
 expect(fixture.writes[1]).toMatchObject({p_stock:null,p_expected_stock:1000,p_qty_per_cake:20});
 await page.screenshot({path:'docs/evidence/ready-glaze-stock-360.png',fullPage:true});
});

test('ready-made topping uses pieces and retains drafts while switching tabs',async({page})=>{
 const fixture=await fixtures(page,{admin:true});await page.goto('/#/admin');await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Kata sandi').fill('test-password-only');await page.getByRole('button',{name:'Masuk',exact:true}).click();await selectAdminPage(page,'Resep & stok');
 const form=page.locator('form').filter({has:page.getByRole('heading',{name:'Oreo',exact:true})});await form.getByRole('combobox',{name:/Satuan stok/}).selectOption('keping');await form.getByLabel('Stok topping saat ini (keping)',{exact:true}).fill('100');await form.getByLabel('Pemakaian topping per 1 cake (keping)',{exact:true}).fill('2');
 await selectAdminPage(page,'Ringkasan');await selectAdminPage(page,'Resep & stok');await expect(form.getByLabel('Pemakaian topping per 1 cake (keping)',{exact:true})).toHaveValue('2');await form.getByRole('button',{name:'Simpan topping',exact:true}).click();await expect(page.getByRole('status')).toContainText('Topping siap pakai disimpan.');expect(fixture.writes[0]).toMatchObject({p_kind:'topping',p_unit:'keping',p_stock:100,p_qty_per_cake:2});
});

test('cancelling a package edit keeps its original cake and quantity',async({page})=>{
 await fixtures(page);await page.goto('/#/pesan');await page.getByRole('button',{name:'Single',exact:true}).click();await page.getByRole('button',{name:/Ganti Glaze/}).click();await page.getByRole('button',{name:/Ganti Topping/}).click();await page.getByRole('button',{name:'Mau dikirim ke mana ?',exact:true}).click();
 await page.getByRole('button',{name:'Ubah paket 1',exact:true}).click();await page.getByRole('button',{name:/Ganti Glaze/}).click();await page.getByRole('button',{name:'Batalkan perubahan paket',exact:true}).click();
 await expect(page.getByText('Cake 1: Dark Coklat + Oreo',{exact:true})).toBeVisible();await expect(page.getByText('1 dari maksimal 5 paket',{exact:true})).toBeVisible();
});


test('ready stock conflict can reload balance without losing other draft fields',async({page})=>{
 const fixture=await fixtures(page,{admin:true});await page.goto('/#/admin');await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Kata sandi').fill('test-password-only');await page.getByRole('button',{name:'Masuk',exact:true}).click();await selectAdminPage(page,'Resep & stok');
 const form=page.locator('form').filter({has:page.getByRole('heading',{name:'Dark Coklat',exact:true})});await form.getByLabel('Stok glaze saat ini (g)',{exact:true}).fill('1000');await form.getByLabel('Pemakaian glaze per 1 cake (g)',{exact:true}).fill('25');await form.getByRole('button',{name:'Simpan glaze',exact:true}).click();await expect(page.getByRole('status')).toContainText('Glaze siap pakai disimpan.');
 fixture.changeSupplyStock(800);await form.getByLabel('Stok glaze saat ini (g)',{exact:true}).fill('900');await form.getByLabel('Pemakaian glaze per 1 cake (g)',{exact:true}).fill('30');await form.getByRole('button',{name:'Simpan glaze',exact:true}).click();await expect(page.getByRole('alert')).toContainText('Stok bahan telah berubah');
 await form.getByRole('button',{name:'Muat saldo stok terbaru',exact:true}).click();await expect(form.getByLabel('Stok glaze saat ini (g)',{exact:true})).toHaveValue('800');await expect(form.getByLabel('Pemakaian glaze per 1 cake (g)',{exact:true})).toHaveValue('30');await form.getByLabel('Stok glaze saat ini (g)',{exact:true}).fill('900');await form.getByRole('button',{name:'Simpan glaze',exact:true}).click();await expect(page.getByRole('status')).toContainText('Glaze siap pakai disimpan.');expect(fixture.writes.at(-1)).toMatchObject({p_stock:900,p_expected_stock:800,p_qty_per_cake:30});
});

test('successful checkout retains receipt when browser hash navigation is delayed',async({page})=>{
 await page.addInitScript(()=>{
  const original=window.addEventListener.bind(window);
  window.addEventListener=((type:string,listener:EventListenerOrEventListenerObject,options?:boolean|AddEventListenerOptions)=>{
   if(type==='hashchange'&&typeof listener==='function'){original(type,event=>{setTimeout(()=>listener.call(window,event),150);},options);return;}
   original(type,listener,options);
  }) as typeof window.addEventListener;
 });
 const fixture=await fixtures(page);await fillOrder(page);await page.getByRole('button',{name:'Kirim pesanan',exact:true}).click();
 await expect(page).toHaveURL(/#\/selesai$/);await expect(page.getByText('FC-TEST',{exact:true})).toBeVisible();await expect(page.getByRole('link',{name:'Konfirmasi lewat WhatsApp'})).toHaveAttribute('href',/FC-TEST/);await expect(page.getByRole('heading',{name:'Pilih paketmu.'})).toHaveCount(0);expect(fixture.orders).toHaveLength(1);
 await page.reload();await expect(page.getByText('FC-TEST',{exact:true})).toBeVisible();
});

for(const width of [360,412,900])test(`Figma assets and customer flow fit ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:920});
  await fixtures(page);await page.goto('/');
  await expect(page.getByRole('button',{name:'Pesan pancake',exact:true})).toBeVisible();
  await expect(page.getByRole('link',{name:'Instagram Souffle Fake Cake'})).toHaveAttribute('href','https://www.instagram.com/souffle_fakecake/');
  const fits=async()=>expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.locator('.hero img').evaluate((img:HTMLImageElement)=>img.decode());await fits();
  await page.screenshot({path:`docs/evidence/figma-home-${width}.png`,fullPage:true});
  await page.getByRole('button',{name:'Pesan pancake',exact:true}).click();
  await page.getByRole('button',{name:'Single',exact:true}).click();
  await page.getByRole('button',{name:/Ganti Glaze/}).click();await page.getByRole('button',{name:/Ganti Topping/}).click();
  await page.locator('.cake-art .cake-final').last().evaluate((img:HTMLImageElement)=>img.decode());await fits();
  await page.screenshot({path:`docs/evidence/figma-builder-${width}.png`,fullPage:true});
  await page.getByRole('button',{name:'Mau dikirim ke mana ?',exact:true}).click();await expect(page.getByLabel('Zona antar')).toBeVisible();await expect(page.getByText(/Rp\s*[\d.]+/)).toHaveCount(0);await fits();
  await page.screenshot({path:`docs/evidence/figma-address-${width}.png`,fullPage:true});
});
test('closed PO offers real contact without accepting new orders',async({page})=>{
  const f=await fixtures(page,{closedPO:true,withReviews:true});await page.goto('/');
  await expect(page.getByRole('heading',{name:'PO sedang tutup',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Pesan pancake',exact:true})).toHaveCount(0);
  await expect(page.getByRole('link',{name:/Tanya jadwal PO berikutnya/})).toHaveAttribute('href',/wa.me/);
  await expect(page.getByRole('link',{name:/Ada pertanyaan/})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Ingatkan saat PO buka'})).toBeVisible();
  expect(f.orders).toHaveLength(0);
  await page.screenshot({path:'docs/evidence/figma-closed-360.png',fullPage:true});
});

test('shipping cart removes a package and keeps entered customer details',async({page})=>{
  const f=await fixtures(page);await page.goto('/');await page.getByRole('button',{name:'Pesan pancake',exact:true}).click();await buildSingle(page);
  await page.getByLabel('Nama',{exact:true}).fill('Tetap tersimpan');
  await page.getByRole('button',{name:'Hapus paket Single 1',exact:true}).click();
  await expect(page.getByRole('button',{name:'Single',exact:true})).toBeVisible();await buildSingle(page);
  await expect(page.getByLabel('Nama',{exact:true})).toHaveValue('Tetap tersimpan');expect(f.orders).toHaveLength(0);
});

test('original pour and topping footage plays once, restarts, and settles on aligned cake',async({page})=>{
 await fixtures(page);await page.goto('/#/pesan');await page.getByRole('button',{name:'Single',exact:true}).click();
 await page.getByRole('button',{name:/Ganti Glaze/}).click();const motion=page.locator('.cake-front .cake-video-motion');
 await expect(motion).toHaveAttribute('data-clip','glaze_dark_pour');
 const glazeIcon=page.locator('.cake-menu-glaze img');
 await expect(glazeIcon).toHaveAttribute('src',/ico_glaze_tiramisu/);
 const still=page.locator('.cake-front .cake-final');
 expect(await still.evaluate(el=>getComputedStyle(el).clipPath)).toMatch(/circle\(0(px|%)/);
 await expect(page.locator('.cake-front .cake-final')).toBeVisible();
 const base=await page.locator('.cake-front .cake-final').boundingBox();
 const layer=await motion.boundingBox();
 expect(layer!.height).toBeLessThan(base!.height*.3);
 await page.waitForTimeout(800);await page.screenshot({path:'docs/evidence/original-glaze-pour-360.png',fullPage:true});
 await expect(motion).toHaveCount(0,{timeout:5000});
 await expect(glazeIcon).toHaveAttribute('src',/ico_glaze_tiramisu/);
 await page.getByRole('button',{name:/Ganti Topping/}).click();
 await expect(motion).toHaveAttribute('data-clip','topping_oreo_drop');await expect(page.locator('.cake-menu-topping img')).toHaveAttribute('src',/ico_topping_keju/);await page.waitForTimeout(650);await page.screenshot({path:'docs/evidence/original-topping-drop-360.png',fullPage:true});await expect(motion).toHaveCount(0,{timeout:5000});
 await expect(page.locator('.cake-menu-topping img')).toHaveAttribute('src',/ico_topping_keju/);
 const position=await page.locator('.cake-front .cake-final').evaluate(async(node:HTMLImageElement)=>{
  await node.decode();const canvas=document.createElement('canvas');canvas.width=node.naturalWidth;canvas.height=node.naturalHeight;const ctx=canvas.getContext('2d')!;ctx.drawImage(node,0,0);const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
  let bottom=0,left=canvas.width,right=0;for(let y=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++)if(pixels[(y*canvas.width+x)*4+3]>128){bottom=Math.max(bottom,y);left=Math.min(left,x);right=Math.max(right,x);}
  const r=node.getBoundingClientRect(),stage=node.closest('.cake-stage')!.getBoundingClientRect(),scale=Math.min(r.width/canvas.width,r.height/canvas.height);
  return {bottom:(r.y+(r.height-canvas.height*scale)/2+bottom*scale-stage.y)/stage.height,width:(right-left)*scale/stage.width};
 });
 expect(position.bottom).toBeCloseTo(.733,1);expect(Math.abs(position.width-.555)).toBeLessThan(.025);
 await page.screenshot({path:'docs/evidence/aligned-cake-360.png',fullPage:true});
 await page.getByRole('button',{name:/Ganti Glaze/}).click();await expect(motion).toHaveAttribute('data-clip','glaze_tiramisu_pour');
 await page.getByRole('button',{name:/Ganti Glaze/}).click();await expect(motion).toHaveAttribute('data-clip','glaze_dark_pour');
 await page.emulateMedia({reducedMotion:'reduce'});await expect(motion).toHaveCount(0);await page.getByRole('button',{name:/Ganti Topping/}).click();await expect(motion).toHaveCount(0);await expect(page.locator('.cake-front .cake-final')).toBeVisible();
});

test('receipt waits for admin confirmation and updates without reload',async({page})=>{
 test.setTimeout(50000);
 await fixtures(page);let status='baru';
 await page.route('**/rpc/receipt_status',route=>route.fulfill({json:status}));
 await fillOrder(page);await page.getByRole('button',{name:'Kirim pesanan',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Menunggu konfirmasi pembayaran'})).toBeVisible();
 await expect(page.locator('.payment-spinner')).toBeVisible();
 await expect(page.locator('.confirmation-icon')).toHaveCount(0);
 status='lunas';
 await expect(page.getByText('Pembayaran dikonfirmasi',{exact:true})).toBeVisible({timeout:12000});
 await expect(page.locator('.confirmation-icon')).toBeVisible();
 await expect(page.locator('.payment-spinner')).toHaveCount(0);
 for(const [stage,label] of [['dimasak','Proses Baking'],['diantar','Delivery'],['selesai','Diterima']]){
   status=stage;await expect(page.getByRole('heading',{name:label,exact:true})).toBeVisible({timeout:12000});
   await expect(page.locator('.order-status-animation')).toHaveAttribute('data-animation',stage);
 }

});

test('admin opens the payment queue and finds orders across screen sizes',async({page})=>{
  await fixtures(page,{admin:true,orderStatus:'baru'});
  await page.setViewportSize({width:1280,height:860});
  await page.goto('/#/admin');
  await page.getByLabel('Email',{exact:true}).fill('owner@example.test');
  await page.getByLabel('Kata sandi').fill('test-password-only');
  await page.getByRole('button',{name:'Masuk',exact:true}).click();
  const nav=page.getByRole('navigation',{name:'Menu admin'});
  await expect(nav.getByRole('button',{name:'Ringkasan'})).toHaveAttribute('aria-current','page');
  await page.getByRole('button',{name:'Periksa pesanan'}).click();
  await expect(page.getByLabel('Filter status')).toHaveValue('baru');
  await page.getByLabel('Cari pesanan').fill('abcd');
  await expect(page.locator('.admin-order')).toHaveCount(1);
  await page.getByLabel('Cari pesanan').fill('tidak ditemukan');
  await expect(page.locator('.admin-order')).toHaveCount(0);
  await page.getByLabel('Cari pesanan').fill('pembeli');
  await expect(page.locator('.admin-order')).toHaveCount(1);
  await page.setViewportSize({width:360,height:800});
  await expect(page.getByRole('navigation',{name:'Halaman admin'}).getByRole('button',{name:'Pesanan'})).toHaveAttribute('aria-current','page');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('new orders appear first with their Jakarta receipt time on closed cards',async({page})=>{
  await fixtures(page,{admin:true,orderStatus:'baru',orderRows:[
    {id:'1',code:'FC-LUNAS',status:'lunas',created_at:'2026-11-30T07:00:00Z'},
    {id:'2',code:'FC-LAMA',status:'baru',created_at:'2026-11-29T09:00:00Z'},
    {id:'3',code:'FC-BARU',status:'baru',created_at:'2026-11-29T18:15:00Z'},
  ]});
  await page.goto('/#/admin');
  await page.getByLabel('Email',{exact:true}).fill('owner@example.test');
  await page.getByLabel('Kata sandi').fill('test-password-only');
  await page.getByRole('button',{name:'Masuk',exact:true}).click();
  await selectAdminPage(page,'Pesanan');
  const cards=page.locator('.admin-order summary');
  await expect(cards.locator('strong')).toHaveText(['FC-BARU · Pembeli uji','FC-LAMA · Pembeli uji','FC-LUNAS · Pembeli uji']);
  await expect(cards.first().locator('time')).toBeVisible();
  await expect(cards.first().locator('time')).toHaveText(/30 Nov 2026.*01[.:]15 WIB/);
});

test('admin requires fresh login after leaving the route and on refresh',async({page})=>{
  const fixture=await fixtures(page,{admin:true,orderStatus:'baru'});
  const login=async()=>{
    await page.getByLabel('Email',{exact:true}).fill('owner@example.test');
    await page.getByLabel('Kata sandi').fill('test-password-only');
    await page.getByRole('button',{name:'Masuk',exact:true}).click();
    await expect(page.getByLabel('Halaman admin')).toBeVisible();
  };
  await page.goto('/#/admin');
  await expect(page.getByRole('heading',{name:'Masuk admin'})).toBeVisible();
  expect(fixture.privateReads()).toBe(0);
  await login();
  const reads=fixture.privateReads();
  await page.getByRole('link',{name:'Ke beranda',exact:true}).click();
  await page.goBack();
  await expect(page.getByRole('heading',{name:'Masuk admin'})).toBeVisible();
  expect(fixture.privateReads()).toBe(reads);
  await login();
  const beforeReload=fixture.privateReads();
  await page.reload();
  await expect(page.getByRole('heading',{name:'Masuk admin'})).toBeVisible();
  expect(fixture.privateReads()).toBe(beforeReload);
});

test('courier cannot complete delivery before scanning',async({page})=>{
  await fixtures(page);
  await page.route('**/rpc/my_courier_id',r=>r.fulfill({json:'10000000-0000-4000-8000-000000000001'}));
  await page.route('**/rpc/my_deliveries',r=>r.fulfill({json:[{order_id:'60000000-0000-4000-8000-000000000001',code:'FC-KURIR',customer_name:'Penerima uji',address:'Jalan uji',wa:'628111111111',zone_name:'Zona uji',delivery_slot:'Pagi',items:'1 × Jomblo',proof_key:'10000000-0000-4000-8000-000000000008',status:'diantar',received_at:null}]}));
  await page.goto('/#/kurir');await page.getByLabel('Email',{exact:true}).fill('driver@example.test');await page.getByLabel('Kata sandi').fill('test-password-only');await page.getByRole('button',{name:'Masuk',exact:true}).click();
  await expect(page.getByText('FC-KURIR')).toBeVisible();
  await expect(page.getByRole('button',{name:'Scan QR dengan kamera'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Kirim bukti & selesaikan'})).toHaveCount(0);
  await expect(page.locator('input[type=file]')).toHaveCount(0);
});

test('courier registration confirms success and login explains unconfirmed email',async({page})=>{
  await fixtures(page);
  const email='kuriruji@example.test';
  const ui=page.getByLabel('Email',{exact:true});
  await page.route('**/auth/v1/signup*',r=>{
    expect(r.request().postDataJSON().email).toBe(email);
    return r.fulfill({json:{id:'10000000-0000-4000-8000-000000000002',email,identities:[{provider:'email'}]}});
  });
  await page.route('**/auth/v1/token*',r=>{
    expect(r.request().postDataJSON().email).toBe(email);
    return r.fulfill({status:400,json:{code:'email_not_confirmed',message:'Email not confirmed'}});
  });
  await page.route('**/auth/v1/resend*',r=>r.fulfill({json:{}}));
  await page.goto('/#/kurir');
  await page.getByRole('button',{name:'Pertama kali? Buat akun'}).click();
  await ui.fill('Kuriruji@example.test');await page.getByLabel('Kata sandi').fill('fixture-password');
  await page.getByRole('button',{name:'Daftar',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Akun kurir berhasil dibuat'})).toBeVisible();
  await page.getByRole('button',{name:'Masuk ke akun kurir'}).click();
  await expect(ui).toHaveValue(email);
  await ui.fill('Kuriruji@example.test');await page.getByLabel('Kata sandi').fill('fixture-password');
  await page.getByRole('button',{name:'Masuk',exact:true}).click();
  await expect(page.getByRole('status')).toContainText('Email belum dikonfirmasi');
  await page.getByRole('button',{name:'Kirim ulang email konfirmasi'}).click();
  await expect(page.getByRole('status')).toContainText('Permintaan terkirim');
});

test('admin prints names and decodable barcode then scans with a camera',async({page})=>{
  await fixtures(page,{admin:true,orderStatus:'lunas'});
  const token='FC-ABCD';
  await page.route('**/rpc/print_order_barcodes',r=>r.fulfill({json:[{order_id:'60000000-0000-4000-8000-000000000001',barcode:token}]}));
  let scans=0,courierStage=false,delivered=false,uploaded=false;
  await page.route('**/rpc/scan_order_barcode',r=>{
    expect(r.request().postDataJSON().p_barcode).toBe(token);scans++;
    return r.fulfill({json:{order_id:'60000000-0000-4000-8000-000000000001',code:'FC-ABCD',stage:courierStage?3:1,status:courierStage?'diantar':'dimasak'}});
  });
  await page.goto('/#/admin');await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Kata sandi').fill('test-password-only');await page.getByRole('button',{name:'Masuk',exact:true}).click();
  await selectAdminPage(page,'Cetak label');
  await page.getByRole('checkbox').first().check();await page.getByRole('button',{name:'Siapkan label'}).click();
  await expect(page.getByRole('button',{name:'Cetak label',exact:true})).toBeVisible();
  await page.locator('.label-qr').first().evaluate((e:HTMLImageElement)=>e.decode());
  const qr=await page.locator('.label-qr').first().getAttribute('src');
  await page.emulateMedia({media:'print'});
  const name=page.locator('.label-name').first(),barcode=page.locator('.label-qr').first();
  await expect(name).toHaveText('Pembeli uji');
  const a=await name.boundingBox(),b=await barcode.boundingBox();
  expect(a!.y+a!.height).toBeLessThanOrEqual(b!.y+1);
  const dims=await page.locator('.order-label').first().boundingBox();
  expect(dims!.width).toBeCloseTo(64*96/25.4,0);expect(dims!.height).toBeCloseTo(32*96/25.4,0);
  await page.emulateMedia({media:'screen'});
  await page.evaluate(async qr=>{
    const img=new Image();img.src=qr!;
    await img.decode();
    const canvas=document.createElement('canvas');canvas.width=1280;canvas.height=720;
    const ctx=canvas.getContext('2d')!;
    const paint=()=>{ctx.fillStyle='white';ctx.fillRect(0,0,1280,720);ctx.drawImage(img,400,120,480,480);};
    paint();setInterval(paint,60);
    navigator.mediaDevices.getUserMedia=async()=>canvas.captureStream(16);
  },qr);
  await selectAdminPage(page,'Scan');
  await page.getByRole('button',{name:'Scan QR dengan kamera'}).click();
  await expect(page.getByRole('status').filter({hasText:'Proses Baking'})).toContainText('Proses Baking',{timeout:20000});
  expect(scans).toBe(1);
  await expect(page.locator('.scanner-camera video')).toHaveCount(0);
  courierStage=true;
  await page.route('**/rpc/my_courier_id',r=>r.fulfill({json:'10000000-0000-4000-8000-000000000001'}));
  const job={order_id:'60000000-0000-4000-8000-000000000001',code:'FC-ABCD',customer_name:'Penerima uji',address:'Jalan uji',wa:'628111111111',zone_name:'Zona uji',delivery_slot:'Pagi',items:'1 × Jomblo',proof_key:'10000000-0000-4000-8000-000000000008'};
  await page.route('**/rpc/my_deliveries',r=>r.fulfill({json:[{...job,status:delivered?'selesai':'diantar',received_at:delivered?new Date().toISOString():null}]}));
  await page.route('**/rpc/finish_delivery',r=>{expect(uploaded).toBe(true);delivered=true;return r.fulfill({json:null});});
  await page.route('**/storage/v1/object/**',r=>{
    if(r.request().method()==='POST'){uploaded=true;return r.fulfill({json:{Key:'proof.jpg'}});}
    return r.fulfill({status:404,json:{}});
  });
  await page.goto('/#/kurir');
  await page.getByLabel('Email',{exact:true}).fill('driver@example.test');await page.getByLabel('Kata sandi').fill('test-password-only');await page.getByRole('button',{name:'Masuk',exact:true}).click();
  // Navigation preserves this simulated webcam in the same SPA document.
  await expect(page.getByRole('button',{name:'Ambil foto bukti'})).toHaveCount(0);
  await page.getByRole('button',{name:'Scan QR dengan kamera'}).click();
  await expect(page.getByRole('button',{name:'Ambil foto bukti'})).toBeVisible();
  await page.getByRole('button',{name:'Ambil foto bukti'}).click();
  await expect(page.getByLabel('Kamera foto serah terima')).toBeVisible();
  await page.waitForFunction(()=>document.querySelector('video[aria-label="Kamera foto serah terima"]')?.readyState===4);
  await page.getByRole('button',{name:'Ambil foto',exact:true}).click();
  await expect(page.getByRole('img',{name:'Pratinjau foto serah terima'})).toBeVisible();
  await page.getByRole('button',{name:'Kirim bukti & selesaikan'}).click();
  await expect(page.getByText('Diterima',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Lihat foto bukti'})).toBeVisible();

});
