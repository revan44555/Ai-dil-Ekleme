/* APK inspection and text-resource extraction. Runs entirely in the browser. */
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
  if (!input) return;

  function setStatus(message) { if (status) status.textContent = message; }
  function setProgress(value, label, count, total, found, indeterminate) {
    var safe = Math.max(0, Math.min(100, Math.round(value)));
    if (stage) stage.textContent = label;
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
    if (progressFound) progressFound.textContent = (found || 0) + " metin satırı";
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
      script.onerror = function () { reject(new Error("JSZip CDN bağlantısı başarısız. İnternet bağlantısını kontrol edin.")); };
      document.head.appendChild(script);
    });
    return zipLibraryPromise;
  }
  function download(name, content, type) {
    var blob = new Blob([content], { type: type });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url; a.download = name; a.click();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  }
  function csvCell(value) {
    return '"' + String(value == null ? "" : value).replace(/"/g, '""') + '"';
  }
  function isTextResource(path) {
    return /\.(json|xml|txt|csv|po|yaml|yml|ini|properties|strings|html|htm|md)$/i.test(path);
  }
  function decodeText(bytes) {
    var data = bytes;
    if (data.length >= 2 && data[0] === 0xff && data[1] === 0xfe) return new TextDecoder("utf-16le").decode(data.subarray(2));
    if (data.length >= 2 && data[0] === 0xfe && data[1] === 0xff) return new TextDecoder("utf-16be").decode(data.subarray(2));
    return new TextDecoder("utf-8", { fatal: false }).decode(data);
  }
  function uniqueStrings(text) {
    return text.replace(/\u0000/g, "").split(/\r?\n/).map(function (s) { return s.trim(); }).filter(function (s) {
      return s.length >= 2 && s.length <= 1200 && /[A-Za-zÀ-ÿÇĞİÖŞÜçğıöşü]/.test(s) &&
        !/^([0-9a-f]{24,}|https?:\/\/|[A-Za-z0-9+/]{80,}={0,2})$/i.test(s);
    });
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
      setStatus("Lütfen .apk uzantılı bir dosya seçin."); setProgress(0, "Geçersiz dosya", 0, 0, 0, false); return;
    }
    if (file.size > 1500 * 1024 * 1024) {
      setStatus("Dosya 1,5 GB sınırını aşıyor."); setProgress(0, "Dosya sınırı aşıldı", 0, 0, 0, false); return;
    }
    currentName = file.name.replace(/\.apk$/i, "");
    try {
      setStatus("APK analiz motoru hazırlanıyor…");
      setProgress(2, "Analiz motoru yükleniyor", 0, 0, 0, true);
      var JSZipLib = await ensureZipLibrary();
      setStatus("APK arşivi açılıyor. Büyük dosyalarda bu aşama biraz sürebilir…");
      setProgress(5, "APK arşivi açılıyor", 0, 0, 0, true);
      var zip = await JSZipLib.loadAsync(file, { checkCRC32: false });
      var paths = Object.keys(zip.files).filter(function (p) { return !zip.files[p].dir; });
      var lower = paths.map(function (p) { return p.toLowerCase(); });
      var hasUnity = lower.some(function (p) { return p.indexOf("assets/bin/data/") >= 0 || p.endsWith("/globalgamemanagers"); });
      var hasIl2Cpp = lower.some(function (p) { return p.indexOf("libil2cpp.so") >= 0 || p.endsWith("/global-metadata.dat"); });
      var hasMono = lower.some(function (p) { return p.indexOf("managed/assembly-csharp.dll") >= 0; });
      var manifest = paths.find(function (p) { return /(^|\/)androidmanifest\.xml$/i.test(p); });
      var resourcePaths = paths.filter(isTextResource);
      var rows = [];
      var totalBytes = 0;
      var skippedLarge = 0;
      setProgress(10, "APK içeriği listelendi", 0, resourcePaths.length, 0, false);
      if (!resourcePaths.length) setProgress(92, "Metin kaynağı aranıyor", 0, 0, 0, false);

      for (var i = 0; i < resourcePaths.length; i++) {
        var path = resourcePaths[i];
        var entry = zip.file(path);
        if (!entry) continue;
        setStatus("Metin dosyası okunuyor: " + path);
        var bytes = await entry.async("uint8array", function (meta) {
          var inner = meta && typeof meta.percent === "number" ? meta.percent : 0;
          var overall = 10 + ((i + inner / 100) / Math.max(1, resourcePaths.length)) * 85;
          setProgress(overall, "Metin kaynakları taranıyor", i, resourcePaths.length, rows.length, false);
        });
        totalBytes += bytes.length;
        if (bytes.length > 2 * 1024 * 1024) {
          skippedLarge++;
        } else {
          var decoded = decodeText(bytes);
          var controls = (decoded.match(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g) || []).length;
          if (controls / Math.max(1, decoded.length) <= 0.02) {
            uniqueStrings(decoded).forEach(function (value, index) {
              rows.push({ key: path + "#" + (index + 1), source: value, target: "" });
            });
          }
        }
        setProgress(10 + ((i + 1) / Math.max(1, resourcePaths.length)) * 85, "Metin kaynakları taranıyor", i + 1, resourcePaths.length, rows.length, false);
      }
      currentRows = rows;
      setProgress(100, "Analiz tamamlandı", resourcePaths.length, resourcePaths.length, rows.length, false);
      var lines = [
        "APK: " + file.name,
        "Boyut: " + (file.size / 1024 / 1024).toFixed(1) + " MB",
        "Arşiv girdisi: " + paths.length,
        "Unity izi: " + (hasUnity ? "Bulundu" : "Bulunamadı"),
        "Mono izi: " + (hasMono ? "Bulundu" : "Bulunamadı"),
        "IL2CPP izi: " + (hasIl2Cpp ? "Bulundu" : "Bulunamadı"),
        "Manifest: " + (manifest || "Bulunamadı veya ikili AXML biçiminde"),
        "Okunabilir metin dosyası: " + resourcePaths.length,
        "Taranan metin verisi: " + (totalBytes / 1024).toFixed(1) + " KB",
        "Bulunan metin satırı: " + rows.length,
        "Boyut nedeniyle atlanan kaynak: " + skippedLarge,
        "",
        "SINIRLAR",
        "APK ZIP yapısı incelendi. Unity .assets/.bundle dosyaları, ikili AndroidManifest.xml, IL2CPP metadata ve derlenmiş DLL içeriği bu tarayıcı modülünde çözümlenmez.",
        "Bu sürüm APK içindeki okunabilir metin kaynaklarını CSV'ye çıkarır; APK'yı yeniden paketlemez veya imzalamaz."
      ];
      if (report) report.textContent = lines.join("\n");
      if (exportBtn) exportBtn.disabled = rows.length === 0;
      if (rows.length && window.ApkTranslationBridge) {
        setStatus(rows.length + " metin satırı bulundu. Mevcut AI çeviri motoruna aktarılıyor…");
        window.ApkTranslationBridge.translateRows(rows, file.name);
      }
      setStatus(rows.length
        ? rows.length + " metin satırı bulundu. AI çeviri tablosuna aktarıldı; çeviri durumu aşağıdaki tabloda görünür."
        : "APK tarandı; doğrudan okunabilir metin kaynağı bulunamadı. Unity varlıkları için masaüstü çıkarma araçları gerekir.");
    } catch (error) {
      setProgress(0, "Analiz başarısız", 0, 0, currentRows.length, false);
      setStatus("APK analiz edilemedi: " + (error && error.message ? error.message : String(error)));
      if (report) report.textContent = "HATA\n" + (error && error.stack ? error.stack : String(error));
    }
  });

  if (exportBtn) exportBtn.addEventListener("click", function () {
    if (!currentRows.length) return;
    var csv = ["key,source,target"].concat(currentRows.map(function (r) {
      return [r.key, r.source, r.target].map(csvCell).join(",");
    })).join("\r\n");
    download(currentName + "-metinler.csv", "\ufeff" + csv, "text/csv;charset=utf-8");
  });
})();