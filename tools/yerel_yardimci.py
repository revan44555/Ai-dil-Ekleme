"""Yerel yardımcı: APK'yı kendi bilgisayarınızda işler; site ile yalnızca 127.0.0.1 üzerinden konuşur.

Kullanım (depo arşivindeki tools klasöründen, bir kez çalıştırıp açık bırakın):
    python3 yerel_yardimci.py                       # 127.0.0.1:8765
    python3 yerel_yardimci.py --origin http://localhost:8000   # kendi yerel sitenizi eklemek için
Derin Unity analizi için: pip install -r requirements-unity.txt  (yoksa yalnızca düz tarama çalışır)

Sunucu açılırken bir JETON yazdırır; siteye bu jetonu girersiniz. Güvenlik:
- Yalnızca 127.0.0.1'de dinler; dışarıdan erişilemez.
- Her iş isteği jeton ister; izin verilmeyen web sitelerinden (Origin) gelen istek reddedilir.
- Host başlığı 127.0.0.1/localhost değilse reddedilir (DNS yeniden bağlama saldırısına karşı).
- API anahtarı yalnızca iş süresince ortam değişkeninde tutulur; diske yazılmaz, günlüğe düşmez.
- APK geçici klasörde işlenir ve iş bitince silinir. Dosya siteye yüklenmez.
- Aynı anda yalnızca bir iş çalışır.
"""
from __future__ import annotations

import argparse
import json
import os
import secrets
import shutil
import tempfile
import threading
import time
import traceback
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import unquote

import actions_translate as T  # noqa: E402
import unity_strings as U  # noqa: E402

VERSION = "1"
MAX_UPLOAD = 1500 * 1024 * 1024
DEFAULT_ORIGINS = {"https://revan44555.github.io"}
ALLOWED_HOSTS = {"127.0.0.1", "localhost"}

JOBS: dict[str, dict[str, Any]] = {}
JOBS_LOCK = threading.Lock()
RUN_LOCK = threading.Lock()  # aynı anda tek iş


def _set_progress(job: dict[str, Any], stage: str, percent: int, message: str = "") -> None:
    with JOBS_LOCK:
        job.update({"asama": stage, "yuzde": max(0, min(100, int(percent))), "mesaj": message})


def run_job(job: dict[str, Any], apk_path: Path, provider: str, model: str, api_key: str, engine: str) -> None:
    key_env = T.PROVIDERS[provider][2] if provider else ""
    old_env = os.environ.get(key_env) if key_env else None
    try:
        _set_progress(job, "Arşiv açılıyor", 5, "APK taranıyor")
        collector = U.CandidateCollector(U.MAX_CANDIDATES)
        stats: dict[str, Any] = {
            "heuristic_files": 0, "scanned_bytes": 0, "skipped_large": 0,
            "read_errors": 0, "unitypy_objects": 0, "unitypy_errors": 0,
        }
        unitypy_note = ""
        if engine in {"auto", "unitypy"}:
            _set_progress(job, "Unity nesneleri çözülüyor", 15, "UnityPy ile TextAsset/MonoBehaviour okunuyor")
            try:
                U.extract_with_unitypy(apk_path, collector, stats)
            except Exception as exc:  # UnityPy yoksa ya da dosya Unity değilse: düz tarama devam eder
                unitypy_note = f"UnityPy kullanılamadı: {exc}"
        if engine in {"auto", "heuristic"}:
            _set_progress(job, "Dosyalar taranıyor", 35, "Metin adayları toplanıyor")
            U.extract_heuristic(apk_path, collector, stats)

        candidates = collector.rows
        ai_model = ""
        ai_stats = {"kept": len(candidates), "rejected": 0, "unclassified": 0}
        if provider:
            if not api_key:
                raise ValueError("AI için API anahtarı gerekli.")
            os.environ[key_env] = api_key
            total = len(candidates)

            def on_batch(done: int, _total: int) -> None:
                pct = 45 + int(45 * done / max(1, total))
                _set_progress(job, "AI inceliyor", pct, f"{done}/{total} aday incelendi")

            _set_progress(job, "AI inceliyor", 45, f"{total} aday gönderiliyor")
            candidates, ai_model, ai_stats = U.classify_candidates(
                candidates, provider, model, batch_size=20, min_confidence=0.60, on_batch=on_batch,
            )

        _set_progress(job, "Tamamlanıyor", 95, "Sonuç hazırlanıyor")
        rows = [
            {
                "key": r.get("key", ""), "source": r.get("source", ""), "target": "",
                "resourcePath": r.get("source_path", ""), "objectType": r.get("object_type", ""),
                "fieldPath": r.get("field_path", ""), "assetName": r.get("asset_name", ""),
                "candidateKind": r.get("candidate_kind", ""), "category": r.get("category", ""),
                "confidence": r.get("confidence", ""), "reason": r.get("reason", ""),
            }
            for r in candidates
        ]
        report = [
            f"Motor: {engine}" + (f" · {unitypy_note}" if unitypy_note else ""),
            f"Taranan veri: {stats['scanned_bytes'] / 1024 / 1024:.1f} MiB",
            f"Aday: {len(collector.rows)} · AI sonrası: {len(rows)}",
            f"AI modeli: {ai_model or 'kullanılmadı'}",
        ]
        if collector.skipped:
            report.append(f"UYARI: aday sınırı nedeniyle {collector.skipped} aday atlandı.")
        with JOBS_LOCK:
            job.update({"durum": "bitti", "asama": "Bitti", "yuzde": 100, "mesaj": "Tamam",
                        "sonuc": {"rows": rows, "rapor": "\n".join(report)}})
    except Exception as exc:
        # Hata metni anahtar içermez (anahtar yalnızca ortamda); yine de kısa tutulur.
        with JOBS_LOCK:
            job.update({"durum": "hata", "asama": "Hata", "mesaj": str(exc)[:300]})
        traceback.print_exc()
    finally:
        if key_env:
            if old_env is None:
                os.environ.pop(key_env, None)
            else:
                os.environ[key_env] = old_env
        shutil.rmtree(apk_path.parent, ignore_errors=True)
        RUN_LOCK.release()


