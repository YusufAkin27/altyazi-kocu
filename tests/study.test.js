"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const core = require("../src/study/core.js");

const now = new Date(2026, 0, 3, 12).getTime();
const word = (id, sentence, extra = {}) => ({
  id, word: id, translation: "tr-" + id, sourceLang: "en", sentence, ...extra
});
const car = word("car", "My car is here.");
const key = word("key", "I lost my key.");
const early = word("early", "We left early.");

test("Replik avı her soruya tek doğru ve farklı cümleler verir", () => {
  const candidates = [car, key, early, word("run", "Please run home.")];
  for (let seed = 0; seed < 20; seed++) {
    const deck = core.sceneDeck(candidates, "en", core.rngFrom(seed));
    for (const w of candidates) {
      assert.ok(deck.usable(w));
      const options = deck.options(w);
      assert.equal(options.length, 3);
      assert.equal(new Set(options.map((o) => o.text)).size, 3);
      assert.deepEqual(options.filter((o) => o.correct).map((o) => o.sentence), [w.sentence]);
      assert.ok(options.every((o) => o.text.includes("____") && !o.text.includes(w.word)));
    }
  }
});

test("Aynı kalıp, ortak anlam, başka dil ve hedefi içeren çeldiriciler elenir", () => {
  const deck = core.sceneDeck([
    car, word("van", "My van is here!"), word("auto", "Her auto broke.", { alternatives: [car.translation] }),
    word("Haus", "Das Haus ist neu.", { sourceLang: "de" }), word("red", "A red car."),
    word("go", "Go, go!"), word("hat", "What time is it?"), word("empty", "")
  ], "en");
  assert.equal(deck.usable(car), false);
  assert.equal(deck.usable({ id: "hat" }), false);
  assert.equal(deck.usable({ id: "go" }), false);
  assert.equal(deck.usable({ id: "empty" }), false);
});

test("İki uygun replik yeterli, kelime grupları ve lehçeler desteklenir", () => {
  const phrase = word("give up", "Don't give up now.", { sourceLang: "en-GB" });
  const deck = core.sceneDeck([phrase, key], "en");
  assert.ok(deck.usable(phrase));
  assert.equal(deck.options(phrase).find((o) => o.correct).text, "Don't ____ now.");
});

test("Haftalık grafik yıl sınırını aşar, boş günleri gösterir ve bozuk verileri temizler", () => {
  const days = core.weeklyStats({
    "2025-12-27": { seen: 99, correct: 99 },
    "2025-12-28": { seen: 2, correct: 9 },
    "2026-01-03": { seen: 4, correct: 3 },
    "2026-01-04": { seen: 8, correct: 8 }
  }, now);
  assert.equal(days.length, 7);
  assert.equal(days[0].key, "2025-12-28");
  assert.equal(days.at(-1).key, "2026-01-03");
  assert.deepEqual(days.map((d) => d.correct), [2, 0, 0, 0, 0, 0, 3]);
});

test("Son yedi takvim günü ve yanlışlar, kaynak ve tekrar filtreleriyle birlikte çalışır", () => {
  const a = { ...car, wrong: 1, title: "A", createdAt: new Date(2025, 11, 28).getTime() };
  const b = { ...key, title: "A", wrong: 2, due: now + 1, createdAt: now };
  const c = { ...early, title: "B", createdAt: a.createdAt - 1 };
  const words = [a, b, c, { ...a, learned: true }, { ...a, translation: "" }];
  assert.deepEqual(core.studyPool(words, { now, focus: "recent" }), [a, b]);
  assert.deepEqual(core.studyPool(words, { now, focus: "mistakes", source: "A", dueOnly: true }), [a]);
  assert.deepEqual(core.studyPool(words, { now, focus: "mistakes", source: "B" }), []);
  assert.deepEqual(core.studyPool(words, { now }), [a, b, c]);
});

test("Mini tur en çok beş kelime alır ve zamanı gelenlere öncelik verir", () => {
  const pool = Array.from({ length: 9 }, (_, i) => word(String(i), "", { due: i < 4 ? 0 : now + i }));
  const chosen = core.shortcutWords(pool, null, now, core.rngFrom(1));
  assert.deepEqual(chosen.map((w) => w.id).sort(), ["0", "1", "2", "3", "4"]);
  assert.deepEqual(core.shortcutWords([car], null), [car]);
});

test("Tek kelime turu, silinen kaydın yerine başka kelime koymaz", () => {
  assert.deepEqual(core.shortcutWords([car, key], key.id), [key]);
  assert.deepEqual(core.shortcutWords([car], key.id), []);
});

test("Eşleştirme seçimi, önceki ikili çakışma kurallarıyla aynı sonucu verir", () => {
  const rng = core.rngFrom(8);
  const draw = () => String(Math.floor(rng() * 20));
  for (let n = 0; n < 30; n++) {
    const list = Array.from({ length: 40 }, () => ({
      id: draw(), word: draw(), translation: draw(), alternatives: [draw(), draw()]
    }));
    const expected = [];
    for (const item of list) {
      if (!expected.some((w) => core.clash(w, item))) expected.push(item);
    }
    assert.deepEqual(core.pickDistinct(list), expected);
    assert.deepEqual(core.pickDistinct(list, 4), expected.slice(0, 4));
  }
});

test("Boşluk doldurma tam sözcüğü tercih eder ve kısmi eşleşme desteğini korur", () => {
  const gaps = (s, w) => core.clozeParts(s, w)?.filter((p) => p.gap).map((p) => p.text);
  assert.deepEqual(gaps("Car, carpet and CAR.", "car"), ["Car", "CAR"]);
  assert.deepEqual(gaps("A carpet.", "car"), ["car"]);
  assert.deepEqual(gaps("𝒜car, car𝒜 and CAR!", "car"), ["CAR"]);
  assert.deepEqual(gaps("A+B is here.", "a+b"), ["A+B"]);
  assert.equal(core.clozeParts("A carpet.", "car", true), null);
});

test("Sadece aynı kalıptaki repliklerden soru oluşturulmaz", () => {
  const deck = core.sceneDeck([car, word("van", "My van is here!")], "en");
  assert.equal(deck.usable(car), false);
});
