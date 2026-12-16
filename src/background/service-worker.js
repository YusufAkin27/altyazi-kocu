(() => {
  "use strict";

  const LOG = "[Altyazı Koçu]";

  // 0.22 hesap ve bulut eşitleme: mantığın tamamı sync.js'te; burada yalnızca ince kancalar var
  // (aşağıda `cloud`). Yapılandırma boşsa hiçbir ağ isteği yapılmaz, hiçbir kısıt uygulanmaz.
  try {
    if (typeof importScripts === "function") importScripts("../shared/cloud-config.js", "sync.js");
  } catch (err) {
    console.warn(LOG, "eşitleme modülü yüklenemedi", err);
  }
  let cloud = null;

  try {
    if (typeof importScripts === "function") importScripts("ai-translate.js", "gemini.js");
  } catch (err) {
    console.warn(LOG, "AI çeviri modülü yüklenemedi", err);
  }
  const localAi = globalThis.AKAiTranslate?.create() ?? null;
  const gemini = globalThis.AKGemini?.create() ?? null;
  // "ai" yerel modeli, "gemini" kullanıcının anahtarıyla bulut modelini kullanır; ikisi de toplu çevirir.
  const isAiEngine = (engine) => engine === "ai" || engine === "gemini";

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

  const PERSIST_LIMITS = { lookupCache: 4000, aiCache: 2000, aiLines: 4000 };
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

  // 0.18: arka planda kurulum. Eşikler 0.13 adım 5'teki değerler.
  const SETUP_LIMIT_MS = 2 * 60 * 60 * 1000;
  const SETUP_LAUNCH_TIMEOUT_MS = 15000;
  const TRANSLATOR_WARM_MAX_MS = 400;
  const PROMPT_WARM_MAX_MS = 6000;
  const SETUP_IDLE = {
    state: "idle",
    step: "",
    translatorProgress: null,
    modelProgress: null,
    startedAt: 0,
    finishedAt: 0,
    message: ""
  };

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
            engine: ["device", "ai"].includes(row[3]) ? row[3] : "google"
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

  // Kurulum sürerken belge, hiçbir ayar onu istemese de açık kalır (indirmeyi o bekliyor).
  async function closeOffscreenUnlessSetup() {
    if ((await getSetup()).state !== "running") await closeOffscreen();
  }

  async function closeOffscreenIfUnused() {
    if (!offscreenWanted(await getSettings())) await closeOffscreenUnlessSetup();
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

  // ---------------------------------------------------------------- yerel AI çevirisi (toplu)

  const BATCH_LINES = 20;
  const BATCH_CONTEXT = 8;
  // Yerel model bu sürede yetişmezse satır Google ile gösterilir; AI işi sürer ve önbelleğe yazılır.
  const AI_URGENT_WAIT_MS = 4000;
  const AI_PREFETCH_WAIT_MS = 20000;

  const aiPending = new Map(); // önbellek anahtarı → süren çevirideki satır

  function textList(value, max) {
    if (!Array.isArray(value)) return [];
    return value.slice(0, max).map((v) => str(v, LIMITS.text)).filter(Boolean);
  }

  // Ardışık altyazı satırları birlikte çevrilir: bölünmüş cümleler bütün olarak anlaşılsın.
  // AI'nin çeviremediği satırlar Google ile tamamlanır; nedeni `notice` ile bildirilir.
  async function translateBatch(msg) {
    const { to, from } = readLangs(msg);
    if (!Array.isArray(msg.lines) || !msg.lines.length || msg.lines.length > BATCH_LINES) {
      throw fail('Geçersiz istek: "lines" hatalı');
    }
    const lines = msg.lines.map((text) => readText({ text }, "text", LIMITS.text));
    const before = textList(msg.before, BATCH_CONTEXT);
    const after = textList(msg.after, BATCH_CONTEXT);
    const settings = await getSettings();
    const engine = settings.translationEngine;
    const useAi = settings.enabled === true && isAiEngine(engine) && baseLang(from) !== baseLang(to);
    const translator = engine === "gemini" ? gemini : localAi;
    await loadSession();
    if (useAi) await loadPersist();

    // Aynı kısa replik başka sahnede başka anlama gelebilir: anahtar bir önceki satırı da içerir.
    const keys = lines.map((text, i) => `t|ai|${engine === "gemini" ? "g|" : ""}${from}|${to}|${(i ? lines[i - 1] : before.at(-1)) ?? ""}\n${text}`);
    // Bir kez AI ile çevrilen satır diskte durur: aynı sahne tarayıcı kapansa da yeniden ücretlendirilmez.
    const results = keys.map((key) => (useAi ? cacheGet(key) ?? persist.data.aiLines[key]?.v : undefined));
    let notice = "";
    if (useAi && results.some((r) => !r)) {
      try {
        if (!translator) throw fail("AI çeviri modülü yok", "ai-failed");
        const urgent = msg.urgent === true;
        // Yolda olan satır ikinci kez istenmez; yalnızca gerçekten eksik aralık gönderilir.
        const missing = keys.map((_, i) => i).filter((i) => !results[i] && !aiPending.has(keys[i]));
        if (missing.length) {
          const first = missing[0];
          const last = missing.at(-1);
          const job = translator.translate({
            lines: lines.slice(first, last + 1),
            before: [...before, ...lines.slice(0, first)].slice(-BATCH_CONTEXT),
            after: [...lines.slice(last + 1), ...after].slice(0, BATCH_CONTEXT),
            from, to, title: str(msg.title, LIMITS.title)
          }, urgent).then(({ translations, lang }) => {
            const detectedLang = from === "auto" ? langCode(lang, "") : from;
            return translations.map((translation, n) => {
              if (!translation) return null;
              const result = { translation, detectedLang, alternatives: [], definitions: [], examples: [], engine: "ai" };
              cacheSet(keys[first + n], result);
              persistSet("aiLines", keys[first + n], result);
              return result;
            });
          });
          for (const i of missing) {
            const key = keys[i];
            const line = job.then((out) => out[i - first]);
            aiPending.set(key, line);
            line.catch(() => {}).finally(() => { if (aiPending.get(key) === line) aiPending.delete(key); });
          }
        }
        const wait = urgent ? AI_URGENT_WAIT_MS : AI_PREFETCH_WAIT_MS;
        const all = Promise.all(keys.map((key, i) => results[i] ?? aiPending.get(key)));
        const fresh = await withTimeout(all, wait, () => fail("AI gecikti", "ai-slow"));
        fresh.forEach((result, i) => { results[i] = result ?? results[i]; });
      } catch (err) {
        notice = err?.code ?? "ai-failed";
      }
    }
    const items = await Promise.all(lines.map(async (text, i) => {
      try {
        const { translation, detectedLang, engine } = results[i] ?? (await routedTranslate({ text, to, from }));
        return { translation, detectedLang, engine };
      } catch {
        return null;
      }
    }));
    return { items, notice };
  }

  // ---------------------------------------------------------------- çeviri sözcüğü → kaynak sözcükler

  // Yalnızca kaynak satırda gerçekten geçen sözcükler kabul edilir: model uydurursa vurgulanmaz.
  // Art arda geçmeyen ifade ("turn the volume down" için "turn down") sözcüklerine ayrılır.
  function sourceParts(parts, source) {
    const plain = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}\p{M}']+/gu, " ").trim();
    const hay = ` ${plain(source)} `;
    const found = [];
    for (const part of stringList(parts, 4, LIMITS.alternative)) {
      const phrase = plain(part);
      if (!phrase) continue;
      if (hay.includes(` ${phrase} `)) found.push(part);
      else found.push(...phrase.split(" ").filter((w) => hay.includes(` ${w} `)));
    }
    return found;
  }

  async function aiAlign(msg) {
    const settings = await getSettings();
    if (settings.enabled !== true) throw fail("Eklenti kapalı", "ai-disabled");
    const source = readText(msg, "source", LIMITS.sentence).replace(/\s+/g, " ").trim();
    const translation = readText(msg, "translation", LIMITS.sentence);
    const word = readText(msg, "word", LIMITS.word);
    const index = msg.index;
    if (!Number.isInteger(index) || translation.slice(index, index + word.length) !== word) {
      throw fail('Geçersiz istek: "index" hatalı');
    }
    const { to } = readLangs(msg);
    let { from } = readLangs(msg);
    if (from === "auto") from = langCode(settings.learnLang, DEFAULT_SETTINGS.learnLang);

    await loadSession();
    const key = `a|${from}|${to}|${source}\n${translation}\n${index}`;
    const cached = cacheGet(key) ?? await persistGet("aiLines", key);
    if (cached) return cached;

    const args = { source, translation, word, index, from, to };
    let parts = null;
    let problem = "ai-unavailable";
    let geminiError = null;
    // Gemini'ye yalnızca kullanıcı onu çeviri motoru seçtiyse metin gider.
    if (settings.translationEngine === "gemini" && gemini) {
      try {
        parts = await gemini.align(args);
      } catch (err) {
        geminiError = err;
      }
    }
    if (parts === null && localAi) {
      try {
        parts = await localAi.align(args);
      } catch (err) {
        if (err?.code !== "ai-offline" && err?.code !== "ai-no-model") problem = err?.code ?? "ai-failed";
      }
    }
    // Yerel AI yoksa Chrome'un cihaz içi modeli (kullanıcı AI'yi açtıysa).
    if (parts === null && settings.aiEnabled === true) {
      try {
        const res = await callOffscreen(
          { type: "aiAlign", lang: from, timeoutMs: AI_GENERATION_LIMIT_MS, ...AKAiTranslate.alignRequest(args) },
          AI_GENERATION_LIMIT_MS + 1000,
          "ai-timeout"
        );
        if (res.ok === true) parts = res.parts;
        else problem = res.code ?? "ai-failed";
      } catch (err) {
        problem = err?.code ?? "ai-failed";
      }
    }
    if (parts === null) {
      if (geminiError?.expected) throw geminiError;
      if (problem === "ai-unavailable" || problem === "ai-unsupported-lang") {
        throw fail("Bunun için AI gerekli: Ayarlar > AI ve çeviri bölümünden kur", "ai-unavailable");
      }
      throw fail("AI yanıt veremedi, yeniden dene", "ai-failed");
    }

    const found = sourceParts(parts, source);
    if (!found.length) throw fail("Bu sözcüğün karşılığı bu satırda bulunamadı", "ai-nomatch");
    const result = { parts: found };
    cacheSet(key, result);
    persistSet("aiLines", key, result);
    return result;
  }

  async function withGemini(run) {
    if (!gemini) throw fail("Gemini modülü yüklenemedi", "gemini-failed");
    return run(gemini);
  }

  // Model değişince o motorun eski çevirileri unutulur. Gemini anahtarları "t|ai|g|" ile başlar.
  async function forgetAiTranslations(gemini) {
    const stale = (key) => key.startsWith("t|ai|") && key.startsWith("t|ai|g|") === gemini;
    for (const key of [...cache.keys()]) if (stale(key)) cache.delete(key);
    await loadPersist();
    for (const key of Object.keys(persist.data.aiLines)) if (stale(key)) delete persist.data.aiLines[key];
    persist.dirty.add("aiLines");
    await flushPersist();
  }

  async function withLocalAi(run) {
    if (!localAi) throw fail("AI çeviri modülü yüklenemedi", "ai-failed");
    return run(localAi);
  }

  // ---------------------------------------------------------------- kalıcı önbellekler

  const persist = {
    loaded: null,
    data: { lookupCache: {}, aiCache: {}, aiLines: {} },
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
    persist.data = { lookupCache: {}, aiCache: {}, aiLines: {} };
    await loadSession();
    clearTimeout(sessionTimer);
    sessionTimer = null;
    cache.clear();
    deviceBackoff.clear();
    aiNegative.clear();
    persist.chain = persist.chain.then(() => chrome.storage.local.set({ lookupCache: {}, aiCache: {}, aiLines: {} }));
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
  let aiEpoch = 0;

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
    const epoch = aiEpoch;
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
    // "AI'yi kaldır"dan önce başlamış bir iş, temizlenen önbelleği yeniden doldurmasın.
    if (complete && epoch === aiEpoch) persistSet("aiCache", key, value);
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

  // ---------------------------------------------------------------- arka planda AI kurulumu (0.18)

  // aiSetup anahtarını yalnızca worker yazar; bellekteki kopya bu yüzden güvenilirdir.
  let setupPromise = null;
  let setupChain = Promise.resolve();

  function getSetup() {
    setupPromise ??= chrome.storage.local.get("aiSetup").then(
      ({ aiSetup }) => ({ ...SETUP_IDLE, ...(isPlainObject(aiSetup) ? aiSetup : {}) }),
      () => ({ ...SETUP_IDLE })
    );
    return setupPromise;
  }

  // update(şimdiki) → yeni durum ya da null (dokunma). Yazımlar sırayla yapılır.
  function writeSetup(update) {
    const run = setupChain.then(async () => {
      const current = await getSetup();
      const next = update(current);
      if (!next) return current;
      setupPromise = Promise.resolve(next);
      await chrome.storage.local.set({ aiSetup: next });
      return next;
    });
    setupChain = run.catch(() => {});
    return run;
  }

  function setBadge(text) {
    try {
      if (text) Promise.resolve(chrome.action?.setBadgeBackgroundColor?.({ color: text === "!" ? "#b3261e" : "#1a7f4b" })).catch(() => {});
      Promise.resolve(chrome.action?.setBadgeText?.({ text })).catch(() => {});
    } catch { /* rozet yalnızca bir kolaylık */ }
  }

  const PART_STATES = ["checking", "absent", "same", "lang", "unavailable", "downloadable", "downloading", "available", "stalled"];
  const partState = (v) => (PART_STATES.includes(v) ? v : "unavailable");
  const fraction = (v) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : null);
  const roundMs = (v) => (Number.isFinite(v) && v >= 0 ? Math.round(v) : null);
  const benchError = (v) => (["timeout", "bad-answer", "error"].includes(v) ? v : "");
  const showMs = (ms) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1).replace(".", ",")} sn`);

  async function launchSetup(setup, resume) {
    const res = await callOffscreen(
      {
        type: "setupRun",
        id: setup.startedAt,
        learnLang: setup.learnLang,
        targetLang: setup.targetLang,
        deadline: setup.startedAt + SETUP_LIMIT_MS,
        resume
      },
      SETUP_LAUNCH_TIMEOUT_MS,
      "ai-error"
    );
    if (res.ok !== true) throw fail("Kurulum başlatılamadı", "ai-error");
  }

  function failSetup(id, message) {
    return writeSetup((cur) => {
      if (cur.state !== "running" || cur.startedAt !== id) return null;
      setBadge("!");
      return { ...cur, state: "failed", step: "", finishedAt: Date.now(), message };
    });
  }

  async function aiSetupStart(msg) {
    const settings = await getSettings();
    const learnLang = langCode(msg.learnLang, null) ?? langCode(settings.learnLang, DEFAULT_SETTINGS.learnLang);
    const targetLang = langCode(msg.targetLang, null) ?? langCode(settings.targetLang, DEFAULT_SETTINGS.targetLang);
    const startedAt = Date.now();
    const setup = await writeSetup(() => ({
      ...SETUP_IDLE,
      state: "running",
      step: "download",
      startedAt,
      learnLang,
      targetLang,
      translator: "checking",
      model: "checking"
    }));
    setBadge("");
    try {
      await launchSetup(setup, false);
    } catch {
      await failSetup(startedAt, "Kurulum arka planda başlatılamadı. Chrome'u yeniden başlatıp kurulum sayfasından yeniden dene.");
      throw fail("Kurulum arka planda başlatılamadı", "ai-error");
    }
    return { startedAt };
  }

  // Sayfadaki create() reddedildi (ör. Chrome indirmeye izin vermedi): offscreen o parçayı beklemesin.
  async function aiSetupDownloadFailed(msg) {
    const cur = await getSetup();
    if (cur.state !== "running" || !["translator", "model"].includes(msg.part) || !(await hasOffscreen())) return {};
    try {
      await callOffscreen({ type: "setupStall", id: cur.startedAt, part: msg.part }, SETUP_LAUNCH_TIMEOUT_MS, "ai-error");
    } catch { /* bekleme süresi yine de dolar */ }
    return {};
  }

  function setupProgress(msg) {
    return writeSetup((cur) => {
      if (cur.state !== "running" || cur.startedAt !== msg.id) return null;
      return {
        ...cur,
        step: msg.step === "bench" ? "bench" : "download",
        translator: partState(msg.translator),
        model: partState(msg.model),
        translatorProgress: fraction(msg.translatorProgress),
        modelProgress: fraction(msg.modelProgress)
      };
    });
  }

  // Offscreen ölçümü bitirdi: eşiklere göre ayarlar, aiBench ve son durum yazılır.
  async function setupDone(msg) {
    const cur = await getSetup();
    if (cur.state !== "running" || cur.startedAt !== msg.id) return;

    const translator = partState(msg.translator);
    const model = partState(msg.model);
    const translatorMs = roundMs(msg.translatorMs);
    const promptWarmMs = roundMs(msg.promptWarmMs);
    const deviceOk = translator === "available" && translatorMs != null && translatorMs <= TRANSLATOR_WARM_MAX_MS;
    const aiOk = model === "available" && promptWarmMs != null && promptWarmMs <= PROMPT_WARM_MAX_MS;
    const result = {
      translator,
      model,
      translatorColdMs: roundMs(msg.translatorColdMs),
      translatorMs,
      promptColdMs: roundMs(msg.promptColdMs),
      promptWarmMs,
      translatorError: benchError(msg.translatorError),
      promptError: benchError(msg.promptError),
      engine: deviceOk ? "device" : "google",
      aiEnabled: aiOk
    };

    const stored = (await chrome.storage.local.get("settings")).settings;
    const settings = {
      ...DEFAULT_SETTINGS,
      ...(isPlainObject(stored) ? stored : {}),
      aiEnabled: aiOk
    };
    // Kullanıcının seçtiği yerel AI (Ollama) çevirisini cihaz içi kurulum değiştirmez.
    const keepAi = isAiEngine(settings.translationEngine);
    if (!keepAi) settings.translationEngine = result.engine;
    settingsPromise = Promise.resolve(settings);
    const patch = { settings };
    if (translatorMs != null || promptWarmMs != null || result.promptColdMs != null) {
      patch.aiBench = {
        at: Date.now(),
        translatorMs,
        promptColdMs: result.promptColdMs,
        promptWarmMs,
        learnLang: cur.learnLang,
        targetLang: cur.targetLang
      };
    }
    await chrome.storage.local.set(patch);

    const usable = translator === "available" || model === "available";
    const stalled = translator === "stalled" || model === "stalled";
    const failed = msg.timedOut === true || stalled || !usable;
    const summary = [
      `Çeviri: ${keepAi ? (settings.translationEngine === "gemini" ? "Gemini" : "yerel AI (Ollama)") : deviceOk ? `cihaz içi (${showMs(translatorMs)})` : "Google"}.`,
      `AI açıklaması: ${aiOk ? `açık (${showMs(promptWarmMs)})` : "kapalı"}.`
    ].join(" ");
    let message = summary;
    if (msg.timedOut === true) {
      message = "Kurulum 2 saat içinde tamamlanmadı. İnternet bağlantını denetleyip kurulum sayfasından yeniden başlat.";
    } else if (stalled) {
      message = msg.resumed === true
        ? "Kurulum yarıda kaldı. Kurulum sayfasından yeniden başlat."
        : "İndirme başlamadı ya da yarıda kesildi. Kurulum sayfasından yeniden başlat.";
    } else if (!usable) {
      message = "Bu bilgisayarda kurulabilecek bir cihaz içi model yok. Altyazı Koçu, Google çevirisiyle çalışmaya devam eder.";
    }
    if (failed && usable) message += ` Hazır olan kısım ayarlandı. ${summary}`;

    await writeSetup((now) => {
      if (now.state !== "running" || now.startedAt !== msg.id) return null;
      // Rozet durumdan önce yazılır: durumu izleyen açık bir sayfa rozeti hemen kaldırabilsin.
      setBadge(failed ? "!" : "✓");
      return {
        ...now,
        state: failed ? "failed" : "done",
        step: "",
        translator,
        model,
        translatorProgress: translator === "available" ? 1 : now.translatorProgress,
        modelProgress: model === "available" ? 1 : now.modelProgress,
        finishedAt: Date.now(),
        message,
        result
      };
    });
    await closeOffscreenIfUnused();
  }

  // Worker her uyandığında: "running" kalmış kurulum süresini aştıysa kapatılır; aşmadıysa
  // offscreen'deki iş sürüyor mu diye bakılır (aynı kimlikle yeniden istemek zararsızdır).
  // Belge yoksa tarayıcı kapanıp açılmıştır: hazır olan ölçülür, olmayan "yarıda kaldı" sayılır.
  async function resumeSetup() {
    const cur = await getSetup();
    if (cur.state !== "running") return;
    if (Date.now() >= cur.startedAt + SETUP_LIMIT_MS) {
      await failSetup(cur.startedAt, "Kurulum 2 saat içinde tamamlanmadı. İnternet bağlantını denetleyip kurulum sayfasından yeniden başlat.");
      await closeOffscreenIfUnused();
      return;
    }
    try {
      await launchSetup(cur, !(await hasOffscreen()));
    } catch {
      await failSetup(cur.startedAt, "Kurulum yarıda kaldı. Kurulum sayfasından yeniden başlat.");
    }
  }

  // "AI'yi kaldır": eklentinin cihaz içi AI ile bütün bağını keser. Diskteki model dosyası
  // Chrome'a aittir; onu silen bir API yoktur.
  async function aiShutdown() {
    aiEpoch++;
    const stored = (await chrome.storage.local.get("settings")).settings;
    const settings = {
      ...DEFAULT_SETTINGS,
      ...(isPlainObject(stored) ? stored : {}),
      aiEnabled: false
    };
    if (settings.translationEngine === "device") settings.translationEngine = "google";
    // Bellekteki ayar hemen değişir: bu andan sonra gelen hiçbir istek modele gitmez.
    settingsPromise = Promise.resolve(settings);
    await writeSetup(() => ({ ...SETUP_IDLE }));

    try { await offscreenCreating; } catch { /* oluşturulamadıysa kapatacak bir şey yok */ }
    try {
      if (await hasOffscreen()) {
        // Belge kapanınca oturumlar zaten ölür; yine de önce açıkça yok edilir ve süren kurulum iptal edilir.
        await withTimeout(chrome.runtime.sendMessage({ target: "offscreen", type: "shutdown" }), 3000, () => fail("Zaman aşımı"));
      }
    } catch { /* belge yine de kapatılır */ }
    await closeOffscreen();
    await chrome.storage.local.set({ settings });

    await loadPersist();
    persist.dirty.delete("aiCache");
    persist.data.aiCache = {};
    persist.chain = persist.chain
      .then(() => chrome.storage.local.set({ aiCache: {} }))
      .then(() => chrome.storage.local.remove("aiBench"))
      .catch((err) => console.warn(LOG, "AI verileri temizlenemedi", err));
    await persist.chain;
    aiNegative.clear();
    deviceBackoff.clear();
    deviceSlow.clear();
    setBadge("");
    return { offscreenClosed: !(await hasOffscreen()) };
  }

  // ---------------------------------------------------------------- kelime defteri

  let writeChain = Promise.resolve();

  // words üzerindeki her oku-değiştir-yaz adımı sırayla çalışır; aksi halde art arda gelen
  // iki mesaj aynı eski diziyi okuyup birbirinin yazdığını ezer.
  function mutateWords(mutator) {
    const run = writeChain.then(async () => {
      const stored = (await chrome.storage.local.get("words")).words;
      const words = Array.isArray(stored) ? stored.filter(isPlainObject) : [];
      const { next, result, synced, extra } = mutator(words);
      // 0.22: yerel yazımda değişen kayıtlara updatedAt vurulur, eşitleme kuyruğu ve silme kayıtları
      // (tombstone) words ile aynı yazımda saklanır. `synced` → değişiklik zaten sunucudan geldi.
      if (next) await chrome.storage.local.set({ words: next, ...(synced ? extra : await cloud?.localWrite(words, next)) });
      return result;
    });
    writeChain = run.catch(() => {});
    return run;
  }

  // Aralıklı tekrar (0.16): kutu → bir sonraki tekrara kadar gün.
  const REVIEW_MAX_BOX = 5;
  const REVIEW_INTERVAL_DAYS = [0, 1, 2, 4, 8, 16];
  const DAY_MS = 24 * 60 * 60 * 1000;

  // Puanla öğrenme (0.20 / 0.21): doğru cevap oyuna göre puan kazandırır, yanlış düşürür; bir kelime
  // bir günde en çok SCORE_DAY_CAP kazanır; SCORE_MAX'a ulaşınca kendiliğinden "biliyorum" olur.
  const SCORE_MAX = 100;
  const SCORE_DAY_CAP = 40;
  const SCORE_WRONG = 10;
  const SCORE_UNDO = 40; // biliyorum → bilmiyorum geri alındığında kalan puan
  const SCORE_GAIN_DEFAULT = 8;
  const SCORE_GAIN = {
    cards: 6, match: 8, choice: 10, cloze: 12, listen: 14, typing: 15,
    memory: 8, speed: 6, scramble: 12, guess: 12, sentence: 12, scene: 12, listenChoice: 10
  };
  const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

  // Kullanıcının yerel takvim günü ("YYYY-MM-DD"); günlük puan sınırı buna göre sıfırlanır.
  function dayKey(ts) {
    const d = new Date(ts);
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function reviewFields(raw) {
    const int = (v, max) => {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), max) : 0;
    };
    const scoreDay = typeof raw?.scoreDay === "string" && DAY_KEY_RE.test(raw.scoreDay) ? raw.scoreDay : "";
    return {
      box: int(raw?.box, REVIEW_MAX_BOX),
      due: int(raw?.due, Number.MAX_SAFE_INTEGER),
      correct: int(raw?.correct, 1e9),
      wrong: int(raw?.wrong, 1e9),
      lastReviewed: int(raw?.lastReviewed, Number.MAX_SAFE_INTEGER),
      score: int(raw?.score, SCORE_MAX),
      scoreDay,
      scoreDayGain: scoreDay ? int(raw?.scoreDayGain, SCORE_DAY_CAP) : 0,
      masteredAt: int(raw?.masteredAt, Number.MAX_SAFE_INTEGER)
    };
  }

  // Yeni eklenen kaydın puanı durumuyla tutarlı olmalı: "zaten biliyorum" → tam puan; bilmiyorum
  // kaydı tam puanla gelemez (eşik ancak oyunla aşılır).
  function settleNewScore(entry, trustScore) {
    if (!trustScore) Object.assign(entry, { score: 0, scoreDay: "", scoreDayGain: 0, masteredAt: 0 });
    if (entry.learned) entry.score = SCORE_MAX;
    else if (entry.score >= SCORE_MAX) entry.score = SCORE_MAX - 1;
    return entry;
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

  function saveWord(rawEntry, createOnly = false) {
    const entry = sanitizeEntry(rawEntry);
    if (!entry) throw fail("Geçersiz kelime kaydı");
    return mutateWords((words) => {
      const index = words.findIndex((w) => w.id === entry.id);
      if (index === -1) {
        // Yeni kayıt puanını mesajdan alamaz: bilmiyorum 0'dan başlar, "zaten biliyorum" 100 yazılır.
        settleNewScore(entry, false);
        return { next: [...words, entry], result: { entry } };
      }
      // Defterden eklerken mevcut kaydın cümlesini ve kaynağını ezme.
      if (createOnly) throw fail("Bu kelime zaten defterinde. Mevcut kaydı düzenleyebilirsin.");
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
        // puan eşiğin epey altına iner; kelime oyunlarla yeniden kazanılır (0.20)
        entry.score = SCORE_UNDO;
      } else if (patch.learned === true && old.learned !== true) {
        // yalnızca "geri al" akışı (yanlışlıkla bilmiyorum yapılan kelime): durumla tutarlı tam puan
        entry.score = SCORE_MAX;
      }
      const next = words.slice();
      next[index] = entry;
      return { next, result: { entry } };
    });
  }

  // game: oyunun kimliği (puan tablosu SCORE_GAIN; bilinmeyen → varsayılan). hint: yardımla verilen
  // cevap — puan ne artar ne düşer. Yanıt: { entry, delta, promoted, capped }.
  function reviewWord(rawId, correct, rawGame, rawHint) {
    if (typeof rawId !== "string" || !rawId || rawId.length > LIMITS.word) throw fail("Geçersiz kelime kimliği");
    if (typeof correct !== "boolean") throw fail("Geçersiz tekrar sonucu");
    const gain = typeof rawGame === "string" && Object.hasOwn(SCORE_GAIN, rawGame) ? SCORE_GAIN[rawGame] : SCORE_GAIN_DEFAULT;
    const hint = rawHint === true;
    return mutateWords((words) => {
      const index = words.findIndex((w) => w.id === rawId);
      if (index === -1) throw fail("Kelime bulunamadı");
      const old = words[index];
      const r = reviewFields(old);
      const now = Date.now();
      const box = correct ? Math.min(r.box + 1, REVIEW_MAX_BOX) : 0;

      const today = dayKey(now);
      const gainedToday = r.scoreDay === today ? r.scoreDayGain : 0;
      let delta = 0;
      let capped = false;
      if (!hint && correct) {
        const want = Math.min(gain, SCORE_MAX - r.score);
        delta = Math.min(want, Math.max(0, SCORE_DAY_CAP - gainedToday));
        capped = delta < want; // günlük sınır kazancı kesti (tamamen ya da kısmen)
      } else if (!hint) {
        delta = -Math.min(SCORE_WRONG, r.score);
      }
      const score = r.score + delta;
      const promoted = score >= SCORE_MAX && old.learned !== true;

      const entry = {
        ...old,
        box,
        due: now + REVIEW_INTERVAL_DAYS[box] * DAY_MS,
        correct: r.correct + (correct ? 1 : 0),
        wrong: r.wrong + (correct ? 0 : 1),
        lastReviewed: now,
        score,
        scoreDay: today,
        scoreDayGain: gainedToday + Math.max(0, delta),
        masteredAt: promoted ? now : r.masteredAt
      };
      if (promoted) entry.learned = true;
      const next = words.slice();
      next[index] = entry;
      return { next, result: { entry, delta, promoted, capped } };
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
          // puan alanları temizlenmiş haliyle korunur; durumla çelişen değer düzeltilir
          settleNewScore(entry, true);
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

  // ---------------------------------------------------------------- tanılama
  // İçerik betikleri (yalnızca video gören çerçeveler) durum özetlerini bildirir; popup sekme
  // başına toplanmış özeti ister. Özetlerde altyazı metni ya da adres yoktur. storage.session'da
  // tutulur ki worker uyuyup uyanınca kaybolmasın.

  const DIAG_KEY = "akDiag";
  const DIAG_MAX_TABS = 30;
  const DIAG_TTL_MS = 30 * 60 * 1000;
  let diagChain = Promise.resolve();

  function diagUpdate(fn) {
    const run = async () => {
      if (!chrome.storage.session) return;
      const all = (await chrome.storage.session.get(DIAG_KEY))?.[DIAG_KEY];
      const map = isPlainObject(all) ? all : {};
      if (fn(map) === false) return;
      await chrome.storage.session.set({ [DIAG_KEY]: map });
    };
    diagChain = diagChain.then(run, run).catch(() => {});
    return diagChain;
  }

  async function diagReport(msg, sender) {
    const tabId = sender?.tab?.id;
    const frameId = sender?.frameId;
    const report = msg.report;
    if (!Number.isInteger(tabId) || !Number.isInteger(frameId) || !isPlainObject(report)) return {};
    if (JSON.stringify(report).length > 6000) return {};
    await diagUpdate((map) => {
      const now = Date.now();
      const tab = isPlainObject(map[tabId]) ? map[tabId] : (map[tabId] = {});
      // üst çerçeve yeniden yüklendiyse eski alt çerçeve kayıtları geçersizdir
      if (frameId === 0 && tab[0] && tab[0].report?.born !== report.born) {
        for (const k of Object.keys(tab)) delete tab[k];
      }
      tab[frameId] = { at: now, report };
      const ids = Object.keys(map);
      for (const id of ids) {
        const newest = Math.max(0, ...Object.values(map[id] || {}).map((f) => Number(f?.at) || 0));
        if (now - newest > DIAG_TTL_MS) delete map[id];
      }
      const left = Object.keys(map);
      if (left.length > DIAG_MAX_TABS) {
        left
          .map((id) => [id, Math.max(0, ...Object.values(map[id]).map((f) => Number(f?.at) || 0))])
          .sort((a, b) => a[1] - b[1])
          .slice(0, left.length - DIAG_MAX_TABS)
          .forEach(([id]) => delete map[id]);
      }
    });
    return {};
  }

  async function diagnostics(msg) {
    const tabId = msg.tabId;
    if (!Number.isInteger(tabId)) throw fail("Geçersiz sekme");
    await diagChain;
    const all = (await chrome.storage.session?.get(DIAG_KEY))?.[DIAG_KEY];
    const tab = isPlainObject(all) && isPlainObject(all[tabId]) ? all[tabId] : {};
    const frames = Object.entries(tab)
      .map(([frameId, f]) => ({ frameId: Number(frameId), at: Number(f?.at) || 0, report: f?.report }))
      .filter((f) => isPlainObject(f.report))
      .sort((a, b) => a.frameId - b.frameId);
    return { frames };
  }

  chrome.tabs?.onRemoved?.addListener((tabId) => {
    diagUpdate((map) => {
      if (!(tabId in map)) return false;
      delete map[tabId];
      return true;
    });
  });

  // ---------------------------------------------------------------- mesajlar

  const handlers = {
    diagReport,
    diagnostics,
    async translate(msg) {
      const text = readText(msg, "text", LIMITS.text);
      const { translation, detectedLang, engine } = await routedTranslate({ text, ...readLangs(msg) });
      return { translation, detectedLang, engine };
    },
    translateBatch,
    localAiStatus: () => withLocalAi((ai) => ai.status()),
    localAiRemove: (msg) => withLocalAi((ai) => ai.remove(msg.model)),
    localAiTest: () => withLocalAi((ai) => ai.test()),
    localAiModel: (msg) => withLocalAi(async (ai) => {
      const res = await ai.setModel(msg.model);
      await forgetAiTranslations(false);
      return res;
    }),
    geminiStatus: () => withGemini((g) => g.status()),
    geminiSetKey: (msg) => withGemini((g) => g.setKey(msg.key)),
    geminiClearKey: () => withGemini((g) => g.clearKey()),
    geminiModel: (msg) => withGemini(async (g) => {
      const res = await g.setModel(msg.model);
      await forgetAiTranslations(true);
      return res;
    }),
    lookup,
    aiWord,
    aiWarm,
    aiAlign,
    aiSetupStart,
    aiSetupDownloadFailed,
    aiShutdown,
    clearCache,
    speak,
    stopSpeak,
    saveWord: (msg) => saveWord(msg.entry, msg.createOnly === true),
    removeWord: (msg) => removeWord(msg.id),
    updateWord: (msg) => updateWord(msg.id, msg.patch),
    reviewWord: (msg) => reviewWord(msg.id, msg.correct, msg.game, msg.hint),
    importWords: (msg) => importWords(msg.entries),
    clearWords: () => clearWords()
  };

  async function handleMessage(msg, sender) {
    try {
      if (sender?.id !== chrome.runtime.id) throw fail("Yetkisiz gönderen");
      if (!isPlainObject(msg) || typeof msg.type !== "string") throw fail("Geçersiz mesaj");
      const handler = Object.hasOwn(handlers, msg.type) ? handlers[msg.type] : null;
      if (!handler) throw fail(`Bilinmeyen mesaj tipi: ${msg.type.slice(0, 40)}`);
      // Kurulum ve kaldırma yalnızca eklentinin kendi sayfalarından istenebilir (içerik betiğinden değil).
      if (PAGE_ONLY.includes(msg.type) && !isExtensionPage(sender)) throw fail("Yetkisiz gönderen");
      return { ok: true, ...(await handler(msg, sender)) };
    } catch (err) {
      if (!err?.expected) console.warn(LOG, err);
      const res = { ok: false, error: err?.expected ? err.message : "Beklenmeyen bir hata oluştu" };
      if (err?.expected && err.code) res.code = err.code;
      return res;
    }
  }

  const PAGE_ONLY = ["aiSetupStart", "aiSetupDownloadFailed", "aiShutdown", "diagnostics", "localAiStatus", "localAiTest", "localAiModel", "localAiRemove",
    "geminiStatus", "geminiSetKey", "geminiClearKey", "geminiModel"];

  function isExtensionPage(sender) {
    return typeof sender?.url === "string" && sender.url.startsWith(chrome.runtime.getURL(""));
  }

  function isOffscreenSender(sender) {
    return sender?.id === chrome.runtime.id && !sender.tab && sender.url === chrome.runtime.getURL(OFFSCREEN_PATH);
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (isPlainObject(msg) && "target" in msg) {
      // target'lı mesajlar başka bir bağlam içindir; tek istisna offscreen belgenin worker'a bildirimleri.
      if (msg.target !== "worker" || !isOffscreenSender(sender)) return false;
      if (msg.type === "offscreenIdle") closeOffscreenUnlessSetup();
      if (msg.type === "setupProgress") setupProgress(msg).catch(() => {});
      if (msg.type === "setupDone") {
        setupDone(msg).then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
        return true;
      }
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
    if (!offscreenWanted(settings)) closeOffscreenIfUnused();
  });

  // 0.19 geçişi (bir kez): eski varsayılan kalınlık 600 → 500. Kullanıcının bilerek seçtiği
  // diğer değerlere dokunulmaz. settingsVersion yoksa/1 ise çalışır, ardından 2 yazılır.
  function migrateSettings(settings) {
    if (!isPlainObject(settings) || Number(settings.settingsVersion) >= 2) return null;
    const next = { ...settings, settingsVersion: 2 };
    if (next.fontWeight === 600) next.fontWeight = 500;
    return next;
  }

  const settingsMigrated = (async () => {
    try {
      const { settings } = await chrome.storage.local.get("settings");
      const next = migrateSettings(settings);
      if (next) await chrome.storage.local.set({ settings: next });
    } catch (err) {
      console.warn(LOG, err);
    }
  })();

  chrome.runtime.onInstalled.addListener(async () => {
    try {
      await settingsMigrated; // eksik anahtarlar eklenmeden önce: yoksa settingsVersion 2 yazılır, 600 kalır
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

  // 0.22: hesap mesajları (authSignUp, authSignIn, authSignOut, authResetPassword, authDeleteAccount,
  // syncNow, cloudStatus …) sync.js'ten gelir ve yalnızca eklenti sayfalarından kabul edilir. Hesap
  // zorunluysa ve giriş yoksa kelime yazan mesajlar {ok:false, code:"auth-required"} ile reddedilir.
  try {
    cloud = globalThis.AKSync?.create({ fail, mutateWords, sanitizeEntry, isExtensionPage, DEFAULT_SETTINGS }) ?? null;
    if (cloud) {
      cloud.guard(handlers);
      Object.assign(handlers, cloud.handlers);
    }
  } catch (err) {
    console.warn(LOG, "eşitleme başlatılamadı", err);
  }

  resumeSetup().catch((err) => console.warn(LOG, err));
})();
