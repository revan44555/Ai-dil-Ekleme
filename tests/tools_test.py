"""tools/ için birim testler: python3 tests/tools_test.py"""
from __future__ import annotations

import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))

import apk_strings as A  # noqa: E402
import csv_guard as G  # noqa: E402
import xml.etree.ElementTree as ET  # noqa: E402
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



def test_android_array_and_plurals_roundtrip():
    with tempfile.TemporaryDirectory() as tmp:
        source = Path(tmp) / "values" / "strings.xml"
        source.parent.mkdir(parents=True)
        source.write_text(
            '<?xml version="1.0" encoding="utf-8"?>\n'
            '<resources xmlns:android="http://schemas.android.com/apk/res/android">\n'
            '  <string name="title">Welcome</string>\n'
            '  <string-array name="menu"><item>Play</item><item>Settings</item></string-array>\n'
            '  <plurals name="coins"><item quantity="one">%d coin</item><item quantity="other">%d coins</item></plurals>\n'
            '  <string-array name="fixed" android:translatable="false"><item>Internal</item></string-array>\n'
            '</resources>\n',
            encoding="utf-8",
        )
        values, metadata = A.parse_android_resources(source)
        assert values["string:title"] == ("Welcome", True)
        assert values["string-array:menu:0"] == ("Play", True)
        assert values["string-array:menu:1"] == ("Settings", True)
        assert values["plurals:coins:one"] == ("%d coin", True)
        assert values["plurals:coins:other"] == ("%d coins", True)
        assert values["string-array:fixed:0"] == ("Internal", False)

        translated = {
            "string:title": "Hoş geldin",
            "string-array:menu:0": "Oyna",
            "string-array:menu:1": "Ayarlar",
            "plurals:coins:one": "%d jeton",
            "plurals:coins:other": "%d jeton",
        }
        target = Path(tmp) / "values-tr" / "strings.xml"
        fallback = {key: value for key, (value, _translatable) in values.items()}
        complete = A.merge_resource_translations(fallback, translated)
        A.write_android_resources(target, complete, metadata)
        parsed, _ = A.parse_android_resources(target)
        expected = {**translated, "string-array:fixed:0": "Internal"}
        assert {key: value[0] for key, value in parsed.items()} == expected


def test_android_resource_legacy_string_key():
    with tempfile.TemporaryDirectory() as tmp:
        source = Path(tmp) / "strings.xml"
        source.write_text('<resources><string name="start">Start</string></resources>', encoding="utf-8")
        values, metadata = A.parse_android_resources(source)
        assert "string:start" in values
        assert metadata["string:start"] == ("string", "start", "")

ok("android_escape", test_android_escape)
ok("strings.xml yaz/oku döngüsü", test_strings_xml_roundtrip)
ok("android_escape extract→inject round-trip", test_android_escape_roundtrip)
ok("çeviri birleştirme", test_merge)
ok("translatable=false dışlanır", test_translatable_false)
ok("UTF-8 metin taraması", test_utf8_runs)
ok("UTF-16LE metin taraması", test_utf16_runs)


def test_recursive_unity_fields():
    collector = U.CandidateCollector()
    U._recursive_strings(
        {"m_Name": "QuestAsset", "Dialogue": {"intro": "Welcome, hero!"},
         "lines": ["Defeat the dragon", "Return to camp"], "m_GameObject": "not text"},
        collector, "sharedassets0.assets", "MonoBehaviour", "$", "QuestAsset"
    )
    values = {row["source"] for row in collector.rows}
    assert "Welcome, hero!" in values
    assert "Defeat the dragon" in values
    assert "Return to camp" in values
    assert "QuestAsset" not in values
    assert all(row["object_type"] == "MonoBehaviour" for row in collector.rows)


