/* Cloudflare Workers AI ve NVIDIA NIM için CORS proxy'si.
   Tarayıcı doğrudan bu sağlayıcıların adreslerine istek atamadığı için (CORS) çağrı bu Worker'dan geçer.
   API anahtarları Worker'ın gizli değişkenlerinde kalır; tarayıcıya gitmez.

   Gerekli ayarlar (Worker → Settings → Variables and Secrets):
     CF_API_TOKEN     (Secret)  Account → Workers AI → Read izinli API token
     CF_ACCOUNT_ID    (Text)    Cloudflare Hesap ID (32 karakter)
     PROXY_KEY        (Secret)  Siteye gireceğiniz rastgele uzun şifre (sizin seçtiğiniz)
     ALLOWED_ORIGINS  (Text)    Virgülle ayrılmış site adresleri, örn. https://revan44555.github.io
     ALLOWED_MODELS   (Text)    İsteğe bağlı; virgülle model listesi (varsayılan: Gemma, Llama 4 Scout ve GLM 4.7 Flash)
     NVIDIA_API_KEY   (Secret)  İsteğe bağlı; NVIDIA NIM anahtarı (yalnızca "X-Upstream: nvidia" istekleri için)
     NVIDIA_MODELS    (Text)    İsteğe bağlı; NVIDIA için izinli modeller (varsayılan: Riva çeviri ve Nemotron Lightning)

   Worker genel bir proxy değildir: her yol yalnızca sabit bir sağlayıcı adresine istek gönderir.
*/
const DEFAULT_MODELS = [
  "@cf/google/gemma-4-26b-a4b-it",
  "@cf/meta/llama-4-scout-17b-16e-instruct",
  "@cf/zai-org/glm-4.7-flash"
];

const NVIDIA_URL = "https://integrate.api.nvidia.com/v1/chat/completions";
const NVIDIA_DEFAULT_MODELS = [
  "nvidia/riva-translate-4b-instruct-v2",
  "nvidia/nemotron-3.5-lightning-30b-a3b"
];

function list(value) {
  return String(value || "").split(",").map((s) => s.trim()).filter(Boolean);
}

/* Sabit zamanlı dize karşılaştırması: PROXY_KEY tahmini yanıt süresinden sızmasın. */
function safeEqual(a, b) {
  const x = String(a || ""), y = String(b || "");
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x.charCodeAt(i) || 0) ^ (y.charCodeAt(i) || 0);
  return diff === 0;
}

const MAX_BODY_BYTES = 256 * 1024; // tek istek gövdesi üst sınırı
const MAX_TOKENS_CAP = 4096;       // istemci max_tokens isteyebilir ama bu sınırı aşamaz

/* Yalnızca bilinen alanlar iletilir; stream/tools/n gibi maliyet artıran parametreler atılır. */
function sanitizeBody(parsed) {
  const out = { model: String(parsed.model || ""), messages: parsed.messages };
  if (typeof parsed.temperature === "number") out.temperature = Math.min(Math.max(parsed.temperature, 0), 2);
  if (typeof parsed.top_p === "number") out.top_p = Math.min(Math.max(parsed.top_p, 0), 1);
  const wanted = Number(parsed.max_tokens);
  out.max_tokens = Number.isFinite(wanted) && wanted > 0 ? Math.min(Math.floor(wanted), MAX_TOKENS_CAP) : MAX_TOKENS_CAP;
  return out;
}

function corsHeaders(origin, allowed) {
  const allow = allowed.includes(origin) ? origin : allowed[0] || "null";
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Upstream",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowedOrigins = list(env.ALLOWED_ORIGINS);
    const headers = corsHeaders(origin, allowedOrigins);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "POST") return new Response("Yalnızca POST.", { status: 405, headers });
    if (!allowedOrigins.includes(origin)) return new Response("Bu site adresine izin verilmiyor.", { status: 403, headers });

    const given = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    if (!env.PROXY_KEY || !safeEqual(given, env.PROXY_KEY)) {
      return new Response("Geçersiz proxy şifresi.", { status: 401, headers });
    }

    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) return new Response("İstek gövdesi çok büyük.", { status: 413, headers });
    let parsed;
    try { parsed = JSON.parse(raw); } catch (e) { return new Response("Geçersiz JSON.", { status: 400, headers }); }
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.messages)) {
      return new Response("Geçersiz istek: messages dizisi gerekli.", { status: 400, headers });
    }
    const model = String(parsed.model || "");
    const body = JSON.stringify(sanitizeBody(parsed));

    // NVIDIA yolu: "X-Upstream: nvidia" başlığıyla gelen istekler sabit NVIDIA adresine gider.
    if ((request.headers.get("X-Upstream") || "") === "nvidia") {
      if (!env.NVIDIA_API_KEY) return new Response("Worker ayarı eksik: NVIDIA_API_KEY.", { status: 500, headers });
      const nvModels = list(env.NVIDIA_MODELS).length ? list(env.NVIDIA_MODELS) : NVIDIA_DEFAULT_MODELS;
      if (!nvModels.includes(model)) {
        return new Response(
          "Bu NVIDIA modeli proxy üzerinden kullanılamaz: " + model + ". İzinli modeller: " + nvModels.join(", ") + ".",
          { status: 403, headers }
        );
      }
      const nv = await fetch(NVIDIA_URL, {
        method: "POST",
        headers: { "Authorization": "Bearer " + env.NVIDIA_API_KEY, "Content-Type": "application/json" },
        body
      });
      return new Response(nv.body, {
        status: nv.status,
        headers: Object.assign({ "Content-Type": nv.headers.get("Content-Type") || "application/json" }, headers)
      });
    }

    if (!env.CF_API_TOKEN || !env.CF_ACCOUNT_ID) {
      return new Response("Worker ayarları eksik (CF_API_TOKEN / CF_ACCOUNT_ID).", { status: 500, headers });
    }
    const models = list(env.ALLOWED_MODELS).length ? list(env.ALLOWED_MODELS) : DEFAULT_MODELS;
    if (!models.includes(model)) {
      // Not: ALLOWED_MODELS tanımlıysa varsayılan liste hiç kullanılmaz; yeni model eklerken
      // Cloudflare panelindeki değişkeni de güncelleyip worker'ı yeniden yayınlamak gerekir.
      return new Response(
        "Bu model proxy üzerinden kullanılamaz: " + model + ". İzinli modeller: " + models.join(", ") +
        ". Worker'da ALLOWED_MODELS tanımlıysa varsayılan liste yerine o kullanılır; modeli oraya ekleyip worker'ı yeniden yayınlayın.",
        { status: 403, headers }
      );
    }

    const upstream = await fetch(
      "https://api.cloudflare.com/client/v4/accounts/" + env.CF_ACCOUNT_ID + "/ai/v1/chat/completions",
      {
        method: "POST",
        headers: { "Authorization": "Bearer " + env.CF_API_TOKEN, "Content-Type": "application/json" },
        body
      }
    );
    return new Response(upstream.body, {
      status: upstream.status,
      headers: Object.assign({ "Content-Type": upstream.headers.get("Content-Type") || "application/json" }, headers)
    });
  }
};
