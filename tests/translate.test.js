/* translate.js model listesi için birim testler: node --test tests/translate.test.js */
const test = require("node:test");
const assert = require("node:assert");
const T = require("../js/translate.js");

test("nvidia öneri listesi ve modelsUrl tanımlı", () => {
  assert.ok(T.PROVIDERS.nvidia.modelsUrl.endsWith("/v1/models"));
  assert.ok(T.PROVIDERS.nvidia.suggestedModels.includes("moonshotai/kimi-k3.1-pro"));
  assert.ok(T.PROVIDERS.mistral.modelsUrl.endsWith("/v1/models"));
  assert.ok(T.PROVIDERS.openai.modelsUrl.endsWith("/v1/models"));
});

test("openrouter sağlayıcısı ücretsiz modellerle tanımlı", () => {
  const p = T.PROVIDERS.openrouter;
  assert.equal(p.url, "https://openrouter.ai/api/v1/chat/completions");
  assert.ok(p.modelsUrl.endsWith("/v1/models"));
  assert.ok(p.defaultModel.endsWith(":free"));
  assert.ok(p.suggestedModels.every((m) => m.includes(":free")));
  const h = p.buildHeaders("anahtar");
  assert.equal(h.Authorization, "Bearer anahtar");
  assert.ok(h["HTTP-Referer"].startsWith("https://revan44555.github.io"));
  assert.ok(h["X-Title"]);
});

