// Seçenekli oyunlar: Çoktan seçmeli (kelime → çeviri ya da çeviri → kelime) ve Boşluk doldurma
// (bağlam cümlesindeki boşluğa gelen kelime). Çeldiriciler kullanıcının kendi kelimelerinden gelir.
(() => {
  "use strict";

  const { el, str, icon } = AK;
  const core = AK.study.core;

  // Numaralı seçenek listesi. pick(option) bir kez çağrılır; reveal doğruyu/yanlışı işaretler.
  function optionList(options, lang, onPick) {
    const list = el("ol", "options");
    let locked = false;
    const rows = options.map((opt, i) => {
      const li = el("li");
      const b = el("button", "option");
      b.type = "button";
      const text = el("span", "option-text", opt.text);
      if (lang) text.lang = lang;
      const mark = el("span", "option-mark");
      b.append(el("kbd", "", String(i + 1)), text, mark);
      b.addEventListener("click", () => choose(i));
      li.append(b);
      list.append(li);
      return { opt, b, mark };
    });

    function choose(i) {
      const row = rows[i];
      if (locked || !row) return;
      locked = true;
      for (const r of rows) {
        // disabled yerine aria-disabled: seçenekler okunabilir kalsın, odak kaybolmasın.
        r.b.setAttribute("aria-disabled", "true");
        r.b.tabIndex = -1;
        if (r.opt.correct) {
          r.b.classList.add("is-correct");
          r.mark.append(icon("check", 18));
          r.mark.append(el("span", "visually-hidden", "doğru cevap"));
        } else if (r === row) {
          r.b.classList.add("is-wrong");
          r.mark.append(icon("x", 18));
          r.mark.append(el("span", "visually-hidden", "senin seçimin, yanlış"));
        }
      }
      onPick(row.opt);
    }

    return {
      node: list,
      onKey(e) {
        if (e.repeat) return;
        const n = Number(e.key);
        if (Number.isInteger(n) && n >= 1 && n <= rows.length) {
          e.preventDefault();
          choose(n - 1);
        }
      }
    };
  }

  function prompt(node) {
    node.classList.add("prompt");
    node.tabIndex = -1;
    return node;
  }

  /* ---------- çoktan seçmeli ---------- */

  function mountChoice(step, api) {
    const w = step.words[0];
    const reverse = Math.random() < 0.5;
    const options = core.makeChoices(w, api.ctx.candidates, { show: reverse ? "word" : "translation" });
    // Çakışmalar yüzünden çeldirici çıkmadıysa kelime boşa gitmesin: kart olarak sor.
    if (options.length < 2) return AK.study.games.cards.mount(step, api);

    const label = el("p", "q-label", reverse ? "Bu anlama gelen kelime hangisi?" : "Bu kelimenin anlamı hangisi?");
    let head;
    if (reverse) head = prompt(el("p", "prompt-text", str(w.translation)));
    else {
      head = prompt(el("div", "word-line prompt-word"));
      const word = el("p", "prompt-text", w.word);
      word.lang = api.langOf(w);
      head.append(word, AK.speak.button(w.word, api.langOf(w), { small: false, size: 18 }));
    }

    const list = optionList(options, reverse ? api.langOf(w) : "", (opt) => {
      const result = api.record(w, opt.correct, { game: "choice" });
      api.feedback({
        kind: opt.correct ? "ok" : "bad", word: w, result,
        say: opt.correct ? "" : `Doğru cevap: ${reverse ? w.word : str(w.translation)}`
      });
    });

    api.stage.append(label, head, list.node);
    head.focus({ preventScroll: true });
    return { onKey: list.onKey };
  }

  /* ---------- boşluk doldurma ---------- */

  function sentenceNode(parts, lang) {
    const p = el("p", "cloze-sentence");
    p.lang = lang;
    const gaps = [];
    for (const part of parts) {
      if (!part.gap) {
        p.append(document.createTextNode(part.text));
        continue;
      }
      const gap = el("span", "gap");
      gap.append(el("span", "visually-hidden", "boşluk"));
      gap.dataset.answer = part.text;
      gaps.push(gap);
      p.append(gap);
    }
    return {
      node: p,
      fill() {
        for (const g of gaps) {
          g.classList.add("gap--filled");
          g.textContent = g.dataset.answer;
        }
      }
    };
  }

  function mountCloze(step, api) {
    const w = step.words[0];
    const parts = core.clozeParts(w.sentence, w.word);
    const options = core.makeChoices(w, api.ctx.candidates, { show: "word" });
    if (!parts || options.length < 2) return AK.study.games.cards.mount(step, api);

    const label = el("p", "q-label", "Boşluğa hangi kelime gelir?");
    const sentence = sentenceNode(parts, api.langOf(w));
    prompt(sentence.node);
    const clue = el("p", "cloze-clue muted", str(w.sentenceTranslation) || `Anlamı: ${str(w.translation)}`);

    const list = optionList(options, api.langOf(w), (opt) => {
      sentence.fill();
      const result = api.record(w, opt.correct, { game: "cloze" });
      api.feedback({
        kind: opt.correct ? "ok" : "bad", word: w, result,
        say: opt.correct ? "" : `Doğru cevap: ${w.word}`
      });
    });

    api.stage.append(label, sentence.node, clue, list.node);
    sentence.node.focus({ preventScroll: true });
    return { onKey: list.onKey };
  }

  const needsFour = (ctx) => (ctx.distinct >= 4 ? "" : "Seçenek üretmek için çevirisi farklı en az 4 kelime gerekir.");

  AK.study.register({
    id: "choice",
    title: "Çoktan seçmeli",
    icon: "list",
    desc: "Dört seçenekten doğru çeviriyi (ya da kelimeyi) bul. İki yön karışık gelir.",
    keys: ["1–4"],
    min: 1,
    skill: "recognize",
    requires: needsFour,
    usable: () => true,
    mount: mountChoice
  });

  AK.study.register({
    id: "cloze",
    title: "Boşluk doldurma",
    icon: "cloze",
    desc: "Kelimeyi kaydettiğin cümledeki boşluğa doğru kelimeyi yerleştir.",
    keys: ["1–4"],
    min: 1,
    skill: "context",
    requires: needsFour,
    emptyReason: "Cümlesiyle kaydedilmiş kelime yok.",
    usable: (w) => core.clozeParts(w.sentence, w.word) !== null,
    mount: mountCloze
  });

  AK.study.parts = Object.assign(AK.study.parts ?? {}, { sentenceNode, prompt, optionList, needsFour });
})();
