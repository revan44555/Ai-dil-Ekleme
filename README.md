# AI Dil Ekleme 🇹🇷

Unity oyunlarına **Türkçe dil desteği** eklemek için istemci taraflı (sunucusuz) web aracı ve
teknik rehber. Kendi oyunlarınızda veya geliştiriciden izin aldığınız içeriklerde kullanım içindir.

## Ne içerir?

- **📖 Rehber:** Unity'nin metin mimarisi, Mono/IL2CPP farkları, Unity Localization paketi akışı,
  font (TextMeshPro) hazırlığı ve Türkçeye özel tuzaklar (İ/ı problemi, ek uyumu, metin uzunluğu).
- **🔧 Çeviri Aracı:** APK'yı seçtiğinizde AI metin adaylarını seçip Türkçeye çevirir;
  Actions robotu yolu **CSV** dosyalarını çevirir. Elle dosya yükleme + elle "Çeviriyi başlat"
  bölümü kaldırıldı — çeviriyi AI başlatır ve sürdürür.
  - Yer tutucu koruması: `{değişken}`, `%s`, `<b>` gibi kod parçaları LLM'e kilitli gider (`@@L0@@`)
    ve bozulması imkânsızlaşır.
  - Otomatik QA: eksik yer tutucu, boş çeviri, uzunluk aşımı, Türkçe karakter kontrolü.
  - Sözlük (çevrilmeyecek terimler) ve ton ayarı.
  - **Ayarlar sekmesi:** teknik ayarlar (sağlayıcı, anahtar, sütun, model, davranış, sözlük) ayrı menüde.
  - **Kalıcı çeviri önbelleği:** çevrilen her kaynak metin (sağlayıcı + model bazlı) tarayıcıda
    saklanır (en çok 3000 kayıt). Aynı metin tekrar çevrilmek istendiğinde API çağrısı yapılmaz,
    önbellekteki çeviri kabul edilir — hız limiti kesintileri ve tekrar eden metinler 0'dan başlamaz.
  - **Otomatik oturum kaydı:** yüklenen dosya ve çeviriler tarayıcıda (IndexedDB) saklanır;
    siteye yeniden girince kaldığınız yerden devam edersiniz. Ayarlar'da sıfırlama düğmesi var.
  - **Kesinti farkındalığı:** çeviri sırasında sayfa yenilenirse/site kapanırsa durum
    (kaç satır çevrilmişti) hem IndexedDB hem senkron localStorage bayrağıyla kaydedilir;
    dönüşte "Çeviri yarıda kaldı" bildirimi çıkar: **Devam et** (yalnızca boş satırlar çevrilir)
    veya **Şimdilik durdur**.
  - **Geçici durdurma + hız limiti önbelleği:** "Duraklat" çeviriyi tamamen durdurmaz —
    çevrilen satırlar korunur, "Devam et" ile gerçekten kaldığı yerden sürer. API dakika
    limiti (429) dolunca çeviri önce kendisi bekleyip sürdürür: sağlayıcının Retry-After
    süresine uyulur (en çok 3 bekleme, 15–120 sn); bütçe bitince geçici durdurulur.
    Kalan batch'lere hatalı istek atılmaz ve yeniden başlatınca 0'dan başlanmaz,
    çevrilen satırlar kabul edilir.
  - **Log paneli:** hata ve uyarıların zaman damgalı kaydı — her hatanın sebebi yazar;
    log'u indirebilir veya sıfırlayabilirsiniz.
  - **QA denetimleri:** yer tutucu bütünlüğü, uzunluk, Türkçe karakter uyarısının yanına
    "aynı çeviri farklı kaynak satırlarda tekrarlanıyor" denetimi de eklendi; çeviri bitince
    ve QA çalıştırılınca ilgili satırlar otomatik işaretlenir.
  - API anahtarı tarayıcıda tutulur: varsayılan olarak yalnızca açık sekmede (`sessionStorage`; sekme kapanınca silinir), "Bu cihazda kalıcı sakla" işaretlenirse `localStorage`'da. "Kayıtlı anahtarı sil" ikisini de temizler (`js/key-store.js`). Çeviri ve APK metin sınıflandırması için ilgili metinler seçilen AI sağlayıcısına API isteğiyle gönderilir; APK dosyasının kendisi siteye yüklenmez.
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

