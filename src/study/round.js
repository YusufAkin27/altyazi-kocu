// Tur motoru: adımları sırayla oynatır, sonuçları kaydeder (reviewWord + studyStats), geri bildirim
// panelini ve tur sonu ekranını çizer. Oyunlar AK.study.register({...}) ile eklenir (games/*.js).
//
// Oyun tanımı: { id, title, icon, desc, keys, min, skill, group?, distinct?, boardMax?(), roundWords?(n),
//                requires?(ctx), emptyReason?, usable(word, ctx), mount(step, api) }
//   skill: "recognize" | "recall" | "context" | "listen" (ana ekrandaki grup; karışık turda puan bandı)
//   group: adım birden çok kelime taşır (tahta oyunları); distinct: tahtadaki kelimeler çakışmamalı
//   mount(step, api) → { onKey?(e), destroy?() }
//   api: stage, ctx, langOf(word), record(word, correct, {game, hint}) → sonuç, feedback({kind, title,
//        word, detail, auto, result, say}), next(), announce(metin), wordLine(word), scoreChip(sonuç)
//
// Puan (0.20): her kayıt service worker'a { type:"reviewWord", id, correct, game, hint? } olarak gider;
// yanıttaki delta / promoted / capped geri bildirimde ve tur sonunda gösterilir. Kelimeyi "biliyorum"
// yapan tek şey budur (puan 100'e ulaşınca worker kendisi işaretler); arayüz learned göndermez.
(() => {
  "use strict";

  const { el, str, send, toast, icon } = AK;
  const core = AK.study.core;
  const $ = (id) => document.getElementById(id);

  const games = {};
  AK.study.games = games;
  AK.study.register = (def) => {
    games[def.id] = def;
  };

  const ui = {
    home: $("study-home"), round: $("round"), title: $("round-title"), progress: $("round-progress"),
    bar: $("round-bar"), stage: $("round-stage"), feedback: $("round-feedback"), live: $("round-live"),
    summary: $("summary"), sumTitle: $("summary-title"), sumText: $("summary-text"), sumBody: $("summary-body")
  };

  const AUTO_NEXT_MS = 1300;
  const R = {
    active: false, phase: "idle", // idle | play | feedback | summary
    opts: null, steps: [], index: 0, total: 0, results: new Map(), pending: [],
    current: null, startedAt: 0, autoTimer: 0, sendFailed: false
  };

  const langOf = (w) => str(w?.sourceLang) || str(AK.settings?.learnLang) || "en";
  const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : "0");

  /* ---------- kayıt ---------- */

  let statChain = Promise.resolve();
  function bumpStat(correct) {
    statChain = statChain.then(async () => {
      const got = await chrome.storage.local.get("studyStats");
      await chrome.storage.local.set({ studyStats: core.addStat(got.studyStats, correct) });
    }).catch((err) => console.warn("[Altyazı Koçu]", err));
  }

  // Her kelime bir turda bir kez kaydedilir; yanıt gelince puan ve kutu bilgisi sonuç kaydına eklenir.
  // opts.game: puan tablosundaki oyun (verilmezse adımın oyunu); opts.hint: yardımla verilen cevap
  // (puan ne artar ne düşer).
  function record(word, correct, opts = {}) {
    if (!R.active || R.results.has(word.id)) return null;
    const res = {
      word, correct: Boolean(correct), hint: opts.hint === true,
      game: str(opts.game) || (R.steps[R.index]?.game ?? ""),
      before: core.scoreOf(word), entry: null, delta: 0, promoted: false, capped: false, failed: false
    };
    R.results.set(word.id, res);
    updateProgress();
    bumpStat(res.correct);
    const msg = { type: "reviewWord", id: word.id, correct: res.correct, game: res.game };
    if (res.hint) msg.hint = true;
    const p = send(msg).then((r) => {
      res.entry = r.entry ?? null;
      res.delta = Number.isFinite(Number(r.delta)) ? Number(r.delta) : 0;
      res.promoted = r.promoted === true;
      res.capped = r.capped === true;
    }).catch((err) => {
      res.failed = true;
      // Art arda aynı hatayı yığma: turda bir kez söyle.
      if (!R.sendFailed) toast(`Sonuç kaydedilemedi: ${err.message}`, { error: true });
      R.sendFailed = true;
    });
    R.pending.push(p);
    res.saved = p;
    return res;
  }

  /* ---------- ortak parçalar ---------- */

  function announce(text) {
    // Aynı metin art arda gelirse de okunması için önce boşalt.
    ui.live.textContent = "";
    requestAnimationFrame(() => {
      ui.live.textContent = text;
    });
  }

  // "kelime [dinle]" satırı; çeviri istenirse altına eklenir.
  function wordLine(word, { translation = false, tag = "p" } = {}) {
    const wrap = el("div", "answer");
    const line = el("div", "word-line");
    const w = el(tag, "answer-word", word.word);
    w.lang = langOf(word);
    line.append(w, AK.speak.button(word.word, langOf(word)));
    wrap.append(line);
    if (translation) wrap.append(el("p", "answer-tr", str(word.translation)));
    return wrap;
  }

  function updateProgress() {
    const done = R.results.size;
    // Gösterilen sıra: önceki adımların kelimeleri + bu adımda sıradaki kelime (tahtada 1…n).
    let before = 0;
    for (let i = 0; i < R.index; i++) before += R.steps[i].words.length;
    const size = R.steps[R.index]?.words.length ?? 1;
    const inStep = R.steps[R.index]?.words.filter((w) => R.results.has(w.id)).length ?? 0;
    ui.progress.textContent = `${before + Math.min(inStep + 1, size)} / ${R.total}`;
    // Dolgu değere doğru akar (yalnızca transform; bkz. AK.motion.progress).
    AK.motion.progress(ui.bar, R.total ? done / R.total : 0);
  }

  /* ---------- puan gösterimi ---------- */

  // Puan çubuğu + "62 / 100". set(puan) çubuğu yeni değere akıtır.
  function scoreBar(score) {
    const node = el("span", "score");
    const meter = el("span", "meter score-meter");
    meter.setAttribute("aria-hidden", "true");
    const fill = el("span", "meter-fill");
    meter.append(fill);
    const num = el("span", "score-num");
    node.append(meter, num);
    const set = (value) => {
      const v = Math.min(core.SCORE_MAX, Math.max(0, Math.round(Number(value) || 0)));
      AK.motion.progress(fill, v / core.SCORE_MAX);
      num.textContent = `${v} / ${core.SCORE_MAX}`;
      node.classList.toggle("score--full", v >= core.SCORE_MAX);
    };
    set(score);
    return { node, set };
  }

  // Sonucun kısa puan etiketi: "+10", "−10", "bugünlük doldu", "ipucu: puan yok", "öğrenildi".
  function deltaInfo(res) {
    if (res.failed) return { text: "kaydedilemedi", cls: "badge-danger", say: "Sonuç kaydedilemedi." };
    if (res.promoted) return { text: `${signed(res.delta)} · öğrenildi`, cls: "badge-success", say: `${res.delta} puan. Kelime öğrenildi.` };
    if (res.delta > 0) {
      return res.capped
        ? { text: `${signed(res.delta)} · bugünlük doldu`, cls: "badge-success", say: `${res.delta} puan. Bu kelime bugünlük sınıra ulaştı.` }
        : { text: signed(res.delta), cls: "badge-success", say: `${res.delta} puan.` };
    }
    if (res.delta < 0) return { text: signed(res.delta), cls: "badge-danger", say: `${Math.abs(res.delta)} puan düştü.` };
    if (res.capped) return { text: "bugünlük doldu", cls: "badge-warning", say: "Bu kelime bugünlük puan sınırına ulaştı; puan yarın yeniden artar." };
    if (res.hint) return { text: "puan değişmedi", cls: "badge-muted", say: "Puan değişmedi." };
    return { text: "puan değişmedi", cls: "badge-muted", say: "Puan değişmedi." };
  }

  // Tahta oyunlarının "eşleşenler" listesi için küçük etiket; yanıt gelince dolar.
  function scoreChip(res) {
    const chip = el("span", "badge badge-muted score-chip");
    if (!res) return chip;
    chip.textContent = "…";
    res.saved.then(() => {
      const info = deltaInfo(res);
      chip.className = `badge ${info.cls} score-chip`;
      chip.textContent = info.text;
    });
    return chip;
  }

  // Kelimenin puan satırı: çubuk (eski değerden yenisine akar) + sayı + değişim etiketi.
  function scoreLine(res) {
    const row = el("div", "score-line");
    const bar = scoreBar(res.before);
    const chip = el("span", "badge badge-muted score-chip", "…");
    row.append(bar.node, chip);
    res.saved.then(() => {
      const info = deltaInfo(res);
      chip.className = `badge ${info.cls} score-chip`;
      chip.textContent = info.text;
      if (res.entry) bar.set(core.scoreOf(res.entry));
      if (res.promoted && row.isConnected) AK.motion.play(bar.node, "ak-celebrate");
    });
    return row;
  }

  /* ---------- geri bildirim ---------- */

  const KINDS = {
    ok: { icon: "check", label: "Doğru" },
    almost: { icon: "info", label: "Neredeyse doğru" },
    bad: { icon: "x", label: "Yanlış" },
    done: { icon: "check", label: "Tamamlandı" }
  };

  function clearFeedback() {
    clearTimeout(R.autoTimer);
    R.autoTimer = 0;
    ui.feedback.hidden = true;
    ui.feedback.replaceChildren();
  }

  // Oyun yanıtı değerlendirince çağırır. Doğru yanıtta kısa süre sonra kendiliğinden ilerler;
  // yanlışta kullanıcı doğru cevabı inceleyip Devam'a basana kadar bekler.
  function feedback({ kind, title, word, detail, auto, result, say }) {
    if (!R.active) return;
    const k = KINDS[kind] ?? KINDS.ok;
    R.phase = "feedback";
    clearFeedback();
    ui.feedback.className = `feedback feedback--${kind}`;

    const head = el("p", "feedback-title");
    head.append(icon(k.icon, 18), el("span", "", title || k.label));
    ui.feedback.append(head);
    if (word) ui.feedback.append(wordLine(word, { translation: true }));
    if (detail) ui.feedback.append(detail);

    const mastered = el("p", "feedback-mastered");
    mastered.hidden = true;
    if (result) ui.feedback.append(scoreLine(result), mastered);

    const foot = el("div", "feedback-foot");
    const when = el("p", "feedback-when muted small");
    const last = R.index >= R.steps.length - 1;
    const btn = el("button", "btn btn-primary btn-lg", last ? "Turu bitir " : "Devam ");
    btn.type = "button";
    btn.append(el("kbd", "", "Enter"));
    btn.addEventListener("click", next);
    foot.append(when, btn);
    ui.feedback.append(foot);
    ui.feedback.hidden = false;

    const spoken = [title || k.label];
    if (say) spoken.push(say);
    else if (word) spoken.push(`${word.word}: ${str(word.translation)}`);

    if (result?.saved) {
      result.saved.then(() => {
        if (!when.isConnected) return;
        if (result.entry && !result.promoted) {
          const box = core.boxOf(result.entry);
          when.textContent = `Sonraki tekrar: ${core.intervalLabel(box)}`;
        }
        if (result.promoted) {
          // Kelime öğrenildi: an görülsün diye kendiliğinden ilerleme durur.
          clearTimeout(R.autoTimer);
          R.autoTimer = 0;
          mastered.append(icon("check", 16), el("span", "", "100 puana ulaştı: bu kelime artık Bildiklerim’de."));
          mastered.hidden = false;
        }
        // Puan duyurusu sonucu bekler; böylece tek ve tam bir duyuru yapılır.
        announce([...spoken, `${deltaInfo(result).say} Puan ${result.entry ? core.scoreOf(result.entry) : result.before}.`].join(". "));
      });
    } else announce(spoken.join(". "));

    btn.focus({ preventScroll: true });
    ui.feedback.scrollIntoView({ block: "nearest", behavior: "auto" });

    if ((auto ?? kind === "ok") && kind !== "bad") R.autoTimer = setTimeout(next, AUTO_NEXT_MS);
  }

  // Kullanıcı panelle ilgileniyorsa (dinle düğmesi, sekmeyle gezinme) kendiliğinden ilerleme durur.
  function stopAuto(e) {
    if (e.type === "keydown" && e.key === "Enter") return;
    clearTimeout(R.autoTimer);
    R.autoTimer = 0;
  }
  ui.feedback.addEventListener("pointerdown", stopAuto);
  ui.feedback.addEventListener("keydown", stopAuto);

  /* ---------- akış ---------- */

  function start(opts) {
    if (!opts?.steps?.length) return false;
    Object.assign(R, {
      active: true, phase: "play", opts, steps: opts.steps, index: 0,
      total: opts.steps.reduce((n, s) => n + s.words.length, 0),
      results: new Map(), pending: [], current: null, startedAt: Date.now(), sendFailed: false
    });
    ui.home.hidden = true;
    ui.summary.hidden = true;
    ui.round.hidden = false;
    window.scrollTo(0, 0);
    showStep();
    return true;
  }

  function teardownStep() {
    clearFeedback();
    try {
      R.current?.destroy?.();
    } catch (err) {
      console.warn("[Altyazı Koçu]", err);
    }
    R.current = null;
    ui.stage.replaceChildren();
    AK.speak.cancel();
  }

  function showStep() {
    teardownStep();
    const step = R.steps[R.index];
    const game = games[step.game];
    R.phase = "play";
    ui.title.textContent = R.opts.mode === "mixed" ? `Karışık tur · ${game.title}` : game.title;
    ui.stage.dataset.game = step.game;
    updateProgress();
    const api = {
      stage: ui.stage, ctx: R.opts.ctx, mode: R.opts.mode, langOf,
      record, feedback, next, announce, wordLine, scoreChip
    };
    R.current = game.mount(step, api) ?? {};
  }

  function next() {
    if (!R.active || R.phase === "summary") return;
    if (R.index + 1 < R.steps.length) {
      R.index++;
      showStep();
    } else finish();
  }

  // Esc / "Turu bitir": yanıtlanan kelime varsa özet gösterilir, yoksa doğrudan ana ekrana dönülür.
  function exit() {
    if (!R.active) return;
    if (R.phase === "summary" || R.results.size === 0) close();
    else finish(true);
  }

  function close() {
    if (!R.active) return;
    teardownStep();
    R.active = false;
    R.phase = "idle";
    ui.round.hidden = true;
    ui.summary.hidden = true;
    ui.home.hidden = false;
    window.scrollTo(0, 0);
    R.opts.onClose?.();
  }

  /* ---------- tur sonu ---------- */

  function summaryItem(r, { change = true } = {}) {
    const li = el("li", "word-item");
    li.append(wordLine(r.word, { translation: true }));
    if (!change) return li;
    const side = el("div", "word-score");
    const after = r.entry ? core.scoreOf(r.entry) : r.before;
    const bar = scoreBar(after);
    const info = deltaInfo(r);
    const chip = el("span", `badge ${info.cls} score-chip`, info.text);
    const label = el("span", "visually-hidden", `Puan ${r.before} iken ${after} oldu.`);
    side.append(bar.node, chip, label);
    li.append(side);
    return li;
  }

  async function finish(early = false) {
    teardownStep();
    R.phase = "summary";
    await Promise.allSettled([...R.pending, statChain]);
    if (!R.active || R.phase !== "summary") return;

    const all = [...R.results.values()];
    const right = all.filter((r) => r.correct);
    const wrong = all.filter((r) => !r.correct);
    const learned = all.filter((r) => r.promoted);
    const rate = all.length ? Math.round((right.length / all.length) * 100) : 0;
    const points = all.reduce((n, r) => n + r.delta, 0);

    ui.round.hidden = true;
    ui.summary.hidden = false;
    ui.sumTitle.textContent = early ? "Tur erken bitirildi" : wrong.length ? "Tur bitti" : "Tur bitti, hepsi doğru";
    ui.sumText.textContent = wrong.length
      ? `${all.length} kelimeden ${right.length} tanesini bildin. Bildiklerinin puanı arttı; zorlandıkların puan kaybetti ve bugün yeniden sorulacak.`
      : `${all.length} kelimenin hepsini bildin. Puanları arttı ve daha geç sorulacaklar.`;

    const body = ui.sumBody;
    body.replaceChildren();
    if (R.sendFailed) {
      ui.sumText.textContent = `${all.length} kelimeden ${right.length} tanesini bildin.`;
      const warn = el("p", "note note-danger summary-warn");
      warn.append(icon("alert", 18), el("span", "", "Bazı sonuçlar kaydedilemedi; bu kelimelerin puanı değişmemiş olabilir. Sayfayı yenileyip yeniden dene."));
      body.append(warn);
    }

    const stats = el("div", "stats summary-stats");
    for (const [value, label] of [
      [String(right.length), "doğru"], [String(wrong.length), "yanlış"], [`%${rate}`, "doğruluk"],
      [signed(points), "puan"], [core.fmtClock(Date.now() - R.startedAt), "süre"]
    ]) {
      const s = el("div", "stat");
      s.append(el("span", "stat-value", value), el("span", "stat-label", label));
      stats.append(s);
    }
    body.append(stats);

    // Günün hedefi: bu turla nereye gelindi?
    try {
      const got = await chrome.storage.local.get("studyStats");
      if (!R.active || R.phase !== "summary") return;
      const g = core.goalProgress(got.studyStats, AK.settings?.studyDailyGoal);
      const goal = el("p", "summary-goal" + (g.met ? " summary-goal--met" : ""));
      const meter = el("span", "meter summary-goal-meter");
      meter.setAttribute("aria-hidden", "true");
      const fill = el("span", "meter-fill");
      meter.append(fill);
      AK.motion.progress(fill, g.fraction);
      goal.append(el("span", "summary-goal-text", g.met
        ? `Günün hedefi tamam: ${g.done} / ${g.goal} doğru cevap`
        : `Günün hedefi: ${g.done} / ${g.goal} doğru cevap, ${g.left} kaldı`), meter);
      body.append(goal);
    } catch {
      // istatistik okunamadıysa hedef satırı gösterilmez
    }

    // Bu turda 100 puana ulaşıp kendiliğinden "biliyorum" olan kelimeler.
    if (learned.length) {
      const sec = el("section", "summary-section summary-learned");
      const h = el("h2", "", learned.length === 1 ? "Öğrenilen kelime" : `Öğrenilen kelimeler (${learned.length})`);
      const list = el("ul", "word-list");
      for (const r of learned) {
        const li = summaryItem(r, { change: false });
        const badge = el("span", "badge badge-success learned-badge");
        badge.append(icon("check", 14), el("span", "", "Öğrenildi"));
        li.append(badge);
        list.append(li);
      }
      sec.append(h, el("p", "muted small", "100 puana ulaştılar ve Bildiklerim’e geçtiler; altyazıda artık işaretsiz görünürler. Yanlış olduğunu düşünürsen Kelime Defteri’nden bilmediklerine geri alabilirsin."), list);
      body.append(sec);
      // Sakin tek kutlama: bölümün çevresinde bir kez genişleyip sönen halka.
      requestAnimationFrame(() => AK.motion.play(list, "ak-celebrate"));
    }

    const actions = el("div", "summary-actions");
    const mk = (label, cls, key, fn) => {
      const b = el("button", `btn btn-lg ${cls}`, label + " ");
      b.type = "button";
      b.append(el("kbd", "", key));
      b.addEventListener("click", fn);
      actions.append(b);
      return b;
    };
    const retryBtn = wrong.length ? mk(`Yanlışları tekrar çalış (${wrong.length})`, "btn-primary", "R", retry) : null;
    mk("Yeni tur", retryBtn ? "" : "btn-primary", "N", again);
    mk("Bitir", "btn-ghost", "Esc", close);
    body.append(actions);

    const section = (title, note, rows) => {
      const sec = el("section", "summary-section");
      sec.append(el("h2", "", title));
      if (note) sec.append(el("p", "muted small", note));
      const list = el("ul", "word-list");
      for (const r of rows) list.append(summaryItem(r));
      sec.append(list);
      body.append(sec);
    };
    if (wrong.length) section("Zorlandıkların", "", wrong);
    const rest = right.filter((r) => !r.promoted);
    if (rest.length) {
      section(wrong.length ? "Bildiklerin" : "Kelime kelime puan",
        "Puan 100’e ulaşınca kelime kendiliğinden Bildiklerim’e geçer. Bir kelime bir günde en çok 40 puan kazanır.", rest);
    }

    window.scrollTo(0, 0);
    ui.sumTitle.focus({ preventScroll: true });
    announce(`${ui.sumTitle.textContent}. ${right.length} doğru, ${wrong.length} yanlış, ${signed(points)} puan.`
      + (learned.length ? ` ${learned.length} kelime öğrenildi: ${learned.map((r) => r.word.word).join(", ")}.` : ""));
  }

  function retry() {
    const wrong = [...R.results.values()].filter((r) => !r.correct).map((r) => r.word);
    if (!wrong.length) return;
    const opts = R.opts;
    const plan = opts.replan?.(wrong);
    if (!plan?.steps?.length) return toast("Bu kelimelerle yeni tur kurulamadı.");
    start({ ...opts, ...plan });
  }

  function again() {
    const opts = R.opts;
    close();
    opts.again?.();
  }

  /* ---------- klavye ---------- */

  document.addEventListener("keydown", (e) => {
    if (!R.active || e.ctrlKey || e.metaKey) return;
    if (document.querySelector("dialog[open]")) return;
    if (e.key === "Escape") {
      e.preventDefault();
      exit();
      return;
    }
    // Alt bileşimleri tarayıcıya aittir; yalnızca oyunların kullandığı Alt+ok geçer (cümle kurma).
    if (e.altKey && !(R.phase === "play" && (e.key === "ArrowLeft" || e.key === "ArrowRight"))) return;
    const t = e.target;
    const onControl = t instanceof HTMLButtonElement || t instanceof HTMLAnchorElement;
    if (R.phase === "summary") {
      if (e.repeat || t instanceof HTMLInputElement) return;
      const key = e.key.toLowerCase();
      if (key === "r") retry();
      else if (key === "n") again();
      return;
    }
    if (R.phase === "feedback") {
      // Odak Devam düğmesindeyse Enter/Space onu zaten çalıştırır.
      if ((e.key === "Enter" || e.code === "Space") && !onControl && !e.repeat) {
        e.preventDefault();
        next();
      }
      return;
    }
    if (R.phase === "play") R.current?.onKey?.(e);
  });

  $("round-exit").addEventListener("click", exit);

  AK.study.parts = Object.assign(AK.study.parts ?? {}, { scoreBar, signed });
  AK.study.round = {
    start, close,
    get active() {
      return R.active;
    }
  };
})();
