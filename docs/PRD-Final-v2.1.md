# PRD Final: Web App Pre-Order Fake Cake

**Versi 2.1 · 28 November 2026 · Pemilik produk: Fake Cake**
Status: final untuk tahap build MVP. Desain visual akhir dikerjakan terpisah oleh pemilik; dokumen ini mengatur alur, data, dan backend. Tampilan prototipe hanya acuan alur dan isi layar.

## 1. Ringkasan

Fake Cake menjual Japanese souffle pancake dengan sistem pre-order (PO) di area Cidahu, Sukabumi. Selama ini pesanan masuk dari Instagram, lalu pelanggan mengklik link WhatsApp di bio dan memesan lewat chat manual. Web app ini menggantikan titik chat manual itu: pelanggan memesan lewat satu halaman web, sedangkan pemilik mendapat rekap pesanan, kebutuhan bahan baku, daftar belanja, dan ringkasan keuangan per sesi PO.

Prinsip: ringan, murah (target biaya bulanan Rp0), cukup untuk puluhan order per PO, dan tidak membangun fitur yang belum dibutuhkan.

## 2. Latar belakang dan masalah

Usaha pernah berjalan lalu terhenti karena pemilik bekerja dan modal habis; kini dibuka kembali dengan modal terbatas. Rekor penjualan sebelumnya: 15 order dengan 20 paket dalam satu PO.

Masalah alur lama: pertanyaan yang sama dijawab berulang (menu, harga, PO buka/tutup, ongkir, sisa kuota); pesanan berformat bebas dan disalin manual; sulit menghitung total pesanan, kebutuhan bahan, dan keuntungan per PO; bukti transfer tercecer di chat.

## 3. Tujuan dan non-tujuan

**Tujuan**
1. Pelanggan memesan sendiri dari HP tanpa chat bolak-balik.
2. Kuota PO terkontrol: tidak pernah terjual melebihi kuota.
3. Pemilik melihat semua pesanan, status bayar, dan daftar antar per zona dalam satu dashboard.
4. Kebutuhan bahan dan daftar belanja dihitung otomatis dari pesanan masuk.
5. Keuntungan bersih tiap PO bisa dilihat dan dibandingkan.

**Non-tujuan (tidak dibangun di MVP)**
Akun/login pelanggan; loyalty, poin, promo otomatis, review; modul driver; notifikasi WhatsApp otomatis; payment gateway; pesanan ambil di tempat; server sendiri (LattePanda, Cloudflare Tunnel); keamanan tingkat enterprise (mTLS, HSM).

## 4. Metrik keberhasilan

| Metrik | Target |
|---|---|
| Order masuk lewat web (bukan chat manual) | minimal 80% setelah 4 PO |
| Pesanan melebihi kuota (oversell) | 0 |
| Waktu pemilik merekap satu PO | di bawah 30 menit |
| Bahan kurang yang baru diketahui saat memasak | 0 kejadian per PO |
| Biaya infrastruktur bulanan | Rp0 (di luar domain opsional) |

## 5. Pengguna

**Pelanggan:** warga di zona antar yang menemukan Fake Cake lewat Instagram, membuka link bio dari browser bawaan Instagram di HP. Tidak punya akun. Butuh halaman cepat, tombol besar, langkah sedikit.

**Admin (pemilik):** satu orang. Mengelola PO, memverifikasi pembayaran, mengatur produksi, belanja bahan, dan pengantaran. Satu-satunya pengguna yang login.

## 6. Keputusan produk yang dikunci

