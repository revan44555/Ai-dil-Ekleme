"""tools/actions_translate.py için birim testler: python3 tests/actions_test.py"""
from __future__ import annotations

import csv
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))

import actions_translate as T  # noqa: E402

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


def test_lock_unlock():
    src = "Welcome, {player}! +%d gold <b>{0}</b>\\n"
    locked, locks = T.lock_placeholders(src)
    assert len(locks) == 6
    assert "@@L" in locked and "gold" in locked
    # birebir geri dönüşüm
    out = T.unlock_placeholders(locked, locks)
    assert out == src


def test_unlock_bozuk_token():
    locks = ["{name}"]
    out = T.unlock_placeholders("Merhaba @@ L0 @@", locks)
    assert out == "Merhaba {name}"


def test_qa():
    assert T.qa_check("Start", "Başlat", 0) == []
    # Kaynakta özel karakter (ç/ğ/ı/ö/ş/ü) varsa uyarı anlamlıdır;
    # "Ayarlar" gibi geçerli ama özel karaktersiz çeviriler uyarı almamalı.
    assert any("Türkçe" in w for w in T.qa_check("Güncelleme hazır", "Guncelleme hazir", 0))
    assert T.qa_check("Settings", "Ayarlar", 0) == []
    assert any("boş" in w for w in T.qa_check("Start", "  ", 0))
    assert any("uzunluk" in w for w in T.qa_check("Start", "Başlat", 3))
    assert any("eksik kod parçası" in w for w in T.qa_check("Hi {x}", "Selam", 0))


def test_saglayicilar():
    assert T.PROVIDERS["nvidia"][2] == "NVIDIA_API_KEY"
    assert T.PROVIDERS["nvidia"][0].startswith("https://integrate.api.nvidia.com")
    assert T.PROVIDERS["mistral"][2] == "MISTRAL_API_KEY"
    assert T.PROVIDERS["openai"][2] == "OPENAI_API_KEY"


def test_model_listesi_url_ve_list_models():
    for p in ("nvidia", "mistral", "openai"):
        assert T.MODELS_URL[p].endswith("/v1/models")

    class FakeResp:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def read(self):
            return b'{"data": [{"id": "moonshotai/kimi-k3.1-pro"}, {"id": "minimaxai/minimax-m3.1-flash"}]}'

    import os
    import urllib.request as _ur
    orig_urlopen = _ur.urlopen
    _ur.urlopen = lambda req, timeout=None: FakeResp()
    saved = os.environ.get("NVIDIA_API_KEY")
    os.environ["NVIDIA_API_KEY"] = "test-key"
    try:
        ids = T.list_models("nvidia")
    finally:
        _ur.urlopen = orig_urlopen
        if saved is None:
            os.environ.pop("NVIDIA_API_KEY", None)
        else:
            os.environ["NVIDIA_API_KEY"] = saved
    assert ids == ["minimaxai/minimax-m3.1-flash", "moonshotai/kimi-k3.1-pro"]


def test_list_models_anahtarsiz():
    import os
    saved = os.environ.pop("NVIDIA_API_KEY", None)
    try:
        T.list_models("nvidia")
        raise AssertionError("hata beklenmişti")
    except RuntimeError as e:
        assert "NVIDIA_API_KEY" in str(e)
    finally:
        if saved is not None:
            os.environ["NVIDIA_API_KEY"] = saved


def test_json_array_ayrıştırma():
    assert T.extract_json_array('```json\n[{"i": 0, "t": "Başlat"}]\n```') == [{"i": 0, "t": "Başlat"}]


def fake_api(provider, model, system, payload):  # noqa: ANN001
    items = T.extract_json_array(payload)
    ceviri = {0: "Başlat", 1: "Hoş geldin, @@L0@@!", 2: "Ayarlar"}
    return "[" + ",".join(f'{{"i": {it["i"]}, "t": "{ceviri.get(it["i"], it["text"])}"}}' for it in items) + "]"


def test_translate_rows_uctan_uca():
    rows = [
        {"key": "btn_start", "source": "Start", "tr": "", "uyari": ""},
        {"key": "msg_welcome", "source": "Welcome, {name}!", "tr": "", "uyari": ""},
        {"key": "menu", "source": "Settings", "tr": "Zaten dolu", "uyari": ""},
    ]
    original = T.call_api
    T.call_api = fake_api
    try:
        rows = T.translate_rows(rows, "source", "tr", provider="mistral", model="",
                                glossary="", tone="", max_len=0)
    finally:
        T.call_api = original
    assert rows[0]["tr"] == "Başlat"
    assert rows[1]["tr"] == "Hoş geldin, {name}!"
    assert rows[2]["tr"] == "Zaten dolu"           # dolu satır atlandı
    assert rows[2]["uyari"] == ""                  # dolu satıra QA uygulanmadı
    assert rows[1]["uyari"] == ""                  # kilit korundu → uyarı yok


