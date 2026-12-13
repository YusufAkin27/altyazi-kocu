// Temayı ilk boyamadan önce uygular. <head> içinde, ui.css'ten ÖNCE ve eşzamanlı yüklenmeli.
// chrome.storage eşzamansız olduğundan seçim localStorage'a da yansıtılır (eklenti sayfaları
// aynı kökeni paylaşır); böylece sayfa açılırken yanlış temayla yanıp sönme olmaz.
(() => {
  "use strict";

  const KEY = "ak-ui-theme";
  const root = document.documentElement;
  const dark = window.matchMedia("(prefers-color-scheme: dark)");
  const valid = (v) => (v === "light" || v === "dark" ? v : "system");

  let pref = "system";
  try {
    pref = valid(localStorage.getItem(KEY));
  } catch {
    // localStorage kapalıysa sistem temasıyla devam
  }

  function apply() {
    root.dataset.theme = pref === "system" ? (dark.matches ? "dark" : "light") : pref;
    root.dataset.themePref = pref;
  }

  function set(value) {
    const next = valid(value);
    if (next === pref) return;
    pref = next;
    try {
      localStorage.setItem(KEY, pref);
    } catch {
      // yok say
    }
    apply();
  }

  apply();
  dark.addEventListener("change", apply);

  try {
    chrome.storage.local.get("settings").then((got) => set(got?.settings?.uiTheme), () => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.settings) set(changes.settings.newValue?.uiTheme);
    });
  } catch {
    // eklenti bağlamı yoksa yalnızca yerel tercih kullanılır
  }
})();
