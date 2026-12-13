(() => {
  "use strict";

  const LOG = "[Altyazı Koçu]";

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
    fontWeight: 600,
    textShadow: true,
    originalColor: "#ffffff",
    translationColor: "#f2d9a0",
    colorUnknown: "#f2b84b",
    colorNew: "#8ecbff",
    uiTheme: "system",
    clickToSave: true,
    speakOnClick: true,
    speechRate: 0.9
  };

  const LIMITS = {
    text: 2000,
    word: 100,
    translation: 500,
    alternative: 100,
    alternatives: 8,
    definition: 300,
    definitions: 3,
    lookupExample: 200,
    lookupExamples: 3,
    entryExample: 300,
    entryExamples: 3,
    aiMeaning: 400,
    aiExample: 300,
    aiExamples: 2,
    aiSentence: 400,
    sentence: 2000,
    note: 2000,
    title: 300,
    url: 2000,
    lang: 20,
    importEntries: 20000
  };

  const CACHE_MAX = 2000;
  const MAX_CONCURRENT = 3;
  const MAX_RETRIES = 2;
  const RETRY_BASE_MS = 500;
  const REQUEST_TIMEOUT_MS = 10000;
  const ENDPOINT = "https://translate.googleapis.com/translate_a/single";

  const PERSIST_LIMITS = { lookupCache: 4000, aiCache: 2000 };
  const PERSIST_DEBOUNCE_MS = 2000;

  const OFFSCREEN_PATH = "src/offscreen/offscreen.html";
  const DEVICE_TRANSLATE_TIMEOUT_MS = 1500;
  const DEVICE_BACKOFF_MS = 60000;
  const AI_RESPONSE_TIMEOUT_MS = 8000;
  const AI_GENERATION_LIMIT_MS = 20000;
  const AI_NEGATIVE_TTL_MS = 60000;
  const SESSION_KEY = "trCache";
  const SESSION_MAX = 1500;
  const SESSION_CHAR_BUDGET = 600000;
  const SESSION_DEBOUNCE_MS = 2000;
  const AI_WARM_TIMEOUT_MS = 20000;

  const LANG_RE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
  const EDGE_PUNCT_RE = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;

  // ---------------------------------------------------------------- yardımcılar

  const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function fail(message, code) {
    const err = new Error(message);
    err.expected = true;
    if (code) err.code = code;
    return err;
  }

  function withTimeout(promise, ms, onTimeout) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(onTimeout()), Math.max(0, ms));
      promise.then(
        (v) => { clearTimeout(timer); resolve(v); },
        (e) => { clearTimeout(timer); reject(e); }
      );
    });
  }

  function normalizeWord(word) {
    return String(word).toLowerCase().normalize("NFC").replace(EDGE_PUNCT_RE, "");
  }

  function str(value, max) {
    return typeof value === "string" ? value.trim().slice(0, max) : "";
  }

  function langCode(value, fallback) {
    return typeof value === "string" && value.length <= LIMITS.lang && LANG_RE.test(value) ? value : fallback;
  }

  const baseLang = (code) => String(code).toLowerCase().split("-")[0];

  function httpUrl(value) {
    if (typeof value !== "string" || !value || value.length > LIMITS.url) return "";
    try {
      const u = new URL(value);
      return u.protocol === "https:" || u.protocol === "http:" ? u.href : "";
    } catch {
      return "";
    }
  }

  function stringList(value, maxItems, maxLen) {
    if (!Array.isArray(value)) return [];
    const out = [];
    const seen = new Set();
    for (const item of value) {
      const s = str(item, maxLen);
      const key = s.toLocaleLowerCase();
      if (!s || seen.has(key)) continue;
      seen.add(key);
      out.push(s);
      if (out.length >= maxItems) break;
    }
    return out;
  }

  function exampleList(value, maxItems, maxLen) {
    if (!Array.isArray(value)) return [];
    const out = [];
    for (const item of value) {
      if (!isPlainObject(item)) continue;
      const text = str(item.text, maxLen);
      if (!text) continue;
      out.push({ text, translation: str(item.translation, maxLen) });
      if (out.length >= maxItems) break;
    }
    return out;
  }

  // ---------------------------------------------------------------- ayarlar

  let settingsPromise = null;

  function getSettings() {
    settingsPromise ??= chrome.storage.local.get("settings").then(
      ({ settings }) => ({ ...DEFAULT_SETTINGS, ...(isPlainObject(settings) ? settings : {}) }),
      () => ({ ...DEFAULT_SETTINGS })
    );
    return settingsPromise;
  }

  const offscreenWanted = (s) => s.enabled === true && (s.aiEnabled === true || s.translationEngine === "device");

  // ---------------------------------------------------------------- Google çeviri ucu

  const cache = new Map();
  const inflight = new Map();
  const waiting = [];
  let active = 0;

  function cacheGet(key) {
    if (!cache.has(key)) return undefined;
    const value = cache.get(key);
    cache.delete(key);
    cache.set(key, value);
    return value;
  }

  function cacheSet(key, value) {
    cache.delete(key);
    cache.set(key, value);
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    if (key.startsWith("t|")) sessionTimer ??= setTimeout(flushSession, SESSION_DEBOUNCE_MS);
  }

  // Cümle çevirileri storage.session'a yansıtılır: worker uyuyup uyanınca aynı cümleler
  // yeniden çevrilmesin. Tarayıcı kapanınca kendiliğinden silinir.
  let sessionLoaded = null;
  let sessionTimer = null;

  function loadSession() {
    sessionLoaded ??= (async () => {
      try {
        const rows = (await chrome.storage.session?.get(SESSION_KEY))?.[SESSION_KEY];
        if (!Array.isArray(rows)) return;
        const newer = [...cache.entries()];
        cache.clear();
        for (const row of rows) {
          if (!Array.isArray(row) || typeof row[0] !== "string" || typeof row[1] !== "string" || !row[1]) continue;
          cache.set(row[0], {
            translation: row[1],
            detectedLang: typeof row[2] === "string" ? row[2] : "",
            alternatives: [],
            definitions: [],
            examples: [],
            engine: row[3] === "device" ? "device" : "google"
          });
        }
        for (const [key, value] of newer) {
          cache.delete(key);
          cache.set(key, value);
        }
        while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
      } catch { /* yansı yoksa yalnızca bellek kullanılır */ }
    })();
    return sessionLoaded;
  }

  async function flushSession() {
    sessionTimer = null;
    if (!chrome.storage.session) return;
    await loadSession();
    const rows = [];
    for (const [key, v] of cache) if (key.startsWith("t|")) rows.push([key, v.translation, v.detectedLang, v.engine]);
    let chars = 0;
    let start = rows.length;
    while (start > 0 && rows.length - start < SESSION_MAX) {
      const row = rows[start - 1];
      chars += row[0].length + row[1].length + 16;
      if (chars > SESSION_CHAR_BUDGET) break;
      start--;
    }
    try {
      await chrome.storage.session.set({ [SESSION_KEY]: rows.slice(start) });
    } catch (err) {
      console.warn(LOG, "oturum önbelleği yazılamadı", err);
    }
  }

  function withSlot(task) {
    return new Promise((resolve, reject) => {
      const run = () => {
        active++;
        task().then(resolve, reject).finally(() => {
          active--;
          const next = waiting.shift();
          if (next) next();
        });
      };
      if (active < MAX_CONCURRENT) run();
      else waiting.push(run);
    });
  }

  async function fetchJson(url) {
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await fetch(url, {
          method: "GET",
          credentials: "omit",
          cache: "no-store",
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });
      } catch {
        throw fail("Çeviri servisine ulaşılamadı");
      }
      if (res.ok) {
        try {
          return await res.json();
        } catch {
          throw fail("Çeviri servisi beklenmeyen bir yanıt döndürdü");
        }
      }
      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable || attempt >= MAX_RETRIES) {
        throw fail(`Çeviri servisi hata döndürdü (${res.status})`);
      }
      await sleep(RETRY_BASE_MS * 2 ** attempt + Math.floor(Math.random() * 200));
    }
  }

  function stripMarkup(html) {
    return html
      .replace(/<[^>]*>/g, "")
      .replace(/&(#39|quot|amp|lt|gt);/g, (_, e) => ({ "#39": "'", quot: '"', amp: "&", lt: "<", gt: ">" })[e])
      .replace(/\s+/g, " ")
      .trim();
  }

  // data[12]: [[sözcük türü, [[tanım, kimlik, örnek?], ...], kelime, n], ...]
  function parseDefinitions(raw) {
    const groups = [];
    for (const group of Array.isArray(raw) ? raw : []) {
      if (!Array.isArray(group) || !Array.isArray(group[1])) continue;
      const defs = group[1]
        .map((d) => (Array.isArray(d) ? str(d[0], LIMITS.definition) : ""))
        .filter(Boolean);
      if (defs.length) groups.push(defs);
    }
    // Önce her sözcük türünün ilk tanımı, yer kalırsa sıradakiler.
    const ordered = [];
    for (let depth = 0; groups.some((g) => depth < g.length); depth++) {
      for (const g of groups) if (depth < g.length) ordered.push(g[depth]);
    }
    return stringList(ordered, LIMITS.definitions, LIMITS.definition);
  }

  // data[13]: [[["metin <b>kelime</b> metin", ...], ...]]
  function parseExamples(raw) {
    const rows = Array.isArray(raw) && Array.isArray(raw[0]) ? raw[0] : [];
    const texts = [];
    for (const row of rows) {
      if (!Array.isArray(row) || typeof row[0] !== "string") continue;
      const text = stripMarkup(row[0]);
      if (text && text.length <= LIMITS.lookupExample) texts.push(text);
    }
    return stringList(texts, LIMITS.lookupExamples, LIMITS.lookupExample);
  }

  function parseTranslation(data, withDictionary) {
    if (!Array.isArray(data)) throw fail("Çeviri servisi beklenmeyen bir yanıt döndürdü");
    const parts = data[0];
    if (parts != null && !Array.isArray(parts)) throw fail("Çeviri servisi beklenmeyen bir yanıt döndürdü");

    let translation = "";
    for (const part of parts ?? []) {
      if (Array.isArray(part) && typeof part[0] === "string") translation += part[0];
    }
    translation = translation.trim();
    if (!translation) throw fail("Çeviri bulunamadı");

    const detectedLang = typeof data[2] === "string" ? data[2].slice(0, LIMITS.lang) : "";
    const result = { translation, detectedLang, alternatives: [], definitions: [], examples: [] };
    if (!withDictionary) return result;

    // Sözlük alanları en iyi çabayla okunur; buradaki bir biçim sürprizi lookup'ı düşürmemeli.
    try {
      const terms = [];
      for (const group of Array.isArray(data[1]) ? data[1] : []) {
        if (Array.isArray(group) && Array.isArray(group[1])) terms.push(...group[1]);
      }
      const lower = translation.toLocaleLowerCase();
      result.alternatives = stringList(
        terms.filter((t) => typeof t === "string" && t.trim().toLocaleLowerCase() !== lower),
        LIMITS.alternatives,
        LIMITS.alternative
      );
    } catch { /* boş kalır */ }
    try { result.definitions = parseDefinitions(data[12]); } catch { /* boş kalır */ }
    try { result.examples = parseExamples(data[13]); } catch { /* boş kalır */ }
    return result;
  }

  // Sağlayıcıya özgü her şey bu fonksiyonun arkasında; başka bir servise geçmek için
  // yalnızca burası (ve fetchJson/parseTranslation) değişir.
  function translateText({ text, to, from = "auto", dictionary = false }) {
    const key = `${dictionary ? "bd" : "t"}|${from}|${to}|${text}`;
    const cached = cacheGet(key);
    if (cached) return Promise.resolve(cached);

    const pending = inflight.get(key);
    if (pending) return pending;

    const url =
      `${ENDPOINT}?client=gtx&sl=${encodeURIComponent(from)}&tl=${encodeURIComponent(to)}` +
      `&dt=t${dictionary ? "&dt=bd&dt=md&dt=ex" : ""}&q=${encodeURIComponent(text)}`;

    const promise = withSlot(async () => {
      const result = { ...parseTranslation(await fetchJson(url), dictionary), engine: "google" };
      cacheSet(key, result);
      return result;
    }).finally(() => inflight.delete(key));

    inflight.set(key, promise);
    return promise;
  }

  function readLangs(msg) {
    const to = langCode(msg.to, null);
    if (!to) throw fail('Geçersiz istek: "to" dil kodu hatalı');
    let from = "auto";
    if (msg.from != null && msg.from !== "" && msg.from !== "auto") {
      from = langCode(msg.from, null);
      if (!from) throw fail('Geçersiz istek: "from" dil kodu hatalı');
    }
    return { to, from };
  }

  function readText(msg, field, max) {
    const raw = msg[field];
    if (typeof raw !== "string") throw fail(`Geçersiz istek: "${field}" metin olmalı`);
    const text = raw.trim();
    if (!text) throw fail(`Geçersiz istek: "${field}" boş`);
    if (text.length > max) throw fail(`Geçersiz istek: "${field}" en fazla ${max} karakter olabilir`);
    return text;
  }

  // ---------------------------------------------------------------- offscreen belge

  let offscreenCreating = null;

  async function hasOffscreen() {
    if (!chrome.runtime.getContexts) return false;
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
      documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)]
    });
    return contexts.length > 0;
  }

  async function ensureOffscreen() {
    if (!chrome.offscreen?.createDocument) throw fail("Bu Chrome sürümü offscreen belgeyi desteklemiyor", "ai-unavailable");
    if (await hasOffscreen()) return;
    offscreenCreating ??= chrome.offscreen
      .createDocument({
        url: OFFSCREEN_PATH,
        // Listede yerleşik AI için özel bir gerekçe yok; bu API'ler service worker'da
        // bulunmadığından bir belge bağlamı gerekiyor.
        reasons: ["DOM_PARSER"],
        justification:
          "Chrome'un cihaz içi AI API'leri (LanguageModel, Translator) service worker'da kullanılamadığı için bir belge bağlamı gerekir."
      })
      .catch((err) => {
        // getContexts olmayan eski sürümlerde belge zaten açıksa oluşturma reddedilir.
        if (!/single offscreen/i.test(String(err?.message))) throw err;
      })
      .finally(() => { offscreenCreating = null; });
    await offscreenCreating;
  }

  async function closeOffscreen() {
    try {
      if (chrome.offscreen?.closeDocument && (await hasOffscreen())) await chrome.offscreen.closeDocument();
    } catch { /* zaten kapalı */ }
  }

  async function callOffscreen(payload, timeoutMs, timeoutCode) {
    const request = (async () => {
      await ensureOffscreen();
      const res = await chrome.runtime.sendMessage({ ...payload, target: "offscreen" });
      if (!isPlainObject(res)) throw fail("Offscreen belge yanıt vermedi", "ai-error");
      return res;
    })();
    request.catch(() => {});
    return withTimeout(request, timeoutMs, () => fail("Zaman aşımı", timeoutCode));
  }

  // ---------------------------------------------------------------- cihaz içi çeviri + yönlendirme

  const deviceBackoff = new Map();
  const deviceSlow = new Map();
  const DEVICE_SLOW_LIMIT = 3;

  async function deviceTranslate({ text, to, from }, timeoutMs) {
    const pair = `${from}|${to}`;
    if ((deviceBackoff.get(pair) ?? 0) > Date.now()) throw fail("Cihaz içi çeviri hazır değil");
    let res;
    try {
      res = await callOffscreen({ type: "translate", text, from, to }, timeoutMs, "device-timeout");
    } catch (err) {
      // Tek bir yavaş yanıt (ilk açılış) olağan; üst üste gelirse her cümleyi 1,5 sn bekletmeyelim.
      const slow = err?.code === "device-timeout" ? (deviceSlow.get(pair) ?? 0) + 1 : DEVICE_SLOW_LIMIT;
      deviceSlow.set(pair, slow);
      if (slow >= DEVICE_SLOW_LIMIT) {
        deviceSlow.delete(pair);
        deviceBackoff.set(pair, Date.now() + DEVICE_BACKOFF_MS);
      }
      throw err;
    }
    deviceSlow.delete(pair);
    const translation = res.ok === true ? str(res.translation, LIMITS.text * 3) : "";
    if (!translation) {
      // Dil paketi yoksa her cümlede yeniden sormanın anlamı yok.
      deviceBackoff.set(pair, Date.now() + DEVICE_BACKOFF_MS);
      throw fail("Cihaz içi çeviri yapılamadı");
    }
    return { translation, detectedLang: from, alternatives: [], definitions: [], examples: [], engine: "device" };
  }

  async function routedTranslate(args, timeoutMs = DEVICE_TRANSLATE_TIMEOUT_MS) {
    const settings = await getSettings();
    const useDevice =
      settings.enabled === true &&
      settings.translationEngine === "device" &&
      args.from !== "auto" &&
      baseLang(args.from) !== baseLang(args.to);
    await loadSession();
    if (!useDevice) return translateText(args);

    const key = `t|${args.from}|${args.to}|${args.text}`;
    const cached = cacheGet(key);
    if (cached) return cached;
    try {
      const result = await deviceTranslate(args, timeoutMs);
      cacheSet(key, result);
      return result;
    } catch {
      return translateText(args);
    }
  }

  // ---------------------------------------------------------------- kalıcı önbellekler

  const persist = {
    loaded: null,
    data: { lookupCache: {}, aiCache: {} },
    dirty: new Set(),
    timer: null,
    chain: Promise.resolve()
  };

  function loadPersist() {
    persist.loaded ??= chrome.storage.local.get(Object.keys(PERSIST_LIMITS)).then(
      (stored) => {
        for (const name of Object.keys(PERSIST_LIMITS)) {
          if (isPlainObject(stored[name])) persist.data[name] = { ...stored[name], ...persist.data[name] };
        }
      },
      () => {}
    );
    return persist.loaded;
  }

  function prune(name) {
    const store = persist.data[name];
    const keys = Object.keys(store);
    const limit = PERSIST_LIMITS[name];
    if (keys.length <= limit) return;
    keys.sort((a, b) => (Number(store[a]?.t) || 0) - (Number(store[b]?.t) || 0));
    for (const key of keys.slice(0, keys.length - limit)) delete store[key];
  }

  function flushPersist() {
    clearTimeout(persist.timer);
    persist.timer = null;
    const names = [...persist.dirty];
    persist.dirty.clear();
    if (!names.length) return persist.chain;
    persist.chain = persist.chain.then(async () => {
      const patch = {};
      for (const name of names) {
        prune(name);
        patch[name] = persist.data[name];
      }
      try {
        await chrome.storage.local.set(patch);
      } catch (err) {
        console.warn(LOG, "önbellek yazılamadı", err);
      }
    });
    return persist.chain;
  }

  async function persistGet(name, key) {
    await loadPersist();
    const hit = persist.data[name][key];
    return isPlainObject(hit) && isPlainObject(hit.v) ? hit.v : undefined;
  }

  function persistSet(name, key, value) {
    persist.data[name][key] = { v: value, t: Date.now() };
    persist.dirty.add(name);
    // Her sorguda koca nesneyi yeniden yazmamak için yazımlar biriktirilir.
    persist.timer ??= setTimeout(flushPersist, PERSIST_DEBOUNCE_MS);
  }

  async function clearCache() {
    await loadPersist();
    clearTimeout(persist.timer);
    persist.timer = null;
    persist.dirty.clear();
    persist.data = { lookupCache: {}, aiCache: {} };
    await loadSession();
    clearTimeout(sessionTimer);
    sessionTimer = null;
    cache.clear();
    deviceBackoff.clear();
    aiNegative.clear();
    persist.chain = persist.chain.then(() => chrome.storage.local.set({ lookupCache: {}, aiCache: {} }));
    await persist.chain;
    try { await chrome.storage.session?.remove(SESSION_KEY); } catch { /* yansı yok */ }
    return {};
  }

  // ---------------------------------------------------------------- lookup

  const lookupInflight = new Map();

  function cleanLookup(v) {
    return {
      translation: str(v.translation, LIMITS.translation),
      alternatives: stringList(v.alternatives, LIMITS.alternatives, LIMITS.alternative),
      detectedLang: langCode(v.detectedLang, ""),
      definitions: stringList(v.definitions, LIMITS.definitions, LIMITS.definition),
      examples: stringList(v.examples, LIMITS.lookupExamples, LIMITS.lookupExample)
    };
  }

  async function lookup(msg) {
    const word = readText(msg, "word", LIMITS.word);
    const { to, from } = readLangs(msg);
    const id = normalizeWord(word);
    if (!id) return { ...cleanLookup(await translateText({ text: word, to, from, dictionary: true })), cached: false };

    const key = `${from}|${to}|${id}`;
    const stored = await persistGet("lookupCache", key);
    if (stored && stored.translation) return { ...cleanLookup(stored), cached: true };

    let pending = lookupInflight.get(key);
    if (!pending) {
      pending = translateText({ text: word, to, from, dictionary: true })
        .then((result) => {
          const value = cleanLookup(result);
          persistSet("lookupCache", key, value);
          return value;
        })
        .finally(() => lookupInflight.delete(key));
      lookupInflight.set(key, pending);
    }
    return { ...(await pending), cached: false };
  }

  // ---------------------------------------------------------------- AI kelime yardımcısı

  const aiInflight = new Map();
  // "model yok" / "dil desteklenmiyor" yanıtları kısa süre hatırlanır ki her tıklamada
  // offscreen ve model yeniden yoklanmasın. Anahtar: "*" (model) ya da dil kodu.
  const aiNegative = new Map();

  function cleanAi(v) {
    return {
      meaning: str(v.meaning, LIMITS.aiMeaning),
      examples: exampleList(v.examples, LIMITS.aiExamples, LIMITS.aiExample)
    };
  }

  function aiNegativeHit(from) {
    for (const scope of ["*", baseLang(from)]) {
      const hit = aiNegative.get(scope);
      if (!hit) continue;
      if (hit.until > Date.now()) return hit.code;
      aiNegative.delete(scope);
    }
    return null;
  }

  const aiMessage = (code) =>
    ({
      "ai-unavailable": "AI modeli hazır değil",
      "ai-unsupported-lang": "AI bu dili desteklemiyor",
      "ai-timeout": "AI zamanında yanıt vermedi"
    })[code] ?? "AI yanıt veremedi";

  // Üretim + çeviri işi. Yanıt sınırından (8 sn) bağımsız olarak sonuna kadar çalışır;
  // geç biten iş önbelleğe yazılır ve sonraki tıklama anında yanıtlanır.
  async function runAiWord({ word, sentence, from, to, key }) {
    let res;
    try {
      res = await callOffscreen(
        { type: "aiWord", word, sentence, lang: from, timeoutMs: AI_GENERATION_LIMIT_MS },
        AI_GENERATION_LIMIT_MS + 1000,
        "ai-timeout"
      );
    } catch (err) {
      const code = err?.code === "ai-timeout" || err?.code === "ai-unavailable" ? err.code : "ai-error";
      throw fail(aiMessage(code), code);
    }
    if (res.ok !== true) {
      const known = ["ai-unavailable", "ai-unsupported-lang", "ai-timeout", "ai-error"];
      const code = known.includes(res.code) ? res.code : "ai-error";
      if (code === "ai-unavailable") aiNegative.set("*", { code, until: Date.now() + AI_NEGATIVE_TTL_MS });
      if (code === "ai-unsupported-lang") aiNegative.set(baseLang(from), { code, until: Date.now() + AI_NEGATIVE_TTL_MS });
      throw fail(aiMessage(code), code);
    }

    const meaningSrc = str(res.meaning, LIMITS.aiMeaning);
    const examplesSrc = stringList(res.examples, LIMITS.aiExamples, LIMITS.aiExample);
    if (!meaningSrc) throw fail(aiMessage("ai-error"), "ai-error");

    // Hedef dile çeviriyi LLM yapmaz; mevcut çeviri hattı çok daha hızlı.
    let complete = true;
    const translateOne = async (text) => {
      if (baseLang(from) === baseLang(to)) return "";
      try {
        return (await routedTranslate({ text, to, from })).translation;
      } catch {
        complete = false;
        return "";
      }
    };
    const translated = await Promise.all([meaningSrc, ...examplesSrc].map(translateOne));

    const value = cleanAi({
      meaning: translated[0] || meaningSrc,
      examples: examplesSrc.map((text, i) => ({ text, translation: translated[i + 1] }))
    });
    // Çevirisi eksik kalan sonuç kalıcılaşmaz; sonraki denemede tamamlanabilsin.
    if (complete) persistSet("aiCache", key, value);
    return value;
  }

  async function aiWord(msg) {
    const settings = await getSettings();
    if (!(settings.enabled === true && settings.aiEnabled === true)) throw fail("AI kapalı", "ai-disabled");

    const word = readText(msg, "word", LIMITS.word);
    const { to } = readLangs(msg);
    let { from } = readLangs(msg);
    if (from === "auto") from = langCode(settings.learnLang, DEFAULT_SETTINGS.learnLang);
    const sentence = str(msg.sentence, LIMITS.sentence).replace(/\s+/g, " ").slice(0, LIMITS.aiSentence);
    const id = normalizeWord(word);
    if (!id) throw fail("Geçersiz kelime", "ai-error");

    const key = `${from}|${to}|${id}`;
    const stored = await persistGet("aiCache", key);
    if (stored && stored.meaning) return { ...cleanAi(stored), cached: true };

    let pending = aiInflight.get(key);
    if (!pending) {
      const negative = aiNegativeHit(from);
      if (negative) throw fail(aiMessage(negative), negative);
      pending = runAiWord({ word, sentence, from, to, key }).finally(() => aiInflight.delete(key));
      pending.catch(() => {});
      aiInflight.set(key, pending);
    }
    const value = await withTimeout(pending, AI_RESPONSE_TIMEOUT_MS, () => fail(aiMessage("ai-timeout"), "ai-timeout"));
    return { ...value, cached: false };
  }

  async function aiWarm() {
    try {
      const settings = await getSettings();
      if (settings.enabled === true && settings.aiEnabled === true) {
        const lang = langCode(settings.learnLang, DEFAULT_SETTINGS.learnLang);
        await callOffscreen({ type: "aiWarm", lang }, AI_WARM_TIMEOUT_MS, "ai-timeout");
      }
    } catch { /* ısıtma en iyi çabayla */ }
    return {};
  }

  // ---------------------------------------------------------------- kelime defteri

  let writeChain = Promise.resolve();

  // words üzerindeki her oku-değiştir-yaz adımı sırayla çalışır; aksi halde art arda gelen
  // iki mesaj aynı eski diziyi okuyup birbirinin yazdığını ezer.
  function mutateWords(mutator) {
    const run = writeChain.then(async () => {
      const stored = (await chrome.storage.local.get("words")).words;
      const words = Array.isArray(stored) ? stored.filter(isPlainObject) : [];
      const { next, result } = mutator(words);
      if (next) await chrome.storage.local.set({ words: next });
      return result;
    });
    writeChain = run.catch(() => {});
    return run;
  }

  // Aralıklı tekrar (0.16): kutu → bir sonraki tekrara kadar gün.
  const REVIEW_MAX_BOX = 5;
  const REVIEW_INTERVAL_DAYS = [0, 1, 2, 4, 8, 16];
  const DAY_MS = 24 * 60 * 60 * 1000;

  function reviewFields(raw) {
    const int = (v, max) => {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), max) : 0;
    };
    return {
      box: int(raw?.box, REVIEW_MAX_BOX),
      due: int(raw?.due, Number.MAX_SAFE_INTEGER),
      correct: int(raw?.correct, 1e9),
      wrong: int(raw?.wrong, 1e9),
      lastReviewed: int(raw?.lastReviewed, Number.MAX_SAFE_INTEGER)
    };
  }

  function sanitizeEntry(raw) {
    if (!isPlainObject(raw)) return null;
    const word = str(raw.word, LIMITS.word).replace(EDGE_PUNCT_RE, "");
    const idSource = typeof raw.id === "string" && raw.id.trim() ? raw.id.slice(0, LIMITS.word) : word;
    const id = normalizeWord(idSource);
    if (!id) return null;

    const videoTime = Number(raw.videoTime);
    const createdAt = Number(raw.createdAt);
    const count = Number(raw.count);

    return {
      id,
      word: word || id,
      translation: str(raw.translation, LIMITS.translation),
      alternatives: stringList(raw.alternatives, LIMITS.alternatives, LIMITS.alternative),
      sentence: str(raw.sentence, LIMITS.sentence),
      sentenceTranslation: str(raw.sentenceTranslation, LIMITS.sentence),
      examples: exampleList(raw.examples, LIMITS.entryExamples, LIMITS.entryExample),
      sourceLang: langCode(raw.sourceLang, ""),
      targetLang: langCode(raw.targetLang, DEFAULT_SETTINGS.targetLang),
      title: str(raw.title, LIMITS.title),
      url: httpUrl(raw.url),
      videoTime: Number.isFinite(videoTime) && videoTime > 0 ? Math.floor(videoTime) : 0,
      createdAt: Number.isFinite(createdAt) && createdAt > 0 ? Math.floor(createdAt) : Date.now(),
      learned: raw.learned === true,
      note: str(raw.note, LIMITS.note),
      count: Number.isFinite(count) && count >= 1 ? Math.floor(count) : 1,
      ...reviewFields(raw)
    };
  }

  const keepList = (old, fresh) => (Array.isArray(old) && old.length ? old : fresh);

  function saveWord(rawEntry) {
    const entry = sanitizeEntry(rawEntry);
    if (!entry) throw fail("Geçersiz kelime kaydı");
    return mutateWords((words) => {
      const index = words.findIndex((w) => w.id === entry.id);
      if (index === -1) {
        return { next: [...words, entry], result: { entry } };
      }
      const old = words[index];
      const merged = {
        ...entry,
        // Kullanıcı çeviriyi defterde düzeltmiş olabilir; boş değilse eskisi kalır.
        translation: old.translation || entry.translation,
        alternatives: keepList(old.alternatives, entry.alternatives),
        examples: keepList(old.examples, entry.examples),
        sourceLang: entry.sourceLang || old.sourceLang || "",
        createdAt: Number.isFinite(old.createdAt) ? old.createdAt : entry.createdAt,
        learned: old.learned === true,
        note: typeof old.note === "string" ? old.note : "",
        count: (Number.isFinite(old.count) && old.count >= 1 ? Math.floor(old.count) : 1) + 1,
        ...reviewFields(old)
      };
      const next = words.slice();
      next[index] = merged;
      return { next, result: { entry: merged } };
    });
  }

  function removeWord(rawId) {
    if (typeof rawId !== "string" || !rawId || rawId.length > LIMITS.word) throw fail("Geçersiz kelime kimliği");
    return mutateWords((words) => {
      const next = words.filter((w) => w.id !== rawId);
      return { next: next.length === words.length ? null : next, result: {} };
    });
  }

  function updateWord(rawId, rawPatch) {
    if (typeof rawId !== "string" || !rawId || rawId.length > LIMITS.word) throw fail("Geçersiz kelime kimliği");
    if (!isPlainObject(rawPatch)) throw fail("Geçersiz güncelleme");
    const patch = {};
    if (typeof rawPatch.learned === "boolean") patch.learned = rawPatch.learned;
    if (typeof rawPatch.note === "string") patch.note = str(rawPatch.note, LIMITS.note);
    if (typeof rawPatch.translation === "string") patch.translation = str(rawPatch.translation, LIMITS.translation);

    return mutateWords((words) => {
      const index = words.findIndex((w) => w.id === rawId);
      if (index === -1) throw fail("Kelime bulunamadı");
      const old = words[index];
      const entry = { ...old, ...reviewFields(old), ...patch };
      // "bilmiyorum"a geri alınan kelime tekrar zincirine baştan başlar
      if (patch.learned === false && old.learned === true) {
        entry.box = 0;
        entry.due = 0;
      }
      const next = words.slice();
      next[index] = entry;
      return { next, result: { entry } };
    });
  }

  function reviewWord(rawId, correct) {
    if (typeof rawId !== "string" || !rawId || rawId.length > LIMITS.word) throw fail("Geçersiz kelime kimliği");
    if (typeof correct !== "boolean") throw fail("Geçersiz tekrar sonucu");
    return mutateWords((words) => {
      const index = words.findIndex((w) => w.id === rawId);
      if (index === -1) throw fail("Kelime bulunamadı");
      const old = words[index];
      const r = reviewFields(old);
      const now = Date.now();
      const box = correct ? Math.min(r.box + 1, REVIEW_MAX_BOX) : 0;
      const entry = {
        ...old,
        box,
        due: now + REVIEW_INTERVAL_DAYS[box] * DAY_MS,
        correct: r.correct + (correct ? 1 : 0),
        wrong: r.wrong + (correct ? 0 : 1),
        lastReviewed: now
      };
      const next = words.slice();
      next[index] = entry;
      return { next, result: { entry } };
    });
  }

  function importWords(rawEntries) {
    if (!Array.isArray(rawEntries)) throw fail("Geçersiz içe aktarma: liste bekleniyor");
    if (rawEntries.length > LIMITS.importEntries) {
      throw fail(`İçe aktarma en fazla ${LIMITS.importEntries} kayıt içerebilir`);
    }
    const incoming = new Map();
    for (const raw of rawEntries) {
      const entry = sanitizeEntry(raw);
      if (entry) incoming.set(entry.id, entry);
    }

    return mutateWords((words) => {
      let added = 0;
      let updated = 0;
      const next = words.slice();
      const indexById = new Map(next.map((w, i) => [w.id, i]));
      for (const entry of incoming.values()) {
        const index = indexById.get(entry.id);
        if (index === undefined) {
          indexById.set(entry.id, next.length);
          next.push(entry);
          added++;
          continue;
        }
        const old = next[index];
        const oldCount = Number.isFinite(old.count) && old.count >= 1 ? Math.floor(old.count) : 1;
        next[index] = {
          ...old,
          word: old.word || entry.word,
          translation: old.translation || entry.translation,
          alternatives: keepList(old.alternatives, entry.alternatives),
          sentence: old.sentence || entry.sentence,
          sentenceTranslation: old.sentenceTranslation || entry.sentenceTranslation,
          examples: keepList(old.examples, entry.examples),
          sourceLang: old.sourceLang || entry.sourceLang,
          targetLang: old.targetLang || entry.targetLang,
          title: old.title || entry.title,
          url: old.url || entry.url,
          videoTime: old.videoTime || entry.videoTime,
          createdAt: Math.min(Number.isFinite(old.createdAt) ? old.createdAt : entry.createdAt, entry.createdAt),
          learned: old.learned === true || entry.learned,
          note: old.note || entry.note,
          count: Math.max(oldCount, entry.count),
          // tekrar durumu: hangisi daha yeni çalışıldıysa o
          ...(entry.lastReviewed > reviewFields(old).lastReviewed ? reviewFields(entry) : reviewFields(old))
        };
        updated++;
      }
      return { next: added || updated ? next : null, result: { added, updated } };
    });
  }

  function clearWords() {
    return mutateWords(() => ({ next: [], result: {} }));
  }

  // ---------------------------------------------------------------- seslendirme (chrome.tts)

  const SPEAK_MAX_CHARS = 300;
  const SPEAK_MAX_MS = 30000;
  let speakSeq = 0;

  async function hasVoiceFor(lang) {
    let voices = await chrome.tts.getVoices();
    // Tarayıcı açıldıktan sonraki ilk çağrı sesleri yüklemeyi yalnızca başlatır ve boş döner.
    for (const delay of [150, 350]) {
      if (Array.isArray(voices) && voices.length) break;
      await new Promise((resolve) => setTimeout(resolve, delay));
      voices = await chrome.tts.getVoices();
    }
    const base = baseLang(lang);
    return Array.isArray(voices) && voices.some((v) => typeof v?.lang === "string" && baseLang(v.lang) === base);
  }

  // Yanıt konuşma bitince (ya da kesilince) döner; content düğmedeki "çalıyor" durumunu buna göre kapatır.
  async function speak(msg) {
    const text = readText(msg, "text", SPEAK_MAX_CHARS);
    const settings = await getSettings();
    const lang = langCode(msg.lang, "") || langCode(settings.learnLang, DEFAULT_SETTINGS.learnLang);
    const rawRate = Number(msg.rate ?? settings.speechRate);
    const rate = Number.isFinite(rawRate) ? Math.min(1.3, Math.max(0.5, rawRate)) : DEFAULT_SETTINGS.speechRate;
    if (!chrome.tts?.speak) throw fail("Bu tarayıcıda seslendirme yok", "no-voice");
    if (!(await hasVoiceFor(lang))) throw fail("Bu dil için ses bulunamadı", "no-voice");

    const seq = ++speakSeq;
    chrome.tts.stop();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve({}), SPEAK_MAX_MS);
      const finish = (err) => {
        clearTimeout(timer);
        if (err) reject(err);
        else resolve({});
      };
      chrome.tts.speak(text, {
        lang,
        rate,
        enqueue: false,
        onEvent: (ev) => {
          if (ev.type === "error") finish(fail("Seslendirilemedi", "tts-error"));
          else if (["end", "interrupted", "cancelled"].includes(ev.type)) finish();
        }
      }, () => {
        if (chrome.runtime.lastError && seq === speakSeq) finish(fail("Seslendirilemedi", "tts-error"));
      });
    });
  }

  async function stopSpeak() {
    speakSeq++;
    chrome.tts?.stop?.();
    return {};
  }

  // ---------------------------------------------------------------- mesajlar

  const handlers = {
    async translate(msg) {
      const text = readText(msg, "text", LIMITS.text);
      const { translation, detectedLang, engine } = await routedTranslate({ text, ...readLangs(msg) });
      return { translation, detectedLang, engine };
    },
    lookup,
    aiWord,
    aiWarm,
    clearCache,
    speak,
    stopSpeak,
    saveWord: (msg) => saveWord(msg.entry),
    removeWord: (msg) => removeWord(msg.id),
    updateWord: (msg) => updateWord(msg.id, msg.patch),
    reviewWord: (msg) => reviewWord(msg.id, msg.correct),
    importWords: (msg) => importWords(msg.entries),
    clearWords: () => clearWords()
  };

  async function handleMessage(msg, sender) {
    try {
      if (sender?.id !== chrome.runtime.id) throw fail("Yetkisiz gönderen");
      if (!isPlainObject(msg) || typeof msg.type !== "string") throw fail("Geçersiz mesaj");
      const handler = Object.hasOwn(handlers, msg.type) ? handlers[msg.type] : null;
      if (!handler) throw fail(`Bilinmeyen mesaj tipi: ${msg.type.slice(0, 40)}`);
      return { ok: true, ...(await handler(msg)) };
    } catch (err) {
      if (!err?.expected) console.warn(LOG, err);
      const res = { ok: false, error: err?.expected ? err.message : "Beklenmeyen bir hata oluştu" };
      if (err?.expected && err.code) res.code = err.code;
      return res;
    }
  }

  function isOffscreenSender(sender) {
    return sender?.id === chrome.runtime.id && !sender.tab && sender.url === chrome.runtime.getURL(OFFSCREEN_PATH);
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (isPlainObject(msg) && "target" in msg) {
      // target'lı mesajlar başka bir bağlam içindir; tek istisna offscreen'in boşta bildirimi.
      if (msg.target === "worker" && msg.type === "offscreenIdle" && isOffscreenSender(sender)) closeOffscreen();
      return false;
    }
    handleMessage(msg, sender).then(sendResponse);
    return true;
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.settings) return;
    const next = changes.settings.newValue;
    const prev = changes.settings.oldValue;
    const settings = { ...DEFAULT_SETTINGS, ...(isPlainObject(next) ? next : {}) };
    const before = { ...DEFAULT_SETTINGS, ...(isPlainObject(prev) ? prev : {}) };
    settingsPromise = Promise.resolve(settings);
    // Popup modeli/dil paketini indirdikten sonra bu ayarlara dokunur; eski "hazır değil" bilgisi geçersizdir.
    if (["enabled", "aiEnabled", "translationEngine", "learnLang"].some((k) => settings[k] !== before[k])) {
      aiNegative.clear();
      deviceBackoff.clear();
    }
    if (!offscreenWanted(settings)) closeOffscreen();
  });

  chrome.runtime.onInstalled.addListener(async () => {
    try {
      const { settings, words } = await chrome.storage.local.get(["settings", "words"]);
      const patch = {};
      if (!isPlainObject(settings)) {
        patch.settings = { ...DEFAULT_SETTINGS };
      } else if (Object.keys(DEFAULT_SETTINGS).some((k) => !(k in settings))) {
        patch.settings = { ...DEFAULT_SETTINGS, ...settings };
      }
      if (!Array.isArray(words)) patch.words = [];
      if (Object.keys(patch).length) await chrome.storage.local.set(patch);
    } catch (err) {
      console.warn(LOG, err);
    }
  });
})();
