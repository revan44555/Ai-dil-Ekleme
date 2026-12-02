# Kod İnceleme Paketi — Ai-dil-Ekleme

Bu klasör, **2 Aralık 2026** tarihinde commit `9d674ab` üzerinde yapılan derin kod incelemesinin çıktılarını içerir. İnceleme 12 dosyayı (~10.000 satır) kapsadı ve **33 bulgu** üretti: 5 kritik (K1–K5), 9 yüksek, 14 orta, 5 düşük.

## İçindekiler

| Yol | İçerik |
|---|---|
| [`bulgular/findings.json`](bulgular/findings.json) | 33 bulgunun makine okunur listesi (no, önem, alan, yöntem, konum, başlık) |
| [`bulgular/summary.json`](bulgular/summary.json) | Özet istatistikler, projeksiyonlar ve dosya envanteri |
| [`dogrulama/`](dogrulama/) | Doğrulama betikleri (Node, Chromium, Python) ve ham çıktıları (`*.out`) — her bulgunun kanıtı burada |
| [`araclar/`](araclar/) | Analiz grafiği üreticisi ve `index.html` içinden satır içi JS/CSS ayırıcılar |

## Kritik bulgular (özet)

| No | Bulgu | Konum |
|---|---|---|
| K1 | İndirme düğmesi her tıklamada yinelenen `tr` sütunu ekliyor | `index.html:3143-3155` |
| K2 | XLIFF'te satır içi etiketler kayboluyor, çeviri `alt-trans` içine yazılıyor | `index.html:1451-1475` |
| K3 | `en,tr` başlığında kaynak sütunu yanlış seçiliyor | `index.html:2589` |
| K4 | APK köprüsü kaynak yolunu (`resourcePath` → `sourcePath` uyuşmazlığı) boş gönderiyor | `index.html:2892, 2831; apk-inspector.js:103` |
| K5 | Robot betiği noktalı virgüllü CSV'yi tek sütun okuyor, başlık satırını çeviriyor | `tools/actions_translate.py:363-379` |

Tüm bulguların listesi `bulgular/findings.json` dosyasındadır; kanıtlar `dogrulama/*.out` dosyalarındadır.

## Doğrulamayı yeniden koşturmak

```bash
# Ayrıştırıcılar, QA ve kilit işlevleri (Node 18+ gerekir)
node dogrulama/verify_node.js

# Python araç betikleri (sahte call_api ile, gerçek istek atmaz)
python3 dogrulama/verify_python.py

# Tarayıcı akışları (headless Chromium gerektirir)
node dogrulama/verify_browser.js
```

Betiklerin ham çıktıları aynı klasördeki `verify_node.out`, `verify_python.out` ve `verify_browser.out` dosyalarıdır; bulgu kanıtlarının tamamı bu çıktılarda saklanır.
