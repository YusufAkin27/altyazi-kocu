// Çalış ana ekranı: sayılar, tur ayarları, oyun kartları ve kutu grafiği; turu kurup round.js'e verir.
// Saf mantık core.js'te, tur akışı round.js'te, oyunlar games/*.js içinde.
(() => {
  "use strict";

  const { str, el, icon, toast, fail } = AK;
  const core = AK.study.core;
  const games = AK.study.games;
  const round = AK.study.round;
  const $ = (id) => document.getElementById(id);
  const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

  const ORDER = ["cards", "match", "choice", "typing", "cloze", "listen"];
  // Karışık turda tek kelimelik oyunların sırası (eşleştirme tahtası turun başında ayrıca gelir).
  const ROTATION = ["choice", "typing", "cloze", "cards", "listen"];
  const SIZES = [5, 10, 20];

  let words = [];
  let stats = {};
  let source = new URLSearchParams(location.search).get("title") ?? "";
  let dueOnly = false;
  let titleSig = "";
  const cards = new Map(); // oyun kimliği → { btn, meta }

  const roundSize = () => (SIZES.includes(Number(AK.settings?.studyRoundSize)) ? Number(AK.settings.studyRoundSize) : 10);
  const learnLang = () => str(AK.settings?.learnLang) || "en";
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
    if (def.group) usable = core.pickDistinct(usable);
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
    for (const n of core.boardSizes(list.length)) {
      steps.push({ game: id, words: list.slice(at, at + n) });
      at += n;
    }
    return steps;
  }

  function mixedSteps(list, ctx, board) {
    const open = ROTATION.filter((id) => !games[id].requires?.(ctx));
    return core.planMixed(list, (w) => open.filter((id) => games[id].usable(w, ctx)), { rotation: open, board });
  }

  // "Yanlışları tekrar çalış": kelimelerin güncel kayıtlarıyla aynı oyunda yeni tur.
  function replan(id, wrong) {
    const byId = new Map(words.map((w) => [w.id, w]));
    const list = core.shuffle(wrong.map((w) => byId.get(w.id)).filter((w) => w && core.eligible(w)));
    const ctx = context();
    if (!list.length) return null;
    if (id === "mixed") return { steps: mixedSteps(list, ctx, true), ctx };
    const def = games[id];
    const usable = list.filter((w) => def.usable(w, ctx));
    // Eşleştirme iki-üç kelimeyle anlamsız; o durumda kelimeler diğer oyunlarla sorulur.
    if (def.group && core.pickDistinct(usable).length < 3) return { steps: mixedSteps(list, ctx, false), ctx };
    return { steps: stepsFor(id, def.group ? core.pickDistinct(usable) : usable), ctx };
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
    // Öncelik sırası (zamanı gelen, düşük kutu) korunarak seçilir, sonra soru sırası karıştırılır.
    const ranked = core.pickRound(av.usable, def.group ? av.usable.length : roundSize(), now);
    const chosen = core.shuffle(def.group ? core.pickDistinct(ranked, roundSize()) : ranked);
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

  function buildGameCards() {
    const host = $("games");
    for (const id of ORDER) {
      const def = games[id];
      const li = el("li");
      const btn = el("button", "game-card");
      btn.type = "button";
      const ic = icon(def.icon, 20);
      ic.classList.add("game-icon");
      const body = el("span", "game-body");
      const keys = el("span", "game-keys");
      for (const k of def.keys) keys.append(el("kbd", "", k));
      const meta = el("span", "game-meta");
      const foot = el("span", "game-foot");
      foot.append(meta, keys);
      body.append(el("span", "game-title", def.title), el("span", "game-desc", def.desc), foot);
      btn.append(ic, body);
      btn.addEventListener("click", () => startGame(id));
      li.append(btn);
      host.append(li);
      cards.set(id, { btn, meta });
    }
  }

  const BOX_SUB = ["bugün", "1 gün", "2 gün", "4 gün", "8 gün", "16 gün"];

  function renderBoxes(unknown) {
    const counts = core.boxCounts(unknown);
    const max = Math.max(1, ...counts);
    const chart = $("box-chart");
    chart.replaceChildren();
    counts.forEach((n, box) => {
      const li = el("li", "box");
      const tip = `Kutu ${box}: ${n} kelime, tekrar aralığı ${BOX_SUB[box]}`;
      li.title = tip;
      li.setAttribute("aria-label", tip);
      const track = el("span", "box-track");
      const bar = el("span", "box-bar" + (n ? "" : " box-bar--zero"));
      bar.style.height = `${n ? Math.max(4, Math.round((n / max) * 100)) : 0}%`;
      track.append(el("span", "box-count", String(n)), bar);
      li.append(track, el("span", "box-label", `Kutu ${box}`), el("span", "box-sub", BOX_SUB[box]));
      chart.append(li);
    });
  }

  function renderHome() {
    renderSources();
    const allUnknown = words.filter((w) => !w.learned);
    const anyEligible = allUnknown.some(core.eligible);
    $("home-ready").hidden = !anyEligible;
    $("home-empty").hidden = anyEligible;
    if (!anyEligible) {
      const [title, text, link, href] = words.length === 0
        ? ["Çalışılacak kelime yok", "Bir video izlerken altyazıdaki kelimelere tıklayıp bilmediklerine ekle; burada oyunlarla tekrar edebilirsin.", "Nasıl kelime eklenir?", "../help/help.html"]
        : allUnknown.length === 0
          ? ["Bilmediğin kelime kalmadı", "İşaretlediğin bütün kelimeleri biliyorsun. İzlerken karşına çıkan yeni kelimeleri ekledikçe burada görünür.", "Kelime Defteri’ni aç", "../vocab/vocab.html"]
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

    $("n-due").textContent = String(inSource.filter((w) => core.isDue(w, now)).length);
    $("n-unknown").textContent = String(unknown.length);
    const today = core.todayStat(stats, now);
    $("n-seen").textContent = String(today.seen);
    $("n-rate").textContent = today.rate === null ? "–" : `%${today.rate}`;
    $("n-streak").textContent = String(core.streak(stats, now));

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
    $("mixed-desc").textContent = list.length
      ? `Oyunları sırayla karıştırır; önce zamanı gelen ve en çok zorlandığın kelimeler sorulur. Bu tur: ${n} kelime.`
      : "Oyunları sırayla karıştırır; önce zamanı gelen ve en çok zorlandığın kelimeler sorulur.";
    $("start-mixed").disabled = list.length === 0;

    for (const id of ORDER) {
      const { btn, meta } = cards.get(id);
      const av = availability(games[id], list, ctx);
      btn.setAttribute("aria-disabled", String(!av.ok));
      meta.textContent = av.ok ? `${av.usable.length} kelime uygun` : av.reason;
      meta.classList.toggle("game-meta--off", !av.ok);
    }

    renderBoxes(unknown);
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
    // Sesler eşzamansız yüklenir; Dinleme kartının durumu sonradan belli olur.
    AK.speak.ready().then(() => {
      if (!round.active) renderHome();
    });
  }

  init();
})();
