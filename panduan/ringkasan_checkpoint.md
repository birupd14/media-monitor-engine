# Checkpoint Fondasi Teknis Tahap Persiapan (29 Desember 2026)

Ringkasan: struktur kode netral-tokoh, `.gitignore` pemblokir, pembungkam log, skrip tabel
Supabase asas tambah-saja (11 tabel + gembok per baris), skrip pengisian lokal, tes otomatis,
alur pemindai rahasia dan kerapian di GitHub Actions, serta halaman status Cloudflare Pages
sudah disusun dan lulus uji lokal offline. Belum ada unggahan, belum ada tes koneksi ke cloud.

## Sudah lulus uji lokal
- [x] `.gitignore` memblokir `lokal/`, `.env*`, daftar kueri/kanal/kamus, cadangan, kunci (tes otomatis)
- [x] Log pustaka jaringan bungkam; URL dan kata kunci disamarkan; ringkasan hanya angka
- [x] Skrip tabel jalan 2x tanpa galat (idempoten) di PostgreSQL lokal
- [x] `title_hash` dan `ocr_hash` terpisah; `processing_queue`, `human_reviews`, `video_analyses` terpisah
- [x] Uji gembok: anon ditolak total; pembaca login melihat video lolos saringan tanpa syarat ANALYZED;
      kueri/kamus/kanal hanya admin; aturan empat label, bukti wajib, tiga status hanya Pemeriksa Akhir
- [x] Skrip pengisian lokal: validasi + latihan kering
- [x] Pemindai rahasia dan pemeriksa netral berfungsi; kerapian kode (ruff) dan tes (pytest) lulus
- [x] Halaman status: sintaks JS valid; skrip build menolak kunci rahasia

## Menunggu dijalankan manual di akun cloud
- [ ] Matikan daftar akun mandiri di Supabase
- [ ] Jalankan skrip tabel di SQL Editor, lalu `verifikasi_setelah_jalan.sql` semua `LULUS`
- [ ] Tandai akun admin awal, verifikasi lulus
- [ ] Isi konfigurasi lokal dengan `--kirim` (angka ringkasan sesuai)
- [ ] Unggah ke GitHub Publik; Actions hijau; Secret `DAFTAR_KATA_TERLARANG` terisi; Secret scanning menyala
- [ ] Cloudflare Pages tayang; empat lampu hijau
- [ ] Persetujuan pemilik proyek sebelum masuk Langkah Keempat
