// Çalış bölümünün saf mantığı (0.16): kelime seçimi, çeldirici üretimi, yazım karşılaştırması,
// harf farkı, kutu/zaman hesabının arayüz tarafı ve günlük istatistik. DOM ya da chrome.* kullanmaz;
// tarayıcıda AK.study.core, Node'da module.exports olarak yüklenir (testler bu dosyayı doğrudan çalıştırır).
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

  // Cümleyi kelimenin geçtiği yerlerden böler: [{text}, {text, gap:true}, …]. Kelime cümlede
  // yoksa ya da cümle yalnızca o kelimeden oluşuyorsa null (boşluk doldurmaya uygun değil).
  function clozeParts(sentence, word) {
    const s = str(sentence);
    const w = str(word).trim();
    if (!s.trim() || !w) return null;
    const core = escapeRe(w);
    let re;
    try {
      re = new RegExp(`(?<![\\p{L}\\p{N}])${core}(?![\\p{L}\\p{N}])`, "giu");
      if (!re.test(s)) re = new RegExp(core, "giu");
      re.lastIndex = 0;
    } catch {
      return null;
    }
    const parts = [];
    let last = 0;
    let hit = false;
    for (const m of s.matchAll(re)) {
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

  /* ---------- havuz ve seçim ---------- */

  const translationKey = (w) => answerKey(str(w?.translation));
  // Oyunlara yalnızca bilmediklerim ve çevirisi olanlar girer.
  const eligible = (w) => Boolean(w) && !w.learned && translationKey(w) !== "" && normalizeId(str(w.word)) !== "";

  function studyPool(words, { source = "", dueOnly = false, now = Date.now() } = {}) {
    return words.filter((w) => eligible(w) && (!source || str(w.title) === source) && (!dueOnly || isDue(w, now)));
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
    const out = [];
    for (const w of words) {
      if (out.length >= max) break;
      if (translationKey(w) && !out.some((o) => clash(o, w))) out.push(w);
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
  // verir. Yeterince kelime varsa tur bir eşleştirme tahtasıyla açılır; kalan kelimeler oyunlar
  // arasında sırayla dağıtılır (her oyun dengeli gelsin diye en az kullanılan seçilir).
  function planMixed(words, applicable, { rotation = [], board = true } = {}) {
    const steps = [];
    let rest = words.slice();
    if (board && words.length >= 8) {
      const size = Math.min(6, Math.floor(words.length / 2));
      const group = pickDistinct(words, size);
      if (group.length >= 4) {
        steps.push({ game: "match", words: group });
        const used = new Set(group.map((w) => w.id));
        rest = words.filter((w) => !used.has(w.id));
      }
    }
    const used = new Map(rotation.map((g) => [g, 0]));
    let last = "";
    for (const w of rest) {
      const options = applicable(w).filter((g) => used.has(g));
      if (!options.length) continue;
      // En az kullanılan oyun; eşitlikte bir öncekinden farklı olan, sonra rotasyon sırası.
      options.sort((a, b) => used.get(a) - used.get(b) || (a === last) - (b === last) || rotation.indexOf(a) - rotation.indexOf(b));
      const game = options[0];
      used.set(game, used.get(game) + 1);
      last = game;
      steps.push({ game, words: [w] });
    }
    return steps;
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

  function fmtClock(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }

  return {
    DAY_MS, MAX_BOX, INTERVAL_DAYS, STATS_KEEP_DAYS,
    normalizeId, lower, answerKey, stripMarks, compareTyped, chars, diffLetters, hintMask, hintLimit, clozeParts,
    boxOf, dueOf, isDue, boxCounts, intervalLabel,
    translationKey, eligible, studyPool, shuffle, pickRound, meaningKeys, clash, pickDistinct, makeChoices,
    boardSizes, planMixed,
    dayKey, shiftDay, cleanStats, addStat, todayStat, streak, fmtClock
  };
});
