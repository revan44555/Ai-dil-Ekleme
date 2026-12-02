/* APK inspection and text-resource extraction. Runs entirely in the browser. */
(function () {
  "use strict";
  var input = document.getElementById("apk-input");
  var status = document.getElementById("apk-status");
  var report = document.getElementById("apk-report");
  var exportBtn = document.getElementById("apk-export");
  var currentRows = [];
  var currentName = "oyun";

  if (!input || !window.JSZip) {
    if (status) status.textContent = "APK modülü yüklenemedi. Sayfayı yenileyip tekrar deneyin.";
    return;
  }

  function setStatus(message) { status.textContent = message; }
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
    if (data.length >= 2 && data[0] === 0xff && data[1] === 0xfe) {
      return new TextDecoder("utf-16le").decode(data.subarray(2));
    }
    if (data.length >= 2 && data[0] === 0xfe && data[1] === 0xff) {
      return new TextDecoder("utf-16be").decode(data.subarray(2));
    }
    return new TextDecoder("utf-8", { fatal: false }).decode(data);
  }
  function uniqueStrings(text) {
    return text.replace(/\u0000/g, "").split(/\r?\n/)
      .map(function (s) { return s.trim(); })
      .filter(function (s) {
        return s.length >= 2 && s.length <= 1200 &&
          /[A-Za-zÀ-ÿÇĞİÖŞÜçğıöşü]/.test(s) &&
          !/^([0-9a-f]{24,}|https?:\/\/|[A-Za-z0-9+/]{80,}={0,2})$/i.test(s);
      });
  }

  input.addEventListener("change", async function () {
    var file = input.files && input.files[0];
    input.value = "";
    if (!file) return;
    if (!/\.apk$/i.test(file.name)) { setStatus("Lütfen .apk uzantılı bir dosya seçin."); return; }
    if (file.size > 1500 * 1024 * 1024) { setStatus("Dosya 1,5 GB sınırını aşıyor."); return; }
    currentName = file.name.replace(/\.apk$/i, "");
    currentRows = [];
    exportBtn.disabled = true;
    report.textContent = "";
    setStatus("APK açılıyor ve dosya yapısı taranıyor…");
    try {
      var zip = await JSZip.loadAsync(file, { checkCRC32: false });
      var paths = Object.keys(zip.files).filter(function (p) { return !zip.files[p].dir; });
      var lower = paths.map(function (p) { return p.toLowerCase(); });
      var hasUnity = lower.some(function (p) { return p.indexOf("assets/bin/data/") >= 0 || p.endsWith("/globalgamemanagers")); });
      var hasIl2Cpp = lower.some(function (p) { return p.indexOf("libil2cpp.so") >= 0 || p.endsWith("/global-metadata.dat")); });
      var hasMono = lower.some(function (p) { return p.indexOf("managed/assembly-csharp.dll") >= 0; });
      var manifest = paths.find(function (p) { return /(^|\/)androidmanifest\.xml$/i.test(p); });
      var resourcePaths = paths.filter(isTextResource);
      var totalBytes = 0;
      var rows = [];
      var skippedLarge = 0;
      for (var i = 0; i < resourcePaths.length; i++) {
        var path = resourcePaths[i];
        var entry = zip.file(path);
        if (!entry) continue;
        var bytes = await entry.async("uint8array");
        totalBytes += bytes.length;
        if (bytes.length > 2 * 1024 * 1024) { skippedLarge++; continue; }
        var decoded = decodeText(bytes);
        var controls = (decoded.match(/[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F]/g) || []).length;
        if (controls / Math.max(1, decoded.length) > 0.02) continue;
        var strings = uniqueStrings(decoded);
        strings.forEach(function (value, index) {
          rows.push({ key: path + "#" + (index + 1), source: value, target: "" });
        });
        if (i % 20 === 0) setStatus("Metin kaynakları taranıyor… " + (i + 1) + "/" + resourcePaths.length);
      }
      currentRows = rows;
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
      report.textContent = lines.join("\n");
      exportBtn.disabled = rows.length === 0;
      setStatus(rows.length
        ? rows.length + " metin satırı bulundu. CSV olarak dışa aktarabilirsiniz."
        : "APK tarandı; doğrudan okunabilir metin kaynağı bulunamadı. Unity varlıkları için masaüstü çıkarma araçları gerekir.");
    } catch (error) {
      setStatus("APK okunamadı: " + (error && error.message ? error.message : String(error)));
    }
  });

  exportBtn.addEventListener("click", function () {
    if (!currentRows.length) return;
    var csv = ["key,source,target"].concat(currentRows.map(function (r) {
      return [r.key, r.source, r.target].map(csvCell).join(",");
    })).join("\r\n");
    download(currentName + "-metinler.csv", "\ufeff" + csv, "text/csv;charset=utf-8");
  });
})();