def test_translate_rows_gecici_sunucu_hatasi():
    """529/5xx: ilk iki deneme başarısız, üçüncüde başarılı — akıllı bekleme çalışmalı."""
    rows = [{"key": "btn", "source": "Start", "tr": "", "uyari": ""}]
    calls = {"n": 0}

    def flaky_api(provider, model, system, payload):  # noqa: ANN001
        calls["n"] += 1
        if calls["n"] < 3:
            raise T.TransientError(529, '{"message":"Service temporarily overloaded"}')
        return '[{"i": 0, "t": "Başlat"}]'

    original = T.call_api
    T.call_api = flaky_api
    try:
        rows = T.translate_rows(rows, "source", "tr", provider="mistral", model="",
                                glossary="", tone="", max_len=0)
    finally:
        T.call_api = original
    assert calls["n"] == 3                          # 2 başarısız + 1 başarılı
    assert rows[0]["tr"] == "Başlat"
    assert rows[0]["uyari"] == ""


def test_translate_rows_sunucu_devamli_dolu():
    """529 sürekli devam ederse: denemeler tükenir, anlaşılır uyarı bırak."""
    rows = [{"key": "btn", "source": "Start", "tr": "", "uyari": ""}]

    def overloaded_api(provider, model, system, payload):  # noqa: ANN001
        raise T.TransientError(529, "overloaded")

    original = T.call_api
    T.call_api = overloaded_api
    try:
        rows = T.translate_rows(rows, "source", "tr", provider="mistral", model="",
                                glossary="", tone="", max_len=0)
    finally:
        T.call_api = original
    assert rows[0]["tr"] == ""                      # boş bırakıldı
    assert "sunucu geçici olarak dolu" in rows[0]["uyari"]


def test_process_file():
    with tempfile.TemporaryDirectory() as tmp:
        girdi = Path(tmp) / "girdi"
        girdi.mkdir()
        csv_path = girdi / "ornek.csv"
        with csv_path.open("w", newline="", encoding="utf-8") as fh:
            w = csv.writer(fh)
            w.writerow(["key", "source", "tr"])
            w.writerow(["btn_start", "Start", ""])
        original = T.call_api
        T.call_api = fake_api
        try:
            done, warned, failed = T.process_file(csv_path, Path(tmp) / "cikti", provider="mistral",
                                                  model="", glossary="", tone="", max_len=0, batch_size=8)
        finally:
            T.call_api = original
        assert done == 1 and warned == 0 and failed == 0
        with (Path(tmp) / "cikti" / "ornek.csv").open(newline="", encoding="utf-8") as fh:
            rows = list(csv.DictReader(fh))
        assert rows[0]["tr"] == "Başlat"
        assert rows[0]["uyari"] == ""


def test_check_key_anahtarsiz_exit1():
    """Anahtar yoksa SystemExit(1) — Actions'ta koşu kırmızı bitmeli (sessiz başarı tuzağı)."""
    original = os.environ.get("NVIDIA_API_KEY")
    os.environ.pop("NVIDIA_API_KEY", None)
    try:
        T.check_key("nvidia")
        raise AssertionError("check_key anahtarsız SystemExit fırlatmadı")
    except SystemExit as err:
        assert err.code == 1
    finally:
        if original is not None:
            os.environ["NVIDIA_API_KEY"] = original


def test_check_key_anahtarli_gecer():
    original = os.environ.get("NVIDIA_API_KEY")
    os.environ["NVIDIA_API_KEY"] = "test-key"
    try:
        T.check_key("nvidia")  # istisna fırlatmamalı
    finally:
        if original is not None:
            os.environ["NVIDIA_API_KEY"] = original
        else:
            os.environ.pop("NVIDIA_API_KEY", None)


