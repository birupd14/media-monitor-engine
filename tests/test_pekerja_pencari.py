"""Uji otomatis modul pekerja pencari YouTube dan penyaring dua lapis.

Seluruh data uji 100% FIKTIF (tokoh fiktif: Raka Pratama / RP; kota fiktif: Meranti)
untuk menjaga repositori GitHub Publik tetap netral-tokoh.
"""

from __future__ import annotations

import json
import urllib.error
from datetime import datetime, timezone
from io import BytesIO
from typing import Any

import pytest
from pemantau.konfig import muat_konfig
from pemantau.pekerja_pencari import hitung_published_after, jalankan_siklus
from pemantau.penjaga_ai import AIGangguanError, HasilPenjagaAI, PenjagaAIMikro
from pemantau.penyaring import (
    KEPUTUSAN_LOLOS_KANAL_RESMI,
    KEPUTUSAN_LOLOS_SEBUTAN_TEGAS,
    KEPUTUSAN_PERLU_AI,
    KEPUTUSAN_TOLAK_ATURAN,
    bangun_kamus,
    saring_lapis_satu,
)
from pemantau.youtube_klien import (
    BATAS_SEARCH_LIST_HARIAN,
    DetailVideo,
    KlienYouTube,
    KuotaYouTubeHabis,
    hitung_sidik_jari_judul,
    urai_durasi_iso,
)

ISTILAH_FIKTIF = [
    {"figure_id": "fig-1", "term": "Raka Pratama", "term_type": "STRONG_ALIAS", "is_active": True},
    {"figure_id": "fig-1", "term": "Pak Raka", "term_type": "STRONG_ALIAS", "is_active": True},
    {"figure_id": "fig-1", "term": "RP", "term_type": "WEAK_ALIAS", "is_active": True},
    {"figure_id": "fig-1", "term": "meranti", "term_type": "REJECT_WORD", "is_active": True},
    {"figure_id": "fig-1", "term": "bakso rp", "term_type": "REJECT_WORD", "is_active": True},
    {"figure_id": "fig-1", "term": "parlemen", "term_type": "RESCUE_WORD", "is_active": True},
    {"figure_id": "fig-1", "term": "pidato", "term_type": "RESCUE_WORD", "is_active": True},
]


def test_konfig_membaca_kunci_ai_opsional_tanpa_bocor():
    k = muat_konfig(
        {
            "SUPABASE_URL": "https://uji.contoh",
            "SUPABASE_SERVICE_ROLE_KEY": "kunci-supa",
            "YOUTUBE_API_KEY": "kunci-yt",
            "GEMINI_API_KEY": "kunci-gem",
            "GROQ_API_KEY": "kunci-grq",
        }
    )
    assert k.kunci_gemini == "kunci-gem"
    assert k.kunci_groq == "kunci-grq"
    assert "kunci-gem" not in repr(k)
    assert "kunci-grq" not in repr(k)


def test_lapis_satu_sebutan_tegas_langsung_lolos():
    kamus = bangun_kamus(ISTILAH_FIKTIF, "fig-1")
    hasil = saring_lapis_satu(
        judul="Pidato Raka Pratama di Forum Nasional",
        deskripsi="Pembahasan ekonomi nasional",
        kamus=kamus,
    )
    assert hasil.keputusan == KEPUTUSAN_LOLOS_SEBUTAN_TEGAS
    assert hasil.filter_status == "PASSED_STRONG_ALIAS"


def test_lapis_satu_kanal_resmi_langsung_lolos():
    kamus = bangun_kamus(ISTILAH_FIKTIF, "fig-1")
    hasil = saring_lapis_satu(
        judul="Rekaman Siaran Langsung",
        deskripsi="",
        kamus=kamus,
        kategori_kanal="RESMI",
    )
    assert hasil.keputusan == KEPUTUSAN_LOLOS_KANAL_RESMI
    assert hasil.filter_status == "PASSED_RULES"


