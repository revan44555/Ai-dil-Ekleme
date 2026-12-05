/* Cloudflare CORS proxy'si: node --test tests/worker.test.js */
const test = require("node:test");
const assert = require("node:assert");

const ENV = {
  CF_API_TOKEN: "cf-secret-token",
  CF_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
  PROXY_KEY: "site-sifresi-123",
  ALLOWED_ORIGINS: "https://revan44555.github.io"
};
const GOOD_ORIGIN = "https://revan44555.github.io";
const BODY = JSON.stringify({ model: "@cf/google/gemma-4-26b-a4b-it", messages: [{ role: "user", content: "Merhaba" }] });

async function handler() {
  const mod = await import("../worker/index.js");
  return mod.default.fetch;
}

function req(method, headers, body) {
  return new Request("https://proxy.example.workers.dev/", { method, headers, body });
}

test("OPTIONS ön kontrolü izinli origin'e CORS başlığı döndürür", async () => {
  const fetch = await handler();
  const res = await fetch(req("OPTIONS", { Origin: GOOD_ORIGIN }), ENV);
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), GOOD_ORIGIN);
  assert.match(res.headers.get("Access-Control-Allow-Headers"), /Authorization/);
});

test("izinsiz origin 403 alır", async () => {
  const fetch = await handler();
  const res = await fetch(req("POST", { Origin: "https://kotu.example", Authorization: "Bearer site-sifresi-123" }, BODY), ENV);
  assert.equal(res.status, 403);
});

test("yanlış proxy şifresi 401 alır ve Cloudflare'e istek gitmez", async () => {
  const fetch = await handler();
  const original = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => { called = true; return new Response("{}"); };
  try {
    const res = await fetch(req("POST", { Origin: GOOD_ORIGIN, Authorization: "Bearer yanlis" }, BODY), ENV);
    assert.equal(res.status, 401);
    assert.equal(called, false);
  } finally { globalThis.fetch = original; }
});

test("izinli model: Cloudflare'e token ile iletilir, yanıt CORS başlığıyla döner", async () => {
  const fetch = await handler();
  const original = globalThis.fetch;
  let seen = null;
  globalThis.fetch = async (url, opts) => {
    seen = { url, opts };
    return new Response("{\"choices\":[{\"message\":{\"content\":\"[]\"}}]}", { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const res = await fetch(req("POST", { Origin: GOOD_ORIGIN, Authorization: "Bearer site-sifresi-123", "Content-Type": "application/json" }, BODY), ENV);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), GOOD_ORIGIN);
    assert.equal(seen.url, "https://api.cloudflare.com/client/v4/accounts/" + ENV.CF_ACCOUNT_ID + "/ai/v1/chat/completions");
    assert.equal(seen.opts.headers.Authorization, "Bearer cf-secret-token");
    const data = await res.json();
    assert.ok(data.choices);
  } finally { globalThis.fetch = original; }
});

test("listede olmayan model reddedilir (kota koruması)", async () => {
  const fetch = await handler();
  const res = await fetch(req("POST", { Origin: GOOD_ORIGIN, Authorization: "Bearer site-sifresi-123" },
    JSON.stringify({ model: "@cf/baska/pahali-model", messages: [] })), ENV);
  assert.equal(res.status, 403);
});

test("Cloudflare kota hatası (3036) olduğu gibi siteye iletilir", async () => {
  const fetch = await handler();
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response("{\"errors\":[{\"code\":3036,\"message\":\"You have used up your daily free allocation of 10,000 neurons\"}]}", { status: 429, headers: { "Content-Type": "application/json" } });
  try {
    const res = await fetch(req("POST", { Origin: GOOD_ORIGIN, Authorization: "Bearer site-sifresi-123" }, BODY), ENV);
    assert.equal(res.status, 429);
    assert.match(await res.text(), /3036/);
  } finally { globalThis.fetch = original; }
});