def test_unitypy_textasset_and_monobehaviour():
    from types import SimpleNamespace
    import sys

    class FakeObject:
        def __init__(self, type_name, parsed):
            self.type = SimpleNamespace(name=type_name)
            self.path_id = 456
            self.assets_file = SimpleNamespace(name="sharedassets0.assets", unity_version="2022.3")
            self.parsed = parsed
        def peek_name(self):
            return "sample"
        def parse_as_object(self):
            return self.parsed
        def parse_as_dict(self):
            return self.parsed

    fake_env = SimpleNamespace(objects=[
        FakeObject("TextAsset", SimpleNamespace(
            m_Name="dialogue", m_Script='{"intro":"Welcome to the kingdom"}'
        )),
        FakeObject("MonoBehaviour", {
            "m_Name": "QuestTable",
            "dialogue": {"line": "Defeat the dragon"},
            "items": ["Health potion", "Mana potion"],
            "m_GameObject": {"name": "ignored"},
        }),
    ], files={})
    old_module = sys.modules.get("UnityPy")
    sys.modules["UnityPy"] = SimpleNamespace(load=lambda path: fake_env)
    try:
        collector = U.CandidateCollector()
        stats = {}
        U.extract_with_unitypy(Path("sharedassets0.assets"), collector, stats)
    finally:
        if old_module is None:
            sys.modules.pop("UnityPy", None)
        else:
            sys.modules["UnityPy"] = old_module
    texts = {row["source"] for row in collector.rows}
    assert "Welcome to the kingdom" in texts
    assert "Defeat the dragon" in texts
    assert "Health potion" in texts
    assert "QuestTable" not in texts
    assert stats["unitypy_objects"] == 2
    textasset_row = next(row for row in collector.rows if row["object_type"] == "TextAsset")
    assert textasset_row["object_id"] == "456"
    assert textasset_row["container_path"] == "sharedassets0.assets"


def test_ai_candidate_classification():
    import json
    from types import SimpleNamespace

    fake_translator = SimpleNamespace(
        PROVIDERS={"mistral": ("https://example.invalid", "mistral-small-latest", "MISTRAL_API_KEY")},
        list_models=lambda provider: [],
        call_api=lambda provider, model, system, payload: json.dumps([
            {"i": 0, "keep": True, "category": "dialogue", "confidence": 0.97, "reason": "Oyuncuya hitap ediyor"},
            {"i": 1, "keep": False, "category": "noise", "confidence": 0.99, "reason": "Teknik sembol"},
        ]),
        extract_json_array=json.loads,
    )
    original = U._load_actions_translate
    U._load_actions_translate = lambda: fake_translator
    try:
        rows = [
            {"key": "a", "source": "Welcome, hero!", "source_path": "assets/dialogue.json"},
            {"key": "b", "source": "UnityEngine.Transform", "source_path": "Managed.dll"},
        ]
        selected, model, stats = U.classify_candidates(rows, "mistral", "", batch_size=2, min_confidence=0.6)
    finally:
        U._load_actions_translate = original
    assert model == "mistral-small-latest"
    assert len(selected) == 1
    assert selected[0]["source"] == "Welcome, hero!"
    assert selected[0]["category"] == "dialogue"
    assert stats == {"kept": 1, "rejected": 1, "unclassified": 0}


def test_riva_resolves_to_chat_model():
    from types import SimpleNamespace
    fake_translator = SimpleNamespace(
        PROVIDERS={"nvidia": ("https://example.invalid", "nvidia/riva-translate-4b-instruct-v2", "NVIDIA_API_KEY")},
        list_models=lambda provider: ["nvidia/riva-translate-4b-instruct-v2", "moonshotai/kimi-k3.1-pro"],
    )
    assert U.resolve_ai_model("nvidia", "", fake_translator) == "moonshotai/kimi-k3.1-pro"


