const assert = require("assert");
const P = require("../js/parsers.js");
const U = require("../js/utils.js");
const T = require("../js/translate.js");

let passed = 0;
function ok(name, fn) {
  try { fn(); passed++; console.log("PASS", name); }
  catch (e) { console.error("FAIL", name, "\n ", e.message); process.exitCode = 1; }
}

/* ---- CSV ---- */
ok("CSV: tırnaklı + çok satırlı alan", () => {
  const rows = P.parseCSV('key,en,tr\n"btn.start","Start","Başlat"\n"line","Hello,\nworld","Merhaba,\ndünya"\n');
  assert.strictEqual(rows.length, 3);
  assert.strictEqual(rows[2][1], "Hello,\nworld");
});

ok("CSV doc: ayrıştırma + sütun eşleme + export", () => {
  const doc = P.parseCsvDoc('key,en\nbtn.start,Start\nmsg.welcome,"Welcome, {name}!"');
  assert.strictEqual(doc.entries.length, 2);
  doc.entries[0].target = "Başlat";
  doc.entries[1].target = "Hoş geldin, {name}!";
  doc.entries[0]._cells[1] = doc.entries[0].target;
  doc.entries[1]._cells[1] = doc.entries[1].target;
  const out = P.exportCsvDoc(doc);
  assert(out.includes('"Hoş geldin, {name}!"'));
});

ok("CSV export: yeni tr sütunu ekleniyor", () => {
  const doc = P.parseCsvDoc('key,en\nbtn.start,Start');
  doc.entries[0].target = "Başlat";
  doc.header.push("tr");
  doc.entries[0]._cells.push(doc.entries[0].target);
  doc.rows[doc.entries[0]._row] = doc.entries[0]._cells;
  doc.rows[0] = doc.header.slice();
  const out = P.exportCsvDoc(doc);
  assert(out.includes("key,en,tr"));
  assert(out.includes("Başlat"));
});

/* ---- PO ---- */
const PO_SAMPLE = [
  'msgid ""',
  'msgstr "Content-Type: text/plain; charset=UTF-8"',
  '',
  '#. Context note',
  '#, fuzzy',
  'msgctxt "menu"',
  'msgid "Start"',
  'msgstr ""',
  '',
  'msgid "Line one\\n"',
  '"line two"',
  'msgstr ""',
  '',
  'msgid "{0} gold"',
  'msgstr ""',
  ''
].join("\n");

ok("PO: başlık, msgctxt, çok satırlı msgid", () => {
  const entries = P.parsePo(PO_SAMPLE);
  assert.strictEqual(entries.length, 4);
  assert.strictEqual(entries[0]._isHeader, true);
  assert.strictEqual(entries[1].key, "menu | Start");
  assert.ok(entries[1]._raw.comments.includes("#. Context note"));
  assert.strictEqual(entries[2].source, "Line one\nline two");
  assert.strictEqual(entries[3].source, "{0} gold");
});

ok("PO export: msgstr doldurma + msgctxt korunuyor", () => {
  const doc = P.parsePoDoc(PO_SAMPLE);
  doc.entries[1].target = "Başlat";
  doc.entries[3].target = "{0} altın";
  const out = P.exportPoDoc(doc);
  assert(out.includes('msgctxt "menu"'));
  assert(out.includes('msgstr "Başlat"'));
  assert(out.includes('msgstr "{0} altın"'));
  // geri ayrıştırmada tutarlılık
  const again = P.parsePo(out);
  assert.strictEqual(again[1].target, "Başlat");
  assert.strictEqual(again[1].key, "menu | Start");
  assert.strictEqual(again[3].target, "{0} altın");
});

/* ---- Yer tutucu kilitleme ---- */
ok("Kilit/çözme döngüsü", () => {
  const src = "Welcome, {player_name}! You have %d gold and <b>{0} gems</b>.\\nNext: [[x]]";
  const { locked, locks } = U.lockPlaceholders(src);
  assert.strictEqual(locks.length, 7);
  // LLM'in token'ları yerinde bıraktığını varsay
  const fake = locked.replace(/gold/g, "altın").replace(/Welcome/g, "Hoş geldin");
  const out = U.unlockPlaceholders(fake, locks);
  assert.strictEqual(out, src.replace(/gold/g, "altın").replace(/Welcome/g, "Hoş geldin"));
});

ok("Kilit: bozuk token kurtarma", () => {
  const src = "Hello {name}";
  const { locked, locks } = U.lockPlaceholders(src);
  assert.strictEqual(locked, "Hello @@L0@@");
  const broken = "Merhaba @@ L0 @@"; // LLM bozdu
  const out = U.unlockPlaceholders(broken, locks);
  assert.strictEqual(out, "Merhaba {name}");
});

ok("findBrokenLocks eksikleri buluyor", () => {
  const { locks } = U.lockPlaceholders("A {x} B {y}");
  const bad = U.findBrokenLocks("A {x} B @@L1@@", locks);
  assert.deepStrictEqual(bad.missing, ["{y}"]);
});

/* ---- QA ---- */
ok("QA: boş, uzunluk, Türkçe karakter uyarıları", () => {
  assert.ok(T.qaCheck("Start", "", 0).length > 0);
  assert.ok(T.qaCheck("Start", "Başlat", 3).some(w => w.includes("Uzunluk")));
  assert.ok(T.qaCheck("Hello world", "Hello world", 0).some(w => w.includes("aynı")));
  // Türkçe karakter uyarısı yalnızca kaynakta özel karakter (ç/ğ/ı/ö/ş/ü) varken anlamlıdır:
  assert.ok(T.qaCheck("Başlat", "Baslat", 0).some(w => w.includes("Türkçe")));
  assert.strictEqual(T.qaCheck("Start", "Başlat", 0).length, 0);
});

