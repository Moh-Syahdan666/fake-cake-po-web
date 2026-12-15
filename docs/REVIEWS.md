# Ulasan pelanggan melalui tautan pesanan

Pembaruan 29 November 2026. Halaman PO hanya menampilkan maksimal lima ulasan yang dipilih admin. Form menulis ulasan tidak ditampilkan di halaman PO.

Alur: admin mengubah pesanan dari Sedang diantar menjadi Selesai setelah diterima pelanggan, lalu membuka detail pesanan dan memilih Siapkan tautan ulasan. Tombol WhatsApp menyiapkan pesan berisi tautan pribadi; admin tetap mengirim pesannya sendiri. Pelanggan mengisi nama tampilan, komentar, dan bintang Rasa, Tekstur, Pengantaran. Ulasan masuk sebagai belum ditampilkan; admin memilih Tampilkan atau Sembunyikan.

Tautan hanya tersedia untuk pesanan Selesai dan berlaku satu ulasan per pesanan. Pengiriman ulang identik aman; pengiriman berbeda ditolak. Menghapus ulasan tidak membuka kembali tautan yang sudah digunakan. Tautan tidak menampilkan identitas atau detail pesanan. Form lama dengan kode pesanan dan WhatsApp sudah dinonaktifkan.

Isi URL website publik HTTPS di Pengaturan setelah aplikasi dipublikasikan. Saat aplikasi masih berjalan di localhost, tautan hanya untuk pratinjau dan tombol WhatsApp tidak tersedia. Tidak ada pesan yang dikirim otomatis.

Instalasi baru: schema.sql, reviews.sql, customer-reviews.sql, review-links.sql. Generator hosted menggabungkan semuanya untuk schema cake_po. Pembaruan hosted hanya memakai migration tambahan fake_cake_review_invitation_links_and_completion. Pesanan yang sudah ada tidak otomatis berubah status.

Verifikasi: 70 tes logika/SQL, 13 tes browser, dan build lulus. Pengujian meliputi akses admin, privasi token, penolakan pesanan belum selesai, validasi bintang, kirim ulang, moderasi, serta perbedaan Sedang diantar dan Selesai. Tidak ada ulasan contoh yang dipublikasikan.
