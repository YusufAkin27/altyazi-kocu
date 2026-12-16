"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");

const read = (path) => readFileSync(require.resolve(path), "utf8");
const json = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const answer = (lines, lang = "en") => json(200, { message: { content: JSON.stringify({ lang, lines }) } });

function worker({ chat, models = ["gemma3:4b"], tags, fast = false }) {
  const db = { settings: { translationEngine: "ai" } };
  const calls = { chat: [], google: 0 };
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
    console, URL, clearTimeout, AbortSignal, AbortController,
    // fast: bekleme süreleri testte 100 kat kısalır
    setTimeout: (fn, ms) => setTimeout(fn, fast ? ms / 100 : ms).unref(),
    async fetch(url, init) {
      if (url.startsWith("https://translate.googleapis.com/")) {
        calls.google++;
        return json(200, [[["google:" + new URL(url).searchParams.get("q")]], null, "en"]);
      }
      assert.ok(url.startsWith("http://127.0.0.1:11434/"));
      if (url.endsWith("/api/tags")) return tags ? tags() : json(200, { models: models.map((name) => ({ name, size: 1 })) });
      const body = JSON.parse(init.body);
      if (url.endsWith("/api/delete")) {
        assert.equal(init.method, "DELETE");
        models = models.filter((name) => name !== body.model);
        return json(200, {});
      }
      let input = null; // eşleme istemi düz metindir
      try { input = JSON.parse(body.messages[1].content); } catch { /* yoksay */ }
      calls.chat.push({ body, input });
      return chat(body, calls.chat.length);
    }
  });
  vm.runInContext(read("../src/background/ai-translate.js"), context);
  vm.runInContext(read("../src/background/service-worker.js"), context);
  const send = (msg, sender = {}) => new Promise((resolve) => receive(msg, { id: "test", ...sender }, resolve));
  return { send, calls, db };
}

const page = { url: "chrome-extension://test/src/settings/settings.html" };
const batch = {
  type: "translateBatch", from: "en", to: "tr", title: "Pilot",
  before: ["Where were you?"], lines: ["If you had told me the truth,", "I would have helped you."], after: ["Too late."]
};
const good = () => answer([{ n: 2, t: "sana yardım ederdim." }, { n: 1, t: "Bana gerçeği söyleseydin" }]);

test("Satırlar bağlamla tek istekte yerel modele gider, numaraya göre eşlenir ve önbelleğe girer", async () => {
  const { send, calls } = worker({ chat: good });
  const res = await send(batch);
  assert.deepEqual([...res.items.map((i) => i.translation)], ["Bana gerçeği söyleseydin", "sana yardım ederdim."]);
  assert.equal(res.items[0].engine, "ai");
  assert.equal(res.notice, "");
  assert.equal(calls.chat[0].body.model, "gemma3:4b");
  assert.deepEqual(calls.chat[0].input.before, batch.before);
  assert.deepEqual(calls.chat[0].input.after, batch.after);
  await send(batch);
  assert.equal(calls.chat.length, 1);
  assert.equal(calls.google, 0);
});

test("AI'nin atladığı satır Google ile tamamlanır", async () => {
  const { send } = worker({ chat: () => answer([{ n: 1, t: "Bana gerçeği söyleseydin" }]) });
  const res = await send(batch);
  assert.deepEqual([...res.items.map((i) => i.engine)], ["ai", "google"]);
});

test("Ollama kapalıysa, izin ya da model yoksa nedeni bildirilir ve Google kullanılır", async () => {
  const cases = [
    ["ai-offline", { tags: () => { throw new TypeError("Failed to fetch"); } }],
    ["ai-origin", { tags: () => json(403, {}) }],
    ["ai-no-model", { models: [] }]
  ];
  for (const [code, options] of cases) {
    const { send, calls } = worker({ chat: good, ...options });
    const res = await send(batch);
    assert.equal(res.notice, code);
    assert.equal(res.items[0].translation, "google:If you had told me the truth,");
    assert.equal(calls.chat.length, 0);
    assert.equal((await send({ type: "localAiStatus" }, page)).state, code);
  }
});

test("Yavaş model ekranı bekletmez; geç biten çeviri sonraki istekte hazırdır", async () => {
  const { send, calls } = worker({ fast: true, chat: () => new Promise((r) => setTimeout(() => r(good()), 120)) });
  const first = await send({ ...batch, urgent: true });
  assert.equal(first.notice, "ai-slow");
  assert.equal(first.items[0].engine, "google");
  await new Promise((r) => setTimeout(r, 200));
  assert.equal((await send(batch)).items[0].engine, "ai");
  assert.equal(calls.chat.length, 1);
});

test("Eski ekran kartı sürücüsü ayrı bildirilir", async () => {
  const { send } = worker({ chat: () => json(500, { error: "CUDA error: device kernel image is invalid" }) });
  assert.equal((await send({ type: "localAiTest" }, page)).code, "ai-driver");
  assert.equal((await send(batch)).notice, "ai-driver");
});

test("Deneme, modelin altyazıya yetişip yetişmediğini söyler", async () => {
  assert.equal((await worker({ chat: good }).send({ type: "localAiTest" }, page)).fast, true);
});

