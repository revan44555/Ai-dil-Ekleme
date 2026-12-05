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

import csv_guard as G  # noqa: E402  (CSV formül enjeksiyonu koruması)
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



def _resource_translatable(element: ET.Element, parent: ET.Element | None = None) -> bool:
    """Kaynağın kendisi veya üst kaynağı çevrilemez olarak işaretliyse False."""
    for node in (element, parent):
        if node is None:
            continue
        value = node.get(f"{{{ANDROID_NS}}}translatable", node.get("translatable", "true"))
        if value.lower() == "false":
            return False
    return True


def _android_value(element: ET.Element) -> str:
    value = android_unescape("".join(element.itertext()))
    if len(value) >= 2 and value.startswith('"') and value.endswith('"'):
        value = value[1:-1]
    return value


def parse_android_resources(path: Path) -> tuple[dict[str, tuple[str, bool]], dict[str, tuple[str, str, str]]]:
    """Android string, string-array ve plurals kaynaklarını kararlı CSV anahtarlarıyla okur.

    Anahtarlar: string:name, string-array:name:index, plurals:name:quantity.
    İkinci dönüş değeri anahtar → (tür, kaynak adı, öğe kimliği) metaverisidir.
    """
    root = ET.parse(path).getroot()
    values: dict[str, tuple[str, bool]] = {}
    metadata: dict[str, tuple[str, str, str]] = {}
    for element in list(root):
        kind = element.tag.rsplit("}", 1)[-1]
        name = element.get("name")
        if not name:
            continue
        if kind == "string":
            key = f"string:{name}"
            values[key] = (_android_value(element), _resource_translatable(element))
            metadata[key] = (kind, name, "")
        elif kind == "string-array":
            for index, item in enumerate(element.findall("item")):
                key = f"string-array:{name}:{index}"
                values[key] = (_android_value(item), _resource_translatable(item, element))
                metadata[key] = (kind, name, str(index))
        elif kind == "plurals":
            for item in element.findall("item"):
                quantity = item.get("quantity")
                if not quantity:
                    continue
                key = f"plurals:{name}:{quantity}"
                values[key] = (_android_value(item), _resource_translatable(item, element))
                metadata[key] = (kind, name, quantity)
    return values, metadata



def parse_android_resource_files(paths: list[Path]) -> tuple[dict[str, tuple[str, bool]], dict[str, tuple[str, str, str]]]:
    """values/ altındaki XML dosyalarının desteklenen metin kaynaklarını birleştirir."""
    values: dict[str, tuple[str, bool]] = {}
    metadata: dict[str, tuple[str, str, str]] = {}
    for path in sorted(paths, key=lambda item: item.name.casefold()):
        file_values, file_metadata = parse_android_resources(path)
        values.update(file_values)
        metadata.update(file_metadata)
    return values, metadata


def android_values_files(res_dir: Path) -> list[Path]:
    """Varsayılan (dil niteleyicisiz) res/values klasöründeki XML dosyaları."""
    values_dir = res_dir / "values"
    return sorted(values_dir.glob("*.xml")) if values_dir.is_dir() else []


def write_android_resources(
    path: Path,
    translations: dict[str, str],
    metadata: dict[str, tuple[str, str, str]],
    header_comment: str = "",
) -> None:
    """Türü ve kimliği koruyarak values-xx/strings.xml oluşturur."""
    grouped: dict[tuple[str, str], list[tuple[str, str, str]]] = {}
    for key, (kind, name, item_id) in metadata.items():
        value = translations.get(key)
        if value is None or value == "":
            continue
        grouped.setdefault((kind, name), []).append((item_id, key, value))

    lines = ['<?xml version="1.0" encoding="utf-8"?>']
    if header_comment:
        lines.append("<!-- " + header_comment.replace("--", "- -") + " -->")
    lines.append("<resources>")
    for (kind, name), items in sorted(grouped.items()):
        attr = f'name="{xml_attr_escape(name)}"'
        if kind == "string":
            _, _, value = items[0]
            lines.append(f"    <string {attr}>{android_escape(value)}</string>")
        elif kind == "string-array":
            lines.append(f"    <string-array {attr}>")
            for item_id, _, value in sorted(items, key=lambda item: int(item[0])):
                lines.append(f"        <item>{android_escape(value)}</item>")
            lines.append("    </string-array>")
        elif kind == "plurals":
            lines.append(f"    <plurals {attr}>")
            for quantity, _, value in sorted(items, key=lambda item: item[0]):
                lines.append(f'        <item quantity="{quantity}">{android_escape(value)}</item>')
            lines.append("    </plurals>")
    lines.append("</resources>")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def merge_resource_translations(
    existing: dict[str, str], incoming: dict[str, str]
) -> dict[str, str]:
    """Gelen dolu çevirileri uygular; mevcut hedef dil kayıtlarını korur."""
    return merge_translations(existing, incoming)


