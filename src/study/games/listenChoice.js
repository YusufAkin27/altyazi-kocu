// Dinle ve seç: kelime seslendirilir; dört çeviri seçeneğinden doğrusu seçilir (yazmak istemeyenler
// için dinleme). ↑ yeniden, ↓ yavaş dinletir; 1–4 seçer. Tarayıcıda öğrenilen dil için ses yoksa kapalıdır.
(() => {
  "use strict";

  const { el, str, icon } = AK;
  const core = AK.study.core;

  function mount(step, api) {
    const w = step.words[0];
    const lang = api.langOf(w);
    const options = core.makeChoices(w, api.ctx.candidates, { show: "translation" });
    // Çeldirici çıkmadıysa ya da ses yoksa kelime boşa gitmesin: kart olarak sor.
    if (options.length < 2 || !AK.speak.hasVoice(lang)) return AK.study.games.cards.mount(step, api);

    const say = (rate) => AK.speak(w.word, lang, rate ? { rate } : undefined);

    const controls = el("div", "listen-controls");
    const again = el("button", "btn btn-lg");
    again.type = "button";
    again.append(icon("volume", 18), el("span", "", "Yeniden dinle"), el("kbd", "", "↑"));
    again.addEventListener("click", () => say());
    const slow = el("button", "btn btn-lg");
    slow.type = "button";
    slow.append(el("span", "", "Yavaş dinle"), el("kbd", "", "↓"));
    slow.addEventListener("click", () => say(0.6));
    controls.append(again, slow);

    let answered = false;
    const list = AK.study.parts.optionList(options, "", (opt) => {
      answered = true;
      const result = api.record(w, opt.correct, { game: "listenChoice" });
      api.feedback({
        kind: opt.correct ? "ok" : "bad", word: w, result,
        say: opt.correct ? `${w.word}: ${str(w.translation)}` : `Duyduğun kelime ${w.word}. Doğru cevap: ${str(w.translation)}`
      });
    });

    api.stage.append(el("p", "q-label", "Duyduğun kelimenin anlamı hangisi?"), controls, list.node);
    again.focus({ preventScroll: true });
    // Tur bir tıklamayla başladığı için otomatik seslendirmeye izin vardır.
    AK.speak.ready().then(() => {
      if (!answered) say();
    });

    return {
      onKey(e) {
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          if (!e.repeat) say(e.key === "ArrowDown" ? 0.6 : 0);
          return;
        }
        list.onKey(e);
      }
    };
  }

  AK.study.register({
    id: "listenChoice",
    title: "Dinle ve seç",
    icon: "volume",
    desc: "Kelimeyi dinle, dört seçenekten anlamını bul. Yazmak gerekmez.",
    keys: ["1–4", "↑"],
    min: 1,
    skill: "listen",
    requires: (ctx) => AK.study.parts.needsVoice(ctx) || AK.study.parts.needsFour(ctx),
    emptyReason: "Seçili kelimelerin dili için ses yok.",
    usable: (w) => AK.speak.hasVoice(str(w.sourceLang)),
    mount
  });
})();