def test_extended_csv_metadata():
    import csv
    import tempfile
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "out.csv"
        U.write_csv([{
            "key": "a", "source": "Start", "tr": "Başlat",
            "source_path": "assets/sharedassets0.assets",
            "object_type": "TextAsset", "field_path": "$.button",
            "object_id": "101", "container_path": "assets/sharedassets0.assets",
            "category": "ui", "confidence": "0.98",
        }], path)
        with path.open(newline="", encoding="utf-8-sig") as fh:
            row = next(csv.DictReader(fh))
        assert row["source"] == "Start"
        assert row["tr"] == "Başlat"
        assert row["object_type"] == "TextAsset"
        assert row["category"] == "ui"
        assert row["object_id"] == "101"
        assert row["container_path"] == "assets/sharedassets0.assets"



def test_unity_textasset_json_writeback():
    import json
    from types import SimpleNamespace

    class FakeParsed:
        def __init__(self):
            self.m_Name = "dialogue.json"
            self.m_Script = '{"intro": "Welcome", "items": ["Start"]}\n'
            self.saved = False
        def save(self):
            self.saved = True

    parsed = FakeParsed()
    class FakeObject:
        type = SimpleNamespace(name="TextAsset")
        path_id = 123
        assets_file = SimpleNamespace(name="sharedassets0.assets")
        def parse_as_object(self):
            return parsed

    fake_env = SimpleNamespace(objects=[FakeObject()], file=SimpleNamespace(save=lambda: b"UNITY-SAVED"))
    old_module = sys.modules.get("UnityPy")
    sys.modules["UnityPy"] = SimpleNamespace(load=lambda path: fake_env)
    try:
        with tempfile.TemporaryDirectory() as tmp:
            asset = Path(tmp) / "sharedassets0.assets"
            asset.write_bytes(b"ORIGINAL")
            stats = U.apply_textasset_file(asset, [{
                "object_type": "TextAsset", "object_id": "123",
                "source_path": "sharedassets0.assets", "asset_name": "dialogue.json",
                "field_path": "$.intro", "source": "Welcome", "tr": "Hoş geldin",
            }])
            assert stats == {"updated_objects": 1, "updated_strings": 1}
            assert parsed.saved is True
            assert json.loads(parsed.m_Script)["intro"] == "Hoş geldin"
            assert asset.read_bytes() == b"UNITY-SAVED"
    finally:
        if old_module is None:
            sys.modules.pop("UnityPy", None)
        else:
            sys.modules["UnityPy"] = old_module


def test_unity_textasset_writeback_rejects_stale_source_without_output():
    from types import SimpleNamespace

    class FakeParsed:
        m_Name = "dialogue.json"
        m_Script = '{"intro":"Welcome"}'
        def save(self):
            raise AssertionError("stale source must not save")

    parsed = FakeParsed()
    class FakeObject:
        type = SimpleNamespace(name="TextAsset")
        path_id = 77
        assets_file = SimpleNamespace(name="sharedassets0.assets")
        def parse_as_object(self):
            return parsed

    fake_env = SimpleNamespace(objects=[FakeObject()], file=SimpleNamespace(save=lambda: b"SHOULD-NOT-SAVE"))
    old_module = sys.modules.get("UnityPy")
    sys.modules["UnityPy"] = SimpleNamespace(load=lambda path: fake_env)
    try:
        with tempfile.TemporaryDirectory() as tmp:
            asset = Path(tmp) / "sharedassets0.assets"
            asset.write_bytes(b"ORIGINAL")
            try:
                U.apply_textasset_file(asset, [{
                    "object_type": "TextAsset", "object_id": "77",
                    "source_path": "sharedassets0.assets", "asset_name": "dialogue.json",
                    "field_path": "$.intro", "source": "Not the source", "tr": "Türkçe",
                }])
                assert False, "stale source must be rejected"
            except ValueError as exc:
                assert "kaynak metni değişmiş" in str(exc)
            assert asset.read_bytes() == b"ORIGINAL"
    finally:
        if old_module is None:
            sys.modules.pop("UnityPy", None)
        else:
            sys.modules["UnityPy"] = old_module


