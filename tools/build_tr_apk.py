#!/usr/bin/env python3
"""APK'yi uçtan uca Türkçeleştirir: sökme → AI çeviri → geri yazma → paketleme → imzalama.

Akış:
  1. apktool d          : APK'yı kaynaklara söker (--no-src)
  2. extract            : res/values/strings.xml → metin CSV'si (key,source,tr)
  3. AI çeviri          : actions_translate motoru ile boş 'tr' hücrelerini doldurur
  4. inject             : çeviriler → res/values-tr/strings.xml (mevcut değerler korunur)
  5. apktool b          : klasör yeniden APK'ya paketlenir
  6. zipalign           : 4 bayt hizalama (varsa)
  7. apksigner          : imzalar (keystore yoksa debug anahtarı üretir) ve doğrular

Gereksinim: apktool, java; imzalama için zipalign + apksigner (build-tools) ve
keytool (JDK). AI anahtarı MISTRAL_API_KEY / OPENAI_API_KEY / NVIDIA_API_KEY.

Örnekler:
  # Tam hatı — çeviri + imzalı oyun-tr.apk üretir:
  MISTRAL_API_KEY=... python3 tools/build_tr_apk.py oyun.apk -o oyun-tr.apk

  # Çeviri olmadan yalnızca paketle + imzala (CSV hazır):
  python3 tools/build_tr_apk.py oyun.apk -o oyun-tr.apk --csv hazir-tr.csv --no-translate

  # Kendi keystore ile:
  python3 tools/build_tr_apk.py oyun.apk -o oyun-tr.apk --ks benim.jks \
    --ks-pass pass:sifrem --ks-alias anahtaring

Yalnızca kendi oyunlarınızda veya izin aldığınız içeriklerde kullanın
(bkz. README sorumluluk reddi). İmzalama için üretilen debug keystore'u
saklayın; güncellemeler aynı anahtarla imzalanmalıdır.
"""
from __future__ import annotations

import argparse
import csv
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import actions_translate as T  # noqa: E402
import apk_strings as A  # noqa: E402

DEBUG_KEYSTORE_PASS = "android"
DEBUG_ALIAS = "androiddebugkey"
DEBUG_DNAME = "CN=AI Dil Ekleme Debug,O=AI Dil Ekleme,C=TR"


def require_tool(name: str, hint: str) -> str:
    path = shutil.which(name)
    if not path:
        sys.exit(f"Hata: {name} bulunamadı. {hint}")
    return path


def run(cmd: list[str], *, quiet: bool = False) -> None:
    proc = subprocess.run(
        cmd,
        stdout=subprocess.DEVNULL if quiet else None,
        stderr=subprocess.STDOUT if quiet else None,
    )
    if proc.returncode != 0:
        raise RuntimeError("komut başarısız (" + str(proc.returncode) + "): " + " ".join(cmd))


def decode_apk(apktool: str, apk: Path, out_dir: Path) -> None:
    run([apktool, "d", "-f", "--no-src", str(apk), "-o", str(out_dir)], quiet=True)


def extract_rows(decoded_dir: Path) -> list[dict]:
    """strings.xml'den (key, source, tr) satırlarını üretir; çevrilemezler dışlanır."""
    value_files = A.android_values_files(decoded_dir / "res")
    if not value_files:
        sys.exit(
            "Hata: res/values/*.xml bulunamadı. Bu oyunun metinleri Android kaynaklarında "
            "değil, Unity veri dosyalarında olabilir: tools/unity_strings.py ile aday çıkarıp "
            "çeviriyi CSV olarak elde edin."
        )
    resources, _metadata = A.parse_android_resource_files(value_files)
    return [
        {"key": key, "source": value, "tr": ""}
        for key, (value, translatable) in sorted(resources.items())
        if translatable and value
    ]


def read_csv(path: Path) -> list[dict]:
    with path.open(newline="", encoding="utf-8-sig") as fh:
        return list(csv.DictReader(fh))


def write_csv(path: Path, rows: list[dict]) -> None:
    with path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(fh, fieldnames=["key", "source", "tr", "uyari"], extrasaction="ignore")
        writer.writeheader()
        writer.writerows(rows)


def translate_rows(rows: list[dict], *, provider: str, model: str, glossary_path: str,
                   tone: str, max_len: int, batch_size: int) -> list[dict]:
    glossary = ""
    if glossary_path:
        gp = Path(glossary_path)
        if not gp.exists():
            sys.exit(f"Hata: sözlük dosyası bulunamadı: {gp}")
        glossary = gp.read_text(encoding="utf-8")
    return T.translate_rows(
        rows, "source", "tr",
        provider=provider, model=model, glossary=glossary, tone=tone,
        max_len=max_len, batch_size=batch_size,
    )


