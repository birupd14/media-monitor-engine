"""Penjaga AI Mikro (Penyaring Lapis Kedua) — 100% netral-tokoh.

Cara kerja:
1. AI Utama: Google AI Studio (Gemini) — menerima teks (judul, deskripsi ringkas, nama kanal)
   sekaligus gambar sampul (thumbnail) dalam satu panggilan untuk menangkap video clickbait.
2. AI Cadangan: Groq — dipakai otomatis bila Gemini sedang gangguan atau kena batas kuota.
3. Bila keduanya gangguan atau belum terpasang, melempar `AIGangguanError` agar pekerja
   menitipkan video ke tabel `processing_queue` untuk dicoba ulang pada jadwal berikutnya.
"""

from __future__ import annotations

import base64
import json
import os
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import Any

MODEL_GEMINI_BAWAAN = "gemini-2.5-flash"
MODEL_GROQ_BAWAAN = "llama-3.1-8b-instant"
BATAS_KARAKTER_DESKRIPSI = 800
BATAS_BYTES_THUMBNAIL = 2 * 1024 * 1024  # 2 MB
INDIKASI_SAH = {"INDIKASI_AWAL", "PERLU_VERIFIKASI", "AMAN", "TIDAK_RELEVAN"}
SENTIMEN_SAH = {"NEGATIF", "NETRAL", "POSITIF"}


class AIGangguanError(RuntimeError):
    """Dilempar saat seluruh layanan AI tidak bisa dihubungi atau gagal membalas."""


@dataclass(frozen=True)
class HasilPenjagaAI:
    """Keputusan biner, sentimen, skor risiko, dan catatan ringkas dari Penjaga AI Mikro."""

    relevan: bool
    indication: str
    confidence: float
    evidence_quote: str
    analyzer: str
    memakai_thumbnail: bool
    sentiment: str = "NETRAL"
    risk_score: int = 0


def _bangun_prompt(*, nama_tokoh: str, judul: str, deskripsi: str, nama_kanal: str) -> str:
    potongan_desk = (deskripsi or "").strip()[:BATAS_KARAKTER_DESKRIPSI]
    return (
        "Anda adalah penyaring relevansi, sentimen, dan risiko awal video YouTube "
        "berbahasa Indonesia.\n"
        f"Target tokoh yang dipantau: {nama_tokoh}.\n"
        "Tugas Anda:\n"
        "1. Tentukan apakah video ini benar-benar membahas, menampilkan, atau merujuk pada target "
        "tokoh tersebut (termasuk tulisan/wajah di gambar sampul jika ada), atau membahas hal lain "
        "yang tidak terkait (nama kota, kuliner, loker, atau topik non-tokoh).\n"
        "2. Jika relevan, nilai nada (sentimen) terhadap target tokoh: "
        "NEGATIF, NETRAL, atau POSITIF.\n"
        "3. Beri skor_risiko 0-100 untuk prioritas pemeriksaan hoaks/framing menyesatkan:\n"
        "   - 80-100 (INDIKASI_AWAL): judul/sampul clickbait sensasional, tuduhan keras, "
        "dugaan hoaks, adu domba, atau framing menyesatkan.\n"
        "   - 50-79 (PERLU_VERIFIKASI): kritik tajam, polemik, atau tudingan sensitif yang perlu "
        "didengar dan dicek tim.\n"
        "   - 0-35 (AMAN): berita normatif, seremonial, pujian, dukungan, atau liputan wajar.\n"
        "   - 0 (TIDAK_RELEVAN): tidak membahas target tokoh.\n"
        f"Nama kanal: {nama_kanal or '-'}\n"
        f"Judul: {judul or '-'}\n"
        f"Deskripsi singkat: {potongan_desk or '-'}\n\n"
        "Balas HANYA dalam format JSON satu objek tanpa teks lain:\n"
        '{"relevan": true/false, "indikasi": "AMAN"|"INDIKASI_AWAL"|"PERLU_VERIFIKASI"|'
        '"TIDAK_RELEVAN", "sentimen": "NEGATIF"|"NETRAL"|"POSITIF", "skor_risiko": 0-100, '
        '"keyakinan": 0.0-1.0, "alasan_singkat": "maksimal 180 karakter"}'
    )


