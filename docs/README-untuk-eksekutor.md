# Panduan eksekusi: Web App Pre-Order Fake Cake

Dokumen ini untuk AI atau developer yang mengerjakan build. Baca `PRD-Final-v2.1.md` lebih dulu; PRD adalah sumber kebenaran untuk kebutuhan, `supabase/schema.sql` untuk database.

## Isi paket

| Berkas | Fungsi |
|---|---|
| `PRD-Final-v2.1.md` | Kebutuhan produk, aturan bisnis, rencana rilis |
| `supabase/schema.sql` | Skema, fungsi RPC, RLS, bucket storage, data contoh |
| `prototype/fake-cake-prototipe.html` | Prototipe klik, acuan alur dan isi layar (BUKAN desain akhir; data masih contoh) |

## Aturan kerja (wajib)

1. Jangan mengubah aturan bisnis di PRD tanpa bertanya ke pemilik. Bila ada hal yang ambigu, daftar pertanyaannya, jangan menebak.
2. Harga, ongkir, kuota, dan validasi dihitung dan dicek **di database** (RPC). Frontend hanya menampilkan estimasi.
3. Jangan memakai kunci `service_role` di frontend. Hanya `VITE_SUPABASE_URL` dan `VITE_SUPABASE_ANON_KEY`.
4. Pelanggan tidak login. Hanya admin yang login (Supabase Auth).
5. Bahasa antarmuka: Indonesia. Mobile first; pelanggan membuka dari browser bawaan Instagram, jadi halaman harus ringan, tombol besar, tanpa animasi berat.
6. Desain visual akhir dikerjakan pemilik belakangan. Buat tampilan bersih dan sederhana, dengan gaya terpisah dari logika agar mudah diganti.
7. Jangan menyertakan data contoh (harga, rekening, nomor WA) sebagai nilai tetap di kode; ambil dari database atau konfigurasi.

## Teknologi (default yang disarankan; boleh diganti bila ada alasan kuat)

Vite + React + TypeScript + `@supabase/supabase-js`, dideploy ke Cloudflare Pages. Semua rute memakai hash atau konfigurasi SPA fallback agar tidak 404 saat dibuka langsung.

## Urutan pengerjaan

**Fase 1: database.** Jalankan `supabase/schema.sql` di project Supabase uji coba (SQL Editor). Buat user admin lalu daftarkan ke tabel `admins` (lihat komentar bagian 12 di file). Skrip **belum pernah dijalankan di Supabase**: bila ada galat, perbaiki dengan perubahan minimal dan catat perubahannya. Hal yang patut diperiksa: pembuatan policy di `storage.objects`, `security_invoker` pada view (butuh Postgres 15+), dan indeks unik satu PO aktif.

**Fase 2: halaman pelanggan.** Beranda (baca `public_po_status`, `menu_items`, `zones`), form pesan, pembayaran (unggah bukti ke bucket `payment-proofs` dengan nama acak, lalu panggil `create_order`), konfirmasi (kode pesanan + tombol WhatsApp). Kompres foto bukti di browser sekitar 300 KB (canvas), tipe JPEG/PNG/WebP.

**Fase 3: admin dasar.** Login; kelola PO (`create_po`, `activate_po`, `close_po_now`); daftar pesanan; `advance_status`; `bulk_advance`; `cancel_order`; daftar antar per zona; bukti bayar lewat signed URL.

**Fase 4: bahan.** Halaman Resep dan stok (form terpisah, tombol Simpan resep); dashboard hanya menampilkan `v_ingredient_status` (butuh, stok, sisa/kurang) dan daftar belanja (`packs_to_buy`); `record_purchase`, `adjust_stock`; `finalize_po`.

**Fase 5: keuangan.** `v_po_finance`, riwayat PO, pengeluaran, ekspor CSV.

**Fase 6: uji.** Jalankan semua uji di bawah, lalu uji tertutup dengan teman.

## Cara memanggil fungsi (supabase-js)

```ts
// Pelanggan
const { data, error } = await supabase.rpc('create_order', {
  p_name, p_wa, p_zone_id, p_address, p_slot, p_note,
  p_items: [{ menu_id, qty }],
  p_proof_path,            // path file yang sudah diunggah
});
// data = { code, status, subtotal, shipping_fee, total }

// Admin (harus login)
await supabase.rpc('create_po', { p_name, p_opens_at, p_closes_at, p_quota: 20, p_max_per_order: 5, p_slots: ['10.00–12.00','15.00–17.00'] });
await supabase.rpc('activate_po', { p_po });
await supabase.rpc('close_po_now', { p_po });
await supabase.rpc('finalize_po', { p_po });
await supabase.rpc('advance_status', { p_order });
await supabase.rpc('bulk_advance', { p_po, p_from: 'baru', p_zone: null });
await supabase.rpc('cancel_order', { p_order });
await supabase.rpc('record_purchase', { p_ingredient, p_qty, p_po, p_cost, p_note });
await supabase.rpc('adjust_stock', { p_ingredient, p_new_total, p_note });
```

