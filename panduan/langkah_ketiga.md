# Panduan Langkah Ketiga: Fondasi Teknis (untuk pemula)

Bahasa dibuat sederhana. Istilah teknis dijelaskan sekali di tempat pertama muncul.
**Aturan emas:** nilai kunci rahasia hanya diketik di kotak isian layanan (GitHub, Cloudflare,
komputer Anda). Jangan pernah ditempel ke obrolan, file kode, atau berkas yang diunggah.

## Istilah singkat
- **Repositori**: folder proyek yang disimpan di GitHub.
- **Commit / push**: menyimpan perubahan / mengirimkannya ke GitHub.
- **SQL Editor**: kotak di Supabase tempat menjalankan skrip tabel.
- **RLS (Row Level Security)**: gembok per baris; menentukan siapa boleh melihat tiap baris.
- **anon**: pengunjung yang belum login. **service_role**: kunci "pekerja sistem" yang sangat kuat.
- **Secret**: kotak titipan rahasia di GitHub/Cloudflare. **Variabel**: kotak titipan biasa.

## Nama kunci yang dipakai (hanya NAMA, isi Anda ketik sendiri)
| Nama kunci | Dipakai di | Sifat |
|---|---|---|
| `SUPABASE_URL` | Cloudflare (variabel), GitHub (Secret), komputer lokal | alamat proyek, bukan rahasia berat |
| `SUPABASE_ANON_KEY` | Cloudflare (variabel) | kunci publik; boleh tampil di browser karena akses baca anon sudah ditutup |
| `SUPABASE_SERVICE_ROLE_KEY` | GitHub (Secret) untuk robot, komputer lokal | **SANGAT RAHASIA**, jangan ke Cloudflare/halaman web |
| `YOUTUBE_API_KEY` | GitHub (Secret) untuk robot | rahasia |
| `DAFTAR_KATA_TERLARANG` | GitHub (Secret) | daftar kata dipisah tanda `|`, dipakai pemeriksa netral |

> **Catatan label baru Supabase.** Dashboard Supabase terbaru bisa menampilkan **publishable key**
> dan **secret key** berdampingan dengan **anon** dan **service_role**. Padanannya:
> publishable = anon (publik), secret = service_role (rahasia). Kode ini menerima kedua nama:
> `SUPABASE_PUBLISHABLE_KEY` boleh dipakai sebagai ganti `SUPABASE_ANON_KEY`, dan
> `SUPABASE_SECRET_KEY` sebagai ganti `SUPABASE_SERVICE_ROLE_KEY`. Pilih satu pasang, jangan campur.
> Catat di tempat aman jenis mana yang Anda pakai.

---

## A. Jalankan skrip tabel di Supabase (manual)
Lakukan dulu di **proyek ruang uji coba (staging)** bila ada, baru proyek Utama.

1. Buka dashboard Supabase, pilih proyek.
2. Menu kiri: **Authentication → Sign In / Providers** (atau *Providers*). Matikan
   **Allow new users to sign up** lalu **Save**. (Mematikan daftar akun mandiri.)
3. Menu kiri: **SQL Editor → New query**.
4. Buka berkas `supabase/migrations/20261229000000_tabel_awal.sql` di komputer, **salin seluruh isinya**,
   tempel di SQL Editor, klik **Run**. Harus muncul **Success. No rows returned**.
   Aman dijalankan ulang bila ragu (tidak menghapus apa pun).
5. Buka **New query** baru, tempel isi `supabase/verifikasi_setelah_jalan.sql`, klik **Run**.
   Baris terakhir ("akun admin awal...") boleh masih `BELUM` sampai Anda menyelesaikan bagian B.

## B. Tandai akun admin awal
1. Pastikan akun admin sudah ada di **Authentication → Users** (Add user). Catat emailnya.
2. **SQL Editor → New query**, tempel isi `supabase/tandai_admin_awal.sql`.
3. Ganti teks `GANTI_DENGAN_EMAIL_ADMIN_ANDA` dengan email admin Anda (hanya di layar, jangan disimpan ke berkas repo). Klik **Run**.
4. Harus muncul **Success. 1 row affected**. Bila 0 baris, email belum cocok.
5. Jalankan lagi `verifikasi_setelah_jalan.sql`: seluruh baris harus `LULUS`.
6. Nanti saat login dashboard, keluar lalu masuk lagi agar tiket login membawa peran admin.

