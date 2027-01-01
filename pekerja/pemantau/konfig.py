"""Pembaca nama kunci rahasia dari variabel lingkungan (environment variable).

Variabel lingkungan = "kotak titipan" milik sistem tempat nilai rahasia disimpan,
sehingga tidak perlu ditulis di dalam kode. Modul ini TIDAK pernah mencetak nilainya.

Catatan nama: dashboard Supabase kadang menampilkan label baru
"publishable" (setara anon) dan "secret" (setara service_role). Keduanya diterima.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field

NAMA_URL = ("SUPABASE_URL",)
NAMA_KUNCI_PUBLIK = ("SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEY")
NAMA_KUNCI_PEKERJA = ("SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEY")
NAMA_KUNCI_YOUTUBE = ("YOUTUBE_API_KEY",)
NAMA_KUNCI_GEMINI = ("GEMINI_API_KEY",)
NAMA_KUNCI_GROQ = ("GROQ_API_KEY",)


class KonfigKurang(RuntimeError):
    """Dilempar bila ada nama kunci wajib yang belum diisi. Pesannya hanya memuat NAMA."""


def _ambil(nama_alternatif: tuple[str, ...], lingkungan: dict[str, str]) -> str | None:
    for nama in nama_alternatif:
        nilai = lingkungan.get(nama, "").strip()
        if nilai:
            return nilai
    return None


@dataclass(frozen=True)
class Konfig:
    supabase_url: str
    kunci_pekerja: str = field(repr=False)
    kunci_youtube: str = field(repr=False)
    kunci_gemini: str | None = field(default=None, repr=False)
    kunci_groq: str | None = field(default=None, repr=False)

    def __repr__(self) -> str:  # jangan pernah membocorkan nilai lewat repr
        return "Konfig(supabase_url=<disembunyikan>, kunci=<disembunyikan>)"


def muat_konfig(lingkungan: dict[str, str] | None = None) -> Konfig:
    env = dict(os.environ) if lingkungan is None else lingkungan
    url = _ambil(NAMA_URL, env)
    pekerja = _ambil(NAMA_KUNCI_PEKERJA, env)
    youtube = _ambil(NAMA_KUNCI_YOUTUBE, env)
    kurang = [
        n[0]
        for n, v in ((NAMA_URL, url), (NAMA_KUNCI_PEKERJA, pekerja), (NAMA_KUNCI_YOUTUBE, youtube))
        if not v
    ]
    if kurang:
        raise KonfigKurang("Belum diisi: " + ", ".join(kurang))
    return Konfig(
        supabase_url=url.rstrip("/"),
        kunci_pekerja=pekerja,
        kunci_youtube=youtube,
        kunci_gemini=_ambil(NAMA_KUNCI_GEMINI, env),
        kunci_groq=_ambil(NAMA_KUNCI_GROQ, env),
    )
