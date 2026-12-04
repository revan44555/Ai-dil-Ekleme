/* AI Dil Ekleme — yeni site: tema, kaydırma animasyonu, canlı demolar.
   Hiçbir ağ isteği yapılmaz; demolar tamamen tarayıcıda çalışır. */
(function () {
  "use strict";

  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => Array.from(root.querySelectorAll(s));

  /* ---------- Tema: sistem → açık → koyu ---------- */
  const THEMES = ["system", "light", "dark"];
  const LABELS = { system: "Sistem", light: "Açık", dark: "Koyu" };
  const root = document.documentElement;
  const themeBtn = $("#theme");
  const themeLabel = $("#theme-label");

  function applyTheme(t) {
    if (t === "light" || t === "dark") root.setAttribute("data-theme", t);
    else root.removeAttribute("data-theme");
    themeLabel.textContent = LABELS[t];
    themeBtn.setAttribute("aria-label", "Tema: " + LABELS[t] + ". Değiştirmek için basın.");
  }
  let current = "system";
  try { current = localStorage.getItem("aide-theme") || "system"; } catch (e) { /* özel mod */ }
  if (!THEMES.includes(current)) current = "system";
  applyTheme(current);

  themeBtn.addEventListener("click", () => {
    current = THEMES[(THEMES.indexOf(current) + 1) % THEMES.length];
    applyTheme(current);
    try {
      if (current === "system") localStorage.removeItem("aide-theme");
      else localStorage.setItem("aide-theme", current);
    } catch (e) { /* yoksay */ }
  });

  /* ---------- Nav gölgesi ---------- */
  const nav = $(".nav");
  const onScroll = () => nav.classList.toggle("scrolled", window.scrollY > 8);
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  /* ---------- Kaydırmada belirme ---------- */
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const revealTargets = $$(".sec-head, .step, .tile, .fmt, .faq, .cta-band, .panel");
  revealTargets.forEach((el) => el.classList.add("reveal"));
  if ("IntersectionObserver" in window && !reduce) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (en.isIntersecting) { en.target.classList.add("in"); io.unobserve(en.target); }
      });
    }, { threshold: 0.12 });
    revealTargets.forEach((el) => io.observe(el));
  } else {
    revealTargets.forEach((el) => el.classList.add("in"));
  }

  /* ---------- Demo A: yer tutucu kilidi ----------
     Aynı desen, uygulamadaki kilit mantığını yansıtır: {değişken}, %s / %d,
     <etiket>. Her parça @@Ln@@ ile değiştirilir; çeviri sonrası geri konur. */
  const LOCK_RE = /\{[^{}\n]+\}|%(?:\d*\.?\d*)?[sdfi]|<\/?[a-zA-Z][^<>\n]{0,40}>/g;

  function lockText(src) {
    const tokens = [];
    const locked = src.replace(LOCK_RE, (m) => {
      tokens.push(m);
      return "@@L" + (tokens.length - 1) + "@@";
    });
    return { locked, tokens };
  }

  function unlockText(locked, tokens) {
    return locked.replace(/@@L(\d+)@@/g, (_, i) => tokens[Number(i)] ?? "");
  }

  const lockIn = $("#lock-in");
  const chipsEl = $("#lock-chips");
  const outEl = $("#lock-out");
  const hintEl = $("#lock-hint");

  function renderLock() {
    const src = lockIn.value;
    const { locked, tokens } = lockText(src);

    chipsEl.replaceChildren();
    if (!tokens.length) {
      const none = document.createElement("span");
      none.className = "chip none";
      none.textContent = "Kod parçası yok; tüm metin çevrilir.";
      chipsEl.appendChild(none);
    } else {
      tokens.forEach((t) => {
        const c = document.createElement("span");
        c.className = "chip" + (/^<|^%/.test(t) ? " tag" : "");
        c.textContent = t;
        chipsEl.appendChild(c);
      });
    }

    outEl.replaceChildren();
    const parts = locked.split(/(@@L\d+@@)/);
    parts.forEach((p) => {
      if (/^@@L\d+@@$/.test(p)) {
        const s = document.createElement("span");
        s.className = "lk";
        s.textContent = p;
        outEl.appendChild(s);
      } else {
        outEl.appendChild(document.createTextNode(p));
      }
    });

    const restored = unlockText(locked, tokens);
    const ok = restored === src;
    hintEl.classList.toggle("warn", !ok);
    hintEl.textContent = ok
      ? "✓ Çeviri geri konduktan sonra metin birebir aynı: kod parçaları bozulamaz."
      : "Geri dönüşüm farklı çıktı.";
  }
  lockIn.addEventListener("input", renderLock);
  renderLock();

  /* ---------- Demo B: Türkçe ek uyumu ----------
     Ünlü uyumu (genişletilmiş kurallar, yalnızca bu demo için). Tam motor araçta. */
  const TR = (s) => s.toLocaleLowerCase("tr");
  const BACK = "aıou";
  const FRONT = "eiöü";
  const VOWELS = "aeıioöuü";
  const HARD = "fstkçşhp"; // sert ünsüzler: -de → -te

  function lastVowel(w) {
    for (let i = w.length - 1; i >= 0; i--) if (VOWELS.includes(w[i])) return w[i];
    return null;
  }
  const endsVowel = (w) => VOWELS.includes(w[w.length - 1]);
  const endsHard = (w) => HARD.includes(w[w.length - 1]);
  const SOFT = { p: "b", "ç": "c", t: "d", k: "ğ" };

  // Yumuşama: ünlüyle başlayan ek gelince kitap→kitabı, ağaç→ağacın, kulak→kulağın
  function soften(lw, proper, suffixStartsWithVowel) {
    if (proper || !suffixStartsWithVowel || lw.length < 3) return lw;
    const last = lw[lw.length - 1];
    if (!SOFT[last] || !VOWELS.includes(lw[lw.length - 2])) return lw;
    return lw.slice(0, -1) + SOFT[last];
  }

  // Ünlü uyumuna göre küçük harfli ek seçimi
  function harmony(w, options) {
    const v = lastVowel(TR(w));
    if (!v) return options.default;
    if (options[v] !== undefined) return options[v];
    return BACK.includes(v) ? options.back : options.front;
  }

  const KINDS = {
    gen: {
      label: "Belirtme / iyelik",
      why: "Ünlü uyumu: son ünlüye göre -ın / -in / -un / -ün; ünlüyle bitince araya n girer.",
      build(w, proper) {
        const lw = TR(w);
        const stem = soften(w, proper, !endsVowel(lw));
        const suffix = harmony(lw, { a: "ın", ı: "ın", e: "in", i: "in", o: "un", u: "un", ö: "ün", ü: "ün", default: "ın" });
        const joiner = endsVowel(lw) ? "n" : "";
        return stem + (proper ? "'" : "") + joiner + suffix;
      }
    },
    dat: {
      label: "Yönelme",
      why: "Ünlü uyumu: -a / -e. Ünlüyle bitince araya y girer.",
      build(w, proper) {
        const lw = TR(w);
        const stem = soften(w, proper, !endsVowel(lw));
        const suffix = harmony(lw, { back: "a", front: "e", default: "a" });
        const joiner = endsVowel(lw) ? "y" : "";
        return stem + (proper ? "'" : "") + joiner + suffix;
      }
    },
    loc: {
      label: "Bulunma",
      why: "-da / -de; sert ünsüzle bitince -ta / -te (ses benzeşmesi).",
      build(w, proper) {
        const lw = TR(w);
        const base = endsHard(lw) ? "t" : "d";
        const suffix = harmony(lw, { back: "a", front: "e", default: "a" });
        return w + (proper ? "'" : "") + base + suffix;
      }
    },
    abl: {
      label: "Ayrılma",
      why: "-dan / -den; sert ünsüzle bitince -tan / -ten.",
      build(w, proper) {
        const lw = TR(w);
        const base = endsHard(lw) ? "t" : "d";
        const suffix = harmony(lw, { back: "an", front: "en", default: "an" });
        return w + (proper ? "'" : "") + base + suffix;
      }
    },
    pl: {
      label: "Çoğul",
      why: "-lar / -ler: ünlü uyumuna göre; özel isimlerde çoğul eki genelde kullanılmaz.",
      build(w) {
        const lw = TR(w);
        const suffix = harmony(lw, { back: "lar", front: "ler", default: "lar" });
        return w + suffix;
      }
    }
  };

  const sufWord = $("#suf-word");
  const sufForm = $("#suf-form");
  const sufWhy = $("#suf-why");
  let activeKind = "gen";

  function renderSuffix() {
    const raw = sufWord.value.trim();
    if (!raw) { sufForm.textContent = "—"; sufWhy.textContent = "Bir kelime yazın."; return; }
    // Özel isim sezgisi: büyük harfle başlıyorsa kesme işareti kullanılır
    const proper = /^[A-ZÇĞİÖŞÜ]/.test(raw) && raw.length > 1;
    const kind = KINDS[activeKind];
    const form = kind.build(raw, proper && activeKind !== "pl");
    sufForm.textContent = form;
    sufWhy.textContent = kind.why;
  }

  $$("#suf-kinds button").forEach((b) => {
    b.addEventListener("click", () => {
      activeKind = b.dataset.k;
      $$("#suf-kinds button").forEach((x) => x.setAttribute("aria-checked", String(x === b)));
      renderSuffix();
    });
  });
  /* Radiogroup klavye desteği: tek tab durağı (roving tabindex) + ok/Home/End tuşları */
  const kindBtns = $$("#suf-kinds button");
  function syncTabindex() { kindBtns.forEach((x) => x.setAttribute("tabindex", x.getAttribute("aria-checked") === "true" ? "0" : "-1")); }
  kindBtns.forEach((b, i) => {
    b.addEventListener("keydown", (e) => {
      let next = -1;
      if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (i + 1) % kindBtns.length;
      else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = (i - 1 + kindBtns.length) % kindBtns.length;
      else if (e.key === "Home") next = 0;
      else if (e.key === "End") next = kindBtns.length - 1;
      if (next < 0) return;
      e.preventDefault();
      kindBtns[next].focus();
      kindBtns[next].click();
    });
    b.addEventListener("click", syncTabindex);
  });
  syncTabindex();

  sufWord.addEventListener("input", renderSuffix);
  renderSuffix();
})();
