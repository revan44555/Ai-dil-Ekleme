# Net Yol Haritası — "Site + AI nasıl çalışacak?"

Sorunun kısa cevabı: **AI'ı iki yerde çalıştırabilirsin ve ikisi de hazır.**
Site statik kalır (GitHub Pages'te barınır); çeviri ve APK metin sınıflandırması tarayıcıdan doğrudan seçilen AI API'sine gider. CLI ise UnityPy ayrıştırmasını kullanıcının yerel bilgisayarında çalıştırır. API anahtarı uygulamanın kendi sunucusuna gönderilmez; seçilen sağlayıcıya API isteğinde kullanılır.

## İki AI yolu

| | 🖥️ Tarayıcı yolu (site içinde) | ⚙️ Actions yolu (kolay + önerilen) |
|---|---|---|
| AI nerede çalışır? | Tarayıcıdan AI sağlayıcısına API çağrısı | GitHub Actions runner'ından AI sağlayıcısına API çağrısı |
| API anahtarı | Kullanıcı kendi anahtarını girer, yalnızca kendi cihazında durur | Repo secret'ında (`MISTRAL_API_KEY`), kimse göremez |
| Sunucu gerekir mi? | Hayır | Hayır |
| Kim kullanır? | Sen + siteyi açan herkes | Yalnızca sen (depoya yazabilmek gerekir) |
| Ne zaman? | Anında, tek tık | CSV'yi push'layınca otomatik |

**Öneri:** Günlük iş için Actions yolunu kullan (anahtar derdi yok, her şey repoda kayıtlı);
siteyi başkalarına denettirmek/tek tık çeviri için tarayıcı yolunu kullan.

---

## Adım adım kurulum

### Adım 0 — Siteyi yayınla (~5 dakika, bir kere)
1. Bu depoyu `main`'e merge et.
2. GitHub'da: **Settings → Pages → Build and deployment → Source: "Deploy from a branch"**.
3. Branch: `main`, klasör: `/ (root)` → **Save**.
4. 2 dakika içinde site açılır: `https://revan44555.github.io/Ai-dil-Ekleme/`

### Adım 1 — Actions'a AI anahtarı ver (~2 dakika, bir kere)

Üç sağlayıcı desteklenir; hepsi OpenAI-uyumlu API kullanır:

| Sağlayıcı | Secret adı | Nereden | Not |
|---|---|---|---|
| **NVIDIA NIM** (önerilen) | `NVIDIA_API_KEY` | [build.nvidia.com](https://build.nvidia.com) → ücretsiz (rate limit tabanlı) | Llama 3.3 70B varsayılan; katalog için `--list-models` |
| Mistral | `MISTRAL_API_KEY` | [console.mistral.ai](https://console.mistral.ai) | ücretsiz katman var |
| OpenAI | `OPENAI_API_KEY` | [platform.openai.com](https://platform.openai.com) | ücretli, kart ister |

GitHub'da: **Settings → Secrets and variables → Actions → New repository secret** →
secret adını yukarıdaki tablodan seç → Value: anahtarın → **Add secret**.
Elle tetiklerken sağlayıcıyı **ve model kimliğini** (boş bırakılırsa varsayılan) seçebilirsin;
otomatik tetiklemede varsayılan `nvidia` + `moonshotai/kimi-k3.1-pro`.
Model kısmının derin detayları ve kalite araştırması: [docs/MODELLER.md](MODELLER.md).
Anahtar yoksa koşu net bir hata mesajıyla durur, kısmi çeviri kaydetmez.

### Adım 2 — Günlük çeviri akışı (Actions yolu)
```
oyun.apk ──(tools/apk_strings.py extract)──▶ ceviri/girdi/metinler.csv
                                                │  git add + push
                                                ▼
                                    ⚙️ Actions otomatik çalışır
                                    (kilit → AI çeviri → QA)
                                                │
                                                ▼
                                    ceviri/cikti/metinler.csv (repoya commit'lenir)
                                                │
─(tools/apk_strings.py inject)──▶ values-tr/strings.xml ──▶ imzala ▶ hazır APK
```

1. Çevrilecek CSV'yi `ceviri/girdi/` klasörüne koy (ör. `apk_strings.py extract` çıktısı),
   push'la → Actions kendiliğinden çalışır.
2. Sonuç `ceviri/cikti/` klasörüne commit'lenir; "uyari" sütunundaki satırları gözden geçir.
3. Çıktıyı indirip `apk_strings.py inject ... --build` ile paketle veya Unity'ye geri aktar.

### Adım 3 — Ton ve sözlüğü ayarla
- **Sözlük:** `ceviri/sozluk.txt` — her satıra `Kelime = Karşılık` (çevrilmesini istemediklerin).
  Değişince Actions yeniden çalışır.
- **Ton:** Elle tetiklerken **Actions → "Türkçe Çeviri (AI)" → Run workflow** → ton kutusuna yaz
  (ör. "Karanlık bir fantezi oyunu, resmî 'siz' dili").
- **Sağlayıcı:** Elle tetiklerken `nvidia`/`mistral`/`openai` seçebilirsin.

---

## Bu depoda hazır olanlar (durum)

| Bileşen | Durum |
|---|---|
| Statik site + tarayıcı çeviri aracı (CSV/XLIFF/PO, kilit, QA, sözlük, ton) | ✅ |
| Ek uyumu yardımcısı | ✅ |
| APK extract/inject CLI (`tools/apk_strings.py`) | ✅ |
| UnityPy ile TextAsset/MonoBehaviour nesne çıkarımı + AI sınıflandırma (`tools/unity_strings.py`) | ✅ |
| Actions çeviri robotu (`.github/workflows/turkce-ceviri.yml` + `tools/actions_translate.py`) | ✅ — secret eklendikten sonra aktif |
| GitHub Pages | ⬜ Adım 0'ı yap (tek tık, senin işin) |
| Çeviri belleği (tekrarları otomatik doldurma) | ⬜ sonraki sürüm |
| AssetRipper/Cpp2IL yedek ayrıştırıcıları, Unity asset'lerine geri yazma ve APK yeniden paketleme | ⬜ sonraki sürüm |

## Sık sorular

- **Anahtar sızar mı?** Actions yolu: anahtar yalnızca secret'ta, loglara düşmez. Tarayıcı yolu:
  anahtar tarayıcıdaki localStorage'da tutulur; metin içerikleri seçilen AI sağlayıcısına gönderilir.
- **Maliyet?** Mistral'ın ücretsiz katmanı küçük oyunlar için yeterli; büyük metinlerde
  token başına ödeme var (1.000 kelime ~ birkaç sent).
- **Actions sınırı?** Genel repo'da ayda 2.000 dakika ücretsiz — bu iş için dakikalar yeter.
- **Gizli kalır mı oyun dosyaların?** Depo herkese açıksa CSV'ler de herkese açıktır.
  Özel içerik için depoyu private yap (Actions ücretsiz dakika limiti değişir ama yeterli).
