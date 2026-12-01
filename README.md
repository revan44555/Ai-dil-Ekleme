# AI Dil Ekleme 🇹🇷

Unity oyunlarına **Türkçe dil desteği** eklemek için istemci taraflı (sunucusuz) web aracı ve
teknik rehber. Kendi oyunlarınızda veya geliştiriciden izin aldığınız içeriklerde kullanım içindir.

## Ne içerir?

- **📖 Rehber:** Unity'nin metin mimarisi, Mono/IL2CPP farkları, Unity Localization paketi akışı,
  font (TextMeshPro) hazırlığı ve Türkçeye özel tuzaklar (İ/ı problemi, ek uyumu, metin uzunluğu).
- **🔧 Çeviri Aracı:** Unity String Table dışa aktarımlarını (**CSV / XLIFF / PO**) yükleyip
  yapay zekâ ile Türkçeye çevirir.
  - Yer tutucu koruması: `{değişken}`, `%s`, `<b>` gibi kod parçaları LLM'e kilitli gider (`@@L0@@`)
    ve bozulması imkânsızlaşır.
  - Otomatik QA: eksik yer tutucu, boş çeviri, uzunluk aşımı, Türkçe karakter kontrolü.
  - Sözlük (çevrilmeyecek terimler) ve ton ayarı.
  - Manuel mod: AI'sız elle doldurup QA çalıştırma.
  - **Ayarlar sekmesi:** teknik ayarlar (sağlayıcı, anahtar, sütun, model, davranış, sözlük) ayrı menüde.
  - **Otomatik oturum kaydı:** yüklenen dosya ve çeviriler tarayıcıda (IndexedDB) saklanır;
    siteye yeniden girince kaldığınız yerden devam edersiniz. Ayarlar'da sıfırlama düğmesi var.
  - **Log paneli:** hata ve uyarıların zaman damgalı kaydı — her hatanın sebebi yazar;
    log'u indirebilir veya sıfırlayabilirsiniz.
  - API anahtarı yalnızca tarayıcınızda saklanır; hiçbir veri sunucuya gönderilmez.
- **🧩 Ek Uyumu:** Türkçe durum eklerini (yönelme, bulunma, ayrılma, genitif, belirtme, sahiplik, çoğul)
  ünlü uyumu + yumuşama/sertleşme kurallarıyla üretir; `{player}` gibi yer tutucuların çevirisinde kullanılır.
- **⚖️ Kullanım Koşulları:** klasik sorumluluk reddi ve yasal uyarılar.

## GitHub Actions ile çeviri (kolay yol)

AI'ı tarayıcı yerine GitHub'in sunucusunda çalıştırabilirsin — anahtar repo secret'ında kalır:

1. Settings → Secrets and variables → Actions → `NVIDIA_API_KEY` secret'ını ekle
   ([build.nvidia.com](https://build.nvidia.com) ücretsiz anahtarı; alternatifler: `MISTRAL_API_KEY`, `OPENAI_API_KEY`).
2. Çevrilecek CSV'yi `ceviri/girdi/` klasörüne koyup push'la (veya Actions → Run workflow).
3. Sonuç `ceviri/cikti/` klasörüne otomatik commit'lenir.

Model seçimi ve kalite rehberi: [docs/MODELLER.md](docs/MODELLER.md) · Detaylı akış ve şema: [docs/ROADMAP.md](docs/ROADMAP.md)

## Komut satırı araçları

Web aracının yanında iki Python CLI vardır (`tools/`), apktool gerektiren adımlar için:

```bash
# v2: APK'dan Android kaynak metinlerini çıkar → web aracında çevir → values-tr üret ve paketle
python3 tools/apk_strings.py extract oyun.apk -o metinler.csv
python3 tools/apk_strings.py inject oyun-apk/ -i metinler-tr.csv --build oyun-tr.apk

# v3: Unity veri katmanından metin adayları çıkar (IL2CPP metadata / Mono DLL / herhangi dosya)
python3 tools/unity_strings.py extract oyun.apk -o adaylar.csv
python3 tools/unity_strings.py extract Assembly-CSharp.dll -m mono -o adaylar.csv
```

Not: `extract`/`--build` için [apktool](https://apktool.org) ve Java gerekir; imzalama
`zipalign` + `apksigner` ile elle yapılır. `unity_strings.py` sezgiseldir; aday listesi
gürültü içerir, web aracında tablodan ayıklayın.

## Kullanım

1. Unity projenize [Unity Localization paketini](https://docs.unity3d.com/Packages/com.unity.localization@latest) kurun,
   `tr` locale'ini ekleyin ve String Table'ı CSV/XLIFF/PO olarak dışa aktarın.
2. Sitedeki Çeviri Aracı'na dosyayı yükleyin, sağlayıcı + API anahtarı girin, çeviriyi çalıştırın.
3. QA raporunu kontrol edin, çevrilmiş dosyayı indirip Unity'ye geri aktarın.

## Sitenin yayına alınması (GitHub Pages)

Bu depo tamamen statiktir (backend yok):

1. Settings → Pages → Source: `Deploy from a branch`.
2. Branch: `main` / `/ (root)` → Save.
3. Birkaç dakika sonra `https://revan44555.github.io/Ai-dil-Ekleme/` adresinde yayınlanır.

## Yerel çalıştırma

Sunucu gerekmez; `index.html` dosyasını tarayıcıda açmanız yeterli.

```bash
# isteğe bağlı: yerel sunucu
python3 -m http.server 8080
# http://localhost:8080
```

## Testler

Ayrıştırıcı ve QA mantığı Node ile test edilir:

```bash
node tests/parsers.test.js     # CSV/XLIFF/PO ayrıştırıcılar + QA (18 test)
node tests/suffix.test.js      # ek uyumu motoru (36 test)
node tests/translate.test.js   # model listesi + prompt (10 test)
node tests/session.test.js     # oturum kalıcılığı (8 test)
node tests/utils.test.js       # yer tutucu kilidi + robot URL'leri (8 test)
python3 tests/tools_test.py    # APK/Unity CLI araçları (7 test)
python3 tests/actions_test.py  # Actions çeviri betiği (19 test)
```

Push ve PR'larda testler GitHub Actions'ta da koşar (`.github/workflows/test.yml`).

## Sorumluluk reddi

Bu araç **"olduğu gibi"** sunulur, hiçbir garanti verilmez. Yalnızca **kendi oyunlarınızda veya
yazılı izin aldığınız içeriklerde** kullanın. Telif hakkıyla korunan oyunları izinsiz değiştirmek
ve dağıtmak yasalara aykırı olabilir; tüm sorumluluk kullanıcıya aittir. Ayrıntılar:
sitedeki Kullanım Koşulları sekmesi ve [docs/unity-analiz.md](docs/unity-analiz.md).

## Yol haritası

- [x] v1: Unity odaklı rehber + CSV/XLIFF/PO çeviri aracı
- [x] v2: APK `values-tr/strings.xml` otomasyonu (`tools/apk_strings.py`)
- [x] v3: Unity asset/metadata metin çıkarma, sezgisel tarama (`tools/unity_strings.py`)
- [x] v4: Ek uyumu (agglutinasyon) yardımcısı (site + `js/suffix.js`)
- [ ] v5: Çeviri belleği (tekrar eden cümleleri otomatik doldurma) ve Unity paket içi
  String Table doğrudan düzenleme (AssetRipper/UABEA entegrasyonu)
