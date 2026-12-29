# Pemantau Media YouTube (fondasi, netral-tokoh)

Repositori publik ini hanya berisi kerangka teknis. **Tidak ada** nama tokoh, daftar kueri,
kamus penyaring, nama kanal, maupun kunci rahasia di sini; semuanya disimpan di Supabase
lewat skrip lokal yang diblokir `.gitignore`.

- `supabase/` skrip tabel awal + aturan keamanan + uji
- `pekerja/pemantau/` kerangka Python (log aman, pembaca konfigurasi, logika pengisi)
- `web/` halaman status koneksi untuk Cloudflare Pages
- `skrip/` pemindai rahasia, pemeriksa netral, uji SQL lokal
- `panduan/` panduan langkah demi langkah