test("google (AI Studio) sağlayıcısı OpenAI-uyumlu uçla tanımlı", () => {
  const p = T.PROVIDERS.google;
  assert.equal(p.url, "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
  assert.ok(p.modelsUrl.endsWith("/v1beta/models"));
  assert.equal(p.defaultModel, "gemma-4-31b-it");
  assert.ok(p.suggestedModels.includes("gemma-4-31b-it"));
  assert.equal(p.buildHeaders("gsk").Authorization, "Bearer gsk");
});

test("listModels Google biçimini (models/name) id'ye çevirir ve üretici olmayanları eler", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ models: [
      { name: "models/gemma-4-31b-it", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-3.8-flash", supportedGenerationMethods: ["generateContent", "countTokens"] },
      { name: "models/text-embedding-004", supportedGenerationMethods: ["embedContent"] },
      { name: "models/imagen-4", supportedGenerationMethods: ["predictLongRunning"] }
    ] })
  });
  try {
    const ids = await T.listModels({ provider: "google", apiKey: "gsk" });
    assert.deepEqual(ids, ["gemini-3.8-flash", "gemma-4-31b-it"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("listModels yanıtı sıralı kimlik listesine dönüşür", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    assert.equal(url, "https://integrate.api.nvidia.com/v1/models");
    assert.equal(opts.headers.Authorization, "Bearer test-key");
    return {
      ok: true,
      status: 200,
      json: async () => ({ data: [{ id: "minimaxai/minimax-m3.1-flash" }, { id: "moonshotai/kimi-k3.1-pro" }] })
    };
  };
  try {
    const ids = await T.listModels({ provider: "nvidia", apiKey: "test-key" });
    assert.deepEqual(ids, ["minimaxai/minimax-m3.1-flash", "moonshotai/kimi-k3.1-pro"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("listModels anahtar hatasında Türkçe uyarı verir", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 401, json: async () => ({}) });
  try {
    await assert.rejects(
      () => T.listModels({ provider: "nvidia", apiKey: "kötü" }),
      /anahtar/i
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("listModels Google'a x-goog-api-key başlığıyla gider", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/models");
    assert.equal(opts.headers["x-goog-api-key"], "AIza-test");
    assert.equal(opts.headers.Authorization, undefined);
    return {
      ok: true,
      status: 200,
      json: async () => ({ models: [{ name: "models/gemma-4-31b-it", supportedGenerationMethods: ["generateContent"] }] })
    };
  };
  try {
    const ids = await T.listModels({ provider: "google", apiKey: "AIza-test" });
    assert.deepEqual(ids, ["gemma-4-31b-it"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("listModels Google sohbet başlıkları Bearer kalır", () => {
  const p = T.PROVIDERS.google;
  assert.equal(p.buildHeaders("AIza-test").Authorization, "Bearer AIza-test");
  assert.equal(p.buildModelsHeaders("AIza-test")["x-goog-api-key"], "AIza-test");
});

test("listModels Google 400 API_KEY_INVALID'de Türkçe uyarı verir", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 400, json: async () => ({ error: { code: 400, message: "API key not valid. Please pass a valid API key.", status: "API_KEY_INVALID" } }) });
  try {
    await assert.rejects(
      () => T.listModels({ provider: "google", apiKey: "bozuk" }),
      /anahtar/i
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("system prompt sözlük ve uzunluk kuralını taşır", () => {
  const p = T.buildSystemPrompt("Mana = Mana", "epik fantazi", 40);
  assert.ok(p.includes("Mana = Mana"));
  assert.ok(p.includes("40"));
  assert.ok(p.includes("@@L0@@"));
});

test("resolveAnalysisModel Riva için erişilebilir sohbet modelini seçer", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    assert.equal(url, "https://integrate.api.nvidia.com/v1/models");
    assert.equal(opts.headers.Authorization, "Bearer test-key");
    return {
      ok: true,
      status: 200,
      json: async () => ({ data: [
        { id: "nvidia/riva-translate-4b-instruct-v2" },
        { id: "moonshotai/kimi-k3.1-pro" }
      ] })
    };
  };
  try {
    const model = await T.resolveAnalysisModel({
      provider: "nvidia",
      model: "nvidia/riva-translate-4b-instruct-v2",
      apiKey: "test-key"
    });
    assert.equal(model, "moonshotai/kimi-k3.1-pro");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("classifyGameTextBatch AI metnini yeniden yazmadan adayları seçer", async () => {
  const originalFetch = globalThis.fetch;
  let sentBody;
  globalThis.fetch = async (url, opts) => {
    assert.equal(url, "https://api.mistral.ai/v1/chat/completions");
    sentBody = JSON.parse(opts.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          message: {
            content: JSON.stringify([
              { i: 0, keep: true, category: "dialogue", confidence: 0.97, reason: "Oyuncuya hitap ediyor" },
              { i: 1, keep: false, category: "noise", confidence: 0.99, reason: "Teknik ad" }
            ])
          }
        }]
      })
    };
  };
  try {
    const input = [
      { text: "Welcome, hero!", resourcePath: "assets/dialogue.json", objectType: "TextAsset" },
      { text: "UnityEngine.Transform", resourcePath: "Managed/Assembly-CSharp.dll", objectType: "BinaryString" }
    ];
    const result = await T.classifyGameTextBatch(input, {
      provider: "mistral",
      model: "mistral-small-latest",
      apiKey: "test-key"
    });
    assert.equal(result[0].keep, true);
    assert.equal(result[0].category, "dialogue");
    assert.equal(result[0].confidence, 0.97);
    assert.equal(result[1].keep, false);
    assert.equal(JSON.parse(sentBody.messages[1].content).candidates[0].text, "Welcome, hero!");
    assert.equal(input[0].text, "Welcome, hero!"); // kaynak içeriği değişmez
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("eksik AI sınıflandırma sonucu güvenli biçimde reddedilir", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{ message: { content: '[{"i":0,"keep":true,"category":"ui","confidence":0.9}]' } }]
    })
  });
  try {
    const result = await T.classifyGameTextBatch([
      { text: "Start" },
      { text: "missing decision" }
    ], { provider: "mistral", model: "mistral-small-latest", apiKey: "test-key" });
    assert.equal(result[0].keep, true);
    assert.equal(result[1].keep, false);
    assert.equal(result[1].confidence, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("429 hız limiti RateLimitError olarak Retry-After ile tek istekte fırlatır (retry yakmaz)", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return {
      ok: false,
      status: 429,
      headers: { get: (k) => (String(k).toLowerCase() === "retry-after" ? "37" : null) },
      text: async () => "rate limited",
      json: async () => ({})
    };
  };
  try {
    await assert.rejects(
      () => T.translateBatch([{ i: 0, text: "Start" }], { provider: "mistral", apiKey: "test-key" }),
      (err) => {
        assert.equal(err.name, "RateLimitError");
        assert.equal(err.retryAfterSec, 37);
        assert.match(err.message, /hız limiti|429/i);
        return true;
      }
    );
    assert.equal(calls, 1); // RateLimitError'da iç retry döngüsü istek atmaz
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("429 Retry-After başlığı yoksa retryAfterSec null kalır", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: false,
    status: 429,
    headers: { get: () => null },
    text: async () => "",
    json: async () => ({})
  });
  try {
    await assert.rejects(
      () => T.translateBatch([{ i: 0, text: "Start" }], { provider: "mistral", apiKey: "test-key" }),
      (err) => err.name === "RateLimitError" && err.retryAfterSec === null
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("findDuplicateTargets farklı kaynaklarda aynı çeviriyi işaretler", () => {
  const entries = [
    { source: "Start", target: "Başlat" },
    { source: "Begin", target: "Başlat" },
    { source: "Quit", target: "Çık" },
    { source: "Save", target: "  " },
    { source: "Kaydet", target: "Kaydet" }
  ];
  const dups = T.findDuplicateTargets(entries);
  assert.equal(dups.size, 2);
  assert.equal(dups.get(0), dups.get(1));
  assert.match(dups.get(0), /2 farklı kaynak/);
  assert.equal(dups.has(2), false);
});

test("findDuplicateTargets aynı kaynak → aynı çeviri normaldir, boşları yok sayar", () => {
  const entries = [
    { source: "OK", target: "Tamam" },
    { source: "OK", target: "Tamam" },
    { source: "", target: "" },
    { source: "X", target: null }
  ];
  const dups = T.findDuplicateTargets(entries);
  assert.equal(dups.size, 0);
  assert.equal(T.findDuplicateTargets(null).size, 0);
});

/* ---- Cloudflare Workers AI ---- */
const CF_ID = "0123456789abcdef0123456789abcdef";

test("cloudflare sağlayıcısı hesap ID'li OpenAI-uyumlu adresle üretilir", () => {
  assert.equal(T.cloudflareUrl(CF_ID),
    "https://api.cloudflare.com/client/v4/accounts/" + CF_ID + "/ai/v1/chat/completions");
  assert.equal(T.PROVIDERS.cloudflare.defaultModel, "@cf/google/gemma-4-26b-a4b-it");
  assert.equal(T.PROVIDERS.cloudflare.buildHeaders("tok").Authorization, "Bearer tok");
});

test("cloudflare hesap ID'si 32 onaltılık karakter değilse hata verir", () => {
  assert.throws(() => T.cloudflareUrl(""), /Hesap ID/);
  assert.throws(() => T.cloudflareUrl("kisa"), /Hesap ID/);
  assert.throws(() => T.cloudflareUrl(CF_ID + "0"), /Hesap ID/);
});

test("cloudflare model listesi çekmeye çalışmaz", async () => {
  await assert.rejects(T.listModels({ provider: "cloudflare", apiKey: "tok" }), /model listesi/);
});

test("translateBatch cloudflare adresine doğru başlık ve gövdeyle istek atar", async () => {
  const originalFetch = globalThis.fetch;
  let seen = null;
  globalThis.fetch = async (url, opts) => {
    seen = { url, opts };
    return {
      ok: true, status: 200,
      json: async () => ({ choices: [{ message: { content: "[{\"i\":0,\"t\":\"Merhaba\"}]" } }] })
    };
  };
  try {
    const out = await T.translateBatch([{ i: 0, text: "Hello" }], {
      provider: "cloudflare", accountId: CF_ID, apiKey: "tok", glossary: "", tone: "", maxLen: 0
    });
    assert.equal(out[0].translated, "Merhaba");
    assert.equal(seen.url, T.cloudflareUrl(CF_ID));
    assert.equal(seen.opts.headers.Authorization, "Bearer tok");
    assert.equal(JSON.parse(seen.opts.body).model, "@cf/google/gemma-4-26b-a4b-it");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("cloudflare günlük kota (3036) dakikalık yeniden denemeye girmez, açık mesaj verir", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return {
      ok: false, status: 429,
      headers: { get: () => null },
      text: async () => JSON.stringify({ success: false, errors: [{ code: 3036, message: "You have used up your daily free allocation of 10,000 neurons" }] })
    };
  };
  try {
    await assert.rejects(
      T.translateBatch([{ i: 0, text: "Hello" }], { provider: "cloudflare", accountId: CF_ID, apiKey: "tok", retries: 3 }),
      (err) => err.name === "QuotaExhaustedError" && /günlük ücretsiz kota/.test(err.message)
    );
    assert.equal(calls, 1, "günlük kota hatası tekrar denenmemeli");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("cloudflare proxy adresi verilirse istek proxy'ye, Hesap ID olmadan gider", async () => {
  const originalFetch = globalThis.fetch;
  let seen = null;
  globalThis.fetch = async (url, opts) => {
    seen = { url, opts };
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "[{\"i\":0,\"t\":\"Merhaba\"}]" } }] }) };
  };
  try {
    const out = await T.translateBatch([{ i: 0, text: "Hello" }], {
      provider: "cloudflare", baseUrl: "https://proxy.example.workers.dev", accountId: "", apiKey: "site-sifresi", glossary: "", tone: "", maxLen: 0
    });
    assert.equal(out[0].translated, "Merhaba");
    assert.equal(seen.url, "https://proxy.example.workers.dev");
    assert.equal(seen.opts.headers.Authorization, "Bearer site-sifresi");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

/* ---- Düşünen modellerin <think> çıktısı (ör. GLM 4.7 Flash) ---- */
test("stripReasoning: <think> bloğunu atar, yanıtı korur", () => {
  assert.equal(T.stripReasoning("<think>önce düşünelim</think>[{\"i\":0}]"), "[{\"i\":0}]");
  assert.equal(T.stripReasoning("<THINK>x</THINK>\n  merhaba "), "merhaba");
  assert.equal(T.stripReasoning("<thinking>a</thinking><think>b</think>tamam"), "tamam");
});

test("stripReasoning: açılışsız </think> varsa son </think>'ten sonrası yanıttır", () => {
  assert.equal(T.stripReasoning("uzun düşünce [1]\n</think>\n[{\"i\":0}]"), "[{\"i\":0}]");
});

test("stripReasoning: kapanmamış <think> (kesik yanıt) tamamen atılır", () => {
  assert.equal(T.stripReasoning("<think>yarım kaldı [1, 2"), "");
  assert.equal(T.stripReasoning("[{\"i\":0}] <think>artık"), "[{\"i\":0}]");
});

test("stripReasoning: boş/null girdide ve etiketsiz metinde çökmez", () => {
  assert.equal(T.stripReasoning(null), "");
  assert.equal(T.stripReasoning(undefined), "");
  assert.equal(T.stripReasoning("düz metin"), "düz metin");
});

test("extractJsonArray: düşünme bloğundaki köşeli parantez JSON'u bozmaz", () => {
  const raw = "<think>Kontrol listesi: [x] yer tutucular [x] ton</think>\n```json\n[{\"i\":0,\"t\":\"Başlat\"}]\n```";
  assert.deepEqual(T.extractJsonArray(raw), [{ i: 0, t: "Başlat" }]);
});

test("extractJsonArray: yalnızca düşünce varsa anlaşılır hata verir", () => {
  assert.throws(() => T.extractJsonArray("<think>[1]"), /JSON dizisi bulunamadı/);
});


test("Riva modeli düz metin + 'en-tr' sistem mesajıyla çağrılır (JSON görev prompt'u gitmez)", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push(body);
    const text = body.messages[1].content;
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: text.replace("Hello", "Merhaba") } }] }) };
  };
  try {
    const out = await T.translateBatch(
      [{ i: 0, text: "Hello {player}" }, { i: 1, text: "Hello %s" }],
      { provider: "nvidia", model: "nvidia/riva-translate-4b-instruct-v2", apiKey: "k", tone: "x", glossary: "a=b" }
    );
    assert.equal(calls.length, 2, "her satır ayrı istek olmalı");
    for (const c of calls) {
      assert.equal(c.messages[0].content, "en-tr");
      assert.ok(!/translate_to_turkish/.test(c.messages[1].content), "JSON görev prompt'u gönderilmemeli");
    }
    assert.equal(out[0].translated, "Merhaba {player}");
    assert.equal(out[1].translated, "Merhaba %s");
    assert.deepEqual(out[0].warnings, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Riva dışı modeller JSON görev prompt'unu kullanmaya devam eder", async () => {
  const originalFetch = globalThis.fetch;
  let sent = null;
  globalThis.fetch = async (url, opts) => {
    sent = JSON.parse(opts.body);
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '[{"i":0,"t":"Selam"}]' } }] }) };
  };
  try {
    const out = await T.translateBatch([{ i: 0, text: "Hi" }], { provider: "mistral", model: "mistral-small-latest", apiKey: "k" });
    assert.match(sent.messages[1].content, /translate_to_turkish/);
    assert.equal(out[0].translated, "Selam");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("extractJsonArray JSON sonrası köşeli parantezli notu ve dize içi ']' karakterini aşar", () => {
  const arr = T.extractJsonArray('```json\n[{"i":0,"t":"a ] b"}]\n```\nNot: [serbest] yapıldı');
  assert.deepEqual(arr, [{ i: 0, t: "a ] b" }]);
});

test("özel API adresi https ister; yalnızca localhost http'ye izin verilir", () => {
  assert.equal(T.assertSecureEndpoint("https://api.example.com/v1/chat/completions"), "https://api.example.com/v1/chat/completions");
  assert.equal(T.assertSecureEndpoint("http://localhost:8080/v1"), "http://localhost:8080/v1");
  assert.equal(T.assertSecureEndpoint("http://127.0.0.1:1234/v1"), "http://127.0.0.1:1234/v1");
  assert.throws(() => T.assertSecureEndpoint("http://evil.example.com/v1"), /https/);
  assert.throws(() => T.assertSecureEndpoint("ftp://example.com"), /https/);
  assert.throws(() => T.assertSecureEndpoint(""), /https/);
});

test("sağlayıcı hata metni anahtar benzeri dizgileri maskeler ve kısaltır", () => {
  const out = T.sanitizeDetail("Invalid key nvapi-AbCdEfGhIjKlMnOpQrStUvWx123 for model");
  assert.ok(!out.includes("nvapi-AbCd"), out);
  assert.ok(out.includes("[gizli]"), out);
  assert.ok(T.sanitizeDetail("x".repeat(900)).length <= 200);
  assert.equal(T.sanitizeDetail("daily free allocation 3036"), "daily free allocation 3036");
});
