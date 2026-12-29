import subprocess
from pathlib import Path

AKAR = Path(__file__).resolve().parent.parent

HARUS_DIBLOKIR = [
    "lokal/isi_konfigurasi.py",
    "lokal/konfigurasi.json",
    "lokal/.env.lokal",
    ".env",
    ".env.produksi",
    "web/config.js",
    "daftar_kueri.json",
    "kanal_pantauan.csv",
    "kamus_homonim.json",
    "kamus_homonim.csv",
    "cadangan/human_reviews.csv",
    "kunci.pem",
]
HARUS_LOLOS = [
    ".env.contoh",
    "pekerja/pemantau/log_aman.py",
    "pekerja/pemantau/homonim.py",
    "pekerja/pemantau/kamus.py",
    "supabase/migrations/20261229000000_tabel_awal.sql",
]


def _diblokir(jalur: str) -> bool:
    hasil = subprocess.run(["git", "check-ignore", "-q", jalur], cwd=AKAR, check=False)
    return hasil.returncode == 0


def test_berkas_sensitif_diblokir():
    bocor = [j for j in HARUS_DIBLOKIR if not _diblokir(j)]
    assert bocor == []


def test_berkas_kode_tidak_ikut_terblokir():
    salah = [j for j in HARUS_LOLOS if _diblokir(j)]
    assert salah == []
