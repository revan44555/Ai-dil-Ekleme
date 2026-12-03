/* Sınıflandırma deposu + APK oturum kaydı: node --test tests/cls_store.test.js */
const test = require("node:test");
const assert = require("node:assert");
const C = require("../js/cls-store.js");
const S = require("../js/session.js");

test("sınıflandırma kararı yazılır ve yeni örnekte (yenileme sonrası) okunur", async () => {
  const backend = C.memoryBackend();
  const first = C.createStore(backend);
  const n = await first.putMany("model-a", "ctx-1", [{ id: "x1", value: "{\"keep\":true}" }, { id: "x2", value: "{\"keep\":false}" }]);
  assert.equal(n, 2);
  const second = C.createStore(backend); // yenilemeden sonra yeni örnek
  const got = await second.getMany("model-a", "ctx-1", ["x1", "x2", "yok"]);
  assert.equal(got.get("x1"), "{\"keep\":true}");
  assert.equal(got.get("x2"), "{\"keep\":false}");
  assert.equal(got.has("yok"), false);
});

test("model ve bağlam değişince eski karar kabul edilmez", async () => {
  const store = C.createStore(C.memoryBackend());
  await store.putMany("model-a", "ctx-1", [{ id: "x1", value: "{\"keep\":true}" }]);
  assert.equal((await store.getMany("model-b", "ctx-1", ["x1"])).size, 0);
  assert.equal((await store.getMany("model-a", "ctx-2", ["x1"])).size, 0);
});

test("yazma hatası analizi durdurmaz: 0 döner ve sebep saklanır", async () => {
  const failing = { name: "bad", getMany: async () => [], setMany: async () => { throw new Error("QuotaExceededError"); } };
  const store = C.createStore(failing);
  assert.equal(await store.putMany("m", "c", [{ id: "a", value: "1" }]), 0);
  assert.match(store.lastError(), /QuotaExceeded/);
});

test("okuma hatası boş sonuç döner, analiz AI'ye yeniden gider", async () => {
  const failing = { name: "bad", getMany: async () => { throw new Error("boom"); }, setMany: async () => {} };
  const store = C.createStore(failing);
  assert.equal((await store.getMany("m", "c", ["a"])).size, 0);
});

test("APK analiz durumu oturum kaydına girer ve geri okunur", async () => {
  const doc = { kind: "apk", entries: [{ target: "Merhaba" }] };
  const apk = { name: "oyun", report: "AI ANALİZİ\nKabul: 1 / 3", rows: [{ key: "apk_000001", source: "Hello", target: "Merhaba" }] };
  const snap = S.snapshotFromDoc(doc, "oyun.csv", "key,source,target\r\napk_000001,Hello,Merhaba", null, null, apk);
  const store = S.createStore(S.memoryBackend());
  await store.save(snap);
  const back = await store.load();
  assert.equal(back.kind, "apk");
  assert.equal(back.apk.rows[0].target, "Merhaba");
  assert.match(back.apk.report, /Kabul: 1 \/ 3/);
});

test("APK durumu yokken eski kayıtlar da okunur (apk: null)", async () => {
  const snap = S.snapshotFromDoc({ kind: "csv", entries: [] }, "a.csv", "x", null, null);
  assert.equal(snap.apk, null);
});