def _urai_json_ai(teks_mentah: str) -> dict[str, Any]:
    bersih = (teks_mentah or "").strip()
    if bersih.startswith("```"):
        baris = bersih.splitlines()
        if len(baris) >= 3:
            bersih = "\n".join(baris[1:-1]).strip()
    awal = bersih.find("{")
    akhir = bersih.rfind("}")
    if awal != -1 and akhir != -1 and akhir > awal:
        bersih = bersih[awal : akhir + 1]
    data = json.loads(bersih)
    if not isinstance(data, dict) or "relevan" not in data:
        raise ValueError("Format JSON AI tidak memuat bidang relevan")
    return data


def _normalisasi_hasil(
    data: dict[str, Any], *, analyzer: str, memakai_thumbnail: bool
) -> HasilPenjagaAI:
    relevan = bool(data.get("relevan"))
    indikasi_mentah = str(data.get("indikasi") or "").strip().upper()
    if not relevan:
        indikasi = "TIDAK_RELEVAN"
    elif indikasi_mentah in INDIKASI_SAH and indikasi_mentah != "TIDAK_RELEVAN":
        indikasi = indikasi_mentah
    else:
        indikasi = "AMAN"

    sentimen_mentah = str(data.get("sentimen") or "").strip().upper()
    if not relevan:
        sentimen = "NETRAL"
    elif sentimen_mentah in SENTIMEN_SAH:
        sentimen = sentimen_mentah
    elif indikasi in ("INDIKASI_AWAL", "PERLU_VERIFIKASI"):
        sentimen = "NEGATIF"
    else:
        sentimen = "NETRAL"

    bawaan_skor = (
        0
        if not relevan
        else 85
        if indikasi == "INDIKASI_AWAL"
        else 60
        if indikasi == "PERLU_VERIFIKASI"
        else 15
    )
    try:
        skor_mentah = data.get("skor_risiko")
        skor_risiko = bawaan_skor if skor_mentah is None else int(round(float(skor_mentah)))
    except (TypeError, ValueError):
        skor_risiko = bawaan_skor
    skor_risiko = 0 if not relevan else max(0, min(100, skor_risiko))

    try:
        keyakinan = float(data.get("keyakinan", 0.75))
    except (TypeError, ValueError):
        keyakinan = 0.75
    keyakinan = max(0.0, min(1.0, round(keyakinan, 3)))

    alasan = str(data.get("alasan_singkat") or "").strip()[:240]
    return HasilPenjagaAI(
        relevan=relevan,
        indication=indikasi,
        confidence=keyakinan,
        evidence_quote=alasan,
        analyzer=analyzer,
        memakai_thumbnail=memakai_thumbnail,
        sentiment=sentimen,
        risk_score=skor_risiko,
    )


def _unduh_thumbnail(thumbnail_url: str | None, *, batas_waktu: int = 10) -> tuple[str, str] | None:
    """Unduh gambar sampul YouTube dan kembalikan `(mime_type, base64_data)` atau `None`."""
    if not thumbnail_url or not thumbnail_url.startswith(("https://", "http://")):
        return None
    permintaan = urllib.request.Request(thumbnail_url, method="GET")
    try:
        with urllib.request.urlopen(permintaan, timeout=batas_waktu) as respons:
            isi = respons.read(BATAS_BYTES_THUMBNAIL + 1)
            if not isi or len(isi) > BATAS_BYTES_THUMBNAIL:
                return None
            mime = (respons.headers.get("Content-Type") or "image/jpeg").split(";")[0].strip()
            if not mime.startswith("image/"):
                mime = "image/jpeg"
            return mime, base64.b64encode(isi).decode("ascii")
    except Exception:
        return None


