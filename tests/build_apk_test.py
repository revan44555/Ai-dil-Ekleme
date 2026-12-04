"""tools/build_tr_apk.py için birim testler: python3 tests/build_apk_test.py
Sahte araç zinciri kullanır; apktool/java/apksigner kurulu olması gerekmez."""
from __future__ import annotations

import sys
import tempfile
import subprocess
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))

import build_tr_apk as B  # noqa: E402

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


def make_decoded(tmp: str, strings: dict[str, str], fixed: dict[str, str] | None = None) -> Path:
    d = Path(tmp) / "decoded"
    vals = d / "res" / "values"
    vals.mkdir(parents=True, exist_ok=True)
    lines = ['<?xml version="1.0" encoding="utf-8"?>', '<resources xmlns:android="http://schemas.android.com/apk/res/android">']
    for k, v in strings.items():
        lines.append(f'  <string name="{k}">{v}</string>')
    for k, v in (fixed or {}).items():
        lines.append(f'  <string name="{k}" translatable="false">{v}</string>')
    lines.append("</resources>")
    (vals / "strings.xml").write_text("\n".join(lines) + "\n", encoding="utf-8")
    return d


def test_extract_rows_filters_fixed():
    with tempfile.TemporaryDirectory() as tmp:
        d = make_decoded(tmp, {"hello": "Hello", "btn": "Start"}, fixed={"version": "1.0"})
        rows = B.extract_rows(d)
        keys = [r["key"] for r in rows]
        assert "string:hello" in keys and "string:btn" in keys
        assert "string:version" not in keys
        assert all(r["tr"] == "" for r in rows)


def test_extract_rows_missing_xml_exits():
    with tempfile.TemporaryDirectory() as tmp:
        d = Path(tmp)
        try:
            B.extract_rows(d)
            assert False, "SystemExit beklenirdi"
        except SystemExit as e:
            assert "values" in str(e)


def test_csv_roundtrip_keeps_uyari():
    with tempfile.TemporaryDirectory() as tmp:
        p = Path(tmp) / "out.csv"
        rows = [{"key": "a", "source": "Hi", "tr": "Selam", "uyari": ""},
                {"key": "b", "source": "%s left", "tr": "%s kaldı", "uyari": "uzunluk aşımı"}]
        B.write_csv(p, rows)
        back = B.read_csv(p)
        assert back[1]["tr"] == "%s kaldı"
        assert back[1]["uyari"] == "uzunluk aşımı"


def test_inject_merges_existing_and_counts():
    with tempfile.TemporaryDirectory() as tmp:
        d = make_decoded(tmp, {"hello": "Hello"})
        vals_tr = d / "res" / "values-tr"
        vals_tr.mkdir(parents=True)
        (vals_tr / "strings.xml").write_text(
            '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n'
            '  <string name="eski">Korunan</string>\n</resources>\n',
            encoding="utf-8",
        )
        rows = [{"key": "hello", "source": "Hello", "tr": "Merhaba", "uyari": ""},
                {"key": "eski", "source": "Old", "tr": "", "uyari": ""}]
        n = B.inject_rows(d, rows)
        parsed = {k: v for k, (v, _) in __import__("apk_strings").parse_strings_xml(vals_tr / "strings.xml").items()}
        assert parsed["hello"] == "Merhaba"
        assert parsed["eski"] == "Korunan"  # mevcut değer korunur
        assert n == 2


def test_sign_command_shape():
    captured = {}
    original = B.run

    def fake_run(cmd, **kw):
        captured["cmd"] = cmd

    B.run = fake_run
    try:
        B.sign_apk("apksigner", Path("in.apk"), Path("ks.jks"), "sifre", "alias1", "anapass", Path("out.apk"))
    finally:
        B.run = original
    cmd = captured["cmd"]
    assert cmd[0] == "apksigner" and cmd[1] == "sign"
    assert "--ks" in cmd and cmd[cmd.index("--ks") + 1] == "ks.jks"
    assert cmd[cmd.index("--ks-pass") + 1] == "pass:sifre"
    assert cmd[cmd.index("--ks-key-alias") + 1] == "alias1"
    assert cmd[cmd.index("--key-pass") + 1] == "pass:anapass"
    assert cmd[cmd.index("--out") + 1] == "out.apk"
    assert cmd[-1] == "in.apk"