def test_lapis_satu_kata_penolak_tanpa_penyelamat_ditolak():
    kamus = bangun_kamus(ISTILAH_FIKTIF, "fig-1")
    hasil = saring_lapis_satu(
        judul="Review Bakso RP Enak di Kota Meranti",
        deskripsi="Kuliner malam terbaik",
        kamus=kamus,
    )
    assert hasil.keputusan == KEPUTUSAN_TOLAK_ATURAN
    assert hasil.filter_status == "REJECTED"


def test_lapis_satu_campuran_penolak_dan_penyelamat_dikirim_ke_ai():
    kamus = bangun_kamus(ISTILAH_FIKTIF, "fig-1")
    hasil = saring_lapis_satu(
        judul="RP Tiba di Meranti Hadiri Sidang Parlemen Daerah",
        deskripsi="Agenda resmi kunjungan kerja",
        kamus=kamus,
    )
    assert hasil.keputusan == KEPUTUSAN_PERLU_AI
    assert hasil.alasan_ringkas == "campuran_penolak_dan_konteks"


def test_lapis_satu_tanpa_sebutan_teks_clickbait_dikirim_ke_ai():
    kamus = bangun_kamus(ISTILAH_FIKTIF, "fig-1")
    hasil = saring_lapis_satu(
        judul="GEGER! Pernyataan Mengejutkan Malam Ini",
        deskripsi="Simak selengkapnya di dalam video",
        kamus=kamus,
    )
    assert hasil.keputusan == KEPUTUSAN_PERLU_AI
    assert hasil.alasan_ringkas == "tanpa_sebutan_teks_cek_thumbnail"


def test_urai_durasi_dan_sidik_jari_judul():
    assert urai_durasi_iso("PT1H2M3S") == 3723
    assert urai_durasi_iso("PT45S") == 45
    assert urai_durasi_iso("tidak-sah") is None
    h1 = hitung_sidik_jari_judul("Judul Berita!!", 120)
    h2 = hitung_sidik_jari_judul("judul berita", 120)
    assert h1 == h2


def test_youtube_http_403_quota_exceeded_tertangkap_aman(monkeypatch):
    badan = json.dumps(
        {
            "error": {
                "code": 403,
                "message": "The request cannot be completed because you have exceeded your quota.",
                "errors": [{"reason": "quotaExceeded"}],
            }
        }
    ).encode("utf-8")

    def _palsu_urlopen(*_args, **_kwargs):
        raise urllib.error.HTTPError(
            url="https://www.googleapis.com/youtube/v3/search?q=rahasia&key=SECRET",
            code=403,
            msg="Forbidden",
            hdrs={},
            fp=BytesIO(badan),
        )

    monkeypatch.setattr("urllib.request.urlopen", _palsu_urlopen)
    klien = KlienYouTube("SECRET")
    with pytest.raises(KuotaYouTubeHabis) as galat:
        klien.cari_video("rahasia")
    assert "quotaExceeded" in str(galat.value)
    assert "SECRET" not in str(galat.value)
    assert "rahasia" not in str(galat.value)


def test_penjaga_ai_cadangan_groq_saat_gemini_gagal(monkeypatch):
    penjaga = PenjagaAIMikro(kunci_gemini="k-gem", kunci_groq="k-grq")

    def _gagal_gemini(*_args, **_kwargs):
        raise AIGangguanError("gemini_http_429")

    def _sukses_groq(*_args, **_kwargs):
        return {
            "relevan": True,
            "indikasi": "AMAN",
            "keyakinan": 0.91,
            "alasan_singkat": "Membahas pidato tokoh fiktif.",
        }

    monkeypatch.setattr(penjaga, "_panggil_gemini", _gagal_gemini)
    monkeypatch.setattr(penjaga, "_panggil_groq", _sukses_groq)
    monkeypatch.setattr("pemantau.penjaga_ai._unduh_thumbnail", lambda *_a, **_k: None)

    hasil = penjaga.nilai_video(
        nama_tokoh="Raka Pratama",
        judul="RP Bicara di Forum",
        deskripsi="Diskusi publik",
        nama_kanal="Berita Nusantara",
        thumbnail_url="https://img.contoh/thumb.jpg",
    )
    assert hasil.relevan is True
    assert hasil.analyzer.startswith("groq:")
    assert hasil.memakai_thumbnail is False