class PenjagaAIMikro:
    """Penilai relevansi Lapis Kedua dengan Gemini (utama, teks + thumbnail) dan Groq (cadangan)."""

    def __init__(
        self,
        *,
        kunci_gemini: str | None,
        kunci_groq: str | None,
        model_gemini: str | None = None,
        model_groq: str | None = None,
        batas_waktu: int = 25,
    ) -> None:
        self._kunci_gemini = (kunci_gemini or "").strip() or None
        self._kunci_groq = (kunci_groq or "").strip() or None
        self._model_gemini = (
            model_gemini or os.environ.get("GEMINI_MODEL") or MODEL_GEMINI_BAWAAN
        ).strip()
        self._model_groq = (model_groq or os.environ.get("GROQ_MODEL") or MODEL_GROQ_BAWAAN).strip()
        self._batas_waktu = batas_waktu

    def _panggil_gemini(
        self, prompt: str, gambar: tuple[str, str] | None
    ) -> tuple[dict[str, Any], bool]:
        if not self._kunci_gemini:
            raise AIGangguanError("kunci_gemini_kosong")

        bagian: list[dict[str, Any]] = [{"text": prompt}]
        memakai_gambar = False
        if gambar is not None:
            mime, data_b64 = gambar
            bagian.append({"inline_data": {"mime_type": mime, "data": data_b64}})
            memakai_gambar = True

        muatan = {
            "contents": [{"parts": bagian}],
            "generationConfig": {
                "temperature": 0.0,
                "responseMimeType": "application/json",
            },
        }
        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{self._model_gemini}:generateContent"
        )
        permintaan = urllib.request.Request(
            url,
            data=json.dumps(muatan).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "x-goog-api-key": self._kunci_gemini,
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(permintaan, timeout=self._batas_waktu) as respons:
                hasil = json.loads(respons.read().decode("utf-8"))
        except urllib.error.HTTPError as galat:
            raise AIGangguanError(f"gemini_http_{galat.code}") from None
        except (urllib.error.URLError, TimeoutError, OSError):
            raise AIGangguanError("gemini_jaringan") from None

        try:
            kandidat = hasil["candidates"][0]["content"]["parts"][0]["text"]
            return _urai_json_ai(kandidat), memakai_gambar
        except (KeyError, IndexError, TypeError, ValueError):
            raise AIGangguanError("gemini_format_tidak_valid") from None

    def _panggil_groq(self, prompt: str) -> dict[str, Any]:
        if not self._kunci_groq:
            raise AIGangguanError("kunci_groq_kosong")

        muatan = {
            "model": self._model_groq,
            "temperature": 0.0,
            "response_format": {"type": "json_object"},
            "messages": [{"role": "user", "content": prompt}],
        }
        permintaan = urllib.request.Request(
            "https://api.groq.com/openai/v1/chat/completions",
            data=json.dumps(muatan).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {self._kunci_groq}",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(permintaan, timeout=self._batas_waktu) as respons:
                hasil = json.loads(respons.read().decode("utf-8"))
        except urllib.error.HTTPError as galat:
            raise AIGangguanError(f"groq_http_{galat.code}") from None
        except (urllib.error.URLError, TimeoutError, OSError):
            raise AIGangguanError("groq_jaringan") from None

        try:
            teks = hasil["choices"][0]["message"]["content"]
            return _urai_json_ai(teks)
        except (KeyError, IndexError, TypeError, ValueError):
            raise AIGangguanError("groq_format_tidak_valid") from None

    def nilai_video(
        self,
        *,
        nama_tokoh: str,
        judul: str,
        deskripsi: str,
        nama_kanal: str,
        thumbnail_url: str | None = None,
    ) -> HasilPenjagaAI:
        """Nilai relevansi video lewat Gemini (teks + thumbnail), lalu Groq jika Gemini gagal."""
        prompt = _bangun_prompt(
            nama_tokoh=nama_tokoh,
            judul=judul,
            deskripsi=deskripsi,
            nama_kanal=nama_kanal,
        )
        galat_terakhir = "ai_belum_dikonfigurasi"

        if self._kunci_gemini:
            gambar = _unduh_thumbnail(thumbnail_url)
            try:
                data, pakai_gambar = self._panggil_gemini(prompt, gambar)
                return _normalisasi_hasil(
                    data,
                    analyzer=f"gemini:{self._model_gemini}",
                    memakai_thumbnail=pakai_gambar,
                )
            except AIGangguanError as galat:
                galat_terakhir = str(galat)

        if self._kunci_groq:
            try:
                data = self._panggil_groq(prompt)
                return _normalisasi_hasil(
                    data,
                    analyzer=f"groq:{self._model_groq}",
                    memakai_thumbnail=False,
                )
            except AIGangguanError as galat:
                galat_terakhir = str(galat)

        raise AIGangguanError(galat_terakhir)
