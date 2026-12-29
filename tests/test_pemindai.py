import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "skrip"))
import pindai_rahasia  # noqa: E402


def _palsu_jwt() -> str:
    # dirakit saat berjalan supaya berkas tes ini sendiri tidak terdeteksi
    return ".".join(["eyJ" + "a" * 20, "eyJ" + "b" * 20, "c" * 20])


def test_pemindai_menangkap_dan_tidak_mencetak_isi(tmp_path, capsys):
    bocor = tmp_path / "bocor.txt"
    bocor.write_text(f"nilai = {_palsu_jwt()}\n" + "sb_" + "secret_" + "x" * 24 + "\n")
    temuan = pindai_rahasia.pindai([bocor])
    assert len(temuan) == 2
    assert all(_palsu_jwt() not in str(t) for t in temuan)


def test_pemindai_meloloskan_berkas_bersih(tmp_path):
    aman = tmp_path / "aman.txt"
    aman.write_text("SUPABASE_ANON_KEY=\nteks biasa saja\n")
    assert pindai_rahasia.pindai([aman]) == []
