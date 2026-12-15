export const money = (n: number | string) => new Intl.NumberFormat('id-ID', {style:'currency', currency:'IDR', maximumFractionDigits:0}).format(Number(n));
export function waLink(wa: string, message: string): string {
  let number=wa.replace(/\D/g,''); if(number.startsWith('0')) number='62'+number.slice(1);
  return /^\d{9,15}$/.test(number) ? `https://wa.me/${number}?text=${encodeURIComponent(message)}` : '';
}
export function friendlyError(error: unknown): string {
  const message=typeof error==='object' && error!==null && 'message' in error ? String(error.message) : String(error);
  const code=message.split(':')[0]; const amount=message.split(':')[1];
  if(['MENU_DUPLIKAT','CAKE_TIDAK_LENGKAP','PILIHAN_TIDAK_VALID'].includes(code))return 'Periksa pilihan cake-mu.';
  if(code==='PILIHAN_HABIS')return 'Ada pilihan yang baru saja habis. Pilih yang lain. Data form tetap tersimpan.';
  if(code==='KUOTA_KURANG')return `Sisa kuota ${Number(amount)||0} paket. Kurangi jumlah pesananmu. Data form tetap tersimpan.`;
  if(code==='MAKS_PER_ORDER')return `Maksimal ${Number(amount)||0} paket per pesanan.`;
  if(code==='PO_BERUBAH')return 'Sesi PO sudah berganti. Periksa ulang pesanan dan jam antar sebelum melanjutkan. Jika sudah membayar, hubungi admin.';
  if(code==='PENYIMPANAN_TIDAK_TERSEDIA')return 'Browser belum dapat menyimpan pengiriman pesanan. Buka tautan di browser utama atau hubungi admin dengan bukti pembayaran.';
  if(code==='SATUAN_TIDAK_VALID')return 'Pilih satuan gram, ml, buah, atau keping.';
  if(code==='SATUAN_TIDAK_BISA_DIUBAH')return 'Satuan tidak dapat diubah karena stok sudah tercatat. Gunakan satuan yang sama dengan stok saat ini.';
  if(code==='STOK_WAJIB')return 'Isi stok produk siap pakai saat ini, termasuk 0 jika belum tersedia.';
  if(code==='PILIHAN_PERLU_KONVERSI')return 'Pilihan ini masih memiliki pengaturan bahan lama. Pengaturan lama tetap disimpan; hubungi pengelola untuk menyesuaikannya.';
  if(code==='STOK_BERUBAH')return 'Stok sudah berubah sejak form dibuka. Muat ulang data sebelum mengoreksi stok.';
  if(code==='PESANAN_BERUBAH')return 'Daftar pesanan sudah berubah. Muat ulang dan periksa pesanan yang dipilih.';
  if(code==='PESANAN_ULASAN_TIDAK_VALID')return 'Kode pesanan dan nomor WhatsApp tidak cocok, atau pesanan belum berstatus selesai (diantar). Periksa kembali datanya.';
  if(code==='ULASAN_SUDAH_ADA')return 'Pesanan ini sudah mengirim ulasan. Satu pesanan hanya dapat memberikan satu ulasan.';
  if(code==='NAMA_ULASAN_TIDAK_VALID')return 'Isi nama tampilan (maksimal 80 karakter).';
  if(code==='ISI_ULASAN_TIDAK_VALID')return 'Isi ulasan kamu (maksimal 600 karakter).';
  if(code==='PENILAIAN_TIDAK_VALID')return 'Pilih 1–5 bintang untuk setiap kategori.';
  if(code==='TAUTAN_ULASAN_TIDAK_VALID')return 'Tautan ulasan tidak valid atau pesanan belum selesai. Gunakan tautan yang dikirim oleh Fake Cake.';
  if(code==='PESANAN_BELUM_SELESAI')return 'Tandai pesanan Selesai setelah diterima pelanggan sebelum meminta ulasan.';
  const map:Record<string,string>={
    NAMA_TIDAK_VALID:'Isi nama kamu (maksimal 80 karakter).',ALAMAT_TIDAK_VALID:'Isi alamat lengkap dan patokan (5–300 karakter).',CATATAN_TERLALU_PANJANG:'Catatan maksimal 300 karakter.',WA_TIDAK_VALID:'Nomor WhatsApp tidak valid.',BUKTI_WAJIB:'Unggah foto bukti pembayaran dulu.',BUKTI_SUDAH_DIPAKAI:'Bukti ini sudah dipakai untuk pesanan lain. Hubungi admin melalui WhatsApp.',PO_TIDAK_ADA:'PO sedang tutup. Pantau Instagram untuk jadwal berikutnya.',PO_TUTUP:'PO sedang tutup. Pantau Instagram untuk jadwal berikutnya.',ITEM_KOSONG:'Pilih minimal satu paket.',MENU_TIDAK_VALID:'Menu berubah. Periksa kembali pilihan pesananmu.',QTY_TIDAK_VALID:'Periksa jumlah yang kamu isi.',ZONA_TIDAK_VALID:'Pilih zona antar yang tersedia.',JAM_TIDAK_VALID:'Pilih jam antar yang tersedia.',BATAS_WA:'Nomor ini sudah punya dua pesanan aktif pada PO ini. Hubungi admin lewat WhatsApp.',BUKAN_ADMIN:'Akun ini tidak memiliki akses admin.',ORDER_TIDAK_ADA:'Pesanan tidak ditemukan.',BAHAN_TIDAK_ADA:'Bahan tidak ditemukan.',STATUS_FINAL:'Status pesanan tidak dapat diubah lagi.',STATUS_TIDAK_VALID:'Perubahan status tidak valid.',PO_SUDAH_FINAL:'PO sudah difinalisasi.',SUDAH_FINAL:'PO sudah difinalisasi.',PO_LAIN_AKTIF:'Finalisasi PO yang masih aktif sebelum mengaktifkan PO berikutnya.',PO_BELUM_DIBUKA:'PO belum dimulai.',JADWAL_TIDAK_VALID:'Periksa waktu buka dan tutup PO.',KUOTA_TIDAK_VALID:'Kuota dan batas per order harus lebih dari nol.',KONFIGURASI_BELUM_ADA:'Aplikasi sedang disiapkan. Silakan kembali lagi nanti.',RESEP_TIDAK_VALID:'Periksa nama, satuan, kemasan, dan pemakaian resep.',STOK_TIDAK_VALID:'Periksa jumlah stok bahan.',Invalid_login_credentials:'Email atau kata sandi tidak cocok.'
  };
  if(map[code])return map[code];
  if(/Invalid login credentials/i.test(message))return 'Email atau kata sandi tidak cocok.';
  if(/fetch|network|timeout/i.test(message))return 'Koneksi terputus. Coba lagi dengan data yang sama. Jika kamu sudah membayar, simpan bukti dan hubungi admin bila masih gagal.';
  return 'Tindakan belum berhasil. Coba lagi, atau hubungi admin jika masalah berlanjut.';
}
export function csvText(rows: unknown[][]): string {
  return '\uFEFF'+rows.map(row=>row.map(value=>{
    const raw=String(value??''); const safe=/^[\s]*[=+@-]/.test(raw)?`'${raw}`:raw;
    return `"${safe.replace(/"/g,'""')}"`;
  }).join(',')).join('\r\n');
}
export function downloadCsv(filename: string, rows: unknown[][]): void {
  const url=URL.createObjectURL(new Blob([csvText(rows)],{type:'text/csv;charset=utf-8;'}));
  const anchor=document.createElement('a');anchor.href=url;anchor.download=filename;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
