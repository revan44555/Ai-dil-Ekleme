/* Kalıcı çeviri önbelleği.
   Anahtar: sağlayıcı | model | bağlam-parmak-izi | kaynak metin.
   Bağlam parmak izi (ton, sözlük, azami uzunluk, prompt sürümü) değiştiğinde eski
   çeviriler kabul edilmez: aynı kaynak yeni ayarla yeniden çevrilir.
   Silme sırası LRU'dur: okunan girdinin zamanı güncellenir, en az kullanılan silinir.
   Yazma başarısızsa (kota) önce eski girdiler atılıp bir kez daha denenir; hâlâ
   başarısızsa false döner ve lastError'a sebep yazılır — sessiz kayıp olmaz.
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

  /* 32-bit FNV-1a: bağlam parmak izleri için kısa, deterministik özet. */
  function hash(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(36);
  }

  /* Bağlam = çeviriyi etkileyen tüm ayarlar. Herhangi biri değişirse parmak izi değişir. */
  function contextKey(parts) {
    return hash(JSON.stringify(parts || {}));
  }

  function createCache(storage, key, opts) {
    if (!storage || typeof storage.getItem !== "function" || typeof storage.setItem !== "function") {
      throw new Error("Önbellek için getItem/setItem sunan bir depo gerekli.");
    }
    const k = key || KEY;
    const max = Math.max(1, (opts && opts.max) || MAX_ENTRIES);
    let lastError = null;

    function read() {
      try {
        const raw = storage.getItem(k);
        const obj = raw ? JSON.parse(raw) : {};
        return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : {};
      } catch (e) {
        return {};
      }
    }

    /* Map'i yazar. Sığmazsa (kota) en eski %25'i atıp bir kez daha dener. */
    function write(map) {
      const entries = Object.entries(map).sort((a, b) => (a[1].ts || 0) - (b[1].ts || 0));
      let kept = entries.slice(Math.max(0, entries.length - max));
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          storage.setItem(k, JSON.stringify(Object.fromEntries(kept)));
          lastError = null;
          return true;
        } catch (e) {
          lastError = (e && e.message) ? e.message : String(e);
          const drop = Math.ceil(kept.length * 0.25);
          if (attempt === 0 && drop > 0) kept = kept.slice(drop);
          else break;
        }
      }
      return false;
    }

    function cacheKey(provider, model, ctx, source) {
      return [String(provider || ""), String(model || ""), String(ctx || ""), String(source == null ? "" : source)].join("|");
    }

    /* Kesinlikle artan damga: aynı milisaniyedeki işlemler de doğru sırada kalır (LRU). */
    function stamp(map) {
      let max = 0;
      for (const v of Object.values(map)) if (v && v.ts > max) max = v.ts;
      return Math.max(Date.now(), max + 1);
    }

    function validHit(hit) {
      return hit && hit.t != null && String(hit.t).trim() ? String(hit.t) : null;
    }

    function putMany(items) {
      const map = read();
      const now = stamp(map);
      let n = 0;
      for (const it of items || []) {
        const t = String(it.translation == null ? "" : it.translation).trim();
        if (!t) continue;
        map[cacheKey(it.provider, it.model, it.ctx, it.source)] = { t, ts: now };
        n++;
      }
      if (!n) return 0;
      return write(map) ? n : 0;
    }

    return {
      lastError() { return lastError; },
      get(provider, model, source, ctx) {
        const map = read();
        const id = cacheKey(provider, model, ctx, source);
        const t = validHit(map[id]);
        if (t != null) { map[id].ts = stamp(map); write(map); }
        return t;
      },
      put(provider, model, source, translation, ctx) {
        return putMany([{ provider, model, source, translation, ctx }]) === 1;
      },
      /* Birden çok girdiyi tek okuma-yazma ile kaydeder. Kaydedilen sayıyı döner. */
      putMany,
      lookupMany(provider, model, sources, ctx) {
        const map = read();
        const out = new Map();
        const now = stamp(map);
        for (const s of (sources || [])) {
          const id = cacheKey(provider, model, ctx, s);
          const t = validHit(map[id]);
          if (t != null) { out.set(s, t); map[id].ts = now; }
        }
        if (out.size) write(map);
        return out;
      },
      /* Model farketmeksizin: aynı bağlamda (ton, sözlük vb. parmak izi) daha önce herhangi bir
         sağlayıcı/modelle üretilmiş geçerli çevirileri bulur. Model değişince ilerleme sıfırlanmasın diye. */
      lookupAnyModel(sources, ctx) {
        const map = read();
        const want = new Set((sources || []).map((s) => String(s == null ? "" : s)));
        const out = new Map();
        const ctxStr = String(ctx || "");
        const now = stamp(map);
        for (const k of Object.keys(map)) {
          const a = k.indexOf("|"), b = k.indexOf("|", a + 1), c = k.indexOf("|", b + 1);
          if (c < 0) continue;
          if (k.slice(b + 1, c) !== ctxStr) continue;
          const src = k.slice(c + 1);
          if (!want.has(src) || out.has(src)) continue;
          const t = validHit(map[k]);
          if (t != null) { out.set(src, t); map[k].ts = now; }
        }
        if (out.size) write(map);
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
    defaultStorage,
    contextKey,
    defaultCache,
    get: (p, m, s, c) => defaultCache.get(p, m, s, c),
    put: (p, m, s, t, c) => defaultCache.put(p, m, s, t, c),
    lookupMany: (p, m, s, c) => defaultCache.lookupMany(p, m, s, c),
    lookupAnyModel: (s, c) => defaultCache.lookupAnyModel(s, c),
    putMany: (items) => defaultCache.putMany(items),
    lastError: () => defaultCache.lastError(),
    size: () => defaultCache.size(),
    clear: () => defaultCache.clear()
  };
});
