// Yazarak yanıtlanan oyunlar: Yazma (çeviri ve boşluklu cümle gösterilir) ve Dinleme (kelime
// seslendirilir). Karşılaştırma core.compareTyped ile: büyük/küçük harf ve kenar boşluğu duyarsız,
// yalnızca aksan farkı "neredeyse doğru"; yanlışta doğru yazım harf harf farkla gösterilir.
(() => {
  "use strict";

  const { el, str, icon } = AK;
  const core = AK.study.core;

  function diffNode(typed, target, lang) {
    const d = core.diffLetters(typed, target, lang);
    // Yazılan bambaşka bir kelimeyse harf işaretleri gürültü olur; iki yazımı düz göster.
    if (d.target.filter((c) => c.ok).length * 2 < d.target.length) {
      for (const c of [...d.input, ...d.target]) c.ok = true;
    }
    const box = el("dl", "diff");
    const row = (label, cells, badTag, badLabel) => {
      const dt = el("dt", "", label);
      const dd = el("dd", "diff-text");
      for (const c of cells) {
        if (c.ok) dd.append(document.createTextNode(c.ch));
        else {
          const m = el(badTag, "", c.ch);
          m.title = badLabel;
          dd.append(m);
        }
      }
      box.append(dt, dd);
      return dd;
    };
    if (d.input.length) row("Senin yazdığın", d.input, "del", "fazla ya da yanlış harf");
    row("Doğru yazım", d.target, "ins", "eksik ya da farklı harf").lang = lang;
    return box;
  }

  // Ortak yazma adımı. extra: girdinin üstüne konacak düğümler; hint: ipucu düğmesi olsun mu.
  function typeStep(w, api, { game, label, extra = [], hint = false, keys, other }) {
    const lang = api.langOf(w);
    let hints = 0;
    let done = false;

    const form = el("form", "type-form");
    form.noValidate = true;
    const input = el("input", "field type-input");
    input.type = "text";
    input.autocomplete = "off";
    input.autocapitalize = "off";
    input.spellcheck = false;
    input.setAttribute("autocorrect", "off");
    input.setAttribute("aria-label", "Kelimeyi yaz");
    input.lang = lang;
    input.maxLength = 120;
    const check = el("button", "btn btn-primary btn-lg", "Denetle ");
    check.type = "submit";
    check.append(el("kbd", "", "Enter"));
    form.append(input, check);

    const msg = el("p", "type-msg small", "");
    msg.hidden = true;

    const tools = el("div", "type-tools");
    const mask = el("span", "hint-mask");
    mask.hidden = true;
    let hintBtn = null;
    if (hint) {
      hintBtn = el("button", "btn btn-sm");
      hintBtn.type = "button";
      hintBtn.append(icon("lightbulb", 16), el("span", "", "İpucu"), el("kbd", "", "?"));
      hintBtn.addEventListener("click", useHint);
      tools.append(hintBtn, mask);
    }
    const giveUp = el("button", "btn btn-ghost btn-sm type-giveup", "Bilmiyorum, göster");
    giveUp.type = "button";
    giveUp.addEventListener("click", () => settle("gaveup"));
    tools.append(giveUp);

    function useHint() {
      if (done || hints >= core.hintLimit(w.word)) return;
      hints++;
      mask.textContent = core.hintMask(w.word, hints);
      mask.hidden = false;
      mask.lang = lang;
      if (hints >= core.hintLimit(w.word)) hintBtn.disabled = true;
      api.announce(`İpucu: ilk ${hints} harf ${core.chars(w.word.trim()).slice(0, hints).join(" ")}`);
      input.focus({ preventScroll: true });
    }

    function settle(verdict) {
      if (done) return;
      done = true;
      const typed = input.value;
      input.readOnly = true;
      check.disabled = giveUp.disabled = true;
      if (hintBtn) hintBtn.disabled = true;
      msg.hidden = true;

      const hinted = hints > 0;
      const matched = verdict === "exact" || verdict === "almost";
      const correct = matched && !hinted;
      // İpucuyla bilinen kelime: kutu açısından "bilemedi" (bugün yeniden sorulur) ama puan kaybetmez
      // (hint:true → kazanç 0, ceza yok). İpucuna rağmen yanlış yazılan kelime normal yanlıştır.
      const result = api.record(w, correct, { game, hint: matched && hinted });
      input.classList.add(matched ? "is-correct" : "is-wrong");

      if (verdict === "exact") {
        const note = hinted ? el("p", "feedback-note", "İpucu kullandığın için puan kazanmadın; kelime bugün yeniden sorulacak.") : null;
        api.feedback({ kind: hinted ? "almost" : "ok", title: hinted ? "Doğru, ama ipucuyla" : "Doğru", word: w, detail: note, result });
      } else if (verdict === "almost") {
        const detail = el("div");
        detail.append(el("p", "feedback-note", hinted
          ? "Yalnızca aksan ya da özel harf farkı var; ipucu kullandığın için puan kazanmadın, kelime bugün yeniden sorulacak."
          : "Yalnızca aksan ya da özel harf farkı var; doğru sayıldı. Doğru yazıma dikkat et:"), diffNode(typed, w.word, lang));
        api.feedback({ kind: "almost", title: "Neredeyse doğru", word: w, detail, result, auto: false, say: `Doğru yazım: ${w.word}` });
      } else {
        api.feedback({
          kind: "bad", title: verdict === "gaveup" ? "Doğru cevap" : "Yanlış", word: w,
          detail: verdict === "gaveup" && !typed.trim() ? null : diffNode(typed, w.word, lang),
          result, say: `Doğru yazım: ${w.word}`
        });
      }
    }

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (done) return;
      const verdict = core.compareTyped(input.value, w.word, lang);
      if (verdict === "empty") {
        msg.textContent = "Önce kelimeyi yaz. Hatırlamıyorsan “Bilmiyorum, göster”e bas.";
        msg.hidden = false;
        api.announce(msg.textContent);
        input.focus({ preventScroll: true });
        return;
      }
      // Aynı çeviriye sahip başka bir kelime yazıldıysa yanlış sayma; aranan kelimeyi bir daha sor.
      const twin = verdict === "wrong" ? other?.(input.value) : null;
      if (twin) {
        msg.textContent = `“${twin.word}” de bu anlama geliyor ama aranan kelime başka. Bir daha dene.`;
        msg.hidden = false;
        api.announce(msg.textContent);
        input.select();
        return;
      }
      settle(verdict);
    });
    input.addEventListener("input", () => {
      msg.hidden = true;
    });

    api.stage.append(el("p", "q-label", label), ...extra, form, msg, tools);
    input.focus({ preventScroll: true });

    return {
      input,
      onKey(e) {
        if (done) return;
        if (hint && e.key === "?") {
          e.preventDefault();
          if (!e.repeat) useHint();
          return;
        }
        if (keys?.(e)) return;
        // Odak girdiden çıktıysa yazmaya başlayınca geri dönsün.
        if (e.key.length === 1 && document.activeElement !== input && !(e.target instanceof HTMLButtonElement)) {
          input.focus({ preventScroll: true });
        }
      }
    };
  }

  /* ---------- yazma ---------- */

  function mountTyping(step, api) {
    const w = step.words[0];
    const head = AK.study.parts.prompt(el("p", "prompt-text", str(w.translation)));
    const extra = [head];
    const parts = core.clozeParts(w.sentence, w.word);
    if (parts) {
      const s = AK.study.parts.sentenceNode(parts, api.langOf(w));
      s.node.classList.add("cloze-sentence--sub");
      extra.push(s.node);
    }
    const key = core.translationKey(w);
    const other = (typed) => api.ctx.candidates.find((c) => c.id !== w.id && core.translationKey(c) === key
      && core.compareTyped(typed, c.word, api.langOf(c)) !== "wrong");
    return typeStep(w, api, { game: "typing", label: "Bu anlama gelen kelimeyi yaz", extra, hint: true, other });
  }

  /* ---------- dinleme ---------- */

  function mountListen(step, api) {
    const w = step.words[0];
    const lang = api.langOf(w);
    const say = (rate) => AK.speak(w.word, lang, rate ? { rate } : undefined);

    const controls = el("div", "listen-controls");
    const again = el("button", "btn btn-lg");
    again.type = "button";
    again.append(icon("volume", 18), el("span", "", "Yeniden dinle"), el("kbd", "", "↑"));
    again.addEventListener("click", () => {
      say();
      inst.input.focus({ preventScroll: true });
    });
    const slow = el("button", "btn btn-lg");
    slow.type = "button";
    slow.append(el("span", "", "Yavaş dinle"), el("kbd", "", "↓"));
    slow.addEventListener("click", () => {
      say(0.6);
      inst.input.focus({ preventScroll: true });
    });
    controls.append(again, slow);

    const inst = typeStep(w, api, {
      game: "listen",
      label: "Duyduğun kelimeyi yaz",
      extra: [controls],
      keys(e) {
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          if (!e.repeat) say(e.key === "ArrowDown" ? 0.6 : 0);
          return true;
        }
        return false;
      }
    });
    // Tur bir tıklamayla başladığı için otomatik seslendirmeye izin vardır.
    AK.speak.ready().then(() => say());
    return inst;
  }

  // Dinleme oyunlarının ortak ön koşulu: tarayıcıda öğrenilen dil için ses.
  function needsVoice(ctx) {
    if (!AK.speak.supported) return "Bu tarayıcı seslendirmeyi desteklemiyor.";
    if (!AK.speak.hasVoice(ctx.learnLang)) return `Bu cihazda ${AK.langName(ctx.learnLang)} için ses yüklü değil.`;
    return "";
  }
  AK.study.parts = Object.assign(AK.study.parts ?? {}, { needsVoice });

  AK.study.register({
    id: "typing",
    title: "Yazma",
    icon: "keyboard",
    desc: "Çevirisini gördüğün kelimeyi yaz. Takılırsan ipucu al; yanlışta fark harf harf gösterilir.",
    keys: ["Enter", "?"],
    min: 1,
    skill: "recall",
    usable: () => true,
    mount: mountTyping
  });

  AK.study.register({
    id: "listen",
    title: "Dinleme (yaz)",
    icon: "volume",
    desc: "Kelimeyi dinle ve duyduğunu yaz.",
    keys: ["Enter", "↑"],
    min: 1,
    skill: "listen",
    requires: needsVoice,
    emptyReason: "Seçili kelimelerin dili için ses yok.",
    usable: (w) => AK.speak.hasVoice(str(w.sourceLang)),
    mount: mountListen
  });
})();
