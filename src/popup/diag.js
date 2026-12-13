// Popup: "Bu sayfada durum" satırı ve tanılama ayrıntıları.
// Üst çerçeveye doğrudan sorar (yanıt yoksa eklenti o sekmeye henüz yüklenmemiştir); alt
// çerçevelerin özetlerini service worker'dan alır. Özetlerde altyazı metni ya da adres yoktur.
(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const box = $("diag");
  if (!box) return;
  const textEl = $("diag-text");
  const dot = $("diag-dot");
  const reloadBtn = $("diag-reload");
  const detailEl = $("diag-detail");
  const copyBtn = $("diag-copy");
  let tabId = null;
  let lastText = "";
  let timer = 0;

  function withTimeout(promise, ms) {
    return Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(null), ms))]);
  }

  async function ask(frameId) {
    try {
      const res = await withTimeout(chrome.tabs.sendMessage(tabId, { type: "akDiag" }, { frameId }), 900);
      return res && res.ok && res.report && typeof res.report === "object" ? res.report : null;
    } catch {
      return null;
    }
  }

  async function collect() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    tabId = tab ? tab.id : null;
    let web = false;
    try {
      web = /^https?:$/.test(new URL(tab.url || "").protocol);
    } catch { /* adres okunamadı */ }
    if (tabId == null || !web) return { state: "unsupported", frames: [] };
    // Chrome Web Mağazası'nda eklentiler çalışamaz: yenilemek de işe yaramaz
    if (/^(chromewebstore\.google\.com|chrome\.google\.com)$/.test(new URL(tab.url).hostname)) return { state: "unsupported", frames: [] };

    const top = await ask(0);
    if (!top) return { state: "not-loaded", frames: [] };

    let stored = [];
    try {
      const res = await chrome.runtime.sendMessage({ type: "diagnostics", tabId });
      if (res && res.ok && Array.isArray(res.frames)) stored = res.frames;
    } catch { /* worker yanıt vermedi */ }
    const frames = [{ frameId: 0, report: top }];
    // alt çerçeveler: bu sayfa yüklemesine ait olanlar, canlı durumlarıyla
    const subs = stored.filter((f) => f.frameId !== 0 && f.at >= top.born - 1000).slice(0, 12);
    const live = await Promise.all(subs.map((f) => ask(f.frameId)));
    subs.forEach((f, i) => {
      if (live[i]) frames.push({ frameId: f.frameId, report: live[i] });
    });
    return { state: "ok", frames };
  }

  function verdict(data) {
    if (data.state === "unsupported") return { tone: "muted", text: "Bu sayfada kullanılamaz (tarayıcının kendi sayfası)." };
    if (data.state === "not-loaded") {
      return { tone: "warning", text: "Sayfayı yenile: eklenti bu sekmeye henüz yüklenmedi.", reload: true };
    }
    const reps = data.frames.map((f) => f.report);
    const top = reps[0];
    if (!top.enabled) return { tone: "muted", text: "Eklenti kapalı." };
    if (top.siteOff) return { tone: "muted", text: "Bu sitede kapalı." };
    const withSource = reps.find((r) => r.session && r.source && r.source !== "none");
    if (withSource) {
      if (withSource.domAbsent) {
        return { tone: "warning", text: "Altyazı bulundu ama oynatıcıda kapalı görünüyor — oynatıcıdan altyazıyı aç." };
      }
      if (withSource.nativeFallback) {
        return { tone: "warning", text: "Altyazı algılandı; bu tam ekran türünde üstüne çizilemiyor — oynatıcının kendi tam ekran düğmesini kullan." };
      }
      return withSource.source === "cue"
        ? { tone: "success", text: "Altyazı algılandı — tam zamanlama." }
        : { tone: "success", text: "Altyazı algılandı — sınırlı mod (cümleler göründükçe öğrenilir)." };
    }
    if (reps.some((r) => r.video)) {
      return { tone: "warning", text: "Video bulundu, altyazı bekleniyor — oynatıcıdan altyazıyı aç." };
    }
    if (top.netflix && top.watch === false) return { tone: "muted", text: "Netflix'te bir içerik oynatınca başlar." };
    if (reps.some((r) => r.videos > 0)) return { tone: "muted", text: "Video var ama çok küçük ya da görünmüyor." };
    return { tone: "muted", text: "Bu sayfada video bulunamadı." };
  }

  function frameLines(f) {
    const r = f.report;
    const out = [];
    out.push(`[çerçeve ${f.frameId}${r.top ? " · ana" : ""}] ${r.host || "?"}${r.netflix ? " (Netflix" + (r.watch ? ", /watch" : ", oynatıcı dışı") + ")" : ""}`);
    out.push(`  eklenti: ${r.enabled ? "açık" : "kapalı"} · site: ${r.siteOff ? "kapalı" : "açık"} · oturum: ${r.session ? "var" : "yok"} · kaynak: ${r.source}${r.origin ? "/" + r.origin : ""}${r.cues ? " (" + r.cues + " cümle)" : ""}${r.needsDom ? " · DOM'a bağlı" : ""}${r.domAbsent ? " · oynatıcıda kapalı" : ""}`);
    const v = r.video;
    out.push(`  video: ${r.videos}${r.shadowVideos ? " (" + r.shadowVideos + " shadow DOM)" : ""}` + (v ? ` · seçilen ${v.w}×${v.h}, ${v.playing ? "oynuyor" : "duruyor"}, hazır ${v.ready}${v.shadow ? ", shadow" : ""}${v.blob ? ", blob" : ""}` : " · seçilen yok"));
    const tracks = Array.isArray(r.tracks) ? r.tracks : [];
    out.push("  track: " + (tracks.length ? tracks.map((t) => `${t.kind}/${t.mode}/${t.lang || "-"} ${t.cues} cümle${t.active ? " (" + t.active + " etkin)" : ""}`).join("; ") : "yok"));
    const cons = Array.isArray(r.containers) ? r.containers : [];
    out.push("  kapsayıcı: " + (cons.length ? cons.map((c) => `${c.sel} [${c.how === "known" ? "bilinen" : "sezgisel"}, ${c.text ? "metin var" : "boş"}, ${c.visible ? "görünür" : "gizli"}]`).join("; ") : "yok"));
    out.push(`  ağdan altyazı: ${r.bridge}${r.bridgeVerified ? " (doğrulandı)" : ""} · aday: ${r.candidates} · stil: ${r.cssReady ? "yüklü" : "-"} · alt oturum: ${r.childSessions}${r.nativeFallback ? " · tam ekran video" : ""}`);
    if (r.error) out.push("  son hata: " + r.error);
    return out;
  }

  function detailText(data, v) {
    const m = chrome.runtime.getManifest();
    const chromeVer = (navigator.userAgent.match(/Chrome\/([\d.]+)/) || [])[1] || "?";
    const lines = [`Altyazı Koçu tanılama — sürüm ${m.version} — Chrome ${chromeVer}`, "Sonuç: " + v.text];
    if (data.state !== "ok") lines.push("(içerik betiği yanıt vermedi)");
    for (const f of data.frames) lines.push(...frameLines(f));
    return lines.join("\n");
  }

  async function refresh() {
    let data;
    try {
      data = await collect();
    } catch {
      data = { state: "unsupported", frames: [] };
    }
    const v = verdict(data);
    textEl.textContent = v.text;
    dot.dataset.tone = v.tone;
    reloadBtn.hidden = !v.reload;
    box.toggleAttribute("data-reload", !!v.reload); // dar satır: yenile düğmesi varken "Ayrıntılar" gizlenir
    lastText = detailText(data, v);
    detailEl.textContent = lastText;
  }

  reloadBtn.addEventListener("click", async () => {
    if (tabId == null) return;
    reloadBtn.disabled = true;
    try {
      await chrome.tabs.reload(tabId);
    } catch { /* sekme kapanmış olabilir */ }
    setTimeout(() => {
      reloadBtn.disabled = false;
      refresh();
    }, 1500);
  });

  copyBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(lastText);
      copyBtn.textContent = "Kopyalandı";
    } catch {
      // pano izni yoksa: metni seç ki elle kopyalanabilsin
      const range = document.createRange();
      range.selectNodeContents(detailEl);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      copyBtn.textContent = "Seçildi — Ctrl+C";
    }
    setTimeout(() => {
      copyBtn.textContent = "Tanılamayı kopyala";
    }, 1800);
  });

  refresh();
  timer = setInterval(refresh, 2500);
  addEventListener("pagehide", () => clearInterval(timer));
})();
