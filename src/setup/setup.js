(() => {
  "use strict";

  // Chrome belgelerine göre Prompt API'nin kabul ettiği diller (prompt-api sayfası).
  const PROMPT_LANGS = ["en", "ja", "es", "de", "fr"];

  // Sözleşme 0.13 eşikleri (ayarları worker yazar; burada yalnızca açıklama metninde kullanılır).
  const TRANSLATOR_WARM_MAX = 400;
  const PROMPT_TIMEOUT_S = 30;

  const SETUP_IDLE = { state: "idle", step: "", translatorProgress: null, modelProgress: null, startedAt: 0, finishedAt: 0, message: "" };

  const $ = (id) => document.getElementById(id);
  const runBtn = $("run");

  let settings = { ...AK.DEFAULT_SETTINGS };
  // Arka plandaki kurulumun durumu (chrome.storage.local "aiSetup"; yalnızca worker yazar).
  let setup = { ...SETUP_IDLE };
  let lastBench = null;
  // state: checking | absent | unavailable | lang | same | downloadable | downloading | available
  const tr = { state: "checking" };
  const lm = { state: "checking", options: undefined };
  // Bu sekmenin başlattığı indirmelerin kendi ilerlemesi ve hatası (sekme açıkken daha ayrıntılı).
  const local = { pack: { frac: null, size: "", error: "" }, model: { frac: null, size: "", error: "" } };
  let starting = false;

  /* ---------- yardımcılar ---------- */

  const { langName, deviceLang, mergeSettings, el } = AK;
  const installable = (s) => s === "downloadable" || s === "downloading" || s === "available";
  const pending = (s) => s === "downloadable" || s === "downloading";
  const running = () => setup.state === "running";
  const finished = () => (setup.state === "done" || setup.state === "failed") && setup.result && typeof setup.result === "object";
  const sameLangs = (o) => o && o.learnLang === settings.learnLang && o.targetLang === settings.targetLang;

  function fmtMs(ms) {
    if (ms == null || !Number.isFinite(ms)) return "";
    return AK.fmtMs(ms);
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
    if (retry) retry.hidden = state !== "error" || running();
    if (state !== "running") setProgress(id, null);
  }

  function setBody(id, ...nodes) {
    $("step-" + id).querySelector(".step-body").replaceChildren(...nodes.filter(Boolean));
  }

  // value: null (gizli) | "busy" (belirsiz) | 0–1
  function setProgress(id, value) {
    const bar = $("step-" + id).querySelector("progress");
    if (!bar) return;
    bar.hidden = value == null;
    if (value === "busy") bar.removeAttribute("value");
    else if (value != null) bar.value = value;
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
      case "checking": return "denetleniyor";
      case "available": return "kurulu";
      case "downloadable": return "indirilecek";
      case "downloading": return "indirme sürüyor";
      case "same": return "gerekmiyor (iki dil aynı)";
      case "lang": return "bu dilde çalışmıyor";
      case "absent": return "bu Chrome sürümünde yok";
      default: return "bu cihazda desteklenmiyor";
    }
  }

  function renderCheck() {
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
        "İlk indirme için kotasız internet bağlantısı",
        "Chrome ayarlarında “Cihaz üzerinde yapay zeka” anahtarının açık olması"
      ]) ul.append(el("li", "", t));
      nodes.push(ul);
    }
    setBody("check", ...nodes);

    if (tr.state === "checking" || lm.state === "checking") return setStep("check", "running", "Denetleniyor");
    const usable = [tr.state, lm.state].filter(installable).length;
    setStep("check", usable ? "done" : "error", usable === 2 ? "Uygun" : usable === 1 ? "Kısmen uygun" : "Uygun değil");
  }

  /* ---------- 2 ve 3. indirme ---------- */

  function downloadError(err) {
    const name = err?.name ? ` (${err.name})` : "";
    return err?.name === "NotAllowedError"
      ? "Chrome indirmeyi başlatmadı; indirme yalnızca düğmeye basıldığında başlayabilir. “Yeniden dene”ye bas."
      : `İndirme tamamlanamadı${name}. İnternet bağlantını ve boş disk alanını denetleyip yeniden dene.`;
  }

  // id: "pack" | "model". Doğruluk kaynağı aiSetup'tır; bu sekmenin kendi ilerlemesi varsa yüzde ondan gelir.
  function renderInstallStep(id, pageState, noun) {
    const mine = local[id];
    const key = id === "pack" ? "translator" : "model";
    const bgState = setup[key];
    const bgProgress = setup[id === "pack" ? "translatorProgress" : "modelProgress"];

    if (running()) {
      const state = bgState && bgState !== "checking" ? bgState : pageState;
      if (mine.error && state !== "available" && state !== "downloading") {
        setStep(id, "error", "Başarısız");
        return setBody(id, el("p", "err", mine.error));
      }
      if (state === "available") {
        setStep(id, "done", "Kurulu");
        return setBody(id);
      }
      if (pending(state) || state === "checking") {
        const frac = Math.max(mine.frac ?? -1, Number.isFinite(bgProgress) ? bgProgress : -1);
        if (frac >= 0) {
          setStep(id, "running", `İndiriliyor %${Math.round(frac * 100)}${mine.size}`);
          setProgress(id, frac);
        } else {
          setStep(id, "running", state === "checking" ? "Denetleniyor" : "İndiriliyor");
          setProgress(id, "busy");
        }
        return setBody(id, id === "model" ? el("p", "", "Model birkaç GB olabilir; bağlantı hızına göre dakikalar sürebilir. Bu sekmeyi kapatsan da indirme sürer.") : null);
      }
      setStep(id, "skip", "Atlanıyor");
      return setBody(id, el("p", "", `${noun} bu kurulumda yok: ${describeState(state)}.`));
    }

    if (pageState === "available") {
      setStep(id, "done", "Chrome'da kurulu");
      setBody(id);
    } else if (pageState === "checking") {
      setStep(id, "idle", "");
      setBody(id);
    } else if (installable(pageState)) {
      const stalled = setup.state === "failed" && (bgState === "stalled" || bgState === "downloading" || bgState === "downloadable");
      if (mine.error || stalled) {
        setStep(id, "error", "Tamamlanmadı");
        setBody(id, el("p", "err", mine.error || "İndirme tamamlanmadı. İnternet bağlantını ve boş disk alanını denetleyip yeniden dene."));
      } else {
        setStep(id, "idle", pageState === "downloading" ? "İndirme sürüyor" : "İndirilecek");
        setBody(id);
      }
    } else {
      setStep(id, "skip", "Atlanıyor");
      setBody(id, el("p", "", `${noun} bu kurulumda yok: ${describeState(pageState)}.`));
    }
  }

  /* ---------- 4. hız testi ---------- */

  const BENCH_ERRORS = {
    translator: { error: "Çeviri denemesi başarısız oldu." },
    prompt: {
      timeout: `Model ${PROMPT_TIMEOUT_S} saniye içinde yanıt vermedi.`,
      "bad-answer": "Model beklenen biçimde yanıt vermedi.",
      error: "Model isteği başarısız oldu."
    }
  };

  function renderBench() {
    if (running()) {
      if (setup.step === "bench") {
        setStep("bench", "running", "Ölçülüyor");
        setBody("bench", el("p", "", "Gerçek birer istek gönderiliyor; model ilk kez yüklenirken bu adım bir dakikaya yakın sürebilir."));
      } else {
        setStep("bench", "idle", "");
        setBody("bench", el("p", "", "İndirme bitince arka planda kendiliğinden yapılır."));
      }
      return;
    }
    if (finished() && sameLangs(setup)) {
      const r = setup.result;
      const dl = el("dl", "facts");
      const fact = (label, value, hint) => {
        dl.append(el("dt", "", label));
        const dd = el("dd", "", value + " ");
        if (hint) dd.append(el("small", "", hint));
        dl.append(dd);
      };
      if (r.translatorMs != null) fact("Cümle çevirisi", fmtMs(r.translatorMs), r.translatorColdMs != null ? `ilk istek ${fmtMs(r.translatorColdMs)}` : "");
      if (r.promptColdMs != null) fact("Kelime açıklaması, ilk istek", fmtMs(r.promptColdMs), "model belleğe yüklenirken");
      if (r.promptWarmMs != null) fact("Kelime açıklaması, sonraki istek", fmtMs(r.promptWarmMs), "");
      const nodes = [dl.children.length ? dl : null];
      if (r.translatorError) nodes.push(el("p", "err", BENCH_ERRORS.translator.error));
      if (r.promptError) nodes.push(el("p", "err", BENCH_ERRORS.prompt[r.promptError] ?? BENCH_ERRORS.prompt.error));
      if (!dl.children.length && !r.translatorError && !r.promptError) {
        setStep("bench", "skip", "Atlanıyor");
        return setBody("bench", el("p", "", "Ölçülecek kurulu bir model yok."));
      }
      setBody("bench", ...nodes);
      const failed = Boolean(r.translatorError || r.promptError);
      return setStep("bench", failed ? "error" : "done", failed ? "Eksik ölçüm" : "Ölçüldü");
    }
    setStep("bench", "idle", "");
    const b = lastBench;
    const parts = [];
    if (b && typeof b === "object" && sameLangs(b)) {
      if (fmtMs(b.translatorMs)) parts.push(`çeviri ${fmtMs(b.translatorMs)}`);
      if (fmtMs(b.promptWarmMs)) parts.push(`kelime açıklaması ${fmtMs(b.promptWarmMs)}`);
    }
    if (!parts.length) return setBody("bench");
    const when = Number.isFinite(b.at)
      ? new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "long", year: "numeric" }).format(b.at)
      : "";
    setBody("bench", el("p", "", `Son ölçüm${when ? ` (${when})` : ""}: ${parts.join(", ")}.`));
  }

  /* ---------- 5. otomatik ayar ---------- */

  function renderTune() {
    const manual = $("manual-ai");
    if (!finished() || !sameLangs(setup)) {
      setStep("tune", "idle", "");
      setBody("tune", running() ? el("p", "", "Ölçüm bitince ayarlar kendiliğinden seçilir.") : null);
      manual.hidden = true;
      delete manual.dataset.shown;
      return;
    }
    const r = setup.result;
    const nodes = [];
    if (settings.translationEngine === "ai" || settings.translationEngine === "gemini") {
      nodes.push(line("Çeviri motoru:", settings.translationEngine === "ai" ? "Yerel AI (Ollama)" : "Gemini", "ok"));
      nodes.push(el("p", "", "Ayarlar'da seçtiğin AI çevirisi korundu."));
    } else if (r.engine === "device") {
      nodes.push(line("Çeviri motoru:", "Cihaz içi", "ok"));
      nodes.push(el("p", "", `Cümle çevirisi ${fmtMs(r.translatorMs)} sürdü; altyazılar internet beklemeden çevrilecek.`));
    } else {
      nodes.push(line("Çeviri motoru:", "Google", "ok"));
      nodes.push(el("p", "", r.translator !== "available"
        ? "Cihaz içi çeviri paketi kurulu değil."
        : r.translatorMs == null
          ? "Cihaz içi çeviri ölçülemedi."
          : `Cihaz içi çeviri ${fmtMs(r.translatorMs)} sürdü; ${TRANSLATOR_WARM_MAX} ms sınırının üstünde olduğu için altyazıyı geciktirirdi.`));
    }
    if (r.aiEnabled) {
      nodes.push(line("Kelime kartında AI açıklaması:", "Açık", "ok"));
      nodes.push(el("p", "", `Model ${fmtMs(r.promptWarmMs)} içinde yanıt verdi. Yalnızca bir kelime kartı açtığında çalışır.`));
    } else {
      nodes.push(line("Kelime kartında AI açıklaması:", "Kapalı", "ok"));
      nodes.push(el("p", "", r.model !== "available"
        ? "Kelime yardımcısı modeli kurulu değil."
        : r.promptWarmMs == null
          ? "Modelin hızı ölçülemedi."
          : `Bu cihazda AI yanıtları yavaş (${fmtMs(r.promptWarmMs)}); istersen yine de açabilirsin.`));
    }
    setBody("tune", ...nodes);
    setStep("tune", "done", "Ayarlandı");

    // Elle açma yalnızca model kuruluyken ve otomatik ayar kapalı bıraktığında anlamlı.
    const show = r.model === "available" && lm.state === "available" && (!r.aiEnabled || manual.dataset.shown === "1");
    manual.hidden = !show;
    if (show) manual.dataset.shown = "1";
    $("aiEnabled").checked = Boolean(settings.aiEnabled);
  }

  /* ---------- üst bölüm ---------- */

  function renderPair() {
    const p = $("pair");
    p.replaceChildren(`${langName(settings.learnLang)} altyazıdan ${langName(settings.targetLang)} çeviriye göre kurulur.`);
    const hint = el("small", "", "Dilleri ");
    const link = el("a", "", "Ayarlar");
    link.href = "../settings/settings.html#genel";
    hint.append(link, " sayfasından değiştirebilirsin.");
    p.append(hint);
  }

  function renderTop() {
    const checking = tr.state === "checking" || lm.state === "checking";
    const any = installable(tr.state) || installable(lm.state);
    const allReady = [tr.state, lm.state].filter(installable).every((s) => s === "available");
    const busy = running() || starting;
    runBtn.disabled = busy || checking || !any;
    // Dosyalar Chrome'da kurulu olsa da eklenti onları kullanmıyor olabilir ("AI'yi kaldır"dan sonra).
    const inUse = settings.aiEnabled || settings.translationEngine === "device";
    const dormant = any && allReady && !inUse && !checking;
    runBtn.textContent = busy ? "Kurulum sürüyor" : dormant ? "Etkinleştir ve optimize et" : any && allReady ? "Hız testini yeniden çalıştır" : "Kur ve optimize et";
    $("run-note").textContent = busy
      ? "Kurulum arka planda sürüyor. Bu sekmeyi kapatabilir, başka sayfalara geçebilirsin; bitince eklenti simgesinde bir işaret görünür."
      : dormant
        ? "Altyazı Koçu şu an cihaz içi AI'yi kullanmıyor. Dosyalar Chrome'da kurulu olduğu için etkinleştirmek yeniden indirme gerektirmez; yalnızca hız ölçülür ve ayarlar seçilir."
      : any || checking
        ? "Başlattıktan sonra bu sekmeyi kapatabilir, başka sayfalara geçebilirsin. İndirme, hız testi ve ayarlar arka planda tamamlanır."
        : "Bu bilgisayarda kurulabilecek bir cihaz içi model yok. Altyazı Koçu, Google çevirisiyle eskisi gibi çalışır.";

    const box = $("setup-result");
    const show = (setup.state === "done" || setup.state === "failed") && typeof setup.message === "string" && setup.message;
    box.hidden = !show;
    if (show) {
      box.className = "note setup-result " + (setup.state === "done" ? "note-info" : "note-danger");
      const span = el("span");
      span.append(el("strong", "", setup.state === "done" ? "Kurulum tamamlandı. " : "Kurulum tamamlanamadı. "), setup.message);
      box.replaceChildren(span);
    }
  }

  function render() {
    renderPair();
    renderCheck();
    renderInstallStep("pack", tr.state, "Dil paketi");
    renderInstallStep("model", lm.state, "Model");
    renderBench();
    renderTune();
    renderTop();
  }

  async function refresh() {
    await readAvailability();
    render();
  }

  /* ---------- kurulumu başlatma ---------- */

  function makeMonitor(id) {
    return (m) => {
      m.addEventListener("downloadprogress", (e) => {
        const loaded = Number(e.loaded);
        const total = Number(e.total);
        if (!Number.isFinite(loaded)) return;
        // Belgelerde e.loaded 0–1 arası kesir; bayt gelirse (total > 1) orana çevrilir.
        const bytes = Number.isFinite(total) && total > 1;
        local[id].frac = Math.min(1, Math.max(0, bytes ? loaded / total : loaded));
        local[id].size = bytes ? ` (${Math.round(loaded / 1048576)} / ${Math.round(total / 1048576)} MB)` : "";
        renderInstallStep(id, id === "pack" ? tr.state : lm.state, id === "pack" ? "Dil paketi" : "Model");
      });
    };
  }

  // İndirme kullanıcı hareketi ister: create() tıklamayla aynı anda, hiçbir await'ten önce çağrılır.
  // Bu sekme yalnızca indirmeyi başlatır ve (açık kaldıkça) yüzdeyi gösterir; bekleme, hız testi
  // ve ayar yazımı arka plandadır. Oluşan nesne hemen yok edilir.
  function beginDownload(id, create, started) {
    const mine = local[id];
    mine.frac = null;
    mine.size = "";
    mine.error = "";
    let created;
    try {
      created = Promise.resolve(create(makeMonitor(id)));
    } catch (err) {
      created = Promise.reject(err);
    }
    created.then(
      (instance) => {
        try { instance?.destroy?.(); } catch { /* yok say */ }
        mine.frac = null;
        mine.size = "";
        refresh();
      },
      (err) => {
        mine.frac = null;
        mine.size = "";
        mine.error = downloadError(err);
        render();
        // Arka plandaki iş bu parçayı boşuna beklemesin (kurulum kaydı yazıldıktan sonra bildirilir).
        started.then(() => chrome.runtime.sendMessage({ type: "aiSetupDownloadFailed", part: id === "pack" ? "translator" : "model" })).catch(() => {});
      }
    );
  }

  async function start() {
    if (running() || starting) return;
    starting = true;
    $("remove-done").hidden = true;
    let markStarted;
    const started = new Promise((resolve) => { markStarted = resolve; });
    if (pending(tr.state)) {
      beginDownload("pack", (monitor) => self.Translator.create({
        sourceLanguage: deviceLang(settings.learnLang),
        targetLanguage: deviceLang(settings.targetLang),
        monitor
      }), started);
    }
    if (pending(lm.state)) {
      beginDownload("model", (monitor) => self.LanguageModel.create({ ...(lm.options ?? {}), monitor }), started);
    }
    renderTop();
    let res = null;
    try {
      res = await chrome.runtime.sendMessage({ type: "aiSetupStart", learnLang: settings.learnLang, targetLang: settings.targetLang });
    } catch {
      res = null;
    }
    markStarted();
    if (res?.ok !== true) {
      AK.toast("Kurulum arka planda başlatılamadı. Sayfayı yenileyip yeniden dene.", { error: true });
    } else {
      // onChanged gecikirse düğme bir an yeniden etkinleşmesin.
      await loadSetup();
    }
    starting = false;
    render();
  }

  /* ---------- AI'yi kaldır ---------- */

  async function removeAi() {
    const ok = await AK.confirm({
      title: "Altyazı Koçu AI'yi kullanmayı bıraksın mı?",
      text: [
        "Kelime kartındaki AI açıklaması kapanır, çeviri Google'a alınır, açık model oturumları kapatılır, süren kurulum iptal edilir ve AI yanıtlarının önbelleği silinir. Kelime defterin ve kelime sorgularının önbelleği kalır.",
        "Model dosyası Chrome'a aittir ve bu adımla diskten silinmez; onu Chrome'un ayarlarından nasıl sileceğin hemen ardından gösterilir."
      ],
      confirmLabel: "AI'yi kaldır",
      danger: true
    });
    if (!ok) return;
    const btn = $("remove-ai");
    btn.disabled = true;
    let res = null;
    try {
      res = await chrome.runtime.sendMessage({ type: "aiShutdown" });
    } catch {
      res = null;
    }
    btn.disabled = false;
    if (res?.ok !== true) {
      AK.toast("AI kullanımı durdurulamadı. Sayfayı yenileyip yeniden dene.", { error: true });
      return;
    }
    for (const mine of Object.values(local)) Object.assign(mine, { frac: null, size: "", error: "" });
    await Promise.all([loadSetup(), loadSettings()]);
    lastBench = null;
    await refresh();
    const done = $("remove-done");
    done.hidden = false;
    done.focus();
    done.scrollIntoView({ block: "nearest" });
  }

  // chrome:// adresleri bağlantıyla açılamaz; eklenti onları chrome.tabs.create ile açabilir.
  async function openChromePage(url) {
    try {
      await chrome.tabs.create({ url });
      return;
    } catch { /* açılamadıysa adres kopyalanır */ }
    try {
      await navigator.clipboard.writeText(url);
      AK.toast("Sayfa açılamadı. Adres kopyalandı; yeni bir sekmenin adres çubuğuna yapıştır.");
    } catch {
      AK.toast(`Sayfa açılamadı. Adres çubuğuna şunu yaz: ${url}`);
    }
  }

  /* ---------- bağlama ---------- */

  function renderCache(cache) {
    const n = cache && typeof cache === "object" ? Object.keys(cache).length : 0;
    $("cache-count").textContent = String(n);
    $("clear-cache").disabled = n === 0;
  }

  // Sonuç bu sayfada görüldüyse simgedeki işaret kalkar.
  function clearBadge() {
    try {
      Promise.resolve(chrome.action?.setBadgeText?.({ text: "" })).catch(() => {});
    } catch { /* rozet yalnızca bir kolaylık */ }
  }

  const readSetup = (v) => ({ ...SETUP_IDLE, ...(v && typeof v === "object" ? v : {}) });

  async function loadSetup() {
    try {
      setup = readSetup((await chrome.storage.local.get("aiSetup")).aiSetup);
    } catch { /* eldeki durum kalır */ }
  }

  async function loadSettings() {
    try {
      settings = mergeSettings((await chrome.storage.local.get("settings")).settings);
    } catch { /* eldeki ayarlar kalır */ }
  }

  function bind() {
    runBtn.addEventListener("click", start);
    for (const btn of document.querySelectorAll("[data-retry]")) btn.addEventListener("click", start);
    $("aiEnabled").addEventListener("change", () => {
      patchSettings({ aiEnabled: $("aiEnabled").checked }).catch(() => {});
    });
    $("remove-ai").addEventListener("click", removeAi);
    for (const btn of document.querySelectorAll("[data-url]")) {
      btn.addEventListener("click", () => openChromePage(btn.dataset.url));
    }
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
      if (changes.aiBench) lastBench = changes.aiBench.newValue ?? null;
      if (changes.aiSetup) {
        const was = setup.state;
        setup = readSetup(changes.aiSetup.newValue);
        // Kurulum bittiğinde ya da iptal edildiğinde durumlar Chrome'dan yeniden okunur.
        if (was === "running" && setup.state !== "running") {
          if (document.visibilityState === "visible") clearBadge();
          refresh();
        } else {
          render();
        }
      }
      if (changes.settings) {
        const before = settings;
        settings = mergeSettings(changes.settings.newValue);
        const langChanged = before.learnLang !== settings.learnLang || before.targetLang !== settings.targetLang;
        if (langChanged && !running()) refresh();
        else render();
      }
    });
  }

  async function init() {
    bind();
    let got = {};
    try {
      got = await chrome.storage.local.get(["settings", "lookupCache", "aiBench", "aiSetup"]);
    } catch {
      // depo okunamadıysa varsayılanlarla devam
    }
    settings = mergeSettings(got.settings);
    setup = readSetup(got.aiSetup);
    lastBench = got.aiBench ?? null;
    renderCache(got.lookupCache);
    render();
    if (!running()) clearBadge();
    await refresh();
  }

  init();
})();
