/* API anahtarı deposu: node --test tests/key_store.test.js */
const test = require("node:test");
const assert = require("node:assert");
const K = require("../js/key-store.js");

function fakeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    _map: map
  };
}

test("varsayılan: anahtar yalnızca oturum deposuna yazılır, kalıcı depoya değil", () => {
  const local = fakeStorage(), session = fakeStorage();
  const s = K.createKeyStore(local, session);
  assert.equal(s.save("abc", false), "session");
  assert.equal(local.getItem(K.KEY), null);
  assert.equal(session.getItem(K.KEY), "abc");
  assert.deepEqual(s.load(), { key: "abc", persisted: false });
});

test("kalıcı saklama açıkça seçilince localStorage'a yazılır ve oturum kopyası silinir", () => {
  const local = fakeStorage(), session = fakeStorage();
  const s = K.createKeyStore(local, session);
  s.save("abc", false);
  assert.equal(s.save("abc", true), "local");
  assert.equal(local.getItem(K.KEY), "abc");
  assert.equal(session.getItem(K.KEY), null);
  assert.deepEqual(s.load(), { key: "abc", persisted: true });
});

test("kalıcıdan oturuma geçilince localStorage'daki kopya silinir", () => {
  const local = fakeStorage(), session = fakeStorage();
  const s = K.createKeyStore(local, session);
  s.save("abc", true);
  assert.equal(s.save("abc", false), "session");
  assert.equal(local.getItem(K.KEY), null);
  assert.equal(s.load().persisted, false);
});

test("boş anahtar her iki depoyu da temizler; clear() de öyle", () => {
  const local = fakeStorage(), session = fakeStorage();
  const s = K.createKeyStore(local, session);
  s.save("abc", true);
  assert.equal(s.save("", true), "none");
  assert.equal(s.has(), false);
  s.save("xyz", false);
  s.clear();
  assert.equal(s.has(), false);
  assert.deepEqual(s.load(), { key: "", persisted: false });
});

test("kalıcı kayıt oturum kaydına göre önceliklidir", () => {
  const local = fakeStorage(), session = fakeStorage();
  local.setItem(K.KEY, "kalici");
  session.setItem(K.KEY, "gecici");
  assert.deepEqual(K.createKeyStore(local, session).load(), { key: "kalici", persisted: true });
});

test("depo hata verirse (özel mod/kota) çökmez, 'none' döner", () => {
  const broken = {
    getItem() { throw new Error("erişim yok"); },
    setItem() { throw new Error("kota"); },
    removeItem() { throw new Error("erişim yok"); }
  };
  const s = K.createKeyStore(broken, broken);
  assert.equal(s.save("abc", false), "none");
  assert.equal(s.save("abc", true), "none");
  assert.deepEqual(s.load(), { key: "", persisted: false });
  assert.doesNotThrow(() => s.clear());
});

test("depo hiç yoksa (null) çalışır", () => {
  const s = K.createKeyStore(null, null);
  assert.equal(s.save("abc", true), "none");
  assert.deepEqual(s.load(), { key: "", persisted: false });
});

test("varsayılan dışa aktarım tarayıcı global'lerini kullanır (enjekte edilmeden de çalışır)", () => {
  // Gerçek tarayıcı yolu: K.save/K.load, globalThis.localStorage/sessionStorage üzerinden.
  const local = fakeStorage(), session = fakeStorage();
  const keep = {};
  for (const [name, val] of [["localStorage", local], ["sessionStorage", session]]) {
    keep[name] = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value: val, configurable: true, writable: true });
  }
  try {
    assert.equal(K.save("abc", false), "session");
    assert.equal(session.getItem(K.KEY), "abc");
    assert.equal(local.getItem(K.KEY), null);
    assert.deepEqual(K.load(), { key: "abc", persisted: false });
    assert.equal(K.save("abc", true), "local");
    assert.equal(local.getItem(K.KEY), "abc");
    assert.equal(session.getItem(K.KEY), null);
    assert.equal(K.has(), true);
    K.clear();
    assert.equal(K.has(), false);
  } finally {
    for (const name of ["localStorage", "sessionStorage"]) {
      if (keep[name]) Object.defineProperty(globalThis, name, keep[name]);
      else delete globalThis[name];
    }
  }
});
