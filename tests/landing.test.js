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

/* ---------- Erişilebilirlik ve bağımsızlık kuralları ---------- */
const css = fs.readFileSync(path.join(ROOT, "css/landing.css"), "utf-8");
const fontsCss = fs.readFileSync(path.join(ROOT, "css/fonts.css"), "utf-8");

test("sayfa içi bağlantıların hedef ID'leri var", () => {
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const missing = [...html.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]).filter((id) => !ids.has(id));
  assert.deepEqual(missing, [], "hedefi olmayan bağlantılar: " + missing.join(", "));
});

test("görünen metni olan bağlantı/düğmelerde aria-label görünen metni içerir (WCAG 2.5.3)", () => {
  assert.ok(!/<a class="brand"[^>]*aria-label=/.test(html), ".brand'de aria-label görünen metni gölgeliyor");
  const theme = html.match(/<button class="theme" id="theme"[^>]*aria-label="([^"]+)"/);
  assert.ok(theme, "tema düğmesinde aria-label yok");
  assert.ok(theme[1].includes("Sistem"), "tema aria-label'ı görünen etiketi ('Sistem') içermeli");
});

test("aria-label taşıyan .meter bir role ve değer aralığına sahip", () => {
  const m = html.match(/<div class="meter"([^>]*)>/);
  assert.ok(m, ".meter yok");
  assert.match(m[1], /role="progressbar"/);
  for (const a of ["aria-valuemin", "aria-valuemax", "aria-valuenow"]) assert.ok(m[1].includes(a), a + " eksik");
});

test("görsellerin alt metni ve boyutları var (CLS ve ekran okuyucu)", () => {
  const imgs = [...html.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);
  assert.ok(imgs.length >= 2, "ekran görüntüleri yok");
  for (const tag of imgs) {
    assert.match(tag, /\balt="[^"]{8,}"/, "alt metni eksik/çok kısa: " + tag.slice(0, 60));
    assert.match(tag, /\bwidth="\d+"/);
    assert.match(tag, /\bheight="\d+"/);
    const src = tag.match(/\bsrc="([^"]+)"/)[1];
    assert.ok(fs.existsSync(path.join(ROOT, src)), "görsel dosyası yok: " + src);
  }
});

test("dış yazı tipi sunucusu kullanılmaz; fonts.css'teki tüm dosyalar mevcut", () => {
  for (const [name, text] of [["index.html", html], ["css/landing.css", css], ["css/fonts.css", fontsCss]]) {
    assert.ok(!/fonts\.(googleapis|gstatic)\.com/.test(text), name + " dış yazı tipi sunucusuna bağlanıyor");
  }
  const urls = [...fontsCss.matchAll(/url\("\.\.\/([^"]+)"\)/g)].map((m) => m[1]);
  assert.ok(urls.length >= 6, "yazı tipi dosyası sayısı az");
  for (const u of urls) assert.ok(fs.existsSync(path.join(ROOT, u)), "yazı tipi dosyası yok: " + u);
  for (const fam of ["Fraunces", "Instrument Sans", "JetBrains Mono"]) {
    assert.ok(fontsCss.includes('font-family: "' + fam + '"'), fam + " tanımı yok");
  }
});

test("paylaşım görseli var, 1200x630 ve meta etiketleri bunu söylüyor", () => {
  const png = fs.readFileSync(path.join(ROOT, "assets/og.png"));
  assert.equal(png.slice(1, 4).toString(), "PNG");
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
  assert.match(html, /<meta property="og:image" content="https:\/\/[^"]+\/assets\/og\.png">/);
  assert.match(html, /<meta name="twitter:card" content="summary_large_image">/);
});

test("landing aracın gerçek akışı dışında bir yükleme iddiası taşımıyor", () => {
  // Araçta elle CSV/XLIFF/PO yükleme yok (README: kaldırıldı). Bu iddialar geri gelmemeli.
  assert.ok(!/XLIFF/i.test(html), "XLIFF iddiası: araçta yükleme yolu yok");
  assert.ok(!/(CSV|PO)[^.]{0,40}yükleyin/i.test(html), "CSV/PO yükleme iddiası");
  assert.ok(!/Sunucu veya hesap gerekmez/.test(html));
  assert.ok(!/tarayıcıda işlenir/i.test(html));
  assert.match(html, /herkese açık/, "CSV robot yolu için herkese açık depo uyarısı olmalı");
});

test("robots.txt ve sitemap.xml canonical adreslerle uyumlu", () => {
  const robots = fs.readFileSync(path.join(__dirname, "..", "robots.txt"), "utf8");
  const sitemap = fs.readFileSync(path.join(__dirname, "..", "sitemap.xml"), "utf8");
  const index = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const canonical = index.match(/rel="canonical" href="([^"]+)"/)[1];
  assert.match(robots, new RegExp("Sitemap: " + canonical.replace(/\//g, "/") + "sitemap\\.xml"));
  assert.ok(sitemap.includes("<loc>" + canonical + "</loc>"), "sitemap ana sayfayı içermeli");
  assert.ok(sitemap.includes("<loc>" + canonical + "arac/</loc>"), "sitemap araç sayfasını içermeli");
});

test("ana sayfada yapılandırılmış veri (JSON-LD) geçerli JSON", () => {
  const index = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const m = index.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(m, "JSON-LD bloğu olmalı");
  const data = JSON.parse(m[1]);
  assert.equal(data["@type"], "SoftwareApplication");
});
