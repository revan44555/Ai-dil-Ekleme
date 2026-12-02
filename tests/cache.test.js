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
