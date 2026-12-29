"""Logika umum untuk skrip pengisian konfigurasi (netral-tokoh, aman di GitHub Publik).

Modul ini hanya TAHU BENTUK data (tokoh, kueri, istilah penyaring, kanal), bukan isinya.
Isi sungguhan hanya ada di folder `lokal/` yang diblokir .gitignore.
"""

from __future__ import annotations

from typing import Any

JENIS_ISTILAH = {
    "STRONG_ALIAS",
    "WEAK_ALIAS",
    "REJECT_WORD",
    "RESCUE_WORD",
    "API_NEGATIVE",
}


class KonfigurasiTidakValid(ValueError):
    """Dilempar bila format konfigurasi salah. Pesan hanya memuat posisi, bukan isi data."""


def _wajib_teks(nilai: Any, posisi: str) -> str:
    if not isinstance(nilai, str) or not nilai.strip():
        raise KonfigurasiTidakValid(f"{posisi}: wajib berupa teks tidak kosong")
    return nilai.strip()


def validasi(konfigurasi: dict[str, Any]) -> None:
    """Periksa format. Tidak mengubah apa pun."""
    tokoh = konfigurasi.get("tokoh", [])
    if not isinstance(tokoh, list):
        raise KonfigurasiTidakValid("tokoh: wajib berupa daftar")
    slug_terlihat: set[str] = set()
    for i, t in enumerate(tokoh):
        slug = _wajib_teks(t.get("slug"), f"tokoh[{i}].slug")
        _wajib_teks(t.get("nama"), f"tokoh[{i}].nama")
        if slug in slug_terlihat:
            raise KonfigurasiTidakValid(f"tokoh[{i}].slug: ganda")
        slug_terlihat.add(slug)
        for j, k in enumerate(t.get("kueri", [])):
            _wajib_teks(k.get("nama"), f"tokoh[{i}].kueri[{j}].nama")
            _wajib_teks(k.get("teks"), f"tokoh[{i}].kueri[{j}].teks")
            per_hari = k.get("per_hari", 4)
            if not isinstance(per_hari, int) or not 1 <= per_hari <= 24:
                raise KonfigurasiTidakValid(f"tokoh[{i}].kueri[{j}].per_hari: harus 1 sampai 24")
        for j, s in enumerate(t.get("istilah", [])):
            _wajib_teks(s.get("kata"), f"tokoh[{i}].istilah[{j}].kata")
            if s.get("jenis") not in JENIS_ISTILAH:
                raise KonfigurasiTidakValid(f"tokoh[{i}].istilah[{j}].jenis: tidak dikenal")
    for j, s in enumerate(konfigurasi.get("istilah_umum", [])):
        _wajib_teks(s.get("kata"), f"istilah_umum[{j}].kata")
        if s.get("jenis") not in JENIS_ISTILAH:
            raise KonfigurasiTidakValid(f"istilah_umum[{j}].jenis: tidak dikenal")
    for j, k in enumerate(konfigurasi.get("kanal", [])):
        _wajib_teks(k.get("id_kanal"), f"kanal[{j}].id_kanal")
        _wajib_teks(k.get("nama"), f"kanal[{j}].nama")


def baris_tokoh(konfigurasi: dict[str, Any]) -> list[dict[str, Any]]:
    return [
        {
            "slug": t["slug"].strip(),
            "display_name": t["nama"].strip(),
            "is_active": bool(t.get("aktif", False)),
        }
        for t in konfigurasi.get("tokoh", [])
    ]


def baris_kueri(konfigurasi: dict[str, Any], id_tokoh: dict[str, str]) -> list[dict[str, Any]]:
    hasil = []
    for t in konfigurasi.get("tokoh", []):
        for k in t.get("kueri", []):
            hasil.append(
                {
                    "figure_id": id_tokoh[t["slug"].strip()],
                    "name": k["nama"].strip(),
                    "query_text": k["teks"].strip(),
                    "runs_per_day": k.get("per_hari", 4),
                    "is_active": bool(k.get("aktif", True)),
                }
            )
    return hasil


def baris_istilah(konfigurasi: dict[str, Any], id_tokoh: dict[str, str]) -> list[dict[str, Any]]:
    hasil = []
    for t in konfigurasi.get("tokoh", []):
        for s in t.get("istilah", []):
            hasil.append(
                {
                    "figure_id": id_tokoh[t["slug"].strip()],
                    "term": s["kata"].strip(),
                    "term_type": s["jenis"],
                }
            )
    for s in konfigurasi.get("istilah_umum", []):
        hasil.append({"figure_id": None, "term": s["kata"].strip(), "term_type": s["jenis"]})
    return hasil


def baris_kanal(konfigurasi: dict[str, Any]) -> list[dict[str, Any]]:
    return [
        {
            "youtube_channel_id": k["id_kanal"].strip(),
            "name": k["nama"].strip(),
            "category": (k.get("kategori") or None),
            "is_watched": bool(k.get("dipantau", True)),
        }
        for k in konfigurasi.get("kanal", [])
    ]


def ringkas_angka(konfigurasi: dict[str, Any]) -> dict[str, int]:
    """Jumlah baris saja (aman dicetak ke layar)."""
    pura = {t["slug"].strip(): "x" for t in konfigurasi.get("tokoh", [])}
    return {
        "tokoh": len(baris_tokoh(konfigurasi)),
        "kueri": len(baris_kueri(konfigurasi, pura)),
        "istilah": len(baris_istilah(konfigurasi, pura)),
        "kanal": len(baris_kanal(konfigurasi)),
    }
