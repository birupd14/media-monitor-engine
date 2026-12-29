import base64
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "web"))
import buat_config  # noqa: E402


def _jwt(peran: str) -> str:
    def b(d):
        return base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip("=")

    return f"{b({'alg': 'HS256'})}.{b({'role': peran})}.tandatangan"


def test_config_kosong_bila_variabel_belum_diisi():
    assert "null" in buat_config.buat({})


def test_config_memakai_kunci_publik():
    hasil = buat_config.buat(
        {"SUPABASE_URL": "https://contoh.test/", "SUPABASE_ANON_KEY": _jwt("anon")}
    )
    assert "https://contoh.test" in hasil and "service_role" not in hasil


@pytest.mark.parametrize("kunci", [_jwt("service_role"), "sb_secret_" + "x" * 20])
def test_config_menolak_kunci_rahasia(kunci):
    with pytest.raises(SystemExit):
        buat_config.buat({"SUPABASE_URL": "https://contoh.test", "SUPABASE_ANON_KEY": kunci})


def test_halaman_status_ada_dan_tidak_memuat_kunci_rahasia():
    akar = Path(__file__).resolve().parent.parent / "web"
    teks = (akar / "status.js").read_text() + (akar / "index.html").read_text()
    assert "service_role" in teks  # hanya sebagai peringatan komentar
    assert "SERVICE_ROLE_KEY" not in teks
