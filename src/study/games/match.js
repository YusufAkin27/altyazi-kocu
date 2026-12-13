// Eşleştirme: kelimeler ve çevirileri iki sütunda karışık durur; doğru çift kaybolur, yanlışta
// kısa sallanma. Bir kelime ilk denemede doğru eşleştiyse correct:true, karıştırıldıysa false.
(() => {
  "use strict";

  const { el, str } = AK;
  const core = AK.study.core;
  const LETTERS = ["A", "B", "C", "D", "E", "F"];

  function mount(step, api) {
    const words = step.words;
    const startedAt = Date.now();
    const missed = new Set();
    let errors = 0;
    let left = null;   // seçili kelime karosu
    let right = null;  // seçili çeviri karosu
    let remaining = words.length;
    let finished = false;

    const info = el("div", "match-info");
    const timeEl = el("strong", "", "0:00");
    const errEl = el("strong", "", "0");
    const timeBox = el("span", "", "Süre ");
    timeBox.append(timeEl);
    const errBox = el("span", "", "Hata ");
    errBox.append(errEl);
    info.append(timeBox, errBox);

    const help = el("p", "q-label", "Her kelimeyi çevirisiyle eşleştir. Klavyede kelimeler ");
    help.append(el("kbd", "", "1"), "–", el("kbd", "", String(words.length)), ", çeviriler ",
      el("kbd", "", "A"), "–", el("kbd", "", LETTERS[words.length - 1]), ".");

    const board = el("div", "match-board");
    const mkCol = (label) => {
      const ul = el("ul", "match-col");
      ul.setAttribute("aria-label", label);
      board.append(ul);
      return ul;
    };
    const colL = mkCol("Kelimeler");
    const colR = mkCol("Çeviriler");

    const mkTile = (word, side, key) => {
      const li = el("li");
      const b = el("button", "tile");
      b.type = "button";
      b.setAttribute("aria-pressed", "false");
      const text = el("span", "tile-text", side === "L" ? word.word : str(word.translation));
      if (side === "L") text.lang = api.langOf(word);
      b.append(el("kbd", "", key), text);
      const tile = { el: b, word, side, gone: false };
      b.addEventListener("click", () => pick(tile));
      li.append(b);
      (side === "L" ? colL : colR).append(li);
      return tile;
    };
    const tilesL = core.shuffle(words).map((w, i) => mkTile(w, "L", String(i + 1)));
    const tilesR = core.shuffle(words).map((w, i) => mkTile(w, "R", LETTERS[i]));

    const doneTitle = el("h2", "match-done-title", "Eşleşenler");
    doneTitle.hidden = true;
    const done = el("ul", "word-list");

    const timer = setInterval(() => {
      timeEl.textContent = core.fmtClock(Date.now() - startedAt);
    }, 1000);

    function select(tile, on) {
      tile.el.setAttribute("aria-pressed", String(on));
    }

    function pick(tile) {
      if (finished || tile.gone) return;
      const cur = tile.side === "L" ? left : right;
      if (cur === tile) {
        select(tile, false);
        if (tile.side === "L") left = null;
        else right = null;
        return;
      }
      if (cur) select(cur, false);
      select(tile, true);
      if (tile.side === "L") left = tile;
      else right = tile;
      if (left && right) judge(left, right);
    }

    function judge(a, b) {
      left = right = null;
      if (a.word.id === b.word.id) {
        const firstTry = !missed.has(a.word.id);
        const result = api.record(a.word, firstTry, { game: "match" });
        for (const t of [a, b]) {
          t.gone = true;
          t.el.disabled = true;
          t.el.classList.add("is-matched");
        }
        const li = el("li", "word-item");
        li.append(api.wordLine(a.word, { translation: true }));
        const tags = el("span", "word-tags");
        if (!firstTry) tags.append(el("span", "badge badge-warning", "karıştırıldı"));
        tags.append(api.scoreChip(result));
        li.append(tags);
        done.append(li);
        doneTitle.hidden = false;
        remaining--;
        api.announce(`Doğru. ${a.word.word}: ${str(a.word.translation)}`);
        if (remaining === 0) return finish();
        // Odak kaybolan karoda kalmasın.
        tilesL.find((t) => !t.gone)?.el.focus({ preventScroll: true });
      } else {
        errors++;
        errEl.textContent = String(errors);
        missed.add(a.word.id);
        missed.add(b.word.id);
        for (const t of [a, b]) {
          select(t, false);
          t.el.classList.remove("is-wrong");
          void t.el.offsetWidth; // animasyonu yeniden başlat
          t.el.classList.add("is-wrong");
          setTimeout(() => t.el.classList.remove("is-wrong"), 450);
        }
        api.announce("Yanlış eşleşme. Yeniden dene.");
      }
    }

    function finish() {
      finished = true;
      clearInterval(timer);
      const time = core.fmtClock(Date.now() - startedAt);
      timeEl.textContent = time;
      board.hidden = true;
      help.hidden = true;
      api.feedback({
        kind: "done",
        title: errors ? `Tahta tamamlandı: ${time}, ${errors} hata` : `Tahta tamamlandı: ${time}, hatasız`,
        auto: false
      });
    }

    api.stage.append(info, help, board, doneTitle, done);
    tilesL[0].el.focus({ preventScroll: true });

    return {
      onKey(e) {
        if (e.repeat) return;
        const n = Number(e.key);
        if (Number.isInteger(n) && n >= 1 && n <= tilesL.length) {
          e.preventDefault();
          pick(tilesL[n - 1]);
          return;
        }
        const i = LETTERS.indexOf(e.key.toUpperCase());
        if (e.key.length === 1 && i >= 0 && i < tilesR.length) {
          e.preventDefault();
          pick(tilesR[i]);
        }
      },
      destroy() {
        clearInterval(timer);
      }
    };
  }

  AK.study.register({
    id: "match",
    title: "Eşleştirme",
    icon: "link",
    desc: "Karışık duran kelimeleri çevirileriyle eşleştir. Süre ve hata sayılır.",
    keys: ["1–6", "A–F"],
    min: 4,
    skill: "recognize",
    group: true,
    distinct: true,
    boardMax: () => 6,
    usable: () => true,
    mount
  });
})();
