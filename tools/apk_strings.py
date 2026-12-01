#!/usr/bin/env python3
"""APK Android kaynak metinleri (strings.xml) için Türkçe dil paketi otomasyonu.

Akış:
  extract : APK'dan çevrilecek metinleri CSV'ye çıkar   (apktool gerektirir)
  inject  : çevrilmiş CSV'den values-tr/strings.xml üret ve APK'yı yeniden paketle

Gereksinim: apktool (https://apktool.org). Yalnızca kendi oyunlarınız veya
izin aldığınız içerikler için kullanın (bkz. README sorumluluk reddi).

Örnekler:
  python3 tools/apk_strings.py extract oyun.apk -o metinler.csv
  python3 tools/apk_strings.py inject oyun-apk/ -i metinler-cevirilmis.csv --build oyun-tr.apk
"""
from __future__ import annotations

import argparse
import csv
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from xml.etree import ElementTree as ET

ANDROID_NS = "http://schemas.android.com/apk/res/android"
TR_DIR = "values-tr"


def android_escape(value: str) -> str:
    """Android strings.xml kaçış kuralları."""
    s = value
    s = s.replace("\\", "\\\\")
    s = s.replace("&", "&amp;")
    s = s.replace("<", "&lt;")
    s = s.replace(">", "&gt;")
    s = s.replace("\n", "\\n")
    s = s.replace("\t", "\\t")
    s = s.replace("'", "\\'")
    s = s.replace('"', '\\"')
    if s != s.strip():
        s = '"' + s + '"'
    return s


ANDROID_UNESCAPE = re.compile(r"\\(.)")


def android_unescape(value: str) -> str:
    """Android kaçış dizilerini çözer (\\n, \\t, \\', \\", \\\\).
    XML kaçışları (&amp; vb.) ElementTree tarafından zaten çözülür; bunlar çözülmez.
    Çözülmezse extract→inject döngüsünde metin çift kaçılır ve bozulur."""
    return ANDROID_UNESCAPE.sub(lambda m: {"n": "\n", "t": "\t"}.get(m.group(1), m.group(1)), value)


def parse_strings_xml(path: Path) -> dict[str, tuple[str, bool]]:
    """strings.xml → {ad: (değer, çevrilebilir mi)}"""
    tree = ET.parse(path)
    out: dict[str, tuple[str, bool]] = {}
    for el in tree.getroot().findall("string"):
        name = el.get("name")
        if not name:
            continue
        translatable = (
            el.get(f"{{{ANDROID_NS}}}translatable", el.get("translatable", "true")) != "false"
        )
        value = android_unescape("".join(el.itertext()))
        # Beyaz boşluğu korumak için sarmalanan çift tırnağı kaldır
        if len(value) >= 2 and value.startswith('"') and value.endswith('"'):
            value = value[1:-1]
        out[name] = (value, translatable)
    return out


def write_strings_xml(path: Path, translations: dict[str, str], header_comment: str = "") -> None:
    lines = ['<?xml version="1.0" encoding="utf-8"?>']
    if header_comment:
        lines.append("<!-- " + header_comment + " -->")
    lines.append("<resources>")
    for key in sorted(translations):
        value = translations[key]
        if value is None or value == "":
            continue
        lines.append(f'    <string name="{key}">{android_escape(value)}</string>')
    lines.append("</resources>")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def merge_translations(existing: dict[str, str], incoming: dict[str, str]) -> dict[str, str]:
    """Mevcut Türkçe değerleri korur, gelen çevirilerle günceller."""
    merged = dict(existing)
    for key, value in incoming.items():
        if value:
            merged[key] = value
    return merged


def require_apktool() -> str:
    apktool = shutil.which("apktool")
    if not apktool:
        sys.exit("Hata: apktool bulunamadı. https://apktool.org adresinden kurun (java da gerekir).")
    return apktool


