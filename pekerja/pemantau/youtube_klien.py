"""Klien YouTube Data API v3 yang ringan, netral-tokoh, dan ramah kuota.

Aturan wajib proyek yang diterapkan di modul ini:
- Tidak memakai pustaka jaringan eksternal; memakai `urllib.request` bawaan Python.
- Tidak pernah mencetak URL mentah, kunci API, maupun kata kunci pencarian ke log atau galat.
- Rem kuota harian: maksimal 85 panggilan `search.list` (dari batas 100) dan
  8.500 unit titik akses lain (dari batas 10.000).
- Menangani kuota habis secara eksplisit sebagai `HTTP 403 quotaExceeded`.
"""

from __future__ import annotations

import hashlib
import json
import re
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from typing import Any

URL_DASAR_YOUTUBE = "https://www.googleapis.com/youtube/v3"
BATAS_SEARCH_LIST_HARIAN = 85
BATAS_UNIT_LAIN_HARIAN = 8500
MAKS_HASIL_PER_HALAMAN = 50

POLA_DURASI_ISO = re.compile(r"^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$")
POLA_NON_ALFANUM = re.compile(r"[^a-z0-9]+")


class GalatYouTube(RuntimeError):
    """Galat umum pemanggilan YouTube API (pesan selalu aman, tanpa URL/kata kunci)."""


class KuotaYouTubeHabis(GalatYouTube):
    """Dilempar saat YouTube membalas HTTP 403 quotaExceeded atau rem kuota harian tercapai."""


@dataclass(frozen=True)
class DetailVideo:
    """Ringkasan metadata publik satu video dari `videos.list`."""

    youtube_video_id: str
    youtube_channel_id: str
    nama_kanal: str
    title: str
    description: str
    thumbnail_url: str | None
    published_at: str | None
    duration_seconds: int | None
    view_count: int | None
    like_count: int | None
    title_hash: str
    comment_count: int | None = None


def urai_durasi_iso(durasi: str | None) -> int | None:
    """Ubah durasi ISO 8601 YouTube (contoh: `PT12M34S`) menjadi total detik."""
    if not durasi:
        return None
    cocok = POLA_DURASI_ISO.match(durasi.strip().upper())
    if not cocok:
        return None
    jam = int(cocok.group(1) or 0)
    menit = int(cocok.group(2) or 0)
    detik = int(cocok.group(3) or 0)
    return jam * 3600 + menit * 60 + detik


def hitung_sidik_jari_judul(judul: str, durasi_detik: int | None) -> str:
    """Hitung `title_hash` (SHA-256 judul bersih + durasi) sesuai skema tabel `videos`."""
    bersih = POLA_NON_ALFANUM.sub(" ", (judul or "").lower()).strip()
    bahan = f"{bersih}|{durasi_detik if durasi_detik is not None else -1}"
    return hashlib.sha256(bahan.encode("utf-8")).hexdigest()


def _pilih_thumbnail(thumbnails: dict[str, Any] | None) -> str | None:
    """Pilih URL gambar sampul terbaik yang ringan dibaca (high -> medium -> default)."""
    if not isinstance(thumbnails, dict):
        return None
    for ukuran in ("high", "medium", "default", "standard"):
        calon = thumbnails.get(ukuran)
        if isinstance(calon, dict) and calon.get("url"):
            return str(calon["url"])
    return None


def _deteksi_quota_exceeded(isi_galat: bytes) -> bool:
    """Periksa apakah badan respons HTTP 403 dari YouTube memuat alasan `quotaExceeded`."""
    try:
        data = json.loads(isi_galat.decode("utf-8", errors="ignore"))
    except Exception:
        return False
    kesalahan = data.get("error", {})
    if isinstance(kesalahan, dict):
        for item in kesalahan.get("errors", []):
            if isinstance(item, dict) and item.get("reason") in {
                "quotaExceeded",
                "dailyLimitExceeded",
            }:
                return True
        pesan = str(kesalahan.get("message", "")).lower()
        if "quota" in pesan and "exceeded" in pesan:
            return True
    return False


def _angka_atau_none(nilai: Any) -> int | None:
    if nilai is None or nilai == "":
        return None
    try:
        return int(nilai)
    except (TypeError, ValueError):
        return None


