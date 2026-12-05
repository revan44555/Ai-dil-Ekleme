/* apk-inspector.js saf yardımcıları: DOM betiği olduğu için fonksiyonlar kaynaktan ayıklanıp test edilir.
   node --test tests/apk_inspector.test.js */
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const src = fs.readFileSync(path.join(__dirname, "..", "apk-inspector.js"), "utf8");

function extract(name) {
  const start = src.indexOf("function " + name + "(");
  assert.ok(start >= 0, name + " bulunamadı");
  let depth = 0, i = src.indexOf("{", start);
  for (; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") { depth--; if (depth === 0) break; }
  }
  return eval("(" + src.slice(start, i + 1) + ")");
}

const TEXT_EXTENSIONS = eval(src.match(/var TEXT_EXTENSIONS = (\/.*?\/[gimsuy]*);/)[1]);
const isLikelyBinaryText = extract("isLikelyBinaryText");
const csvCell = extract("csvCell");
const scanPriority = extract("scanPriority");

test("ikili dizgi filtresi oyun metnini kabul, tanımlayıcıyı/gürültüyü reddeder", () => {
  for (const ok of ["Başlat", "Oyuna devam et", "Görev tamamlandı!", "Ali ve Veli"]) {
    assert.ok(isLikelyBinaryText(ok), "kabul edilmeliydi: " + ok);
  }
  for (const bad of ["OnPointerClick", "my_field_name", "_ZN3foo3barEv", "xY9zq0Lm", "ab", "§\u0001ÿþ\u0001"]) {
    assert.ok(!isLikelyBinaryText(bad), "reddedilmeliydi: " + JSON.stringify(bad));
  }
});

test("CSV hücresi formül enjeksiyonunu nötrleştirir ve tırnaklar", () => {
  assert.equal(csvCell("=HYPERLINK(\"x\")"), "\"'=HYPERLINK(\"\"x\"\")\"");
  assert.equal(csvCell("-10 altın"), "\"-10 altın\"");
  assert.equal(csvCell("Merhaba"), "\"Merhaba\"");
  assert.equal(csvCell(null), "\"\"");
});

test("tarama sırası Unity veri dosyalarını önce koyar", () => {
  const paths = ["res/values/x.xml", "lib/arm64/libfoo.so", "assets/bin/Data/level0.resource", "assets/bin/Data/globalgamemanagers", "assets/x.json"];
  const sorted = paths.slice().sort((a, b) => scanPriority(a) - scanPriority(b));
  assert.equal(sorted[0], "assets/bin/Data/level0.resource");
  assert.equal(sorted[1], "assets/bin/Data/globalgamemanagers");
  assert.ok(scanPriority("assets/x.json") < scanPriority("lib/arm64/libfoo.so"));
});

test("aday sınırı 6000 değil 12000 (unity_strings.py ile tutarlı)", () => {
  assert.match(src, /var MAX_CANDIDATES = 12000;/);
  assert.doesNotMatch(src, /MAX_CANDIDATES = 6000/);
});
