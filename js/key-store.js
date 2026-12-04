/* API anahtarı saklama.
   İki kademe: varsayılan olarak yalnızca bu sekme (sessionStorage; sekme kapanınca silinir),
   kullanıcı açıkça isterse bu cihazda kalıcı (localStorage). Anahtar iki depoda birden tutulmaz:
   biri yazılırken diğerinden silinir. Depo erişimi hata verirse (özel mod, kota) sessizce
   "none" döner; uygulama anahtarı yine alan değerinden okur. Test için createKeyStore(local,
   session) fabrikası dışa açıktır. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.KeyStore = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const KEY = "aide-api-key";

  function safe(fn, fallback) {
    try { return fn(); } catch (e) { void e; return fallback; }
  }

  function createKeyStore(local, session) {
    const read = (store) => (store ? safe(() => store.getItem(KEY), null) : null);
    const write = (store, value) => (store ? safe(() => { store.setItem(KEY, value); return true; }, false) : false);
    const drop = (store) => { if (store) safe(() => store.removeItem(KEY), null); };

    return {
      /* Kayıtlı anahtarı döndürür: kalıcı kayıt oturum kaydına göre önceliklidir. */
      load() {
        const persisted = read(local);
        if (persisted) return { key: persisted, persisted: true };
        const temp = read(session);
        if (temp) return { key: temp, persisted: false };
        return { key: "", persisted: false };
      },
      /* persist=true → localStorage, false → sessionStorage. Dönüş: "local" | "session" | "none". */
      save(key, persist) {
        const value = String(key || "");
        if (!value) { drop(local); drop(session); return "none"; }
        if (persist) {
          if (write(local, value)) { drop(session); return "local"; }
          return "none";
        }
        if (write(session, value)) { drop(local); return "session"; }
        return "none";
      },
      clear() { drop(local); drop(session); },
      has() { return !!(read(local) || read(session)); }
    };
  }

  /* Varsayılan depo her çağrıda tarayıcının localStorage/sessionStorage'ını çözer (yükleme anında
     dondurmaz): özel modda erişim sonradan da başarısız olabilir ve testte global'ler değiştirilebilir. */
  const g = typeof globalThis !== "undefined" ? globalThis : (typeof self !== "undefined" ? self : {});
  function defaultStore() {
    return createKeyStore(safe(() => g.localStorage, null), safe(() => g.sessionStorage, null));
  }

  return {
    KEY,
    createKeyStore,
    load: () => defaultStore().load(),
    save: (key, persist) => defaultStore().save(key, persist),
    clear: () => defaultStore().clear(),
    has: () => defaultStore().has()
  };
});