## APK ve Unity AI metin analizi

**Yerel yardımcı (önerilen):** `tools/yerel_yardimci.py` bilgisayarınızda çalışır; APK'yı Python ile (UnityPy + AI) işler ve siteye yalnızca metin satırlarını döndürür. Sunucu, Actions veya APK yüklemesi gerekmez. Kullanım: depo arşivini indirin, `tools` klasöründe `python3 yerel_yardimci.py` çalıştırın, çıkan jetonu sayfaya girin.


> **Sınırlar:** Tarayıcı taraması en çok 12.000 metin adayı üretir; sınıra ulaşılırsa rapora açık bir uyarı yazılır ve kalan dosyalar taranmaz (Unity veri dosyaları önce taranır). Unity izi bulunmayan paketlerde (ör. Android) uyarı gösterilir ve AI analizi yalnızca onayınızla başlar. Analiz sırasında **Durdur** düğmesi AI sınıflandırmasını da durdurur.


APK kartında tarayıcı önce metin kaynaklarını ve belirli Unity ikili dosyalarındaki okunabilir dizeleri tarar. Ardından AI, kaynak yolu ve dosya bağlamıyla adayları değerlendirir; diyalog, arayüz, görev, eşya gibi oyuncuya görünen metinleri seçer. Seçilen metinler mevcut AI çeviri motoruna aktarılır. APK'nin kendisi AI sağlayıcısına veya siteye yüklenmez.

Tarayıcıdaki ZIP taraması, Unity SerializedFile nesnelerini açan tam bir Unity ayrıştırıcısı değildir. Tam Unity TextAsset / MonoBehaviour alan çıkarımı için yerel Python CLI ve UnityPy kullanılır:

~~~bash
# Bir kere kur
python3 -m pip install -r requirements-unity.txt

# Yerel Unity nesnelerini çıkar, AI ile oyun metinlerini seç (Mistral örneği)
MISTRAL_API_KEY=... python3 tools/unity_strings.py extract oyun.apk \
  --engine auto --ai --provider mistral --model mistral-small-latest \
  --min-confidence 0.60 -o adaylar.csv

# Çevrilmiş Unity CSV'sini (tr sütunu doldurulmuş) APK derleme hattına geri yaz:
python3 tools/build_tr_apk.py oyun.apk -o oyun-tr.apk --csv android-tr.csv \
  --unity-csv adaylar-tr.csv --no-translate --ks oyun.jks --ks-pass env:APK_KS_PASS

# UnityPy olmadan yalnızca APK içindeki yazdırılabilir metinleri tara
python3 tools/unity_strings.py extract oyun.apk --engine heuristic -o ham-adaylar.csv

# Unity asset'lerinde eksik TypeTree varsa isteğe bağlı yardımcı bileşen
python3 -m pip install "UnityPy[ttgen]==1.25.4"
~~~

AI sınıflandırması için CLI tarafında NVIDIA_API_KEY, MISTRAL_API_KEY veya OPENAI_API_KEY ortam değişkeni kullanılır. NVIDIA'nın yalnızca çeviri yapan Riva modeli analiz için uygun değildir; CLI erişilebilir bir sohbet modelini model listesinden seçmeyi dener. Model kataloğu/API yetkisi yoksa --model ile sohbet/talimat modeli belirtin.

