/* index.html'i gercek Chromium'da acar; UI akisindaki bulgulari dogrular.
   Kullanim: NODE_PATH=$(npm root -g) node verify_browser.js <repoDizini> */
const path = require("path");
const fs = require("fs");
const http = require("http");
const { chromium } = require("playwright");

const repoDir = process.argv[2];
const MIME = { ".html": "text/html", ".js": "text/javascript", ".jpg": "image/jpeg", ".css": "text/css" };

function serve(root) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const p = path.join(root, decodeURIComponent(req.url.split("?")[0]) === "/" ? "index.html" : decodeURIComponent(req.url.split("?")[0]));
      fs.readFile(p, (err, buf) => {
        if (err) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { "Content-Type": MIME[path.extname(p)] || "application/octet-stream" });
        res.end(buf);
      });
    });
    srv.listen(0, "127.0.0.1", () => resolve(srv));
  });
}

function section(name) { console.log("\n=== " + name); }

// Fetch stub'u: classify ve translate isteklerini kaydeder, hazir yanit dondurur
const FETCH_STUB = `
window.__calls = [];
window.__mode = "ok";
window.fetch = async (url, opts) => {
  const body = opts && opts.body ? JSON.parse(opts.body) : null;
  window.__calls.push({ url: String(url), body });
  if (window.__mode === "401") return { ok: false, status: 401, text: async () => '{"error":"invalid key"}', json: async () => ({}) };
  const payload = JSON.parse(body.messages[1].content);
  let content;
  if (payload.task === "translate_to_turkish") {
    content = JSON.stringify(payload.items.map((it) => ({ i: it.i, t: "TR:" + it.text })));
  } else {
    content = JSON.stringify(payload.candidates.map((c) => ({ i: c.i, keep: true, category: "ui", confidence: 0.9, reason: "ok" })));
  }
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }] }) };
};
`;

async function freshPage(browser, base, init) {
  const ctx = await browser.newContext({ acceptDownloads: true });
  await ctx.addInitScript(() => { try { if (!sessionStorage.getItem("__cleared")) { localStorage.clear(); indexedDB.deleteDatabase("aide-db"); sessionStorage.setItem("__cleared", "1"); } } catch (e) {} });
  await ctx.route(/jsdelivr|unpkg/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("[pageerror]", e.message.slice(0, 300)));
  page.on("console", (m) => { if (m.type() === "error" && !/ERR_FAILED/.test(m.text())) console.log("[console.error]", m.text().slice(0, 300)); });
  await page.addInitScript(FETCH_STUB + (init || ""));
  await page.addInitScript(() => {
    let n = 0;
    document.addEventListener("DOMContentLoaded", () => {
      const iv = setInterval(() => {
        if (window.Utils && window.Utils.download) {
          const orig = window.Utils.download;
          window.__dl = [];
          window.Utils.download = (a, b, c) => { window.__dl.push(a); orig(a, b, c); };
          clearInterval(iv);
        }
        if (++n > 50) clearInterval(iv);
      }, 50);
    });
  });
  await page.goto(base);
  await page.waitForTimeout(1200);
  return page;
}

async function setVal(page, selector, value) {
  await page.$eval(selector, (el, v) => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); }, value);
  await page.waitForTimeout(60);
}

async function loadFile(page, name, content) {
  await page.setInputFiles("#file-input", { name, mimeType: "text/plain", buffer: Buffer.from(content, "utf8") });
  await page.waitForTimeout(300);
}

async function clickDownload(page, selector) {
  const dlP = page.waitForEvent("download", { timeout: 8000 }).catch(() => null);
  await page.$eval(selector, (el) => el.click());
  const dl = await dlP;
  if (!dl) {
    console.log("INDIRME YOK; Utils.download cagrilari:", await page.evaluate(() => JSON.stringify(window.__dl || "izleyici kurulmadi")),
      "| log:", await page.evaluate(() => (document.querySelector("#log-box").textContent || "").slice(-300)));
    return "<<indirme yok>>";
  }
  return fs.readFileSync(await dl.path(), "utf8");
}

