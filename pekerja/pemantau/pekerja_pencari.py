"""Pekerja pencari otomatis YouTube dan penyaring dua lapis (100% netral-tokoh).

Alur 5 langkah:
1. Sapa Supabase: ambil tokoh aktif, kueri aktif, kamus istilah, kanal, kuota, dan waktu terakhir.
2. Proses antrean `processing_queue` yang sempat tertunda saat AI gangguan (jika ada).
3. Panggil `search.list` YouTube:
   - Jalur Video Baru (`order=date`): mundur 15 menit dari tarikan terakhir (pengaman jalan
     pertama maksimal 24 jam ke belakang), maksimal 1 halaman (50 hasil/kueri).
   - Jalur Radar Video Lama/Viral (`order=relevance`, tanpa batas umur 7 hari): dijalankan
     1x sehari (bisa dipicu flag `--mode-viral`) untuk menangkap video lama yang tiba-tiba viral.
4. Buang video kembar lewat Supabase -> panggil `videos.list` rombongan -> saring dua lapis
   (aturan kata Supabase + Penjaga AI Mikro dengan teks & thumbnail).
5. Simpan video lolos, jejak ringkas video ditolak, catatan kuota, dan `collector_runs`,
   lalu cetak HANYA angka ringkasan ke layar.
"""

from __future__ import annotations

import argparse
from dataclasses import asdict
from datetime import datetime, timedelta, timezone
from typing import Any

from pemantau.konfig import muat_konfig
from pemantau.log_aman import catat_ringkasan, pasang_log_aman
from pemantau.penjaga_ai import AIGangguanError, PenjagaAIMikro
from pemantau.penyaring import (
    KEPUTUSAN_PERLU_AI,
    KEPUTUSAN_TOLAK_ATURAN,
    bangun_kamus,
    saring_lapis_satu,
)
from pemantau.supabase_klien import KlienSupabase
from pemantau.youtube_klien import (
    BATAS_SEARCH_LIST_HARIAN,
    BATAS_UNIT_LAIN_HARIAN,
    DetailVideo,
    GalatYouTube,
    KlienYouTube,
    KuotaYouTubeHabis,
)

MUNDUR_TUMPANG_TINDIH_MENIT = 15
BATAS_MUNDUR_AWAL_JAM = 24
BATAS_USIA_RADAR_VIRAL_HARI = 365
MAKS_NILAI_NADA_PER_SIKLUS = 15
JENIS_ANTREAN_AI = "AI_GUARD"


def hitung_published_after(
    tarikan_terakhir: dict[str, Any] | None,
    *,
    sekarang: datetime | None = None,
) -> str:
    """Hitung batas waktu `publishedAfter` (mundur 15 menit, pengaman awal maksimal 24 jam)."""
    acuan = sekarang or datetime.now(timezone.utc)
    batas_terlama = acuan - timedelta(hours=BATAS_MUNDUR_AWAL_JAM)

    waktu_awal = batas_terlama
    if tarikan_terakhir and tarikan_terakhir.get("finished_at"):
        try:
            selesai_lalu = datetime.fromisoformat(
                str(tarikan_terakhir["finished_at"]).replace("Z", "+00:00")
            )
            calon = selesai_lalu - timedelta(minutes=MUNDUR_TUMPANG_TINDIH_MENIT)
            waktu_awal = max(calon, batas_terlama)
        except ValueError:
            waktu_awal = batas_terlama

    return waktu_awal.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _terlalu_lama(
    published_at: str | None,
    *,
    sekarang: datetime,
    batas_hari: int = BATAS_USIA_RADAR_VIRAL_HARI,
) -> bool:
    """Kembalikan True jika tanggal terbit video lebih tua dari batas maksimal (365 hari)."""
    if not published_at:
        return False
    try:
        terbit = datetime.fromisoformat(str(published_at).replace("Z", "+00:00"))
        return terbit < (sekarang - timedelta(days=batas_hari))
    except ValueError:
        return False


