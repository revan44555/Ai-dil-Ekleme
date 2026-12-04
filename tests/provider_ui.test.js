/* Sağlayıcıya özel alan görünürlüğü ve NVIDIA Worker yolu: node --test tests/provider_ui.test.js */
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const T = require("../js/translate.js");

const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");

test("nvidia-worker sağlayıcısı proxy kullanır ve X-Upstream başlığını gönderir", () => {
  const p = T.PROVIDERS["nvidia-worker"];
  assert.ok(p, "nvidia-worker tanımlı olmalı");
  assert.equal(p.needsProxy, true);
  assert.equal(p.url, null);
  assert.equal(p.modelsUrl, null, "Worker üzerinden model listesi çekilmez");
  const h = p.buildHeaders("sifre");
  assert.equal(h["X-Upstream"], "nvidia");
  assert.equal(h.Authorization, "Bearer sifre");
});

test("Worker varsayılan NVIDIA modelleri, sitedeki önerilen listenin alt kümesidir", () => {
  const worker = read("worker/index.js");
  const m = worker.match(/NVIDIA_DEFAULT_MODELS = \[([\s\S]*?)\];/);
  assert.ok(m, "worker NVIDIA_DEFAULT_MODELS bulunmalı");
  const workerModels = [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
  for (const id of workerModels) assert.ok(T.PROVIDERS["nvidia-worker"].suggestedModels.includes(id), id + " önerilenlerde olmalı");
  assert.ok(workerModels.includes(T.PROVIDERS["nvidia-worker"].defaultModel));
});

test("sağlayıcı seçeneği HTML'de var ve etiket alanları işaretli", () => {
  const html = read("arac/index.html");
  assert.match(html, /<option value="nvidia-worker">/);
  assert.match(html, /id="api-key-label"/);
  assert.match(html, /id="cf-proxy-label"/);
});

test("görünürlük tek yerde (app.js) yönetilir; site.js anahtar/model alanlarına dokunmaz", () => {
  const app = read("js/app.js");
  const site = read("js/site.js");
  assert.match(app, /function applyProviderUI\(/);
  assert.doesNotMatch(app, /function toggleCustomUrl\(/);
  assert.doesNotMatch(site, /group-model|field-apikey|key-note/);
  assert.match(site, /card-robot/);
});

test("nvidia-worker proxy adresi olmadan çağrı yapılamaz (translate.js hata verir)", async () => {
  // callLLM dışa açık değil; sözleşme: needsProxy sağlayıcılarda boş adres kodda reddedilir.
  assert.match(read("js/translate.js"), /p\.needsProxy && !baseUrl/);
});

test("nvidia-worker APK analizinde Riva yerine sohbet modeline geçer (Worker'da izinli olan)", async () => {
  const keep = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("cors"); };
  try {
    const m = await T.resolveAnalysisModel({ provider: "nvidia-worker", model: "nvidia/riva-translate-4b-instruct-v2", baseUrl: "https://w.example", apiKey: "x" });
    assert.equal(m, "nvidia/nemotron-3.5-lightning-30b-a3b");
  } finally { globalThis.fetch = keep; }
});

test("APK analizi engeli yalnızca GitHub robotu (nvidia) için geçerli", () => {
  assert.match(read("js/app.js"), /provider === "nvidia"\) throw new Error\("NVIDIA GitHub robotu/);
});

test("ara kayıt yükleme düğmesi ve dosya girişi sayfada var; app.js bunları bağlar", () => {
  const html = read("arac/index.html");
  assert.match(html, /id="btn-progress-load"/);
  assert.match(html, /<input type="file" id="progress-file" accept="\.csv,text\/csv" hidden>/);
  const app = read("js/app.js");
  assert.match(app, /\$\("#progress-file"\)\.addEventListener\("change"/);
  assert.match(app, /"source"\), ti = hdr\.indexOf\("target"\)/);
});
