// Ayar denetimlerini depoya bağlar. Popup ve Ayarlar sayfası aynı işaretlemeyi kullanır:
//   input[data-key]            → boolean ayar (anahtar)
//   select[data-lang]          → dil seçimi (learnLang / targetLang)
//   select[data-select]        → sabit seçenekli ayar (translationEngine)
//   [data-seg="ayar"] > button[data-value]
//   input[type=range][data-num][data-fmt] (+ output[data-out="ayar"])
//   [data-color="ayar"] (içinde .swatches)      [data-presets]      [data-reset-view]
//   .preview[data-preview]     [data-legend]     [data-reset-pos] (subPos: null)
//   Önizlemedeki .pv-box sürüklenebilir (ve ok tuşlarıyla kaydırılabilir): subPos yazar (0.19).
//   AI özeti (isteğe bağlı kimlikler): lm-status tr-status tr-pair bench open-setup ai-row ai-row-sub engine-note
//   Önbellek: cache-count, clear-cache
// Sayfada bulunmayan öğeler sessizce atlanır.
(() => {
  "use strict";

  const AK = (globalThis.AK ??= {});
  const D = AK.DEFAULT_SETTINGS;
  const $ = (id) => document.getElementById(id);

  const NUMS = {
    fontScale: [0.7, 1.6], translationScale: [0.5, 1.2], bgOpacity: [0, 1],
    offsetY: [4, 40], fontWeight: [300, 800], speechRate: [0.5, 1.3],
    boxRadius: [0, 20], maxWidth: [40, 95], lineGap: [0, 0.8]
  };
  const ENUMS = {
    position: ["bottom", "top"], fontFamily: ["sans", "serif"], bgStyle: ["box", "line", "none"],
    uiTheme: ["system", "light", "dark"], translationEngine: ["google", "ai", "gemini", "device"]
  };
  const COLORS = {
    originalColor: ["#ffffff", "#f4efe4", "#d9d9d9", "#fff3b0", "#cfe8ff"],
    translationColor: ["#f2d9a0", "#ffe45c", "#ffffff", "#b9e6c9", "#c9d4ff"],
    colorUnknown: ["#f2b84b", "#ff8a5c", "#ff6b8b", "#7ee081", "#ffe45c"],
    colorNew: ["#8ecbff", "#7fe3d4", "#c4a8ff", "#ffffff", "#9aa7b5"]
  };
  const FONTS = {
    sans: '"Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Roboto, Arial, sans-serif',
    serif: 'Georgia, "Iowan Old Style", "Times New Roman", serif'
  };
  const WEIGHT_NAMES = { 300: "İnce", 400: "Normal", 500: "Orta", 600: "Yarı kalın", 700: "Kalın", 800: "Çok kalın" };
  // Tema yalnızca biçimi yazar; konum ve kenar uzaklığı kullanıcının yerleşimidir, temayla değişmez.
  const STYLE_KEYS = ["fontScale", "translationScale", "bgOpacity", "fontFamily", "fontWeight",
    "textShadow", "originalColor", "translationColor", "colorUnknown", "colorNew",
    "bgStyle", "boxRadius", "lineGap"];
  const VIEW_KEYS = [...STYLE_KEYS, "position", "offsetY", "maxWidth"];
  // 0.19: Sinema = varsayılanlar (orta kalınlık, yumuşak kutu).
  const THEMES = [
    ["Sinema", {}],
    ["Yüksek kontrast", { bgOpacity: 0.85, originalColor: "#ffffff", translationColor: "#ffe45c", fontWeight: 700, boxRadius: 4 }],
    ["Sade", { bgStyle: "none", textShadow: true }],
    ["Büyük", { fontScale: 1.3, translationScale: 0.9 }],
    ["İnce", { fontWeight: 400, bgStyle: "line", bgOpacity: 0.6, boxRadius: 4, lineGap: 0.15 }]
  ].map(([name, over]) => {
    const values = {};
    for (const k of STYLE_KEYS) values[k] = k in over ? over[k] : D[k];
    return { name, values };
  });

  // Geçersiz değer varsayılana döner, sayılar aralığa sıkıştırılır (sözleşme 0.11).
  function viewValue(key, source = AK.settings) {
    const v = source[key];
    if (key in NUMS) {
      const n = Number(v);
      if (!Number.isFinite(n)) return D[key];
      const clamped = Math.min(NUMS[key][1], Math.max(NUMS[key][0], n));
      return key === "fontWeight" ? Math.round(clamped / 100) * 100 : clamped;
    }
    if (key in ENUMS) return ENUMS[key].includes(v) ? v : D[key];
    if (key in COLORS) return typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : D[key];
    if (key === "textShadow") return v !== false;
    if (key === "subPos") {
      const x = Number(v?.x);
      const y = Number(v?.y);
      if (!v || typeof v !== "object" || !Number.isFinite(x) || !Number.isFinite(y)) return null;
      return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) };
    }
    return v;
  }

  function fmt(kind, v) {
    if (kind === "pct") return "%" + Math.round(v * 100);
    if (kind === "weight") return WEIGHT_NAMES[v] ?? String(v);
    if (kind === "px") return Math.round(v) + " px";
    return "%" + Math.round(v);
  }

  const all = (sel) => [...document.querySelectorAll(sel)];

  /* ---------- görünüm ---------- */

  function renderPreview() {
    const s = AK.settings;
    for (const pv of all("[data-preview]")) {
      const st = pv.style;
      st.setProperty("--ak-scale", String(viewValue("fontScale")));
      st.setProperty("--ak-tr-scale", String(viewValue("translationScale")));
      st.setProperty("--ak-bg-alpha", String(viewValue("bgOpacity")));
      st.setProperty("--ak-color-original", viewValue("originalColor"));
      st.setProperty("--ak-color-translation", viewValue("translationColor"));
      st.setProperty("--ak-color-unknown", viewValue("colorUnknown"));
      st.setProperty("--ak-color-new", viewValue("colorNew"));
      st.setProperty("--ak-weight", String(viewValue("fontWeight")));
      st.setProperty("--ak-font", FONTS[viewValue("fontFamily")]);
      st.setProperty("--ak-offset", viewValue("offsetY") + "%");
      st.setProperty("--ak-radius", viewValue("boxRadius") + "px");
      st.setProperty("--ak-max-width", viewValue("maxWidth") + "%");
      st.setProperty("--ak-line-gap", viewValue("lineGap") + "em");
      pv.dataset.akBg = viewValue("bgStyle");
      const pos = viewValue("subPos");
      pv.classList.toggle("pv-moved", Boolean(pos));
      if (pos) {
        st.setProperty("--ak-x", pos.x * 100 + "%");
        st.setProperty("--ak-y", pos.y * 100 + "%");
      } else {
        st.removeProperty("--ak-x");
        st.removeProperty("--ak-y");
      }
      pv.dataset.akPosition = viewValue("position");
      pv.dataset.akShadow = viewValue("textShadow") ? "on" : "off";
      pv.classList.toggle("pv-hl-unknown", Boolean(s.highlightSaved));
      pv.classList.toggle("pv-hl-new", Boolean(s.highlightNew));
      pv.classList.toggle("pv-blur", Boolean(s.blurTranslation));
      pv.classList.toggle("pv-no-original", !s.showOriginal);
      pv.classList.toggle("pv-no-translation", !s.showTranslation);
      pv.classList.toggle("pv-empty", !s.showOriginal && !s.showTranslation);
      const box = pv.querySelector(".pv-box");
      if (box?.hasAttribute("aria-valuetext")) {
        box.setAttribute("aria-valuenow", String(Math.round((pos?.x ?? 0.5) * 100)));
        box.setAttribute("aria-valuetext", pos ? `Yatay %${Math.round(pos.x * 100)}, dikey %${Math.round(pos.y * 100)}` : "Varsayılan konum");
      }
    }
    for (const legend of all("[data-legend]")) {
      legend.style.setProperty("--ak-color-unknown", viewValue("colorUnknown"));
      legend.style.setProperty("--ak-color-new", viewValue("colorNew"));
    }
  }

  function renderControls() {
    const s = AK.settings;
    for (const input of all("input[data-key]")) input.checked = Boolean(s[input.dataset.key]);
    for (const sel of all("select[data-lang]")) {
      const value = String(s[sel.dataset.lang]);
      if (![...sel.options].some((o) => o.value === value)) sel.append(new Option(value, value));
      sel.value = value;
    }
    for (const sel of all("select[data-select]")) sel.value = viewValue(sel.dataset.select);
    for (const input of all("input[data-num]")) {
      const key = input.dataset.num;
      const v = viewValue(key);
      if (document.activeElement !== input) input.value = String(v);
      const [min, max] = NUMS[key];
      input.style.setProperty("--p", ((v - min) / (max - min)) * 100 + "%");
      const text = fmt(input.dataset.fmt, v);
      input.setAttribute("aria-valuetext", text);
      for (const out of all(`[data-out="${key}"]`)) out.textContent = text;
    }
    for (const seg of all("[data-seg]")) {
      const v = viewValue(seg.dataset.seg);
      for (const b of seg.children) b.setAttribute("aria-pressed", String(b.dataset.value === v));
    }
    for (const row of all("[data-color]")) {
      const v = viewValue(row.dataset.color);
      let preset = false;
      for (const b of row.querySelectorAll(".swatch")) {
        const on = b.dataset.value === v;
        preset ||= on;
        b.setAttribute("aria-pressed", String(on));
      }
      row.classList.toggle("is-custom", !preset);
      const picker = row.querySelector(".swatch-custom");
      if (picker && document.activeElement !== picker) picker.value = v;
    }
    let matched = false;
    for (const btn of all("[data-presets] > button")) {
      const theme = THEMES[Number(btn.dataset.index)];
      const on = STYLE_KEYS.every((k) => viewValue(k) === theme.values[k]);
      matched ||= on;
      btn.setAttribute("aria-pressed", String(on));
    }
    for (const mark of all("[data-preset-custom]")) mark.hidden = matched;
    const moved = Boolean(viewValue("subPos"));
    for (const btn of all("[data-reset-pos]")) btn.disabled = !moved;
    for (const note of all("[data-pos-note]")) note.textContent = moved ? "Altyazı elle taşındı." : "";
    document.body.classList.toggle("is-off", !s.enabled);
    renderPreview();
    renderAi();
  }

  function bindControls() {
    for (const input of all("input[data-key]")) {
      input.addEventListener("change", () => AK.patchSettings({ [input.dataset.key]: input.checked }));
    }
    for (const sel of all("select[data-lang]")) {
      for (const [code, name] of AK.LANGS) sel.append(new Option(name, code));
      sel.addEventListener("change", () => {
        AK.patchSettings({ [sel.dataset.lang]: sel.value }).then(() => {
          if (sel.dataset.lang === "learnLang") checkLanguageModel();
        });
      });
    }
    for (const sel of all("select[data-select]")) {
      sel.addEventListener("change", () => AK.patchSettings({ [sel.dataset.select]: sel.value }));
    }
    for (const input of all("input[data-num]")) {
      const key = input.dataset.num;
      const [min, max] = NUMS[key];
      input.min = String(min);
      input.max = String(max);
      const read = () => Math.min(max, Math.max(min, Number(input.value)));
      // Konum ayarı değişince elle taşınmış konum temizlenir (0.19).
      const patch = () => (key === "offsetY" ? { [key]: read(), subPos: null } : { [key]: read() });
      input.addEventListener("input", () => AK.patchSettingsLive(patch(), false));
      input.addEventListener("change", () => AK.patchSettingsLive(patch(), true));
    }
    for (const seg of all("[data-seg]")) {
      for (const b of seg.children) {
        b.addEventListener("click", () => {
          const patch = { [seg.dataset.seg]: b.dataset.value };
          if (seg.dataset.seg === "position") patch.subPos = null;
          AK.patchSettingsLive(patch, true);
        });
      }
    }
    for (const row of all("[data-color]")) {
      const key = row.dataset.color;
      const box = row.querySelector(".swatches");
      const label = row.dataset.colorLabel || row.querySelector(".row-label")?.textContent || key;
      for (const hex of COLORS[key]) {
        const b = AK.el("button", "swatch");
        b.type = "button";
        b.dataset.value = hex;
        b.style.background = hex;
        b.title = hex;
        b.setAttribute("aria-label", `${label} rengi ${hex}`);
        b.addEventListener("click", () => AK.patchSettingsLive({ [key]: hex }, true));
        box.append(b);
      }
      const picker = AK.el("input", "swatch-custom");
      picker.type = "color";
      picker.title = "Özel renk";
      picker.setAttribute("aria-label", `${label} için özel renk`);
      picker.addEventListener("input", () => AK.patchSettingsLive({ [key]: picker.value.toLowerCase() }, false));
      picker.addEventListener("change", () => AK.patchSettingsLive({ [key]: picker.value.toLowerCase() }, true));
      box.append(picker);
    }
    for (const host of all("[data-presets]")) {
      THEMES.forEach((theme, index) => {
        const btn = AK.el("button", "preset");
        btn.type = "button";
        btn.dataset.index = String(index);
        const swatch = AK.el("span", "preset-swatch");
        const text = AK.el("span");
        const v = theme.values;
        const bg = `rgba(10, 10, 12, ${v.bgOpacity})`;
        const radius = Math.round(v.boxRadius / 2) + "px";
        if (v.bgStyle === "box") text.style.background = bg;
        text.style.borderRadius = radius;
        text.style.font = `${v.fontWeight} ${Math.round(11 * v.fontScale)}px/1.15 ${FONTS[v.fontFamily]}`;
        text.style.color = v.originalColor;
        text.style.textShadow = v.textShadow ? "0 1px 2px rgba(0, 0, 0, 0.7), 0 0 6px rgba(0, 0, 0, 0.5)" : "none";
        const first = AK.el("b", "", "Aa");
        const second = AK.el("i", "", "aa");
        second.style.color = v.translationColor;
        second.style.fontSize = v.translationScale + "em";
        second.style.fontWeight = String(Math.max(300, v.fontWeight - 100));
        if (v.bgStyle === "line") {
          for (const line of [first, second]) {
            line.style.background = bg;
            line.style.borderRadius = radius;
          }
        }
        text.append(first, second);
        swatch.append(text);
        btn.append(swatch, AK.el("span", "preset-name", theme.name));
        btn.addEventListener("click", () => AK.patchSettingsLive({ ...theme.values }, true));
        host.append(btn);
      });
    }
    for (const btn of all("[data-reset-view]")) {
      btn.addEventListener("click", () => {
        const patch = {};
        for (const k of VIEW_KEYS) patch[k] = D[k];
        patch.subPos = null;
        AK.patchSettingsLive(patch, true);
      });
    }
    for (const btn of all("[data-reset-pos]")) {
      btn.addEventListener("click", () => AK.patchSettingsLive({ subPos: null }, true));
    }
    for (const pv of all("[data-preview]")) bindPreviewDrag(pv);

    // Uzun indirme popup'ta yapılmaz (popup kapanır); kurulum kendi sayfasında yürür.
    $("open-setup")?.addEventListener("click", () => {
      if (document.body.dataset.page) location.href = "../setup/setup.html";
      else chrome.tabs.create({ url: AK.pageUrl("setup") });
    });

    const clearBtn = $("clear-cache");
    clearBtn?.addEventListener("click", async () => {
      const label = clearBtn.textContent;
      clearBtn.disabled = true;
      let ok = false;
      try {
        ok = (await chrome.runtime.sendMessage({ type: "clearCache" }))?.ok === true;
      } catch {
        ok = false;
      }
      clearBtn.textContent = ok ? "Temizlendi" : "Temizlenemedi";
      setTimeout(() => { clearBtn.textContent = label; }, 2000);
      const got = await chrome.storage.local.get("lookupCache");
      renderCache(got.lookupCache);
    });
  }

  /* ---------- önizlemede altyazıyı taşıma (0.19) ---------- */

  // Kutu, videodaki gibi sürüklenir; konum kareye oranla saklanır (subPos: kutu merkezi, 0–1).
  // Ortaya ve varsayılan alt/üst çizgiye yaklaşınca mıknatıslanır. Bırakınca depoya tek yazım.
  function bindPreviewDrag(pv) {
    const box = pv.querySelector(".pv-box");
    if (!box) return;
    box.tabIndex = 0;
    box.setAttribute("role", "slider");
    box.setAttribute("aria-label", "Altyazının konumu. Sürükle ya da ok tuşlarıyla taşı; Home varsayılan konuma döndürür.");
    box.setAttribute("aria-valuemin", "0");
    box.setAttribute("aria-valuemax", "100");
    box.setAttribute("aria-valuenow", "50");
    box.setAttribute("aria-valuetext", "Varsayılan konum");
    box.title = "Taşımak için sürükle";

    const clamp = (x, y) => {
      const fr = pv.getBoundingClientRect();
      const b = box.getBoundingClientRect();
      const hx = Math.min(0.5, b.width / fr.width / 2);
      const hy = Math.min(0.5, b.height / fr.height / 2);
      return { x: Math.min(1 - hx, Math.max(hx, x)), y: Math.min(1 - hy, Math.max(hy, y)) };
    };
    const current = () => {
      const fr = pv.getBoundingClientRect();
      const b = box.getBoundingClientRect();
      return { x: (b.left + b.width / 2 - fr.left) / fr.width, y: (b.top + b.height / 2 - fr.top) / fr.height };
    };
    const snap = (pos) => {
      const out = { ...pos };
      const guideX = Math.abs(out.x - 0.5) < 0.03;
      if (guideX) out.x = 0.5;
      pv.classList.toggle("pv-guide-x", guideX);
      return out;
    };

    let drag = null;
    box.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const start = current();
      drag = { px: e.clientX, py: e.clientY, start, moved: false };
      box.setPointerCapture(e.pointerId);
    });
    box.addEventListener("pointermove", (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.px;
      const dy = e.clientY - drag.py;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      drag.moved = true;
      pv.classList.add("pv-dragging");
      const fr = pv.getBoundingClientRect();
      const pos = snap(clamp(drag.start.x + dx / fr.width, drag.start.y + dy / fr.height));
      AK.patchSettingsLive({ subPos: pos }, false);
    });
    const end = (e) => {
      if (!drag) return;
      const moved = drag.moved;
      drag = null;
      pv.classList.remove("pv-dragging", "pv-guide-x");
      try {
        box.releasePointerCapture(e.pointerId);
      } catch {
        // yakalama zaten bırakılmış
      }
      if (moved) AK.patchSettingsLive({ subPos: viewValue("subPos") }, true);
    };
    box.addEventListener("pointerup", end);
    box.addEventListener("pointercancel", end);
    box.addEventListener("dblclick", () => AK.patchSettingsLive({ subPos: null }, true));
    box.addEventListener("keydown", (e) => {
      const step = e.shiftKey ? 0.1 : 0.02;
      const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (e.key === "Home") {
        e.preventDefault();
        return AK.patchSettingsLive({ subPos: null }, true);
      }
      if (!d) return;
      e.preventDefault();
      const cur = current();
      AK.patchSettingsLive({ subPos: clamp(cur.x + d[0], cur.y + d[1]) }, true);
    });
  }

  /* ---------- cihaz içi AI özeti ---------- */

  // Durumlar: checking | unsupported | unavailable | downloadable | downloading | available | same
  const lm = { state: "checking", langNote: false };
  const tr = { state: "checking", pair: "" };
  const KNOWN_STATES = ["unavailable", "downloadable", "downloading", "available"];
  let bench = null;
  // 0.18: arka plandaki kurulumun durumu ("aiSetup"; yalnızca worker yazar).
  let aiSetup = null;
  let hasAiSummary = false;

  // İsteğe bağlı #setup-status: kurulum sürerken ilerleme, bitince kısa sonuç; yoksa sayfadaki özgün not.
  function renderSetupStatus(running) {
    const node = $("setup-status");
    if (!node) return;
    node.dataset.idle ??= node.textContent;
    let text = node.dataset.idle;
    if (running) {
      const fracs = [aiSetup.translatorProgress, aiSetup.modelProgress].filter((v) => Number.isFinite(v) && v < 1);
      text = aiSetup.step === "bench"
        ? "AI kurulumu sürüyor: hız ölçülüyor. Bu pencereyi kapatabilirsin."
        : `AI kurulumu arka planda sürüyor${fracs.length ? ` (%${Math.round(Math.min(...fracs) * 100)})` : ""}. Bu pencereyi kapatabilirsin.`;
    } else if (aiSetup?.state === "done" && aiSetup.message) {
      text = `AI kurulumu tamamlandı — ${aiSetup.message}`;
    } else if (aiSetup?.state === "failed" && aiSetup.message) {
      text = `AI kurulumu tamamlanamadı — ${aiSetup.message}`;
    }
    node.textContent = text;
  }

  function lmOptions(lang) {
    return {
      expectedInputs: [{ type: "text", languages: [lang] }],
      expectedOutputs: [{ type: "text", languages: [lang] }]
    };
  }

  async function checkLanguageModel() {
    if (!hasAiSummary) return;
    if (!("LanguageModel" in self)) {
      lm.state = "unsupported";
      return renderAi();
    }
    const lang = AK.deviceLang(AK.settings.learnLang);
    lm.langNote = false;
    let state = "unavailable";
    try {
      state = await self.LanguageModel.availability(lmOptions(lang));
    } catch {
      state = "unavailable";
    }
    if (state === "unavailable" && lang !== "en") {
      // Dil desteklenmiyor olabilir; modelin kendisi kullanılabilir mi diye İngilizceyle sor.
      try {
        const plain = await self.LanguageModel.availability(lmOptions("en"));
        if (plain !== "unavailable") {
          state = plain;
          lm.langNote = true;
        }
      } catch {
        // desteklenmiyor sayılır
      }
    }
    lm.state = KNOWN_STATES.includes(state) ? state : "unavailable";
    renderAi();
  }

  async function checkTranslator() {
    if (!hasAiSummary) return;
    const s = AK.settings;
    const pair = s.learnLang + ">" + s.targetLang;
    if (tr.pair === pair) return;
    tr.pair = pair;
    tr.state = "checking";
    if (!("Translator" in self)) {
      tr.state = "unsupported";
      return renderAi();
    }
    const src = AK.deviceLang(s.learnLang);
    const dst = AK.deviceLang(s.targetLang);
    if (src === dst) {
      tr.state = "same";
      return renderAi();
    }
    let state = "unavailable";
    try {
      state = await self.Translator.availability({ sourceLanguage: src, targetLanguage: dst });
    } catch {
      state = "unavailable";
    }
    if (tr.pair !== pair) return;
    tr.state = KNOWN_STATES.includes(state) ? state : "unavailable";
    renderAi();
  }

  function describe(state) {
    switch (state) {
      case "checking": return ["Denetleniyor", "badge"];
      case "available": return ["Hazır", "badge badge-success badge-dot"];
      case "downloadable": return ["Kurulmadı", "badge badge-warning badge-dot"];
      case "downloading": return ["İndiriliyor", "badge badge-info badge-dot"];
      case "same": return ["Gerekmiyor", "badge"];
      default: return ["Desteklenmiyor", "badge"];
    }
  }

  function renderBench() {
    const node = $("bench");
    if (!node) return;
    const parts = [];
    if (bench && typeof bench === "object") {
      if (AK.fmtMs(bench.translatorMs)) parts.push("çeviri " + AK.fmtMs(bench.translatorMs));
      if (AK.fmtMs(bench.promptWarmMs)) parts.push("AI " + AK.fmtMs(bench.promptWarmMs));
    }
    node.textContent = parts.length ? parts.join(", ") : "Henüz ölçülmedi";
    node.classList.toggle("muted", !parts.length);
  }

  function renderAi() {
    if (!hasAiSummary) return;
    const s = AK.settings;
    for (const [item, id] of [[lm, "lm-status"], [tr, "tr-status"]]) {
      const node = $(id);
      if (!node) continue;
      const [text, cls] = describe(item.state);
      node.textContent = text;
      node.className = cls;
    }
    const pairEl = $("tr-pair");
    if (pairEl) pairEl.textContent = `${AK.langName(s.learnLang)} → ${AK.langName(s.targetLang)}`;
    renderBench();

    const ready = lm.state === "available";
    const setupBtn = $("open-setup");
    const setupRunning = aiSetup?.state === "running";
    if (setupBtn) {
      setupBtn.textContent = setupRunning
        ? "Kurulum sürüyor: ilerlemeyi aç"
        : ready || tr.state === "available" ? "Kurulumu aç ya da yeniden test et" : "AI'yi kur ve optimize et";
    }
    renderSetupStatus(setupRunning);
    const aiSwitch = $("aiEnabled");
    if (aiSwitch) {
      // Kapatmak her zaman mümkün; açmak yalnızca model hazırken.
      aiSwitch.disabled = !ready && !s.aiEnabled;
      $("ai-row")?.classList.toggle("is-disabled", aiSwitch.disabled);
      const sub = $("ai-row-sub");
      if (sub) {
        sub.textContent = ready
          ? (lm.langNote ? `Model hazır, ancak ${AK.langName(s.learnLang)} dilinde çalışmayabilir.` : "Yalnızca eklenti açıkken ve bir kelime kartı açıldığında çalışır.")
          : (s.aiEnabled ? "Açık, ama model hazır değil; kartta AI bölümü boş kalır." : "Model hazır olduğunda açılabilir.");
      }
    }
    const note = $("engine-note");
    if (note) {
      const noPack = s.translationEngine === "device" && tr.state !== "available";
      const noAi = s.translationEngine === "ai" && localAi != null && localAi.state !== "ready";
      const noKey = s.translationEngine === "gemini" && geminiInfo != null && !geminiInfo.hasKey;
      note.hidden = !(noPack || noAi || noKey);
      note.textContent = noKey
        ? "Gemini anahtarı girilmedi; Ayarlar sayfasından girilene kadar Google kullanılır."
        : noAi
          ? "Yerel AI hazır değil; Ayarlar sayfasından hazırlanana kadar Google kullanılır."
          : "Paket hazır olana kadar Google kullanılır.";
    }
    renderLocalAi();
    renderGemini();
    checkTranslator();
  }

  // Gemini: anahtar worker'da saklanır, sayfaya geri gelmez. { hasKey, model, models }
  let geminiInfo = null;
  let geminiBusy = false;

  function renderGemini() {
    const node = $("gemini-state");
    if (!node) return;
    const has = geminiInfo?.hasKey === true;
    node.textContent = geminiInfo == null ? "Denetleniyor" : has ? "Anahtar kayıtlı" : "Anahtar yok";
    node.className = has ? "badge badge-success" : "badge";
    $("gemini-save").disabled = geminiBusy;
    $("gemini-save").textContent = geminiBusy ? "Deneniyor" : "Kaydet ve dene";
    $("gemini-clear").hidden = !has;
    const select = $("gemini-model");
    if (geminiInfo?.models && !select.options.length) {
      select.append(...geminiInfo.models.map((name) => new Option(name, name)));
    }
    if (geminiInfo?.model) select.value = geminiInfo.model;
  }

  function geminiNote(text) {
    $("gemini-note").textContent = text;
    $("gemini-note").hidden = !text;
  }

  async function checkGemini() {
    try {
      geminiInfo = await AK.send({ type: "geminiStatus" });
    } catch {
      geminiInfo = null;
    }
    renderControls();
  }

  function bindGemini() {
    if (!$("gemini-form")) return;
    $("gemini-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const key = $("gemini-key").value.trim();
      if (geminiBusy || !key) return;
      geminiBusy = true;
      geminiNote("");
      renderGemini();
      try {
        const res = await AK.send({ type: "geminiSetKey", key });
        $("gemini-key").value = "";
        await AK.patchSettings({ translationEngine: "gemini" });
        geminiNote(`Gemini açık. Deneme: “${AK.str(res.sample)}” Açık video sekmelerini yenile.`);
      } catch (err) {
        geminiNote(err?.message || "Anahtar denenemedi.");
      } finally {
        geminiBusy = false;
        checkGemini();
      }
    });
    $("gemini-clear").addEventListener("click", async () => {
      try {
        await AK.send({ type: "geminiClearKey" });
        if (AK.settings.translationEngine === "gemini") await AK.patchSettings({ translationEngine: "google" });
        geminiNote("Anahtar silindi.");
      } catch (err) {
        AK.fail(err);
      }
      checkGemini();
    });
    $("gemini-model").addEventListener("change", async (e) => {
      try {
        await AK.send({ type: "geminiModel", model: e.target.value });
        AK.toast("Model seçildi. Açık video sekmelerini yenile.");
      } catch (err) {
        AK.fail(err);
      }
      checkGemini();
    });
  }

  // Yerel AI (Ollama): durum worker'dan okunur. { state, models, model }
  let localAi = null;
  const LOCAL_AI_TEXT = {
    ready: ["Hazır", "badge badge-success"],
    "ai-offline": ["Ollama çalışmıyor", "badge badge-warning"],
    "ai-origin": ["İzin gerekiyor", "badge badge-warning"],
    "ai-no-model": ["Model yok", "badge badge-warning"]
  };

  function renderLocalAi() {
    const node = $("local-ai-state");
    if (!node) return;
    const [text, cls] = localAi == null ? ["Denetleniyor", "badge"] : LOCAL_AI_TEXT[localAi.state] ?? ["Yanıt yok", "badge badge-warning"];
    node.textContent = text;
    node.className = cls;
    const ready = localAi?.state === "ready";
    renderModels();
    const btn = $("local-ai-setup");
    btn.disabled = setup.running || localAi == null;
    btn.textContent = setup.running ? "Kuruluyor" : ready ? "Dene ve aç" : "Kur";
    $("local-ai-cancel").hidden = !setup.running;
    $("local-ai-run").hidden = !(setup.running && setup.installer != null);
    $("local-ai-progress").hidden = !setup.text;
    $("local-ai-note").textContent = setup.text;
    $("local-ai-meter").hidden = setup.part == null;
    $("local-ai-fill").style.width = `${Math.round((setup.part ?? 0) * 100)}%`;
  }

  // Bilinen modeller ile Ollama'da kurulu olanlar tek listede: indir, kullan, sil.
  const MODELS = [
    { name: "translategemma:4b", size: 3.3e9, note: "Önerilen: yalnızca çeviri için eğitilmiş, küçük ve hızlı. 4 GB ve üstü ekran kartı yeter." },
    { name: "gemma4:e4b-it-qat", size: 6.1e9, note: "Daha büyük model; 8 GB ve üstü ekran kartı için." }
  ];
  const gigabytes = (n) => `${(n / 1e9).toFixed(1).replace(".", ",")} GB`;

  function renderModels() {
    const list = $("local-ai-models");
    const installed = localAi?.models ?? [];
    const online = localAi?.state === "ready" || localAi?.state === "ai-no-model";
    list.hidden = !online;
    if (!online) return;
    const rows = [
      ...MODELS.map((m) => ({ ...m, ...installed.find((i) => i.name === m.name), installed: installed.some((i) => i.name === m.name) })),
      ...installed.filter((i) => !MODELS.some((m) => m.name === i.name)).map((i) => ({ ...i, note: "", installed: true }))
    ];
    const button = (label, cls, act, name) => {
      const b = AK.el("button", `btn btn-sm ${cls}`, label);
      b.type = "button";
      b.dataset.act = act;
      b.dataset.model = name;
      b.disabled = setup.running;
      b.setAttribute("aria-label", `${name}: ${label}`);
      return b;
    };
    list.replaceChildren(...rows.map((m) => {
      const li = AK.el("li", "local-ai-model");
      const text = AK.el("span", "row-text");
      text.append(AK.el("span", "row-label", m.name), AK.el("span", "row-desc", [gigabytes(m.size), m.note].filter(Boolean).join(" · ")));
      const actions = AK.el("span", "row-control");
      if (!m.installed) actions.append(button("İndir", "", "pull", m.name));
      else {
        actions.append(m.name === localAi.model ? AK.el("span", "badge badge-success", "Seçili") : button("Kullan", "", "use", m.name));
        actions.append(button("Sil", "btn-ghost", "remove", m.name));
      }
      li.append(text, actions);
      return li;
    }));
  }

  async function checkLocalAi() {
    try {
      localAi = await AK.send({ type: "localAiStatus" });
    } catch {
      localAi = { state: "ai-failed", models: [], model: "" };
    }
    renderAi();
  }

  // Kurulum: Ollama'yı indirt → açılmasını bekle → modeli indir → dene ve aç. Eklenti program
  // çalıştıramadığı için inen dosyayı kullanıcı açar; kalan adımlar kendiliğinden sürer.
  const OLLAMA_SETUP = "https://ollama.com/download/OllamaSetup.exe";
  const OLLAMA_PAGE = "https://ollama.com/download";
  const setup = { running: false, text: "", part: null, controller: null, installer: null };

  function showSetup(text, part = null) {
    setup.text = text;
    setup.part = part;
    renderLocalAi();
  }

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // Daha önce inmiş resmi kurulum dosyası duruyorsa yeniden indirilmez.
  async function downloadedSetup() {
    const found = await chrome.downloads.search({ url: OLLAMA_SETUP, state: "complete", exists: true, orderBy: ["-startTime"], limit: 1 });
    return found[0]?.id;
  }

  // Kurulum dosyasını eklentinin içinde, ilerleme çubuğuyla indirir.
  async function downloadSetup(signal) {
    const ready = await downloadedSetup();
    if (ready != null) return ready;
    const id = await chrome.downloads.download({ url: OLLAMA_SETUP, filename: "OllamaSetup.exe", conflictAction: "uniquify" });
    for (;;) {
      if (signal.aborted) {
        await chrome.downloads.cancel(id);
        signal.throwIfAborted();
      }
      const [item] = await chrome.downloads.search({ id });
      if (item?.state === "complete") return id;
      if (!item || item.state === "interrupted") throw new Error("Ollama indirilemedi. İnternet bağlantını kontrol edip yeniden dene.");
      const total = item.totalBytes > 0 ? item.totalBytes : 0;
      showSetup(total
        ? `Ollama iniyor: ${gigabytes(item.bytesReceived)} / ${gigabytes(total)}. Bu sekmeyi açık tut.`
        : "Ollama indirmesi başlıyor. Bu sekmeyi açık tut.", total ? item.bytesReceived / total : 0);
      await wait(1000);
    }
  }

  // Eklenti programı kendiliğinden çalıştıramaz: Chrome tıklama ister, o da "Kurulumu başlat" düğmesidir.
  async function waitForOllama(signal) {
    const windows = /windows/i.test(navigator.userAgentData?.platform ?? navigator.userAgent);
    if (windows && chrome.downloads) {
      setup.installer = await downloadSetup(signal);
      showSetup("Ollama indi. “Kurulumu başlat”a bas, açılan pencerede Install'a tıkla. Gerisi kendiliğinden sürer.");
    } else {
      window.open(windows ? OLLAMA_SETUP : OLLAMA_PAGE, "_blank", "noopener");
      showSetup("Açılan sayfadan Ollama'yı indirip kur. Kurulum bitince burası kendiliğinden devam eder. Zaten kuruluysa Ollama'yı başlatman yeterli.");
    }
    for (;;) {
      await wait(3000);
      signal.throwIfAborted();
      await checkLocalAi();
      if (localAi.state !== "ai-offline") break;
    }
    setup.installer = null;
  }

  // İndirme yarıda kalırsa Ollama bir sonraki denemede kaldığı yerden sürdürür.
  async function pullModel(model, signal) {
    const res = await fetch(`${localAi.base}/api/pull`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, stream: true }),
      signal
    });
    if (!res.ok || !res.body) throw new Error("Model indirilemedi.");
    const layers = new Map();
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let rest = "";
    let done = false;
    for (;;) {
      const chunk = await reader.read();
      const rows = (rest + (chunk.value ?? "")).split("\n");
      rest = chunk.done ? "" : rows.pop();
      for (const row of rows) {
        if (!row.trim()) continue;
        const info = JSON.parse(row);
        if (info.error) throw new Error(`Model indirilemedi: ${AK.str(info.error).slice(0, 200)}`);
        if (info.status === "success") done = true;
        if (info.digest && info.total) layers.set(info.digest, [info.completed ?? 0, info.total]);
      }
      const [got, total] = [...layers.values()].reduce((a, b) => [a[0] + b[0], a[1] + b[1]], [0, 0]);
      showSetup(total
        ? `${model} iniyor: ${gigabytes(got)} / ${gigabytes(total)}. Bu sekmeyi açık tut.`
        : "Model indirmesi başlıyor. Bu sekmeyi açık tut.", total ? got / total : 0);
      if (chunk.done) break;
    }
    if (!done) throw new Error("Model indirmesi yarıda kaldı. Yeniden başlatınca kaldığı yerden sürer.");
  }

  // model verilirse o indirilir ve seçilir; verilmezse eksik olan neyse tamamlanır.
  async function setupLocalAi(model) {
    if (setup.running) return;
    setup.running = true;
    setup.controller = new AbortController();
    const { signal } = setup.controller;
    try {
      await checkLocalAi();
      if (localAi.state === "ai-offline") await waitForOllama(signal);
      const wanted = model ?? (localAi.state === "ai-no-model" ? localAi.pull : "");
      if (wanted) {
        await pullModel(wanted, signal);
        await AK.send({ type: "localAiModel", model: wanted });
        await checkLocalAi();
      }
      showSetup("Model deneniyor. İlk açılış biraz sürebilir.");
      const res = await AK.send({ type: "localAiTest" });
      signal.throwIfAborted();
      if (!res.fast) {
        if (AK.settings.translationEngine === "ai") await AK.patchSettings({ translationEngine: "google" });
        showSetup(`Model çalışıyor ama bu bilgisayarda yavaş: iki satır ${AK.fmtMs(res.ms)} sürdü, altyazıya yetişmez. Çeviri Google'da bırakıldı. Açık programları kapatıp ya da ekran kartı sürücüsünü güncelleyip yeniden dene.`);
        return;
      }
      await AK.patchSettings({ translationEngine: "ai" });
      showSetup(`Yerel AI açık. Deneme (${AK.fmtMs(res.ms)}): “${AK.str(res.sample)}”`);
    } catch (err) {
      showSetup(signal.aborted ? "" : err?.message || "Kurulum tamamlanamadı.");
    } finally {
      setup.running = false;
      setup.installer = null;
      checkLocalAi();
    }
  }

  function bindLocalAi() {
    if (!$("local-ai-setup")) return;
    $("local-ai-setup").addEventListener("click", () => setupLocalAi());
    $("local-ai-run").addEventListener("click", () => {
      // downloads.open yalnızca tıklamanın hemen içinde çağrılabilir
      chrome.downloads.open(setup.installer)
        ?.catch(() => showSetup("Dosya açılamadı. İndirilenler klasöründeki OllamaSetup.exe dosyasını çift tıkla; gerisi kendiliğinden sürer."));
    });
    $("local-ai-cancel").addEventListener("click", () => {
      setup.controller?.abort();
      showSetup("");
    });
    $("local-ai-models").addEventListener("click", async (e) => {
      const btn = e.target.closest("button[data-act]");
      if (!btn || setup.running) return;
      const { act, model } = btn.dataset;
      if (act === "pull") return setupLocalAi(model);
      try {
        if (act === "use") {
          await AK.send({ type: "localAiModel", model });
          AK.toast(`${model} seçildi. Açık video sekmelerini yenile.`);
        } else {
          const ok = await AK.confirm({
            title: `${model} silinsin mi?`,
            text: ["Model bu bilgisayardaki Ollama'dan silinir; onu kullanan başka programlar da erişemez. Yeniden indirebilirsin."],
            confirmLabel: "Sil",
            danger: true
          });
          if (!ok) return;
          await AK.send({ type: "localAiRemove", model });
          AK.toast(`${model} silindi.`);
        }
      } catch (err) {
        AK.fail(err);
      }
      checkLocalAi();
    });
  }

  function renderCache(cache) {
    const n = cache && typeof cache === "object" ? Object.keys(cache).length : 0;
    const count = $("cache-count");
    if (count) count.textContent = String(n);
    const btn = $("clear-cache");
    if (btn) btn.disabled = false; // AI altyazı çevirileri de bu düğmeyle silinir
  }

  async function initControls() {
    hasAiSummary = Boolean($("lm-status"));
    bindControls();
    AK.onSettings(renderControls);
    await AK.loadSettings();
    renderControls();
    let got = {};
    try {
      got = await chrome.storage.local.get(["lookupCache", "aiBench", "aiSetup"]);
    } catch {
      // yok say
    }
    bench = got.aiBench ?? null;
    aiSetup = got.aiSetup ?? null;
    renderBench();
    renderCache(got.lookupCache);
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.lookupCache) renderCache(changes.lookupCache.newValue);
      if (changes.aiBench) {
        bench = changes.aiBench.newValue;
        renderBench();
      }
      if (changes.aiSetup && hasAiSummary) {
        const wasRunning = aiSetup?.state === "running";
        aiSetup = changes.aiSetup.newValue ?? null;
        if (wasRunning && aiSetup?.state !== "running") {
          // Kurulum bitti ya da iptal edildi: model ve paket durumu Chrome'dan yeniden okunur.
          tr.pair = "";
          checkLanguageModel();
        } else {
          renderAi();
        }
      }
    });
    // Popup açıldıysa kurulum sonucu görülmüştür; simgedeki işaret kalkar (0.18).
    if (document.body.classList.contains("popup") && aiSetup?.state !== "running") {
      try {
        Promise.resolve(chrome.action?.setBadgeText?.({ text: "" })).catch(() => {});
      } catch {
        // rozet yalnızca bir kolaylık
      }
    }
    checkLanguageModel();
    if (hasAiSummary) {
      bindLocalAi();
      checkLocalAi();
      bindGemini();
      checkGemini();
    }
  }

  Object.assign(AK, { initControls, viewValue });
})();
