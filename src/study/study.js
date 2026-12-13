// Çalış ana ekranı: günün hedefi, sayılar, tur ayarları, beceriye göre gruplanmış oyun kartları,
// puan dağılımı ve "öğrenmeye yakın" kelimeler; turu kurup round.js'e verir.
// Saf mantık core.js'te, tur akışı round.js'te, oyunlar games/*.js içinde.
(() => {
  "use strict";

  const { str, el, icon, toast, fail } = AK;
  const core = AK.study.core;
  const games = AK.study.games;
  const round = AK.study.round;
  const $ = (id) => document.getElementById(id);
  const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

  // Ana ekrandaki dört beceri grubu (0.21).
  const GROUPS = [
    { id: "recognize", title: "Tanıma", desc: "Kelimeyi görünce anlamını tanı.", games: ["cards", "choice", "match", "memory", "speed"] },
    { id: "recall", title: "Hatırlama", desc: "Anlamından yola çıkıp kelimeyi kendin kur.", games: ["typing", "scramble", "guess"] },
    { id: "context", title: "Bağlam", desc: "Kelimeyi, kaydettiğin cümlenin içinde kullan.", games: ["cloze", "sentence"] },
    { id: "listen", title: "Dinleme", desc: "Kelimeyi sesinden tanı.", games: ["listen", "listenChoice"] }
  ];
  const ORDER = GROUPS.flatMap((g) => g.games);
  // Karışık turda tek kelimelik oyunlar ve turu açabilecek tahta oyunları.
  const ROTATION = ["choice", "typing", "cloze", "cards", "scramble", "sentence", "listenChoice", "guess", "listen"];
  const BOARDS = ["match", "memory", "speed"];
  // Karışık turda puan bandı için: dinleyip seçmek tanıma, dinleyip yazmak hatırlamadır.
  const MIX_SKILL = {
    cards: "recognize", choice: "recognize", listenChoice: "recognize",
    typing: "recall", scramble: "recall", guess: "recall", listen: "recall",
    cloze: "context", sentence: "context"
  };
  const SIZES = [5, 10, 20];
  const RING_LEN = 2 * Math.PI * 27;

  let words = [];
  let stats = {};
  let source = new URLSearchParams(location.search).get("title") ?? "";
  let dueOnly = false;
  let titleSig = "";
  const cards = new Map(); // oyun kimliği → { btn, meta }

  const roundSize = () => (SIZES.includes(Number(AK.settings?.studyRoundSize)) ? Number(AK.settings.studyRoundSize) : 10);
  const dailyGoal = () => core.goalOf(AK.settings?.studyDailyGoal);
  const learnLang = () => str(AK.settings?.learnLang) || "en";
  const narrow = () => globalThis.matchMedia?.("(max-width: 560px)").matches === true;
  const unknownIn = () => words.filter((w) => !w.learned && (!source || str(w.title) === source));
  const pool = () => core.studyPool(words, { source, dueOnly, now: Date.now() });

  // Çeldirici adayları: çevirisi olan bütün kelimeler (bildiklerim dahil).
  function context() {
    const candidates = words.filter((w) => core.translationKey(w) && core.normalizeId(str(w.word)));
    return { candidates, distinct: core.pickDistinct(candidates, 4).length, learnLang: learnLang() };
  }

  // Bir oyun şu anki havuzla oynanabilir mi? { ok, usable } ya da { ok:false, reason }.
  function availability(def, list, ctx) {
    const blocked = def.requires?.(ctx);
    if (blocked) return { ok: false, reason: blocked };
    let usable = list.filter((w) => def.usable(w, ctx));
    if (def.distinct) usable = core.pickDistinct(usable);
    if (usable.length >= def.min) return { ok: true, usable };
    if (!list.length) return { ok: false, reason: dueOnly ? "Zamanı gelen kelime yok." : "Çalışılacak kelime yok." };
    if (!usable.length && def.emptyReason) return { ok: false, reason: def.emptyReason };
    return { ok: false, reason: `En az ${def.min} kelime gerekir (uygun: ${usable.length}).` };
  }

  /* ---------- tur kurma ---------- */

  function stepsFor(id, list) {
    const def = games[id];
    if (!def.group) return list.map((w) => ({ game: id, words: [w] }));
    const steps = [];
    let at = 0;
    const sizes = core.boardSizes(list.length, def.boardMax?.() ?? 6);
    // Eşleştirilecek tahtada iki kelime anlamsız: artan küçük tahta bu tura alınmaz.
    if (def.distinct && sizes.length > 1 && sizes[sizes.length - 1] < 3) sizes.pop();
    for (const n of sizes) {
      steps.push({ game: id, words: list.slice(at, at + n) });
      at += n;
    }
    return steps;
  }

  function mixedSteps(list, ctx, board) {
    const open = ROTATION.filter((id) => !games[id].requires?.(ctx));
    const boards = BOARDS.filter((id) => !games[id].requires?.(ctx));
    return core.planMixed(list, (w) => open.filter((id) => games[id].usable(w, ctx)), {
      rotation: open, skills: MIX_SKILL, board, boards, boardSize: narrow() ? 4 : 6
    });
  }

  // "Yanlışları tekrar çalış": kelimelerin güncel kayıtlarıyla aynı oyunda yeni tur.
  function replan(id, wrong) {
    const byId = new Map(words.map((w) => [w.id, w]));
    const list = core.shuffle(wrong.map((w) => byId.get(w.id)).filter((w) => w && core.eligible(w)));
    const ctx = context();
    if (!list.length) return null;
    if (id === "mixed") return { steps: mixedSteps(list, ctx, true), ctx };
    const def = games[id];
    let usable = list.filter((w) => def.usable(w, ctx));
    if (def.distinct) usable = core.pickDistinct(usable);
    // Tahta oyunları iki-üç kelimeyle anlamsız; o durumda kelimeler diğer oyunlarla sorulur.
    if (def.requires?.(ctx) || (def.group && usable.length < 3) || !usable.length) return { steps: mixedSteps(list, ctx, false), ctx };
    return { steps: stepsFor(id, usable), ctx };
  }

  function launch(id, steps, ctx) {
    const ok = round.start({
      mode: id, steps, ctx,
      replan: (wrong) => replan(id, wrong),
      again: () => (id === "mixed" ? startMixed() : startGame(id)),
      onClose: () => {
        renderHome();
        const back = id === "mixed" ? $("start-mixed") : cards.get(id)?.btn;
        if (!$("home-ready").hidden) back?.focus();
      }
    });
    if (!ok) toast("Bu ayarlarla tur kurulamadı.");
  }

  function startGame(id) {
    const def = games[id];
    const ctx = context();
    const av = availability(def, pool(), ctx);
    if (!av.ok) return toast(av.reason);
    const now = Date.now();
    const want = def.roundWords?.(roundSize()) ?? roundSize();
    // Öncelik sırası (zamanı gelen, düşük kutu) korunarak seçilir, sonra soru sırası karıştırılır.
    const ranked = core.pickRound(av.usable, def.distinct ? av.usable.length : want, now);
    const chosen = core.shuffle(def.distinct ? core.pickDistinct(ranked, want) : ranked);
    launch(id, stepsFor(id, chosen), ctx);
  }

  function startMixed() {
    const list = pool();
    if (!list.length) return toast(dueOnly ? "Zamanı gelen kelime yok." : "Çalışılacak kelime yok.");
    const ctx = context();
    const chosen = core.shuffle(core.pickRound(list, roundSize(), Date.now()));
    launch("mixed", mixedSteps(chosen, ctx, true), ctx);
  }

  /* ---------- ana ekran ---------- */

  function renderSources() {
    const counts = new Map();
    for (const w of words) {
      const t = str(w.title);
      if (t && core.eligible(w)) counts.set(t, (counts.get(t) || 0) + 1);
    }
    const titles = [...counts.entries()].sort((a, b) => b[1] - a[1] || collator.compare(a[0], b[0]));
    const sig = JSON.stringify(titles);
    if (source && !counts.has(source)) source = "";
    if (sig === titleSig) return;
    titleSig = sig;
    const sel = $("source");
    sel.replaceChildren(new Option("Tüm dizi ve filmler", ""));
    for (const [t, n] of titles) sel.append(new Option(`${t} (${n})`, t));
    sel.value = source;
  }

  function gameCard(id) {
    const def = games[id];
    const li = el("li");
    const btn = el("button", "game-card");
    btn.type = "button";
    // Şematik: oyunun ekranının küçük çizimi (demos.js); yüklenmediyse ikon.
    const ic = el("span", "game-icon");
    if (AK.demos?.gameArt) {
      ic.classList.add("game-icon--art");
      ic.append(AK.demos.gameArt(id));
    } else {
      ic.append(icon(def.icon, 20).firstChild);
      ic.classList.add("icon");
    }
    const body = el("span", "game-body");
    const head = el("span", "game-head");
    const points = el("span", "badge badge-accent game-points", `+${core.pointsFor(id)}`);
    points.title = `Doğru cevap ${core.pointsFor(id)} puan`;
    points.append(el("span", "visually-hidden", " puan"));
    head.append(el("span", "game-title", def.title), points);
    const keys = el("span", "game-keys");
    for (const k of def.keys) keys.append(el("kbd", "", k));
    const meta = el("span", "game-meta");
    const need = el("span", "game-need", def.min > 1 ? `en az ${def.min} kelime` : "1 kelime yeter");
    const foot = el("span", "game-foot");
    const info = el("span", "game-info");
    info.append(meta, need);
    foot.append(info, keys);
    body.append(head, el("span", "game-desc", def.desc), foot);
    btn.append(ic, body);
    btn.addEventListener("click", () => startGame(id));
    li.append(btn);
    cards.set(id, { btn, meta, need });
    return li;
  }

  function buildGameCards() {
    const host = $("games");
    for (const group of GROUPS) {
      const sec = el("section", "game-group");
      const h = el("h3", "game-group-title", group.title);
      h.id = `h-group-${group.id}`;
      sec.setAttribute("aria-labelledby", h.id);
      const head = el("div", "game-group-head");
      head.append(h, el("p", "muted small", group.desc));
      const grid = el("ul", "game-grid");
      for (const id of group.games) if (games[id]) grid.append(gameCard(id));
      sec.append(head, grid);
      host.append(sec);
    }
  }

  // Sütun grafiği: tek seri, tek renk; her çubuğun değeri üstünde yazılı.
  function renderChart(host, rows) {
    const max = Math.max(1, ...rows.map((r) => r.n));
    host.replaceChildren();
    for (const r of rows) {
      const li = el("li", "box");
      li.title = r.tip;
      li.setAttribute("aria-label", r.tip);
      const track = el("span", "box-track");
      const bar = el("span", "box-bar" + (r.n ? "" : " box-bar--zero"));
      bar.style.height = `${r.n ? Math.max(4, Math.round((r.n / max) * 100)) : 0}%`;
      track.append(el("span", "box-count", String(r.n)), bar);
      li.append(track, el("span", "box-label", r.label));
      if (r.sub) li.append(el("span", "box-sub", r.sub));
      host.append(li);
    }
  }

  const BOX_SUB = ["bugün", "1 gün", "2 gün", "4 gün", "8 gün", "16 gün"];
  const BAND_SUB = ["yeni", "ilerliyor", "pekişiyor", "neredeyse"];

  function renderProgress(unknown, now) {
    renderChart($("score-chart"), core.scoreCounts(unknown).map((n, i) => {
      const [lo, hi] = core.SCORE_BANDS[i];
      return { n, label: `${lo}–${hi}`, sub: BAND_SUB[i], tip: `${lo}–${hi} puan: ${n} kelime` };
    }));
    renderChart($("box-chart"), core.boxCounts(unknown).map((n, box) => (
      { n, label: `Kutu ${box}`, sub: BOX_SUB[box], tip: `Kutu ${box}: ${n} kelime, tekrar aralığı ${BOX_SUB[box]}` })));

    const near = core.nearMastery(unknown);
    const list = $("near-list");
    list.replaceChildren();
    for (const w of near) {
      const li = el("li", "word-item");
      const answer = el("div", "answer");
      const line = el("div", "word-line");
      const word = el("p", "answer-word", w.word);
      word.lang = str(w.sourceLang) || learnLang();
      line.append(word, AK.speak.button(w.word, word.lang));
      answer.append(line, el("p", "answer-tr", str(w.translation)));
      const side = el("div", "word-score");
      side.append(AK.study.parts.scoreBar(core.scoreOf(w)).node);
      if (core.isCapped(w, now)) side.append(el("span", "badge badge-warning score-chip", "bugünlük doldu"));
      li.append(answer, side);
      list.append(li);
    }
    list.hidden = near.length === 0;
    $("near-empty").hidden = near.length > 0;
  }

  function renderGoal(now) {
    const g = core.goalProgress(stats, dailyGoal(), now);
    const streak = core.goalStreak(stats, dailyGoal(), now);
    AK.motion.count($("goal-done"), g.done);
    $("goal-of").textContent = `/ ${g.goal}`;
    const arc = $("goal-arc");
    arc.style.strokeDasharray = String(RING_LEN);
    arc.style.strokeDashoffset = String(RING_LEN * (1 - g.fraction));
    const box = $("goal-ring");
    const wasMet = box.classList.contains("is-met");
    box.classList.toggle("is-met", g.met);
    box.setAttribute("aria-label", `Günün hedefi: ${g.goal} doğru cevaptan ${g.done} tamam`);
    // Hedef bu oturumda tutturulduysa tek sakin halka (ilk çizimde oynamaz).
    if (g.met && !wasMet && box.dataset.drawn) AK.motion.play(box, "ak-celebrate");
    box.dataset.drawn = "1";
    $("goal-line").textContent = g.met
      ? `Bugünkü ${g.goal} doğru cevap hedefi tamam (${g.done} doğru).`
      : g.done === 0 ? `Bugün ${g.goal} doğru cevap hedefle.`
        : `${g.done} doğru cevap verdin; hedefe ${g.left} kaldı.`;
    $("n-streak").textContent = String(streak);
    $("goal-streak").title = "Art arda günlük hedefi tutturduğun gün sayısı";
    for (const b of $("goal-size").children) b.setAttribute("aria-pressed", String(Number(b.dataset.value) === g.goal));
  }

  function renderHome() {
    renderSources();
    const allUnknown = words.filter((w) => !w.learned);
    const anyEligible = allUnknown.some(core.eligible);
    $("home-ready").hidden = !anyEligible;
    $("home-empty").hidden = anyEligible;
    if (!anyEligible) {
      const [title, text, link, href] = words.length === 0
        ? ["Çalışılacak kelime yok", "Bir video izlerken altyazıdaki kelimelere tıklayıp bilmediklerine ekle; burada oyunlarla çalışırsın.", "Nasıl kelime eklenir?", "../help/help.html"]
        : allUnknown.length === 0
          ? ["Bilmediğin kelime kalmadı", "Listendeki bütün kelimeleri biliyorsun. İzlerken karşına çıkan yeni kelimeleri ekledikçe burada görünür.", "Kelime Defteri’ni aç", "../vocab/vocab.html"]
          : ["Oyunlar için çevirili kelime gerek", `Bilmediklerim listendeki ${allUnknown.length} kelimenin çevirisi kayıtlı değil; oyunlar çeviriyle çalışır. Altyazıda kelimeye tıkladığında çevirisi de kaydedilir.`, "Kelime Defteri’ni aç", "../vocab/vocab.html"];
      $("home-empty-title").textContent = title;
      $("home-empty-text").textContent = text;
      $("home-empty-link").textContent = link;
      $("home-empty-link").href = href;
      return;
    }

    const now = Date.now();
    const unknown = unknownIn();
    const inSource = core.studyPool(words, { source, now });
    const list = dueOnly ? inSource.filter((w) => core.isDue(w, now)) : inSource;
    const ctx = context();

    renderGoal(now);
    // Sayılar değişince kısa sayaçla gider (ilk çizimde anında yazılır).
    AK.motion.count($("n-due"), inSource.filter((w) => core.isDue(w, now)).length);
    AK.motion.count($("n-unknown"), unknown.length);
    const today = core.todayStat(stats, now);
    $("n-seen").textContent = String(today.seen);
    $("n-rate").textContent = today.rate === null ? "–" : `%${today.rate}`;

    $("due-only").checked = dueOnly;
    for (const b of $("round-size").children) b.setAttribute("aria-pressed", String(Number(b.dataset.value) === roundSize()));

    const note = $("pool-note");
    note.hidden = list.length > 0;
    if (!list.length) {
      note.textContent = dueOnly
        ? "Şu an tekrar zamanı gelen kelime yok. Yine de çalışmak istersen “Yalnızca zamanı gelenler”i kapat; kelimeler zamanından önce de sorulabilir."
        : "Bu kaynakta çalışılacak kelime yok.";
    }

    const n = Math.min(roundSize(), list.length);
    const mixedText = "Her kelimeye puanına uygun oyun gelir: yeni kelimeye tanıma, ilerlemiş kelimeye yazma ve cümle oyunları. Önce zamanı gelen kelimeler sorulur.";
    $("mixed-desc").textContent = list.length ? `${mixedText} Bu tur: ${n} kelime.` : mixedText;
    $("start-mixed").disabled = list.length === 0;

    for (const id of ORDER) {
      const card = cards.get(id);
      if (!card) continue;
      const av = availability(games[id], list, ctx);
      card.btn.setAttribute("aria-disabled", String(!av.ok));
      card.meta.textContent = av.ok ? `${av.usable.length} kelime uygun` : av.reason;
      card.meta.classList.toggle("game-meta--off", !av.ok);
      // Neden yazılıyken asgari şart yinelenmesin.
      card.need.hidden = !av.ok;
    }

    renderProgress(unknown, now);
    const bare = unknown.length - inSource.length;
    $("untranslated").hidden = bare <= 0;
    $("untranslated").textContent = `Çevirisi kayıtlı olmayan ${bare} kelime oyunlara alınmaz.`;
  }

  /* ---------- bağlama ---------- */

  function bind() {
    $("source").addEventListener("change", () => {
      source = $("source").value;
      renderHome();
    });
    $("due-only").addEventListener("change", () => {
      dueOnly = $("due-only").checked;
      renderHome();
    });
    for (const b of $("round-size").children) {
      b.addEventListener("click", () => AK.patchSettings({ studyRoundSize: Number(b.dataset.value) }));
    }
    for (const b of $("goal-size").children) {
      b.addEventListener("click", () => AK.patchSettings({ studyDailyGoal: Number(b.dataset.value) }));
    }
    $("start-mixed").addEventListener("click", startMixed);
    AK.onSettings(() => {
      if (!round.active) renderHome();
    });

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.words) words = AK.data.cleanWords(changes.words.newValue);
      if (changes.studyStats) stats = core.cleanStats(changes.studyStats.newValue);
      // Tur sürerken ana ekran gizli; çıkışta yeniden çizilir.
      if ((changes.words || changes.studyStats) && !round.active) renderHome();
    });
  }

  async function init() {
    buildGameCards();
    bind();
    try {
      const got = await chrome.storage.local.get(["words", "studyStats"]);
      words = AK.data.cleanWords(got.words);
      stats = core.cleanStats(got.studyStats);
      await AK.loadSettings();
    } catch {
      fail(new Error("Kelimeler okunamadı. Sayfayı yenileyip yeniden dene."));
    }
    renderHome();
    // Sesler eşzamansız yüklenir; dinleme kartlarının durumu sonradan belli olur.
    AK.speak.ready().then(() => {
      if (!round.active) renderHome();
    });
  }

  init();
})();
