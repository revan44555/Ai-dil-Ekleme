#!/usr/bin/env node
/* Çeviri modellerini aynı örnek metinlerle karşılaştırır (Gemma, Llama, GLM …).
   Siteyle aynı kodu kullanır (js/translate.js): yer tutucu kilidi, QA ve JSON ayrıştırma
   birebir aynıdır; yani burada gördüğünüz sonuç sitede de görülür.

   Kullanım (Cloudflare Workers AI, proxy üzerinden):
     AIDE_API_KEY=<proxy şifresi> node tools/model-karsilastir.js \
       --provider cloudflare --proxy https://<worker>.workers.dev \
       --models @cf/google/gemma-4-26b-a4b-it,@cf/zai-org/glm-4.7-flash

   Diğer sağlayıcılar: --provider mistral|openai|nvidia (anahtar AIDE_API_KEY).
   Kendi metinleriniz: --csv dosya.csv (2. sütun İngilizce kaynak; başlık satırı atlanır).
   Çıktı: tablo + --out rapor.json (ham satır sonuçlarıyla). Anahtar rapora yazılmaz.

   Not: Bu betik gerçek API çağrısı yapar ve kota harcar. Ölçüm, çeviri kalitesinin
   TAMAMI değildir: yer tutucu bütünlüğü, boş/aynı çıktı, uzunluk ve süreyi ölçer;
   Türkçenin doğallığı için örnek çıktıları gözle okuyun (--out raporundaki "ornekler"). */
"use strict";

const fs = require("node:fs");
const path = require("node:path");

/* Zor örnekler: değişkenler, biçim kodları, etiketler, satır sonu, çok kısa UI metni,
   uzun metin, çoğul, özel isim, argo/ton. */
const ORNEK_METINLER = [
  "Start Game",
  "Settings",
  "Inventory full!",
  "{player} gave you {count} gold.",
  "You have %d lives left.",
  "Press <b>E</b> to open the door.",
  "Welcome back, %s!",
  "Attack {target} with <color=#ff0000>fire</color>!",
  "Level {0} complete.\nNext: {1}",
  "Back",
  "Do you really want to quit? Unsaved progress will be lost.",
  "{n} item(s) added to your backpack.",
  "The ancient guardian awakens. Only the worthy may pass.",
  "Critical hit! +25% damage",
  "Loading... please wait",
  "Your quest log is empty.",
  "Buy for {price} coins",
  "Sorry, you can't do that right now.",
  "<i>Whispers:</i> \"Don't trust the merchant.\"",
  "Achievement unlocked: First Blood"
];

const ONEMLI_UYARI_ONEKLERI = ["Eksik kod parçası", "Artık kilit", "Çeviri boş", "Çeviri kaynağıyla aynı", "Uzunluk sınırı"];

function uyariTuru(w) {
  const hit = ONEMLI_UYARI_ONEKLERI.find((p) => String(w).startsWith(p));
  return hit || "Diğer";
}

/* Saf özet: bir modelin satır sonuçlarından ölçümleri çıkarır.
   rows: [{i, source, translated, warnings}], errors: batch hata mesajları, ms: toplam süre */
function ozetle(rows, errors, ms) {
  const toplam = rows.length;
  const temiz = rows.filter((r) => r.warnings.length === 0).length;
  const turler = {};
  for (const r of rows) for (const w of r.warnings) {
    const t = uyariTuru(w);
    turler[t] = (turler[t] || 0) + 1;
  }
  const kodBozuk = rows.filter((r) => r.warnings.some((w) => /^(Eksik kod parçası|Artık kilit)/.test(w))).length;
  const bos = rows.filter((r) => !r.translated || !r.translated.trim()).length;
  const sizinti = rows.filter((r) => /<\/?(think|thinking|reasoning)>|@@L\d+@@/i.test(r.translated || "")).length;
  return {
    toplam,
    temiz,
    temizOran: toplam ? temiz / toplam : 0,
    kodBozuk,
    bos,
    sizinti,
    uyariTurleri: turler,
    hataliYigin: errors.length,
    hatalar: errors.slice(0, 3),
    sureMs: ms,
    satirBasinaMs: toplam ? Math.round(ms / toplam) : 0
  };
}

/* Çekirdek: translateFn(items, model) → [{i, translated, warnings}] (siteyle aynı translateBatch).
   Enjekte edilebilir olduğu için testte sahte fonksiyonla çalışır. */
