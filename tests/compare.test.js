/* Model karşılaştırma aracı: node --test tests/compare.test.js
   Gerçek API çağrısı yapılmaz; translateFn sahte, saat enjekte edilir. */
const test = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const C = require("../tools/model-karsilastir.js");
const T = require("../js/translate.js");

const items = C.ORNEK_METINLER.map((text, i) => ({ i, text }));

test("örnek kümede yer tutuculu ve yer tutucusuz zor örnekler var", () => {
  assert.ok(C.ORNEK_METINLER.length >= 15);
  const hepsi = C.ORNEK_METINLER.join("\n");
  for (const parca of ["{player}", "%d", "%s", "<b>", "{0}", "<color="]) {
    assert.ok(hepsi.includes(parca), "örnekte eksik: " + parca);
  }
});

test("karsilastir: modelleri ayrı ayrı ölçer; bozuk yer tutucu ve boş satır sayılır", async () => {
  const fake = async (yigin, model) => yigin.map((it) => {
    if (model === "iyi") return { i: it.i, translated: it.text, warnings: [] };
    // 'kotu' model: ilk iki satırı boş, diğerlerinde kod parçasını düşürür
    if (it.i < 2) return { i: it.i, translated: "", warnings: ["Çeviri boş döndü."] };
    return { i: it.i, translated: "metin", warnings: it.text.includes("{") ? ["Eksik kod parçası: {x}"] : [] };
  });
  let t = 0;
  const sonuc = await C.karsilastir(["iyi", "kotu"], items, fake, 8, () => (t += 100));
  assert.equal(sonuc.iyi.ozet.toplam, items.length);
  assert.equal(sonuc.iyi.ozet.temiz, items.length);
  assert.equal(sonuc.iyi.ozet.kodBozuk, 0);
  assert.equal(sonuc.kotu.ozet.bos, 2);
  assert.ok(sonuc.kotu.ozet.kodBozuk >= 4, "bozuk kod parçası sayılmadı");
  assert.ok(sonuc.kotu.ozet.temiz < sonuc.iyi.ozet.temiz);
  assert.ok(sonuc.kotu.ozet.uyariTurleri["Eksik kod parçası"] >= 4);
});

test("karsilastir: hata veren yığın tüm satırları boş sayar ve hatayı kaydeder", async () => {
  const fake = async () => { throw new Error("Bu model proxy üzerinden kullanılamaz: x"); };
  const sonuc = await C.karsilastir(["x"], items, fake, 8, () => 0);
  const o = sonuc.x.ozet;
  assert.equal(o.bos, items.length);
  assert.equal(o.hataliYigin, Math.ceil(items.length / 8));
  assert.match(o.hatalar[0], /proxy üzerinden kullanılamaz/);
});

test("ozetle: <think> veya kilit token'ı çıktıya sızdıysa 'sizinti' sayılır", () => {
  const rows = [
    { i: 0, source: "a", translated: "<think>x</think> merhaba", warnings: [] },
    { i: 1, source: "b", translated: "Merhaba @@L0@@", warnings: ["Artık kilit token'ı kaldı: @@L0@@"] },
    { i: 2, source: "c", translated: "temiz", warnings: [] }
  ];
  const o = C.ozetle(rows, [], 300);
  assert.equal(o.sizinti, 2);
  assert.equal(o.satirBasinaMs, 100);
});

test("tabloYaz: her model için bir satır üretir", () => {
  const md = C.tabloYaz({ a: { ozet: C.ozetle([], [], 0) }, b: { ozet: C.ozetle([], [], 0) } });
  assert.equal(md.split("\n").length, 4);
  assert.ok(md.includes("| a |") && md.includes("| b |"));
});

test("siteyle aynı çekirdek: örnek metinler gerçek lockPlaceholders ile kilitlenir", () => {
  const kilitli = items.filter((it) => T.lockPlaceholders(it.text).locks.length > 0);
  assert.ok(kilitli.length >= 8, "yeterli yer tutuculu örnek yok");
});

test("CLI: model verilmeden çalıştırılırsa yardım basar ve hata koduyla çıkar", () => {
  const { spawnSync } = require("node:child_process");
  const r = spawnSync(process.execPath, [path.join(__dirname, "..", "tools", "model-karsilastir.js")],
    { encoding: "utf-8", env: { PATH: process.env.PATH } });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /Kullanım/);
});

test("CLI: AIDE_API_KEY yoksa anahtarı komut satırından istemez, açık hata verir", () => {
  const { spawnSync } = require("node:child_process");
  const r = spawnSync(process.execPath, [path.join(__dirname, "..", "tools", "model-karsilastir.js"),
    "--models", "a", "--proxy", "https://x.example"], { encoding: "utf-8", env: { PATH: process.env.PATH } });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /AIDE_API_KEY/);
});
