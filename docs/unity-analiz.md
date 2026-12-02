# Unity Oyunlarına Türkçe Dil Ekleme — Derinlemesine Teknik Analiz

> Bu doküman, sitedeki rehberin genişletilmiş teknik sürümüdür. Bir Unity oyununu Türkçeleştirirken
> karşılaşacağınız her katmanı, araç setini ve tuzakları içerir.

## İçindekiler

1. [Unity metin mimarisi](#1-unity-metin-mimarisi)
2. [Derleme sonrası dosya haritası (APK içi)](#2-derleme-sonrası-dosya-haritası-apk-içi)
3. [Mono ve IL2CPP farkları](#3-mono-ve-il2cpp-farkları)
4. [Unity Localization paketi (kendi oyununuz için)](#4-unity-localization-paketi-kendi-oyununuz-için)
5. [Dosya biçimleri: CSV / XLIFF / PO](#5-dosya-biçimleri-csv--xliff--po)
6. [Font ve TextMeshPro](#6-font-ve-textmeshpro)
7. [Türkçeye özel teknik tuzaklar](#7-türkçeye-özel-teknik-tuzaklar)
8. [AI çeviri hattı ve bu aracın yeri](#8-ai-çeviri-hattı-ve-bu-aracın-yeri)
9. [Test kontrol listesi](#9-test-kontrol-listesi)
10. [Araç sözlüğü](#10-araç-sözlüğü)

---

## 1. Unity metin mimarisi

Bir Unity projesinde metin dört farklı yerde yaşayabilir. Çeviri çalışmasının ilk adımı
**metnin nerede olduğunu** saptamaktır:

| Metin türü | Editörde | Build'de |
|---|---|---|
| Kod içi string (`label.text = "Start"`) | `.cs` dosyaları | Mono: `Assembly-CSharp.dll` (IL) · IL2CPP: `global-metadata.dat` + makine kodu |
| Unity Localization String Table | `StringTable` ScriptableObject'leri | `resources.assets` içinde ikili tablo |
| ScriptableObject verileri (item, quest, diyalog) | `.asset` dosyaları (serileştirilmiş YAML) | `resources.assets`, `sharedassets*.assets` |
| Dış veri dosyaları | `Assets/StreamingAssets/` | `APK/assets/` içinde aynen durur (JSON/CSV/SQLite/XML) |

**Pratik kural:** En kolaydan zora doğru sıralayın: StreamingAssets (düz dosya) →
Localization String Table → ScriptableObject → kod içi string.

## 2. Derleme sonrası dosya haritası (APK içi)

Bir Unity oyununun APK'sını açtığınızda (APK = ZIP) tipik yapı:

```
oyun.apk
├── assets/
│   ├── bin/Data/
│   │   ├── data.unity3d / level0, sharedassets0.assets ...
│   │   ├── Managed/                     ← Mono oyunlarda
│   │   │   ├── Assembly-CSharp.dll      ← oyun kodu (IL)
│   │   │   └── UnityEngine.*.dll
│   │   ├── Managed/Metadata/global-metadata.dat   ← IL2CPP oyunlarda
│   │   ├── unity default resources
│   │   └── unity_builtin_extra
│   └── (StreamingAssets içeriği burada durur)
├── res/                  ← Android kaynakları (uygulama adı burada çevrilir)
├── lib/                  ← libunity.so, libil2cpp.so (IL2CPP ise)
└── AndroidManifest.xml
```

- **Uygulama adının** Türkçesi: `res/values-tr/strings.xml` içinde `app_name`.
- **Oyun içi metinlerin** çoğu: `assets/bin/Data/` altındaki asset dosyalarında.
- IL2CPP mi Mono mu? `assets/bin/Data/Managed/Metadata/global-metadata.dat` varsa **IL2CPP**;
  `assets/bin/Data/Managed/Assembly-CSharp.dll` varsa **Mono**.

## 3. Mono ve IL2CPP farkları

| Konu | Mono | IL2CPP |
|---|---|---|
| Kod okunabilirliği | IL olarak durur; ILSpy/dnSpy ile C#'a dönüştürülür | Makine kodu; yalnızca string/simbol tabloları metadata'dan çıkar |
| Kod değiştirme | Mümkün (dll patch) | Pratikte imkânsız |
| Metin çıkarma | Kolay | Il2CppDumper ile string havuzu çıkarılabilir |
| Veri (asset) değiştirme | İki durumda da mümkün: AssetRipper / UABEA ile | Aynı |
| Önerilen strateji | Metni asset/veri katmanından çevirin | Aynı — koda dokunmayın |

**Önemli:** Her iki durumda da en sağlıklı yöntem, metinleri kod katmanından değil
**veri katmanından** (asset dosyaları, String Table'lar, StreamingAssets) çevirmektir.

## 4. Unity Localization paketi (kendi oyununuz için)

Resmi paket: `com.unity.localization` (Package Manager → Unity Registry).

### Kurulum akışı

1. **Locale Generator:** Window → Text → Localization → Locale Generator → `tr` ekleyin.
2. **String Table Collection:** tüm UI metinleri ve diyaloglar için anahtar/değer tabloları oluşturun.
3. **Kod tarafı:**

   ```csharp
   var op = LocalizationSettings.StringDatabase.GetLocalizedStringAsync("UI", "btn_start");
   // veya senkron: LocalizationSettings.StringDatabase.GetLocalizedString("UI", "btn_start")
   ```

4. **Fallback:** Locale ayarlarında Fallback = `en` — eksik çeviri boş görünmez, İngilizce düşer.
5. **Export/Import:** String Table penceresinde sağ üst → Export (CSV/XLIFF/PO) ve Import.
   Bu sitedeki araç bu dosyalarla çalışacak şekilde tasarlandı.

### Android tarafı entegrasyon

- `AndroidManifest.xml` → `android:localeConfig="@xml/locales_config"` (Android 13+ uygulama başına dil).
- `res/xml/locales_config.xml` içinde `<locale android:name="tr"/>`.
- Oyun içi dil seçici yapıyorsanız AndroidX `AppCompatDelegate.setApplicationLocales()` ile
  sistem ayarıyla senkron tutun.

## 5. Dosya biçimleri: CSV / XLIFF / PO

| Biçim | Unity çıktısı | Notlar |
|---|---|---|
| **CSV** | String Table → Export → CSV | Sütunlar: key, en, tr... Basit ama virgül/tırnak kaçışı dikkat ister |
| **XLIFF** | Export → XLIFF | Çeviri sektör standardı; `trans-unit/source` + `target`; `state` özniteliği çeviri durumunu taşır |
| **PO** | Export → PO (Unreal de kullanır) | gettext biçimi; `msgctxt` bağlam sağlar; çok satırlı metinler devam tırnaklarıyla yazılır |

Bu araç üçünü de okur ve yazar; `js/parsers.js` bu ayrıştırıcıları içerir ve
`tests/parsers.test.js` ile doğrulanmıştır.

## 6. Font ve TextMeshPro

Türkçe karakterler (`ç ğ ı İ ö ş ü`) oyunun fontunda yoksa ekranda **kutu (□)** görünür.

### TextMeshPro (modern Unity UI)

1. Window → TextMeshPro → Font Asset Creator.
2. **Character Set:** *Unicode Range (Hex)* → `20-7E,A0-FF,0100-017F` (temel Latin + Latin-1 + Latin Extended-A, Türkçe harfleri kapsar).
3. Alternatif: TMP_FontAsset ayarında **Atlas Population Mode = Dynamic** + **Multi Atlas** —
   runtime'da kullanılan karakterleri otomatik ekler (mobilde önerilen).
4. Dikkat: statik atlas'a sonradan karakter eklenemez; fontu yeniden üretmek gerekir.

### Legacy Unity UI (UnityEngine.UI.Text)

Font import ayarlarında *Character* seçeneğini **Unicode** yapın veya Türkçe destekli bir TTF kullanın
(Inter, Noto Sans, Roboto — hepsi tam Türkçe destekli ve ücretsiz).

### Resim olarak çizilmiş metin

Bazı oyunlar buton/başlık metinlerini PNG sprite olarak çizer. Bunlar fontla çözülmez;
görsel yeniden düzenlenmesi gerekir (araç bunu kapsamaz).

## 7. Türkçeye özel teknik tuzaklar

### 7.1. İ/ı problemi (kritik)

Türkçede iki ayrı harf çifti vardır: `i ↔ İ`, `ı ↔ I`.

```csharp
// HATALI — Türkçe locale'li cihazda "ITEM_SWORD" != "item_sword" olur
string key = "ITEM_SWORD".ToLower();

// DOĞRU — locale'den bağımsız
string key = "ITEM_SWORD".ToLowerInvariant();

// Kullanıcıya görünen metin için ise Türkçe kurallı dönüşüm uygundur:
string display = input.ToUpper(new CultureInfo("tr-TR"));
```

Etkilendiği yerler: save dosyası anahtarları, achievement ID'leri, item arama, sunucu komutları,
dosya adları. **Oyunu mutlaka sistem dili Türkçe bir cihazda test edin.**

### 7.2. Ek uyumu (agglutinasyon) ve yer tutucular

`"Attack {player}!"` → Türkçede ek, önceki kelimenin son harfine uyar
(Ahmet'in / Merve'nin / kaleye / eve). Çözümler:

- Değişkenli cümleleri ek gerektirmeyecek biçimde kurun: `"Saldırı hedefi: {player}"`.
- Değişkeni cümlenin başına alın.
- Gerekirse ek uyumu kütüphanesi yazın (son harf → ek tablosu).

Bu araç, `{x}` / `%s` / `<b>` parçalarını kilitlediği için LLM'in bunları bozması engellenir;
ancak **ek problemi** dilbilgisel olduğu için çözüm metni doğru kurmaktır.

### 7.3. Metin uzunluğu

Türkçe ortalama %15–30 daha uzun. Buton genişliklerini sabitlemeyin; auto-size kullanın.
Araçtaki "Maks. hedef uzunluk" alanı ve QA uyarısı bunu denetler.

### 7.4. Çoğul ve hitabet

- Türkçede yalnızca `one` ve `other` çoğul formları gerekir (CLDR).
- Oyunun tonuna karar verin: oyuncuya **sen**, resmî metne **siz**. Araçtaki "Ton" alanına yazın.

### 7.5. Sıralama

Türkçe alfabe `ç, ğ, ı, i, ö, ş, ü` harflerini ayrı sıralar. Oyuncuya görünen listelerde
`StringComparer.Create(new CultureInfo("tr-TR"), true)` gibi locale duyarlı karşılaştırıcı kullanın;
kod ID'lerinde `StringComparison.Ordinal`.

## 8. AI analiz ve çeviri hattı

Normal çeviri dosyaları için akış:

~~~text
CSV/XLIFF/PO → ayrıştır → yer tutucu kilidi → AI çeviri → QA → düzenleme → dışa aktar
~~~

APK analizinde iki ayrı görev vardır:

1. **Teknik çıkarım:** Tarayıcı sürümü ZIP içeriğini ve seçilmiş ikili dosyalardaki metin dizelerini tarar. Tam Unity nesne çözümlemesi yerel Python aracında UnityPy ile yapılır. UnityPy APK/AssetBundle/SerializedFile kapsayıcılarını açabilir; TextAsset içeriğini ve MonoBehaviour alan ağacını okuyabilir.
2. **AI metin seçimi:** Çıkarılan dizeler, kaynak yolu ve nesne/alan bağlamıyla AI'ya gönderilir. AI oyuncuya gösterilen diyalog, arayüz, görev, eşya, yetenek, öğretici ve bildirimleri seçer; teknik kod/simge/log gibi gürültüyü reddeder. Kaynak metni yeniden yazmaz.
3. **AI çeviri:** Kabul edilen metinler mevcut Translator.translateBatch hattına gönderilir. Yer tutucular korunur, QA çalışır ve çeviri CSV olarak dışa aktarılır.

### Yerel UnityPy analizi

~~~bash
python3 -m pip install -r requirements-unity.txt
MISTRAL_API_KEY=... python3 tools/unity_strings.py extract oyun.apk \
  --engine auto --ai --provider mistral --model mistral-small-latest \
  --min-confidence 0.60 -o adaylar.csv
~~~

UnityPy'nin mevcut TypeTree'si eksikse isteğe bağlı TypeTreeGenerator kurulabilir:

~~~bash
python3 -m pip install "UnityPy[ttgen]==1.25.4"
~~~

TypeTreeGenerator mevcut Mono DLL'lerini veya IL2CPP yerel ikilisi + metadata dosyasını kullanarak eksik alan tariflerini üretmeyi dener. Bu işlem her oyunda başarılı olmaz. Şifreli varlıklar, özel serileştirme biçimleri, eksik tip bilgileri ve oyun tarafından sonradan indirilen içeriklerin tümü otomatik çözümlenemez.

### Veri gizliliği ve sınırlar

- APK'nin kendisi tarayıcıdaki AI sağlayıcısına gönderilmez; yalnızca taranan metin adayları ve kaynak bağlamı gönderilir.
- Yerel UnityPy CLI, APK içeriğini kullanıcının bilgisayarında işler; --ai seçilirse seçilen metin adayları AI API'sine gönderilir.
- GitHub Pages statik hosting olduğu için Python, .NET, AssetRipper veya Cpp2IL doğrudan sayfa içinde çalışmaz.
- UnityPy gerçek TextAsset ve MonoBehaviour nesne çıkarımını sağlar; TypeTree üretimi isteğe bağlı ve koşulludur.
- AssetRipper/Cpp2IL yedek motorları ve Unity varlıklarına geri yazma bu sürümde henüz entegre değildir.
- AI yanıtı sınıflandırma kararıdır, mutlak doğruluk garantisi değildir. CSV'de güven puanı ve kaynak konumu korunur.

- **Kilit katmanı:** çeviri aşamasında kod parçaları LLM'e kilit token'larıyla gider.
- **QA katmanı:** yer tutucu bütünlüğü, boş çeviri, uzunluk ve Türkçe karakter kontrolü.
- **Manuel mod:** AI kullanmadan elle doldurup QA çalıştırabilirsiniz.
- API anahtarı tarayıcı kullanımı için localStorage'da saklanır; istekler seçilen harici AI sağlayıcısına gider.

## 9. Test kontrol listesi

Yayına girmeden önce:

- [ ] Oyun sistem dili **Türkçe** bir cihazda baştan sona oynandı
- [ ] Tüm Türkçe karakterler doğru görünüyor (font □ kontrolü: ç ğ ı İ ö ş ü)
- [ ] Yer tutucular doğru değerleri gösteriyor (`{0}`, `%s` yerinde)
- [ ] Butonlarda metin kesilmesi yok (uzun Türkçe metinler)
- [ ] Save/başarım/item arama Türkçe locale'de çalışıyor (İ/ı testi: "Istanbul" araması "İstanbul"u buluyor mu?)
- [ ] Fallback çalışıyor: çevirisi olmayan metin İngilizce görünüyor
- [ ] Android 13+ cihazda Ayarlar → Uygulamalar → Oyun → Dil listesinde Türkçe seçilebiliyor

## 10. Araç sözlüğü

| Araç | Ne işe yarar |
|---|---|
| **Unity Localization** (`com.unity.localization`) | Resmi çok dillilik paketi; String Table + CSV/XLIFF/PO |
| **AssetRipper** | Unity build'ini projeye geri çevirir (kaynak oyun analizinde) |
| **AssetStudio / UABEA** | Asset dosyalarını görüntüleme/düzenleme |
| **Il2CppDumper** | IL2CPP metadata'sından string/simbol çıkarma |
| **APKTool** | APK sökme/yeniden paketleme (res katmanı) |
| **apksigner + zipalign** | Değiştirilen APK'yı imzalama |
| **ILSpy / dnSpy** | Mono dll'lerini C# olarak okuma |
| **Google Sheets + Unity CSV** | Çeviri işbirliği için pratik akış |

---

## Hukuki hatırlatma

Bu dokümandaki yöntemler **kendi oyunlarınız veya izin aldığınız içerikler** içindir.
Telif hakkıyla korunan bir oyunu izinsiz değiştirmek ve dağıtmak 5846 sayılı FSEK ve
uluslararası telif mevzuatı kapsamında suç oluşturabilir. Ayrıntılar: sitedeki
**Kullanım Koşulları** sekmesi.
