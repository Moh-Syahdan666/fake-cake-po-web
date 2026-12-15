# Rakit Cake v2.3 — implementasi dan verifikasi

Pembaruan pemilik: glaze dan topping dibeli jadi. Pengaturan admin sekarang memakai stok, satuan dan pemakaian per cake; lihat READY-CAKE-SUPPLIES.md. Keterangan resep glaze/topping pada catatan versi awal di bawah merupakan riwayat implementasi, bukan langkah admin saat ini.

Rancangan sumber: PRD-Tambahan-Rakit-Cake-v2.3.md dan README-untuk-eksekutor-v2.3.md dari folder handoff pemilik, 29 November 2026.

## Yang diterapkan

Pemesanan memakai tiga langkah Paket, Glaze, Topping. Jomblo/single satu cake dan Kembar/couple dua cake; nama serta harga menu usaha tetap. Tiap cake dipilih sendiri. Ringkasan dapat menambah, mengubah, membatalkan perubahan, atau menghapus paket, maksimal lima paket. Cake depan penuh, cake berikutnya lebih kecil/blur di belakang-kiri; geser, tombol nomor dan keyboard tersedia. Ikon glaze berada di atas topping. Gerak mengikuti prefers-reduced-motion.

Admin Resep & stok mengelola nama, aktif, urutan dan pemakaian bahan per cake. Tambahkan bahan asli dan stok lewat form bahan yang ada, kemudian isi resep glaze/topping. Resep kosong membuat pilihan tidak tersedia. Tidak ada stok atau angka resep contoh yang dimasukkan ke layanan usaha. Harga tetap paket + ongkir, tanpa tambahan glaze/topping. Ringkasan dapur dan detail/ekspor pesanan memuat kombinasi cake; pesanan lama tetap dihitung tanpa mengarang pilihan.

## Penyesuaian migrasi bawaan

Installer tambahan supabase/rakit-cake.sql mempertahankan create_order sembilan parameter termasuk p_po_id, penguncian bukti, request_payload, receipt dan pengiriman ulang yang aman. Tidak memasang overload delapan parameter dari contoh handoff. Query bahan menghitung resep menu + glaze + topping; finalisasi tetap sekali dan ringkasan bahan final memakai ledger pemakaian. Status selesai serta alur moderasi ulasan tetap.

Pembaruan hosted ditujukan hanya schema cake_po dan bucket bukti khusus yang sudah ada. Migration 001–004 dan objek aplikasi lain tidak diubah. Contoh data bahan/resep/stok di handoff tidak disalin. Hak publik terbatas pada metadata pilihan aktif dan ketersediaan; token ulasan, rincian pesanan, resep, bahan dan pilihan pesanan tidak dibuka ke publik. Helper internal dicabut aksesnya; editor pilihan memeriksa admin.

Resep mengikuti perilaku aplikasi lama: perubahan resep memengaruhi kebutuhan PO yang belum difinalisasi. Setelah finalisasi, kebutuhan ditampilkan dari ledger pemakaian yang sudah tercatat.

## Aset

13 gambar cake dan 8 ikon asli diolah menjadi WebP transparan: total 319.030 byte, masing-masing cake maksimal 26.534 byte. Berkas asli tidak berubah. Semua 12 video diperiksa; rasio, kamera dan geometri tidak cukup terdaftar untuk ekstraksi lapisan yang bersih. Mengikuti fallback Tugas A.8: gambar lengkap dengan wipe glaze, ikon topping jatuh dan crossfade, bukan video asli. Lihat RAKIT-ASSETS.md dan public/rakit/measurements.json untuk pengukuran serta keterbatasan warna. Paket/tanda tanya memakai ikon sementara sebagaimana rancangan.

## Uji penerimaan

1. Single = 1 cake, Couple = 2, tiga Single dapat berbeda: tes SQL dan browser lulus.
2. Cake tidak lengkap/jumlah salah, menu ganda dan pilihan nonaktif: ditolak dalam tes SQL.
3. Pilihan stok habis dilewati dan ditolak server; stok habis setelah pembayaran mempertahankan form dan bukti. Enam uji dua sesi PostgreSQL 17.6 (tiga per schema public/cake_po) lulus: satu berhasil, satu PILIHAN_HABIS, satu cake tersimpan. Balapan dengan koreksi stok/finalisasi bersamaan belum diuji.
4. Pembatalan mengembalikan kuota dan kebutuhan pilihan: tes SQL lulus.
5. Perhitungan bahan menu + glaze + topping, finalisasi sekali: tes SQL lulus.
6. Rekap kombinasi dapur: tes SQL lulus; admin menampilkan view server.
7. Akses anon terbatas, resep/order_cakes privat dan nonadmin ditolak: tes SQL lulus.
8. Total paket + ongkir, tidak ada surcharge: tes SQL lulus.
9. Browser Edge pada viewport 360px: alur pelanggan, pembayaran, ulasan, admin dan resep diuji. Browser Instagram pada perangkat fisik belum diuji.
10. Cake depan/belakang, keyboard, swipe sekali, pilihan berbeda, reduced motion: tes browser lulus. Aset dicek visual pada screenshot 360px.

Verifikasi lokal: 114 tes logika/SQL lulus; 18 skenario browser lengkap lulus, dengan tambahan regresi pembatalan edit paket serta pemeriksaan animasi dan stok habis sesudahnya. Build diperiksa ulang sebelum pemasangan.

## Pemasangan akhir

Migration fake_cake_rakit_cake_v23 diterapkan ke project Supabase Fake Cake, schema cake_po. Build aplikasi utama lulus. Akses publik pilihan200, resep dan order_cakes401. Satu pesanan lunas, tiga bahan dan satu pergerakan stok tetap; tidak ada pesanan/ulasan contoh di layanan usaha. Tujuh pilihan belum tersedia karena resep/stok asli belum diisi. Pratinjau langsung 360px diverifikasi.

Enam uji PostgreSQL dua sesi telah dijalankan ulang dan lulus dengan bukti pemblokiran transaksi nyata; container uji dihapus. Selain 18 skenario browser lengkap, regresi pembatalan edit paket, animasi dan pemulihan stok habis diperiksa lagi setelah perbaikan akhir.