def cmd_extract(args: argparse.Namespace) -> None:
    apktool = require_apktool()
    apk = Path(args.apk)
    if not apk.exists():
        sys.exit(f"Hata: {apk} bulunamadı.")
    workdir = Path(tempfile.mkdtemp(prefix="apktr-"))
    out_dir = workdir / "decoded"
    print(f"[1/3] apktool ile sökülüyor: {apk}")
    subprocess.run(
        [apktool, "d", "-f", "--no-src", str(apk), "-o", str(out_dir)],
        check=True,
        stdout=subprocess.DEVNULL,
    )
    strings_xml = out_dir / "res" / "values" / "strings.xml"
    if not strings_xml.exists():
        sys.exit("Hata: res/values/strings.xml bulunamadı; metinler muhtemelen oyun veri dosyalarında.")
    print("[2/3] strings.xml okunuyor")
    strings = parse_strings_xml(strings_xml)
    translatable = {k: v for k, v in strings.items() if v[1]}
    out_path = Path(args.out)
    with out_path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(["key", "source", "tr"])
        for key in sorted(translatable):
            writer.writerow([key, translatable[key][0], ""])
    print(f"[3/3] {len(translatable)} metin → {out_path}")
    print("Sonraki adım: bu CSV'yi web aracına yükleyip 'tr' sütununu doldurun, sonra:")
    print(f"  python3 tools/apk_strings.py inject {out_dir} -i {out_path}-tr.csv --build {apk.stem}-tr.apk")


def cmd_inject(args: argparse.Namespace) -> None:
    src_dir = Path(args.dir)
    values_tr = src_dir / "res" / TR_DIR
    existing: dict[str, str] = {}
    if (values_tr / "strings.xml").exists():
        for key, (value, _) in parse_strings_xml(values_tr / "strings.xml").items():
            existing[key] = value
        print(f"Mevcut values-tr/strings.xml bulundu: {len(existing)} kayıt korunacak")

    incoming: dict[str, str] = {}
    with Path(args.csv).open(newline="", encoding="utf-8-sig") as fh:
        reader = csv.DictReader(fh)
        if not reader.fieldnames or "key" not in reader.fieldnames:
            sys.exit("Hata: CSV'de 'key' sütunu yok.")
        tr_col = next((c for c in reader.fieldnames if c.lower() in ("tr", "target", "hedef")), None)
        if not tr_col:
            sys.exit("Hata: CSV'de Türkçe sütun ('tr' veya 'target') yok.")
        for row in reader:
            if row.get(tr_col, "").strip():
                incoming[row["key"]] = row[tr_col]
    print(f"CSV'den {len(incoming)} çeviri okundu")

    merged = merge_translations(existing, incoming)
    target = values_tr / "strings.xml"
    write_strings_xml(target, merged, header_comment="AI Dil Ekleme ile üretildi")
    print(f"{len(merged)} kayıt → {target}")

    if args.build:
        apktool = require_apktool()
        print(f"[build] apktool b {src_dir} -o {args.build}")
        subprocess.run([apktool, "b", str(src_dir), "-o", str(args.build)], check=True)
        print("[imzalama] Şu komutlarla kendi anahtarınızla imzalayın:")
        print("  zipalign -f 4 <apk> <apk-aligned>")
        print("  apksigner sign --ks <keystore> --out <apk-final> <apk-aligned>")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_ex = sub.add_parser("extract", help="APK'dan çevrilecek metinleri CSV'ye çıkar")
    p_ex.add_argument("apk", help=".apk dosyası")
    p_ex.add_argument("-o", "--out", default="metinler.csv", help="çıktı CSV (varsayılan: metinler.csv)")
    p_ex.set_defaults(func=cmd_extract)

    p_in = sub.add_parser("inject", help="çevrilmiş CSV'den values-tr üret (ve isteğe bağlı paketle)")
    p_in.add_argument("dir", help="apktool ile sökülmüş klasör")
    p_in.add_argument("-i", "--csv", required=True, help="çevrilmiş CSV (key + tr sütunları)")
    p_in.add_argument("--build", metavar="APK", help="bu adla yeniden paketle")
    p_in.set_defaults(func=cmd_inject)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