def test_unity_textasset_plain_text_line_writeback():
    from types import SimpleNamespace

    class FakeParsed:
        m_Name = "story.txt"
        m_Script = "  Hello  \r\nWorld\n"
        def save(self):
            self.saved = True

    parsed = FakeParsed()
    class FakeObject:
        type = SimpleNamespace(name="TextAsset")
        path_id = 88
        assets_file = SimpleNamespace(name="dialogue.assets")
        def parse_as_object(self):
            return parsed

    fake_env = SimpleNamespace(objects=[FakeObject()], file=SimpleNamespace(save=lambda: b"PATCHED"))
    old_module = sys.modules.get("UnityPy")
    sys.modules["UnityPy"] = SimpleNamespace(load=lambda path: fake_env)
    try:
        with tempfile.TemporaryDirectory() as tmp:
            asset = Path(tmp) / "dialogue.assets"
            asset.write_bytes(b"ORIGINAL")
            stats = U.apply_textasset_file(asset, [{
                "object_type": "TextAsset", "object_id": "88",
                "source_path": "dialogue.assets", "asset_name": "story.txt",
                "field_path": "line[2]", "source": "World", "tr": "Dünya",
            }])
            assert stats["updated_strings"] == 1
            assert parsed.m_Script == "  Hello  \r\nDünya\n"
    finally:
        if old_module is None:
            sys.modules.pop("UnityPy", None)
        else:
            sys.modules["UnityPy"] = old_module



def test_unity_textasset_patch_resolves_decoded_apk_member():
    from types import SimpleNamespace

    class FakeParsed:
        m_Name = "menu.json"
        m_Script = '{"start":"Start"}'
        def save(self):
            pass

    parsed = FakeParsed()
    class FakeObject:
        type = SimpleNamespace(name="TextAsset")
        path_id = 9
        assets_file = SimpleNamespace(name="sharedassets0.assets")
        def parse_as_object(self):
            return parsed

    env = SimpleNamespace(objects=[FakeObject()], file=SimpleNamespace(save=lambda: b"REPACKED"))
    old_module = sys.modules.get("UnityPy")
    sys.modules["UnityPy"] = SimpleNamespace(load=lambda path: env)
    try:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            asset = root / "assets" / "bin" / "Data" / "sharedassets0.assets"
            asset.parent.mkdir(parents=True)
            asset.write_bytes(b"ORIGINAL")
            stats = U.patch_textasset_rows(root, [{
                "object_type": "TextAsset", "object_id": "9",
                "source_path": "sharedassets0.assets", "asset_name": "menu.json",
                "container_path": "assets/bin/Data/sharedassets0.assets",
                "field_path": "$.start", "source": "Start", "tr": "Başlat",
            }])
            assert stats == {"updated_objects": 1, "updated_strings": 1, "files": 1, "skipped_unsupported": 0}
            assert asset.read_bytes() == b"REPACKED"
    finally:
        if old_module is None:
            sys.modules.pop("UnityPy", None)
        else:
            sys.modules["UnityPy"] = old_module


def test_unity_textasset_patch_rejects_path_traversal():
    with tempfile.TemporaryDirectory() as tmp:
        try:
            U.patch_textasset_rows(Path(tmp), [{
                "object_type": "TextAsset", "object_id": "9",
                "source_path": "sharedassets0.assets", "asset_name": "menu.json",
                "container_path": "../outside.assets",
                "field_path": "$.start", "source": "Start", "tr": "Başlat",
            }])
            assert False, "path traversal reddedilmeliydi"
        except ValueError as exc:
            assert "güvenli olmayan" in str(exc)



