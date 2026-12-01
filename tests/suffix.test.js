const assert = require("assert");
const T = require("../js/suffix.js");

let passed = 0;
function eq(name, actual, expected) {
  try { assert.strictEqual(actual, expected); passed++; console.log("PASS", name, "→", actual); }
  catch (e) { console.error("FAIL", name, "→", actual, "(beklenen:", expected + ")"); process.exitCode = 1; }
}

/* Düz ünlü sonlu */
eq("ev dative", T.addSuffix("ev", "dative"), "eve");
eq("ev locative", T.addSuffix("ev", "locative"), "evde");
eq("ev ablative", T.addSuffix("ev", "ablative"), "evden");
eq("ev genitive", T.addSuffix("ev", "genitive"), "evin");
eq("ev accusative", T.addSuffix("ev", "accusative"), "evi");
eq("ev plural", T.addSuffix("ev", "plural"), "evler");

/* Ünlü sonlu + yardımcı ses */
eq("araba dative", T.addSuffix("araba", "dative"), "arabaya");
eq("araba locative", T.addSuffix("araba", "locative"), "arabada");
eq("araba ablative", T.addSuffix("araba", "ablative"), "arabadan");
eq("araba genitive", T.addSuffix("araba", "genitive"), "arabanın");
eq("araba accusative", T.addSuffix("araba", "accusative"), "arabayı");
eq("araba possessive", T.addSuffix("araba", "possessive"), "arabası");
eq("araba plural", T.addSuffix("araba", "plural"), "arabalar");

/* Yumuşama (p, ç, t, k → b, c, d, g) */
eq("kitap dative (yumuşama yok)", T.addSuffix("kitap", "dative"), "kitaba");
eq("kitap locative (sertleşme)", T.addSuffix("kitap", "locative"), "kitapta");
eq("kitap ablative", T.addSuffix("kitap", "ablative"), "kitaptan");
eq("kitap genitive (p→b)", T.addSuffix("kitap", "genitive"), "kitabın");
eq("kitap accusative (p→b)", T.addSuffix("kitap", "accusative"), "kitabı");
eq("renk genitive (k→g)", T.addSuffix("renk", "genitive"), "rengin");
eq("renk locative (sertleşme)", T.addSuffix("renk", "locative"), "renkte");
eq("kilit accusative (t→d)", T.addSuffix("kilit", "accusative"), "kilidi");
eq("kilit locative", T.addSuffix("kilit", "locative"), "kilitte");

/* Dört biçimli ünlü uyumu */
eq("göz genitive (ö→ü)", T.addSuffix("göz", "genitive"), "gözün");
eq("göz accusative", T.addSuffix("göz", "accusative"), "gözü");
eq("okul genitive (o→u)", T.addSuffix("okul", "genitive"), "okulun");
eq("at genitive", T.addSuffix("at", "genitive"), "atın");

/* Arapça kökenli -at ve -iyet bitişli alıntılarda yumuşama olmaz */
eq("saat dative (yumuşama yok)", T.addSuffix("saat", "dative"), "saate");
eq("hayat dative (yumuşama yok)", T.addSuffix("hayat", "dative"), "hayata");
eq("sanat accusative (yumuşama yok)", T.addSuffix("sanat", "accusative"), "sanatı");
eq("medeniyet accusative (-iyet yumuşamaz)", T.addSuffix("medeniyet", "accusative"), "medeniyeti");
eq("kanat dative (Türkçe kökenli yumuşar)", T.addSuffix("kanat", "dative"), "kanada");

/* Özel isim: kesme işareti + yumuşama yok */
eq("İstanbul dative", T.addSuffix("İstanbul", "dative", { proper: true }), "İstanbul'a");
eq("İstanbul locative", T.addSuffix("İstanbul", "locative", { proper: true }), "İstanbul'da");
eq("İstanbul genitive", T.addSuffix("İstanbul", "genitive", { proper: true }), "İstanbul'un");
eq("İstanbul ablative", T.addSuffix("İstanbul", "ablative", { proper: true }), "İstanbul'dan");

/* Büyük harfle başlayan kelime otomatik özel isim sayılır */
eq("Ankara (otomatik proper)", T.addSuffix("Ankara", "locative"), "Ankara'da");

console.log("\n" + passed + " test geçti.");