test("ayarlar eksikse açık hata verir", async () => {
  const fetch = await handler();
  const res = await fetch(req("POST", { Origin: GOOD_ORIGIN, Authorization: "Bearer site-sifresi-123" }, BODY), { ALLOWED_ORIGINS: GOOD_ORIGIN, PROXY_KEY: "site-sifresi-123" });
  assert.equal(res.status, 500);
});

/* ---- Model izin listesi: varsayılan liste ↔ ALLOWED_MODELS (Cloudflare panelindeki değişken) ---- */
const GLM = "@cf/zai-org/glm-4.7-flash";
const glmBody = JSON.stringify({ model: GLM, messages: [{ role: "user", content: "Merhaba" }] });
const AUTH = { Origin: GOOD_ORIGIN, Authorization: "Bearer site-sifresi-123", "Content-Type": "application/json" };

async function withUpstream(run) {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response("{\"choices\":[]}", { status: 200, headers: { "Content-Type": "application/json" } }); };
  try { return await run(() => calls); } finally { globalThis.fetch = original; }
}

test("GLM 4.7 Flash varsayılan listede: ALLOWED_MODELS yoksa iletilir", async () => {
  const fetch = await handler();
  await withUpstream(async (calls) => {
    const res = await fetch(req("POST", AUTH, glmBody), ENV);
    assert.equal(res.status, 200);
    assert.equal(calls(), 1);
  });
});

test("ALLOWED_MODELS tanımlıysa varsayılan listeyi EZER: GLM yazılmadıysa 403 ve çözümü söyleyen mesaj", async () => {
  const fetch = await handler();
  await withUpstream(async (calls) => {
    const env = { ...ENV, ALLOWED_MODELS: "@cf/google/gemma-4-26b-a4b-it" };
    const res = await fetch(req("POST", AUTH, glmBody), env);
    assert.equal(res.status, 403);
    assert.equal(calls(), 0, "reddedilen istek Cloudflare'e gitmemeli (kota koruması)");
    const msg = await res.text();
    assert.ok(msg.includes(GLM), "reddedilen model adı mesajda olmalı");
    assert.ok(msg.includes("ALLOWED_MODELS"), "mesaj ALLOWED_MODELS'a işaret etmeli");
    assert.ok(msg.includes("@cf/google/gemma-4-26b-a4b-it"), "izinli modeller listelenmeli");
  });
});

test("ALLOWED_MODELS'a GLM eklenince iletilir (boşluklu virgüllü liste de çalışır)", async () => {
  const fetch = await handler();
  await withUpstream(async (calls) => {
    const env = { ...ENV, ALLOWED_MODELS: "@cf/google/gemma-4-26b-a4b-it , " + GLM };
    const res = await fetch(req("POST", AUTH, glmBody), env);
    assert.equal(res.status, 200);
    assert.equal(calls(), 1);
  });
});

const NV_ENV = Object.assign({}, ENV, { NVIDIA_API_KEY: "nvapi-gizli" });
const NV_BODY = JSON.stringify({ model: "nvidia/riva-translate-4b-instruct-v2", messages: [{ role: "user", content: "Merhaba" }] });

test("NVIDIA yolu: sabit NVIDIA adresine, Worker'daki anahtarla iletilir", async () => {
  const fetch = await handler();
  const original = globalThis.fetch;
  let seen = null;
  globalThis.fetch = async (url, opts) => { seen = { url, opts }; return new Response("{\"choices\":[]}", { status: 200, headers: { "Content-Type": "application/json" } }); };
  try {
    const res = await fetch(req("POST", { Origin: GOOD_ORIGIN, Authorization: "Bearer site-sifresi-123", "X-Upstream": "nvidia", "Content-Type": "application/json" }, NV_BODY), NV_ENV);
    assert.equal(res.status, 200);
    assert.equal(seen.url, "https://integrate.api.nvidia.com/v1/chat/completions");
    assert.equal(seen.opts.headers.Authorization, "Bearer nvapi-gizli");
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), GOOD_ORIGIN);
  } finally { globalThis.fetch = original; }
});

