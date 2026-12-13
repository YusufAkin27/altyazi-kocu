// Eklenti sayfalarının ortak çekirdeği: varsayılan ayarlar, ayar deposu ve küçük yardımcılar.
// Tek genel ad: AK. (İçerik betiği ve service worker kendi kopyalarını tutar.)
(() => {
  "use strict";

  const AK = (globalThis.AK ??= {});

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
    disabledSites: [],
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
    fontWeight: 500,
    textShadow: true,
    originalColor: "#ffffff",
    translationColor: "#f2d9a0",
    colorUnknown: "#f2b84b",
    colorNew: "#8ecbff",
    uiTheme: "system",
    clickToSave: true,
    speakOnClick: true,
    speechRate: 0.9,
    studyRoundSize: 10,
    studyDailyGoal: 20,
    studySpeedTimed: true,
    // 0.19: altyazı görünümü inceltme ve taşıma
    bgStyle: "box",
    boxRadius: 8,
    maxWidth: 80,
    lineGap: 0.25,
    subPos: null,
    settingsVersion: 2
  };

  const LANGS = [
    ["tr", "Türkçe"], ["en", "İngilizce"], ["de", "Almanca"], ["fr", "Fransızca"],
    ["es", "İspanyolca"], ["it", "İtalyanca"], ["pt", "Portekizce"], ["ru", "Rusça"],
    ["ar", "Arapça"], ["ja", "Japonca"], ["ko", "Korece"], ["zh-CN", "Çince (Basitleştirilmiş)"],
    ["nl", "Felemenkçe"], ["pl", "Lehçe"], ["az", "Azerbaycanca"]
  ];

  const str = (v) => (typeof v === "string" ? v : "");

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function mergeSettings(stored) {
    const s = { ...DEFAULT_SETTINGS, ...(stored && typeof stored === "object" ? stored : {}) };
    if (!Array.isArray(s.disabledSites)) s.disabledSites = [];
    return s;
  }

  let settings = { ...DEFAULT_SETTINGS };
  // Henüz depoya yazılmamış sürükleme değerleri; depodan gelen eski değer bunları ezmemeli.
  let pending = null;
  let pendingTimer = 0;
  const subscribers = new Set();

  function emit() {
    for (const fn of subscribers) {
      try {
        fn(settings);
      } catch (err) {
        console.warn("[Altyazı Koçu]", err);
      }
    }
  }

  // Yazmalar sıraya alınır: art arda iki tıklama birbirinin değişikliğini ezmesin.
  let writeChain = Promise.resolve();
  function patchSettings(makePatch) {
    writeChain = writeChain.then(async () => {
      const got = await chrome.storage.local.get("settings");
      const current = mergeSettings(got.settings);
      const patch = typeof makePatch === "function" ? makePatch(current) : makePatch;
      const next = { ...current, ...patch };
      settings = { ...next, ...(pending ?? {}) };
      await chrome.storage.local.set({ settings: next });
      emit();
    }).catch((err) => {
      console.warn("[Altyazı Koçu]", err);
    });
    return writeChain;
  }

  function flushPending() {
    clearTimeout(pendingTimer);
    pendingTimer = 0;
    if (!pending) return;
    const patch = pending;
    pending = null;
    patchSettings(patch);
  }

  // Kaydırıcı sürüklenirken arayüz anında, depo ise en çok ~100 ms'de bir güncellenir (0.11).
  function patchSettingsLive(patch, immediate) {
    settings = { ...settings, ...patch };
    pending = { ...(pending ?? {}), ...patch };
    emit();
    if (immediate) flushPending();
    else if (!pendingTimer) pendingTimer = setTimeout(flushPending, 100);
  }

  let loading = null;
  function loadSettings() {
    loading ??= (async () => {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "local" || !changes.settings) return;
        settings = { ...mergeSettings(changes.settings.newValue), ...(pending ?? {}) };
        emit();
      });
      try {
        const got = await chrome.storage.local.get("settings");
        settings = mergeSettings(got.settings);
      } catch {
        // depo okunamadıysa varsayılanlarla devam
      }
      emit();
      return settings;
    })();
    return loading;
  }

  async function send(msg) {
    let res;
    try {
      res = await chrome.runtime.sendMessage(msg);
    } catch {
      throw new Error("Eklentiye ulaşılamadı. Sayfayı yenileyip yeniden dene.");
    }
    if (!res || res.ok !== true) throw new Error(str(res?.error) || "İşlem tamamlanamadı.");
    return res;
  }

  function fmtMs(ms) {
    const n = Number(ms);
    if (ms == null || !Number.isFinite(n) || n < 0) return "";
    return n < 1000 ? `${Math.round(n)} ms` : `${(n / 1000).toFixed(1).replace(".", ",")} sn`;
  }

  Object.assign(AK, {
    DEFAULT_SETTINGS,
    LANGS,
    langName: (code) => LANGS.find(([c]) => c === code)?.[1] ?? String(code),
    // Translator/Prompt API BCP 47 kodu bekler; depodaki "zh-CN" Google'a özgü yazım.
    deviceLang: (code) => (code === "zh-CN" ? "zh" : String(code)),
    pageUrl: (name) => chrome.runtime.getURL(`src/${name}/${name}.html`),
    str,
    el,
    fmtMs,
    send,
    mergeSettings,
    loadSettings,
    patchSettings,
    patchSettingsLive,
    onSettings: (fn) => {
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    }
  });
  Object.defineProperty(AK, "settings", { get: () => settings, enumerable: true });
})();
