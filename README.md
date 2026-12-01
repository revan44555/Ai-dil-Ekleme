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
  - API anahtarı yalnızca tarayıcınızda saklanır; hiçbir veri sunucuya gönderilmez.
- **⚖️ Kullanım Koşulları:** klasik sorumluluk reddi ve yasal uyarılar.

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
node tests/parsers.test.js
```

## Sorumluluk reddi

Bu araç **"olduğu gibi"** sunulur, hiçbir garanti verilmez. Yalnızca **kendi oyunlarınızda veya
yazılı izin aldığınız içeriklerde** kullanın. Telif hakkıyla korunan oyunları izinsiz değiştirmek
ve dağıtmak yasalara aykırı olabilir; tüm sorumluluk kullanıcıya aittir. Ayrıntılar:
sitedeki Kullanım Koşulları sekmesi ve [docs/unity-analiz.md](docs/unity-analiz.md).

## Yol haritası

- [x] v1: Unity odaklı rehber + CSV/XLIFF/PO çeviri aracı (bu sürüm)
- [ ] v2: Android APK sökme/paketleme otomasyonu (`values-tr/strings.xml` üretimi)
- [ ] v3: Unity asset katmanı (ScriptableObject/StreamingAssets) metin çıkarma
- [ ] v4: Ek uyumu (agglutinasyon) yardımcısı ve çeviri belleği
