"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");

const KEY = "test-key-0123456789abcdef";

const read = (path) => readFileSync(require.resolve(path), "utf8");
const json = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const answer = (lines, lang = "en") => json(200, { choices: [{ message: { content: JSON.stringify({ lang, lines }) } }] });

// Yalnızca tek anahtarlık kasanın kullandığı kadar IndexedDB.
function fakeIndexedDb(kv) {
  const later = (fn) => setImmediate(fn);
  return {
    open() {
      const open = {};
      open.result = {
        close() {},
        transaction() {
          const tx = {};
          later(() => tx.oncomplete());
          const objectStore = () => ({
            get: (k) => ({ result: kv.get(k) }),
            put: (v, k) => { kv.set(k, v); return {}; },
            delete: (k) => { kv.delete(k); return {}; }
          });
          return Object.assign(tx, { objectStore });
        }
      };
      later(() => open.onsuccess());
      return open;
    }
  };
}

function worker({ gemini, key = KEY, engine = "ai" }) {
  const db = { settings: { translationEngine: engine } };
  const kv = new Map(key ? [["key", key]] : []);
  const calls = { gemini: [], google: 0 };
  let receive;
  const context = vm.createContext({
    chrome: {
      runtime: {
        id: "test", getURL: (p) => `chrome-extension://test/${p}`,
        onInstalled: { addListener() {} }, onMessage: { addListener(fn) { receive = fn; } }
      },
      storage: {
        onChanged: { addListener() {} },
        local: { async get() { return structuredClone(db); }, async set(c) { Object.assign(db, structuredClone(c)); } }
      }
    },
    indexedDB: fakeIndexedDb(kv), console, URL, setTimeout, clearTimeout, AbortSignal,
    async fetch(url, init) {
      if (!url.startsWith("https://generativelanguage.googleapis.com/")) {
        calls.google++;
        return json(200, [[["google:" + new URL(url).searchParams.get("q")]], null, "en"]);
      }
      const body = JSON.parse(init.body);
      calls.gemini.push({ body, input: JSON.parse(body.messages[1].content), auth: init.headers.Authorization });
      return gemini(body, calls.gemini.length);
    }
  });
  vm.runInContext(read("../src/background/ai-translate.js"), context);
  vm.runInContext(read("../src/background/service-worker.js"), context);
  const send = (msg, sender = {}) => new Promise((resolve) => receive(msg, { id: "test", ...sender }, resolve));
  return { send, calls, kv, db };
}

const batch = {
  type: "translateBatch", from: "en", to: "tr", title: "Pilot",
  before: ["Where were you?"], lines: ["If you had told me the truth,", "I would have helped you."], after: ["Too late."]
};
const good = () => answer([{ n: 2, t: "sana yardım ederdim." }, { n: 1, t: "Bana gerçeği söyleseydin" }]);

test("Satırlar bağlamla tek istekte gider, numaraya göre eşlenir ve önbelleğe girer", async () => {
  const { send, calls } = worker({ gemini: good });
  const res = await send(batch);
  assert.deepEqual([...res.items.map((i) => i.translation)], ["Bana gerçeği söyleseydin", "sana yardım ederdim."]);
  assert.equal(res.items[0].engine, "ai");
  assert.equal(res.notice, "");
  assert.deepEqual(calls.gemini[0].input.before, batch.before);
  assert.deepEqual(calls.gemini[0].input.after, batch.after);
  assert.equal(calls.gemini[0].auth, `Bearer ${KEY}`);
  await send(batch);
  assert.equal(calls.gemini.length, 1);
  assert.equal(calls.google, 0);
});

test("AI'nin atladığı satır Google ile tamamlanır", async () => {
  const { send } = worker({ gemini: () => answer([{ n: 1, t: "Bana gerçeği söyleseydin" }]) });
  const res = await send(batch);
  assert.deepEqual([...res.items.map((i) => i.engine)], ["ai", "google"]);
});

test("Anahtar yoksa Gemini'ye gidilmez, Google kullanılır", async () => {
  const { send, calls } = worker({ gemini: good, key: "" });
  const res = await send(batch);
  assert.equal(res.notice, "ai-no-key");
  assert.equal(res.items[0].translation, "google:If you had told me the truth,");
  assert.equal(calls.gemini.length, 0);
});

test("Sınır dolunca Google'a dönülür ve hemen yeniden denenmez", async () => {
  const { send, calls } = worker({ gemini: () => json(429, {}) });
  assert.equal((await send(batch)).notice, "ai-quota");
  assert.equal((await send(batch)).notice, "ai-quota");
  assert.equal(calls.gemini.length, 1);
});

test("Model reasoning_effort'u reddederse onsuz yeniden denenir", async () => {
  const { send, calls } = worker({ gemini: (body) => (body.reasoning_effort ? json(400, { error: "bad field" }) : good()) });
  const res = await send(batch);
  assert.equal(res.items[1].engine, "ai");
  assert.equal(calls.gemini.length, 2);
});

test("Anahtar yalnızca eklenti sayfasından, denendikten sonra kaydedilir ve depoya sızmaz", async () => {
  const page = { url: "chrome-extension://test/src/settings/settings.html" };
  let ok = false;
  const { send, kv, db } = worker({ key: "", gemini: () => (ok ? good() : json(400, { error: "API key not valid" })) });
  assert.equal((await send({ type: "aiKeySet", key: KEY }, { url: "https://example.com/" })).ok, false);
  assert.equal((await send({ type: "aiKeySet", key: KEY }, page)).code, "ai-bad-key");
  assert.equal(kv.size, 0);
  ok = true;
  assert.equal((await send({ type: "aiKeySet", key: KEY }, page)).ok, true);
  assert.deepEqual({ ...(await send({ type: "aiKeyStatus" }, page)) }, { ok: true, hasKey: true });
  assert.equal(JSON.stringify(db).includes(KEY), false);
  await send({ type: "aiKeyClear" }, page);
  assert.equal(kv.size, 0);
});

test("Öbek cümle sonuna kadar uzar, harfsiz satırı atlar ve hazır satırda durur", () => {
  const Pure = require("../src/content/content.js");
  const cues = ["Before.", "I was", "♪", "going to", "tell you.", "Next."].map((text, i) => ({ start: i, end: i + 1, text }));
  const block = Pure.aiBlock(cues, 1, 2, () => false);
  assert.deepEqual(block.lines, ["I was", "going to", "tell you."]);
  assert.deepEqual(block.indexes, [1, 3, 4]);
  assert.deepEqual(block.before, ["Before."]);
  assert.deepEqual(block.after, ["Next."]);
  assert.deepEqual(Pure.aiBlock(cues, 1, 2, (k) => k === 3).lines, ["I was"]);
});