def test_unitypy_apk_nested_asset_keeps_real_container_path():
    import zipfile
    from types import SimpleNamespace

    class FakeParsed:
        m_Name = "dialogue.json"
        m_Script = '{"hello":"Welcome"}'

    class FakeObject:
        type = SimpleNamespace(name="TextAsset")
        path_id = 456
        assets_file = SimpleNamespace(name="sharedassets0.assets")
        def peek_name(self):
            return "dialogue.json"
        def parse_as_object(self):
            return FakeParsed()

    root_env = SimpleNamespace(objects=[], files={}, typetree_generator=None)
    nested_env = SimpleNamespace(objects=[FakeObject()], files={})
    old_module = sys.modules.get("UnityPy")
    sys.modules["UnityPy"] = SimpleNamespace(
        load=lambda source: root_env if isinstance(source, str) else nested_env
    )
    try:
        with tempfile.TemporaryDirectory() as tmp:
            apk = Path(tmp) / "game.apk"
            with zipfile.ZipFile(apk, "w") as archive:
                archive.writestr("assets/bin/Data/sharedassets0.assets", b"UNITY-DATA")
            collector = U.CandidateCollector()
            stats = {"unitypy_objects": 0, "unitypy_errors": 0, "unitypy_nested_files": 0}
            U.extract_with_unitypy(apk, collector, stats)
            row = next(row for row in collector.rows if row["object_type"] == "TextAsset")
            assert row["container_path"] == "assets/bin/Data/sharedassets0.assets"
            assert row["object_id"] == "456"
            assert stats["unitypy_nested_files"] == 1
    finally:
        if old_module is None:
            sys.modules.pop("UnityPy", None)
        else:
            sys.modules["UnityPy"] = old_module



def test_unity_textasset_patch_skips_bundle_and_writes_standalone_assets():
    from types import SimpleNamespace

    class FakeParsed:
        m_Name = "menu.json"
        m_Script = '{"start":"Start"}'
        def save(self):
            pass

    parsed = FakeParsed()
    class FakeObject:
        type = SimpleNamespace(name="TextAsset")
        path_id = 9
        assets_file = SimpleNamespace(name="sharedassets0.assets")
        def parse_as_object(self):
            return parsed

    env = SimpleNamespace(objects=[FakeObject()], file=SimpleNamespace(save=lambda: b"REPACKED"))
    old_module = sys.modules.get("UnityPy")
    sys.modules["UnityPy"] = SimpleNamespace(load=lambda path: env)
    try:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            asset = root / "assets" / "bin" / "Data" / "sharedassets0.assets"
            asset.parent.mkdir(parents=True)
            asset.write_bytes(b"ORIGINAL")
            rows = [
                {
                    "object_type": "TextAsset", "object_id": "9",
                    "source_path": "sharedassets0.assets", "asset_name": "menu.json",
                    "container_path": "assets/bin/Data/sharedassets0.assets",
                    "field_path": "$.start", "source": "Start", "tr": "Başlat",
                },
                {
                    "object_type": "TextAsset", "object_id": "10",
                    "source_path": "menu.bundle", "asset_name": "bundle-menu.json",
                    "container_path": "assets/aa/menu.bundle",
                    "field_path": "$.start", "source": "Start", "tr": "Başlat",
                },
            ]
            stats = U.patch_textasset_rows(root, rows)
            assert stats == {
                "updated_objects": 1, "updated_strings": 1,
                "files": 1, "skipped_unsupported": 1,
            }
            assert asset.read_bytes() == b"REPACKED"
    finally:
        if old_module is None:
            sys.modules.pop("UnityPy", None)
        else:
            sys.modules["UnityPy"] = old_module


ok("Unity nesne alanlarında özyinelemeli metin toplama", test_recursive_unity_fields)
ok("UnityPy TextAsset ve MonoBehaviour ayrıştırma", test_unitypy_textasset_and_monobehaviour)
ok("AI oyun metni sınıflandırması", test_ai_candidate_classification)
ok("Riva yerine analiz modeli seçimi", test_riva_resolves_to_chat_model)
ok("genişletilmiş CSV kaynak metaverisi", test_extended_csv_metadata)



ok("Android string-array/plurals çıkarma ve geri yazma", test_android_array_and_plurals_roundtrip)
ok("Android kaynak anahtarı uyumluluğu", test_android_resource_legacy_string_key)