ok("QA: eksik yer tutucu tespiti", () => {
  const w = T.qaCheck("Welcome, {name}!", "Hoş geldin!", 0);
  assert.ok(w.some(x => x.includes("Eksik kod parçası")));
});

console.log("\n" + passed + " test geçti.");

/* ---- CSV ayraç algılama + satır sonu düzeltmeleri ---- */
ok("CSV: noktalı virgül (Türkçe Excel) algılanır", () => {
  const doc = P.parseCsvDoc("Key;English;Turkish\nk1;Hello;\nk2;World;\n");
  assert.strictEqual(doc.delim, ";");
  assert.strictEqual(doc.entries.length, 2);
  assert.strictEqual(doc.entries[1].source, "World");
});

ok("CSV: tab ayracı (Sheets TSV) algılanır", () => {
  const doc = P.parseCsvDoc("Key\tEnglish\tTurkish\nk1\tHello\t\n");
  assert.strictEqual(doc.delim, "\t");
  assert.strictEqual(doc.entries[0].source, "Hello");
});

ok("CSV: tek başına CR satır sonları satır sayımını bozmaz", () => {
  const doc = P.parseCsvDoc("Key,English,Turkish\rk1,Hello,\rk2,World,\r");
  assert.strictEqual(doc.entries.length, 2);
});

ok("CSV export: ayraç korunur, içeren alan tırnaklanır", () => {
  const doc = P.parseCsvDoc("Key;English;Turkish\nk1;Hi;Merhaba\n");
  const out = P.exportCsvDoc(doc);
  assert(out.startsWith("Key;English;Turkish"));
  const doc2 = P.parseCsvDoc("Key;English;Turkish\nk1;\"a;b;c\";\n");
  assert.strictEqual(P.exportCsvDoc(doc2).includes('"a;b;c"'), true);
});

ok("CSV: veri satırı yoksa açıklayıcı hata", () => {
  assert.throws(() => P.parseCsvDoc("Key,English,Turkish\n"), /veri satırı bulunamadı/);
});

ok("QA: özel karaktersiz geçerli Türkçe uyarı almaz, bozuk çeviri alır", () => {
  assert.strictEqual(T.qaCheck("Settings", "Ayarlar", 0).length, 0);
  assert.ok(T.qaCheck("Güncelleme hazır", "Guncelleme hazir", 0).some(w => w.includes("Türkçe karakter")));
});

/* ---- PO çoğul (plural) ---- */
ok("PO çoğul: msgid_plural + msgstr[n] ayrıştırılıp birebir geri yazılır", () => {
  const po = [
    '#: plural-entry',
    'msgid "one apple"',
    'msgid_plural "%d apples"',
    'msgstr[0] "bir elma"',
    'msgstr[1] "%d elma"',
    ''
  ].join("\n");
  const doc = P.parsePoDoc(po);
  const e = doc.entries.find((en) => !en._isHeader);
  assert.strictEqual(e.source, "one apple");
  assert.strictEqual(e.target, "bir elma");
  const out = P.exportPoDoc(doc);
  assert(out.includes('msgid "one apple"'), "tekil msgid korunmalı");
  assert(out.includes('msgid_plural "%d apples"'), "msgid_plural korunmalı");
  assert(out.includes('msgstr[0] "bir elma"'));
  assert(out.includes('msgstr[1] "%d elma"'));
  // geri ayrıştırmada tutarlılık
  const again = P.parsePo(out);
  const e2 = again.find((en) => !en._isHeader);
  assert.strictEqual(e2.source, "one apple");
  assert.strictEqual(e2.target, "bir elma");
  assert.strictEqual(e2._raw.msgidPlural, "%d apples");
});

ok("PO çoğul: hedef güncellenince yalnızca msgstr[0] değişir", () => {
  const po = 'msgid "one apple"\nmsgid_plural "%d apples"\nmsgstr[0] ""\nmsgstr[1] ""\n';
  const doc = P.parsePoDoc(po);
  doc.entries.find((en) => !en._isHeader).target = "bir elma";
  const out = P.exportPoDoc(doc);
  assert(out.includes('msgstr[0] "bir elma"'));
  assert(out.includes('msgstr[1] ""'));
});


/* ---- CSV formül enjeksiyonu ---- */
ok("CSV formül hücresi (=, @, +, -) nötrleştirilir", () => {
  assert.strictEqual(P.csvSafe("=1+1"), "'=1+1");
  assert.strictEqual(P.csvSafe("=HYPERLINK(\"http://x\")"), "'=HYPERLINK(\"http://x\")");
  assert.strictEqual(P.csvSafe("@SUM(A1)"), "'@SUM(A1)");
  assert.strictEqual(P.csvSafe("+Ok"), "'+Ok");
  assert.strictEqual(P.csvSafe("-HYPERLINK"), "'-HYPERLINK");
  assert.strictEqual(P.csvSafe("\tgizli"), "'\tgizli");
});
ok("CSV sayısal/normal metinler değişmez (-10 altın, Merhaba)", () => {
  assert.strictEqual(P.csvSafe("-10 altın"), "-10 altın");
  assert.strictEqual(P.csvSafe("+5"), "+5");
  assert.strictEqual(P.csvSafe("Merhaba dünya"), "Merhaba dünya");
  assert.strictEqual(P.csvSafe(null), "");
  assert.strictEqual(P.csvEscape("=cmd"), "'=cmd");
});

console.log("\n" + passed + " test geçti.");
