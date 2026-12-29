import io
import logging

import pytest
from pemantau.log_aman import PUSTAKA_JARINGAN, catat_ringkasan, pasang_log_aman, samarkan_teks


def _pasang_dengan_aliran():
    aliran = io.StringIO()
    root = logging.getLogger()
    for h in list(root.handlers):
        root.removeHandler(h)
    root.addHandler(logging.StreamHandler(aliran))
    pasang_log_aman()
    return aliran


def test_url_dengan_kata_kunci_disamarkan():
    teks = "GET https://api.contoh.test/search?q=kata+rahasia&key=ABC123 selesai"
    hasil = samarkan_teks(teks)
    assert "kata+rahasia" not in hasil
    assert "ABC123" not in hasil
    assert "https://" not in hasil


def test_pustaka_jaringan_dibungkam():
    aliran = _pasang_dengan_aliran()
    for nama in PUSTAKA_JARINGAN:
        logging.getLogger(nama).warning("https://x.test/?q=sangat+rahasia")
        logging.getLogger(nama).error("https://x.test/?q=sangat+rahasia")
    assert aliran.getvalue() == ""


def test_log_biasa_tetap_disamarkan_termasuk_argumen_dan_galat():
    aliran = _pasang_dengan_aliran()
    log = logging.getLogger("pemantau.uji")
    log.info("memanggil %s", "https://x.test/?q=kata-sensitif")
    try:
        raise ValueError("gagal https://x.test/?q=kata-sensitif")
    except ValueError:
        log.exception("galat https://x.test/?q=kata-sensitif")
    keluaran = aliran.getvalue()
    assert "kata-sensitif" not in keluaran
    assert "Traceback" not in keluaran
    assert "ValueError" in keluaran


def test_ringkasan_hanya_angka():
    _pasang_dengan_aliran()
    assert catat_ringkasan(video_baru=3, panggilan=8) == "ringkasan panggilan=8 video_baru=3"
    with pytest.raises(TypeError):
        catat_ringkasan(judul="teks tidak boleh")
    with pytest.raises(TypeError):
        catat_ringkasan(benar=True)


def test_pasang_berkali_kali_tidak_menggandakan_filter():
    _pasang_dengan_aliran()
    pasang_log_aman()
    pasang_log_aman()
    for h in logging.getLogger().handlers:
        assert len(h.filters) == 1
