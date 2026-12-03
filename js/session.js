/* Oturum kalıcılığı: dosya + çeviriler tarayıcıda saklanır, açılışta geri yüklenir.
   Backend sırası: IndexedDB (büyük dosyalar için) → localStorage → bellek.
   Test edilebilirlik için createStore(backend) fabrikası dışa açıktır. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Session = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const KEY = "aide-session";

  function memoryBackend() {
    const map = new Map();
    return {
      name: "memory",
      get: async (k) => map.get(k),
      set: async (k, v) => { map.set(k, v); },
      del: async (k) => { map.delete(k); }
    };
  }

  function lsBackend() {
    return {
      name: "localstorage",
      get: async (k) => {
        const raw = localStorage.getItem(k);
        if (raw === null) return undefined;
        try { return JSON.parse(raw); } catch (e) { return undefined; }
      },
      set: async (k, v) => { localStorage.setItem(k, JSON.stringify(v)); },
      del: async (k) => { localStorage.removeItem(k); }
    };
  }

  function idbBackend() {
    let dbp = null;
    function db() {
      if (!dbp) {
        dbp = new Promise((resolve, reject) => {
          const req = indexedDB.open("aide-db", 1);
          req.onupgradeneeded = () => { req.result.createObjectStore("kv"); };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
      }
      return dbp;
    }
    function req(mode, fn) {
      return db().then((database) => new Promise((resolve, reject) => {
        const r = fn(database.transaction("kv", mode).objectStore("kv"));
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      }));
    }
    return {
      name: "indexeddb",
      get: (k) => req("readonly", (s) => s.get(k)),
      set: (k, v) => req("readwrite", (s) => s.put(v, k)),
      del: (k) => req("readwrite", (s) => s.delete(k))
    };
  }

  function defaultBackend() {
    try {
      if (typeof indexedDB !== "undefined" && indexedDB && typeof indexedDB.open === "function") return idbBackend();
    } catch (e) { void e; }
    try {
      if (typeof localStorage !== "undefined") return lsBackend();
    } catch (e) { void e; }
    return memoryBackend();
  }

  function createStore(backend, key) {
    if (!backend || typeof backend.get !== "function" || typeof backend.set !== "function" || typeof backend.del !== "function") {
      throw new Error("Oturum deposu için get/set/del sunan bir backend gerekli.");
    }
    const k = key || KEY;
    return {
      backendName: backend.name,
      async save(value) { await backend.set(k, value); return true; },
      async load() {
        const v = await backend.get(k);
        return v === undefined || v === null ? null : v;
      },
      async clear() { await backend.del(k); return true; }
    };
  }

  const defaultStore = createStore(defaultBackend());

  /** Çalışma anlık görüntüsü: ham metin yeniden ayrıştırılır, hedefler birebir geri yazılır.
      runInfo: çeviri oturumunun durumu ({active, done, total}) — sayfa yenilenince
      yarıda kalan çeviriyi tanımak için saklanır. */
  function snapshotFromDoc(doc, filename, text, colSel, runInfo, apk) {
    return {
      v: 1,
      filename: filename || "",
      kind: doc.kind,
      text,
      colSel: colSel || null,
      run: runInfo ? {
        active: !!runInfo.active,
        done: Number(runInfo.done) || 0,
        total: Number(runInfo.total) || 0,
        paused: !!runInfo.paused,
        reason: String(runInfo.reason || "")
      } : null,
      targets: doc.entries.map((e) => (e.target == null ? "" : String(e.target))),
      apk: apk || null,
      savedAt: new Date().toISOString()
    };
  }

  /** Anlık görüntüdeki hedefleri taze ayrıştırılmış doc'a uygular; dolu kaç satır geri yüklendiğini döner. */
  function restoreTargets(doc, targets) {
    if (!doc || !Array.isArray(targets)) return 0;
    let n = 0;
    doc.entries.forEach((e, i) => {
      if (i < targets.length && targets[i] && String(targets[i]).trim()) {
        e.target = targets[i];
        n++;
      }
    });
    return n;
  }

  return Object.assign({
    createStore,
    snapshotFromDoc,
    restoreTargets,
    memoryBackend,
    lsBackend,
    idbBackend,
    defaultBackend
  }, defaultStore);
});