- UnityPy, APK/AssetBundle/SerializedFile yapısını açar; TextAsset ve MonoBehaviour alanlarını okur.
- TypeTree dosyada yoksa isteğe bağlı TypeTreeGenerator, Mono DLL veya IL2CPP ikilisinden alan ağacını üretmeyi dener.
- AI kaynak metnini değiştirmez; yalnızca adayın çevrilebilir olup olmadığını, kategorisini ve güven puanını döndürür.
- Çıktı CSV'si kaynak yolu, nesne türü, alan yolu, `object_id`, `container_path` ve AI kararını korur; geri yazma bu kimliklerle kaynak dosyayı yeniden doğrular.
- Unity TextAsset için sınırlı geri yazma eklendi: bağımsız `.assets` dosyalarındaki JSON alanları ve açıkça `.txt/.text` olan düz metin satırları, `container_path + object_id + SerializedFile + asset_name` eşleşmesiyle güncellenir.
- `.bundle/.unity3d` dosyaları çıkarılabilir; ancak yeniden paketleme güvenli biçimde doğrulanmadığı için geri yazılmaz. Build raporunda salt okunur bırakılan satır sayısı bildirilir.
- Unity geri yazımı yalnızca `--unity-csv` ile APK derleme hattına bağlanır; apktool'un çözdüğü bağımsız `.assets` dosyası doğrulanıp güncellenir, ardından APK yeniden paketlenir ve imzalanır.
- MonoBehaviour, Unity Localization ScriptableObject tabloları, binary TextAsset ve belirsiz yapılandırılmış dosyalar henüz yazılmaz. Bu türler için AssetRipper/Cpp2IL ve türe özel yazıcılar ayrı sonraki aşamalardır.

Android manifesti ve res/values/strings.xml için apktool kullanan araçlar:

~~~bash
python3 tools/apk_strings.py extract oyun.apk -o android-metinleri.csv
python3 tools/apk_strings.py inject oyun-apk/ -i android-metinleri-tr.csv --build oyun-tr.apk
~~~

Not: apk_strings.py için apktool ve Java gerekir; imzalama zipalign + apksigner ile ayrıca yapılır.

### Uçtan uca Türkçe APK üretimi (sök → AI çevir → paketle → imzala)

tools/build_tr_apk.py bu adımların tamamını tek komutta çalıştırır:

~~~bash
# Gereksinimler PATH'te: apktool, java, zipalign, apksigner (SDK build-tools)
# Debug anahtarı üretilecekse ayrıca keytool gerekir.
# AI anahtarı: MISTRAL_API_KEY / OPENAI_API_KEY / NVIDIA_API_KEY ortam değişkeni

# Tam hatı: APK'yı söker, Android string/array/plurals kaynaklarını çevirir,
# values-tr yazar, yeniden paketler, zipalign + apksigner ile imzalar ve doğrular.
# --debug-signing yalnızca test içindir; dağıtım imzası değildir:
MISTRAL_API_KEY=... python3 tools/build_tr_apk.py oyun.apk -o oyun-tr.apk --debug-signing

# Hazır çeviri CSV'niz varsa AI'yı atlayıp test APK'sı üret:
python3 tools/build_tr_apk.py oyun.apk -o oyun-tr.apk --csv hazir-tr.csv --no-translate --debug-signing

# Dağıtım/orijinal uygulama imzası için mevcut keystore kullanın:
APK_KS_PASS=... APK_KEY_PASS=... python3 tools/build_tr_apk.py oyun.apk -o oyun-tr.apk \\
  --ks benim.jks --ks-pass env:APK_KS_PASS --ks-key-pass env:APK_KEY_PASS --ks-alias anahtaring
~~~

- Keystore otomatik oluşturulmaz. Test için `--debug-signing` açıkça seçilmelidir.
- Depoda imza anahtarı bulunmaz (`*.keystore`, `*.jks` git tarafından yok sayılır). `--debug-signing`
  yerel bir test anahtarı üretir; bu dosyayı asla commit etmeyin ve paylaşmayın.
