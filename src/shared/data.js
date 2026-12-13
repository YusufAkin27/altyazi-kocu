// Kelime verisi yardımcıları: okuma, dışa/içe aktarma ve defter ile çalışma ekranının ortak biçimleyicileri.
// Yazmalar her zaman service worker mesajlarıyla yapılır (AK.send).
(() => {
  "use strict";

  const AK = (globalThis.AK ??= {});
  const { str, el } = AK;
  const MAX_IMPORT_BYTES = 20 * 1024 * 1024;

  // Kimlik yerel ayardan bağımsız olmalı: Türkçe Chrome'da toLocaleLowerCase "It" → "ıt" üretir.
  function normalizeId(word) {
    return String(word).toLowerCase().normalize("NFC")
      .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
  }

  function safeUrl(u) {
    try {
      const parsed = new URL(String(u));
      return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : null;
    } catch {
      return null;
    }
  }

  function fmtTime(sec) {
    const s = Math.floor(Number(sec));
    if (!Number.isFinite(s) || s <= 0) return "";
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const ss = String(s % 60).padStart(2, "0");
    return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
  }

  function sourceName(w) {
    if (str(w.title).trim()) return w.title.trim();
    const href = safeUrl(w.url);
    if (!href) return "";
    return new URL(href).hostname.replace(/^www\./, "");
  }

  // Depodaki diziyi doğrular; aynı id iki kez varsa sonuncusu kalır.
  function cleanWords(raw) {
    const byId = new Map();
    if (Array.isArray(raw)) {
      for (const w of raw) {
        if (w && typeof w === "object" && typeof w.id === "string" && w.id && typeof w.word === "string") {
          byId.set(w.id, w);
        }
      }
    }
    return [...byId.values()];
  }

  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  // Cümleyi düğümlere bölerek yazar; kelimenin ilk geçtiği yer <mark> olur.
  function fillSentence(target, sentence, word) {
    target.replaceChildren();
    if (!sentence) return;
    let match = null;
    if (word) {
      const core = escapeRe(word);
      try {
        match = new RegExp(`(?<![\\p{L}\\p{N}])${core}(?![\\p{L}\\p{N}])`, "iu").exec(sentence)
          ?? new RegExp(core, "iu").exec(sentence);
      } catch {
        match = null;
      }
    }
    if (!match || !match[0]) {
      target.textContent = sentence;
      return;
    }
    const start = match.index;
    const end = start + match[0].length;
    if (start > 0) target.append(document.createTextNode(sentence.slice(0, start)));
    target.append(el("mark", "", sentence.slice(start, end)));
    if (end < sentence.length) target.append(document.createTextNode(sentence.slice(end)));
  }

  function cleanExamples(raw) {
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((x) => x && typeof x === "object" && typeof x.text === "string" && x.text.trim())
      .slice(0, 3)
      .map((x) => ({ text: x.text.slice(0, 300), translation: str(x.translation).slice(0, 300) }));
  }

  // Örnek cümleleri (metin + varsa çevirisi) verilen kapsayıcıya yazar; boşsa kapsayıcıyı gizler.
  function fillExamples(target, raw, word, itemTag) {
    const examples = cleanExamples(raw);
    target.replaceChildren();
    target.hidden = examples.length === 0;
    for (const ex of examples) {
      const item = el(itemTag, "example");
      const text = el("span", "example-text");
      fillSentence(text, ex.text, word);
      item.append(text);
      if (ex.translation) item.append(el("span", "example-tr", ex.translation));
      target.append(item);
    }
  }

  /* ---------- dışa / içe aktarma ---------- */

  function download(filename, text, mime) {
    const url = URL.createObjectURL(new Blob([text], { type: mime }));
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.hidden = true;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function stamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  const csvField = (v) => `"${str(v).replace(/"/g, '""')}"`;

  function exportCsv(words) {
    // Anki için: bilinen kelimelerin çevirisi boş olabildiğinden yalnızca bilmediklerim aktarılır.
    const pool = words.filter((w) => !w.learned);
    if (!pool.length) return AK.toast("Dışa aktarılacak bilmediğin kelime yok.");
    const sorted = pool.sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
    const lines = sorted.map((w) => {
      const source = [sourceName(w), fmtTime(w.videoTime)].filter(Boolean).join(" ");
      return [w.word, w.translation, w.sentence, w.sentenceTranslation, source, w.note].map(csvField).join(",");
    });
    download(`altyazi-kocu-kelimeler-${stamp()}.csv`, "﻿" + lines.join("\r\n") + "\r\n", "text/csv;charset=utf-8");
    AK.toast(`Bilmediğin ${pool.length} kelime CSV olarak indirildi.`);
  }

  function exportJson(words) {
    if (!words.length) return AK.toast("Dışa aktarılacak kelime yok.");
    download(`altyazi-kocu-kelimeler-${stamp()}.json`, JSON.stringify(words, null, 2), "application/json");
    AK.toast(`${words.length} kelime JSON olarak indirildi.`);
  }

  function cleanImported(e) {
    if (!e || typeof e !== "object" || Array.isArray(e)) return null;
    const word = str(e.word).trim();
    const id = normalizeId(word);
    if (!id) return null;
    // Yalnızca dosyada gerçekten bulunan alanlar gönderilir; eksik alan mevcut kaydı boşaltmasın.
    const out = { id, word };
    for (const key of ["translation", "sentence", "sentenceTranslation", "sourceLang", "targetLang", "title", "note"]) {
      if (typeof e[key] === "string") out[key] = e[key];
    }
    if (Array.isArray(e.alternatives)) out.alternatives = e.alternatives.filter((a) => typeof a === "string").slice(0, 8);
    if (typeof e.url === "string") out.url = safeUrl(e.url) ?? "";
    if (typeof e.learned === "boolean") out.learned = e.learned;
    if (cleanExamples(e.examples).length) out.examples = cleanExamples(e.examples);
    const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : null);
    for (const key of ["videoTime", "createdAt", "count"]) {
      if (num(e[key]) !== null) out[key] = num(e[key]);
    }
    // Aralıklı tekrar alanları (0.16): varsa aktarılır, son doğrulamayı service worker yapar.
    for (const key of ["box", "due", "correct", "wrong", "lastReviewed"]) {
      const n = Number(e[key]);
      if (typeof e[key] === "number" && Number.isFinite(n) && n >= 0) out[key] = Math.floor(n);
    }
    // Öğrenme puanı alanları (0.20): varsa aktarılır, son doğrulamayı service worker yapar.
    for (const key of ["score", "scoreDayGain", "masteredAt"]) {
      const n = Number(e[key]);
      if (typeof e[key] === "number" && Number.isFinite(n) && n >= 0) out[key] = Math.floor(n);
    }
    if (typeof e.scoreDay === "string") out.scoreDay = e.scoreDay.slice(0, 10);
    return out;
  }

  async function importFile(file) {
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
      return AK.toast("Dosya çok büyük (20 MB sınırı). Doğru dosyayı seçtiğinden emin ol.", { error: true });
    }
    let data;
    try {
      data = JSON.parse((await file.text()).replace(/^﻿/, ""));
    } catch {
      return AK.toast("Dosya okunamadı: geçerli bir JSON değil. “JSON indir” ile alınmış bir dosya seç.", { error: true, timeout: 8000 });
    }
    const list = Array.isArray(data) ? data : (data && Array.isArray(data.words) ? data.words : null);
    if (!list) {
      return AK.toast("Bu JSON bir kelime listesi içermiyor. Beklenen biçim: kelime kayıtlarından oluşan bir dizi.", { error: true, timeout: 8000 });
    }
    const entries = list.map(cleanImported).filter(Boolean);
    if (!entries.length) {
      return AK.toast("Dosyada içe aktarılabilecek kelime bulunamadı. Her kayıtta en az “word” alanı olmalı.", { error: true, timeout: 8000 });
    }
    try {
      const res = await AK.send({ type: "importWords", entries });
      const skipped = list.length - entries.length;
      const parts = [`${Number(res.added) || 0} kelime eklendi`, `${Number(res.updated) || 0} kelime güncellendi`];
      if (skipped > 0) parts.push(`${skipped} geçersiz kayıt atlandı`);
      AK.toast(parts.join(", ") + ".", { timeout: 6000 });
    } catch (err) {
      AK.fail(err);
    }
  }

  // Dışa/içe aktarma düğmelerini bağlar: [data-export="csv|json"], [data-import] ve gizli dosya girdisi.
  function bindDataButtons(getWords) {
    for (const btn of document.querySelectorAll("[data-export]")) {
      btn.addEventListener("click", () => (btn.dataset.export === "csv" ? exportCsv : exportJson)(getWords().slice()));
    }
    const input = document.getElementById("import-file");
    if (!input) return;
    for (const btn of document.querySelectorAll("[data-import]")) btn.addEventListener("click", () => input.click());
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      input.value = "";
      importFile(file);
    });
  }

  AK.data = {
    normalizeId, safeUrl, fmtTime, sourceName, cleanWords, fillSentence, cleanExamples, fillExamples,
    exportCsv, exportJson, importFile, bindDataButtons
  };
})();