def test_riva_modu_duz_metin():
    rows = [{"key": "a", "source": "Start", "tr": "", "uyari": ""}]

    msgs = T.build_messages("nvidia/riva-translate-4b-instruct-v2", "SYS", "Start")
    assert msgs[0] == {"role": "system", "content": "en-tr"}   # riva biçimi: dil çifti
    assert msgs[1] == {"role": "user", "content": "Start"}
    genel = T.build_messages("mistral-small-latest", "SYS", "P")
    assert genel[0] == {"role": "system", "content": "SYS"}     # diğer modellerde prompt aynen

    def fake_riva(provider, model, system, payload):  # noqa: ANN001
        assert provider == "nvidia"
        assert payload == "Start"          # düz metin, JSON değil
        return "Başlat"

    original = T.call_api
    T.call_api = fake_riva
    try:
        rows = T.translate_rows(rows, "source", "tr", provider="nvidia", model="",
                                glossary="", tone="", max_len=0)
    finally:
        T.call_api = original
    assert rows[0]["tr"] == "Başlat"       # düz metin yanıtı doğrudan alındı


def test_process_file_cevrilemeyen_sayar():
    """API tamamen başarısızsa: failed > 0 — 'çevrildi' sayacı dürüst kalmalı."""
    with tempfile.TemporaryDirectory() as tmp:
        csv_path = Path(tmp) / "t.csv"
        with csv_path.open("w", newline="", encoding="utf-8") as fh:
            w = csv.writer(fh)
            w.writerow(["key", "source"])
            w.writerow(["btn_x", "Start"])

        def failing_api(provider, model, system, payload):  # noqa: ANN001
            raise RuntimeError("baglanti yok")

        original = T.call_api
        T.call_api = failing_api
        try:
            done, warned, failed = T.process_file(csv_path, Path(tmp) / "cikti", provider="mistral",
                                                  model="", glossary="", tone="", max_len=0, batch_size=8)
        finally:
            T.call_api = original
        assert done == 0            # hiçbir satır gerçekten çevrilmedi
        assert failed == 1          # 1 satır ÇEVRİLEMEDİ


import os  # noqa: E402  (yukarıdaki testler için)


def test_strip_reasoning():
    assert T.strip_reasoning('<think>önce düşün</think>[{"i": 0}]') == '[{"i": 0}]'
    assert T.strip_reasoning('düşünce [1]\n</think>\n[{"i": 0}]') == '[{"i": 0}]'
    assert T.strip_reasoning('<think>yarım [1, 2') == ""
    assert T.strip_reasoning(None) == ""
    assert T.strip_reasoning("düz") == "düz"


def test_json_array_dusunme_blogu_parantezi_bozmaz():
    raw = '<think>liste: [x] ton [x]</think>\n```json\n[{"i": 0, "t": "Başlat"}]\n```'
    assert T.extract_json_array(raw) == [{"i": 0, "t": "Başlat"}]


ok("kilit/çözme", test_lock_unlock)
ok("bozuk token kurtarma", test_unlock_bozuk_token)
ok("QA kuralları", test_qa)
ok("JSON ayırma", test_json_array_ayrıştırma)
ok("sağlayıcı tanımları", test_saglayicilar)
ok("model listesi (sahte API)", test_model_listesi_url_ve_list_models)
ok("model listesi anahtarsız hata", test_list_models_anahtarsiz)
ok("çeviri döngüsü (sahte API)", test_translate_rows_uctan_uca)
ok("geçici sunucu hatası (529) kurtarma", test_translate_rows_gecici_sunucu_hatasi)
ok("sunucu devamlı dolu uyarısı", test_translate_rows_sunucu_devamli_dolu)
ok("dosya işleme (sahte API)", test_process_file)
ok("anahtarsız exit 1 (sessiz başarı tuzağı)", test_check_key_anahtarsiz_exit1)
ok("anahtarlı check_key geçer", test_check_key_anahtarli_gecer)
ok("çevrilemeyen satır sayacı", test_process_file_cevrilemeyen_sayar)
ok("riva modu (düz metin + en-tr)", test_riva_modu_duz_metin)

def test_403_hizli_dur_ve_isaretle():
    rows = [{"key": str(i), "source": f"Text {i}", "tr": "", "uyari": ""} for i in range(3)]

    def fake_403(provider, model, system, payload):  # noqa: ANN001
        raise T.AuthError("API kredisi/anahtarı reddedildi (403): Authorization failed")

    cagri = {"n": 0}
    def sayan_403(provider, model, system, payload):  # noqa: ANN001
        cagri["n"] += 1
        raise T.AuthError("403")

    original = T.call_api
    T.call_api = sayan_403
    try:
        out = T.translate_rows(rows, "source", "tr", provider="mistral", model="",
                               glossary="", tone="", max_len=0, batch_size=8, retries=2)
    finally:
        T.call_api = original
    assert cagri["n"] == 1, f"403 sonrası tekrar denememeli, çağrı={cagri['n']}"
    for r in out:
        assert "403" in (r.get("uyari") or ""), f"uyarı eksik: {r.get('uyari')}"
        assert not (r.get("tr") or "").strip()