def test_hitung_published_after_mundur_15_menit_dan_batas_24_jam():
    sekarang = datetime(2027, 1, 1, 12, 10, 0, tzinfo=timezone.utc)
    # Tanpa riwayat -> mundur tepat 24 jam
    assert hitung_published_after(None, sekarang=sekarang) == "2026-12-31T12:10:00Z"
    # Riwayat 6 jam lalu -> mundur 15 menit dari waktu selesai lalu
    assert (
        hitung_published_after(
            {"finished_at": "2027-01-01T06:10:00+00:00"},
            sekarang=sekarang,
        )
        == "2027-01-01T05:55:00Z"
    )
    # Riwayat 5 hari lalu -> dibatasi pengaman maksimal 24 jam
    assert (
        hitung_published_after(
            {"finished_at": "2026-12-27T06:10:00+00:00"},
            sekarang=sekarang,
        )
        == "2026-12-31T12:10:00Z"
    )


class _SupabasePalsu:
    """Tiruan ringan KlienSupabase di memori untuk uji siklus penuh tanpa jaringan."""

    def __init__(self, *, sudah_ada: set[str] | None = None, kuota_search: int = 0) -> None:
        self.sudah_ada = set(sudah_ada or set())
        self.kuota = {"SEARCH_LIST": kuota_search, "OTHER_UNITS": 0}
        self.videos: list[dict[str, Any]] = []
        self.tautan: list[tuple[str, str, str]] = []
        self.analisis: list[dict[str, Any]] = []
        self.antrean: list[dict[str, Any]] = []
        self.run_selesai: dict[str, Any] | None = None

    def ambil_tokoh_aktif(self) -> list[dict[str, Any]]:
        return [{"id": "fig-1", "slug": "raka", "display_name": "Raka Pratama"}]

    def ambil_kueri_aktif(self) -> list[dict[str, Any]]:
        return [
            {
                "id": "q-1",
                "figure_id": "fig-1",
                "name": "Kueri Inti Fiktif",
                "query_text": '"Raka Pratama"|(RP parlemen)',
                "runs_per_day": 4,
            }
        ]

    def ambil_istilah_aktif(self) -> list[dict[str, Any]]:
        return ISTILAH_FIKTIF

    def ambil_kanal_pantauan(self) -> list[dict[str, Any]]:
        return []

    def ambil_tarikan_terakhir(self) -> dict[str, Any] | None:
        return {"finished_at": "2027-01-01T06:10:00+00:00"}

    def mulai_tarikan(self) -> str:
        return "run-1"

    def selesai_tarikan(self, run_id: str, **kwargs: Any) -> None:
        self.run_selesai = {"run_id": run_id, **kwargs}

    def ambil_kuota_harian(self, _tanggal: str) -> dict[str, int]:
        return dict(self.kuota)

    def simpan_kuota_harian(self, _tanggal: str, bucket: str, total: int) -> None:
        self.kuota[bucket] = total

    def cek_video_sudah_ada(self, daftar_id: list[str]) -> set[str]:
        return {vid for vid in daftar_id if vid in self.sudah_ada}

    def simpan_video(self, baris: dict[str, Any]) -> str:
        self.videos.append(baris)
        self.sudah_ada.add(baris["youtube_video_id"])
        return f"uuid-{len(self.videos)}"

    def simpan_tautan_tokoh(self, video_id: str, figure_id: str, match_type: str) -> None:
        self.tautan.append((video_id, figure_id, match_type))

    def simpan_analisis_video(self, **kwargs: Any) -> None:
        self.analisis.append(kwargs)

    def titip_antrean(self, **kwargs: Any) -> None:
        self.antrean.append(kwargs)

    def ambil_antrean_siap(self, _job_type: str, *, batas: int = 25) -> list[dict[str, Any]]:
        return []

    def perbarui_antrean(self, _job_id: str, **_kwargs: Any) -> None:
        return None


