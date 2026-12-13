(() => {
  "use strict";

  /* ════════════════════════════════════════════════════════════════════
   * 1. Sabitler
   * ════════════════════════════════════════════════════════════════════ */

  const TAG = "[Altyazı Koçu]";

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
    clickToSave: true,
    speakOnClick: true,
    speechRate: 0.9
  };

  const FONT_STACKS = {
    sans: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif',
    serif: 'Georgia, "Iowan Old Style", "Palatino Linotype", "Times New Roman", "Noto Serif", serif'
  };

  const KEY_CODES = ["KeyQ", "KeyA", "KeyD", "KeyW", "KeyE", "KeyR"];
  const CARD_KEYS = { Escape: "close", Enter: "unknown", NumpadEnter: "unknown", Digit1: "unknown", Numpad1: "unknown", Digit2: "known", Numpad2: "known", KeyS: "speak" };

  const CAPTION_SELECTORS = [
    ".player-timedtext",
    ".jw-text-track-display",
    ".jw-captions",
    ".vjs-text-track-display",
    ".plyr__captions",
    ".shaka-text-container",
    ".art-subtitle",
    ".dplayer-subtitle",
    ".fp-captions",
    ".bmpui-ui-subtitle-overlay",
    ".mejs__captions-layer",
    ".ytp-caption-window-container"
  ];

  const SEEK_OFFSET_MS = 10;      // cue başına tam sınırdan değil, biraz içinden sar
  const PAUSE_LEAD_MS = 80;       // cue bitişinden bu kadar önce durdur
  const LATE_PAUSE_MS = 300;      // tick kaçırıldıysa bitişten sonra en fazla bu kadar geç durdur
  const MATCH_TOL_MS = 400;       // DOM ↔ track eşleştirme toleransı
  const ABSENT_LIMIT_MS = 3000;   // DOM bu kadar boş kalırsa "altyazı kapatıldı"
  const MISMATCH_LIMIT = 3;
  const MAX_TRACKS = 8;
  const NUDGE_MS = 300;           // bundan küçük seeking sıçramaları (oynatıcı düzeltmesi) sarma sayılmaz
  const HOUSEKEEP_MS = 1000;
  const PREFETCH_AHEAD = 4;
  const PREFETCH_AHEAD_DEVICE = 2;
  const AUTO_SAVE_WAIT_MS = 2500; // sol tıkla eklemede lookup bu kadar beklenir
  const TRANSLATE_DWELL_MS = 150; // hızlı A/D geçişinde ara cümleler için istek gitmesin

  /* ════════════════════════════════════════════════════════════════════
   * 2. Saf mantık (DOM/chrome kullanmaz; Node'da test edilir)
   * ════════════════════════════════════════════════════════════════════ */

  const Pure = (() => {
    const WORD_RE = /[\p{L}\p{N}\p{M}]+(?:['’\-‑][\p{L}\p{N}\p{M}]+)*/gu;
    const HAS_LETTER_RE = /\p{L}/u;
    const JOINERS = new Set(["-", "'", "’", "‑"]);
    const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", lrm: "", rlm: "" };

    function normalizeWordId(word) {
      // toLocaleLowerCase değil: Türkçe yerel ayarlı Chrome'da "It" → "ıt" olur ve "it" ile eşleşmez
      return String(word ?? "")
        .toLowerCase()
        .normalize("NFC")
        .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    }

    function normalizeForMatch(text) {
      return String(text ?? "")
        .normalize("NFKC")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\p{M}]+/gu, " ")
        .trim();
    }

    // Eşit ya da (yeterince uzunsa) biri diğerini içeriyor: oynatıcı aynı anda
    // iki cue'yu ya da bir cue'nun tek satırını gösterebilir.
    function textsMatch(a, b) {
      const na = normalizeForMatch(a);
      const nb = normalizeForMatch(b);
      if (!na || !nb) return false;
      if (na === nb) return true;
      const [shorter, longer] = na.length <= nb.length ? [na, nb] : [nb, na];
      return shorter.length >= 8 && longer.includes(shorter);
    }

    function cleanText(text) {
      return String(text ?? "")
        .replace(/[​-‏‪-‮﻿]/g, "")
        .replace(/\r/g, "")
        .split("\n")
        .map((line) => line.replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .join("\n");
    }

    function stripCueTags(text) {
      const s = String(text ?? "")
        .replace(/<[^>]*>/g, "")
        .replace(/\{\\[^}]*\}/g, "")
        .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, name) => {
          const key = name.toLowerCase();
          if (key[0] === "#") {
            const code = key[1] === "x" ? parseInt(key.slice(2), 16) : parseInt(key.slice(1), 10);
            try {
              return Number.isFinite(code) ? String.fromCodePoint(code) : m;
            } catch {
              return m;
            }
          }
          return Object.prototype.hasOwnProperty.call(ENTITIES, key) ? ENTITIES[key] : m;
        });
      return cleanText(s);
    }

    function flat(text) {
      return String(text ?? "").replace(/\s*\n\s*/g, " ").trim();
    }

    function hasLetters(text) {
      return HAS_LETTER_RE.test(String(text ?? ""));
    }

    function sameLang(a, b) {
      const base = (x) => String(x ?? "").toLowerCase().split(/[-_]/)[0];
      return !!base(a) && base(a) === base(b);
    }

    function splitLine(line, segmenter) {
      const parts = [];
      if (segmenter) {
        for (const s of segmenter.segment(line)) {
          parts.push({ text: s.segment, word: !!s.isWordLike });
        }
      } else {
        let last = 0;
        for (const m of line.matchAll(WORD_RE)) {
          if (m.index > last) parts.push({ text: line.slice(last, m.index), word: false });
          parts.push({ text: m[0], word: true });
          last = m.index + m[0].length;
        }
        if (last < line.length) parts.push({ text: line.slice(last), word: false });
      }
      // "well-known", "l'amour" gibi doğrudan bitişik parçaları tek kelimede topla
      const merged = [];
      for (const p of parts) {
        const n = merged.length;
        if (p.word && n >= 2 && !merged[n - 1].word && JOINERS.has(merged[n - 1].text) && merged[n - 2].word) {
          merged[n - 2].text += merged[n - 1].text + p.text;
          merged.pop();
        } else if (!p.word && n >= 1 && !merged[n - 1].word) {
          merged[n - 1].text += p.text;
        } else {
          merged.push({ text: p.text, word: p.word });
        }
      }
      return merged;
    }

    // → [{type:"word"|"sep"|"br", text}]
    function tokenize(text, segmenter) {
      const out = [];
      const lines = String(text ?? "").split("\n");
      lines.forEach((line, i) => {
        if (i > 0) out.push({ type: "br", text: "\n" });
        for (const p of splitLine(line, segmenter)) {
          // yalnızca rakamdan oluşan parçalar tıklanabilir kelime değildir
          out.push({ type: p.word && HAS_LETTER_RE.test(p.text) ? "word" : "sep", text: p.text });
        }
      });
      return out;
    }

    /* ── cue indeksleme (cues: start'a göre sıralı, ms) ── */

    function findLastStartedIndex(cues, ms) {
      let lo = 0;
      let hi = cues.length - 1;
      let ans = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (cues[mid].start <= ms) {
          ans = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      return ans;
    }

    function findCueIndexAt(cues, ms) {
      const i = findLastStartedIndex(cues, ms);
      // üst üste binen cue'lar için birkaç adım geriye bak
      for (let k = i; k >= 0 && k > i - 6; k--) {
        if (ms < cues[k].end) return k;
      }
      return -1;
    }

    // "Şu anki cue": zamanı kapsayan; boşluktaysa en son başlamış olan.
    function currentCueIndex(cues, ms) {
      const i = findCueIndexAt(cues, ms);
      return i >= 0 ? i : findLastStartedIndex(cues, ms);
    }

    // dir: -1 önceki, 0 şu anki, +1 sonraki. Hedef yoksa -1.
    function navTarget(cues, ms, dir, anchorIdx) {
      if (!cues.length) return -1;
      const cur = Number.isInteger(anchorIdx) && anchorIdx >= 0 ? anchorIdx : currentCueIndex(cues, ms);
      if (dir === 0) return cur;
      if (dir < 0) return cur < 0 ? -1 : Math.max(0, cur - 1);
      return cur + 1 < cues.length ? cur + 1 : -1;
    }

    function cueKey(cue) {
      return cue ? cue.start + ":" + cue.end : "";
    }

    function sameCue(a, b) {
      if (!a || !b) return !a && !b;
      return a.start === b.start && a.end === b.end && a.text === b.text;
    }

    function indexOfCue(cues, cue) {
      if (!cue) return -1;
      const i = findLastStartedIndex(cues, cue.start);
      for (let k = i; k >= 0 && cues[k].start === cue.start; k--) {
        if (cues[k].end === cue.end) return k;
      }
      return -1;
    }

    function cuesNear(cues, ms, tol) {
      const out = [];
      const i = findLastStartedIndex(cues, ms + tol);
      for (let k = i; k >= 0 && k > i - 8; k--) {
        if (cues[k].end >= ms - tol) out.push(cues[k]);
      }
      return out;
    }

    function matchTracks(tracks, ms, text, tol) {
      const ids = [];
      for (const tr of tracks) {
        const near = cuesNear(tr.cues, ms, tol);
        if (!near.length) continue;
        const joined = near.slice().reverse().map((c) => c.text).join(" ");
        if (near.some((c) => textsMatch(c.text, text)) || (near.length > 1 && textsMatch(joined, text))) {
          ids.push(tr.id);
        }
      }
      return ids;
    }

    // Ham cue'ları temizle, sırala, aynı start+end olanları tek cue'da birleştir.
    function buildCueList(raw) {
      const list = [];
      for (const c of raw || []) {
        if (!c) continue;
        const start = Math.round(Number(c.start));
        const end = Math.round(Number(c.end));
        const text = typeof c.text === "string" ? c.text : "";
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !text) continue;
        list.push({ start, end, text });
      }
      list.sort((a, b) => a.start - b.start || a.end - b.end);
      const out = [];
      for (const c of list) {
        const prev = out[out.length - 1];
        if (prev && prev.start === c.start && prev.end === c.end) {
          if (!prev.text.split("\n").includes(c.text) && prev.text !== c.text) prev.text += "\n" + c.text;
        } else {
          out.push(c);
        }
      }
      return out;
    }

    // Küçük resim (thumbnail) VTT'leri altyazı değildir.
    function looksLikeSubtitles(cues) {
      if (!cues || !cues.length) return false;
      const n = Math.min(cues.length, 20);
      let bad = 0;
      let dur = 0;
      for (let i = 0; i < n; i++) {
        if (/#xywh=|\.(jpe?g|png|webp|gif|avif)(\?|#|$)|^https?:\/\//i.test(cues[i].text)) bad++;
        dur += cues[i].end - cues[i].start;
      }
      if (dur / n > 30000) return false; // bölüm (chapter) listesi
      return bad * 2 < n;
    }

    // words: Map<id, learned>. → "new" | "unknown" | "known"
    function wordState(words, id) {
      if (!words.has(id)) return "new";
      return words.get(id) ? "known" : "unknown";
    }

    // Cümledeki, durumu "yeni" olan (exceptId dışındaki) kelimeler: [{id, word}], tekrarsız.
    function newWordsIn(text, words, exceptId, segmenter) {
      const out = [];
      const seen = new Set();
      for (const tok of tokenize(text, segmenter)) {
        if (tok.type !== "word") continue;
        const id = normalizeWordId(tok.text);
        if (!id || id === exceptId || seen.has(id) || words.has(id)) continue;
        seen.add(id);
        out.push({ id, word: tok.text });
      }
      return out;
    }

    function clampNum(value, min, max, fallback) {
      const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
      return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
    }

    function hexColor(value, fallback) {
      return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
    }

    function pausePoint(cue, lead) {
      const dur = cue.end - cue.start;
      return Math.max(cue.end - lead, cue.start + Math.min(200, dur * 0.5));
    }

    /* Otomatik duraklatma adımı. st = {track, handled} çağrılar arasında yaşar:
     *  track   — en son "oynarken" görülen cue
     *  handled — bu cue için zaten durduruldu (aynı cue'da ikinci kez durma)
     * Sarma sonrası çağıran st'yi sıfırlar. */
    function autoPauseStep(st, cues, ms, lead, late) {
      const idx = findCueIndexAt(cues, ms);
      const cur = idx >= 0 ? cues[idx] : null;
      const prev = st.track;
      if (prev && cueKey(prev) !== cueKey(cur)) {
        // durma penceresi kaçırıldı (tick gecikti): hemen ardından geç de olsa durdur
        if (st.handled !== cueKey(prev) && ms >= prev.end - lead && ms - prev.end <= late) {
          st.handled = cueKey(prev);
          st.track = cur;
          return { pause: true, cue: prev };
        }
      }
      st.track = cur;
      if (!cur || st.handled === cueKey(cur)) return { pause: false, cue: null };
      if (ms >= pausePoint(cur, lead)) {
        st.handled = cueKey(cur);
        return { pause: true, cue: cur };
      }
      return { pause: false, cue: null };
    }

    /* ── DOM modu geçmişi ── */

    function historyAdd(hist, ms, text, max) {
      for (let i = hist.length - 1; i >= 0; i--) {
        const h = hist[i];
        // geri sarıp aynı cümle yeniden görüldüyse eski kaydı (gerçek başlangıcıyla) kullan
        if (h.text === text && h.start <= ms + 300 && h.end >= ms - 300) {
          h.end = Infinity;
          return h;
        }
      }
      for (let i = hist.length - 1; i >= 0; i--) {
        if (Math.abs(hist[i].start - ms) <= 300) hist.splice(i, 1);
      }
      const entry = { start: ms, end: Infinity, text };
      const at = findLastStartedIndex(hist, ms) + 1;
      hist.splice(at, 0, entry);
      const cap = max || 400;
      if (hist.length > cap) hist.splice(0, hist.length - cap);
      return entry;
    }

    function historyClose(entry, ms) {
      if (!entry) return;
      entry.end = ms > entry.start ? ms : entry.start + 1000;
    }

    return {
      normalizeWordId, normalizeForMatch, textsMatch, cleanText, stripCueTags, flat, hasLetters, sameLang,
      tokenize, findLastStartedIndex, findCueIndexAt, currentCueIndex, navTarget, cueKey, sameCue,
      indexOfCue, cuesNear, matchTracks, buildCueList, looksLikeSubtitles, pausePoint, autoPauseStep,
      historyAdd, historyClose, wordState, newWordsIn, clampNum, hexColor
    };
  })();

  if (typeof window === "undefined") {
    if (typeof module === "object" && module && module.exports) module.exports = Pure;
    return;
  }
  if (typeof document === "undefined" || typeof chrome === "undefined") return;

  /* ════════════════════════════════════════════════════════════════════
   * 3. Ortam ve durum
   * ════════════════════════════════════════════════════════════════════ */

  const isNetflix = location.hostname.endsWith("netflix.com");
  const KEY_SET = new Set(KEY_CODES);
  const CAPTION_SELECTOR = CAPTION_SELECTORS.join(",");
  const NO_SOURCE = Object.freeze({ kind: "none", origin: "", key: "none", cues: [], needsDom: false, lang: "" });

  const siteHost = (() => {
    try {
      const ao = location.ancestorOrigins;
      if (ao && ao.length) return new URL(ao[ao.length - 1]).hostname;
    } catch { /* aşağıya düş */ }
    return location.hostname;
  })();

  const S = {
    dead: false,
    running: false,
    settings: { ...DEFAULT_SETTINGS },
    words: new Map(),       // id → learned
    wordData: new Map(),    // id → {translation, alternatives} (kayıtlı çeviri kartta anında gösterilir)
    aiMemo: new Map(),      // from|to|id → başarılı aiWord yanıtı
    lang: { code: "", votes: new Map() }, // oturumda algılanan kaynak dil
    revealed: false,        // bulanık çeviri bu cue için açıldı
    hintSeen: true,         // depodan okunana kadar ipucu gösterilmez
    speaking: false,        // bizim başlattığımız bir okuma sürüyor olabilir
    noVoice: new Set(),     // bu oturumda sesi bulunamayan diller
    optimistic: new Map(),  // id → learned | null (silindi): yazımı süren iyimser durumlar
    writes: new Map(),      // id → süren yazım zinciri
    aiWarmed: false,

    video: null,
    active: false,          // oturum: tuşlar yutulur, overlay kurulu
    src: NO_SOURCE,
    shown: null,            // overlay'de gösterilen cue

    ap: { track: null, handled: null },
    hold: null,             // otomatik duraklamada ekranda tutulan cue
    autoPaused: false,      // video şu an bizim yüzümüzden duruyor
    lastT: 0,
    pendingSeek: null,      // {ms, at}

    dom: { containers: [], observer: null, text: "", seen: false, live: null, history: [], suppressUntil: 0, preSeekT: 0 },
    bridge: { tracks: [], verifiedId: null, mismatch: 0, lastMismatch: "", helloSent: false, seq: 0, pending: new Map() },
    tt: { track: null, sig: "", cues: [], ids: new WeakMap(), nextId: 1, choice: null, off: null },

    absentMs: 0,
    domAbsent: false,       // oynatıcının altyazısı kapalı görünüyor
    nativeFallback: false,  // overlay çizilemiyor (tam ekran öğesi video)
    lastHousekeep: -1e9,

    tr: { cache: new Map(), fails: 0, toasted: false },
    frames: { children: new Map(), lastReported: null },
    timers: { hk: 0, scan: 0, tr: 0, evalT: 0, domRead: 0, toast: 0, wake: 0, beat: 0, raf: 0, posRaf: 0 },
    videoObserver: null,
    resizeObserver: null,
    warned: 0
  };

  const UI = {
    host: null, root: null, layer: null, sub: null, orig: null, trans: null,
    badge: null, badgeState: null, badgeMode: null, toast: null,
    ready: false, renderedCue: null, renderedText: null, boxSig: "", offX: 0, offY: 0,
    card: null, lastWake: 0, segmenter: undefined
  };

  const disposers = { base: [], run: [], video: [], session: [] };

  /* ════════════════════════════════════════════════════════════════════
   * 4. Güvenlik ağı: korumalı çağrılar, chrome sarmalayıcıları
   * ════════════════════════════════════════════════════════════════════ */

  function alive() {
    try {
      return !!(chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  function report(err) {
    if (!alive() || /Extension context invalidated/i.test(String(err && err.message))) {
      shutdown();
      return;
    }
    if (S.warned < 5) {
      S.warned++;
      console.warn(TAG, err);
    }
  }

  function guard(fn) {
    return function guarded(...args) {
      if (S.dead) return undefined;
      try {
        return fn.apply(this, args);
      } catch (err) {
        report(err);
        return undefined;
      }
    };
  }

  function listen(scope, target, type, fn, opts) {
    const h = guard(fn);
    try {
      target.addEventListener(type, h, opts);
    } catch {
      return;
    }
    disposers[scope].push(() => target.removeEventListener(type, h, opts));
  }

  function dispose(scope) {
    for (const d of disposers[scope].splice(0)) {
      try {
        d();
      } catch { /* yoksay */ }
    }
  }

  function send(msg) {
    if (S.dead || !alive()) {
      shutdown();
      return Promise.resolve({ ok: false, error: "context" });
    }
    try {
      return chrome.runtime.sendMessage(msg).then(
        (res) => (res && typeof res === "object" ? res : { ok: false, error: "empty" }),
        (err) => {
          if (!alive()) shutdown();
          return { ok: false, error: String(err && err.message) };
        }
      );
    } catch (err) {
      if (!alive()) shutdown();
      return Promise.resolve({ ok: false, error: String(err && err.message) });
    }
  }

  function storageGet(keys) {
    if (S.dead || !alive()) return Promise.resolve({});
    try {
      return chrome.storage.local.get(keys).then((d) => d || {}, () => ({}));
    } catch {
      return Promise.resolve({});
    }
  }

  function storageSet(obj) {
    if (S.dead || !alive()) return;
    try {
      chrome.storage.local.set(obj).catch(() => {});
    } catch { /* yoksay */ }
  }

  function clearTimer(name) {
    const id = S.timers[name];
    if (!id) return;
    if (name === "raf" || name === "posRaf") cancelAnimationFrame(id);
    else if (name === "hk" || name === "beat") clearInterval(id);
    else clearTimeout(id);
    S.timers[name] = 0;
  }

  /* ════════════════════════════════════════════════════════════════════
   * 5. Ayarlar ve kelime kümesi
   * ════════════════════════════════════════════════════════════════════ */

  function isOn() {
    return !!S.settings.enabled && !S.settings.disabledSites.includes(siteHost);
  }

  function sanitizeSettings(stored) {
    const s = { ...DEFAULT_SETTINGS, ...(stored && typeof stored === "object" ? stored : {}) };
    const D = DEFAULT_SETTINGS;
    s.fontScale = Pure.clampNum(s.fontScale, 0.7, 1.6, D.fontScale);
    s.translationScale = Pure.clampNum(s.translationScale, 0.5, 1.2, D.translationScale);
    s.bgOpacity = Pure.clampNum(s.bgOpacity, 0, 1, D.bgOpacity);
    s.offsetY = Pure.clampNum(s.offsetY, 4, 40, D.offsetY);
    s.fontWeight = Math.round(Pure.clampNum(s.fontWeight, 400, 800, D.fontWeight) / 100) * 100;
    s.speechRate = Pure.clampNum(s.speechRate, 0.5, 1.3, D.speechRate);
    s.position = s.position === "top" ? "top" : "bottom";
    s.fontFamily = s.fontFamily === "serif" ? "serif" : "sans";
    s.textShadow = s.textShadow !== false;
    s.originalColor = Pure.hexColor(s.originalColor, D.originalColor);
    s.translationColor = Pure.hexColor(s.translationColor, D.translationColor);
    s.colorUnknown = Pure.hexColor(s.colorUnknown, D.colorUnknown);
    s.colorNew = Pure.hexColor(s.colorNew, D.colorNew);
    s.targetLang = typeof s.targetLang === "string" && s.targetLang ? s.targetLang : "tr";
    s.disabledSites = Array.isArray(s.disabledSites) ? s.disabledSites.filter((x) => typeof x === "string") : [];
    return s;
  }

  function applySettings(stored) {
    const prev = S.settings;
    const next = sanitizeSettings(stored);
    S.settings = next;

    if (!isOn()) {
      stopRun();
      return;
    }
    startRun();

    if (prev.targetLang !== next.targetLang) {
      S.tr.cache.clear();
      S.tr.fails = 0;
      S.tr.toasted = false;
      S.aiMemo.clear();
      closeCard();
      reloadWords(); // kayıtlı çeviriler hedef dile göre süzülür
    }
    if (prev.autoPause !== next.autoPause) {
      S.ap.track = null;
      S.ap.handled = null;
      if (!next.autoPause) {
        const v = S.video;
        if (S.autoPaused && v && v.paused) playSafe(v);
        S.autoPaused = false;
      }
    }
    applyAppearance();
    updateBadge();
    updateHint();
    refreshNativeHiding();
    refreshWordMarks();
    maybeWarmAi();
    render();
    scheduleTranslate();
    if (UI.card && prev.position !== next.position) positionCard(UI.card);
    tick();
  }

  function updateSetting(patch) {
    applySettings({ ...S.settings, ...patch });
    // oku-birleştir-yaz: popup aynı anda başka alanı değiştirmiş olabilir
    storageGet("settings").then(
      guard((d) => {
        storageSet({ settings: { ...DEFAULT_SETTINGS, ...(d.settings && typeof d.settings === "object" ? d.settings : {}), ...patch } });
      })
    );
  }

  function setWords(list) {
    const words = new Map();
    const data = new Map();
    if (Array.isArray(list)) {
      for (const w of list) {
        if (!w || typeof w.id !== "string") continue;
        words.set(w.id, w.learned === true);
        if (typeof w.translation === "string" && w.translation && w.targetLang === S.settings.targetLang) {
          data.set(w.id, { translation: w.translation, alternatives: Array.isArray(w.alternatives) ? w.alternatives : [] });
        }
      }
    }
    for (const [id, v] of S.optimistic) {
      if (v === null) words.delete(id);
      else words.set(id, v);
    }
    S.words = words;
    S.wordData = data;
    refreshWordMarks();
    if (UI.card) fillCard(UI.card);
  }

  function reloadWords() {
    storageGet("words").then(guard((d) => setWords(d.words)));
  }

  function onStorageChanged(changes, area) {
    if (area !== "local") return;
    if (changes.settings) applySettings(changes.settings.newValue);
    if (changes.words) setWords(changes.words.newValue);
    if (changes.hintSeen) {
      S.hintSeen = changes.hintSeen.newValue === true;
      updateHint();
    }
  }

  // Aynı kelimeye ait yazımlar sırayla gider (ör. otomatik ekleme bitmeden "Geri al").
  function chainWrite(id, fn) {
    const run = () => (S.dead ? { ok: false } : fn());
    const p = (S.writes.get(id) || Promise.resolve()).then(run, run);
    S.writes.set(id, p);
    const done = () => {
      if (S.writes.get(id) !== p) return;
      S.writes.delete(id);
      S.optimistic.delete(id);
    };
    p.then(done, done);
    return p;
  }

  function setOptimistic(id, learned) {
    S.optimistic.set(id, learned);
    if (learned === null) S.words.delete(id);
    else S.words.set(id, learned);
    refreshWordMarks();
  }

  /* ════════════════════════════════════════════════════════════════════
   * 6. Yaşam döngüsü: boşta → video var → video bağlı → oturum
   * ════════════════════════════════════════════════════════════════════ */

  const videoList = document.getElementsByTagName("video"); // canlı koleksiyon

  function startRun() {
    if (S.running || S.dead) return;
    S.running = true;
    listen("run", window, "message", onMessage);
    listen("run", document, "keydown", onKey, true);
    listen("run", document, "keyup", onKey, true);
    listen("run", document, "keypress", onKey, true);
    // Medya olayları kabarmaz ama capture ile document'ta yakalanır: oturum yokken
    // zamanlayıcı döngüsü yerine bunlar (ve DOM gözlemcisi) kaynak aramayı tetikler.
    listen("run", document, "play", kick, true);
    listen("run", document, "loadedmetadata", kick, true);
    listen("run", document, "timeupdate", kick, true);
    watchForVideos();
    if (videoList.length) kick();
  }

  function stopRun() {
    if (!S.running) return;
    S.running = false;
    unwatchVideos();
    bindVideo(null);
    setSession(false);
    if (S.dom.observer) S.dom.observer.disconnect();
    S.dom.containers = [];
    dispose("run");
    for (const name of Object.keys(S.timers)) clearTimer(name);
    removePageStyle();
    if (UI.host) UI.host.remove();
    S.frames.children.clear();
    reportUp();
  }

  // Oturum yokken tek sürekli maliyet bu gözlemcidir; geri çağrısı yalnızca tek seferlik
  // bir zamanlayıcı kurar. Oturum başlayınca kapanır (yerini 1 sn'lik bakım alır).
  function watchForVideos() {
    if (S.videoObserver || !document.documentElement) return;
    S.videoObserver = new MutationObserver(guard(kick));
    S.videoObserver.observe(document.documentElement, { childList: true, subtree: true });
  }

  function unwatchVideos() {
    if (S.videoObserver) S.videoObserver.disconnect();
    S.videoObserver = null;
  }

  // Olay güdümlü, en sık saniyede bir bakım. Sayfa sessizse hiçbir şey çalışmaz.
  function kick() {
    if (!S.running || S.timers.hk || S.timers.scan) return;
    if (!videoList.length && !S.video) return;
    const wait = HOUSEKEEP_MS - (performance.now() - S.lastHousekeep);
    S.timers.scan = setTimeout(
      guard(() => {
        S.timers.scan = 0;
        housekeep();
      }),
      Math.max(300, wait)
    );
  }

  // Periyodik bakım yalnızca oturum varken döner.
  function syncHousekeeping() {
    if (S.active && S.running) {
      unwatchVideos();
      clearTimer("scan");
      if (!S.timers.hk) S.timers.hk = setInterval(guard(housekeep), HOUSEKEEP_MS);
    } else {
      clearTimer("hk");
      if (S.running) watchForVideos();
    }
  }

  function housekeep() {
    if (!alive()) {
      shutdown();
      return;
    }
    const now = performance.now();
    const dt = Math.min(2000, now - S.lastHousekeep);
    S.lastHousekeep = now;

    if (!videoList.length) {
      bindVideo(null);
      setSession(false);
      return;
    }
    if (!S.bridge.helloSent) {
      S.bridge.helloSent = true;
      postToBridge({ __ak: true, from: "content", type: "hello" });
    }
    const v = pickVideo();
    if (v !== S.video) bindVideo(v);
    if (!S.video) {
      setSession(false);
      return;
    }
    refreshDomContainers();
    readDomNow();
    evaluateSource();
    trackAbsence(dt);
    updateSession();
    if (S.active) {
      positionOverlay();
      tick();
      ensureLoop();
    }
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    try {
      if (typeof el.checkVisibility === "function") {
        return el.checkVisibility({ checkVisibilityCSS: true, visibilityProperty: true });
      }
    } catch { /* eski imza */ }
    return el.getClientRects().length > 0;
  }

  function pickVideo() {
    if (isNetflix && !location.pathname.startsWith("/watch/")) return null;
    let best = null;
    let bestArea = 0;
    let curArea = 0;
    for (let i = 0; i < videoList.length; i++) {
      const v = videoList[i];
      const r = v.getBoundingClientRect();
      if (r.width < 200 || r.height < 60 || !isVisible(v)) continue;
      const area = r.width * r.height;
      if (v === S.video) curArea = area;
      if (area > bestArea) {
        best = v;
        bestArea = area;
      }
    }
    // küçük boyut oynamalarında video değiştirme
    if (curArea && bestArea <= curArea * 1.2) return S.video;
    return best;
  }

  function resetMediaState() {
    S.dom.text = "";
    S.dom.seen = false;
    S.dom.live = null;
    S.dom.history.length = 0;
    S.bridge.verifiedId = null;
    S.bridge.mismatch = 0;
    S.bridge.lastMismatch = "";
    S.tt.track = null;
    S.tt.sig = "";
    S.tt.cues = [];
    S.tt.choice = null;
    S.absentMs = 0;
    S.domAbsent = false;
    S.pendingSeek = null;
    S.lang.code = "";
    S.lang.votes.clear();
    resetPlayback();
    S.autoPaused = false;
  }

  function resetPlayback() {
    S.ap.track = null;
    S.ap.handled = null;
    S.hold = null;
  }

  function bindVideo(v) {
    if (v === S.video) return;
    dispose("video");
    if (S.tt.off) {
      S.tt.off();
      S.tt.off = null;
    }
    if (S.resizeObserver) {
      S.resizeObserver.disconnect();
      S.resizeObserver = null;
    }
    if (S.video) S.video.classList.remove("ak-hide-cue");
    closeCard();
    S.video = v;
    resetMediaState();
    setSource(NO_SOURCE);
    if (!v) return;

    listen("video", v, "play", onPlay);
    listen("video", v, "playing", onPlay);
    listen("video", v, "pause", () => tick());
    listen("video", v, "ended", () => tick());
    listen("video", v, "timeupdate", () => tick());
    listen("video", v, "seeking", onSeeking);
    listen("video", v, "seeked", () => {
      S.pendingSeek = null;
      tick();
    });
    listen("video", v, "emptied", () => {
      resetMediaState();
      scheduleEval();
    });
    const tracks = v.textTracks;
    if (tracks && typeof tracks.addEventListener === "function") {
      listen("video", tracks, "addtrack", scheduleEval);
      listen("video", tracks, "removetrack", scheduleEval);
      listen("video", tracks, "change", scheduleEval);
    }
    if (typeof ResizeObserver === "function") {
      S.resizeObserver = new ResizeObserver(guard(schedulePosition));
      S.resizeObserver.observe(v);
    }
  }

  function scheduleEval() {
    if (S.timers.evalT) return;
    S.timers.evalT = setTimeout(
      guard(() => {
        S.timers.evalT = 0;
        if (!S.video) return;
        evaluateSource();
        updateSession();
        tick();
        ensureLoop();
      }),
      50
    );
  }

  function updateSession() {
    const want = !!S.video && (isNetflix || S.src.kind !== "none");
    if (want !== S.active) setSession(want);
    refreshNativeHiding();
    maybeWarmAi();
  }

  // AI yalnızca altyazı kaynağı bulunmuş bir oturumda ve bir kez ısıtılır.
  function maybeWarmAi() {
    if (S.aiWarmed || !S.active || S.src.kind === "none") return;
    if (!S.settings.enabled || !S.settings.aiEnabled) return;
    S.aiWarmed = true;
    send({ type: "aiWarm" });
  }

  function setSession(on) {
    if (on === S.active) return;
    S.active = on;
    if (on) {
      ensureOverlay();
      listen("session", document, "fullscreenchange", () => {
        positionOverlay();
        tick();
      });
      listen("session", window, "resize", schedulePosition, { passive: true });
      listen("session", window, "scroll", schedulePosition, { passive: true, capture: true });
      listen("session", document, "mousemove", wake, { passive: true });
      // window + capture: sayfanın document/oynatıcı dinleyicilerinden önce yakala
      for (const type of ["click", "mousedown", "mouseup", "pointerdown", "pointerup", "dblclick"]) {
        listen("session", window, type, onPointerEvent, true);
      }
      listen("session", window, "contextmenu", onContextMenu, true);
      applyAppearance();
      updateBadge();
      positionOverlay();
      UI.renderedCue = null;
      render();
      ensureLoop();
    } else {
      dispose("session");
      clearTimer("raf");
      clearTimer("posRaf");
      clearTimer("tr");
      clearTimer("toast");
      clearTimer("wake");
      closeCard();
      S.shown = null;
      if (UI.host) UI.host.remove();
      UI.boxSig = "";
      refreshNativeHiding();
    }
    syncHousekeeping();
    reportUp();
    if (on) ensureHeartbeat();
  }

  function shutdown() {
    if (S.dead) return;
    try {
      stopRun();
    } catch { /* yoksay */ }
    S.dead = true;
    for (const scope of Object.keys(disposers)) dispose(scope);
    for (const name of Object.keys(S.timers)) clearTimer(name);
    try {
      if (S.dom.observer) S.dom.observer.disconnect();
      if (S.videoObserver) S.videoObserver.disconnect();
      if (S.resizeObserver) S.resizeObserver.disconnect();
      if (UI.host) UI.host.remove();
      removePageStyle();
      document.documentElement.classList.remove("ak-hide-native");
    } catch { /* yoksay */ }
  }

  /* ════════════════════════════════════════════════════════════════════
   * 7. Altyazı kaynakları
   * ════════════════════════════════════════════════════════════════════ */

  /* ── 7a. Oynatıcının DOM altyazısı ── */

  function refreshDomContainers() {
    let found;
    try {
      found = document.querySelectorAll(CAPTION_SELECTOR);
    } catch {
      return;
    }
    const tops = [];
    for (const el of found) {
      if (!el.parentElement || !el.parentElement.closest(CAPTION_SELECTOR)) tops.push(el);
    }
    const cur = S.dom.containers;
    if (tops.length === cur.length && tops.every((el, i) => el === cur[i])) return;
    if (S.dom.observer) S.dom.observer.disconnect();
    S.dom.containers = tops;
    if (!tops.length) return;
    if (!S.dom.observer) S.dom.observer = new MutationObserver(guard(scheduleDomRead));
    for (const el of tops) {
      S.dom.observer.observe(el, { childList: true, subtree: true, characterData: true });
    }
  }

  // Oynatıcı bir cue'yu birkaç ayrı mutasyonla çizebilir: kısa süre bekleyip tek seferde oku.
  function scheduleDomRead() {
    if (S.timers.domRead) return;
    S.timers.domRead = setTimeout(
      guard(() => {
        S.timers.domRead = 0;
        readDomNow();
      }),
      30
    );
  }

  function extractText(root) {
    let out = "";
    let budget = 600;
    const walk = (node) => {
      for (let c = node.firstChild; c && budget > 0; c = c.nextSibling) {
        budget--;
        if (c.nodeType === 3) {
          out += c.nodeValue;
        } else if (c.nodeType === 1) {
          const tag = c.tagName;
          if (tag === "BR") {
            out += "\n";
            continue;
          }
          if (tag === "STYLE" || tag === "SCRIPT") continue;
          const block = tag === "DIV" || tag === "P" || tag === "LI";
          if (block) out += "\n";
          walk(c);
          if (block) out += "\n";
        }
      }
    };
    walk(root);
    return out;
  }

  function readDomNow() {
    if (!S.video) return;
    let text = "";
    for (const el of S.dom.containers) {
      if (!isVisible(el)) continue;
      const t = Pure.cleanText(extractText(el));
      if (t) text = text ? text + "\n" + t : t;
    }
    if (text.length > 500) text = ""; // altyazı olamayacak kadar uzun
    if (text === S.dom.text) return;
    const prev = S.dom.text;
    S.dom.text = text;
    onDomText(prev, text);
  }

  function onDomText(prev, text) {
    const v = S.video;
    if (!v) return;
    const t = nowMs();
    if (text) {
      S.dom.seen = true;
      S.absentMs = 0;
      S.domAbsent = false;
      if (S.bridge.tracks.length) validateBridge(t, text);
    }
    updateDomHistory(text, t);
    evaluateSource();
    updateSession();
    tick();
    ensureLoop();
  }

  function updateDomHistory(text, t) {
    const d = S.dom;
    const live = d.live;
    if (live && text && text !== live.text && text.includes(live.text)) {
      live.text = text; // aynı cümle büyüyor (kayan/parça parça çizim)
      return;
    }
    let ended = null;
    if (live) {
      const seekRecent = performance.now() < d.suppressUntil;
      Pure.historyClose(live, seekRecent ? d.preSeekT : t);
      ended = live;
      d.live = null;
    }
    if (text) d.live = Pure.historyAdd(d.history, t, text, 400);
    if (ended && S.src.kind === "dom") maybeDomAutoPause(ended);
  }

  function maybeDomAutoPause(ended) {
    const v = S.video;
    if (!v || !S.settings.autoPause || v.paused || v.ended) return;
    if (performance.now() < S.dom.suppressUntil) return;
    if (ended.end - ended.start < 250) return; // geçiş kırpışması
    const key = Pure.cueKey({ start: ended.start, end: 0 });
    if (S.ap.handled === key) return;
    S.ap.handled = key;
    S.hold = ended;
    S.autoPaused = true;
    pauseSafe(v);
  }

  /* ── 7b. Bridge track'leri ── */

  function postToBridge(msg) {
    try {
      const origin = location.origin;
      window.postMessage(msg, origin && origin !== "null" ? origin : "*");
    } catch { /* yoksay */ }
  }

  function addBridgeTrack(track) {
    if (!track || typeof track !== "object" || typeof track.id !== "string" || !Array.isArray(track.cues)) return;
    const b = S.bridge;
    // her "hello" tampondaki track'leri aynı id ile yeniden yollar
    if (b.tracks.some((x) => x.id === track.id && x.rawCount === track.cues.length)) return;
    const raw = [];
    const n = Math.min(track.cues.length, 20000);
    for (let i = 0; i < n; i++) {
      const c = track.cues[i];
      if (!c || typeof c.text !== "string") continue;
      raw.push({ start: c.start, end: c.end, text: Pure.cleanText(c.text.slice(0, 600)) });
    }
    const cues = Pure.buildCueList(raw);
    if (!Pure.looksLikeSubtitles(cues)) return;
    const clean = { id: track.id, receivedAt: Number(track.receivedAt) || Date.now(), lang: typeof track.lang === "string" ? track.lang : "", cues, rawCount: track.cues.length };
    const at = b.tracks.findIndex((x) => x.id === clean.id);
    if (at >= 0) b.tracks.splice(at, 1);
    b.tracks.push(clean);
    if (b.tracks.length > MAX_TRACKS) b.tracks.splice(0, b.tracks.length - MAX_TRACKS);
    if (b.verifiedId && !b.tracks.some((x) => x.id === b.verifiedId)) b.verifiedId = null;
    if (S.video) {
      if (S.dom.text) validateBridge(nowMs(), S.dom.text);
      scheduleEval();
    }
  }

  function validateBridge(t, text) {
    const b = S.bridge;
    if (!Pure.normalizeForMatch(text)) return; // "♪" gibi karşılaştırılamayan metin
    const matches = Pure.matchTracks(b.tracks, t, text, MATCH_TOL_MS);
    if (b.verifiedId) {
      if (matches.includes(b.verifiedId)) {
        b.mismatch = 0;
        b.lastMismatch = "";
      } else if (text !== b.lastMismatch) {
        b.lastMismatch = text;
        if (++b.mismatch >= MISMATCH_LIMIT) {
          b.verifiedId = null;
          b.mismatch = 0;
        }
      }
    }
    if (!b.verifiedId && matches.length) {
      // birden çok eşleşme varsa en son gelen track
      let best = null;
      for (const tr of b.tracks) {
        if (matches.includes(tr.id) && (!best || tr.receivedAt >= best.receivedAt)) best = tr;
      }
      b.verifiedId = best ? best.id : null;
      b.mismatch = 0;
      b.lastMismatch = "";
    }
  }

  function bridgeSeek(ms) {
    return new Promise((resolve) => {
      const id = "s" + ++S.bridge.seq;
      const done = (res) => {
        if (!S.bridge.pending.delete(id)) return;
        clearTimeout(timer);
        resolve(res);
      };
      const timer = setTimeout(() => done({ ok: false, error: "timeout" }), 1500);
      S.bridge.pending.set(id, done);
      postToBridge({ __ak: true, from: "content", type: "seek", id, ms });
    });
  }

  /* ── 7c. video.textTracks ── */

  function isSubtitleKind(tr) {
    return tr && (tr.kind === "subtitles" || tr.kind === "captions");
  }

  function hasSubtitleTextTracks(v) {
    const list = v.textTracks;
    if (!list) return false;
    for (let i = 0; i < list.length; i++) {
      if (isSubtitleKind(list[i])) return true;
    }
    return false;
  }

  function cueCount(tr) {
    try {
      return tr.cues ? tr.cues.length : 0;
    } catch {
      return 0;
    }
  }

  function activeCueMatches(tr, domText) {
    if (!domText) return false;
    try {
      const ac = tr.activeCues;
      if (!ac || !ac.length) return false;
      const parts = [];
      for (let i = 0; i < ac.length; i++) parts.push(Pure.stripCueTags(ac[i].text || ""));
      return Pure.textsMatch(parts.join(" "), domText);
    } catch {
      return false;
    }
  }

  function pickTextTrack(v, hasContainers) {
    const list = v.textTracks;
    if (!list || !list.length) return null;
    let showing = null;
    const hidden = [];
    for (let i = 0; i < list.length; i++) {
      const tr = list[i];
      if (!isSubtitleKind(tr) || tr.mode === "disabled" || !cueCount(tr)) continue;
      if (tr.mode === "showing") showing = showing || tr;
      else hidden.push(tr);
    }
    let chosen = showing;
    let isHidden = false;
    // "hidden" track: oynatıcı cue'ları kendi DOM'unda çiziyor (Plyr, ArtPlayer, DPlayer…).
    // Yalnızca bilinen bir kapsayıcı varsa güvenilir; kapalı mı diye DOM'dan anlaşılır.
    if (!chosen && hasContainers && hidden.length) {
      isHidden = true;
      if (hidden.length === 1) chosen = hidden[0];
      else chosen = hidden.find((tr) => activeCueMatches(tr, S.dom.text)) || (hidden.includes(S.tt.choice) ? S.tt.choice : null);
    }
    if (!chosen) return null;
    S.tt.choice = chosen;
    loadTrackCues(chosen);
    if (!S.tt.cues.length) return null;
    let id = S.tt.ids.get(chosen);
    if (!id) {
      id = S.tt.nextId++;
      S.tt.ids.set(chosen, id);
    }
    return { track: chosen, hidden: isHidden, id };
  }

  function loadTrackCues(tr) {
    const cues = tr.cues;
    const n = cues.length;
    const sig = n + "|" + cues[0].startTime + "|" + cues[n - 1].endTime;
    if (tr === S.tt.track && sig === S.tt.sig) return;
    if (tr !== S.tt.track) {
      if (S.tt.off) S.tt.off();
      const h = guard(scheduleEval);
      tr.addEventListener("cuechange", h);
      S.tt.off = () => tr.removeEventListener("cuechange", h);
    }
    S.tt.track = tr;
    S.tt.sig = sig;
    const raw = [];
    for (let i = 0; i < n; i++) {
      const c = cues[i];
      raw.push({ start: c.startTime * 1000, end: c.endTime * 1000, text: Pure.stripCueTags(c.text || "") });
    }
    S.tt.cues = Pure.buildCueList(raw);
  }

  function trackLang(tr) {
    const l = typeof tr.language === "string" ? tr.language.trim() : "";
    return /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(l) ? l : "";
  }

  /* ── 7d. Kaynak seçimi ── */

  function evaluateSource() {
    const v = S.video;
    let next = NO_SOURCE;
    if (v) {
      const b = S.bridge;
      const hasContainers = S.dom.containers.length > 0;
      const verified = b.verifiedId ? b.tracks.find((t) => t.id === b.verifiedId) : null;

      if (!isNetflix) {
        const tt = pickTextTrack(v, hasContainers);
        if (tt) next = { kind: "cue", origin: "tt", key: "tt:" + tt.id, cues: S.tt.cues, needsDom: tt.hidden, lang: trackLang(tt.track) };
      }
      if (next === NO_SOURCE && verified && hasContainers) {
        next = { kind: "cue", origin: "bridge", key: "bridge:" + verified.id, cues: verified.cues, needsDom: true, lang: verified.lang };
      }
      if (next === NO_SOURCE && !isNetflix && !hasContainers && b.tracks.length === 1 && !hasSubtitleTextTracks(v)) {
        next = { kind: "cue", origin: "bridge", key: "bridge-solo:" + b.tracks[0].id, cues: b.tracks[0].cues, needsDom: false, lang: b.tracks[0].lang };
      }
      if (next === NO_SOURCE && hasContainers && S.dom.seen) {
        next = { kind: "dom", origin: "dom", key: "dom", cues: S.dom.history, needsDom: false, lang: "" };
      }
    }
    setSource(next);
  }

  function setSource(next) {
    const prev = S.src;
    if (prev.key === next.key) {
      if (prev !== NO_SOURCE) {
        prev.cues = next.cues; // liste büyümüş olabilir (hls.js); durum cue anahtarlarıyla tutulduğu için güvenli
        prev.needsDom = next.needsDom;
        prev.lang = next.lang;
      }
      return;
    }
    S.src = next;
    resetPlayback();
    closeCard();
    S.absentMs = 0;
    // DOM'a bağlı kaynakta, oynatıcıda metin görülene kadar overlay'i açma
    S.domAbsent = next.needsDom && !S.dom.text;
    updateBadge();
  }

  function trackAbsence(dt) {
    const s = S.src;
    const v = S.video;
    if (!v || s.kind !== "cue" || !s.needsDom) {
      S.domAbsent = false;
      S.absentMs = 0;
      return;
    }
    if (S.dom.text) {
      S.absentMs = 0;
      S.domAbsent = false;
      return;
    }
    if (v.paused || v.ended) return;
    if (Pure.findCueIndexAt(s.cues, nowMs()) >= 0) {
      S.absentMs += dt;
      if (S.absentMs >= ABSENT_LIMIT_MS) S.domAbsent = true;
    }
  }

  /* ════════════════════════════════════════════════════════════════════
   * 8. Oynatma: zaman takibi, otomatik duraklatma, sarma
   * ════════════════════════════════════════════════════════════════════ */

  function nowMs() {
    const v = S.video;
    return v ? Math.round(v.currentTime * 1000) : 0;
  }

  function seekPending() {
    const p = S.pendingSeek;
    if (!p) return null;
    if (performance.now() - p.at > 1500) {
      S.pendingSeek = null;
      return null;
    }
    return p;
  }

  function playSafe(v) {
    try {
      const p = v.play();
      if (p && typeof p.catch === "function") p.catch(() => {});
    } catch { /* yoksay */ }
  }

  function pauseSafe(v) {
    try {
      v.pause();
    } catch { /* yoksay */ }
  }

  function ensureLoop() {
    const v = S.video;
    if (S.timers.raf || S.dead || !S.active || !v || v.paused || v.ended || S.src.kind !== "cue") return;
    S.timers.raf = requestAnimationFrame(loopStep);
  }

  const loopStep = guard(() => {
    S.timers.raf = 0;
    tick();
    ensureLoop();
  });

  function tick() {
    const v = S.video;
    if (!v || !S.active) return;
    const t = nowMs();
    const playing = !v.paused && !v.ended;
    const s = S.src;
    let show = null;

    if (s.kind === "cue") {
      if (playing && S.settings.autoPause && !seekPending()) {
        const r = Pure.autoPauseStep(S.ap, s.cues, t, PAUSE_LEAD_MS, LATE_PAUSE_MS);
        if (r.pause) {
          S.hold = r.cue;
          S.autoPaused = true;
          pauseSafe(v);
        }
      }
      if (S.hold && v.paused) {
        show = S.hold; // zaman bitişi birkaç ms geçse de aynı cümle ekranda kalır
      } else {
        const i = Pure.findCueIndexAt(s.cues, t);
        show = i >= 0 ? s.cues[i] : null;
      }
      if (s.needsDom && S.domAbsent) show = null;
    } else if (s.kind === "dom") {
      show = S.hold && v.paused ? S.hold : S.dom.live;
    }

    S.lastT = t;
    setShown(show);
  }

  function onPlay() {
    stopSpeaking();
    // kullanıcı devam ettirdi: tutulan cümle bırakılır, "handled" işareti kalır
    S.hold = null;
    S.autoPaused = false;
    tick();
    ensureLoop();
  }

  function noteSeek() {
    S.dom.preSeekT = S.lastT;
    S.dom.suppressUntil = performance.now() + 700;
    resetPlayback();
    S.autoPaused = false;
    closeCard();
  }

  function onSeeking() {
    const t = nowMs();
    // hls.js gibi oynatıcıların takılma düzeltmeleri (küçük sıçrama) sarma değildir
    if (Math.abs(t - S.lastT) > NUDGE_MS) noteSeek();
    tick();
  }

  function seekTo(ms) {
    const v = S.video;
    if (!v) return;
    const target = Math.max(0, Math.round(ms));
    noteSeek();
    S.pendingSeek = { ms: target, at: performance.now() };
    if (isNetflix) {
      // Netflix'te currentTime ataması oynatıcıyı çökertir: yalnızca bridge
      bridgeSeek(target).then(
        guard((res) => {
          if (res && res.ok) {
            if (S.video === v) playSafe(v);
          } else {
            S.pendingSeek = null;
            toast("Sarma yapılamadı");
          }
        })
      );
      return;
    }
    try {
      v.currentTime = target / 1000;
    } catch {
      S.pendingSeek = null;
    }
    playSafe(v);
  }

  /* ════════════════════════════════════════════════════════════════════
   * 9. Klavye ve çerçeveler arası aktarım
   * ════════════════════════════════════════════════════════════════════ */

  function isEditableTarget(e) {
    let el = null;
    try {
      el = typeof e.composedPath === "function" ? e.composedPath()[0] : e.target;
    } catch {
      el = e.target;
    }
    const check = (node) => {
      if (!node || node.nodeType !== 1) return false;
      const tag = node.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
      if (node.isContentEditable) return true;
      return typeof node.closest === "function" && !!node.closest('[role="textbox"],[role="searchbox"],[role="combobox"]');
    };
    if (check(el)) return true;
    let active = document.activeElement;
    while (active && active.shadowRoot && active.shadowRoot.activeElement) active = active.shadowRoot.activeElement;
    if (check(active)) return true;
    return document.designMode === "on";
  }

  function swallow(e) {
    e.preventDefault();
    e.stopImmediatePropagation();
  }

  function onKey(e) {
    const code = e.code;
    const isNav = KEY_SET.has(code);
    const cardAct = UI.card ? CARD_KEYS[code] : undefined;
    if (!isNav && !cardAct) return;
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const child = S.active ? null : activeChild();
    if (!S.active && !child) return; // oturum yok: tuşa dokunma
    if (isEditableTarget(e)) return;

    const act = e.type === "keydown" && !e.repeat;
    if (!isNav) {
      if (!S.active) return;
      swallow(e);
      if (act) {
        if (cardAct === "close") closeCard();
        else if (cardAct === "speak") speakCard("word");
        else markCard(cardAct === "known");
      }
      return;
    }
    swallow(e);
    if (!act) return;
    if (S.active) handleKey(code);
    else forwardKey(child, code);
  }

  function handleKey(code) {
    switch (code) {
      case "KeyQ": {
        const on = !S.settings.autoPause;
        updateSetting({ autoPause: on });
        toast("Otomatik duraklatma: " + (on ? "Açık" : "Kapalı"));
        break;
      }
      case "KeyE": {
        const on = !S.settings.showTranslation;
        updateSetting({ showTranslation: on });
        toast("Çeviri satırı: " + (on ? "Açık" : "Kapalı"));
        break;
      }
      case "KeyR":
        revealTranslation();
        break;
      case "KeyA":
        navigate(-1);
        break;
      case "KeyD":
        navigate(1);
        break;
      case "KeyW":
        navigate(0);
        break;
      default:
        break;
    }
  }

  function navigate(dir) {
    const v = S.video;
    if (!v) return;
    const cues = S.src.kind === "none" ? [] : S.src.cues;
    const pending = seekPending();
    const t = pending ? pending.ms : nowMs();
    let anchor = -1;
    if (!pending && S.hold && v.paused) anchor = Pure.indexOfCue(cues, S.hold);
    const idx = Pure.navTarget(cues, t, dir, anchor);
    if (idx < 0) {
      if (dir > 0) {
        // sonraki cümle bilinmiyor (dom modu) ya da yok: yalnızca devam et
        S.hold = null;
        S.autoPaused = false;
        playSafe(v);
        if (S.src.kind === "cue") toast("Sonraki cümle yok");
      } else {
        toast("Henüz cümle yok");
      }
      return;
    }
    seekTo(cues[idx].start + SEEK_OFFSET_MS);
    toast(dir < 0 ? "Önceki cümle" : dir > 0 ? "Sonraki cümle" : "Tekrar");
  }

  /* ── çerçeveler ── */

  function activeChild() {
    const map = S.frames.children;
    if (!map.size) return null;
    const now = performance.now();
    let best = null;
    let bestAt = -1;
    for (const [win, at] of map) {
      if (now - at > 6000) {
        map.delete(win);
      } else if (at > bestAt) {
        best = win;
        bestAt = at;
      }
    }
    return best;
  }

  function reportUp() {
    const active = !S.dead && S.running && (S.active || !!activeChild());
    if (!S.active) clearTimer("beat");
    if (window.parent === window) return;
    if (!active && S.frames.lastReported !== true) return;
    S.frames.lastReported = active;
    try {
      window.parent.postMessage({ __ak: true, from: "content", type: "session", active }, "*");
    } catch { /* yoksay */ }
  }

  // Üst çerçevenin content script'i bizden sonra yüklenmiş olabilir: bildirimi yinele.
  // Yalnızca kendi oturumu olan çerçevede döner.
  function ensureHeartbeat() {
    if (S.timers.beat || window.parent === window || S.dead || !S.active) return;
    S.timers.beat = setInterval(guard(reportUp), 2000);
  }

  function forwardKey(child, code) {
    try {
      child.postMessage({ __ak: true, from: "content", type: "key", code }, "*");
    } catch { /* yoksay */ }
  }

  function onMessage(e) {
    const d = e.data;
    if (!d || typeof d !== "object" || d.__ak !== true) return;
    const source = e.source;
    if (source === window) {
      if (d.from !== "bridge") return;
      if (d.type === "track") {
        addBridgeTrack(d.track);
      } else if (d.type === "result" && typeof d.id === "string") {
        const done = S.bridge.pending.get(d.id);
        if (done) done({ ok: d.ok === true, error: typeof d.error === "string" ? d.error : "" });
      }
      return;
    }
    if (d.from !== "content" || !source) return;
    if (d.type === "session") {
      if (typeof d.active !== "boolean") return;
      let isChild = false;
      try {
        isChild = source.parent === window;
      } catch { /* yoksay */ }
      if (!isChild) return;
      if (d.active) S.frames.children.set(source, performance.now());
      else S.frames.children.delete(source);
      reportUp(); // aracı çerçeve zamanlayıcı tutmaz: alt çerçevenin her bildirimini yukarı aktarır
    } else if (d.type === "key") {
      if (window.parent === window || source !== window.parent) return;
      if (typeof d.code !== "string" || !KEY_SET.has(d.code)) return;
      if (S.active) {
        handleKey(d.code);
      } else {
        const child = activeChild();
        if (child) forwardKey(child, d.code);
      }
    }
  }

  /* ════════════════════════════════════════════════════════════════════
   * 10. Çeviri
   * ════════════════════════════════════════════════════════════════════ */

  function translationFor(text) {
    const sentence = Pure.flat(text);
    const lang = S.settings.targetLang;
    const key = lang + "|" + sentence;
    const cache = S.tr.cache;
    let entry = cache.get(key);
    if (entry && !(entry.state === "error" && Date.now() - entry.at > 8000)) return entry;

    entry = { state: "pending", translation: "", detected: "", at: Date.now(), promise: null, sentence };
    if (!Pure.hasLetters(sentence)) {
      entry.state = "skip";
      entry.promise = Promise.resolve(entry);
      cache.set(key, entry);
      return entry;
    }
    cache.set(key, entry);
    if (cache.size > 1500) cache.delete(cache.keys().next().value);

    const mine = entry;
    const from = fromLang();
    entry.promise = send({ type: "translate", text: sentence, to: lang, from }).then((res) => {
      if (res && res.ok && typeof res.translation === "string") {
        mine.state = "done";
        mine.translation = res.translation;
        mine.detected = typeof res.detectedLang === "string" ? res.detectedLang : "";
        if (from === "auto") noteLang(mine.detected);
        S.tr.fails = 0;
        S.tr.toasted = false;
      } else {
        mine.state = "error";
        mine.at = Date.now();
        if (++S.tr.fails >= 3 && !S.tr.toasted) {
          S.tr.toasted = true;
          toast("Çeviri şu an yapılamıyor");
        }
      }
      if (!S.dead && S.shown && lang === S.settings.targetLang && Pure.flat(S.shown.text) === sentence) {
        try {
          renderTranslation();
        } catch (err) {
          report(err);
        }
      }
      return mine;
    });
    return entry;
  }

  function fromLang() {
    return S.src.lang || S.lang.code || "auto";
  }

  // Tek bir kısa satırın yanlış algılanması kaynağı sabitlemesin: iki oy gerekir.
  function noteLang(code) {
    if (!code || code === "auto" || code === "und") return;
    const votes = S.lang.votes;
    const n = (votes.get(code) || 0) + 1;
    votes.set(code, n);
    if (n >= 2 && n > (votes.get(S.lang.code) || 0)) S.lang.code = code;
  }

  function revealTranslation() {
    if (!S.settings.blurTranslation || S.revealed || !S.shown) return;
    S.revealed = true;
    renderTranslation();
  }

  // Önbellekteki (ya da süren) çeviri; istek başlatmaz.
  function peekTranslation(text) {
    const entry = S.tr.cache.get(S.settings.targetLang + "|" + Pure.flat(text));
    if (!entry || (entry.state === "error" && Date.now() - entry.at > 8000)) return null;
    return entry;
  }

  // Çeviri isteği, cümle ekranda kısa bir süre kaldıktan sonra gider; önbellektekiler anında görünür.
  function scheduleTranslate() {
    clearTimer("tr");
    const cue = S.shown;
    if (!cue || !S.active || !S.settings.showTranslation) return;
    if (peekTranslation(cue.text)) {
      prefetchAhead(cue);
      return;
    }
    S.timers.tr = setTimeout(
      guard(() => {
        S.timers.tr = 0;
        if (!Pure.sameCue(S.shown, cue)) return;
        translationFor(cue.text);
        prefetchAhead(cue);
      }),
      TRANSLATE_DWELL_MS
    );
  }

  // Ön-yükleme yalnızca video oynarken.
  function prefetchAhead(cue) {
    const v = S.video;
    if (!v || v.paused || v.ended || S.src.kind !== "cue") return;
    const cues = S.src.cues;
    const i = Pure.indexOfCue(cues, cue);
    if (i < 0) return;
    const ahead = S.settings.translationEngine === "device" ? PREFETCH_AHEAD_DEVICE : PREFETCH_AHEAD;
    for (let k = 1; k <= ahead && i + k < cues.length; k++) translationFor(cues[i + k].text);
  }

  /* ════════════════════════════════════════════════════════════════════
   * 11. Overlay (Shadow DOM)
   * ════════════════════════════════════════════════════════════════════ */

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function ensureOverlay() {
    if (UI.host) return;
    const host = document.createElement("div");
    host.id = "ak-root";
    const base = {
      position: "fixed", left: "0px", top: "0px", width: "0px", height: "0px", margin: "0", padding: "0",
      border: "0", "z-index": "2147483647", "pointer-events": "none", display: "none", background: "none",
      transform: "none", opacity: "1", visibility: "visible", contain: "layout style"
    };
    for (const [k, val] of Object.entries(base)) host.style.setProperty(k, val, "important");
    const root = host.attachShadow({ mode: "open" });

    const layer = el("div", "ak-layer");
    layer.style.display = "none"; // stil yüklenene kadar biçimsiz içerik görünmesin

    const badge = el("div", "ak-badge");
    badge.dataset.act = "toggle-autopause";
    badge.title = "Q: cümle sonunda otomatik dur";
    badge.append(el("span", "ak-badge-dot"));
    UI.badgeState = el("span", "ak-badge-state");
    UI.badgeMode = el("span", "ak-badge-mode");
    badge.append(UI.badgeState, UI.badgeMode);

    const toastEl = el("div", "ak-toast");
    toastEl.setAttribute("role", "status");

    const sub = el("div", "ak-sub");
    sub.hidden = true;
    const orig = el("div", "ak-line ak-orig");
    const trans = el("div", "ak-line ak-trans");
    const hint = el("div", "ak-hint", "Sol tık: ekle · Sağ tık: yalnızca bak");
    hint.lang = "tr";
    hint.hidden = true;
    sub.append(orig, trans, hint);
    trans.addEventListener("mouseenter", guard(revealTranslation));

    layer.append(badge, toastEl, sub);
    root.append(layer);

    Object.assign(UI, { host, root, layer, sub, orig, trans, hint, badge, toast: toastEl });
    updateHint();
    loadCss(root);
  }

  function loadCss(root) {
    let url;
    try {
      url = chrome.runtime.getURL("src/content/overlay.css");
    } catch {
      return;
    }
    const ready = guard(() => {
      UI.ready = true;
      UI.layer.style.removeProperty("display");
      refreshNativeHiding();
      if (UI.card) positionCard(UI.card);
    });
    fetch(url)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error("css"))))
      .then((css) => {
        try {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync(css);
          root.adoptedStyleSheets = [sheet];
        } catch {
          const style = document.createElement("style");
          style.textContent = css;
          root.prepend(style);
        }
        ready();
      })
      .catch(() => {
        if (S.dead) return;
        try {
          const link = document.createElement("link");
          link.rel = "stylesheet";
          link.href = url;
          link.addEventListener("load", ready, { once: true });
          root.prepend(link);
        } catch { /* yoksay */ }
      });
  }

  // Görünüm ayarları yalnızca host üzerindeki CSS değişkenleri/öznitelikleriyle uygulanır (yeniden çizim yok).
  function applyAppearance() {
    const host = UI.host;
    if (!host) return;
    const st = S.settings;
    const vars = {
      "--ak-scale": String(st.fontScale),
      "--ak-tr-scale": String(st.translationScale),
      "--ak-bg-alpha": String(st.bgOpacity),
      "--ak-offset": st.offsetY + "%",
      "--ak-color-original": st.originalColor,
      "--ak-color-translation": st.translationColor,
      "--ak-color-unknown": st.colorUnknown,
      "--ak-color-new": st.colorNew,
      "--ak-weight": String(st.fontWeight),
      "--ak-font": FONT_STACKS[st.fontFamily] || FONT_STACKS.sans
    };
    for (const [k, v] of Object.entries(vars)) host.style.setProperty(k, v);
    host.setAttribute("data-ak-position", st.position);
    host.setAttribute("data-ak-shadow", st.textShadow ? "on" : "off");
  }

  function containsDeep(ancestor, node) {
    for (let n = node; n; n = n.parentNode || n.host) {
      if (n === ancestor) return true;
    }
    return false;
  }

  function schedulePosition() {
    if (S.timers.posRaf || !S.active) return;
    S.timers.posRaf = requestAnimationFrame(
      guard(() => {
        S.timers.posRaf = 0;
        positionOverlay();
      })
    );
  }

  function positionOverlay() {
    const v = S.video;
    const host = UI.host;
    if (!v || !host || !S.active) return;
    const fs = document.fullscreenElement;
    // tam ekran öğesi videonun kendisiyse (ya da videoyu içermiyorsa) içine çizemeyiz
    const blocked = !!fs && (fs === v || !containsDeep(fs, v));
    if (blocked !== S.nativeFallback) {
      S.nativeFallback = blocked;
      refreshNativeHiding();
    }
    const parent = blocked ? null : fs || document.body;
    if (!parent) {
      host.remove();
      UI.boxSig = "";
      return;
    }
    if (host.parentNode !== parent) {
      parent.appendChild(host);
      UI.boxSig = "";
      UI.offX = 0;
      UI.offY = 0;
    }
    const r = v.getBoundingClientRect();
    if (r.width < 120 || r.height < 80) {
      if (UI.boxSig !== "none") {
        UI.boxSig = "none";
        host.style.setProperty("display", "none", "important");
      }
      return;
    }
    const x = Math.round(r.left);
    const y = Math.round(r.top);
    const w = Math.round(r.width);
    const h = Math.round(r.height);
    const sig = x + "," + y + "," + w + "," + h;
    if (sig === UI.boxSig) return;
    UI.boxSig = sig;
    const place = () => {
      host.style.setProperty("left", x + UI.offX + "px", "important");
      host.style.setProperty("top", y + UI.offY + "px", "important");
    };
    host.style.setProperty("display", "block", "important");
    host.style.setProperty("width", w + "px", "important");
    host.style.setProperty("height", h + "px", "important");
    place();
    // atalardan biri transform/filter kullanıyorsa "fixed" ona göre konumlanır: farkı telafi et
    const hr = host.getBoundingClientRect();
    const dx = x - hr.left;
    const dy = y - hr.top;
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
      UI.offX += dx;
      UI.offY += dy;
      place();
    }
    if (UI.card) positionCard(UI.card);
  }

  /* ── sayfa tarafı: yerel altyazıyı gizleme ── */

  function ensurePageStyle() {
    if (document.getElementById("ak-page-style")) return;
    const style = document.createElement("style");
    style.id = "ak-page-style";
    style.textContent =
      "html.ak-hide-native :is(" + CAPTION_SELECTOR + ") { opacity: 0 !important; }\n" +
      "video.ak-hide-cue::cue { color: transparent !important; background: transparent !important; text-shadow: none !important; }\n" +
      "video.ak-hide-cue::-webkit-media-text-track-container { opacity: 0 !important; }\n";
    (document.head || document.documentElement).appendChild(style);
  }

  function removePageStyle() {
    const style = document.getElementById("ak-page-style");
    if (style) style.remove();
    if (document.documentElement) document.documentElement.classList.remove("ak-hide-native");
    if (S.video) S.video.classList.remove("ak-hide-cue");
  }

  // Yerel altyazı yalnızca overlay gerçekten onun yerini tutabiliyorken gizlenir.
  function refreshNativeHiding() {
    const st = S.settings;
    const hide =
      !S.dead && S.running && S.active && UI.ready && !S.nativeFallback && !S.domAbsent &&
      S.src.kind !== "none" && st.hideNative && (st.showOriginal || st.showTranslation);
    if (hide) ensurePageStyle();
    const rootEl = document.documentElement;
    if (rootEl && rootEl.classList.contains("ak-hide-native") !== hide) rootEl.classList.toggle("ak-hide-native", hide);
    const v = S.video;
    if (v && v.classList.contains("ak-hide-cue") !== hide) v.classList.toggle("ak-hide-cue", hide);
  }

  /* ── altyazı çizimi ── */

  function getSegmenter() {
    if (UI.segmenter === undefined) {
      try {
        UI.segmenter = typeof Intl !== "undefined" && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: "word" }) : null;
      } catch {
        UI.segmenter = null;
      }
    }
    return UI.segmenter;
  }

  function setShown(cue) {
    const prev = S.shown;
    if (Pure.sameCue(prev, cue)) {
      S.shown = cue;
      return;
    }
    S.shown = cue;
    S.revealed = false; // yeni cümle yine bulanık başlar
    if (UI.card && !Pure.sameCue(UI.card.cue, cue)) closeCard();
    render();
    scheduleTranslate();
  }

  function render() {
    if (!UI.host || !S.active) return;
    const cue = S.shown;
    const st = S.settings;
    const visible = !!cue && (st.showOriginal || st.showTranslation);
    UI.sub.hidden = !visible;
    if (!visible) {
      UI.renderedCue = null;
      UI.renderedText = null;
      return;
    }
    if (!Pure.sameCue(UI.renderedCue, cue) || UI.renderedText !== cue.text) {
      UI.renderedCue = cue;
      UI.renderedText = cue.text;
      const frag = document.createDocumentFragment();
      for (const tok of Pure.tokenize(cue.text, getSegmenter())) {
        if (tok.type === "br") {
          frag.append(document.createElement("br"));
        } else if (tok.type === "word") {
          const span = el("span", "ak-word", tok.text);
          const id = Pure.normalizeWordId(tok.text);
          span.dataset.id = id;
          markWord(span, id);
          frag.append(span);
        } else {
          frag.append(document.createTextNode(tok.text));
        }
      }
      UI.orig.replaceChildren(frag);
    }
    UI.orig.hidden = !st.showOriginal;
    renderTranslation();
  }

  function renderTranslation() {
    if (!UI.host) return;
    const cue = S.shown;
    const st = S.settings;
    const row = UI.trans;
    row.classList.toggle("ak-trans--blur", !!st.blurTranslation && !S.revealed);
    if (!cue || !st.showTranslation) {
      row.hidden = true;
      return;
    }
    const entry = peekTranslation(cue.text);
    if (entry && entry.state === "skip") {
      row.hidden = true;
      return;
    }
    if (entry && entry.state === "done") {
      const same =
        Pure.sameLang(entry.detected, st.targetLang) ||
        Pure.normalizeForMatch(entry.translation) === Pure.normalizeForMatch(entry.sentence);
      row.hidden = same || !entry.translation;
      row.classList.remove("ak-trans--pending");
      row.textContent = entry.translation;
      row.lang = st.targetLang;
      return;
    }
    row.hidden = false;
    row.textContent = "";
    row.classList.add("ak-trans--pending");
  }

  function markWord(span, id) {
    const state = id ? Pure.wordState(S.words, id) : "";
    const st = S.settings;
    span.classList.toggle("ak-word--unknown", state === "unknown" && !!st.highlightSaved);
    span.classList.toggle("ak-word--known", state === "known");
    span.classList.toggle("ak-word--new", state === "new" && !!st.highlightNew);
  }

  function refreshWordMarks() {
    if (!UI.orig) return;
    for (const span of UI.orig.querySelectorAll(".ak-word")) markWord(span, span.dataset.id);
  }

  function updateBadge() {
    if (!UI.badge) return;
    const on = S.settings.autoPause;
    UI.badge.dataset.on = on ? "1" : "0";
    UI.badgeState.textContent = "Oto-dur: " + (on ? "Açık" : "Kapalı");
    const kind = S.src.kind;
    UI.badgeMode.textContent = kind === "cue" ? "tam zamanlama" : kind === "dom" ? "sınırlı mod" : "altyazı bekleniyor";
  }

  // Tek seferlik ipucu: ilk kelime tıklamasına kadar görünür.
  function updateHint() {
    if (UI.hint) UI.hint.hidden = S.hintSeen || !S.settings.clickToSave;
  }

  function markHintSeen() {
    if (S.hintSeen) return;
    S.hintSeen = true;
    updateHint();
    storageSet({ hintSeen: true });
  }

  function toast(text) {
    if (!UI.toast || S.dead || !S.active) return;
    UI.toast.textContent = text;
    UI.toast.classList.add("ak-toast--show");
    clearTimer("toast");
    S.timers.toast = setTimeout(
      guard(() => {
        S.timers.toast = 0;
        UI.toast.classList.remove("ak-toast--show");
      }),
      1700
    );
  }

  function wake() {
    const now = performance.now();
    if (now - UI.lastWake < 400 || !UI.layer) return;
    UI.lastWake = now;
    UI.layer.classList.add("ak-awake");
    clearTimer("wake");
    S.timers.wake = setTimeout(
      guard(() => {
        S.timers.wake = 0;
        UI.layer.classList.remove("ak-awake");
      }),
      2600
    );
  }

  /* ── fare olayları: overlay'e ait olanlar sayfaya/oynatıcıya ulaşmaz ── */

  function onPointerEvent(e) {
    const host = UI.host;
    if (!host || !host.isConnected) return;
    if (e.target !== host) {
      if (UI.card && (e.type === "pointerdown" || e.type === "mousedown")) closeCard();
      return;
    }
    // host pointer-events:none olduğundan buraya gelen her olay etkileşimli bir çocuktan gelir
    e.stopImmediatePropagation();
    if (e.type === "mousedown") e.preventDefault(); // odak oynatıcıda kalsın (Space kartı değil videoyu yönetsin)
    if (e.type !== "click") return;
    let path = [];
    try {
      path = e.composedPath();
    } catch { /* yoksay */ }
    handleOverlayClick(path);
  }

  // Kelimeye sağ tık: yalnızca bak (kayıt yok); sitenin/oynatıcının menüsü açılmaz.
  function onContextMenu(e) {
    const host = UI.host;
    if (!host || !host.isConnected || e.target !== host) return;
    let path = [];
    try {
      path = e.composedPath();
    } catch { /* yoksay */ }
    for (const node of path) {
      if (node === UI.root) break;
      if (!node || node.nodeType !== 1 || !node.classList.contains("ak-word")) continue;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!(UI.card && UI.card.anchor === node)) openCard(node, false);
      return;
    }
  }

  function handleOverlayClick(path) {
    let inCard = false;
    for (const node of path) {
      if (node === UI.root) break;
      if (!node || node.nodeType !== 1) continue;
      const act = node.dataset ? node.dataset.act : "";
      if (act) {
        if (node.disabled) return;
        if (act === "unknown") markCard(false);
        else if (act === "known") markCard(true);
        else if (act === "others") markOthersKnown();
        else if (act === "remove") removeCardWord();
        else if (act === "undo") undoAuto();
        else if (act === "speak-word") speakCard("word");
        else if (act === "speak-ctx") speakCard("ctx");
        else if (act === "close") closeCard();
        else if (act === "toggle-autopause") handleKey("KeyQ");
        return;
      }
      if (node.classList.contains("ak-word")) {
        openCard(node, true);
        return;
      }
      if (node.classList.contains("ak-card")) inCard = true;
    }
    if (!inCard) closeCard();
  }

  /* ════════════════════════════════════════════════════════════════════
   * 12. Kelime kartı
   * ════════════════════════════════════════════════════════════════════ */

  // viaLeft: sol tık (clickToSave açıksa bilmediklerime ekler); sağ tık yalnızca sorgular.
  function openCard(wordEl, viaLeft) {
    const cue = S.shown;
    const word = wordEl.textContent || "";
    const id = Pure.normalizeWordId(word);
    if (!cue || !id) return;
    const wantSave = !!viaLeft && !!S.settings.clickToSave;
    markHintSeen();
    if (UI.card && UI.card.anchor === wordEl) {
      const open = UI.card;
      if (wantSave && open.peek) {
        // sağ tıkla açılmış karta sol tık: ekle
        open.peek = false;
        wordEl.classList.remove("ak-word--peek");
        wordEl.classList.add("ak-word--active");
        autoAdd(open);
        fillCard(open);
        positionCard(open);
      } else {
        closeCard();
      }
      return;
    }
    closeCard();
    const v = S.video;
    if (S.settings.pauseOnWordClick && v && !v.paused) pauseSafe(v);

    const to = S.settings.targetLang;
    const from = fromLang();
    const saved = S.wordData.get(id);
    const card = {
      word, id, cue, anchor: wordEl, to, from,
      // kayıtlı kelimede çeviri kayıttan anında gelir; ağ beklenmez
      lookup: saved ? { ok: true, translation: saved.translation, alternatives: saved.alternatives, fromRecord: true } : null,
      ai: undefined,      // undefined: istenmedi, null: yükleniyor
      speaking: null,     // "word" | "ctx": çalan düğme
      speakSeq: 0,
      peek: !viaLeft,     // sağ tıkla açıldı
      auto: null,         // {prev}: sol tıkla otomatik eklendi (Geri al için önceki durum)
      promise: null, aiPromise: null, busy: false, el: null, parts: null
    };
    buildCard(card);
    UI.card = card;
    wordEl.classList.add(card.peek ? "ak-word--peek" : "ak-word--active");
    UI.layer.append(card.el);

    const refresh = () => {
      if (UI.card !== card || S.dead) return; // kart kapandıysa yanıt yok sayılır
      try {
        fillCard(card);
        positionCard(card);
      } catch (err) {
        report(err);
      }
    };

    card.promise = send({ type: "lookup", word, to, from }).then((res) => {
      if (res && res.ok) card.lookup = res;
      else if (!card.lookup) card.lookup = { ok: false };
      if (from === "auto" && card.lookup.ok && typeof res.detectedLang === "string" && !S.lang.code) {
        // kelime bazlı algılama zayıftır: yalnızca henüz hiçbir şey bilinmiyorken oy say
        noteLang(res.detectedLang);
      }
      refresh();
      return card.lookup;
    });

    if (S.settings.aiEnabled) {
      const memoKey = from + "|" + to + "|" + id;
      const memo = S.aiMemo.get(memoKey);
      if (memo) {
        card.ai = memo; // aynı kelime: worker'a bile gidilmez
        card.aiPromise = Promise.resolve(memo);
      } else {
        card.ai = null;
        card.aiPromise = send({ type: "aiWord", word, sentence: Pure.flat(cue.text), from, to }).then((res) => {
          card.ai = res && typeof res === "object" ? res : { ok: false, code: "ai-error" };
          if (card.ai.ok) {
            S.aiMemo.set(memoKey, card.ai);
            if (S.aiMemo.size > 300) S.aiMemo.delete(S.aiMemo.keys().next().value);
          }
          refresh();
          return card.ai;
        });
      }
    }

    if (wantSave) autoAdd(card);
    fillCard(card);
    positionCard(card);
    if (S.settings.speakOnClick) speakCard("word");
  }

  /* ── seslendirme (service worker üzerinden chrome.tts) ── */

  function speakLang(card) {
    return card.from && card.from !== "auto" ? card.from : S.settings.learnLang;
  }

  function syncSpeak(card) {
    const { spkWord, spkCtx, voiceNote } = card.parts;
    const off = S.noVoice.has(speakLang(card));
    for (const [btn, which] of [[spkWord, "word"], [spkCtx, "ctx"]]) {
      btn.classList.toggle("ak-spk--on", card.speaking === which);
      btn.classList.toggle("ak-spk--off", off);
      btn.setAttribute("aria-pressed", String(card.speaking === which));
    }
    voiceNote.hidden = !off;
  }

  // which: "word" | "ctx". Çalan düğmeye yeniden basmak okumayı keser.
  function speakCard(which) {
    const card = UI.card;
    if (!card) return;
    if (card.speaking === which) {
      stopSpeaking();
      return;
    }
    const lang = speakLang(card);
    const text = (which === "ctx" ? Pure.flat(card.cue.text) : card.word).slice(0, 300);
    const seq = ++card.speakSeq;
    card.speaking = which;
    S.speaking = true;
    syncSpeak(card);
    send({ type: "speak", text, lang, rate: S.settings.speechRate }).then(
      guard((res) => {
        if (res && !res.ok && res.code === "no-voice") S.noVoice.add(lang);
        else if (res && res.ok) S.noVoice.delete(lang);
        if (card.speakSeq !== seq) return; // bu arada başka bir okuma başladı
        card.speaking = null;
        S.speaking = false;
        if (UI.card === card) {
          syncSpeak(card);
          positionCard(card);
        }
      })
    );
  }

  function stopSpeaking() {
    const card = UI.card;
    if (card && card.speaking) {
      card.speakSeq++;
      card.speaking = null;
      syncSpeak(card);
    }
    if (!S.speaking) return;
    S.speaking = false;
    send({ type: "stopSpeak" });
  }

  function speakerButton(act, label) {
    const b = cardButton("ak-spk", null, act);
    b.setAttribute("aria-label", label);
    b.title = label;
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    for (const [cls, d] of [["", "M4 9.5h3.5L12 6v12l-4.5-3.5H4z"], ["ak-spk-w1", "M15.5 9.2a4 4 0 0 1 0 5.6"], ["ak-spk-w2", "M18 6.8a7.4 7.4 0 0 1 0 10.4"]]) {
      const path = document.createElementNS(NS, "path");
      path.setAttribute("d", d);
      if (cls) path.setAttribute("class", cls);
      svg.append(path);
    }
    b.append(svg);
    return b;
  }

  // Sol tık: kelimeyi hemen "bilmiyorum" yap. Renk anında değişir; depoya tek yazım gider.
  function autoAdd(card) {
    const ws = Pure.wordState(S.words, card.id);
    if (ws === "unknown") return; // zaten bilmiyorum: yazım yok, count artmaz
    const id = card.id;
    card.auto = { prev: ws };
    setOptimistic(id, false);
    flashAdded(card.anchor);
    const ctx = contextFor(card.cue);
    chainWrite(id, () =>
      ws === "known" ? send({ type: "updateWord", id, patch: { learned: false } }) : saveNewFromCard(card, ctx, false, AUTO_SAVE_WAIT_MS)
    ).then(
      guard((res) => {
        if (res && res.ok) return;
        if (UI.card === card) {
          card.auto = null;
          fillCard(card);
        }
        toast("Kaydedilemedi");
        reloadWords();
      })
    );
  }

  function undoAuto() {
    const card = UI.card;
    if (!card || !card.auto || card.busy) return;
    const prev = card.auto.prev;
    const id = card.id;
    card.auto = null;
    setOptimistic(id, prev === "new" ? null : true);
    fillCard(card);
    positionCard(card);
    toast("Geri alındı: " + card.word);
    chainWrite(id, () => send(prev === "new" ? { type: "removeWord", id } : { type: "updateWord", id, patch: { learned: true } })).then(
      guard((res) => {
        if (res && res.ok) return;
        toast("Geri alınamadı");
        reloadWords();
      })
    );
  }

  function flashAdded(wordEl) {
    wordEl.dataset.flash = "+ eklendi";
    wordEl.classList.add("ak-word--added");
    setTimeout(() => wordEl.classList.remove("ak-word--added"), 900);
  }

  function cardButton(cls, text, act) {
    const b = el("button", cls, text);
    b.type = "button";
    b.dataset.act = act;
    return b;
  }

  function buildCard(card) {
    const root = el("div", "ak-card");
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-label", "Kelime kartı");

    const head = el("div", "ak-card-head");
    const close = cardButton("ak-card-x", "×", "close");
    close.setAttribute("aria-label", "Kapat");
    const state = el("span", "ak-card-state");
    state.lang = "tr"; // büyük harfe çevirirken "yeni" → "YENİ"
    const spkWord = speakerButton("speak-word", "Kelimeyi seslendir (S)");
    const wordWrap = el("span", "ak-card-wordwrap");
    wordWrap.append(el("span", "ak-card-word", card.word), spkWord);
    head.append(wordWrap, state, close);
    const voiceNote = el("div", "ak-card-note ak-card-voice", "Bu dil için ses bulunamadı");
    voiceNote.hidden = true;

    const auto = el("div", "ak-card-auto");
    auto.hidden = true;
    auto.append(el("span", "", "Bilmediklerime eklendi"), cardButton("ak-btn ak-btn--link", "Geri al", "undo"));

    const tr = el("div", "ak-card-tr");
    const alt = el("div", "ak-card-alt");
    const dict = el("div", "ak-card-dict");
    const ai = el("div", "ak-card-ai");

    const ctx = el("div", "ak-card-ctx");
    const ctxText = el("span", "ak-card-ctxtext");
    const spkCtx = speakerButton("speak-ctx", "Cümleyi seslendir");
    spkCtx.classList.add("ak-spk--sm");
    for (const tok of Pure.tokenize(Pure.flat(card.cue.text), getSegmenter())) {
      if (tok.type === "word" && Pure.normalizeWordId(tok.text) === card.id) ctxText.append(el("mark", "", tok.text));
      else ctxText.append(document.createTextNode(tok.text));
    }
    ctx.append(ctxText, spkCtx);

    const actions = el("div", "ak-card-actions");
    const extra = el("div", "ak-card-extra");
    const hint = el("div", "ak-card-hint", "1 / Enter: bilmiyorum · 2: biliyorum · S: dinle · Esc: kapat");
    root.append(auto, head, voiceNote, tr, alt, dict, ai, ctx, actions, extra, hint);
    card.el = root;
    card.parts = { state, auto, tr, alt, dict, ai, actions, extra, spkWord, spkCtx, voiceNote };
  }

  function strList(value, max) {
    return Array.isArray(value) ? value.filter((x) => typeof x === "string" && x.trim()).slice(0, max) : [];
  }

  const AI_ERRORS = {
    "ai-unavailable": "AI hazır değil — eklenti penceresinden indirebilirsin",
    "ai-timeout": "AI: zaman aşımı",
    "ai-unsupported-lang": "AI bu dili desteklemiyor"
  };

  function fillCard(card) {
    const { state, auto, tr, alt, dict, ai, actions, extra } = card.parts;
    const look = card.lookup;
    auto.hidden = !card.auto;
    syncSpeak(card);

    // çeviri + alternatifler
    if (!look) {
      tr.replaceChildren(el("span", "ak-skel ak-skel--a"));
      alt.replaceChildren(el("span", "ak-skel ak-skel--b"));
      alt.hidden = false;
      dict.hidden = true;
    } else if (look.ok) {
      tr.textContent = typeof look.translation === "string" && look.translation ? look.translation : "—";
      const alts = strList(look.alternatives, 8);
      alt.textContent = alts.join(", ");
      alt.hidden = !alts.length;
      const defs = strList(look.definitions, 2);
      const exs = strList(look.examples, 3);
      dict.replaceChildren();
      for (const d of defs) dict.append(el("div", "ak-card-def", d));
      for (const x of exs) dict.append(el("div", "ak-card-ex", x));
      dict.hidden = !defs.length && !exs.length;
    } else {
      tr.replaceChildren(el("span", "ak-card-err", "Çeviri alınamadı"));
      alt.textContent = "";
      alt.hidden = true;
      dict.hidden = true;
    }

    // AI bölümü
    const a = card.ai;
    ai.replaceChildren();
    if (a === undefined || (a && !a.ok && a.code === "ai-disabled")) {
      ai.hidden = true;
    } else {
      ai.hidden = false;
      ai.append(el("div", "ak-card-label", "AI"));
      if (a === null) {
        ai.append(el("span", "ak-skel ak-skel--c"), el("span", "ak-skel ak-skel--b"));
      } else if (a.ok) {
        if (typeof a.meaning === "string" && a.meaning) ai.append(el("div", "ak-card-meaning", a.meaning));
        for (const ex of aiExamples(a)) {
          const row = el("div", "ak-card-aiex");
          row.append(el("div", "ak-card-ex", ex.text));
          if (ex.translation) row.append(el("div", "ak-card-extr", ex.translation));
          ai.append(row);
        }
        if (ai.childNodes.length === 1) ai.hidden = true;
      } else {
        ai.append(el("div", "ak-card-note", AI_ERRORS[a.code] || "AI yanıt veremedi"));
      }
    }

    // durum + düğmeler
    const ws = Pure.wordState(S.words, card.id);
    state.textContent = ws === "known" ? "biliyorum" : ws === "unknown" ? "bilmiyorum" : "yeni";
    state.dataset.state = ws;

    const unknownBtn = cardButton("ak-btn" + (ws === "unknown" ? " ak-btn--on" : ""), "Bilmiyorum", "unknown");
    const knownBtn = cardButton("ak-btn" + (ws === "known" ? " ak-btn--on" : ""), "Biliyorum", "known");
    unknownBtn.classList.add("ak-btn--unknown");
    knownBtn.classList.add("ak-btn--known");
    unknownBtn.setAttribute("aria-pressed", String(ws === "unknown"));
    knownBtn.setAttribute("aria-pressed", String(ws === "known"));
    actions.replaceChildren(unknownBtn, knownBtn);
    if (ws !== "new") actions.append(cardButton("ak-btn ak-btn--ghost", "Kaldır", "remove"));
    for (const b of actions.children) b.disabled = card.busy;

    const others = Pure.newWordsIn(card.cue.text, S.words, card.id, getSegmenter());
    extra.replaceChildren();
    extra.hidden = !others.length;
    if (others.length) {
      const b = cardButton("ak-btn ak-btn--link", "Cümledeki diğer yeni kelimeleri biliyorum (" + others.length + ")", "others");
      b.disabled = card.busy;
      extra.append(b);
    }
  }

  function aiExamples(a) {
    const out = [];
    if (a && a.ok && Array.isArray(a.examples)) {
      for (const ex of a.examples) {
        if (ex && typeof ex.text === "string" && ex.text.trim()) {
          out.push({ text: ex.text.slice(0, 300), translation: typeof ex.translation === "string" ? ex.translation.slice(0, 300) : "" });
        }
        if (out.length >= 3) break;
      }
    }
    return out;
  }

  function positionCard(card) {
    const host = UI.host;
    if (!host || !card.el || !card.anchor.isConnected) return;
    const hr = host.getBoundingClientRect();
    const ar = card.anchor.getBoundingClientRect();
    // dikeyde altyazı kutusuna göre: kart cümlenin öbür satırlarını ve çeviriyi örtmesin
    const sr = UI.sub && !UI.sub.hidden ? UI.sub.getBoundingClientRect() : ar;
    const m = 8;
    const onTop = S.settings.position === "top";
    card.el.style.maxHeight = "";
    const cw = card.el.offsetWidth;
    let ch = card.el.offsetHeight;
    if (!cw || !ch) return;
    // altyazının boş yanına sığmıyorsa kartı kısalt (içi kayar); çok dar kalıyorsa üstüne binmesine izin ver
    const room = onTop
      ? Math.min(hr.height, window.innerHeight - hr.top) - (sr.bottom - hr.top) - 8 - m
      : sr.top - hr.top - 8 - Math.max(m, m - hr.top);
    if (ch > room && room >= 170) {
      ch = Math.floor(room);
      card.el.style.maxHeight = ch + "px";
    }
    // hem video kutusunun hem görünür pencerenin içinde kal
    const minLeft = Math.max(m, m - hr.left);
    const maxLeft = Math.min(hr.width, window.innerWidth - hr.left) - cw - m;
    const minTop = Math.max(m, m - hr.top);
    let left = ar.left - hr.left + ar.width / 2 - cw / 2;
    left = Math.max(minLeft, Math.min(left, Math.max(minLeft, maxLeft)));
    let top;
    if (onTop) {
      // altyazı üstteyken kart altına açılır
      const maxTop = Math.min(hr.height, window.innerHeight - hr.top) - ch - m;
      top = Math.min(sr.bottom - hr.top + 8, Math.max(minTop, maxTop));
    } else {
      top = sr.top - hr.top - ch - 8;
    }
    if (top < minTop) top = minTop;
    card.el.style.left = Math.round(left) + "px";
    card.el.style.top = Math.round(top) + "px";
    card.el.classList.add("ak-card--placed");
  }

  // Kartı kapatmak videoyu başlatmaz.
  function closeCard() {
    const card = UI.card;
    if (!card) return;
    stopSpeaking();
    UI.card = null;
    card.anchor.classList.remove("ak-word--active", "ak-word--peek");
    if (card.el) card.el.remove();
  }

  function mediaTitle() {
    if (isNetflix) {
      const node = document.querySelector('[data-uia="video-title"]');
      if (node) {
        const parts = [];
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const s = n.nodeValue.trim();
          if (s) parts.push(s);
        }
        if (parts.length) return parts.join(" ");
      }
      return (document.title || "").replace(/\s*[-–|]\s*Netflix\s*$/i, "").replace(/^Netflix$/i, "").trim();
    }
    return (document.title || "").trim() || siteHost;
  }

  function mediaUrl(sec) {
    if (isNetflix) return location.origin + location.pathname + "?t=" + sec;
    try {
      const ao = location.ancestorOrigins;
      if (ao && ao.length) return ao[ao.length - 1];
    } catch { /* yoksay */ }
    return location.href;
  }

  function withTimeout(promise, ms) {
    return Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(null), ms))]);
  }

  // Kayıt bağlamı (cümle, başlık, adres, zaman) çağrı anında yakalanır: kart kapanınca cue değişebilir.
  function contextFor(cue) {
    const sec = Math.max(0, Math.floor(cue.start / 1000));
    return { cue, sentence: Pure.flat(cue.text), title: mediaTitle(), url: mediaUrl(sec), videoTime: sec, targetLang: S.settings.targetLang, from: fromLang() };
  }

  function makeEntry(ctx, id, word, learned, extra) {
    const x = extra || {};
    return {
      id,
      word,
      translation: x.translation || "",
      alternatives: x.alternatives || [],
      sentence: ctx.sentence,
      sentenceTranslation: x.sentenceTranslation || "",
      sourceLang: x.sourceLang || (ctx.from !== "auto" ? ctx.from : ""),
      targetLang: ctx.targetLang,
      title: ctx.title,
      url: ctx.url,
      videoTime: ctx.videoTime,
      createdAt: Date.now(),
      learned,
      note: "",
      count: 1,
      examples: x.examples || []
    };
  }

  async function sentenceTranslation(ctx) {
    const tr = await withTimeout(translationFor(ctx.cue.text).promise, 5000);
    return tr && tr.state === "done" ? tr : null;
  }

  // 1 / 2 / Enter ve düğmeler: işaretle, bildir, kartı kapat. Ağ işi arka planda sürer.
  function markCard(learned) {
    const card = UI.card;
    if (!card || card.busy) return;
    const ws = Pure.wordState(S.words, card.id);
    const label = (learned ? "Biliyorum: " : "Bilmiyorum: ") + card.word;
    if (ws === (learned ? "known" : "unknown")) {
      closeCard();
      return;
    }
    const ctx = contextFor(card.cue);
    setOptimistic(card.id, learned); // iyimser: renk hemen değişsin
    closeCard();
    toast(label);

    const id = card.id;
    const work = chainWrite(id, () => (ws === "new" ? saveNewFromCard(card, ctx, learned) : send({ type: "updateWord", id, patch: { learned } })));
    work.then(
      guard((res) => {
        if (res && res.ok) return;
        toast("Kaydedilemedi");
        reloadWords();
      })
    );
  }

  // wait: otomatik eklemede lookup için beklenecek süre; aşılırsa çevirisiz kaydedilir ve
  // çeviri sonradan gelirse updateWord ile eklenir.
  async function saveNewFromCard(card, ctx, learned, wait) {
    try {
      const [look, tr, ai] = await Promise.all([
        withTimeout(card.promise || Promise.resolve(null), wait || 6000),
        wait ? withTimeout(sentenceTranslation(ctx), wait) : sentenceTranslation(ctx),
        // AI yanıtı kaydı bekletmesin: yalnızca hazırsa kullanılır
        withTimeout(card.aiPromise || Promise.resolve(null), 50)
      ]);
      if (S.dead) return { ok: false };
      const ok = !!(look && look.ok);
      if (wait && !look && card.promise) {
        card.promise.then(
          guard((late) => {
            if (!late || !late.ok || typeof late.translation !== "string" || !late.translation) return;
            if (S.words.get(card.id) !== false) return; // bu arada kaldırıldı ya da biliyorum yapıldı
            chainWrite(card.id, () => send({ type: "updateWord", id: card.id, patch: { translation: late.translation } }));
          })
        );
      }
      let examples = aiExamples(ai);
      if (!examples.length && ok) examples = strList(look.examples, 3).map((t) => ({ text: t.slice(0, 300), translation: "" }));
      return await send({
        type: "saveWord",
        entry: makeEntry(ctx, card.id, card.word, learned, {
          translation: ok && typeof look.translation === "string" ? look.translation : "",
          alternatives: ok ? strList(look.alternatives, 8) : [],
          sentenceTranslation: tr ? tr.translation : "",
          sourceLang: (ok && typeof look.detectedLang === "string" && look.detectedLang) || (tr && tr.detected) || "",
          examples
        })
      });
    } catch (err) {
      report(err);
      return { ok: false };
    }
  }

  async function markOthersKnown() {
    const card = UI.card;
    if (!card || card.busy) return;
    const others = Pure.newWordsIn(card.cue.text, S.words, card.id, getSegmenter());
    if (!others.length) return;
    card.busy = true;
    fillCard(card);
    const ctx = contextFor(card.cue);
    let done = 0;
    try {
      const tr = await sentenceTranslation(ctx);
      for (const w of others) {
        if (S.dead) return;
        const res = await send({
          type: "saveWord",
          entry: makeEntry(ctx, w.id, w.word, true, { sentenceTranslation: tr ? tr.translation : "", sourceLang: tr ? tr.detected : "" })
        });
        if (res && res.ok) {
          done++;
          S.words.set(w.id, true);
        }
      }
      if (S.dead) return;
      refreshWordMarks();
      toast(done ? done + " kelime biliyorum olarak işaretlendi" : "Kaydedilemedi");
    } catch (err) {
      report(err);
    } finally {
      card.busy = false;
      if (UI.card === card && !S.dead) {
        fillCard(card);
        positionCard(card);
      }
    }
  }

  async function removeCardWord() {
    const card = UI.card;
    if (!card || card.busy) return;
    card.busy = true;
    fillCard(card);
    try {
      card.auto = null;
      const res = await chainWrite(card.id, () => send({ type: "removeWord", id: card.id }));
      if (S.dead) return;
      if (res && res.ok) {
        S.words.delete(card.id);
        refreshWordMarks();
        toast("Kaldırıldı: " + card.word);
      } else {
        toast("Kaldırılamadı");
      }
    } catch (err) {
      report(err);
    } finally {
      card.busy = false;
      if (UI.card === card && !S.dead) {
        fillCard(card);
        positionCard(card);
      }
    }
  }

  /* ════════════════════════════════════════════════════════════════════
   * 13. Başlangıç
   * ════════════════════════════════════════════════════════════════════ */

  function init() {
    if (!alive()) return;
    try {
      const handler = guard(onStorageChanged);
      chrome.storage.onChanged.addListener(handler);
      disposers.base.push(() => chrome.storage.onChanged.removeListener(handler));
    } catch {
      return;
    }
    storageGet(["settings", "words", "hintSeen"]).then(
      guard((data) => {
        S.hintSeen = data.hintSeen === true;
        applySettings(data.settings);
        setWords(data.words);
      })
    );
  }

  init();
})();
