// Hafıza: kapalı kartlar; her kelimenin bir kelime kartı ve bir çeviri kartı var. İki kart açılır,
// eşleşirse açık kalır, eşleşmezse kapanır. Bir çifte ait kart ikiden fazla kez açılıp tutturulamazsa
// o kelime yanlış sayılır (kural core.memoryTurn'de). Klavye: kartın üstündeki harf ya da ok tuşları + Enter.
(() => {
  "use strict";

  const { el, str } = AK;
  const core = AK.study.core;
  // 4 sütunlu tahtada klavyedeki yerleşimle aynı: Q W E R / A S D F / Z X C V.
  const KEYS = ["Q", "W", "E", "R", "A", "S", "D", "F", "Z", "X", "C", "V"];
  const CLOSE_MS = 1100;
  const narrow = () => globalThis.matchMedia?.("(max-width: 560px)").matches === true;

  function mount(step, api) {
    const words = step.words;
    const byId = new Map(words.map((w) => [w.id, w]));
    const state = core.memoryNew();
    let open = [];       // açık duran, henüz eşleşmemiş kartlar (en çok 2)
    let closeTimer = 0;
    let finished = false;

    const info = el("div", "match-info");
    const movesEl = el("strong", "", "0");
    const foundEl = el("strong", "", `0 / ${words.length}`);
    const movesBox = el("span", "", "Hamle ");
    movesBox.append(movesEl);
    const foundBox = el("span", "", "Bulunan ");
    foundBox.append(foundEl);
    info.append(movesBox, foundBox);

    const help = el("p", "q-label", "Kartları açarak her kelimeyi çevirisiyle eşleştir. Klavyede kartın harfine bas ya da ok tuşlarıyla gezip ");
    help.append(el("kbd", "", "Enter"), ".");
    const rule = el("p", "round-tip round-tip--left muted small", "Bir kartı ikiden fazla kez açıp eşini bulamazsan o kelime yanlış sayılır.");

    const grid = el("ul", "memory-grid");
    grid.setAttribute("aria-label", "Hafıza kartları");
    const tiles = core.memoryCards(words).map((card, i) => {
      const li = el("li");
      const b = el("button", "memory-card");
      b.type = "button";
      const key = KEYS[i] ?? "";
      const back = el("span", "memory-back");
      if (key) back.append(el("kbd", "", key));
      const face = el("span", "memory-face");
      face.hidden = true;
      const text = el("span", "memory-text" + (card.side === "word" ? " memory-text--word" : ""), card.text);
      if (card.side === "word") text.lang = api.langOf(byId.get(card.id));
      face.append(el("span", "memory-kind", card.side === "word" ? "kelime" : "çeviri"), text);
      b.append(back, face);
      const tile = { card, el: b, back, face, key, index: i, open: false, matched: false };
      b.addEventListener("click", () => flip(tile));
      li.append(b);
      grid.append(li);
      label(tile);
      return tile;
    });

    const doneTitle = el("h2", "match-done-title", "Eşleşenler");
    doneTitle.hidden = true;
    const done = el("ul", "word-list");

    function label(tile) {
      const name = tile.key ? `Kart ${tile.key}` : `Kart ${tile.index + 1}`;
      const kind = tile.card.side === "word" ? "kelime" : "çeviri";
      tile.el.setAttribute("aria-label", tile.matched ? `${name}: ${tile.card.text}, ${kind}, eşleşti`
        : tile.open ? `${name}: ${tile.card.text}, ${kind}` : `${name}, kapalı`);
    }

    function show(tile, on) {
      tile.open = on;
      tile.face.hidden = !on;
      tile.back.hidden = on;
      tile.el.classList.toggle("is-open", on);
      tile.el.classList.remove("is-miss");
      label(tile);
    }

    function closeOpen() {
      clearTimeout(closeTimer);
      closeTimer = 0;
      for (const t of open) show(t, false);
      open = [];
    }

    function flip(tile) {
      if (finished || tile.matched) return;
      // Eşleşmeyen iki kart hâlâ açıksa beklemeden kapat (animasyon etkileşimi bekletmez);
      // o iki karttan birine basıldıysa kart yeni hamlenin ilk kartı olarak yeniden açılır.
      if (open.length === 2) closeOpen();
      if (tile.open) return;
      show(tile, true);
      open.push(tile);
      if (open.length === 1) {
        api.announce(`${tile.card.text}.`);
        return;
      }
      const [a, b] = open;
      const res = core.memoryTurn(state, a.card, b.card);
      movesEl.textContent = String(state.moves);
      if (!res.match) {
        for (const t of open) t.el.classList.add("is-miss");
        api.announce(`${b.card.text}. Eşleşmedi.`);
        closeTimer = setTimeout(closeOpen, CLOSE_MS);
        return;
      }
      open = [];
      const word = byId.get(res.id);
      for (const t of [a, b]) {
        t.matched = true;
        t.el.classList.add("is-matched");
        t.el.setAttribute("aria-disabled", "true");
        label(t);
      }
      const result = api.record(word, res.correct, { game: "memory" });
      const li = el("li", "word-item");
      li.append(api.wordLine(word, { translation: true }));
      const tags = el("span", "word-tags");
      if (!res.correct) tags.append(el("span", "badge badge-warning", "çok açıldı"));
      tags.append(api.scoreChip(result));
      li.append(tags);
      done.append(li);
      doneTitle.hidden = false;
      foundEl.textContent = `${state.matched.size} / ${words.length}`;
      api.announce(`Eşleşti. ${word.word}: ${str(word.translation)}.`);
      if (state.matched.size === words.length) finish();
    }

    function finish() {
      finished = true;
      clearTimeout(closeTimer);
      grid.hidden = true;
      help.hidden = true;
      rule.hidden = true;
      const missed = state.missed.size;
      api.feedback({
        kind: "done",
        title: `Tahta tamamlandı: ${state.moves} hamle` + (missed ? `, ${missed} kelimede zorlandın` : ""),
        auto: false
      });
    }

    function columns() {
      const cols = getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean).length;
      return Math.max(1, cols);
    }

    api.stage.append(info, help, rule, grid, doneTitle, done);
    tiles[0].el.focus({ preventScroll: true });

    return {
      onKey(e) {
        if (finished) return;
        const at = tiles.findIndex((t) => t.el === document.activeElement);
        const move = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns(), ArrowDown: columns() }[e.key];
        if (move !== undefined) {
          e.preventDefault();
          const to = at === -1 ? 0 : at + move;
          if (to >= 0 && to < tiles.length) tiles[to].el.focus();
          return;
        }
        if (e.repeat || e.key.length !== 1) return;
        const i = KEYS.indexOf(e.key.toUpperCase());
        if (i >= 0 && i < tiles.length) {
          e.preventDefault();
          tiles[i].el.focus({ preventScroll: true });
          flip(tiles[i]);
        }
      },
      destroy() {
        clearTimeout(closeTimer);
      }
    };
  }

  AK.study.register({
    id: "memory",
    title: "Hafıza",
    icon: "layers",
    desc: "Kapalı kartları açarak kelimeleri çevirileriyle eşleştir. Yerlerini aklında tut.",
    keys: ["Q–V", "↵"],
    min: 4,
    skill: "recognize",
    group: true,
    distinct: true,
    // Dar ekranda 4 çift (8 kart), genişte 6 çift (12 kart).
    boardMax: () => (narrow() ? 4 : 6),
    roundWords: (n) => (narrow() ? Math.max(4, Math.floor(n / 4) * 4) : n),
    usable: () => true,
    mount
  });
})();