async function karsilastir(models, items, translateFn, batchSize, now) {
  const clock = now || (() => Date.now());
  const sonuc = {};
  for (const model of models) {
    const rows = [];
    const errors = [];
    const t0 = clock();
    for (let k = 0; k < items.length; k += batchSize) {
      const yigin = items.slice(k, k + batchSize);
      try {
        const out = await translateFn(yigin, model);
        for (const r of out) {
          const src = yigin.find((x) => x.i === r.i);
          rows.push({ i: r.i, source: src ? src.text : "", translated: r.translated, warnings: r.warnings || [] });
        }
      } catch (err) {
        errors.push(String(err && err.message ? err.message : err));
        for (const it of yigin) rows.push({ i: it.i, source: it.text, translated: "", warnings: ["Çeviri boş döndü."] });
      }
    }
    sonuc[model] = { ozet: ozetle(rows, errors, clock() - t0), rows };
  }
  return sonuc;
}

function tabloYaz(sonuc) {
  const satirlar = ["| Model | Temiz | Kod bozuk | Boş | Hatalı yığın | ms/satır |", "|---|---|---|---|---|---|"];
  for (const [model, v] of Object.entries(sonuc)) {
    const o = v.ozet;
    satirlar.push("| " + [model, o.temiz + "/" + o.toplam + " (%" + Math.round(o.temizOran * 100) + ")",
      o.kodBozuk, o.bos, o.hataliYigin, o.satirBasinaMs].join(" | ") + " |");
  }
  return satirlar.join("\n");
}

function csvOku(dosya) {
  const Parsers = require("../js/parsers.js");
  const doc = Parsers.parseCsvDoc(fs.readFileSync(dosya, "utf-8"));
  return doc.entries
    .map((e, idx) => ({ i: idx, text: String(e.source || "") }))
    .filter((x) => x.text.trim());
}

function argumanlar(argv) {
  const a = { provider: "cloudflare", models: [], batch: 8, tone: "", maxLen: 0 };
  for (let k = 0; k < argv.length; k++) {
    const v = argv[k];
    const next = () => argv[++k];
    if (v === "--provider") a.provider = next();
    else if (v === "--proxy") a.proxy = next();
    else if (v === "--account") a.account = next();
    else if (v === "--models") a.models = String(next()).split(",").map((s) => s.trim()).filter(Boolean);
    else if (v === "--csv") a.csv = next();
    else if (v === "--batch") a.batch = Math.max(1, Number(next()) || 8);
    else if (v === "--tone") a.tone = next();
    else if (v === "--out") a.out = next();
    else if (v === "-h" || v === "--help") a.help = true;
  }
  return a;
}

async function main() {
  const a = argumanlar(process.argv.slice(2));
  if (a.help || !a.models.length) {
    console.log(fs.readFileSync(__filename, "utf-8").split("*/")[0].replace(/^#!.*\n/, "").replace(/^\/\* ?/, ""));
    process.exit(a.help ? 0 : 1);
  }
  const apiKey = process.env.AIDE_API_KEY;
  if (!apiKey) { console.error("AIDE_API_KEY ortam değişkeni gerekli (anahtar komut satırına yazılmaz)."); process.exit(1); }
  if (a.provider === "cloudflare" && !a.proxy && !a.account) {
    console.error("Cloudflare için --proxy <worker adresi> (veya --account <Hesap ID>) gerekli."); process.exit(1);
  }
  const Translator = require("../js/translate.js");
  const items = a.csv ? csvOku(a.csv) : ORNEK_METINLER.map((text, i) => ({ i, text }));
  console.error(items.length + " metin × " + a.models.length + " model; yığın boyu " + a.batch);

  const sonuc = await karsilastir(a.models, items, (yigin, model) => Translator.translateBatch(yigin, {
    provider: a.provider, baseUrl: a.proxy, accountId: a.account, apiKey, model,
    tone: a.tone, glossary: "", maxLen: a.maxLen, retries: 2
  }), a.batch);

  console.log(tabloYaz(sonuc));
  if (a.out) {
    const rapor = Object.fromEntries(Object.entries(sonuc).map(([m, v]) => [m, {
      ozet: v.ozet,
      ornekler: v.rows.slice(0, 20).map((r) => ({ kaynak: r.source, ceviri: r.translated, uyari: r.warnings }))
    }]));
    fs.writeFileSync(path.resolve(a.out), JSON.stringify(rapor, null, 2), "utf-8");
    console.error("Rapor yazıldı: " + a.out);
  }
}

if (require.main === module) {
  main().catch((err) => { console.error("Hata: " + (err && err.message || err)); process.exit(1); });
}

module.exports = { ORNEK_METINLER, ozetle, karsilastir, tabloYaz, uyariTuru };
