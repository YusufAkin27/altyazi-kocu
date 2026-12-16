"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");

const read = (path) => readFileSync(require.resolve(path), "utf8");
const json = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const reply = (value) => json(200, { choices: [{ message: { content: JSON.stringify(value) } }] });
const KEY = "AIza-test-key-000000000000";
const good = () => reply({ lang: "en", lines: [{ n: 2, t: "bana güvenebilirsin." }, { n: 1, t: "Sana söyledim," }] });

function engine(respond) {
  let saved = "";
  const calls = [];
  const context = vm.createContext({
    chrome: { storage: { local: { async get() { return {}; }, async set() {} } } },
    console, Intl, AbortSignal, AbortController, setTimeout, clearTimeout,
    async fetch(url, init) {
      calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
      return respond(calls.length);
    }
  });
  vm.runInContext(read("../src/background/ai-translate.js"), context);
  vm.runInContext(read("../src/background/gemini.js"), context);
  const store = { get: async () => saved, set: async (k) => { saved = k; }, clear: async () => { saved = ""; } };
  return { gemini: context.AKGemini.create({ store, retryMs: 1 }), calls, key: () => saved };
}

const args = { lines: ["I told you,", "you can count on me."], before: [], after: [], title: "", from: "en", to: "tr" };

test("Anahtar denenip kaydedilir, yalnızca başlıkta gider ve geri verilmez", async () => {
  const { gemini, calls, key } = engine(good);
  await assert.rejects(gemini.translate(args), { code: "gemini-no-key" });
  const res = await gemini.setKey(` ${KEY} `);
  assert.equal(res.sample, "Sana söyledim, bana güvenebilirsin.");
  assert.equal(key(), KEY);
  assert.equal(calls[0].headers.Authorization, `Bearer ${KEY}`);
  assert.ok(!calls[0].url.includes(KEY));
  assert.equal(calls[0].body.model, "gemini-3.5-flash-lite");
  assert.ok(!JSON.stringify(await gemini.status()).includes(KEY));
  assert.deepEqual([...(await gemini.translate(args)).translations], ["Sana söyledim,", "bana güvenebilirsin."]);
  await gemini.clearKey();
  assert.equal(key(), "");
});

test("Geçersiz anahtar kaydedilmez", async () => {
  const { gemini, key } = engine(() => json(400, { error: { message: "API key not valid." } }));
  await assert.rejects(gemini.setKey(KEY), { code: "gemini-bad-key" });
  assert.equal(key(), "");
});

test("Kullanım sınırı dolunca bir süre yeni istek gönderilmez", async () => {
  const { gemini, calls } = engine((n) => (n === 1 ? good() : json(429, {})));
  await gemini.setKey(KEY);
  await assert.rejects(gemini.translate(args), { code: "gemini-quota" });
  await assert.rejects(gemini.translate(args), { code: "gemini-quota" });
  assert.equal(calls.length, 2);
});
