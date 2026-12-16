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

  // Çevirideki bir sözcüğün kaynak satırdaki karşılığı. İstem service worker'da kurulur.
  async function aiAlign(msg) {
    if (!Array.isArray(msg.messages) || msg.messages.length < 2) throw coded("ai-error", "bad-request");
    if (!isLang(msg.lang)) throw coded("ai-unsupported-lang");
    if (!("LanguageModel" in self)) throw coded("ai-unavailable");
    const options = sessionOptions(baseLang(toBcp47(msg.lang)));
    const status = await modelAvailability(options);
    if (status !== "available") throw coded("ai-unavailable");

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), MAX_TIMEOUT_MS);
    let session = null;
    try {
      session = await LanguageModel.create({
        ...options,
        initialPrompts: msg.messages.slice(0, -1),
        signal: controller.signal
      });
      const raw = await session.prompt(msg.messages.at(-1).content, { responseConstraint: msg.schema, signal: controller.signal });
      return { parts: [String(JSON.parse(raw).answer ?? "")] };
    } catch (err) {
      if (controller.signal.aborted || err?.name === "AbortError") throw coded("ai-timeout");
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

  // ---------------------------------------------------------------- arka planda kurulum (0.18)

  // İndirmeyi kurulum sayfası tıklamayla başlatır; bu belge yalnızca bitmesini bekler, hızı ölçer
  // ve sonucu worker'a bildirir. Burada "downloadable" durumunda create() asla çağrılmaz.
  const SETUP_POLL_MS = 5000;
  // Sayfadaki create() çağrısından sonra durum "downloading"e bu süre içinde dönmezse indirme başlamamıştır.
  const SETUP_GRACE_MS = 60000;
  const BENCH_PROMPT_TIMEOUT_MS = 30000;
  const SETUP_STATES = ["unavailable", "downloadable", "downloading", "available"];

  const BENCH_SENTENCES = {
    en: ["I have never seen anything like this before.", "Can you tell me where she went?"],
    de: ["So etwas habe ich noch nie gesehen.", "Kannst du mir sagen, wohin sie gegangen ist?"],
    fr: ["Je n'ai jamais rien vu de pareil.", "Tu peux me dire où elle est allée ?"],
    es: ["Nunca había visto nada igual.", "¿Puedes decirme adónde fue ella?"],
    it: ["Non ho mai visto niente del genere.", "Puoi dirmi dove è andata?"],
    pt: ["Nunca vi nada assim antes.", "Você pode me dizer para onde ela foi?"],
    ru: ["Я никогда не видел ничего подобного.", "Ты можешь сказать, куда она ушла?"],
    ar: ["لم أرَ شيئًا كهذا من قبل.", "هل يمكنك أن تخبرني أين ذهبت؟"],
    ja: ["こんなものは今まで見たことがありません。", "彼女がどこへ行ったか教えてくれますか。"],
    ko: ["이런 것은 본 적이 없어요.", "그녀가 어디로 갔는지 말해 줄 수 있어요?"],
    zh: ["我从来没有见过这样的东西。", "你能告诉我她去哪儿了吗？"],
    nl: ["Ik heb nog nooit zoiets gezien.", "Kun je me vertellen waar ze heen is gegaan?"],
    pl: ["Nigdy czegoś takiego nie widziałem.", "Możesz mi powiedzieć, dokąd poszła?"],
    az: ["Mən heç vaxt belə bir şey görməmişəm.", "Onun hara getdiyini deyə bilərsən?"],
    tr: ["Daha önce hiç böyle bir şey görmemiştim.", "Onun nereye gittiğini söyleyebilir misin?"]
  };
  const BENCH_WORDS = {
    en: [["stubborn", "He is too stubborn to listen."], ["borrow", "Can I borrow your pen?"]],
    de: [["stur", "Er ist zu stur, um zuzuhören."], ["leihen", "Kann ich mir deinen Stift leihen?"]],
    fr: [["têtu", "Il est trop têtu pour écouter."], ["emprunter", "Je peux emprunter ton stylo ?"]],
    es: [["terco", "Es demasiado terco para escuchar."], ["prestar", "¿Me puedes prestar tu bolígrafo?"]],
    ja: [["頑固", "彼は頑固で人の話を聞かない。"], ["借りる", "ペンを借りてもいいですか。"]]
  };

  let setupJob = null;

  // job verilirse bekleme job.wake() ile erken bitirilebilir.
  function pause(ms, signal, job) {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", done);
        if (job) job.wake = null;
        resolve();
      };
      const timer = setTimeout(done, ms);
      signal.addEventListener("abort", done, { once: true });
      if (job) job.wake = done;
    });
  }

  async function translatorState(src, dst) {
    if (!("Translator" in self)) return "absent";
    if (src === dst) return "same";
    try {
      const s = await Translator.availability({ sourceLanguage: src, targetLanguage: dst });
      return SETUP_STATES.includes(s) ? s : "unavailable";
    } catch {
      return "unavailable";
    }
  }

  async function modelState(lang) {
    if (!("LanguageModel" in self)) return "absent";
    const s = await modelAvailability(sessionOptions(lang));
    if (s !== "unavailable") return SETUP_STATES.includes(s) ? s : "unavailable";
    // Model var ama bu dilde çalışmıyorsa beklemenin anlamı yok.
    return (await modelAvailability()) === "unavailable" ? "unavailable" : "lang";
  }

  async function benchPrompt(base, [word, sentence], signal) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), BENCH_PROMPT_TIMEOUT_MS);
    const onAbort = () => controller.abort();
    signal.addEventListener("abort", onAbort, { once: true });
    let session = null;
    try {
      session = await base.clone({ signal: controller.signal });
      const t0 = performance.now();
      // 0.10'daki kelime isteğinin aynısı: aynı temel oturum, aynı istem biçimi, aynı şema.
      const raw = await session.prompt(`Word: ${word}\nSentence: ${sentence}`, {
        responseConstraint: RESPONSE_SCHEMA,
        signal: controller.signal
      });
      const ms = performance.now() - t0;
      parseAnswer(raw);
      return ms;
    } catch (err) {
      if (controller.signal.aborted || err?.name === "AbortError") throw coded("timeout");
      throw coded(err?.code === "ai-error" ? "bad-answer" : "error");
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      try { session?.destroy(); } catch { /* zaten yok edilmiş */ }
    }
  }

  async function runSetup(job) {
    const { signal } = job.controller;
    const src = toBcp47(job.learnLang);
    const dst = toBcp47(job.targetLang);
    const lang = baseLang(src);
    const parts = job.parts;

    let lastReport = "";
    const report = (step) => {
      const payload = {
        id: job.id,
        step,
        translator: parts.translator.state,
        model: parts.model.state,
        translatorProgress: parts.translator.progress,
        modelProgress: parts.model.progress
      };
      const key = JSON.stringify(payload);
      if (key === lastReport || signal.aborted) return;
      lastReport = key;
      chrome.runtime.sendMessage({ target: "worker", type: "setupProgress", ...payload }).catch(() => {});
    };

    // Yüzde için süren indirmeye bağlanmayı bir kez dener. Chrome kullanıcı hareketi isteyip
    // reddederse (beklenen) sessizce yalnızca yoklamaya güvenilir.
    const attach = (part, create) => {
      part.attached = true;
      const monitor = (m) => {
        m.addEventListener("downloadprogress", (e) => {
          const loaded = Number(e.loaded);
          const total = Number(e.total);
          if (!Number.isFinite(loaded)) return;
          const frac = Number.isFinite(total) && total > 1 ? loaded / total : loaded;
          part.progress = Math.round(Math.min(1, Math.max(0, frac)) * 100) / 100;
          if (part.state === "downloading") report("download");
        });
      };
      try {
        Promise.resolve(create(monitor)).then((x) => x?.destroy?.(), () => {});
      } catch { /* yalnızca yoklama */ }
    };

    let timedOut = false;
    for (;;) {
      const [trState, lmState] = await Promise.all([translatorState(src, dst), modelState(lang)]);
      if (signal.aborted) return;
      for (const [part, state] of [[parts.translator, trState], [parts.model, lmState]]) {
        part.state = state;
        if (state === "downloading") {
          part.idleSince = null;
        } else if (state === "downloadable") {
          part.idleSince ??= Date.now();
          if (job.resume || part.failed || Date.now() - part.idleSince >= SETUP_GRACE_MS) part.state = "stalled";
        } else if (state === "available") {
          part.progress = 1;
        }
      }
      if (parts.translator.state === "downloading" && !parts.translator.attached) {
        attach(parts.translator, (monitor) => Translator.create({ sourceLanguage: src, targetLanguage: dst, monitor }));
      }
      if (parts.model.state === "downloading" && !parts.model.attached) {
        attach(parts.model, (monitor) => LanguageModel.create({ ...sessionOptions(lang), monitor }));
      }
      const waiting = [parts.translator, parts.model].some((p) => p.state === "downloading" || p.state === "downloadable");
      if (!waiting) break;
      report("download");
      if (Date.now() >= job.deadline) {
        timedOut = true;
        break;
      }
      await pause(SETUP_POLL_MS, signal, job);
      if (signal.aborted) return;
    }

    report("bench");
    const result = {
      id: job.id,
      timedOut,
      resumed: job.resume === true,
      translator: parts.translator.state,
      model: parts.model.state,
      translatorColdMs: null,
      translatorMs: null,
      promptColdMs: null,
      promptWarmMs: null,
      translatorError: "",
      promptError: ""
    };

    if (parts.translator.state === "available") {
      const [first, second] = BENCH_SENTENCES[lang] ?? BENCH_SENTENCES.en;
      try {
        const translator = await getTranslator(src, dst);
        let t0 = performance.now();
        await translator.translate(first);
        result.translatorColdMs = performance.now() - t0;
        t0 = performance.now();
        await translator.translate(second);
        result.translatorMs = performance.now() - t0;
      } catch {
        result.translatorError = "error";
      }
      if (signal.aborted) return;
    }

    if (parts.model.state === "available") {
      const pairs = BENCH_WORDS[lang] ?? BENCH_WORDS.en;
      try {
        const base = await getBaseSession(lang);
        result.promptColdMs = await benchPrompt(base, pairs[0], signal);
        result.promptWarmMs = await benchPrompt(base, pairs[1], signal);
      } catch (err) {
        result.promptError = ["timeout", "bad-answer"].includes(err?.code) ? err.code : "error";
      }
      if (signal.aborted) return;
    }

    // Worker uyuyor olabilir; mesaj onu uyandırır. Onay gelene kadar birkaç kez denenir.
    for (let attempt = 0; attempt < 5 && !signal.aborted; attempt++) {
      try {
        const res = await chrome.runtime.sendMessage({ target: "worker", type: "setupDone", ...result });
        if (res?.ok === true) return;
      } catch { /* yeniden dene */ }
      await pause(2000 * (attempt + 1), signal);
    }
  }

  function cancelSetup() {
    setupJob?.controller.abort();
    setupJob = null;
  }

  async function setupRun(msg) {
    if (!isLang(msg.learnLang) || !isLang(msg.targetLang) || !Number.isFinite(msg.id) || !Number.isFinite(msg.deadline)) {
      throw coded("bad-request");
    }
    if (setupJob?.id === msg.id) return { running: true };
    cancelSetup();
    const job = {
      id: msg.id,
      learnLang: msg.learnLang,
      targetLang: msg.targetLang,
      deadline: msg.deadline,
      resume: msg.resume === true,
      controller: new AbortController(),
      wake: null,
      parts: {
        translator: { state: "checking", progress: null, idleSince: null, attached: false, failed: false },
        model: { state: "checking", progress: null, idleSince: null, attached: false, failed: false }
      }
    };
    setupJob = job;
    runSetup(job)
      .catch((err) => console.warn(LOG, err))
      .finally(() => {
        if (setupJob === job) setupJob = null;
        lastActivity = Date.now();
      });
    return { started: true };
  }

  // Kurulum sayfası kendi create() çağrısının reddedildiğini bildirdi: o parça için beklemenin anlamı yok.
  async function setupStall(msg) {
    const part = setupJob?.id === msg.id ? setupJob.parts[msg.part] : null;
    if (!part) return { known: false };
    part.failed = true;
    setupJob.wake?.();
    return { known: true };
  }

  // "AI'yi kaldır": süren kurulum iptal edilir, açık bütün oturumlar ve çevirmenler yok edilir.
  async function shutdown() {
    cancelSetup();
    const destroyed = translators.size + baseSessions.size;
    await destroyAll();
    return { destroyed };
  }

  // ---------------------------------------------------------------- mesajlar + boşta kapanma

  const handlers = { translate, aiWord, aiAlign, aiWarm, setupRun, setupStall, shutdown };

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
    const entries = [...translators.values(), ...baseSessions.values()];
    translators.clear();
    baseSessions.clear();
    return Promise.all(entries.map((entry) => entry.then((x) => x.destroy?.(), () => {})));
  }

  // Worker uyuduğunda zamanlayıcıları kaybolur; boşta kalma süresini bu yüzden belge kendisi ölçer.
  setInterval(() => {
    // Kurulum sürerken belge açık kalır; indirme saatler sürebilir.
    if (busy > 0 || setupJob || Date.now() - lastActivity < IDLE_CLOSE_MS) return;
    destroyAll();
    chrome.runtime.sendMessage({ target: "worker", type: "offscreenIdle" }).catch(() => {});
  }, IDLE_CHECK_MS);
})();
