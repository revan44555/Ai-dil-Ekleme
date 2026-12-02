#!/usr/bin/env python3
"""Kanıt raporu üretir: AGENTS.md'deki KANIT kuralının tek komutluk aracı.

Çıktı bölümleri: commit, diff, kod değişikliği özeti, test sonuçları, CI check-run'ları.
Bölümlerden herhangi biri toplanamazsa raporda açıkça 'görülemedi' yazar; uydurmaz.

Örnek:
  python3 tools/kanit.py
  python3 tools/kanit.py --sha aaa7de7 --repo revan44555/Ai-dil-Ekleme
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys

JS_TESTS = ["tests/dom.test.js", "tests/parsers.test.js", "tests/session.test.js",
            "tests/suffix.test.js", "tests/translate.test.js", "tests/utils.test.js"]
PY_TESTS = ["tests/tools_test.py", "tests/actions_test.py", "tests/build_apk_test.py",
            "tests/kanit_test.py"]


def _run(cmd: list[str], timeout: float = 120) -> str | None:
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
        return proc.stdout if proc.returncode == 0 else None
    except (OSError, subprocess.TimeoutExpired):
        return None


def collect_commit() -> str | None:
    return _run(["git", "log", "-1", "--format=%h %s"])


def collect_push_range() -> str | None:
    return _run(["git", "log", "--oneline", "origin/main..HEAD"])


def collect_diff_stat() -> str | None:
    return _run(["git", "diff", "--stat", "HEAD"])


def collect_tests() -> list[tuple[str, str]]:
    """(komut, sonuc) listesi; sonuç ham pass/fail satırlarıdır, koşulamazsa 'görülemedi'."""
    out: list[tuple[str, str]] = []
    for t in JS_TESTS:
        out.append((f"node --test {t}", _run(["node", "--test", t]) or "görülemedi (komut başarısız)"))
    for t in PY_TESTS:
        out.append((f"python3 {t}", _run([sys.executable, t]) or "görülemedi (komut başarısız)"))
    return out


def collect_ci(repo: str, sha: str) -> str:
    raw = _run(["gh", "api", f"repos/{repo}/commits/{sha}/check-runs"], timeout=30)
    if raw is None:
        return "görülemedi (gh CLI yanıtı alınamadı)"
    try:
        data = json.loads(raw)
        runs = data.get("check_runs", [])
        if not runs:
            return "görülemedi (check-run henüz yok)"
        return "\n".join(
            f"{r['name']} | {r['status']} | {r.get('conclusion') or '-'}" for r in runs
        )
    except (ValueError, KeyError, TypeError):
        return "görülemedi (API yanıtı çözümlenemedi)"


def format_report(commit: str | None, push_range: str | None, diff: str | None,
                  tests: list[tuple[str, str]], ci: str) -> str:
    lines = ["## KANIT RAPORU", ""]
    lines.append("### Commit kanıtı")
    lines.append("```")
    lines.append(commit if commit else "görülemedi (git yok veya commit yok — çalışma dizini temiz değil)")
    lines.append("```")
    lines.append("")
    if push_range and push_range.strip():
        lines.append("### Push bekleyen commit'ler (origin/main..HEAD)")
        lines.append("```")
        lines.append(push_range.rstrip())
        lines.append("```")
        lines.append("")
    lines.append("### Çalışma dizini farkı (git diff --stat)")
    lines.append("```")
    lines.append(diff if diff and diff.strip() else "(temiz — tüm değişiklikler commit'lenmiş)")
    lines.append("```")
    lines.append("")
    lines.append("### Test kanıtı")
    for cmd, result in tests:
        lines.append(f"- `{cmd}`")
        last = [l for l in result.strip().splitlines() if l.strip()]
        summary = last[-1] if last else "görülemedi"
        lines.append(f"  - {summary}")
    lines.append("")
    lines.append("### CI kanıtı (check-runs)")
    lines.append("```")
    lines.append(ci)
    lines.append("```")
    return "\n".join(lines) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--repo", default="revan44555/Ai-dil-Ekleme", help="owner/repo (CI sorgusu için)")
    parser.add_argument("--sha", default="HEAD", help="CI sorgulanacak commit")
    parser.add_argument("--no-tests", action="store_true", help="testleri koşmadan yalnızca git/CI kanıtı")
    args = parser.parse_args()

    sha_raw = _run(["git", "rev-parse", "--short", args.sha]) if args.sha == "HEAD" else args.sha
    sha = (sha_raw or args.sha).strip()
    commit = collect_commit()
    push_range = collect_push_range()
    diff = collect_diff_stat()
    tests = [] if args.no_tests else collect_tests()
    ci = collect_ci(args.repo, sha) if sha and sha != "HEAD" else "görülemedi (push edilmemiş commit; SHA verin: --sha)"
    print(format_report(commit, push_range, diff, tests, ci))


if __name__ == "__main__":
    main()
