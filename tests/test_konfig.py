import pytest
from pemantau.konfig import KonfigKurang, muat_konfig


def test_nama_lama_dan_label_baru_sama_diterima():
    lama = {
        "SUPABASE_URL": "https://a.test/",
        "SUPABASE_SERVICE_ROLE_KEY": "x",
        "YOUTUBE_API_KEY": "y",
    }
    baru = {"SUPABASE_URL": "https://a.test", "SUPABASE_SECRET_KEY": "x", "YOUTUBE_API_KEY": "y"}
    assert muat_konfig(lama).supabase_url == "https://a.test"
    assert muat_konfig(baru).kunci_pekerja == "x"


def test_pesan_galat_hanya_memuat_nama_bukan_nilai():
    with pytest.raises(KonfigKurang) as galat:
        muat_konfig({"SUPABASE_URL": "https://a.test", "YOUTUBE_API_KEY": "nilai-rahasia-uji"})
    assert "SUPABASE_SERVICE_ROLE_KEY" in str(galat.value)
    assert "nilai-rahasia-uji" not in str(galat.value)


def test_repr_tidak_membocorkan_nilai():
    k = muat_konfig(
        {
            "SUPABASE_URL": "https://a.test",
            "SUPABASE_SECRET_KEY": "RAHASIA1",
            "YOUTUBE_API_KEY": "RAHASIA2",
        }
    )
    assert "RAHASIA" not in repr(k)
