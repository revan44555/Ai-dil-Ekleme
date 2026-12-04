/* Çeviri aracı DOM bağlantı testi (arac/index.html): node --test tests/dom.test.js
   JS dosyalarının referans verdiği statik ID'ler ve data-goto hedeflerinin
   index.html'de gerçekten var olduğunu doğrular. DOM regressyonlarını
   (ör. index.html gövdesinin yanlışlıkla silinmesi) CI'da yakalar. */
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const TOOL_PAGE = "arac/index.html";
const html = fs.readFileSync(path.join(ROOT, TOOL_PAGE), "utf-8");

function read(p) {
  return fs.readFileSync(path.join(ROOT, p), "utf-8");
}

const UI_SCRIPTS = ["js/app.js", "js/site.js", "apk-inspector.js"];

test("arac/index.html gövdesi boş değil ve temel yapı yerinde", () => {
  const main = html.match(/<main id="main"[^>]*>([\s\S]*?)<\/main>/);
  assert.ok(main, "<main id=\"main\"> bulunamadı");
  assert.ok(main[1].trim().length > 1000, "<main> içeriği boş görünüyor");
  for (const id of ["tab-guide", "tab-tool", "tab-suffix", "tab-settings", "tab-legal"]) {
    assert.ok(html.includes('id="' + id + '"'), "sekme paneli eksik: " + id);
  }
  assert.ok(html.includes("id=\"drawer\""), "yan menü eksik");
  assert.ok(html.includes("site-footer"), "alt bilgi eksik");
});

test("css/style.css bağlantısı var ve boş <style> bloğu yok", () => {
  assert.ok(/<link rel="stylesheet" href="\.\.\/css\/style\.css">/.test(html),
    "../css/style.css <link> etiketi eksik — stiller yüklenmez");
  assert.ok(!/<style>\s*<\/style>/.test(html), "boş <style> bloğu duruyor");
  assert.ok(fs.existsSync(path.join(ROOT, "css", "style.css")), "css/style.css dosyası yok");
});

test("JS dosyalarındaki statik ID referansları arac/index.html'de mevcut", () => {
  const htmlIds = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
  const missing = [];
  for (const file of UI_SCRIPTS) {
    const src = read(file);
    const ids = new Set([
      ...[...src.matchAll(/\$\("#([A-Za-z][\w-]*)"\)/g)].map((m) => m[1]),
      ...[...src.matchAll(/getElementById\("([A-Za-z][\w-]*)"\)/g)].map((m) => m[1])
    ]);
    for (const id of ids) {
      if (!htmlIds.has(id)) missing.push(file + " → #" + id);
    }
  }
  assert.deepEqual(missing, [], "HTML'de olmayan ID referansları: " + missing.join(", "));
});

test("her data-goto hedefi için tab-panel id'si var", () => {
  const gotos = new Set([...html.matchAll(/data-goto="([^"]+)"/g)].map((m) => m[1]));
  assert.ok(gotos.size > 0, "hiç data-goto yok");
  for (const g of gotos) {
    assert.ok(html.includes('id="tab-' + g + '"'), "data-goto=\"" + g + "\" için id=\"tab-" + g + "\" eksik");
  }
});

test("uygulama script'leri ve JSZip sırayla yüklendi", () => {
  const order = ["js/utils.js", "js/parsers.js", "js/suffix.js", "js/translate.js",
    "js/session.js", "js/cache.js", "js/app.js", "js/site.js", "apk-inspector.js"];
  let last = -1;
  for (const src of order) {
    const at = html.indexOf('<script src="../' + src + '">');
    assert.ok(at !== -1, "script etiketi eksik: " + src);
    assert.ok(at > last, "script sırası bozuk: " + src);
    last = at;
  }
  assert.ok(html.includes("jszip"), "JSZip referansı eksik (apk-inspector gerektirir)");
});

/* ---------- API anahtarı güvenliği (js/key-store.js) ---------- */
test("kalıcı anahtar saklama varsayılan KAPALI; silme düğmesi ve key-store script'i var", () => {
  const box = html.match(/<input type="checkbox" id="save-key"([^>]*)>/);
  assert.ok(box, "#save-key onay kutusu yok");
  assert.ok(!/\bchecked\b/.test(box[1]), "#save-key varsayılan olarak işaretli olmamalı (kalıcı saklama isteğe bağlı)");
  assert.ok(html.includes('id="btn-clear-key"'), "Kayıtlı anahtarı sil düğmesi yok");
  const ks = html.indexOf('<script src="../js/key-store.js">');
  const app = html.indexOf('<script src="../js/app.js">');
  assert.ok(ks !== -1, "key-store.js script etiketi yok");
  assert.ok(ks < app, "key-store.js, app.js'ten önce yüklenmeli");
});

test("app.js anahtarı doğrudan localStorage'a yazmaz; KeyStore üzerinden gider", () => {
  const src = fs.readFileSync(path.join(ROOT, "js", "app.js"), "utf-8");
  assert.ok(!/localStorage\.(set|get)Item\(\s*["']aide-api-key/.test(src), "app.js anahtarı doğrudan localStorage'a yazıyor/okuyor");
  assert.ok(/KeyStore\.save\(/.test(src) && /KeyStore\.load\(/.test(src));
});