| Topik | Keputusan |
|---|---|
| Skema jualan | Pre-order, sesi dibuka sekitar 24 jam, sekitar 2 kali seminggu |
| Menu | Dua item: Single dan Couple |
| Kuota | 20 paket per sesi; Single dan Couple masing-masing 1 paket |
| Maksimal per order | 5 paket (asumsi, bisa diubah admin per PO) |
| Pengiriman | Antar saja, ongkir per zona |
| Zona | Cidahu, Cicurug, Parungkuda, Benda, plus opsi Di luar zona (tanya via WhatsApp) |
| Pembayaran | Transfer bank dan QRIS; verifikasi manual admin lewat bukti bayar |
| Akun pelanggan | Tidak ada |
| Pembatalan dan perubahan order | Hanya lewat admin (pelanggan menghubungi via WhatsApp) |
| Notifikasi | Manual lewat tombol WhatsApp |
| Pengurangan stok bahan | Otomatis saat PO difinalisasi |
| Cek status oleh pelanggan | Ditunda ke tahap lanjut |

## 7. Lingkup MVP

**Masuk MVP:** halaman pelanggan (beranda, form pesan, pembayaran, konfirmasi); dashboard admin (pengaturan PO, daftar pesanan, kebutuhan bahan, daftar belanja, keuangan per PO, ekspor CSV); halaman admin Resep dan stok; login admin.

**Tahap lanjut:** halaman cek status pesanan untuk pelanggan (kode pesanan + nomor WhatsApp); captcha anti-spam; notifikasi WhatsApp otomatis.

## 8. Alur pengguna

### 8.1 Pelanggan
1. Membuka link web app dari bio Instagram.
2. Beranda: status PO (buka/tutup), sisa kuota, menu, harga, info zona.
3. Form pesan: jumlah Single dan Couple, zona, alamat dan patokan, jam antar, nama, nomor WhatsApp, catatan. Total (menu + ongkir) tampil langsung sebagai estimasi.
4. Pembayaran: lihat total, pilih transfer atau QRIS, unggah foto bukti bayar, tekan Kirim pesanan.
5. Konfirmasi: kode pesanan, ringkasan, status Menunggu verifikasi pembayaran, tombol Konfirmasi lewat WhatsApp (pesan sudah terisi), petunjuk menyimpan kode.

### 8.2 Admin
1. Login.
2. Buat PO (nama, jadwal buka/tutup, kuota, maks per order, jam antar), lalu Aktifkan PO.
3. Pantau pesanan masuk; periksa bukti bayar dan tandai lunas.
4. Lihat kebutuhan bahan dan daftar belanja; belanja dan catat.
5. Tandai pesanan dimasak, lalu diantar per zona.
6. Tutup sekarang bila perlu; Finalisasi PO; lihat keuangan; ekspor CSV.

### 8.3 Status pesanan
`baru` → `lunas` → `dimasak` → `diantar`; `dibatalkan` dipilih admin dari tahap mana pun sebelum PO difinalisasi. Status hanya maju satu tahap per aksi.

| Status (database) | Label admin | Teks pelanggan (tahap lanjut) |
|---|---|---|
| baru | Baru | Menunggu verifikasi pembayaran |
| lunas | Lunas | Pembayaran dikonfirmasi |
| dimasak | Dimasak | Pesanan sedang dibuat |
| diantar | Diantar/Selesai | Dalam perjalanan atau sudah sampai |
| dibatalkan | Dibatalkan | (hubungi admin) |

## 9. Kebutuhan fungsional

### 9.1 Halaman pelanggan

| ID | Kebutuhan |
|---|---|
| C-01 | Beranda menampilkan status PO (buka, tutup, kuota habis), sisa kuota, jam antar, menu, harga. Bila tidak ada PO aktif: tampil PO ditutup. |
| C-02 | Tombol Pesan nonaktif bila PO tutup atau kuota habis. |
| C-03 | Form pesan: stepper jumlah per menu, dropdown zona, alamat, patokan, jam antar, nama, nomor WhatsApp, catatan. |
| C-04 | Total otomatis (subtotal + ongkir) sebagai estimasi; angka resmi dihitung server. |
| C-05 | Pilihan Di luar zona mengarahkan ke WhatsApp, tidak membuat pesanan. |
| C-06 | Validasi: minimal 1 paket, maksimal sesuai batas per order, nomor WhatsApp valid, kolom wajib terisi. |
| C-07 | Layar pembayaran: rekening dengan tombol salin, QRIS, unggah bukti (gambar), tombol kirim yang tidak bisa ditekan dua kali. |
| C-08 | Foto bukti dikompres di browser (target sekitar 300 KB, JPEG/PNG/WebP, maks 1,5 MB). |
| C-09 | Bila kuota habis saat dikirim, tampil Sisa kuota X paket dan data form tidak hilang. |
| C-10 | Layar konfirmasi: kode pesanan besar dan mudah disalin, ringkasan, status Menunggu verifikasi, tombol WhatsApp berisi pesan siap kirim, petunjuk menyimpan kode. |
| C-11 | Dioptimalkan untuk browser bawaan Instagram: ringan, tombol besar, minim animasi. |

