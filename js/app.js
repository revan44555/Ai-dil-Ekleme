/* Arayüz mantığı: sekmeler, dosya yükleme, tablo, çeviri akışı, dışa aktarma */
(function () {
  "use strict";

  const $ = (sel) => document.querySelector(sel);
  const state = {
    doc: null,
    filename: null,
    rawText: null,
    running: false,
    abort: null,
    run: { active: false, done: 0, total: 0, paused: false, reason: "" }
  };

  // APK AI sınıflandırması için iptal denetleyicisi (Durdur düğmesi bunu da durdurur).
  let classifyCtl = null;

  function resetRun() {
    state.run = { active: false, done: 0, total: 0, paused: false, reason: "" };
    saveRunFlag();
  }

  // Yenileme/kapanma anına karşı senkron bayrak: IndexedDB kaydı (debounce'lu)
  // yetişmese bile 'işlem sürüyordu' bilgisi kaybolmaz.
  const RUN_FLAG_KEY = "aide-run";
  function saveRunFlag() {
    try {
      if (state.run.active) {
        localStorage.setItem(RUN_FLAG_KEY, JSON.stringify({
          active: true, done: state.run.done, total: state.run.total,
          paused: !!state.run.paused, reason: String(state.run.reason || ""),
          filename: state.filename
        }));
      } else {
        localStorage.removeItem(RUN_FLAG_KEY);
      }
    } catch (e) { void e; }
  }
  function loadRunFlag() {
    try { return JSON.parse(localStorage.getItem(RUN_FLAG_KEY) || "null"); }
    catch (e) { return null; }
  }

  /* ---------- Bildirim (notify() yerine): sayfa içinde, ekran okuyucuya duyurulan, kapatılabilir ---------- */
  let noticeTimer = null;
  function notify(message, kind) {
    const box = $("#app-notice");
    if (!box) { logMsg(kind === "info" ? "info" : "err", message); return; }
    $("#app-notice-text").textContent = message;
    box.classList.toggle("is-info", kind === "info");
    box.classList.remove("hidden");
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => box.classList.add("hidden"), 12000);
  }
  $("#app-notice-close").addEventListener("click", () => $("#app-notice").classList.add("hidden"));

  /* ---------- Sekmeler ---------- */
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => showTab(btn.dataset.tab));
  });
  document.querySelectorAll("[data-goto]").forEach((el) => {
    el.addEventListener("click", (e) => { e.preventDefault(); showTab(el.dataset.goto); });
  });

  function showTab(name) {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === "tab-" + name));
    window.scrollTo({ top: 0 });
  }

  /* ---------- Yasal uyarı (bir kez; "Anladım" ile kalıcı kapanır) ---------- */
  const LEGAL_ACK_KEY = "aide-legal-ack";
  const legalPopup = $("#legal-popup");
  function legalAcknowledged() {
    try { return localStorage.getItem(LEGAL_ACK_KEY) === "1"; } catch (e) { return false; }
  }
  function hideLegalPopup(remember) {
    if (!legalPopup) return;
    legalPopup.classList.add("hidden");
    if (remember === true) { try { localStorage.setItem(LEGAL_ACK_KEY, "1"); } catch (e) { void e; } }
  }
  if (legalPopup) {
    $("#legal-close").addEventListener("click", () => hideLegalPopup(true));
    legalPopup.querySelectorAll("[data-goto]").forEach((el) => el.addEventListener("click", () => hideLegalPopup(false)));
    if (!legalAcknowledged()) legalPopup.classList.remove("hidden");
  }

  const btnSettings = $("#btn-settings");
  if (btnSettings) {
    btnSettings.addEventListener("click", () => showTab("settings"));
  }

  /* ---------- Log ---------- */
  const LOG_KEY = "aide-log";
  const LOG_MAX = 1000;
  const logEntries = [];
  const logBox = $("#log-box");

  function logMsg(level, msg) {
    const entry = {
      t: new Date().toISOString().replace("T", " ").slice(0, 19),
      level,
      msg: String(msg == null ? "" : msg)
    };
    logEntries.push(entry);
    if (logEntries.length > LOG_MAX) logEntries.shift();
    try { localStorage.setItem(LOG_KEY, JSON.stringify(logEntries.slice(-200))); } catch (e) { void e; }
    renderLog();
  }

  function renderLog() {
    if (!logBox) return;
    logBox.textContent = "";
    const labels = { err: "HATA", warn: "UYARI", info: "BİLGİ" };
    for (const e of logEntries) {
      const line = document.createElement("div");
      line.className = "log-line " + e.level;
      line.textContent = "[" + e.t + "] " + (labels[e.level] || e.level.toUpperCase()) + " — " + e.msg;
      logBox.appendChild(line);
    }
    logBox.scrollTop = logBox.scrollHeight;
  }

  (function restoreLog() {
    try {
      const saved = JSON.parse(localStorage.getItem(LOG_KEY) || "[]");
      if (Array.isArray(saved)) logEntries.push(...saved.slice(-200));
    } catch (e) { void e; }
    renderLog();
  })();

  const btnLogClear = $("#btn-log-clear");
  if (btnLogClear) btnLogClear.addEventListener("click", () => {
    logEntries.length = 0;
    try { localStorage.removeItem(LOG_KEY); } catch (e) { void e; }
    renderLog();
    logMsg("info", "Log temizlendi.");
  });

  const btnLogDownload = $("#btn-log-download");
  if (btnLogDownload) btnLogDownload.addEventListener("click", () => {
    const lines = logEntries.map((e) => "[" + e.t + "] " + e.level.toUpperCase() + " — " + e.msg);
    Utils.download("aide-log.txt", lines.join("\r\n") || "log boş", "text/plain");
  });

  // Beklenmeyen hatalar da sebepiyle log'a düşsün — sessiz hata kalmasın
  window.addEventListener("error", (ev) => {
    logMsg("err", "Beklenmeyen hata: " + (ev.message || "mesajsız") +
      (ev.filename ? " (" + ev.filename + ":" + ev.lineno + ")" : ""));
  });
  window.addEventListener("unhandledrejection", (ev) => {
    const r = ev.reason;
    logMsg("err", "İşlenmeyen söz hatası: " + ((r && r.message) || String(r)));
  });

  /* ---------- Oturum kalıcılığı: dosya + çeviriler tarayıcıda otomatik saklanır ---------- */
  let sessionTimer = null;
  function scheduleSessionSave() {
    if (sessionTimer) clearTimeout(sessionTimer);
    sessionTimer = setTimeout(persistSession, 800);
  }
  async function persistSession() {
    if (!state.doc || !state.filename || state.rawText == null) return;
    try {
      const colSel = state.doc.kind === "csv"
        ? { src: $("#source-col").value, tgt: $("#target-col").value }
        : null;
      const apk = window.ApkInspector ? window.ApkInspector.getState() : null;
      await Session.save(Session.snapshotFromDoc(state.doc, state.filename, state.rawText, colSel, state.run, apk));
    } catch (err) {
      logMsg("warn", "Oturum kaydedilemedi — sebep: " + (err && err.message ? err.message : String(err)));
    }
  }
  async function restoreSession() {
    let snap;
    try {
      snap = await Session.load();
    } catch (err) {
      logMsg("warn", "Kayıtlı oturum okunamadı — sebep: " + (err && err.message ? err.message : String(err)));
      return;
    }
    if (!snap || !snap.text || !snap.filename) return;
    try {
      state.doc = Parsers.detectAndParse(snap.filename, snap.text);
      if (snap.kind === "apk") state.doc.kind = "apk";
      state.filename = snap.filename;
      state.rawText = snap.text;
      setupColumns();
      if (snap.kind === "csv" && snap.colSel) {
        const srcSel = $("#source-col");
        const tgtSel = $("#target-col");
        if ([...srcSel.options].some((o) => o.value === snap.colSel.src)) srcSel.value = snap.colSel.src;
        if ([...tgtSel.options].some((o) => o.value === snap.colSel.tgt)) tgtSel.value = snap.colSel.tgt;
        applyColumns();
      }
      Session.restoreTargets(state.doc, snap.targets);
      if (snap.apk && window.ApkInspector) window.ApkInspector.restore(snap.apk);
      renderTable();
      state.doc.entries.forEach((e, i) => {
        if (e.target && e.target.trim()) setStatus(i, "ok", "tamam");
      });
      const filled = state.doc.entries.filter((e) => e.target && e.target.trim()).length;
      $("#table-wrap").classList.remove("hidden");
      $("#file-info").classList.remove("hidden");
      $("#file-info").innerHTML =
        "📄 <strong>" + Utils.escapeHtml(snap.filename) + "</strong> · " +
        state.doc.kind.toUpperCase() + " · " + state.doc.entries.length + " satır · " +
        filled + " çevrili (oturumdan geri yüklendi)";
      $("#btn-export").disabled = false;
      // Çevrilmiş satır varsa QA raporu da hemen indirilebilir olsun.
      $("#btn-export-report").disabled = filled === 0;
      handleInterruptedRun(snap, filled);
      logMsg("info", "Önceki oturum geri yüklendi: " + snap.filename + " · " +
        state.doc.entries.length + " satır · " + filled + " çevrili (kayıt zamanı: " + snap.savedAt + ")");
    } catch (err) {
      logMsg("warn", "Kayıtlı oturum geri yüklenemedi — sebep: " + (err && err.message ? err.message : String(err)));
      Session.clear().catch(() => logMsg("warn", "Bozuk oturum kaydı sililemedi."));
    }
  }
  restoreSession();

  /* ---------- Yarıda kalan çeviri: devam et / şimdilik durdur ---------- */
  const resumeBanner = $("#resume-banner");

  function hideResumeBanner() {
    if (resumeBanner) resumeBanner.classList.add("hidden");
  }

  function showResumeBanner(progressText, noteText) {
    if (!resumeBanner) return;
    $("#resume-progress").textContent = progressText;
    const keyNote = $("#resume-key-note");
    if (keyNote) {
      const hasKey = KeyStore.has() || !!$("#api-key").value.trim();
      keyNote.classList.toggle("hidden", hasKey);
    }
    resumeBanner.classList.remove("hidden");
    if (noteText) logMsg("warn", noteText);
  }

  function handleInterruptedRun(snap, filled) {
    if (!resumeBanner) return;
    // Taze kaynak senkron bayraktır (yenileme anındaki durum); IndexedDB yedeği onun hiç kaydedilemediği
    // kısa pencere için devreye girer. Dosya uyuşmazsa bayrak bayat sayılır.
    const flag = loadRunFlag();
    const runInfo = (flag && flag.active && flag.filename === state.filename) ? flag : snap.run;
    if (!runInfo || !runInfo.active) return;
    const total = Number(runInfo.total) || 0;
    const done = Number(runInfo.done) || 0;
    const empty = state.doc.entries.length - filled;
    if (total <= 0 || empty <= 0) return;
    state.run = { active: true, done, total, paused: !!runInfo.paused, reason: String(runInfo.reason || "") };
    showResumeBanner(
      done + "/" + total + " satır çevrilmişti, " + empty + " satır kaldı.",
      "Çeviri sayfa yenilenmesiyle yarıda kaldı: " + done + "/" + total +
      " satır çevrilmişti. Devam etmek için 'Devam et'e basın — çevrilen satırlar korunur."
    );
    $("#progress-wrap").classList.remove("hidden");
    $("#progress-bar").style.width = Math.round((done / total) * 100) + "%";
    $("#progress-text").textContent =
      (state.run.paused && state.run.reason ? state.run.reason + " " : "") +
      "Kesilen çeviri: " + done + "/" + total + " satır (sayfa yenilendi).";
  }

  const btnResumeContinue = $("#btn-resume-continue");
  if (btnResumeContinue) btnResumeContinue.addEventListener("click", () => {
    hideResumeBanner();
    logMsg("info", "Yarım çeviriye devam ediliyor — dolu satırlar atlanır.");
    startTranslate();
  });

  // Sayfa kapanırken/yenilenirken 'işlem sürüyordu' durumunu hemen kalıcılaştır.
  function flushSessionNow() {
    if (sessionTimer) { clearTimeout(sessionTimer); sessionTimer = null; }
    return persistSession();
  }
  window.addEventListener("pagehide", () => {
    if (state.running) saveRunFlag();
    if (state.running || sessionTimer) flushSessionNow();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && (state.running || sessionTimer)) flushSessionNow();
  });
  // APK analizi bittiğinde (rapor + satırlar hazır) oturumu kaydet.
  document.addEventListener("apk-analysis-changed", () => scheduleSessionSave());

  // 'Şimdilik durdur' hiçbir şeyi sıfırlamaz: çevrilen satırlar ve kaldığınız yer korunur;
  // sayfa yenilense bile 'Devam et' bildirimi geri gelir.
  const btnResumeStop = $("#btn-resume-stop");
  if (btnResumeStop) btnResumeStop.addEventListener("click", () => {
    hideResumeBanner();
    persistSession();
    logMsg("info", "Bildirim kapatıldı — hiçbir şey silinmedi: çevrilen satırlar ve kaldığınız yer korunuyor.");
  });

  const btnSessionClear = $("#btn-session-clear");
  if (btnSessionClear) btnSessionClear.addEventListener("click", async () => {
    if (!confirm("Kayıtlı çalışma (yüklenen dosya + tüm çeviriler) silinsin mi?")) return;
    try {
      await Session.clear();
    } catch (err) {
      logMsg("warn", "Oturum silinemedi — sebep: " + (err && err.message ? err.message : String(err)));
      return;
    }
    state.doc = null;
    state.filename = null;
    state.rawText = null;
    resetRun();
    hideResumeBanner();
    $("#table-wrap").classList.add("hidden");
    $("#file-info").classList.add("hidden");
    $("#progress-wrap").classList.add("hidden");
    ["#btn-export", "#btn-export-report"].forEach((sel) => { $(sel).disabled = true; });
    logMsg("info", "Oturum sıfırlandı — kayıtlı çalışma silindi.");
  });

  /* ---------- Çeviri dosyası yükleme (CSV / XLIFF / PO) ---------- */
  const DOC_MAX_BYTES = 20 * 1024 * 1024;
  $("#doc-input").addEventListener("change", async (ev) => {
    const file = ev.target.files && ev.target.files[0];
    ev.target.value = "";
    if (!file) return;
    if (file.size > DOC_MAX_BYTES) { notify("Dosya çok büyük (20 MB sınırı). Metinleri daha küçük parçalara bölün."); return; }
    if (state.doc && state.doc.entries.some((e) => e.target && String(e.target).trim())) {
      if (!confirm("Mevcut çalışma (çeviriler dâhil) yeni dosyayla değiştirilsin mi?")) return;
    }
    let text;
    try { text = await file.text(); } catch (err) { notify("Dosya okunamadı: " + err.message); return; }
    try {
      state.doc = Parsers.detectAndParse(file.name, text);
    } catch (err) {
      notify("Bu dosya ayrıştırılamadı: " + (err && err.message ? err.message : String(err)));
      logMsg("err", "Dosya ayrıştırma hatası (" + file.name + "): " + (err && err.message ? err.message : String(err)));
      return;
    }
    state.filename = file.name;
    state.rawText = text;
    resetRun();
    setupColumns();
    renderTable();
    $("#table-wrap").classList.remove("hidden");
    $("#file-info").classList.remove("hidden");
    $("#file-info").textContent = file.name + " · " + state.doc.entries.length + " satır";
    $("#doc-status").textContent = state.doc.entries.length + " satır yüklendi. Çeviriye başlamak için Ayarlar'dan sağlayıcıyı seçin ve Çevir'e basın.";
    $("#btn-export").disabled = false;
    logMsg("info", "Dosya yüklendi: " + file.name + " (" + state.doc.entries.length + " satır)");
    scheduleSessionSave();
  });

  /* ---------- CSV sütun seçimi ---------- */
  function setupColumns() {
    const doc = state.doc;
    const colCfg = $("#column-config");
    if (doc.kind !== "csv") { colCfg.classList.add("hidden"); return; }
    colCfg.classList.remove("hidden");

    const srcSel = $("#source-col");
    const tgtSel = $("#target-col");
    srcSel.innerHTML = "";
    tgtSel.innerHTML = "";

    doc.header.forEach((h, idx) => {
      srcSel.insertAdjacentHTML("beforeend", '<option value="' + idx + '">' + Utils.escapeHtml(h || ("sütun " + idx)) + "</option>");
      tgtSel.insertAdjacentHTML("beforeend", '<option value="' + idx + '">' + Utils.escapeHtml(h || ("sütun " + idx)) + "</option>");
    });
    tgtSel.insertAdjacentHTML("beforeend", '<option value="__new">+ Yeni "tr" sütunu</option>');

    // Varsayım: "en" sütunu kaynak, "tr" hedef
    const enIdx = doc.header.findIndex((h) => /^en\b|^en$|english/i.test(h || ""));
    const trIdx = doc.header.findIndex((h) => /^tr\b|^tr$|turkish/i.test(h || ""));
    srcSel.value = enIdx >= 1 ? String(enIdx) : "1";
    tgtSel.value = trIdx >= 0 ? String(trIdx) : "__new";

    applyColumns();
    srcSel.onchange = applyColumns;
    // Hedef sütun değişimi mevcut çevirileri siler: dolu satır varken kullanıcı onayı iste.
    let prevTgtVal = tgtSel.value;
    tgtSel.onchange = () => {
      const filled = doc.entries.filter((e) => e.target && String(e.target).trim()).length;
      if (filled > 0 && !confirm("Hedef sütun değişince " + filled + " satırdaki mevcut çeviri, yeni sütunun içeriğiyle değişecek. Devam edilsin mi?")) {
        tgtSel.value = prevTgtVal;
        return;
      }
      prevTgtVal = tgtSel.value;
      applyColumns();
    };
  }

  function applyColumns() {
    const doc = state.doc;
    if (doc.kind !== "csv") return;
    const srcIdx = Number($("#source-col").value);
    const tgtVal = $("#target-col").value;
    const tgtIdx = tgtVal === "__new" ? -1 : Number(tgtVal);
    const prevTgt = typeof doc.tgtIdx === "number" ? doc.tgtIdx : null;
    const tgtChanged = prevTgt !== null && prevTgt !== tgtIdx;
    doc.srcIdx = srcIdx;
    doc.tgtIdx = tgtIdx;
    doc.tgtName = tgtVal === "__new" ? "tr" : (doc.header[tgtIdx] || "tr");
    for (const e of doc.entries) {
      e.source = e._cells[srcIdx] || "";
      // Hedef sütun değişmedikçe elle girilen / AI çevirileri hücre içeriğiyle ezilmez;
      // yalnız gerçekten sütun değişince (onaylı) yeni sütunun içeriği alınır.
      if (tgtChanged || prevTgt === null) {
        e.target = tgtIdx >= 0 && e._cells.length > tgtIdx ? (e._cells[tgtIdx] || "") : "";
      }
    }
    renderTable();
    scheduleSessionSave();
  }

  /* ---------- Tablo ---------- */
  function renderTable() {
    const doc = state.doc;
    if (!doc) return;
    const tbody = $("#table-body");
    tbody.innerHTML = "";
    doc.entries.forEach((e, idx) => {
      const tr = document.createElement("tr");
      tr.innerHTML =
        '<td>' + (idx + 1) + '</td>' +
        '<td><span class="key">' + Utils.escapeHtml(e.key || "") + '</span></td>' +
        '<td>' + Utils.escapeHtml(e.source || "") + '</td>' +
        '<td class="target-cell" data-idx="' + idx + '">' + Utils.escapeHtml(e.target || "") + '</td>' +
        '<td><span class="status pending" id="st-' + idx + '">bekliyor</span></td>';
      tbody.appendChild(tr);
    });
  }

  function setStatus(idx, kind, text) {
    const el = document.getElementById("st-" + idx);
    if (!el) return;
    el.className = "status " + kind;
    el.textContent = text;
  }

  /* ---------- API anahtarı saklama ---------- */
  const keyInput = $("#api-key");
  const saveKeyChk = $("#save-key");
  const stored = KeyStore.load();
  if (stored.key) {
    keyInput.value = stored.key;
    saveKeyChk.checked = stored.persisted; // Kalıcı kayıt yalnızca kullanıcının açık seçimiyle olur
  }
  try {
    const savedModel = localStorage.getItem("aide-model");
    if (savedModel) $("#model").value = savedModel;
    const savedProvider = localStorage.getItem("aide-provider");
    if (savedProvider && $("#provider").querySelector('option[value="' + savedProvider + '"]')) {
      $("#provider").value = savedProvider;
    }
    applyProviderUI();
    const savedCfAccount = localStorage.getItem("aide-cf-account");
    if (savedCfAccount) $("#cf-account").value = savedCfAccount;
    const savedCfProxy = localStorage.getItem("aide-cf-proxy");
    if (savedCfProxy) $("#cf-proxy").value = savedCfProxy;
  } catch (e) { void e; }

  // Varsayılan: yalnızca bu sekme (sessionStorage). Onay kutusu işaretliyse bu cihazda kalıcı.
  function persistKey() { KeyStore.save(keyInput.value.trim(), saveKeyChk.checked); }
  keyInput.addEventListener("change", persistKey);
  saveKeyChk.addEventListener("change", persistKey);
  const clearKeyBtn = $("#btn-clear-key");
  if (clearKeyBtn) {
    clearKeyBtn.addEventListener("click", () => {
      KeyStore.clear();
      keyInput.value = "";
      saveKeyChk.checked = false;
      keyInput.focus();
    });
  }

  $("#provider").addEventListener("change", () => applyProviderUI(true));

  /* Sağlayıcıya göre görünürlük: her sağlayıcı yalnızca kendi alanlarını gösterir.
     - nvidia (GitHub robotu): anahtar, model ve bağlantı alanları gizli; robot kartı görünür.
     - nvidia-worker / cloudflare: Worker adresi (ve Cloudflare'de Hesap ID); anahtar = Worker şifresi.
     - custom: özel adres; diğerleri: yalnızca anahtar ve model. */
  function applyProviderUI(persist) {
    const p = $("#provider").value;
    const isRobot = p === "nvidia";
    const isWorker = p === "nvidia-worker" || p === "cloudflare";
    const labelsByProvider = {
      "nvidia-worker": { key: "Proxy şifresi (PROXY_KEY)", proxy: "NVIDIA proxy (Worker) adresi" },
      cloudflare: { key: "Proxy şifresi (PROXY_KEY) veya API token", proxy: "Cloudflare proxy adresi (tarayıcıdan çağrı için önerilir)" }
    };
    const labels = labelsByProvider[p] || { key: "API anahtarı", proxy: "Proxy adresi" };
    $("#field-apikey").classList.toggle("hidden", isRobot);
    $("#key-note").classList.toggle("hidden", isRobot);
    $("#group-model").classList.toggle("hidden", isRobot);
    $("#custom-url-row").classList.toggle("hidden", p !== "custom");
    $("#cf-account-row").classList.toggle("hidden", p !== "cloudflare");
    $("#cf-proxy-row").classList.toggle("hidden", !isWorker);
    $("#api-key-label").textContent = labels.key;
    $("#cf-proxy-label").textContent = labels.proxy;
    $("#btn-models").classList.toggle("hidden", !(window.Translator && Translator.PROVIDERS[p] && Translator.PROVIDERS[p].modelsUrl));
    const prov = window.Translator && Translator.PROVIDERS[p];
    fillModelSuggestions(prov ? prov.suggestedModels || [] : []);
    $("#model-hint").textContent = prov ? "Varsayılan: " + prov.defaultModel : "";
    if (persist) { try { localStorage.setItem("aide-provider", p); } catch (e) { void e; } }
  }

  function fillModelSuggestions(ids) {
    const dl = $("#model-list");
    dl.innerHTML = "";
    for (const id of ids) {
      const opt = document.createElement("option");
      opt.value = id;
      dl.appendChild(opt);
    }
  }

  $("#btn-models").addEventListener("click", async () => {
    const apiKey = keyInput.value.trim();
    if (!apiKey) { notify("Model listesini çekmek için önce API anahtarınızı girin."); keyInput.focus(); return; }
    const btn = $("#btn-models");
    btn.disabled = true;
    try {
      const ids = await Translator.listModels({
        provider: $("#provider").value,
        baseUrl: $("#custom-url").value.trim(),
        apiKey
      });
      fillModelSuggestions(ids);
      $("#model-hint").textContent = ids.length + " model bulundu — listeden seçebilirsiniz.";
    } catch (err) {
      logMsg("err", "Model listesi alınamadı: " + (err && err.message ? err.message : String(err)));
      notify("Model listesi alınamadı: " + err.message);
    } finally {
      btn.disabled = false;
    }
  });

  $("#cf-account").addEventListener("change", () => {
    try { localStorage.setItem("aide-cf-account", $("#cf-account").value.trim()); } catch (e) { void e; }
  });
  $("#cf-proxy").addEventListener("change", () => {
    try { localStorage.setItem("aide-cf-proxy", $("#cf-proxy").value.trim()); } catch (e) { void e; }
  });
  // Cloudflare: proxy adresi varsa çağrı oraya gider; yoksa doğrudan Hesap ID gerekir.
  function cfProxyUrl() {
    const v = $("#cf-proxy").value.trim();
    if (v && !/^https:\/\//i.test(v)) throw new Error("Cloudflare proxy adresi https:// ile başlamalı.");
    return v;
  }

  $("#model").addEventListener("change", () => {
    try { localStorage.setItem("aide-model", $("#model").value); } catch (e) { void e; }
  });

  /* ---------- Çeviri ---------- */
  $("#btn-stop").addEventListener("click", stopTranslate);

  /* Önbellek bağlamı: çeviriyi etkileyen tüm ayarlar. Biri değişirse eski çeviriler kabul edilmez. */
  function translationCacheCtx() {
    return TranslationCache.contextKey({
      v: Translator.PROMPT_VERSION,
      tone: $("#tone").value,
      glossary: $("#glossary").value,
      maxLen: Number($("#max-len").value) || 0
    });
  }

  // Sınıflandırma (APK analizi) kararları için ayrı, kalıcı önbellek: yenilemeden sonra
  // aynı adaylar için AI'ye tekrar istek gitmesin.

  async function startTranslate() {
    const doc = state.doc;
    if (!doc || state.running) return;

    const provider = $("#provider").value;

    const apiKey = keyInput.value.trim();
    if (!apiKey) { notify("Çeviriye başlamak için Ayarlar'dan API anahtarınızı girin."); keyInput.focus(); return; }
    if (provider === "cloudflare" && !$("#cf-proxy").value.trim() && !/^[a-f0-9]{32}$/i.test($("#cf-account").value.trim())) {
      notify("Cloudflare proxy adresi ya da Hesap ID'si (32 karakter) girilmeli."); $("#cf-proxy").focus(); return;
    }
    if (provider === "nvidia-worker" && !$("#cf-proxy").value.trim()) {
      notify("NVIDIA için proxy (Worker) adresini girin."); $("#cf-proxy").focus(); return;
    }

    // Zaten çevrilmiş satırları atla (boş hedefler çevrilir)
    let pending = doc.entries.filter((e) => !e.target || !e.target.trim());
    const modelId = $("#model").value.trim() ||
      (window.Translator && Translator.PROVIDERS[provider] && Translator.PROVIDERS[provider].defaultModel) || "";

    // Kalıcı çeviri önbelleği: bu sağlayıcı+modelle daha önce çevrilmiş kaynaklar
    // API çağrısı olmadan kabul edilir — kesinti sonrası 0'dan başlanmaz.
    const cacheCtx = translationCacheCtx();
    if (pending.length && window.TranslationCache) {
      const srcs = pending.map((e) => e.source);
      const hits = TranslationCache.lookupMany(provider, modelId, srcs, cacheCtx);
      // Model değişmiş olsa da aynı bağlamda üretilmiş çeviriler kullanılır: ilerleme model farkı yüzünden sıfırlanmaz.
      if (TranslationCache.lookupAnyModel) {
        TranslationCache.lookupAnyModel(srcs.filter((s) => !hits.has(s)), cacheCtx).forEach((t, s) => hits.set(s, t));
      }
      if (hits.size) {
        const idxOfCache = new Map(doc.entries.map((e, i) => [e, i]));
        const maxLenNow = Number($("#max-len").value) || 0;
        pending = pending.filter((e) => {
          const t = hits.get(e.source);
          // Yalnızca QA'dan temiz çeviriler kabul edilir; şüpheli olan yeniden çevrilir.
          if (t == null || Translator.qaCheck(e.source, t, maxLenNow).length) return true;
          e.target = t;
          updateTargetCell(idxOfCache.get(e), t);
          setStatus(idxOfCache.get(e), "ok", "önbellekten");
          return false;
        });
        logMsg("info", "Önbellekten " + hits.size + " satır kabul edildi — API çağrısı gerekmedi.");
      }
    }
    if (!pending.length) { runQaOnly(); return; }

    state.running = true;
    state.abort = new AbortController();
    state.pauseRequested = false;
    state.run = { active: true, done: 0, total: pending.length, paused: false, reason: "" };
    saveRunFlag();
    $("#btn-stop").disabled = false;
    $("#progress-wrap").classList.remove("hidden");
    // indexOf yerine önceden kurulmuş harita: büyük dosyalarda O(n²) darboğaz olmasın.
    const idxOf = new Map(doc.entries.map((e, i) => [e, i]));
    pending.forEach((e) => setStatus(idxOf.get(e), "pending", "kuyrukta"));

    const batchSize = Math.max(1, Number($("#batch-size").value) || 8);
    const opts = {
      provider,
      baseUrl: provider === "custom" ? $("#custom-url").value.trim() : ((provider === "cloudflare" || provider === "nvidia-worker") ? cfProxyUrl() : ""),
      accountId: $("#cf-account").value.trim(),
      model: modelId,
      apiKey,
      glossary: $("#glossary").value,
      tone: $("#tone").value,
      maxLen: Number($("#max-len").value) || 0,
      signal: state.abort.signal
    };

    let done = 0;
    const total = pending.length;
    const t0 = Date.now();
    let rateLimitWaits = 0;
    logMsg("info", "Çeviri başladı: " + total + " satır · sağlayıcı=" + provider +
      " · model=" + (opts.model || "varsayılan"));

    try {
      for (let i = 0; i < pending.length; i += batchSize) {
        if (state.abort.signal.aborted) break;
        const batch = pending.slice(i, i + batchSize);
        batch.forEach((e) => setStatus(idxOf.get(e), "pending", "çevriliyor"));
        let results;
        try {
          results = await Translator.translateBatch(
            batch.map((e) => ({ i: idxOf.get(e), text: e.source })),
            opts
          );
        } catch (err) {
          if (err.name === "AbortError") break;
          console.error(err);
          const reason = (err && err.message) ? err.message : String(err || "bilinmeyen hata");
          if (err && err.name === "QuotaExhaustedError") {
            // Günlük kota: yeniden denemek işe yaramaz; çalışma durdurulur, çevrilen satırlar korunur.
            batch.forEach((e) => setStatus(idxOf.get(e), "err", "kota"));
            logMsg("err", reason);
            state.run.paused = true;
            state.run.reason = "Günlük kota doldu — yarın sıfırlanınca Devam et ile sürdürün veya başka bir sağlayıcı seçin.";
            appendProgress("Günlük kota doldu: geçici durduruldu — çevrilen satırlar korundu.");
            break;
          }
          const isRateLimit = (err && err.name === "RateLimitError") || /429|hız limiti/i.test(reason);
          if (isRateLimit) {
            // Hız limiti (dakika limiti): önce kendisi bekleyip sürdürsün — Retry-After
            // bilgisine uyar; bütçe (3 bekleme) bitince geçici durdurur, çevrilen
            // satırlar korunur ve Devam et ile kaldığı yerden sürer.
            const waitSec = Math.min(Math.max((err && err.retryAfterSec) || 60, 15), 120);
            if (rateLimitWaits < 3 && !state.abort.signal.aborted) {
              rateLimitWaits++;
              batch.forEach((e) => setStatus(idxOf.get(e), "pending", "hız limiti bekleniyor"));
              logMsg("warn", "Hız limiti (429): " + waitSec + " sn beklenip aynı batch yeniden denenecek (deneme " + rateLimitWaits + "/3).");
              appendProgress("Hız limiti: " + waitSec + " sn bekleniyor (deneme " + rateLimitWaits + "/3) — çevrilen satırlar korundu.");
              try { await waitWithSignal(waitSec * 1000, state.abort.signal); }
              catch (e) { break; }
              continue;
            }
            batch.forEach((e) => setStatus(idxOf.get(e), "err", "hız limiti"));
            logMsg("err", batch.length + " satır hız limiti nedeniyle çevrilemedi — beklemeler tükendi.");
            state.run.paused = true;
            state.run.reason = "Hız limiti (dakika limiti) — kısa bir bekleyişten sonra Devam et ile sürer.";
            appendProgress("Hız limiti: geçici durduruldu — çevrilen satırlar korundu.");
            break;
          }
          batch.forEach((e) => setStatus(idxOf.get(e), "err", "hata"));
          logMsg("err", batch.length + " satır çevrilemedi — sebep: " + reason);
          appendProgress("Hata: " + reason + " — devam ediliyor...");
          continue;
        }
        const cacheBatch = [];
        for (const r of results) {
          const e = doc.entries[r.i];
          e.target = r.translated;
          updateTargetCell(r.i, r.translated);
          // Uyarılı (ör. kaybolmuş yer tutucu) çeviri önbelleğe girmez: sonraki çalıştırmada yeniden denenir.
          if (window.TranslationCache && r.translated && r.translated.trim() && !r.warnings.length) {
            cacheBatch.push({ provider, model: modelId, source: e.source, translation: r.translated, ctx: cacheCtx });
          }
          if (r.warnings.length) setStatus(r.i, "warn", "uyarı: " + r.warnings[0]);
          else setStatus(r.i, "ok", "tamam");
        }
        if (window.TranslationCache && cacheBatch.length) {
          const saved = TranslationCache.putMany(cacheBatch);
          if (saved < cacheBatch.length) {
            logMsg("warn", "Önbelleğe " + (cacheBatch.length - saved) + " çeviri yazılamadı (depolama dolu olabilir): " +
              (TranslationCache.lastError() || "bilinmeyen hata") + ". Bu satırlar sonraki çalıştırmada yeniden çevrilir.");
          }
        }
        // Yalnızca gerçekten çevrilen satırlar sayılır; boş dönenler uyarıyla işaretlenir
        done += results.filter((r) => r.translated && r.translated.trim()).length;
        state.run.done = done;
        saveRunFlag();
        const pct = Math.round((done / total) * 100);
        $("#progress-bar").style.width = pct + "%";
        const rate = (done / ((Date.now() - t0) / 1000)).toFixed(1);
        appendProgress(done + "/" + total + " satır çevrildi (" + rate + " satır/sn)");
        scheduleSessionSave();
      }
    } finally {
      // Duraklatma (buton ya da hız limiti): 'active' kalır ki Devam et akışı
      // çevrilen satırları kabul edip kaldığı yerden sürebilsin.
      const paused = !!(state.pauseRequested || state.run.paused);
      state.run.active = paused;
      state.run.done = done;
      state.run.paused = paused;
      if (paused && !state.run.reason) state.run.reason = "Geçici olarak durduruldu — Devam et ile kaldığınız yerden sürdürün.";
      saveRunFlag();
      persistSession();
      state.pauseRequested = false;
      state.running = false;
      state.abort = null;
      $("#btn-stop").disabled = true;
      $("#btn-export-report").disabled = false;
      if (paused) {
        showResumeBanner(
          done + "/" + total + " satır çevrildi, " + Math.max(0, total - done) + " satır kaldı.",
          "Çeviri geçici durduruldu: " + done + "/" + total + " satır çevrildi. 'Devam et' derseniz çevrilen satırlar kabul edilir ve kaldığı yerden sürer."
        );
        appendProgress("Geçici durduruldu: " + done + "/" + total + " satır — " + state.run.reason);
      } else {
        hideResumeBanner();
        const dupMsgs = applyDuplicateWarnings(doc);
        logMsg("info", "Çeviri bitti: " + done + "/" + total + " satır işlendi. QA raporunu indirip uyarıları kontrol edin.");
        appendProgress("Bitti. QA raporunu indirip uyarıları kontrol edin." + (dupMsgs ? " (" + dupMsgs + " tekrar eden çeviri uyarısı)" : ""));
      }
    }
  }

  // Abort'lu bekleme: Duraklat'a basılırsa bekleme anında kesilir (AbortError).
  function waitWithSignal(ms, signal) {
    return new Promise((resolve, reject) => {
      let timer = null;
      const cleanup = () => { if (signal) signal.removeEventListener("abort", onAbort); };
      const onAbort = () => { if (timer) clearTimeout(timer); cleanup(); reject(new DOMException("Bekleme durduruldu", "AbortError")); };
      timer = setTimeout(() => { cleanup(); resolve(); }, ms);
      if (signal) {
        if (signal.aborted) { onAbort(); return; }
        signal.addEventListener("abort", onAbort);
      }
    });
  }

  /** Aynı çeviriyi farklı kaynaklarla paylaşan 'tamam' satırlarını uyarıyla işaretler; satır sayısını döner. */
  function applyDuplicateWarnings(doc) {
    const dups = Translator.findDuplicateTargets(doc.entries);
    dups.forEach((msg, idx) => {
      const el = document.getElementById("st-" + idx);
      if (el && el.classList.contains("ok")) setStatus(idx, "warn", "uyarı: " + msg);
    });
    if (dups.size) logMsg("warn", dups.size + " satır aynı çeviriyi farklı kaynaklarla paylaşıyor — QA raporundan kontrol edin.");
    return dups.size;
  }

  // APK analizi: AI aday metinleri seçer; ardından aynı çeviri motoru çalışır.
  window.ApkTranslationBridge = {
    async translateRows(rows, filename) {
      if (!Array.isArray(rows) || !rows.length) return false;
      if (state.running) {
        logMsg("warn", "Başka bir çeviri devam ettiği için APK metinleri yüklenemedi.");
        return false;
      }
      const fields = [
        "key", "source", "target", "source_path", "object_type",
        "field_path", "asset_name", "candidate_kind", "category", "confidence", "reason"
      ];
      state.doc = {
        kind: "apk",
        entries: rows.map((row, idx) => ({
          id: "apk-" + idx,
          key: row.key || ("satir-" + (idx + 1)),
          source: String(row.source || ""),
          target: String(row.target || ""),
          sourcePath: String(row.sourcePath || row.source_path || ""),
          objectType: String(row.objectType || row.object_type || ""),
          fieldPath: String(row.fieldPath || row.field_path || ""),
          assetName: String(row.assetName || row.asset_name || ""),
          candidateKind: String(row.candidateKind || row.candidate_kind || ""),
          category: String(row.category || ""),
          confidence: row.confidence == null ? "" : String(row.confidence),
          reason: String(row.reason || "")
        }))
      };
      state.filename = (filename || "oyun.apk").replace(/\.apk$/i, "") + ".csv";
      const csvRows = [fields.join(",")].concat(state.doc.entries.map((entry) => [
        entry.key, entry.source, entry.target, entry.sourcePath, entry.objectType,
        entry.fieldPath, entry.assetName, entry.candidateKind, entry.category,
        entry.confidence, entry.reason
      ].map((value) => Parsers.csvEscape(value)).join(",")));
      state.rawText = csvRows.join("\r\n");
      $("#file-info").classList.remove("hidden");
      $("#file-info").textContent = state.filename + " · AI tarafından seçilen APK metinleri · " + rows.length + " satır";
      $("#table-wrap").classList.remove("hidden");
      $("#btn-export").disabled = false;
      $("#btn-export-report").disabled = true;
      renderTable();
      scheduleSessionSave();
      logMsg("info", "AI'nın seçtiği APK metinleri çeviri tablosuna aktarıldı: " + rows.length + " satır.");
      await startTranslate();
      rows.forEach((row, idx) => {
        if (state.doc && state.doc.entries[idx]) row.target = state.doc.entries[idx].target;
      });
      return true;
    },

    async analyzeAndTranslateRows(candidates, filename, onProgress) {
      classifyCtl = new AbortController();
      $("#btn-stop").disabled = false;
      try {
        return await this._classifyRows(candidates, filename, onProgress, classifyCtl.signal);
      } finally {
        classifyCtl = null;
        $("#btn-stop").disabled = true;
      }
    },

    async _classifyRows(candidates, filename, onProgress, signal) {
      if (!Array.isArray(candidates) || !candidates.length) {
        return { rows: [], candidateCount: 0, keptCount: 0 };
      }
      if (state.running) throw new Error("Başka bir AI çevirisi devam ediyor. Önce onu durdurun.");
      const provider = $("#provider").value;
      const apiKey = keyInput.value.trim();
      if (provider === "nvidia") throw new Error("NVIDIA GitHub robotu APK analizi yapmaz. APK için \"NVIDIA — Cloudflare Worker üzerinden\" seçeneğini veya başka bir sağlayıcıyı seçin.");
      if (!apiKey) throw new Error("AI analizi için Çeviriye başlamak için Ayarlar'dan API anahtarınızı girin. Ayarlar bölümünden anahtarınızı girin.");

      const opts = {
        provider,
        baseUrl: provider === "custom" ? $("#custom-url").value.trim() : ((provider === "cloudflare" || provider === "nvidia-worker") ? cfProxyUrl() : ""),
        accountId: $("#cf-account").value.trim(),
        model: $("#model").value.trim(),
        apiKey,
        signal
      };
      const analysisModel = await Translator.resolveAnalysisModel(opts);
      opts.model = analysisModel;
      const batchSize = 20;
      const accepted = [];
      let processed = 0;

      for (let offset = 0; offset < candidates.length; offset += batchSize) {
        if (signal && signal.aborted) throw new DOMException("AI analizi durduruldu", "AbortError");
        const batch = candidates.slice(offset, offset + batchSize);
        const items = batch.map((row) => ({
          text: row.source,
          resourcePath: row.sourcePath || row.source_path || "",
          objectType: row.objectType || row.object_type || "",
          fieldPath: row.fieldPath || row.field_path || "",
          assetName: row.assetName || row.asset_name || "",
          candidateKind: row.candidateKind || row.candidate_kind || ""
        }));
        // Önbellekteki kararlar kullanılır; yalnızca bilinmeyen adaylar AI'ye gönderilir.
        const cacheIds = items.map((it) => TranslationCache.contextKey(it));
        const cached = await ClsStore.getMany(analysisModel, Translator.CLASSIFY_VERSION, cacheIds);
        const decisionsAll = new Array(items.length).fill(null);
        const missing = [];
        cacheIds.forEach((id, i) => {
          const raw = cached.get(id);
          let parsed = null;
          if (raw) { try { parsed = JSON.parse(raw); } catch (e) { parsed = null; } }
          if (parsed) decisionsAll[i] = parsed; else missing.push(i);
        });
        if (missing.length) {
          const fresh = await Translator.classifyGameTextBatch(missing.map((i) => items[i]), opts);
          const toStore = [];
          missing.forEach((i, k) => {
            const d = fresh && fresh[k];
            if (!d) return;
            decisionsAll[i] = d;
            toStore.push({ provider: "cls", model: analysisModel, source: cacheIds[i],
              translation: JSON.stringify(d), ctx: Translator.CLASSIFY_VERSION });
          });
          if (toStore.length) await ClsStore.putMany(analysisModel, Translator.CLASSIFY_VERSION, toStore.map((x) => ({ id: x.source, value: x.translation })));
        }
        const decisions = decisionsAll;
        logMsg("info", "Sınıflandırma: " + (batch.length - missing.length) + " karar önbellekten, " + missing.length + " AI'ye gönderildi.");

        decisions.forEach((decision, index) => {
          const candidate = batch[index];
          if (!candidate || !decision || !decision.keep || decision.confidence < 0.60) return;
          accepted.push(Object.assign({}, candidate, {
            target: "",
            category: decision.category,
            confidence: decision.confidence.toFixed(3),
            reason: decision.reason
          }));
        });
        processed += batch.length;
        if (typeof onProgress === "function") {
          onProgress({
            processed,
            total: candidates.length,
            accepted: accepted.length,
            model: analysisModel
          });
        }
      }

      logMsg("info", "AI APK metin analizi tamamlandı: " + accepted.length + "/" + candidates.length +
        " aday kabul edildi · analiz modeli=" + analysisModel);
      if (accepted.length) {
        await window.ApkTranslationBridge.translateRows(accepted, filename);
      }
      return {
        rows: accepted,
        candidateCount: candidates.length,
        keptCount: accepted.length,
        analysisModel
      };
    }
  };

  function stopTranslate() {
    // Geçici durdurma: abort yalnızca döngüyü kılar; 'active' durumu finally'de
    // korunur ve çevrilen satırlarla Devam et mümkün olur.
    state.pauseRequested = true;
    if (state.abort) state.abort.abort();
    if (classifyCtl) classifyCtl.abort();
  }

  function updateTargetCell(idx, value) {
    const td = document.querySelector('.target-cell[data-idx="' + idx + '"]');
    if (td) td.textContent = value;
  }

  function appendProgress(text) {
    $("#progress-text").textContent = text;
  }

  /** Manuel mod veya zaten dolu hedefler: yalnızca QA çalıştır. */
  function runQaOnly() {
    const doc = state.doc;
    const maxLen = Number($("#max-len").value) || 0;
    let warn = 0, ok = 0, empty = 0;
    doc.entries.forEach((e, idx) => {
      if (!e.target || !e.target.trim()) { setStatus(idx, "pending", "boş"); empty++; return; }
      const w = Translator.qaCheck(e.source, e.target, maxLen);
      if (w.length) { setStatus(idx, "warn", "uyarı: " + w[0]); warn++; }
      else { setStatus(idx, "ok", "tamam"); ok++; }
    });
    const dupCount = applyDuplicateWarnings(doc);
    $("#progress-wrap").classList.remove("hidden");
    $("#progress-bar").style.width = "100%";
    appendProgress("QA: " + ok + " tamam · " + warn + " uyarı · " + empty + " boş" +
      (dupCount ? " · " + dupCount + " tekrar eden çeviri" : ""));
    logMsg(warn > 0 || dupCount > 0 ? "warn" : "info", "QA bitti: " + ok + " tamam · " + warn + " uyarı · " + empty + " boş" +
      (dupCount ? " · " + dupCount + " tekrar eden çeviri" : ""));
    $("#btn-export-report").disabled = false;
  }

  /* ---------- Ek Uyumu ---------- */
  const suffixWord = $("#suffix-word");
  suffixWord.addEventListener("input", renderSuffix);
  $("#suffix-proper").addEventListener("change", renderSuffix);

  function renderSuffix() {
    const word = suffixWord.value.trim();
    const box = $("#suffix-results");
    if (!word) { box.classList.add("hidden"); return; }
    box.classList.remove("hidden");
    const proper = $("#suffix-proper").checked;
    const rows = TurkishSuffix.allCases(word, { proper });
    const tbody = $("#suffix-body");
    tbody.innerHTML = "";
    rows.forEach((r) => {
      const tr = document.createElement("tr");
      tr.innerHTML =
        '<td>' + Utils.escapeHtml(r.label) + '</td>' +
        '<td><strong>' + Utils.escapeHtml(r.result) + '</strong></td>' +
        '<td><button data-copy="' + Utils.escapeHtml(r.result) + '">kopyala</button></td>';
      tbody.appendChild(tr);
    });
    tbody.querySelectorAll("button[data-copy]").forEach((btn) => {
      btn.addEventListener("click", () => {
        navigator.clipboard.writeText(btn.dataset.copy).catch(() => {});
        btn.textContent = "✓";
        setTimeout(() => { btn.textContent = "kopyala"; }, 900);
      });
    });
  }

  /* ---------- NVIDIA Actions robotu akışı ---------- */
  const ROBOT_REPO = "revan44555/Ai-dil-Ekleme";
  const ROBOT_BRANCH = "main";
  let robotTimer = null;
  let robotDelay = 30000;

  function robotStatus(text) {
    const el = $("#robot-status");
    if (el) el.textContent = text;
  }

  function showRobotLink(url) {
    const el = $("#robot-link");
    if (!el) return;
    el.href = url;
    el.classList.remove("hidden");
  }

  function hideRobotLink() {
    const el = $("#robot-link");
    if (el) el.classList.add("hidden");
  }

  const ROBOT_WATCH_KEY = "robot-watch";

  function saveRobotWatch(name, sinceIso, polls) {
    try {
      localStorage.setItem(ROBOT_WATCH_KEY, JSON.stringify({ name: name, since: sinceIso, polls: polls, t: Date.now() }));
    } catch (e) { /* özel mod */ }
  }

  function clearRobotWatch() {
    try { localStorage.removeItem(ROBOT_WATCH_KEY); } catch (e) { /* özel mod */ }
  }

  function loadRobotWatch() {
    try { return JSON.parse(localStorage.getItem(ROBOT_WATCH_KEY) || "null"); }
    catch (e) { return null; }
  }

  function startRobot(name, resume) {
    const since = (resume && resume.since) || new Date(Date.now() - 120000).toISOString();
    let polls = (resume && resume.polls) || 0;
    const uploadUrl = Utils.robotUploadUrl(ROBOT_REPO, ROBOT_BRANCH, "ceviri/girdi", name);
    if (!resume) window.open(uploadUrl, "_blank", "noopener");
    showRobotLink(uploadUrl);
    robotStatus(resume
      ? "Sayfa yenilendi — " + name + " için izleme kaldığı yerden devam ediyor. Bu sekmeyi açık tutun."
      : "1) GitHub sayfası açılmadıysa alttaki bağlantıya dokunun — dosyayı oraya sürükleyip 'Commit changes' düğmesine basın. 2) Bu sekmeyi açık tutun — robotu buradan izliyorum...");
    if (robotTimer) clearTimeout(robotTimer);
    robotDelay = 30000;
    logMsg("info", "Robot akışı başladı: " + name + (resume ? " (yenileme sonrası devam)" : ""));
    const isResume = !!resume;
    async function robotCheck() {
      polls++;
      saveRobotWatch(name, since, polls);
      if (polls > 30) {
        clearTimeout(robotTimer); robotTimer = null;
        hideRobotLink();
        clearRobotWatch();
        robotStatus("Robot 15 dakikadır bitmedi — GitHub'daki Actions sekmesinden kontrol edin.");
        logMsg("warn", "Robot izleme 15 dakikada bitmedi, durduruldu.");
        return;
      }
      try {
        // Dosya düzeyinde filtre: yalnızca bu dosyaya dokunan commit'ler döner; klasördeki başka
        // dosyaların commit'leri bu kontrolü şaşırtmaz (eski hata: yalnızca en yeni commit'e bakılıyordu).
        const res = await fetch(Utils.robotCommitsUrl(ROBOT_REPO, ROBOT_BRANCH, "ceviri/cikti/" + name, since));
        if (!res.ok) {
          if (res.status === 403 || res.status === 429) {
            throw new Error("HTTP " + res.status + " — GitHub API hız limiti doldu (anahtarsız istek saate 60 ile sınırlı); bekleniyor");
          }
          throw new Error("HTTP " + res.status);
        }
        const commits = await res.json();
        const waiting = () => {
          const dk = Math.floor((polls - 1) / 2);
          robotStatus((isResume ? "Sayfa yenilendi — izleme devam ediyor. " : "") +
            "Robot çalışıyor... (" + dk + " dk) — dosyayı GitHub'a bırakıp Commit'e bastıysanız beklemeye devam edin.");
        };
        if (Array.isArray(commits) && commits.length) {
          robotStatus("Robot çeviriyi bitirdi — dosyanız indiriliyor...");
          const fres = await fetch(Utils.robotRawUrl(ROBOT_REPO, ROBOT_BRANCH, "ceviri/cikti", name));
          if (!fres.ok) throw new Error("HTTP " + fres.status);
          const text = await fres.text();
          if (!text.trim()) throw new Error("çıktı dosyası boş");
          clearTimeout(robotTimer); robotTimer = null;
          hideRobotLink();
          clearRobotWatch();
          Utils.download(name, text, "text/csv");
          robotStatus("✅ Çevirin hazır — " + name + " indirildi (repo kopyası: ceviri/cikti/" + name + ").");
          logMsg("info", "Robot çevirisi indirildi: " + name);
          return;
        } else {
          waiting();
        }
        robotDelay = 30000;
      } catch (err) {
        robotStatus("Durum kontrolü başarısız (" + err.message + ") — tekrar denenecek.");
        logMsg("err", "Robot durum kontrolü başarısız — sebep: " + err.message);
        // Hata üst üste gelirse yoklama aralığını yumuşak biçimde artır (30 sn → en çok 120 sn):
        // anahtarsız GitHub API kotası (60 istek/saat) erken tükenmesin.
        robotDelay = Math.min(robotDelay * 2, 120000);
      }
      scheduleRobot();
    }
    function scheduleRobot() {
      robotTimer = setTimeout(() => { robotTimer = null; robotCheck(); }, robotDelay);
    }
    robotCheck();
  }

  (function resumeRobotWatch() {
    const w = loadRobotWatch();
    if (!w || !w.name || !w.since) return;
    if (Date.now() - (w.t || 0) > 15 * 60 * 1000) { clearRobotWatch(); return; }
    startRobot(w.name, w);
  })();

  $("#btn-robot").addEventListener("click", () => {
    if (state.doc && state.filename && /\.csv$/i.test(state.filename)) {
      robotStatus(state.filename + " robot için hazır — GitHub sayfası açılıyor...");
      startRobot(state.filename);
      return;
    }
    robotStatus("CSV dosyanızı seçin — siteye yüklemeniz gerekmez, dosya cihazınızda kalır.");
    $("#robot-file").click();
  });

  $("#robot-file").addEventListener("change", () => {
    const file = $("#robot-file").files[0];
    $("#robot-file").value = "";
    if (!file) return;
    if (!/\.csv$/i.test(file.name)) { notify("GitHub robotu yalnızca .csv dosyalarını çevirir. Lütfen bir CSV seçin."); return; }
    startRobot(file.name);
  });

  /* ---------- Ara kayıt yükleme ----------
     Daha önce indirilen ara kayıt CSV'si (dolu hedef sütunlu) kaldığı yerden devam ettirir.
     Tarayıcıdaki önbelleğe bağlı değildir: dosya hangi cihazda/AI'da olursa olsun aynı sonucu verir. */
  $("#btn-progress-load").addEventListener("click", () => {
    if (state.running) { alert("Çeviri sürerken ara kayıt yüklenemez. Önce duraklatın."); return; }
    $("#progress-file").click();
  });
  $("#progress-file").addEventListener("change", async () => {
    const file = $("#progress-file").files[0];
    $("#progress-file").value = "";
    if (!file) return;
    try {
      const text = await file.text();
      state.doc = Parsers.detectAndParse(file.name, text);
      state.filename = file.name;
      state.rawText = text;
      setupColumns();
      // Ara kayıt dosyaları "source"/"target" sütunlarını kullanır; genel "en/tr" varsayımını geçersiz kılın.
      const hdr = state.doc.header.map((h) => String(h || "").trim().toLowerCase());
      const si = hdr.indexOf("source"), ti = hdr.indexOf("target");
      if (si >= 0) $("#source-col").value = String(si);
      if (ti >= 0) $("#target-col").value = String(ti);
      if (state.doc.kind === "csv") applyColumns();
      renderTable();
      state.doc.entries.forEach((e, i) => { if (e.target && e.target.trim()) setStatus(i, "ok", "tamam"); });
      const filled = state.doc.entries.filter((e) => e.target && e.target.trim()).length;
      $("#table-wrap").classList.remove("hidden");
      $("#file-info").classList.remove("hidden");
      $("#file-info").innerHTML =
        "📄 <strong>" + Utils.escapeHtml(file.name) + "</strong> · " +
        state.doc.kind.toUpperCase() + " · " + state.doc.entries.length + " satır · " + filled + " çevrili (ara kayıttan yüklendi)";
      $("#btn-export").disabled = false;
      $("#btn-export-report").disabled = filled === 0;
      logMsg("info", "Ara kayıt yüklendi: " + file.name + " · " + state.doc.entries.length + " satır · " +
        filled + " çevrili, " + (state.doc.entries.length - filled) + " satır kaldı.");
    } catch (err) {
      alert("Ara kayıt okunamadı: " + (err && err.message ? err.message : String(err)));
    }
  });

  /* ---------- Dışa aktarma ---------- */
  $("#btn-export").addEventListener("click", () => {
    const doc = state.doc;
    if (!doc) return;

    if (doc.kind === "csv") {
      const tgtIdx = doc.tgtIdx;
      const name = doc.tgtName || "tr";
      if (tgtIdx < 0) {
        doc.header.push(name);
        const newIdx = doc.header.length - 1;
        for (const e of doc.entries) {
          while (e._cells.length < newIdx) e._cells.push("");
          e._cells.push(e.target || "");
          doc.rows[e._row] = e._cells;
        }
        doc.rows[0] = doc.header.slice();
        doc.rows.forEach((row) => { while (row.length < doc.header.length) row.push(""); });
      } else {
        for (const e of doc.entries) {
          while (e._cells.length <= tgtIdx) e._cells.push("");
          e._cells[tgtIdx] = e.target || "";
          doc.rows[e._row] = e._cells;
        }
      }
      // BOM: Excel UTF-8 CSV'yi BOM olmadan bozuk gösterir (Türkçe karakterler için kritik).
      Utils.download(Utils.baseName(state.filename) + "-tr.csv", "\uFEFF" + Parsers.exportCsvDoc(doc), "text/csv;charset=utf-8");
    } else if (doc.kind === "apk") {
      const fields = ["key", "source", "target", "source_path", "object_type", "field_path", "asset_name", "candidate_kind", "category", "confidence", "reason"];
      const lines = [fields.join(",")].concat(doc.entries.map((e) => [
        e.key || "", e.source || "", e.target || "", e.sourcePath || "", e.objectType || "",
        e.fieldPath || "", e.assetName || "", e.candidateKind || "", e.category || "",
        e.confidence || "", e.reason || ""
      ].map((v) => Parsers.csvEscape(v)).join(",")));
      Utils.download(Utils.baseName(state.filename) + "-tr.csv", "\uFEFF" + lines.join("\r\n"), "text/csv;charset=utf-8");
    } else if (doc.kind === "xliff") {
      Utils.download(Utils.baseName(state.filename) + "-tr.xliff", Parsers.exportXliffDoc(doc), "application/xml");
    } else if (doc.kind === "po") {
      Utils.download(Utils.baseName(state.filename) + "-tr.po", Parsers.exportPoDoc(doc), "text/x-gettext-translation");
    }
  });

  $("#btn-export-report").addEventListener("click", () => {
    const doc = state.doc;
    if (!doc) return;
    const maxLen = Number($("#max-len").value) || 0;
    const lines = ["satir,anahtar,durum,uyarilar"];
    doc.entries.forEach((e, idx) => {
      const stEl = document.getElementById("st-" + idx);
      const status = stEl ? stEl.textContent : "";
      const w = (!e.target || !e.target.trim())
        ? "bos"
        : Translator.qaCheck(e.source, e.target, maxLen).join(" | ");
      lines.push([idx + 1, e.key || "", status, w].map((v) => Parsers.csvEscape(v)).join(","));
    });
    Utils.download(Utils.baseName(state.filename) + "-qa-raporu.csv", "\uFEFF" + lines.join("\r\n"), "text/csv;charset=utf-8");
  });
})();
