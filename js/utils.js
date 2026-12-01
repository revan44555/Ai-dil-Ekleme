/* Ortak yardımcılar: yer tutucu kilitleme, HTML kaçırma, dosya indirme */
(function () {
  "use strict";

  const PLACEHOLDER_PATTERNS = [
    /\{\{[^{}]*\}\}/g,        // {{name}}
    /\{[^{}\n]{1,60}\}/g,     // {0}, {player_name}
    /%[0-9]+\$[@sdfiuXxEg]/g, // %1$s (Android tarzı)
    /%[@sdfiuXxEgg]/g,        // %s, %d
    /\[\[[^\[\]]+\]\]/g,      // zaten kilitli token'lar
    /<\/?[A-Za-z][^<>\n]{0,40}>/g, // <b>, <color=#fff>, <i>
    /\\n|\\t/g                // kaçış dizileri
  ];

  const LOCK_PREFIX = "@@L";
  const LOCK_SUFFIX = "@@";

  /** Metindeki kod parçalarını (yer tutucular, etiketler) kilit token'larına çevirir. */
  function lockPlaceholders(text) {
    const locks = [];
    let locked = text;
    let n = 0;
    for (const re of PLACEHOLDER_PATTERNS) {
      locked = locked.replace(re, (m) => {
        const id = LOCK_PREFIX + (locks.length) + LOCK_SUFFIX;
        locks.push(m);
        return id;
      });
      void n;
    }
    return { locked, locks };
  }

  /** Kilit token'larını orijinal kod parçalarıyla geri değiştirir. */
  function unlockPlaceholders(text, locks) {
    let out = text;
    for (let i = 0; i < locks.length; i++) {
      const token = LOCK_PREFIX + i + LOCK_SUFFIX;
      // LLM bazen token'ı bozar; esnek eşleşme dene
      const flexible = new RegExp("@?@?\\s*L\\s*" + i + "\\s*@?@?", "gi");
      if (out.includes(token)) {
        out = out.split(token).join(locks[i]);
      } else if (flexible.test(out)) {
        out = out.replace(flexible, locks[i]);
      }
    }
    return out;
  }

  /** Çevrilmiş metinde eksik/bozuk kilit var mı? */
  function findBrokenLocks(text, locks) {
    const missing = [];
    for (let i = 0; i < locks.length; i++) {
      if (!text.includes(locks[i])) missing.push(locks[i]);
    }
    // fazladan kalan @@...@@ token'ları
    const leftover = text.match(new RegExp("@{1,2}L?\\s*\\d+\\s*@", "g")) || [];
    return { missing, leftover };
  }

  const TURKISH_CHARS = /ç|ğ|ı|İ|ö|ş|ü|Ç|Ğ|İ|Ö|Ş|Ü/g;

  function hasTurkishChars(text) {
    return TURKISH_CHARS.test(text);
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function download(filename, content, mime) {
    const blob = new Blob([content], { type: (mime || "text/plain") + ";charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function baseName(filename) {
    return filename.replace(/\.[^.]+$/, "");
  }

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  const Utils = {
    lockPlaceholders,
    unlockPlaceholders,
    findBrokenLocks,
    hasTurkishChars,
    escapeHtml,
    download,
    baseName,
    sleep
  };

  if (typeof window !== "undefined") window.Utils = Utils;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Utils;
  }
})();