- Debug imzası, orijinal uygulamanın imzasıyla aynı değildir; mevcut uygulamanın üzerine güncelleme
  kurulmasını veya Play Store dağıtımını garanti etmez. Orijinal sertifikaya erişiminiz yoksa
  yeniden imzalanan APK'yı ayrı paket olarak test edin; uygulamayı kaldırmadan önce kayıtlarınızı yedekleyin.
- Parolaları komut satırına düz metin olarak yazmayın; `env:DEĞİŞKEN` veya `file:YOL` kullanın.
- Çeviri sonuçları `<çıktı-adı>.ceviri.csv` dosyasına da yazılır; uyarıları buradan denetleyebilirsiniz.
- Dış araç çağrıları 10 dakikalık zaman aşımıyla sınırlandırılır; geçici APK çözümleme klasörü işlem sonunda silinir. Hata ayıklama için `--keep-workdir` kullanabilirsiniz.
- Oyunun metinleri Android kaynaklarında değil Unity veri dosyalarındaysa önce
  `tools/unity_strings.py` ile adayları çıkarın; bu araç sizi yönlendirir.

## Kullanım

1. Unity projenize [Unity Localization paketini](https://docs.unity3d.com/Packages/com.unity.localization@latest) kurun,
   `tr` locale'ini ekleyin ve String Table'ı CSV/XLIFF/PO olarak dışa aktarın.
2. Sitedeki Çeviri Aracı'nda APK'yı seçin (veya CSV'yi Actions robotuna bırakın), sağlayıcı + API anahtarı girin; çeviriyi AI çalıştırır.
3. QA raporunu kontrol edin, çevrilmiş dosyayı indirip Unity'ye geri aktarın.

## Sitenin yayına alınması (GitHub Pages)

Bu depo tamamen statiktir (backend yok):

1. Settings → Pages → Source: `Deploy from a branch`.
2. Branch: `main` / `/ (root)` → Save.
3. Birkaç dakika sonra `https://revan44555.github.io/Ai-dil-Ekleme/` adresinde yayınlanır.

## Yerel çalıştırma

Sunucu gerekmez; ana sayfa için `index.html`, çeviri aracı için `arac/index.html` dosyasını tarayıcıda açmanız yeterli.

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
node tests/translate.test.js   # model listesi + AI metin sınıflandırması
node tests/session.test.js     # oturum kalıcılığı (8 test)
node tests/utils.test.js       # yer tutucu kilidi + robot URL'leri (9 test)
node --test tests/dom.test.js  # arac/index.html ↔ JS DOM bağlantısı + anahtar saklama güvenliği (7 test)
node --test tests/landing.test.js  # ana sayfa: bağlantılar, erişilebilirlik, yerel yazı tipi, og görseli, doğru-iddia kuralı (11 test)
node --test tests/key_store.test.js # API anahtarı deposu: oturum/kalıcı geçişi, hata dayanıklılığı (8 test)
node --test tests/compare.test.js   # model karşılaştırma aracı (8 test)
node --test tests/worker.test.js    # Cloudflare proxy: origin, şifre, model izin listesi (10 test)
python3 tests/tools_test.py    # APK/UnityPy/AI sınıflandırma CLI testleri
python3 tests/actions_test.py  # Actions çeviri betiği, <think> ayıklama dahil (21 test)
python3 tests/build_apk_test.py # APK hattı ve imzalama güvenlik testleri
python3 tests/kanit_test.py    # KANIT rapor biçimi (4 test)
```

Push ve PR'larda testler GitHub Actions'ta da koşar (`.github/workflows/test.yml`).

Ayrı Android smoke workflow'u (`.github/workflows/android-smoke.yml`) gerçek Gradle APK'sını Apktool + zipalign + apksigner ile yeniden üretir, Android emülatörüne kurar ve `string`, `string-array`, `plurals` Türkçe kaynaklarının uygulama çalışma anında yüklendiğini doğrular.

## KANIT kuralı (ajanlar için)

Bu depoda çalışan ajanlar **her isteğin sonunda** kanıt raporu verir: commit SHA,
diff stat, `file:line` kod kanıtı, test sonuçları ve CI check-run durumları.
Kuralın kaynağı [AGENTS.md](AGENTS.md); tek komutluk kanıt üreticisi:

~~~bash
python3 tools/kanit.py                 # testleri de koşar
python3 tools/kanit.py --no-tests      # yalnızca git + CI kanıtı
~~~

Kanıt toplanamıyorsa rapor "görülemedi" yazar; sonuç uydurulmaz.

## Sorumluluk reddi

Bu araç **"olduğu gibi"** sunulur, hiçbir garanti verilmez. Yalnızca **kendi oyunlarınızda veya
yazılı izin aldığınız içeriklerde** kullanın. Telif hakkıyla korunan oyunları izinsiz değiştirmek
ve dağıtmak yasalara aykırı olabilir; tüm sorumluluk kullanıcıya aittir. Ayrıntılar:
sitedeki Kullanım Koşulları sekmesi ve [docs/unity-analiz.md](docs/unity-analiz.md).

## Yol haritası

- [x] v1: Unity odaklı rehber + CSV/XLIFF/PO çeviri aracı
- [x] v2: APK `values-tr/strings.xml` otomasyonu (`tools/apk_strings.py`)
- [x] v3: UnityPy ile gerçek TextAsset/MonoBehaviour nesne çıkarımı + ham ikili tarama + AI aday sınıflandırması (tools/unity_strings.py)
- [x] v4: Ek uyumu (agglutinasyon) yardımcısı (site + `js/suffix.js`)
- [x] v4.5: Android tarafı uçtan uca otomasyon: AI çeviri + yeniden paketleme + zipalign + imzalama (`tools/build_tr_apk.py`)
- [ ] v5: MonoBehaviour ve Unity Localization tablo geri yazımı, AssetRipper/Cpp2IL derin yedek analizi, font/TMP kontrolü ve cihaz testleri

## ☁️ Cloudflare proxy (isteğe bağlı)

Tarayıcıdan doğrudan çağrılamayan veya anahtarı gizlemek istediğiniz durumlarda `worker/index.js`
bir CORS proxy'si olarak yayınlanır. Değişkenler (Cloudflare → Worker → Settings → Variables and Secrets):
`CF_API_TOKEN` (secret), `CF_ACCOUNT_ID`, `PROXY_KEY` (secret), `ALLOWED_ORIGINS`, ve isteğe bağlı `ALLOWED_MODELS`.

- **Model izin listesi:** `ALLOWED_MODELS` tanımlıysa koddaki varsayılan liste **hiç kullanılmaz**;
  yalnızca o liste geçerlidir. Yeni model (ör. `@cf/zai-org/glm-4.7-flash`) eklerken değişkeni de güncelleyin
  ve worker'ı yeniden yayınlayın. Reddedilen istek `403` ve izinli modelleri listeleyen bir mesajla döner.
- Kodu değiştirdiyseniz worker'ı **yeniden yayınlamadıkça** Cloudflare'deki sürüm eski kalır.
- **NVIDIA yolu (isteğe bağlı):** İstek `X-Upstream: nvidia` başlığıyla gelirse sabit
  `integrate.api.nvidia.com` adresine iletilir. Ek değişkenler: `NVIDIA_API_KEY` (secret, anahtar yalnızca
  Worker'da durur) ve isteğe bağlı `NVIDIA_MODELS` (varsayılan: Riva çeviri ve Nemotron Lightning).
  Worker genel bir proxy değildir; başka adreslere istek göndermez.

## 🔬 Model karşılaştırma

`node tools/model-karsilastir.js --provider cloudflare --proxy https://<worker>.workers.dev --models a,b`
(anahtar `AIDE_API_KEY` ortam değişkeniyle verilir). Ayrıntı: [docs/MODELLER.md](docs/MODELLER.md).
