// Eklenti penceresi (popup). Ayar denetimleri ../shared/controls.js ile bağlanır; burada yalnızca
// popup'a özgü parçalar var: etkin site anahtarı, sekmeler, son kelimeler ve sayfa bağlantıları.
(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const siteRow = $("site-row");
  const siteOff = $("site-off");
  const siteHostEl = $("site-host");
  let siteHost = "";

  function renderSite(settings) {
    $("status-line").textContent = settings.enabled
      ? "Netflix ve altyazılı video oynatan diğer sitelerde çalışır."
      : "Kapalı. Hiçbir sitede altyazıya dokunmaz.";
    if (!siteHost) {
      siteOff.checked = false;
      siteOff.disabled = true;
      siteRow.classList.add("is-disabled");
      return;
    }
    siteOff.disabled = false;
    siteRow.classList.remove("is-disabled");
    siteOff.checked = settings.disabledSites.includes(siteHost);
    siteHostEl.textContent = siteHost;
  }

  let storedWords = [];
  let stats = {};
  function renderTraining() {
    const core = AK.study.core;
    const pool = core.studyPool(storedWords);
    $("training").hidden = !pool.length;
    if (!pool.length) return;
    const goal = core.goalProgress(stats, AK.settings.studyDailyGoal);
    const now = Date.now();
    const due = pool.filter((w) => core.isDue(w, now)).length;
    $("pop-progress").textContent = `Bugün · ${goal.done} / ${goal.goal} doğru`;
    $("pop-meter").style.width = (100 * goal.fraction) + "%";
    $("pop-due").textContent = due ? `${due} kelimenin tekrar zamanı geldi` : "Bekleyen tekrar yok";
    $("quick-label").textContent = `Mini tur · ${Math.min(pool.length, 5)}`;
  }

  function renderWords(raw) {
    const words = Array.isArray(raw) ? raw.filter((w) => w && typeof w.word === "string") : [];
    storedWords = words;
    renderTraining();
    const unknown = words.filter((w) => !w.learned);
    $("n-unknown").textContent = String(unknown.length);
    $("n-known").textContent = String(words.length - unknown.length);
    // Bilinen kelimelerin çevirisi boş olabilir; son eklenenler bilmediklerimden seçilir.
    const recent = unknown
      .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0))
      .slice(0, 2);
    const list = $("recent");
    list.replaceChildren();
    for (const w of recent) {
      const li = document.createElement("li");
      li.append(AK.el("span", "w", w.word), AK.el("span", "t", AK.str(w.translation)));
      list.append(li);
    }
    $("recent-empty").hidden = unknown.length > 0;
  }

  function selectTab(tab, focus) {
    for (const t of document.querySelectorAll('[role="tab"]')) {
      const on = t === tab;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      $(t.getAttribute("aria-controls")).hidden = !on;
    }
    $("body").scrollTop = 0;
    if (focus) tab.focus();
  }

  async function readSiteHost() {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const u = new URL(tab?.url ?? "");
      if (u.protocol === "http:" || u.protocol === "https:") return u.hostname;
    } catch {
      // chrome://, yeni sekme vb.: adres okunamaz
    }
    return "";
  }

  function bind() {
    $("brand-mark").append(AK.brandMark(28, { draw: true }));

    const tabs = [...document.querySelectorAll('[role="tab"]')];
    for (const tab of tabs) {
      tab.addEventListener("click", () => selectTab(tab, false));
      tab.addEventListener("keydown", (e) => {
        const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
        if (!dir) return;
        e.preventDefault();
        selectTab(tabs[(tabs.indexOf(tab) + dir + tabs.length) % tabs.length], true);
      });
    }

    siteOff.addEventListener("change", () => {
      if (!siteHost) return;
      const off = siteOff.checked;
      AK.patchSettings((cur) => {
        const set = new Set(cur.disabledSites.filter((h) => typeof h === "string"));
        if (off) set.add(siteHost); else set.delete(siteHost);
        return { disabledSites: [...set] };
      });
    });

    $("quick").addEventListener("click", () => chrome.tabs.create({ url: AK.pageUrl("study") + "#quick" }));
    $("open-vocab").addEventListener("click", () => chrome.runtime.openOptionsPage());
    $("open-settings").addEventListener("click", () => chrome.tabs.create({ url: AK.pageUrl("settings") }));
    $("open-help").addEventListener("click", () => chrome.tabs.create({ url: AK.pageUrl("help") }));

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.studyStats) stats = changes.studyStats.newValue;
      if (changes.words) renderWords(changes.words.newValue);
      else if (changes.studyStats) renderTraining();
    });
  }

  async function init() {
    bind();
    AK.onSettings(renderSite);
    AK.onSettings(renderTraining);
    const [got, host] = await Promise.all([chrome.storage.local.get(["words", "studyStats"]), readSiteHost(), AK.initControls()]);
    siteHost = host;
    if (!host) siteHostEl.textContent = "Bu sayfada kullanılamaz.";
    renderSite(AK.settings);
    stats = got.studyStats;
    renderWords(got.words);
  }

  init().catch((err) => console.warn("[Altyazı Koçu]", err));
})();
