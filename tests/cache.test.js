/* cache.js birim testleri: node --test tests/cache.test.js */
const test = require("node:test");
const assert = require("node:assert");
const C = require("../js/cache.js");

function stubStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); }
  };
}

test("put/get turu tamamlar ve lookupMany yalnızca dolu çevirileri döndürür", () => {
  const cache = C.createCache(stubStorage());
  assert.equal(cache.put("google", "gemma", "Start", "Başlat"), true);
  assert.equal(cache.get("google", "gemma", "Start"), "Başlat");
  cache.put("google", "gemma", "Quit", "Çık");
  const hits = cache.lookupMany("google", "gemma", ["Start", "Quit", "Save"]);
  assert.equal(hits.size, 2);
  assert.equal(hits.get("Start"), "Başlat");
  assert.equal(hits.has("Save"), false);
});

test("boş çeviri önbelleğe yazılmaz", () => {
  const cache = C.createCache(stubStorage());
  assert.equal(cache.put("google", "gemma", "Start", "   "), false);
  assert.equal(cache.get("google", "gemma", "Start"), null);
  assert.equal(cache.put("google", "gemma", "Start", ""), false);
});

test("önbellek sağlayıcı/model bazlı ayrılır", () => {
  const cache = C.createCache(stubStorage());
  cache.put("google", "gemma", "Start", "Başlat");
  assert.equal(cache.get("mistral", "gemma", "Start"), null);
  assert.equal(cache.get("google", "gpt-4o-mini", "Start"), null);
  assert.equal(cache.get("google", "gemma", "Start"), "Başlat");
});

test("kapasite aşıldığında en eski girdiler kırpılır", () => {
  const cache = C.createCache(stubStorage(), "test-cache", { max: 3 });
  cache.put("p", "m", "a", "1");
  cache.put("p", "m", "b", "2");
  cache.put("p", "m", "c", "3");
  cache.put("p", "m", "d", "4");
  cache.put("p", "m", "e", "5");
  assert.equal(cache.size(), 3);
  assert.equal(cache.get("p", "m", "a"), null);
  assert.equal(cache.get("p", "m", "b"), null);
  assert.equal(cache.get("p", "m", "c"), "3");
  assert.equal(cache.get("p", "m", "e"), "5");
});

test("bozuk depo içeriği güvenli biçimde boş önbellek sayılır", () => {
  const storage = stubStorage();
  storage.setItem("test-cache", "{bozuk json");
  const cache = C.createCache(storage, "test-cache");
  assert.equal(cache.get("p", "m", "Start"), null);
  assert.equal(cache.size(), 0);
  cache.put("p", "m", "Start", "Başlat");
  assert.equal(cache.get("p", "m", "Start"), "Başlat");
});

test("clear önbelleği boşaltır", () => {
  const cache = C.createCache(stubStorage());
  cache.put("p", "m", "Start", "Başlat");
  cache.clear();
  assert.equal(cache.size(), 0);
  assert.equal(cache.get("p", "m", "Start"), null);
});

test("geçersiz depo reddedilir", () => {
  assert.throws(() => C.createCache({}), /getItem\/setItem/);
});

/* ---- Düzeltmeler: bağlam, LRU, toplu yazım, kota ---- */

test("ayar (ton/sözlük/uzunluk) değişince eski çeviri kabul edilmez", () => {
  const cache = C.createCache(stubStorage());
  const ctxA = C.contextKey({ tone: "resmi", glossary: "", maxLen: 0 });
  const ctxB = C.contextKey({ tone: "samimi", glossary: "", maxLen: 0 });
  cache.put("mistral", "m", "Save", "Kaydedin", ctxA);
  assert.equal(cache.get("mistral", "m", "Save", ctxA), "Kaydedin");
  assert.equal(cache.get("mistral", "m", "Save", ctxB), null, "farklı tonla eski çeviri dönmemeli");
});

test("contextKey aynı ayarda aynı, farklı ayarda farklı değer üretir", () => {
  const a = C.contextKey({ tone: "x", maxLen: 10 });
  assert.equal(a, C.contextKey({ tone: "x", maxLen: 10 }));
  assert.notEqual(a, C.contextKey({ tone: "x", maxLen: 11 }));
  assert.notEqual(a, C.contextKey({ tone: "y", maxLen: 10 }));
});

test("lookupMany isabetleri LRU için tazeler: sık okunan girdi silinmez", () => {
  const cache = C.createCache(stubStorage(), "lru-test", { max: 3 });
  cache.put("p", "m", "A", "1");
  cache.put("p", "m", "B", "2");
  cache.put("p", "m", "C", "3");
  cache.lookupMany("p", "m", ["A"]);           // A yakın zamanda kullanıldı
  cache.put("p", "m", "D", "4");               // kapasite aşıldı
  assert.equal(cache.get("p", "m", "A"), "1", "sık kullanılan A kalmalı");
  assert.equal(cache.get("p", "m", "B"), null, "en az kullanılan B silinmeli");
});

test("putMany tek yazımla birden çok girdiyi kaydeder ve kaydedilen sayısını döner", () => {
  const cache = C.createCache(stubStorage());
  const n = cache.putMany([
    { provider: "p", model: "m", source: "A", translation: "1", ctx: "c" },
    { provider: "p", model: "m", source: "B", translation: "  ", ctx: "c" }, // boş atlanır
    { provider: "p", model: "m", source: "C", translation: "3", ctx: "c" }
  ]);
  assert.equal(n, 2);
  assert.equal(cache.get("p", "m", "A", "c"), "1");
  assert.equal(cache.get("p", "m", "B", "c"), null);
  assert.equal(cache.get("p", "m", "C", "c"), "3");
});

test("kota dolunca eski girdiler atılıp yazma yeniden denenir; hata sessiz kalmaz", () => {
  // 600 karakterden büyük yazımları reddeden depo (kota simülasyonu)
  const store = new Map();
  const quota = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { if (String(v).length > 600) throw new Error("QuotaExceededError"); store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); }
  };
  const cache = C.createCache(quota, "quota-test");
  let ok = true;
  for (let i = 0; i < 20; i++) {
    ok = cache.put("p", "m", "kaynak-" + i, "çeviri-" + i) && ok;
  }
  assert.equal(ok, true, "kota aşılınca eski girdi atılıp yazma başarılı olmalı");
  assert.equal(cache.get("p", "m", "kaynak-19"), "çeviri-19", "en yeni girdi korunmalı");

  // Tek bir girdi bile sığmıyorsa false dönmeli ve sebep kaydedilmeli
  const tiny = { getItem: () => null, setItem: () => { throw new Error("QuotaExceededError"); }, removeItem() {} };
  const c2 = C.createCache(tiny, "tiny");
  assert.equal(c2.put("p", "m", "A", "1"), false);
  assert.match(c2.lastError(), /Quota/);
});

test("modül düzeyi dışa aktarımlar (uygulamanın kullandığı yüzey) eksiksiz", () => {
  for (const name of ["get", "put", "putMany", "lookupMany", "lastError", "size", "clear", "contextKey", "defaultStorage", "createCache"]) {
    assert.equal(typeof C[name], "function", name + " dışa aktarılmalı");
  }
});