(async () => {
  const srv = await serve(repoDir);
  const base = "http://127.0.0.1:" + srv.address().port + "/";
  const browser = await chromium.launch();

  /* A: cift "Ciktiyi indir" */
  section("A: 'Ciktiyi indir' iki kez tiklanirsa");
  let page = await freshPage(browser, base);
  await loadFile(page, "oyun.csv", "key,en\na.start,Start\nb.stop,Stop\n");
  await page.evaluate(() => { document.querySelector('#table-body .target-cell[data-idx="0"]').textContent = "Başlat"; document.querySelector('#table-body .target-cell[data-idx="0"]').dispatchEvent(new Event("input")); });
  await page.waitForTimeout(100);
  const a1 = await clickDownload(page, "#btn-export");
  const a2 = await clickDownload(page, "#btn-export");
  const a3 = await clickDownload(page, "#btn-export");
  console.log("1. indirme:", JSON.stringify(a1));
  console.log("2. indirme:", JSON.stringify(a2));
  console.log("3. indirme:", JSON.stringify(a3));
  await page.context().close();

  /* B: XLIFF satir ici etiket + alt-trans */
  section("B: XLIFF satir ici <x/> etiketi ve alt-trans");
  page = await freshPage(browser, base);
  const xliff = `<?xml version="1.0" encoding="UTF-8"?>
<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">
<file original="strings" source-language="en" target-language="tr" datatype="plaintext">
<body>
<trans-unit id="1" resname="welcome"><source>Hello <x id="1"/> and <ph id="2">%s</ph>!</source></trans-unit>
<trans-unit id="2" resname="hint"><source>Loading</source><alt-trans><target>Yukleniyor</target></alt-trans></trans-unit>
</body></file></xliff>`;
  await loadFile(page, "oyun.xliff", xliff);
  console.log("tablo kaynak hucre 1:", JSON.stringify(await page.evaluate(() => document.querySelectorAll("#table-body tr")[0].children[2].textContent)));
  await page.evaluate(() => { const td = document.querySelector('#table-body .target-cell[data-idx="1"]'); td.textContent = "Yükleniyor"; td.dispatchEvent(new Event("input")); });
  const b1 = await clickDownload(page, "#btn-export");
  console.log(b1.split("\n").slice(2).join("\n"));
  await page.context().close();

  /* C: APK koprusu: kaynak yolu AI'ya ve CSV'ye gidiyor mu */
  section("C: APK koprusunde kaynak yolu (resourcePath)");
  page = await freshPage(browser, base);
  await setVal(page, "#provider", "mistral");
  await setVal(page, "#api-key", "test-key");
  await setVal(page, "#model", "mistral-small-latest");
  const res = await page.evaluate(async () => {
    const cand = [{ key: "apk_000001", source: "Hello hero", target: "", resourcePath: "assets/dialogue.json", objectType: "TextResource", fieldPath: "line[1]", assetName: "", candidateKind: "text-line" }];
    const out = await window.ApkTranslationBridge.analyzeAndTranslateRows(cand, "game.apk", () => {});
    return { out, classifyPayload: window.__calls[0].body.messages[1].content, fileState: document.querySelector("#file-info").textContent };
  });
  console.log("AI'ya giden siniflandirma yuku:", res.classifyPayload);
  const c1 = await clickDownload(page, "#btn-export");
  console.log(" indirilen CSV:", JSON.stringify(c1.slice(0, 160)));
  console.log(" doc.kind / hedef sutun secimi:", await page.evaluate(() => JSON.stringify({ targetCol: document.querySelector("#target-col").value, opts: [...document.querySelectorAll("#target-col option")].map((o) => o.value + ":" + o.textContent) })));
  /* C2: ayni oturumu yeniden yukle */
  await page.waitForTimeout(1000);
  await page.reload();
  await page.waitForTimeout(1500);
  console.log(" yuklemeden sonra:", await page.evaluate(() => JSON.stringify({ fileInfo: (document.querySelector("#file-info") || {}).textContent, targetCol: (document.querySelector("#target-col") || {}).value, rows: document.querySelectorAll("#table-body tr").length, log: (document.querySelector("#log-box").textContent || "").slice(-200) })));
  const c2 = await clickDownload(page, "#btn-export");
  console.log(" yuklemeden sonra indirme:", JSON.stringify(c2.slice(0, 200)));
  await page.context().close();

  /* D: bos kaynakli satirlar API'ye gidiyor mu + tekrar eden kaynaklar */
  section("D: bos kaynak / tekrar eden kaynak satirlari");
  page = await freshPage(browser, base);
  await setVal(page, "#provider", "mistral");
  await setVal(page, "#api-key", "test-key");
  await setVal(page, "#model", "mistral-small-latest");
  await loadFile(page, "bos.csv", "key,en\na,\nb,Start\nc,Start\nd,\n");
  await page.$eval("#btn-translate", (el) => el.click());
  await page.waitForTimeout(800);
  const d = await page.evaluate(() => ({ calls: window.__calls.length, items: window.__calls.map((c) => c.body && c.body.messages[1].content) }));
  console.log("istek sayisi:", d.calls);
  for (const it of d.items) console.log(" gonderilen:", it);
  console.log("tablo:", JSON.stringify(await page.evaluate(() => [...document.querySelectorAll("#table-body tr")].map((tr) => [...tr.children].slice(2).map((td) => td.textContent).join(" | ")))));
  await page.context().close();

  /* E: 401 (gecersiz anahtar) durumunda dongu devam ediyor mu */
  section("E: gecersiz anahtar (401) ile 24 satir, paket 8");
  page = await freshPage(browser, base, 'window.__mode = "401";');
  await setVal(page, "#provider", "mistral");
  await setVal(page, "#api-key", "bozuk-anahtar");
  await setVal(page, "#model", "mistral-small-latest");
  const rows = ["key,en"].concat(Array.from({ length: 24 }, (_, i) => "k" + i + ",Text " + i)).join("\n");
  await loadFile(page, "buyuk.csv", rows);
  const t0 = Date.now();
  await page.$eval("#btn-translate", (el) => el.click());
  await page.waitForFunction(() => !document.querySelector("#btn-translate").disabled, null, { timeout: 60000 });
  const e = await page.evaluate(() => window.__calls.length);
  console.log("401 durumunda API cagrisi:", e, "| gecen sure (ms):", Date.now() - t0);
  await page.context().close();

  /* F: 'en' sutunu ilk sutunda ise */
  section("F: kaynaksutunu otomatik secimi (baslik: en,tr)");
  page = await freshPage(browser, base);
  await loadFile(page, "en-ilk.csv", "en,tr\nStart,\nStop,\n");
  console.log(await page.evaluate(() => JSON.stringify({ sourceCol: document.querySelector("#source-col").value, firstSource: document.querySelectorAll("#table-body tr")[0].children[2].textContent })));
  await page.context().close();

  /* G: QA raporu */
  section("G: QA raporu indirme");
  page = await freshPage(browser, base);
  await loadFile(page, "qa.csv", "key,en\nbtn1,Start\nbtn2,Stop\n");
  console.log("QA raporu dugmesi yuklemeden sonra devre disi mi:", await page.evaluate(() => document.querySelector("#btn-export-report").disabled));
  await setVal(page, "#provider", "manual");
  await page.$eval("#btn-translate", (el) => el.click());
  await page.waitForTimeout(300);
  const g = await clickDownload(page, "#btn-export-report");
  console.log(JSON.stringify(g));
  await page.context().close();

  /* H: yeni dosya yuklenince eski calisma */
  section("H: oturumda tek dosya (yeni dosya eskisinin uzerine yaziyor mu)");
  page = await freshPage(browser, base);
  await loadFile(page, "bir.csv", "key,en\na,Start\n");
  await page.evaluate(() => { const td = document.querySelector('#table-body .target-cell[data-idx="0"]'); td.textContent = "Başlat"; td.dispatchEvent(new Event("input")); });
  await page.waitForTimeout(1200);
  await loadFile(page, "iki.csv", "key,en\nb,Stop\n");
  await page.waitForTimeout(1200);
  await page.reload();
  await page.waitForTimeout(1500);
  console.log(await page.evaluate(() => JSON.stringify({ fileInfo: document.querySelector("#file-info").textContent, fileInfoHidden: document.querySelector("#file-info").classList.contains("hidden"), log: (document.querySelector("#log-box").textContent || "").slice(-220) })));
  await page.context().close();

  await browser.close();
  srv.close();
})().catch((err) => { console.error("SCRIPT HATASI:", err); process.exit(1); });