class _YouTubePalsu:
    def __init__(self, detail_map: dict[str, DetailVideo]) -> None:
        self.detail_map = detail_map
        self.panggilan_cari: list[tuple[str, str | None]] = []
        self.id_diminta_detail: list[str] = []

    def cari_video(
        self,
        _kueri: str,
        *,
        published_after: str | None = None,
        urutan: str = "date",
        batas: int = 50,
    ) -> list[str]:
        self.panggilan_cari.append((urutan, published_after))
        if urutan == "relevance":
            return ["vid-lama-viral"]
        return ["vid-sudah-ada", "vid-tegas", "vid-tolak", "vid-clickbait", "vid-ai-gagal"]

    def ambil_detail_video(self, daftar_id: list[str]) -> tuple[list[DetailVideo], int]:
        self.id_diminta_detail.extend(daftar_id)
        return [self.detail_map[vid] for vid in daftar_id if vid in self.detail_map], 1


class _PenjagaAIPalsu:
    def nilai_video(self, *, judul: str, **_kwargs: Any) -> HasilPenjagaAI:
        if "Gangguan" in judul:
            raise AIGangguanError("gemini_http_503")
        return HasilPenjagaAI(
            relevan=True,
            indication="AMAN",
            confidence=0.88,
            evidence_quote="Terlihat pada gambar sampul.",
            analyzer="gemini:test",
            memakai_thumbnail=True,
        )


def _buat_detail(vid: str, judul: str, deskripsi: str = "") -> DetailVideo:
    return DetailVideo(
        youtube_video_id=vid,
        youtube_channel_id="UC-fiktif",
        nama_kanal="Kanal Fiktif",
        title=judul,
        description=deskripsi,
        thumbnail_url="https://img.contoh/sampul.jpg",
        published_at="2027-01-01T10:00:00Z",
        duration_seconds=180,
        view_count=500,
        like_count=20,
        title_hash=hitung_sidik_jari_judul(judul, 180),
    )


def test_siklus_penuh_deduplikasi_dua_lapis_radar_viral_dan_antrean():
    detail_map = {
        "vid-tegas": _buat_detail("vid-tegas", "Raka Pratama Sampaikan Gagasan Baru"),
        "vid-tolak": _buat_detail("vid-tolak", "Kuliner Bakso RP Paling Ramai di Meranti"),
        "vid-clickbait": _buat_detail("vid-clickbait", "GEGER! Pengumuman Mengejutkan"),
        "vid-ai-gagal": _buat_detail("vid-ai-gagal", "RP Hadiri Forum Gangguan"),
        "vid-lama-viral": _buat_detail("vid-lama-viral", "Arsip Pidato Raka Pratama Kembali Viral"),
    }
    supa = _SupabasePalsu(sudah_ada={"vid-sudah-ada"})
    yt = _YouTubePalsu(detail_map)
    ai = _PenjagaAIPalsu()

    ringkasan = jalankan_siklus(
        supabase=supa,
        youtube=yt,
        penjaga_ai=ai,
        sertakan_radar_viral=True,
        sekarang=datetime(2027, 1, 1, 11, 10, 0, tzinfo=timezone.utc),
    )

    # 1 panggilan date + 1 panggilan relevance (radar viral dibatasi 365 hari terakhir)
    assert ringkasan["panggilan_search"] == 2
    assert yt.panggilan_cari[0][0] == "date"
    assert yt.panggilan_cari[0][1] is not None
    assert yt.panggilan_cari[1] == ("relevance", "2026-01-01T11:10:00Z")

    # Video yang sudah ada di Supabase tidak dikirim ke videos.list
    assert "vid-sudah-ada" not in yt.id_diminta_detail

    # 3 lolos (vid-tegas, vid-clickbait lewat AI+thumbnail, vid-lama-viral), 1 ditolak, 1 antrean
    assert ringkasan["video_lolos"] == 3
    assert ringkasan["video_ditolak"] == 1
    assert ringkasan["video_antrean"] == 1
    assert len(supa.antrean) == 1
    assert supa.run_selesai is not None
    assert supa.run_selesai["status"] == "PARTIAL"
    # Video lolos Lapis 1 & Lapis 2 ikut diberi analisis sentimen/risiko
    assert len(supa.analisis) == 3
    assert all("sentiment" in a and "risk_score" in a for a in supa.analisis)

    # Pastikan video ditolak disimpan ringkas (deskripsi kosong untuk hemat ruang)
    baris_tolak = [v for v in supa.videos if v["youtube_video_id"] == "vid-tolak"][0]
    assert baris_tolak["filter_status"] == "REJECTED"
    assert baris_tolak["description"] is None


