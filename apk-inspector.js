/* APK candidate discovery + AI semantic selection. The APK never leaves the browser. */
(function () {
  "use strict";
  var input = document.getElementById("apk-input");
  var status = document.getElementById("apk-status");
  var report = document.getElementById("apk-report");
  var exportBtn = document.getElementById("apk-export");
  var stage = document.getElementById("apk-stage");
  var percent = document.getElementById("apk-percent");
  var progress = document.getElementById("apk-progress");
  var progressBar = document.getElementById("apk-progress-bar");
  var progressCount = document.getElementById("apk-progress-count");
  var progressFound = document.getElementById("apk-progress-found");
  var currentRows = [];
  var currentName = "oyun";
  var zipLibraryPromise = null;

  var TEXT_EXTENSIONS = /\.(json|xml|txt|csv|po|yaml|yml|ini|properties|strings|html|htm|md|bytes)$/i;
  var UNITY_EXTENSIONS = /\.(assets|bundle|unity3d|resource|ress|dat)$/i;
  var MAX_ENTRY_BYTES = 16 * 1024 * 1024;
  var MAX_TOTAL_SCAN_BYTES = 160 * 1024 * 1024;
  // tools/unity_strings.py MAX_CANDIDATES ile aynı; sınıra ulaşılırsa rapora açık uyarı yazılır.
  var MAX_CANDIDATES = 12000;

  if (!input) return;

  function setStatus(message) {
    if (status) status.textContent = message;
  }

  /* Belirsiz (süresi bilinmeyen) aşamalarda etiket animasyonlu nokta ile ilerler: "Taranıyor." → "Taranıyor..". */
  var stageTicker = null;
  function stopStageTicker() {
    if (stageTicker) { clearInterval(stageTicker); stageTicker = null; }
  }
  function startStageTicker(base) {
    stopStageTicker();
    var dots = 0;
    stageTicker = setInterval(function () {
      dots = (dots + 1) % 4;
      if (stage) stage.textContent = base + ".".repeat(dots);
    }, 450);
  }

  function setProgress(value, label, count, total, found, indeterminate, animate) {
    var wrap = document.getElementById("apk-progress-wrap");
    if (wrap) wrap.classList.remove("hidden"); // boş durumda gösterilmez; analiz başlayınca açılır
    var safe = Math.max(0, Math.min(100, Math.round(value)));
    if (indeterminate || animate === true) startStageTicker(label);
    else { stopStageTicker(); if (stage) stage.textContent = label; }
    if (percent) percent.textContent = indeterminate ? "…" : safe + "%";
    if (progressBar) {
      progressBar.style.width = safe + "%";
      progressBar.classList.toggle("is-indeterminate", !!indeterminate);
    }
    if (progress) {
      progress.setAttribute("aria-valuenow", String(safe));
      progress.setAttribute("aria-valuetext", indeterminate ? label : safe + "%");
    }
    if (progressCount) progressCount.textContent = (count || 0) + " / " + (total || 0) + " dosya";
    if (progressFound) progressFound.textContent = (found || 0) + " metin adayı";
  }

  function ensureZipLibrary() {
    if (window.JSZip) return Promise.resolve(window.JSZip);
    if (zipLibraryPromise) return zipLibraryPromise;
    zipLibraryPromise = new Promise(function (resolve, reject) {
      var script = document.createElement("script");
      script.src = "https://unpkg.com/jszip@3.10.1/dist/jszip.min.js";
      script.onload = function () {
        if (window.JSZip) resolve(window.JSZip);
        else reject(new Error("JSZip kütüphanesi yüklenemedi."));
      };
      script.onerror = function () {
        reject(new Error("JSZip CDN bağlantısı başarısız. İnternet bağlantısını kontrol edin."));
      };
      document.head.appendChild(script);
    });
    return zipLibraryPromise;
  }

  function download(name, content, type) {
    var blob = new Blob([content], { type: type });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  }

  // CSV formül enjeksiyonu: Excel/Sheets bu biçimdeki hücreleri formül olarak çalıştırabilir.
  function csvCell(value) {
    var s = String(value == null ? "" : value);
    if (/^[=@\t\r]|^[+\-](?=[A-Za-z(!])/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }

  // Tarama sırası: Unity veri dosyaları önce (aday sınırına takılınca en değerli kaynaklar taranmış olsun).
  function scanPriority(path) {
    var p = path.toLowerCase().replace(/\\/g, "/");
    if (/\/(globalgamemanagers|assembly-csharp\.dll|global-metadata\.dat)$/.test(p) ||
        /\.(assets|resource|ress|bundle|unity3d)$/.test(p) || p.indexOf("assets/bin/data/") >= 0) return 0;
    if (TEXT_EXTENSIONS.test(p)) return 1;
    return 2;
  }

  function isCandidateString(value) {
    var text = String(value == null ? "" : value).replace(/\u0000/g, "").trim();
    if (text.length < 2 || text.length > 1200) return false;
    if (!/[A-Za-zÀ-ÖØ-öø-ÿÇĞİÖŞÜçğıöşü]/.test(text)) return false;
    if (/^(https?:\/\/|www\.|system\.|unityengine\.|get_|set_|com\.|org\.|java\.)/i.test(text)) return false;
    if (/^[0-9a-f]{20,}$/i.test(text)) return false;
    if (text.length > 48 && !/\s|[.!?,'’]/.test(text)) return false;
    return true;
  }

  function createCollector() {
    var rows = [];
    var seen = new Set();
    var collector = {
      rows: rows,
      capped: false,
      add: function (value, path, objectType, fieldPath, kind, assetName) {
        if (!isCandidateString(value)) return;
        if (rows.length >= MAX_CANDIDATES) { collector.capped = true; return; }
        var source = String(value).replace(/\u0000/g, "").trim();
        var key = String(path) + "\u0001" + String(fieldPath) + "\u0001" + source;
        if (seen.has(key)) return;
        seen.add(key);
        rows.push({
          key: "apk_" + String(rows.length + 1).padStart(6, "0"),
          source: source,
          target: "",
          resourcePath: String(path || ""),
          objectType: String(objectType || ""),
          fieldPath: String(fieldPath || ""),
          assetName: String(assetName || ""),
          candidateKind: String(kind || "text")
        });
      }
    };
    return collector;
  }

  function addStructured(value, collector, path, objectType, fieldPath, depth) {
    if (depth > 14 || collector.rows.length >= MAX_CANDIDATES) return;
    if (typeof value === "string") {
      collector.add(value, path, objectType, fieldPath, "json-value", "");
      return;
    }
    if (Array.isArray(value)) {
      value.forEach(function (item, index) {
        addStructured(item, collector, path, objectType, fieldPath + "[" + index + "]", depth + 1);
      });
      return;
    }
    if (value && typeof value === "object") {
      Object.keys(value).forEach(function (key) {
        var low = key.toLowerCase();
        if (low === "guid" || low === "fileid" || low === "pathid" || low === "hash") return;
        addStructured(value[key], collector, path, objectType,
          fieldPath ? fieldPath + "." + key : key, depth + 1);
      });
    }
  }

  function extractTextResource(bytes, path, collector) {
    var text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    var trimmed = text.replace(/^\uFEFF/, "").trim();
    if (/\.json$/i.test(path) && /^[{\[]/.test(trimmed)) {
      try {
        addStructured(JSON.parse(trimmed), collector, path, "JSON", "$", 0);
        return;
      } catch (err) {
        void err;
      }
    }
    text.split(/\r?\n/).forEach(function (line, index) {
      collector.add(line, path, "TextResource", "line[" + (index + 1) + "]", "text-line", "");
    });
  }

  /* İkili dosyalardan (.so, .dll, .assets) gelen dizgilerin çoğu gürültüdür: sembol adları, hash'ler,
     bayt kalıntıları. Bu filtre yalnızca harf ağırlıklı, en az bir kelime içeren ve tanımlayıcı
     (OnClick, my_field) olmayan parçaları aday sayar; böylece aday sınırı gürültüyle dolmaz. */
  function isLikelyBinaryText(text) {
    var t = String(text == null ? "" : text).trim();
    if (t.length < 4) return false;
    var letters = (t.match(/[A-Za-zÀ-ÖØ-öø-ÿÇĞİÖŞÜçğıöşü]/g) || []).length;
    if (letters / t.length < 0.7) return false;
    if (!/[A-Za-zÀ-ÖØ-öø-ÿÇĞİÖŞÜçğıöşü]{3,}/.test(t)) return false;
    if (!/\s/.test(t) && /^[A-Za-z0-9_]+$/.test(t) && /[A-Z_0-9]/.test(t.slice(1))) return false;
    return true;
  }

  function extractBinaryRuns(bytes, path, collector) {
    var utf8 = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    utf8 = utf8.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]+/g, "\n");
    utf8.split(/\r?\n/).forEach(function (part, index) {
      if (isLikelyBinaryText(part)) collector.add(part, path, "BinaryString", "utf8[" + (index + 1) + "]", "utf8", "");
    });

    if (bytes.length <= MAX_ENTRY_BYTES) {
      var evenLength = bytes.length - (bytes.length % 2);
      var utf16 = new TextDecoder("utf-16le", { fatal: false }).decode(bytes.subarray(0, evenLength));
      utf16 = utf16.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]+/g, "\n");
      utf16.split(/\r?\n/).forEach(function (part, index) {
        if (isLikelyBinaryText(part)) collector.add(part, path, "BinaryString", "utf16le[" + (index + 1) + "]", "utf16le", "");
      });
    }
  }

  function shouldScan(path) {
    var lower = path.toLowerCase().replace(/\\/g, "/");
    if (TEXT_EXTENSIONS.test(lower) || UNITY_EXTENSIONS.test(lower)) return true;
    if (/\/(globalgamemanagers|global-metadata\.dat)$/.test(lower)) return true;
    if (/\/managed\/.*\.dll$/.test(lower) || /assembly-csharp\.dll$/.test(lower)) return true;
    if (/\/libil2cpp\.so$/.test(lower)) return true;
    return false;
  }

  function detectUnity(paths) {
    var lower = paths.map(function (p) { return p.toLowerCase(); });
    return {
      unity: lower.some(function (p) {
        return p.indexOf("assets/bin/data/") >= 0 || /\/globalgamemanagers$/.test(p);
      }),
      mono: lower.some(function (p) {
        return p.indexOf("/managed/assembly-csharp.dll") >= 0 || /assembly-csharp\.dll$/.test(p);
      }),
      il2cpp: lower.some(function (p) {
        return p.indexOf("libil2cpp.so") >= 0 || p.endsWith("/global-metadata.dat");
      }),
      manifest: paths.find(function (p) { return /(^|\/)androidmanifest\.xml$/i.test(p); }) || ""
    };
  }

  function exportRows() {
    if (!currentRows.length) return;
    var fields = [
      "key", "source", "target", "source_path", "object_type",
      "field_path", "asset_name", "candidate_kind", "category", "confidence", "reason"
    ];
    var lines = [fields.join(",")].concat(currentRows.map(function (row) {
      return [
        row.key || "", row.source || "", row.target || "",
        row.resourcePath || row.source_path || "",
        row.objectType || row.object_type || "",
        row.fieldPath || row.field_path || "",
        row.assetName || row.asset_name || "",
        row.candidateKind || row.candidate_kind || "",
        row.category || "", row.confidence == null ? "" : row.confidence,
        row.reason || ""
      ].map(csvCell).join(",");
    }));
    download(currentName + "-ai-metinleri.csv", "\uFEFF" + lines.join("\r\n"), "text/csv;charset=utf-8");
  }

  /* ---------- Yerel yardımcı (tools/yerel_yardimci.py) ----------
     APK bilgisayarda Python ile işlenir; siteye yalnızca sonuç satırları döner. Yardımcı yoksa
     aşağıdaki tarayıcı taraması (sınırlı) devreye girer. */
  var HELPER_BASE = "http://127.0.0.1:8765";
  var tokenInput = document.getElementById("helper-token");
  var helperStatus = document.getElementById("helper-status");
  var helperCheck = document.getElementById("helper-check");
  function helperToken() { return tokenInput ? tokenInput.value.trim() : ""; }
  function setHelperStatus(text) { if (helperStatus) helperStatus.textContent = text; }
  function sleepMs(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function helperFetch(path, opts) {
    opts = opts || {};
    opts.headers = Object.assign({ "X-Token": helperToken() }, opts.headers || {});
    return fetch(HELPER_BASE + path, opts);
  }
  async function helperAvailable() {
    try {
      var r = await fetch(HELPER_BASE + "/saglik");
      if (!r.ok) return false;
      var j = await r.json();
      return !!j.ok;
    } catch (e) { return false; }
  }
  if (helperCheck) helperCheck.addEventListener("click", async function () {
    if (!(await helperAvailable())) { setHelperStatus("Yardımcı bulunamadı. Bilgisayarda yardımcıyı çalıştırdığınızdan emin olun."); return; }
    var r = await helperFetch("/is/0");
    if (r.status === 401) setHelperStatus("Jeton yanlış. Yardımcı penceresindeki jetonu kopyalayın.");
    else setHelperStatus("Yardımcı bağlı. APK seçtiğinizde bilgisayarınızda işlenecek.");
  });

  async function pollHelper(id) {
    for (;;) {
      await sleepMs(700);
      var r = await helperFetch("/is/" + encodeURIComponent(id));
      if (!r.ok) throw new Error("Yardımcı durum bildiremedi (" + r.status + ").");
      var job = await r.json();
      setProgress(job.yuzde || 0, (job.asama || "İşleniyor") + (job.mesaj ? " · " + job.mesaj : ""), 0, 0, 0, false, true);
      if (job.durum === "bitti") return job;
      if (job.durum === "hata") throw new Error(job.mesaj || "Yardımcı hata verdi.");
    }
  }

  async function analyzeViaHelper(file) {
    var provider = (document.getElementById("provider") || {}).value || "";
    var sp = { mistral: "mistral", openai: "openai", nvidia: "nvidia" }[provider];
    var key = ((document.getElementById("api-key") || {}).value || "").trim();
    var model = ((document.getElementById("model") || {}).value || "").trim();
    currentName = file.name.replace(/\.apk$/i, "");
    currentRows = [];
    if (exportBtn) exportBtn.disabled = true;
    if (report) report.textContent = "";
    if (!sp) { setStatus("Yerel yardımcı Mistral, OpenAI veya NVIDIA (doğrudan) ile çalışır. Ayarlar'dan birini seçin."); return; }
    if (!key) { setStatus("API anahtarı girilmedi. Ayarlar'dan anahtarınızı girin."); return; }
    setStatus("APK yerel yardımcıya gönderildi; bilgisayarınızda işleniyor…");
    setProgress(1, "Yerel yardımcıya gönderiliyor", 0, 0, 0, false, true);
    try {
      var res = await helperFetch("/is", {
        method: "POST",
        headers: {
          "Content-Type": "application/octet-stream",
          "X-Dosya-Adi": encodeURIComponent(file.name),
          "X-Saglayici": sp,
          "X-Model": model,
          "X-Anahtar": key
        },
        body: file
      });
      var started = await res.json().catch(function () { return {}; });
      if (!res.ok) throw new Error(started.hata || ("Yardımcı isteği reddetti (" + res.status + ")."));
      var job = await pollHelper(started.id);
      var rr = await helperFetch("/is/" + encodeURIComponent(started.id) + "/sonuc");
      if (!rr.ok) throw new Error("Sonuç alınamadı (" + rr.status + ").");
      var result = await rr.json();
      var rows = result.rows || [];
      if (report) report.textContent = String(result.rapor || "");
      currentRows = rows;
      if (rows.length && window.ApkTranslationBridge) {
        await window.ApkTranslationBridge.translateRows(rows, file.name);
        currentRows = rows;
      }
      if (exportBtn) exportBtn.disabled = currentRows.length === 0;
      document.dispatchEvent(new CustomEvent("apk-analysis-changed"));
      setProgress(100, "Yerel analiz tamamlandı", 0, 0, rows.length, false, false);
      setStatus(rows.length
        ? "Yerel yardımcı " + rows.length + " oyun metni seçti. Çeviri tablosuna aktarıldı."
        : "Yerel yardımcı oyun metni bulamadı. Rapora bakın.");
      void job;
    } catch (err) {
      setProgress(0, "Yerel analiz başarısız", 0, 0, 0, false, false);
      setStatus("Yerel yardımcı hatası: " + (err && err.message ? err.message : String(err)));
    }
  }

  input.addEventListener("change", async function () {
    var file = input.files && input.files[0];
    input.value = "";
    if (!file) return;

    currentRows = [];
    if (exportBtn) exportBtn.disabled = true;
    if (report) report.textContent = "";
    setProgress(0, "Dosya kontrol ediliyor", 0, 0, 0, false);

    if (!/\.apk$/i.test(file.name)) {
      setStatus("Lütfen .apk uzantılı bir dosya seçin.");
      setProgress(0, "Geçersiz dosya", 0, 0, 0, false);
      return;
    }
    if (file.size > 1500 * 1024 * 1024) {
      setStatus("Dosya 1,5 GB sınırını aşıyor.");
      setProgress(0, "Dosya sınırı aşıldı", 0, 0, 0, false);
      return;
    }

    if (helperToken()) {
      if (await helperAvailable()) { await analyzeViaHelper(file); return; }
      setStatus("Yerel yardımcıya bağlanılamadı; APK tarayıcıda yerel olarak taranacak (sınırlı sonuç).");
    }
    currentName = file.name.replace(/\.apk$/i, "");
    var stats = { scanned: 0, scannedBytes: 0, skippedLarge: 0, readErrors: 0 };
    try {
      setStatus("APK arşivi ve analiz motoru hazırlanıyor…");
      setProgress(2, "JSZip analiz motoru yükleniyor", 0, 0, 0, true);
      var JSZipLib = await ensureZipLibrary();
      setStatus("APK arşivi açılıyor. Bu aşamada dosyanın kendisi cihazdan çıkmaz.");
      setProgress(5, "APK arşivi açılıyor", 0, 0, 0, true);
      var zip = await JSZipLib.loadAsync(file, { checkCRC32: false });
      var paths = Object.keys(zip.files).filter(function (p) { return !zip.files[p].dir; });
      var traces = detectUnity(paths);
      var engine = (traces.unity || traces.mono || traces.il2cpp) ? "Unity"
        : (traces.manifest ? "Android (Unity izi yok)" : "Bilinmiyor");
      var scanPaths = paths.filter(shouldScan);
      scanPaths.sort(function (a, b) { return scanPriority(a) - scanPriority(b); });
      var notScanned = 0;
      var collector = createCollector();
      setProgress(8, "Dosya türleri ve oyun motoru izleri inceleniyor", 0, scanPaths.length, 0, false);

      for (var i = 0; i < scanPaths.length; i++) {
        var path = scanPaths[i];
        var entry = zip.file(path);
        if (!entry) continue;
        var uncompressedSize = entry._data && Number(entry._data.uncompressedSize);
        if (uncompressedSize && uncompressedSize > MAX_ENTRY_BYTES) {
          stats.skippedLarge++;
          setProgress(8 + ((i + 1) / Math.max(1, scanPaths.length)) * 70,
            "Büyük kaynak atlandı", i + 1, scanPaths.length, collector.rows.length, false);
          continue;
        }
        if (stats.scannedBytes >= MAX_TOTAL_SCAN_BYTES) {
          notScanned = scanPaths.length - i;
          break;
        }
        setStatus("Kaynak taranıyor: " + path);
        var bytes;
        try {
          bytes = await entry.async("uint8array", function (meta) {
            var inner = meta && typeof meta.percent === "number" ? meta.percent : 0;
            var overall = 8 + ((i + inner / 100) / Math.max(1, scanPaths.length)) * 70;
            setProgress(overall, "APK kaynakları taranıyor", i, scanPaths.length, collector.rows.length, false);
          });
        } catch (err) {
          stats.readErrors++;
          continue;
        }
        if (bytes.length > MAX_ENTRY_BYTES || stats.scannedBytes + bytes.length > MAX_TOTAL_SCAN_BYTES) {
          stats.skippedLarge++;
          continue;
        }
        stats.scannedBytes += bytes.length;
        stats.scanned++;
        if (TEXT_EXTENSIONS.test(path) && !UNITY_EXTENSIONS.test(path)) {
          extractTextResource(bytes, path, collector);
        } else {
          extractBinaryRuns(bytes, path, collector);
        }
        setProgress(8 + ((i + 1) / Math.max(1, scanPaths.length)) * 70,
          "Yerel aday metin taraması", i + 1, scanPaths.length, collector.rows.length, false);
        if (collector.rows.length >= MAX_CANDIDATES) {
          notScanned = scanPaths.length - (i + 1);
          break;
        }
      }
      var capped = collector.capped || collector.rows.length >= MAX_CANDIDATES;

      // Uyarılar raporun en üstüne gider: motor uyumsuzluğu ve aday sınırı sessiz kalmasın.
      var warnLines = [];
      if (engine !== "Unity") {
        warnLines.push(engine === "Bilinmiyor"
          ? "UYARI: Unity izi bulunamadı. Bu araç Unity oyunları için tasarlandı; sonuçlar boş veya anlamsız olabilir."
          : "UYARI: Bu bir Android uygulaması (Unity izi yok). Bu araç Unity oyunları için tasarlandı. Android metinleri için tools/build_tr_apk.py kullanın.");
      }
      if (capped) {
        warnLines.push("UYARI: Aday sınırı (" + MAX_CANDIDATES + ") doldu. " + notScanned +
          " kaynak dosyası taranmadı; bu APK'nın tamamı analiz edilmedi. Sınırsız tarama için yerel tools/unity_strings.py kullanın.");
      }
      currentRows = collector.rows.slice();
      var reportLines = (warnLines.length ? warnLines.concat([""]) : []).concat([
        "Motor tespiti: " + engine,
        "APK: " + file.name,
        "Boyut: " + (file.size / 1024 / 1024).toFixed(1) + " MiB",
        "Arşiv girdisi: " + paths.length,
        "Unity izi: " + (traces.unity ? "Bulundu" : "Bulunamadı"),
        "Mono izi: " + (traces.mono ? "Bulundu" : "Bulunamadı"),
        "IL2CPP izi: " + (traces.il2cpp ? "Bulundu" : "Bulunamadı"),
        "Manifest: " + (traces.manifest || "Bulunamadı veya ikili AXML biçiminde"),
        "Taranan kaynak dosyası: " + stats.scanned + " / " + scanPaths.length,
        "Taranan veri: " + (stats.scannedBytes / 1024 / 1024).toFixed(1) + " MiB",
        "Büyük/limit dışı kaynak: " + stats.skippedLarge,
        "Okuma hatası: " + stats.readErrors,
        "AI öncesi metin adayı: " + collector.rows.length,
        "",
        "ANALİZ SINIRLARI",
        "Tarayıcı sürümü Unity SerializedFile/AssetBundle nesnelerini çözmez; seçilmiş ikili dosyalardaki okunabilir metin dizelerini tarar.",
        "Tam TextAsset ve MonoBehaviour alan analizi için tools/unity_strings.py ve UnityPy yerel bilgisayarda çalıştırılmalıdır.",
        "AI'ya APK baytları değil, yalnızca bulunan metin adayları ve kaynak alanları gönderilir."
      ]);
      setProgress(80, "Yerel tarama tamamlandı", stats.scanned, scanPaths.length, collector.rows.length, false);

      if (!collector.rows.length) {
        if (report) report.textContent = reportLines.join("\n");
        setProgress(100, "Metin adayı bulunamadı", stats.scanned, scanPaths.length, 0, false);
        setStatus("APK tarandı fakat okunabilir metin adayı bulunamadı. Derin Unity analizi için yerel UnityPy aracını kullanın.");
        return;
      }
      if (engine !== "Unity") {
        var proceed = window.confirm(warnLines.join("\n") + "\n\nYine de AI analizine devam edilsin mi? Bu işlem API kotanızı kullanır.");
        if (!proceed) {
          setStatus("AI analizi iptal edildi. Rapor yukarıda; Unity dışı paketler için bu araç uygun değil.");
          setProgress(0, "AI analizi iptal edildi", stats.scanned, scanPaths.length, collector.rows.length, false);
          return;
        }
      }
      if (!window.ApkTranslationBridge || typeof window.ApkTranslationBridge.analyzeAndTranslateRows !== "function") {
        throw new Error("AI APK analiz köprüsü yüklenemedi. Sayfayı yenileyin.");
      }

      setStatus(collector.rows.length + " aday bulundu. AI oyun metinlerini teknik verilerden ayırıyor…");
      var analysis = await window.ApkTranslationBridge.analyzeAndTranslateRows(
        collector.rows,
        file.name,
        function (info) {
          var pct = 80 + (info.processed / Math.max(1, info.total)) * 19;
          setProgress(pct, "AI metin sınıflandırması", info.processed, info.total, info.accepted, false);
          setStatus("AI inceliyor: " + info.processed + "/" + info.total +
            " aday · " + info.accepted + " oyun metni seçildi.");
        }
      );

      currentRows = analysis.rows || [];
      reportLines.push(
        "",
        "AI ANALİZİ",
        "Analiz modeli: " + (analysis.analysisModel || "sağlayıcı varsayılanı"),
        "AI tarafından kabul edilen: " + analysis.keptCount + " / " + analysis.candidateCount,
        "Kabul eşiği: %60 güven",
        "AI sınıflandırması tamamlandı; kabul edilen satırlar mevcut AI çeviri motoruna aktarıldı."
      );
      var translatedCount = currentRows.filter(function (row) {
        return row.target && String(row.target).trim();
      }).length;
      reportLines.push("Çeviri sonucu: " + translatedCount + " / " + currentRows.length + " satır hedef metin aldı.");
      if (report) report.textContent = reportLines.join("\n");
      if (exportBtn) exportBtn.disabled = currentRows.length === 0;
      document.dispatchEvent(new CustomEvent("apk-analysis-changed"));
      setProgress(100, "AI analizi ve çeviri denemesi sona erdi", stats.scanned, scanPaths.length, currentRows.length, false);
      setStatus(currentRows.length
        ? "AI " + currentRows.length + " oyun metni seçti; " + translatedCount + "/" + currentRows.length +
          " satır çevrildi. Türkçe CSV dışa aktarılabilir; eksik satırlar için log'u kontrol edin."
        : "AI analiz etti fakat güven eşiğini geçen oyun metni bulamadı.");
    } catch (error) {
      if (error && error.name === "AbortError") {
        setProgress(0, "AI analizi durduruldu", stats.scanned, 0, currentRows.length, false);
        setStatus("AI analizi durduruldu. Şimdiye kadarki sonuçlar korunuyor.");
        return;
      }
      setProgress(0, "Analiz başarısız", stats.scanned, 0, currentRows.length, false);
      setStatus("APK/AI analizi başarısız: " + (error && error.message ? error.message : String(error)));
      if (report) report.textContent = "HATA\n" + (error && error.stack ? error.stack : String(error));
    }
  });

  window.ApkInspector = {
    getState: function () {
      if (!currentRows.length && !(report && report.textContent)) return null;
      return {
        name: currentName,
        report: report ? report.textContent : "",
        rows: currentRows.map(function (row) { return Object.assign({}, row); })
      };
    },
    restore: function (saved) {
      if (!saved || !Array.isArray(saved.rows)) return;
      currentRows = saved.rows.slice();
      currentName = String(saved.name || "oyun");
      if (report) report.textContent = String(saved.report || "");
      if (exportBtn) exportBtn.disabled = currentRows.length === 0;
      setStatus("Önceki APK incelemesi geri yüklendi: " + currentRows.length + " satır. Dışa aktarma hazır.");
    }
  };

  if (exportBtn) exportBtn.addEventListener("click", exportRows);
})();
