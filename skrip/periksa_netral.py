"""Pemeriksa netral-tokoh. Daftar kata terlarang TIDAK ada di repositori.

Daftar dibaca dari variabel lingkungan DAFTAR_KATA_TERLARANG (dipisah tanda |),
yang di GitHub disimpan sebagai Secret. Layar hanya mencetak lokasi, bukan kata.
Bila variabel kosong: dilewati dengan peringatan (agar tes lokal tetap jalan),
kecuali memakai --wajib (dipakai di GitHub Actions).
"""

from __future__ import annotations

import os
import re
import subprocess
import sys
from pathlib import Path

AKAR = Path(__file__).resolve().parent.parent
EKSTENSI_BINER = {".png", ".jpg", ".jpeg", ".gif", ".ico", ".pdf", ".zip", ".woff", ".woff2"}


def berkas_dilacak() -> list[Path]:
    keluaran = subprocess.run(
        ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
        cwd=AKAR,
        capture_output=True,
        check=True,
    ).stdout.decode("utf-8")
    return [AKAR / n for n in keluaran.split("\0") if n]


def utama() -> int:
    wajib = "--wajib" in sys.argv
    mentah = os.environ.get("DAFTAR_KATA_TERLARANG", "").strip()
    kata = [k.strip() for k in mentah.split("|") if k.strip()]
    if not kata:
        print("PERINGATAN: DAFTAR_KATA_TERLARANG kosong, pemeriksaan nama dilewati.")
        return 1 if wajib else 0
    pola = re.compile("|".join(re.escape(k) for k in kata), re.IGNORECASE)
    jumlah = 0
    for jalur in berkas_dilacak():
        if jalur.suffix.lower() in EKSTENSI_BINER or not jalur.is_file():
            continue
        # nama berkas juga diperiksa
        if pola.search(str(jalur.relative_to(AKAR))):
            print(f"TEMUAN pada nama berkas: {jalur.relative_to(AKAR)}")
            jumlah += 1
        try:
            teks = jalur.read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            continue
        for nomor, baris in enumerate(teks.splitlines(), start=1):
            if pola.search(baris):
                print(f"TEMUAN {jalur.relative_to(AKAR)}:{nomor}")
                jumlah += 1
    if jumlah:
        print(f"GAGAL: {jumlah} temuan kata terlarang (isi tidak dicetak).")
        return 1
    print(f"LULUS: tidak ada kata terlarang ({len(kata)} kata diperiksa).")
    return 0


if __name__ == "__main__":
    sys.exit(utama())
