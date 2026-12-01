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
    for (const re of PLACEHOLDER_PATTERNS) {
      locked = locked.replace(re, (m) => {
        const id = LOCK_PREFIX + (locks.length) + LOCK_SUFFIX;
        locks.push(m);
        return id;
      });
    }
    return { locked, locks };
  }

  /** Kilit token'larını orijinal kod parçalarıyla geri değiştirir.
      Esnek eşleşme yalnızca en az bir '@' ile çevrili biçimleri kabul eder;
      aksi halde çevirideki sıradan "l0" dizileri de kilit sanılıp bozulur. */
  function unlockPlaceholders(text, locks) {
    let out = text;
    for (let i = 0; i < locks.length; i++) {
      const token = LOCK_PREFIX + i + LOCK_SUFFIX;
      const flexible = new RegExp("@{1,2}\\s*L\\s*" + i + "\\s*@{1,2}", "gi");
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
    // Aynı placeholder kaynakta tekrarlanıyorsa her kullanımı doğrula.
    const expectedCounts = new Map();
    for (const lock of locks) expectedCounts.set(lock, (expectedCounts.get(lock) || 0) + 1);
    for (const [lock, expected] of expectedCounts) {
      let actual = 0, from = 0;
      while (lock && (from = text.indexOf(lock, from)) !== -1) {
        actual++;
        from += lock.length;
      }
      for (let n = actual; n < expected; n++) missing.push(lock);
    }
    // fazladan kalan @@...@@ token'ları
    const leftover = text.match(new RegExp("@{1,2}L?\\s*\\d+\\s*@{1,2}", "g")) || [];
    return { missing, leftover };
  }

  const TURKISH_CHARS = /[çğıİöşüÇĞİÖŞÜ]/;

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

  function robotUploadUrl(repo, branch, path, filename) {
    const dir = String(path).replace(/^\/+|\/+$/g, "");
    return "https://github.com/" + repo + "/upload/" + branch + "/" + dir + "?filename=" + encodeURIComponent(filename);
  }

  function robotCommitsUrl(repo, branch, path, sinceIso) {
    const dir = String(path).replace(/^\/+|\/+$/g, "");
    return "https://api.github.com/repos/" + repo + "/commits?sha=" + encodeURIComponent(branch) +
      "&path=" + encodeURIComponent(dir) + "&since=" + encodeURIComponent(sinceIso) + "&per_page=1";
  }

  function robotCommitUrl(repo, sha) {
    return "https://api.github.com/repos/" + repo + "/commits/" + encodeURIComponent(sha);
  }

  function robotRawUrl(repo, branch, path, filename) {
    const dir = String(path).replace(/^\/+|\/+$/g, "");
    return "https://raw.githubusercontent.com/" + repo + "/" + branch + "/" + dir + "/" +
      String(filename).split("/").map(encodeURIComponent).join("/");
  }

  const Utils = {
    lockPlaceholders,
    unlockPlaceholders,
    findBrokenLocks,
    hasTurkishChars,
    escapeHtml,
    download,
    baseName,
    sleep,
    robotUploadUrl,
    robotCommitsUrl,
    robotCommitUrl,
    robotRawUrl
  };

  if (typeof window !== "undefined") window.Utils = Utils;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Utils;
  }
})();