def inject_rows(decoded_dir: Path, rows: list[dict]) -> int:
    values_tr = decoded_dir / "res" / A.TR_DIR
    source_files = A.android_values_files(decoded_dir / "res")
    if not source_files:
        raise FileNotFoundError(f"Android values XML kaynakları bulunamadı: {decoded_dir / 'res' / 'values'}")
    source_values, metadata = A.parse_android_resource_files(source_files)

    target = values_tr / "strings.xml"
    existing: dict[str, str] = {key: value for key, (value, _translatable) in source_values.items()}
    if target.exists():
        old_values, old_metadata = A.parse_android_resources(target)
        existing.update({key: value for key, (value, _translatable) in old_values.items()})
        metadata.update(old_metadata)

    incoming: dict[str, str] = {}
    for row in rows:
        key = (row.get("key") or "").strip()
        value = row.get("tr") or ""
        if not key or not value.strip():
            continue
        # Eski CSV dosyalarındaki yalnızca string adı biçimini koru.
        if key not in metadata and f"string:{key}" in metadata:
            key = f"string:{key}"
        if key in metadata:
            incoming[key] = value

    merged = A.merge_resource_translations(existing, incoming)
    A.write_android_resources(target, merged, metadata, header_comment="AI Dil Ekleme ile üretildi")
    return len(merged)


def build_apk(apktool: str, decoded_dir: Path, out: Path) -> None:
    run([apktool, "b", str(decoded_dir), "-o", str(out)])


def align_apk(zipalign: str, apk: Path) -> Path:
    aligned = apk.with_suffix(".aligned.apk")
    run([zipalign, "-f", "4", str(apk), str(aligned)])
    apk.unlink()
    aligned.rename(apk)
    return apk


def ensure_keystore(ks: Path | None, keytool: str) -> Path:
    """Keystore yoksa standart debug anahtarı üretir; yolunu döndürür."""
    if ks and ks.exists():
        return ks
    target = ks or Path("aide-debug.keystore")
    run([
        keytool, "-genkeypair",
        "-keystore", str(target),
        "-storetype", "JKS",
        "-storepass", DEBUG_KEYSTORE_PASS,
        "-keypass", DEBUG_KEYSTORE_PASS,
        "-alias", DEBUG_ALIAS,
        "-keyalg", "RSA", "-keysize", "2048", "-validity", "10000",
        "-dname", DEBUG_DNAME,
    ], quiet=True)
    return target


def sign_apk(apksigner: str, apk: Path, ks: Path, ks_pass: str, alias: str,
             key_pass: str, out: Path) -> None:
    run([
        apksigner, "sign",
        "--ks", str(ks),
        "--ks-key-alias", alias,
        "--ks-pass", "pass:" + ks_pass,
        "--key-pass", "pass:" + key_pass,
        "--out", str(out),
        str(apk),
    ])


def verify_apk(apksigner: str, apk: Path) -> None:
    run([apksigner, "verify", str(apk)], quiet=True)


def missing_tools() -> list[str]:
    need = ["apktool", "java", "keytool", "apksigner"]
    if not os.environ.get("AIDE_SKIP_ZIPALIGN"):
        need.append("zipalign")
    return [n for n in need if not shutil.which(n)]


