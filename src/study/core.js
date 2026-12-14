// Çalış bölümünün saf mantığı (0.16, 0.20, 0.21): kelime seçimi, çeldirici üretimi, yazım karşılaştırması,
// harf farkı, kutu/zaman ve puan hesabının arayüz tarafı, günlük istatistik ve hedef, oyunların kuralları
// (harf/sözcük bölme, karıştırma, hafıza, hızlı tur). DOM ya da chrome.* kullanmaz; rastgelelik her zaman
// parametreyle gelen rng() üzerinden yapılır (testler tohumlu üreteç verir). Tarayıcıda AK.study.core,
// Node'da module.exports olarak yüklenir (testler bu dosyayı doğrudan çalıştırır).
(function (root, factory) {
  "use strict";
  const core = factory();
  if (typeof module === "object" && module.exports) module.exports = core;
  else {
    const AK = (root.AK ??= {});
    AK.study = Object.assign(AK.study ?? {}, { core });
  }
})(globalThis, function () {
  "use strict";

  const DAY_MS = 24 * 60 * 60 * 1000;
  const MAX_BOX = 5;
  const INTERVAL_DAYS = [0, 1, 2, 4, 8, 16];
  const STATS_KEEP_DAYS = 60;

  // Puanla öğrenme (0.20 / 0.21). Puanı yalnızca service worker yazar; buradakiler gösterim içindir
  // ve oradaki tabloyla aynı olmalıdır.
  const SCORE_MAX = 100;
  const SCORE_DAY_CAP = 40;
  const SCORE_WRONG = 10;
  const GAME_POINTS = {
    cards: 6, match: 8, choice: 10, cloze: 12, listen: 14, typing: 15,
    memory: 8, speed: 6, scramble: 12, guess: 12, sentence: 12, scene: 12, listenChoice: 10
  };
  const SCORE_BANDS = [[0, 24], [25, 49], [50, 74], [75, 99]];
  const GOALS = [10, 20, 40];
  const DEFAULT_GOAL = 20;

  const SCRAMBLE_MAX_WRONG = 3;
  const SCRAMBLE_MIN_LETTERS = 3;
  const SCRAMBLE_MAX_LETTERS = 20;
  const GUESS_MAX_WRONG = 6;
  const GUESS_MIN_LETTERS = 3;
  const SENTENCE_MIN_WORDS = 4;
  const SENTENCE_MAX_WORDS = 12;
  const MEMORY_MAX_OPENS = 2;
  const SPEED_SECONDS = 60;

  const str = (v) => (typeof v === "string" ? v : "");
  const posInt = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  };

  /* ---------- metin ---------- */

  // Kimlik kuralı (sözleşme 4): yerel ayardan bağımsız küçük harf + NFC, kenar noktalaması atılır.
  function normalizeId(word) {
    return String(word).toLowerCase().normalize("NFC")
      .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
  }

  const TURKIC = new Set(["tr", "az"]);

  // Yerel ayardan bağımsız küçük harf. Türkçe/Azerice kelimede I→ı ve İ→i elle yapılır
  // (toLocaleLowerCase tarayıcının diline göre değiştiği için kullanılmaz). Diğer dillerde
  // "İ".toLowerCase() "i" + U+0307 üretir; birleşen nokta atılır ki "İstanbul" = "istanbul" olsun.
  function lower(s, lang) {
    let t = String(s);
    if (TURKIC.has(String(lang || "").toLowerCase().slice(0, 2))) t = t.replace(/I/g, "ı").replace(/İ/g, "i");
    return t.toLowerCase().replace(/̇/g, "").normalize("NFC");
  }

  // Karşılaştırma anahtarı: küçük harf, tek tip kesme işareti, tek boşluk, kenar noktalaması yok.
  function answerKey(s, lang) {
    return lower(s, lang)
      .replace(/[‘’ʼ`´]/g, "'")
      .replace(/\s+/g, " ")
      .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
  }

  const PLAIN = { "ı": "i", "ß": "ss", "ø": "o", "æ": "ae", "œ": "oe", "ł": "l", "đ": "d", "ð": "d", "þ": "th" };

  // Aksan ve özel harfleri atar: "über" → "uber", "ığdır" → "igdir".
  function stripMarks(s) {
    return String(s).normalize("NFD").replace(/\p{M}+/gu, "").replace(/[ıßøæœłđðþ]/g, (c) => PLAIN[c]).normalize("NFC");
  }

  // Yazma/dinleme oyununda girdi ile kelimeyi karşılaştırır:
  // "empty" | "exact" | "almost" (yalnızca aksan/özel harf farkı) | "wrong".
  function compareTyped(input, target, lang) {
    const a = answerKey(input, lang);
    if (!a) return "empty";
    const b = answerKey(target, lang);
    if (a === b) return "exact";
    if (stripMarks(a) === stripMarks(b)) return "almost";
    return "wrong";
  }

  let segmenter = null;
  function chars(s) {
    const text = String(s).normalize("NFC");
    if (typeof Intl === "object" && Intl.Segmenter) {
      segmenter ??= new Intl.Segmenter(undefined, { granularity: "grapheme" });
      return Array.from(segmenter.segment(text), (x) => x.segment);
    }
    return Array.from(text);
  }

  // Harf harf fark (en uzun ortak alt dizi). Dönen iki dizide ok:false olanlar eşleşmeyen harflerdir:
  // input'ta fazla/yanlış yazılanlar, target'ta eksik kalan/yanlış yazılanlar.
  function diffLetters(input, target, lang) {
    const a = chars(String(input).trim());
    const b = chars(String(target).trim());
    const ka = a.map((c) => lower(c, lang));
    const kb = b.map((c) => lower(c, lang));
    const n = a.length;
    const m = b.length;
    const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i][j] = ka[i] === kb[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    const inp = a.map((ch) => ({ ch, ok: false }));
    const tgt = b.map((ch) => ({ ch, ok: false }));
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (ka[i] === kb[j]) {
        inp[i++].ok = true;
        tgt[j++].ok = true;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
      else j++;
    }
    return { input: inp, target: tgt };
  }

  // İpucu: kelimenin ilk n harfi açık, gerisi nokta ("ho•••"). Boşluk ve tire olduğu gibi kalır.
  function hintMask(word, n) {
    const cs = chars(String(word).trim());
    return cs.map((c, i) => (i < n || /[\s\-']/.test(c) ? c : "•")).join("");
  }
  const hintLimit = (word) => Math.max(1, Math.ceil(chars(String(word).trim()).length / 2));

  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  // Unicode sınır desenlerini her kelime için yeniden derlemek büyük defterlerde
  // pahalı. Komşu kod noktalarını sabit desenlerle denetle (UTF-16'da 1–2 birim).
  function* wholeMatches(s, re) {
    for (const m of s.matchAll(re)) {
      const end = m.index + m[0].length;
      if (/[\p{L}\p{N}]$/u.test(s.slice(Math.max(0, m.index - 2), m.index))) continue;
      if (/^[\p{L}\p{N}]/u.test(s.slice(end, end + 2))) continue;
      yield m;
    }
  }

  // Cümleyi kelimenin geçtiği yerlerden böler: [{text}, {text, gap:true}, …].
  // Sınır bulunmazsa eski boşluk doldurma oyunu kısmi eşleşmeye de izin verir.
  function clozeParts(sentence, word, strict = false) {
    const s = str(sentence);
    const w = str(word).trim();
    if (!s.trim() || !w) return null;
    const re = new RegExp(escapeRe(w), "giu");
    const matches = [...wholeMatches(s, re)];
    if (!strict && !matches.length) matches.push(...s.matchAll(re));
    const parts = [];
    let last = 0;
    let hit = false;
    for (const m of matches) {
      if (!m[0]) continue;
      if (m.index > last) parts.push({ text: s.slice(last, m.index) });
      parts.push({ text: m[0], gap: true });
      last = m.index + m[0].length;
      hit = true;
    }
    if (!hit) return null;
    if (last < s.length) parts.push({ text: s.slice(last) });
    const rest = parts.filter((p) => !p.gap).map((p) => p.text).join("");
    return /[\p{L}\p{N}]/u.test(rest) ? parts : null;
  }

  // Replik avı için aynı dildeki kayıtları bir kez dizinle. Her seçenekte tek bir
  // boşluk kalır. Cümlenin bir parçasını (ör. "car" / "carpet") cevap olarak alma.
  function sceneDeck(candidates, fallbackLang, rng = Math.random) {
    const groups = new Map();
    const byId = new Map();
    for (const w of shuffle(candidates, rng)) {
      const sentence = str(w.sentence).trim().replace(/\s+/g, " ");
      if (!sentence || sentence.length > 220) continue;
      const parts = clozeParts(sentence, w.word, true);
      if (!parts || parts.filter((p) => p.gap).length !== 1) continue;
      const text = parts.map((p) => p.gap ? "____" : p.text).join("");
      const lang = primaryLang(w.sourceLang || fallbackLang);
      if (!groups.has(lang)) groups.set(lang, []);
      const group = groups.get(lang);
      const key = lower(text, lang).replace(/[^\p{L}\p{N}_]+/gu, " ").trim();
      const row = { w, sentence, text, key, group, index: group.length };
      group.push(row);
      byId.set(w.id, row);
    }

    // Tek kalıptan oluşan bir dil grubu için her satırı birbiriyle karşılaştırma.
    for (const group of groups.values()) {
      if (group.every((row) => row.key === group[0].key)) {
        for (const row of group) byId.delete(row.w.id);
      }
    }
    const available = new Map();
    function choices(w, count = 3) {
      const target = byId.get(w.id);
      if (!target) return [];
      const picked = [target];
      const re = new RegExp(escapeRe(w.word.trim()), "giu");
      // Karıştırılmış dizide hedefin komşularından başla, her soruda aynı iki
      // çeldiriciyi kullanma.
      for (let i = 1; i < target.group.length && picked.length < count; i++) {
        const row = target.group[(target.index + i) % target.group.length];
        if (picked.some((p) => p.key === row.key)) continue;
        if (!wholeMatches(row.sentence, re).next().done || picked.some((p) => clash(p.w, row.w))) continue;
        picked.push(row);
      }
      return picked.map(({ w: item, text }) => ({ text, correct: w.id === item.id, sentence: item.sentence }));
    }
    return {
      usable(w) {
        if (!available.has(w.id)) available.set(w.id, choices(w, 2).length >= 2);
        return available.get(w.id);
      },
      options: (w) => shuffle(choices(w), rng)
    };
  }

  /* ---------- tohumlu rastgele ---------- */

  // Aynı tohum → aynı sayı dizisi (mulberry32). Testler ve "aynı girdiyle aynı karışım" için.
  function rngFrom(seed) {
    let h = 2166136261;
    for (const ch of String(seed)) {
      h ^= ch.codePointAt(0);
      h = Math.imul(h, 16777619);
    }
    let a = h >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ---------- kutu ve zaman ---------- */

  const boxOf = (w) => Math.min(posInt(w?.box), MAX_BOX);
  const dueOf = (w) => posInt(w?.due);
  const isDue = (w, now) => dueOf(w) <= now;

  // Bilmediklerim için kutu dağılımı: [kutu0, …, kutu5].
  function boxCounts(words) {
    const out = [0, 0, 0, 0, 0, 0];
    for (const w of words) if (!w.learned) out[boxOf(w)]++;
    return out;
  }

  function intervalLabel(box) {
    const d = INTERVAL_DAYS[Math.min(Math.max(posInt(box), 0), MAX_BOX)];
    return d === 0 ? "bugün" : `${d} gün sonra`;
  }

  /* ---------- puan ---------- */

  const scoreOf = (w) => Math.min(posInt(w?.score), SCORE_MAX);
  const pointsFor = (game) => (Object.hasOwn(GAME_POINTS, game) ? GAME_POINTS[game] : 8);

  // Kelimenin bugün kazandığı puan (gün değiştiyse 0).
  function dayGain(w, now = Date.now()) {
    return str(w?.scoreDay) === dayKey(now) ? Math.min(posInt(w?.scoreDayGain), SCORE_DAY_CAP) : 0;
  }
  // Bugünlük sınır doldu mu? (Öğrenilmiş ya da tam puanlı kelimede sınırın anlamı yok.)
  const isCapped = (w, now = Date.now()) => !w?.learned && scoreOf(w) < SCORE_MAX && dayGain(w, now) >= SCORE_DAY_CAP;

  // 0 → 0–24, 1 → 25–49, 2 → 50–74, 3 → 75–99 (100 = öğrenildi; yine son banda yazılır).
  const scoreBand = (score) => Math.min(3, Math.floor(Math.min(Math.max(posInt(score), 0), 99) / 25));

  // Bilmediklerim için puan dağılımı: [0–24, 25–49, 50–74, 75–99].
  function scoreCounts(words) {
    const out = [0, 0, 0, 0];
    for (const w of words) if (!w.learned) out[scoreBand(scoreOf(w))]++;
    return out;
  }

  // "Öğrenmeye yakın": puanı eşiğe en yakın bilmediklerim (en az min puan), puan azalan sırada.
  function nearMastery(words, { max = 5, min = 60 } = {}) {
    return words
      .filter((w) => !w.learned && scoreOf(w) >= min)
      .sort((a, b) => scoreOf(b) - scoreOf(a) || posInt(b.lastReviewed) - posInt(a.lastReviewed) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .slice(0, max);
  }

  // Karışık turda kelimeye gelecek oyun türü: 0–39 tanıma, 40–69 karışık, 70+ hatırlama ağırlıklı.
  const mixBand = (score) => (score < 40 ? "low" : score < 70 ? "mid" : "high");

  /* ---------- havuz ve seçim ---------- */

  const translationKey = (w) => answerKey(str(w?.translation));
  // Oyunlara yalnızca bilmediklerim ve çevirisi olanlar girer.
  const eligible = (w) => Boolean(w) && !w.learned && translationKey(w) !== "" && normalizeId(str(w.word)) !== "";

  function studyPool(words, { source = "", dueOnly = false, focus = "all", now = Date.now() } = {}) {
    const oldest = focus === "recent" ? shiftDay(dayKey(now), -6) : "";
    const matches = (w) => {
      if (focus === "mistakes") return posInt(w.wrong) > 0;
      if (focus === "recent") return posInt(w.createdAt) > 0 && w.createdAt <= now && dayKey(w.createdAt) >= oldest;
      return true;
    };
    return words.filter((w) => eligible(w) && matches(w) && (!source || str(w.title) === source) && (!dueOnly || isDue(w, now)));
  }

  function shuffle(list, rng = Math.random) {
    const arr = list.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  // Tur kelimeleri: önce zamanı gelenler (en düşük kutu önce), yetmezse diğerleri (düşük kutu,
  // sonra en yakın tekrar zamanı). Eşitlikler rastgele bozulur. Dönen sıra öncelik sırasıdır.
  function pickRound(pool, count, now = Date.now(), rng = Math.random) {
    const rows = pool.map((w) => ({ w, due: isDue(w, now), box: boxOf(w), at: dueOf(w), r: rng() }));
    rows.sort((a, b) =>
      (a.due === b.due ? 0 : a.due ? -1 : 1)
      || a.box - b.box
      || (a.due ? 0 : a.at - b.at)
      || a.r - b.r);
    return rows.slice(0, Math.max(0, count)).map((x) => x.w);
  }

  // Defterdeki tek kelime bağlantısı, kayıt artık yoksa başka kelimeye düşmemeli.
  function shortcutWords(pool, id, now = Date.now(), rng = Math.random) {
    if (id !== null) return pool.filter((w) => w.id === id);
    return shuffle(pickRound(pool, 5, now, rng), rng);
  }

  // Bir kelimenin "doğru sayılabilecek" anlamları: çeviri + alternatifler.
  function meaningKeys(w) {
    const keys = new Set();
    const t = translationKey(w);
    if (t) keys.add(t);
    if (Array.isArray(w?.alternatives)) {
      for (const a of w.alternatives) {
        const k = answerKey(str(a));
        if (k) keys.add(k);
      }
    }
    return keys;
  }

  // İki kelime aynı soruda/tahtada yan yana durabilir mi? Aynı çeviri ya da aynı yazım olamaz;
  // birinin çevirisi diğerinin alternatifleri arasındaysa da (ikisi de "doğru" olurdu) olamaz.
  function clash(a, b) {
    if (a.id === b.id) return true;
    const ta = translationKey(a);
    const tb = translationKey(b);
    if (!ta || !tb || ta === tb) return true;
    if (answerKey(str(a.word)) === answerKey(str(b.word))) return true;
    return meaningKeys(a).has(tb) || meaningKeys(b).has(ta);
  }

  // Sırayı koruyarak birbiriyle çakışmayan kelimeleri seçer (eşleştirme tahtası için).
  function pickDistinct(words, max = Infinity) {
    // Önceki her adayla yeniden karşılaştırmak yerine clash() kurallarını
    // kümelerde tut. İki kaydın yalnızca alternatif anlamları örtüşebilir.
    const out = [];
    const ids = new Set();
    const forms = new Set();
    const translations = new Set();
    const meanings = new Set();
    for (const w of words) {
      if (out.length >= max) break;
      const main = translationKey(w);
      if (!main || ids.has(w.id) || meanings.has(main)) continue;
      const form = answerKey(str(w.word));
      if (forms.has(form)) continue;
      const keys = meaningKeys(w);
      if ([...keys].some((key) => translations.has(key))) continue;
      ids.add(w.id);
      forms.add(form);
      translations.add(main);
      for (const key of keys) meanings.add(key);
      out.push(w);
    }
    return out;
  }

  // Çoktan seçmeli seçenekleri. show: "translation" (kelime sorulur, çeviriler seçenek) ya da
  // "word" (çeviri/cümle sorulur, kelimeler seçenek). Çeldiriciler önce aynı kaynak dilden alınır.
  // Dönen: [{ id, text, correct }] karışık sırada; yeterli çeldirici yoksa daha az seçenek döner.
  function makeChoices(target, candidates, { count = 4, show = "translation", rng = Math.random } = {}) {
    const text = (w) => str(show === "word" ? w.word : w.translation).trim();
    const lang = str(target.sourceLang);
    const usable = shuffle(candidates.filter((c) => c && c.id !== target.id && text(c) && translationKey(c)), rng);
    const ordered = [
      ...usable.filter((c) => str(c.sourceLang) === lang),
      ...usable.filter((c) => str(c.sourceLang) !== lang)
    ];
    const picked = [target];
    for (const c of ordered) {
      if (picked.length >= count) break;
      if (!picked.some((p) => clash(p, c))) picked.push(c);
    }
    return shuffle(picked.map((w) => ({ id: w.id, text: text(w), correct: w.id === target.id })), rng);
  }

  // Tahta boyutları: 10 kelime → [5, 5], 20 → [5, 5, 5, 5], 6 → [6], 7 → [4, 3].
  function boardSizes(total, max = 6) {
    if (total <= 0) return [];
    const boards = Math.ceil(total / max);
    const base = Math.floor(total / boards);
    const extra = total % boards;
    return Array.from({ length: boards }, (_, i) => base + (i < extra ? 1 : 0));
  }

  // Karışık tur planı. applicable(word) o kelimeyle oynanabilecek tek kelimelik oyunların kimliklerini
  // verir. Yeterince kelime varsa tur bir tahta oyunuyla açılır (boards: ["match", "memory", …] içinden
  // rng ile seçilir; tahtaya en düşük puanlı kelimeler girer). Kalan her kelimeye puan bandına göre
  // oyun seçilir: skills[oyun] "recognize" olanlar düşük puanlı (0–39) kelimeye, "recall"/"context"
  // olanlar yüksek puanlı (70+) kelimeye önce gelir; orta bantta (40–69) hepsi eşittir. Yüksek bantta
  // her dördüncü kelime yine tanıma oyunu alır ("ağırlıklı", "yalnızca" değil). Aday oyunlar arasından
  // en az kullanılan seçilir (her oyun dengeli gelsin), eşitlikte bir öncekinden farklı olan.
  function planMixed(words, applicable, { rotation = [], board = true, boards = ["match"], boardSize = 6, skills = {}, rng = Math.random } = {}) {
    const steps = [];
    let rest = words.slice();
    if (board && boards.length && words.length >= 8) {
      const size = Math.min(Math.max(4, boardSize), Math.floor(words.length / 2));
      const byScore = words.map((w, i) => ({ w, i })).sort((a, b) => scoreOf(a.w) - scoreOf(b.w) || a.i - b.i).map((x) => x.w);
      const group = pickDistinct(byScore, size);
      if (group.length >= 4) {
        steps.push({ game: boards[Math.floor(rng() * boards.length) % boards.length], words: group });
        const used = new Set(group.map((w) => w.id));
        rest = words.filter((w) => !used.has(w.id));
      }
    }
    const used = new Map(rotation.map((g) => [g, 0]));
    const easy = (g) => skills[g] === "recognize";
    let last = "";
    let highSeen = 0;
    for (const w of rest) {
      const options = applicable(w).filter((g) => used.has(g));
      if (!options.length) continue;
      const band = mixBand(scoreOf(w));
      let pool = options;
      if (band === "low") pool = options.filter(easy);
      else if (band === "high") pool = options.filter(++highSeen % 4 === 0 ? easy : (g) => !easy(g));
      if (!pool.length) pool = options;
      // En az kullanılan oyun; eşitlikte bir öncekinden farklı olan, sonra rotasyon sırası.
      pool.sort((a, b) => used.get(a) - used.get(b) || (a === last) - (b === last) || rotation.indexOf(a) - rotation.indexOf(b));
      const game = pool[0];
      used.set(game, used.get(game) + 1);
      last = game;
      steps.push({ game, words: [w] });
    }
    return steps;
  }

  /* ---------- harf oyunları (harf karıştırma, harf tahmini) ---------- */

  const LETTER_RE = /[\p{L}\p{N}]/u;
  const isLetter = (c) => LETTER_RE.test(c);
  const primaryLang = (lang) => String(lang || "").toLowerCase().split(/[-_]/)[0];

  // Kelimeyi harf yuvalarına böler. Harf/rakam olmayan her şey (boşluk, tire, kesme işareti) "fixed":
  // yerinde sabit durur, sorulmaz. Harfler kelimenin kendi yazımından, öğrenilen dile uygun ve yerel
  // ayardan bağımsız küçük harfle gelir ("Iğdır" tr → ı ğ d ı r; "İstanbul'da" → i s t a n b u l ' d a).
  function letterSlots(word, lang) {
    return chars(String(word).trim().replace(/\s+/g, " ")).map((raw) =>
      (isLetter(raw) ? { ch: lower(raw, lang), fixed: false } : { ch: raw, fixed: true }));
  }
  const wordLetters = (word, lang) => letterSlots(word, lang).filter((s) => !s.fixed).map((s) => s.ch);

  // Klavyeden gelen harf beklenen harfle eşleşiyor mu? "exact" | "loose" (yalnızca aksan/özel harf
  // farkı: u↔ü, i↔ı) | "no". Karşılaştırma normalize kimlik kuralıyla (küçük harf + NFC) yapılır.
  function letterMatch(typed, expected, lang) {
    const a = lower(typed, lang);
    const b = lower(expected, lang);
    if (!a || !b) return "no";
    if (a === b) return "exact";
    return stripMarks(a) === stripMarks(b) ? "loose" : "no";
  }

  function scrambleUsable(word, lang) {
    const letters = wordLetters(word, lang);
    return letters.length >= SCRAMBLE_MIN_LETTERS && letters.length <= SCRAMBLE_MAX_LETTERS && new Set(letters).size >= 2;
  }

  // Karışık harf karoları. Sonuç, mümkünse kelimenin kendi sırasıyla aynı olmaz.
  function scrambleLetters(word, lang, rng = Math.random) {
    const letters = wordLetters(word, lang);
    const same = (arr) => arr.every((c, i) => c === letters[i]);
    if (new Set(letters).size < 2) return letters;
    let out = shuffle(letters, rng);
    for (let i = 0; i < 12 && same(out); i++) out = shuffle(letters, rng);
    // Çok kısa kelimede şans yine aynı sırayı verebilir: bir kaydır.
    for (let i = 0; i < letters.length && same(out); i++) out = [...out.slice(1), out[0]];
    return out;
  }

  // Harf karıştırmada klavyeden yazılan harf için hangi karo alınacak?
  // bank: henüz kullanılmamış karoların harfleri (dizin sırası korunur; kullanılanlar null).
  // Dönen: { index, kind: "exact" | "loose" } ya da { index: -1, kind: "wrong" | "ignore" }.
  // Aksansız yazım (u → ü) ancak yazılan harfin kendisi bankta yoksa kabul edilir; böylece gerçek bir
  // i/ı karışıklığı yanlış sayılır ama ü tuşu olmayan klavye oyunu kilitlemez.
  function scramblePick(bank, typed, expected, lang) {
    if (!isLetter(typed)) return { index: -1, kind: "ignore" };
    const kind = letterMatch(typed, expected, lang);
    const find = (ch) => bank.findIndex((b) => b !== null && b === ch);
    if (kind === "exact") return { index: find(expected), kind };
    if (kind === "loose" && find(lower(typed, lang)) === -1) return { index: find(expected), kind };
    return { index: -1, kind: "wrong" };
  }

  // Dillerin temel alfabeleri (ekran klavyesi için). Listede olmayan dilde kelime Latin ya da Kiril
  // harfliyse o alfabe kullanılır; başka yazılarda (Japonca, Arapça…) harf tahmini oynanmaz.
  const LATIN = "abcdefghijklmnopqrstuvwxyz";
  const CYRILLIC = "абвгдежзийклмнопрстуфхцчшщъыьэюя";
  const ALPHABETS = {
    en: LATIN, nl: LATIN, it: LATIN, pt: LATIN, fr: LATIN, es: LATIN + "ñ",
    de: LATIN + "äöüß",
    tr: "abcçdefgğhıijklmnoöprsştuüvyz",
    az: "abcçdeəfgğhxıijkqlmnoöprsştuüvyz",
    pl: "aąbcćdeęfghijklłmnńoóprsśtuwyzźż",
    ru: "абвгдеёжзийклмнопрстуфхцчшщъыьэюя"
  };

  function alphabetFor(lang, word = "") {
    const known = ALPHABETS[primaryLang(lang)];
    if (known) return known;
    const letters = wordLetters(word, lang).filter((c) => !/\p{N}/u.test(c));
    if (!letters.length) return null;
    if (letters.every((c) => /\p{Script=Latin}/u.test(c))) return LATIN;
    if (letters.every((c) => /\p{Script=Cyrillic}/u.test(c))) return CYRILLIC;
    return null;
  }

  function guessUsable(word, lang) {
    const letters = wordLetters(word, lang);
    return letters.length >= GUESS_MIN_LETTERS && new Set(letters).size >= 2 && alphabetFor(lang, word) !== null;
  }

  // Ekran klavyesi: dilin temel alfabesi + kelimede geçen diğer harfler + aynı dildeki diğer
  // kelimelerde (others) geçen harfler (kelimeye özgü aksanlı harf tek başına ipucu olmasın diye).
  function keyboardLetters(word, lang, others = []) {
    const base = chars(alphabetFor(lang, word) ?? "");
    const seen = new Set(base);
    const extra = new Set();
    for (const text of [word, ...others]) {
      for (const c of wordLetters(text, lang)) if (!seen.has(c)) extra.add(c);
    }
    // Sıra yerel ayardan bağımsız olsun: kod noktasına göre.
    return [...base, ...[...extra].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))];
  }

  // Tahmin edilen harfin açtığı yuvaların dizinleri (yoksa boş dizi = yanlış tahmin).
  function guessHits(slots, letter, lang) {
    const key = lower(letter, lang);
    const out = [];
    slots.forEach((s, i) => {
      if (!s.fixed && s.ch === key) out.push(i);
    });
    return out;
  }

  /* ---------- cümle kurma ---------- */

  // Cümleyi karolara böler: boşluklardan ayrılır, noktalama sözcüğüne yapışık kalır. Yalnızca
  // noktalamadan oluşan parça (konuşma çizgisi, "…") öndeki/arkadaki sözcüğe eklenir.
  function sentenceTokens(sentence) {
    const out = [];
    let lead = "";
    for (const part of str(sentence).trim().split(/\s+/u)) {
      if (!part) continue;
      if (LETTER_RE.test(part)) {
        out.push(lead + part);
        lead = "";
      } else if (out.length) out[out.length - 1] += " " + part;
      else lead += part + " ";
    }
    return out;
  }

  // 4–12 sözcüklü, en az üç farklı sözcük içeren cümleler oyuna girer.
  function sentenceUsable(sentence) {
    const t = sentenceTokens(sentence);
    return t.length >= SENTENCE_MIN_WORDS && t.length <= SENTENCE_MAX_WORDS && new Set(t).size >= 3;
  }

  // Karoların karışık sırası: tokens dizinlerinin permütasyonu. Okunan metin dizisi asıl cümleyle
  // aynı olmaz (eş sözcüklerin yer değiştirmesi "karışmış" sayılmaz).
  function shuffleTokens(tokens, rng = Math.random) {
    const idx = tokens.map((_, i) => i);
    const same = (arr) => arr.every((j, i) => tokens[j] === tokens[i]);
    if (new Set(tokens).size < 2) return idx;
    let out = shuffle(idx, rng);
    for (let i = 0; i < 12 && same(out); i++) out = shuffle(idx, rng);
    for (let i = 0; i < idx.length && same(out); i++) out = [...out.slice(1), out[0]];
    return out;
  }

  // Dizilen sözcükleri (placed: metin ya da null) cümleyle karşılaştırır. Karşılaştırma metne göredir:
  // aynı sözcükten iki tane varsa ikisi de birbirinin yerine kabul edilir.
  function checkSentence(placed, tokens) {
    const ok = tokens.map((t, i) => placed[i] === t);
    return { ok, correct: placed.length === tokens.length && ok.every(Boolean), wrong: ok.filter((x) => !x).length };
  }

  // Karo çalışılan kelimeyi içeriyor mu? (Vurgulamak için; kelime çok sözcüklüyse her parçası sayılır.)
  function tokenHasWord(token, word) {
    const w = answerKey(word);
    if (!w) return false;
    const t = lower(token).replace(/[‘’ʼ`´]/g, "'");
    const has = (x) => {
      try {
        return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(x)}(?![\\p{L}\\p{N}])`, "u").test(t);
      } catch {
        return false;
      }
    };
    return has(w) || (w.includes(" ") && w.split(" ").some((part) => part && has(part)));
  }

  /* ---------- hafıza ---------- */

  // Kapalı kartlar: her kelime için bir kelime kartı ve bir çeviri kartı, karışık sırada.
  function memoryCards(words, rng = Math.random) {
    const cards = [];
    for (const w of words) {
      cards.push({ key: `${w.id}\u0000w`, id: w.id, side: "word", text: str(w.word) });
      cards.push({ key: `${w.id}\u0000t`, id: w.id, side: "translation", text: str(w.translation).trim() });
    }
    return shuffle(cards, rng);
  }

  const memoryNew = () => ({ opens: new Map(), missed: new Set(), matched: new Set(), moves: 0 });

  // Bir hamle = iki kart. Eşleşmeyen her açılış kartın sayacını artırır; bir çiftin kartlarından biri
  // ikiden fazla kez açılıp tutturulamadıysa o kelime "yanlış" sayılır (ilk iki açılış keşif payıdır).
  // Dönen: { match, id, correct } — correct yalnızca match:true iken anlamlıdır.
  function memoryTurn(state, a, b) {
    state.moves++;
    if (a.id === b.id && a.side !== b.side) {
      state.matched.add(a.id);
      return { match: true, id: a.id, correct: !state.missed.has(a.id) };
    }
    for (const c of a.key === b.key ? [a] : [a, b]) {
      const n = (state.opens.get(c.key) ?? 0) + 1;
      state.opens.set(c.key, n);
      if (n > MEMORY_MAX_OPENS) state.missed.add(c.id);
    }
    return { match: false, id: null, correct: false };
  }

  /* ---------- hızlı tur ---------- */

  // Tek kart: kelime + gösterilen çeviri. truth:false istenirse çakışmayan başka bir kelimenin çevirisi
  // gösterilir; uygun çeldirici yoksa kart doğru eşleşmeyle kalır.
  function speedCard(word, candidates, truth, rng = Math.random) {
    const right = str(word.translation).trim();
    if (truth) return { word, shown: right, truth: true };
    const other = shuffle(candidates, rng).find((c) => c && c.id !== word.id && translationKey(c) && !clash(word, c));
    return other ? { word, shown: str(other.translation).trim(), truth: false } : { word, shown: right, truth: true };
  }

  // Tur destesi: kelimelerin yarısı doğru, yarısı yanlış eşleşmeyle (sıra rng ile karışır).
  function speedDeck(words, candidates, rng = Math.random) {
    const truths = shuffle(words.map((_, i) => i < Math.ceil(words.length / 2)), rng);
    return words.map((w, i) => speedCard(w, candidates, truths[i], rng));
  }

  /* ---------- günlük istatistik ---------- */

  function dayKey(ts = Date.now()) {
    const d = new Date(ts);
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  // Takvim günü kaydırma (yaz saati geçişlerinden etkilenmesin diye öğlen üzerinden).
  function shiftDay(key, delta) {
    const [y, m, d] = key.split("-").map(Number);
    return dayKey(new Date(y, m - 1, d + delta, 12).getTime());
  }

  // Depodan gelen nesneyi doğrular ve son 60 günü tutar.
  function cleanStats(raw, now = Date.now()) {
    const out = {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
    const today = dayKey(now);
    const oldest = shiftDay(today, -(STATS_KEEP_DAYS - 1));
    for (const [key, v] of Object.entries(raw)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || key < oldest || key > today) continue;
      const seen = posInt(v?.seen);
      if (seen > 0) out[key] = { seen, correct: Math.min(posInt(v?.correct), seen) };
    }
    return out;
  }

  function addStat(raw, correct, now = Date.now()) {
    const stats = cleanStats(raw, now);
    const key = dayKey(now);
    const cur = stats[key] ?? { seen: 0, correct: 0 };
    stats[key] = { seen: cur.seen + 1, correct: cur.correct + (correct ? 1 : 0) };
    return stats;
  }

  function weeklyStats(raw, now = Date.now()) {
    const stats = cleanStats(raw, now);
    const today = dayKey(now);
    return Array.from({ length: 7 }, (_, i) => {
      const key = shiftDay(today, i - 6);
      return { key, ...(stats[key] ?? { seen: 0, correct: 0 }) };
    });
  }

  function todayStat(raw, now = Date.now()) {
    const cur = cleanStats(raw, now)[dayKey(now)] ?? { seen: 0, correct: 0 };
    return { ...cur, rate: cur.seen ? Math.round((cur.correct / cur.seen) * 100) : null };
  }

  // Art arda çalışılan gün sayısı. Bugün henüz çalışılmadıysa seri dünden sayılır (bozulmuş sayılmaz).
  function streak(raw, now = Date.now()) {
    const stats = cleanStats(raw, now);
    let key = dayKey(now);
    if (!stats[key]) key = shiftDay(key, -1);
    let n = 0;
    while (stats[key]) {
      n++;
      key = shiftDay(key, -1);
    }
    return n;
  }

  // Günün hedefi: bugünkü doğru cevap sayısı / hedef (10 | 20 | 40; geçersizse 20).
  const goalOf = (value) => (GOALS.includes(Number(value)) ? Number(value) : DEFAULT_GOAL);
  function goalProgress(raw, goal, now = Date.now()) {
    const g = goalOf(goal);
    const done = todayStat(raw, now).correct;
    return { goal: g, done, fraction: Math.min(1, done / g), met: done >= g, left: Math.max(0, g - done) };
  }

  // Art arda hedefi tutturulan gün sayısı. Bugün hedef henüz tutmadıysa seri dünden sayılır.
  function goalStreak(raw, goal, now = Date.now()) {
    const g = goalOf(goal);
    const stats = cleanStats(raw, now);
    const met = (key) => (stats[key]?.correct ?? 0) >= g;
    let key = dayKey(now);
    if (!met(key)) key = shiftDay(key, -1);
    let n = 0;
    while (met(key)) {
      n++;
      key = shiftDay(key, -1);
    }
    return n;
  }

  function fmtClock(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }

  return {
    DAY_MS, MAX_BOX, INTERVAL_DAYS, STATS_KEEP_DAYS,
    SCORE_MAX, SCORE_DAY_CAP, SCORE_WRONG, GAME_POINTS, SCORE_BANDS, GOALS, DEFAULT_GOAL,
    SCRAMBLE_MAX_WRONG, SCRAMBLE_MIN_LETTERS, SCRAMBLE_MAX_LETTERS, GUESS_MAX_WRONG, GUESS_MIN_LETTERS,
    SENTENCE_MIN_WORDS, SENTENCE_MAX_WORDS, MEMORY_MAX_OPENS, SPEED_SECONDS,
    normalizeId, lower, answerKey, stripMarks, compareTyped, chars, diffLetters, hintMask, hintLimit, clozeParts, sceneDeck,
    rngFrom,
    boxOf, dueOf, isDue, boxCounts, intervalLabel,
    scoreOf, pointsFor, dayGain, isCapped, scoreBand, scoreCounts, nearMastery, mixBand,
    translationKey, eligible, studyPool, shuffle, pickRound, shortcutWords, meaningKeys, clash, pickDistinct, makeChoices,
    boardSizes, planMixed,
    isLetter, letterSlots, wordLetters, letterMatch, scrambleUsable, scrambleLetters, scramblePick,
    alphabetFor, guessUsable, keyboardLetters, guessHits,
    sentenceTokens, sentenceUsable, shuffleTokens, checkSentence, tokenHasWord,
    memoryCards, memoryNew, memoryTurn, speedCard, speedDeck,
    dayKey, shiftDay, cleanStats, addStat, weeklyStats, todayStat, streak, goalOf, goalProgress, goalStreak, fmtClock
  };
});
