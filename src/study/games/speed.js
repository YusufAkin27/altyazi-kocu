// Hızlı tur: kelime + bir çeviri gösterilir; "Doğru eşleşme mi?" → Hayır (←) / Evet (→).
// Kartların yarısı doğru, yarısı yanlış eşleşmedir. Süreli (60 sn; süre ilk cevapla başlar) ya da
// süresiz oynanır. Her kelime ilk cevabıyla kaydedilir; yanlış bilinen kelime tur içinde yeniden gelir.
(() => {
  "use strict";

  const { el, str, icon } = AK;
  const core = AK.study.core;
  const MIN_TIMED = 8;      // bundan az kelimeyle 60 saniyenin anlamı yok: tur süresiz oynanır
  const MAX_REPEATS = 2;    // yanlış bilinen kelime en çok iki kez daha gelir

  const timedPref = () => AK.settings?.studySpeedTimed !== false;

  function mount(step, api) {
    const words = step.words;
    const candidates = api.ctx.candidates;
    const canTime = words.length >= MIN_TIMED;
    let timed = canTime && timedPref();
    let queue = core.speedDeck(words, candidates);
    const repeats = new Map();
    const firsts = [];        // { word, ok, result }
    let started = false;
    let finished = false;
    let deadline = 0;
    let timer = 0;
    let warned = false;
    let streak = 0;
    let best = 0;
    let right = 0;

    /* üst şerit: süre seçimi + sayaçlar */
    const top = el("div", "speed-top");
    const mode = el("div", "seg seg-sm");
    mode.dataset.noSlide = "1";
    mode.setAttribute("role", "group");
    mode.setAttribute("aria-label", "Süre");
    const mkMode = (label, value) => {
      const b = el("button", "", label);
      b.type = "button";
      b.addEventListener("click", () => setTimed(value, true));
      mode.append(b);
      return b;
    };
    const timedBtn = mkMode(`${core.SPEED_SECONDS} saniye`, true);
    const freeBtn = mkMode("Süresiz", false);

    const info = el("div", "match-info speed-info");
    const timeEl = el("strong", "", "");
    const timeBox = el("span", "speed-time", "Süre ");
    timeBox.append(timeEl);
    const streakEl = el("strong", "", "0");
    const streakBox = el("span", "", "Seri ");
    streakBox.append(streakEl);
    const rightEl = el("strong", "", "0");
    const rightBox = el("span", "", "Doğru ");
    rightBox.append(rightEl);
    info.append(timeBox, streakBox, rightBox);
    top.append(info, mode);

    const clock = el("div", "meter speed-clock");
    clock.setAttribute("aria-hidden", "true");
    const clockFill = el("div", "meter-fill");
    clock.append(clockFill);

    const note = el("p", "round-tip round-tip--left muted small", "");

    /* kart */
    const card = el("div", "speed-card");
    card.tabIndex = -1;
    const wordLine = el("div", "word-line speed-word-line");
    const wordEl = el("p", "speed-word");
    const speakBtn = AK.speak.button("", "", { small: false, size: 18 });
    wordLine.append(wordEl, speakBtn);
    const eq = el("p", "speed-eq", "bu anlama mı geliyor?");
    const shownEl = el("p", "speed-shown");
    card.append(wordLine, eq, shownEl);

    const actions = el("div", "round-actions");
    const mk = (label, key, yes, cls) => {
      const b = el("button", `btn btn-lg ${cls}`);
      b.type = "button";
      b.append(icon(yes ? "check" : "x", 18), el("span", "", label), el("kbd", "", key));
      b.addEventListener("click", () => answer(yes));
      actions.append(b);
      return b;
    };
    mk("Hayır", "←", false, "");
    mk("Evet", "→", true, "btn-primary");

    const prev = el("p", "speed-prev");
    prev.hidden = true;

    const doneTitle = el("h2", "match-done-title", "Bu turda");
    doneTitle.hidden = true;
    const done = el("ul", "word-list");
    done.hidden = true;

    function setTimed(value, save) {
      if (started || !canTime) return;
      timed = value;
      timedBtn.setAttribute("aria-pressed", String(timed));
      freeBtn.setAttribute("aria-pressed", String(!timed));
      timeBox.hidden = !timed;
      clock.hidden = !timed;
      timeEl.textContent = core.fmtClock(core.SPEED_SECONDS * 1000);
      AK.motion.progress(clockFill, 1);
      note.textContent = timed
        ? "Süre ilk cevabınla başlar. Süre bitince tur kapanır; yetişmeyen kelimeler sayılmaz."
        : "Süre yok: kelimeler bitince tur kapanır.";
      if (save) AK.patchSettings({ studySpeedTimed: timed });
    }

    function tick() {
      const left = deadline - Date.now();
      timeEl.textContent = core.fmtClock(Math.max(0, left) + 999);
      AK.motion.progress(clockFill, Math.max(0, left) / (core.SPEED_SECONDS * 1000));
      if (!warned && left <= 10000) {
        warned = true;
        clock.classList.add("is-low");
        api.announce("10 saniye kaldı.");
      }
      if (left <= 0) finish("time");
    }

    function render(lead) {
      const c = queue[0];
      const lang = api.langOf(c.word);
      wordEl.textContent = c.word.word;
      wordEl.lang = lang;
      AK.speak.setButton(speakBtn, c.word.word, lang);
      shownEl.textContent = c.shown;
      api.announce(`${lead ? lead + " " : ""}${c.word.word}: ${c.shown}. Doğru eşleşme mi?`);
    }

    function answer(yes) {
      if (finished || !queue.length) return;
      if (!started) {
        started = true;
        mode.hidden = true;
        note.hidden = true;
        if (timed) {
          deadline = Date.now() + core.SPEED_SECONDS * 1000;
          timer = setInterval(tick, 200);
        }
      }
      const c = queue.shift();
      const ok = yes === c.truth;
      const w = c.word;
      if (!repeats.has(w.id)) {
        repeats.set(w.id, 0);
        firsts.push({ word: w, ok, result: api.record(w, ok, { game: "speed" }) });
        if (ok) right++;
      }
      streak = ok ? streak + 1 : 0;
      best = Math.max(best, streak);
      streakEl.textContent = String(streak);
      rightEl.textContent = String(right);

      // Önceki kartın doğrusu, akışı durdurmadan görünür kalır.
      prev.className = `speed-prev speed-prev--${ok ? "ok" : "bad"}`;
      prev.replaceChildren(icon(ok ? "check" : "x", 16));
      const pw = el("span", "speed-prev-word", w.word);
      pw.lang = api.langOf(w);
      prev.append(pw, el("span", "", `= ${str(w.translation).trim()}`));
      if (!ok) prev.append(el("span", "muted", c.truth ? "(eşleşme doğruydu)" : `(“${c.shown}” değil)`));
      prev.hidden = false;
      AK.motion.play(card, ok ? "ak-confirm" : "ak-shake");

      if (!ok && repeats.get(w.id) < MAX_REPEATS) {
        repeats.set(w.id, repeats.get(w.id) + 1);
        // Hemen ardından gelmesin: kuyruğun sonuna, yeni bir eşleşmeyle.
        queue.push(core.speedCard(w, candidates, Math.random() < 0.5));
      }
      if (!queue.length) return finish("all");
      render(ok ? "Doğru." : `Yanlış. ${w.word}: ${str(w.translation).trim()}.`);
    }

    function finish(reason) {
      if (finished) return;
      finished = true;
      clearInterval(timer);
      card.hidden = true;
      actions.hidden = true;
      prev.hidden = true;
      mode.hidden = true;
      note.hidden = true;
      clock.hidden = true;
      for (const f of firsts) {
        const li = el("li", "word-item");
        li.append(api.wordLine(f.word, { translation: true }));
        const tags = el("span", "word-tags");
        if (!f.ok) tags.append(el("span", "badge badge-danger", "yanlış"));
        tags.append(api.scoreChip(f.result));
        li.append(tags);
        done.append(li);
      }
      doneTitle.hidden = done.hidden = firsts.length === 0;
      const left = words.length - firsts.length;
      const head = reason === "time" ? "Süre doldu" : "Tur tamamlandı";
      api.feedback({
        kind: "done",
        title: `${head}: ${firsts.length} kelime, ${right} doğru, en uzun seri ${best}`
          + (reason === "time" && left > 0 ? ` (${left} kelimeye sıra gelmedi)` : ""),
        auto: false
      });
    }

    api.stage.append(top, clock, note, card, actions, prev, doneTitle, done);
    if (canTime) setTimed(timed, false);
    else {
      mode.hidden = true;
      timeBox.hidden = true;
      clock.hidden = true;
      note.textContent = `Süreli tur için en az ${MIN_TIMED} kelime gerekir; bu tur süresiz.`;
    }
    render("");
    card.focus({ preventScroll: true });

    return {
      onKey(e) {
        if (finished || e.repeat) return;
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          answer(e.key === "ArrowRight");
        }
      },
      destroy() {
        clearInterval(timer);
      }
    };
  }

  AK.study.register({
    id: "speed",
    title: "Hızlı tur",
    icon: "clock",
    desc: "Kelime ve bir çeviri gösterilir: eşleşme doğru mu? 60 saniyede kaç tane; istersen süresiz.",
    keys: ["←", "→"],
    min: 4,
    skill: "recognize",
    group: true,
    // Tek adımda oynanır; süre anlamlı olsun diye tura en az 20 kelime alınır (varsa).
    boardMax: () => 1000,
    roundWords: (n) => Math.max(n, 20),
    requires: (ctx) => (ctx.distinct >= 2 ? "" : "Yanlış eşleşme üretmek için çevirisi farklı en az 2 kelime gerekir."),
    usable: () => true,
    mount
  });
})();