def _bangun_baris_video(
    detail: DetailVideo,
    *,
    filter_status: str,
    channel_uuid: str | None,
    ringkas_ditolak: bool = False,
) -> dict[str, Any]:
    """Susun muatan baris `videos` sesuai skema (video ditolak disimpan ringkas hemat ruang)."""
    return {
        "youtube_video_id": detail.youtube_video_id,
        "youtube_channel_id": detail.youtube_channel_id or None,
        "channel_title": (detail.nama_kanal or "").strip() or None,
        "channel_id": channel_uuid,
        "title": detail.title or "(tanpa judul)",
        "description": None if ringkas_ditolak else (detail.description or None),
        "thumbnail_url": detail.thumbnail_url,
        "published_at": detail.published_at,
        "duration_seconds": detail.duration_seconds,
        "view_count": detail.view_count,
        "like_count": detail.like_count,
        "comment_count": detail.comment_count,
        "title_hash": detail.title_hash,
        "source": "SEARCH",
        "filter_status": filter_status,
        "youtube_status": "AVAILABLE",
    }


def _proses_satu_video_dengan_ai(
    *,
    detail: DetailVideo,
    figure_id: str,
    nama_tokoh: str,
    channel_uuid: str | None,
    alasan_lapis_satu: str,
    supabase: KlienSupabase,
    penjaga_ai: PenjagaAIMikro,
) -> str:
    """Jalankan Penjaga AI Mikro dan simpan hasilnya. Kembalikan 'LOLOS' atau 'TOLAK'."""
    hasil_ai = penjaga_ai.nilai_video(
        nama_tokoh=nama_tokoh,
        judul=detail.title,
        deskripsi=detail.description,
        nama_kanal=detail.nama_kanal,
        thumbnail_url=detail.thumbnail_url,
    )
    if hasil_ai.relevan:
        video_uuid = supabase.simpan_video(
            _bangun_baris_video(
                detail,
                filter_status="PASSED_AI_GUARD",
                channel_uuid=channel_uuid,
                ringkas_ditolak=False,
            )
        )
        supabase.simpan_tautan_tokoh(video_uuid, figure_id, "AI_GUARD")
        status_akhir = "LOLOS"
    else:
        video_uuid = supabase.simpan_video(
            _bangun_baris_video(
                detail,
                filter_status="REJECTED",
                channel_uuid=channel_uuid,
                ringkas_ditolak=True,
            )
        )
        status_akhir = "TOLAK"

    supabase.simpan_analisis_video(
        video_id=video_uuid,
        analyzer=hasil_ai.analyzer,
        indication=hasil_ai.indication,
        evidence_quote=hasil_ai.evidence_quote,
        confidence=hasil_ai.confidence,
        sentiment=hasil_ai.sentiment,
        risk_score=hasil_ai.risk_score,
        raw_result={
            "relevan": hasil_ai.relevan,
            "alasan_lapis_satu": alasan_lapis_satu,
            "memakai_thumbnail": hasil_ai.memakai_thumbnail,
        },
    )
    return status_akhir


def _nilai_nada_video_lolos(
    *,
    video_uuid: str,
    detail: DetailVideo,
    nama_tokoh: str,
    alasan_lapis_satu: str,
    supabase: KlienSupabase,
    penjaga_ai: PenjagaAIMikro,
) -> bool:
    """Nilai sentimen & skor risiko untuk video yang sudah lolos Lapis 1 (tidak memblokir simpan)."""
    try:
        hasil_ai = penjaga_ai.nilai_video(
            nama_tokoh=nama_tokoh,
            judul=detail.title,
            deskripsi=detail.description,
            nama_kanal=detail.nama_kanal,
            thumbnail_url=detail.thumbnail_url,
        )
        supabase.simpan_analisis_video(
            video_id=video_uuid,
            analyzer=hasil_ai.analyzer,
            indication=hasil_ai.indication,
            evidence_quote=hasil_ai.evidence_quote,
            confidence=hasil_ai.confidence,
            sentiment=hasil_ai.sentiment,
            risk_score=hasil_ai.risk_score,
            raw_result={
                "relevan": hasil_ai.relevan,
                "alasan_lapis_satu": alasan_lapis_satu,
                "memakai_thumbnail": hasil_ai.memakai_thumbnail,
                "tahap": "penilaian_nada_lapis_satu",
            },
        )
        return True
    except AIGangguanError:
        return False


