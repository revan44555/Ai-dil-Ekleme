/* CSV / XLIFF / PO ayrıştırıcı ve dışa aktarıcılar.
   Ortak belge modeli:
   doc = { kind, entries: [{ id, key, source, target, _row }], data } */
(function () {
  "use strict";

  /* ---------- CSV ---------- */

  // RFC 4180 uyumlu küçük CSV ayrıştırıcı (tırnaklı alanlar ve gömülü satır sonları destekli)
  function parseCSV(text, delim) {
    delim = delim || ",";
    const rows = [];
    let row = [];
    let field = "";
    let inQuotes = false;
    let i = 0;
    text = text.replace(/^\uFEFF/, ""); // BOM
    while (i < text.length) {
      const c = text[i];
      if (inQuotes) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
          inQuotes = false; i++; continue;
        }
        field += c; i++; continue;
      }
      if (c === '"') { inQuotes = true; i++; continue; }
      if (c === delim) { row.push(field); field = ""; i++; continue; }
      if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; i++; continue; }
      field += c; i++;
    }
    if (field !== "" || row.length > 0) { row.push(field); rows.push(row); }
    return rows;
  }

  // Ayraç algılama: Türkçe Excel ';' kullanır, Google Sheets tab, standart virgül
  function sniffDelimiter(text) {
    const firstLine = text.split("\n", 1)[0] || "";
    let inQuotes = false;
    const counts = { ",": 0, ";": 0, "\t": 0 };
    for (const c of firstLine) {
      if (c === '"') { inQuotes = !inQuotes; continue; }
      if (!inQuotes && Object.prototype.hasOwnProperty.call(counts, c)) counts[c]++;
    }
    let best = ",";
    if (counts[";"] > counts[best]) best = ";";
    if (counts["\t"] > counts[best]) best = "\t";
    return best;
  }

  /* CSV formül enjeksiyonu: Excel/Sheets '=', '@', sekme/CR ile başlayan ya da '+'/'-' ile başlayıp
     harf/'('/'!' izleyen hücreleri formül olarak çalıştırabilir (ör. =HYPERLINK(...)). Bu hücrelerin
     başına tek tırnak eklenir. '-10 altın' gibi sayısal/işaretli metinler etkilenmez. */
  const CSV_FORMULA_START = /^[=@\t\r]|^[+\-](?=[A-Za-z(!])/;
  function csvSafe(v) {
    const s = String(v == null ? "" : v);
    return CSV_FORMULA_START.test(s) ? "'" + s : s;
  }

  function csvEscape(v, delim) {
    v = csvSafe(v);
    const d = delim || ",";
    if (/[",\n\r]/.test(v) || v.includes(d)) return '"' + v.replace(/"/g, '""') + '"';
    return v;
  }

  function parseCsvDoc(text) {
    const normalized = text.replace(/\r\n?/g, "\n"); // CRLF ve tek başına CR satır sonları
    const delim = sniffDelimiter(normalized);
    const rows = parseCSV(normalized, delim);
    if (rows.length < 1) throw new Error("CSV boş görünüyor.");
    const header = rows[0].map((h) => h.trim());
    const entries = [];
    for (let r = 1; r < rows.length; r++) {
      const row = rows[r];
      const empty = row.every((c) => !c || !c.trim());
      if (empty) continue;
      entries.push({
        id: "r" + r,
        key: row[0] || "",
        source: row[1] || "",   // başlangıç varsayımı; kullanıcı sütun seçebilir
        target: "",
        _row: r,
        _cells: row
      });
    }
    if (entries.length === 0) {
      throw new Error("CSV'de veri satırı bulunamadı. Ayraç '" + (delim === "\t" ? "sekme (tab)" : delim) + "' algılandı. Dosya UTF-8 kaydedilmeli ve ilk satır başlık, altında veri satırları olmalı.");
    }
    return {
      kind: "csv",
      header,
      rows,
      delim,
      entries
    };
  }

  function exportCsvDoc(doc) {
    const d = doc.delim || ",";
    const out = doc.rows.map((row) => row.map((c) => csvEscape(c, d)).join(d));
    return out.join("\r\n");
  }

  /* ---------- XLIFF ---------- */

  function parseXliffDoc(text) {
    const dp = new DOMParser();
    const xml = dp.parseFromString(text, "application/xml");
    if (xml.querySelector("parsererror")) throw new Error("XLIFF dosyası bozuk görünüyor.");
    const units = Array.from(xml.getElementsByTagName("trans-unit"));
    if (!units.length) throw new Error("XLIFF içinde trans-unit bulunamadı.");
    const entries = units.map((u, idx) => {
      const srcEl = u.getElementsByTagName("source")[0];
      const tgtEl = u.getElementsByTagName("target")[0];
      const source = srcEl ? srcEl.textContent : "";
      const target = tgtEl ? tgtEl.textContent : "";
      return {
        id: u.getAttribute("id") || String(idx),
        key: u.getAttribute("resname") || u.getAttribute("id") || String(idx),
        source,
        target,
        _unit: u
      };
    });
    return { kind: "xliff", xml, entries };
  }

  function exportXliffDoc(doc) {
    for (const e of doc.entries) {
      const u = e._unit;
      let tgt = u.getElementsByTagName("target")[0];
      if (!e.target || !e.target.trim()) continue;
      if (!tgt) {
        tgt = doc.xml.createElement("target");
        u.appendChild(tgt);
      }
      tgt.textContent = e.target;
      if (!tgt.getAttribute("state")) tgt.setAttribute("state", "translated");
      tgt.setAttribute("lang", "tr");
    }
    const ser = new XMLSerializer();
    return '<?xml version="1.0" encoding="utf-8"?>\n' + ser.serializeToString(doc.xml);
  }

  /* ---------- PO (gettext) ---------- */

  function parsePo(text) {
    // Bloklara ayır: boş satırlar blok sonlandırır
    const blocks = [];
    let buf = [];
    for (const raw of text.split(/\r?\n/)) {
      if (raw.trim() === "") {
        if (buf.length) blocks.push(buf);
        buf = [];
      } else {
        buf.push(raw);
      }
    }
    if (buf.length) blocks.push(buf);

    const entries = [];
    for (const lines of blocks) {
      const entry = { msgctxt: "", msgid: null, msgidPlural: null, msgstr: null, msgstrArr: [], curStrIdx: null, comments: [] };
      let mode = null;
      for (const raw of lines) {
        const line = raw.trim();
        if (line.startsWith("#")) { entry.comments.push(line); continue; }
        const m = line.match(/^(msgid_plural|msgctxt|msgid|msgstr(?:\[\d+\])?)\s+"(.*)"\s*$/);
        if (!m) {
          // Çok satırlı devam satırı: yalnızca tırnak içinde metin
          const cont = line.match(/^"(.*)"\s*$/);
          if (cont && mode) {
            const cv = unquotePo(cont[1]);
            if (mode === "ctxt") entry.msgctxt += cv;
            else if (mode === "idp") entry.msgidPlural = (entry.msgidPlural || entry.msgid || "") + cv;
            else if (mode === "id") entry.msgid += cv;
            else if (mode === "str") {
              if (entry.curStrIdx !== null) entry.msgstrArr[entry.curStrIdx] = (entry.msgstrArr[entry.curStrIdx] || "") + cv;
              else entry.msgstr = (entry.msgstr || "") + cv;
            }
          }
          continue;
        }
        const tag = m[1];
        const val = unquotePo(m[2]);
        const plural = tag.match(/^msgstr\[(\d+)\]$/);
        if (tag === "msgctxt") {
          if (entry.msgstr !== null || entry.msgstrArr.length) { flushEntry(entries, entry); }
          entry.msgctxt += val;
          mode = "ctxt";
        } else if (tag === "msgid") {
          if (entry.msgstr !== null || entry.msgstrArr.length) { flushEntry(entries, entry); }
          entry.msgid = (entry.msgid === null ? "" : entry.msgid) + val;
          mode = "id";
        } else if (tag === "msgid_plural") {
          // msgid_plural yalnızca çoğul değeri taşır; msgid ile birleştirilmez
          entry.msgidPlural = (entry.msgidPlural === null ? "" : entry.msgidPlural) + val;
          mode = "idp";
        } else if (plural) {
          const pidx = Number(plural[1]);
          entry.msgstrArr[pidx] = (entry.msgstrArr[pidx] || "") + val;
          entry.curStrIdx = pidx;
          mode = "str";
        } else {
          entry.msgstr = (entry.msgstr === null ? "" : entry.msgstr) + val;
          mode = "str";
        }
      }
      flushEntry(entries, entry);
    }

    return entries
      .filter((e) => e.msgid !== "" || (e.msgstr || "").includes("charset") || (e.msgstrArr || []).join("").includes("charset"))
      .map((e, idx) => ({
        id: String(idx),
        key: (e.msgctxt ? e.msgctxt + " | " : "") + e.msgid,
        source: e.msgid,
        target: e.msgidPlural !== null ? (e.msgstrArr[0] || "") : (e.msgstr || ""),
        _raw: e,
        _isHeader: e.msgid === ""
      }));
  }

  function flushEntry(entries, entry) {
    if (entry.msgid !== null) {
      entries.push({
        msgctxt: entry.msgctxt,
        msgid: entry.msgid,
        msgidPlural: entry.msgidPlural,
        msgstr: entry.msgstr,
        msgstrArr: entry.msgstrArr.slice(),
        comments: entry.comments.slice()
      });
    }
    reset(entry);
  }

  function reset(entry) {
    entry.msgctxt = "";
    entry.msgid = null;
    entry.msgidPlural = null;
    entry.msgstr = null;
    entry.msgstrArr = [];
    entry.curStrIdx = null;
    entry.comments.length = 0;
  }

  function unquotePo(s) {
    return s.replace(/\\n/g, "\n").replace(/\\t/g, "\t").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  }

  function quotePo(s) {
    return s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\t/g, "\\t");
  }

  function parsePoDoc(text) {
    const entries = parsePo(text);
    if (!entries.some((e) => !e._isHeader)) throw new Error("PO dosyasında çevrilecek msgid bulunamadı.");
    return { kind: "po", entries };
  }

  function exportPoDoc(doc) {
    const out = [];
    for (const e of doc.entries) {
      const raw = e._raw;
      (raw.comments || []).forEach((c) => out.push(c));
      if (raw.msgctxt) out.push('msgctxt "' + quotePo(raw.msgctxt) + '"');
      if (raw.msgidPlural !== null && raw.msgidPlural !== undefined) {
        // çoğul girişler gettext biçimini korur: msgid + msgid_plural + msgstr[n]
        out.push('msgid "' + quotePo(raw.msgid) + '"');
        out.push('msgid_plural "' + quotePo(raw.msgidPlural) + '"');
        const arr = raw.msgstrArr || [];
        const last = Math.max(1, arr.length - 1);
        out.push('msgstr[0] "' + quotePo(e.target || arr[0] || "") + '"');
        for (let i = 1; i <= last; i++) {
          out.push('msgstr[' + i + '] "' + quotePo(arr[i] || "") + '"');
        }
      } else {
        out.push('msgid "' + quotePo(raw.msgid) + '"');
        out.push('msgstr "' + quotePo(e.target || raw.msgstr || "") + '"');
      }
      out.push("");
    }
    return out.join("\n");
  }

  /* ---------- Facade ---------- */

  function detectAndParse(filename, text) {
    const lower = filename.toLowerCase();
    if (lower.endsWith(".csv")) return parseCsvDoc(text);
    if (lower.endsWith(".xliff") || lower.endsWith(".xlf")) return parseXliffDoc(text);
    if (lower.endsWith(".po")) return parsePoDoc(text);
    // içeriğe göre tahmin
    const t = text.slice(0, 500);
    if (t.includes("<xliff")) return parseXliffDoc(text);
    if (/^msgid\s+"/m.test(text)) return parsePoDoc(text);
    if (t.includes(",") && t.split("\n")[0].includes(",")) return parseCsvDoc(text);
    throw new Error("Dosya biçimi tanınamadı. .csv, .xliff/.xlf veya .po yükleyin.");
  }

  const Parsers = {
    parseCSV,
    parseCsvDoc,
    exportCsvDoc,
    parseXliffDoc,
    exportXliffDoc,
    parsePo,
    parsePoDoc,
    exportPoDoc,
    detectAndParse,
    csvEscape,
    csvSafe
  };

  if (typeof window !== "undefined") window.Parsers = Parsers;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Parsers;
  }
})();
