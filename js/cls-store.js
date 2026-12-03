/* APK analizi (sınıflandırma) kararları için kalıcı depo.
   IndexedDB (aide-db / kv) kullanır; yoksa bellek. Çeviri önbelleğinden (localStorage,
   5 MB'lık ortak kota) ayrıdır: büyük analizler çeviri önbelleğini silmez, tersi de olmaz.
   Anahtar: cls:<model>|<bağlam>|<aday parmak izi>. Yazma hatası analizi durdurmaz; kararlar
   yeniden AI'ye gider. Test için createStore(backend) fabrikası dışa açıktır. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ClsStore = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const DB = "aide-db";
  const STORE = "kv";
  const PREFIX = "cls:";

  function keyOf(model, ctx, id) {
    return PREFIX + [String(model || ""), String(ctx || ""), String(id)].join("|");
  }

  function memoryBackend() {
    const map = new Map();
    return {
      name: "memory",
      getMany: async (keys) => keys.map((k) => map.get(k)),
      setMany: async (entries) => { for (const [k, v] of entries) map.set(k, v); }
    };
  }

  function idbBackend() {
    let dbp = null;
    function db() {
      if (!dbp) {
        dbp = new Promise((resolve, reject) => {
          const req = indexedDB.open(DB, 1);
          req.onupgradeneeded = () => {
            if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
      }
      return dbp;
    }
    return {
      name: "indexeddb",
      getMany: (keys) => db().then((d) => new Promise((resolve, reject) => {
        const tx = d.transaction(STORE, "readonly");
        const store = tx.objectStore(STORE);
        const out = new Array(keys.length);
        keys.forEach((k, i) => {
          const r = store.get(k);
          r.onsuccess = () => { out[i] = r.result; };
        });
        tx.oncomplete = () => resolve(out);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      })),
      setMany: (entries) => db().then((d) => new Promise((resolve, reject) => {
        const tx = d.transaction(STORE, "readwrite");
        const store = tx.objectStore(STORE);
        for (const [k, v] of entries) store.put(v, k);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      }))
    };
  }

  function defaultBackend() {
    try {
      if (typeof indexedDB !== "undefined" && indexedDB && typeof indexedDB.open === "function") return idbBackend();
    } catch (e) { void e; }
    return memoryBackend();
  }

  function createStore(backend) {
    if (!backend || typeof backend.getMany !== "function" || typeof backend.setMany !== "function") {
      throw new Error("Sınıflandırma deposu için getMany/setMany sunan bir backend gerekli.");
    }
    let lastError = null;
    return {
      backendName: backend.name,
      lastError() { return lastError; },
      /** model + bağlam + aday kimlikleri → Map(kimlik → kayıtlı değer). Hata: boş Map. */
      async getMany(model, ctx, ids) {
        const out = new Map();
        if (!ids || !ids.length) return out;
        try {
          const values = await backend.getMany(ids.map((id) => keyOf(model, ctx, id)));
          ids.forEach((id, i) => { if (values[i] != null) out.set(id, String(values[i])); });
          lastError = null;
        } catch (err) {
          lastError = (err && err.message) ? err.message : String(err);
        }
        return out;
      },
      /** entries: [{id, value}] → yazılan kayıt sayısı. Hata: 0 (lastError'da sebep). */
      async putMany(model, ctx, entries) {
        const list = (entries || []).filter((e) => e && e.id != null && e.value != null);
        if (!list.length) return 0;
        try {
          await backend.setMany(list.map((e) => [keyOf(model, ctx, e.id), String(e.value)]));
          lastError = null;
          return list.length;
        } catch (err) {
          lastError = (err && err.message) ? err.message : String(err);
          return 0;
        }
      }
    };
  }

  const defaultStore = createStore(defaultBackend());

  return {
    createStore,
    memoryBackend,
    idbBackend,
    defaultBackend,
    keyOf,
    getMany: (model, ctx, ids) => defaultStore.getMany(model, ctx, ids),
    putMany: (model, ctx, entries) => defaultStore.putMany(model, ctx, entries),
    lastError: () => defaultStore.lastError()
  };
});
