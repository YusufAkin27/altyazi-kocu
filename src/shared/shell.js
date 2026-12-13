// Uygulama kabuğu: ortak gezinme, ikonlar, toast ve onay penceresi.
// Kullanım: <body data-page="study"> içinde <nav id="app-nav" class="app-nav"></nav> ve
// <main class="app-main">; settings.js'ten sonra yüklenir. Popup gibi kabuksuz sayfalarda
// yalnızca ikon / toast / onay yardımcıları kullanılır.
(() => {
  "use strict";

  const AK = (globalThis.AK ??= {});
  const SVG_NS = "http://www.w3.org/2000/svg";

  // 24×24, tek çizgi kalınlığı. Her giriş: d dizgesi (path) ya da [etiket, öznitelikler].
  const ICONS = {
    book: ["M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"],
    layers: ["M12 2 2 7l10 5 10-5-10-5z", "M2 12l10 5 10-5", "M2 17l10 5 10-5"],
    sliders: ["M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"],
    cpu: [["rect", { x: 4, y: 4, width: 16, height: 16, rx: 2 }], ["rect", { x: 9, y: 9, width: 6, height: 6 }],
      "M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 15h3M1 9h3M1 15h3"],
    help: [["circle", { cx: 12, cy: 12, r: 10 }], "M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3", "M12 17h.01"],
    sun: [["circle", { cx: 12, cy: 12, r: 4 }],
      "M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4"],
    moon: ["M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"],
    monitor: [["rect", { x: 2, y: 3, width: 20, height: 14, rx: 2 }], "M8 21h8M12 17v4"],
    search: [["circle", { cx: 11, cy: 11, r: 7 }], "M21 21l-4.3-4.3"],
    download: ["M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", "M7 10l5 5 5-5", "M12 15V3"],
    upload: ["M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", "M17 8l-5-5-5 5", "M12 3v12"],
    trash: ["M3 6h18", "M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6", "M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2", "M10 11v6M14 11v6"],
    check: ["M20 6 9 17l-5-5"],
    x: ["M18 6 6 18M6 6l12 12"],
    alert: ["M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z", "M12 9v4", "M12 17h.01"],
    info: [["circle", { cx: 12, cy: 12, r: 10 }], "M12 16v-4", "M12 8h.01"],
    external: ["M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6", "M15 3h6v6", "M10 14 21 3"],
    chevron: ["M9 18l6-6-6-6"],
    "arrow-left": ["M19 12H5", "M12 19l-7-7 7-7"],
    refresh: ["M21 3v6h-6", "M3 21v-6h6", "M4.6 9a8 8 0 0 1 13.2-3L21 9M3 15l3.2 3a8 8 0 0 0 13.2-3"],
    shield: ["M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"],
    keyboard: [["rect", { x: 2, y: 6, width: 20, height: 12, rx: 2 }], "M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"],
    volume: ["M11 5 6 9H2v6h4l5 4V5z", "M15.5 8.5a5 5 0 0 1 0 7", "M19 5a10 10 0 0 1 0 14"],
    play: ["M6 3l14 9-14 9V3z"],
    // Çalış bölümü (0.16)
    shuffle: ["M16 3h5v5", "M4 20 21 3", "M21 16v5h-5", "M15 15l6 6", "M4 4l5 5"],
    link: ["M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7", "M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"],
    list: ["M8 6h13M8 12h13M8 18h13", "M3 6h.01M3 12h.01M3 18h.01"],
    cloze: ["M3 7h18", "M3 12h5M16 12h5", "M3 17h12", [ "rect", { x: 10, y: 10, width: 4, height: 4, rx: 1 } ]],
    clock: [["circle", { cx: 12, cy: 12, r: 10 }], "M12 6v6l4 2"],
    lightbulb: ["M9 18h6", "M10 22h4", "M15.1 14a5 5 0 1 0-6.2 0c.6.5.9 1.2 1 2h4.2c.1-.8.4-1.5 1-2z"],
    // Hesap (0.22)
    user: [["circle", { cx: 12, cy: 8, r: 4 }], "M4 21a8 8 0 0 1 16 0"]
  };

  function svg(size, children, attrs = {}) {
    const node = document.createElementNS(SVG_NS, "svg");
    const base = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", "aria-hidden": "true", focusable: "false", ...attrs };
    for (const [k, v] of Object.entries(base)) node.setAttribute(k, String(v));
    node.append(...children);
    return node;
  }

  function shape(tag, attrs) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  }

  function icon(name, size = 18) {
    const parts = (ICONS[name] ?? ICONS.info).map((p) => (typeof p === "string" ? shape("path", { d: p }) : shape(p[0], p[1])));
    const wrap = AK.el("span", "icon");
    wrap.append(svg(size, parts, { stroke: "currentColor", "stroke-width": 1.7, "stroke-linecap": "round", "stroke-linejoin": "round" }));
    return wrap;
  }

  // Marka işareti (icons/logo.svg ile aynı çizim, 24'lük ızgarada): film karesinin alt yarısında iki
  // satırlı altyazı; üst satırın ortadaki kelimesi işaretli (kehribar + alt vurgu), alt satır soluk çeviri.
  // opts.draw: çizgiler sırayla belirir (imza hareketi; bir kez oynar, bkz. ui.css .logo-mark--draw).
  function brandMark(size = 26, opts = {}) {
    const small = size < 22; // küçük boyutta alt vurgu çizilmez (logo-small.svg)
    const parts = [
      shape("rect", { x: 0.75, y: 0.75, width: 22.5, height: 22.5, rx: 5.25, fill: "var(--brand-tile)" }),
      shape("rect", { class: "logo-l logo-l1", x: 3.4, y: 10.3, width: 5.6, height: 2.1, rx: 1.05, fill: "#ffffff" }),
      shape("rect", { class: "logo-l logo-l2", x: 9.9, y: 10.3, width: 5.6, height: 2.1, rx: 1.05, fill: "#f2b84b" }),
      shape("rect", { class: "logo-l logo-l3", x: 16.4, y: 10.3, width: 4.2, height: 2.1, rx: 1.05, fill: "#ffffff" })
    ];
    if (!small) parts.push(shape("rect", { class: "logo-l logo-l4", x: 9.9, y: 13.3, width: 5.6, height: 0.8, rx: 0.4, fill: "#f2b84b" }));
    parts.push(shape("rect", { class: "logo-l logo-l5", x: 6.4, y: small ? 14.4 : 15.9, width: 11.2, height: 1.9, rx: 0.95, fill: "#ffffff", "fill-opacity": 0.5 }));
    const mark = svg(size, parts, { class: "logo-mark" + (opts.draw ? " logo-mark--draw" : "") });
    // İmza hareketi bitince sınıf kalkar: yeniden boyama ya da görünürlük değişimi onu bir daha oynatmaz.
    if (opts.draw) setTimeout(() => mark.classList.remove("logo-mark--draw"), 900);
    return mark;
  }

  /* ---------- hareket yardımcıları (0.23) ---------- */

  const reduceMotion = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)") ?? { matches: false };

  // Kayan seçim göstergesi: .seg (aria-pressed) ve .tabs (aria-selected ya da radio) için.
  // Gösterge yalnızca transform ile kayar; genişliği anında değişir. Kap gizliyken ölçülemez,
  // görünür olunca (ResizeObserver) yeniden yerleşir.
  function slide(box) {
    if (!box || box.dataset.slide) return;
    box.dataset.slide = "1";
    // Gösterge kabın ::before'udur (DOM'a öğe eklenmez; çocukları dolaşan kodlar etkilenmez).
    const current = () => box.querySelector(':scope > [aria-pressed="true"], :scope > [aria-selected="true"], :scope > .tab:has(input:checked)');
    const place = () => {
      const on = current();
      if (!on || !on.offsetWidth) return box.classList.remove("has-ind", "ind-ready");
      box.style.setProperty("--ind-x", on.offsetLeft + "px");
      box.style.setProperty("--ind-w", on.offsetWidth + "px");
      if (!box.classList.contains("has-ind")) {
        box.classList.add("has-ind");
        // İlk yerleşim hareketsiz; geçiş bir sonraki karede açılır.
        requestAnimationFrame(() => requestAnimationFrame(() => box.classList.add("ind-ready")));
      }
    };
    new MutationObserver(place).observe(box, { attributes: true, subtree: true, attributeFilter: ["aria-pressed", "aria-selected"] });
    box.addEventListener("change", place);
    if (typeof ResizeObserver === "function") new ResizeObserver(place).observe(box);
    place();
  }

  // Sayı kısa bir sayaçla hedefe gider (≤ 320 ms). Metin dışı ya da hareket azaltmada anında yazar.
  function count(node, to, format = String) {
    const target = Number(to);
    // İlk yazım anında yapılır; sayaç yalnızca sonraki değişimlerde oynar.
    const from = node.dataset.count === undefined ? NaN : Number(node.dataset.count);
    node.dataset.count = String(target);
    if (reduceMotion.matches || !Number.isFinite(from) || !Number.isFinite(target) || from === target || document.hidden) {
      node.textContent = format(target);
      return;
    }
    const start = performance.now();
    const step = (now) => {
      if (node.dataset.count !== String(target)) return; // yeni bir hedef geldi
      const k = Math.min(1, (now - start) / 320);
      const eased = 1 - (1 - k) ** 3;
      node.textContent = format(Math.round(from + (target - from) * eased));
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // İlerleme dolgusu değere doğru akar: genişlik sabit, yalnızca transform: scaleX değişir (.meter-fill).
  function progress(fill, fraction) {
    const v = Math.min(1, Math.max(0, Number(fraction) || 0));
    fill.style.width = "100%";
    fill.style.transform = `scaleX(${v})`;
  }

  // Bir kerelik sınıf animasyonu: sınıfı ekler, animasyon bitince kaldırır (ör. "ak-confirm", "ak-shake", "ak-celebrate").
  function play(node, cls) {
    node.classList.remove(cls);
    void node.offsetWidth;
    node.classList.add(cls);
    node.addEventListener("animationend", () => node.classList.remove(cls), { once: true });
  }

  function enhanceMotion(root = document) {
    for (const box of root.querySelectorAll(".tabs, .seg:not([data-no-slide])")) slide(box);
  }

  function brand() {
    const a = AK.el("a", "app-brand");
    a.href = "../vocab/vocab.html";
    a.append(brandMark(26, { draw: true }), AK.el("span", "", "Altyazı Koçu"));
    return a;
  }

  /* ---------- gezinme ---------- */

  const PAGES = [
    { id: "vocab", label: "Kelime Defteri", short: "Defter", icon: "book" },
    { id: "study", label: "Çalış", short: "Çalış", icon: "layers" },
    { id: "settings", label: "Ayarlar", short: "Ayarlar", icon: "sliders" },
    { id: "setup", label: "Cihaz içi AI", short: "AI", icon: "cpu" },
    { id: "help", label: "Yardım", short: "Yardım", icon: "help" },
    { id: "account", label: "Hesap", short: "Hesap", icon: "user" }
  ];
  const THEME_CHOICES = [["system", "Sistem", "monitor"], ["light", "Açık", "sun"], ["dark", "Koyu", "moon"]];

  const themePref = () => {
    const v = AK.settings?.uiTheme;
    return v === "light" || v === "dark" ? v : "system";
  };

  function themeSeg() {
    const seg = AK.el("div", "seg seg-sm");
    seg.setAttribute("role", "group");
    seg.setAttribute("aria-label", "Arayüz teması");
    for (const [value, label, iconName] of THEME_CHOICES) {
      const b = AK.el("button");
      b.type = "button";
      b.dataset.value = value;
      b.title = label;
      b.setAttribute("aria-label", `Tema: ${label}`);
      b.append(icon(iconName, 16));
      b.addEventListener("click", () => AK.patchSettings({ uiTheme: value }));
      seg.append(b);
    }
    const sync = () => {
      for (const b of seg.children) b.setAttribute("aria-pressed", String(b.dataset.value === themePref()));
    };
    AK.onSettings(sync);
    sync();
    return seg;
  }

  // Dar ekranda tek düğme: sistem → açık → koyu sırasıyla döner.
  function themeCycle() {
    const b = AK.el("button", "btn btn-ghost btn-icon");
    b.type = "button";
    const sync = () => {
      const [, label, iconName] = THEME_CHOICES.find(([v]) => v === themePref());
      b.replaceChildren(icon(iconName, 18));
      b.title = `Tema: ${label}`;
      b.setAttribute("aria-label", `Tema: ${label}. Değiştirmek için bas.`);
    };
    b.addEventListener("click", () => {
      const i = THEME_CHOICES.findIndex(([v]) => v === themePref());
      AK.patchSettings({ uiTheme: THEME_CHOICES[(i + 1) % THEME_CHOICES.length][0] });
    });
    AK.onSettings(sync);
    sync();
    return b;
  }

  function buildShell() {
    const nav = document.getElementById("app-nav");
    if (!nav) return;
    const current = document.body.dataset.page;
    nav.setAttribute("aria-label", "Ana gezinme");

    const links = AK.el("div", "app-links");
    for (const page of PAGES) {
      const a = AK.el("a", "app-link");
      a.href = `../${page.id}/${page.id}.html`;
      if (page.id === current) a.setAttribute("aria-current", "page");
      a.append(icon(page.icon, 20), AK.el("span", "app-link-full", page.label), AK.el("span", "app-link-short", page.short));
      a.setAttribute("aria-label", page.label);
      links.append(a);
    }

    const foot = AK.el("div", "app-nav-foot");
    foot.append(AK.el("span", "app-nav-foot-label", "Tema"), themeSeg());
    nav.replaceChildren(brand(), links, foot);

    const main = document.querySelector(".app-main");
    if (main && !main.querySelector(".app-top")) {
      const top = AK.el("div", "app-top");
      top.append(brand(), themeCycle());
      main.prepend(top);
    }
  }

  function fillIcons(root = document) {
    for (const holder of root.querySelectorAll("[data-icon]")) {
      if (holder.firstChild) continue;
      const made = icon(holder.dataset.icon, Number(holder.dataset.iconSize) || 18);
      holder.classList.add("icon");
      holder.append(made.firstChild);
    }
  }

  /* ---------- toast ---------- */

  function toast(message, opts = {}) {
    let host = document.getElementById("toasts");
    if (!host) {
      host = AK.el("div", "toasts");
      host.id = "toasts";
      host.setAttribute("role", "status");
      host.setAttribute("aria-live", "polite");
      document.body.append(host);
    }
    const box = AK.el("div", "toast" + (opts.error ? " toast-error" : ""));
    box.append(AK.el("span", "toast-text", message));
    let timer = 0;
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      // Kutu hemen kalkar; yerinde kısa süre solan bir kopya kalır (etkileşimi bekletmez).
      if (!reduceMotion.matches && box.isConnected) {
        const ghost = box.cloneNode(true);
        ghost.className = "toast-ghost" + (box.classList.contains("toast-error") ? " toast-ghost--error" : "");
        for (const b of ghost.querySelectorAll(".toast-action")) b.className = "toast-ghost-action";
        ghost.setAttribute("aria-hidden", "true");
        ghost.inert = true;
        box.replaceWith(ghost);
        setTimeout(() => ghost.remove(), 160);
        return;
      }
      box.remove();
    };
    if (opts.actionLabel) {
      const btn = AK.el("button", "toast-action", opts.actionLabel);
      btn.type = "button";
      btn.addEventListener("click", () => {
        close();
        opts.onAction?.();
      });
      box.append(btn);
    }
    host.append(box);
    timer = setTimeout(close, opts.timeout ?? (opts.actionLabel ? 8000 : 4000));
    return close;
  }

  /* ---------- onay penceresi ---------- */

  function confirmDialog({ title, text, confirmLabel = "Onayla", cancelLabel = "Vazgeç", danger = false }) {
    return new Promise((resolve) => {
      const dlg = AK.el("dialog", "dialog");
      const h = AK.el("h2", "", title);
      h.id = "ak-dialog-title";
      dlg.setAttribute("aria-labelledby", h.id);
      const actions = AK.el("div", "dialog-actions");
      const cancel = AK.el("button", "btn", cancelLabel);
      const ok = AK.el("button", danger ? "btn btn-danger btn-solid" : "btn btn-primary", confirmLabel);
      cancel.type = ok.type = "button";
      actions.append(cancel, ok);
      dlg.append(h);
      for (const line of [].concat(text ?? [])) dlg.append(AK.el("p", "", line));
      dlg.append(actions);

      let result = false;
      cancel.addEventListener("click", () => dlg.close());
      ok.addEventListener("click", () => {
        result = true;
        dlg.close();
      });
      dlg.addEventListener("click", (e) => {
        if (e.target === dlg) dlg.close();
      });
      dlg.addEventListener("close", () => {
        dlg.remove();
        resolve(result);
      });
      document.body.append(dlg);
      dlg.showModal();
      // Yıkıcı işlemde varsayılan odak güvenli seçenekte durur.
      (danger ? cancel : ok).focus();
    });
  }

  /* ---------- seslendirme ("dinle" düğmesi; defter ve Çalış kullanır) ---------- */

  // AK.speak(metin, dil, {rate}) → seslendirme başladıysa true.
  // AK.speak.supported / .ready() (ses listesi yüklenince çözülür) / .hasVoice(dil) / .cancel()
  // AK.speak.button(metin, dil, {size, small}) → küçük ikon düğme; o dil için ses yoksa gizli kalır,
  //   sesler sonradan yüklenirse kendiliğinden görünür. AK.speak.setButton(btn, metin, dil) içeriği değiştirir.
  // Dil boşsa settings.learnLang kullanılır.
  const synth = globalThis.speechSynthesis;
  const speechOk = Boolean(synth && typeof globalThis.SpeechSynthesisUtterance === "function");
  let voices = [];

  const primary = (code) => String(code || "").toLowerCase().split(/[-_]/)[0];
  const speakLang = (lang) => primary(lang) || primary(AK.settings?.learnLang) || "en";

  function loadVoices() {
    if (!speechOk) return;
    try {
      voices = synth.getVoices() ?? [];
    } catch {
      voices = [];
    }
  }

  function pickVoice(lang) {
    const want = speakLang(lang);
    const match = voices.filter((v) => primary(v.lang) === want);
    return match.find((v) => v.default) ?? match.find((v) => v.localService) ?? match[0] ?? null;
  }

  function refreshSpeakButtons() {
    for (const btn of document.querySelectorAll("button[data-speak]")) {
      btn.hidden = !btn.dataset.speak || !pickVoice(btn.dataset.speakLang);
    }
  }

  let voicesReady = null;
  function speakReady() {
    voicesReady ??= new Promise((resolve) => {
      if (!speechOk) return resolve();
      loadVoices();
      if (voices.length) return resolve();
      // Chrome ses listesini eşzamansız doldurur; hiç gelmezse de beklemeyi bırak.
      const timer = setTimeout(resolve, 1500);
      synth.addEventListener?.("voiceschanged", () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
    });
    return voicesReady;
  }

  function speak(text, lang, opts = {}) {
    const say = AK.str(text).trim();
    if (!speechOk || !say) return false;
    loadVoices();
    const voice = pickVoice(lang);
    if (!voice) return false;
    try {
      const u = new SpeechSynthesisUtterance(say);
      u.voice = voice;
      u.lang = voice.lang;
      u.rate = Number(opts.rate) || Number(AK.settings?.speechRate) || 0.9;
      synth.cancel();
      synth.speak(u);
      return true;
    } catch {
      return false;
    }
  }

  function setSpeakButton(btn, text, lang) {
    const say = AK.str(text).trim();
    btn.dataset.speak = say;
    btn.dataset.speakLang = AK.str(lang);
    btn.setAttribute("aria-label", `Dinle: ${say}`);
    btn.hidden = !say || !pickVoice(lang);
  }

  function speakButton(text, lang, opts = {}) {
    const btn = AK.el("button", "btn btn-ghost btn-icon speak-btn" + (opts.small === false ? "" : " btn-sm"));
    btn.type = "button";
    btn.title = "Dinle";
    btn.append(icon("volume", opts.size ?? 16));
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      speak(btn.dataset.speak, btn.dataset.speakLang);
    });
    setSpeakButton(btn, text, lang);
    if (speechOk && !voices.length) speakReady().then(refreshSpeakButtons);
    return btn;
  }

  if (speechOk) {
    loadVoices();
    synth.addEventListener?.("voiceschanged", () => {
      loadVoices();
      refreshSpeakButtons();
    });
  }

  Object.assign(speak, {
    supported: speechOk,
    ready: speakReady,
    hasVoice: (lang) => Boolean(speechOk && (loadVoices(), pickVoice(lang))),
    cancel: () => {
      try {
        synth?.cancel();
      } catch {
        // yok say
      }
    },
    button: speakButton,
    setButton: setSpeakButton
  });

  Object.assign(AK, { icon, brandMark, fillIcons, toast, confirm: confirmDialog, speak });
  // AK.motion: .slide(kap) kayan gösterge, .count(düğüm, sayı, biçim) sayaç, .progress(dolgu, 0–1) akan çubuk,
  // .play(düğüm, sınıf) bir kerelik animasyon, .enhance(kök) kökteki sekme/segmentlere gösterge ekler.
  AK.motion = { slide, count, progress, play, enhance: enhanceMotion, reduced: () => reduceMotion.matches };
  AK.fail = (err) => toast(err?.message || "Bir şeyler ters gitti.", { error: true });

  /* ---------- hesap kapısı (0.22) ---------- */

  // Sunucu yapılandırılmış ve giriş zorunluyken oturum yoksa uygulama sayfaları Hesap sayfasına yönlenir
  // (Hesap ve Yardım açık kalır). Karar worker'dan sorulur; son yanıt localStorage'a yansıtılır ki
  // sonraki sayfa açılışında içerik görünmeden yönlendirilebilsin. Sunucu yapılandırılmamışsa kapı yoktur.
  function accountGate() {
    const page = document.body?.dataset.page;
    if (!page || !document.getElementById("app-nav") || !globalThis.chrome?.runtime?.sendMessage) return;
    const KEY = "ak-account-gate";
    const open = page === "account" || page === "help";
    const apply = (gated) => {
      try {
        if (gated) localStorage.setItem(KEY, "1");
        else localStorage.removeItem(KEY);
      } catch {
        // localStorage kapalıysa yalnızca worker yanıtı kullanılır
      }
      if (gated && !open) location.replace("../account/account.html");
    };
    try {
      if (!open && localStorage.getItem(KEY) === "1") location.replace("../account/account.html");
    } catch {
      // yok say
    }
    Promise.resolve(chrome.runtime.sendMessage({ type: "cloudStatus" })).then(
      (res) => apply(res?.ok === true && res.state?.gate === true),
      () => {}
    );
    chrome.storage?.onChanged?.addListener((changes, area) => {
      if (area === "local" && changes.cloudState) apply(changes.cloudState.newValue?.gate === true);
    });
  }

  buildShell();
  accountGate();
  fillIcons();
  enhanceMotion();
  // Kabuklu her sayfa ayarları yükler; tema denetimi ve sayfa betikleri aynı depoyu paylaşır.
  if (globalThis.chrome?.storage) AK.loadSettings();
})();