def test_build_batches_akilli_paketleme():
    rows = [{"key": str(i), "source": "x" * 100, "tr": ""} for i in range(20)]
    # riva: her satır ayrı paket
    riva_b = T.build_batches(rows, 8, True, "source")
    assert len(riva_b) == 20
    # talimat modeli: satır sınırı (8) → 3 paket (8+8+4)
    b = T.build_batches(rows, 8, False, "source")
    assert [len(x) for x in b] == [8, 8, 4]
    # boyut bütçesi: 6000 karakter → 100'lük satırlarla 20 satır tek pakete sığar ama satır sınırı 8'i geçemez
    tek = T.build_batches(rows[:3], 8, False, "source")
    assert len(tek) == 1
    # büyük satırlar bütçeyi zorlar: 2000'lik 5 satır, bütçe 6000 → 3+2
    buyuk = [{"key": str(i), "source": "y" * 2000, "tr": ""} for i in range(5)]
    b2 = T.build_batches(buyuk, 8, False, "source")
    assert [len(x) for x in b2] == [3, 2], f"bütçe dilimlemesi: {[len(x) for x in b2]}"


ok("403 hızlı dur + çıktıya işaretle", test_403_hizli_dur_ve_isaretle)
ok("akıllı paketleme (build_batches)", test_build_batches_akilli_paketleme)


def test_unlock_siradan_l0_bozmaz():
    """Esnek kilit çözme en az bir '@' zorunlu kılar; çevirideki 'l0' bozulmamalı."""
    locked, locks = T.lock_placeholders("The level {0} boss")
    assert locks == ["{0}"]
    assert T.unlock_placeholders("Seviye lvl0 patronu", locks) == "Seviye lvl0 patronu"
    assert T.unlock_placeholders("Seviye l 0 patronu", locks) == "Seviye l 0 patronu"
    assert T.unlock_placeholders("Seviye @@ L0 @@ patronu", locks) == "Seviye {0} patronu"


def test_looks_like_header_veri_satiri():
    """Tek bilinen ad içeren çok sütunlu satır başlık sanılıp kaybolmamalı."""
    assert T.looks_like_header(["key", "source"]) is True        # gerçek başlık
    assert T.looks_like_header(["key", "hello world"]) is False  # veri satırı
    assert T.looks_like_header(["tr", "elma"]) is False          # veri satırı
    assert T.looks_like_header(["source"]) is True               # tek sütunlu başlık

def test_unlock_ters_egik_cizgi_korunur():
    """Esnek yoldan geri konan kilit ters eğik çizgi içeriyorsa (\\n, Windows yolu) yorumlanmamalı."""
    locks = ["\\n", "C:\\new\\table"]
    out = T.unlock_placeholders("Satır @@ L 0 @@ ve yol @@ L 1 @@ sonu", locks)
    assert "\n" not in out, "gerçek satır sonu üretildi"
    assert out == "Satır \\n ve yol C:\\new\\table sonu", repr(out)


def test_json_dizisi_sonrasi_aciklama_parantezi():
    """Model JSON'dan sonra köşeli parantezli açıklama eklerse ilk geçerli dizi alınmalı."""
    raw = '[{"i": 0, "t": "Merhaba"}]\nNot: bu çeviri [serbest] yapıldı.'
    assert T.extract_json_array(raw) == [{"i": 0, "t": "Merhaba"}]



ok("esnek kilit çözme sıradan l0'ı bozmaz", test_unlock_siradan_l0_bozmaz)
ok("başlık algılama veri satırını yutmaz", test_looks_like_header_veri_satiri)

ok("düşünme bloğu atılır (GLM tipi modeller)", test_strip_reasoning)
ok("düşünme bloğundaki köşeli parantez JSON'u bozmaz", test_json_array_dusunme_blogu_parantezi_bozmaz)
ok("esnek kilit çözmede ters eğik çizgi korunur", test_unlock_ters_egik_cizgi_korunur)
ok("JSON sonrası köşeli parantezli not diziyi bozmaz", test_json_dizisi_sonrasi_aciklama_parantezi)

print(f"\n{passed} test geçti.")
