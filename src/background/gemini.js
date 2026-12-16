// Gemini çevirisi: kullanıcının kendi anahtarıyla. İstem ve yanıt biçimi yerel AI ile ortaktır
// (ai-translate.js önce yüklenmeli). Anahtar, içerik betiklerinin okuyabildiği chrome.storage.local'da
// değil yalnızca eklentinin erişebildiği IndexedDB'de durur ve hiçbir yanıtla geri verilmez.
(() => {
  "use strict";

  const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
  const MODELS = ["gemini-3.5-flash-lite", "gemini-3.6-flash"];
  const MODEL_KEY = "geminiModel";
  const TIMEOUT_MS = 12000;
  const RETRY_MS = 700;
  const QUOTA_BACKOFF_MS = 60000;
  const ERROR_BACKOFF_MS = 15000;
  const KEY_RE = /^[A-Za-z0-9._-]{20,300}$/;

  const MESSAGES = {
    "gemini-no-key": "Gemini anahtarı girilmemiş",
    "gemini-bad-key": "Gemini anahtarı geçersiz ya da yetkisiz",
    "gemini-quota": "Gemini kullanım sınırı doldu",
    "gemini-failed": "Gemini'ye ulaşılamadı ya da yanıtı kullanılamadı"
  };

  function coded(code) {
    const err = new Error(MESSAGES[code]);
    err.expected = true;
    err.code = code;
    return err;
  }

  function vault(mode, run) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open("ak-ai", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("kv");
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        // 1.3–1.8 bu veritabanını siliyordu: yarım kalmış, deposuz bir kopya varsa baştan kurulur.
        if (!db.objectStoreNames.contains("kv")) {
          db.close();
          const reset = indexedDB.deleteDatabase("ak-ai");
          reset.onsuccess = () => vault(mode, run).then(resolve, reject);
          reset.onerror = () => reject(reset.error);
          return;
        }
        const tx = db.transaction("kv", mode);
        const req = run(tx.objectStore("kv"));
        tx.oncomplete = () => { db.close(); resolve(req.result); };
        tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
      };
    });
  }

  const idbStore = {
    get: () => vault("readonly", (s) => s.get("key")),
    set: (key) => vault("readwrite", (s) => s.put(key, "key")),
    clear: () => vault("readwrite", (s) => s.delete("key"))
  };

  function create({ store = idbStore, retryMs = RETRY_MS } = {}) {
    let keyPromise = null;
    let blocked = null; // { code, until }
    let plainMode = false; // model reasoning_effort'u kabul etmiyorsa bir daha gönderilmez

    function getKey() {
      keyPromise ??= Promise.resolve().then(() => store.get()).then(
        (k) => (typeof k === "string" ? k : ""),
        () => { keyPromise = null; return ""; }
      );
      return keyPromise;
    }

    async function currentModel() {
      const saved = (await chrome.storage.local.get(MODEL_KEY))[MODEL_KEY];
      return MODELS.includes(saved) ? saved : MODELS[0];
    }

    async function request(key, body) {
      const signal = AbortSignal.timeout(TIMEOUT_MS);
      for (let attempt = 0; ; attempt++) {
        const plain = plainMode;
        let res;
        try {
          res = await fetch(ENDPOINT, {
            method: "POST",
            credentials: "omit",
            cache: "no-store",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
            // Düşünme en azda: altyazı gecikmesin.
            body: JSON.stringify(plain ? body : { ...body, reasoning_effort: "minimal" }),
            signal
          });
          if (res.ok) return await res.json();
        } catch {
          throw coded("gemini-failed");
        }
        const detail = await res.text().catch(() => "");
        if (res.status === 401 || res.status === 403 || /api[ _]key/i.test(detail)) throw coded("gemini-bad-key");
        if (res.status === 429) throw coded("gemini-quota");
        if (res.status === 400 && !plain) {
          plainMode = true;
          continue;
        }
        if (res.status < 500 || attempt >= 1) throw coded("gemini-failed");
        await new Promise((resolve) => setTimeout(resolve, retryMs));
      }
    }

    async function ask(key, messages, schema) {
      const data = await request(key, {
        model: await currentModel(),
        messages,
        response_format: { type: "json_schema", json_schema: { name: "answer", schema } }
      });
      try {
        return JSON.parse(data.choices[0].message.content);
      } catch {
        throw coded("gemini-failed");
      }
    }

    async function run(key, { lines, before, after, title, from, to }) {
      const { systemPrompt, SCHEMA } = globalThis.AKAiTranslate;
      const input = { title, before, lines: lines.map((t, i) => ({ n: i + 1, t })), after };
      const answer = await ask(key, [
        { role: "system", content: systemPrompt(from, to) },
        { role: "user", content: JSON.stringify(input) }
      ], SCHEMA);
      // Satırlar sıraya değil numaraya göre eşlenir; eksik kalan satır "" döner ve çağıran tamamlar.
      const out = lines.map(() => "");
      for (const item of Array.isArray(answer?.lines) ? answer.lines : []) {
        if (Number.isInteger(item?.n) && item.n >= 1 && item.n <= out.length && typeof item.t === "string") {
          out[item.n - 1] = item.t.replace(/\s+/g, " ").trim().slice(0, 2000);
        }
      }
      if (!out.some(Boolean)) throw coded("gemini-failed");
      return { translations: out, lang: typeof answer.lang === "string" ? answer.lang : "" };
    }

    async function guarded(work) {
      const key = await getKey();
      if (!key) throw coded("gemini-no-key");
      if (blocked && blocked.until > Date.now()) throw coded(blocked.code);
      try {
        return await work(key);
      } catch (err) {
        const code = err?.code ?? "gemini-failed";
        // Geçersiz anahtar, yenisi girilene kadar düzelmez.
        const wait = code === "gemini-bad-key" ? Infinity : code === "gemini-quota" ? QUOTA_BACKOFF_MS : ERROR_BACKOFF_MS;
        if (key === await getKey()) blocked = { code, until: Date.now() + wait };
        throw err;
      }
    }

    const translate = (args) => guarded((key) => run(key, args));

    const align = (args) => guarded(async (key) => {
      const { messages, schema } = globalThis.AKAiTranslate.alignRequest(args);
      return [String((await ask(key, messages, schema))?.answer ?? "")];
    });

    const sample = async (key) => (await run(key, {
      lines: ["I told you,", "you can count on me."], before: [], after: [], title: "", from: "en", to: "tr"
    })).translations.filter(Boolean).join(" ");

    async function status() {
      return { hasKey: Boolean(await getKey()), model: await currentModel(), models: [...MODELS] };
    }

    // Anahtar kaydedilmeden önce gerçek bir çeviriyle denenir.
    async function setKey(raw) {
      const key = typeof raw === "string" ? raw.trim() : "";
      if (!KEY_RE.test(key)) throw coded("gemini-bad-key");
      const text = await sample(key);
      await store.set(key);
      keyPromise = Promise.resolve(key);
      blocked = null;
      return { hasKey: true, sample: text };
    }

    async function clearKey() {
      await store.clear();
      keyPromise = Promise.resolve("");
      blocked = null;
      return { hasKey: false };
    }

    async function setModel(name) {
      if (!MODELS.includes(name)) throw coded("gemini-failed");
      await chrome.storage.local.set({ [MODEL_KEY]: name });
      blocked = null;
      return { model: name };
    }

    return { translate, align, status, setKey, clearKey, setModel };
  }

  globalThis.AKGemini = { create };
})();