### 9.2 Dashboard admin

| ID | Kebutuhan |
|---|---|
| A-01 | Login admin (email dan password); semua halaman admin terkunci. |
| A-02 | Pengelolaan PO: buat PO (`create_po`), aktifkan (`activate_po`), tutup sekarang (`close_po_now`), finalisasi (`finalize_po`). Hanya satu PO aktif; PO baru bisa diaktifkan setelah PO lama final. |
| A-03 | Daftar pesanan per PO dengan filter status; detail dan bukti bayar (signed URL). |
| A-04 | Satu tombol maju status per pesanan (`advance_status`). |
| A-05 | Aksi massal (`bulk_advance`): tandai semua lunas, mulai dimasak semua, tandai satu zona diantar. |
| A-06 | Pembatalan pesanan (`cancel_order`); kuota otomatis kembali. |
| A-07 | Daftar antar dikelompokkan per zona dan jam. |
| A-08 | Kelola menu, harga, zona, dan ongkir tanpa mengubah kode. |
| A-09 | Rekap sesi: paket terjual, jumlah Single dan Couple yang dimasak, omzet menu, total ongkir. |
| A-10 | Dashboard menampilkan hanya kebutuhan bahan dan kekurangannya (butuh, stok, sisa atau kurang) plus daftar belanja dengan jumlah kemasan. |
| A-11 | Opsi antisipasi: hitung juga sisa kuota dengan asumsi terjual sebagai Single. |
| A-12 | Halaman Resep dan stok sebagai form terpisah: tambah, ubah, hapus bahan; pemakaian per Single dan per Couple; stok; satuan; isi kemasan. Perubahan berlaku setelah Simpan resep. |
| A-13 | Catat belanja (`record_purchase`) dan koreksi stok (`adjust_stock`). |
| A-14 | Catat pengeluaran per PO; tampilkan laba bersih per PO. |
| A-15 | Riwayat PO untuk membandingkan sesi. |
| A-16 | Ekspor CSV pesanan dan keuangan per PO. |
| A-17 | Finalisasi PO: mencatat pemakaian bahan otomatis sekali saja dan menonaktifkan PO. |

## 10. Aturan bisnis

1. **Kuota** = jumlah seluruh item (Single dan Couple masing-masing 1 paket) dari pesanan tidak dibatalkan dalam satu PO. Sisa = kuota dikurangi jumlah itu.
2. PO buka bila aktif, belum final, waktu sekarang di antara waktu buka dan tutup, dan sisa kuota lebih dari nol. Dihitung saat diperiksa (tanpa pekerjaan terjadwal).
3. Harga dan ongkir selalu dihitung server dari tabel menu dan zona; total dari browser diabaikan.
4. Harga dan bobot kuota disalin ke baris item saat order dibuat; mengubah harga tidak memengaruhi pesanan lama.
5. Pesanan dibatalkan tidak dihitung dalam kuota, kebutuhan bahan, maupun omzet.
6. Satu nomor WhatsApp maksimal 2 pesanan aktif per PO.
7. Bukti bayar wajib sebelum pesanan dibuat (berkas harus sudah ada di storage).
8. Omzet dan laba dihitung dari pesanan lunas ke atas; ongkir dilaporkan terpisah dari omzet menu.
9. Kebutuhan bahan = jumlah menu terpesan × resep. Kekurangan = kebutuhan − stok. Jumlah beli dibulatkan ke atas per kemasan.
10. Pemakaian bahan dicatat saat PO difinalisasi, dari semua pesanan tidak dibatalkan, sekali per PO.
11. Pembatalan dan perubahan pesanan hanya oleh admin; setelah PO final, pesanan tidak bisa dibatalkan (gunakan koreksi stok bila perlu).

