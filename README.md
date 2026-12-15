# Fake Cake: Web Pemesanan Pre-order

Aplikasi pemesanan kue dengan antarmuka pelanggan dan dashboard admin. Pelanggan memilih produk, menyesuaikan pesanan, mengisi pengiriman, dan mengirim bukti pembayaran. Admin mengelola menu, stok, jadwal PO, serta pesanan.

## Teknologi

React, TypeScript, Vite, Supabase Database/Auth/Storage, Vitest, Playwright, dan pengujian SQL terisolasi dengan PGlite. Versi dependensi mengikuti `package-lock.json`.

## Menjalankan

Gunakan Node.js 22.12+ atau 24.

```sh
npm ci
npm run dev
```

Tanpa konfigurasi Supabase, aplikasi menampilkan halaman persiapan. Repository ini tidak menyertakan backend aktif atau data pelanggan. Dashboard admin tersedia di `/#/admin` setelah Anda mengonfigurasi layanan sendiri.

## Konfigurasi lokal

Buat `.env.local` sendiri. File tersebut diabaikan Git dan tidak disertakan dalam repository ini.

| Variabel | Isi |
| --- | --- |
| `VITE_SUPABASE_URL` | URL project Supabase milik Anda |
| `VITE_SUPABASE_ANON_KEY` | Kunci publik frontend milik Anda |
| `VITE_SUPABASE_DB_SCHEMA` | `public` untuk database baru, atau `cake_po` untuk instalasi terpisah |
| `VITE_SUPABASE_PROOF_BUCKET` | Bucket bukti pembayaran yang Anda siapkan |

Gunakan kunci publik untuk frontend. Simpan service role, secret key, dan kata sandi database pada lingkungan server. Panduan database tersedia di [docs/DATABASE.md](docs/DATABASE.md). Untuk instalasi pada project yang sudah ada, baca [docs/EXISTING-SUPABASE.md](docs/EXISTING-SUPABASE.md). Ganti `YOUR_PROJECT_REF` pada contoh konfigurasi sebelum menjalankan fitur terkait.

## Pemeriksaan

```sh
npm run typecheck
npm test
npm run build
```

Pengujian browser opsional:

```sh
npm run test:e2e
```

Hasil pemeriksaan snapshot dicatat di [VERIFICATION.md](VERIFICATION.md). Pengujian lokal memakai fixture dan database terisolasi. Integrasi Auth, Storage, dan pengiriman notifikasi pada layanan milik Anda memerlukan pengujian terpisah.

## Deployment

Untuk hosting statis, gunakan root repository ini, build command `npm run build`, dan output directory `dist`. Isi variabel publik melalui pengaturan hosting. Navigasi aplikasi menggunakan hash routing.

## Struktur

- `src/pages/`: halaman pelanggan dan admin.
- `src/lib/`: akses API dan aturan pemesanan.
- `supabase/`: skema, kebijakan akses, fungsi SQL, dan fungsi server.
- `tests/`: pengujian aplikasi, SQL, serta browser.
- `public/`: aset produk dan antarmuka.

## Cakupan portofolio

Snapshot ini memakai riwayat Git baru dan tidak menyertakan file `.env`, kredensial produksi, data pesanan, backup database, atau bukti pembayaran pelanggan. Alamat project Supabase asli diganti dengan placeholder. Hak atas aset pihak ketiga tetap mengikuti pemilik dan ketentuan asalnya.
