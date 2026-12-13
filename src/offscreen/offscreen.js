(() => {
  "use strict";

  const LOG = "[Altyazı Koçu]";

  const IDLE_CLOSE_MS = 10 * 60 * 1000;
  const IDLE_CHECK_MS = 60 * 1000;
  // Yanıt sınırı (8 sn) worker'dadır; burada üretim en geç 20 sn'de kesilir ki geç biten iş
  // önbelleğe yazılabilsin ama model boşuna çalışmasın.
  const MAX_TIMEOUT_MS = 20000;
  const MAX_TRANSLATORS = 4;
  const MAX_BASE_SESSIONS = 2;
  const LIMITS = { text: 2000, word: 100, sentence: 400, meaning: 400, example: 300, examples: 2 };

  const LANG_RE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

  // Google'ın kullandığı bazı kodlar BCP 47 karşılığından farklı.
  const BCP47 = { "zh-CN": "zh", "zh-TW": "zh-Hant", iw: "he", jw: "jv" };

  const RESPONSE_SCHEMA = {
    type: "object",
    properties: {
      meaning: { type: "string" },
      examples: { type: "array", maxItems: 2, items: { type: "string" } }
    },
    required: ["meaning", "examples"],
    additionalProperties: false
  };

  let lastActivity = Date.now();
  let busy = 0;

  function coded(code, message) {
    const err = new Error(message || code);
    err.code = code;
    return err;
  }

  const isLang = (v) => typeof v === "string" && v.length <= 20 && LANG_RE.test(v);
  const toBcp47 = (code) => BCP47[code] ?? code;
  const baseLang = (code) => code.toLowerCase().split("-")[0];

  function languageName(code) {
    try {
      return new Intl.DisplayNames(["en"], { type: "language" }).of(code) || code;
    } catch {
      return code;
    }
  }

  // ---------------------------------------------------------------- Translator API

  const translators = new Map();

  function getTranslator(from, to) {
    const key = `${from}|${to}`;
    let entry = translators.get(key);
    if (entry) {
      translators.delete(key);
      translators.set(key, entry);
      return entry;
    }
    entry = (async () => {
      if (!("Translator" in self)) throw coded("translator-unavailable");
      const options = { sourceLanguage: from, targetLanguage: to };
      // İndirme kullanıcı hareketi ister ve yalnızca popup'tan başlatılır; burada asla tetiklenmez.
      if ((await Translator.availability(options)) !== "available") throw coded("translator-unavailable");
      return Translator.create(options);
    })();
    entry.catch(() => { if (translators.get(key) === entry) translators.delete(key); });
    translators.set(key, entry);
    while (translators.size > MAX_TRANSLATORS) {
      const [oldKey, old] = translators.entries().next().value;
      translators.delete(oldKey);
      old.then((t) => t.destroy?.(), () => {});
    }
    return entry;
  }

  async function translate(msg) {
    if (typeof msg.text !== "string" || !msg.text.trim() || msg.text.length > LIMITS.text) throw coded("bad-request");
    if (!isLang(msg.from) || !isLang(msg.to)) throw coded("bad-request");
    const translator = await getTranslator(toBcp47(msg.from), toBcp47(msg.to));
    const translation = await translator.translate(msg.text.trim());
    if (typeof translation !== "string" || !translation.trim()) throw coded("translator-error");
    return { translation: translation.trim() };
  }

  // ---------------------------------------------------------------- Prompt API

  const baseSessions = new Map();

  function sessionOptions(lang) {
    return {
      expectedInputs: [{ type: "text", languages: [...new Set(["en", lang])] }],
      expectedOutputs: [{ type: "text", languages: [lang] }]
    };
  }

  async function modelAvailability(options) {
    try {
      return await LanguageModel.availability(options);
    } catch {
      return "unavailable";
    }
  }

  function systemPrompt(lang) {
    const name = languageName(lang);
    return (
      `You are a concise dictionary assistant for people learning ${name}. ` +
      `You get a word and the sentence it appears in. Answer only in ${name}, in simple everyday words. ` +
      `"meaning": one short sentence explaining what the word means in that sentence. ` +
      `"examples": exactly 2 short, natural, everyday sentences (12 words or fewer each) that use the word. ` +
      `Return JSON only.`
    );
  }

  function getBaseSession(lang) {
    let entry = baseSessions.get(lang);
    if (entry) {
      baseSessions.delete(lang);
      baseSessions.set(lang, entry);
      return entry;
    }
    entry = (async () => {
      if (!("LanguageModel" in self)) throw coded("ai-unavailable");
      const options = sessionOptions(lang);
      const status = await modelAvailability(options);
      if (status !== "available") {
        // Model hazır ama bu dil için değilse sorun cihaz değil, dil desteğidir.
        const general = status === "unavailable" ? await modelAvailability() : status;
        throw coded(general === "available" ? "ai-unsupported-lang" : "ai-unavailable");
      }
      return LanguageModel.create({
        ...options,
        initialPrompts: [{ role: "system", content: systemPrompt(lang) }]
      });
    })();
    entry.catch(() => { if (baseSessions.get(lang) === entry) baseSessions.delete(lang); });
    baseSessions.set(lang, entry);
    while (baseSessions.size > MAX_BASE_SESSIONS) {
      const [oldLang, old] = baseSessions.entries().next().value;
      baseSessions.delete(oldLang);
      old.then((s) => s.destroy?.(), () => {});
    }
    return entry;
  }

  function abortable(promise, signal) {
    return new Promise((resolve, reject) => {
      const onAbort = () => reject(coded("ai-timeout"));
      if (signal.aborted) return onAbort();
      signal.addEventListener("abort", onAbort, { once: true });
      promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
    });
  }

  function parseAnswer(raw) {
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      throw coded("ai-error", "Model geçersiz JSON döndürdü");
    }
    const meaning = typeof data?.meaning === "string" ? data.meaning.replace(/\s+/g, " ").trim().slice(0, LIMITS.meaning) : "";
    if (!meaning) throw coded("ai-error", "Model boş yanıt döndürdü");
    const examples = (Array.isArray(data.examples) ? data.examples : [])
      .filter((e) => typeof e === "string")
      .map((e) => e.replace(/\s+/g, " ").trim().slice(0, LIMITS.example))
      .filter(Boolean)
      .slice(0, LIMITS.examples);
    return { meaning, examples };
  }

  async function aiWord(msg) {
    if (typeof msg.word !== "string" || !msg.word.trim() || msg.word.length > LIMITS.word) throw coded("ai-error", "bad-request");
    if (!isLang(msg.lang)) throw coded("ai-unsupported-lang");
    const word = msg.word.trim();
    const sentence = typeof msg.sentence === "string" ? msg.sentence.replace(/\s+/g, " ").trim().slice(0, LIMITS.sentence) : "";
    const lang = baseLang(toBcp47(msg.lang));
    const budget = Number.isFinite(msg.timeoutMs) ? Math.min(Math.max(msg.timeoutMs, 500), MAX_TIMEOUT_MS) : MAX_TIMEOUT_MS;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), budget);
    let session = null;
    try {
      // Temel oturumun hazırlanması iptal edilmez: bu istek zaman aşımına uğrasa da sıradaki için ısınmış olur.
      const base = await abortable(getBaseSession(lang), controller.signal);
      try {
        session = await base.clone({ signal: controller.signal });
      } catch (err) {
        if (!controller.signal.aborted && baseSessions.get(lang)) baseSessions.delete(lang);
        throw err;
      }
      const prompt = sentence ? `Word: ${word}\nSentence: ${sentence}` : `Word: ${word}`;
      const raw = await session.prompt(prompt, { responseConstraint: RESPONSE_SCHEMA, signal: controller.signal });
      return parseAnswer(raw);
    } catch (err) {
      if (controller.signal.aborted || err?.name === "AbortError") throw coded("ai-timeout");
      if (err?.code) throw err;
      if (err?.name === "NotSupportedError") throw coded("ai-unsupported-lang");
      console.warn(LOG, err);
      throw coded("ai-error", String(err?.message || err).slice(0, 200));
    } finally {
      clearTimeout(timer);
      try { session?.destroy(); } catch { /* zaten yok edilmiş */ }
    }
  }

  async function aiWarm(msg) {
    if (!isLang(msg.lang)) return {};
    try {
      await getBaseSession(baseLang(toBcp47(msg.lang)));
    } catch { /* model hazır değilse hiçbir şey yapılmaz */ }
    return {};
  }

  // ---------------------------------------------------------------- mesajlar + boşta kapanma

  const handlers = { translate, aiWord, aiWarm };

  async function handle(msg) {
    lastActivity = Date.now();
    busy++;
    try {
      return { ok: true, ...(await handlers[msg.type](msg)) };
    } catch (err) {
      return { ok: false, code: typeof err?.code === "string" ? err.code : "ai-error", error: String(err?.message || "").slice(0, 200) };
    } finally {
      busy--;
      lastActivity = Date.now();
    }
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg === null || typeof msg !== "object" || msg.target !== "offscreen") return false;
    // Yalnızca service worker konuşabilir; içerik betikleri (sender.tab dolu) buraya ulaşamamalı.
    if (sender?.id !== chrome.runtime.id || sender.tab || !Object.hasOwn(handlers, msg.type)) {
      sendResponse({ ok: false, code: "ai-error", error: "bad-request" });
      return false;
    }
    handle(msg).then(sendResponse);
    return true;
  });

  function destroyAll() {
    for (const entry of [...translators.values(), ...baseSessions.values()]) {
      entry.then((x) => x.destroy?.(), () => {});
    }
    translators.clear();
    baseSessions.clear();
  }

  // Worker uyuduğunda zamanlayıcıları kaybolur; boşta kalma süresini bu yüzden belge kendisi ölçer.
  setInterval(() => {
    if (busy > 0 || Date.now() - lastActivity < IDLE_CLOSE_MS) return;
    destroyAll();
    chrome.runtime.sendMessage({ target: "worker", type: "offscreenIdle" }).catch(() => {});
  }, IDLE_CHECK_MS);
})();