class KlienYouTube:
    """Pembungkus tipis untuk `search.list` dan `videos.list`."""

    def __init__(self, kunci_api: str, *, batas_waktu: int = 25) -> None:
        self._kunci_api = kunci_api
        self._batas_waktu = batas_waktu

    def _panggil_json(self, titik_akses: str, parameter: dict[str, str]) -> dict[str, Any]:
        salinan = dict(parameter)
        salinan["key"] = self._kunci_api
        url = f"{URL_DASAR_YOUTUBE}/{titik_akses}?{urllib.parse.urlencode(salinan)}"
        permintaan = urllib.request.Request(
            url,
            headers={"Accept": "application/json"},
            method="GET",
        )
        try:
            with urllib.request.urlopen(permintaan, timeout=self._batas_waktu) as respons:
                return json.loads(respons.read().decode("utf-8"))
        except urllib.error.HTTPError as galat:
            badan = galat.read() if hasattr(galat, "read") else b""
            if galat.code == 403 and _deteksi_quota_exceeded(badan):
                raise KuotaYouTubeHabis("HTTP 403 quotaExceeded") from None
            raise GalatYouTube(f"YouTube {titik_akses} gagal (HTTP {galat.code})") from None
        except (urllib.error.URLError, TimeoutError, OSError):
            raise GalatYouTube(f"YouTube {titik_akses} gagal jaringan") from None

    def cari_video(
        self,
        kueri: str,
        *,
        published_after: str | None = None,
        urutan: str = "date",
        batas: int = MAKS_HASIL_PER_HALAMAN,
    ) -> list[str]:
        """Panggil `search.list` 1 halaman saja (maksimal 50 ID video, wilayah & bahasa ID)."""
        maks = max(1, min(int(batas), MAKS_HASIL_PER_HALAMAN))
        parameter: dict[str, str] = {
            "part": "id",
            "type": "video",
            "regionCode": "ID",
            "relevanceLanguage": "id",
            "order": urutan,
            "maxResults": str(maks),
            "q": kueri,
        }
        if published_after:
            parameter["publishedAfter"] = published_after

        data = self._panggil_json("search", parameter)
        hasil: list[str] = []
        terlihat: set[str] = set()
        for item in data.get("items", []):
            id_obj = item.get("id") if isinstance(item, dict) else None
            video_id = id_obj.get("videoId") if isinstance(id_obj, dict) else None
            if isinstance(video_id, str) and video_id and video_id not in terlihat:
                terlihat.add(video_id)
                hasil.append(video_id)
        return hasil

    def ambil_detail_video(self, daftar_id: list[str]) -> tuple[list[DetailVideo], int]:
        """Ambil detail rombongan lewat `videos.list` (50 ID per panggilan = 1 unit/panggilan)."""
        detail: list[DetailVideo] = []
        jumlah_panggilan = 0
        for awal in range(0, len(daftar_id), MAKS_HASIL_PER_HALAMAN):
            potongan = daftar_id[awal : awal + MAKS_HASIL_PER_HALAMAN]
            if not potongan:
                continue
            jumlah_panggilan += 1
            data = self._panggil_json(
                "videos",
                {
                    "part": "snippet,contentDetails,statistics",
                    "id": ",".join(potongan),
                    "maxResults": str(len(potongan)),
                },
            )
            for item in data.get("items", []):
                if not isinstance(item, dict):
                    continue
                vid = str(item.get("id") or "").strip()
                if not vid:
                    continue
                snippet = item.get("snippet") or {}
                konten = item.get("contentDetails") or {}
                statistik = item.get("statistics") or {}
                judul = str(snippet.get("title") or "").strip()
                deskripsi = str(snippet.get("description") or "")
                durasi = urai_durasi_iso(konten.get("duration"))
                detail.append(
                    DetailVideo(
                        youtube_video_id=vid,
                        youtube_channel_id=str(snippet.get("channelId") or "").strip(),
                        nama_kanal=str(snippet.get("channelTitle") or "").strip(),
                        title=judul,
                        description=deskripsi,
                        thumbnail_url=_pilih_thumbnail(snippet.get("thumbnails")),
                        published_at=snippet.get("publishedAt"),
                        duration_seconds=durasi,
                        view_count=_angka_atau_none(statistik.get("viewCount")),
                        like_count=_angka_atau_none(statistik.get("likeCount")),
                        comment_count=_angka_atau_none(statistik.get("commentCount")),
                        title_hash=hitung_sidik_jari_judul(judul, durasi),
                    )
                )
        return detail, jumlah_panggilan
