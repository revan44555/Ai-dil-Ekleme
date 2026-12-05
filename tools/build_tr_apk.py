#!/usr/bin/env python3
"""APK'yi uçtan uca Türkçeleştirir: sökme → AI çeviri → geri yazma → paketleme → imzalama.

Akış:
  1. apktool d          : APK'yı kaynaklara söker (--no-src)
  2. extract            : res/values/*.xml içindeki string/array/plurals → CSV
  3. AI çeviri          : actions_translate motoru ile boş 'tr' hücrelerini doldurur
  4. inject             : çeviriler → res/values-tr/strings.xml (mevcut değerler korunur)
  5. apktool b          : klasör yeniden APK'ya paketlenir
  6. zipalign           : 4 bayt hizalama (varsa)
  7. apksigner          : yalnızca açıkça seçilen debug veya kullanıcı keystore'u ile imzalar ve doğrular

Gereksinim: apktool, java, zipalign + apksigner (build-tools); debug anahtarı üretmek için
keytool (JDK). AI anahtarı MISTRAL_API_KEY / OPENAI_API_KEY / NVIDIA_API_KEY.

Örnekler:
  # Test APK'sı — debug anahtarı açıkça seçilir:
  MISTRAL_API_KEY=... python3 tools/build_tr_apk.py oyun.apk -o oyun-tr.apk --debug-signing

  # Çeviri olmadan yalnızca paketle + imzala (CSV hazır):
  python3 tools/build_tr_apk.py oyun.apk -o oyun-tr.apk --csv hazir-tr.csv --no-translate --debug-signing

  # Kendi keystore ile (parolayı ortam değişkeninden al):
  APK_KS_PASS=... APK_KEY_PASS=... python3 tools/build_tr_apk.py oyun.apk -o oyun-tr.apk \
    --ks benim.jks --ks-pass env:APK_KS_PASS --ks-key-pass env:APK_KEY_PASS --ks-alias anahtaring

Yalnızca kendi oyunlarınızda veya izin aldığınız içeriklerde kullanın
(bkz. README sorumluluk reddi). Debug imzası test içindir; dağıtım/güncelleme için
uygulamanın orijinal imza anahtarını kullanmanız gerekir.
"""
from __future__ import annotations

import argparse
import csv

import csv_guard as G  # noqa: E402  (CSV formül enjeksiyonu koruması)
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
DEFAULT_TOOL_TIMEOUT = 600


def require_tool(name: str, hint: str) -> str:
    path = shutil.which(name)
    if not path:
        sys.exit(f"Hata: {name} bulunamadı. {hint}")
    return path


def _redact_command(cmd: list[str]) -> list[str]:
    """Hata mesajlarında komut satırına verilmiş parola değerlerini gizle."""
    safe = list(cmd)
    for flag in ("--ks-pass", "--key-pass", "-storepass", "-keypass"):
        if flag in safe:
            index = safe.index(flag)
            if index + 1 < len(safe):
                safe[index + 1] = "<redacted>"
    return safe


def run(cmd: list[str], *, quiet: bool = False, timeout: int = DEFAULT_TOOL_TIMEOUT) -> None:
    try:
        proc = subprocess.run(
            cmd,
            stdout=subprocess.DEVNULL if quiet else None,
            stderr=subprocess.STDOUT if quiet else None,
            timeout=timeout,
        )
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError(
            f"komut {timeout} saniyede zaman aşımına uğradı: " + " ".join(_redact_command(cmd))
        ) from exc
    if proc.returncode != 0:
        raise RuntimeError(
            "komut başarısız (" + str(proc.returncode) + "): " + " ".join(_redact_command(cmd))
        )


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
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(fh, fieldnames=["key", "source", "tr", "uyari"], extrasaction="ignore")
        writer.writeheader()
        writer.writerows(G.safe_dict(r) for r in rows)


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