def test_rem_kuota_harian_menghentikan_search_list():
    supa = _SupabasePalsu(kuota_search=BATAS_SEARCH_LIST_HARIAN)
    yt = _YouTubePalsu({})
    ai = _PenjagaAIPalsu()

    ringkasan = jalankan_siklus(
        supabase=supa,
        youtube=yt,
        penjaga_ai=ai,
        sertakan_radar_viral=False,
    )
    assert ringkasan["panggilan_search"] == 0
    assert yt.panggilan_cari == []
    assert supa.run_selesai is not None
    assert supa.run_selesai["status"] == "PARTIAL"


def test_baris_video_menyimpan_nama_kanal_dan_komentar():
    from pemantau.pekerja_pencari import _bangun_baris_video

    detail = _buat_detail("vid-kanal", "Judul Fiktif")
    detail = detail.__class__(**{**detail.__dict__, "comment_count": 42})
    baris = _bangun_baris_video(detail, filter_status="PASSED_RULES", channel_uuid=None)
    assert baris["channel_title"] == "Kanal Fiktif"
    assert baris["comment_count"] == 42

    detail_kosong = _buat_detail("vid-kosong", "Judul Fiktif Dua")
    detail_kosong = detail_kosong.__class__(**{**detail_kosong.__dict__, "nama_kanal": "  "})
    baris_kosong = _bangun_baris_video(
        detail_kosong, filter_status="PASSED_RULES", channel_uuid=None
    )
    assert baris_kosong["channel_title"] is None


def test_video_lebih_tua_dari_satu_tahun_dilewati_dan_normalisasi_sentimen():
    from pemantau.pekerja_pencari import _terlalu_lama
    from pemantau.penjaga_ai import _normalisasi_hasil

    sekarang = datetime(2027, 1, 2, 10, 0, 0, tzinfo=timezone.utc)
    assert _terlalu_lama("2017-05-01T00:00:00Z", sekarang=sekarang) is True
    assert _terlalu_lama("2026-06-01T00:00:00Z", sekarang=sekarang) is False

    hasil = _normalisasi_hasil(
        {
            "relevan": True,
            "indikasi": "INDIKASI_AWAL",
            "sentimen": "NEGATIF",
            "skor_risiko": 92,
            "keyakinan": 0.9,
            "alasan_singkat": "Judul sensasional dengan tuduhan.",
        },
        analyzer="gemini:test",
        memakai_thumbnail=True,
    )
    assert hasil.sentiment == "NEGATIF"
    assert hasil.risk_score == 92
    assert hasil.indication == "INDIKASI_AWAL"