Peran lain (opsional, cara sama, ganti `'admin'`): `reviewer` (anggota tim) dan `final_checker` (Pemeriksa Akhir).

## C. Isi konfigurasi lokal (di komputer Anda, bukan di GitHub)
Folder `lokal/` **diblokir `.gitignore`**, jadi tidak akan ikut terunggah.
1. `cp lokal/konfigurasi.contoh.json lokal/konfigurasi.json` lalu isi dengan data asli Anda (dari Google Drive).
2. `cp lokal/.env.lokal.contoh lokal/.env.lokal`, isi `SUPABASE_URL` dan `SUPABASE_SERVICE_ROLE_KEY` di berkas itu.
3. Latihan kering (tidak mengirim apa pun): `python lokal/isi_konfigurasi.py`
4. Kirim sungguhan: `python lokal/isi_konfigurasi.py --kirim`. Layar hanya mencetak angka.
Berkas contoh memakai tokoh fiktif; hapus isinya sebelum diisi data asli.

## D. Unggah ke GitHub (manual, setelah Anda setuju)
1. Buat repositori **Public** kosong di GitHub (tanpa README bawaan).
2. Di folder proyek, periksa dulu: `python skrip/pindai_rahasia.py` harus `LULUS` dan
   `git status` tidak boleh menampilkan `lokal/` atau `.env`.
3. `git add -A && git commit -m "Fondasi langkah ketiga"`
4. `git branch -M main`
5. `git remote add origin <ALAMAT_REPOSITORI_ANDA>` lalu `git push -u origin main`.
6. Di GitHub: **Settings → Secrets and variables → Actions → New repository secret**. Buat:
   `DAFTAR_KATA_TERLARANG` (isi: kata-kata yang dilarang muncul di repo, dipisah `|`).
   Nanti (Langkah Keempat) tambahkan `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `YOUTUBE_API_KEY`.
7. Tab **Actions**: alur "Keamanan dan Kerapian" jalan sendiri. Dua pekerjaan harus hijau.
   Bila gitleaks meminta lisensi, itu hanya untuk organisasi; akun pribadi tidak perlu.
8. **Settings → Code security**: nyalakan **Secret scanning** dan **Push protection** (gratis di repo publik).

## E. Halaman status di Cloudflare Pages (manual)
1. Cloudflare dashboard → **Workers & Pages → Create → Pages → Connect to Git**, pilih repositori.
2. **Build command**: `python3 web/buat_config.py`  **Build output directory**: `web`
3. **Environment variables**: `SUPABASE_URL` dan `SUPABASE_ANON_KEY` (atau `SUPABASE_PUBLISHABLE_KEY`).
   **Jangan** isi kunci service_role/secret di sini (skrip build menolaknya).
4. Deploy. Buka alamat `*.pages.dev`. Empat lampu harus hijau: Hosting, Pengaturan, Basis data,
   Gembok pengunjung ("tertutup (benar)").

## F. Cara menguji (ramah pemula)
Lokal, tanpa internet ke layanan cloud:
```
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
pytest -q                     # tes otomatis
ruff check . && ruff format --check .
python skrip/pindai_rahasia.py
bash skrip/uji_sql_lokal.sh   # uji tabel + gembok pada PostgreSQL lokal (perlu paket postgresql)
```
Lalu di cloud: ikuti bagian A sampai E dan centang daftar di `panduan/ringkasan_checkpoint.md`.

## Bila ada masalah
- *Permission denied saat Run SQL*: pastikan memakai SQL Editor di dashboard (bukan klien biasa).
- *Lampu Gembok merah (TERBUKA)*: jalankan ulang skrip tabel lalu `verifikasi_setelah_jalan.sql`.
- *Lampu Pengaturan merah*: variabel Cloudflare belum diisi; isi lalu **Retry deployment**.
- Jadwal GitHub Actions di repo publik berhenti bila 60 hari tanpa perubahan kode: buat perubahan kecil sebelumnya.
