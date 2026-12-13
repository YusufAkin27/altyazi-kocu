// Popup: başlıktaki küçük hesap/eşitleme göstergesi ve hesap zorunluyken gösterilen giriş karşılaması
// (sözleşme 0.22). Sunucu yapılandırılmamışsa hiçbir şey göstermez. Belirteçlere dokunmaz; yalnızca
// worker'ın cloudState özetini kullanır.
(() => {
  "use strict";

  const ind = document.getElementById("cloud-ind");
  const gate = document.getElementById("cloud-gate");
  if (!ind || !gate || !globalThis.chrome?.runtime?.sendMessage) return;

  const openAccount = (hash = "") => {
    chrome.tabs.create({ url: chrome.runtime.getURL("src/account/account.html") + hash });
  };

  function render(state) {
    const configured = Boolean(state && state.configured);
    ind.hidden = !configured;
    const gated = configured && state.gate === true;
    gate.hidden = !gated;
    document.body.classList.toggle("is-gated", gated);
    if (!configured) return;

    let tone = "muted";
    let label = "Hesap: giriş yapılmadı";
    if (state.signedIn) {
      label = `Hesap: ${state.email}. `;
      if (state.merge) { tone = "warning"; label += "Birleştirme onayı bekliyor."; }
      else if (state.status === "syncing") { tone = "info"; label += "Eşitleniyor."; }
      else if (state.status === "offline") { tone = "warning"; label += "Çevrimdışı; değişiklikler bekliyor."; }
      else if (state.status === "error") { tone = "danger"; label += "Eşitlenemedi."; }
      else if (state.pending > 0) { tone = "warning"; label += `${state.pending} değişiklik bekliyor.`; }
      else { tone = "success"; label += "Eşit."; }
    }
    ind.dataset.tone = tone;
    ind.title = label;
    ind.setAttribute("aria-label", `${label} Hesap sayfasını aç.`);
  }

  ind.append(AK.icon("user", 18));
  ind.addEventListener("click", () => openAccount());
  document.getElementById("gate-signin").addEventListener("click", () => openAccount());
  document.getElementById("gate-signup").addEventListener("click", () => openAccount("#kayit"));

  Promise.resolve(chrome.runtime.sendMessage({ type: "cloudStatus" })).then(
    (res) => render(res?.ok === true ? res.state : null),
    () => render(null)
  );
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.cloudState && changes.cloudState.newValue) render(changes.cloudState.newValue);
  });
})();
