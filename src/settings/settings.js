// Ayarlar sayfası. Denetimlerin çoğu ../shared/controls.js ile bağlanır; burada yalnızca
// bu sayfaya özgü parçalar var: kapalı siteler listesi ve Veri bölümü.
(() => {
  "use strict";

  const { el, send, toast, fail } = AK;
  const $ = (id) => document.getElementById(id);
  let words = [];

  function renderSites(settings) {
    const sites = settings.disabledSites.filter((h) => typeof h === "string" && h);
    const list = $("sites");
    list.replaceChildren();
    for (const host of sites) {
      const li = el("li", "site");
      li.append(el("span", "site-host", host));
      const btn = el("button", "btn btn-ghost btn-icon btn-sm");
      btn.type = "button";
      btn.title = "Bu sitede yeniden aç";
      btn.setAttribute("aria-label", `${host} sitesinde eklentiyi yeniden aç`);
      btn.append(AK.icon("x", 14));
      btn.addEventListener("click", () => {
        AK.patchSettings((cur) => ({ disabledSites: cur.disabledSites.filter((h) => h !== host) }))
          .then(() => toast(`${host} sitesinde yeniden açıldı.`));
      });
      li.append(btn);
      list.append(li);
    }
    list.hidden = sites.length === 0;
    $("sites-empty").hidden = sites.length > 0;
  }

  function renderWords() {
    $("n-words").textContent = String(words.length);
    $("clear-words").disabled = words.length === 0;
  }

  async function clearWords() {
    const n = words.length;
    if (!n) return;
    const ok = await AK.confirm({
      title: `${n} kelime silinsin mi?`,
      text: [
        "Defterdeki bütün kelimeler, notlar ve biliyorum/bilmiyorum işaretleri kalıcı olarak silinir. Bu işlem geri alınamaz.",
        "Emin değilsen önce Vazgeç'e basıp JSON yedeği indir."
      ],
      confirmLabel: "Tümünü sil",
      danger: true
    });
    if (!ok) return;
    try {
      await send({ type: "clearWords" });
      toast(`${n} kelime silindi.`);
    } catch (err) {
      fail(err);
    }
  }

  async function init() {
    AK.onSettings(renderSites);
    AK.data.bindDataButtons(() => words);
    $("clear-words").addEventListener("click", clearWords);
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes.words) return;
      words = AK.data.cleanWords(changes.words.newValue);
      renderWords();
    });

    await AK.initControls();
    renderSites(AK.settings);
    try {
      words = AK.data.cleanWords((await chrome.storage.local.get("words")).words);
    } catch {
      // sayı 0 görünür
    }
    renderWords();
  }

  init().catch((err) => console.warn("[Altyazı Koçu]", err));
})();
