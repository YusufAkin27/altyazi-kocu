// Kelime Defteri. Puanla öğrenme (0.20): bilmediklerim satırında öğrenme puanı görünür ve kelime ancak
// oyunlarda puan kazanarak "biliyorum" olur; burada bilmiyorum → biliyorum yapan bir denetim yoktur.
// Bildiklerim satırındaki "Bilmediklerime geri al" kelimeyi yeniden çalışılacaklara alır (puan 40'a iner).
(() => {
  "use strict";

  const CHUNK = 60;
  const SCORE_MAX = 100;
  const SCORE_DAY_CAP = 40;

  const $ = (id) => document.getElementById(id);
  const listEl = $("list");
  const moreBtn = $("more");
  const searchEl = $("search");
  const titleSel = $("title-filter");
  const sortSel = $("sort");
  const resultInfo = $("result-info");

  let words = [];
  const state = { q: "", status: "unknown", title: "", sort: "newest" };
  let limit = CHUNK;
  let matchCount = 0;
  const rows = new Map(); // id -> { el, refs, entry, sig, noteTimer }
  let titleSig = "";

  const dateFmt = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "long", year: "numeric" });
  const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

  const { el, str, send, toast, fail } = AK;
  const { fmtTime, sourceName, safeUrl, fillSentence, fillExamples } = AK.data;

  function fold(s) {
    // "İ".toLowerCase() "i" + birleşen nokta üretir; aramada sorun çıkarmasın.
    return String(s).toLowerCase().replace(/\u0307/g, "").normalize("NFC");
  }

  /* ---------- veri ---------- */

  function setWords(raw) {
    words = AK.data.cleanWords(raw);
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
    const wrong = (w) => Math.max(0, Math.floor(Number(w.wrong) || 0));
    switch (state.sort) {
      // Öğrenmeye en yakın: puanı yüksek bilmediklerim önce; bildiklerim (zaten öğrenilmiş) sona.
      case "score": out.sort((a, b) => Boolean(a.learned) - Boolean(b.learned) || scoreOf(b) - scoreOf(a) || time(b) - time(a)); break;
      case "wrong": out.sort((a, b) => wrong(b) - wrong(a) || scoreOf(a) - scoreOf(b) || time(b) - time(a)); break;
      case "oldest": out.sort((a, b) => time(a) - time(b)); break;
      case "alpha": out.sort((a, b) => collator.compare(a.word, b.word)); break;
      case "count": out.sort((a, b) => count(b) - count(a) || time(b) - time(a)); break;
      default: out.sort((a, b) => time(b) - time(a));
    }
    return out;
  }

  /* ---------- puan ---------- */

  const scoreOf = (w) => {
    const n = Math.floor(Number(w?.score));
    return Number.isFinite(n) && n > 0 ? Math.min(n, SCORE_MAX) : 0;
  };

  function todayKey() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }
  // Kelime bugünkü puan sınırına ulaştı mı? (Yarın yeniden puan kazanabilir.)
  const cappedToday = (w) => !w.learned && scoreOf(w) < SCORE_MAX && str(w.scoreDay) === todayKey() && Number(w.scoreDayGain) >= SCORE_DAY_CAP;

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
    // "Dinle" düğmesi: o dil için tarayıcıda ses yoksa gizli kalır (AK.speak, shell.js).
    const wordLine = el("div", "word-line");
    r.speak = AK.speak.button("", "");
    wordLine.append(r.word, r.speak);
    r.edit = el("button", "edit-translation");
    r.edit.type = "button";
    r.edit.setAttribute("aria-haspopup", "dialog");
    r.edit.addEventListener("click", () => openEditor(rec.entry));
    head.append(wordLine, r.translation, r.alts, r.edit);

    const ctx = el("div", "entry-context");
    r.sentence = el("p", "entry-sentence");
    r.sentenceTr = el("p", "entry-sentence-tr");
    r.examples = el("ul", "entry-examples");
    r.examples.setAttribute("aria-label", "Örnek cümleler");
    r.meta = el("p", "entry-meta");
    r.note = el("textarea", "entry-note");
    r.note.rows = 1;
    r.note.placeholder = "Not ekle";
    r.note.setAttribute("aria-label", "Not");
    r.note.maxLength = 2000;
    ctx.append(r.sentence, r.sentenceTr, r.examples, r.meta, r.note);

    const actions = el("div", "entry-actions");
    // Bilmediklerim: öğrenme puanı (çubuk + sayı), bugünlük sınır notu ve Çalış bağlantısı.
    r.progress = el("div", "entry-progress");
    r.score = el("span", "score entry-score");
    const meter = el("span", "meter score-meter");
    meter.setAttribute("aria-hidden", "true");
    r.scoreFill = el("span", "meter-fill");
    meter.append(r.scoreFill);
    r.scoreNum = el("span", "score-num");
    r.score.append(meter, r.scoreNum);
    r.capped = el("span", "entry-capped", "bugünlük doldu");
    r.capped.title = "Bu kelime bugün kazanabileceği en çok puanı (40) kazandı; yarın yeniden artar.";
    r.study = el("a", "entry-study", "Çalış");
    r.progress.append(r.score, r.capped, r.study);
    // Bildiklerim: yeniden çalışılacaklara alma düğmesi.
    r.demote = el("button", "btn btn-sm entry-demote", "Bilmediklerime geri al");
    r.demote.type = "button";

    r.remove = el("button", "btn btn-ghost btn-icon btn-sm entry-remove");
    r.remove.type = "button";
    r.remove.title = "Sil";
    r.remove.append(AK.icon("trash", 16));
    actions.append(r.progress, r.demote, r.remove);

    rec.el.append(head, ctx, actions);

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

    // Biliyorum → bilmiyorum (onaysız). Toast'taki "Geri al" yalnızca az önce geri alınan bu kelimeyi
    // önceki durumuna döndürür (sözleşmedeki geri-al akışı); bunun dışında defterden bir kelimeyi
    // "biliyorum" yapmanın yolu yoktur.
    r.demote.addEventListener("click", () => {
      const entry = rec.entry;
      if (!entry || !entry.learned) return;
      const was = Boolean(entry.learned);
      send({ type: "updateWord", id: entry.id, patch: { learned: false } }).then(() => {
        toast(`Bilmediklerine geri alındı: ${entry.word}`, {
          actionLabel: "Geri al",
          onAction: () => send({ type: "updateWord", id: entry.id, patch: { learned: was } }).catch(fail)
        });
      }).catch(fail);
    });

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
    AK.speak.setButton(r.speak, w.word, str(w.sourceLang));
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
    const mastered = Number(w.masteredAt);
    if (w.learned && Number.isFinite(mastered) && mastered > 0) {
      const t = el("time", "entry-mastered", `Öğrenildi: ${dateFmt.format(mastered)}`);
      t.dateTime = new Date(mastered).toISOString();
      r.meta.append(t);
    }

    const learned = Boolean(w.learned);
    const score = scoreOf(w);
    r.progress.hidden = learned;
    r.demote.hidden = !learned;
    r.scoreFill.style.width = "100%";
    r.scoreFill.style.transform = `scaleX(${score / SCORE_MAX})`;
    r.scoreNum.textContent = `${score} / ${SCORE_MAX}`;
    r.score.title = "Öğrenme puanı: oyunlarda doğru cevapla artar, 100’e ulaşınca kelime Bildiklerim’e geçer.";
    r.score.setAttribute("role", "img");
    r.score.setAttribute("aria-label", `Öğrenme puanı ${score} / ${SCORE_MAX}`);
    r.capped.hidden = !cappedToday(w);
    const hasTranslation = Boolean(AK.study.core.translationKey(w));
    r.edit.textContent = hasTranslation ? "Çeviriyi düzenle" : "Çeviri ekle";
    r.edit.setAttribute("aria-label", w.word + " · " + r.edit.textContent);
    r.study.hidden = !AK.study.core.eligible(w);
    r.study.href = "../study/study.html#word=" + encodeURIComponent(w.id);
    r.study.setAttribute("aria-label", `${w.word}: oyunlarla çalış`);
    r.demote.setAttribute("aria-label", `${w.word}: bilmediklerime geri al`);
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
    const studyBtn = $("study-btn");
    const nothingToStudy = !words.some((w) => AK.study.core.eligible(w) && (!state.title || w.title === state.title));
    studyBtn.setAttribute("aria-disabled", String(nothingToStudy));
    studyBtn.tabIndex = nothingToStudy ? -1 : 0;
    if (nothingToStudy) studyBtn.removeAttribute("href");
    else studyBtn.href = "../study/study.html" + (state.title ? "?title=" + encodeURIComponent(state.title) : "");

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
    $("no-match-text").textContent = allKnown ? "Listendeki bütün kelimeleri biliyorsun. İzlerken karşına çıkan yeni kelimeler tıkladıkça buraya eklenir."
      : noneKnown ? "Bir kelime Çalış’taki oyunlarda 100 puana ulaşınca ya da altyazıda “Zaten biliyorum” dediğinde burada görünür."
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

  /* ---------- bağlama ---------- */

  let editing = null;
  let languages;
  const dialog = $("word-dialog");

  function openEditor(entry) {
    editing = entry;
    languages = {
      sourceLang: entry?.sourceLang || AK.settings.learnLang,
      targetLang: entry?.targetLang || AK.settings.targetLang
    };
    $("word-form").reset();
    $("editor-title").textContent = entry ? "Çeviriyi düzenle" : "Kelime ekle";
    $("editor-language").textContent = AK.langName(languages.sourceLang) + " → " + AK.langName(languages.targetLang);
    $("editor-error").hidden = true;
    $("word-input").value = entry?.word ?? "";
    $("word-input").readOnly = Boolean(entry);
    $("translation-input").value = entry?.translation ?? "";
    $("new-context").hidden = Boolean(entry);
    dialog.showModal();
    $(entry ? "translation-input" : "word-input").focus();
  }

  async function submitWord(event) {
    event.preventDefault();
    if ($("save-word").disabled) return;
    const word = $("word-input").value.trim();
    const translation = $("translation-input").value.trim();
    try {
      if (!AK.data.normalizeId(word) || !AK.study.core.translationKey({ translation })) {
        throw new Error("Kelime ve çeviri alanlarına en az bir harf veya sayı yaz.");
      }
      $("save-word").disabled = $("cancel-word").disabled = true;
      if (editing) {
        await send({ type: "updateWord", id: editing.id, patch: { translation } });
      } else {
        const entry = { word, translation, ...languages,
          sentence: $("sentence-input").value.trim(), title: $("source-input").value.trim() };
        await send({ type: "saveWord", createOnly: true, entry });
        searchEl.value = state.q = "";
        titleSel.value = state.title = "";
        sortSel.value = state.sort = "newest";
        state.status = "unknown";
        document.querySelector('input[name="status"][value="unknown"]').checked = true;
        resetAndRender();
      }
      dialog.close();
      toast(editing ? "Çeviri güncellendi." : "Kelime defterine eklendi.");
    } catch (err) {
      $("editor-error").textContent = err.message;
      $("editor-error").hidden = false;
    } finally {
      $("save-word").disabled = $("cancel-word").disabled = false;
    }
  }

  function bind() {
    $("new-word").addEventListener("click", () => openEditor(null));
    $("cancel-word").addEventListener("click", () => dialog.close());
    dialog.addEventListener("cancel", (e) => {
      if ($("save-word").disabled) e.preventDefault();
    });
    $("word-form").addEventListener("submit", submitWord);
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

    AK.data.bindDataButtons(() => words);

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes.words) return;
      setWords(changes.words.newValue);
      render();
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
