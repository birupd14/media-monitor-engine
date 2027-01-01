"""Penyaring Lapis Pertama berbasis aturan kata dari Supabase (100% netral-tokoh).

Modul ini tidak menyimpan kata kunci atau nama tokoh apa pun di dalam kode.
Semua kamus istilah diambil secara dinamis dari tabel `filter_terms` di Supabase.

Hasil keputusan Lapis Pertama:
- LOLOS_KANAL_RESMI  : berasal dari kanal resmi yang dipantau -> langsung lolos (`PASSED_RULES`).
- LOLOS_SEBUTAN_TEGAS: memuat sebutan tegas tanpa kata penolak -> langsung lolos
                       (`PASSED_STRONG_ALIAS`), tanpa memanggil AI.
- TOLAK_ATURAN       : memuat kata penolak tanpa kata penyelamat konteks -> langsung ditolak
                       (`REJECTED`), tanpa memanggil AI.
- PERLU_AI           : memuat sebutan samar, campuran kata penolak + kata penyelamat,
                       atau tidak ada kata cocok di judul/deskripsi (potensi clickbait
                       pada gambar sampul) -> dikirim ke Penjaga AI Mikro.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

KEPUTUSAN_LOLOS_KANAL_RESMI = "LOLOS_KANAL_RESMI"
KEPUTUSAN_LOLOS_SEBUTAN_TEGAS = "LOLOS_SEBUTAN_TEGAS"
KEPUTUSAN_TOLAK_ATURAN = "TOLAK_ATURAN"
KEPUTUSAN_PERLU_AI = "PERLU_AI"

KATEGORI_KANAL_RESMI = {"RESMI", "OFFICIAL", "KANAL_RESMI"}


@dataclass(frozen=True)
class KamusPenyaring:
    """Kumpulan istilah aktif untuk satu tokoh tertentu (termasuk istilah umum)."""

    sebutan_tegas: tuple[str, ...]
    sebutan_samar: tuple[str, ...]
    kata_penolak: tuple[str, ...]
    kata_penyelamat: tuple[str, ...]


@dataclass(frozen=True)
class HasilSaringLapisSatu:
    """Keputusan akhir penyaring Lapis Pertama (hanya penanda status, tanpa teks sensitif)."""

    keputusan: str
    filter_status: str | None
    match_type: str | None
    alasan_ringkas: str


def bangun_kamus(daftar_istilah: list[dict[str, Any]], figure_id: str) -> KamusPenyaring:
    """Kumpulkan istilah aktif milik satu tokoh dan istilah umum (`figure_id` kosong)."""
    sebutan_tegas: list[str] = []
    sebutan_samar: list[str] = []
    kata_penolak: list[str] = []
    kata_penyelamat: list[str] = []

    for baris in daftar_istilah:
        if not baris.get("is_active", True):
            continue
        pemilik = baris.get("figure_id")
        if pemilik is not None and pemilik != figure_id:
            continue
        kata = str(baris.get("term") or "").strip()
        if not kata:
            continue
        jenis = str(baris.get("term_type") or "").strip().upper()
        if jenis == "STRONG_ALIAS":
            sebutan_tegas.append(kata)
        elif jenis == "WEAK_ALIAS":
            sebutan_samar.append(kata)
        elif jenis == "REJECT_WORD":
            kata_penolak.append(kata)
        elif jenis == "RESCUE_WORD":
            kata_penyelamat.append(kata)

    return KamusPenyaring(
        sebutan_tegas=tuple(sebutan_tegas),
        sebutan_samar=tuple(sebutan_samar),
        kata_penolak=tuple(kata_penolak),
        kata_penyelamat=tuple(kata_penyelamat),
    )


def _cocok_salah_satu(teks: str, daftar_kata: tuple[str, ...]) -> bool:
    """Cocokkan frasa secara batas-kata (word boundary) dan tidak peka huruf besar-kecil."""
    if not teks or not daftar_kata:
        return False
    for frasa in daftar_kata:
        pola = r"(?<!\w)" + re.escape(frasa) + r"(?!\w)"
        if re.search(pola, teks, flags=re.IGNORECASE):
            return True
    return False


def saring_lapis_satu(
    *,
    judul: str,
    deskripsi: str,
    kamus: KamusPenyaring,
    kategori_kanal: str | None = None,
) -> HasilSaringLapisSatu:
    """Jalankan penyaringan Lapis Pertama tanpa AI pada judul dan deskripsi video."""
    if kategori_kanal and kategori_kanal.strip().upper() in KATEGORI_KANAL_RESMI:
        return HasilSaringLapisSatu(
            keputusan=KEPUTUSAN_LOLOS_KANAL_RESMI,
            filter_status="PASSED_RULES",
            match_type="STRONG_ALIAS",
            alasan_ringkas="kanal_resmi",
        )

    gabungan = f"{judul or ''}\n{deskripsi or ''}"
    ada_tegas = _cocok_salah_satu(gabungan, kamus.sebutan_tegas)
    ada_samar = _cocok_salah_satu(gabungan, kamus.sebutan_samar)
    ada_penolak = _cocok_salah_satu(gabungan, kamus.kata_penolak)
    ada_penyelamat = _cocok_salah_satu(gabungan, kamus.kata_penyelamat)

    # 1. Sebutan tegas dan bersih dari kata penolak -> langsung lolos tanpa AI.
    if ada_tegas and not ada_penolak:
        return HasilSaringLapisSatu(
            keputusan=KEPUTUSAN_LOLOS_SEBUTAN_TEGAS,
            filter_status="PASSED_STRONG_ALIAS",
            match_type="STRONG_ALIAS",
            alasan_ringkas="sebutan_tegas",
        )

    # 2. Kena kata penolak tanpa sebutan tegas dan tanpa penyelamat konteks -> tolak langsung.
    if ada_penolak and not ada_tegas and not ada_penyelamat:
        return HasilSaringLapisSatu(
            keputusan=KEPUTUSAN_TOLAK_ATURAN,
            filter_status="REJECTED",
            match_type=None,
            alasan_ringkas="kata_penolak_tanpa_penyelamat",
        )

    # 3. Kasus abu-abu: sebutan samar, campuran penolak + penyelamat/tegas, atau potensi clickbait
    #    (judul & deskripsi tanpa sebutan apa pun) -> kirim ke Penjaga AI Mikro (+ thumbnail).
    if ada_penolak and (ada_penyelamat or ada_tegas):
        alasan = "campuran_penolak_dan_konteks"
    elif ada_samar:
        alasan = "sebutan_samar"
    else:
        alasan = "tanpa_sebutan_teks_cek_thumbnail"

    return HasilSaringLapisSatu(
        keputusan=KEPUTUSAN_PERLU_AI,
        filter_status=None,
        match_type=None,
        alasan_ringkas=alasan,
    )