def _proses_antrean_tertunda(
    *,
    supabase: KlienSupabase,
    penjaga_ai: PenjagaAIMikro,
    peta_tokoh: dict[str, dict[str, Any]],
) -> tuple[int, int, int]:
    """Coba ulang video yang dititipkan di `processing_queue` pada jadwal sebelumnya."""
    lolos = 0
    ditolak = 0
    gagal = 0
    antrean = supabase.ambil_antrean_siap(JENIS_ANTREAN_AI, batas=25)
    for tugas in antrean:
        job_id = str(tugas["id"])
        attempts = int(tugas.get("attempts") or 0) + 1
        max_attempts = int(tugas.get("max_attempts") or 5)
        payload = tugas.get("payload") or {}
        figure_id = str(payload.get("figure_id") or "")
        tokoh = peta_tokoh.get(figure_id)
        detail_dict = payload.get("detail")
        if not tokoh or not isinstance(detail_dict, dict):
            supabase.perbarui_antrean(
                job_id,
                status="DEAD",
                attempts=attempts,
                last_error="payload_tidak_lengkap",
            )
            gagal += 1
            continue

        try:
            detail = DetailVideo(**detail_dict)
            keputusan = _proses_satu_video_dengan_ai(
                detail=detail,
                figure_id=figure_id,
                nama_tokoh=str(tokoh["display_name"]),
                channel_uuid=payload.get("channel_uuid"),
                alasan_lapis_satu=str(payload.get("alasan_lapis_satu") or "antrean_ulang"),
                supabase=supabase,
                penjaga_ai=penjaga_ai,
            )
            supabase.perbarui_antrean(job_id, status="DONE", attempts=attempts)
            if keputusan == "LOLOS":
                lolos += 1
            else:
                ditolak += 1
        except AIGangguanError as galat:
            status_baru = "DEAD" if attempts >= max_attempts else "FAILED"
            supabase.perbarui_antrean(
                job_id,
                status=status_baru,
                attempts=attempts,
                last_error=str(galat),
            )
            gagal += 1
    return lolos, ditolak, gagal


