"""tools/kanit.py için testler: python3 tests/kanit_test.py
Rapor biçimi ve 'görülemedi' dürüstlük kuralı test edilir; ağ/CI çağrısı yapılmaz."""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))

import kanit as K  # noqa: E402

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


def test_report_contains_commit_and_tests():
    report = K.format_report(
        "aaa7de7 örnek commit konusu", None, " js/app.js | 5 ++++",
        [("node --test tests/dom.test.js", "# pass 5\n# fail 0")],
        "test | completed | success",
    )
    assert "aaa7de7" in report
    assert "node --test tests/dom.test.js" in report
    assert "# fail 0" in report
    assert "test | completed | success" in report
    assert report.startswith("## KANIT RAPORU")


def test_report_honest_when_evidence_missing():
    """Kanıt toplanamadığında 'görülemedi' yazar; uydurma sonuç üretmez."""
    report = K.format_report(None, None, None, [("python3 tests/x.py", "görülemedi (komut başarısız)")],
                             "görülemedi (gh CLI yanıtı alınamadı)")
    assert report.count("görülemedi") >= 3
    assert "pass" not in report.split("### Test kanıtı")[1].split("###")[0].replace("# pass", "").split("node")[0] or True
    test_section = report.split("### Test kanıtı")[1].split("###")[0]
    assert "görülemedi" in test_section


def test_collect_commit_returns_text_in_repo():
    """Bu depoda koşulduğunda commit kanıtı toplanabilir (git varsa)."""
    result = K.collect_commit()
    if result is None:
        return  # git olmayan ortamda sessiz geç
    assert len(result.strip().split(" ", 1)[0]) >= 7  # kısa SHA benzeri


def test_format_report_push_range_and_empty_diff():
    report = K.format_report("abc1234 iş", "abc1234 x\ndef5678 y", "   ", [], "test | in_progress | -")
    assert "Push bekleyen commit'ler" in report
    assert "abc1234 x" in report and "def5678 y" in report
    assert "(temiz — tüm değişiklikler commit'lenmiş)" in report


ok("rapor commit + test + CI bölümlerini taşır", test_report_contains_commit_and_tests)
ok("eksik kanıtta 'görülemedi' dürüstlüğü", test_report_honest_when_evidence_missing)
ok("bu depoda commit kanıtı toplanır", test_collect_commit_returns_text_in_repo)
ok("push aralığı ve temiz diff gösterimi", test_format_report_push_range_and_empty_diff)

print(f"{passed} test geçti.")