def patch_unity_rows(decoded_dir: Path, csv_path: Path) -> dict[str, int]:
    """Unity TextAsset çevirilerini apktool'un çözülmüş APK klasörüne geri yazar."""
    import unity_strings as U
    rows = read_csv(csv_path)
    return U.patch_textasset_rows(decoded_dir, rows)


def build_apk(apktool: str, decoded_dir: Path, out: Path) -> None:
    run([apktool, "b", str(decoded_dir), "-o", str(out)])


def align_apk(zipalign: str, apk: Path) -> Path:
    aligned = apk.with_suffix(".aligned.apk")
    run([zipalign, "-f", "4", str(apk), str(aligned)])
    apk.unlink()
    aligned.rename(apk)
    return apk


def ensure_keystore(ks: Path | None, keytool: str | None, *, debug_signing: bool = False) -> Path:
    """Var olan kullanıcı anahtarını kullanır; yalnızca açık debug seçeneğinde test anahtarı üretir."""
    if ks and ks.exists():
        return ks
    if not debug_signing:
        if ks:
            raise FileNotFoundError(f"Keystore bulunamadı: {ks}")
        raise ValueError("İmzalama için --ks veya açıkça --debug-signing seçilmelidir.")
    if not keytool:
        raise RuntimeError("Debug keystore üretmek için keytool bulunamadı.")
    target = ks or Path("aide-debug.keystore")
    if target.exists():
        return target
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


def _apksigner_password(value: str) -> str:
    """apksigner'ın pass:/env:/file: biçimlerini destekle; çıplak değerleri pass: yap."""
    if value.startswith("env:"):
        variable = value[4:]
        if not variable or variable not in os.environ:
            raise ValueError(f"Keystore parola ortam değişkeni tanımlı değil: {variable or '<boş>'}")
        return value
    if value.startswith("file:"):
        if not Path(value[5:]).is_file():
            raise FileNotFoundError(f"Keystore parola dosyası bulunamadı: {value[5:]}")
        return value
    return value if value.startswith("pass:") else "pass:" + value


def sign_apk(apksigner: str, apk: Path, ks: Path, ks_pass: str, alias: str | None,
             key_pass: str | None, out: Path) -> None:
    cmd = [
        apksigner, "sign",
        "--ks", str(ks),
        "--ks-pass", _apksigner_password(ks_pass),
        "--out", str(out),
    ]
    if alias:
        cmd.extend(["--ks-key-alias", alias])
    if key_pass:
        cmd.extend(["--key-pass", _apksigner_password(key_pass)])
    cmd.append(str(apk))
    run(cmd)


def verify_apk(apksigner: str, apk: Path) -> None:
    run([apksigner, "verify", str(apk)], quiet=True)


def missing_tools(*, debug_signing: bool = False) -> list[str]:
    need = ["apktool", "java", "apksigner"]
    if debug_signing:
        need.append("keytool")
    if not os.environ.get("AIDE_SKIP_ZIPALIGN"):
        need.append("zipalign")
    return [n for n in need if not shutil.which(n)]


