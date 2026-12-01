"""tools/ için birim testler: python3 tests/tools_test.py"""
from __future__ import annotations

import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))

import apk_strings as A  # noqa: E402
import unity_strings as U  # noqa: E402

passed = 0


def ok(name, fn):
    global passed
    try:
        fn()
        passed += 1
        print("PASS", name)
    except AssertionError as e:
        print("FAIL", name, "→", e)
        raise SystemExit(1)


def test_android_escape():
    assert A.android_escape("Merhaba Dünya") == "Merhaba Dünya"
    assert A.android_escape("Ali'nin") == "Ali\\'nin"
    assert A.android_escape('Ve "kesme"') == 'Ve \\"kesme\\"'
    assert A.android_escape("a & b <c>") == "a &amp; b &lt;c&gt;"
    assert A.android_escape("satır\nsonu") == "satır\\nsonu"
    assert A.android_escape(" x ").startswith('"')


def test_strings_xml_roundtrip():
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "values-tr" / "strings.xml"
        A.write_strings_xml(path, {"btn_start": "Başlat", "msg": "Ali oyunu", "q": 'Ve "kesme"'})
        parsed = A.parse_strings_xml(path)
        assert parsed["btn_start"] == ("Başlat", True)
        assert parsed["msg"] == ("Ali oyunu", True)
        # Android kaçışı XML kaçışı değildir: kesme işareti geri okumada \ ile korunur
        raw = path.read_text(encoding="utf-8")
        assert "Ali oyunu" in raw
        assert 'name="q">Ve \\"kesme\\"' in raw or 'Ve \\"kesme\\"' in raw


def test_android_escape_roundtrip():
    """extract→inject döngüsü birebir olmalı: yazılan değer kaçışlarıyla geri aynı okunmalı."""
    samples = {
        "a": "Merhaba 'dünya' \"test\"",
        "b": "Satır1\nSatır2",
        "c": "  boşluklu  ",
        "d": "%1$s & <b>kod</b>",
        "e": "back\\slash",
        "f": "Ali'nin oyunu",
    }
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "strings.xml"
        A.write_strings_xml(path, samples)
        parsed = {k: v for k, (v, _) in A.parse_strings_xml(path).items()}
    for k, s in samples.items():
        assert parsed[k] == s, f"{k}: {s!r} → {parsed[k]!r}"


def test_merge():
    existing = {"a": "eski", "b": "korunan"}
    merged = A.merge_translations(existing, {"a": "yeni", "c": ""})
    assert merged["a"] == "yeni"          # gelen dolu → güncelle
    assert merged["b"] == "korunan"       # gelen yok → koru
    assert "c" not in merged              # boş gelen eklenmez


def test_translatable_false():
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "strings.xml"
        path.write_text(
            '<?xml version="1.0" encoding="utf-8"?>\n'
            '<resources xmlns:android="http://schemas.android.com/apk/res/android">\n'
            '  <string name="fixed" translatable="false">1.0</string>\n'
            '  <string name="hello">Hello</string>\n'
            "</resources>\n",
            encoding="utf-8",
        )
        parsed = A.parse_strings_xml(path)
        assert parsed["fixed"][1] is False
        assert parsed["hello"][1] is True
        translatable = {k: v for k, v in parsed.items() if v[1]}
        assert list(translatable) == ["hello"]


def test_utf8_runs():
    data = b'Name\x00Welcome to the game\x00com.example.app\x00\x01\x02Play now!'
    runs = U.extract_utf8_runs(data, 4)
    assert "Welcome to the game" in runs
    assert "Play now!" in runs
    texts = [t for t in runs if U.looks_like_game_text(t)]
    assert "Welcome to the game" in texts
    assert "com.example.app" not in texts  # gürültü filtresi


def test_utf16_runs():
    text = "Ana Menü".encode("utf-16-le")
    data = b"\x00\x00\x00" + text + b"\x00\x00\x00"
    runs = U.extract_utf16le_runs(data, 4)
    assert any("Ana" in r for r in runs)


ok("android_escape", test_android_escape)
ok("strings.xml yaz/oku döngüsü", test_strings_xml_roundtrip)
ok("android_escape extract→inject round-trip", test_android_escape_roundtrip)
ok("çeviri birleştirme", test_merge)
ok("translatable=false dışlanır", test_translatable_false)
ok("UTF-8 metin taraması", test_utf8_runs)
ok("UTF-16LE metin taraması", test_utf16_runs)

print(f"\n{passed} test geçti.")