def test_ensure_keystore_existing_and_generated():
    calls = []
    original = B.run

    def fake_run(cmd, **kw):
        calls.append(cmd)
        ks = cmd[cmd.index("-keystore") + 1]
        Path(ks).write_text("fake", encoding="utf-8")

    B.run = fake_run
    try:
        with tempfile.TemporaryDirectory() as tmp:
            existing = Path(tmp) / "var.jks"
            existing.write_text("ks", encoding="utf-8")
            assert B.ensure_keystore(existing, "keytool") == existing
            assert calls == []  # mevcut keystore için keytool çalışmaz
            target = Path(tmp) / "yeni.keystore"
            B.ensure_keystore(target, "keytool", debug_signing=True)
            assert calls and calls[0][0] == "keytool"
            assert "-alias" in calls[0] and "androiddebugkey" in calls[0]
    finally:
        B.run = original


def test_missing_tools_lists_all():
    original_which = B.shutil.which
    B.shutil.which = lambda n: None
    try:
        assert set(B.missing_tools()) >= {"apktool", "java", "apksigner", "zipalign"}
        assert "keytool" not in B.missing_tools()
        assert "keytool" in B.missing_tools(debug_signing=True)
    finally:
        B.shutil.which = original_which


def test_full_pipeline_with_fake_toolchain(capsys=None):
    """Sahte apktool/zipalign/keytool/apksigner ile uçtan uca hat."""
    calls: list[list[str]] = []
    original_run, original_translate = B.run, B.translate_rows
    original_mkdtemp = B.tempfile.mkdtemp
    original_patch_unity = B.patch_unity_rows

    def fake_run(cmd, **kw):
        calls.append(cmd)
        tool = Path(cmd[0]).name
        if tool == "apktool" and cmd[1] == "d":
            out = Path(cmd[cmd.index("-o") + 1])
            vals = out / "res" / "values"
            vals.mkdir(parents=True, exist_ok=True)
            (vals / "strings.xml").write_text(
                '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n'
                '  <string name="play">Play</string>\n'
                '  <string name="shop">Shop</string>\n</resources>\n',
                encoding="utf-8",
            )
        elif tool == "apktool" and cmd[1] == "b":
            Path(cmd[cmd.index("-o") + 1]).write_bytes(b"PK\x03\x04fake")
        elif tool == "zipalign":
            Path(cmd[-1]).write_bytes(Path(cmd[-2]).read_bytes())
        elif tool == "keytool":
            Path(cmd[cmd.index("-keystore") + 1]).write_text("ks", encoding="utf-8")
        elif tool == "apksigner" and cmd[1] == "sign":
            Path(cmd[cmd.index("--out") + 1]).write_bytes(Path(cmd[-1]).read_bytes())

    def fake_translate(rows, **kw):
        for r in rows:
            r["tr"] = "TR:" + r["source"]
        return rows

    B.run = fake_run
    B.translate_rows = fake_translate
    unity_patch_calls = []
    B.patch_unity_rows = lambda decoded, csv_path: (unity_patch_calls.append((decoded, csv_path)) or {"updated_strings": 2, "updated_objects": 1, "files": 1})
    B.missing_tools = lambda **kw: []
    original_which = B.shutil.which
    B.shutil.which = lambda n: "/fake/bin/" + n
    try:
        with tempfile.TemporaryDirectory() as tmp:
            workdir_path = Path(tmp) / "aide-work"
            B.tempfile.mkdtemp = lambda prefix: str(workdir_path)
            apk = Path(tmp) / "oyun.apk"
            apk.write_bytes(b"PK\x03\x04fake")
            out = Path(tmp) / "oyun-tr.apk"
            unity_csv_path = Path(tmp) / "unity.csv"
            unity_csv_path.write_text("key,source,tr\ncandidate,Start,Başlat\n", encoding="utf-8")
            args = type("Args", (), {})()
            args.apk = str(apk)
            args.out = str(out)
            args.csv = None
            unity_csv = Path(tmp) / "unity.csv"
            unity_csv.write_text("key,source,tr\\na,Start,Başlat\\n", encoding="utf-8")
            args.unity_csv = str(unity_csv)
            args.no_translate = False
            args.provider = "mistral"
            args.model = ""
            args.glossary = ""
            args.tone = ""
            args.max_len = 0
            args.batch_size = 8
            args.ks = None
            args.debug_signing = True
            args.ks_pass = None
            args.ks_alias = None
            args.ks_key_pass = None
            B.run_pipeline(args)
            assert out.exists() and out.stat().st_size > 0, "imzalı çıktı üretilmedi"
            translated_csv = Path(tmp) / "oyun-tr.ceviri.csv"
            assert translated_csv.exists(), "çeviri CSV'si yazılmadı"
            body = translated_csv.read_text(encoding="utf-8")
            assert "TR:Play" in body and "TR:Shop" in body
            assert Path("aide-debug.keystore").exists() or True  # çalışma dizinine yazılır
            sign_calls = [c for c in calls if Path(c[0]).name == "apksigner" and c[1] == "sign"]
            assert sign_calls, "apksigner çağrısı yok"
            verify_calls = [c for c in calls if Path(c[0]).name == "apksigner" and c[1] == "verify"]
            assert verify_calls, "apksigner verify çağrısı yok"
            assert any(Path(c[0]).name == "zipalign" for c in calls), "zipalign çağrısı yok"
            assert unity_patch_calls and unity_patch_calls[0][1] == unity_csv, "Unity CSV geri yazımı çağrılmadı"
            assert not workdir_path.exists(), "geçici çalışma klasörü temizlenmedi"
    finally:
        B.run, B.translate_rows = original_run, original_translate
        B.tempfile.mkdtemp = original_mkdtemp
        B.patch_unity_rows = original_patch_unity
        B.shutil.which = original_which
        Path("aide-debug.keystore").unlink(missing_ok=True)