def xml_attr_escape(value: str) -> str:
    """Öznitelik değeri için XML kaçışı (anahtar adı tırnak/eşittir içeremesin)."""
    return (str(value).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            .replace('"', "&quot;"))


def xml_comment_text(value: str) -> str:
    """XML yorumu içinde '--' geçemez (yorumu bozar)."""
    return str(value).replace("--", "- -")


def write_strings_xml(path: Path, translations: dict[str, str], header_comment: str = "") -> None:
    lines = ['<?xml version="1.0" encoding="utf-8"?>']
    if header_comment:
        lines.append("<!-- " + xml_comment_text(header_comment) + " -->")
    lines.append("<resources>")
    for key in sorted(translations):
        value = translations[key]
        if value is None or value == "":
            continue
        lines.append(f'    <string name="{xml_attr_escape(key)}">{android_escape(value)}</string>')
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
    value_files = android_values_files(out_dir / "res")
    if not value_files:
        sys.exit("Hata: res/values/*.xml bulunamadı; metinler muhtemelen oyun veri dosyalarında.")
    print(f"[2/3] {len(value_files)} Android values XML dosyası taranıyor")
    resources, _metadata = parse_android_resource_files(value_files)
    translatable = {k: v for k, v in resources.items() if v[1] and v[0]}
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with out_path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(["key", "source", "tr"])
        for key in sorted(translatable):
            writer.writerow([G.csv_safe(key), G.csv_safe(translatable[key][0]), ""])
    print(f"[3/3] {len(translatable)} metin (string/array/plurals) → {out_path}")
    print("Sonraki adım: bu CSV'yi web aracına yükleyip 'tr' sütununu doldurun, sonra:")
    print(f"  python3 tools/apk_strings.py inject {out_dir} -i {out_path}-tr.csv --build {apk.stem}-tr.apk")


def cmd_inject(args: argparse.Namespace) -> None:
    src_dir = Path(args.dir)
    values_tr = src_dir / "res" / TR_DIR
    source_files = android_values_files(src_dir / "res")
    if not source_files:
        sys.exit(f"Hata: {src_dir / 'res' / 'values'} içinde Android kaynak XML dosyası bulunamadı.")
    source_values, metadata = parse_android_resource_files(source_files)

    target = values_tr / "strings.xml"
    existing: dict[str, str] = {key: value for key, (value, _translatable) in source_values.items()}
    if target.exists():
        old_values, old_metadata = parse_android_resources(target)
        existing.update({key: value for key, (value, _translatable) in old_values.items()})
        metadata.update(old_metadata)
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
            key = (row.get("key") or "").strip()
            translated = row.get(tr_col, "")
            if not key or not translated.strip():
                continue
            # Eski CSV'lerde string kaynakları yalnızca kaynak adıyla yazılıyordu.
            if key not in metadata and f"string:{key}" in metadata:
                key = f"string:{key}"
            if key in metadata:
                incoming[key] = translated
            else:
                print(f"Uyarı: kaynakta bulunmayan anahtar atlandı: {key}")

    print(f"CSV'den {len(incoming)} geçerli çeviri okundu")
    merged = merge_resource_translations(existing, incoming)
    write_android_resources(target, merged, metadata, header_comment="AI Dil Ekleme ile üretildi")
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
