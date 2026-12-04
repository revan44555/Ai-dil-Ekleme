/* Model değişince ilerleme korunur: node --test tests/cache_any_model.test.js */
const test = require("node:test");
const assert = require("node:assert");
const C = require("../js/cache.js");

test("farklı modelle üretilmiş aynı bağlamdaki çeviri model farketmeksizin bulunur", () => {
  const cache = C.createCache(C.memoryStorage());
  cache.putMany([
    { provider: "openrouter", model: "a/model", source: "Game over", translation: "Oyun bitti", ctx: "ton1" },
    { provider: "google", model: "b/model", source: "Press start", translation: "Başlat'a bas", ctx: "ton1" }
  ]);
  const found = cache.lookupAnyModel(["Game over", "Press start", "Yok"], "ton1");
  assert.equal(found.get("Game over"), "Oyun bitti");
  assert.equal(found.get("Press start"), "Başlat'a bas");
  assert.equal(found.has("Yok"), false);
});

test("bağlam (ton/sözlük parmak izi) farklıysa çeviri kabul edilmez", () => {
  const cache = C.createCache(C.memoryStorage());
  cache.put("openrouter", "a/model", "Game over", "Oyun bitti", "ton1");
  assert.equal(cache.lookupAnyModel(["Game over"], "ton2").size, 0);
});

test("kaynak metinde '|' karakteri olsa da doğru eşleşir", () => {
  const cache = C.createCache(C.memoryStorage());
  cache.put("openrouter", "a/model", "x|y", "çeviri", "c");
  assert.equal(cache.lookupAnyModel(["x|y"], "c").get("x|y"), "çeviri");
});
