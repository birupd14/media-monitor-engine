import pytest
from pemantau import pengisi

CONTOH = {
    "tokoh": [
        {
            "slug": "tokoh-fiktif-alfa",
            "nama": "Tokoh Fiktif Alfa",
            "aktif": True,
            "kueri": [{"nama": "kueri-uji", "teks": '"Tokoh Fiktif Alfa" -kuliner', "per_hari": 4}],
            "istilah": [{"jenis": "STRONG_ALIAS", "kata": "Alfa Fiktif"}],
        },
        {"slug": "tokoh-fiktif-beta", "nama": "Tokoh Fiktif Beta", "aktif": False},
    ],
    "istilah_umum": [{"jenis": "REJECT_WORD", "kata": "kata-uji"}],
    "kanal": [{"id_kanal": "KANAL_FIKTIF_1", "nama": "Kanal Kota Contoh", "kategori": "uji"}],
}
IDS = {"tokoh-fiktif-alfa": "id-a", "tokoh-fiktif-beta": "id-b"}


def test_validasi_lulus_dan_ringkasan_angka():
    pengisi.validasi(CONTOH)
    assert pengisi.ringkas_angka(CONTOH) == {"tokoh": 2, "kueri": 1, "istilah": 2, "kanal": 1}


def test_baris_sesuai_kolom_tabel():
    assert pengisi.baris_tokoh(CONTOH)[1]["is_active"] is False
    kueri = pengisi.baris_kueri(CONTOH, IDS)[0]
    assert kueri["figure_id"] == "id-a" and kueri["runs_per_day"] == 4
    istilah = pengisi.baris_istilah(CONTOH, IDS)
    assert istilah[-1]["figure_id"] is None
    assert pengisi.baris_kanal(CONTOH)[0]["youtube_channel_id"] == "KANAL_FIKTIF_1"


@pytest.mark.parametrize(
    "ubah",
    [
        lambda c: c["tokoh"][0].update(slug=""),
        lambda c: c["tokoh"][1].update(slug="tokoh-fiktif-alfa"),
        lambda c: c["tokoh"][0]["kueri"][0].update(per_hari=99),
        lambda c: c["tokoh"][0]["istilah"][0].update(jenis="ASAL"),
        lambda c: c["kanal"][0].update(nama=" "),
    ],
)
def test_validasi_menolak_format_salah(ubah):
    import copy

    salinan = copy.deepcopy(CONTOH)
    ubah(salinan)
    with pytest.raises(pengisi.KonfigurasiTidakValid):
        pengisi.validasi(salinan)


def test_pesan_galat_tidak_memuat_isi_data():
    salah = {
        "tokoh": [
            {"slug": "ok", "nama": "N", "istilah": [{"jenis": "ASAL", "kata": "ISI-RAHASIA"}]}
        ]
    }
    with pytest.raises(pengisi.KonfigurasiTidakValid) as g:
        pengisi.validasi(salah)
    assert "ISI-RAHASIA" not in str(g.value)
