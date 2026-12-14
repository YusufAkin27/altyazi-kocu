"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const core = require("../src/study/core.js");

// Gerçek worker mesajlarını ağ ve Chrome profili olmadan bellek içi depoyla çalıştır.
function worker(words = []) {
  const db = { words };
  let receive;
  const runtime = {
    id: "test", onInstalled: { addListener() {} },
    onMessage: { addListener(fn) { receive = fn; } }
  };
  const storage = {
    onChanged: { addListener() {} },
    local: {
      async get() { return structuredClone(db); },
      async set(changes) { Object.assign(db, structuredClone(changes)); }
    }
  };
  vm.runInNewContext(readFileSync(require.resolve("../src/background/service-worker.js"), "utf8"), {
    chrome: { runtime, storage }, console, URL, setTimeout, clearTimeout
  });
  const send = (msg) => new Promise((resolve) => receive(msg, { id: runtime.id }, resolve));
  return { db, send };
}

const entry = { word: "Hello", translation: "merhaba", title: "Pilot", sentence: "Hello there!" };
const add = { type: "saveWord", createOnly: true, entry };
const review = { type: "reviewWord", game: "scene", id: "hello", correct: true };

test("Aynı kelime eşzamanlı eklenirse yalnızca ilk kayıt saklanır", async () => {
  const { db, send } = worker();
  const [a, b] = await Promise.all([send(add), send({ ...add, entry: { word: "hello!" } })]);
  assert.equal(a.ok, true);
  assert.equal(b.ok, false);
  assert.equal(db.words.length, 1);
  assert.equal(db.words[0].title, "Pilot");
  assert.equal(db.words[0].count, 1);
});

test("Çeviri düzenlemesi puanı, cümleyi ve normal altyazı kaydetme davranışını korur", async () => {
  const { db, send } = worker();
  await send(add);
  await send(review);
  await send({ type: "updateWord", id: "hello", patch: { translation: "selam" } });
  assert.equal(db.words[0].sentence, entry.sentence);
  await send({ type: "saveWord", entry: { ...entry, title: "Second" } });
  assert.equal(db.words[0].translation, "selam");
  assert.equal(db.words[0].count, 2);
  assert.equal(db.words[0].title, "Second");
  assert.equal(db.words[0].score, 12);
});

test("Replik avı puanı, günlük sınır ve yanlış cevap cezası worker ile tutarlı", async () => {
  const { send } = worker();
  await send(add);
  const results = await Promise.all(Array.from({ length: 5 }, () => send(review)));
  assert.equal(core.pointsFor("scene"), 12);
  assert.deepEqual(results.map((r) => r.delta), [12, 12, 12, 4, 0]);
  assert.equal(results[4].capped, true);
  const wrong = await send({ ...review, correct: false });
  assert.equal(wrong.entry.score, 30);
  assert.equal(wrong.entry.wrong, 1);
  assert.equal(wrong.entry.box, 0);
});

test("100 puana ulaşan kelime çalışma listesinden çıkar", async () => {
  const { send } = worker([{ ...entry, id: "hello", score: 94 }]);
  const result = await send(review);
  assert.equal(result.promoted, true);
  assert.equal(result.delta, 6);
  assert.equal(core.eligible(result.entry), false);
});
