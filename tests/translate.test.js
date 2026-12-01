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

test("system prompt sözlük ve uzunluk kuralını taşır", () => {
  const p = T.buildSystemPrompt("Mana = Mana", "epik fantazi", 40);
  assert.ok(p.includes("Mana = Mana"));
  assert.ok(p.includes("40"));
  assert.ok(p.includes("@@L0@@"));
});
