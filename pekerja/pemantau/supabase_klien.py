"""Klien REST Supabase untuk pekerja pemantauan (100% netral-tokoh, tanpa dependensi tambahan).

Prinsip wajib:
- Memakai peran pekerja (`service_role`) hanya di sisi server/GitHub Actions.
- Asas tambah-saja: tidak pernah menghapus tabel/kolom atau menyentuh `human_reviews`.
- Pesan galat hanya memuat kode HTTP, tidak pernah memuat URL mentah atau kunci rahasia.
"""

from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from typing import Any


class GalatSupabase(RuntimeError):
    """Galat komunikasi REST Supabase (pesan aman, tanpa URL/kunci/data sensitif)."""


class KlienSupabase:
    """Pembungkus ringan untuk PostgREST Supabase milik pekerja otomatis."""

    def __init__(self, url_dasar: str, kunci_pekerja: str, *, batas_waktu: int = 25) -> None:
        self._url_dasar = url_dasar.rstrip("/")
        self._kunci_pekerja = kunci_pekerja
        self._batas_waktu = batas_waktu

    def _minta(
        self,
        jalur: str,
        *,
        metode: str = "GET",
        isi: Any = None,
        prefer: str | None = None,
    ) -> Any:
        header = {
            "apikey": self._kunci_pekerja,
            "Authorization": f"Bearer {self._kunci_pekerja}",
            "Accept": "application/json",
        }
        data_bytes = None
        if isi is not None:
            header["Content-Type"] = "application/json"
            data_bytes = json.dumps(isi).encode("utf-8")
        if prefer:
            header["Prefer"] = prefer

        url = f"{self._url_dasar}/rest/v1/{jalur.lstrip('/')}"
        permintaan = urllib.request.Request(url, data=data_bytes, headers=header, method=metode)
        try:
            with urllib.request.urlopen(permintaan, timeout=self._batas_waktu) as respons:
                teks = respons.read().decode("utf-8").strip()
                return json.loads(teks) if teks else []
        except urllib.error.HTTPError as galat:
            raise GalatSupabase(f"Supabase gagal (HTTP {galat.code})") from None
        except (urllib.error.URLError, TimeoutError, OSError):
            raise GalatSupabase("Supabase gagal jaringan") from None

    # --- 1. Konfigurasi aktif ---

    def ambil_tokoh_aktif(self) -> list[dict[str, Any]]:
        return self._minta("figures?is_active=eq.true&select=id,slug,display_name")

    def ambil_kueri_aktif(self) -> list[dict[str, Any]]:
        return self._minta(
            "search_queries?is_active=eq.true&select=id,figure_id,name,query_text,runs_per_day"
        )

    def ambil_istilah_aktif(self) -> list[dict[str, Any]]:
        return self._minta("filter_terms?is_active=eq.true&select=figure_id,term,term_type")

    def ambil_kanal_pantauan(self) -> list[dict[str, Any]]:
        return self._minta("channels?is_watched=eq.true&select=id,youtube_channel_id,name,category")

    # --- 2. Riwayat tarikan (collector_runs) & kuota harian (quota_usage) ---

    def ambil_tarikan_terakhir(self) -> dict[str, Any] | None:
        hasil = self._minta(
            "collector_runs?status=in.(SUCCESS,PARTIAL)&finished_at=not.is.null"
            "&order=finished_at.desc&limit=1&select=id,started_at,finished_at,status"
        )
        return hasil[0] if hasil else None

    def mulai_tarikan(self) -> str:
        hasil = self._minta(
            "collector_runs?select=id",
            metode="POST",
            isi={"status": "RUNNING"},
            prefer="return=representation",
        )
        return str(hasil[0]["id"])

    def selesai_tarikan(
        self,
        run_id: str,
        *,
        status: str,
        search_calls: int,
        new_videos: int,
        failed_jobs: int,
    ) -> None:
        self._minta(
            f"collector_runs?id=eq.{urllib.parse.quote(run_id, safe='')}",
            metode="PATCH",
            isi={
                "finished_at": datetime.now(timezone.utc).isoformat(),
                "status": status,
                "search_calls": search_calls,
                "new_videos": new_videos,
                "failed_jobs": failed_jobs,
            },
            prefer="return=minimal",
        )

    def ambil_kuota_harian(self, tanggal_iso: str) -> dict[str, int]:
        hasil = self._minta(
            f"quota_usage?usage_date=eq.{urllib.parse.quote(tanggal_iso, safe='')}"
            "&select=bucket,used"
        )
        kuota = {"SEARCH_LIST": 0, "OTHER_UNITS": 0}
        for baris in hasil:
            ember = baris.get("bucket")
            if ember in kuota:
                kuota[ember] = int(baris.get("used") or 0)
        return kuota

    def simpan_kuota_harian(self, tanggal_iso: str, bucket: str, total_terpakai: int) -> None:
        self._minta(
            "quota_usage?on_conflict=usage_date,bucket",
            metode="POST",
            isi={
                "usage_date": tanggal_iso,
                "bucket": bucket,
                "used": int(total_terpakai),
            },
            prefer="resolution=merge-duplicates,return=minimal",
        )

    # --- 3. Deduplikasi & penyimpanan video ---

    def cek_video_sudah_ada(self, daftar_id_youtube: list[str]) -> set[str]:
        """Kembalikan himpunan `youtube_video_id` yang sudah tercatat di tabel `videos`."""
        sudah_ada: set[str] = set()
        for awal in range(0, len(daftar_id_youtube), 50):
            potongan = daftar_id_youtube[awal : awal + 50]
            if not potongan:
                continue
            aman = ",".join(urllib.parse.quote(vid, safe="") for vid in potongan)
            hasil = self._minta(f"videos?youtube_video_id=in.({aman})&select=youtube_video_id")
            for baris in hasil:
                vid = baris.get("youtube_video_id")
                if isinstance(vid, str):
                    sudah_ada.add(vid)
        return sudah_ada

    def simpan_video(self, baris_video: dict[str, Any]) -> str:
        """Simpan satu video (idempoten terhadap `youtube_video_id`) dan kembalikan UUID-nya."""
        hasil = self._minta(
            "videos?on_conflict=youtube_video_id&select=id",
            metode="POST",
            isi=baris_video,
            prefer="resolution=merge-duplicates,return=representation",
        )
        return str(hasil[0]["id"])

    def simpan_tautan_tokoh(self, video_id: str, figure_id: str, match_type: str) -> None:
        self._minta(
            "video_figures?on_conflict=video_id,figure_id",
            metode="POST",
            isi={
                "video_id": video_id,
                "figure_id": figure_id,
                "match_type": match_type,
            },
            prefer="resolution=ignore-duplicates,return=minimal",
        )

    def simpan_analisis_video(
        self,
        *,
        video_id: str,
        analyzer: str,
        indication: str,
        evidence_quote: str,
        confidence: float,
        raw_result: dict[str, Any],
        sentiment: str | None = None,
        risk_score: int | None = None,
    ) -> None:
        """Tambah-saja hasil mesin ke `video_analyses` (terpisah total dari `human_reviews`)."""
        isi: dict[str, Any] = {
            "video_id": video_id,
            "analyzer": analyzer,
            "indication": indication,
            "evidence_quote": evidence_quote,
            "confidence": confidence,
            "raw_result": raw_result,
        }
        if sentiment is not None:
            isi["sentiment"] = sentiment
        if risk_score is not None:
            isi["risk_score"] = risk_score
        self._minta(
            "video_analyses",
            metode="POST",
            isi=isi,
            prefer="return=minimal",
        )

    # --- 4. Antrean tunda (processing_queue) saat AI gangguan ---

    def titip_antrean(
        self,
        *,
        job_type: str,
        payload: dict[str, Any],
        last_error: str,
        video_id: str | None = None,
    ) -> None:
        self._minta(
            "processing_queue",
            metode="POST",
            isi={
                "job_type": job_type,
                "video_id": video_id,
                "payload": payload,
                "status": "PENDING",
                "last_error": last_error[:120],
            },
            prefer="return=minimal",
        )

    def ambil_antrean_siap(self, job_type: str, *, batas: int = 25) -> list[dict[str, Any]]:
        sekarang = urllib.parse.quote(datetime.now(timezone.utc).isoformat(), safe="")
        jenis = urllib.parse.quote(job_type, safe="")
        return self._minta(
            f"processing_queue?job_type=eq.{jenis}&status=in.(PENDING,FAILED)"
            f"&run_after=lte.{sekarang}&order=created_at.asc&limit={int(batas)}"
            "&select=id,payload,attempts,max_attempts"
        )

    def perbarui_antrean(
        self,
        job_id: str,
        *,
        status: str,
        attempts: int,
        last_error: str | None = None,
    ) -> None:
        isi: dict[str, Any] = {
            "status": status,
            "attempts": attempts,
        }
        if last_error is not None:
            isi["last_error"] = last_error[:120]
        self._minta(
            f"processing_queue?id=eq.{urllib.parse.quote(job_id, safe='')}",
            metode="PATCH",
            isi=isi,
            prefer="return=minimal",
        )
