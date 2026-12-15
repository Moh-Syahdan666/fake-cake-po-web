# Verifikasi snapshot portofolio

Tanggal pencatatan: 2026-12-15 12:11 UTC. Lingkungan: Windows, Node.js v24.18.0, npm 11.16.0.

## Build dan pengujian

| Pemeriksaan | Hasil |
| --- | --- |
| `npm ci --ignore-scripts` | Lulus |
| `npm run typecheck` | Lulus |
| `npm run build` | Lulus |
| `npm run test -- --maxWorkers=1 --no-file-parallelism` | 146 lulus, 1 gagal |

Pengujian default dengan worker paralel berhenti karena kehabisan memori pada mesin Windows. Pengujian ulang memakai satu worker menyelesaikan 147 tes dan menemukan satu kegagalan pada `tests/barcode-scans.test.mjs`: PostgreSQL/PGlite melaporkan `column reference "o.id" is ambiguous`.

Snapshot ini belum memiliki suite tes yang seluruhnya lulus. Kegagalan SQL dicatat tanpa mengubah aturan bisnis atau menghapus pengujiannya. Pengujian browser E2E dan integrasi dengan project Supabase aktif tidak dijalankan pada verifikasi ini. Tes SQL memakai database PGlite terisolasi.

## Pemeriksaan materi publikasi

Snapshot memakai riwayat Git baru. File `.env` beserta variannya, kredensial lokal, kunci signing, backup perangkat, profil browser, dependensi terpasang, dan hasil build tidak masuk materi publikasi. Konfigurasi Supabase produksi yang ditemukan pada dokumentasi dan contoh SQL diganti dengan `YOUR_PROJECT_REF`.

Pemeriksaan mencakup Gitleaks 8.30.1 dan pencocokan tambahan terhadap pola rahasia serta nilai rahasia dari environment lokal. Temuan tambahan berupa URL kredensial dummy pada tes penolakan URL telah ditinjau sebagai data uji. Pemindaian rahasia tidak menggantikan audit keamanan aplikasi, dependensi, atau backend.
