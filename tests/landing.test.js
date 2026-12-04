/* Ana sayfa (index.html) landing testi: node --test tests/landing.test.js
   Landing'in gerçek stil/script dosyalarına bağlandığını, ID referanslarının
   HTML'de olduğunu ve araç sayfasına doğru bağlantı verdiğini doğrular. */
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf-8");

test("landing gövdesi ve bölümleri yerinde", () => {
  assert.ok(/<main id="icerik"/.test(html), "<main id=\"icerik\"> bulunamadı");
  for (const id of ["nasil", "demo", "ozellikler", "sss"]) {
    assert.ok(html.includes('id="' + id + '"'), "bölüm eksik: " + id);
  }
});

test("landing stil ve script bağlantıları mevcut dosyalara işaret ediyor", () => {
  const css = html.match(/<link rel="stylesheet" href="(css\/[^"]+)">/);
  const js = html.match(/<script src="(js\/[^"]+)"><\/script>/);
  assert.ok(css, "css bağlantısı eksik");
  assert.ok(js, "script bağlantısı eksik");
  assert.ok(fs.existsSync(path.join(ROOT, css[1])), "css dosyası yok: " + css[1]);
  assert.ok(fs.existsSync(path.join(ROOT, js[1])), "js dosyası yok: " + js[1]);
});

test("landing JS'in aradığı ID'ler HTML'de var", () => {
  const src = fs.readFileSync(path.join(ROOT, "js/landing.js"), "utf-8");
  const htmlIds = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
  const ids = [...src.matchAll(/\$\("#([A-Za-z][\w-]*)"\)/g)].map((m) => m[1]);
  const missing = ids.filter((id) => !htmlIds.has(id));
  assert.deepEqual(missing, [], "HTML'de olmayan ID'ler: " + missing.join(", "));
});

test("çeviri aracına bağlantılar mevcut araç sayfasına gidiyor", () => {
  const links = [...html.matchAll(/href="(arac\/?)"/g)];
  assert.ok(links.length >= 2, "araç bağlantıları eksik");
  assert.ok(fs.existsSync(path.join(ROOT, "arac", "index.html")), "arac/index.html yok");
});
