"""Pemindai kebocoran kunci rahasia (jalan lokal dan di GitHub Actions).

Memindai berkas yang DILACAK git (atau semua berkas bila bukan repositori git).
Layar hanya mencetak lokasi (berkas:baris) dan jenis temuan, TIDAK pernah isinya.
Keluar dengan kode 1 bila ada temuan.
"""

from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

AKAR = Path(__file__).resolve().parent.parent

POLA = {
    "token JWT (mirip kunci Supabase anon/service_role)": re.compile(
        r"eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}"
    ),
    "kunci Supabase format baru": re.compile(r"sb_(?:secret|publishable)_[A-Za-z0-9_-]{16,}"),
    "kunci API Google": re.compile(r"AIza[0-9A-Za-z_-]{35}"),
    "token GitHub": re.compile(r"\b(?:ghp|gho|ghs|ghu|github_pat)_[A-Za-z0-9_]{20,}"),
    "kunci pribadi": re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH |)PRIVATE KEY-----"),
    "kunci Groq/OpenRouter": re.compile(r"\b(?:gsk_|sk-or-v1-)[A-Za-z0-9]{20,}"),
    "token bot Telegram": re.compile(r"\b\d{8,10}:[A-Za-z0-9_-]{35}\b"),
    "penetapan nilai rahasia": re.compile(
        r"(?i)\b(?:service_role|secret|api_?key|password|token)\w*\s*[:=]\s*['\"][A-Za-z0-9/+_\-.]{24,}['\"]"
    ),
}
BERKAS_DIABAIKAN = {"pindai_rahasia.py"}  # berkas ini memuat pola, bukan rahasia
EKSTENSI_BINER = {".png", ".jpg", ".jpeg", ".gif", ".ico", ".pdf", ".zip", ".woff", ".woff2"}


def daftar_berkas() -> list[Path]:
    try:
        keluaran = subprocess.run(
            ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
            cwd=AKAR,
            capture_output=True,
            check=True,
        ).stdout.decode("utf-8")
        return [AKAR / n for n in keluaran.split("\0") if n]
    except (subprocess.CalledProcessError, FileNotFoundError):
        return [p for p in AKAR.rglob("*") if p.is_file() and ".git" not in p.parts]


def _nama(jalur: Path) -> str:
    try:
        return str(jalur.relative_to(AKAR))
    except ValueError:
        return jalur.name


def pindai(berkas: list[Path]) -> list[tuple[str, int, str]]:
    temuan = []
    for jalur in berkas:
        if jalur.name in BERKAS_DIABAIKAN or jalur.suffix.lower() in EKSTENSI_BINER:
            continue
        if not jalur.is_file():
            continue
        try:
            teks = jalur.read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            continue
        for nomor, baris in enumerate(teks.splitlines(), start=1):
            for jenis, pola in POLA.items():
                if pola.search(baris):
                    temuan.append((_nama(jalur), nomor, jenis))
    return temuan


def utama() -> int:
    temuan = pindai(daftar_berkas())
    for jalur, nomor, jenis in temuan:
        print(f"TEMUAN {jalur}:{nomor} -> {jenis}")
    if temuan:
        print(f"GAGAL: {len(temuan)} dugaan kebocoran. Isi tidak dicetak demi keamanan.")
        return 1
    print("LULUS: tidak ada dugaan kunci rahasia pada berkas yang dilacak.")
    return 0


if __name__ == "__main__":
    sys.exit(utama())
