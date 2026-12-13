(() => {
  "use strict";

  const DEFAULT_SETTINGS = {
    enabled: true,
    targetLang: "tr",
    showTranslation: true,
    showOriginal: true,
    autoPause: false,
    hideNative: true,
    fontScale: 1,
    highlightSaved: true,
    pauseOnWordClick: true,
    highlightNew: true,
    blurTranslation: false,
    aiEnabled: false,
    translationEngine: "google",
    learnLang: "en",
    translationScale: 0.8,
    bgOpacity: 0.55,
    position: "bottom",
    offsetY: 14,
    fontFamily: "sans",
    fontWeight: 600,
    textShadow: true,
    originalColor: "#ffffff",
    translationColor: "#f2d9a0",
    colorUnknown: "#f2b84b",
    colorNew: "#8ecbff",
    clickToSave: true,
    disabledSites: []
  };

  const LANGS = [
    ["tr", "Türkçe"], ["en", "İngilizce"], ["de", "Almanca"], ["fr", "Fransızca"],
    ["es", "İspanyolca"], ["it", "İtalyanca"], ["pt", "Portekizce"], ["ru", "Rusça"],
    ["ar", "Arapça"], ["ja", "Japonca"], ["ko", "Korece"], ["zh-CN", "Çince (Basitleştirilmiş)"],
    ["nl", "Felemenkçe"], ["pl", "Lehçe"], ["az", "Azerbaycanca"]
  ];

  const $ = (id) => document.getElementById(id);
  const body = $("body");
  const statusLine = $("status-line");
  const langSel = $("targetLang");
  const learnSel = $("learnLang");
  const engineSel = $("translationEngine");
  const siteRow = $("site-row");
  const siteOff = $("site-off");
  const siteHostEl = $("site-host");
  const toggles = [...document.querySelectorAll("input[data-key]")];

  let settings = { ...DEFAULT_SETTINGS };
  let siteHost = "";

  const langName = (code) => LANGS.find(([c]) => c === code)?.[1] ?? String(code);

  function selectLang(sel, value) {
    if (![...sel.options].some((o) => o.value === value)) sel.append(new Option(String(value), String(value)));
    sel.value = value;
  }

  function mergeSettings(stored) {
    const s = { ...DEFAULT_SETTINGS, ...(stored && typeof stored === "object" ? stored : {}) };
    if (!Array.isArray(s.disabledSites)) s.disabledSites = [];
    return s;
  }

  // Yazmalar sıraya alınır: art arda iki tıklama birbirinin değişikliğini ezmesin.
  let writeChain = Promise.resolve();
  function patchSettings(makePatch) {
    writeChain = writeChain.then(async () => {
      const got = await chrome.storage.local.get("settings");
      const current = mergeSettings(got.settings);
      const patch = typeof makePatch === "function" ? makePatch(current) : makePatch;
      const next = { ...current, ...patch };
      // Yereldeki henüz yazılmamış sürükleme değerleri korunur.
      settings = { ...next, ...(pendingView ?? {}) };
      await chrome.storage.local.set({ settings: next });
    }).catch((err) => {
      console.warn("[Altyazı Koçu]", err);
    });
    return writeChain;
  }

  /* ---------- görünüm ---------- */

  const NUMS = {
    fontScale: [0.7, 1.6], translationScale: [0.5, 1.2], bgOpacity: [0, 1],
    offsetY: [4, 40], fontWeight: [400, 800]
  };
  const ENUMS = { position: ["bottom", "top"], fontFamily: ["sans", "serif"] };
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
    for (const k of STYLE_KEYS) values[k] = k in over ? over[k] : DEFAULT_SETTINGS[k];
    return { name, values };
  });

  // Geçersiz değer varsayılana döner, sayılar aralığa sıkıştırılır (sözleşme 0.11).
  function viewValue(key, source = settings) {
    const v = source[key];
    if (key in NUMS) {
      const n = Number(v);
      if (!Number.isFinite(n)) return DEFAULT_SETTINGS[key];
      const clamped = Math.min(NUMS[key][1], Math.max(NUMS[key][0], n));
      return key === "fontWeight" ? Math.round(clamped / 100) * 100 : clamped;
    }
    if (key in ENUMS) return ENUMS[key].includes(v) ? v : DEFAULT_SETTINGS[key];
    if (key in COLORS) return typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : DEFAULT_SETTINGS[key];
    if (key === "textShadow") return v !== false;
    return v;
  }

  function fmt(kind, v) {
    if (kind === "pct") return "%" + Math.round(v * 100);
    if (kind === "weight") return WEIGHT_NAMES[v] ?? String(v);
    return "%" + Math.round(v);
  }

  function applyVars(el, get) {
    const st = el.style;
    st.setProperty("--ak-scale", String(get("fontScale")));
    st.setProperty("--ak-tr-scale", String(get("translationScale")));
    st.setProperty("--ak-bg-alpha", String(get("bgOpacity")));
    st.setProperty("--ak-color-original", get("originalColor"));
    st.setProperty("--ak-color-translation", get("translationColor"));
    st.setProperty("--ak-color-unknown", get("colorUnknown"));
    st.setProperty("--ak-color-new", get("colorNew"));
    st.setProperty("--ak-weight", String(get("fontWeight")));
    st.setProperty("--ak-font", FONTS[get("fontFamily")]);
  }

  function renderPreview() {
    const pv = $("preview");
    applyVars(pv, (k) => viewValue(k));
    pv.style.setProperty("--ak-offset", viewValue("offsetY") + "%");
    pv.dataset.akPosition = viewValue("position");
    pv.dataset.akShadow = viewValue("textShadow") ? "on" : "off";
    pv.classList.toggle("pv-hl-unknown", Boolean(settings.highlightSaved));
    pv.classList.toggle("pv-hl-new", Boolean(settings.highlightNew));
    pv.classList.toggle("pv-blur", Boolean(settings.blurTranslation));
    pv.classList.toggle("pv-no-original", !settings.showOriginal);
    pv.classList.toggle("pv-no-translation", !settings.showTranslation);
    pv.classList.toggle("pv-empty", !settings.showOriginal && !settings.showTranslation);
    const legend = $("legend");
    legend.style.setProperty("--ak-color-unknown", viewValue("colorUnknown"));
    legend.style.setProperty("--ak-color-new", viewValue("colorNew"));
  }

  function renderAppearance() {
    for (const input of document.querySelectorAll("input[data-num]")) {
      const v = viewValue(input.dataset.num);
      if (document.activeElement !== input) input.value = String(v);
      $("o-" + input.dataset.num).textContent = fmt(input.dataset.fmt, v);
    }
    for (const seg of document.querySelectorAll("[data-seg]")) {
      const v = viewValue(seg.dataset.seg);
      for (const b of seg.children) b.setAttribute("aria-pressed", String(b.dataset.value === v));
    }
    for (const row of document.querySelectorAll("[data-color]")) {
      const v = viewValue(row.dataset.color);
      let preset = false;
      for (const b of row.querySelectorAll(".swatch")) {
        const on = b.dataset.value === v;
        preset ||= on;
        b.setAttribute("aria-pressed", String(on));
      }
      row.classList.toggle("is-custom", !preset);
      const picker = row.querySelector('input[type="color"]');
      if (document.activeElement !== picker) picker.value = v;
    }
    let matched = false;
    for (const btn of $("themes").children) {
      const theme = THEMES[Number(btn.dataset.index)];
      const on = STYLE_KEYS.every((k) => viewValue(k) === theme.values[k]);
      matched ||= on;
      btn.setAttribute("aria-pressed", String(on));
    }
    $("theme-custom").hidden = matched;
    renderPreview();
  }

  // Sürükleme sırasında önizleme anında, depo ise en çok ~100 ms'de bir güncellenir.
  let pendingView = null;
  let viewTimer = 0;
  function setView(patch, immediate) {
    settings = { ...settings, ...patch };
    pendingView = { ...(pendingView ?? {}), ...patch };
    renderAppearance();
    if (immediate) {
      clearTimeout(viewTimer);
      viewTimer = 0;
      flushView();
    } else if (!viewTimer) {
      viewTimer = setTimeout(() => {
        viewTimer = 0;
        flushView();
      }, 100);
    }
  }
  function flushView() {
    if (!pendingView) return;
    const patch = pendingView;
    pendingView = null;
    patchSettings(patch);
  }

  function bindAppearance() {
    for (const input of document.querySelectorAll("input[data-num]")) {
      const [min, max] = NUMS[input.dataset.num];
      const read = () => Math.min(max, Math.max(min, Number(input.value)));
      input.addEventListener("input", () => setView({ [input.dataset.num]: read() }, false));
      input.addEventListener("change", () => setView({ [input.dataset.num]: read() }, true));
    }
    for (const seg of document.querySelectorAll("[data-seg]")) {
      for (const b of seg.children) {
        b.addEventListener("click", () => setView({ [seg.dataset.seg]: b.dataset.value }, true));
      }
    }
    for (const row of document.querySelectorAll("[data-color]")) {
      const key = row.dataset.color;
      const box = row.querySelector(".swatches");
      const label = row.querySelector(".row-title").textContent;
      for (const hex of COLORS[key]) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "swatch";
        b.dataset.value = hex;
        b.style.background = hex;
        b.title = hex;
        b.setAttribute("aria-label", `${label} rengi ${hex}`);
        b.addEventListener("click", () => setView({ [key]: hex }, true));
        box.append(b);
      }
      const picker = document.createElement("input");
      picker.type = "color";
      picker.setAttribute("aria-label", `${label} için özel renk`);
      picker.addEventListener("input", () => setView({ [key]: picker.value.toLowerCase() }, false));
      picker.addEventListener("change", () => setView({ [key]: picker.value.toLowerCase() }, true));
      row.append(picker);
    }
    THEMES.forEach((theme, index) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "theme";
      btn.dataset.index = String(index);
      const swatch = document.createElement("span");
      swatch.className = "theme-swatch";
      const text = document.createElement("span");
      const v = theme.values;
      text.style.background = `rgba(0, 0, 0, ${v.bgOpacity})`;
      text.style.font = `${v.fontWeight} ${Math.round(11 * v.fontScale)}px/1.15 ${FONTS[v.fontFamily]}`;
      text.style.color = v.originalColor;
      text.style.textShadow = v.textShadow ? "0 0 2px #000, 0 1px 2px #000" : "none";
      text.append("Aa");
      const second = document.createElement("i");
      second.style.color = v.translationColor;
      second.style.fontSize = v.translationScale + "em";
      second.textContent = "aa";
      text.append(second);
      swatch.append(text);
      const name = document.createElement("span");
      name.className = "theme-name";
      name.textContent = theme.name;
      btn.append(swatch, name);
      btn.addEventListener("click", () => setView({ ...theme.values }, true));
      $("themes").append(btn);
    });
    $("reset-view").addEventListener("click", () => {
      const patch = {};
      for (const k of VIEW_KEYS) patch[k] = DEFAULT_SETTINGS[k];
      setView(patch, true);
    });
  }

  function renderSettings() {
    for (const el of toggles) el.checked = Boolean(settings[el.dataset.key]);
    body.classList.toggle("is-off", !settings.enabled);
    statusLine.textContent = settings.enabled
      ? "Netflix ve altyazılı video oynatan diğer sitelerde çalışır."
      : "Kapalı. Hiçbir sitede altyazıya dokunmaz.";

    selectLang(langSel, settings.targetLang);
    selectLang(learnSel, settings.learnLang);
    engineSel.value = settings.translationEngine === "device" ? "device" : "google";

    renderAppearance();

    renderSite();
    renderAi();
    checkTranslator();
  }

  /* ---------- cihaz içi AI ---------- */

  // Durumlar: checking | unsupported | unavailable | downloadable | downloading | available | error
  const lm = { state: "checking", busy: false, options: undefined, langNote: false };
  const tr = { state: "checking", busy: false, pair: "" };
  const KNOWN_STATES = ["unavailable", "downloadable", "downloading", "available"];

  // Translator BCP 47 kodu bekler; depodaki "zh-CN" Google'a özgü yazım.
  const deviceLang = (code) => (code === "zh-CN" ? "zh" : String(code));

  function lmOptions(lang = deviceLang(settings.learnLang)) {
    return {
      expectedInputs: [{ type: "text", languages: [lang] }],
      expectedOutputs: [{ type: "text", languages: [lang] }]
    };
  }

  async function checkLanguageModel() {
    if (lm.busy) return;
    if (!("LanguageModel" in self)) {
      lm.state = "unsupported";
      return renderAi();
    }
    lm.langNote = false;
    let state = "unavailable";
    try {
      lm.options = lmOptions();
      state = await self.LanguageModel.availability(lm.options);
    } catch {
      state = "unavailable";
    }
    if (state === "unavailable" && deviceLang(settings.learnLang) !== "en") {
      // Dil desteklenmiyor olabilir; modelin kendisi kullanılabilir mi diye İngilizceyle sor.
      try {
        const fallback = lmOptions("en");
        const plain = await self.LanguageModel.availability(fallback);
        if (plain !== "unavailable") {
          state = plain;
          lm.options = fallback;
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
    const pair = settings.learnLang + ">" + settings.targetLang;
    if (tr.busy || (tr.pair === pair && tr.state !== "checking")) return renderAi();
    tr.pair = pair;
    if (!("Translator" in self)) {
      tr.state = "unsupported";
      return renderAi();
    }
    const src = deviceLang(settings.learnLang);
    const dst = deviceLang(settings.targetLang);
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

  function describe(item) {
    switch (item.state) {
      case "checking": return ["Denetleniyor", "off"];
      case "available": return ["Hazır", "available"];
      case "downloadable": return ["Kurulmadı", "todo"];
      case "downloading": return ["İndiriliyor", "todo"];
      case "same": return ["Gerekmiyor", "off"];
      default: return ["Desteklenmiyor", "off"];
    }
  }

  function fmtMs(ms) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n < 0) return "";
    return n < 1000 ? `${Math.round(n)} ms` : `${(n / 1000).toFixed(1).replace(".", ",")} sn`;
  }

  let bench = null;
  function renderBench() {
    const parts = [];
    if (bench && typeof bench === "object") {
      if (fmtMs(bench.translatorMs)) parts.push("çeviri " + fmtMs(bench.translatorMs));
      if (fmtMs(bench.promptWarmMs)) parts.push("AI " + fmtMs(bench.promptWarmMs));
    }
    const el = $("bench");
    el.textContent = parts.length ? parts.join(", ") : "Henüz ölçülmedi";
    el.dataset.state = parts.length ? "done" : "off";
  }

  function renderAi() {
    for (const [item, id] of [[lm, "lm-status"], [tr, "tr-status"]]) {
      const [text, state] = describe(item);
      $(id).textContent = text;
      $(id).dataset.state = state;
    }
    $("tr-pair").textContent = `${langName(settings.learnLang)} → ${langName(settings.targetLang)}`;
    renderBench();

    const ready = lm.state === "available";
    const installed = ready || tr.state === "available";
    $("open-setup").textContent = installed ? "Kurulumu aç ya da yeniden test et" : "AI'yi kur ve optimize et";

    const aiSwitch = $("aiEnabled");
    // Kapatmak her zaman mümkün; açmak yalnızca model hazırken.
    aiSwitch.disabled = !ready && !settings.aiEnabled;
    $("ai-row").classList.toggle("is-disabled", aiSwitch.disabled);
    $("ai-row-sub").textContent = ready
      ? (lm.langNote ? `Model hazır, ancak ${langName(settings.learnLang)} dilinde çalışmayabilir.` : "Yalnızca eklenti açıkken ve kart açıldığında çalışır.")
      : (settings.aiEnabled ? "Açık, ama model hazır değil; kartta AI bölümü boş kalır." : "Model hazır olduğunda açılabilir.");
    $("engine-note").hidden = !(settings.translationEngine === "device" && tr.state !== "available");
  }

  function renderCache(cache) {
    const n = cache && typeof cache === "object" ? Object.keys(cache).length : 0;
    $("cache-count").textContent = String(n);
    $("clear-cache").disabled = n === 0;
  }

  function selectTab(tab, focus) {
    for (const t of document.querySelectorAll('[role="tab"]')) {
      const on = t === tab;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      $(t.getAttribute("aria-controls")).hidden = !on;
    }
    if (focus) tab.focus();
  }

  function renderSite() {
    if (!siteHost) {
      siteOff.checked = false;
      siteOff.disabled = true;
      siteRow.classList.add("is-disabled");
      return;
    }
    siteOff.disabled = false;
    siteRow.classList.remove("is-disabled");
    siteOff.checked = settings.disabledSites.includes(siteHost);
    siteHostEl.textContent = siteHost;
  }

  function renderWords(raw) {
    const words = Array.isArray(raw) ? raw.filter((w) => w && typeof w.word === "string") : [];
    const unknown = words.filter((w) => !w.learned);
    $("n-unknown").textContent = String(unknown.length);
    $("n-known").textContent = String(words.length - unknown.length);
    // Bilinen kelimelerin çevirisi boş olabilir; son eklenenler bilmediklerimden seçilir.
    const recent = unknown
      .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0))
      .slice(0, 3);
    const list = $("recent");
    list.replaceChildren();
    for (const w of recent) {
      const li = document.createElement("li");
      const word = document.createElement("span");
      word.className = "w";
      word.textContent = w.word;
      const tr = document.createElement("span");
      tr.className = "t";
      tr.textContent = typeof w.translation === "string" ? w.translation : "";
      li.append(word, tr);
      list.append(li);
    }
    $("recent-empty").hidden = unknown.length > 0;
  }

  async function readSiteHost() {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const u = new URL(tab?.url ?? "");
      if (u.protocol === "http:" || u.protocol === "https:") return u.hostname;
    } catch {
      // chrome://, yeni sekme vb.: adres okunamaz
    }
    return "";
  }

  function bind() {
    for (const [code, name] of LANGS) {
      langSel.append(new Option(name, code));
      learnSel.append(new Option(name, code));
    }

    const tabs = [...document.querySelectorAll('[role="tab"]')];
    for (const tab of tabs) {
      tab.addEventListener("click", () => selectTab(tab, false));
      tab.addEventListener("keydown", (e) => {
        const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
        if (!dir) return;
        e.preventDefault();
        selectTab(tabs[(tabs.indexOf(tab) + dir + tabs.length) % tabs.length], true);
      });
    }

    learnSel.addEventListener("change", () => {
      patchSettings({ learnLang: learnSel.value }).then(() => {
        renderSettings();
        checkLanguageModel();
      });
    });
    engineSel.addEventListener("change", () => {
      patchSettings({ translationEngine: engineSel.value }).then(renderSettings);
    });

    // Uzun indirme popup'ta yapılmaz (popup kapanır); kurulum kendi sekmesinde yürür.
    $("open-setup").addEventListener("click", () => {
      chrome.tabs.create({ url: chrome.runtime.getURL("src/setup/setup.html") });
    });

    $("clear-cache").addEventListener("click", async () => {
      const btn = $("clear-cache");
      btn.disabled = true;
      let ok = false;
      try {
        ok = (await chrome.runtime.sendMessage({ type: "clearCache" }))?.ok === true;
      } catch {
        ok = false;
      }
      btn.textContent = ok ? "Temizlendi" : "Temizlenemedi";
      setTimeout(() => { btn.textContent = "Önbelleği temizle"; }, 2000);
      const got = await chrome.storage.local.get("lookupCache");
      renderCache(got.lookupCache);
    });

    for (const el of toggles) {
      el.addEventListener("change", () => {
        patchSettings({ [el.dataset.key]: el.checked }).then(renderSettings);
      });
    }

    langSel.addEventListener("change", () => patchSettings({ targetLang: langSel.value }).then(renderSettings));

    bindAppearance();

    siteOff.addEventListener("change", () => {
      if (!siteHost) return;
      const off = siteOff.checked;
      patchSettings((cur) => {
        const set = new Set(cur.disabledSites.filter((h) => typeof h === "string"));
        if (off) set.add(siteHost); else set.delete(siteHost);
        return { disabledSites: [...set] };
      });
    });

    $("open-vocab").addEventListener("click", () => {
      chrome.runtime.openOptionsPage();
    });

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.settings) {
        // Henüz yazılmamış sürükleme değeri, depodan gelen eski değerin altında kalmasın.
        settings = { ...mergeSettings(changes.settings.newValue), ...(pendingView ?? {}) };
        renderSettings();
      }
      if (changes.words) renderWords(changes.words.newValue);
      if (changes.lookupCache) renderCache(changes.lookupCache.newValue);
      if (changes.aiBench) {
        bench = changes.aiBench.newValue;
        renderBench();
      }
    });
  }

  async function init() {
    bind();
    const [got, host] = await Promise.all([
      chrome.storage.local.get(["settings", "words", "lookupCache", "aiBench"]),
      readSiteHost()
    ]);
    settings = mergeSettings(got.settings);
    bench = got.aiBench ?? null;
    siteHost = host;
    if (!host) siteHostEl.textContent = "Bu sayfada kullanılamaz.";
    renderSettings();
    renderWords(got.words);
    renderCache(got.lookupCache);
    checkLanguageModel();
  }

  init().catch((err) => console.warn("[Altyazı Koçu]", err));
})();
