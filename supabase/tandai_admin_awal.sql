-- Menandai akun admin awal. GANTI teks email di bawah dengan email admin Anda
-- (cukup di layar SQL Editor; JANGAN simpan email asli ke file yang diunggah).
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('role', 'admin')
where email = 'GANTI_DENGAN_EMAIL_ADMIN_ANDA';
-- Harus menampilkan "Success. 1 row affected". Bila 0 baris, email belum cocok.
-- Setelah itu keluar (logout) lalu masuk lagi supaya "tiket" login membawa peran baru.
