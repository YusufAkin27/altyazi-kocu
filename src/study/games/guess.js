// Harf tahmini: çeviri ve boş harf kutuları gösterilir; kelime harf harf tahmin edilir (ekran klavyesi
// ya da fiziksel klavye). Doğru harf geçtiği bütün kutuları açar; altı yanlış tahminden sonra kelime
// yanlış sayılır. Kalan hak sade noktalarla gösterilir. Ekran klavyesi dilin temel alfabesinden ve
// kullanıcının o dildeki kelimelerinde geçen diğer harflerden kurulur (core.keyboardLetters).
(() => {
  "use strict";

  const { el, str } = AK;
  const core = AK.study.core;

  function mount(step, api) {
    const w = step.words[0];
    const lang = api.langOf(w);
    const slots = core.letterSlots(w.word, lang);
    const row = AK.study.parts.letterRow(slots, lang);
    const left = AK.study.parts.chances("Kalan hak", core.GUESS_MAX_WRONG);
    // Aynı dildeki diğer kelimelerin harfleri de klavyeye girer: aksanlı tek harf ipucu olmasın.
    const others = api.ctx.candidates.filter((c) => api.langOf(c) === lang).map((c) => c.word);
    const letters = core.keyboardLetters(w.word, lang, others);
    let misses = 0;
    let done = false;

    const head = AK.study.parts.prompt(el("p", "prompt-text", str(w.translation)));

    const board = el("div", "key-grid");
    board.lang = lang;
    board.setAttribute("role", "group");
    board.setAttribute("aria-label", "Harfler");
    const keys = new Map();
    for (const ch of letters) {
      const b = el("button", "key", ch);
      b.type = "button";
      b.setAttribute("aria-label", `Harf ${ch}`);
      b.addEventListener("click", () => guess(ch));
      board.append(b);
      keys.set(ch, { el: b, used: false });
    }

    const tools = el("div", "type-tools");
    const giveUp = el("button", "btn btn-ghost btn-sm type-giveup", "Bilmiyorum, göster");
    giveUp.type = "button";
    giveUp.addEventListener("click", () => settle(false, true));
    tools.append(left.node, giveUp);

    function guess(ch) {
      const key = keys.get(ch);
      if (done || !key || key.used) return;
      key.used = true;
      key.el.setAttribute("aria-disabled", "true");
      const hits = core.guessHits(slots, ch, lang);
      if (hits.length) {
        key.el.classList.add("is-hit");
        key.el.setAttribute("aria-label", `Harf ${ch}, kelimede var`);
        for (const i of hits) row.fill(i);
        if (row.done()) return settle(true, false);
        api.announce(`${ch}: ${hits.length} yerde. ${row.text()}.`);
      } else {
        misses++;
        key.el.classList.add("is-miss");
        key.el.setAttribute("aria-label", `Harf ${ch}, kelimede yok`);
        left.set(misses);
        AK.motion.play(row.node, "ak-shake");
        if (misses >= core.GUESS_MAX_WRONG) return settle(false, false);
        api.announce(`${ch} yok. Kalan hak ${core.GUESS_MAX_WRONG - misses}.`);
      }
    }

    function settle(correct, gaveUp) {
      if (done) return;
      done = true;
      for (const k of keys.values()) {
        k.el.setAttribute("aria-disabled", "true");
        k.el.tabIndex = -1;
      }
      giveUp.disabled = true;
      if (!correct) row.reveal();
      board.hidden = true;
      const result = api.record(w, correct, { game: "guess" });
      if (correct) {
        const note = misses ? el("p", "feedback-note", `${misses} yanlış tahminle buldun.`) : null;
        api.feedback({ kind: "ok", word: w, detail: note, result });
      } else {
        api.feedback({
          kind: "bad", title: gaveUp ? "Doğru cevap" : "Hakların bitti", word: w, result,
          say: `Doğru yazım: ${w.word}`
        });
      }
    }

    api.stage.append(el("p", "q-label", "Harf harf tahmin ederek bu anlama gelen kelimeyi bul"), head, row.node, tools, board);
    row.node.focus({ preventScroll: true });

    return {
      onKey(e) {
        if (done || e.repeat || e.isComposing || e.key.length > 2) return;
        if (e.code === "Space" || e.key === "Enter" || !core.isLetter(e.key)) return;
        const ch = core.lower(e.key, lang);
        if (!keys.has(ch)) return;
        e.preventDefault();
        guess(ch);
      }
    };
  }

  AK.study.register({
    id: "guess",
    title: "Harf tahmini",
    icon: "keyboard",
    desc: "Çevirisi verilen kelimeyi harf harf tahmin et. Altı yanlış tahmin hakkın var.",
    keys: ["A–Z"],
    min: 1,
    skill: "recall",
    emptyReason: `Harf harf tahmin edilebilecek (en az ${core.GUESS_MIN_LETTERS} harfli) kelime yok.`,
    usable: (w, ctx) => core.guessUsable(w.word, str(w.sourceLang) || ctx.learnLang),
    mount
  });
})();
