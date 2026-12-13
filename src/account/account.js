// Hesap sayfası (sözleşme 0.22). Bütün hesap işlemleri service worker'a mesajla yaptırılır; bu sayfa
// belirteçleri hiç görmez, şifreyi yalnızca mesajın içinde taşır ve hiçbir yere yazmaz.
(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const VIEWS = ["loading", "setup", "auth", "merge", "account"];
  const PANES = { signin: "pane-forms", signup: "pane-forms", forgot: "form-forgot", reset: "form-reset", confirm: "pane-confirm" };

  let state = null;       // worker'ın cloudState özeti
  let pane = location.hash === "#kayit" ? "signup" : "signin"; // giriş ekranındaki alt görünüm
  let pendingEmail = "";  // doğrulama / sıfırlama bekleyen adres (yalnızca bellekte)
  let localWords = 0;
  let shownView = "";

  // Worker'a mesaj: her zaman { ok, ... } döner (ulaşılamazsa ok:false).
  async function ask(msg) {
    try {
      const res = await chrome.runtime.sendMessage(msg);
      if (res && typeof res.ok === "boolean") return res;
    } catch {
      // aşağıdaki genel hata döner
    }
    return { ok: false, error: "Eklentiye ulaşılamadı. Sayfayı yenileyip yeniden dene.", code: "unreachable" };
  }

  const plural = (n, word) => `${n.toLocaleString("tr-TR")} ${word}`;

  function ago(ms) {
    if (!ms) return "Henüz yok";
    const diff = Date.now() - ms;
    if (diff < 45 * 1000) return "Az önce";
    if (diff < 60 * 60 * 1000) return `${Math.max(1, Math.round(diff / 60000))} dk önce`;
    if (diff < 24 * 60 * 60 * 1000) return `${Math.round(diff / 3600000)} sa önce`;
    return new Date(ms).toLocaleString("tr-TR", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  }

  /* ---------- form yardımcıları ---------- */

  function setError(id, message, field) {
    const box = $(id);
    box.textContent = message || "";
    box.hidden = !message;
    const form = box.closest("form, .acc-card");
    for (const input of form.querySelectorAll(".field")) {
      input.removeAttribute("aria-invalid");
      if (input.getAttribute("aria-errormessage") === id) input.removeAttribute("aria-errormessage");
    }
    if (message && field) {
      field.setAttribute("aria-invalid", "true");
      field.setAttribute("aria-errormessage", id);
      field.focus();
    }
  }

  async function busy(button, task) {
    if (button.getAttribute("aria-busy") === "true") return;
    button.setAttribute("aria-busy", "true");
    button.disabled = true;
    try {
      return await task();
    } finally {
      button.removeAttribute("aria-busy");
      button.disabled = false;
    }
  }

  const emailOf = (input) => input.value.trim();
  const looksLikeEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

  // Şifre gücü: uzunluk + çeşitlilik. 0 = geçersiz (8 karakterden kısa).
  function strength(pw) {
    if (pw.length < 8) return { level: 0, text: pw.length ? `En az 8 karakter (${pw.length}/8).` : "En az 8 karakter." };
    const kinds = [/[a-zçğıöşü]/, /[A-ZÇĞİÖŞÜ]/, /\d/, /[^\p{L}\d]/u].filter((re) => re.test(pw)).length;
    const weakPattern = /^(.)\1+$/.test(pw) || /^(?:0?123456789?0?|password\d*|qwerty\w*|sifre\d*|şifre\d*|abcdefgh\w*)$/i.test(pw);
    let level = 1;
    if (!weakPattern) {
      if (kinds >= 2 && pw.length >= 8) level = 2;
      if ((kinds >= 3 && pw.length >= 10) || pw.length >= 14) level = 3;
      if ((kinds >= 3 && pw.length >= 14) || pw.length >= 20) level = 4;
    }
    return { level, text: ["", "Zayıf: daha uzun yap ya da rakam ve büyük harf ekle.", "Orta: biraz daha uzatırsan güçlenir.", "İyi.", "Güçlü."][level] };
  }

  function bindStrength(inputId, boxId) {
    const input = $(inputId);
    const box = $(boxId);
    const fill = box.querySelector(".meter-fill");
    const label = box.querySelector(".acc-strength-text");
    const render = () => {
      const s = strength(input.value);
      box.dataset.level = String(s.level);
      AK.motion.progress(fill, input.value ? Math.max(s.level, 0.4) / 4 : 0);
      label.textContent = s.text;
    };
    input.addEventListener("input", render);
    render();
    return render;
  }

  function bindReveal(button) {
    const input = $(button.dataset.reveal);
    button.addEventListener("click", () => {
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      button.textContent = show ? "Gizle" : "Göster";
      button.setAttribute("aria-pressed", String(show));
      input.focus();
    });
  }

  function hidePasswords() {
    for (const button of document.querySelectorAll("[data-reveal]")) {
      const input = $(button.dataset.reveal);
      input.value = "";
      input.type = "password";
      button.textContent = "Göster";
      button.setAttribute("aria-pressed", "false");
      input.dispatchEvent(new Event("input"));
    }
  }

  /* ---------- görünümler ---------- */

  function showPane(next, focus = true) {
    pane = next;
    for (const id of new Set(Object.values(PANES))) $(id).hidden = id !== PANES[next];
    if (next === "signin" || next === "signup") {
      for (const [name, tab, form] of [["signin", "tab-signin", "form-signin"], ["signup", "tab-signup", "form-signup"]]) {
        const on = name === next;
        $(tab).setAttribute("aria-selected", String(on));
        $(tab).tabIndex = on ? 0 : -1;
        $(form).hidden = !on;
      }
    }
    $("auth-points").hidden = next !== "signin" && next !== "signup";
    for (const id of ["in-error", "up-error", "fg-error", "rs-error", "cf-error"]) setError(id, "");
    if (!focus) return;
    const target = { signin: "in-email", signup: "up-email", forgot: "fg-email", reset: "rs-code", confirm: "h-confirm" }[next];
    $(target).focus();
  }

  function renderSync() {
    const s = state;
    const badge = $("sync-badge");
    let tone = "success";
    let label = "Eşit";
    let desc = "Bu cihazdaki kelimeler hesabındakilerle aynı.";
    if (s.status === "syncing") {
      tone = "info"; label = "Eşitleniyor"; desc = "Değişiklikler gönderiliyor ve alınıyor.";
    } else if (s.status === "offline") {
      tone = "warning"; label = "Çevrimdışı"; desc = s.message || "Sunucuya ulaşılamıyor.";
    } else if (s.status === "error") {
      tone = "danger"; label = "Eşitlenemedi"; desc = s.message || "Eşitleme tamamlanamadı.";
    } else if (s.pending > 0) {
      tone = "warning"; label = "Bekleyen değişiklik var"; desc = "Birkaç saniye içinde kendiliğinden gönderilir.";
    } else if (!s.lastSyncAt) {
      tone = "muted"; label = "Henüz eşitlenmedi"; desc = "İlk eşitleme başlamak üzere.";
    } else if (s.message) {
      tone = "warning"; label = "Eşit, bir uyarıyla"; desc = s.message;
    }
    badge.className = `badge badge-dot badge-${tone}`;
    badge.textContent = label;
    $("sync-desc").textContent = desc;
    $("sync-last").textContent = ago(s.lastSyncAt);
    $("sync-pending").textContent = String(s.pending || 0);
    $("sync-words").textContent = localWords.toLocaleString("tr-TR");
    if ($("sync-now").getAttribute("aria-busy") !== "true") $("sync-now").disabled = s.status === "syncing";
  }

  function render() {
    if (!state) return;
    let view = "auth";
    if (!state.configured) view = "setup";
    else if (state.signedIn && state.merge) view = "merge";
    else if (state.signedIn) view = "account";

    for (const name of VIEWS) $(`view-${name}`).hidden = name !== view;
    document.body.toggleAttribute("data-gated", Boolean(state.gate));

    const notice = $("notice");
    const note = view === "auth" && state.message ? state.message : "";
    notice.textContent = note;
    notice.hidden = !note;

    if (view === "setup") {
      $("lead").textContent = "Hesap ve bulut eşitleme isteğe bağlıdır ve kendi Supabase projene bağlanarak çalışır.";
      $("setup-problem").textContent = state.problem || "";
      $("setup-problem").hidden = !state.problem;
    } else if (view === "auth") {
      $("lead").textContent = state.requireAccount
        ? "Kelime kaydetmek ve çalışmak için giriş yap. Kelime defterin ve ilerlemen hesabına bağlanır; başka bir cihazda aynı hesapla kaldığın yerden sürdürürsün."
        : "Hesap isteğe bağlıdır. Giriş yaparsan kelime defterin ve ilerlemen hesabına bağlanır; başka bir cihazda aynı hesapla kaldığın yerden sürdürürsün.";
      $("local-count").textContent = localWords > 0
        ? `Bu cihazda ${plural(localWords, "kelime")} var. Giriş yaptığında hesabına eklenir; hiçbiri silinmez.`
        : "Kelimelerin ve öğrenme puanların hesabında saklanır.";
      if (shownView !== "auth") showPane(pane, shownView !== "");
    } else if (view === "merge") {
      $("lead").textContent = "Giriş yapıldı. Devam etmeden önce bu cihazdaki kelimelerle hesabındakiler birleştirilecek.";
      AK.motion.count($("mg-local"), state.merge.local);
      AK.motion.count($("mg-remote"), state.merge.remote);
      $("mg-text").textContent = `Bu cihazda ${plural(state.merge.local, "kelime")}, hesabında ${plural(state.merge.remote, "kelime")} var — birleştirilecek.`;
      if (shownView !== "merge") $("h-merge").focus();
    } else {
      $("lead").textContent = "Kelime defterin ve ilerlemen bu hesaba bağlı; aynı hesapla giriş yaptığın her cihazda aynı veriyi görürsün.";
      $("me-email").textContent = state.email;
      renderSync();
    }
    if (view !== shownView && view !== "loading") hidePasswords();
    shownView = view;
  }

  async function refresh() {
    const res = await ask({ type: "cloudStatus" });
    // Worker yanıt vermiyorsa (ya da eski bir sürümse) sayfa "bağlanmadı" görünümünde kalır.
    state = res.ok && res.state ? res.state : { configured: false, problem: res.code === "unreachable" ? res.error : "" };
    render();
  }

  function entered(res) {
    hidePasswords();
    if (res.merge) return refresh();
    AK.toast("Giriş yapıldı. Kelimelerin eşitleniyor.");
    return refresh();
  }

  /* ---------- pencereler ---------- */

  function openDialog(build) {
    return new Promise((resolve) => {
      const dlg = AK.el("dialog", "dialog acc-dialog");
      let result = null;
      const close = (value) => {
        result = value;
        dlg.close();
      };
      build(dlg, close);
      dlg.addEventListener("click", (e) => {
        if (e.target === dlg) dlg.close();
      });
      dlg.addEventListener("close", () => {
        dlg.remove();
        resolve(result);
      });
      document.body.append(dlg);
      dlg.showModal();
    });
  }

  function signOutDialog() {
    return openDialog((dlg, close) => {
      const title = AK.el("h2", "", "Çıkış yap");
      title.id = "acc-dlg-title";
      dlg.setAttribute("aria-labelledby", title.id);
      const form = AK.el("form");
      form.noValidate = true;
      const set = AK.el("fieldset", "acc-choice");
      set.append(AK.el("legend", "", "Bu cihazdaki kelimeler ne olsun?"));
      const option = (value, head, sub, checked) => {
        const label = AK.el("label");
        const input = AK.el("input");
        input.type = "radio";
        input.name = "local";
        input.value = value;
        input.checked = checked;
        const textBox = AK.el("span");
        textBox.append(AK.el("strong", "", head), AK.el("small", "", sub));
        label.append(input, textBox);
        return label;
      };
      set.append(
        option("keep", "Bu cihazda tut", "Kelimeler bu tarayıcıda kalır. Yeniden giriş yapınca hesabınla birleştirilir.", true),
        option("wipe", "Bu cihazdan sil", "Kelimeler bu tarayıcıdan silinir; hesabındaki kopyaya dokunulmaz. Ortak bilgisayar için uygun.", false)
      );
      const actions = AK.el("div", "dialog-actions");
      const cancel = AK.el("button", "btn", "Vazgeç");
      cancel.type = "button";
      const ok = AK.el("button", "btn btn-primary", "Çıkış yap");
      ok.type = "submit";
      actions.append(cancel, ok);
      form.append(set, actions);
      cancel.addEventListener("click", () => close(null));
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        close({ keepLocal: form.elements.local.value !== "wipe" });
      });
      dlg.append(title, AK.el("p", "", `${state.email} hesabından çıkacaksın. Hesabındaki kelimeler sunucuda durmaya devam eder.`), form);
    });
  }

  function deleteDialog() {
    return openDialog((dlg, close) => {
      const title = AK.el("h2", "", "Hesabımı ve verilerimi sil");
      title.id = "acc-dlg-title";
      dlg.setAttribute("aria-labelledby", title.id);
      const form = AK.el("form");
      form.noValidate = true;

      // Şifre yöneticileri için gizli kullanıcı adı alanı
      const user = AK.el("input", "visually-hidden");
      user.type = "email";
      user.autocomplete = "username";
      user.value = state.email;
      user.tabIndex = -1;
      user.readOnly = true;
      user.setAttribute("aria-hidden", "true");

      const field = AK.el("div", "acc-field");
      const label = AK.el("label", "", "Onaylamak için şifreni yaz");
      label.htmlFor = "del-password";
      const input = AK.el("input", "field");
      input.id = "del-password";
      input.type = "password";
      input.autocomplete = "current-password";
      input.required = true;
      field.append(label, input);

      const check = AK.el("label", "acc-check");
      const box = AK.el("input");
      box.type = "checkbox";
      box.checked = true;
      check.append(box, AK.el("span", "", "Bu cihazdaki kelimeleri de sil"));

      const error = AK.el("p", "acc-error");
      error.id = "del-error";
      error.setAttribute("role", "alert");
      error.hidden = true;

      const actions = AK.el("div", "dialog-actions");
      const cancel = AK.el("button", "btn", "Vazgeç");
      cancel.type = "button";
      const ok = AK.el("button", "btn btn-danger btn-solid", "Kalıcı olarak sil");
      ok.type = "submit";
      actions.append(cancel, ok);
      form.append(user, field, check, error, actions);

      cancel.addEventListener("click", () => close(null));
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        if (!input.value) {
          setError("del-error", "Şifreni yaz.", input);
          return;
        }
        busy(ok, async () => {
          const res = await ask({ type: "authDeleteAccount", password: input.value, keepLocal: !box.checked });
          input.value = "";
          if (res.ok) return close(true);
          setError("del-error", res.error || "Hesap silinemedi.", input);
        });
      });
      dlg.append(
        title,
        AK.el("p", "", `${state.email} hesabı, sunucudaki bütün kelimelerin ve ilerlemen kalıcı olarak silinir. Bu işlem geri alınamaz.`),
        form
      );
      setTimeout(() => cancel.focus(), 0);
    });
  }

  /* ---------- olaylar ---------- */

  function bind() {
    for (const button of document.querySelectorAll("[data-reveal]")) bindReveal(button);
    bindStrength("up-password", "up-strength");
    bindStrength("rs-password", "rs-strength");

    const tabs = [$("tab-signin"), $("tab-signup")];
    for (const tab of tabs) {
      const name = tab.id.slice(4);
      tab.addEventListener("click", () => showPane(name, false));
      tab.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        e.preventDefault();
        const other = tabs[1 - tabs.indexOf(tab)];
        showPane(other.id.slice(4), false);
        other.focus();
      });
    }
    for (const back of document.querySelectorAll("[data-back]")) back.addEventListener("click", () => showPane("signin"));

    $("form-signin").addEventListener("submit", (e) => {
      e.preventDefault();
      const email = emailOf($("in-email"));
      const password = $("in-password").value;
      if (!looksLikeEmail(email)) return setError("in-error", "Geçerli bir e-posta adresi yaz.", $("in-email"));
      if (!password) return setError("in-error", "Şifreni yaz.", $("in-password"));
      setError("in-error", "");
      busy(e.submitter ?? e.target.querySelector('[type="submit"]'), async () => {
        const res = await ask({ type: "authSignIn", email, password });
        if (res.ok) return entered(res);
        if (res.code === "email-not-confirmed") {
          pendingEmail = email;
          $("cf-email").textContent = email;
          $("cf-existing").hidden = true;
          hidePasswords();
          showPane("confirm");
          setError("cf-error", res.error);
          return;
        }
        setError("in-error", res.error, res.code === "invalid-email" ? $("in-email") : $("in-password"));
      });
    });

    $("form-signup").addEventListener("submit", (e) => {
      e.preventDefault();
      const email = emailOf($("up-email"));
      const password = $("up-password").value;
      if (!looksLikeEmail(email)) return setError("up-error", "Geçerli bir e-posta adresi yaz.", $("up-email"));
      if (password.length < 8) return setError("up-error", "Şifre en az 8 karakter olmalı.", $("up-password"));
      setError("up-error", "");
      busy(e.submitter ?? e.target.querySelector('[type="submit"]'), async () => {
        const res = await ask({ type: "authSignUp", email, password });
        if (!res.ok) {
          setError("up-error", res.error, res.code === "weak-password" ? $("up-password") : $("up-email"));
          return;
        }
        if (res.signedIn) return entered(res);
        pendingEmail = res.email || email;
        $("cf-email").textContent = pendingEmail;
        $("cf-existing").hidden = res.maybeExisting !== true;
        $("in-email").value = pendingEmail;
        hidePasswords();
        showPane("confirm");
      });
    });

    $("to-forgot").addEventListener("click", () => {
      $("fg-email").value = emailOf($("in-email"));
      showPane("forgot");
    });

    $("form-forgot").addEventListener("submit", (e) => {
      e.preventDefault();
      const email = emailOf($("fg-email"));
      if (!looksLikeEmail(email)) return setError("fg-error", "Geçerli bir e-posta adresi yaz.", $("fg-email"));
      setError("fg-error", "");
      busy(e.submitter ?? e.target.querySelector('[type="submit"]'), async () => {
        const res = await ask({ type: "authResetPassword", email });
        if (!res.ok) return setError("fg-error", res.error, $("fg-email"));
        pendingEmail = email;
        $("rs-email").textContent = email;
        $("rs-code").value = "";
        showPane("reset");
      });
    });

    $("form-reset").addEventListener("submit", (e) => {
      e.preventDefault();
      const code = $("rs-code").value.replace(/\s+/g, "");
      const password = $("rs-password").value;
      if (!/^\d{6,10}$/.test(code)) return setError("rs-error", "E-postadaki kodu rakamlarıyla yaz.", $("rs-code"));
      if (password.length < 8) return setError("rs-error", "Şifre en az 8 karakter olmalı.", $("rs-password"));
      setError("rs-error", "");
      busy(e.submitter ?? e.target.querySelector('[type="submit"]'), async () => {
        const res = await ask({ type: "authSetPassword", email: pendingEmail, code, password });
        if (!res.ok) return setError("rs-error", res.error, res.code === "weak-password" ? $("rs-password") : $("rs-code"));
        pane = "signin";
        AK.toast("Şifren değiştirildi.");
        return entered(res);
      });
    });

    $("cf-signin").addEventListener("click", () => {
      $("in-email").value = pendingEmail;
      showPane("signin", false);
      $("in-password").focus();
    });

    $("cf-resend").addEventListener("click", (e) => {
      busy(e.currentTarget, async () => {
        const res = await ask({ type: "authResend", email: pendingEmail });
        if (res.ok) AK.toast("Doğrulama e-postası yeniden gönderildi.");
        else setError("cf-error", res.error);
      });
    });

    $("form-code").addEventListener("submit", (e) => {
      e.preventDefault();
      const code = $("cf-code").value.replace(/\s+/g, "");
      if (!/^\d{6,10}$/.test(code)) return setError("cf-error", "E-postadaki kodu rakamlarıyla yaz.", $("cf-code"));
      setError("cf-error", "");
      busy(e.submitter ?? e.target.querySelector('[type="submit"]'), async () => {
        const res = await ask({ type: "authVerifyCode", email: pendingEmail, code });
        if (!res.ok) return setError("cf-error", res.error, $("cf-code"));
        $("cf-code").value = "";
        pane = "signin";
        return entered(res);
      });
    });

    $("mg-ok").addEventListener("click", (e) => {
      setError("mg-error", "");
      busy(e.currentTarget, async () => {
        const res = await ask({ type: "syncNow", confirmMerge: true });
        await refresh();
        if (res.ok) AK.toast("Kelimeler birleştirildi.");
        else if (state.signedIn && !state.merge) AK.toast(res.error || "Eşitleme tamamlanamadı; yeniden denenecek.", { error: true });
        else setError("mg-error", res.error || "Birleştirme başlatılamadı.");
      });
    });

    $("mg-cancel").addEventListener("click", (e) => {
      busy(e.currentTarget, async () => {
        const res = await ask({ type: "authSignOut", keepLocal: true });
        if (!res.ok) setError("mg-error", res.error);
        pane = "signin";
        await refresh();
      });
    });

    $("sync-now").addEventListener("click", (e) => {
      busy(e.currentTarget, async () => {
        const res = await ask({ type: "syncNow" });
        await refresh();
        if (res.ok) AK.toast("Eşitlendi.");
        else AK.toast(res.error || "Eşitleme tamamlanamadı.", { error: true });
      });
    });

    $("sign-out").addEventListener("click", async () => {
      const choice = await signOutDialog();
      if (!choice) return;
      let res = await ask({ type: "authSignOut", keepLocal: choice.keepLocal });
      if (!res.ok && res.code === "unsynced") {
        const sure = await AK.confirm({
          title: "Eşitlenmemiş değişiklikler var",
          text: [res.error, "Önce internet bağlantını denetleyip “Şimdi eşitle”yi deneyebilirsin."],
          confirmLabel: "Yine de sil ve çık",
          danger: true
        });
        if (!sure) return;
        res = await ask({ type: "authSignOut", keepLocal: false, force: true });
      }
      pane = "signin";
      await refresh();
      if (res.ok) AK.toast(choice.keepLocal ? "Çıkış yapıldı. Kelimelerin bu cihazda duruyor." : "Çıkış yapıldı. Bu cihazdaki kelimeler silindi.");
      else AK.toast(res.error || "Çıkış yapılamadı.", { error: true });
    });

    $("delete-account").addEventListener("click", async () => {
      const done = await deleteDialog();
      if (!done) return;
      pane = "signin";
      await refresh();
      AK.toast("Hesabın ve sunucudaki verilerin silindi.");
    });

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.words) {
        localWords = Array.isArray(changes.words.newValue) ? changes.words.newValue.length : 0;
        render();
      }
      if (changes.cloudState && state?.configured) {
        const next = changes.cloudState.newValue;
        if (next && typeof next === "object") {
          state = next;
          render();
        }
      }
    });
    // "3 dk önce" metni kendiliğinden ilerlesin.
    setInterval(() => {
      if (state?.signedIn && !document.hidden) renderSync();
    }, 30000);
  }

  async function init() {
    bind();
    try {
      const got = await chrome.storage.local.get("words");
      localWords = Array.isArray(got.words) ? got.words.length : 0;
    } catch {
      localWords = 0;
    }
    await refresh();
  }

  init().catch((err) => console.warn("[Altyazı Koçu]", err));
})();
