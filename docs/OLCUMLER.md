# Model ölçüm tablosu

Hız ve Türkçe kalite kararları (varsayılan model, izin listesi) bu tabloya dayanır.
Her satırı kendi anahtarınızla `tools/model-karsilastir.js` çalıştırarak doldurun ve
ölçüm tarihini not edin. Tahmin ya da kaynak belirtilmeyen değer yazmayın.

Çalıştırma örneği (anahtar yalnızca ortam değişkeni olarak verilir):

```
AIDE_API_KEY=<PROXY_KEY> node tools/model-karsilastir.js --provider nvidia-worker --proxy https://<WORKER>.workers.dev --models nvidia/riva-translate-4b-instruct-v2,nvidia/nemotron-3.5-lightning-30b-a3b,minimaxai/minimax-m3.1-flash --out docs/olcum-sonuc.md
```

| Tarih | Model | Ortalama süre (sn) | Hatalı/boş çıktı | Türkçe kalite notu (1–5) | Yer tutucu bozulması | Not |
|---|---|---|---|---|---|---|
|  |  |  |  |  |  |  |

Kalite notu için: yer tutucular (`{player}`, `%s`, `<b>`) korunuyor mu, ek uyum (kitabın, ...) doğru mu,
ton talimatına uyuluyor mu.
