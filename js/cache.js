/* Kalıcı çeviri önbelleği: kaynak metin → çeviri eşlemesi tarayıcıda saklanır.
   Aynı kaynak (aynı sağlayıcı + model) tekrar çevrilmek istendiğinde API çağrısı
   yapılmaz; önbellekteki çeviri kabul edilir. Böylece hız limiti kesintileri,
   sayfa yenilenmeleri ve tekrar eden metinler 0'dan başlamaz.
   Test edilebilirlik için createCache(storage) fabrikası dışa açıktır. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.TranslationCache = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const KEY = "aide-cache-v1";
  const MAX_ENTRIES = 3000;

  function memoryStorage() {
    const map = new Map();
    return {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => { map.set(k, String(v)); },
      removeItem: (k) => { map.delete(k); }
    };
  }

  function defaultStorage() {
    try {
      if (typeof localStorage !== "undefined") return localStorage;
    } catch (e) { void e; }
    return memoryStorage();
  }

  function createCache(storage, key, opts) {
    if (!storage || typeof storage.getItem !== "function" || typeof storage.setItem !== "function") {
      throw new Error("Önbellek için getItem/setItem sunan bir depo gerekli.");
    }
    const k = key || KEY;
    const max = Math.max(1, (opts && opts.max) || MAX_ENTRIES);

    function read() {
      try {
        const raw = storage.getItem(k);
        const obj = raw ? JSON.parse(raw) : {};
        return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : {};
      } catch (e) {
        return {};
      }
    }

    function write(map) {
      try {
        const entries = Object.entries(map);
        entries.sort((a, b) => (a[1].ts || 0) - (b[1].ts || 0));
        const trimmed = entries.slice(Math.max(0, entries.length - max));
        storage.setItem(k, JSON.stringify(Object.fromEntries(trimmed)));
      } catch (e) { void e; }
    }

    function cacheKey(provider, model, source) {
      return String(provider || "") + "|" + String(model || "") + "|" + String(source == null ? "" : source);
    }

    return {
      get(provider, model, source) {
        const hit = read()[cacheKey(provider, model, source)];
        return hit && String(hit.t).trim() ? String(hit.t) : null;
      },
      put(provider, model, source, translation) {
        const t = String(translation == null ? "" : translation).trim();
        if (!t) return false;
        const map = read();
        map[cacheKey(provider, model, source)] = { t, ts: Date.now() };
        write(map);
        return true;
      },
      lookupMany(provider, model, sources) {
        const map = read();
        const out = new Map();
        for (const s of (sources || [])) {
          const hit = map[cacheKey(provider, model, s)];
          if (hit && String(hit.t).trim()) out.set(s, String(hit.t));
        }
        return out;
      },
      size() { return Object.keys(read()).length; },
      clear() {
        try { storage.removeItem(k); } catch (e) { void e; }
        return true;
      }
    };
  }

  const defaultCache = createCache(defaultStorage());

  return {
    createCache,
    memoryStorage,
    defaultCache,
    get: (p, m, s) => defaultCache.get(p, m, s),
    put: (p, m, s, t) => defaultCache.put(p, m, s, t),
    lookupMany: (p, m, s) => defaultCache.lookupMany(p, m, s),
    size: () => defaultCache.size(),
    clear: () => defaultCache.clear()
  };
});