def test_unity_textasset_writeback_matches_extracted_zip_path():
    from types import SimpleNamespace

    class FakeParsed:
        m_Name = "menu.json"
        m_Script = '{"menu-title":"Start"}'
        def save(self):
            pass

    parsed = FakeParsed()

    class FakeObject:
        type = SimpleNamespace(name="TextAsset")
        path_id = 101
        assets_file = SimpleNamespace(name="/tmp/decoded/assets/bin/Data/sharedassets0.assets")
        def parse_as_object(self):
            return parsed

    env = SimpleNamespace(
        objects=[FakeObject()],
        file=SimpleNamespace(save=lambda: b"REPACKED"),
    )
    old_module = sys.modules.get("UnityPy")
    sys.modules["UnityPy"] = SimpleNamespace(load=lambda path: env)
    try:
        with tempfile.TemporaryDirectory() as tmp:
            asset = Path(tmp) / "assets" / "bin" / "Data" / "sharedassets0.assets"
            asset.parent.mkdir(parents=True)
            asset.write_bytes(b"ORIGINAL")
            result = U.apply_textasset_file(asset, [{
                "object_type": "TextAsset",
                "object_id": "101",
                "source_path": "assets/bin/Data/sharedassets0.assets",
                "asset_name": "menu.json",
                "field_path": '$["menu-title"]',
                "source": "Start",
                "tr": "Başlat",
            }])
            assert result == {"updated_objects": 1, "updated_strings": 1}
            assert parsed.m_Script == '{"menu-title": "Başlat"}'
            assert asset.read_bytes() == b"REPACKED"
    finally:
        if old_module is None:
            sys.modules.pop("UnityPy", None)
        else:
            sys.modules["UnityPy"] = old_module


def test_unity_textasset_extract_uses_nested_apk_member_path():
    from types import SimpleNamespace

    parsed = SimpleNamespace(m_Name="lines.txt", m_Script="Hello")
    obj = SimpleNamespace(
        type=SimpleNamespace(name="TextAsset"),
        path_id=55,
        assets_file=SimpleNamespace(name="hash-of-bytes"),
        peek_name=lambda: "lines.txt",
        parse_as_object=lambda: parsed,
    )
    env = SimpleNamespace(objects=[obj])
    collector = U.CandidateCollector()
    U._extract_unity_environment(
        env, "assets/bin/Data/sharedassets0.assets", collector,
        {"unitypy_objects": 0, "unitypy_errors": 0},
    )
    assert collector.rows, f"aday bulunamadı; collector={collector.rows!r}"
    assert collector.rows[0]["source_path"] == "sharedassets0.assets", f"source_path={collector.rows[0]!r}"
    assert collector.rows[0]["container_path"] == "assets/bin/Data/sharedassets0.assets", f"container_path={collector.rows[0]!r}"




def test_unitypy_apk_extract_retains_actual_archive_member_path():
    from types import SimpleNamespace

    parsed = SimpleNamespace(m_Name="dialogue.txt", m_Script="Welcome home")
    obj = SimpleNamespace(
        type=SimpleNamespace(name="TextAsset"),
        path_id=900,
        assets_file=SimpleNamespace(name="opaque-bytes-stream"),
        peek_name=lambda: "dialogue.txt",
        parse_as_object=lambda: parsed,
    )
    root_env = SimpleNamespace(objects=[], files={})
    nested_env = SimpleNamespace(objects=[obj], files={})

    old_module = sys.modules.get("UnityPy")
    sys.modules["UnityPy"] = SimpleNamespace(
        load=lambda value: root_env if isinstance(value, str) else nested_env
    )
    try:
        with tempfile.TemporaryDirectory() as tmp:
            apk = Path(tmp) / "test.apk"
            with __import__("zipfile").ZipFile(apk, "w") as archive:
                archive.writestr("assets/bin/Data/sharedassets0.assets", b"fake-unity")
            collector = U.CandidateCollector()
            stats = {
                "heuristic_files": 0, "scanned_bytes": 0, "skipped_large": 0,
                "read_errors": 0, "unitypy_objects": 0, "unitypy_errors": 0,
            }
            U.extract_with_unitypy(apk, collector, stats)
            assert len(collector.rows) == 1
            row = collector.rows[0]
            assert row["source_path"] == "sharedassets0.assets"
            assert row["container_path"] == "assets/bin/Data/sharedassets0.assets"
            assert row["object_id"] == "900"
            assert stats["unitypy_nested_files"] == 1
    finally:
        if old_module is None:
            sys.modules.pop("UnityPy", None)
        else:
            sys.modules["UnityPy"] = old_module




