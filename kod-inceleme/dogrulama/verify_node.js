/* Bulgulari js/ modulleri uzerinde dogrular (js/ kopyalari index.html satir ici kopyalariyla birebir ayni). */
const path = require("path");
const repo = process.argv[2];
const P = require(path.join(repo, "js/parsers.js"));
const U = require(path.join(repo, "js/utils.js"));
const T = require(path.join(repo, "js/translate.js"));

function section(name) { console.log("\n=== " + name); }

/* 1. PO: bos satirsiz (makine uretimi) PO'da yorumlar onceki girdiye yapisiyor */
section("PO: girdiler arasinda bos satir yokken yorum sahibi");
const poDense = [
  '#. comment-for-A',
  'msgid "Apple"',
  'msgstr ""',
  '#. comment-for-B',
  'msgid "Banana"',
  'msgstr ""'
].join("\n");
const entries = P.parsePo(poDense);
for (const e of entries) console.log(JSON.stringify(e.source), "yorumlar:", JSON.stringify(e._raw.comments));

/* 2. PO: unquotePo \\n sirasi */
section("PO: unquotePo kacis sirasi (kaynak: a\\\\nb = harfi harfine \\n yazan metin)");
const e2 = P.parsePo('msgid "a\\\\nb"\nmsgstr ""\n');
console.log("beklenen: a\\nb (tersboluk + n)  gercek:", JSON.stringify(e2[0].source));

/* 3. QA: Ingilizce kaynaktan ASCII Turkce'ye ceviri uyarı almıyor mu? */
section("QA: Turkce karakter kontrolu Ingilizce kaynakta calisiyor mu");
console.log("qaCheck('Update ready', 'Guncelleme hazir') ->", JSON.stringify(T.qaCheck("Update ready", "Guncelleme hazir", 0)));
console.log("qaCheck('Update ready', 'Update ready')  ->", JSON.stringify(T.qaCheck("Update ready", "Update ready", 0)));
console.log("qaCheck('Güncelleme hazır', 'Guncelleme hazir') ->", JSON.stringify(T.qaCheck("Güncelleme hazır", "Guncelleme hazir", 0)), "(yalniz bu durumda calisir)");

/* 4. PO cogul: msgstr[1] hic cevrilmiyor */
section("PO cogul: hedef yazilinca msgstr[1]");
const doc = P.parsePoDoc('msgid "one apple"\nmsgid_plural "%d apples"\nmsgstr[0] ""\nmsgstr[1] ""\n');
doc.entries[0].target = "bir elma";
console.log(P.exportPoDoc(doc));

/* 5. CSV round-trip: dokunulmamis dosya bile degisiyor */
section("CSV disa aktarim: orijinal tirnaklama korunuyor mu");
const orig = 'id;en;tr;note\n1;"Start";"";a\n2;"Settings";"";b\n';
const d = P.parseCsvDoc(orig);
console.log("orijinal :", JSON.stringify(orig));
console.log("cikti    :", JSON.stringify(P.exportCsvDoc(d)));
console.log("BOM'lu orijinal:", JSON.stringify(P.exportCsvDoc(P.parseCsvDoc("\uFEFFid,en\n1,Start\n"))));

/* 6. csvEscape map icinde: index parametresi ayirici saniliyor */
section("csvEscape .map ile cagrilinca (QA raporu kodundaki kullanim)");
const cells = ["btn.attack", "1", "uyarı", "tamam"];
console.log("gercek :", cells.map(P.csvEscape).join(","));
console.log("dogru  :", cells.map((c) => P.csvEscape(c)).join(","));

/* 7. Kilitleme: 40 karakterden uzun etiket ve diger yer tutucular kilitsiz kaliyor */
section("Yer tutucu kilidi kapsami");
for (const s of ["Hello <color=#ff0000aa font-weight=bold x=1>world</color>!", "Score: {0:0.00} pts", "50% sure", "Use [b]bold[/b]"]) {
  const { locked, locks } = U.lockPlaceholders(s);
  console.log(JSON.stringify(s), "->", JSON.stringify(locked), "| kilit:", locks.length);
}

/* 8. Suffix: buyuk harfle baslayan her kelime ozel isim saniliyor */
section("Ek uyumu: buyuk harfle baslayan normal kelime");
const S = require(path.join(repo, "js/suffix.js"));
for (const w of ["Settings", "SETTINGS", "oyuncu", "kitap", "saat", "renk", "hap", "kulp", "kitap"]) {
  console.log(w.padEnd(9), "->", S.allCases(w).map((c) => c.id + ":" + c.result).join("  "));
}

/* 9. unlock: model kilidi tekrar ederse */
section("Kilit: model token'i iki kez kullanirsa / az kullanirsa");
{
  const src = "Give {item} to {player}";
  const { locked, locks } = U.lockPlaceholders(src);
  const modelOut = "@@L0@@ ver @@L1@@ ve @@L0@@";
  const out = U.unlockPlaceholders(modelOut, locks);
  console.log(JSON.stringify(out), "| findBrokenLocks:", JSON.stringify(U.findBrokenLocks(out, locks)));
}
{
  const src = "Level {level}";
  const { locked, locks } = U.lockPlaceholders(src);
  const out = U.unlockPlaceholders("Seviye @@L0@@ (@@L0@@)", locks);
  console.log(JSON.stringify(out), "| QA:", JSON.stringify(T.qaCheck(src, out, 0)));
}
