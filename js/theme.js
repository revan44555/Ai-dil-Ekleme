/* Tema: tek kaynak. <head> içinde eşzamanlı yüklenir (yanıp sönme olmasın).
   Seçim: "system" | "light" | "dark" (localStorage: aide-theme; "system" için kayıt yoktur).
   <html data-theme="light|dark"> HER ZAMAN çözülmüş değeri taşır; "sistem" seçiliyse cihaz
   teması izlenir ve data-theme-mode="system" yazılır. Böylece CSS'te koyu tema tek blokta durur. */
(function () {
  "use strict";
  var root = document.documentElement;
  var mq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  var mode = "system";

  function readSaved() {
    try {
      var t = localStorage.getItem("aide-theme");
      return t === "light" || t === "dark" ? t : "system";
    } catch (e) { return "system"; }
  }
  function resolve(m) { return m === "system" ? (mq && mq.matches ? "dark" : "light") : m; }
  function paint() {
    root.setAttribute("data-theme-mode", mode);
    root.setAttribute("data-theme", resolve(mode));
  }
  function set(choice) {
    mode = choice === "light" || choice === "dark" ? choice : "system";
    try {
      if (mode === "system") localStorage.removeItem("aide-theme");
      else localStorage.setItem("aide-theme", mode);
    } catch (e) { /* özel mod: yalnızca bu oturum */ }
    paint();
    return mode;
  }

  mode = readSaved();
  paint();
  if (mq) {
    var onChange = function () { if (mode === "system") paint(); };
    if (mq.addEventListener) mq.addEventListener("change", onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }

  window.AideTheme = { get mode() { return mode; }, set: set };
})();
