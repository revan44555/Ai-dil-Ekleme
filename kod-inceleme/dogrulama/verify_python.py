"""actions_translate.py / unity_strings.py uzerindeki bulgulari dogrular (ag cagrisi sahte)."""
import contextlib
import io
import json
import sys
import tempfile
from pathlib import Path

repo = Path(sys.argv[1])
sys.path.insert(0, str(repo / "tools"))
import actions_translate as at  # noqa: E402


def section(name):
    print("\n=== " + name)


class FakeApi:
    def __init__(self):
        self.payloads = []

    def __call__(self, provider, model, system, payload):
        self.payloads.append(payload)
        items = json.loads(payload)["items"]
        return json.dumps([{"i": it["i"], "t": "TR:" + it["text"]} for it in items])


def run(name, content, encoding="utf-8"):
    fake = FakeApi()
    at.call_api = fake
    with tempfile.TemporaryDirectory() as tmp:
        src = Path(tmp) / name
        src.write_text(content, encoding=encoding)
        out = Path(tmp) / "out"
        try:
            at.process_file(src, out, provider="mistral", model="m", glossary="", tone="", max_len=0, batch_size=8)
            result = (out / name).read_bytes().decode("utf-8")
        except SystemExit as exc:
            result = "SystemExit: " + str(exc)
        except Exception as exc:  # noqa: BLE001
            result = exc.__class__.__name__ + ": " + str(exc)[:120]
    return fake.payloads, result


section("1. Noktali virgullu CSV (Turkce Excel) - robot betiginde")
payloads, result = run("tr.csv", "key;en;tr\na;Start;\nb;Stop;\n")
print("istek yukleri:", payloads)
print("cikti:", json.dumps(result, ensure_ascii=False)[:200])

section("2. UTF-16 CSV (Excel 'Unicode metin')")
try:
    payloads, result = run("u16.csv", "key,en,tr\na,Start,\n", encoding="utf-16")
    print("cikti:", result)
except Exception as exc:  # noqa: BLE001
    print("hata:", type(exc).__name__, str(exc)[:160])

section("3. Alisilmadik baslik: Anahtar,Metin")
payloads, result = run("h.csv", "Anahtar,Metin\na,Start\n")
print("istek yukleri:", payloads)

section("4. Bos kaynakli satirlar + uyari sutunu")
payloads, result = run("b.csv", "key,en,tr\na,\nb,Start\nc,Start\nd,\n")
print("istek yukleri:", payloads)
print("cikti:", json.dumps(result, ensure_ascii=False))

section("5. Basliktan fazla hucreli satir: fazlalik sessizce kayboluyor mu")
payloads, result = run("f.csv", "key,en,tr\na,Start,,EXTRA_COL_DATA\n")
print("cikti:", json.dumps(result, ensure_ascii=False))

section("6. Riva ile satir basina istek")
rows = [{"en": "Line " + str(i), "tr": ""} for i in range(5)]
at.call_api = lambda provider, model, system, payload: payload
at.translate_rows(rows, "en", "tr", provider="nvidia", model="", glossary="", tone="", max_len=0, batch_size=8)
print("batch_size=8 verilmesine ragmen paket sayisi:", len(at.build_batches(rows, 8, True)), "(5 satir)")

section("7. unity_strings: AI siniflandirmasinin bir paketi basarısızrsa")
import unity_strings as us  # noqa: E402

calls = {"n": 0}


def flaky(provider, model, system, payload):
    calls["n"] += 1
    if calls["n"] >= 2:  # 1. paket tamam, sonraki paket basarisiz
        raise at.TransientError(503, "busy")
    return json.dumps([{"i": 0, "keep": True, "category": "ui", "confidence": 0.9, "reason": "ok"}])


at.call_api = flaky
cands = [{"source": "text " + str(i), "source_path": "p", "object_type": "T", "field_path": "f", "asset_name": ""} for i in range(41)]
try:
    with contextlib.redirect_stderr(io.StringIO()):
        us.classify_candidates(cands, "mistral", "mistral-small-latest", batch_size=20)
    print("sonuc: hata vermedi")
except Exception as exc:  # noqa: BLE001
    print("hata:", type(exc).__name__, "| 1. pakette kabul edilen 20 aday kayipti:", str(exc)[:90])

section("8. unity_strings: -m/--mode parametresi kullaniliyor mu")
src = (repo / "tools" / "unity_strings.py").read_text(encoding="utf-8")
print("args.mode kullanim sayisi:", src.count("args.mode"))

section("9. python -m py_compile")
import py_compile  # noqa: E402
for f in ("actions_translate.py", "apk_strings.py", "unity_strings.py"):
    py_compile.compile(str(repo / "tools" / f), doraise=True)
print("uc betik de derleniyor")