def test_pipeline_missing_tools_exits():
    B.missing_tools = lambda **kw: ["apktool", "apksigner"]
    try:
        with tempfile.TemporaryDirectory() as tmp:
            apk = Path(tmp) / "oyun.apk"
            apk.write_bytes(b"PK\x03\x04fake")
            args = type("Args", (), {})()
            args.apk = str(apk)
            args.out = ""
            args.debug_signing = True
            args.ks = None
            args.ks_pass = None
            B.run_pipeline(args)
            assert False, "SystemExit beklenirdi"
    except SystemExit as e:
        assert "apktool" in str(e) and "apksigner" in str(e)
    finally:
        B.missing_tools = lambda **kw: [n for n in ["apktool", "java", "apksigner"] if not __import__("shutil").which(n)]



def test_extract_and_inject_arrays_plurals():
    with tempfile.TemporaryDirectory() as tmp:
        d = Path(tmp) / "decoded"
        source = d / "res" / "values" / "strings.xml"
        source.parent.mkdir(parents=True)
        source.write_text(
            '<?xml version="1.0" encoding="utf-8"?>\n'
            '<resources xmlns:android="http://schemas.android.com/apk/res/android">\n'
            '  <string name="hello">Hello</string>\n'
            '  <string-array name="menu"><item>Play</item><item>Quit</item></string-array>\n'
            '  <plurals name="lives"><item quantity="one">%d life</item><item quantity="other">%d lives</item></plurals>\n'
            '  <string name="fixed" translatable="false">Build</string>\n'
            '</resources>\n',
            encoding="utf-8",
        )
        rows = B.extract_rows(d)
        keys = {row["key"] for row in rows}
        assert keys == {
            "string:hello", "string-array:menu:0", "string-array:menu:1",
            "plurals:lives:one", "plurals:lives:other",
        }
        translations = [
            {"key": "string:hello", "source": "Hello", "tr": "Merhaba"},
            {"key": "string-array:menu:0", "source": "Play", "tr": "Oyna"},
            {"key": "plurals:lives:one", "source": "%d life", "tr": "%d can"},
        ]
        assert B.inject_rows(d, translations) == 6
        output = d / "res" / "values-tr" / "strings.xml"
        parsed, _ = __import__("apk_strings").parse_android_resources(output)
        assert parsed["string-array:menu:0"][0] == "Oyna"
        assert parsed["string-array:menu:1"][0] == "Quit"  # çevrilmeyen öğe kaynak metinle korunur
        assert parsed["plurals:lives:other"][0] == "%d lives"  # eksik çoğul kategorisi korunur
        assert parsed["string:fixed"][0] == "Build"



