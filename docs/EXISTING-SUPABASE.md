# Menggunakan project Supabase yang sudah ada

Gunakan schema terpisah untuk memasang aplikasi pada project Supabase milik Anda yang sudah memiliki data.

Contoh menggunakan `YOUR_PROJECT_REF`. Pilih project milik Anda dan pastikan database aktif sebelum menjalankan instalasi.

## Instalasi yang disiapkan

`supabase/hosted-schema.sql` adalah varian aditif dari bootstrap PRD v2.1. Seluruh tabel, fungsi, view, grants dan indeks aplikasi baru berada di schema `cake_po`. Storage memakai bucket privat terpisah `cake-po-payment-proofs` dan policy dengan awalan `cake_po_`. Tidak ada revoke pada fungsi/tabel public, penghapusan data lama, atau perubahan migration 001–004.

Generator: `node scripts/generate-hosted.mjs`. File sumber `supabase/schema.sql` tetap untuk database baru yang kosong; jangan menjalankannya langsung pada project lama.

Konfigurasi frontend setelah instalasi:

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_ANON_KEY=<kunci publik aktif dari project>
VITE_SUPABASE_DB_SCHEMA=cake_po
VITE_SUPABASE_PROOF_BUCKET=cake-po-payment-proofs
```

## Urutan penyelesaian

1. Tunggu project `ACTIVE_HEALTHY`, periksa tabel/policy dan akun admin lama sebelum perubahan.
2. Terapkan `hosted-schema.sql` sebagai migration baru, tanpa mengubah migration historis.
3. Tambahkan `cake_po` pada schema Data API yang diekspos, dengan mempertahankan daftar schema sebelumnya. Verifikasi API menggunakan kunci publik: menu/zona/status/settings boleh dibaca, order/bukti tidak boleh dibaca anon.
4. Daftarkan akun pemilik yang dipilih ke `cake_po.admins` (bukan seluruh akun uji lama). Gunakan pengelolaan Auth resmi untuk membuat akun bila belum ada; kata sandi ditentukan pemilik.
5. Isi `.env.local`, restart Vite, periksa beranda dan login admin. Isi data usaha melalui form admin.
6. Ganti nama project lewat dashboard menjadi Fake Cake; dashboard saat ini meminta login pemilik.


Referensi konfigurasi schema: [Supabase custom schemas](https://supabase.com/docs/guides/api/using-custom-schemas).