test("NVIDIA yolu: izinli listede olmayan model reddedilir, upstream çağrılmaz", async () => {
  const fetch = await handler();
  const original = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => { called = true; return new Response("{}"); };
  try {
    const res = await fetch(req("POST", { Origin: GOOD_ORIGIN, Authorization: "Bearer site-sifresi-123", "X-Upstream": "nvidia" },
      JSON.stringify({ model: "nvidia/baska-model", messages: [] })), NV_ENV);
    assert.equal(res.status, 403);
    assert.equal(called, false);
  } finally { globalThis.fetch = original; }
});

test("NVIDIA yolu: NVIDIA_API_KEY yoksa 500 döner, anahtar istenmez", async () => {
  const fetch = await handler();
  const res = await fetch(req("POST", { Origin: GOOD_ORIGIN, Authorization: "Bearer site-sifresi-123", "X-Upstream": "nvidia" }, NV_BODY), ENV);
  assert.equal(res.status, 500);
});

test("NVIDIA yolu: NVIDIA_MODELS tanımlıysa varsayılan liste yerine o kullanılır", async () => {
  const fetch = await handler();
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
  try {
    const env = Object.assign({}, NV_ENV, { NVIDIA_MODELS: "nvidia/ozel-model" });
    const ok = await fetch(req("POST", { Origin: GOOD_ORIGIN, Authorization: "Bearer site-sifresi-123", "X-Upstream": "nvidia" },
      JSON.stringify({ model: "nvidia/ozel-model", messages: [] })), env);
    assert.equal(ok.status, 200);
    const no = await fetch(req("POST", { Origin: GOOD_ORIGIN, Authorization: "Bearer site-sifresi-123", "X-Upstream": "nvidia" }, NV_BODY), env);
    assert.equal(no.status, 403);
  } finally { globalThis.fetch = original; }
});

test("CORS izin başlıkları X-Upstream'i kabul eder (tarayıcı ön kontrolü)", async () => {
  const fetch = await handler();
  const res = await fetch(req("OPTIONS", { Origin: GOOD_ORIGIN }), ENV);
  assert.match(res.headers.get("Access-Control-Allow-Headers"), /X-Upstream/);
});


test("iletilen gövde temizlenir: max_tokens üst sınırı uygulanır, stream/tools atılır", async () => {
  const fetch = await handler();
  const original = globalThis.fetch;
  let sent = null;
  globalThis.fetch = async (url, opts) => { sent = JSON.parse(opts.body); return new Response("{}", { status: 200 }); };
  try {
    const body = JSON.stringify({
      model: "@cf/google/gemma-4-26b-a4b-it", messages: [{ role: "user", content: "x" }],
      max_tokens: 999999, stream: true, tools: [{ type: "function" }], n: 50, temperature: 0.3
    });
    const res = await fetch(req("POST", { Origin: GOOD_ORIGIN, Authorization: "Bearer site-sifresi-123" }, body), ENV);
    assert.equal(res.status, 200);
    assert.equal(sent.max_tokens, 4096);
    assert.equal(sent.temperature, 0.3);
    assert.equal("stream" in sent, false);
    assert.equal("tools" in sent, false);
    assert.equal("n" in sent, false);
  } finally { globalThis.fetch = original; }
});

test("messages dizisi olmayan veya aşırı büyük gövde reddedilir", async () => {
  const fetch = await handler();
  const bad = await fetch(req("POST", { Origin: GOOD_ORIGIN, Authorization: "Bearer site-sifresi-123" }, JSON.stringify({ model: "x" })), ENV);
  assert.equal(bad.status, 400);
  const big = JSON.stringify({ model: "@cf/google/gemma-4-26b-a4b-it", messages: [{ role: "user", content: "a".repeat(300 * 1024) }] });
  const res = await fetch(req("POST", { Origin: GOOD_ORIGIN, Authorization: "Bearer site-sifresi-123" }, big), ENV);
  assert.equal(res.status, 413);
});
