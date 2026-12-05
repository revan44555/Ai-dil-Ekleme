#!/usr/bin/env python3
"""GitHub Actions içinde çalışmak üzere AI Türkçe çeviri betiği.

Akış: ceviri/girdi/*.csv → (kilit + LLM + QA) → ceviri/cikti/<aynı-ad>.csv

CSV biçimi: key,source[,tr] — 'tr' sütunu doluysa o satır atlanır (çeviri belleği etkisi).
API anahtarı MISTRAL_API_KEY (veya OPENAI_API_KEY + --provider openai) ortam değişkeninden okunur.

Örnek:
  MISTRAL_API_KEY=... python3 tools/actions_translate.py \
    --girdi "ceviri/girdi/*.csv" --cikti "ceviri/cikti" \
    --sozluk ceviri/sozluk.txt --ton "Oyuncuya 'sen' diliyle samimi bir mobil oyun"
"""
from __future__ import annotations

import argparse
import csv

import csv_guard as G  # noqa: E402  (CSV formül enjeksiyonu koruması)
import glob
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

PLACEHOLDER_PATTERNS = [
    re.compile(r"\{\{[^{}]*\}\}"),
    re.compile(r"\{[^{}\n]{1,60}\}"),
    re.compile(r"%\d+\$[@sdfiuXxEg]"),
    re.compile(r"%[@sdfiuXxEg]"),
    re.compile(r"\[\[[^\[\]]+\]\]"),
    re.compile(r"</?[A-Za-z][^<>\n]{0,40}>"),
    re.compile(r"\\n|\\t"),
]

TURKISH_CHARS = set("çğıİöşüÇĞİÖŞÜ")
PROVIDERS = {
    "nvidia": ("https://integrate.api.nvidia.com/v1/chat/completions", "nvidia/riva-translate-4b-instruct-v2", "NVIDIA_API_KEY"),
    "mistral": ("https://api.mistral.ai/v1/chat/completions", "mistral-small-latest", "MISTRAL_API_KEY"),
    "openai": ("https://api.openai.com/v1/chat/completions", "gpt-4o-mini", "OPENAI_API_KEY"),
}
MODELS_URL = {
    "nvidia": "https://integrate.api.nvidia.com/v1/models",
    "mistral": "https://api.mistral.ai/v1/models",
    "openai": "https://api.openai.com/v1/models",
}


