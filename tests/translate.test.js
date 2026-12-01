/* translate.js model listesi için birim testler: node --test tests/translate.test.js */
const test = require("node:test");
const assert = require("node:assert");
const T = require("../js/translate.js");

test("nvidia öneri listesi ve modelsUrl tanımlı", () => {
  assert.ok(T.PROVIDERS.nvidia.modelsUrl.endsWith("/v1/models"));
  assert.ok(T.PROVIDERS.nvidia.suggestedModels.includes("meta/llama-3.3-70b-instruct"));
  assert.ok(T.PROVIDERS.mistral.modelsUrl.endsWith("/v1/models"));
  assert.ok(T.PROVIDERS.openai.modelsUrl.endsWith("/v1/models"));
});

test("listModels yanıtı sıralı kimlik listesine dönüşür", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    assert.equal(url, "https://integrate.api.nvidia.com/v1/models");
    assert.equal(opts.headers.Authorization, "Bearer test-key");
    return {
      ok: true,
      status: 200,
      json: async () => ({ data: [{ id: "qwen/qwen2.5-72b-instruct" }, { id: "meta/llama-3.3-70b-instruct" }] })
    };
  };
  try {
    const ids = await T.listModels({ provider: "nvidia", apiKey: "test-key" });
    assert.deepEqual(ids, ["meta/llama-3.3-70b-instruct", "qwen/qwen2.5-72b-instruct"]);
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

test("system prompt sözlük ve uzunluk kuralını taşır", () => {
  const p = T.buildSystemPrompt("Mana = Mana", "epik fantazi", 40);
  assert.ok(p.includes("Mana = Mana"));
  assert.ok(p.includes("40"));
  assert.ok(p.includes("@@L0@@"));
});