## 11. Arsitektur

| Komponen | Pilihan |
|---|---|
| Frontend | Aplikasi web ringan di Cloudflare Pages |
| Database | PostgreSQL di Supabase |
| Logika penting | Fungsi database (RPC) agar kuota dan harga tidak bisa dimanipulasi |
| Login | Supabase Auth, hanya admin |
| Bukti bayar | Supabase Storage, bucket privat `payment-proofs` |
| Server sendiri | Tidak ada |

Hanya kunci publik (anon) boleh ada di frontend. Kunci service_role tidak boleh ada di kode frontend.

## 12. Model data

Skema lengkap ada di `supabase/schema.sql` (sumber kebenaran). Ringkasnya:

| Tabel | Isi utama |
|---|---|
| `menu_items` | nama, harga, aktif, bobot kuota |
| `zones` | nama, ongkir, aktif |
| `po_sessions` | nama, status aktif, waktu buka/tutup, kuota, maks per order, jam antar, finalized_at |
| `orders` | kode publik acak (FC-XXXX), seq internal, po_id, data pelanggan, zona, jam antar, status, subtotal, ongkir, total, path bukti |
| `order_items` | order_id, menu_id, qty, harga saat itu, bobot kuota saat itu |
| `ingredients`, `recipes` | bahan (satuan, isi kemasan) dan pemakaian per menu |
| `stock_movements` | buku catatan stok: belanja, pemakaian, koreksi |
| `expenses` | pengeluaran per PO |
| `admins` | akun admin |

Stok saat ini = jumlah seluruh `stock_movements`. Kode pesanan acak agar tidak bisa ditebak.

## 13. Logika backend

- **Unggah bukti:** browser mengunggah ke bucket privat dengan nama acak (publik hanya boleh unggah, tidak bisa baca).
- **`create_order`:** dipanggil pelanggan; mengunci baris PO aktif, memeriksa PO buka, kuota, batas per order, batas per WhatsApp, zona, jam, dan keberadaan bukti; menghitung harga sendiri; menyimpan order dan item; mengembalikan kode, subtotal, ongkir, total.
- **Fungsi admin:** `create_po`, `activate_po`, `close_po_now`, `finalize_po`, `advance_status`, `bulk_advance`, `cancel_order`, `record_purchase`, `adjust_stock`.
- **View:** `public_po_status` (publik), `v_stock`, `v_ingredient_status`, `v_po_menu_totals`, `v_po_finance` (admin).

Kode galat berupa teks (mis. `KUOTA_KURANG:3`); frontend memetakannya ke pesan ramah (lihat README).

## 14. Keamanan dan privasi

- RLS aktif di semua tabel. Publik hanya membaca menu aktif, zona aktif, dan `public_po_status`, serta memanggil `create_order`.
- Admin ditentukan lewat tabel `admins`; bukti bayar dilihat admin lewat signed URL.
- Data pelanggan dibatasi pada nama, nomor WhatsApp, alamat; hanya admin yang melihatnya.
- Kata sandi admin kuat dan unik; aktifkan verifikasi dua langkah bila tersedia.
- Tahap lanjut: captcha gratis (mis. Cloudflare Turnstile). Pesanan palsu dapat dibatalkan admin dan kuota kembali otomatis.

## 15. Kebutuhan non-fungsional

Performa ringan di seluler dan browser bawaan Instagram; skala sekitar 50 pengunjung per sesi dan puluhan order; tanpa server yang dijaga; mobile first; ekspor CSV setiap PO karena paket gratis tanpa backup otomatis.

