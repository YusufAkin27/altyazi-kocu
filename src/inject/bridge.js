(() => {
  "use strict";

  // Her sitede, her çerçevede, sayfanın kendi dünyasında çalışır: buradaki hiçbir şey
  // sayfaya hata sızdırmamalı ve sayfanın gördüğü davranışı değiştirmemeli.

  // ---- pure:begin ----
  // Bu bölüm yalnızca saf fonksiyonlar içerir (DOM / window erişimi yok); Node'da test edilir.

  const ENTITY_MAP = {
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
    lrm: "‎", rlm: "‏", hellip: "…", mdash: "—", ndash: "–",
    lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”"
  };

  function decodeEntities(s) {
    if (s.indexOf("&") === -1) return s;
    return s.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|[A-Za-z][A-Za-z0-9]{1,10});/g, (whole, body) => {
      if (body[0] === "#") {
        const code = body[1] === "x" || body[1] === "X"
          ? parseInt(body.slice(2), 16)
          : parseInt(body.slice(1), 10);
        if (!(code > 0) || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return whole;
        return String.fromCodePoint(code);
      }
      return Object.prototype.hasOwnProperty.call(ENTITY_MAP, body) ? ENTITY_MAP[body] : whole;
    });
  }

  function normalizeNewlines(s) {
    if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
    return s.replace(/\r\n?/g, "\n");
  }

  function normalizeText(s) {
    const out = [];
    for (const line of s.split("\n")) {
      const t = line.replace(/\s+/g, " ").trim();
      if (t) out.push(t);
    }
    return out.join("\n");
  }

  // Sıralar, geçersiz/boş cue'ları atar, aynı start+end'e sahip olanları "\n" ile birleştirir.
  function finalizeCues(raw) {
    const list = [];
    for (let i = 0; i < raw.length; i++) {
      const c = raw[i];
      if (!c) continue;
      const start = Math.round(c.start);
      const end = Math.round(c.end);
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) continue;
      const text = normalizeText(String(c.text == null ? "" : c.text));
      if (!text) continue;
      list.push({ start, end, text, i });
    }
    list.sort((a, b) => a.start - b.start || a.end - b.end || a.i - b.i);
    const cues = [];
    for (const c of list) {
      const prev = cues[cues.length - 1];
      if (prev && prev.start === c.start && prev.end === c.end) {
        if (!("\n" + prev.text + "\n").includes("\n" + c.text + "\n")) prev.text += "\n" + c.text;
      } else {
        cues.push({ start: c.start, end: c.end, text: c.text });
      }
    }
    return cues;
  }

  // ---------- WebVTT / SRT ----------

  const CLOCK_SRC = "(?:\\d+:)?\\d{1,2}:\\d{2}[.,]\\d{1,3}";
  const CUE_TIMING_RE = new RegExp("^\\s*(" + CLOCK_SRC + ")\\s*-->\\s*(" + CLOCK_SRC + ")");

  // "HH:MM:SS.mmm", "MM:SS.mmm", virgüllü SRT biçimi → ms; geçersizse NaN.
  function parseClockMs(s) {
    const m = /^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/.exec(String(s).trim());
    if (!m) return NaN;
    return (
      (m[1] ? parseInt(m[1], 10) : 0) * 3600000 +
      parseInt(m[2], 10) * 60000 +
      parseInt(m[3], 10) * 1000 +
      parseInt(m[4].padEnd(3, "0"), 10)
    );
  }

  function cleanCueText(s) {
    return decodeEntities(
      s
        .replace(/\{\\[^{}]*\}/g, "") // SRT'deki ASS konum etiketleri: {\an8}
        .replace(/<\/?[A-Za-z0-9:.][^<>]*>/g, "")
    );
  }

  // VTT ve SRT için ortak satır tabanlı okuyucu. Zaman satırı bir cue başlatır, boş satır bitirir;
  // böylece kimlik satırları, NOTE/STYLE/REGION blokları ve başlık kendiliğinden dışarıda kalır.
  function parseCueLines(text) {
    const lines = normalizeNewlines(text).split("\n");
    const raw = [];
    let cur = null;
    for (const line of lines) {
      const m = CUE_TIMING_RE.exec(line);
      if (m) {
        // Boş satırla ayrılmamış SRT: önceki cue'nun son satırı aslında sıra numarasıdır.
        if (cur && cur.lines.length && /^\s*\d+\s*$/.test(cur.lines[cur.lines.length - 1])) {
          cur.lines.pop();
        }
        cur = { start: parseClockMs(m[1]), end: parseClockMs(m[2]), lines: [] };
        raw.push(cur);
      } else if (cur) {
        if (line.trim() === "") cur = null;
        else cur.lines.push(line);
      }
    }
    return finalizeCues(
      raw.map((c) => ({ start: c.start, end: c.end, text: cleanCueText(c.lines.join("\n")) }))
    );
  }

  function parseVtt(text) {
    return parseCueLines(text);
  }

  function parseSrt(text) {
    return parseCueLines(text);
  }

  // ---------- TTML ----------

  // params: { tickRate, frameRate } → ms (tam sayı) ya da NaN.
  function parseTtmlTime(value, params) {
    if (value == null) return NaN;
    const s = String(value).trim();
    const tickRate = params && params.tickRate > 0 ? params.tickRate : 10000000;
    const frameRate = params && params.frameRate > 0 ? params.frameRate : 30;
    let m = /^(\d+(?:\.\d+)?)(ms|h|m|s|f|t)$/.exec(s);
    if (m) {
      const n = parseFloat(m[1]);
      switch (m[2]) {
        case "h": return Math.round(n * 3600000);
        case "m": return Math.round(n * 60000);
        case "s": return Math.round(n * 1000);
        case "ms": return Math.round(n);
        case "f": return Math.round((n * 1000) / frameRate);
        default: return Math.round((n * 1000) / tickRate);
      }
    }
    m = /^(\d+):(\d{1,2}):(\d{1,2})(?:\.(\d+)|:(\d+)(?:\.\d+)?)?$/.exec(s);
    if (m) {
      let ms = (parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseInt(m[3], 10)) * 1000;
      if (m[4] !== undefined) ms += parseFloat("0." + m[4]) * 1000;
      else if (m[5] !== undefined) ms += (parseInt(m[5], 10) * 1000) / frameRate;
      return Math.round(ms);
    }
    return NaN;
  }

  function parseXmlAttrs(src) {
    const out = Object.create(null);
    if (src.length > 4096) return out;
    const re = /([^\s=\/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let m;
    while ((m = re.exec(src))) {
      const value = decodeEntities(m[2] !== undefined ? m[2] : m[3]);
      const name = m[1];
      out[name] = value;
      const colon = name.indexOf(":");
      if (colon !== -1) {
        const local = "~" + name.slice(colon + 1); // önekten bağımsız erişim (ttp:tickRate / tt:tickRate)
        if (!(local in out)) out[local] = value;
      }
    }
    return out;
  }

  // DOMParser yerine elle yazılmış küçük bir tarayıcı: Trusted Types uygulayan sayfalarda
  // DOMParser.parseFromString hata fırlatır ve sayfanın CSP raporlarına ihlal düşürür; ayrıca
  // bu sürüm Node'da test edilebilir. Girdi boyutuna göre doğrusaldır (kapanmayan yapı görürse durur).
  // Kök öğe `tt` değilse null döner.
  function parseTtml(text) {
    const src = normalizeNewlines(text);
    const n = src.length;
    const raw = [];
    const params = { tickRate: 10000000, frameRate: 30 };
    let lang = null;
    let rootSeen = false;
    let cur = null;
    let skipName = null;
    let skipDepth = 0;

    const closeCue = () => {
      if (cur) raw.push(cur);
      cur = null;
    };

    // false dönerse belge TTML değildir.
    const onTag = (inner) => {
      const m = /^(\/?)([^\s\/]+)/.exec(inner);
      if (!m) return true;
      const isClose = m[1] === "/";
      const qname = m[2];
      const local = qname.slice(qname.indexOf(":") + 1);
      const attrSrc = inner.slice(m[0].length);
      const selfClosing = !isClose && inner.endsWith("/");

      if (!rootSeen) {
        if (isClose || local !== "tt") return false;
        rootSeen = true;
        const a = parseXmlAttrs(attrSrc);
        const tick = parseFloat(a["ttp:tickRate"] ?? a["~tickRate"]);
        if (tick > 0) params.tickRate = tick;
        let fps = parseFloat(a["ttp:frameRate"] ?? a["~frameRate"]);
        if (fps > 0) {
          const mul = /^\s*(\d+)\s+(\d+)\s*$/.exec(a["ttp:frameRateMultiplier"] ?? a["~frameRateMultiplier"] ?? "");
          if (mul && +mul[1] > 0 && +mul[2] > 0) fps = (fps * +mul[1]) / +mul[2];
          params.frameRate = fps;
        }
        lang = (a["xml:lang"] ?? a["~lang"] ?? "").trim() || null;
        return true;
      }

      if (skipName !== null) {
        if (qname === skipName) {
          if (isClose) {
            if (--skipDepth === 0) skipName = null;
          } else if (!selfClosing) {
            skipDepth++;
          }
        }
        return true;
      }

      if (local === "metadata") {
        if (!isClose && !selfClosing) {
          skipName = qname;
          skipDepth = 1;
        }
      } else if (local === "p") {
        closeCue();
        if (!isClose && !selfClosing) {
          const a = parseXmlAttrs(attrSrc);
          const start = parseTtmlTime(a.begin, params);
          let end = parseTtmlTime(a.end, params);
          if (a.dur !== undefined) {
            const dur = parseTtmlTime(a.dur, params);
            if (Number.isFinite(dur)) end = start + dur;
          }
          cur = { start, end, text: "" };
        }
      } else if (local === "br") {
        if (cur && !isClose) cur.text += "\n";
      }
      return true;
    };

    let i = 0;
    while (i < n) {
      const lt = src.indexOf("<", i);
      const textEnd = lt === -1 ? n : lt;
      if (textEnd > i && cur && skipName === null) {
        // Kaynak XML'deki girinti satır sonları anlam taşımaz; yalnızca <br/> satır böler.
        cur.text += decodeEntities(src.slice(i, textEnd)).replace(/\s+/g, " ");
      }
      if (lt === -1) break;
      let end;
      if (src.startsWith("<!--", lt)) {
        end = src.indexOf("-->", lt + 4);
        if (end === -1) break;
        i = end + 3;
      } else if (src.startsWith("<![CDATA[", lt)) {
        end = src.indexOf("]]>", lt + 9);
        if (end === -1) break;
        if (cur && skipName === null) cur.text += src.slice(lt + 9, end);
        i = end + 3;
      } else if (src.startsWith("<?", lt)) {
        end = src.indexOf("?>", lt + 2);
        if (end === -1) break;
        i = end + 2;
      } else if (src.startsWith("<!", lt)) {
        end = src.indexOf(">", lt + 2);
        if (end === -1) break;
        i = end + 1;
      } else {
        let quote = 0;
        for (end = lt + 1; end < n; end++) {
          const ch = src.charCodeAt(end);
          if (quote) {
            if (ch === quote) quote = 0;
          } else if (ch === 34 || ch === 39) {
            quote = ch;
          } else if (ch === 62) {
            break;
          }
        }
        if (end >= n) break;
        if (!onTag(src.slice(lt + 1, end))) return null;
        i = end + 1;
      }
    }
    closeCue();
    if (!rootSeen) return null;
    return { lang, cues: finalizeCues(raw) };
  }

  // ---------- biçim algılama ----------

  // İçeriğin başına bakarak "vtt" | "ttml" | "srt" | null.
  function detectFormat(head) {
    let s = String(head).slice(0, 400);
    if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
    s = s.replace(/\r\n?/g, "\n").replace(/^\s+/, "");
    if (/^WEBVTT(?:[ \t\n]|$)/.test(s)) return "vtt";
    if (s.startsWith("<?xml") || s.startsWith("<tt")) return "ttml";
    if (/^(?:\d+[ \t]*\n\s*)?\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}[ \t]*-->/.test(s)) return "srt";
    return null;
  }

  // Oynatıcıların önizleme karesi (thumbnail/sprite) VTT'leri altyazı değildir.
  function looksLikeThumbnails(cues) {
    let hits = 0;
    for (const c of cues) {
      if (/#xywh=\d/.test(c.text) || /^\S+\.(?:jpe?g|png|webp|gif|avif)(?:[?#]\S*)?$/i.test(c.text)) hits++;
    }
    return hits > 0 && hits * 2 >= cues.length;
  }

  // Tam metin → { format, lang, cues } | null. options: { noSrt, ttmlOnly }
  function parseSubtitleText(text, options) {
    if (typeof text !== "string" || !text) return null;
    const format = detectFormat(text);
    if (!format) return null;
    if (options && options.ttmlOnly && format !== "ttml") return null;
    if (options && options.noSrt && format === "srt") return null;
    let lang = null;
    let cues;
    if (format === "ttml") {
      const r = parseTtml(text);
      if (!r) return null;
      lang = r.lang;
      cues = r.cues;
    } else if (format === "vtt") {
      // HLS parçalı WebVTT zaten video.textTracks'e düşer.
      if (text.slice(0, 2000).includes("X-TIMESTAMP-MAP")) return null;
      cues = parseVtt(text);
    } else {
      cues = parseSrt(text);
    }
    if (!cues.length || looksLikeThumbnails(cues)) return null;
    return { format, lang, cues };
  }

  function cueSignature(cues) {
    const a = cues[0];
    const b = cues[cues.length - 1];
    return [cues.length, a.start, a.end, a.text, b.start, b.end, b.text].join("\u0001");
  }

  const SUBTITLE_EXT_RE = /\.(vtt|srt|ttml|dfxp|xml)$/i;
  const SUBTITLE_CT_RE = /text\/vtt|application\/x-subrip|application\/ttml\+xml/i;

  // Netflix dışı sitelerde bir yanıtın okunup okunmayacağı. getContentType tembel çağrılır.
  // Dönüş: null (okuma) | { ttmlOnly: boolean }
  function generalGate(pathname, getContentType) {
    const m = SUBTITLE_EXT_RE.exec(pathname || "");
    const ext = m ? m[1].toLowerCase() : "";
    if (ext && ext !== "xml") return { ttmlOnly: false };
    let ct = "";
    try {
      ct = String(getContentType() || "");
    } catch (_) {}
    if (SUBTITLE_CT_RE.test(ct)) return { ttmlOnly: false };
    return ext === "xml" ? { ttmlOnly: true } : null;
  }
  // ---- pure:end ----

  // ---------- kurulum ----------

  const win = window;
  const FLAG = Symbol.for("altyazi-kocu.bridge");
  try {
    if (win[FLAG]) return;
    Object.defineProperty(win, FLAG, { value: true });
  } catch (_) {
    return;
  }

  const MAX_TRACKS = 8;
  const SNIFF_BYTES = 300;
  const noop = () => {};

  let isNetflix = false;
  try {
    isNetflix = win.location.hostname.endsWith("netflix.com");
  } catch (_) {}
  const SIZE_LIMIT = (isNetflix ? 8 : 5) * 1024 * 1024;

  // Sayfa sonradan bunları değiştirse de kendi yolumuz etkilenmesin.
  const nativePostMessage = win.postMessage;
  const nativeSetTimeout = win.setTimeout;
  const nativeAddEventListener = win.EventTarget && win.EventTarget.prototype.addEventListener;
  const promiseThen = Promise.prototype.then;
  const TextDecoderCtor = win.TextDecoder;
  const URLCtor = win.URL;
  if (typeof nativePostMessage !== "function" || typeof nativeAddEventListener !== "function") return;

  const defer = (fn) => {
    try {
      nativeSetTimeout.call(win, fn, 0);
    } catch (_) {}
  };

  function post(msg) {
    let origin = "*";
    try {
      // win.origin belgenin GERÇEK kaynağıdır. location.origin sandbox'lı iframe'de adresin kaynağını
      // verir ama belge opak ("null") kaynaklıdır: o hedefle gönderilen mesaj hata fırlatmadan,
      // yalnızca konsola hata yazarak düşer ve content script track'leri hiç almaz.
      const o = win.origin;
      if (typeof o === "string" && o && o !== "null" && !o.startsWith("file:")) origin = o;
    } catch (_) {}
    try {
      nativePostMessage.call(win, msg, origin);
    } catch (_) {
      try {
        if (origin !== "*") nativePostMessage.call(win, msg, "*");
      } catch (_2) {}
    }
  }

  // ---------- track tamponu ----------

  const buffer = []; // { track, sig }
  let seq = 0;

  function ingest(text, hint) {
    try {
      const parsed = parseSubtitleText(text, { noSrt: isNetflix, ttmlOnly: !!(hint && hint.ttmlOnly) });
      if (!parsed) return;
      const sig = cueSignature(parsed.cues);
      for (const b of buffer) if (b.sig === sig) return;
      const track = {
        id: "t" + ++seq,
        receivedAt: Date.now(),
        format: parsed.format,
        lang: parsed.lang,
        cues: parsed.cues
      };
      buffer.push({ track, sig });
      while (buffer.length > MAX_TRACKS) buffer.shift();
      post({ __ak: true, from: "bridge", type: "track", track });
    } catch (_) {}
  }

  const ingestLater = (text, hint) => defer(() => ingest(text, hint));

  // ---------- yanıt seçimi ----------

  function gate(url, getContentType) {
    if (isNetflix) return String(url).includes("nflxvideo.net") ? { ttmlOnly: false } : null;
    let pathname = "";
    try {
      pathname = new URLCtor(String(url), win.location.href).pathname;
    } catch (_) {}
    return generalGate(pathname, getContentType);
  }

  function sniffOk(head) {
    const f = detectFormat(head);
    return f !== null && !(isNetflix && f === "srt");
  }

  function decodeBytes(bytes) {
    let enc = "utf-8";
    if (bytes.length >= 2) {
      if (bytes[0] === 0xff && bytes[1] === 0xfe) enc = "utf-16le";
      else if (bytes[0] === 0xfe && bytes[1] === 0xff) enc = "utf-16be";
    }
    return new TextDecoderCtor(enc).decode(bytes);
  }

  // ---------- XMLHttpRequest ----------

  const XHR = win.XMLHttpRequest;
  const xhrSeen = new WeakSet();
  const xhrUrl = new WeakMap();

  function onXhrLoad() {
    try {
      const xhr = this;
      const status = xhr.status;
      if (status < 200 || status >= 300 || status === 206) return;
      const rt = xhr.responseType;
      if (rt !== "" && rt !== "text" && rt !== "arraybuffer" && rt !== "blob") return;
      const url = xhr.responseURL || xhrUrl.get(xhr) || "";
      // Content-Length bilerek okunmuyor: CORS'ta açılmamışsa konsola uyarı düşer.
      const hint = gate(url, () => xhr.getResponseHeader("content-type"));
      if (!hint) return;

      if (rt === "" || rt === "text") {
        const text = xhr.responseText;
        if (typeof text !== "string" || !text || text.length > SIZE_LIMIT) return;
        if (!sniffOk(text.slice(0, SNIFF_BYTES + 100))) return;
        ingestLater(text, hint);
      } else if (rt === "arraybuffer") {
        const buf = xhr.response;
        if (!buf || !(buf.byteLength > 0) || buf.byteLength > SIZE_LIMIT) return;
        const headLen = Math.min(SNIFF_BYTES, buf.byteLength);
        if (!sniffOk(decodeBytes(new Uint8Array(buf, 0, headLen)))) return;
        // Sayfa tamponu sonradan devredebilir (transfer); metni şimdi çıkar.
        ingestLater(decodeBytes(new Uint8Array(buf)), hint);
      } else {
        const blob = xhr.response;
        if (!blob || !(blob.size > 0) || blob.size > SIZE_LIMIT) return;
        blob
          .slice(0, SNIFF_BYTES)
          .arrayBuffer()
          .then((h) => (sniffOk(decodeBytes(new Uint8Array(h))) ? blob.arrayBuffer() : null))
          .then((full) => {
            if (full) ingestLater(decodeBytes(new Uint8Array(full)), hint);
          })
          .catch(noop);
      }
    } catch (_) {}
  }

  if (XHR && XHR.prototype && typeof XHR.prototype.open === "function") {
    try {
      const origOpen = XHR.prototype.open;
      // Yöntem kısaltması: yerel işlevler gibi `prototype` taşımaz ve `new` ile çağrılamaz.
      const wrappedOpen = {
        open(method, url) {
          const result = origOpen.apply(this, arguments);
          try {
            if (typeof url === "string") xhrUrl.set(this, url);
            if (!xhrSeen.has(this)) {
              xhrSeen.add(this);
              nativeAddEventListener.call(this, "load", onXhrLoad);
            }
          } catch (_) {}
          return result;
        }
      }.open;
      XHR.prototype.open = wrappedOpen;
    } catch (_) {}
  }

  // ---------- fetch ----------

  // Klonu sınırlı okur: baş kısım altyazıya benzemiyorsa ya da sınır aşılırsa akışı iptal eder.
  async function readLimited(res) {
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    let sniffed = false;
    const concat = () => {
      const all = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) {
        all.set(c, off);
        off += c.byteLength;
      }
      return all;
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (value && value.byteLength) {
        chunks.push(value);
        total += value.byteLength;
        if (total > SIZE_LIMIT) {
          reader.cancel().catch(noop);
          return null;
        }
      }
      if (!sniffed && (done || total >= SNIFF_BYTES)) {
        sniffed = true;
        if (!total || !sniffOk(decodeBytes(concat().subarray(0, SNIFF_BYTES)))) {
          if (!done) reader.cancel().catch(noop);
          return null;
        }
      }
      if (done) break;
    }
    return decodeBytes(concat());
  }

  function onFetchResponse(res) {
    try {
      if (!res || res.bodyUsed || !res.body) return;
      if (res.status < 200 || res.status >= 300 || res.status === 206) return;
      if (res.type === "opaque" || res.type === "opaqueredirect" || res.type === "error") return;
      const headers = res.headers;
      const hint = gate(res.url || "", () => headers.get("content-type"));
      if (!hint) return;
      const len = Number(headers.get("content-length"));
      if (len > SIZE_LIMIT) return;
      const clone = res.clone();
      readLimited(clone).then((text) => {
        if (text) ingestLater(text, hint);
      }, noop);
    } catch (_) {}
  }

  if (typeof win.fetch === "function") {
    try {
      const origFetch = win.fetch;
      const wrappedFetch = {
        fetch(input) {
          const promise = Reflect.apply(origFetch, this, arguments);
          try {
            // Yan kol: sayfaya dönen promise orijinalin kendisidir, okuma onu bekletmez.
            promiseThen.call(promise, onFetchResponse, noop);
          } catch (_) {}
          return promise;
        }
      }.fetch;
      win.fetch = wrappedFetch;
    } catch (_) {}
  }

  // ---------- komutlar ----------

  function netflixSeek(ms) {
    let vp = null;
    try {
      vp = win.netflix.appContext.state.playerApp.getAPI().videoPlayer;
    } catch (_) {}
    if (!vp || typeof vp.getAllPlayerSessionIds !== "function") return "player-api-unavailable";
    let player = null;
    try {
      const ids = vp.getAllPlayerSessionIds();
      if (!ids || !ids.length) return "player-api-unavailable";
      const sid = ids.find((s) => String(s).startsWith("watch-")) ?? ids[0];
      player = vp.getVideoPlayerBySessionId(sid);
    } catch (_) {}
    if (!player || typeof player.seek !== "function") return "player-api-unavailable";
    try {
      player.seek(Math.round(ms));
    } catch (_) {
      return "seek-failed";
    }
    return null;
  }

  function onMessage(event) {
    try {
      if (event.source !== win) return;
      const d = event.data;
      if (!d || typeof d !== "object" || d.__ak !== true || d.from !== "content") return;
      if (d.type === "hello") {
        post({ __ak: true, from: "bridge", type: "ready" });
        for (const b of buffer) post({ __ak: true, from: "bridge", type: "track", track: b.track });
      } else if (d.type === "seek") {
        const id = typeof d.id === "string" || typeof d.id === "number" ? d.id : null;
        let error = null;
        if (!isNetflix) error = "not-netflix";
        else if (typeof d.ms !== "number" || !Number.isFinite(d.ms) || d.ms < 0) error = "invalid-ms";
        else error = netflixSeek(d.ms);
        const msg = { __ak: true, from: "bridge", type: "result", id, ok: error === null };
        if (error !== null) msg.error = error;
        post(msg);
      }
    } catch (_) {}
  }

  try {
    nativeAddEventListener.call(win, "message", onMessage);
  } catch (_) {}
  post({ __ak: true, from: "bridge", type: "ready" });
})();
