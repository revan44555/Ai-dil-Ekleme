"""Yerel yardımcı HTTP sözleşmesi testleri (ağ ve AI gerektirmez): python3 tests/yerel_yardimci_test.py"""
from __future__ import annotations

import io
import json
import sys
import threading
import time
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import yerel_yardimci as Y  # noqa: E402

passed = 0
TOKEN = "test-jeton-123"
ORIGIN = "https://revan44555.github.io"


def ok(name: str, fn) -> None:
    global passed
    try:
        fn()
        passed += 1
        print("PASS", name)
    except Exception as exc:
        print("FAIL", name, "\n ", exc)
        raise


def _server():
    srv = Y.make_server(0, {ORIGIN}, TOKEN)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f"http://127.0.0.1:{srv.server_address[1]}"


def _req(url, method="GET", headers=None, body=None):
    req = urllib.request.Request(url, method=method, data=body, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.status, json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


def _apk_bytes() -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("assets/bin/Data/readme.txt", "Oyuna başla\nAyarlar\n")
        z.writestr("classes.dex", b"\x00\x01binary-junk\x02")
    return buf.getvalue()


SRV, BASE = _server()


def test_saglik_jeton_istemez():
    st, data = _req(BASE + "/saglik", headers={"Origin": ORIGIN})
    assert st == 200 and data["ok"] is True


def test_is_jetonsuz_reddedilir():
    st, _ = _req(BASE + "/is", "POST", {"Origin": ORIGIN, "X-Dosya-Adi": "a.apk"}, _apk_bytes())
    assert st == 401, st


def test_izinsiz_kokenden_reddedilir():
    st, _ = _req(BASE + "/saglik", headers={"Origin": "https://kotu.example"})
    assert st == 403, st
    st, _ = _req(BASE + "/is", "POST", {"Origin": "https://kotu.example", "X-Token": TOKEN,
                                        "X-Dosya-Adi": "a.apk"}, _apk_bytes())
    assert st == 403, st


def test_yanlis_host_reddedilir():
    # DNS yeniden bağlama: Host başlığı 127.0.0.1/localhost değilse reddedilir
    st, _ = _req(BASE + "/saglik", headers={"Origin": ORIGIN, "Host": "evil.example:8765"})
    assert st == 403, st


def test_apk_disi_dosya_reddedilir():
    st, _ = _req(BASE + "/is", "POST", {"Origin": ORIGIN, "X-Token": TOKEN, "X-Dosya-Adi": "a.zip"}, b"PK")
    assert st == 400, st


def test_is_akisi_sonuc_uretir():
    st, job = _req(BASE + "/is", "POST", {"Origin": ORIGIN, "X-Token": TOKEN, "X-Dosya-Adi": "oyun.apk",
                                          "X-Motor": "heuristic"}, _apk_bytes())
    assert st == 202, (st, job)
    jid = job["id"]
    deadline = time.time() + 60
    state = {}
    while time.time() < deadline:
        st, state = _req(f"{BASE}/is/{jid}", headers={"Origin": ORIGIN, "X-Token": TOKEN})
        assert st == 200
        if state["durum"] != "calisiyor":
            break
        time.sleep(0.2)
    assert state["durum"] == "bitti", state
    st, result = _req(f"{BASE}/is/{jid}/sonuc", headers={"Origin": ORIGIN, "X-Token": TOKEN})
    assert st == 200
    sources = [r["source"] for r in result["rows"]]
    assert "Oyuna başla" in sources, sources
    assert all(r["target"] == "" for r in result["rows"])
    assert "Motor: heuristic" in result["rapor"]
    assert Y.RUN_LOCK.locked() is False  # iş bitince kilit serbest


def test_bilinmeyen_saglayici_reddedilir():
    st, data = _req(BASE + "/is", "POST", {"Origin": ORIGIN, "X-Token": TOKEN, "X-Dosya-Adi": "a.apk",
                                           "X-Saglayici": "gizli-saglayici"}, _apk_bytes())
    assert st == 400 and "Desteklenmeyen" in data["hata"], (st, data)


ok("sağlık ucu jeton istemez", test_saglik_jeton_istemez)
ok("iş başlatma jeton ister", test_is_jetonsuz_reddedilir)
ok("izinsiz köken reddedilir", test_izinsiz_kokenden_reddedilir)
ok("yanlış Host (DNS yeniden bağlama) reddedilir", test_yanlis_host_reddedilir)
ok("APK olmayan dosya reddedilir", test_apk_disi_dosya_reddedilir)
ok("APK iş akışı ilerleme ve sonuç döndürür", test_is_akisi_sonuc_uretir)
ok("bilinmeyen AI sağlayıcısı reddedilir", test_bilinmeyen_saglayici_reddedilir)

SRV.shutdown()
print(f"\n{passed} test geçti.")