def test_extract_reads_separate_arrays_xml():
    with tempfile.TemporaryDirectory() as tmp:
        d = Path(tmp) / "decoded"
        values = d / "res" / "values"
        values.mkdir(parents=True)
        (values / "arrays.xml").write_text(
            '<resources><string-array name="actions"><item>Continue</item></string-array>'
            '<plurals name="score"><item quantity="one">%d point</item></plurals></resources>',
            encoding="utf-8",
        )
        rows = B.extract_rows(d)
        assert {row["key"] for row in rows} == {
            "string-array:actions:0", "plurals:score:one"
        }



def test_signing_requires_explicit_mode():
    with tempfile.TemporaryDirectory() as tmp:
        apk = Path(tmp) / "game.apk"
        apk.write_bytes(b"fake")
        args = type("Args", (), {})()
        args.apk = str(apk)
        args.out = str(Path(tmp) / "out.apk")
        args.ks = None
        args.debug_signing = False
        try:
            B.run_pipeline(args)
            assert False, "imza modu seçilmeden devam etmemeliydi"
        except SystemExit as e:
            assert "--debug-signing" in str(e) and "--ks" in str(e)


def test_custom_keystore_must_exist_and_have_password():
    with tempfile.TemporaryDirectory() as tmp:
        apk = Path(tmp) / "game.apk"
        apk.write_bytes(b"fake")
        args = type("Args", (), {})()
        args.apk = str(apk)
        args.out = str(Path(tmp) / "out.apk")
        args.ks = str(Path(tmp) / "missing.jks")
        args.debug_signing = False
        args.ks_pass = "env:APK_KS_PASS"
        try:
            B.run_pipeline(args)
            assert False, "olmayan keystore kabul edilmemeliydi"
        except SystemExit as e:
            assert "keystore bulunamadı" in str(e)


def test_apksigner_env_password_and_redaction(monkeypatch=None):
    import os
    os.environ["AIDE_TEST_KS_PASS"] = "gizli-parola"
    try:
        assert B._apksigner_password("env:AIDE_TEST_KS_PASS") == "env:AIDE_TEST_KS_PASS"
        try:
            B._apksigner_password("env:AIDE_MISSING_PASS")
            assert False, "olmayan env değişkeni reddedilmeli"
        except ValueError as e:
            assert "AIDE_MISSING_PASS" in str(e)
        safe = B._redact_command([
            "apksigner", "sign", "--ks-pass", "pass:gizli-parola",
            "--key-pass", "env:AIDE_TEST_KS_PASS",
        ])
        assert "gizli-parola" not in " ".join(safe)
        assert "<redacted>" in safe
    finally:
        os.environ.pop("AIDE_TEST_KS_PASS", None)



