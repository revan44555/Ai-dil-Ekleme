/* Sayfa yapıştırma kodu: yan menü (drawer), sağlayıcı görünümü ve model seçici.
   js/app.js'ten sonra yüklenir; satır içi kopyalarla sapma olmasın diye dosyaladır. */
(function () {
  var root = document.documentElement;
  var drawer = document.getElementById("drawer");
  var overlay = document.getElementById("drawer-overlay");
  var menuBtn = document.getElementById("btn-menu");
  var closeBtn = document.getElementById("drawer-close");
  var settingsBtn = document.getElementById("btn-settings");
  var main = document.getElementById("main");
  var header = document.querySelector(".site-header");
  var footer = document.querySelector(".site-footer");

  /* ---------- Menü ---------- */
  function setInert(on) {
    [main, header, footer].forEach(function (el) { if (el) { if (on) el.setAttribute("inert", ""); else el.removeAttribute("inert"); } });
  }
  function markCurrent() {
    var active = document.querySelector(".tab-panel.active");
    var name = active ? active.id.replace("tab-", "") : "";
    document.querySelectorAll(".drawer-link").forEach(function (b) {
      if (b.dataset.page === name) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
    if (settingsBtn) {
      if (name === "settings") settingsBtn.setAttribute("aria-current", "page"); else settingsBtn.removeAttribute("aria-current");
    }
  }
  function openMenu() {
    markCurrent();
    drawer.classList.add("open"); overlay.classList.add("open");
    drawer.setAttribute("aria-hidden", "false"); overlay.setAttribute("aria-hidden", "false");
    menuBtn.setAttribute("aria-expanded", "true"); menuBtn.setAttribute("aria-label", "Menüyü kapat");
    root.classList.add("menu-open"); setInert(true);
    var first = drawer.querySelector(".drawer-link[aria-current='page']") || drawer.querySelector(".drawer-link");
    setTimeout(function () { if (first) first.focus(); }, 60);
  }
  function closeMenu(returnFocus) {
    if (!drawer.classList.contains("open")) return;
    drawer.classList.remove("open"); overlay.classList.remove("open");
    drawer.setAttribute("aria-hidden", "true"); overlay.setAttribute("aria-hidden", "true");
    menuBtn.setAttribute("aria-expanded", "false"); menuBtn.setAttribute("aria-label", "Menüyü aç");
    root.classList.remove("menu-open"); setInert(false);
    if (returnFocus !== false) menuBtn.focus();
  }
  menuBtn.addEventListener("click", function () {
    drawer.classList.contains("open") ? closeMenu() : openMenu();
  });
  closeBtn.addEventListener("click", function () { closeMenu(); });
  overlay.addEventListener("click", function () { closeMenu(); });
  document.addEventListener("keydown", function (e) {
    if (!drawer.classList.contains("open")) return;
    if (e.key === "Escape") { closeMenu(); return; }
    if (e.key === "Tab") { // odak menü dışına kaçmasın
      var items = Array.prototype.slice.call(drawer.querySelectorAll("button, a[href]"));
      if (!items.length) return;
      var first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });
  // Menüden bir sayfa seçilince menü kapansın (sayfa geçişi app.js'te yapılır)
  drawer.querySelectorAll("[data-goto]").forEach(function (el) {
    el.addEventListener("click", function () { closeMenu(false); markCurrent(); });
  });
  // Sayfa adı dışından yapılan geçişlerde (ayarlar düğmesi, ana sayfa linkleri) vurgu güncellensin
  var obs = new MutationObserver(markCurrent);
  document.querySelectorAll(".tab-panel").forEach(function (p) { obs.observe(p, { attributes: true, attributeFilter: ["class"] }); });
  markCurrent();

  /* Ayarlar düğmesi bir menü açıkken de çalışsın: önce menüyü kapat */
  settingsBtn.addEventListener("click", function () { closeMenu(false); });
  document.querySelectorAll(".brand, .legal-popup [data-goto], .site-footer [data-goto], main [data-goto]").forEach(function (el) {
    el.addEventListener("click", function () { closeMenu(false); });
  });

  /* ---------- Tema ---------- */
  function applyTheme(choice) {
    if (choice === "light" || choice === "dark") root.setAttribute("data-theme", choice);
    else { root.removeAttribute("data-theme"); choice = "system"; }
    try { if (choice === "system") localStorage.removeItem("aide-theme"); else localStorage.setItem("aide-theme", choice); } catch (e) { /* özel mod */ }
    document.querySelectorAll("[data-theme-choice]").forEach(function (b) {
      b.setAttribute("aria-checked", b.dataset.themeChoice === choice ? "true" : "false");
    });
  }
  document.querySelectorAll("[data-theme-choice]").forEach(function (b) {
    b.addEventListener("click", function () { applyTheme(b.dataset.themeChoice); });
  });
  var saved = null;
  try { saved = localStorage.getItem("aide-theme"); } catch (e) { /* yok say */ }
  applyTheme(saved === "light" || saved === "dark" ? saved : "system");

  /* Esc, menü kapalıyken de tema/ayar için bir şey yapmaz; yalnızca menüyü kapatır */
})();

(function () {
  var sel = document.getElementById("provider");
  var saved = null;
  try { saved = localStorage.getItem("aide-provider"); } catch (e) { /* yok say */ }
  if (saved === "nvidia") sel.value = "nvidia";

  function show(id, on) { var el = document.getElementById(id); if (el) el.classList.toggle("hidden", !on); }

  function render() {
    var p = sel.value, isN = p === "nvidia";
    // Çeviri sayfası: NVIDIA'da dosya yükleme ve yerel çeviri yerine robot kartı
    show("card-upload", !isN);
    show("card-translate", !isN);
    show("card-robot", isN);
    // Ayarlar: NVIDIA'da anahtar/model alanları gerekmez (robot GitHub secret kullanır)
    show("field-apikey", !isN);
    show("key-note", !isN);
    show("group-model", !isN);
    show("nvidia-note", isN);
    // Çeviri kartında hangi sağlayıcı/model kullanılacağı
    var prov = window.Translator && window.Translator.PROVIDERS && window.Translator.PROVIDERS[p];
    var name = sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].text.split(" — ")[0] : p;
    document.getElementById("run-provider").textContent = name;
    var chosen = (document.getElementById("model").value || "").trim();
    var runModel = document.getElementById("run-model");
    if (isN) { runModel.textContent = "NVIDIA Riva (Actions robotu)"; }
    else if (chosen) { runModel.textContent = chosen; }
    else { runModel.textContent = prov ? prov.defaultModel + " (varsayılan)" : "—"; }
    document.querySelector(".runinfo .label-model") && (document.querySelector(".runinfo .label-model").textContent = chosen ? "Model" : "Varsayılan model");
  }

  sel.addEventListener("change", function () { setTimeout(render, 0); });
  document.getElementById("model").addEventListener("input", render);
  document.getElementById("model").addEventListener("change", render);
  render();
  if (saved === "nvidia") sel.dispatchEvent(new Event("change"));
})();

(function () {
  var input = document.getElementById("model");
  var dl = document.getElementById("model-list");
  var box = document.getElementById("model-items");
  var filter = document.getElementById("model-filter");
  var empty = document.getElementById("model-pick-empty");
  var sel = document.getElementById("provider");
  var selEl = document.getElementById("model-selected");

  function allModels() {
    return Array.prototype.map.call(dl.querySelectorAll("option"), function (o) { return o.value; });
  }
  function currentDefault() {
    var p = sel.value;
    var prov = window.Translator && window.Translator.PROVIDERS && window.Translator.PROVIDERS[p];
    return prov ? prov.defaultModel : "";
  }
  function render() {
    var q = (filter.value || "").toLowerCase().trim();
    var list = allModels().filter(function (m) { return !q || m.toLowerCase().indexOf(q) !== -1; });
    var def = currentDefault();
    box.innerHTML = "";
    list.forEach(function (m) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "model-item" + (m === input.value ? " is-on" : "");
      b.setAttribute("role", "option");
      b.setAttribute("aria-selected", m === input.value ? "true" : "false");
      b.dataset.model = m;
      var name = document.createElement("span");
      name.className = "model-id";
      name.textContent = m;
      b.appendChild(name);
      if (m === def) {
        var tag = document.createElement("span");
        tag.className = "model-tag";
        tag.textContent = "varsayılan";
        b.appendChild(tag);
      }
      b.addEventListener("click", function () {
        input.value = m;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
        render();
      });
      box.appendChild(b);
    });
    var cur = (input.value || "").trim();
    selEl.textContent = cur ? "Seçili model: " + cur : "Model seçilmedi — sağlayıcının varsayılanı kullanılır.";
    empty.classList.toggle("hidden", allModels().length > 0);
    box.classList.toggle("hidden", allModels().length === 0);
    filter.parentElement.querySelector("input").classList.toggle("hidden", allModels().length === 0);
  }

  filter.addEventListener("input", render);
  input.addEventListener("input", render);
  // app.js datalist'i her sağlayıcı değişiminde ve model çekiminde yeniden doldurur
  new MutationObserver(render).observe(dl, { childList: true });
  sel.addEventListener("change", function () {
    setTimeout(function () {
      var list = allModels();
      var v = (input.value || "").trim();
      // Yeni sağlayıcının listesinde olmayan eski model adını temizle
      if (v && list.length && list.indexOf(v) === -1) {
        input.value = "";
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }
      render();
    }, 0);
  });
  render();
})();