test("Model yalnızca eklenti sayfasından ve kurulu olanlardan seçilir", async () => {
  const { send, calls } = worker({ chat: good, models: ["nomic-embed-text", "gpt-oss:120b-cloud", "gemma3:4b", "qwen3.5:4b"] });
  assert.deepEqual([...(await send({ type: "localAiStatus" }, page)).models.map((m) => m.name)], ["gemma3:4b", "qwen3.5:4b"]);
  assert.equal((await send({ type: "localAiModel", model: "qwen3.5:4b" }, { url: "https://example.com/" })).ok, false);
  assert.equal((await send({ type: "localAiModel", model: "yok" }, page)).code, "ai-no-model");
  assert.equal((await send({ type: "localAiModel", model: "qwen3.5:4b" }, page)).ok, true);
  await send(batch);
  assert.equal(calls.chat[0].body.model, "qwen3.5:4b");
  assert.equal((await send({ type: "localAiRemove", model: "qwen3.5:4b" }, { url: "https://example.com/" })).ok, false);
  assert.equal((await send({ type: "localAiRemove", model: "qwen3.5:4b" }, page)).ok, true);
  assert.equal((await send({ type: "localAiStatus" }, page)).model, "gemma3:4b");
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

const align = {
  type: "aiAlign", from: "en", to: "tr", source: "Civil servants are taken care of",
  translation: "Memurlara bakılır", word: "Memurlara", index: 0
};
const reply = (answer) => () => json(200, { message: { content: JSON.stringify({ answer }) } });

test("Çevirideki sözcüğün kaynaktaki karşılığı modelden istenir ve önbelleğe girer", async () => {
  const { send, calls } = worker({ chat: reply("Civil servants") });
  assert.deepEqual([...(await send(align)).parts], ["Civil servants"]);
  assert.match(calls.chat[0].body.messages.at(-1).content, /\[\[Memurlara\]\] bakılır/);
  await send(align);
  assert.equal(calls.chat.length, 1);
});

test("Kaynak satırda geçmeyen parça vurgulanmaz", async () => {
  const { send } = worker({ chat: reply("officials") });
  const res = await send(align);
  assert.equal(res.ok, false);
  assert.equal(res.code, "ai-nomatch");
});

test("AI kurulu değilse nedenini söyler; sıra numarası tutmayan istek reddedilir", async () => {
  const { send } = worker({ chat: reply(""), models: [] });
  assert.equal((await send(align)).code, "ai-unavailable");
  assert.equal((await send({ ...align, index: 3 })).ok, false);
});

test("Art arda geçmeyen ifade sözcük sözcük vurgulanır", async () => {
  const { send } = worker({ chat: reply("can turn down") });
  const res = await send({ ...align, source: "Can you turn the volume down?", translation: "Sesi kısabilir misin?", word: "kısabilir", index: 5 });
  assert.deepEqual([...res.parts], ["can", "turn", "down"]);
});

test("Çeviri modeline düz istem gider, bölünmüş cümle tek parça çevrilir", async () => {
  const chat = async (body) => ({
    status: 200,
    ok: true,
    json: async () => ({ message: { content: body.messages[0].content.endsWith("you go.") ? "Gitmeden önce beni ara." : "Tamam." } })
  });
  const { send, calls } = worker({ chat, models: ["translategemma:4b"] });
  const res = await send({ type: "localAiTest" }, page);
  assert.equal(res.ok, true);
  assert.equal(calls.chat.at(-1).body.messages.length, 1);
  assert.equal(calls.chat.at(-1).body.format, undefined);
  assert.match(calls.chat.at(-1).body.messages[0].content, /truth, I would have helped you\.$/);
});

test("Çeviri modelinin yanıtı satırlara bölünür; bağlam satırı ekrana yazılmaz", async () => {
  const chat = async (body) => json(200, {
    message: { content: body.messages[0].content.endsWith("I would have helped you.") ? "Bana gerçeği söyleseydin sana yardım ederdim." : "Başka." }
  });
  const { send, calls } = worker({ chat, models: ["translategemma:4b"] });
  const res = await send(batch);
  assert.deepEqual([...res.items.map((i) => i.translation)], ["Bana gerçeği söyleseydin", "sana yardım ederdim."]);
  assert.equal(calls.chat.length, 1); // "Where were you?" ve "Too late." istenmez
});

test("AI çevirisi diske yazılır: tarayıcı yeniden açılınca model yeniden çağrılmaz", async () => {
  const first = worker({ chat: good });
  await first.send(batch);
  await new Promise((resolve) => setTimeout(resolve, 2300));
  const stored = first.db.aiLines;
  assert.equal(Object.keys(stored).length, 2);
  const second = worker({ chat: good });
  second.db.aiLines = stored;
  const res = await second.send(batch);
  assert.deepEqual([...res.items.map((i) => i.translation)], ["Bana gerçeği söyleseydin", "sana yardım ederdim."]);
  assert.equal(second.calls.chat.length, 0);
});

test("Süren çevirideki satırlar ikinci kez istenmez, yalnızca eksik satır gönderilir", async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const chat = async (body) => {
    await gate;
    return answer(JSON.parse(body.messages[1].content).lines.map(({ n, t }) => ({ n, t: "tr:" + t })));
  };
  const { send, calls } = worker({ chat });
  const one = send(batch);
  const two = send({ ...batch, lines: [...batch.lines, "Too late."], after: [] });
  await new Promise((resolve) => setTimeout(resolve, 50));
  release();
  const [a, b] = await Promise.all([one, two]);
  assert.equal(a.items.length, 2);
  assert.equal(b.items[2].translation, "tr:Too late.");
  assert.deepEqual(calls.chat.map((c) => c.input.lines.map((l) => l.t)), [batch.lines, ["Too late."]]);
});