def run_pipeline(args: argparse.Namespace) -> None:
    apk = Path(args.apk)
    if not apk.exists():
        sys.exit(f"Hata: {apk} bulunamadı.")
    out = Path(args.out)
    workdir = Path(tempfile.mkdtemp(prefix="aidetr-"))
    decoded = workdir / "decoded"
    unsigned = workdir / "unsigned.apk"

    missing = missing_tools()
    if missing:
        sys.exit(
            "Hata: şu araçlar eksik: " + ", ".join(missing) + ".\n"
            "  apktool: https://apktool.org (java gerekir)\n"
            "  zipalign + apksigner: Android SDK build-tools (PATH'e ekleyin)\n"
            "  keytool: JDK ile gelir"
        )

    apktool = shutil.which("apktool")
    zipalign = shutil.which("zipalign")
    keytool = shutil.which("keytool")
    apksigner = shutil.which("apksigner")

    print(f"[1/7] APK çözülüyor: {apk}")
    decode_apk(apktool, apk, decoded)

    if args.csv:
        rows = read_csv(Path(args.csv))
        if not any((r.get("tr") or "").strip() for r in rows):
            sys.exit("Hata: --csv dosyasında dolu 'tr' sütunu yok; çeviri olmadan çıktı üretilemez.")
        print(f"[2/7] Hazır CSV kullanılıyor: {len(rows)} satır")
    else:
        print("[2/7] Android metinleri çıkarılıyor")
        rows = extract_rows(decoded)
        if not rows:
            sys.exit("Hata: strings.xml'de çevrilebilir metin yok.")

    if not args.no_translate:
        print(f"[3/7] AI çeviri: {sum(1 for r in rows if not (r.get('tr') or '').strip())} satır "
              f"(sağlayıcı={args.provider}, model={args.model or 'varsayılan'})")
        rows = translate_rows(
            rows, provider=args.provider, model=args.model,
            glossary_path=args.glossary, tone=args.tone,
            max_len=args.max_len, batch_size=args.batch_size,
        )
        tr_csv = out.with_suffix(".ceviri.csv")
        write_csv(tr_csv, rows)
        warn_count = sum(1 for r in rows if (r.get("uyari") or "").strip())
        print(f"      çeviri CSV: {tr_csv} ({warn_count} satırda uyarı)")
    else:
        print("[3/7] atlandı (--no-translate)")

    print("[4/7] values-tr/strings.xml yazılıyor")
    total = inject_rows(decoded, rows)
    print(f"      {total} kayıt yazıldı")

    print("[5/7] APK paketleniyor (apktool b)")
    build_apk(apktool, decoded, unsigned)

    print("[6/7] zipalign")
    if zipalign:
        align_apk(zipalign, unsigned)
    else:
        print("      zipalign yok — atlandı (AIDE_SKIP_ZIPALIGN=1 ile bu uyarıyı kapatmayın; kurulum önerilir)")

    print("[7/7] imzalama (apksigner)")
    ks = ensure_keystore(Path(args.ks) if args.ks else None, keytool)
    if not args.ks and not Path("aide-debug.keystore").exists():
        print("      debug anahtarı üretildi: aide-debug.keystore — GÜNCELLEMELER İÇİN SAKLAYIN")
    ks_pass = args.ks_pass or DEBUG_KEYSTORE_PASS
    key_pass = args.ks_key_pass or ks_pass
    alias = args.ks_alias or DEBUG_ALIAS
    sign_apk(apksigner, unsigned, ks, ks_pass, alias, key_pass, out)
    verify_apk(apksigner, out)

    translated = sum(1 for r in rows if (r.get("tr") or "").strip())
    print("")
    print(f"✅ Hazır: {out}")
    print(f"   {translated}/{len(rows)} metin Türkçeleştirildi; imza doğrulandı (apksigner verify).")
    print(f"   İmza anahtarı: {ks} — güncelleme dağıtımı için aynı anahtarı kullanın.")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("apk", help="kaynak .apk dosyası")
    parser.add_argument("-o", "--out", default=None, help="çıktı imzalı APK (varsayılan: <apk-adı>-tr.apk)")
    parser.add_argument("--csv", help="hazır çeviri CSV'si (key + tr sütunları); verilmese de strings.xml'den çıkarılır")
    parser.add_argument("--no-translate", action="store_true", help="AI çeviriyi atla (yalnızca hazır CSV ile paketle)")
    parser.add_argument("--provider", default="mistral", choices=sorted(T.PROVIDERS), help="AI sağlayıcı")
    parser.add_argument("--model", default="", help="model kimliği (boşsa sağlayıcı varsayılanı)")
    parser.add_argument("--glossary", default="", help="sözlük dosyası (çevrilmeyecek terimler)")
    parser.add_argument("--ton", default="", help="çeviri tonu")
    parser.add_argument("--max-len", type=int, default=0, help="çeviri başına en fazla karakter")
    parser.add_argument("--batch-size", type=int, default=8, help="istek başına satır sayısı")
    parser.add_argument("--ks", help="keystore dosyası (yoksa aide-debug.keystore üretilir)")
    parser.add_argument("--ks-pass", help="keystore şifresi (varsayılan: android / debug)")
    parser.add_argument("--ks-alias", help="anahtar takma adı (varsayılan: androiddebugkey)")
    parser.add_argument("--ks-key-pass", help="anahtar şifresi (varsayılan: keystore şifresi)")
    args = parser.parse_args()
    if not args.out:
        args.out = str(Path(args.apk).with_suffix("")) + "-tr.apk"
    run_pipeline(args)


if __name__ == "__main__":
    main()