## 16. Hosting dan biaya

| Item | Biaya |
|---|---|
| Cloudflare Pages | Gratis |
| Supabase (database, auth, storage) | Gratis di paket awal |
| Domain sendiri | Opsional, sekitar Rp150.000–200.000 per tahun |

Batas gratis Supabase yang relevan: 500 MB database, 1 GB file, 5 GB egress. Proyek gratis dijeda setelah sekitar 1 minggu tanpa aktivitas; dengan PO dua kali seminggu aman, tetapi cek proyek sebelum membuka PO setelah jeda panjang. Syarat layanan dan batas gratis dapat berubah: periksa ketentuan resmi (termasuk izin komersial) sebelum rilis.

## 17. Rencana rilis

| Fase | Isi | Hasil |
|---|---|---|
| 0 | Siapkan data asli: harga, ongkir, rekening, QRIS, WhatsApp, jam antar, resep, stok awal | Data lengkap |
| 1 | Jalankan `supabase/schema.sql`; buat admin; uji fungsi | Backend dapat diuji |
| 2 | Halaman pelanggan tersambung ke database, termasuk unggah bukti | Pesanan bisa masuk |
| 3 | Admin: login, kelola PO, daftar pesanan, status, aksi massal, daftar antar per zona | Operasional PO |
| 4 | Resep, stok, kebutuhan bahan, daftar belanja, finalisasi PO | Bahan terkontrol |
| 5 | Keuangan per PO, riwayat PO, ekspor CSV | Laporan |
| 6 | Uji coba tertutup: pesanan bersamaan, kuota habis, pembatalan, browser Instagram | Siap rilis |
| 7 | Rilis: ganti link bio Instagram, PO pertama | Live |

## 18. Risiko dan mitigasi

| Risiko | Mitigasi |
|---|---|
| Proyek Supabase terjeda | Checklist sebelum PO: cek proyek aktif, atur kuota, aktifkan PO, coba pesanan percobaan |
| Kehilangan data | Ekspor CSV setiap PO |
| Pesanan palsu menahan kuota | Bukti wajib, batas per WhatsApp, pembatalan admin, captcha tahap lanjut |
| Dua pelanggan memesan paket terakhir bersamaan | Pengunci baris di `create_order` |
| Storage bukti penuh | Kompresi foto, hapus bukti PO lama setelah rekap |
| Pelanggan di luar zona kecewa | Opsi Di luar zona ke WhatsApp |
| Ongkir tidak menutup biaya | Tinjau ongkir per zona; ubah lewat admin |
| Resep salah membuat kebutuhan meleset | Resep ditinjau pemilik; koreksi stok manual |
| Syarat layanan hosting berubah | Periksa ketentuan resmi sebelum rilis dan berkala |

## 19. Data yang harus disiapkan pemilik

Harga final Single dan Couple (contoh: Rp35.000 dan Rp65.000); ongkir tiap zona (contoh: 5.000 / 10.000 / 12.000 / 15.000); jam antar (contoh: 10.00–12.00 dan 15.00–17.00); nomor rekening, QRIS, nomor WhatsApp admin; resep per menu dan stok awal; konfirmasi maksimal paket per order (asumsi 5); jadwal PO.

## 20. Pertanyaan terbuka

1. Apakah bobot kuota Single dan Couple perlu dibedakan di masa depan (sekarang keduanya 1)?
2. Berapa lama pesanan tanpa verifikasi bayar boleh menahan kuota (usulan: dibatalkan manual saat rekap)?
3. Kapan halaman cek status pelanggan diaktifkan (usulan: setelah admin terbiasa memperbarui status rutin)?

## 21. Lampiran

- `supabase/schema.sql`: skema, fungsi, RLS, storage, data contoh.
- `prototype/fake-cake-prototipe.html`: prototipe klik (data contoh, tampilan sementara) sebagai acuan alur dan isi layar.
- `README-untuk-eksekutor.md`: panduan eksekusi.
