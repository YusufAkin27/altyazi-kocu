(() => {
  "use strict";

  const CHUNK = 60;
  const MAX_IMPORT_BYTES = 20 * 1024 * 1024;

  const $ = (id) => document.getElementById(id);
  const listEl = $("list");
  const moreBtn = $("more");
  const searchEl = $("search");
  const titleSel = $("title-filter");
  const sortSel = $("sort");
  const resultInfo = $("result-info");
  const notebook = $("notebook");

  let words = [];
  const state = { q: "", status: "unknown", title: "", sort: "newest" };
  let limit = CHUNK;
  let matchCount = 0;
  const rows = new Map(); // id -> { el, refs, entry, sig, noteTimer }
  let titleSig = "";

  const dateFmt = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "long", year: "numeric" });
  const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

  /* ---------- yardımcılar ---------- */

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  const str = (v) => (typeof v === "string" ? v : "");

  function fold(s) {
    // "İ".toLowerCase() "i" + birleşen nokta üretir; aramada sorun çıkarmasın.
    return String(s).toLowerCase().replace(/̇/g, "").normalize("NFC");
  }

  function normalizeId(word) {
    return String(word).toLocaleLowerCase().normalize("NFC")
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

  function escapeRe(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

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

  async function send(msg) {
    let res;
    try {
      res = await chrome.runtime.sendMessage(msg);
    } catch {
      throw new Error("Eklentiye ulaşılamadı. Sayfayı yenileyip yeniden dene.");
    }
    if (!res || res.ok !== true) throw new Error(str(res?.error) || "İşlem tamamlanamadı.");
    return res;
  }

  /* ---------- bildirim ---------- */

  function toast(message, opts = {}) {
    const box = el("div", "toast" + (opts.error ? " toast-error" : ""));
    box.append(el("span", "toast-text", message));
    let timer = 0;
    const close = () => {
      clearTimeout(timer);
      box.remove();
    };
    if (opts.actionLabel) {
      const btn = el("button", "toast-action", opts.actionLabel);
      btn.type = "button";
      btn.addEventListener("click", () => {
        close();
        opts.onAction?.();
      });
      box.append(btn);
    }
    $("toasts").append(box);
    timer = setTimeout(close, opts.timeout ?? (opts.actionLabel ? 8000 : 4000));
    return close;
  }

  const fail = (err) => toast(err?.message || "Bir şeyler ters gitti.", { error: true });

  /* ---------- veri ---------- */

  function setWords(raw) {
    const byId = new Map();
    if (Array.isArray(raw)) {
      for (const w of raw) {
        if (w && typeof w === "object" && typeof w.id === "string" && w.id && typeof w.word === "string") {
          byId.set(w.id, w);
        }
      }
    }
    words = [...byId.values()];
  }

  const hayCache = new WeakMap();
  function hay(w) {
    let h = hayCache.get(w);
    if (h === undefined) {
      h = fold([w.word, w.translation, w.sentence, w.sentenceTranslation, w.title,
        Array.isArray(w.alternatives) ? w.alternatives.join(" ") : ""].map(str).join("\n"));
      hayCache.set(w, h);
    }
    return h;
  }

  function filtered() {
    const q = fold(state.q.trim());
    const out = words.filter((w) => {
      if (state.status === "unknown" && w.learned) return false;
      if (state.status === "known" && !w.learned) return false;
      if (state.title && str(w.title) !== state.title) return false;
      return !q || hay(w).includes(q);
    });
    const time = (w) => Number(w.createdAt) || 0;
    const count = (w) => Number(w.count) || 1;
    switch (state.sort) {
      case "oldest": out.sort((a, b) => time(a) - time(b)); break;
      case "alpha": out.sort((a, b) => collator.compare(a.word, b.word)); break;
      case "count": out.sort((a, b) => count(b) - count(a) || time(b) - time(a)); break;
      default: out.sort((a, b) => time(b) - time(a));
    }
    return out;
  }

  /* ---------- satır ---------- */

  function autoGrow(ta) {
    ta.style.height = "auto";
    ta.style.height = ta.scrollHeight + "px";
  }

  function createRow() {
    const rec = { el: el("li", "entry"), refs: {}, entry: null, sig: "", noteTimer: 0 };
    const r = rec.refs;

    const head = el("div", "entry-head");
    r.word = el("h2", "entry-word");
    r.translation = el("p", "entry-translation");
    r.alts = el("p", "entry-alts");
    head.append(r.word, r.translation, r.alts);

    const ctx = el("div", "entry-context");
    r.sentence = el("p", "entry-sentence");
    r.sentenceTr = el("p", "entry-sentence-tr");
    r.examples = el("ul", "entry-examples");
    r.examples.setAttribute("aria-label", "Örnek cümleler");
    r.meta = el("p", "entry-meta");
    ctx.append(r.sentence, r.sentenceTr, r.examples, r.meta);

    const foot = el("div", "entry-foot");
    r.note = el("textarea", "entry-note");
    r.note.rows = 1;
    r.note.placeholder = "Not ekle";
    r.note.setAttribute("aria-label", "Not");
    r.note.maxLength = 2000;

    const stateBox = el("div", "entry-state");
    stateBox.setAttribute("role", "group");
    stateBox.setAttribute("aria-label", "Kelime durumu");
    r.unknownBtn = el("button", "state-btn state-unknown", "Bilmiyorum");
    r.knownBtn = el("button", "state-btn state-known", "Biliyorum");
    r.unknownBtn.type = r.knownBtn.type = "button";
    stateBox.append(r.unknownBtn, r.knownBtn);

    r.remove = el("button", "btn-quiet btn-remove", "Sil");
    r.remove.type = "button";
    foot.append(r.note, stateBox, r.remove);

    rec.el.append(head, ctx, foot);

    const saveNote = () => {
      clearTimeout(rec.noteTimer);
      rec.noteTimer = 0;
      const entry = rec.entry;
      const note = r.note.value;
      if (!entry || note === str(entry.note)) return;
      send({ type: "updateWord", id: entry.id, patch: { note } }).catch(fail);
    };
    r.note.addEventListener("input", () => {
      autoGrow(r.note);
      clearTimeout(rec.noteTimer);
      rec.noteTimer = setTimeout(saveNote, 700);
    });
    r.note.addEventListener("blur", saveNote);

    const setLearned = (learned) => {
      const entry = rec.entry;
      if (!entry || Boolean(entry.learned) === learned) return;
      const leavesList = state.status !== "all";
      send({ type: "updateWord", id: entry.id, patch: { learned } }).then(() => {
        // Satır bu sekmeden kaybolur; yanlış tıklama geri alınabilsin.
        if (!leavesList) return;
        toast(`${learned ? "Biliyorum" : "Bilmiyorum"} olarak işaretlendi: ${entry.word}`, {
          actionLabel: "Geri al",
          onAction: () => send({ type: "updateWord", id: entry.id, patch: { learned: !learned } }).catch(fail)
        });
      }).catch(fail);
    };
    r.unknownBtn.addEventListener("click", () => setLearned(false));
    r.knownBtn.addEventListener("click", () => setLearned(true));

    r.remove.addEventListener("click", () => removeEntry(rec.entry));
    return rec;
  }

  function fillRow(rec, w) {
    const sig = JSON.stringify(w);
    if (sig === rec.sig) return false;
    rec.sig = sig;
    rec.entry = w;
    const r = rec.refs;

    rec.el.classList.toggle("is-learned", Boolean(w.learned));
    r.word.textContent = w.word;
    r.word.lang = str(w.sourceLang);
    r.translation.textContent = str(w.translation);
    r.translation.hidden = !str(w.translation);

    const alts = (Array.isArray(w.alternatives) ? w.alternatives : [])
      .filter((a) => typeof a === "string" && a && a !== w.translation);
    r.alts.textContent = alts.join(", ");
    r.alts.hidden = alts.length === 0;

    const sentence = str(w.sentence);
    fillSentence(r.sentence, sentence, w.word);
    r.sentence.lang = str(w.sourceLang);
    r.sentence.hidden = !sentence;
    r.sentenceTr.textContent = str(w.sentenceTranslation);
    r.sentenceTr.hidden = !str(w.sentenceTranslation);

    fillExamples(r.examples, w.examples, w.word, "li");

    r.meta.replaceChildren();
    const name = sourceName(w);
    const time = fmtTime(w.videoTime);
    const href = safeUrl(w.url);
    if (name || time) {
      const src = href ? el("a", "entry-source") : el("span", "entry-source");
      if (href) {
        src.href = href;
        src.target = "_blank";
        src.rel = "noopener noreferrer";
        src.title = "Sahneyi yeni sekmede aç";
      }
      if (name) src.append(el("span", "entry-source-name", name));
      if (time) src.append(el("span", "entry-time", time));
      r.meta.append(src);
    }
    const created = Number(w.createdAt);
    if (Number.isFinite(created) && created > 0) {
      const t = el("time", "", dateFmt.format(created));
      t.dateTime = new Date(created).toISOString();
      r.meta.append(t);
    }
    const count = Number(w.count) || 1;
    if (count > 1) r.meta.append(el("span", "entry-count", `${count} kez kaydedildi`));

    r.unknownBtn.setAttribute("aria-pressed", String(!w.learned));
    r.knownBtn.setAttribute("aria-pressed", String(Boolean(w.learned)));
    rec.el.classList.toggle("has-note", Boolean(str(w.note)));
    r.remove.setAttribute("aria-label", `${w.word} kelimesini sil`);

    // Kullanıcı o an yazıyorsa ya da kaydı bekleyen değişiklik varsa metne dokunma.
    if (document.activeElement !== r.note && !rec.noteTimer) {
      r.note.value = str(w.note);
    }
    return true;
  }

  async function removeEntry(entry) {
    if (!entry) return;
    try {
      await send({ type: "removeWord", id: entry.id });
    } catch (err) {
      fail(err);
      return;
    }
    toast(`Silindi: ${entry.word}`, {
      actionLabel: "Geri al",
      onAction: () => {
        send({ type: "importWords", entries: [entry] })
          .then(() => toast(`Geri alındı: ${entry.word}`))
          .catch(fail);
      }
    });
  }

  /* ---------- çizim ---------- */

  function renderTitles() {
    const counts = new Map();
    for (const w of words) {
      const t = str(w.title);
      if (t) counts.set(t, (counts.get(t) || 0) + 1);
    }
    const titles = [...counts.entries()].sort((a, b) => b[1] - a[1] || collator.compare(a[0], b[0]));
    const sig = JSON.stringify(titles);
    if (sig === titleSig) return;
    titleSig = sig;
    if (state.title && !counts.has(state.title)) state.title = "";
    titleSel.replaceChildren(new Option("Tüm dizi ve filmler", ""));
    for (const [t, n] of titles) titleSel.append(new Option(`${t} (${n})`, t));
    titleSel.value = state.title;
  }

  function render() {
    renderTitles();

    const learnedCount = words.reduce((n, w) => n + (w.learned ? 1 : 0), 0);
    $("n-all").textContent = String(words.length);
    $("n-unknown").textContent = String(words.length - learnedCount);
    $("n-known").textContent = String(learnedCount);
    listEl.classList.toggle("list--compact", state.status === "known");
    $("study-btn").disabled = words.length === learnedCount;

    const list = filtered();
    matchCount = list.length;
    const visible = list.slice(0, limit);

    const keep = new Set();
    const fresh = [];
    let prev = null;
    for (const w of visible) {
      let rec = rows.get(w.id);
      if (!rec) {
        rec = createRow();
        rows.set(w.id, rec);
      }
      if (fillRow(rec, w)) fresh.push(rec);
      keep.add(w.id);
      const expected = prev ? prev.nextSibling : listEl.firstChild;
      if (expected !== rec.el) listEl.insertBefore(rec.el, expected);
      prev = rec.el;
    }
    for (const [id, rec] of rows) {
      if (!keep.has(id)) {
        rec.el.remove();
        rows.delete(id);
      }
    }
    for (const rec of fresh) autoGrow(rec.refs.note);

    const isEmpty = words.length === 0;
    const filtering = Boolean(state.q.trim() || state.title);
    const allKnown = !filtering && state.status === "unknown";
    const noneKnown = !filtering && state.status === "known";
    $("no-match-title").textContent = allKnown ? "Bilmediğin kelime kalmadı"
      : noneKnown ? "Bildiğin kelime henüz yok" : "Eşleşen kelime yok";
    $("no-match-text").textContent = allKnown ? "İşaretlediğin bütün kelimeleri biliyorsun. İzlerken karşına çıkan yeni kelimeleri Bilmiyorum ile ekleyebilirsin."
      : noneKnown ? "Bir kelimeyi Biliyorum olarak işaretlediğinde burada görünür."
      : "Arama ya da filtreler bütün kelimeleri eledi.";
    $("empty").hidden = !isEmpty;
    $("no-match").hidden = isEmpty || matchCount > 0;
    document.querySelector(".controls").hidden = isEmpty;
    resultInfo.hidden = isEmpty || !filtering || matchCount === 0;
    resultInfo.textContent = `${matchCount} kelime bulundu`;

    const rest = matchCount - visible.length;
    moreBtn.hidden = rest <= 0;
    moreBtn.textContent = `Daha fazla göster (${rest} kelime kaldı)`;
  }

  function resetAndRender() {
    limit = CHUNK;
    render();
  }

  function loadMore() {
    if (limit >= matchCount) return;
    limit += CHUNK;
    render();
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

  function exportCsv() {
    // Anki için: bilinen kelimelerin çevirisi boş olabildiğinden yalnızca bilmediklerim aktarılır.
    const pool = words.filter((w) => !w.learned);
    if (!pool.length) return toast("Dışa aktarılacak bilmediğin kelime yok.");
    const sorted = pool.sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
    const lines = sorted.map((w) => {
      const source = [sourceName(w), fmtTime(w.videoTime)].filter(Boolean).join(" ");
      return [w.word, w.translation, w.sentence, w.sentenceTranslation, source, w.note].map(csvField).join(",");
    });
    download(`altyazi-kocu-kelimeler-${stamp()}.csv`, "﻿" + lines.join("\r\n") + "\r\n", "text/csv;charset=utf-8");
    toast(`Bilmediğin ${pool.length} kelime CSV olarak indirildi.`);
  }

  function exportJson() {
    if (!words.length) return toast("Dışa aktarılacak kelime yok.");
    download(`altyazi-kocu-kelimeler-${stamp()}.json`, JSON.stringify(words, null, 2), "application/json");
    toast(`${words.length} kelime JSON olarak indirildi.`);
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
    if (num(e.videoTime) !== null) out.videoTime = num(e.videoTime);
    if (num(e.createdAt) !== null) out.createdAt = num(e.createdAt);
    if (num(e.count) !== null) out.count = num(e.count);
    return out;
  }

  async function importFile(file) {
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
      return toast("Dosya çok büyük (20 MB sınırı). Doğru dosyayı seçtiğinden emin ol.", { error: true });
    }
    let data;
    try {
      data = JSON.parse((await file.text()).replace(/^﻿/, ""));
    } catch {
      return toast("Dosya okunamadı: geçerli bir JSON değil. Bu defterden “JSON indir” ile alınmış bir dosya seç.", { error: true, timeout: 8000 });
    }
    const list = Array.isArray(data) ? data : (data && Array.isArray(data.words) ? data.words : null);
    if (!list) {
      return toast("Bu JSON bir kelime listesi içermiyor. Beklenen biçim: kelime kayıtlarından oluşan bir dizi.", { error: true, timeout: 8000 });
    }
    const entries = list.map(cleanImported).filter(Boolean);
    if (!entries.length) {
      return toast("Dosyada içe aktarılabilecek kelime bulunamadı. Her kayıtta en az “word” alanı olmalı.", { error: true, timeout: 8000 });
    }
    try {
      const res = await send({ type: "importWords", entries });
      const skipped = list.length - entries.length;
      const parts = [`${Number(res.added) || 0} kelime eklendi`, `${Number(res.updated) || 0} kelime güncellendi`];
      if (skipped > 0) parts.push(`${skipped} geçersiz kayıt atlandı`);
      toast(parts.join(", ") + ".", { timeout: 6000 });
    } catch (err) {
      fail(err);
    }
  }

  /* ---------- çalışma modu ---------- */

  const study = {
    active: false,
    queue: [],
    index: 0,
    known: 0,
    again: [],
    revealed: false
  };
  const sEl = {
    root: $("study"), stage: $("study-stage"), done: $("study-done"),
    card: $("study-card"), word: $("study-word"), hint: $("study-hint"), back: $("study-back"),
    translation: $("study-translation"), alts: $("study-alts"), sentence: $("study-sentence"),
    sentenceTr: $("study-sentence-tr"), examples: $("study-examples"), note: $("study-note"),
    progress: $("study-progress"), fill: $("study-bar-fill")
  };

  function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function startStudy(pool) {
    const queue = shuffle((pool ?? words.filter((w) => !w.learned && (!state.title || str(w.title) === state.title))).slice());
    if (!queue.length) {
      toast(state.title ? "Bu başlıkta çalışılacak kelime kalmadı." : "Çalışılacak kelime kalmadı.");
      return;
    }
    Object.assign(study, { active: true, queue, index: 0, known: 0, again: [], revealed: false });
    notebook.hidden = true;
    sEl.root.hidden = false;
    sEl.done.hidden = true;
    sEl.stage.hidden = false;
    window.scrollTo(0, 0);
    showCard();
  }

  function showCard() {
    const w = study.queue[study.index];
    study.revealed = false;
    sEl.word.textContent = w.word;
    sEl.word.lang = str(w.sourceLang);
    sEl.translation.textContent = str(w.translation) || "Çeviri kaydedilmemiş";
    const alts = (Array.isArray(w.alternatives) ? w.alternatives : [])
      .filter((a) => typeof a === "string" && a && a !== w.translation);
    sEl.alts.textContent = alts.join(", ");
    sEl.alts.hidden = !alts.length;
    fillSentence(sEl.sentence, str(w.sentence), w.word);
    sEl.sentence.hidden = !str(w.sentence);
    sEl.sentenceTr.textContent = str(w.sentenceTranslation);
    sEl.sentenceTr.hidden = !str(w.sentenceTranslation);
    fillExamples(sEl.examples, w.examples, w.word, "span");
    sEl.note.textContent = str(w.note);
    sEl.note.hidden = !str(w.note);
    setRevealed(false);

    const total = study.queue.length;
    sEl.progress.textContent = `${study.index + 1} / ${total}` + (state.title ? `, ${state.title}` : "");
    sEl.fill.style.width = `${(study.index / total) * 100}%`;
    sEl.card.focus({ preventScroll: true });
  }

  function setRevealed(on) {
    study.revealed = on;
    sEl.back.hidden = !on;
    sEl.hint.hidden = on;
    sEl.card.setAttribute("aria-expanded", String(on));
  }

  function answer(knows) {
    if (!study.active || !sEl.done.hidden) return;
    const w = study.queue[study.index];
    if (knows) {
      study.known++;
      send({ type: "updateWord", id: w.id, patch: { learned: true } }).catch(fail);
    } else {
      study.again.push(w);
    }
    study.index++;
    if (study.index < study.queue.length) showCard();
    else finishStudy();
  }

  function finishStudy() {
    const total = study.queue.length;
    sEl.fill.style.width = "100%";
    sEl.progress.textContent = `${total} / ${total}`;
    sEl.stage.hidden = true;
    sEl.done.hidden = false;
    $("study-done-title").textContent = study.again.length ? "Tur bitti" : "Hepsini biliyorsun";
    $("study-done-text").textContent = study.again.length
      ? `${total} karttan ${study.known} tanesini bildin, ${study.again.length} tanesi tekrar bekliyor.`
      : `${total} kartın hepsi biliyorum olarak işaretlendi.`;
    $("study-retry").hidden = study.again.length === 0;
    (study.again.length ? $("study-retry") : $("study-close")).focus();
  }

  function exitStudy() {
    if (!study.active) return;
    study.active = false;
    sEl.root.hidden = true;
    notebook.hidden = false;
    render();
    $("study-btn").focus();
  }

  function onStudyKey(e) {
    if (!study.active || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === "Escape") {
      e.preventDefault();
      exitStudy();
      return;
    }
    if (!sEl.done.hidden) return;
    const onButton = e.target instanceof HTMLButtonElement;
    if (e.code === "Space") {
      // Odak bir düğmedeyse Space zaten o düğmeyi çalıştırır (kart da bir düğme).
      if (onButton) return;
      e.preventDefault();
      setRevealed(!study.revealed);
    } else if (e.key === "1" || e.key === "ArrowLeft") {
      e.preventDefault();
      if (!e.repeat) answer(false);
    } else if (e.key === "2" || e.key === "ArrowRight") {
      e.preventDefault();
      if (!e.repeat) answer(true);
    }
  }

  /* ---------- bağlama ---------- */

  function bind() {
    let searchTimer = 0;
    searchEl.addEventListener("input", () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.q = searchEl.value;
        resetAndRender();
      }, 180);
    });

    for (const radio of document.querySelectorAll('input[name="status"]')) {
      radio.addEventListener("change", () => {
        if (!radio.checked) return;
        state.status = radio.value;
        resetAndRender();
      });
    }
    titleSel.addEventListener("change", () => {
      state.title = titleSel.value;
      resetAndRender();
    });
    sortSel.addEventListener("change", () => {
      state.sort = sortSel.value;
      resetAndRender();
    });

    $("clear-filters").addEventListener("click", () => {
      state.q = "";
      state.title = "";
      state.status = "all";
      searchEl.value = "";
      titleSel.value = "";
      document.querySelector('input[name="status"][value="all"]').checked = true;
      resetAndRender();
      searchEl.focus();
    });

    moreBtn.addEventListener("click", loadMore);
    // Düğme görünür alana yaklaşınca sıradaki parçayı çiz; düğme klavye için yedek olarak kalır.
    if ("IntersectionObserver" in window) {
      const io = new IntersectionObserver((entries) => {
        if (entries.some((en) => en.isIntersecting)) loadMore();
      }, { rootMargin: "600px 0px" });
      io.observe(moreBtn);
    }

    $("export-csv").addEventListener("click", exportCsv);
    $("export-json").addEventListener("click", exportJson);
    const fileInput = $("import-file");
    $("import-btn").addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", () => {
      const file = fileInput.files?.[0];
      fileInput.value = "";
      importFile(file);
    });

    $("study-btn").addEventListener("click", () => startStudy());
    $("study-exit").addEventListener("click", exitStudy);
    $("study-close").addEventListener("click", exitStudy);
    $("study-retry").addEventListener("click", () => startStudy(study.again));
    sEl.card.addEventListener("click", () => setRevealed(!study.revealed));
    $("study-again").addEventListener("click", () => answer(false));
    $("study-know").addEventListener("click", () => answer(true));
    document.addEventListener("keydown", onStudyKey);

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes.words) return;
      setWords(changes.words.newValue);
      // Çalışma sürerken liste gizli; çıkışta yeniden çizilir.
      if (!study.active) render();
    });
  }

  async function init() {
    bind();
    try {
      const got = await chrome.storage.local.get("words");
      setWords(got.words);
    } catch {
      fail(new Error("Kelimeler okunamadı. Sayfayı yenileyip yeniden dene."));
    }
    render();
  }

  init();
})();
