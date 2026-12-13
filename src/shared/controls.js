// Ayar denetimlerini depoya bağlar. Popup ve Ayarlar sayfası aynı işaretlemeyi kullanır:
//   input[data-key]            → boolean ayar (anahtar)
//   select[data-lang]          → dil seçimi (learnLang / targetLang)
//   select[data-select]        → sabit seçenekli ayar (translationEngine)
//   [data-seg="ayar"] > button[data-value]
//   input[type=range][data-num][data-fmt] (+ output[data-out="ayar"])
//   [data-color="ayar"] (içinde .swatches)      [data-presets]      [data-reset-view]
//   .preview[data-preview]     [data-legend]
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
    offsetY: [4, 40], fontWeight: [400, 800], speechRate: [0.5, 1.3]
  };
  const ENUMS = {
    position: ["bottom", "top"], fontFamily: ["sans", "serif"],
    uiTheme: ["system", "light", "dark"], translationEngine: ["google", "device"]
  };
  const COLORS = {
    originalColor: ["#ffffff", "#f4efe4", "#d9d9d9", "#fff3b0", "#cfe8ff"],
    translationColor: ["#f2d9a0", "#ffe45c", "#ffffff", "#b9e6c9", "#c9d4ff"],
    colorUnknown: ["#f2b84b", "#ff8a5c", "#ff6b8b", "#7ee081", "#ffe45c"],
    colorNew: ["#8ecbff", "#7fe3d4", "#c4a8ff", "#ffffff", "#9aa7b5"]
  };
  const FONTS = {
    sans: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    serif: '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, "Times New Roman", serif'
  };
  const WEIGHT_NAMES = { 400: "Normal", 500: "Orta", 600: "Yarı kalın", 700: "Kalın", 800: "Çok kalın" };
  // Tema yalnızca biçimi yazar; konum ve kenar uzaklığı kullanıcının yerleşimidir, temayla değişmez.
  const STYLE_KEYS = ["fontScale", "translationScale", "bgOpacity", "fontFamily", "fontWeight",
    "textShadow", "originalColor", "translationColor", "colorUnknown", "colorNew"];
  const VIEW_KEYS = [...STYLE_KEYS, "position", "offsetY"];
  const THEMES = [
    ["Sinema", {}],
    ["Yüksek kontrast", { bgOpacity: 0.85, originalColor: "#ffffff", translationColor: "#ffe45c", fontWeight: 800 }],
    ["Sade", { bgOpacity: 0, textShadow: true, fontWeight: 400 }],
    ["Büyük", { fontScale: 1.3, translationScale: 0.9 }]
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
    return v;
  }

  function fmt(kind, v) {
    if (kind === "pct") return "%" + Math.round(v * 100);
    if (kind === "weight") return WEIGHT_NAMES[v] ?? String(v);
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
      pv.dataset.akPosition = viewValue("position");
      pv.dataset.akShadow = viewValue("textShadow") ? "on" : "off";
      pv.classList.toggle("pv-hl-unknown", Boolean(s.highlightSaved));
      pv.classList.toggle("pv-hl-new", Boolean(s.highlightNew));
      pv.classList.toggle("pv-blur", Boolean(s.blurTranslation));
      pv.classList.toggle("pv-no-original", !s.showOriginal);
      pv.classList.toggle("pv-no-translation", !s.showTranslation);
      pv.classList.toggle("pv-empty", !s.showOriginal && !s.showTranslation);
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
      input.addEventListener("input", () => AK.patchSettingsLive({ [key]: read() }, false));
      input.addEventListener("change", () => AK.patchSettingsLive({ [key]: read() }, true));
    }
    for (const seg of all("[data-seg]")) {
      for (const b of seg.children) {
        b.addEventListener("click", () => AK.patchSettingsLive({ [seg.dataset.seg]: b.dataset.value }, true));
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
        text.style.background = `rgba(0, 0, 0, ${v.bgOpacity})`;
        text.style.font = `${v.fontWeight} ${Math.round(11 * v.fontScale)}px/1.15 ${FONTS[v.fontFamily]}`;
        text.style.color = v.originalColor;
        text.style.textShadow = v.textShadow ? "0 0 2px #000, 0 1px 2px #000" : "none";
        text.append("Aa");
        const second = AK.el("i", "", "aa");
        second.style.color = v.translationColor;
        second.style.fontSize = v.translationScale + "em";
        text.append(second);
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
        AK.patchSettingsLive(patch, true);
      });
    }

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

  /* ---------- cihaz içi AI özeti ---------- */

  // Durumlar: checking | unsupported | unavailable | downloadable | downloading | available | same
  const lm = { state: "checking", langNote: false };
  const tr = { state: "checking", pair: "" };
  const KNOWN_STATES = ["unavailable", "downloadable", "downloading", "available"];
  let bench = null;
  let hasAiSummary = false;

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
    if (setupBtn) {
      setupBtn.textContent = ready || tr.state === "available" ? "Kurulumu aç ya da yeniden test et" : "AI'yi kur ve optimize et";
    }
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
    if (note) note.hidden = !(s.translationEngine === "device" && tr.state !== "available");
    checkTranslator();
  }

  function renderCache(cache) {
    const n = cache && typeof cache === "object" ? Object.keys(cache).length : 0;
    const count = $("cache-count");
    if (count) count.textContent = String(n);
    const btn = $("clear-cache");
    if (btn) btn.disabled = n === 0;
  }

  async function initControls() {
    hasAiSummary = Boolean($("lm-status"));
    bindControls();
    AK.onSettings(renderControls);
    await AK.loadSettings();
    renderControls();
    let got = {};
    try {
      got = await chrome.storage.local.get(["lookupCache", "aiBench"]);
    } catch {
      // yok say
    }
    bench = got.aiBench ?? null;
    renderBench();
    renderCache(got.lookupCache);
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.lookupCache) renderCache(changes.lookupCache.newValue);
      if (changes.aiBench) {
        bench = changes.aiBench.newValue;
        renderBench();
      }
    });
    checkLanguageModel();
  }

  Object.assign(AK, { initControls, viewValue });
})();
