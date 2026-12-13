// Harf karıştırma: kelimenin harfleri karışık karolar halinde durur; sırayla seçilerek (ya da klavyeden
// yazılarak) kelime kurulur. Çeviri ipucu olarak görünür. Yanlış harf anında geri sallanır; üç yanlıştan
// sonra kelime yanlış sayılır. Boşluk, tire ve kesme işareti yerinde sabittir.
// Harf bölme, küçük harf (yerel ayardan bağımsız) ve karo seçimi kuralları core.js'te.
(() => {
  "use strict";

  const { el, str } = AK;
  const core = AK.study.core;

  // Harf yuvaları satırı (harf tahmini de kullanır). slots: core.letterSlots çıktısı.
  // fill(i, sınıf) yuvayı açar; text() ekran okuyucu için "h o _ _ e" biçiminde okunuş verir.
  function letterRow(slots, lang) {
    const row = el("div", "letter-slots");
    row.lang = lang;
    row.tabIndex = -1;
    row.setAttribute("role", "img");
    const open = slots.map((s) => s.fixed);
    const cells = slots.map((s) => {
      const cell = el("span", s.fixed ? (s.ch === " " ? "letter-gap" : "letter-fixed") : "letter-slot", s.fixed && s.ch !== " " ? s.ch : "");
      row.append(cell);
      return cell;
    });
    const text = () => slots.map((s, i) => (s.fixed ? (s.ch === " " ? "boşluk" : s.ch) : open[i] ? s.ch : "boş")).join(" ");
    const sync = () => row.setAttribute("aria-label", `Kelime: ${text()}`);
    sync();
    return {
      node: row,
      text,
      isOpen: (i) => open[i],
      next: () => open.indexOf(false),
      done: () => open.every(Boolean),
      fill(i, cls = "is-filled") {
        if (slots[i].fixed || open[i]) return;
        open[i] = true;
        cells[i].textContent = slots[i].ch;
        cells[i].classList.add(cls);
        sync();
      },
      shake(i) {
        if (cells[i]) AK.motion.play(cells[i], "ak-shake");
      },
      // Kalan yuvaları "gösterildi" olarak açar (kelime bilinemediğinde).
      reveal() {
        slots.forEach((_, i) => this.fill(i, "is-revealed"));
      }
    };
  }

  // Kalan hak göstergesi: sade noktalar + sayı (çizim ya da can imgesi yok).
  function chances(label, max) {
    const box = el("p", "chances");
    const pips = el("span", "pips");
    pips.setAttribute("aria-hidden", "true");
    const dots = Array.from({ length: max }, () => {
      const d = el("span", "pip");
      pips.append(d);
      return d;
    });
    const num = el("strong", "", "");
    box.append(el("span", "", label + " "), num, pips);
    const set = (used) => {
      dots.forEach((d, i) => d.classList.toggle("is-used", i >= max - used));
      num.textContent = `${max - used} / ${max}`;
    };
    set(0);
    return { node: box, set };
  }

  function mount(step, api) {
    const w = step.words[0];
    const lang = api.langOf(w);
    const slots = core.letterSlots(w.word, lang);
    const row = letterRow(slots, lang);
    const bank = core.scrambleLetters(w.word, lang);
    const total = bank.length;
    let mistakes = 0;
    let done = false;

    const head = AK.study.parts.prompt(el("p", "prompt-text", str(w.translation)));
    const left = chances("Kalan hak", core.SCRAMBLE_MAX_WRONG);

    const bankEl = el("ul", "letter-bank");
    bankEl.lang = lang;
    bankEl.setAttribute("aria-label", "Harf karoları");
    const tiles = bank.map((ch) => {
      const li = el("li");
      const b = el("button", "letter-tile", ch);
      b.type = "button";
      b.setAttribute("aria-label", `Harf ${ch}`);
      const tile = { ch, el: b, used: false };
      b.addEventListener("click", () => pick(tile));
      li.append(b);
      bankEl.append(li);
      return tile;
    });
    // Kullanılan karo null olur: dizinler sabit kalır (core.scramblePick bunu bekler).
    const letters = () => tiles.map((t) => (t.used ? null : t.ch));

    const tools = el("div", "type-tools");
    const giveUp = el("button", "btn btn-ghost btn-sm type-giveup", "Bilmiyorum, göster");
    giveUp.type = "button";
    giveUp.addEventListener("click", () => settle(false, true));
    tools.append(left.node, giveUp);

    function place(tile) {
      const i = row.next();
      row.fill(i);
      tile.used = true;
      tile.el.setAttribute("aria-disabled", "true");
      tile.el.tabIndex = -1;
      tile.el.classList.add("is-used");
      // Odak kullanılan karoda kaldıysa sıradaki boş karoya geçsin.
      if (document.activeElement === tile.el) (tiles.find((t) => !t.used)?.el ?? row.node).focus({ preventScroll: true });
      if (row.done()) return settle(true, false);
      const filled = total - tiles.filter((t) => !t.used).length;
      api.announce(`${tile.ch}. ${filled} / ${total}.`);
    }

    function miss(tile) {
      mistakes++;
      left.set(mistakes);
      if (tile) AK.motion.play(tile.el, "ak-shake");
      else row.shake(row.next());
      if (mistakes >= core.SCRAMBLE_MAX_WRONG) return settle(false, false);
      api.announce(`Yanlış harf. Kalan hak ${core.SCRAMBLE_MAX_WRONG - mistakes}.`);
    }

    function pick(tile) {
      if (done || tile.used) return;
      const expected = slots[row.next()].ch;
      if (tile.ch === expected) place(tile);
      else miss(tile);
    }

    function type(key) {
      if (done) return false;
      const res = core.scramblePick(letters(), key, slots[row.next()].ch, lang);
      if (res.kind === "ignore") return false;
      if (res.index >= 0) place(tiles[res.index]);
      else miss(null);
      return true;
    }

    function settle(correct, gaveUp) {
      if (done) return;
      done = true;
      for (const t of tiles) {
        t.el.setAttribute("aria-disabled", "true");
        t.el.tabIndex = -1;
      }
      giveUp.disabled = true;
      if (!correct) row.reveal();
      bankEl.hidden = true;
      const result = api.record(w, correct, { game: "scramble" });
      if (correct) {
        const note = mistakes ? el("p", "feedback-note", `${mistakes} yanlış harfle kurdun.`) : null;
        api.feedback({ kind: "ok", word: w, detail: note, result });
      } else {
        api.feedback({
          kind: "bad", title: gaveUp ? "Doğru cevap" : "Üç yanlış harf", word: w, result,
          say: `Doğru yazım: ${w.word}`
        });
      }
    }

    api.stage.append(el("p", "q-label", "Harfleri sırayla seçerek bu anlama gelen kelimeyi kur"), head, row.node, bankEl, tools);
    row.node.focus({ preventScroll: true });

    return {
      onKey(e) {
        if (done || e.repeat || e.isComposing || e.key.length > 2) return;
        // Odak bir karodayken Space/Enter o karoyu zaten seçer.
        if (e.code === "Space" || e.key === "Enter") return;
        if (type(e.key)) e.preventDefault();
      }
    };
  }

  AK.study.parts = Object.assign(AK.study.parts ?? {}, { letterRow, chances });

  AK.study.register({
    id: "scramble",
    title: "Harf karıştırma",
    icon: "shuffle",
    desc: "Karışık harfleri sıraya dizip kelimeyi kur. Çevirisi ipucun; üç yanlış harften sonra kelime yanlış sayılır.",
    keys: ["A–Z"],
    min: 1,
    skill: "recall",
    emptyReason: `Harfleri karıştırılabilecek (${core.SCRAMBLE_MIN_LETTERS}–${core.SCRAMBLE_MAX_LETTERS} harfli) kelime yok.`,
    usable: (w, ctx) => core.scrambleUsable(w.word, str(w.sourceLang) || ctx.learnLang),
    mount
  });
})();