def list_models(provider: str) -> list[str]:
    """Anahtarın erişebildiği model kimliklerini GET /v1/models ile getirir."""
    _, _, key_env = PROVIDERS[provider]
    key = os.environ.get(key_env)
    if not key:
        raise RuntimeError(f"{key_env} ortam değişkeni ayarlanmamış.")
    req = urllib.request.Request(MODELS_URL[provider], headers={"Authorization": f"Bearer {key}"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    items = data.get("data", data) if isinstance(data, dict) else data
    return sorted(
        (m.get("id", "") if isinstance(m, dict) else str(m)) for m in (items or [])
    )


def lock_placeholders(text: str) -> tuple[str, list[str]]:
    locks: list[str] = []
    locked = text
    for pattern in PLACEHOLDER_PATTERNS:
        def repl(m: re.Match) -> str:
            locks.append(m.group(0))
            return f"@@L{len(locks) - 1}@@"
        locked = pattern.sub(repl, locked)
    return locked, locks


def unlock_placeholders(text: str, locks: list[str]) -> str:
    out = text
    for i, original in enumerate(locks):
        token = f"@@L{i}@@"
        if token in out:
            out = out.replace(token, original)
        else:
            # Esnek eşleşme en az bir '@' zorunlu kılar; yoksa çevirideki sıradan
            # "l0" dizileri de kilit sanılıp bozulur.
            # lambda: repl şablonu olarak verilirse "\\n" gibi kilitler gerçek satır sonuna dönüşürdü
            out = re.sub(rf"@{{1,2}}\s*L\s*{i}\s*@{{1,2}}", lambda _m, o=original: o, out, flags=re.IGNORECASE)
    return out


class RateLimitError(RuntimeError):
    """429 — Retry-After bilgisini taşır."""

    def __init__(self, retry_after: float = 0.0):
        super().__init__(f"hız limiti (429), {retry_after:.0f} sn beklenmeli")
        self.retry_after = retry_after


class TransientError(RuntimeError):
    """529/5xx — sunucu geçici olarak dolu/yüksek; bekleip tekrar denenebilir."""

    def __init__(self, code: int, detail: str = ""):
        super().__init__(f"API hatası {code} (geçici): {detail}")
        self.code = code


class AuthError(RuntimeError):
    """401/403 — anahtar geçersiz veya kredi/süre bitti; tekrar deneme ANLAMSIZDIR."""


def broken_locks(source: str, translated: str, locks: list[str]) -> list[str]:
    problems: list[str] = []
    for original in locks:
        if original not in translated:
            problems.append(f"eksik kod parçası: {original}")
    for leftover in re.findall(r"@{1,2}L?\s*\d+\s*@", translated):
        problems.append(f"artık kilit token'ı: {leftover}")
    return problems


def qa_check(source: str, translated: str, max_len: int) -> list[str]:
    if not translated.strip():
        return ["çeviri boş döndü"]
    problems = broken_locks(source, translated, lock_placeholders(source)[1])
    if translated == source and not lock_placeholders(source)[1]:
        problems.append("çeviri kaynağıyla aynı")
    if max_len and len(translated) > max_len:
        problems.append(f"uzunluk aşımı ({len(translated)} > {max_len})")
    if (
        not any(ch in TURKISH_CHARS for ch in translated)
        and any(ch in TURKISH_CHARS for ch in source)
        and re.search(r"[A-Za-z]{2,}", source)
    ):
        problems.append("Türkçe karakter içermiyor")
    return problems


def build_system_prompt(glossary: str, tone: str, max_len: int) -> str:
    default_tone = "oyuncuya 'sen' diliyle hitap eden samimi bir oyun dili."
    parts = [
        "Sen profesyonel bir oyun lokalizasyon çevirmenisin. Kaynak metinleri TÜRKÇEYE çeviriyorsun.",
        "KURALLAR:",
        "1. @@L0@@ gibi kilitli token'lar, {değişken}ler, %s belirteçleri ve <etiket>ler KOD PARÇASIDIR; birebir koru.",
        f"2. Ton: {tone or default_tone}",
        '3. Yanıt yalnızca şu biçimde geçerli JSON olsun: [{"i": <num>, "t": "<çeviri>"}]',
        "4. Kısa UI metinlerini öz çevir (Türkçe %15-30 daha uzun olabilir).",
    ]
    if max_len:
        parts.append(f"5. Her çeviri en fazla {max_len} karakter olsun.")
    if glossary:
        parts.append("SÖZLÜK (çevrilmez, verilen karşılık kullanılır):")
        parts.append(glossary)
    return "\n".join(parts)


def strip_reasoning(text: str) -> str:
    """Düşünen modellerin (ör. GLM 4.7 Flash) <think>…</think> bloğunu atar.

    Açılış etiketi olmadan yalnızca </think> gelirse son </think>'ten sonrası yanıttır.
    Kapanmamış <think> (kesilmiş yanıt) tamamen atılır.
    """
    t = re.sub(r"<(think|thinking|reasoning)>.*?</\1>", "", text or "", flags=re.S | re.I)
    closes = list(re.finditer(r"</(?:think|thinking|reasoning)>", t, flags=re.I))
    if closes:
        t = t[closes[-1].end():]
    t = re.sub(r"<(?:think|thinking|reasoning)>.*$", "", t, flags=re.S | re.I)
    return t.strip()


def extract_json_array(text: str) -> list[dict]:
    """Yanıttaki ilk geçerli JSON dizisini döndürür.

    İlk '[' ile son ']' arasını almak, model JSON'dan sonra köşeli parantezli not
    eklediğinde bozulurdu; bu yüzden her '[' konumundan raw_decode denenir."""
    t = re.sub(r"^```(?:json)?\s*|\s*```\s*$", "", strip_reasoning(text))
    decoder = json.JSONDecoder()
    pos = t.find("[")
    last_err: Exception | None = None
    while pos != -1:
        try:
            value, _ = decoder.raw_decode(t[pos:])
            if isinstance(value, list):
                return value
        except ValueError as err:
            last_err = err
        pos = t.find("[", pos + 1)
    if last_err is not None:
        raise ValueError(f"Yanıttaki JSON dizisi ayrıştırılamadı: {last_err}")
    raise ValueError("Yanıtta JSON dizisi yok")


def is_riva(provider: str, model: str) -> bool:
    return "riva-translate" in (model or PROVIDERS[provider][1])


def build_batches(
    pending: list[dict], batch_size: int, riva: bool, source_col: str = "source",
    char_budget: int = 6000,
) -> list[list[dict]]:
    """Akıllı paketleme: küçük iş tek istekte, büyük iş bütçe dolunca dilimlenir.
    Riva tek satır/istek ister; diğer modeller satır sayısı VE toplam boyut sınırlanır."""
    if riva:
        return [[r] for r in pending]
    batches: list[list[dict]] = []
    cur: list[dict] = []
    cur_len = 0
    for row in pending:
        row_len = len(row.get(source_col, "") or "")
        if cur and (len(cur) >= max(1, batch_size) or cur_len + row_len > char_budget):
            batches.append(cur)
            cur, cur_len = [], 0
        cur.append(row)
        cur_len += row_len
    if cur:
        batches.append(cur)
    return batches


def build_messages(model: str, system: str, payload: str) -> list[dict]:
    if "riva-translate" in (model or ""):
        return [
            {"role": "system", "content": "en-tr"},
            {"role": "user", "content": payload},
        ]
    return [
        {"role": "system", "content": system},
        {"role": "user", "content": payload},
    ]


def call_api(provider: str, model: str, system: str, payload: str) -> str:
    url, default_model, key_env = PROVIDERS[provider]
    key = os.environ.get(key_env)
    if not key:
        raise RuntimeError(f"{key_env} ortam değişkeni ayarlanmamış.")
    resolved = model or default_model
    messages = build_messages(resolved, system, payload)
    body = json.dumps({
        "model": resolved,
        "temperature": 0.3,
        "messages": messages,
    }).encode("utf-8")
    req = urllib.request.Request(
        url, data=body, method="POST",
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {key}"},
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        detail = ""
        try:
            detail = err.read().decode("utf-8", "replace")[:300]
        except OSError:
            pass
        if err.code in (404, 410):
            raise RuntimeError(
                f"Model bulunamadı ({err.code}) — sağlayıcı bu modeli emekli etmiş olabilir. "
                f"Güncel liste: python3 tools/actions_translate.py --list-models --provider {provider}"
            ) from err
        if err.code == 429:
            ra = err.headers.get("Retry-After") if err.headers else None
            try:
                ra_s = float(ra) if ra else 0.0
            except (TypeError, ValueError):
                ra_s = 0.0
            raise RateLimitError(ra_s) from err
        if err.code in (500, 502, 503, 504, 529):
            raise TransientError(err.code, detail) from err
        if err.code in (401, 403):
            raise AuthError(f"API kredisi/anahtarı reddedildi ({err.code}): {detail}") from err
        raise RuntimeError(f"API hatası {err.code}: {detail}") from err
    return data["choices"][0]["message"]["content"]


def translate_rows(
    rows: list[dict], source_col: str, tr_col: str, *, provider: str, model: str,
    glossary: str, tone: str, max_len: int, batch_size: int = 8, retries: int = 2,
) -> list[dict]:
    system = build_system_prompt(glossary, tone, max_len)
    riva = is_riva(provider, model)
    if riva:
        batch_size = 1
        if glossary.strip():
            print(
                "  riva notu: bu model saf çeviri modelidir; sözlük/ton prompt ile uygulanamaz.",
                file=sys.stderr,
            )
    pending = [r for r in rows if not (r.get(tr_col) or "").strip()]
    auth_dead = False
    auth_msg = "API kredisi/anahtarı bitti (403) — anahtar yenileyip yeniden çalıştırın; dolu satırlar korunur"
    for batch in build_batches(pending, batch_size, riva, source_col):
        items = []
        locked_map = {}
        for idx, row in enumerate(batch):
            locked, locks = lock_placeholders(row.get(source_col, ""))
            locked_map[idx] = locks
            items.append({"i": idx, "text": locked})
        payload = items[0]["text"] if riva else json.dumps(
            {"task": "translate_to_turkish", "items": items}, ensure_ascii=False
        )
        result_map: dict[int, str] = {}
        rate_limited = False
        server_busy = False
        generic_left = retries
        attempt = 0
        while attempt < retries + 2:
            attempt += 1
            try:
                content = call_api(provider, model, system, payload)
                if riva:
                    result_map[0] = str(content).strip()
                else:
                    for item in extract_json_array(content):
                        result_map[int(item["i"])] = str(item.get("t", ""))
                break
            except RateLimitError as err:
                if attempt >= retries + 2:
                    rate_limited = True
                    print(
                        f"  hız limiti: {err} — {len(batch)} satır boş bırakıldı; "
                        "dosyayı daha sonra yeniden çalıştırın (dolu satırlar atlanır)",
                        file=sys.stderr,
                    )
                    break
                wait = max(err.retry_after, 5.0 * attempt)
                print(f"  hız limiti (429): {wait:.0f} sn bekleniyor...", file=sys.stderr)
                time.sleep(wait)
            except AuthError as err:
                print(f"  {err} — kalan tüm satırlar işaretlendi, duruluyor.", file=sys.stderr)
                auth_dead = True
                break
            except TransientError as err:
                if attempt >= retries + 2:
                    server_busy = True
                    print(
                        f"  {err} — {len(batch)} satır boş bırakıldı; "
                        "sunucu şu an dolu, daha sonra yeniden çalıştırın (dolu satırlar atlanır)",
                        file=sys.stderr,
                    )
                    break
                wait = 5.0 * attempt
                print(f"  sunucu geçici olarak dolu ({err.code}): {wait:.0f} sn bekleniyor...", file=sys.stderr)
                time.sleep(wait)
            except Exception as err:  # noqa: BLE001
                generic_left -= 1
                if generic_left <= 0:
                    print(f"  hata: {err} — {len(batch)} satır çevrilemedi", file=sys.stderr)
                    break
                time.sleep(1.5 * (retries - generic_left))
        for idx, row in enumerate(batch):
            if idx in result_map:
                translated = unlock_placeholders(result_map[idx], locked_map[idx])
                row[tr_col] = translated
                row["uyari"] = " | ".join(qa_check(row.get(source_col, ""), row.get(tr_col, ""), max_len))
            elif rate_limited:
                row["uyari"] = "hız limiti (429) — anahtar limiti doldu; daha sonra yeniden çalıştırın, dolu satırlar atlanır"
            elif server_busy:
                row["uyari"] = "sunucu geçici olarak dolu — daha sonra yeniden çalıştırın, dolu satırlar atlanır"
            else:
                row["uyari"] = " | ".join(qa_check(row.get(source_col, ""), row.get(tr_col, ""), max_len))
        if auth_dead:
            break
    if auth_dead:
        print(
            "DURDU: API kredisi/anahtarı bitti (403). Çıktıya uyarı işlendi — "
            "anahtar yenileyip aynı dosyayı yeniden gönderin, dolu satırlar atlanır.",
            file=sys.stderr,
        )
        for row in pending:
            if not (row.get(tr_col) or "").strip():
                row["uyari"] = auth_msg
    return rows


HEADER_KNOWN = {"key", "id", "source", "en", "english", "text", "kaynak", "metin",
                "tr", "target", "hedef", "turkish", "türkçe", "turkce", "çeviri"}


def looks_like_header(cells: list[str]) -> bool:
    """İlk satır başlık mı? En az iki bilinen sütun adı (veya tek hücreli dosyada
    tek bilinen ad) gerekir — böylece "key,hello world" gibi bir veri satırı
    başlık sanılıp sessizce kaybolmaz."""
    known = sum(1 for c in cells if (c or "").strip().lower() in HEADER_KNOWN)
    return known >= 2 or (known == 1 and len(cells) == 1)


def process_file(
    in_path: Path, out_dir: Path, *, provider: str, model: str, glossary: str,
    tone: str, max_len: int, batch_size: int,
) -> tuple[int, int, int]:
    with in_path.open(newline="", encoding="utf-8-sig") as fh:
        all_rows = [r for r in csv.reader(fh) if any((c or "").strip() for c in r)]
    if not all_rows:
        raise SystemExit(f"hata: {in_path.name} boş görünüyor.")
    if looks_like_header(all_rows[0]):
        fieldnames = [c.strip() for c in all_rows[0]]
        data = all_rows[1:]
    else:
        fieldnames = ["key", "source", "tr"]
        data = all_rows
    if not data:
        raise SystemExit(
            f"hata: {in_path.name} içinde veri satırı yok — ilk satır başlık sayıldı. "
            "Başlığın altına çevrilecek satırları ekleyin."
        )
    rows = [dict(zip(fieldnames, r)) for r in data]
    source_col = next((c for c in fieldnames if c.lower() in ("source", "en", "english", "text", "kaynak", "metin")), None)
    if not source_col:
        source_col = fieldnames[1] if len(fieldnames) > 1 else fieldnames[0]
    tr_col = next((c for c in fieldnames if c.lower() in ("tr", "target", "hedef", "turkish", "turkce")), None)
    if not tr_col:
        tr_col = "tr"
        fieldnames.append(tr_col)

    already = sum(1 for r in rows if (r.get(tr_col) or "").strip())
    pending_keys = [id(r) for r in rows if not (r.get(tr_col) or "").strip()]
    rows = translate_rows(
        rows, source_col, tr_col, provider=provider, model=model, glossary=glossary,
        tone=tone, max_len=max_len, batch_size=batch_size,
    )
    if "uyari" not in fieldnames:
        fieldnames.append("uyari")

    # Dürüst sayaç: yalnızca bu koşuda gerçekten dolan satırlar "çevrildi" sayılır
    translated_now = sum(
        1 for r in rows
        if id(r) in pending_keys and (r.get(tr_col) or "").strip()
    )
    failed = len(pending_keys) - translated_now

    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / in_path.name
    with out_path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(fh, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(G.safe_dict(r) for r in rows)
    warned = sum(1 for r in rows if r.get("uyari"))
    durum = f"{translated_now} çevrildi"
    if failed:
        durum += f", {failed} ÇEVRİLEMEDİ"
    print(f"{in_path.name}: {len(rows)} satır ({already} dolu atlandı, {durum}, {warned} uyarı) → {out_path}")
    return translated_now, warned, failed


def check_key(provider: str) -> None:
    """Anahtar yoksa net mesajla öl (exit 1) — Actions'ta koşu KIRMIZI görünsün."""
    key_env = PROVIDERS[provider][2]
    if not os.environ.get(key_env):
        print(
            f"hata: {key_env} ortam değişkeni ayarlanmamış — çeviri yapılamaz. "
            f"GitHub'da Settings → Secrets and variables → Actions'a '{key_env}' ekleyin.",
            file=sys.stderr,
        )
        raise SystemExit(1)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--girdi", default="", help="girdi CSV kalıbı, ör: ceviri/girdi/*.csv (--list-models ile kullanılmıyorsa zorunlu)")
    parser.add_argument("--cikti", default="ceviri/cikti", help="çıktı klasörü (varsayılan: ceviri/cikti)")
    parser.add_argument("--provider", choices=["nvidia", "mistral", "openai"], default="nvidia")
    parser.add_argument("--model", default="")
    parser.add_argument("--list-models", action="store_true",
                        help="anahtarın erişebildiği model kimliklerini yazdır ve çık")
    parser.add_argument("--sozluk", default="", help="sözlük dosyası (cevrilmeyecek terimler)")
    parser.add_argument("--ton", default="")
    parser.add_argument("--max-len", type=int, default=0)
    parser.add_argument("--batch", type=int, default=8)
    args = parser.parse_args()

    if args.list_models:
        for mid in list_models(args.provider):
            print(mid)
        return

    if not args.girdi:
        parser.error("--girdi gerekli (ya da --list-models kullanın)")

    check_key(args.provider)

    glossary = ""
    if args.sozluk and Path(args.sozluk).exists():
        glossary = Path(args.sozluk).read_text(encoding="utf-8")

    files = sorted(glob.glob(args.girdi))
    if not files:
        print(f"Girdi bulunamadı: {args.girdi}")
        return

    total = warned_total = failed_total = 0
    out_dir = Path(args.cikti)
    for path in files:
        done, warned, failed = process_file(
            Path(path), out_dir, provider=args.provider, model=args.model,
            glossary=glossary, tone=args.ton, max_len=args.max_len, batch_size=args.batch,
        )
        total += done
        warned_total += warned
        failed_total += failed
    ozet = f"Toplam: {total} satır çevrildi, {warned_total} uyarı"
    if failed_total:
        ozet += f", {failed_total} satır ÇEVRİLEMEDİ — dosyayı daha sonra yeniden çalıştırın"
    print(f"\n{ozet}. Çıktılar: {out_dir}")
    if failed_total:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
