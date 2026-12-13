// Cümle kurma: kelimenin kaydedildiği cümlenin sözcükleri karışık karolar halinde durur; doğru sıraya
// dizilir. Çeviri üstte görünür. Karo seçmek ilk boş yuvayı doldurur; dolu yuvaya basmak sözcüğü geri
// alır (yuva boş kalır, sonraki seçim orayı doldurur). Sürükle-bırak da çalışır; klavye eşdeğeri:
// 1–9/0 karo seçer, ⌫ son sözcüğü alır, Alt+←/→ odaktaki sözcüğü komşusuyla değiştirir, Enter denetler.
// İlk denetimde doğruysa puan kazanılır; yanlışsa bir düzeltme hakkı vardır (puan gelmez, ceza olmaz).
// Aynı sözcükten iki karo varsa ikisi de birbirinin yerine geçer (core.checkSentence metne bakar).
(() => {
  "use strict";

  const { el, str } = AK;
  const core = AK.study.core;
  const DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"];
  const DRAG_TYPE = "text/plain";

  function mount(step, api) {
    const w = step.words[0];
    const lang = api.langOf(w);
    const tokens = core.sentenceTokens(w.sentence);
    // Cümle bu oyuna uygun değilse (kayıt tur kurulduktan sonra değişmiş olabilir) kelime boşa gitmesin.
    if (!core.sentenceUsable(w.sentence)) return AK.study.games.cards.mount(step, api);

    const order = core.shuffleTokens(tokens);
    const placed = tokens.map(() => null); // yuva → karo dizini
    let attempts = 0;
    let done = false;

    const clue = AK.study.parts.prompt(el("p", "sent-clue", str(w.sentenceTranslation) || `“${w.word}” kelimesinin geçtiği cümle`));
    const gloss = el("p", "sent-gloss muted");
    const gw = el("span", "sent-gloss-word", w.word);
    gw.lang = lang;
    gloss.append(gw, ` = ${str(w.translation)}`);

    const slotsEl = el("ol", "sent-slots");
    slotsEl.lang = lang;
    slotsEl.setAttribute("aria-label", "Kurduğun cümle");
    const bankEl = el("ul", "sent-bank");
    bankEl.lang = lang;
    bankEl.setAttribute("aria-label", "Sözcük karoları");

    const tiles = order.map((tokenIndex, i) => {
      const li = el("li");
      const b = el("button", "word-tile");
      b.type = "button";
      b.draggable = true;
      const text = tokens[tokenIndex];
      if (DIGITS[i]) b.append(el("kbd", "", DIGITS[i]));
      b.append(el("span", "word-tile-text" + (core.tokenHasWord(text, w.word) ? " is-target" : ""), text));
      const tile = { text, el: b, slot: -1, index: i };
      b.addEventListener("click", () => pick(tile));
      b.addEventListener("dragstart", (e) => startDrag(e, `bank:${i}`, b));
      b.addEventListener("dragend", () => b.classList.remove("is-dragging"));
      li.append(b);
      bankEl.append(li);
      return tile;
    });

    const slots = tokens.map((_, i) => {
      const li = el("li", "sent-slot");
      const b = el("button", "word-tile word-tile--placed");
      b.type = "button";
      b.draggable = true;
      b.hidden = true;
      const hole = el("span", "sent-hole");
      hole.setAttribute("aria-hidden", "true");
      li.append(b, hole);
      const slot = { li, el: b, hole, index: i };
      b.addEventListener("click", () => unplace(i, true));
      b.addEventListener("dragstart", (e) => startDrag(e, `slot:${i}`, b));
      b.addEventListener("dragend", () => b.classList.remove("is-dragging"));
      li.addEventListener("dragover", (e) => allowDrop(e, li));
      li.addEventListener("dragleave", () => li.classList.remove("is-over"));
      li.addEventListener("drop", (e) => dropOnSlot(e, i));
      slotsEl.append(li);
      return slot;
    });
    bankEl.addEventListener("dragover", (e) => allowDrop(e, bankEl));
    bankEl.addEventListener("dragleave", () => bankEl.classList.remove("is-over"));
    bankEl.addEventListener("drop", (e) => {
      const src = readDrag(e, bankEl);
      if (src?.kind === "slot") unplace(src.index, false);
    });

    const msg = el("p", "type-msg small", "");
    msg.hidden = true;

    const actions = el("div", "sent-actions");
    const check = el("button", "btn btn-primary btn-lg", "Denetle ");
    check.type = "button";
    check.append(el("kbd", "", "Enter"));
    check.addEventListener("click", judge);
    const clear = el("button", "btn btn-lg", "Temizle");
    clear.type = "button";
    clear.addEventListener("click", () => {
      if (done) return;
      placed.forEach((t, i) => t !== null && setSlot(i, null));
      sync();
      firstFree()?.el.focus({ preventScroll: true });
    });
    const giveUp = el("button", "btn btn-ghost btn-sm type-giveup", "Bilmiyorum, göster");
    giveUp.type = "button";
    giveUp.addEventListener("click", () => settle("gaveup"));
    actions.append(check, clear, giveUp);

    const tip = el("p", "round-tip round-tip--left muted small sent-tip", "Karoya basınca ilk boş yere gider; yerleşmiş sözcüğe basınca geri döner. Sürükleyerek de dizebilirsin; klavyede ");
    tip.append(el("kbd", "", "⌫"), " son sözcüğü alır, ", el("kbd", "", "Alt"), "+", el("kbd", "", "←"), "/", el("kbd", "", "→"), " odaktaki sözcüğü kaydırır.");

    /* ---------- durum ---------- */

    const firstFree = () => tiles.find((t) => t.slot === -1);

    function setSlot(i, tileIndex) {
      const old = placed[i];
      if (old !== null) tiles[old].slot = -1;
      placed[i] = tileIndex;
      if (tileIndex !== null) tiles[tileIndex].slot = i;
    }

    // Durumu DOM'a yazar: karolar (kullanıldı mı) ve yuvalar (dolu mu, hangi sözcük).
    function sync() {
      for (const t of tiles) {
        const used = t.slot !== -1;
        t.el.classList.toggle("is-used", used);
        t.el.setAttribute("aria-disabled", String(used || done));
        t.el.tabIndex = used || done ? -1 : 0;
        t.el.draggable = !used && !done;
      }
      for (const s of slots) {
        const t = placed[s.index];
        s.el.hidden = t === null;
        s.hole.hidden = t !== null;
        s.li.classList.remove("is-wrong", "is-right", "is-over");
        if (t !== null) {
          s.el.textContent = tiles[t].text;
          s.el.setAttribute("aria-label", `${s.index + 1}. sözcük: ${tiles[t].text}. Geri almak için bas.`);
          s.el.draggable = !done;
          if (done) {
            s.el.setAttribute("aria-disabled", "true");
            s.el.tabIndex = -1;
          }
        }
      }
      msg.hidden = true;
      const left = placed.filter((t) => t === null).length;
      check.setAttribute("aria-disabled", String(left > 0));
    }

    const sentenceSoFar = () => placed.map((t) => (t === null ? "boş" : tiles[t].text)).join(" ");

    function pick(tile) {
      if (done || tile.slot !== -1) return;
      const i = placed.indexOf(null);
      if (i === -1) return;
      const hadFocus = document.activeElement === tile.el;
      setSlot(i, tile.index);
      sync();
      api.announce(`${tile.text}. ${sentenceSoFar()}`);
      // Odak kullanılan karoda kalmasın: sıradaki boş karo, hepsi bittiyse Denetle.
      if (hadFocus || document.activeElement === document.body) (firstFree()?.el ?? check).focus({ preventScroll: true });
    }

    function unplace(i, focusTile) {
      if (done || placed[i] === null) return;
      const tile = tiles[placed[i]];
      setSlot(i, null);
      sync();
      api.announce(`${tile.text} geri alındı.`);
      if (focusTile) tile.el.focus({ preventScroll: true });
    }

    function swap(i, j) {
      if (done || j < 0 || j >= placed.length) return;
      const a = placed[i];
      const b = placed[j];
      setSlot(i, null);
      setSlot(j, null);
      setSlot(i, b);
      setSlot(j, a);
      sync();
      if (a !== null) slots[j].el.focus({ preventScroll: true });
      api.announce(sentenceSoFar());
    }

    /* ---------- sürükle-bırak ---------- */

    function startDrag(e, id, node) {
      if (done || !e.dataTransfer) return;
      e.dataTransfer.setData(DRAG_TYPE, `ak-sent:${id}`);
      e.dataTransfer.effectAllowed = "move";
      node.classList.add("is-dragging");
    }
    function allowDrop(e, node) {
      if (done) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      node.classList.add("is-over");
    }
    function readDrag(e, node) {
      e.preventDefault();
      node.classList.remove("is-over");
      const m = /^ak-sent:(bank|slot):(\d+)$/.exec(e.dataTransfer?.getData(DRAG_TYPE) ?? "");
      return m && !done ? { kind: m[1], index: Number(m[2]) } : null;
    }
    function dropOnSlot(e, i) {
      const src = readDrag(e, slots[i].li);
      if (!src) return;
      if (src.kind === "slot") {
        if (src.index !== i) swap(src.index, i);
        return;
      }
      const tile = tiles[src.index];
      if (!tile || tile.slot !== -1) return;
      setSlot(i, tile.index); // yuvadaki eski sözcük varsa karolara döner
      sync();
      api.announce(sentenceSoFar());
    }

    /* ---------- denetim ---------- */

    function judge() {
      if (done) return;
      const left = placed.filter((t) => t === null).length;
      if (left) {
        msg.textContent = `Önce bütün sözcükleri yerleştir (${left} yer boş).`;
        msg.hidden = false;
        api.announce(msg.textContent);
        return;
      }
      const res = core.checkSentence(placed.map((t) => tiles[t].text), tokens);
      if (res.correct) return settle(attempts === 0 ? "first" : "second");
      attempts++;
      if (attempts >= 2) return settle("wrong");
      res.ok.forEach((ok, i) => {
        slots[i].li.classList.toggle("is-wrong", !ok);
        slots[i].li.classList.toggle("is-right", ok);
        if (!ok) AK.motion.play(slots[i].el, "ak-shake");
      });
      msg.textContent = `${res.wrong} sözcük yanlış yerde (işaretliler). Düzeltip yeniden denetle; bir hakkın daha var.`;
      msg.hidden = false;
      api.announce(msg.textContent);
      slots[res.ok.indexOf(false)].el.focus({ preventScroll: true });
    }

    function answerNode() {
      const box = el("div", "sent-answer");
      const line = el("div", "word-line");
      const p = el("p", "sent-answer-text");
      p.lang = lang;
      AK.data.fillSentence(p, tokens.join(" "), w.word);
      line.append(p, AK.speak.button(tokens.join(" "), lang));
      box.append(line);
      if (str(w.sentenceTranslation)) box.append(el("p", "muted", w.sentenceTranslation));
      return box;
    }

    function settle(verdict) {
      if (done) return;
      done = true;
      const marks = placed.includes(null) ? null : core.checkSentence(placed.map((t) => tiles[t].text), tokens).ok;
      sync();
      if (marks) marks.forEach((ok, i) => slots[i].li.classList.add(ok ? "is-right" : "is-wrong"));
      check.disabled = clear.disabled = giveUp.disabled = true;
      bankEl.hidden = true;
      tip.hidden = true;
      if (verdict === "first") {
        const result = api.record(w, true, { game: "sentence" });
        api.feedback({ kind: "ok", word: w, detail: answerNode(), result, auto: false, say: tokens.join(" ") });
      } else if (verdict === "second") {
        // Düzeltme hakkıyla bulundu: puan kazanılmaz, ceza da yok; kelime bugün yeniden sorulur.
        const result = api.record(w, false, { game: "sentence", hint: true });
        const detail = el("div");
        detail.append(el("p", "feedback-note", "İkinci denemede kurdun; puan kazanmadın ama kaybetmedin de. Kelime bugün yeniden sorulacak."), answerNode());
        api.feedback({ kind: "almost", title: "İkinci denemede doğru", word: w, detail, result, auto: false, say: tokens.join(" ") });
      } else {
        const result = api.record(w, false, { game: "sentence" });
        const detail = el("div");
        detail.append(el("p", "feedback-note", "Doğru sıra:"), answerNode());
        api.feedback({ kind: "bad", title: verdict === "gaveup" ? "Doğru cevap" : "Yanlış", word: w, detail, result, say: `Doğru sıra: ${tokens.join(" ")}` });
      }
    }

    api.stage.append(el("p", "q-label", "Sözcükleri doğru sıraya dizerek cümleyi kur"), clue, gloss, slotsEl, bankEl, msg, actions, tip);
    sync();
    tiles[0].el.focus({ preventScroll: true });

    return {
      onKey(e) {
        if (done) return;
        const slotAt = slots.findIndex((s) => s.el === document.activeElement);
        if (e.altKey) {
          if (slotAt !== -1 && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
            e.preventDefault();
            swap(slotAt, slotAt + (e.key === "ArrowRight" ? 1 : -1));
          }
          return;
        }
        if (e.repeat) return;
        const n = DIGITS.indexOf(e.key);
        if (n !== -1 && tiles[n]) {
          e.preventDefault();
          pick(tiles[n]);
          return;
        }
        if (e.key === "Backspace") {
          e.preventDefault();
          const last = placed.findLastIndex((t) => t !== null);
          if (last !== -1) unplace(last, false);
          return;
        }
        // Odak bir düğmedeyse Enter o düğmeyi çalıştırır (karo seçer / Denetle'ye basar).
        if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement)) {
          e.preventDefault();
          judge();
        }
      }
    };
  }

  AK.study.register({
    id: "sentence",
    title: "Cümle kurma",
    icon: "list",
    desc: "Kelimeyi kaydettiğin cümlenin karışık sözcüklerini doğru sıraya diz. Çevirisi üstte durur.",
    keys: ["1–9", "⌫", "Enter"],
    min: 1,
    skill: "context",
    emptyReason: `${core.SENTENCE_MIN_WORDS}–${core.SENTENCE_MAX_WORDS} sözcüklü cümlesiyle kaydedilmiş kelime yok.`,
    usable: (w) => core.sentenceUsable(w.sentence),
    mount
  });
})();
