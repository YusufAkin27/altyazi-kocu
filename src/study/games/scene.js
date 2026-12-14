// Replik avı: Bir kelimeye karşılık aynı dilde iki veya üç eksik replik.
(() => {
  "use strict";

  const { el, str } = AK;
  const { prompt, optionList } = AK.study.parts;

  function mount(step, api) {
    const w = step.words[0];
    const lang = api.langOf(w);
    const options = api.ctx.scenes.options(w);
    const cue = prompt(el("div", "scene-cue"));
    const word = el("span", "prompt-text", w.word);
    word.lang = lang;
    cue.append(word, AK.speak.button(w.word, lang), el("span", "scene-meaning", w.translation));

    const list = optionList(options, lang, (opt) => {
      // Cevap verildikten sonra yanlış seçeneklerin de asıl cümlesini göster.
      list.node.querySelectorAll(".option-text").forEach((node, i) => {
        node.textContent = options[i].sentence;
      });
      const detail = el("div", "scene-detail");
      const meta = [AK.data.sourceName(w), AK.data.fmtTime(w.videoTime)].filter(Boolean).join(" · ");
      if (meta) detail.append(el("p", "small muted", meta));
      if (w.sentenceTranslation) detail.append(el("p", "", str(w.sentenceTranslation)));
      detail.append(AK.speak.button(w.sentence, lang, { small: false }));
      api.feedback({
        kind: opt.correct ? "ok" : "bad", word: w, detail,
        result: api.record(w, opt.correct), say: w.sentence
      });
    });
    api.stage.append(el("p", "q-label", "Bu kelimeyi hangi replikte kaydettin?"), cue, list.node);
    cue.focus({ preventScroll: true });
    return { onKey: list.onKey };
  }

  AK.study.register({
    id: "scene", title: "Replik avı", icon: "cloze", skill: "context",
    desc: "Kelimeyi gördüğün sahneyi hatırla. Eksik replikler arasından doğru olanı seç.",
    keys: ["1–3"], min: 1,
    emptyReason: "Aynı dilde farklı kelimeler içeren en az iki uygun replik gerekiyor.",
    usable: (w, ctx) => ctx.scenes.usable(w),
    mount
  });
})();
