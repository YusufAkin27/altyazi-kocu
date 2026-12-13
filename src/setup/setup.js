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

  const LANG_NAMES = {
    tr: "Türkçe", en: "İngilizce", de: "Almanca", fr: "Fransızca", es: "İspanyolca", it: "İtalyanca",
    pt: "Portekizce", ru: "Rusça", ar: "Arapça", ja: "Japonca", ko: "Korece",
    "zh-CN": "Çince (Basitleştirilmiş)", nl: "Felemenkçe", pl: "Lehçe", az: "Azerbaycanca"
  };
  const ENGLISH_NAMES = { en: "English", ja: "Japanese", es: "Spanish", de: "German", fr: "French" };

  // Chrome belgelerine göre Prompt API'nin kabul ettiği diller (prompt-api sayfası).
  const PROMPT_LANGS = ["en", "ja", "es", "de", "fr"];

  // Sözleşme 0.13 eşikleri.
  const TRANSLATOR_WARM_MAX = 400;
  const PROMPT_WARM_MAX = 6000;
  const PROMPT_TIMEOUT = 30000;

  const SENTENCES = {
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
    "zh-CN": ["我从来没有见过这样的东西。", "你能告诉我她去哪儿了吗？"],
    nl: ["Ik heb nog nooit zoiets gezien.", "Kun je me vertellen waar ze heen is gegaan?"],
    pl: ["Nigdy czegoś takiego nie widziałem.", "Możesz mi powiedzieć, dokąd poszła?"],
    az: ["Mən heç vaxt belə bir şey görməmişəm.", "Onun hara getdiyini deyə bilərsən?"],
    tr: ["Daha önce hiç böyle bir şey görmemiştim.", "Onun nereye gittiğini söyleyebilir misin?"]
  };
  const WORDS = {
    en: [["stubborn", "He is too stubborn to listen."], ["borrow", "Can I borrow your pen?"]],
    de: [["stur", "Er ist zu stur, um zuzuhören."], ["leihen", "Kann ich mir deinen Stift leihen?"]],
    fr: [["têtu", "Il est trop têtu pour écouter."], ["emprunter", "Je peux emprunter ton stylo ?"]],
    es: [["terco", "Es demasiado terco para escuchar."], ["prestar", "¿Me puedes prestar tu bolígrafo?"]],
    ja: [["頑固", "彼は頑固で人の話を聞かない。"], ["借りる", "ペンを借りてもいいですか。"]]
  };

  // 0.10'daki aiWord isteğiyle aynı biçim: kaynak dilde kısa JSON (anlam + 2 örnek).
  const RESPONSE_SCHEMA = {
    type: "object",
    properties: {
      meaning: { type: "string" },
      examples: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 2 }
    },
    required: ["meaning", "examples"],
    additionalProperties: false
  };

  const $ = (id) => document.getElementById(id);
  const runBtn = $("run");

  let settings = { ...DEFAULT_SETTINGS };
  let busy = false;
  // state: checking | absent | unavailable | lang | same | downloadable | downloading | available
  const tr = { state: "checking", instance: null };
  const lm = { state: "checking", base: null, options: undefined };
  let result = null;

  /* ---------- yardımcılar ---------- */

  const langName = (code) => LANG_NAMES[code] ?? String(code);
  const deviceLang = (code) => (code === "zh-CN" ? "zh" : String(code));
  const installable = (s) => s === "downloadable" || s === "downloading" || s === "available";

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function fmtMs(ms) {
    if (ms == null || !Number.isFinite(ms)) return "";
    return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1).replace(".", ",")} sn`;
  }

  function mergeSettings(stored) {
    return { ...DEFAULT_SETTINGS, ...(stored && typeof stored === "object" ? stored : {}) };
  }

  async function patchSettings(patch) {
    const got = await chrome.storage.local.get("settings");
    settings = { ...mergeSettings(got.settings), ...patch };
    await chrome.storage.local.set({ settings });
  }

  /* ---------- adım görünümü ---------- */

  function setStep(id, state, status) {
    const li = $("step-" + id);
    li.dataset.state = state;
    li.querySelector(".step-status").textContent = status ?? "";
    const retry = li.querySelector(".btn-retry");
    if (retry) retry.hidden = state !== "error";
    if (state !== "running") setProgress(id, null);
  }

  function setBody(id, ...nodes) {
    $("step-" + id).querySelector(".step-body").replaceChildren(...nodes.filter(Boolean));
  }

  function setProgress(id, value) {
    const bar = $("step-" + id).querySelector("progress");
    if (!bar) return;
    bar.hidden = value == null;
    if (value != null) bar.value = value;
  }

  function line(label, value, className) {
    const p = el("p");
    p.append(label + " ");
    p.append(el("strong", className, value));
    return p;
  }

  /* ---------- 1. uygunluk ---------- */

  function lmOptions() {
    const lang = deviceLang(settings.learnLang);
    return {
      expectedInputs: [{ type: "text", languages: [lang] }],
      expectedOutputs: [{ type: "text", languages: [lang] }]
    };
  }

  async function readAvailability() {
    const known = ["unavailable", "downloadable", "downloading", "available"];

    if (!("Translator" in self)) {
      tr.state = "absent";
    } else if (deviceLang(settings.learnLang) === deviceLang(settings.targetLang)) {
      tr.state = "same";
    } else {
      try {
        const s = await self.Translator.availability({
          sourceLanguage: deviceLang(settings.learnLang),
          targetLanguage: deviceLang(settings.targetLang)
        });
        tr.state = known.includes(s) ? s : "unavailable";
      } catch {
        tr.state = "unavailable";
      }
    }

    if (!("LanguageModel" in self)) {
      lm.state = "absent";
    } else if (!PROMPT_LANGS.includes(deviceLang(settings.learnLang))) {
      // Desteklenmeyen dilde model indirilse de kelime yardımcısı çalışmaz; boşuna indirtme.
      lm.state = "lang";
    } else {
      lm.options = lmOptions();
      try {
        const s = await self.LanguageModel.availability(lm.options);
        lm.state = known.includes(s) ? s : "unavailable";
      } catch {
        lm.state = "unavailable";
      }
    }
  }

  function describeState(s) {
    switch (s) {
      case "available": return "kurulu";
      case "downloadable": return "indirilecek";
      case "downloading": return "indirme sürüyor";
      case "same": return "gerekmiyor (iki dil aynı)";
      case "lang": return "bu dilde çalışmıyor";
      case "absent": return "bu Chrome sürümünde yok";
      default: return "bu cihazda desteklenmiyor";
    }
  }

  function renderCheck(bodyOnly) {
    const nodes = [
      line(`Cihaz içi çeviri (${langName(settings.learnLang)} → ${langName(settings.targetLang)}):`, describeState(tr.state)),
      line("Kelime yardımcısı (Gemini Nano):", describeState(lm.state))
    ];
    if (tr.state === "unavailable") {
      nodes.push(el("p", "", "Chrome bu dil çifti için cihaz içi çeviri sunmuyor. Altyazı çevirisi Google ile yapılmaya devam eder."));
    }
    if (lm.state === "lang") {
      nodes.push(el("p", "", `Gemini Nano şu an yalnızca İngilizce, Japonca, İspanyolca, Almanca ve Fransızca çalışıyor. Öğrendiğin dil ${langName(settings.learnLang)} olduğu için kelime yardımcısı kullanılamaz ve model indirilmez. Kelime kartındaki çeviri ve sözlük bilgileri bundan etkilenmez.`));
    }
    if (tr.state === "absent" || lm.state === "absent") {
      nodes.push(el("p", "", "Bu Chrome sürümü cihaz içi AI API'lerinin tümünü sunmuyor. Masaüstünde Chrome 138 ya da daha yenisi gerekir."));
    }
    if (lm.state === "unavailable") {
      nodes.push(el("p", "", "Chrome, Gemini Nano'yu bu bilgisayarda çalıştıramıyor. Chrome'un belgelerindeki gereksinimler:"));
      const ul = el("ul", "needs");
      for (const t of [
        "Windows 10 ya da 11, macOS 13 ve üstü, Linux ya da Chromebook Plus",
        "Chrome profilinin bulunduğu diskte en az 22 GB boş alan",
        "4 GB'tan fazla ekran belleği olan bir ekran kartı ya da en az 16 GB RAM ve 4 çekirdekli işlemci",
        "İlk indirme için kotasız internet bağlantısı"
      ]) ul.append(el("li", "", t));
      nodes.push(ul);
    }
    setBody("check", ...nodes);

    const usable = [tr.state, lm.state].filter(installable).length;
    setStep("check", usable ? "done" : "error", usable === 2 ? "Uygun" : usable === 1 ? "Kısmen uygun" : "Uygun değil");

    if (bodyOnly) return;
    renderInstallStep("pack", tr.state, "Dil paketi");
    renderInstallStep("model", lm.state, "Model");
  }

  function renderInstallStep(id, state, noun) {
    if (state === "available") {
      setStep(id, "done", "Kurulu");
      setBody(id);
    } else if (installable(state)) {
      setStep(id, "idle", state === "downloading" ? "İndirme sürüyor" : "İndirilecek");
      setBody(id);
    } else {
      setStep(id, "skip", "Atlanıyor");
      setBody(id, el("p", "", `${noun} bu kurulumda yok: ${describeState(state)}.`));
    }
  }

  function renderRunButton() {
    const any = installable(tr.state) || installable(lm.state);
    const allReady = [tr.state, lm.state].filter(installable).every((s) => s === "available");
    runBtn.disabled = busy || !any;
    runBtn.textContent = busy ? "Kurulum sürüyor" : any && allReady ? "Hız testini yeniden çalıştır" : "Kur ve optimize et";
    $("run-note").textContent = any
      ? "İndirme bitene kadar bu sekmeyi açık tut. Sekme kapanırsa indirme Chrome'da sürebilir, ama hız testi ve otomatik ayar yapılmaz."
      : "Bu bilgisayarda kurulabilecek bir cihaz içi model yok. Altyazı Koçu, Google çevirisiyle eskisi gibi çalışır.";
  }

  function renderPair() {
    const p = $("pair");
    p.replaceChildren(`${langName(settings.learnLang)} altyazıdan ${langName(settings.targetLang)} çeviriye göre kurulur.`);
    p.append(el("small", "", "Dilleri eklenti penceresinin Genel sekmesinden değiştirebilirsin."));
  }

  async function refresh() {
    renderPair();
    setStep("check", "running", "Denetleniyor");
    await readAvailability();
    renderCheck();
    if (!result) {
      setStep("bench", "idle", "");
      setStep("tune", "idle", "");
    }
    renderRunButton();
  }

  /* ---------- 2 ve 3. indirme ---------- */

  function makeMonitor(id) {
    return (m) => {
      m.addEventListener("downloadprogress", (e) => {
        const loaded = Number(e.loaded);
        const total = Number(e.total);
        if (!Number.isFinite(loaded)) return;
        // Belgelerde e.loaded 0–1 arası kesir; bayt gelirse (total > 1) orana çevrilir.
        const bytes = Number.isFinite(total) && total > 1;
        const frac = Math.min(1, Math.max(0, bytes ? loaded / total : loaded));
        setProgress(id, frac);
        const size = bytes ? ` (${Math.round(loaded / 1048576)} / ${Math.round(total / 1048576)} MB)` : "";
        setStep(id, "running", `İndiriliyor %${Math.round(frac * 100)}${size}`);
        setProgress(id, frac);
      });
    };
  }

  function downloadError(err) {
    const name = err?.name ? ` (${err.name})` : "";
    return err?.name === "NotAllowedError"
      ? "Chrome indirmeyi başlatmadı; indirme yalnızca düğmeye basıldığında başlayabilir. “Yeniden dene”ye bas."
      : `İndirme tamamlanamadı${name}. İnternet bağlantını ve boş disk alanını denetleyip yeniden dene.`;
  }

  // create() çağrıları tıklamayla aynı anda yapılmalı: bu işlevlerde ilk await'ten önce create() gelir.
  async function startPack() {
    if (!installable(tr.state)) return;
    const wasReady = tr.state === "available";
    let pending;
    try {
      pending = self.Translator.create({
        sourceLanguage: deviceLang(settings.learnLang),
        targetLanguage: deviceLang(settings.targetLang),
        monitor: makeMonitor("pack")
      });
    } catch (err) {
      pending = Promise.reject(err);
    }
    setStep("pack", "running", wasReady ? "Hazırlanıyor" : "İndiriliyor");
    setBody("pack");
    try {
      tr.instance = await pending;
      tr.state = "available";
      setStep("pack", "done", wasReady ? "Kurulu" : "Kuruldu");
    } catch (err) {
      tr.instance = null;
      setStep("pack", "error", "Başarısız");
      setBody("pack", el("p", "err", downloadError(err)));
    }
  }

  function systemPrompt() {
    const lang = ENGLISH_NAMES[deviceLang(settings.learnLang)] ?? "English";
    return `You are a concise vocabulary tutor for language learners. Always answer in ${lang}. Reply only with JSON.`;
  }

  async function startModel() {
    if (!installable(lm.state)) return;
    const wasReady = lm.state === "available";
    let pending;
    try {
      pending = self.LanguageModel.create({
        ...(lm.options ?? {}),
        initialPrompts: [{ role: "system", content: systemPrompt() }],
        monitor: makeMonitor("model")
      });
    } catch (err) {
      pending = Promise.reject(err);
    }
    setStep("model", "running", wasReady ? "Hazırlanıyor" : "İndiriliyor");
    setBody("model", wasReady ? null : el("p", "", "Model birkaç GB olabilir; bağlantı hızına göre dakikalar sürebilir."));
    try {
      lm.base = await pending;
      lm.state = "available";
      setStep("model", "done", wasReady ? "Kurulu" : "Kuruldu");
      setBody("model");
    } catch (err) {
      lm.base = null;
      setStep("model", "error", "Başarısız");
      setBody("model", el("p", "err", downloadError(err)));
    }
  }

  /* ---------- 4. hız testi ---------- */

  function wordPrompt([word, sentence]) {
    const lang = ENGLISH_NAMES[deviceLang(settings.learnLang)] ?? "English";
    return `Word: "${word}"\nSentence: "${sentence}"\n` +
      `In ${lang}: explain in one short sentence what the word means in this sentence, ` +
      `then give 2 short everyday example sentences (at most 12 words each) that use the word. ` +
      `Return JSON with "meaning" and "examples".`;
  }

  async function timedPrompt(pair) {
    const session = await lm.base.clone();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROMPT_TIMEOUT);
    try {
      const t0 = performance.now();
      const raw = await session.prompt(wordPrompt(pair), {
        responseConstraint: RESPONSE_SCHEMA,
        signal: controller.signal
      });
      const ms = performance.now() - t0;
      const data = JSON.parse(raw);
      if (typeof data?.meaning !== "string" || !Array.isArray(data.examples)) throw new Error("bad-shape");
      return ms;
    } finally {
      clearTimeout(timer);
      try { session.destroy(); } catch { /* zaten kapanmış */ }
    }
  }

  async function runBench() {
    const out = { translatorColdMs: null, translatorMs: null, promptColdMs: null, promptWarmMs: null,
      translatorError: "", promptError: "" };
    result = out;
    if (!tr.instance && !lm.base) {
      setStep("bench", "skip", "Atlanıyor");
      setBody("bench", el("p", "", "Ölçülecek kurulu bir model yok."));
      return;
    }
    setStep("bench", "running", "Ölçülüyor");
    setBody("bench", el("p", "", "Gerçek birer istek gönderiliyor; model ilk kez yüklenirken bu adım bir dakikaya yakın sürebilir."));

    if (tr.instance) {
      const [first, second] = SENTENCES[settings.learnLang] ?? SENTENCES.en;
      try {
        let t0 = performance.now();
        await tr.instance.translate(first);
        out.translatorColdMs = performance.now() - t0;
        t0 = performance.now();
        await tr.instance.translate(second);
        out.translatorMs = performance.now() - t0;
      } catch (err) {
        out.translatorError = `Çeviri denemesi başarısız oldu${err?.name ? ` (${err.name})` : ""}.`;
      }
    }

    if (lm.base) {
      const pairs = WORDS[deviceLang(settings.learnLang)] ?? WORDS.en;
      try {
        out.promptColdMs = await timedPrompt(pairs[0]);
        out.promptWarmMs = await timedPrompt(pairs[1]);
      } catch (err) {
        out.promptError = err?.name === "AbortError"
          ? `Model ${PROMPT_TIMEOUT / 1000} saniye içinde yanıt vermedi.`
          : err instanceof SyntaxError || err?.message === "bad-shape"
            ? "Model beklenen biçimde yanıt vermedi."
            : `Model isteği başarısız oldu${err?.name ? ` (${err.name})` : ""}.`;
      }
    }

    const dl = el("dl", "facts");
    const fact = (label, value, hint) => {
      dl.append(el("dt", "", label));
      const dd = el("dd", "", value + " ");
      if (hint) dd.append(el("small", "", hint));
      dl.append(dd);
    };
    if (out.translatorMs != null) {
      fact("Cümle çevirisi", fmtMs(out.translatorMs), `ilk istek ${fmtMs(out.translatorColdMs)}`);
    }
    if (out.promptColdMs != null) fact("Kelime açıklaması, ilk istek", fmtMs(out.promptColdMs), "model belleğe yüklenirken");
    if (out.promptWarmMs != null) fact("Kelime açıklaması, sonraki istek", fmtMs(out.promptWarmMs), "");
    const nodes = [dl.children.length ? dl : null];
    if (out.translatorError) nodes.push(el("p", "err", out.translatorError));
    if (out.promptError) nodes.push(el("p", "err", out.promptError));
    setBody("bench", ...nodes);
    const failed = Boolean(out.translatorError || out.promptError);
    setStep("bench", failed ? "error" : "done", failed ? "Eksik ölçüm" : "Ölçüldü");
  }

  /* ---------- 5. otomatik ayar ---------- */

  async function tune() {
    const r = result ?? {};
    const deviceOk = tr.state === "available" && r.translatorMs != null && r.translatorMs <= TRANSLATOR_WARM_MAX;
    const aiOk = lm.state === "available" && r.promptWarmMs != null && r.promptWarmMs <= PROMPT_WARM_MAX;
    setStep("tune", "running", "Yazılıyor");
    try {
      await patchSettings({ translationEngine: deviceOk ? "device" : "google", aiEnabled: aiOk });
      await chrome.storage.local.set({
        aiBench: {
          at: Date.now(),
          translatorMs: r.translatorMs == null ? null : Math.round(r.translatorMs),
          promptColdMs: r.promptColdMs == null ? null : Math.round(r.promptColdMs),
          promptWarmMs: r.promptWarmMs == null ? null : Math.round(r.promptWarmMs),
          learnLang: settings.learnLang,
          targetLang: settings.targetLang
        }
      });
    } catch {
      setStep("tune", "error", "Yazılamadı");
      setBody("tune", el("p", "err", "Ayarlar kaydedilemedi. Sayfayı yenileyip yeniden dene."));
      return;
    }

    const nodes = [];
    if (deviceOk) {
      nodes.push(line("Çeviri motoru:", "Cihaz içi", "ok"));
      nodes.push(el("p", "", `Cümle çevirisi ${fmtMs(r.translatorMs)} sürdü; altyazılar internet beklemeden çevrilecek.`));
    } else {
      nodes.push(line("Çeviri motoru:", "Google", "ok"));
      nodes.push(el("p", "", tr.state !== "available"
        ? "Cihaz içi çeviri paketi kurulu değil."
        : r.translatorMs == null
          ? "Cihaz içi çeviri ölçülemedi."
          : `Cihaz içi çeviri ${fmtMs(r.translatorMs)} sürdü; ${TRANSLATOR_WARM_MAX} ms sınırının üstünde olduğu için altyazıyı geciktirirdi.`));
    }
    if (aiOk) {
      nodes.push(line("Kelime kartında AI açıklaması:", "Açık", "ok"));
      nodes.push(el("p", "", `Model ${fmtMs(r.promptWarmMs)} içinde yanıt verdi. Yalnızca bir kelime kartı açtığında çalışır.`));
    } else {
      nodes.push(line("Kelime kartında AI açıklaması:", "Kapalı", "ok"));
      nodes.push(el("p", "", lm.state !== "available"
        ? "Kelime yardımcısı modeli kurulu değil."
        : r.promptWarmMs == null
          ? "Modelin hızı ölçülemedi."
          : `Bu cihazda AI yanıtları yavaş (${fmtMs(r.promptWarmMs)}); istersen yine de açabilirsin.`));
    }
    setBody("tune", ...nodes);
    setStep("tune", "done", "Ayarlandı");
    renderManual();
  }

  function renderManual() {
    // Elle açma yalnızca model kuruluyken ve otomatik ayar kapalı bıraktığında anlamlı.
    const tuned = $("step-tune").dataset.state === "done";
    const show = tuned && lm.state === "available" && (!settings.aiEnabled || $("manual-ai").dataset.shown === "1");
    $("manual-ai").hidden = !show;
    if (show) $("manual-ai").dataset.shown = "1";
    $("aiEnabled").checked = Boolean(settings.aiEnabled);
  }

  /* ---------- akış ---------- */

  async function guarded(fn) {
    if (busy) return;
    busy = true;
    renderRunButton();
    try {
      await fn();
    } finally {
      busy = false;
      // İndirmeler bittiyse 1. adımdaki "indirilecek" yazısı eskimiş olur.
      renderCheck(true);
      renderRunButton();
    }
  }

  function destroyInstances() {
    try { tr.instance?.destroy?.(); } catch { /* yok say */ }
    try { lm.base?.destroy?.(); } catch { /* yok say */ }
    tr.instance = null;
    lm.base = null;
  }

  function runAll() {
    return guarded(async () => {
      delete $("manual-ai").dataset.shown;
      // İki indirme de tıklamayla birlikte başlatılır; kullanıcı hareketi birkaç saniyede geçersizleşir.
      const pack = tr.instance ? null : startPack();
      const model = lm.base ? null : startModel();
      await pack;
      await model;
      await runBench();
      await tune();
    });
  }

  function retry(which) {
    return guarded(async () => {
      if (which === "pack") await startPack();
      if (which === "model") await startModel();
      if (which === "bench") {
        const pack = tr.instance ? null : startPack();
        const model = lm.base ? null : startModel();
        await pack;
        await model;
      }
      await runBench();
      await tune();
    });
  }

  function renderCache(cache) {
    const n = cache && typeof cache === "object" ? Object.keys(cache).length : 0;
    $("cache-count").textContent = String(n);
    $("clear-cache").disabled = n === 0;
  }

  function bind() {
    runBtn.addEventListener("click", runAll);
    for (const btn of document.querySelectorAll("[data-retry]")) {
      btn.addEventListener("click", () => retry(btn.dataset.retry));
    }
    $("aiEnabled").addEventListener("change", () => {
      patchSettings({ aiEnabled: $("aiEnabled").checked }).catch(() => {});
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

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.lookupCache) renderCache(changes.lookupCache.newValue);
      if (changes.settings) {
        const before = settings;
        settings = mergeSettings(changes.settings.newValue);
        renderManual();
        const langChanged = before.learnLang !== settings.learnLang || before.targetLang !== settings.targetLang;
        if (langChanged && !busy) {
          destroyInstances();
          result = null;
          refresh();
        }
      }
    });
    window.addEventListener("pagehide", destroyInstances);
  }

  function showLastBench(b) {
    if (!b || typeof b !== "object" || result) return;
    if (b.learnLang !== settings.learnLang || b.targetLang !== settings.targetLang) return;
    const parts = [];
    if (fmtMs(b.translatorMs)) parts.push(`çeviri ${fmtMs(b.translatorMs)}`);
    if (fmtMs(b.promptWarmMs)) parts.push(`kelime açıklaması ${fmtMs(b.promptWarmMs)}`);
    if (!parts.length) return;
    const when = Number.isFinite(b.at)
      ? new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "long", year: "numeric" }).format(b.at)
      : "";
    setBody("bench", el("p", "", `Son ölçüm${when ? ` (${when})` : ""}: ${parts.join(", ")}.`));
  }

  async function init() {
    bind();
    let got = {};
    try {
      got = await chrome.storage.local.get(["settings", "lookupCache", "aiBench"]);
    } catch {
      // depo okunamadıysa varsayılanlarla devam
    }
    settings = mergeSettings(got.settings);
    renderCache(got.lookupCache);
    await refresh();
    showLastBench(got.aiBench);
  }

  init();
})();
