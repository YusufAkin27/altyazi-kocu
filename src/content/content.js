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
    fontWeight: 500,
    textShadow: true,
    originalColor: "#ffffff",
    translationColor: "#f2d9a0",
    colorUnknown: "#f2b84b",
    colorNew: "#8ecbff",
    clickToSave: true,
    speakOnClick: true,
    speechRate: 0.9,
    bgStyle: "box",       // "box" | "line" | "none"
    boxRadius: 8,         // px, 0–20
    maxWidth: 80,         // video genişliğinin %'si, 40–95
    lineGap: 0.25,        // em, orijinal ile çeviri arası, 0–0.8
    subPos: null,         // {x, y}: kutu merkezi, videoya oranla 0–1 (null: position/offsetY)
    settingsVersion: 2
  };

  const FONT_STACKS = {
    sans: '"Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Roboto, Arial, sans-serif',
    serif: 'Georgia, "Iowan Old Style", "Times New Roman", serif'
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
    ".ytp-caption-window-container",
    // gerçek oynatıcılarda görülenler (Vimeo, Vidstack, THEOplayer, dash.js TTML, Kaltura, Prime Video…)
    ".vp-captions",
    ".vds-captions",
    ".theoplayer-texttracks",
    "#ttml-rendering-div",
    ".playkit-subtitles",
    ".atvwebplayersdk-captions-overlay",
    ".dss-subtitle-renderer-wrapper",
    ".clpp-text-container",
    ".rmp-cc-area"
  ];

  // Bilinmeyen oynatıcılar için ad sezgisi: sınıf/id/etiket adında altyazı çağrışımı.
  const HEUR_NAME = /caption|subtitle|subtitulo|untertitel|sous-?titre|altyaz|timed-?text|text-?tracks?|(^|[^a-z])(subs?|cues?|ttml|vtt)([^a-z]|$)/;
  // Altyazı katmanı olamayacak adlar (düğme, menü, ayar, reklam sayacı…). "subtitle" içindeki "title" sayılmaz.
  const HEUR_NOT = /button|btn|menu|icon|setting|toggle|select|option|tooltip|control|label|title|heading|dialog|modal|style|font|size|color|countdown|error|loading|spinner|poster|thumb|preview|search|input|upload|download|(^|[^a-z])ads?([^a-z]|$)/;
  const HEUR_SKIP_TAGS = new Set(["BUTTON", "INPUT", "SELECT", "OPTION", "LABEL", "A", "STYLE", "SCRIPT", "TRACK", "VIDEO", "AUDIO", "LI", "UL", "OL", "MENU", "SVG", "svg", "PATH", "path", "IMG", "CANVAS", "IFRAME", "FORM", "TEXTAREA", "SOURCE", "LINK", "META", "TEMPLATE"]);
  const HEUR_INSIDE = "button,a[href],select,label,menu,[role=button],[role=menu],[role=menuitem],[role=menuitemradio],[role=listbox],[role=option],[role=tooltip],[role=dialog],[role=slider]";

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
  const PREFETCH_AHEAD_AI = 8;    // bu kadar ilerideki satır çevrilmemişse sıradaki öbek istenir
  const AI_BLOCK = 8;
  const AI_BLOCK_NOW = 3;         // ekrandaki satır bekliyorken küçük öbek: yanıt daha çabuk gelir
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

    // Birlikte çevrilecek ardışık satırlar: `size` satır, son cümle yarım kalmasın diye en çok 4 fazlası.
    // has(k) → satır zaten çevrilmiş ya da isteniyor; öbek orada biter.
    function aiBlock(cues, from, size, has) {
      const textAt = (k) => flat(cues[k].text);
      const indexes = [];
      let k = from;
      while (k < cues.length && indexes.length < size + 4 && !has(k)) {
        const text = textAt(k);
        if (hasLetters(text)) indexes.push(k);
        k++;
        if (indexes.length >= size && /[.!?…。！？]["'”’»)\]]*$/.test(text)) break;
      }
      const context = (a, b) => {
        const out = [];
        for (let n = Math.max(0, a); n < Math.min(cues.length, b); n++) if (hasLetters(textAt(n))) out.push(textAt(n));
        return out;
      };
      return { indexes, lines: indexes.map(textAt), before: context(from - 5, from), after: context(k, k + 3) };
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
      indexOfCue, aiBlock, cuesNear, matchTracks, buildCueList, looksLikeSubtitles, pausePoint, autoPauseStep,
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
  const NO_SOURCE = Object.freeze({ kind: "none", origin: "", key: "none", cues: [], needsDom: false, native: false, lang: "" });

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
    wordScore: new Map(),   // id → öğrenme puanı (0–100; kayıtta yoksa 0)
    drag: null,             // altyazı kutusu sürükleniyor
    dragEndAt: 0,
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

    dom: { containers: [], known: 0, observer: null, text: "", seen: false, live: null, history: [], suppressUntil: 0, preSeekT: 0 },
    bridge: { tracks: [], verifiedId: null, mismatch: 0, lastMismatch: "", helloSent: false, seq: 0, pending: new Map() },
    tt: { track: null, sig: "", cues: [], ids: new WeakMap(), nextId: 1, choice: null, off: null, meta: new WeakSet() },
    deep: { roots: [], videos: [], lastScan: -1e9, empty: 0, off: [] }, // açık shadow root'lar ve içlerindeki videolar
    heur: { sigs: new Map(), confirmed: [], lastT: -1, hidden: new Set() }, // sezgisel altyazı kapsayıcıları
    diag: { last: "", lastAt: 0, timer: 0, error: "", sentEmpty: false },

    absentMs: 0,
    domAbsent: false,       // oynatıcının altyazısı kapalı görünüyor
    nativeFallback: false,  // overlay çizilemiyor (tam ekran öğesi video)
    lastHousekeep: -1e9,

    tr: { cache: new Map(), fails: 0, toasted: false, notices: new Set() },
    frames: { children: new Map(), lastReported: null },
    timers: { hk: 0, scan: 0, deep: 0, diag: 0, tr: 0, evalT: 0, domRead: 0, toast: 0, wake: 0, beat: 0, raf: 0, posRaf: 0 },
    videoObserver: null,
    resizeObserver: null,
    warned: 0
  };

  const UI = {
    host: null, root: null, layer: null, sub: null, orig: null, trans: null,
    badge: null, badgeState: null, badgeMode: null, toast: null,
    ready: false, renderedCue: null, renderedText: null, boxSig: "", offX: 0, offY: 0,
    card: null, lastWake: 0, segmenter: undefined, shadowStyles: []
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
    try {
      S.diag.error = String((err && err.name) || "Error") + ": " + String((err && err.message) || err).slice(0, 120);
    } catch { /* yoksay */ }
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
    s.fontWeight = Math.round(Pure.clampNum(s.fontWeight, 300, 800, D.fontWeight) / 100) * 100;
    s.bgStyle = s.bgStyle === "line" || s.bgStyle === "none" ? s.bgStyle : "box";
    s.boxRadius = Pure.clampNum(s.boxRadius, 0, 20, D.boxRadius);
    s.maxWidth = Pure.clampNum(s.maxWidth, 40, 95, D.maxWidth);
    s.lineGap = Pure.clampNum(s.lineGap, 0, 0.8, D.lineGap);
    const sp = s.subPos;
    s.subPos =
      sp && typeof sp === "object" && Number.isFinite(sp.x) && Number.isFinite(sp.y)
        ? { x: Math.min(1, Math.max(0, sp.x)), y: Math.min(1, Math.max(0, sp.y)) }
        : null;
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

    if (prev.translationEngine !== next.translationEngine) {
      S.tr.cache.clear();
      S.tr.notices.clear();
    }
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
    if (UI.card) positionCard(UI.card);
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
    const scores = new Map();
    if (Array.isArray(list)) {
      for (const w of list) {
        if (!w || typeof w.id !== "string") continue;
        words.set(w.id, w.learned === true);
        const sc = Math.round(Number(w.score));
        if (sc > 0) scores.set(w.id, Math.min(100, sc));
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
    S.wordScore = scores;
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

  const videoList = document.getElementsByTagName("video"); // canlı koleksiyon (shadow DOM dışı)

  /* ── Shadow DOM: web component oynatıcılarda video ve altyazı katmanı shadow root içindedir ── */

  function shadowRootOf(e) {
    if (e.shadowRoot) return e.shadowRoot;
    // kapalı (closed) kökler: yalnızca özel öğelerde ve API varsa
    if (e.localName.indexOf("-") > 0) {
      try {
        if (chrome.dom && typeof chrome.dom.openOrClosedShadowRoot === "function") return chrome.dom.openOrClosedShadowRoot(e) || null;
      } catch { /* yoksay */ }
    }
    return null;
  }

  // Belgeyi bir kez dolaşıp shadow root'ları ve içlerindeki videoları toplar (seyrek çağrılır).
  function scanDeep() {
    const d = S.deep;
    d.lastScan = performance.now();
    const roots = [];
    const videos = [];
    let budget = 40000;
    const visit = (root, depth) => {
      const all = root.querySelectorAll("*");
      for (let i = 0; i < all.length; i++) {
        if (--budget < 0 || roots.length >= 80) return;
        const e = all[i];
        if (e === UI.host) continue;
        const sr = shadowRootOf(e);
        if (!sr) continue;
        roots.push(sr);
        const vs = sr.querySelectorAll("video");
        for (let k = 0; k < vs.length; k++) videos.push(vs[k]);
        if (depth < 6) visit(sr, depth + 1);
      }
    };
    try {
      visit(document, 0);
    } catch { /* yoksay */ }
    const changed = roots.length !== d.roots.length || videos.length !== d.videos.length ||
      roots.some((r, i) => r !== d.roots[i]) || videos.some((v, i) => v !== d.videos[i]);
    d.roots = roots;
    d.videos = videos;
    d.empty = videos.length ? 0 : d.empty + 1;
    if (changed) bindDeepRoots();
  }

  // Medya olayları shadow sınırını aşmaz: video içeren köklere ayrıca kulak ver.
  function bindDeepRoots() {
    const d = S.deep;
    for (const off of d.off.splice(0)) {
      try {
        off();
      } catch { /* yoksay */ }
    }
    if (!S.running) return;
    const h = guard(kick);
    for (const root of d.roots) {
      if (!root.querySelector("video")) continue;
      for (const type of ["play", "loadedmetadata", "timeupdate"]) {
        root.addEventListener(type, h, true);
        d.off.push(() => root.removeEventListener(type, h, true));
      }
      if (S.videoObserver) {
        try {
          S.videoObserver.observe(root, { childList: true, subtree: true });
        } catch { /* yoksay */ }
      }
    }
  }

  function anyVideo() {
    if (videoList.length) return true;
    const dv = S.deep.videos;
    for (let i = 0; i < dv.length; i++) if (dv[i].isConnected) return true;
    return false;
  }

  // Işık DOM'unda video yokken: sayfa değiştikçe, aralığı büyüyen seyrek bir derin tarama.
  function scheduleDeepScan() {
    if (S.timers.deep || !S.running) return;
    const d = S.deep;
    const gap = Math.min(16000, 2000 << Math.min(d.empty, 3));
    S.timers.deep = setTimeout(
      guard(() => {
        S.timers.deep = 0;
        scanDeep();
        if (anyVideo()) kick();
      }),
      Math.max(400, gap - (performance.now() - d.lastScan))
    );
  }

  function queryAllDeep(selector) {
    const out = [];
    try {
      const found = document.querySelectorAll(selector);
      for (let i = 0; i < found.length; i++) out.push(found[i]);
    } catch {
      return out;
    }
    for (const root of S.deep.roots) {
      if (!root.host || !root.host.isConnected) continue;
      try {
        const found = root.querySelectorAll(selector);
        for (let i = 0; i < found.length; i++) out.push(found[i]);
      } catch { /* yoksay */ }
    }
    return out;
  }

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
    kick();
    scheduleDiag();
  }

  function stopRun() {
    if (!S.running) return;
    S.running = false;
    unwatchVideos();
    bindVideo(null);
    setSession(false);
    if (S.dom.observer) S.dom.observer.disconnect();
    S.dom.containers = [];
    S.heur.confirmed = [];
    S.heur.sigs.clear();
    for (const off of S.deep.off.splice(0)) {
      try {
        off();
      } catch { /* yoksay */ }
    }
    S.deep.roots = [];
    S.deep.videos = [];
    dispose("run");
    for (const name of Object.keys(S.timers)) clearTimer(name);
    removePageStyle();
    if (UI.host) UI.host.remove();
    S.frames.children.clear();
    reportUp();
    scheduleDiag();
  }

  // Oturum yokken tek sürekli maliyet bu gözlemcidir; geri çağrısı yalnızca tek seferlik
  // bir zamanlayıcı kurar. Oturum başlayınca kapanır (yerini 1 sn'lik bakım alır).
  function watchForVideos() {
    if (S.videoObserver || !document.documentElement) return;
    S.videoObserver = new MutationObserver(guard(kick));
    S.videoObserver.observe(document.documentElement, { childList: true, subtree: true });
    for (const root of S.deep.roots) {
      if (!root.querySelector("video")) continue;
      try {
        S.videoObserver.observe(root, { childList: true, subtree: true });
      } catch { /* yoksay */ }
    }
  }

  function unwatchVideos() {
    if (S.videoObserver) S.videoObserver.disconnect();
    S.videoObserver = null;
  }

  // Olay güdümlü, en sık saniyede bir bakım. Sayfa sessizse hiçbir şey çalışmaz.
  function kick() {
    if (!S.running || S.timers.hk || S.timers.scan) return;
    if (!anyVideo() && !S.video) {
      scheduleDeepScan();
      return;
    }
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

    // shadow root'lar: kaynak yokken sık, varken (ve yalnızca kök varsa) seyrek yeniden tara
    const d = S.deep;
    const deepGap = S.src.kind === "none" ? 3000 : d.roots.length ? 8000 : Infinity;
    if (now - d.lastScan > deepGap) scanDeep();

    if (!anyVideo()) {
      bindVideo(null);
      setSession(false);
      scheduleDiag();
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
      scheduleDiag();
      return;
    }
    scanHeuristics();
    refreshDomContainers();
    readDomNow();
    evaluateSource();
    trackAbsence(dt);
    updateSession();
    scheduleDiag();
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
    const consider = (v) => {
      const r = v.getBoundingClientRect();
      if (r.width < 200 || r.height < 60 || !isVisible(v)) return;
      const area = r.width * r.height;
      if (v === S.video) curArea = area;
      if (area > bestArea) {
        best = v;
        bestArea = area;
      }
    };
    for (let i = 0; i < videoList.length; i++) consider(videoList[i]);
    for (const v of S.deep.videos) if (v.isConnected) consider(v);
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
      endDrag(false);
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
    scheduleDiag();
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
    const found = queryAllDeep(CAPTION_SELECTOR);
    const tops = [];
    for (const el of found) {
      if (!el.parentElement || !el.parentElement.closest(CAPTION_SELECTOR)) tops.push(el);
    }
    S.dom.known = tops.length;
    // sezgiyle doğrulanmış kapsayıcılar (bilinenlerle iç içe olmayanlar)
    const h = S.heur;
    if (h.confirmed.length) {
      h.confirmed = h.confirmed.filter((el) => el.isConnected);
      for (const el of h.confirmed) {
        if (!tops.some((t) => t === el || containsDeep(t, el) || containsDeep(el, t))) tops.push(el);
      }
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

  /* ── 7a′. Bilinmeyen oynatıcılar: sezgisel altyazı kapsayıcısı ──
   * İki kanıt yolu vardır:
   *  (1) metin eşleşmesi: bir text track'in / bridge track'inin o anki cue metnini birebir gösteren öğe;
   *  (2) ad + davranış: adı altyazıyı çağrıştıran, video kutusunun içinde duran, düğme/menü olmayan
   *      ve metni video ilerlerken değişen öğe.
   * Yalnızca oynatıcının kendi alt ağacı taranır (video kutusundan belirgin büyük olmayan atalar). */

  function playerScope(v) {
    const vr = v.getBoundingClientRect();
    const limit = vr.width * vr.height * 1.6 + 4000;
    let best = v.parentNode;
    let node = v;
    for (let i = 0; i < 8; i++) {
      let p = node.parentNode;
      if (p && p.nodeType === 11) {
        best = p; // shadow root: içindeki her şey oynatıcıya aittir
        p = p.host;
      }
      if (!p || p.nodeType !== 1 || p === document.body || p === document.documentElement) break;
      const r = p.getBoundingClientRect();
      if (r.width * r.height > limit) break;
      best = p;
      node = p;
    }
    return best && typeof best.querySelectorAll === "function" ? best : null;
  }

  function heurName(e) {
    let n = e.localName || "";
    const c = e.getAttribute("class");
    if (c) n += " " + c;
    if (e.id) n += " " + e.id;
    const t = e.getAttribute("data-testid") || e.getAttribute("data-purpose") || e.getAttribute("data-uia");
    if (t) n += " " + t;
    return n.toLowerCase().slice(0, 200);
  }

  function heurNamed(name) {
    return HEUR_NAME.test(name) && !HEUR_NOT.test(name.replace(/subtitles?/g, " "));
  }

  function plausibleCaption(text) {
    return text.length > 0 && text.length <= 300 && Pure.hasLetters(text);
  }

  // Şu an ekranda olması beklenen cue metinleri (track'lerden): DOM'da aranır.
  function expectedTexts(v) {
    const out = [];
    try {
      const list = v.textTracks;
      for (let i = 0; list && i < list.length && out.length < 6; i++) {
        const tr = list[i];
        if (tr.mode === "disabled" || tr.kind === "chapters") continue;
        const ac = tr.activeCues;
        if (!ac || !ac.length) continue;
        const parts = [];
        for (let k = 0; k < ac.length && k < 4; k++) parts.push(Pure.stripCueTags(ac[k].text || ""));
        const joined = Pure.cleanText(parts.join("\n"));
        if (joined.length >= 2 && joined.length <= 400 && Pure.hasLetters(joined)) out.push(joined);
      }
    } catch { /* yoksay */ }
    const t = nowMs();
    for (const tr of S.bridge.tracks) {
      if (out.length >= 8) break;
      const i = Pure.findCueIndexAt(tr.cues, t);
      if (i >= 0 && tr.cues[i].text.length >= 2) out.push(tr.cues[i].text);
    }
    return out;
  }

  function matchesExpected(text, expect) {
    for (const x of expect) {
      if (text.length <= x.length * 1.4 + 4 && Pure.textsMatch(x, text)) return true;
    }
    return false;
  }

  // Yalnızca bu metni taşıyan en üst ataya çık: cue öğesi her seferinde yeniden kurulsa da katman kalıcıdır.
  function liftContainer(e, v) {
    const text = e.textContent;
    let cur = e;
    for (let i = 0; i < 4; i++) {
      const p = cur.parentElement;
      if (!p || p.textContent !== text || containsDeep(p, v) || p.querySelector("video,button,input")) break;
      cur = p;
    }
    return cur;
  }

  function inVideoBox(el, vr) {
    let r = el.getBoundingClientRect();
    if ((!r.width || !r.height) && el.firstElementChild) r = el.firstElementChild.getBoundingClientRect();
    if (!r.width || !r.height) return true; // ölçülemiyor: ad ve davranışa güven
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    return cx >= vr.left - vr.width * 0.05 && cx <= vr.right + vr.width * 0.05 && cy >= vr.top - 4 && cy <= vr.bottom + vr.height * 0.15;
  }

  function scanHeuristics() {
    const v = S.video;
    const h = S.heur;
    const src = S.src;
    // yerel çizim (showing) ya da zaten DOM'a bağlı bir kaynak varken aramaya gerek yok
    if (!v || src.kind === "dom" || (src.kind === "cue" && (src.needsDom || src.native))) return;
    if (S.dom.seen && S.dom.containers.length) return;
    // uzun süre aday çıkmadıysa seyrelt
    h.runs = (h.runs || 0) + 1;
    if (h.misses > 15 && h.runs % 5) return;
    const scope = playerScope(v);
    if (!scope) return;

    const list = [];
    const collect = (root) => {
      const all = root.querySelectorAll("*");
      for (let i = 0; i < all.length && list.length < 3000; i++) list.push(all[i]);
    };
    collect(scope);
    for (const root of S.deep.roots) {
      if (root !== scope && root.host && root.host.isConnected && containsDeep(scope, root.host)) collect(root);
    }

    const expect = expectedTexts(v);
    const vr = v.getBoundingClientRect();
    const t = v.currentTime;
    const playing = !v.paused && !v.ended;
    const seenSigs = new Set();
    let lastCand = null;
    let cands = 0;
    let measured = 0;
    for (let i = 0; i < list.length && cands < 12; i++) {
      const e = list[i];
      if (e === UI.host || HEUR_SKIP_TAGS.has(e.tagName)) continue;
      if (lastCand && lastCand.contains(e)) continue;
      const name = heurName(e);
      const named = heurNamed(name);
      let text = null;
      let byText = false;
      let byBehavior = false;
      if (!named) {
        if (e.childElementCount > 8) continue;
        const raw = e.textContent;
        if (!raw || raw.length < 2 || raw.length > 500) continue;
        text = Pure.cleanText(extractText(e));
        if (expect.length && matchesExpected(text, expect)) {
          byText = true;
        } else {
          // (3) yalnız davranış: adı hiçbir şey söylemeyen, videonun alt/üst bandında ortalı duran ve
          // metni oynarken cümle cümle değişen öğe. Çok daha sıkı koşullarla (aşağıda 2 değişim).
          if (text.length < 6 || text.length > 300 || !Pure.hasLetters(text) || HEUR_NOT.test(name)) continue;
          if (measured++ > 40) continue;
          const r = e.getBoundingClientRect();
          if (!r.width || !r.height || r.height > vr.height * 0.4) continue;
          const cx = (r.left + r.width / 2 - vr.left) / (vr.width || 1);
          const cy = (r.top + r.height / 2 - vr.top) / (vr.height || 1);
          if (Math.abs(cx - 0.5) > 0.22 || cy < 0.02 || cy > 0.98 || (cy > 0.32 && cy < 0.55)) continue;
          byBehavior = true;
        }
      }
      if (containsDeep(e, v)) continue; // videoyu saran kutu altyazı katmanı olamaz
      if (e.closest(HEUR_INSIDE) || e.querySelector("button,input,select,video,iframe,img,canvas")) continue;
      if (text === null) {
        const raw = e.textContent || "";
        text = raw.length > 600 ? "?".repeat(301) : Pure.cleanText(extractText(e));
        if (text && expect.length && matchesExpected(text, expect)) byText = true;
      }
      const target = text ? liftContainer(e, v) : e;
      lastCand = target;
      cands++;
      if (h.confirmed.includes(target)) continue;
      if (text && !inVideoBox(e, vr)) continue;

      const par = target.parentElement;
      const sig = heurName(target) + "<" + (par ? heurName(par).slice(0, 60) + "#" + Array.prototype.indexOf.call(par.children, target) : "");
      if (seenSigs.has(sig)) continue; // aynı imzalı kardeşler birbirinin durumunu bozmasın
      seenSigs.add(sig);
      let st = h.sigs.get(sig);
      if (!st) {
        st = { text, letters: "", t, changes: 0, good: false, ok: false };
        h.sigs.set(sig, st);
        if (h.sigs.size > 40) h.sigs.delete(h.sigs.keys().next().value);
      }
      if (plausibleCaption(text)) st.good = true;
      if (text !== st.text) {
        // Metin, video ilerlerken değişti (başlık/etiket gibi sabit yazılar asla değişmez). Yalnızca
        // rakamı değişen yazılar (geri sayım, süre) değişim sayılmaz.
        const letters = text.replace(/[\d\s\p{P}\p{S}]+/gu, "");
        if ((playing || Math.abs(t - st.t) > 0.25) && (!text || letters !== st.letters)) st.changes++;
        st.text = text;
        if (text) st.letters = letters;
        st.t = t;
      }
      if (byText || (st.good && st.changes >= (byBehavior ? 2 : 1))) st.ok = true;
      if (st.ok && h.confirmed.length < 6) h.confirmed.push(target);
    }
    h.misses = cands ? 0 : (h.misses || 0) + 1;
  }

  /* ── 7b. Bridge track'leri ── */

  function postToBridge(msg) {
    try {
      // window.origin: sandbox'lı iframe'de "null" (opak) döner; location.origin orada yanlış hedef olur.
      const origin = window.origin;
      window.postMessage(msg, typeof origin === "string" && origin && origin !== "null" && !origin.startsWith("file:") ? origin : "*");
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

  function pickHidden(tracks) {
    if (tracks.length <= 1) return tracks[0] || null;
    const live = tracks.filter((tr) => {
      try {
        return tr.activeCues && tr.activeCues.length > 0;
      } catch {
        return false;
      }
    });
    if (live.length === 1) return live[0];
    if (tracks.includes(S.tt.choice)) return S.tt.choice;
    const want = String(S.settings.learnLang || "").toLowerCase().split("-")[0];
    const pool = live.length ? live : tracks;
    return pool.find((tr) => want && String(tr.language || "").toLowerCase().split("-")[0] === want) || pool[0];
  }

  function pickTextTrack(v, hasContainers) {
    const list = v.textTracks;
    if (!list || !list.length) return null;
    let showing = null;
    const hidden = [];
    for (let i = 0; i < list.length; i++) {
      const tr = list[i];
      if (tr.mode === "disabled" || !cueCount(tr)) continue;
      if (!isSubtitleKind(tr)) {
        // DPlayer gibi oynatıcılar altyazıyı "metadata" track'inde tutar (küçük resim track'leri de öyle):
        // yalnızca oynatıcının DOM'undaki metinle birebir eşleştiği görüldüyse altyazı sayılır.
        if (tr.kind !== "metadata") continue;
        if (!S.tt.meta.has(tr)) {
          if (!activeCueMatches(tr, S.dom.text)) continue;
          S.tt.meta.add(tr);
        }
        hidden.push(tr);
        continue;
      }
      if (tr.mode === "showing") showing = showing || tr;
      else hidden.push(tr);
    }
    let chosen = showing;
    let needsDom = false;
    if (!chosen && hidden.length) {
      // "hidden" track: oynatıcı cue'ları kendi çiziyor (Plyr, Vimeo, ArtPlayer, DPlayer…).
      if (hasContainers) {
        // Kapsayıcı varsa altyazının açık/kapalı olduğu DOM'dan anlaşılır. Sezgisel kapsayıcıda
        // (bilinmeyen oynatıcı) metin hiç görülmediyse track tek başına yeterlidir.
        needsDom = S.dom.known > 0 || S.dom.seen;
        if (hidden.length === 1) chosen = hidden[0];
        else chosen = hidden.find((tr) => activeCueMatches(tr, S.dom.text)) || (hidden.includes(S.tt.choice) ? S.tt.choice : null);
        if (!chosen && !needsDom) chosen = pickHidden(hidden.filter(isSubtitleKind));
      } else {
        // Kapsayıcı bulunamadı (canvas, kapalı shadow DOM, tanınmayan oynatıcı): track'in kendisi kaynaktır.
        chosen = pickHidden(hidden.filter(isSubtitleKind));
      }
    }
    if (!chosen) return null;
    S.tt.choice = chosen;
    loadTrackCues(chosen);
    if (!S.tt.cues.length) return null;
    if (chosen !== showing && !needsDom && !Pure.looksLikeSubtitles(S.tt.cues)) return null;
    let id = S.tt.ids.get(chosen);
    if (!id) {
      id = S.tt.nextId++;
      S.tt.ids.set(chosen, id);
    }
    return { track: chosen, needsDom, native: chosen === showing, id };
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
        if (tt) next = { kind: "cue", origin: "tt", key: "tt:" + tt.id, cues: S.tt.cues, needsDom: tt.needsDom, native: tt.native, lang: trackLang(tt.track) };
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
        if (prev.needsDom !== next.needsDom) {
          prev.needsDom = next.needsDom;
          if (next.needsDom && !S.dom.text && !S.dom.seen) S.domAbsent = true;
        }
        prev.native = next.native;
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
    scheduleDiag();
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

  const usesAi = () => S.settings.translationEngine === "ai" || S.settings.translationEngine === "gemini";

  // AI çevirisi bağlama bağlıdır: aynı replik ("Right.") farklı yerlerde ayrı ayrı saklanır.
  function trKey(cue) {
    const base = S.settings.targetLang + "|" + Pure.flat(cue.text);
    if (!usesAi() || S.src.kind !== "cue") return base;
    const i = Pure.indexOfCue(S.src.cues, cue);
    return i > 0 ? base + "|" + Pure.flat(S.src.cues[i - 1].text) : base;
  }

  const usable = (entry) => !!entry && !(entry.state === "error" && Date.now() - entry.at > 8000);

  function storeEntry(key, entry) {
    S.tr.cache.set(key, entry);
    if (S.tr.cache.size > 1500) S.tr.cache.delete(S.tr.cache.keys().next().value);
  }

  const AI_NOTICES = {
    "ai-offline": "Ollama çalışmıyor; Google çevirisi kullanılıyor",
    "ai-origin": "Ollama eklentiye izin vermiyor (Ayarlar > AI ve çeviri); Google kullanılıyor",
    "ai-no-model": "Ollama'da çeviri modeli yok (Ayarlar > AI ve çeviri); Google kullanılıyor",
    "ai-driver": "Ekran kartı sürücüsü Ollama için eski; Google çevirisi kullanılıyor",
    "ai-failed": "Yerel AI yanıt vermedi; Google çevirisi kullanılıyor",
    "gemini-no-key": "Gemini anahtarı girilmemiş (Ayarlar > AI ve çeviri); Google kullanılıyor",
    "gemini-bad-key": "Gemini anahtarı geçersiz (Ayarlar > AI ve çeviri); Google kullanılıyor",
    "gemini-quota": "Gemini kullanım sınırı doldu; Google çevirisi kullanılıyor",
    "gemini-failed": "Gemini yanıt vermedi; Google çevirisi kullanılıyor"
  };

  // cues[from]'dan başlayan öbeği tek istekle çevirtir; her satır kendi kaydına yazılır.
  function requestAiBlock(cues, from, size, urgent) {
    const block = Pure.aiBlock(cues, from, size, (k) => usable(S.tr.cache.get(trKey(cues[k]))));
    if (!block.lines.length) return;
    const lang = S.settings.targetLang;
    const src = fromLang();
    const request = send({
      type: "translateBatch", lines: block.lines, before: block.before, after: block.after,
      title: mediaTitle(), to: lang, from: src, urgent
    });
    block.lines.forEach((sentence, n) => {
      const entry = { state: "pending", translation: "", detected: "", at: Date.now(), promise: null, sentence };
      storeEntry(trKey(cues[block.indexes[n]]), entry);
      entry.promise = request.then((res) => {
        const item = res && res.ok && Array.isArray(res.items) ? res.items[n] : null;
        // Dil oyu öbek başına bir kez verilir.
        settleEntry(entry, item ? { ok: true, ...item } : null, lang, n === 0 && src === "auto");
        return entry;
      });
    });
    request.then((res) => {
      const text = res && res.ok && AI_NOTICES[res.notice];
      if (!text || S.dead || S.tr.notices.has(res.notice)) return;
      S.tr.notices.add(res.notice);
      toast(text);
    });
  }

  function requestAiFor(cue) {
    const known = S.src.kind === "none" ? [] : S.src.cues;
    const i = S.src.kind === "cue" ? Pure.indexOfCue(known, cue) : -1;
    if (i >= 0) {
      requestAiBlock(known, i, AI_BLOCK_NOW, true);
      return;
    }
    // Sınırlı mod: ilerideki satırlar bilinmez, yalnızca görülmüş olanlar bağlam olur.
    const seen = known.filter((c) => c.start < cue.start).slice(-5);
    requestAiBlock([...seen, cue], seen.length, 1, true);
  }

  function translationFor(cue) {
    const sentence = Pure.flat(cue.text);
    const lang = S.settings.targetLang;
    const key = trKey(cue);
    const cache = S.tr.cache;
    let entry = cache.get(key);
    if (usable(entry)) return entry;
    if (usesAi() && Pure.hasLetters(sentence)) {
      requestAiFor(cue);
      entry = cache.get(key);
      if (usable(entry)) return entry;
    }

    entry = { state: "pending", translation: "", detected: "", at: Date.now(), promise: null, sentence };
    if (!Pure.hasLetters(sentence)) {
      entry.state = "skip";
      entry.promise = Promise.resolve(entry);
      cache.set(key, entry);
      return entry;
    }
    storeEntry(key, entry);

    const mine = entry;
    const from = fromLang();
    entry.promise = send({ type: "translate", text: sentence, to: lang, from }).then((res) => {
      settleEntry(mine, res, lang, from === "auto");
      return mine;
    });
    return entry;
  }

  function settleEntry(mine, res, lang, vote) {
    if (res && res.ok && typeof res.translation === "string") {
      mine.state = "done";
      mine.translation = res.translation;
      mine.detected = typeof res.detectedLang === "string" ? res.detectedLang : "";
      if (vote) noteLang(mine.detected);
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
    if (!S.dead && S.shown && lang === S.settings.targetLang && Pure.flat(S.shown.text) === mine.sentence) {
      try {
        renderTranslation();
      } catch (err) {
        report(err);
      }
    }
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
  function peekTranslation(cue) {
    const entry = S.tr.cache.get(trKey(cue));
    return usable(entry) ? entry : null;
  }

  // Çeviri isteği, cümle ekranda kısa bir süre kaldıktan sonra gider; önbellektekiler anında görünür.
  function scheduleTranslate() {
    clearTimer("tr");
    const cue = S.shown;
    if (!cue || !S.active || !S.settings.showTranslation) return;
    if (peekTranslation(cue)) {
      prefetchAhead(cue);
      return;
    }
    S.timers.tr = setTimeout(
      guard(() => {
        S.timers.tr = 0;
        if (!Pure.sameCue(S.shown, cue)) return;
        translationFor(cue);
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
    if (usesAi()) {
      for (let k = i + 1; k <= i + PREFETCH_AHEAD_AI && k < cues.length; k++) {
        if (!Pure.hasLetters(cues[k].text) || peekTranslation(cues[k])) continue;
        requestAiBlock(cues, k, AI_BLOCK, false);
        break;
      }
      return;
    }
    const ahead = S.settings.translationEngine === "device" ? PREFETCH_AHEAD_DEVICE : PREFETCH_AHEAD;
    for (let k = 1; k <= ahead && i + k < cues.length; k++) translationFor(cues[i + k]);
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
    const transRun = el("span", "ak-run");
    trans.append(transRun);
    const hint = el("div", "ak-hint", "Sol tık: ekle · Sağ tık: yalnızca bak");
    hint.lang = "tr";
    hint.hidden = true;
    // tutamaç: altyazıyı videonun içinde taşımak için (çift tık: sıfırla)
    const grip = el("div", "ak-grip");
    grip.title = "Sürükle: altyazıyı taşı · Çift tık: konumu sıfırla";
    grip.setAttribute("aria-label", "Altyazıyı taşı");
    for (let i = 0; i < 6; i++) grip.append(el("i"));
    sub.append(orig, trans, hint, grip);
    trans.addEventListener("mouseenter", guard(revealTranslation));

    const guideV = el("div", "ak-guide ak-guide--v");
    const guideH = el("div", "ak-guide ak-guide--h");
    guideV.hidden = true;
    guideH.hidden = true;

    layer.append(guideV, guideH, badge, toastEl, sub);
    root.append(layer);

    Object.assign(UI, { host, root, layer, sub, orig, trans, transRun, hint, grip, guideV, guideH, badge, toast: toastEl });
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
      placeSub();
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
    vars["--ak-radius"] = st.boxRadius + "px";
    vars["--ak-max-width"] = st.maxWidth + "%";
    vars["--ak-line-gap"] = st.lineGap + "em";
    for (const [k, v] of Object.entries(vars)) host.style.setProperty(k, v);
    host.setAttribute("data-ak-position", st.position);
    host.setAttribute("data-ak-shadow", st.textShadow ? "on" : "off");
    host.setAttribute("data-ak-bg", st.bgStyle);
    if (!(S.drag && S.drag.moved)) setSubPos(st.subPos);
    placeSub();
  }

  /* ── altyazı kutusunun yeri: varsayılan (position/offsetY) ya da elle taşınmış (subPos) ── */

  function setSubPos(pos) {
    const host = UI.host;
    if (!host) return;
    if (pos) {
      host.style.setProperty("--ak-x", (pos.x * 100).toFixed(2) + "%");
      host.style.setProperty("--ak-y", (pos.y * 100).toFixed(2) + "%");
      host.setAttribute("data-ak-free", "1");
    } else {
      host.style.removeProperty("--ak-x");
      host.style.removeProperty("--ak-y");
      host.removeAttribute("data-ak-free");
    }
  }

  // Taşınmış kutu video sınırları içinde tutulur (cümle uzunluğu ve video boyutu değiştikçe) ve
  // kutunun hangi yanının boş olduğu (ipucu, bildirim, kart) işaretlenir.
  function placeSub() {
    const host = UI.host;
    const sub = UI.sub;
    if (!host || !sub) return;
    const free = host.hasAttribute("data-ak-free");
    let side = S.settings.position === "top" ? "below" : "above";
    if (free && UI.ready && !sub.hidden) {
      sub.style.setProperty("--ak-dx", "0px");
      sub.style.setProperty("--ak-dy", "0px");
      const hr = host.getBoundingClientRect();
      const r = sub.getBoundingClientRect();
      if (r.width && hr.width) {
        const m = 4;
        let dx = 0;
        let dy = 0;
        if (r.width <= hr.width - 2 * m) {
          if (r.left < hr.left + m) dx = hr.left + m - r.left;
          else if (r.right > hr.right - m) dx = hr.right - m - r.right;
        }
        if (r.height <= hr.height - 2 * m) {
          if (r.top < hr.top + m) dy = hr.top + m - r.top;
          else if (r.bottom > hr.bottom - m) dy = hr.bottom - m - r.bottom;
        }
        if (dx) sub.style.setProperty("--ak-dx", Math.round(dx) + "px");
        if (dy) sub.style.setProperty("--ak-dy", Math.round(dy) + "px");
        side = r.top + dy - hr.top < hr.bottom - (r.bottom + dy) ? "below" : "above";
      }
    } else if (free) {
      const pos = (S.drag && S.drag.pos) || S.settings.subPos;
      if (pos) side = pos.y < 0.5 ? "below" : "above";
    } else if (sub.style.getPropertyValue("--ak-dx")) {
      sub.style.removeProperty("--ak-dx");
      sub.style.removeProperty("--ak-dy");
    }
    if (host.getAttribute("data-ak-side") !== side) host.setAttribute("data-ak-side", side);
  }

  function startDrag(e, viaGrip) {
    const host = UI.host;
    const sub = UI.sub;
    if (!host || !sub || S.drag) return;
    const d = { id: e.pointerId, sx: e.clientX, sy: e.clientY, moved: false, viaGrip, pos: null, snapV: false, snapH: "", rect: sub.getBoundingClientRect(), off: [] };
    S.drag = d;
    const move = guard(onDragMove);
    const end = guard(onDragEnd);
    // pointerup, onPointerEvent içinden de yakalanır (o dinleyici olayı durdurduğu için asıl yol odur)
    for (const [type, fn] of [["pointermove", move], ["pointerup", end], ["pointercancel", end], ["blur", end]]) {
      window.addEventListener(type, fn, true);
      d.off.push(() => window.removeEventListener(type, fn, true));
    }
  }

  function onDragMove(e) {
    const d = S.drag;
    const host = UI.host;
    if (!d || !host || e.pointerId !== d.id) return;
    e.stopImmediatePropagation();
    const mx = e.clientX - d.sx;
    const my = e.clientY - d.sy;
    if (!d.moved) {
      if (Math.hypot(mx, my) < 4) return; // eşik: tıklama sürükleme sayılmaz
      d.moved = true;
      closeCard();
      UI.layer.classList.add("ak-dragging");
      // yakalama eşik aşılınca: daha önce yapılırsa tutamaca çift tık kutuya gider
      try {
        UI.sub.setPointerCapture(d.id);
      } catch { /* yoksay */ }
    }
    e.preventDefault();
    const hr = host.getBoundingClientRect();
    const W = hr.width;
    const H = hr.height;
    if (!W || !H) return;
    const w = d.rect.width;
    const h = d.rect.height;
    const m = 4;
    let cx = d.rect.left + w / 2 + mx - hr.left;
    let cy = d.rect.top + h / 2 + my - hr.top;
    cx = w > W - 2 * m ? W / 2 : Math.min(W - w / 2 - m, Math.max(w / 2 + m, cx));
    cy = h > H - 2 * m ? H / 2 : Math.min(H - h / 2 - m, Math.max(h / 2 + m, cy));
    // mıknatıs: yatay orta ve varsayılan alt/üst çizgi
    d.snapV = Math.abs(cx - W / 2) < Math.max(7, W * 0.012);
    if (d.snapV) cx = W / 2;
    const off = S.settings.offsetY / 100;
    const tol = Math.max(7, H * 0.016);
    const yBottom = H * (1 - off) - h / 2;
    const yTop = H * off + h / 2;
    d.snapH = Math.abs(cy - yBottom) < tol ? "bottom" : Math.abs(cy - yTop) < tol ? "top" : "";
    if (d.snapH) cy = d.snapH === "bottom" ? yBottom : yTop;
    d.pos = { x: cx / W, y: cy / H };
    setSubPos(d.pos);
    UI.sub.style.setProperty("--ak-dx", "0px");
    UI.sub.style.setProperty("--ak-dy", "0px");
    UI.guideV.hidden = !d.snapV;
    UI.guideH.hidden = !d.snapH;
    if (d.snapH) UI.guideH.style.top = (d.snapH === "bottom" ? H * (1 - off) : H * off) + "px";
  }

  function onDragEnd(e) {
    const d = S.drag;
    if (!d) return;
    if (e && e.type !== "blur") {
      if (e.pointerId !== d.id) return;
      e.stopImmediatePropagation();
    }
    endDrag(!e || e.type === "pointerup");
  }

  function endDrag(commit) {
    const d = S.drag;
    if (!d) return;
    S.drag = null;
    for (const off of d.off) off();
    try {
      UI.sub.releasePointerCapture(d.id);
    } catch { /* yoksay */ }
    if (UI.layer) UI.layer.classList.remove("ak-dragging");
    if (UI.guideV) UI.guideV.hidden = true;
    if (UI.guideH) UI.guideH.hidden = true;
    if (!d.moved) return;
    S.dragEndAt = performance.now();
    if (commit && d.pos) {
      // orta + varsayılan çizgi: elle konum yerine doğrudan varsayılana dön
      const back = d.snapV && d.snapH;
      const patch = back ? { subPos: null, position: d.snapH } : { subPos: { x: +d.pos.x.toFixed(4), y: +d.pos.y.toFixed(4) } };
      updateSetting(patch); // depoya tek yazım
      if (back) toast("Varsayılan konum");
    } else {
      applyAppearance();
    }
  }

  function resetSubPos() {
    if (!S.settings.subPos) return;
    updateSetting({ subPos: null });
    toast("Konum sıfırlandı");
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
    placeSub();
    if (UI.card) positionCard(UI.card);
  }

  /* ── sayfa tarafı: yerel altyazıyı gizleme ── */

  const CUE_HIDE_CSS =
    "video.ak-hide-cue::cue { color: transparent !important; background: transparent !important; text-shadow: none !important; }\n" +
    "video.ak-hide-cue::-webkit-media-text-track-container { opacity: 0 !important; }\n";

  function ensurePageStyle() {
    // video shadow root içindeyse ::cue kuralı o köke de eklenmeli
    const v = S.video;
    const vroot = v && typeof v.getRootNode === "function" ? v.getRootNode() : null;
    if (vroot && vroot.nodeType === 11 && !vroot.querySelector("style[data-ak-page-style]")) {
      const st = document.createElement("style");
      st.setAttribute("data-ak-page-style", "");
      st.textContent = CUE_HIDE_CSS;
      vroot.appendChild(st);
      UI.shadowStyles.push(st);
    }
    if (document.getElementById("ak-page-style")) return;
    const style = document.createElement("style");
    style.id = "ak-page-style";
    style.textContent = "html.ak-hide-native :is(" + CAPTION_SELECTOR + ") { opacity: 0 !important; }\n" + CUE_HIDE_CSS;
    (document.head || document.documentElement).appendChild(style);
  }

  function removePageStyle() {
    const style = document.getElementById("ak-page-style");
    if (style) style.remove();
    for (const st of UI.shadowStyles.splice(0)) st.remove();
    for (const node of S.heur.hidden) {
      try {
        node.style.removeProperty("opacity");
      } catch { /* yoksay */ }
    }
    S.heur.hidden.clear();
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
    // Sayfa stilinin ulaşamadığı kapsayıcılar (shadow DOM içi ya da sezgiyle bulunan): satır içi gizle.
    const hidden = S.heur.hidden;
    const want = new Set();
    if (hide) {
      for (const node of S.dom.containers) {
        let page = false;
        try {
          page = node.getRootNode() === document && node.matches(CAPTION_SELECTOR);
        } catch { /* yoksay */ }
        if (!page) want.add(node);
      }
    }
    for (const node of hidden) {
      if (want.has(node)) continue;
      hidden.delete(node);
      try {
        node.style.removeProperty("opacity");
      } catch { /* yoksay */ }
    }
    for (const node of want) {
      if (hidden.has(node)) continue;
      hidden.add(node);
      try {
        node.style.setProperty("opacity", "0", "important");
      } catch { /* yoksay */ }
    }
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
    if (UI.sub) clearSourceMarks();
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
      const run = el("span", "ak-run");
      run.append(frag);
      UI.orig.replaceChildren(run);
    }
    UI.orig.hidden = !st.showOriginal;
    renderTranslation();
    placeSub();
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
    const entry = peekTranslation(cue);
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
      setTranslationWords(entry.translation);
      row.lang = st.targetLang;
      placeSub(); // çeviri sonradan gelip kutuyu büyütür: taşınmış kutu yeniden sınırlanır
      return;
    }
    row.hidden = false;
    setTranslationWords("");
    row.classList.add("ak-trans--pending");
    placeSub();
  }

  // Çeviri satırı da sözcük sözcük çizilir: tıklanan sözcüğün kaynaktaki karşılığı gösterilir.
  // Metin değişmedikçe yeniden kurulmaz, yoksa vurgu her çizimde silinirdi.
  function setTranslationWords(text) {
    if (UI.transText === text && UI.transRun.textContent === text) return;
    UI.transText = text;
    clearSourceMarks();
    const frag = document.createDocumentFragment();
    let index = 0;
    for (const tok of Pure.tokenize(text, getSegmenter())) {
      if (tok.type === "br") {
        frag.append(document.createElement("br"));
      } else if (tok.type === "word") {
        const span = el("span", "ak-tword", tok.text);
        span.dataset.index = String(index);
        span.title = "Orijinalde neresi?";
        frag.append(span);
      } else {
        frag.append(document.createTextNode(tok.text));
      }
      index += tok.text.length;
    }
    UI.transRun.replaceChildren(frag);
  }

  function clearSourceMarks() {
    UI.alignSeq = (UI.alignSeq || 0) + 1; // süren isteğin yanıtı artık uygulanmaz
    for (const node of UI.sub.querySelectorAll(".ak-word--src, .ak-tword--on, .ak-tword--wait")) {
      node.classList.remove("ak-word--src", "ak-tword--on", "ak-tword--wait");
    }
  }

  async function alignWord(span) {
    const cue = S.shown;
    if (!cue) return;
    const again = span.classList.contains("ak-tword--on");
    clearSourceMarks();
    if (again) return; // aynı sözcüğe ikinci tıklama vurguyu kaldırır
    closeCard();
    const v = S.video;
    if (S.settings.pauseOnWordClick && v && !v.paused) pauseSafe(v);

    const seq = UI.alignSeq;
    span.classList.add("ak-tword--wait");
    // model bellekte değilse ilk yanıt yarım dakikayı bulabilir: sessiz kalmasın
    const slow = setTimeout(guard(() => {
      if (seq === UI.alignSeq) toast("AI hazırlanıyor, ilk seferde yarım dakika sürebilir");
    }), 3000);
    const res = await send({
      type: "aiAlign", source: Pure.flat(cue.text), translation: UI.transText,
      word: span.textContent, index: Number(span.dataset.index), from: fromLang(), to: S.settings.targetLang
    });
    clearTimeout(slow);
    if (S.dead || seq !== UI.alignSeq || !span.isConnected) return;
    span.classList.remove("ak-tword--wait");
    if (!res || !res.ok || !Array.isArray(res.parts) || !markSourceParts(res.parts)) {
      toast((res && res.error) || "Karşılığı gösterilemedi");
      return;
    }
    span.classList.add("ak-tword--on");
  }

  // Her parça, kaynak satırda art arda gelen sözcüklerle eşlenir.
  function markSourceParts(parts) {
    const spans = [...UI.orig.querySelectorAll(".ak-word")];
    let found = false;
    for (const part of parts) {
      const ids = Pure.tokenize(part, getSegmenter())
        .filter((t) => t.type === "word")
        .map((t) => Pure.normalizeWordId(t.text));
      if (!ids.length) continue;
      const at = spans.findIndex((_, i) =>
        ids.every((id, k) => spans[i + k]?.dataset.id === id && !spans[i + k].classList.contains("ak-word--src")));
      if (at < 0) continue;
      for (let k = 0; k < ids.length; k++) spans[at + k].classList.add("ak-word--src");
      found = true;
    }
    return found;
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
    if (S.drag && e.type === "pointerup") {
      onDragEnd(e);
      return;
    }
    if (e.target !== host) {
      if (UI.card && (e.type === "pointerdown" || e.type === "mousedown")) closeCard();
      return;
    }
    // host pointer-events:none olduğundan buraya gelen her olay etkileşimli bir çocuktan gelir
    e.stopImmediatePropagation();
    if (e.type === "mousedown") e.preventDefault(); // odak oynatıcıda kalsın (Space kartı değil videoyu yönetsin)
    let path = [];
    try {
      path = e.composedPath();
    } catch { /* yoksay */ }
    const onGrip = path.includes(UI.grip);
    if (e.type === "pointerdown") {
      // taşıma yalnızca tutamaçtan ya da Alt ile başlar: kelime tıklaması bozulmaz
      if (e.button === 0 && (onGrip || (e.altKey && path.includes(UI.sub)))) {
        e.preventDefault();
        startDrag(e, onGrip);
      }
      return;
    }
    if (e.type === "dblclick") {
      if (onGrip) resetSubPos();
      return;
    }
    if (e.type !== "click") return;
    if (onGrip || performance.now() - S.dragEndAt < 350) return; // sürüklemenin bıraktığı tıklama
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
      if (node.classList.contains("ak-tword")) {
        // bulanık çeviride ilk tıklama yalnızca açar (dokunmatik ekran)
        if (S.settings.blurTranslation && !S.revealed) revealTranslation();
        else alignWord(node).catch(report);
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
        const auth = !!res && res.code === "auth-required";
        if (UI.card === card) {
          card.auto = null;
          card.needAuth = auth;
          if (auth && card.anchor) card.anchor.classList.remove("ak-word--added"); // "+ eklendi" yanıltmasın
          fillCard(card);
        }
        writeFailed(res, "Kaydedilemedi");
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
        writeFailed(res, "Geri alınamadı");
      })
    );
  }

  // 0.22: hesap zorunluyken giriş yoksa worker yazımı {ok:false, code:"auth-required"} ile reddeder.
  // Bu bir hata değildir: iyimser renk geri alınır ve kullanıcıya ne yapacağı söylenir.
  const AUTH_TEXT = "Kaydetmek için giriş yap";
  function writeFailed(res, fallback) {
    const auth = !!res && res.code === "auth-required";
    toast(auth ? AUTH_TEXT : fallback);
    reloadWords();
    return auth;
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

    // öğrenme puanı ("bilmiyorum" kelimelerde): oyunlarla ilerler, elle "biliyorum" yapılamaz
    const score = el("div", "ak-card-score");
    score.hidden = true;
    const scoreTop = el("div", "ak-score-top");
    const scoreNum = el("span", "ak-score-num");
    scoreTop.append(scoreNum, el("span", "ak-score-note", "oyunlarla ilerler"));
    const scoreBar = el("div", "ak-score-bar");
    const scoreFill = el("i");
    scoreBar.append(scoreFill);
    score.append(scoreTop, scoreBar);

    const actions = el("div", "ak-card-actions");
    const extra = el("div", "ak-card-extra");
    const hint = el("div", "ak-card-hint");
    // orta bölüm kayar; puan ve düğmeler kart kısalsa da görünür kalır
    const body = el("div", "ak-card-body");
    body.append(tr, alt, dict, ai, ctx);
    root.append(auto, head, voiceNote, body, score, actions, extra, hint);
    card.el = root;
    card.parts = { state, auto, tr, alt, dict, ai, actions, extra, spkWord, spkCtx, voiceNote, score, scoreNum, scoreFill, hint };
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

    // Yeni: "Bilmiyorum" + "Zaten biliyorum". Bilmiyorum: puan çubuğu + Kaldır ("biliyorum" elle
    // yapılamaz; puan oyunlarla kazanılır). Biliyorum: "Bilmiyorum" (geri alır) + Kaldır.
    // Sol tıkla az önce eklenen yeni kelimede "Zaten biliyorum" hâlâ sunulur (yanlışlıkla ekleme).
    const { score, scoreNum, scoreFill, hint } = card.parts;
    const canKnow = ws === "new" || (ws === "unknown" && !!card.auto && card.auto.prev === "new");
    const btns = [];
    if (ws !== "unknown") {
      const b = cardButton("ak-btn ak-btn--unknown", "Bilmiyorum", "unknown");
      btns.push(b);
    }
    if (canKnow) btns.push(cardButton("ak-btn ak-btn--known", "Zaten biliyorum", "known"));
    if (ws !== "new") btns.push(cardButton("ak-btn ak-btn--ghost", "Kaldır", "remove"));
    actions.replaceChildren(...btns);
    for (const b of actions.children) b.disabled = card.busy;

    score.hidden = ws !== "unknown";
    if (ws === "unknown") {
      const pts = S.wordScore.get(card.id) || 0;
      scoreNum.textContent = "Öğrenme " + pts + " / 100";
      scoreFill.style.width = pts + "%";
      score.setAttribute("role", "img");
      score.setAttribute("aria-label", "Öğrenme puanı " + pts + " / 100, oyunlarla ilerler");
    }
    hint.textContent =
      (card.needAuth ? AUTH_TEXT + " (eklenti simgesinden) · " : "") +
      (ws !== "unknown" ? "1 / Enter: bilmiyorum · " : "") + (canKnow ? "2: zaten biliyorum · " : "") + "S: dinle · Esc: kapat";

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
    // kart, altyazı kutusunun boş kalan yanına açılır (kutu taşınmış olabilir)
    const onTop = sr.top - hr.top < Math.min(hr.height, window.innerHeight - hr.top) - (sr.bottom - hr.top);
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
    const tr = await withTimeout(translationFor(ctx.cue).promise, 5000);
    return tr && tr.state === "done" ? tr : null;
  }

  // 1 / 2 / Enter ve düğmeler: işaretle, bildir, kartı kapat. Ağ işi arka planda sürer.
  function markCard(learned) {
    const card = UI.card;
    if (!card || card.busy) return;
    const ws = Pure.wordState(S.words, card.id);
    const label = (learned ? "Biliyorum: " : "Bilmiyorum: ") + card.word;
    const justAdded = ws === "unknown" && !!card.auto && card.auto.prev === "new";
    if (learned && ws === "unknown" && !justAdded) return; // bilmiyorum → biliyorum elle yapılamaz (puanla kazanılır)
    if (ws === (learned ? "known" : "unknown")) {
      closeCard();
      return;
    }
    const ctx = contextFor(card.cue);
    setOptimistic(card.id, learned); // iyimser: renk hemen değişsin
    closeCard();
    toast(label);

    const id = card.id;
    const work = chainWrite(id, async () => {
      if (justAdded) {
        // az önce sol tıkla eklenen kayıt silinir, kelime "zaten biliyorum" olarak yeniden kaydedilir
        await send({ type: "removeWord", id });
        return saveNewFromCard(card, ctx, true);
      }
      return ws === "new" ? saveNewFromCard(card, ctx, learned) : send({ type: "updateWord", id, patch: { learned } });
    });
    work.then(
      guard((res) => {
        if (res && res.ok) return;
        writeFailed(res, "Kaydedilemedi");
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
    let auth = false;
    try {
      const tr = await sentenceTranslation(ctx);
      for (const w of others) {
        if (S.dead) return;
        if (auth) break;
        const res = await send({
          type: "saveWord",
          entry: makeEntry(ctx, w.id, w.word, true, { sentenceTranslation: tr ? tr.translation : "", sourceLang: tr ? tr.detected : "" })
        });
        if (res && res.ok) {
          done++;
          S.words.set(w.id, true);
        } else if (res && res.code === "auth-required") {
          auth = true;
        }
      }
      if (S.dead) return;
      refreshWordMarks();
      toast(done ? done + " kelime biliyorum olarak işaretlendi" : auth ? AUTH_TEXT : "Kaydedilemedi");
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
        toast(res && res.code === "auth-required" ? AUTH_TEXT : "Kaldırılamadı");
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
   * 13. Tanılama: "neden algılanmadı?" sorusunun cevabı
   *     Yalnızca sayılar, modlar ve seçiciler; altyazı metni ya da adres taşınmaz.
   * ════════════════════════════════════════════════════════════════════ */

  const BORN = Date.now();

  function shortSelector(e) {
    let out = e.localName || "?";
    if (e.id && e.id.length < 40) out += "#" + e.id;
    const c = typeof e.className === "string" ? e.className.trim() : "";
    if (c) out += "." + c.split(/\s+/).slice(0, 3).join(".");
    return out.slice(0, 90);
  }

  function diagSnapshot() {
    const st = S.settings;
    const v = S.video;
    let videos = videoList.length;
    let shadowVideos = 0;
    for (const dv of S.deep.videos) if (dv.isConnected) shadowVideos++;
    videos += shadowVideos;
    const snap = {
      v: 1,
      host: location.hostname || location.protocol,
      top: window.top === window,
      born: BORN,
      enabled: !!st.enabled,
      siteOff: st.disabledSites.includes(siteHost),
      netflix: isNetflix,
      watch: isNetflix ? location.pathname.startsWith("/watch/") : null,
      videos,
      shadowVideos,
      video: null,
      tracks: [],
      containers: [],
      candidates: S.heur.sigs.size,
      bridge: S.bridge.tracks.length,
      bridgeVerified: !!S.bridge.verifiedId,
      source: S.src.kind,
      origin: S.src.origin,
      needsDom: !!S.src.needsDom,
      cues: S.src.kind === "none" ? 0 : S.src.cues.length,
      session: S.active,
      domAbsent: S.domAbsent,
      nativeFallback: S.nativeFallback,
      cssReady: UI.ready,
      childSessions: S.frames.children.size,
      error: S.diag.error
    };
    if (v) {
      const r = v.getBoundingClientRect();
      let shadow = false;
      try {
        shadow = v.getRootNode() !== document;
      } catch { /* yoksay */ }
      snap.video = {
        w: Math.round(r.width), h: Math.round(r.height), playing: !v.paused && !v.ended, ready: v.readyState,
        shadow, blob: /^blob:/.test(v.currentSrc || "")
      };
      try {
        const list = v.textTracks;
        for (let i = 0; list && i < list.length && i < 12; i++) {
          const tr = list[i];
          let active = 0;
          try {
            active = tr.activeCues ? tr.activeCues.length : 0;
          } catch { /* yoksay */ }
          snap.tracks.push({ kind: String(tr.kind), mode: String(tr.mode), lang: trackLang(tr), cues: cueCount(tr), active });
        }
      } catch { /* yoksay */ }
    }
    for (const node of S.dom.containers.slice(0, 8)) {
      let known = false;
      try {
        known = node.matches(CAPTION_SELECTOR);
      } catch { /* yoksay */ }
      snap.containers.push({ sel: shortSelector(node), text: !!Pure.cleanText(extractText(node)), visible: isVisible(node), how: known ? "known" : "guess" });
    }
    return snap;
  }

  // Seyrek bildirim: yalnızca durum değiştiğinde ve en çok ~2,5 sn'de bir. Videosuz çerçeve hiç bildirmez
  // (bir kez video görüp sonra kaybeden çerçeve son durumunu bildirir).
  function scheduleDiag() {
    if (S.dead || S.timers.diag) return;
    const d = S.diag;
    const wait = Math.max(600, 2500 - (performance.now() - d.lastAt));
    S.timers.diag = setTimeout(
      guard(() => {
        S.timers.diag = 0;
        if (!alive()) return;
        const snap = diagSnapshot();
        if (!snap.videos && !d.last) return;
        // Cümle geldikçe değişen alanlar (etkin cue sayısı, kapsayıcıda metin, oynuyor mu) imzaya
        // girmez: yoksa her cümlede worker uyandırılırdı. Popup canlı değerleri çerçeveye doğrudan sorar.
        const sig = JSON.stringify(snap, (k, val) => (k === "active" || k === "text" || k === "playing" || k === "ready" || k === "domAbsent" ? undefined : val));
        if (sig === d.last) return;
        d.last = snap.videos ? sig : "";
        d.lastAt = performance.now();
        send({ type: "diagReport", report: snap });
      }),
      wait
    );
  }

  // Popup, üst çerçeveye doğrudan sorar (yanıt yoksa: eklenti bu sekmeye henüz yüklenmemiş).
  function onRuntimeMessage(msg, sender, sendResponse) {
    if (S.dead || !msg || typeof msg !== "object" || msg.type !== "akDiag") return undefined;
    try {
      sendResponse({ ok: true, report: diagSnapshot() });
    } catch { /* yoksay */ }
    return undefined;
  }

  /* ════════════════════════════════════════════════════════════════════
   * 14. Başlangıç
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
    try {
      chrome.runtime.onMessage.addListener(onRuntimeMessage);
      disposers.base.push(() => chrome.runtime.onMessage.removeListener(onRuntimeMessage));
    } catch { /* tanılama isteğe bağlıdır */ }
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
