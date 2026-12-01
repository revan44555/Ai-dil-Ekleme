# 🎯 Model Rehberi — Hangi AI, Hangi Kalite?

Site ve Actions robotu **OpenAI-uyumlu** her sağlayıcıyla çalışır. Bu rehber, Türkçe oyun
çevirisi için doğru modeli seçmenin derin detaylarını açıklar.

> ⚠️ **Önemli — NVIDIA ve tarayıcı (CORS):** `integrate.api.nvidia.com` tarayıcıdan
> doğrudan çağrıya izin vermez (`Access-Control-Allow-Origin` başlığı yok). Bu yüzden
> sitede NVIDIA seçilirse tarayıcı içi çeviri çalışmaz; NVIDIA anahtarınızı
> **GitHub Actions robotu**yla veya Python aracıyla (`tools/actions_translate.py`)
> kullanın. Tarayıcı içi çeviri için **Mistral** veya **OpenAI** anahtarı sorunsuz çalışır.

---

## 1. En kritik kural: Model kimlikleri değişkendir

Sağlayıcılar (özellikle NVIDIA NIM) kataloglarını sürekli günceller; eski modeller
**emekli edilir** ve API `404 Not Found` / `410 Gone` döndürmeye başlar. Bu yüzden:

- **Siteye "🔄 Modelleri Getir" düğmesi** ekledik: API anahtarınızı girdikten sonra bu
  düğme, sağlayıcının `GET /v1/models` uç noktasından **anahtarınızın erişebildiği gerçek
  model listesini** çeker ve Model kutusuna açılır liste olarak koyar. Tahmin yok.
- **Actions betiğinde** `--list-models` bayrağı var:

  ```bash
  NVIDIA_API_KEY=... python3 tools/actions_translate.py --list-models --provider nvidia
  ```

- Bir model emekli edilirse çeviri hatası artık bunu açıkça söyler ve listeyi nasıl
  çekeceğinizi gösterir — sessiz bozukluk yok.

## 2. Varsayılan model: `meta/llama-3.3-70b-instruct` (neden?)

NVIDIA sağlayıcısında boş model kutusunun kullanıldığı varsayılan:

| Özellik | Değer ve neden önemli |
|---|---|
| Diller | Açıkça **çok dilli** olarak ince ayarlı (Meta'nın resmi tanımı); Türkçe desteği 8B değil 70B seviyesinde |
| Bağlam | 128K token — uzun sözlük + toplu satır istekleri rahat sığar |
| Talimat uyumu | JSON dizi yanıtı ve `@@L0@@` kilit token'ı gibi katı format kurallarına uyumu güçlü |
| Maliyet | NIM ücretsiz deneme katmanında çalışır |

## 3. Araştırma özeti: Türkçe çeviri kalitesi sıralaması

Open kaynak LLM'lerde Türkçe (FLORES-200/101, WMT-24, TurkishMMLU, TUMLU, BenchMAX
bulgularının özeti):

1. **Kapalı modeller** (Claude, GPT-4o sınıfı) Türkçe anlama/üretmede hâlâ zirvede —
   ücretsiz katmanları yok denecek kadar küçük, bu araç için pratik değil.
2. **Qwen2.5-72B / Qwen3 serisi** açık modellerin içinde Türkçe'de tutarlı biçimde en
   güçlüsü (TurkishMMLU ve TUMLU'da açık model lideri Qwen2.5-72B).
3. **Llama 3.3 70B** çok dilli diyalog için optimize edilmiş; Qwen'in hemen arkasında,
   talimat uyumu ve format sadakatiyle öne çıkar.
4. **Türkçe token vergisi**: Türkçe, büyük LLM token'layıcılarında İngilizce'nin
   **1,36–1,62 katı** token tutar (FLORES+ ölçümü). Yani aynı metin daha fazla token ve
   rate limit harcar; `--batch` değerini 8–12 aralığında tutmak güvenlidir.

> Özet: **Kalite için öncelik sırası: Qwen2.5/Qwen3 72B+ ≈ Llama 3.3 70B > 32B sınıfı >
> 8B sınıfı.** Ama en doğrusu, "Modelleri Getir" ile anahtarınızın erişebildiği en büyük
> modeli seçmektir — katalog değişebilir.

## 4. NVIDIA NIM'de çeviriye özel modeller

NIM kataloğunda **amacı yalnızca çeviri** olan küçük modeller de var:

- `riva-translate-4b-instruct-v2` — 37 dil, few-shot destekli çeviri modeli
- `megatron-1b-nmt` / `riva-translate-1.6b` — 36 dilde klasik NMT

Değerlendirme:

- ✅ Çok hızlı ve ucuz; devasa (binlerce satır) düz metin yığınları için mantıklı.
- ❌ Oyun tonu, ek uyumu, sözlük sadakati gibi **talimat gerektiren** işlerde 70B sınıfı
  genel modelden belirgin biçimde zayıftır. Bu aracın varsayılan akışı talimat tabanlıdır;
  bu yüzden varsayılan LLM'dir. Denemek istersen "Modelleri Getir" listesinden
  seçebilirsin (model kutusuna kimliği yaz).

## 5. Kaliteyi gerçekten yükselten şeyler (modelden bağımsız)

Araştırmalar model seçimi kadar şunların kaliteyi belirlediğini gösteriyor:

1. **Sözlük (`sozluk.txt` / Sözlük kutusu):** Özel isimler ve oyun terimleri için
   `kelime = karşılık` satırları. Model tutarlılığı sözlük büyüklüğünden daha çok artırır.
2. **Ton:** `Oyuncuya 'sen' diliyle hitap eden samimi bir mobil oyun` gibi net ton →
   sen/siz karmaşasını çözer.
3. **QA katmanı:** Araçtaki kilit/çöz + uyarı sistemi (eksik kod parçası, Türkçe karakter,
   uzunluk) zayıf model çıktılarını bile yakalar; raporu mutlaka okuyun.
4. **Düşük sıcaklık (0.3):** Araçta sabit — çeviride yaratıcılık değil tutarlılık istenir.
5. **Retry + backoff:** 429/5xx hatalarında otomatik yeniden deneme vardır; sık 429
   alıyorsan `--batch` değerini düşür.

## 6. Sınırlar (dürüst tablo)

- NIM ücretsiz katmanı **kredi değil, istek hızı (rate limit)** ile sınırlıdır; limitler
  modele göre değişir ve **yayımlanmaz**. Sıkışınca araç zaten yeniden dener.
- Katalog döndükçe `meta/llama-3.3-70b-instruct` bir gün emekli edilebilir; o gün
  "Modelleri Getir" ile yenisini seçmen yeterli — kod değişikliği gerekmez.
- 8B sınıfı küçük modeller JSON formatını bozabilir (açıklama metni ekler); araç kod
  çitini temizler ama en iyi sonucu 32B+ modellerde alırsın.