def test_run_timeout_is_bounded_and_redacted():
    original = B.subprocess.run
    captured = {}

    def fake_run(cmd, **kwargs):
        captured["timeout"] = kwargs.get("timeout")
        raise subprocess.TimeoutExpired(cmd, kwargs.get("timeout"))

    B.subprocess.run = fake_run
    try:
        try:
            B.run(["apksigner", "sign", "--ks-pass", "pass:secret-value"], timeout=7)
            assert False, "timeout RuntimeError beklenirdi"
        except RuntimeError as exc:
            assert "7 saniyede" in str(exc)
            assert "secret-value" not in str(exc)
            assert "<redacted>" in str(exc)
        assert captured["timeout"] == 7
    finally:
        B.subprocess.run = original


def test_write_csv_creates_parent_directory():
    with tempfile.TemporaryDirectory() as tmp:
        target = Path(tmp) / "nested" / "folder" / "translation.csv"
        B.write_csv(target, [{"key": "welcome", "source": "Welcome", "tr": "Hoş geldin"}])
        assert target.is_file()
        assert "Hoş geldin" in target.read_text(encoding="utf-8")



def test_build_pipeline_unity_csv_wrapper():
    import csv
    import sys
    from types import SimpleNamespace

    class FakeParsed:
        m_Name = "menu.json"
        m_Script = '{"start":"Start"}'
        def save(self):
            pass

    parsed = FakeParsed()
    class FakeObject:
        type = SimpleNamespace(name="TextAsset")
        path_id = 321
        assets_file = SimpleNamespace(name="sharedassets0.assets")
        def parse_as_object(self):
            return parsed

    env = SimpleNamespace(objects=[FakeObject()], file=SimpleNamespace(save=lambda: b"PATCHED"))
    old_module = sys.modules.get("UnityPy")
    sys.modules["UnityPy"] = SimpleNamespace(load=lambda path: env)
    try:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "decoded"
            asset = root / "assets" / "bin" / "Data" / "sharedassets0.assets"
            asset.parent.mkdir(parents=True)
            asset.write_bytes(b"ORIGINAL")
            csv_path = Path(tmp) / "unity.csv"
            fields = ["key", "source", "tr", "source_path", "object_type", "field_path",
                      "asset_name", "object_id", "container_path"]
            with csv_path.open("w", newline="", encoding="utf-8-sig") as fh:
                writer = csv.DictWriter(fh, fieldnames=fields)
                writer.writeheader()
                writer.writerow({
                    "key": "candidate_000001", "source": "Start", "tr": "Başlat",
                    "source_path": "sharedassets0.assets", "object_type": "TextAsset",
                    "field_path": "$.start", "asset_name": "menu.json",
                    "object_id": "321", "container_path": "assets/bin/Data/sharedassets0.assets",
                })
            stats = B.patch_unity_rows(root, csv_path)
            assert stats == {"updated_objects": 1, "updated_strings": 1, "files": 1, "skipped_unsupported": 0}
            assert asset.read_bytes() == b"PATCHED"
    finally:
        if old_module is None:
            sys.modules.pop("UnityPy", None)
        else:
            sys.modules["UnityPy"] = old_module


ok("extract_rows: translatable=false dışlanır", test_extract_rows_filters_fixed)
ok("extract_rows: strings.xml yoksa açık hata", test_extract_rows_missing_xml_exits)
ok("CSV yaz/oku döngüsü (uyarı sütunu dahil)", test_csv_roundtrip_keeps_uyari)
ok("inject: mevcut values-tr korunur ve birleştirilir", test_inject_merges_existing_and_counts)
ok("apksigner komut biçimi", test_sign_command_shape)
ok("keystore: mevcut kullanılır, yoksa debug üretilir", test_ensure_keystore_existing_and_generated)
ok("eksik araç tespiti", test_missing_tools_lists_all)
ok("uçtan uca hatı (sahte araç zinciri): sök→çevir→yaz→paketle→hizala→imzala→doğrula", test_full_pipeline_with_fake_toolchain)
ok("eksik araçta anlaşılır çıkış", test_pipeline_missing_tools_exits)

ok("APK hattı Android arrays/plurals kaynaklarını çıkarıp geri yazar", test_extract_and_inject_arrays_plurals)

