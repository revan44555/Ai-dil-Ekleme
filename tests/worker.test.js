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
