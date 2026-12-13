// Kartlar: kelime → çevir (Space) → Bilemedim (1) / Biliyordum (2). Kullanıcı kendini değerlendirir.
(() => {
  "use strict";

  const { el, str } = AK;
  const { fillSentence, fillExamples } = AK.data;

  function mount(step, api) {
    const w = step.words[0];
    let revealed = false;

    const wrap = el("div", "card-wrap");
    const card = el("button", "flashcard");
    card.type = "button";
    card.setAttribute("aria-expanded", "false");
    const word = el("span", "flashcard-word", w.word);
    word.lang = api.langOf(w);
    const hint = el("span", "flashcard-hint", "Çeviriyi görmek için tıkla ya da ");
    hint.append(el("kbd", "", "Space"));

    const back = el("span", "flashcard-back");
    back.hidden = true;
    back.append(el("span", "flashcard-translation", str(w.translation)));
    const alts = (Array.isArray(w.alternatives) ? w.alternatives : [])
      .filter((a) => typeof a === "string" && a && a !== w.translation);
    if (alts.length) back.append(el("span", "flashcard-alts", alts.join(", ")));
    if (str(w.sentence)) {
      const s = el("span", "flashcard-sentence");
      s.lang = api.langOf(w);
      fillSentence(s, str(w.sentence), w.word);
      back.append(s);
    }
    if (str(w.sentenceTranslation)) back.append(el("span", "flashcard-sentence-tr", w.sentenceTranslation));
    const examples = el("span", "flashcard-examples");
    fillExamples(examples, w.examples, w.word, "span");
    back.append(examples);
    if (str(w.note)) back.append(el("span", "flashcard-note", w.note));
    card.append(word, hint, back);

    const speak = AK.speak.button(w.word, api.langOf(w), { small: false, size: 18 });
    speak.classList.add("card-speak");
    wrap.append(card, speak);

    const actions = el("div", "round-actions");
    const mk = (label, key, cls, knows) => {
      const b = el("button", `btn btn-lg ${cls}`, label + " ");
      b.type = "button";
      b.disabled = true;
      b.append(el("kbd", "", key));
      b.addEventListener("click", () => answer(knows));
      actions.append(b);
      return b;
    };
    const againBtn = mk("Bilemedim", "1", "", false);
    const knowBtn = mk("Biliyordum", "2", "btn-primary", true);
    const tip = el("p", "round-tip muted small", "Önce kartı çevir, sonra kendini değerlendir.");

    function setRevealed(on) {
      revealed = on;
      back.hidden = !on;
      hint.hidden = on;
      card.setAttribute("aria-expanded", String(on));
      againBtn.disabled = knowBtn.disabled = !on;
      tip.hidden = on;
      if (on) api.announce(`${w.word}: ${str(w.translation)}`);
    }

    let answered = false;
    function answer(knows) {
      if (answered) return;
      if (!revealed) return setRevealed(true);
      answered = true;
      // Öz-değerlendirme: en düşük puanı verir (başka oyun karta düşse de "cards" olarak kaydedilir).
      api.record(w, knows, { game: "cards" });
      api.next();
    }

    card.addEventListener("click", () => setRevealed(!revealed));
    api.stage.append(wrap, actions, tip);
    card.focus({ preventScroll: true });

    return {
      onKey(e) {
        if (e.code === "Space") {
          // Odak bir düğmedeyse Space zaten o düğmeyi çalıştırır (kart da bir düğme).
          if (e.target instanceof HTMLButtonElement) return;
          e.preventDefault();
          setRevealed(!revealed);
        } else if (e.key === "1" || e.key === "ArrowLeft") {
          e.preventDefault();
          if (!e.repeat) answer(false);
        } else if (e.key === "2" || e.key === "ArrowRight") {
          e.preventDefault();
          if (!e.repeat) answer(true);
        }
      }
    };
  }

  AK.study.register({
    id: "cards",
    title: "Kartlar",
    icon: "layers",
    desc: "Kelimeyi gör, anlamını hatırla, kartı çevir ve kendini değerlendir.",
    keys: ["Space", "1", "2"],
    min: 1,
    skill: "recognize",
    usable: () => true,
    mount
  });
})();
