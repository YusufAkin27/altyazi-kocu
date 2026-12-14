// Canlı mini gösterimler ("sahneler"): bir özelliğin videoda nasıl göründüğünü gerçek bileşenlerin küçük
// sürümleriyle gösterir. Görsel dosyası yoktur; her şey createElement ile kurulur (bkz. demos.css).
//   <div data-demo="words|click|blur|timeline|speech|ai|subtitle|games"></div>  → kendiliğinden doldurulur
//   data-demo-force  : ayar kapalı olsa da özelliği açık göster (Yardım sayfası)
//   data-demo-write  : zaman çizelgesindeki Q gerçek autoPause ayarını yazar (Ayarlar sayfası)
//   AK.demos.mount(düğüm), AK.demos.gameArt("cards|match|choice|typing|cloze|listen") → <svg>
// Sahneler AK.settings'i izler (AK.onSettings); gerçek çeviri/AI çağrısı yapılmaz, metinler örnek veridir.
// settings.js ve shell.js'ten sonra yüklenir.
(() => {
  "use strict";

  const AK = (globalThis.AK ??= {});
  const D = AK.DEFAULT_SETTINGS ?? {};
  const SVG_NS = "http://www.w3.org/2000/svg";
  const reduceMotion = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)") ?? { matches: false };
  const FONTS = {
    sans: '"Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Roboto, Arial, sans-serif',
    serif: 'Georgia, "Iowan Old Style", "Times New Roman", serif'
  };

  // Örnek veri: sahnelerin tamamı aynı İngilizce → Türkçe örneği kullanır.
  const SAMPLE = {
    word: "serendipity",
    lang: "en",
    sentence: "It was pure serendipity, darling.",
    sentenceTr: "Tamamen tesadüftü, canım.",
    tr: "tesadüf",
    alt: "şans eseri, talih",
    def: "isim: aramadan bulunan hoş şey; mutlu rastlantı",
    ex: "Meeting her was pure serendipity.",
    aiMeaning: "Bu cümlede: planlanmamış ama iyi sonuçlanan bir rastlantı.",
    aiExamples: [
      ["We found the café by serendipity.", "Kafeyi tesadüfen bulduk."],
      ["Call it serendipity, not luck.", "Buna şans değil, hoş bir tesadüf de."]
    ]
  };

  function h(tag, cls, text, attrs) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    if (attrs) for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    if (tag === "button") node.type = "button";
    return node;
  }

  function svgEl(tag, attrs) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs ?? {})) node.setAttribute(k, String(v));
    return node;
  }

  /* ---------- ayarlar ---------- */

  const S = () => AK.settings ?? D;
  const color = (key) => {
    const v = S()[key];
    return typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v : D[key];
  };
  const num = (key, min, max) => {
    const n = Number(S()[key]);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : D[key];
  };

  // Kare, overlay ile aynı değişkenleri alır. Boyut ve konum uygulanmaz: sahnenin düzeni sabit kalır.
  function applyLook(frame) {
    const st = frame.style;
    st.setProperty("--ak-bg-alpha", String(num("bgOpacity", 0, 1)));
    st.setProperty("--ak-color-original", color("originalColor"));
    st.setProperty("--ak-color-translation", color("translationColor"));
    st.setProperty("--ak-color-unknown", color("colorUnknown"));
    st.setProperty("--ak-color-new", color("colorNew"));
    st.setProperty("--ak-weight", String(Math.round(num("fontWeight", 300, 800) / 100) * 100));
    st.setProperty("--ak-radius", num("boxRadius", 0, 20) + "px");
    st.setProperty("--ak-line-gap", num("lineGap", 0, 0.8) + "em");
    frame.dataset.akBg = ["box", "line", "none"].includes(S().bgStyle) ? S().bgStyle : "box";
    st.setProperty("--ak-font", FONTS[S().fontFamily] ?? FONTS.sans);
    frame.dataset.akShadow = S().textShadow === false ? "off" : "on";
    frame.classList.toggle("hl-new", Boolean(S().highlightNew));
    frame.classList.toggle("hl-unknown", Boolean(S().highlightSaved));
  }

  /* ---------- ortak parçalar ---------- */

  function frame(kind) {
    return h("div", "demo-frame" + (kind ? " demo-frame--" + kind : ""));
  }

  // parts: düz metin ya da [metin, durum, {button}] → { box, orig, trans, words }
  function subtitle(parts, translation) {
    const box = h("div", "demo-sub");
    // .demo-line: "şerit" zemin stilinde arka plan satırın metnine oturur.
    const origP = h("p", "demo-orig");
    const orig = h("span", "demo-line");
    const words = [];
    for (const part of parts) {
      if (typeof part === "string") {
        orig.append(part);
        continue;
      }
      const [text, state, opts] = part;
      const w = h(opts?.button ? "button" : "span", "demo-word demo-word--" + state, text);
      w.dataset.state = state;
      words.push(w);
      orig.append(w);
    }
    origP.append(orig);
    const transP = h("p", "demo-trans");
    const trans = h("span", "demo-line", translation);
    transP.append(trans);
    box.append(origP, transP);
    return { box, orig, trans, transP, words };
  }

  function speakerIcon() {
    const svg = svgEl("svg", { viewBox: "0 0 24 24", "aria-hidden": "true", focusable: "false" });
    svg.append(
      svgEl("path", { d: "M11 5 6 9H2v6h4l5 4V5z" }),
      svgEl("path", { class: "w1", d: "M15.5 8.5a5 5 0 0 1 0 7" }),
      svgEl("path", { class: "w2", d: "M19 5a10 10 0 0 1 0 14" })
    );
    return svg;
  }

  // Örnek kelimeyi gerçekten okur; ses yoksa false. Düğme okuma süresince "açık" görünür.
  function say(text, btn, onEnd) {
    const rate = num("speechRate", 0.5, 1.3);
    const ok = typeof AK.speak === "function" && AK.speak(text, SAMPLE.lang, { rate });
    if (!ok) return false;
    btn?.classList.add("is-on");
    clearTimeout(btn?._sayTimer);
    const timer = setTimeout(() => {
      btn?.classList.remove("is-on");
      onEnd?.();
    }, (text.length * 75 + 350) / rate);
    if (btn) btn._sayTimer = timer;
    return true;
  }

  // Kelime kartının küçük sürümü. { root, state, auto, undo, close, spk, unknownBtn, knownBtn }
  function card({ ai = false, interactive = true } = {}) {
    const root = h("div", "demo-card");
    const auto = h("div", "demo-card-auto");
    const undo = h(interactive ? "button" : "span", "demo-btn demo-btn--link", "Geri al");
    auto.append(h("span", "", "Bilmediklerime eklendi"), undo);
    auto.hidden = true;

    const head = h("div", "demo-card-head");
    const wrap = h("div", "demo-card-wordwrap");
    const spk = h(interactive ? "button" : "span", "demo-spk");
    spk.append(speakerIcon());
    if (interactive) {
      spk.setAttribute("aria-label", `Dinle: ${SAMPLE.word}`);
      spk.title = "Dinle";
    } else {
      spk.setAttribute("aria-hidden", "true");
    }
    wrap.append(h("span", "demo-card-word", SAMPLE.word), spk);
    const state = h("span", "demo-card-state", "Yeni");
    state.dataset.state = "new";
    head.append(wrap, state);
    let close = null;
    if (interactive) {
      close = h("button", "demo-card-x", "×", { "aria-label": "Kartı kapat" });
      head.append(close);
    }

    const dict = h("div", "demo-card-sec");
    dict.append(h("div", "demo-card-def", SAMPLE.def), h("div", "demo-card-ex", SAMPLE.ex));
    root.append(auto, head, h("div", "demo-card-tr", SAMPLE.tr), h("div", "demo-card-alt", SAMPLE.alt), dict);

    if (ai) {
      const sec = h("div", "demo-card-sec demo-card-sec--ai");
      sec.append(h("div", "demo-card-label", "AI"), h("div", "demo-card-def", SAMPLE.aiMeaning));
      for (const [text, tr] of SAMPLE.aiExamples) {
        sec.append(h("div", "demo-card-ex", text), h("div", "demo-card-extr", tr));
      }
      root.append(sec);
    }

    const actions = h("div", "demo-card-actions");
    const tag = interactive ? "button" : "span";
    const unknownBtn = h(tag, "demo-btn demo-btn--unknown", "Bilmiyorum");
    const knownBtn = h(tag, "demo-btn demo-btn--known", "Biliyorum");
    actions.append(unknownBtn, knownBtn);
    root.append(actions);
    return { root, state, auto, undo, close, spk, unknownBtn, knownBtn };
  }

  function keyButton(key, label, wide) {
    const btn = h("button", "demo-key");
    btn.append(h("kbd", wide ? "kbd-wide" : "", key), h("span", "", label));
    return btn;
  }

  function hit(btn) {
    btn.classList.add("is-hit");
    setTimeout(() => btn.classList.remove("is-hit"), 180);
  }

  function caption(idle) {
    const cap = h("figcaption", "demo-caption");
    const live = h("span", "demo-live", "", { "aria-live": "polite" });
    live.dataset.idle = idle;
    cap.append(live);
    return { cap, live };
  }

  /* ---------- sahne: iki satırlı altyazı ---------- */

  function subtitleDemo(host) {
    const fr = frame();
    const sub = subtitle(["It was pure ", ["serendipity", "unknown"], ", ", ["darling", "new"], "."], SAMPLE.sentenceTr);
    const player = h("div", "demo-player", "", { "aria-hidden": "true" });
    player.append(h("span", "demo-play-tri"), h("span", "demo-player-bar"), h("span", "demo-player-cc", "CC"));
    const callout = h("span", "demo-hint demo-callout", "Oynatıcının altyazısı açık", { "aria-hidden": "true" });
    fr.append(sub.box, callout, player);
    fr.setAttribute("role", "img");
    fr.setAttribute("aria-label", "Video üstünde iki satırlı altyazı: üstte orijinal cümle, altında Türkçe çevirisi. Oynatıcının altyazı düğmesi açık.");
    host.append(fr);
    return { sync: () => applyLook(fr) };
  }

  /* ---------- sahne: kelime renkleri ---------- */

  function wordsDemo(host) {
    const fr = frame("interior");
    const sub = subtitle(
      ["A ", ["peculiar", "new"], " ", ["silence", "known"], ", then ", ["whispering", "unknown"], "."],
      "Tuhaf bir sessizlik, sonra fısıltılar."
    );
    const names = { new: "yeni", known: "biliyorum", unknown: "bilmiyorum" };
    const tags = {};
    for (const w of sub.words) {
      const tag = h("span", "demo-tag demo-tag--" + w.dataset.state, names[w.dataset.state], { "aria-hidden": "true" });
      tags[w.dataset.state] = tag;
      w.append(tag);
    }
    fr.append(sub.box);
    fr.setAttribute("role", "img");
    const { cap, live } = caption("");
    host.append(fr, cap);

    return {
      sync() {
        applyLook(fr);
        const s = S();
        tags.new.classList.toggle("is-off", !s.highlightNew);
        tags.unknown.classList.toggle("is-off", !s.highlightSaved);
        const parts = [
          s.highlightNew ? "Yeni kelimenin altı çizili." : "Yeni kelime işareti kapalı: “peculiar” sade görünür.",
          s.highlightSaved ? "Bilmediğin kelime renkli." : "Bilmediğim vurgusu kapalı: “whispering” sade görünür.",
          "Bildiğin kelime hep sade."
        ];
        live.textContent = parts.join(" ");
        fr.setAttribute("aria-label", "Altyazıda üç kelime durumu. " + parts.join(" "));
      }
    };
  }

  /* ---------- sahne: sol tık / sağ tık ---------- */

  function clickDemo(host) {
    const fr = frame();
    const paused = h("span", "demo-timecode");
    paused.append(h("span", "demo-pause"), h("span", "", "Video durdu"));
    paused.hidden = true;
    const c = card();
    c.root.hidden = true;
    const hint = h("div", "demo-hint", "Sol tık: ekle · Sağ tık: yalnızca bak");
    const sub = subtitle(["It was pure ", [SAMPLE.word, "new", { button: true }], ", darling."], SAMPLE.sentenceTr);
    const word = sub.words[0];
    word.setAttribute("aria-label", `${SAMPLE.word}: sol tıkla çevir ve ekle, sağ tıkla yalnızca çevir`);
    fr.append(paused, c.root, hint, sub.box);

    const bar = h("div", "demo-bar");
    const leftBtn = keyButton("Sol tık", "çevir + ekle", true);
    const rightBtn = keyButton("Sağ tık", "yalnızca çevir", true);
    const resetBtn = h("button", "demo-key demo-key--plain", "Baştan");
    bar.append(leftBtn, rightBtn, resetBtn);
    const { cap, live } = caption("Sahnedeki “serendipity” kelimesine sol ya da sağ tıkla.");
    host.append(fr, bar, cap);

    let state = "new"; // new | unknown | known
    let open = ""; // "" | "save" | "peek"

    function render() {
      word.className = "demo-word demo-word--" + state + (open === "save" ? " demo-word--active" : open === "peek" ? " demo-word--peek" : "");
      c.root.hidden = !open;
      hint.hidden = Boolean(open);
      paused.hidden = !(open && S().pauseOnWordClick);
      c.state.textContent = state === "new" ? "Yeni" : state === "unknown" ? "Bilmiyorum" : "Biliyorum";
      c.state.dataset.state = state;
      c.unknownBtn.setAttribute("aria-pressed", String(state === "unknown"));
      c.knownBtn.setAttribute("aria-pressed", String(state === "known"));
      leftBtn.lastChild.textContent = S().clickToSave ? "çevir + ekle" : "yalnızca çevir (ekleme kapalı)";
    }

    function show(mode, added) {
      const wasOpen = Boolean(open);
      open = mode;
      c.auto.hidden = !added;
      render();
      if (added) {
        // animasyonu yeniden başlat
        word.classList.remove("demo-word--added");
        void word.offsetWidth;
        word.classList.add("demo-word--added");
      }
      if (!wasOpen) {
        c.root.classList.remove("is-in");
        void c.root.offsetWidth;
        c.root.classList.add("is-in");
      }
      if (S().speakOnClick) say(SAMPLE.word, c.spk);
    }

    function left() {
      hit(leftBtn);
      if (!S().clickToSave) {
        show("peek", false);
        live.textContent = "Sol tık (ekleme kapalı): yalnızca çevrildi. Kelimeyi kartta kendin işaretlersin.";
        return;
      }
      const added = state !== "unknown";
      state = "unknown";
      show("save", added);
      live.textContent = added
        ? "Sol tık: çevrildi ve bilmediklerine eklendi. Yanlışlıkla olduysa “Geri al”."
        : "Sol tık: kart açıldı; kelime zaten bilmediklerinde.";
    }

    function right() {
      hit(rightBtn);
      show("peek", false);
      live.textContent = "Sağ tık: yalnızca çevrildi, hiçbir şey kaydedilmedi.";
    }

    function closeCard(message) {
      const hadFocus = c.root.contains(document.activeElement);
      open = "";
      word.classList.remove("demo-word--added");
      render();
      if (hadFocus) word.focus();
      if (message !== undefined) live.textContent = message;
    }

    word.addEventListener("click", left);
    word.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      right();
    });
    leftBtn.addEventListener("click", left);
    rightBtn.addEventListener("click", right);
    resetBtn.addEventListener("click", () => {
      state = "new";
      closeCard("");
    });
    c.close.addEventListener("click", () => closeCard(""));
    c.undo.addEventListener("click", () => {
      state = "new";
      c.auto.hidden = true;
      open = "peek";
      render();
      live.textContent = "Geri alındı: kelime yeniden “yeni”.";
    });
    c.unknownBtn.addEventListener("click", () => {
      state = "unknown";
      c.auto.hidden = true;
      render();
      live.textContent = "Bilmiyorum: kelime defterine eklendi, altyazıda renkli görünür.";
    });
    c.knownBtn.addEventListener("click", () => {
      state = "known";
      c.auto.hidden = true;
      render();
      live.textContent = "Biliyorum: kelime altyazıda sade görünür.";
    });
    c.spk.addEventListener("click", () => {
      if (!say(SAMPLE.word, c.spk)) live.textContent = "Bu tarayıcıda İngilizce ses yüklü değil; kartta hoparlör soluk görünür.";
    });
    host.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && open) {
        e.stopPropagation();
        closeCard("");
      }
    });

    return {
      sync() {
        applyLook(fr);
        // Vurgu ayarları kapalı olsa da bu sahnede durumlar görünür kalsın: konu tıklamanın sonucu.
        fr.classList.add("hl-new", "hl-unknown");
        render();
      }
    };
  }

  /* ---------- sahne: bulanık çeviri ---------- */

  function blurDemo(host) {
    const force = host.hasAttribute("data-demo-force");
    const fr = frame("interior");
    const sub = subtitle(["It was pure ", ["serendipity", "unknown"], ", ", ["darling", "new"], "."], SAMPLE.sentenceTr);
    fr.append(sub.box);
    const bar = h("div", "demo-bar");
    const rBtn = keyButton("R", "çeviriyi aç");
    const nextBtn = keyButton("D", "sonraki cümle");
    bar.append(rBtn, nextBtn);
    const { cap, live } = caption("");
    host.append(fr, bar, cap);

    let revealed = false;
    let hover = false;
    const on = () => force || Boolean(S().blurTranslation);
    // D iki örnek cümle arasında geçer; her yeni cümlede çeviri yeniden bulanır.
    const firstNodes = [...sub.orig.childNodes];
    const SECOND = ["I never saw it coming.", "Hiç beklemiyordum."];
    let second = false;
    function swap() {
      second = !second;
      if (second) sub.orig.textContent = SECOND[0];
      else sub.orig.replaceChildren(...firstNodes);
      sub.trans.textContent = second ? SECOND[1] : SAMPLE.sentenceTr;
    }

    function render() {
      const blurred = on() && !revealed && !hover;
      sub.transP.classList.toggle("is-blur", blurred);
      sub.transP.setAttribute("aria-label", blurred ? "Çeviri bulanık; açmak için üstüne gel ya da R'ye bas" : sub.trans.textContent);
      rBtn.disabled = !on() || revealed;
      nextBtn.disabled = !on() || !revealed;
      live.textContent = !on()
        ? "Bulanık çeviri kapalı: çeviri her zaman okunur."
        : revealed
          ? "Çeviri açıldı; sonraki cümleye kadar açık kalır."
          : "Önce kendin anlamayı dene. Çevirinin üstüne gel ya da R'ye bas.";
    }

    sub.transP.addEventListener("pointerenter", () => { hover = true; render(); });
    sub.transP.addEventListener("pointerleave", () => { hover = false; render(); });
    sub.transP.addEventListener("click", () => { revealed = true; render(); });
    rBtn.addEventListener("click", () => { hit(rBtn); revealed = true; render(); });
    nextBtn.addEventListener("click", () => { hit(nextBtn); revealed = false; hover = false; swap(); render(); });
    host.tabIndex = 0;
    host.setAttribute("role", "group");
    host.setAttribute("aria-label", "Bulanık çeviri gösterimi. R çeviriyi açar, D sonraki cümleye geçer.");
    host.addEventListener("keydown", (e) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const k = e.key.toLowerCase();
      if (k === "r" && !rBtn.disabled) rBtn.click();
      else if (k === "d" && !nextBtn.disabled) nextBtn.click();
    });

    return {
      sync() {
        applyLook(fr);
        render();
      }
    };
  }

  /* ---------- sahne: otomatik duraklatma ve cümle gezinme ---------- */

  const CUES = [
    [0.6, 3.2, "Where have you been?", "Neredeydin?"],
    [3.9, 6.7, "I took the long way home.", "Eve uzun yoldan döndüm."],
    [7.4, 9.7, "You could have called.", "Arayabilirdin."],
    [10.4, 13.2, "It was pure serendipity.", "Tamamen tesadüftü."]
  ];
  const TOTAL = 14;

  function timelineDemo(host) {
    const write = host.hasAttribute("data-demo-write");
    const fr = frame();
    const code = h("span", "demo-timecode", "", { "aria-hidden": "true" });
    const codePause = h("span", "demo-pause");
    const codeText = h("span", "", "0:00");
    code.append(codePause, codeText);
    const badge = h("span", "demo-badge", "", { "aria-hidden": "true" });
    const badgeText = h("span", "", "");
    badge.append(h("span", "demo-badge-dot"), badgeText);
    const slot = h("div", "demo-sub-slot");
    const sub = subtitle([""], "");
    slot.append(sub.box);
    fr.append(code, badge, slot);

    const transport = h("div", "demo-transport");
    const play = h("button", "demo-play");
    const rail = h("div", "demo-rail", "", { "aria-hidden": "true" });
    const cueEls = CUES.map(([a, b]) => {
      const c = h("span", "demo-cue");
      c.style.left = (a / TOTAL) * 100 + "%";
      c.style.width = ((b - a) / TOTAL) * 100 + "%";
      rail.append(c);
      return c;
    });
    const head = h("span", "demo-playhead");
    rail.append(head);
    transport.append(play, rail);

    const bar = h("div", "demo-bar");
    const keys = {
      a: keyButton("A", "önceki"),
      d: keyButton("D", "sonraki"),
      w: keyButton("W", "tekrar"),
      q: keyButton("Q", "oto-dur")
    };
    bar.append(keys.a, keys.d, keys.w, keys.q);
    const { cap, live } = caption("");
    host.append(fr, transport, bar, cap);
    host.tabIndex = 0;
    host.setAttribute("role", "group");
    host.setAttribute("aria-label", "Cümle gezinme gösterimi. A önceki cümle, D sonraki cümle, W cümleyi tekrarla, Q otomatik durmayı aç ya da kapat, boşluk oynat ya da duraklat.");

    // Hareket azaltmada sahne ilk cümlede durağan başlar.
    let t = reduceMotion.matches ? CUES[0][0] : 0;
    let playing = false;
    let visible = false;
    let touched = false; // kullanıcı bir şeye bastı mı
    let autoPause = Boolean(S().autoPause);
    let stoppedAt = -1; // otomatik durulan cümle
    let raf = 0;
    let last = 0;
    let said = "";

    // t anındaki ya da ondan önce başlamış son cümle
    const indexAt = (time) => {
      let idx = 0;
      CUES.forEach(([a], i) => { if (time >= a - 0.001) idx = i; });
      return idx;
    };
    const activeAt = (time) => CUES.findIndex(([a, b]) => time >= a && time <= b);

    function render() {
      const cur = activeAt(t);
      const shown = cur >= 0 ? cur : stoppedAt;
      head.style.left = (t / TOTAL) * 100 + "%";
      cueEls.forEach((c, i) => {
        c.classList.toggle("is-current", i === shown);
        c.classList.toggle("is-stop", autoPause);
      });
      sub.box.hidden = shown < 0;
      if (shown >= 0) {
        sub.orig.textContent = CUES[shown][2];
        sub.trans.textContent = CUES[shown][3];
      }
      codeText.textContent = "0:" + String(Math.floor(t)).padStart(2, "0");
      codePause.hidden = playing;
      badge.dataset.on = autoPause ? "1" : "0";
      badgeText.textContent = "Oto-dur: " + (autoPause ? "Açık" : "Kapalı");
      keys.q.setAttribute("aria-pressed", String(autoPause));
      play.replaceChildren(h("span", playing ? "demo-pause" : "demo-play-tri"));
      play.setAttribute("aria-label", playing ? "Duraklat" : "Oynat");
      play.title = playing ? "Duraklat" : "Oynat";
    }

    function announce(text) {
      if (text === said) return;
      said = text;
      live.textContent = text;
    }

    function stop() {
      playing = false;
      cancelAnimationFrame(raf);
      raf = 0;
    }

    function tick(now) {
      raf = 0;
      if (!playing) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const before = t;
      t += dt;
      // cümle sonu geçildi mi?
      const ended = CUES.findIndex(([, b]) => before < b && t >= b);
      if (ended >= 0 && autoPause) {
        t = CUES[ended][1];
        stoppedAt = ended;
        stop();
        announce("Cümle bitti, video durdu. D sonraki cümleye geçer, W bu cümleyi tekrarlar.");
        return render();
      }
      if (t >= TOTAL) {
        // Dokunulmadıysa tek tur oynar ve başta bekler; sürekli dönen bir animasyon olmasın.
        t = 0;
        stoppedAt = -1;
        if (!touched) {
          stop();
          announce("Gösterim bitti. Yeniden izlemek için oynat düğmesine bas.");
          return render();
        }
      }
      render();
      raf = requestAnimationFrame(tick);
    }

    function start() {
      if (reduceMotion.matches) {
        // Hareket azaltmada imleç akmaz; tuşlar cümleden cümleye atlar.
        playing = false;
        return render();
      }
      if (playing && raf) return;
      playing = true;
      last = performance.now();
      if (visible && !raf) raf = requestAnimationFrame(tick);
      render();
    }

    function jump(i, text) {
      const idx = Math.max(0, Math.min(CUES.length - 1, i));
      t = CUES[idx][0];
      stoppedAt = -1;
      if (reduceMotion.matches) stoppedAt = idx;
      announce(text.replace("%n", String(idx + 1)));
      start();
      render();
    }

    function act(k) {
      touched = true;
      if (keys[k]) hit(keys[k]);
      const idx = stoppedAt >= 0 ? stoppedAt : indexAt(t);
      if (k === "a") jump(idx - 1, idx === 0 ? "A: ilk cümledesin; baştan oynuyor." : "A: önceki cümle (%n. cümle) baştan oynuyor.");
      else if (k === "d") jump(idx === CUES.length - 1 ? 0 : idx + 1, idx === CUES.length - 1 ? "D: son cümleydi; gösterim başa döndü." : "D: sonraki cümle (%n. cümle) oynuyor.");
      else if (k === "w") jump(idx, "W: %n. cümle baştan oynuyor.");
      else if (k === "q") {
        if (write && globalThis.chrome?.storage) AK.patchSettings({ autoPause: !autoPause });
        else setAuto(!autoPause);
      } else if (k === " ") {
        if (playing) {
          stop();
          announce("Duraklatıldı.");
        } else {
          stoppedAt = -1;
          announce("Oynuyor.");
          start();
        }
        render();
      }
    }

    function setAuto(on) {
      autoPause = on;
      announce(on
        ? "Otomatik dur açık: imleç her cümlenin sonunda durur."
        : "Otomatik dur kapalı: video cümle sonlarında durmadan akar.");
      render();
    }

    play.addEventListener("click", () => act(" "));
    for (const [k, btn] of Object.entries(keys)) btn.addEventListener("click", () => act(k));
    host.addEventListener("keydown", (e) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const k = e.key.toLowerCase();
      if (k === " " && e.target !== host) return; // düğmelerin kendi boşluk davranışı
      if (!["a", "d", "w", "q", " "].includes(k)) return;
      e.preventDefault();
      act(k);
    });

    live.dataset.idle = "Sahneye tıkla ya da odaklan; A, D, W ve Q tuşlarını dene.";
    render();

    return {
      sync() {
        applyLook(fr);
        const on = Boolean(S().autoPause);
        if (on !== autoPause) setAuto(on);
        else render();
      },
      visible(v) {
        visible = v;
        if (!v) {
          cancelAnimationFrame(raf);
          raf = 0;
        } else if (playing) {
          last = performance.now();
          if (!raf) raf = requestAnimationFrame(tick);
        } else if (!touched && t === 0 && stoppedAt < 0 && !reduceMotion.matches) {
          start();
        }
      }
    };
  }

  /* ---------- sahne: seslendirme ---------- */

  function speechDemo(host) {
    const box = h("div", "demo-plain");

    function row(text, sub, cls) {
      const r = h("div", "demo-voice");
      const btn = h("button", "demo-voice-btn", "", { "aria-label": `Dinle: ${text}`, title: "Dinle" });
      btn.append(AK.icon ? AK.icon("volume", 18) : h("span", "", "▶"));
      const txt = h("div", "demo-voice-text");
      txt.append(h("div", cls, text), h("div", "demo-voice-sub", sub));
      const wave = h("div", "demo-wave", "", { "aria-hidden": "true" });
      [38, 70, 52, 92, 60, 78, 44, 66, 34].forEach((height, i) => {
        const bar = h("i");
        bar.style.setProperty("--h", height + "%");
        bar.style.setProperty("--i", String(i));
        wave.append(bar);
      });
      r.append(btn, txt, wave);
      btn.addEventListener("click", () => {
        wave.classList.add("is-on");
        if (!say(text, btn, () => wave.classList.remove("is-on"))) {
          wave.classList.remove("is-on");
          live.textContent = "Bu tarayıcıda İngilizce ses yüklü değil; seslendirme yapılamıyor.";
        } else {
          sync();
        }
      });
      return { r, btn, wave };
    }

    const { cap, live } = caption("");
    const wordRow = row(SAMPLE.word, "kelime", "demo-voice-word");
    const sentRow = row("It was pure serendipity.", "geçtiği cümle", "demo-voice-sentence");
    const rate = h("span", "demo-rate");
    wordRow.r.append(rate);
    sentRow.r.append(h("span", "demo-rate"));
    box.append(wordRow.r, sentRow.r);
    host.append(box, cap);

    function sync() {
      const r = num("speechRate", 0.5, 1.3);
      const pct = "%" + Math.round(r * 100);
      rate.textContent = pct;
      rate.title = "Okuma hızı";
      for (const { wave } of [wordRow, sentRow]) wave.style.setProperty("--rate", String(r));
      const auto = S().speakOnClick
        ? "Kart açılınca kelime kendiliğinden okunur."
        : "Otomatik okuma kapalı: karttaki hoparlöre ya da S'ye basınca okunur.";
      live.textContent = `Hoparlöre bas; örnek ${pct} hızla okunur. ${auto}`;
    }

    return { sync };
  }

  /* ---------- sahne: kelime kartında AI (statik karşılaştırma) ---------- */

  function aiDemo(host) {
    const fr = frame("dim");
    fr.append(h("span", "demo-chip", "Örnek veri"));
    const sides = [false, true].map((ai) => {
      const side = h("div", "demo-side");
      const headRow = h("div", "demo-side-head");
      const now = h("span", "demo-side-now", "şu anki ayar");
      headRow.append(h("span", "", ai ? "AI açıklaması açık" : "AI açıklaması kapalı"), now);
      const c = card({ ai, interactive: false });
      c.state.textContent = "Bilmiyorum";
      c.state.dataset.state = "unknown";
      c.unknownBtn.setAttribute("aria-pressed", "true");
      side.append(headRow, c.root);
      fr.append(side);
      return { side, now, ai };
    });
    fr.setAttribute("role", "img");
    const { cap, live } = caption("");
    host.append(fr, cap);

    return {
      sync() {
        applyLook(fr);
        const on = Boolean(S().aiEnabled);
        for (const s of sides) {
          s.now.hidden = s.ai !== on;
          s.side.classList.toggle("is-now", s.ai === on);
        }
        fr.setAttribute("aria-label", "Aynı kelime kartının iki hali. AI kapalıyken çeviri ve sözlük bilgisi; AI açıkken ek olarak cümleye göre anlam ve iki örnek cümle. Şu an AI açıklaması " + (on ? "açık." : "kapalı."));
        live.textContent = "AI açıkken karta, kelimenin o cümledeki anlamı ve çevirili örnek cümleler eklenir. Buradaki metinler örnektir; model çağrılmaz.";
      }
    };
  }

  /* ---------- oyun şematikleri ---------- */

  const r = (x, y, w, hgt, cls, rx = 2) => svgEl("rect", { x, y, width: w, height: hgt, rx, class: cls });
  const p = (d, cls) => svgEl("path", { d, class: cls });

  const GAME_ART = {
    // üst üste iki kart; öndeki dönüyor
    cards: () => [
      r(44, 14, 52, 36, "ga-ghost", 4),
      r(36, 22, 52, 36, "ga-surface", 4),
      r(46, 33, 32, 4, "ga-ink"),
      r(52, 43, 20, 3, "ga-amber"),
      p("M98 30a14 14 0 0 1 2 18", "ga-stroke-amber"),
      p("M96.5 44.5l3.5 3.5 3.5-3.5", "ga-stroke-amber")
    ],
    // iki sütun; bir çift kehribar çizgiyle bağlı
    match: () => [
      r(14, 10, 40, 14, "ga-surface", 3), r(14, 29, 40, 14, "ga-soft", 3), r(14, 48, 40, 14, "ga-surface", 3),
      r(78, 10, 40, 14, "ga-soft", 3), r(78, 29, 40, 14, "ga-surface", 3), r(78, 48, 40, 14, "ga-surface", 3),
      r(21, 15.5, 22, 3, "ga-line"), r(21, 34.5, 26, 3, "ga-ink"), r(21, 53.5, 18, 3, "ga-line"),
      r(85, 15.5, 24, 3, "ga-ink"), r(85, 34.5, 18, 3, "ga-line"), r(85, 53.5, 26, 3, "ga-line"),
      p("M54 36C66 36 66 17 78 17", "ga-stroke-amber")
    ],
    // soru + dört seçenek; biri işaretli
    choice: () => [
      r(14, 9, 46, 5, "ga-ink"),
      r(14, 22, 50, 15, "ga-surface", 3), r(68, 22, 50, 15, "ga-soft", 3),
      r(14, 42, 50, 15, "ga-surface", 3), r(68, 42, 50, 15, "ga-surface", 3),
      r(21, 28, 26, 3, "ga-line"), r(75, 28, 22, 3, "ga-ink"), r(21, 48, 20, 3, "ga-line"), r(75, 48, 28, 3, "ga-line"),
      p("M104 29.5l3 3 5-6", "ga-stroke-amber")
    ],
    // çeviri + harf harf dolan yazı alanı
    typing: () => [
      r(14, 11, 38, 5, "ga-amber"),
      r(14, 26, 104, 22, "ga-surface", 4),
      r(22, 35, 5, 5, "ga-ink", 1), r(30, 35, 5, 5, "ga-ink", 1), r(38, 35, 5, 5, "ga-ink", 1), r(46, 35, 5, 5, "ga-ink", 1),
      r(55, 31, 1.6, 12, "ga-amber", 0.8),
      r(14, 56, 16, 3, "ga-line"), r(34, 56, 16, 3, "ga-line"), r(54, 56, 16, 3, "ga-line")
    ],
    // cümle içinde kesik çizgili boşluk + seçenek pulları
    cloze: () => [
      r(14, 12, 30, 5, "ga-ink"), r(49, 8, 34, 13, "ga-dash", 3), r(88, 12, 30, 5, "ga-ink"),
      r(14, 28, 62, 5, "ga-ink"),
      r(14, 46, 30, 14, "ga-surface", 7), r(49, 46, 34, 14, "ga-soft", 7), r(88, 46, 30, 14, "ga-surface", 7),
      r(21, 51.5, 16, 3, "ga-line"), r(57, 51.5, 18, 3, "ga-ink"), r(95, 51.5, 16, 3, "ga-line"),
      p("M66 44V25", "ga-stroke-amber"), p("M62.5 28.5 66 25l3.5 3.5", "ga-stroke-amber")
    ],
    // hoparlör + ses dalgası + yazı alanı
    listen: () => [
      p("M24 15l-7 5h-5v8h5l7 5V15z", "ga-stroke"),
      p("M29 19.5a6 6 0 0 1 0 9", "ga-stroke-amber"),
      ...[8, 16, 11, 20, 13, 18, 9, 14, 7].map((hgt, i) => r(44 + i * 8, 24 - hgt / 2, 3, hgt, i < 5 ? "ga-amber" : "ga-line", 1.5)),
      r(14, 42, 104, 20, "ga-surface", 4),
      r(22, 50, 5, 5, "ga-ink", 1), r(30, 50, 5, 5, "ga-ink", 1),
      r(39, 46, 1.6, 12, "ga-amber", 0.8)
    ],
    // 4×2 kapalı kart; ikisi açık ve eşleşmiş
    memory: () => [
      ...[0, 1, 2, 3].flatMap((c) => [0, 1].map((row) => {
        const on = (c === 1 && row === 0) || (c === 2 && row === 1);
        return r(14 + c * 27, 10 + row * 28, 23, 24, on ? "ga-soft" : "ga-surface", 3);
      })),
      r(46, 20.5, 13, 3, "ga-ink"), r(73, 48.5, 13, 3, "ga-ink"),
      ...[[0, 0], [2, 0], [3, 0], [0, 1], [1, 1], [3, 1]].map(([c, row]) => r(20 + c * 27, 20.5 + row * 28, 11, 3, "ga-line"))
    ],
    // kelime = çeviri kartı, üstte azalan süre çubuğu, altta hayır / evet
    speed: () => [
      r(14, 8, 104, 4, "ga-line"), r(14, 8, 62, 4, "ga-amber"),
      r(30, 18, 72, 26, "ga-surface", 4),
      r(40, 25, 26, 4, "ga-ink"), r(40, 34, 36, 3, "ga-amber"),
      r(30, 50, 33, 14, "ga-surface", 3), r(69, 50, 33, 14, "ga-soft", 3),
      p("M43.5 54l6 6M49.5 54l-6 6", "ga-stroke"),
      p("M80.5 57.5l3 3 5.5-6.5", "ga-stroke-amber")
    ],
    // üstte dolan harf yuvaları, altta karışık harf karoları; biri yerine gidiyor
    scramble: () => [
      r(14, 9, 34, 4, "ga-amber"),
      ...[0, 1, 2, 3, 4].map((i) => r(26 + i * 17, 20, 13, 15, i < 2 ? "ga-soft" : "ga-dash", 2)),
      r(30, 26, 5, 4, "ga-ink", 1), r(47, 26, 5, 4, "ga-ink", 1),
      ...[0, 1, 2].map((i) => r(34 + i * 23, 47, 16, 16, "ga-surface", 3)),
      r(39.5, 53, 5, 4, "ga-ink", 1), r(62.5, 53, 5, 4, "ga-ink", 1), r(85.5, 53, 5, 4, "ga-ink", 1),
      p("M65 45V37", "ga-stroke-amber"), p("M62 40l3-3 3 3", "ga-stroke-amber")
    ],
    // harf kutuları (bazıları açık), kalan hak noktaları, ekran klavyesi
    guess: () => [
      ...[0, 1, 2, 3, 4, 5].map((i) => r(20 + i * 16, 8, 12, 14, i === 1 || i === 4 ? "ga-soft" : "ga-surface", 2)),
      r(39.5, 13, 5, 4, "ga-ink", 1), r(87.5, 13, 5, 4, "ga-ink", 1),
      ...[0, 1, 2, 3, 4, 5].map((i) => r(41 + i * 9, 28, 6, 3, i < 4 ? "ga-amber" : "ga-line", 1.5)),
      ...[0, 1].flatMap((row) => [0, 1, 2, 3, 4, 5, 6, 7].map((c) =>
        r(18 + c * 12.2, 38 + row * 13, 9.5, 10, row === 0 && c === 2 ? "ga-soft" : "ga-surface", 2)))
    ],
    scene: () => [
      r(44, 6, 44, 7, "ga-amber", 3),
      ...[0, 1, 2].flatMap((i) => [
        r(14, 18 + 16 * i, 104, 13, i === 1 ? "ga-soft" : "ga-surface", 3),
        r(21, 23 + 16 * i, 14 + i * 13, 3, "ga-ink"),
        r(39 + i * 13, 23 + 16 * i, 15, 3, "ga-amber"),
        r(58 + i * 13, 23 + 16 * i, 48 - i * 13, 3, "ga-line")
      ])
    ],
    // üstte çeviri satırı, ortada dizilen sözcük karoları + boş yer, altta kalan karolar
    sentence: () => [
      r(14, 8, 70, 4, "ga-amber"),
      r(14, 20, 22, 14, "ga-soft", 3), r(40, 20, 30, 14, "ga-soft", 3), r(74, 20, 20, 14, "ga-dash", 3), r(98, 20, 20, 14, "ga-dash", 3),
      r(19, 25.5, 12, 3, "ga-ink"), r(45, 25.5, 20, 3, "ga-ink"),
      r(26, 46, 26, 14, "ga-surface", 3), r(56, 46, 34, 14, "ga-surface", 3),
      r(31, 51.5, 16, 3, "ga-line"), r(61, 51.5, 24, 3, "ga-line"),
      p("M73 44C73 40 80 41 84 36", "ga-stroke-amber"), p("M80 35.5l4 .5-.5 4", "ga-stroke-amber")
    ],
    // hoparlör + ses dalgası + dört seçenek; biri işaretli
    listenChoice: () => [
      p("M24 9l-7 5h-5v8h5l7 5V9z", "ga-stroke"),
      p("M29 13.5a6 6 0 0 1 0 9", "ga-stroke-amber"),
      ...[8, 16, 11, 20, 13, 18, 9, 14, 7].map((hgt, i) => r(44 + i * 8, 18 - hgt / 2, 3, hgt, i < 5 ? "ga-amber" : "ga-line", 1.5)),
      r(14, 34, 50, 13, "ga-surface", 3), r(68, 34, 50, 13, "ga-soft", 3),
      r(14, 51, 50, 13, "ga-surface", 3), r(68, 51, 50, 13, "ga-surface", 3),
      r(21, 39, 24, 3, "ga-line"), r(75, 39, 20, 3, "ga-ink"), r(21, 56, 18, 3, "ga-line"), r(75, 56, 26, 3, "ga-line"),
      p("M104 40.5l3 3 5-6", "ga-stroke-amber")
    ]
  };

  function gameArt(id) {
    const svg = svgEl("svg", { viewBox: "0 0 132 72", class: "game-art", "aria-hidden": "true", focusable: "false" });
    svg.append(...(GAME_ART[id] ?? GAME_ART.cards)());
    return svg;
  }

  const GAME_NAMES = [["cards", "Kartlar"], ["match", "Eşleştirme"], ["choice", "Çoktan seçmeli"], ["typing", "Yazma"], ["cloze", "Boşluk doldurma"], ["scene", "Replik avı"], ["listen", "Dinleme"], ["memory", "Hafıza"], ["speed", "Hızlı tur"], ["scramble", "Harf karıştırma"], ["guess", "Harf tahmini"], ["sentence", "Cümle kurma"], ["listenChoice", "Dinle ve seç"]];

  function gamesDemo(host) {
    const grid = h("div", "demo-games");
    for (const [id, name] of GAME_NAMES) {
      const a = h("a", "demo-game");
      a.href = "../study/study.html";
      a.append(gameArt(id), h("span", "", name));
      grid.append(a);
    }
    host.append(grid);
    return {};
  }

  /* ---------- kurulum ---------- */

  const TYPES = {
    subtitle: subtitleDemo, words: wordsDemo, click: clickDemo, blur: blurDemo,
    timeline: timelineDemo, speech: speechDemo, ai: aiDemo, games: gamesDemo
  };
  const mounted = [];
  let observer = null;

  function mount(host) {
    const make = TYPES[host.dataset.demo];
    if (!make || host.dataset.demoReady) return;
    host.dataset.demoReady = "1";
    host.classList.add("demo", "demo--" + host.dataset.demo);
    const api = make(host) ?? {};
    api.host = host;
    mounted.push(api);
    api.sync?.();
    if (typeof IntersectionObserver === "function") {
      observer ??= new IntersectionObserver((entries) => {
        for (const entry of entries) {
          entry.target.classList.toggle("is-visible", entry.isIntersecting);
          mounted.find((m) => m.host === entry.target)?.visible?.(entry.isIntersecting);
        }
      }, { threshold: 0.35 });
      observer.observe(host);
    } else {
      host.classList.add("is-visible");
      api.visible?.(true);
    }
  }

  function syncAll() {
    for (const api of mounted) {
      try {
        api.sync?.();
      } catch (err) {
        console.warn("[Altyazı Koçu]", err);
      }
    }
  }

  AK.demos = { mount, gameArt };
  for (const host of document.querySelectorAll("[data-demo]")) mount(host);
  AK.onSettings?.(syncAll);
})();