## Pemetaan kode galat ke pesan pengguna

Galat dari RPC berupa teks pada `error.message` (bagian setelah `:` adalah angka).

| Kode | Pesan untuk pengguna |
|---|---|
| `NAMA_TIDAK_VALID` | Isi nama kamu (maksimal 80 karakter). |
| `ALAMAT_TIDAK_VALID` | Isi alamat lengkap dan patokan. |
| `CATATAN_TERLALU_PANJANG` | Catatan terlalu panjang. |
| `WA_TIDAK_VALID` | Nomor WhatsApp tidak valid. |
| `BUKTI_WAJIB` | Unggah foto bukti pembayaran dulu. |
| `PO_TIDAK_ADA` / `PO_TUTUP` | PO sedang tutup. Pantau Instagram untuk jadwal berikutnya. |
| `ITEM_KOSONG` / `MENU_TIDAK_VALID` / `QTY_TIDAK_VALID` | Periksa menu dan jumlah pesananmu. |
| `MAKS_PER_ORDER:n` | Maksimal n paket per pesanan. |
| `KUOTA_KURANG:n` | Sisa kuota n paket. Kurangi jumlah pesananmu. (Data form tidak boleh hilang.) |
| `ZONA_TIDAK_VALID` | Pilih zona antar. |
| `JAM_TIDAK_VALID` | Pilih jam antar. |
| `BATAS_WA` | Nomor ini sudah punya 2 pesanan aktif di PO ini. Hubungi kami lewat WhatsApp. |
| `BUKAN_ADMIN` | Akses ditolak. |
| `ORDER_TIDAK_ADA` / `PO_TIDAK_ADA` / `BAHAN_TIDAK_ADA` | Data tidak ditemukan. |
| `STATUS_FINAL` / `STATUS_TIDAK_VALID` | Status tidak bisa diubah lagi. |
| `PO_SUDAH_FINAL` / `SUDAH_FINAL` | PO ini sudah difinalisasi. |
| `PO_LAIN_AKTIF` | Masih ada PO aktif. Finalisasi PO tersebut dulu. |
| `PO_BELUM_DIBUKA` | PO belum dimulai. |
| `JADWAL_TIDAK_VALID` / `KUOTA_TIDAK_VALID` | Periksa jadwal dan kuota. |

## Uji penerimaan (definisi selesai)

1. **Kuota:** dengan kuota 20, kirim pesanan hingga tepat 20 paket; pesanan berikutnya ditolak dengan `KUOTA_KURANG`. Beranda menampilkan kuota habis.
2. **Bersamaan:** dua klien memesan paket terakhir hampir bersamaan; hanya satu yang berhasil.
3. **Harga:** ubah harga menu setelah pesanan dibuat; total pesanan lama tidak berubah. Kirim total palsu dari browser; server mengabaikannya.
4. **Pembatalan:** `cancel_order` mengembalikan kuota; pesanan dibatalkan tidak masuk kebutuhan bahan dan omzet.
5. **Batas WA:** pesanan ke-3 aktif dari nomor yang sama di PO yang sama ditolak (`BATAS_WA`).
6. **Status:** `advance_status` hanya maju satu tahap; `bulk_advance` mengikuti filter status dan zona.
7. **Finalisasi:** `finalize_po` mencatat pemakaian bahan sekali; pemanggilan kedua gagal dengan `SUDAH_FINAL`; stok berkurang sesuai resep.
8. **Daftar belanja:** `v_ingredient_status` menunjukkan kekurangan dan `packs_to_buy` dibulatkan ke atas per kemasan.
9. **Satu PO aktif:** `activate_po` pada PO kedua gagal (`PO_LAIN_AKTIF`) selama PO pertama belum final.
10. **Keamanan:** sebagai `anon`, tidak bisa membaca `orders`, `order_items`, `stock_movements`, `po_sessions`, atau berkas di bucket `payment-proofs`; bisa membaca menu aktif, zona aktif, dan `public_po_status`; bisa memanggil `create_order`. Sebagai pengguna login non-admin, tidak bisa memanggil fungsi admin.
11. **Bukti:** `create_order` ditolak tanpa berkas bukti yang benar-benar ada di bucket.
12. **Tampilan:** seluruh alur pelanggan nyaman di layar sekitar 360 px dan di browser bawaan Instagram.

## Yang perlu dikonfirmasi ke pemilik sebelum rilis

Harga final, ongkir per zona, jam antar, rekening, QRIS, nomor WhatsApp admin, resep dan stok awal, batas maksimal paket per order (asumsi 5), jadwal PO. Periksa juga syarat layanan Cloudflare dan Supabase untuk penggunaan komersial.

## Yang sengaja tidak dibangun

Akun pelanggan, loyalty/promo/review, modul driver, notifikasi WhatsApp otomatis, payment gateway, halaman cek status pelanggan (tahap lanjut), captcha (tahap lanjut).
