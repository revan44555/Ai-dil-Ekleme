/* Türkçe ek uyumu motoru: ünlü uyumu, yumuşama/sertleşme, yardımcı ses.
   İ/ı ayrımı tr-TR locale'iyle çözülür (Utils'teki tuzak burada bilinçli olarak kullanılır). */
(function () {
  "use strict";

  const VOWELS = "aeıioöuü";
  const VOICELESS = "fstkçşhp";
  const SOFTEN = { p: "b", ç: "c", t: "d", k: "g" };

  function trLower(ch) {
    return ch.toLocaleLowerCase("tr-TR");
  }

  function lastVowel(word) {
    for (let i = word.length - 1; i >= 0; i--) {
      const c = trLower(word[i]);
      if (VOWELS.includes(c)) return c;
    }
    return null;
  }

  function endsWithVowel(word) {
    const c = trLower(word[word.length - 1] || "");
    return VOWELS.includes(c);
  }

  function isVoiceless(word) {
    return VOICELESS.includes(trLower(word[word.length - 1] || ""));
  }

  // İki biçimli ek: -e/-a
  function harmonyEA(word) {
    const v = lastVowelOf(word);
    if (!v) return "e";
    return "eiöü".includes(v) ? "e" : "a";
  }

  // Dört biçimli ek: -i/-ı/-u/-ü
  function harmonyI(word) {
    const v = lastVowelOf(word);
    const map = { e: "i", i: "i", ö: "ü", ü: "ü", a: "ı", ı: "ı", o: "u", u: "u" };
    return map[v] || "i";
  }

  function vowelCount(word) {
    let n = 0;
    for (const ch of word) if (VOWELS.includes(trLower(ch))) n++;
    return n;
  }

  // Yumuşama: p/ç/t çok heceli sözcüklerde, k ise ünsüz+k kalıbında da yumuşar (renk→rengin).
  // İstisna: Arapça kökenli -at bitişli alıntılar (saat, hayat, sanat) ve -iyet bitişliler
  // yumuşamaz (saat → saate, medeniyet → medeniyeti). Türkçe kökenli kanat gibi sözler yumuşar.
  // Bilinen sınır: gök→göğü gibi k→ğ örnekleri ve daha nadir düzensiz alıntılar kapsam dışıdır.
  const SOFTEN_EXCEPTIONS = new Set(["saat", "hayat", "sanat"]);
  // Uzun a'lı alıntılar front uyum ister: saat → saate/saati/saatte/saatler
  const FRONT_HARMONY_EXCEPTIONS = new Set(["saat"]);

  function lastVowelOf(word) {
    const v = lastVowel(word);
    const bare = [...word].map(trLower).join("");
    if (FRONT_HARMONY_EXCEPTIONS.has(bare)) return "e";
    return v;
  }

  function soften(word) {
    const last = word[word.length - 1];
    const low = trLower(last);
    const multi = vowelCount(word) >= 2;
    const nk = word.length >= 2 && low === "k" && !VOWELS.includes(trLower(word[word.length - 2]));
    const applies = (multi && SOFTEN[low] !== undefined) || nk;
    if (applies) {
      const bare = [...word].map(trLower).join("");
      if (SOFTEN_EXCEPTIONS.has(bare) || bare.endsWith("iyet")) return word;
      const replacement = SOFTEN[low];
      return word.slice(0, -1) + (last === low ? replacement : replacement.toLocaleUpperCase("tr-TR"));
    }
    return word;
  }

  /**
   * Kelimeye durum eki ekler.
   * @param {string} word    kelime
   * @param {string} casedurum: dative|locative|ablative|genitive|accusative|plural|possessive
   * @param {object} opts    { proper: true } → özel isim (kesme işareti, yumuşama yok)
   */
  function addSuffix(word, casedurum, opts) {
    const proper = !!(opts && opts.proper);
    const isProper = proper || /^[A-ZÇĞİÖŞÜ]/.test(word);
    let base = word;
    const joiner = isProper ? "'" : "";

    if (casedurum === "plural") {
      return base + joiner + (harmonyEA(word) === "e" ? "ler" : "lar");
    }
    if (casedurum === "dative") {
      const stem = (!isProper && !endsWithVowel(word)) ? soften(word) : base;
      const buffer = endsWithVowel(word) ? "y" : "";
      return stem + joiner + buffer + harmonyEA(word);
    }
    if (casedurum === "locative") {
      let sfx = harmonyEA(word) === "e" ? "de" : "da";
      if (isVoiceless(word)) sfx = harmonyEA(word) === "e" ? "te" : "ta";
      return base + joiner + sfx;
    }
    if (casedurum === "ablative") {
      let sfx = harmonyEA(word) === "e" ? "den" : "dan";
      if (isVoiceless(word)) sfx = harmonyEA(word) === "e" ? "ten" : "tan";
      return base + joiner + sfx;
    }
    if (casedurum === "genitive") {
      const stem = (!isProper && !endsWithVowel(word)) ? soften(word) : base;
      const v = harmonyI(word);
      return stem + joiner + (endsWithVowel(word) ? "n" + v + "n" : v + "n");
    }
    if (casedurum === "accusative") {
      const stem = (!isProper && !endsWithVowel(word)) ? soften(word) : base;
      const buffer = endsWithVowel(word) ? "y" : "";
      return stem + joiner + buffer + harmonyI(word);
    }
    if (casedurum === "possessive") {
      const stem = (!isProper && !endsWithVowel(word)) ? soften(word) : base;
      const buffer = endsWithVowel(word) ? "s" : "";
      return stem + joiner + buffer + harmonyI(word);
    }
    throw new Error("Bilinmeyen durum: " + casedurum);
  }

  const CASES = [
    { id: "dative", label: "-e/-a (yönelme)" },
    { id: "locative", label: "-de/-da (bulunma)" },
    { id: "ablative", label: "-den/-dan (ayrılma)" },
    { id: "genitive", label: "-in/-ın (iyelik sahibi)" },
    { id: "accusative", label: "-i/-ı (belirtme)" },
    { id: "possessive", label: "-i/-ı (sahiplik: evi)" },
    { id: "plural", label: "-ler/-lar (çoğul)" }
  ];

  function allCases(word, opts) {
    return CASES.map((c) => ({ id: c.id, label: c.label, result: addSuffix(word, c.id, opts) }));
  }

  const TurkishSuffix = { addSuffix, allCases, CASES };

  if (typeof window !== "undefined") window.TurkishSuffix = TurkishSuffix;
  if (typeof module !== "undefined" && module.exports) module.exports = TurkishSuffix;
})();