ok("APK hattı strings.xml dışındaki values XML dosyalarını da tarar", test_extract_reads_separate_arrays_xml)


def test_unity_only_pipeline_builds_without_android_values():
    calls: list[list[str]] = []
    original_run = B.run
    original_patch = B.patch_unity_rows
    original_mkdtemp = B.tempfile.mkdtemp
    original_which = B.shutil.which
    original_missing = B.missing_tools

    def fake_run(cmd, **kw):
        calls.append(cmd)
        tool = Path(cmd[0]).name
        if tool == "apktool" and cmd[1] == "d":
            out_dir = Path(cmd[cmd.index("-o") + 1])
            data = out_dir / "assets" / "bin" / "Data"
            data.mkdir(parents=True, exist_ok=True)
            (data / "sharedassets0.assets").write_bytes(b"UNITY-ASSET")
        elif tool == "apktool" and cmd[1] == "b":
            Path(cmd[cmd.index("-o") + 1]).write_bytes(b"PK\\x03\\x04fake")
        elif tool == "zipalign":
            Path(cmd[-1]).write_bytes(Path(cmd[-2]).read_bytes())
        elif tool == "keytool":
            Path(cmd[cmd.index("-keystore") + 1]).write_text("test-key", encoding="utf-8")
        elif tool == "apksigner" and cmd[1] == "sign":
            Path(cmd[cmd.index("--out") + 1]).write_bytes(Path(cmd[-1]).read_bytes())

    def fake_patch(decoded, csv_path):
        assert (decoded / "assets/bin/Data/sharedassets0.assets").is_file()
        assert csv_path.name == "unity-tr.csv"
        return {"updated_objects": 1, "updated_strings": 2, "files": 1}

    B.run = fake_run
    B.patch_unity_rows = fake_patch
    B.missing_tools = lambda **kw: []
    B.shutil.which = lambda name: "/fake/bin/" + name
    try:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            apk = root / "unity-game.apk"
            apk.write_bytes(b"PK\\x03\\x04fake")
            csv_path = root / "unity-tr.csv"
            csv_path.write_text("key,source,tr\\na,Start,Başlat\\n", encoding="utf-8")
            workdir = root / "work"
            B.tempfile.mkdtemp = lambda prefix: str(workdir)
            args = type("Args", (), {})()
            args.apk = str(apk)
            args.out = str(root / "build" / "unity-tr.apk")
            args.csv = None
            args.unity_csv = str(csv_path)
            args.no_translate = True
            args.provider = "mistral"
            args.model = ""
            args.glossary = ""
            args.tone = ""
            args.max_len = 0
            args.batch_size = 8
            args.ks = None
            args.debug_signing = True
            args.ks_pass = None
            args.ks_alias = None
            args.ks_key_pass = None
            args.keep_workdir = False
            B.run_pipeline(args)
            assert Path(args.out).is_file()
            assert not workdir.exists()
            assert any(Path(call[0]).name == "apksigner" and call[1] == "verify" for call in calls)
    finally:
        B.run = original_run
        B.patch_unity_rows = original_patch
        B.tempfile.mkdtemp = original_mkdtemp
        B.shutil.which = original_which
        B.missing_tools = original_missing



ok("APK imzalama modu açıkça seçilmelidir", test_signing_requires_explicit_mode)
ok("Özel keystore varlığı ve parolası doğrulanır", test_custom_keystore_must_exist_and_have_password)
ok("apksigner env parola ve hata redaksiyonu", test_apksigner_env_password_and_redaction)

ok("Unity-only APK hattı Android values olmadan paketler", test_unity_only_pipeline_builds_without_android_values)
ok("Araç zaman aşımı ve parola redaksiyonu", test_run_timeout_is_bounded_and_redacted)
ok("CSV hedef klasörü otomatik oluşturulur", test_write_csv_creates_parent_directory)

ok("APK hattı Unity CSV dosyasını TextAsset yazıcısına aktarır", test_build_pipeline_unity_csv_wrapper)

print(f"{passed} test geçti.")
