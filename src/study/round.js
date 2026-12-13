// Tur motoru: adımları sırayla oynatır, sonuçları kaydeder (reviewWord + studyStats), geri bildirim
// panelini ve tur sonu ekranını çizer. Oyunlar AK.study.register({...}) ile eklenir (games/*.js).
//
// Oyun tanımı: { id, title, icon, desc, keys, min, group?, usable(word, ctx), mount(step, api) }
//   mount(step, api) → { onKey?(e), destroy?() }
//   api: stage, ctx, record(word, correct), feedback({kind, title, word, detail, auto}), next(),
//        announce(metin), wordLine(word)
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

  /* ---------- kayıt ---------- */

  let statChain = Promise.resolve();
  function bumpStat(correct) {
    statChain = statChain.then(async () => {
      const got = await chrome.storage.local.get("studyStats");
      await chrome.storage.local.set({ studyStats: core.addStat(got.studyStats, correct) });
    }).catch((err) => console.warn("[Altyazı Koçu]", err));
  }

  // Her kelime bir turda bir kez kaydedilir; yanıt gelince kutu bilgisi sonuç kaydına eklenir.
  function record(word, correct) {
    if (!R.active || R.results.has(word.id)) return null;
    const res = { word, correct: Boolean(correct), entry: null, game: R.steps[R.index]?.game ?? "" };
    R.results.set(word.id, res);
    updateProgress();
    bumpStat(res.correct);
    const p = send({ type: "reviewWord", id: word.id, correct: res.correct }).then((r) => {
      res.entry = r.entry ?? null;
    }).catch((err) => {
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
    ui.bar.style.width = `${R.total ? (done / R.total) * 100 : 0}%`;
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

    if (result?.saved) {
      result.saved.then(() => {
        if (!result.entry || !when.isConnected) return;
        const box = core.boxOf(result.entry);
        when.textContent = `Kutu ${box} · sonraki tekrar: ${core.intervalLabel(box)}`;
      });
    }

    const spoken = [title || k.label];
    if (say) spoken.push(say);
    else if (word) spoken.push(`${word.word}: ${str(word.translation)}`);
    announce(spoken.join(". "));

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
    updateProgress();
    const api = {
      stage: ui.stage, ctx: R.opts.ctx, langOf,
      record, feedback, next, announce, wordLine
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

  async function finish(early = false) {
    teardownStep();
    R.phase = "summary";
    await Promise.allSettled(R.pending);
    if (!R.active || R.phase !== "summary") return;

    const all = [...R.results.values()];
    const right = all.filter((r) => r.correct);
    const wrong = all.filter((r) => !r.correct);
    const rate = all.length ? Math.round((right.length / all.length) * 100) : 0;

    ui.round.hidden = true;
    ui.summary.hidden = false;
    ui.sumTitle.textContent = early ? "Tur erken bitirildi" : wrong.length ? "Tur bitti" : "Tur bitti, hepsi doğru";
    ui.sumText.textContent = wrong.length
      ? `${all.length} kelimeden ${right.length} tanesini bildin. Zorlandıkların ilk kutuya döndü; bugün yeniden sorulacak.`
      : `${all.length} kelimenin hepsini bildin. Her biri bir üst kutuya geçti ve daha geç sorulacak.`;

    const body = ui.sumBody;
    body.replaceChildren();
    if (R.sendFailed) {
      ui.sumText.textContent = `${all.length} kelimeden ${right.length} tanesini bildin.`;
      const warn = el("p", "note note-danger summary-warn");
      warn.append(icon("alert", 18), el("span", "", "Bazı sonuçlar kaydedilemedi; bu kelimelerin kutusu değişmemiş olabilir. Sayfayı yenileyip yeniden dene."));
      body.append(warn);
    }

    const stats = el("div", "stats summary-stats");
    for (const [value, label] of [
      [String(right.length), "doğru"], [String(wrong.length), "yanlış"], [`%${rate}`, "doğruluk"],
      [core.fmtClock(Date.now() - R.startedAt), "süre"]
    ]) {
      const s = el("div", "stat");
      s.append(el("span", "stat-value", value), el("span", "stat-label", label));
      stats.append(s);
    }
    body.append(stats);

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

    if (wrong.length) {
      const sec = el("section", "summary-section");
      sec.append(el("h2", "", "Zorlandıkların"));
      const list = el("ul", "word-list");
      for (const r of wrong) {
        const li = el("li", "word-item");
        li.append(wordLine(r.word, { translation: true }));
        list.append(li);
      }
      sec.append(list);
      body.append(sec);
    }

    // Son kutuya ulaşanlar: artık "biliyorum"a alınabilir (kullanıcı onayıyla; learned'ı tur değiştirmez).
    const top = right.filter((r) => r.entry && core.boxOf(r.entry) >= core.MAX_BOX && !r.entry.learned);
    if (top.length) {
      const sec = el("section", "summary-section");
      sec.append(el("h2", "", "Son kutuya ulaşanlar"),
        el("p", "muted small", "Bu kelimeleri art arda doğru bildin. Artık biliyorsan listeden çıkarabilirsin; altyazıda işaretsiz görünürler."));
      const list = el("ul", "word-list");
      const buttons = [];
      const mark = (r, btn) => {
        btn.disabled = true;
        return send({ type: "updateWord", id: r.word.id, patch: { learned: true } }).then(() => {
          const done = el("span", "badge badge-success", "Biliyorum olarak işaretlendi");
          btn.replaceWith(done);
          announce(`${r.word.word} biliyorum olarak işaretlendi`);
        }).catch((err) => {
          btn.disabled = false;
          AK.fail(err);
        });
      };
      for (const r of top) {
        const li = el("li", "word-item");
        const btn = el("button", "btn btn-sm", "Artık biliyorum");
        btn.type = "button";
        btn.setAttribute("aria-label", `${r.word.word}: artık biliyorum olarak işaretle`);
        btn.addEventListener("click", () => mark(r, btn));
        buttons.push([r, btn]);
        li.append(wordLine(r.word, { translation: true }), btn);
        list.append(li);
      }
      sec.append(list);
      if (top.length > 1) {
        const allBtn = el("button", "btn", `Hepsini biliyorum olarak işaretle (${top.length})`);
        allBtn.type = "button";
        allBtn.addEventListener("click", async () => {
          allBtn.disabled = true;
          // Depo yazımları service worker'da sıraya girer; yine de sırayla gönder.
          for (const [r, btn] of buttons) if (btn.isConnected && !btn.disabled) await mark(r, btn);
          allBtn.remove();
        });
        sec.append(allBtn);
      }
      body.append(sec);
    }

    window.scrollTo(0, 0);
    ui.sumTitle.focus({ preventScroll: true });
    announce(`${ui.sumTitle.textContent}. ${right.length} doğru, ${wrong.length} yanlış.`);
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
    if (!R.active || e.ctrlKey || e.altKey || e.metaKey) return;
    if (document.querySelector("dialog[open]")) return;
    if (e.key === "Escape") {
      e.preventDefault();
      exit();
      return;
    }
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

  AK.study.round = {
    start, close,
    get active() {
      return R.active;
    }
  };
})();
