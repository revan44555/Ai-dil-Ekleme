#!/usr/bin/env python3
"""Unity oyun verilerinden metin çıkarma (v3, sezgisel).

Desteklenen kaynaklar:
  il2cpp : assets/bin/Data/Managed/Metadata/global-metadata.dat → string havuzu
  mono   : Assembly-CSharp.dll → UTF-16LE kullanıcı stringleri (#US yığını dahil)
  dosya  : herhangi bir veri dosyasında UTF-8 / UTF-16LE düz metin taraması

Çıktı, web aracına yüklenebilir CSV'dir (key,source,tr). Bu araç SEZGİSEL'dir:
çıkan metinler gürültü içerebilir; oyun koduna bağlı metinler elle ayıklanmalıdır.

Yalnızca kendi oyunlarınız veya izin aldığınız içerikler için kullanın.

Örnekler:
  python3 tools/unity_strings.py extract oyun.apk -o metinler.csv
  python3 tools/unity_strings.py extract Assembly-CSharp.dll -m mono -o metinler.csv
"""
from __future__ import annotations

import argparse
import csv
import re
import sys
import zipfile
from pathlib import Path

PRINTABLE_UTF8 = re.compile(rb"[\x20-\x7E\xc3][\x20-\x7E\x80-\xbf]{3,}")
NOISE = re.compile(
    r"^(System|Unity|Mono|UnityEngine|Google|Firebase|Microsoft|Android|"
    r"get_|set_|\.dll|\.so|\.xml|\.png|http|SHA|android|com\.|org\.|java)"
)


def extract_utf8_runs(data: bytes, min_len: int) -> list[str]:
    runs = []
    for match in PRINTABLE_UTF8.finditer(data):
        text = match.group(0).decode("utf-8", errors="ignore")
        if len(text) >= min_len:
            runs.append(text)
    return runs


def extract_utf16le_runs(data: bytes, min_len: int) -> list[str]:
    runs = []
    pattern = re.compile((rb"(?:[\x20-\x7E\x00]\x00){%d,}" % min_len))
    for match in pattern.finditer(data):
        try:
            text = match.group(0).decode("utf-16-le", errors="ignore").strip("\x00")
        except UnicodeDecodeError:
            continue
        if len(text) >= min_len:
            runs.append(text)
    return runs


def looks_like_game_text(text: str) -> bool:
    if len(text) < 4 or len(text) > 400:
        return False
    if NOISE.match(text):
        return False
    letters = sum(ch.isalpha() for ch in text)
    spaces = text.count(" ")
    return letters >= 3 and (spaces >= 1 or letters >= 6)


def detect_sources(apk_path: Path) -> list[tuple[str, bytes]]:
    """APK içindeki il2cpp/mono kaynaklarını bulur; tek dosyaysa doğrudan döner."""
    suffixes = (".apk", ".zip", ".obb")
    if not apk_path.suffix.lower() in suffixes:
        return [(apk_path.name, apk_path.read_bytes())]
    sources = []
    with zipfile.ZipFile(apk_path) as zf:
        for name in zf.namelist():
            lower = name.lower()
            if lower.endswith("global-metadata.dat"):
                sources.append((f"il2cpp:{name}", zf.read(name)))
            elif lower.endswith("assembly-csharp.dll") or (
                lower.endswith(".dll") and "managed" in lower
            ):
                sources.append((f"mono:{name}", zf.read(name)))
    return sources


def cmd_extract(args: argparse.Namespace) -> None:
    path = Path(args.path)
    if not path.exists():
        sys.exit(f"Hata: {path} bulunamadı.")

    mode = args.mode
    if mode == "auto":
        lower = path.name.lower()
        mode = "il2cpp" if "metadata" in lower else ("mono" if lower.endswith(".dll") else "file")

    sources = detect_sources(path) if path.suffix.lower() in (".apk", ".zip", ".obb") else [(path.name, path.read_bytes())]

    seen: set[str] = set()
    rows: list[tuple[str, str, str]] = []
    counter = 0
    for src_name, data in sources:
        if mode == "mono":
            texts = extract_utf16le_runs(data, args.min_len)
        elif mode == "il2cpp":
            texts = extract_utf8_runs(data, args.min_len)
        else:
            texts = extract_utf16le_runs(data, args.min_len) + extract_utf8_runs(data, args.min_len)
        for text in texts:
            if not looks_like_game_text(text) or text in seen:
                continue
            seen.add(text)
            counter += 1
            rows.append((f"txt_{counter:05d}", text, ""))
        if not rows:
            print(f"Uyarı: {src_name} içinde uygun metin bulunamadı.", file=sys.stderr)

    out_path = Path(args.out)
    with out_path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(["key", "source", "tr"])
        writer.writerows(rows)
    print(f"{len(rows)} aday metin → {out_path}")
    print("Not: çıkış gürültü içerebilir; web aracında tablodan gereksiz satırları boş bırakın.")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("extract", help="APK/DLL/metadata dosyasından metin adaylarını çıkar")
    p.add_argument("path", help=".apk, .dll, global-metadata.dat veya başka veri dosyası")
    p.add_argument("-m", "--mode", choices=["auto", "il2cpp", "mono", "file"], default="auto")
    p.add_argument("--min-len", type=int, default=4, help="en az karakter (varsayılan: 4)")
    p.add_argument("-o", "--out", default="metinler.csv")
    p.set_defaults(func=cmd_extract)
    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