def run_pipeline(args: argparse.Namespace) -> None:
    apk = Path(args.apk)
    if not apk.exists():
        sys.exit(f"Hata: {apk} bulunamadı.")
    debug_signing = bool(getattr(args, "debug_signing", False))
    ks_arg = Path(args.ks) if getattr(args, "ks", None) else None
    if debug_signing and ks_arg is not None:
        sys.exit("Hata: --debug-signing ile --ks birlikte kullanılamaz.")
    if ks_arg is None and not debug_signing:
        sys.exit("Hata: imzalama anahtarı seçilmedi. Test için --debug-signing; dağıtım için --ks kullanın.")
    if ks_arg is not None and not ks_arg.is_file():
        sys.exit(f"Hata: belirtilen keystore bulunamadı: {ks_arg}")
    if ks_arg is not None and not getattr(args, "ks_pass", None):
        sys.exit("Hata: özel keystore için --ks-pass zorunludur (öneri: --ks-pass env:APK_KS_PASS).")
    if ks_arg is not None:
        try:
            _apksigner_password(args.ks_pass)
            if getattr(args, "ks_key_pass", None):
                _apksigner_password(args.ks_key_pass)
        except (ValueError, FileNotFoundError) as exc:
            sys.exit(f"Hata: {exc}")

    missing = missing_tools(debug_signing=debug_signing)
    if missing:
        sys.exit(
            "Hata: şu araçlar eksik: " + ", ".join(missing) + ".\n"
            "  apktool: https://apktool.org (java gerekir)\n"
            "  zipalign + apksigner: Android SDK build-tools (PATH'e ekleyin)\n"
            "  keytool: JDK ile gelir"
        )

    apktool = shutil.which("apktool")
    zipalign = shutil.which("zipalign")
    keytool = shutil.which("keytool") if debug_signing else None
    apksigner = shutil.which("apksigner")
    out = Path(args.out)
    unity_csv_path = Path(args.unity_csv) if getattr(args, "unity_csv", None) else None
    if unity_csv_path is not None and not unity_csv_path.is_file():
        sys.exit(f"Unity çeviri CSV dosyası bulunamadı: {unity_csv_path}")
    if apk.resolve() == out.resolve():
        sys.exit("Hata: çıktı APK yolu kaynak APK ile aynı olamaz.")
    out.parent.mkdir(parents=True, exist_ok=True)
    workdir = Path(tempfile.mkdtemp(prefix="aidetr-"))
    try:
        decoded = workdir / "decoded"
        unsigned = workdir / "unsigned.apk"

        print(f"[1/7] APK çözülüyor: {apk}")
        decode_apk(apktool, apk, decoded)

        has_android_values = bool(A.android_values_files(decoded / "res"))
        if args.csv:
            if not has_android_values:
                sys.exit("Hata: --csv Android kaynak CSV'si verildi ancak APK içinde res/values/*.xml bulunamadı.")
            rows = read_csv(Path(args.csv))
            if not any((r.get("tr") or "").strip() for r in rows):
                sys.exit("Hata: --csv dosyasında dolu 'tr' sütunu yok; çeviri olmadan çıktı üretilemez.")
            print(f"[2/7] Hazır Android CSV kullanılıyor: {len(rows)} satır")
        elif has_android_values:
            print("[2/7] Android metinleri çıkarılıyor")
            rows = extract_rows(decoded)
        elif unity_csv_path is not None:
            print("[2/7] Android res/values kaynakları yok; Unity CSV hattı kullanılacak")
            rows = []
        else:
            sys.exit(
                "Hata: Android res/values/*.xml bulunamadı. Unity oyunuysa önce "
                "tools/unity_strings.py extract ile CSV çıkarıp --unity-csv verin."
            )

        if rows and not args.no_translate:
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
            print(f"      Android çeviri CSV: {tr_csv} ({warn_count} satırda uyarı)")
        elif rows:
            print("[3/7] atlandı (--no-translate)")
        else:
            print("[3/7] Android çeviri atlandı (Android kaynak satırı yok)")

        if rows:
            print("[4/7] Android values-tr/strings.xml yazılıyor")
            total = inject_rows(decoded, rows)
            print(f"      {total} kayıt yazıldı")
        else:
            print("[4/7] Android kaynak yazımı atlandı")

        unity_stats = {"updated_objects": 0, "updated_strings": 0, "files": 0}
        if unity_csv_path is not None:
            print("[4/7] Unity TextAsset çevirileri geri yazılıyor")
            unity_stats = patch_unity_rows(decoded, unity_csv_path)
            print(
                f"      {unity_stats['updated_strings']} metin / "
                f"{unity_stats['updated_objects']} TextAsset / {unity_stats['files']} dosya güncellendi"
            )
            if unity_stats.get("skipped_unsupported"):
                print(
                    f"      UYARI: {unity_stats['skipped_unsupported']} bundle/Unity3D satırı "
                    "paketleme desteği olmadığı için salt okunur bırakıldı."
                )
        elif not rows:
            sys.exit("Hata: paketlenecek Android çevirisi veya --unity-csv verilmedi.")

        print("[5/7] APK paketleniyor (apktool b)")
        build_apk(apktool, decoded, unsigned)

        print("[6/7] zipalign")
        if zipalign:
            align_apk(zipalign, unsigned)
        else:
            print("      zipalign yok — atlandı (AIDE_SKIP_ZIPALIGN=1 ile bu uyarıyı kapatmayın; kurulum önerilir)")

        print("[7/7] imzalama (apksigner)")
        ks = ensure_keystore(ks_arg, keytool, debug_signing=debug_signing)
        if debug_signing:
            print(f"      TEST İMZASI: {ks} — dağıtım ve orijinal uygulamanın üzerine güncelleme için kullanmayın")
            ks_pass = "pass:" + DEBUG_KEYSTORE_PASS
            key_pass = ks_pass
            alias = DEBUG_ALIAS
        else:
            ks_pass = args.ks_pass
            key_pass = args.ks_key_pass or args.ks_pass
            alias = args.ks_alias
        sign_apk(apksigner, unsigned, ks, ks_pass, alias, key_pass, out)
        verify_apk(apksigner, out)

        translated_android = sum(1 for r in rows if (r.get("tr") or "").strip())
        translated_total = translated_android + unity_stats["updated_strings"]
        print("")
        print(f"✅ Hazır: {out}")
        print(
            f"   Android: {translated_android}/{len(rows)} · Unity TextAsset: "
            f"{unity_stats['updated_strings']} · toplam: {translated_total}; "
            "imza doğrulandı (apksigner verify)."
        )
        print(f"   İmza anahtarı: {ks} — güncelleme dağıtımı için aynı anahtarı kullanın.")

    finally:
        if getattr(args, "keep_workdir", False):
            print(f"Geçici çalışma klasörü korundu: {workdir}")
        else:
            shutil.rmtree(workdir, ignore_errors=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("apk", help="kaynak .apk dosyası")
    parser.add_argument("-o", "--out", default=None, help="çıktı imzalı APK (varsayılan: <apk-adı>-tr.apk)")
    parser.add_argument("--csv", help="hazır Android kaynak çeviri CSV'si (key + tr sütunları)")
    parser.add_argument("--unity-csv", help="Unity TextAsset çeviri CSV'si (unity_strings.py extract çıktısı; tr sütunu doldurulmuş olmalı)")
    parser.add_argument("--no-translate", action="store_true", help="AI çeviriyi atla (yalnızca hazır CSV ile paketle)")
    parser.add_argument("--provider", default="mistral", choices=sorted(T.PROVIDERS), help="AI sağlayıcı")
    parser.add_argument("--model", default="", help="model kimliği (boşsa sağlayıcı varsayılanı)")
    parser.add_argument("--glossary", default="", help="sözlük dosyası (çevrilmeyecek terimler)")
    parser.add_argument("--ton", default="", help="çeviri tonu")
    parser.add_argument("--max-len", type=int, default=0, help="çeviri başına en fazla karakter")
    parser.add_argument("--batch-size", type=int, default=8, help="istek başına satır sayısı")
    parser.add_argument("--ks", help="mevcut dağıtım keystore dosyası")
    parser.add_argument("--debug-signing", action="store_true", help="yalnızca test için varsayılan debug anahtarıyla imzala")
    parser.add_argument("--keep-workdir", action="store_true", help="hata ayıklama için geçici APK çözümleme klasörünü silme")
    parser.add_argument("--ks-pass", help="keystore parolası; env:VAR veya file:YOL kullanımı önerilir")
    parser.add_argument("--ks-alias", help="keystore içindeki anahtar takma adı (tek anahtar varsa boş bırakılabilir)")
    parser.add_argument("--ks-key-pass", help="anahtar parolası; boşsa keystore parolası kullanılır")
    args = parser.parse_args()
    if not args.out:
        args.out = str(Path(args.apk).with_suffix("")) + "-tr.apk"
    run_pipeline(args)


if __name__ == "__main__":
    main()
