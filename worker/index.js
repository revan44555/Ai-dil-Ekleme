/* Cloudflare Workers AI için CORS proxy'si.
   Tarayıcı doğrudan api.cloudflare.com'a istek atamadığı için (CORS) çağrı bu Worker'dan geçer.
   Cloudflare API token'ı Worker'ın gizli değişkeninde kalır; tarayıcıya gitmez.

   Gerekli ayarlar (Worker → Settings → Variables and Secrets):
     CF_API_TOKEN     (Secret)  Account → Workers AI → Read izinli API token
     CF_ACCOUNT_ID    (Text)    Cloudflare Hesap ID (32 karakter)
     PROXY_KEY        (Secret)  Siteye gireceğiniz rastgele uzun şifre (sizin seçtiğiniz)
     ALLOWED_ORIGINS  (Text)    Virgülle ayrılmış site adresleri, örn. https://revan44555.github.io
     ALLOWED_MODELS   (Text)    İsteğe bağlı; virgülle model listesi (varsayılan: Gemma, Llama 4 Scout ve GLM 4.7 Flash)
*/
const DEFAULT_MODELS = [
  "@cf/google/gemma-4-26b-a4b-it",
  "@cf/meta/llama-4-scout-17b-16e-instruct",
  "@cf/zai-org/glm-4.7-flash"
];

function list(value) {
  return String(value || "").split(",").map((s) => s.trim()).filter(Boolean);
}

function corsHeaders(origin, allowed) {
  const allow = allowed.includes(origin) ? origin : allowed[0] || "null";
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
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
    if (!env.PROXY_KEY || given !== env.PROXY_KEY) {
      return new Response("Geçersiz proxy şifresi.", { status: 401, headers });
    }
    if (!env.CF_API_TOKEN || !env.CF_ACCOUNT_ID) {
      return new Response("Worker ayarları eksik (CF_API_TOKEN / CF_ACCOUNT_ID).", { status: 500, headers });
    }

    const body = await request.text();
    let model = "";
    try { model = String(JSON.parse(body).model || ""); } catch (e) { return new Response("Geçersiz JSON.", { status: 400, headers }); }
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
