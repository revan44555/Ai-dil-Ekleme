# AGENTS — Depo Çalışma Kuralları

## KANIT kuralı (mutlak, her istekte)

Bu depoda çalışan her ajan **her isteğin sonunda** kanıt raporu verir; kullanıcı istemese bile.
Kod değişikliği yapıldıysa kanıt olmadan iş teslim edilmez.

Rapor bölümleri:

1. **Yapılan iş** — istek ve ne yapıldığı.
2. **Commit kanıtı** — kısa SHA + konu + `git diff --stat`.
3. **Kod kanıtı** — her değişiklik için `dosya:satır` (grep ile doğrulanmış).
4. **Test kanıtı** — koşulan test komutlarının ham pass/fail sonuçları.
5. **CI kanıtı** — `gh api repos/<owner>/<repo>/commits/<sha>/check-runs` (flaky ise en fazla 2 deneme, sonra yerel kanıtla sınırlı kaldığı açıkça yazılır).
6. **Push kanıtı** — dal ve aralık.

Hızlı yol: `python3 tools/kanit.py` — bölümlerin çoğunu tek komutta üretir.

Salt okunur isteklerde: "Değişiklik yok" + inceleme bulguları (file:line ile) verilir.
Kanıt uydurulmaz; görülemeyen kanıt "görülemedi" olarak raporlanır.

## Diğer kurallar

- Site tamamen istemcili kalır; backend eklenmez.
- Türkçe arayüz metinleri ve Türkçe commit mesajları.
- Testler framework'süz Node (`node --test tests/*.test.js`) ve Python (`python3 tests/*_test.py`) ile koşulur.
- Çeviri aracının sayfası `arac/index.html`; gövdesi, JS referansları ve stylesheet bağlantısı `tests/dom.test.js` ile korunur. Ana sayfa (`index.html`, landing) `tests/landing.test.js` ile korunur. ID eklerken iki tarafı da güncelle.