class Handler(BaseHTTPRequestHandler):
    server_version = "AIDilYardimci/" + VERSION
    token = ""
    origins: set[str] = set(DEFAULT_ORIGINS)

    def log_message(self, fmt: str, *args: Any) -> None:  # günlükte istek gövdeleri/anahtarlar olmasın
        return

    # ---- yardımcılar ----
    def _origin_ok(self) -> str | None:
        origin = self.headers.get("Origin", "")
        if not origin:
            return ""  # doğrudan istemci (ör. curl) — jeton zaten şart
        return origin if origin in self.origins else None

    def _host_ok(self) -> bool:
        host = (self.headers.get("Host", "") or "").split(":")[0]
        return host in ALLOWED_HOSTS

    def _send_json(self, status: int, data: dict[str, Any], origin: str) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self._cors(origin)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _cors(self, origin: str) -> None:
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers",
                         "Content-Type, X-Token, X-Dosya-Adi, X-Saglayici, X-Model, X-Anahtar, X-Motor")
        self.send_header("Access-Control-Max-Age", "600")

    def _guard(self, need_token: bool) -> str | None:
        """İsteği doğrular; geçerliyse Origin (ya da boş) döner, aksi halde yanıtı yazar ve None döner."""
        origin = self._origin_ok()
        if not self._host_ok():
            self._send_json(403, {"hata": "Geçersiz Host."}, "")
            return None
        if origin is None:
            self._send_json(403, {"hata": "Bu site adresine izin verilmiyor."}, "")
            return None
        if need_token and not secrets.compare_digest(self.headers.get("X-Token", ""), self.token):
            self._send_json(401, {"hata": "Jeton geçersiz. Yardımcı penceresindeki jetonu girin."}, origin)
            return None
        return origin

    # ---- yollar ----
    def do_OPTIONS(self) -> None:
        origin = self._origin_ok()
        self.send_response(204 if origin is not None else 403)
        self._cors(origin or "")
        # Chrome Private Network Access: genel bir siteden 127.0.0.1'e giden ön istek için gerekli.
        if self.headers.get("Access-Control-Request-Private-Network", ""):
            self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:
        path = self.path.split("?")[0]
        if path == "/saglik":
            origin = self._guard(need_token=False)
            if origin is not None:
                self._send_json(200, {"ok": True, "surum": VERSION}, origin)
            return
        if path.startswith("/is/"):
            origin = self._guard(need_token=True)
            if origin is None:
                return
            parts = path.strip("/").split("/")
            job_id = unquote(parts[1]) if len(parts) > 1 else ""
            with JOBS_LOCK:
                job = JOBS.get(job_id)
                snapshot = dict(job) if job else None
            if snapshot is None:
                self._send_json(404, {"hata": "İş bulunamadı."}, origin)
                return
            if len(parts) == 3 and parts[2] == "sonuc":
                if snapshot.get("durum") != "bitti":
                    self._send_json(409, {"hata": "İş henüz bitmedi."}, origin)
                    return
                self._send_json(200, snapshot["sonuc"], origin)
                return
            public = {k: snapshot.get(k) for k in ("durum", "asama", "yuzde", "mesaj")}
            self._send_json(200, public, origin)
            return
        self._send_json(404, {"hata": "Bilinmeyen yol."}, self._origin_ok() or "")

    def do_POST(self) -> None:
        if self.path.split("?")[0] != "/is":
            self._send_json(404, {"hata": "Bilinmeyen yol."}, self._origin_ok() or "")
            return
        origin = self._guard(need_token=True)
        if origin is None:
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if length <= 0 or length > MAX_UPLOAD:
            self._send_json(413 if length > MAX_UPLOAD else 400, {"hata": "APK boyutu geçersiz."}, origin)
            return
        name = unquote(self.headers.get("X-Dosya-Adi", "oyun.apk"))[:200]
        if not name.lower().endswith(".apk"):
            self._send_json(400, {"hata": "Yalnızca .apk dosyası kabul edilir."}, origin)
            return
        provider = (self.headers.get("X-Saglayici", "") or "").strip().lower()
        if provider and provider not in T.PROVIDERS:
            self._send_json(400, {"hata": "Desteklenmeyen AI sağlayıcısı: " + provider +
                                          ". Yerel yardımcı için mistral, openai veya nvidia seçin."}, origin)
            return
        engine = (self.headers.get("X-Motor", "auto") or "auto").strip().lower()
        if engine not in {"auto", "unitypy", "heuristic"}:
            engine = "auto"
        model = (self.headers.get("X-Model", "") or "").strip()[:200]
        api_key = self.headers.get("X-Anahtar", "") or ""

        if not RUN_LOCK.acquire(blocking=False):
            self._send_json(409, {"hata": "Başka bir iş çalışıyor. Bitmesini bekleyin."}, origin)
            return

        work = Path(tempfile.mkdtemp(prefix="aide-apk-"))
        apk_path = work / "input.apk"
        try:
            remaining = length
            with apk_path.open("wb") as fh:
                while remaining > 0:
                    chunk = self.rfile.read(min(1024 * 1024, remaining))
                    if not chunk:
                        break
                    fh.write(chunk)
                    remaining -= len(chunk)
            if remaining:
                raise IOError("Yükleme yarıda kesildi.")
        except Exception:
            RUN_LOCK.release()
            shutil.rmtree(work, ignore_errors=True)
            self._send_json(400, {"hata": "Yükleme tamamlanamadı."}, origin)
            return

        job_id = uuid.uuid4().hex
        job = {"durum": "calisiyor", "asama": "Başlatılıyor", "yuzde": 0, "mesaj": "",
               "baslangic": time.time(), "sonuc": None}
        with JOBS_LOCK:
            JOBS[job_id] = job
        threading.Thread(target=run_job, args=(job, apk_path, provider, model, api_key, engine),
                         daemon=True).start()
        self._send_json(202, {"id": job_id}, origin)


def make_server(port: int, origins: set[str], token: str, host: str = "127.0.0.1") -> ThreadingHTTPServer:
    Handler.token = token
    Handler.origins = set(origins)
    return ThreadingHTTPServer((host, port), Handler)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--origin", action="append", default=[],
                        help="ek izinli site adresi (ör. http://localhost:8000); birden çok kez verilebilir")
    args = parser.parse_args()
    token = secrets.token_urlsafe(18)
    origins = set(DEFAULT_ORIGINS) | set(args.origin)
    server = make_server(args.port, origins, token)
    print("AI Dil Ekleme yerel yardımcı çalışıyor.")
    print(f"Adres : http://127.0.0.1:{server.server_address[1]}")
    print(f"JETON : {token}")
    print("Siteye bu jetonu girin. Kapatmak için Ctrl+C.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