def test_unity_textasset_writeback_rejects_bundle_repack():
    with tempfile.TemporaryDirectory() as tmp:
        bundle = Path(tmp) / "data.bundle"
        bundle.write_bytes(b"UNITY-BUNDLE")
        try:
            U.apply_textasset_file(bundle, [{
                "object_type": "TextAsset",
                "object_id": "1",
                "source_path": "data.bundle",
                "asset_name": "strings.json",
                "field_path": "$.start",
                "source": "Start",
                "tr": "Başlat",
            }])
            assert False, ".bundle dosyasına desteklenmeyen yeniden paketleme yapılmamalıydı"
        except ValueError as exc:
            assert "yalnızca bağımsız unity .assets" in str(exc).lower()


ok("Unity bundle yeniden paketleme sınırı", test_unity_textasset_writeback_rejects_bundle_repack)
ok("Unity TextAsset JSON geri yazımı", test_unity_textasset_json_writeback)
ok("Unity TextAsset kaynak uyuşmazlığında yazmayı durdurur", test_unity_textasset_writeback_rejects_stale_source_without_output)
ok("Unity TextAsset TXT satır geri yazımı", test_unity_textasset_plain_text_line_writeback)

ok("Unity APK dosya yolu ile TextAsset eşleştirme", test_unity_textasset_patch_resolves_decoded_apk_member)
ok("Unity CSV path traversal koruması", test_unity_textasset_patch_rejects_path_traversal)
ok("UnityPy kaynak yolu ZIP→apktool eşleşmesi", test_unity_textasset_writeback_matches_extracted_zip_path)
ok("Unity iç içe .assets dosya yolu metadata koruması", test_unity_textasset_extract_uses_nested_apk_member_path)
ok("Unity APK ZIP üyesi yolu geri yazma için korunur", test_unitypy_apk_extract_retains_actual_archive_member_path)

ok("Unity APK taramasında gerçek ZIP üye yolu korunur", test_unitypy_apk_nested_asset_keeps_real_container_path)

ok("Unity bundle salt okunur kalırken bağımsız .assets yazılır", test_unity_textasset_patch_skips_bundle_and_writes_standalone_assets)

def test_csv_guard_formula_cells():
    assert G.csv_safe("=1+1") == "'=1+1"
    assert G.csv_safe("@SUM(A1)") == "'@SUM(A1)"
    assert G.csv_safe("+Ok") == "'+Ok"
    assert G.csv_safe("-HYPERLINK") == "'-HYPERLINK"
    assert G.csv_safe("-10 altın") == "-10 altın"
    assert G.csv_safe("Merhaba") == "Merhaba"
    assert G.csv_safe(None) == ""
    assert G.csv_safe(42) == "42"


def test_strings_xml_key_cannot_inject_attributes():
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "strings.xml"
        A.write_strings_xml(path, {'bad" x="y': "Merhaba", "ok": "Tamam"})
        root = ET.parse(path).getroot()
        names = [el.attrib for el in root]
        assert names == [{"name": 'bad" x="y'}, {"name": "ok"}], names


ok("CSV formül hücreleri nötrleştirilir", test_csv_guard_formula_cells)
ok("strings.xml anahtarı öznitelik enjekte edemez", test_strings_xml_key_cannot_inject_attributes)

print(f"\n{passed} test geçti.")
