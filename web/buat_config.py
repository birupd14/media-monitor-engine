"""Dijalankan oleh Cloudflare Pages saat build: membuat web/config.js dari variabel lingkungan.

Hanya kunci PUBLIK yang boleh masuk (anon / publishable). Menolak bila yang terpasang
tampak seperti kunci rahasia (service_role / secret).
"""

from __future__ import annotations

import base64
import json
import os
import sys
from pathlib import Path

TUJUAN = Path(__file__).resolve().parent / "config.js"


def _peran_jwt(kunci: str) -> str:
    try:
        isi = kunci.split(".")[1]
        isi += "=" * (-len(isi) % 4)
        return json.loads(base64.urlsafe_b64decode(isi)).get("role", "")
    except (IndexError, ValueError):
        return ""


def buat(lingkungan: dict[str, str]) -> str:
    url = lingkungan.get("SUPABASE_URL", "").strip().rstrip("/")
    kunci = (
        lingkungan.get("SUPABASE_ANON_KEY") or lingkungan.get("SUPABASE_PUBLISHABLE_KEY") or ""
    ).strip()
    if kunci.startswith("sb_secret_") or _peran_jwt(kunci) == "service_role":
        raise SystemExit(
            "DITOLAK: yang terpasang adalah kunci RAHASIA. Pakai kunci anon/publishable."
        )
    if not url or not kunci:
        return "window.PEMANTAU_KONFIG = null;\n"
    return (
        "window.PEMANTAU_KONFIG = " + json.dumps({"supabaseUrl": url, "kunciPublik": kunci}) + ";\n"
    )


if __name__ == "__main__":
    TUJUAN.write_text(buat(dict(os.environ)), encoding="utf-8")
    print(
        "config.js dibuat."
        if "null" not in TUJUAN.read_text()
        else "config.js kosong (variabel belum diisi)."
    )
    sys.exit(0)
