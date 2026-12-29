"""Pembungkam catatan layar (log) agar URL mentah berisi kata kunci tidak pernah tercetak.

Istilah singkat:
- log      : catatan yang dicetak robot ke layar saat berjalan.
- logger   : "juru tulis" log milik satu pustaka (contoh: urllib3 punya sendiri).
- filter   : penyaring yang boleh mengubah/menyamarkan pesan sebelum dicetak.

Cara pakai (di awal setiap skrip pekerja):
    from pemantau.log_aman import pasang_log_aman, catat_ringkasan
    pasang_log_aman()
    catat_ringkasan(video_baru=3, panggilan_pencarian=8)
"""

from __future__ import annotations

import logging
import re

# Pustaka jaringan yang biasa mencetak URL lengkap (termasuk ?q=kata+kunci).
PUSTAKA_JARINGAN = (
    "urllib3",
    "urllib3.connectionpool",
    "requests",
    "httpx",
    "httpcore",
    "httplib2",
    "googleapiclient",
    "googleapiclient.discovery",
    "googleapiclient.http",
    "google.auth",
    "google_auth_httplib2",
    "oauth2client",
    "aiohttp",
    "asyncio",
    "supabase",
    "postgrest",
    "gotrue",
    "storage3",
    "realtime",
    "hpack",
)

POLA_URL = re.compile(r"(?:https?|wss?)://[^\s'\"<>)\]]+", re.IGNORECASE)
POLA_KUNCI = re.compile(r"(?i)\b(key|apikey|api_key|token|secret|authorization)=([^\s&'\"]+)")
PENGGANTI_URL = "[url-disamarkan]"


def samarkan_teks(teks: str) -> str:
    """Ganti semua URL dan pasangan kunci=nilai di dalam teks dengan penanda aman."""
    teks = POLA_URL.sub(PENGGANTI_URL, teks)
    return POLA_KUNCI.sub(lambda m: f"{m.group(1)}=[disamarkan]", teks)


class PenyamarURL(logging.Filter):
    """Filter yang menyamarkan URL pada pesan log, termasuk argumen dan pesan galat."""

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            pesan = record.getMessage()
        except Exception:  # pesan rusak: jangan sampai mengeluarkan isi mentah
            pesan = str(record.msg)
        record.msg = samarkan_teks(pesan)
        record.args = ()
        if record.exc_info:
            # Teks galat sering memuat URL; buang rinciannya, simpan jenis galat saja.
            jenis = record.exc_info[0].__name__ if record.exc_info[0] else "Galat"
            record.msg = f"{record.msg} ({jenis})"
            record.exc_info = None
            record.exc_text = None
        return True


def pasang_log_aman(tingkat: int = logging.INFO) -> None:
    """Pasang pengaman log. Aman dipanggil berkali-kali."""
    root = logging.getLogger()
    root.setLevel(tingkat)
    if not root.handlers:
        root.addHandler(logging.StreamHandler())
    for handler in root.handlers:
        if not any(isinstance(f, PenyamarURL) for f in handler.filters):
            handler.addFilter(PenyamarURL())
    for nama in PUSTAKA_JARINGAN:
        logging.getLogger(nama).setLevel(logging.CRITICAL + 1)  # bungkam total


def catat_ringkasan(**angka: int) -> str:
    """Cetak satu baris ringkasan yang HANYA berisi angka. Menolak teks (cegah kebocoran)."""
    bagian = []
    for nama, nilai in sorted(angka.items()):
        if isinstance(nilai, bool) or not isinstance(nilai, int):
            raise TypeError(f"Ringkasan hanya boleh angka bulat; '{nama}' bukan angka.")
        bagian.append(f"{nama}={nilai}")
    baris = "ringkasan " + " ".join(bagian)
    logging.getLogger("pemantau").info(baris)
    return baris