def jalankan_siklus(
    *,
    supabase: KlienSupabase,
    youtube: KlienYouTube,
    penjaga_ai: PenjagaAIMikro,
    sertakan_radar_viral: bool = False,
    sekarang: datetime | None = None,
) -> dict[str, int]:
    """Jalankan satu siklus penuh pekerja pencari YouTube dan kembalikan angka ringkasan."""
    waktu_sekarang = sekarang or datetime.now(timezone.utc)
    tanggal_iso = waktu_sekarang.strftime("%Y-%m-%d")
    run_id = supabase.mulai_tarikan()

    panggilan_search = 0
    unit_lain = 0
    video_lolos = 0
    video_ditolak = 0
    video_antrean = 0
    tugas_gagal = 0
    ada_kendala = False

    try:
        tokoh_aktif = supabase.ambil_tokoh_aktif()
        peta_tokoh = {str(t["id"]): t for t in tokoh_aktif}
        kueri_aktif = [
            k for k in supabase.ambil_kueri_aktif() if str(k.get("figure_id")) in peta_tokoh
        ]
        istilah_aktif = supabase.ambil_istilah_aktif()
        kanal_pantauan = supabase.ambil_kanal_pantauan()
        peta_kanal = {
            str(k["youtube_channel_id"]): k for k in kanal_pantauan if k.get("youtube_channel_id")
        }
        peta_kamus = {fid: bangun_kamus(istilah_aktif, fid) for fid in peta_tokoh}

        kuota = supabase.ambil_kuota_harian(tanggal_iso)
        terpakai_search = kuota["SEARCH_LIST"]
        terpakai_lain = kuota["OTHER_UNITS"]

        # Proses antrean tunda dari jadwal sebelumnya (jika ada).
        lolos_antre, tolak_antre, gagal_antre = _proses_antrean_tertunda(
            supabase=supabase,
            penjaga_ai=penjaga_ai,
            peta_tokoh=peta_tokoh,
        )
        video_lolos += lolos_antre
        video_ditolak += tolak_antre
        tugas_gagal += gagal_antre
        if gagal_antre > 0:
            ada_kendala = True

        # Langkah 2: Panggil search.list untuk Video Baru (+ Radar Video Lama/Viral 1x sehari).
        published_after = hitung_published_after(
            supabase.ambil_tarikan_terakhir(),
            sekarang=waktu_sekarang,
        )
        calon_per_video: dict[str, str] = {}  # youtube_video_id -> figure_id

        daftar_rencana: list[tuple[dict[str, Any], str, str | None]] = [
            (kueri, "date", published_after) for kueri in kueri_aktif
        ]
        if sertakan_radar_viral:
            batas_radar_viral = (
                (waktu_sekarang - timedelta(days=BATAS_USIA_RADAR_VIRAL_HARI))
                .astimezone(timezone.utc)
                .strftime("%Y-%m-%dT%H:%M:%SZ")
            )
            daftar_rencana.extend(
                (kueri, "relevance", batas_radar_viral) for kueri in kueri_aktif
            )

        for kueri, urutan, batas_waktu_terbit in daftar_rencana:
            if terpakai_search >= BATAS_SEARCH_LIST_HARIAN:
                ada_kendala = True
                break
            try:
                daftar_id = youtube.cari_video(
                    str(kueri["query_text"]),
                    published_after=batas_waktu_terbit,
                    urutan=urutan,
                )
                panggilan_search += 1
                terpakai_search += 1
                fid = str(kueri["figure_id"])
                for vid in daftar_id:
                    calon_per_video.setdefault(vid, fid)
            except KuotaYouTubeHabis:
                ada_kendala = True
                tugas_gagal += 1
                break
            except GalatYouTube:
                ada_kendala = True
                tugas_gagal += 1

        if panggilan_search > 0:
            supabase.simpan_kuota_harian(tanggal_iso, "SEARCH_LIST", terpakai_search)

        # Langkah 3: Buang video kembar lewat Supabase sebelum panggil videos.list & AI.
        semua_id = list(calon_per_video.keys())
        sudah_ada = supabase.cek_video_sudah_ada(semua_id) if semua_id else set()
        id_benar_baru = [vid for vid in semua_id if vid not in sudah_ada]

        # Panggil videos.list rombongan (1 unit per 50 video) selama di bawah rem 8.500 unit.
        daftar_detail: list[DetailVideo] = []
        if id_benar_baru:
            perkiraan_unit = (len(id_benar_baru) + 49) // 50
            if terpakai_lain + perkiraan_unit <= BATAS_UNIT_LAIN_HARIAN:
                try:
                    daftar_detail, panggilan_detail = youtube.ambil_detail_video(id_benar_baru)
                    unit_lain += panggilan_detail
                    terpakai_lain += panggilan_detail
                    supabase.simpan_kuota_harian(tanggal_iso, "OTHER_UNITS", terpakai_lain)
                except (KuotaYouTubeHabis, GalatYouTube):
                    ada_kendala = True
                    tugas_gagal += 1
            else:
                ada_kendala = True

        # Langkah 4 & 5: Saring dua lapis dan simpan hasil ke Supabase.
        jumlah_nilai_nada = 0
        for detail in daftar_detail:
            # Pengaman tambahan: abaikan video lebih tua dari 1 tahun (365 hari)
            if _terlalu_lama(detail.published_at, sekarang=waktu_sekarang):
                video_ditolak += 1
                continue

            figure_id = calon_per_video[detail.youtube_video_id]
            tokoh = peta_tokoh[figure_id]
            info_kanal = peta_kanal.get(detail.youtube_channel_id)
            channel_uuid = str(info_kanal["id"]) if info_kanal else None
            kategori_kanal = info_kanal.get("category") if info_kanal else None

            hasil_satu = saring_lapis_satu(
                judul=detail.title,
                deskripsi=detail.description,
                kamus=peta_kamus[figure_id],
                kategori_kanal=kategori_kanal,
            )

            if hasil_satu.keputusan == KEPUTUSAN_TOLAK_ATURAN:
                supabase.simpan_video(
                    _bangun_baris_video(
                        detail,
                        filter_status="REJECTED",
                        channel_uuid=channel_uuid,
                        ringkas_ditolak=True,
                    )
                )
                video_ditolak += 1
                continue

            if hasil_satu.keputusan != KEPUTUSAN_PERLU_AI:
                video_uuid = supabase.simpan_video(
                    _bangun_baris_video(
                        detail,
                        filter_status=hasil_satu.filter_status or "PASSED_STRONG_ALIAS",
                        channel_uuid=channel_uuid,
                        ringkas_ditolak=False,
                    )
                )
                supabase.simpan_tautan_tokoh(
                    video_uuid,
                    figure_id,
                    hasil_satu.match_type or "STRONG_ALIAS",
                )
                if jumlah_nilai_nada < MAKS_NILAI_NADA_PER_SIKLUS:
                    if _nilai_nada_video_lolos(
                        video_uuid=video_uuid,
                        detail=detail,
                        nama_tokoh=str(tokoh["display_name"]),
                        alasan_lapis_satu=hasil_satu.alasan_ringkas,
                        supabase=supabase,
                        penjaga_ai=penjaga_ai,
                    ):
                        jumlah_nilai_nada += 1
                video_lolos += 1
                continue

            # Lapis 2: Penjaga AI Mikro (Gemini + thumbnail, cadangan Groq, atau titip antrean).
            try:
                keputusan_ai = _proses_satu_video_dengan_ai(
                    detail=detail,
                    figure_id=figure_id,
                    nama_tokoh=str(tokoh["display_name"]),
                    channel_uuid=channel_uuid,
                    alasan_lapis_satu=hasil_satu.alasan_ringkas,
                    supabase=supabase,
                    penjaga_ai=penjaga_ai,
                )
                if keputusan_ai == "LOLOS":
                    video_lolos += 1
                else:
                    video_ditolak += 1
            except AIGangguanError as galat:
                supabase.titip_antrean(
                    job_type=JENIS_ANTREAN_AI,
                    payload={
                        "figure_id": figure_id,
                        "channel_uuid": channel_uuid,
                        "alasan_lapis_satu": hasil_satu.alasan_ringkas,
                        "detail": asdict(detail),
                    },
                    last_error=str(galat),
                )
                video_antrean += 1
                tugas_gagal += 1
                ada_kendala = True

        status_akhir = "PARTIAL" if ada_kendala else "SUCCESS"
        supabase.selesai_tarikan(
            run_id,
            status=status_akhir,
            search_calls=panggilan_search,
            new_videos=video_lolos,
            failed_jobs=tugas_gagal,
        )
    except Exception:
        supabase.selesai_tarikan(
            run_id,
            status="FAILED",
            search_calls=panggilan_search,
            new_videos=video_lolos,
            failed_jobs=tugas_gagal + 1,
        )
        raise

    ringkasan = {
        "panggilan_search": panggilan_search,
        "unit_lain": unit_lain,
        "video_lolos": video_lolos,
        "video_ditolak": video_ditolak,
        "video_antrean": video_antrean,
        "tugas_gagal": tugas_gagal,
    }
    catat_ringkasan(**ringkasan)
    return ringkasan


def main(argv: list[str] | None = None) -> int:
    pasang_log_aman()
    pengurai = argparse.ArgumentParser(description="Pekerja pencari otomatis YouTube.")
    pengurai.add_argument(
        "--mode-viral",
        action="store_true",
        help="Sertakan jalur radar video lama yang naik daun (order=relevance).",
    )
    argumen = pengurai.parse_args(argv)

    konfig = muat_konfig()
    supabase = KlienSupabase(konfig.supabase_url, konfig.kunci_pekerja)
    youtube = KlienYouTube(konfig.kunci_youtube)
    penjaga_ai = PenjagaAIMikro(
        kunci_gemini=konfig.kunci_gemini,
        kunci_groq=konfig.kunci_groq,
    )
    jalankan_siklus(
        supabase=supabase,
        youtube=youtube,
        penjaga_ai=penjaga_ai,
        sertakan_radar_viral=argumen.mode_viral,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
