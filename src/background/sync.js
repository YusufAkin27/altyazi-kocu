// Hesap ve bulut eşitleme (sözleşme 0.22). Service worker'a importScripts ile yüklenir; önce
// ../shared/cloud-config.js gelmelidir. Supabase SDK'sı yok: Auth (GoTrue) ve veritabanı (PostgREST)
// düz fetch ile çağrılır.
//
//   Auth       {URL}/auth/v1/signup | token?grant_type=password|refresh_token | logout | recover |
//              verify | resend | user              başlık: apikey (+ oturum varsa Authorization: Bearer)
//   Veritabanı {URL}/rest/v1/words | user_state | rpc/delete_my_account
//                                                  başlık: apikey + Authorization: Bearer <access_token>
//
// Oturum belirteçleri { access_token, refresh_token, expires_at, user: { id, email } } chrome.storage'da
// DEĞİL, eklenti kökenine ait IndexedDB'de durur (veritabanı "ak-cloud", depo "kv", anahtar "session").
// İçerik betikleri sayfanın kökeninde çalıştığı için bu veritabanına erişemez; chrome.storage.local'a
// ise erişebilirler. (Sözleşmedeki "cloudSession depo anahtarı"ndan bilinçli sapma.) Eski sürümün
// chrome.storage.local'daki cloudSession kaydı ilk açılışta IndexedDB'ye taşınır ve oradan silinir.
// Belirteçler mesaj yanıtlarında da dönmez.
//
// chrome.storage.local anahtarları (hepsini yalnızca bu dosya yazar; hiçbiri belirteç içermez):
//   cloudState    Sayfaların okuduğu özet: { configured, signedIn, email, lastSyncAt, pending,
//                 status: "idle"|"syncing"|"offline"|"error", message, requireAccount, gate, merge }
//   cloudSync     Eşitleme defteri: { userId, cursor, dirty: { id: damga }, stateDirty, settingsAt, ... }
//   tombstones    { id: silinmeZamanı } — silinen kelimeler; 30 gün sonra budanır.
//
// Yapılandırma boşsa create() yine bir nesne döndürür ama hiçbir ağ isteği yapmaz, alarm kurmaz,
// kapı uygulamaz; yalnızca kelime yazımlarına updatedAt damgası vurur.
(() => {
  "use strict";

  const LOG = "[Altyazı Koçu]";
  const KEY_SESSION = "cloudSession"; // yalnızca eski kurulumdan geçiş için okunur ve silinir
  const VAULT_READ_MSG = "Oturum bilgisi bu tarayıcıda okunamadı. Tarayıcıyı yeniden başlatıp tekrar dene; düzelmezse yeniden giriş yap.";
  const VAULT_WRITE_MSG = "Oturum bu tarayıcıda saklanamadı; giriş tamamlanmadı. Tarayıcıyı yeniden başlatıp tekrar dene.";

  // Oturum kasası: eklenti kökenindeki IndexedDB'de tek kayıt. Worker her uyandığında ilk kullanımda
  // (tembel) açılır; bağlantı kapanırsa sonraki çağrı yeniden açar. Hatalar çağırana fırlatılır.
  const vault = (() => {
    const DB = "ak-cloud";
    const STORE = "kv";
    const KEY = "session";
    let opening = null;
    const open = () => (opening ??= new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") throw new Error("indexedDB yok");
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onclose = db.onversionchange = () => {
          try { db.close(); } catch { /* zaten kapalı */ }
          opening = null;
        };
        resolve(db);
      };
      req.onerror = () => reject(req.error || new Error("IndexedDB açılamadı"));
      req.onblocked = () => reject(new Error("IndexedDB engellendi"));
    }).catch((err) => {
      opening = null;
      throw err;
    }));
    const run = async (mode, op) => {
      const db = await open();
      try {
        return await new Promise((resolve, reject) => {
          const tx = db.transaction(STORE, mode);
          const req = op(tx.objectStore(STORE));
          tx.oncomplete = () => resolve(req.result);
          tx.onerror = tx.onabort = () => reject(tx.error || req.error || new Error("IndexedDB işlemi yarıda kaldı"));
        });
      } catch (err) {
        if (err?.name === "InvalidStateError") opening = null; // bağlantı kapanmış; sonraki çağrı yeniden açar
        throw err;
      }
    };
    return {
      get: () => run("readonly", (store) => store.get(KEY)),
      set: (value) => run("readwrite", (store) => store.put(value, KEY)),
      del: () => run("readwrite", (store) => store.delete(KEY))
    };
  })();
  const KEY_STATE = "cloudState";
  const KEY_META = "cloudSync";
  const KEY_TOMBSTONES = "tombstones";

  const ALARM_PERIODIC = "akCloudSync";
  const ALARM_RETRY = "akCloudRetry";
  const SYNC_PERIOD_MIN = 15;
  const PUSH_DEBOUNCE_MS = 3000;
  const PUSH_MAX_WAIT_MS = 15000;
  const RETRY_BASE_MS = 5000;
  const RETRY_MAX_MS = 15 * 60 * 1000;
  const REQUEST_TIMEOUT_MS = 15000;
  const REFRESH_MARGIN_MS = 90 * 1000;
  const DAY_MS = 24 * 60 * 60 * 1000;
  const TOMBSTONE_TTL_MS = 30 * DAY_MS;
  const PULL_PAGE = 500;
  const PULL_MAX_PAGES = 400;
  const PULL_OVERLAP_MS = 5000;
  const PUSH_CHUNK = 200;
  const STATS_MAX_DAYS = 90;
  const ID_MAX = 100;

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const KEY_RE = /^[A-Za-z0-9._-]{20,4000}$/;
  const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
  const SETTING_KEY_RE = /^[A-Za-z][A-Za-z0-9]{0,39}$/;
  const CODE_RE = /^[0-9]{6,10}$/;

  // Cihaza özgü ayarlar eşitlenmez.
  const DEVICE_ONLY = new Set(["enabled", "aiEnabled", "translationEngine", "disabledSites", "subPos", "uiTheme", "settingsVersion"]);
  // Puan/tekrar alanları kaydın geri kalanından ayrı birleştirilir (lastReviewed'i yeni olan taraf).
  const REVIEW_KEYS = ["score", "scoreDay", "scoreDayGain", "box", "due", "correct", "wrong", "lastReviewed", "masteredAt"];
  const GATED = ["saveWord", "updateWord", "reviewWord", "importWords", "removeWord", "clearWords"];

  const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const int = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  };
  const text = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");

  function canon(value) {
    if (Array.isArray(value)) return `[${value.map(canon).join(",")}]`;
    if (isObj(value)) {
      return `{${Object.keys(value).sort().filter((k) => value[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canon(value[k])}`).join(",")}}`;
    }
    return JSON.stringify(value ?? null);
  }

  // Kaydın son değiştiği an. updatedAt'i olmayan eski kayıtlarda en yakın bilinen zaman.
  const stampOf = (w) => int(w?.updatedAt) || int(w?.lastReviewed) || int(w?.createdAt);
  const sameEntry = (a, b) => canon({ ...a, updatedAt: 0 }) === canon({ ...b, updatedAt: 0 });

  /* ---------------------------------------------------------------- yapılandırma */

  function jwtRole(key) {
    const parts = key.split(".");
    if (parts.length !== 3) return "";
    try {
      const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
      return text(JSON.parse(atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, "="))).role, 40);
    } catch {
      return "";
    }
  }

  function readConfig(raw) {
    const out = { configured: false, url: "", key: "", requireAccount: true, problem: "" };
    if (!isObj(raw)) return out;
    out.requireAccount = raw.requireAccount !== false;
    const urlText = typeof raw.SUPABASE_URL === "string" ? raw.SUPABASE_URL.trim() : "";
    const key = typeof raw.SUPABASE_ANON_KEY === "string" ? raw.SUPABASE_ANON_KEY.trim() : "";
    if (!urlText && !key) return out;
    if (!urlText || !key) {
      out.problem = "cloud-config.js eksik: SUPABASE_URL ve SUPABASE_ANON_KEY birlikte doldurulmalı.";
      return out;
    }
    let url;
    try {
      url = new URL(urlText);
    } catch {
      out.problem = "SUPABASE_URL geçerli bir adres değil.";
      return out;
    }
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname.replace(/\/+$/, "") !== "") {
      out.problem = "SUPABASE_URL yalnızca https://proje.supabase.co biçiminde olabilir (yol, sorgu ya da http olmaz).";
      return out;
    }
    if (!KEY_RE.test(key)) {
      out.problem = "SUPABASE_ANON_KEY beklenen biçimde değil.";
      return out;
    }
    if (key.startsWith("sb_secret_") || jwtRole(key) === "service_role") {
      out.problem = "SUPABASE_ANON_KEY alanına gizli (service_role / sb_secret) anahtar yazılmış. Bu anahtar eklentiye konamaz; herkese açık (anon / publishable) anahtarı kullan ve gizli anahtarı Supabase panosundan yenile.";
      return out;
    }
    out.url = url.origin;
    out.key = key;
    out.configured = true;
    return out;
  }

  /* ---------------------------------------------------------------- hata metinleri */

  const AUTH_ERRORS = {
    invalid_credentials: ["E-posta ya da şifre hatalı.", "invalid-credentials"],
    email_not_confirmed: ["E-posta adresin henüz doğrulanmadı. Gelen kutundaki doğrulama e-postasını kullan.", "email-not-confirmed"],
    user_already_exists: ["Bu e-posta zaten kayıtlı. Giriş yapmayı dene.", "email-exists"],
    email_exists: ["Bu e-posta zaten kayıtlı. Giriş yapmayı dene.", "email-exists"],
    weak_password: ["Şifre çok zayıf. Daha uzun, harf ve rakam içeren bir şifre seç.", "weak-password"],
    same_password: ["Yeni şifre eskisiyle aynı olamaz.", "weak-password"],
    over_email_send_rate_limit: ["Kısa sürede çok fazla e-posta istendi. Bir süre bekleyip yeniden dene.", "rate-limit"],
    over_request_rate_limit: ["Çok fazla deneme yapıldı. Birkaç dakika sonra yeniden dene.", "rate-limit"],
    signup_disabled: ["Bu sunucuda yeni hesap açma kapalı.", "signup-disabled"],
    email_provider_disabled: ["Bu sunucuda e-posta ile kayıt kapalı.", "signup-disabled"],
    email_address_invalid: ["Bu e-posta adresi kabul edilmiyor. Başka bir adres dene.", "invalid-email"],
    email_address_not_authorized: ["Sunucu bu adrese e-posta gönderemiyor (Supabase'in varsayılan e-posta hizmeti yalnızca proje üyelerine gönderir).", "email-not-sent"],
    validation_failed: ["Girilen bilgiler geçerli değil.", "invalid-input"],
    otp_expired: ["Kod hatalı ya da süresi dolmuş. Yeni bir kod iste.", "invalid-code"],
    otp_disabled: ["Bu sunucuda kodla doğrulama kapalı.", "invalid-code"],
    user_banned: ["Bu hesap askıya alınmış.", "banned"],
    user_not_found: ["Bu hesap artık yok.", "invalid-credentials"]
  };

  // Eski GoTrue sürümleri error_code göndermez; bilinen İngilizce iletiler son çare olarak eşlenir.
  const AUTH_MESSAGE_HINTS = [
    [/invalid login credentials/i, "invalid_credentials"],
    [/email not confirmed/i, "email_not_confirmed"],
    [/already registered|already been registered/i, "user_already_exists"],
    [/password should be|weak password/i, "weak_password"],
    [/token has expired or is invalid|otp.*expired/i, "otp_expired"],
    [/rate limit/i, "over_request_rate_limit"]
  ];

  function create(deps) {
    const cfg = readConfig(globalThis.AK_CLOUD_CONFIG);
    const { fail, mutateWords, sanitizeEntry, isExtensionPage } = deps;
    const DEFAULT_SETTINGS = isObj(deps.DEFAULT_SETTINGS) ? deps.DEFAULT_SETTINGS : {};
    const authBase = `${cfg.url}/auth/v1`;
    const restBase = `${cfg.url}/rest/v1`;

    const freshMeta = () => ({ userId: "", cursor: "", dirty: {}, stateDirty: false, settingsAt: 0, lastSyncAt: 0, merge: null, fails: 0, err: null });

    let session = null;
    let meta = freshMeta();
    let tombstones = {};
    let status = "idle";
    let message = "";
    let loaded = null;
    let lastPublished = "";
    let storeChain = Promise.resolve();
    let vaultBroken = false; // kasa okunamadı: oturum bilinmiyor (silinmiş sayılmaz), sonraki çağrıda yeniden denenir
    let vaultUnsaved = false; // yenilenen oturum kasaya yazılamadı: bellekte geçerli, sonraki fırsatta yeniden yazılır
    // Çıkış / hesap değişimi süren eşitlemeyi geçersiz kılar.
    let epoch = 0;

    const netError = () => Object.assign(new Error("network"), { kind: "network" });
    const sessionError = () => Object.assign(new Error("session"), { kind: "session" });
    const abortError = () => Object.assign(new Error("aborted"), { kind: "aborted" });
    const check = (my) => {
      if (my !== epoch) throw abortError();
    };

    /* -------------------------------------------------------------- depo */

    function write(patch) {
      const run = storeChain.then(() => chrome.storage.local.set(patch));
      storeChain = run.catch((err) => console.warn(LOG, "eşitleme durumu yazılamadı", err?.message));
      return storeChain;
    }

    const saveMeta = () => write({ [KEY_META]: meta, [KEY_TOMBSTONES]: tombstones });

    function snapshot() {
      const pending = Object.keys(meta.dirty).length + (meta.stateDirty ? 1 : 0);
      return {
        configured: true,
        signedIn: Boolean(session),
        email: session?.user.email ?? "",
        lastSyncAt: session ? meta.lastSyncAt : 0,
        pending: session ? pending : 0,
        status,
        message,
        requireAccount: cfg.requireAccount,
        gate: cfg.requireAccount && !session,
        merge: session && meta.merge ? meta.merge : null
      };
    }

    function publish() {
      if (!cfg.configured) return Promise.resolve();
      const state = snapshot();
      const json = JSON.stringify(state);
      if (json === lastPublished) return storeChain;
      lastPublished = json;
      return write({ [KEY_STATE]: state });
    }

    function setStatus(nextStatus, nextMessage = "") {
      status = nextStatus;
      message = nextMessage;
      return publish();
    }

    function cleanSession(raw) {
      if (!isObj(raw) || !isObj(raw.user)) return null;
      const ok = typeof raw.access_token === "string" && raw.access_token && typeof raw.refresh_token === "string" && raw.refresh_token && UUID_RE.test(raw.user.id);
      if (!ok) return null;
      return {
        access_token: raw.access_token,
        refresh_token: raw.refresh_token,
        expires_at: int(raw.expires_at),
        user: { id: raw.user.id.toLowerCase(), email: text(raw.user.email, 254) }
      };
    }

    // Auth yanıtı → saklanacak oturum. Yanıtta expires_at yoksa expires_in'den hesaplanır.
    function toSession(data) {
      if (!isObj(data)) return null;
      const expiresAt = int(data.expires_at) || Math.floor(Date.now() / 1000) + (int(data.expires_in) || 3600);
      return cleanSession({ ...data, expires_at: expiresAt });
    }

    function cleanTombstones(raw) {
      const out = {};
      const cutoff = Date.now() - TOMBSTONE_TTL_MS;
      if (!isObj(raw)) return out;
      for (const [id, at] of Object.entries(raw)) {
        if (id && id.length <= ID_MAX && int(at) > cutoff) out[id] = int(at);
      }
      return out;
    }

    function cleanMeta(raw) {
      const m = freshMeta();
      if (!isObj(raw)) return m;
      m.userId = UUID_RE.test(raw.userId) ? raw.userId.toLowerCase() : "";
      m.cursor = typeof raw.cursor === "string" && Number.isFinite(Date.parse(raw.cursor)) ? raw.cursor.slice(0, 40) : "";
      if (isObj(raw.dirty)) {
        for (const [id, at] of Object.entries(raw.dirty)) if (id && id.length <= ID_MAX) m.dirty[id] = int(at);
      }
      m.stateDirty = raw.stateDirty === true;
      m.settingsAt = int(raw.settingsAt);
      m.lastSyncAt = int(raw.lastSyncAt);
      m.merge = isObj(raw.merge) ? { local: int(raw.merge.local), remote: int(raw.merge.remote) } : null;
      m.fails = int(raw.fails);
      m.err = isObj(raw.err) && ["offline", "error"].includes(raw.err.status) ? { status: raw.err.status, message: text(raw.err.message, 300) } : null;
      return m;
    }

    function load() {
      loaded ??= (async () => {
        if (!cfg.configured) {
          // Yapılandırma kaldırıldıysa eski oturum ve özet depoda kalmasın.
          const old = await chrome.storage.local.get([KEY_STATE, KEY_SESSION]);
          if (KEY_STATE in old || KEY_SESSION in old) {
            await chrome.storage.local.remove([KEY_STATE, KEY_SESSION, KEY_META, KEY_TOMBSTONES]);
            await vault.del().catch(() => {});
            try { await chrome.alarms?.clear?.(ALARM_PERIODIC); await chrome.alarms?.clear?.(ALARM_RETRY); } catch { /* alarm yok */ }
          }
          return;
        }
        const got = await chrome.storage.local.get([KEY_SESSION, KEY_META, KEY_TOMBSTONES, KEY_STATE]);
        meta = cleanMeta(got[KEY_META]);
        tombstones = cleanTombstones(got[KEY_TOMBSTONES]);
        lastPublished = isObj(got[KEY_STATE]) ? JSON.stringify(got[KEY_STATE]) : "";
        await readVault();
        if (KEY_SESSION in got) {
          // Eski kurulumdan geçiş: belirteçler chrome.storage.local'dan kasaya taşınır.
          const legacy = cleanSession(got[KEY_SESSION]);
          let moved = !legacy || !!session;
          if (legacy && !session) {
            session = legacy; // kasa yazılamasa da oturum kaybolmaz; taşıma sonraki uyanışta yeniden denenir
            if (!vaultBroken) moved = await vault.set(legacy).then(() => true, () => false);
            if (moved || vaultBroken) {
              status = "idle";
              message = "";
            }
          }
          if (moved) await chrome.storage.local.remove(KEY_SESSION);
        }
        await settleSession();
      })().catch((err) => {
        loaded = null;
        throw err;
      });
      return vaultBroken && !session ? loaded.then(retryVault) : loaded;
    }

    async function readVault() {
      try {
        session = cleanSession(await vault.get());
        vaultBroken = false;
      } catch (err) {
        vaultBroken = true;
        session = null;
        status = "error";
        message = VAULT_READ_MSG;
        console.warn(LOG, "oturum deposu okunamadı:", err?.name || "hata");
      }
    }

    async function settleSession() {
      // Defter başka bir kullanıcıya aitse oturuma güvenilmez; yeniden giriş istenir.
      if (session && meta.userId !== session.user.id) session = null;
      if (meta.err && session) {
        status = meta.err.status;
        message = meta.err.message;
      }
      await publish();
      if (session) ensureAlarm();
    }

    let vaultRetry = null;
    function retryVault() {
      if (!vaultBroken || session) return undefined;
      vaultRetry ??= (async () => {
        await readVault();
        if (!vaultBroken) {
          status = "idle";
          message = "";
          await settleSession();
        }
      })().finally(() => {
        vaultRetry = null;
      });
      return vaultRetry;
    }

    // Belirteçleri kasaya yazar; yazılamazsa oturum bellekte sürer ve sonraki fırsatta yeniden denenir.
    async function persistSession() {
      if (!session) return;
      try {
        await vault.set(session);
        vaultUnsaved = false;
      } catch (err) {
        vaultUnsaved = true;
        console.warn(LOG, "oturum deposuna yazılamadı:", err?.name || "hata");
      }
    }

    async function clearVault() {
      vaultUnsaved = false;
      try {
        await vault.del();
      } catch (err) {
        console.warn(LOG, "oturum deposu temizlenemedi:", err?.name || "hata");
      }
    }

    /* -------------------------------------------------------------- ağ */

    // Şifre ve belirteçler yalnızca istek gövdesinde/başlığında taşınır; hata nesnelerine ve loglara girmez.
    async function http(method, url, { token, body, prefer } = {}) {
      const headers = { apikey: cfg.key, Accept: "application/json" };
      if (token) headers.Authorization = `Bearer ${token}`;
      if (body !== undefined) headers["Content-Type"] = "application/json";
      if (prefer) headers.Prefer = prefer;
      let res;
      let data = null;
      try {
        res = await fetch(url, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          credentials: "omit",
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });
        const raw = await res.text();
        if (raw) {
          try { data = JSON.parse(raw); } catch { data = null; }
        }
      } catch {
        throw netError();
      }
      return { ok: res.ok, status: res.status, body: data, range: res.headers?.get?.("content-range") ?? "" };
    }

    const transient = (res) => res.status === 429 || res.status >= 500;

    function authFail(res) {
      const body = isObj(res.body) ? res.body : {};
      let code = typeof body.error_code === "string" ? body.error_code : typeof body.code === "string" ? body.code : "";
      const said = text(body.msg ?? body.message ?? body.error_description ?? body.error, 300);
      if (!AUTH_ERRORS[code]) {
        if (isObj(body.weak_password)) code = "weak_password";
        else code = AUTH_MESSAGE_HINTS.find(([re]) => re.test(said))?.[1] ?? code;
      }
      if (AUTH_ERRORS[code]) return fail(AUTH_ERRORS[code][0], AUTH_ERRORS[code][1]);
      if (res.status === 429) return fail(AUTH_ERRORS.over_request_rate_limit[0], "rate-limit");
      if (res.status >= 500) return fail("Sunucu şu anda yanıt veremiyor. Biraz sonra yeniden dene.", "server");
      return fail(`Sunucu isteği kabul etmedi (${res.status}).`, "server");
    }

    const offlineFail = () => fail("Sunucuya ulaşılamadı. İnternet bağlantını denetleyip yeniden dene.", "network");

    // Auth çağrısı: ağ hatası ve sunucu hatası kullanıcıya gösterilecek Türkçe hataya çevrilir.
    async function auth(method, path, opts) {
      let res;
      try {
        res = await http(method, authBase + path, opts);
      } catch {
        throw offlineFail();
      }
      if (!res.ok) throw authFail(res);
      return res;
    }

    let refreshing = null;

    async function dropSession(why) {
      epoch++;
      session = null;
      status = "idle";
      message = why;
      clearTimeout(pushTimer);
      pushTimer = null;
      await storeChain;
      await clearVault();
      await chrome.storage.local.remove(KEY_SESSION);
      clearAlarms();
      await publish();
    }

    function refresh() {
      refreshing ??= (async () => {
        const my = epoch;
        if (!session) throw sessionError();
        const sent = session.refresh_token;
        const res = await http("POST", `${authBase}/token?grant_type=refresh_token`, { body: { refresh_token: sent } });
        check(my);
        if (!res.ok && !transient(res)) {
          // Depodaki oturum bu arada yenilendiyse (ör. worker'ın daha yeni bir örneği giriş yaptı ya da
          // belirteci çevirdi) reddedilen eski belirteç yüzünden geçerli oturumu silme; onu devral.
          const stored = cleanSession(await vault.get().catch(() => null));
          check(my);
          if (stored && stored.refresh_token !== sent) {
            session = stored;
            throw netError();
          }
        }
        if (res.ok) {
          const next = toSession(res.body);
          if (!next || next.user.id !== session.user.id) throw netError();
          session = { ...next, user: { id: next.user.id, email: next.user.email || session.user.email } };
          await persistSession();
          return;
        }
        if (transient(res)) throw netError();
        // Yenileme belirteci geçersiz/iptal: yerel veri durur, kullanıcı yeniden giriş yapar.
        await dropSession("Oturumun süresi doldu. Devam etmek için yeniden giriş yap.");
        throw sessionError();
      })().finally(() => {
        refreshing = null;
      });
      return refreshing;
    }

    async function accessToken() {
      if (!session) throw sessionError();
      if (session.expires_at * 1000 - Date.now() < REFRESH_MARGIN_MS) await refresh();
      else if (vaultUnsaved) await persistSession();
      return session.access_token;
    }

    function restError(res) {
      const body = isObj(res.body) ? res.body : {};
      const code = text(body.code, 20);
      const err = new Error(text(body.message, 200) || `HTTP ${res.status}`);
      err.status = res.status;
      err.code = code;
      if (transient(res)) err.kind = "network";
      else if (res.status === 404 || ["PGRST205", "PGRST202", "42P01", "42883"].includes(code)) err.kind = "schema";
      else if (res.status === 403 || code === "42501") err.kind = "forbidden";
      else err.kind = "rejected";
      return err;
    }

    async function rest(method, path, opts = {}, retried = false) {
      const token = await accessToken();
      const res = await http(method, restBase + path, { ...opts, token });
      // 401: belirteç sunucuya göre süresi dolmuş (saat farkı) → bir kez yenileyip yeniden dene.
      if (res.status === 401 && !retried) {
        await refresh();
        return rest(method, path, opts, true);
      }
      if (!res.ok) throw restError(res);
      return res;
    }

    /* -------------------------------------------------------------- alarm ve zamanlama */

    function ensureAlarm() {
      try {
        Promise.resolve(chrome.alarms?.get?.(ALARM_PERIODIC)).then((alarm) => {
          if (!alarm) chrome.alarms?.create?.(ALARM_PERIODIC, { periodInMinutes: SYNC_PERIOD_MIN });
        }).catch(() => {});
      } catch { /* alarms izni yoksa yalnızca diğer tetikleyiciler çalışır */ }
    }

    function clearAlarms() {
      try {
        Promise.resolve(chrome.alarms?.clear?.(ALARM_PERIODIC)).catch(() => {});
        Promise.resolve(chrome.alarms?.clear?.(ALARM_RETRY)).catch(() => {});
      } catch { /* yok say */ }
    }

    let pushTimer = null;
    let pushFirstAt = 0;
    let retryTimer = null;

    // Değişiklikler ~3 sn biriktirilir; kesintisiz değişiklikte en geç 15 sn'de bir gönderilir.
    function schedulePush() {
      if (!session || meta.merge) return;
      const now = Date.now();
      if (!pushTimer) pushFirstAt = now;
      clearTimeout(pushTimer);
      const delay = Math.max(0, Math.min(PUSH_DEBOUNCE_MS, pushFirstAt + PUSH_MAX_WAIT_MS - now));
      pushTimer = setTimeout(() => {
        pushTimer = null;
        syncNow().catch(() => {});
      }, delay);
    }

    function scheduleRetry() {
      const delay = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.min(Math.max(meta.fails, 1) - 1, 12));
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => {
        retryTimer = null;
        syncNow().catch(() => {});
      }, delay);
      // Worker uyursa zamanlayıcı kaybolur; alarm kalıcı yedektir (Chrome en az ~30 sn'ye yuvarlar).
      try {
        chrome.alarms?.create?.(ALARM_RETRY, { when: Date.now() + Math.max(delay, 30000) });
      } catch { /* yok say */ }
    }

    /* -------------------------------------------------------------- yerel yazımlar (worker kancası) */

    // mutateWords her yerel yazımdan hemen önce çağırır. Değişen kayıtlara updatedAt vurur; oturum bir
    // hesaba bağlıysa değişenleri kuyruğa, silinenleri tombstone'a ekler. Dönen parça words ile AYNI
    // storage.set çağrısında yazılır (kelime yazılıp kuyruk kaydı kaybolmasın).
    async function localWrite(prev, next) {
      const now = Date.now();
      const before = new Map();
      for (const w of prev) if (isObj(w) && typeof w.id === "string") before.set(w.id, w);
      const changed = [];
      for (const w of next) {
        if (!isObj(w) || typeof w.id !== "string") continue;
        const old = before.get(w.id);
        before.delete(w.id);
        if (old === w) continue;
        if (old && sameEntry(old, w)) {
          if (int(old.updatedAt)) w.updatedAt = int(old.updatedAt);
          continue;
        }
        w.updatedAt = Math.max(now, int(old?.updatedAt) + 1);
        changed.push(w);
      }
      if (!cfg.configured) return null;
      await load();
      // Hiçbir hesaba bağlı değilken kuyruk tutulmaz: girişte bütün yerel kelimeler zaten birleştirilir.
      if (!meta.userId) return null;
      if (!changed.length && !before.size) return null;
      for (const w of changed) {
        meta.dirty[w.id] = w.updatedAt;
        delete tombstones[w.id];
      }
      for (const id of before.keys()) {
        if (id.length > ID_MAX) continue;
        tombstones[id] = now;
        meta.dirty[id] = now;
      }
      setTimeout(() => {
        publish();
        schedulePush();
      }, 0);
      return { [KEY_META]: meta, [KEY_TOMBSTONES]: tombstones };
    }

    /* -------------------------------------------------------------- birleştirme */

    function mergeEntry(local, remote) {
      const localAt = stampOf(local);
      const remoteAt = stampOf(remote);
      const winner = remoteAt >= localAt ? remote : local;
      const other = winner === remote ? local : remote;
      const merged = { ...winner };
      if (int(other.lastReviewed) > int(winner.lastReviewed)) {
        for (const k of REVIEW_KEYS) if (k in other) merged[k] = other[k];
        // Durum (learned) kazanan taraftan, puan öbür taraftan geldi; ikisi çelişmesin. Worker'ın
        // kuralıyla aynı: biliniyorsa tam puan, bilinmiyorsa eşiğin altında.
        if ("score" in merged) {
          if (merged.learned === true) merged.score = 100;
          else if (int(merged.score) >= 100) merged.score = 99;
        }
      }
      merged.updatedAt = Math.max(localAt, remoteAt);
      return merged;
    }

    // Sunucudan gelen satırları yerel words'e uygular. Yerel yazımlarla aynı sıralı kuyruktan geçer
    // (mutateWords); kayıtlar yerel kayıtlarla aynı temizleyiciden (sanitizeEntry) geçer.
    function applyRemote(rows) {
      return mutateWords((words) => {
        const next = words.slice();
        const indexById = new Map(next.map((w, i) => [w.id, i]));
        const removed = new Set();
        let touched = false;

        for (const row of rows) {
          if (!isObj(row) || typeof row.id !== "string" || !row.id || row.id.length > ID_MAX) continue;
          const id = row.id;
          const data = isObj(row.data) ? row.data : {};
          const rowAt = int(data.updatedAt) || int(Date.parse(row.updated_at));
          const index = indexById.get(id);
          const local = index === undefined || removed.has(id) ? null : next[index];

          if (row.deleted === true) {
            if (!local) {
              if (!(int(tombstones[id]) > rowAt)) delete meta.dirty[id];
            } else if (stampOf(local) > rowAt) {
              meta.dirty[id] = stampOf(local); // yerel güncelleme silmeden yeni: geri yazılır
            } else {
              removed.add(id);
              delete meta.dirty[id];
              delete tombstones[id];
              touched = true;
            }
            continue;
          }

          const entry = sanitizeEntry(data);
          if (!entry || entry.id !== id) continue;
          entry.updatedAt = rowAt;

          if (!local) {
            const deletedAt = int(tombstones[id]);
            if (deletedAt && deletedAt >= rowAt) {
              meta.dirty[id] = deletedAt; // yerel silme daha yeni: sunucuya yazılır
              continue;
            }
            delete tombstones[id];
            delete meta.dirty[id];
            if (index !== undefined) {
              next[index] = entry;
              removed.delete(id);
            } else {
              indexById.set(id, next.length);
              next.push(entry);
            }
            touched = true;
            continue;
          }

          const merged = mergeEntry(local, entry);
          if (!sameEntry(merged, local) || int(local.updatedAt) !== merged.updatedAt) {
            next[index] = merged;
            touched = true;
          }
          if (sameEntry(merged, entry)) delete meta.dirty[id];
          else meta.dirty[id] = merged.updatedAt;
        }

        const out = removed.size ? next.filter((w) => !removed.has(w.id)) : next;
        return { next: touched ? out : null, result: {}, synced: true, extra: { [KEY_META]: meta, [KEY_TOMBSTONES]: tombstones } };
      });
    }

    /* -------------------------------------------------------------- çek / it */

    async function pullWords(my) {
      const since = meta.cursor ? new Date(Date.parse(meta.cursor) - PULL_OVERLAP_MS).toISOString() : "";
      let cursor = meta.cursor;
      let offset = 0;
      for (let page = 0; page < PULL_MAX_PAGES; page++) {
        const query =
          "/words?select=id,data,updated_at,deleted" +
          (since ? `&updated_at=gt.${encodeURIComponent(since)}` : "") +
          `&order=updated_at.asc,id.asc&limit=${PULL_PAGE}&offset=${offset}`;
        const res = await rest("GET", query, { prefer: "count=exact" });
        check(my);
        const rows = Array.isArray(res.body) ? res.body : [];
        if (!rows.length) break;
        await applyRemote(rows);
        check(my);
        for (const row of rows) {
          const at = isObj(row) && typeof row.updated_at === "string" ? Date.parse(row.updated_at) : NaN;
          if (Number.isFinite(at) && (!cursor || at > Date.parse(cursor))) cursor = row.updated_at.slice(0, 40);
        }
        offset += rows.length;
        // Content-Range: 0-499/1234 → toplam biliniyorsa boş sayfayı beklemeden dur. Bilinmiyorsa
        // (sunucunun satır sınırı PULL_PAGE'den küçük olabilir) boş sayfa gelene kadar sür.
        const total = Number(/\/(\d+)$/.exec(res.range)?.[1]);
        if (Number.isFinite(total) && offset >= total) break;
      }
      meta.cursor = cursor;
      await saveMeta();
    }

    async function pushWords(my) {
      let dropped = 0;
      const queue = Object.entries(meta.dirty);
      if (!queue.length) return dropped;
      const stored = (await chrome.storage.local.get("words")).words;
      const byId = new Map((Array.isArray(stored) ? stored : []).filter(isObj).map((w) => [w.id, w]));
      const userId = session.user.id;
      const rows = [];
      for (const [id, stamp] of queue) {
        const word = byId.get(id);
        if (word) rows.push({ stamp, row: { user_id: userId, id, data: word, deleted: false } });
        else if (int(tombstones[id])) rows.push({ stamp, row: { user_id: userId, id, data: { id, updatedAt: int(tombstones[id]) }, deleted: true } });
        else delete meta.dirty[id]; // ne kelime ne silme kaydı: gönderilecek bir şey yok
      }

      const send = (items) =>
        rest("POST", "/words?on_conflict=user_id,id", { body: items.map((x) => x.row), prefer: "resolution=merge-duplicates,return=minimal" });
      const settle = (items) => {
        // Gönderim sürerken yeniden değişen kayıt kuyrukta kalır.
        for (const { stamp, row } of items) if (meta.dirty[row.id] === stamp) delete meta.dirty[row.id];
      };

      for (let i = 0; i < rows.length; i += PUSH_CHUNK) {
        const chunk = rows.slice(i, i + PUSH_CHUNK);
        try {
          await send(chunk);
          settle(chunk);
        } catch (err) {
          if (err.kind !== "rejected") throw err;
          // Sunucu parçayı reddetti (ör. tek bir kayıt sınırı aşıyor): tek tek dene, bozuk olanı kuyruktan at.
          for (const item of chunk) {
            try {
              await send([item]);
            } catch (inner) {
              if (inner.kind !== "rejected") throw inner;
              dropped++;
              console.warn(LOG, "kelime sunucuya yazılamadı", inner.code || inner.status);
            }
            settle([item]);
            check(my);
          }
        }
        check(my);
        await saveMeta();
        publish();
      }
      return dropped;
    }

    /* -------------------------------------------------------------- ayarlar + çalışma istatistiği */

    let appliedSettings = "";
    let appliedStats = "";

    function syncedSettings(raw, fromRemote) {
      const out = {};
      if (!isObj(raw)) return out;
      for (const key of Object.keys(raw).sort().slice(0, 120)) {
        if (DEVICE_ONLY.has(key) || !SETTING_KEY_RE.test(key)) continue;
        const v = raw[key];
        const kind = typeof v;
        const plain = kind === "boolean" || (kind === "number" && Number.isFinite(v)) || (kind === "string" && v.length <= 100);
        if (!plain) continue;
        // Sunucudan gelen değer, bilinen bir ayarın türüyle uyuşmuyorsa alınmaz.
        if (fromRemote && key in DEFAULT_SETTINGS && DEFAULT_SETTINGS[key] !== null && typeof DEFAULT_SETTINGS[key] !== kind) continue;
        out[key] = v;
      }
      return out;
    }

    function cleanStats(raw) {
      const out = {};
      if (!isObj(raw)) return out;
      for (const day of Object.keys(raw).filter((d) => DAY_RE.test(d)).sort().slice(-STATS_MAX_DAYS)) {
        const v = raw[day];
        if (!isObj(v)) continue;
        out[day] = { seen: Math.min(int(v.seen), 1e6), correct: Math.min(int(v.correct), 1e6) };
      }
      return out;
    }

    function mergeStats(a, b) {
      const out = {};
      for (const day of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().slice(-STATS_MAX_DAYS)) {
        out[day] = { seen: Math.max(a[day]?.seen ?? 0, b[day]?.seen ?? 0), correct: Math.max(a[day]?.correct ?? 0, b[day]?.correct ?? 0) };
      }
      return out;
    }

    async function syncUserState(my) {
      const userId = session.user.id;
      const res = await rest("GET", `/user_state?select=settings,study_stats&user_id=eq.${userId}&limit=1`);
      check(my);
      const row = Array.isArray(res.body) && isObj(res.body[0]) ? res.body[0] : null;
      const remoteSettings = isObj(row?.settings) ? row.settings : null;
      const remoteAt = int(remoteSettings?._updatedAt);
      const remoteStats = cleanStats(row?.study_stats);

      const got = await chrome.storage.local.get(["settings", "studyStats"]);
      let localSettings = isObj(got.settings) ? got.settings : {};
      let push = meta.stateDirty || !row;

      if (remoteSettings && remoteAt > meta.settingsAt) {
        const incoming = syncedSettings(remoteSettings, true);
        const nextSettings = { ...localSettings, ...incoming };
        if (canon(nextSettings) !== canon(localSettings)) {
          appliedSettings = canon(syncedSettings(nextSettings));
          await chrome.storage.local.set({ settings: nextSettings });
          localSettings = nextSettings;
        }
        meta.settingsAt = remoteAt;
      } else if (meta.settingsAt > remoteAt) {
        push = true;
      }

      const localStats = cleanStats(got.studyStats);
      const stats = mergeStats(localStats, remoteStats);
      if (canon(stats) !== canon(localStats)) {
        appliedStats = canon(stats);
        await chrome.storage.local.set({ studyStats: stats });
      }
      if (canon(stats) !== canon(remoteStats)) push = true;
      check(my);

      if (push) {
        const settingsAt = Math.max(meta.settingsAt, 1);
        const body = [{ user_id: userId, settings: { ...syncedSettings(localSettings), _updatedAt: settingsAt }, study_stats: stats }];
        await rest("POST", "/user_state?on_conflict=user_id", { body, prefer: "resolution=merge-duplicates,return=minimal" });
        check(my);
        meta.settingsAt = settingsAt;
      }
      meta.stateDirty = false;
    }

    async function onLocalState(kind) {
      await load();
      if (!meta.userId) return;
      if (kind === "settings") meta.settingsAt = Math.max(Date.now(), meta.settingsAt + 1);
      meta.stateDirty = true;
      await saveMeta();
      publish();
      schedulePush();
    }

    /* -------------------------------------------------------------- eşitleme döngüsü */

    function describe(err) {
      if (err.kind === "network") return "Sunucuya ulaşılamıyor. Değişiklikler bu cihazda saklanıyor; bağlantı gelince gönderilecek.";
      if (err.kind === "schema") return "Sunucuda tablolar bulunamadı. Supabase SQL Editor'da supabase/schema.sql dosyasını çalıştır.";
      if (err.kind === "forbidden") return "Sunucu erişimi reddetti. supabase/schema.sql dosyasındaki yetki ve RLS politikalarını yeniden çalıştır.";
      return "Eşitleme tamamlanamadı. Biraz sonra yeniden denenecek.";
    }

    let running = null;
    let rerun = false;

    async function cycle() {
      await load();
      if (!cfg.configured || !session || meta.merge) return;
      const my = epoch;
      await setStatus("syncing", "");
      try {
        await pullWords(my);
        const dropped = await pushWords(my);
        await syncUserState(my);
        check(my);
        meta.lastSyncAt = Date.now();
        meta.fails = 0;
        meta.err = null;
        tombstones = cleanTombstones(tombstones);
        await saveMeta();
        clearTimeout(retryTimer);
        retryTimer = null;
        try { Promise.resolve(chrome.alarms?.clear?.(ALARM_RETRY)).catch(() => {}); } catch { /* yok say */ }
        await setStatus("idle", dropped ? `${dropped} kelime sunucuya yazılamadı (kayıt çok büyük ya da bozuk).` : "");
      } catch (err) {
        if (err.kind === "aborted" || err.kind === "session") return; // çıkış yapıldı ya da oturum düştü
        if (my !== epoch) return;
        if (!err.kind) console.warn(LOG, "eşitleme hatası", err?.message);
        meta.fails++;
        meta.err = { status: err.kind === "network" ? "offline" : "error", message: describe(err) };
        await saveMeta();
        await setStatus(meta.err.status, meta.err.message);
        scheduleRetry();
        throw err;
      }
    }

    function syncNow() {
      if (running) {
        rerun = true;
        return running;
      }
      running = (async () => {
        try {
          do {
            rerun = false;
            try {
              await cycle();
            } catch (err) {
              // Tur sürerken yeni bir istek geldiyse (ör. bağlantı geri geldi, "Şimdi eşitle") bir kez daha dene.
              if (!rerun) throw err;
            }
          } while (rerun);
        } finally {
          running = null;
        }
      })();
      return running;
    }

    /* -------------------------------------------------------------- oturum açma / kapama */

    function readEmail(msg) {
      const email = typeof msg.email === "string" ? msg.email.trim().toLowerCase() : "";
      if (!email || email.length > 254 || !EMAIL_RE.test(email)) throw fail("Geçerli bir e-posta adresi yaz.", "invalid-email");
      return email;
    }

    function readPassword(msg, field = "password") {
      const password = msg[field];
      if (typeof password !== "string" || !password) throw fail("Şifreni yaz.", "invalid-input");
      if (password.length > 256) throw fail("Şifre çok uzun.", "invalid-input");
      return password;
    }

    function readNewPassword(msg) {
      const password = readPassword(msg);
      if (password.length < 8) throw fail("Şifre en az 8 karakter olmalı.", "weak-password");
      if (password.length > 72) throw fail("Şifre en fazla 72 karakter olabilir.", "weak-password");
      return password;
    }

    function readCode(msg) {
      const code = typeof msg.code === "string" ? msg.code.replace(/\s+/g, "") : "";
      if (!CODE_RE.test(code)) throw fail("E-postadaki kodu rakamlarıyla yaz.", "invalid-code");
      return code;
    }

    async function countRemote() {
      try {
        const res = await rest("GET", "/words?select=id&deleted=is.false&limit=1", { prefer: "count=exact" });
        const total = Number(/\/(\d+)$/.exec(res.range)?.[1]);
        if (Number.isFinite(total)) return total;
        return Array.isArray(res.body) ? res.body.length : 0;
      } catch {
        return -1; // bilinmiyor; eşitleme sırasında asıl hata görünür
      }
    }

    // Yeni oturumu cihaza bağlar. Cihaz bu hesaba ilk kez bağlanıyorsa bütün yerel kelimeler kuyruğa
    // girer; iki tarafta da kelime varsa kullanıcı özeti onaylayana dek eşitleme bekler.
    async function adopt(next) {
      await load();
      // Önce kasa: belirteç saklanamıyorsa giriş tamamlanmış sayılmaz (yarım oturum bırakılmaz).
      try {
        await vault.set(next);
      } catch (err) {
        console.warn(LOG, "oturum deposuna yazılamadı:", err?.name || "hata");
        throw fail(VAULT_WRITE_MSG, "storage");
      }
      vaultBroken = false;
      vaultUnsaved = false;
      epoch++;
      const sameUser = meta.userId === next.user.id;
      session = next;
      status = "idle";
      message = "";
      if (!sameUser) {
        const stored = (await chrome.storage.local.get("words")).words;
        const words = Array.isArray(stored) ? stored.filter(isObj) : [];
        meta = freshMeta();
        meta.userId = next.user.id;
        meta.stateDirty = false;
        tombstones = {};
        for (const w of words) if (typeof w.id === "string" && w.id && w.id.length <= ID_MAX) meta.dirty[w.id] = stampOf(w);
        await write({ [KEY_META]: meta, [KEY_TOMBSTONES]: tombstones });
        const local = Object.keys(meta.dirty).length;
        if (local > 0) {
          const remote = await countRemote();
          if (remote > 0) meta.merge = { local, remote };
        }
        await saveMeta();
      } else {
        meta.merge = null;
        await write({ [KEY_META]: meta });
      }
      ensureAlarm();
      await publish();
      if (!meta.merge) syncNow().catch(() => {});
      return { signedIn: true, email: session.user.email, merge: meta.merge };
    }

    async function forget(keepLocal) {
      epoch++;
      session = null;
      meta = freshMeta();
      tombstones = {};
      status = "idle";
      message = "";
      clearTimeout(pushTimer);
      clearTimeout(retryTimer);
      pushTimer = retryTimer = null;
      clearAlarms();
      await storeChain;
      await clearVault();
      vaultBroken = false;
      await chrome.storage.local.remove([KEY_SESSION, KEY_META, KEY_TOMBSTONES]);
      if (!keepLocal) {
        await mutateWords(() => ({ next: [], result: {}, synced: true }));
        await chrome.storage.local.remove("studyStats");
      }
      await publish();
    }

    const needConfig = () => {
      if (!cfg.configured) throw fail(cfg.problem || "Sunucu bağlanmadı. Hesap özelliği için önce Supabase kurulumu yapılmalı.", "not-configured");
    };

    async function needSession() {
      needConfig();
      await load();
      if (!session) throw fail("Önce giriş yap.", "auth-required");
    }

    function syncFail(err) {
      if (err?.expected) return err;
      if (err?.kind === "network") return offlineFail();
      if (err?.kind === "schema" || err?.kind === "forbidden") return fail(describe(err), "server-setup");
      if (err?.kind === "session") return fail("Oturumun süresi doldu. Yeniden giriş yap.", "auth-required");
      return fail("Eşitleme tamamlanamadı. Biraz sonra yeniden dene.", "server");
    }

    const pageHandlers = {
      async cloudStatus() {
        await load();
        if (!cfg.configured) return { state: { configured: false, signedIn: false, gate: false, requireAccount: cfg.requireAccount, problem: cfg.problem } };
        return { state: snapshot() };
      },

      async authSignUp(msg) {
        needConfig();
        const email = readEmail(msg);
        const password = readNewPassword(msg);
        const res = await auth("POST", "/signup", { body: { email, password } });
        const next = toSession(res.body);
        if (next) return adopt(next);
        // E-posta doğrulaması açık: oturum yok, kullanıcı nesnesi döner. Zaten kayıtlı bir adres için
        // sunucu bilgi sızdırmamak adına kimliksiz (identities boş) sahte bir kullanıcı döndürür.
        const user = isObj(res.body?.user) ? res.body.user : res.body;
        const maybeExisting = Array.isArray(user?.identities) && user.identities.length === 0;
        return { signedIn: false, confirm: true, email, maybeExisting };
      },

      async authSignIn(msg) {
        needConfig();
        const email = readEmail(msg);
        const password = readPassword(msg);
        const res = await auth("POST", "/token?grant_type=password", { body: { email, password } });
        const next = toSession(res.body);
        if (!next) throw fail("Sunucu beklenmeyen bir yanıt döndürdü.", "server");
        return adopt(next);
      },

      // Kayıt doğrulama e-postasındaki kod (şablonda {{ .Token }} varsa).
      async authVerifyCode(msg) {
        needConfig();
        const email = readEmail(msg);
        const code = readCode(msg);
        const res = await auth("POST", "/verify", { body: { type: "signup", email, token: code } });
        const next = toSession(res.body);
        if (!next) throw fail("Sunucu beklenmeyen bir yanıt döndürdü.", "server");
        return adopt(next);
      },

      async authResend(msg) {
        needConfig();
        const email = readEmail(msg);
        await auth("POST", "/resend", { body: { type: "signup", email } });
        return {};
      },

      // Sunucu, adres kayıtlı olsun olmasın aynı yanıtı verir (hesap var mı diye yoklanamasın).
      async authResetPassword(msg) {
        needConfig();
        const email = readEmail(msg);
        await auth("POST", "/recover", { body: { email } });
        return {};
      },

      // Sıfırlama e-postasındaki kod + yeni şifre: kod bir kurtarma oturumu açar, şifre o oturumla değişir.
      async authSetPassword(msg) {
        needConfig();
        const email = readEmail(msg);
        const code = readCode(msg);
        const password = readNewPassword(msg);
        const verified = await auth("POST", "/verify", { body: { type: "recovery", email, token: code } });
        const next = toSession(verified.body);
        if (!next) throw fail("Sunucu beklenmeyen bir yanıt döndürdü.", "server");
        await auth("PUT", "/user", { token: next.access_token, body: { password } });
        return adopt(next);
      },

      async authSignOut(msg) {
        needConfig();
        await load();
        const keepLocal = msg.keepLocal !== false;
        if (session) {
          // Bekleyen değişiklikler önce gönderilmeye çalışılır; cihazdaki veri silinecekse kayıp olmasın.
          if (snapshot().pending > 0 && !meta.merge) {
            try { await syncNow(); } catch { /* aşağıda değerlendirilir */ }
          }
          const pending = session ? snapshot().pending : 0;
          if (pending > 0 && !keepLocal && msg.force !== true) {
            throw fail(`${pending} değişiklik henüz sunucuya gönderilemedi. Şimdi silersen kaybolur.`, "unsynced");
          }
          const token = session?.access_token;
          // Yanıt beklenir ama sonucu önemsenmez: belirteç zaten geçersizse çıkış yine tamamlanır.
          if (token) await http("POST", `${authBase}/logout?scope=local`, { token }).catch(() => {});
        }
        await forget(keepLocal);
        return {};
      },

      async authDeleteAccount(msg) {
        await needSession();
        const password = readPassword(msg);
        // Önce şifre yeniden doğrulanır; silme, bu taze oturumun belirteciyle yapılır.
        const res = await auth("POST", "/token?grant_type=password", { body: { email: session.user.email, password } });
        const fresh = toSession(res.body);
        if (!fresh || fresh.user.id !== session.user.id) throw fail("Sunucu beklenmeyen bir yanıt döndürdü.", "server");
        let done;
        try {
          done = await http("POST", `${restBase}/rpc/delete_my_account`, { token: fresh.access_token, body: {} });
        } catch {
          throw offlineFail();
        }
        if (!done.ok) {
          const err = restError(done);
          throw err.kind === "schema"
            ? fail("Sunucuda hesap silme fonksiyonu yok. supabase/schema.sql dosyasını çalıştır.", "server-setup")
            : fail("Hesap silinemedi. Biraz sonra yeniden dene.", "server");
        }
        await forget(msg.keepLocal === true);
        return {};
      },

      async syncNow(msg) {
        await needSession();
        if (meta.merge) {
          if (msg.confirmMerge !== true) throw fail("Önce birleştirme özetini onayla.", "merge-pending");
          meta.merge = null;
          await saveMeta();
          await publish();
        }
        try {
          await syncNow();
        } catch (err) {
          throw syncFail(err);
        }
        if (!session) throw fail("Oturumun süresi doldu. Yeniden giriş yap.", "auth-required");
        return { state: snapshot() };
      }
    };

    // Hesap mesajları yalnızca eklentinin kendi sayfalarından kabul edilir. İçerik betikleri yabancı
    // sitelerde çalışır (sender.url o sitenin adresidir) ve bu mesajların hiçbirini gönderemez.
    const handlers = {};
    for (const [type, handler] of Object.entries(pageHandlers)) {
      handlers[type] = async (msg, sender) => {
        if (!isExtensionPage(sender)) throw fail("Yetkisiz gönderen");
        return handler(msg);
      };
    }

    // Hesap zorunluysa ve giriş yoksa kelime yazan mesajlar reddedilir (çeviri ve kısayollar etkilenmez).
    async function requireSignedIn() {
      if (!cfg.configured || !cfg.requireAccount) return;
      await load();
      if (!session && vaultBroken) throw fail(VAULT_READ_MSG, "storage");
      if (!session) throw fail("Kelime kaydetmek için giriş yap.", "auth-required");
    }

    function guard(table) {
      if (!cfg.configured || !cfg.requireAccount) return;
      for (const type of GATED) {
        const original = table[type];
        if (typeof original !== "function") continue;
        table[type] = async (msg, sender) => {
          await requireSignedIn();
          return original(msg, sender);
        };
      }
    }

    /* -------------------------------------------------------------- tetikleyiciler */

    if (cfg.configured) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "local") return;
        if (changes.settings) {
          const before = canon(syncedSettings(changes.settings.oldValue));
          const after = canon(syncedSettings(changes.settings.newValue));
          if (before !== after && after !== appliedSettings) onLocalState("settings").catch(() => {});
        }
        if (changes.studyStats && canon(cleanStats(changes.studyStats.newValue)) !== appliedStats) {
          onLocalState("stats").catch(() => {});
        }
      });
      try {
        chrome.alarms?.onAlarm?.addListener((alarm) => {
          if (alarm?.name === ALARM_PERIODIC || alarm?.name === ALARM_RETRY) syncNow().catch(() => {});
        });
        chrome.runtime.onStartup?.addListener(() => {
          syncNow().catch(() => {});
        });
      } catch { /* olay yoksa diğer tetikleyiciler yeter */ }
      // Worker her uyandığında: bekleyen değişiklik varsa ya da son eşitleme eskidiyse yeniden dene.
      load().then(() => {
        if (!session || meta.merge) return;
        const stale = Date.now() - meta.lastSyncAt > SYNC_PERIOD_MIN * 60 * 1000;
        if (stale && !meta.fails) syncNow().catch(() => {});
        else if (snapshot().pending > 0) schedulePush();
      }).catch((err) => console.warn(LOG, "eşitleme durumu okunamadı", err?.message));
    } else {
      load().catch(() => {});
    }

    return { configured: cfg.configured, handlers, guard, localWrite };
  }

  globalThis.AKSync = { create, readConfig };
})();
