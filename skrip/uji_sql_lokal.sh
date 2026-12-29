#!/usr/bin/env bash
# Uji skrip tabel + aturan keamanan pada PostgreSQL LOKAL (bukan Supabase asli, tanpa internet).
# Perlu PostgreSQL terpasang (paket postgresql). Contoh: bash skrip/uji_sql_lokal.sh
set -euo pipefail
AKAR="$(cd "$(dirname "$0")/.." && pwd)"
DB="uji_pemantau_$$"
PSQL=(sudo -u postgres psql -v ON_ERROR_STOP=1 -q -X)
command -v psql >/dev/null || { echo "psql tidak ada; lewati uji SQL."; exit 3; }
sudo -u postgres createdb "$DB"
trap 'sudo -u postgres dropdb --if-exists "$DB"' EXIT
run() { "${PSQL[@]}" -d "$DB" "$@" < /dev/null; }
f() { sudo -u postgres psql -v ON_ERROR_STOP=1 -q -X -d "$DB" < "$1"; }
f "$AKAR/supabase/uji/tiruan_supabase.sql"
echo "== jalankan skrip tabel (kali pertama)"; f "$AKAR/supabase/migrations/20261229000000_tabel_awal.sql" >/dev/null
echo "== jalankan ulang (uji idempoten)";      f "$AKAR/supabase/migrations/20261229000000_tabel_awal.sql" >/dev/null
echo "== uji keamanan";                        f "$AKAR/supabase/uji/uji_keamanan.sql"
echo "== skrip penanda admin + verifikasi"
sudo -u postgres psql -q -X -d "$DB" -c "insert into auth.users(email) values ('GANTI_DENGAN_EMAIL_ADMIN_ANDA')" 
f "$AKAR/supabase/tandai_admin_awal.sql"
HASIL="$(sudo -u postgres psql -X -d "$DB" -At < "$AKAR/supabase/verifikasi_setelah_jalan.sql")"
echo "$HASIL"
if echo "$HASIL" | grep -q "GAGAL\|BELUM"; then echo "VERIFIKASI GAGAL"; exit 1; fi
echo "VERIFIKASI LULUS"
