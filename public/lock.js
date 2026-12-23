/* ==========================================================================
   Haze — optional password lock
   --------------------------------------------------------------------------
   An optional passcode screen for Haze itself. When a password is set and
   the lock is on, Haze shows a lock screen when it opens
   (once per browser session) and whenever "Lock now" is pressed.

   How it is stored: a random salt and the SHA-256 hash of the password live
   in localStorage under "haze-lock-v1". The password itself is never stored.
   This is a local screen lock for this browser only. It does not encrypt
   files, history or tabs, and anyone with access to this browser's developer
   tools can bypass it. "Forgot password?" wipes Haze's local data instead.
   ========================================================================== */

(function initLock() {
  "use strict";
  if (window.hazeLock) return;

  const KEY = "haze-lock-v1";
  const SESSION_KEY = "haze-lock-session";
  const MIN_LENGTH = 4;

  let overlay = null;
  let card = null;
  let input = null;
  let errEl = null;
  let locked = false;

  /* ---------------- storage ---------------- */

  function readRecord() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return null;
      const rec = JSON.parse(raw);
      if (!rec || typeof rec !== "object" || !rec.hash || !rec.salt) return null;
      return rec;
    } catch {
      return null;
    }
  }

  function writeRecord(rec) {
    try {
      localStorage.setItem(KEY, JSON.stringify(rec));
      return true;
    } catch {
      return false;
    }
  }

  function clearRecord() {
    try {
      localStorage.removeItem(KEY);
    } catch {}
  }

  function toast(message) {
    window.hazeToast?.(message);
  }

  const toHex = (buffer) => Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, "0")).join("");

  function randomSalt() {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  async function hashPassword(password, salt) {
    if (!window.crypto?.subtle) throw new Error("Web Crypto is not available on this page. Open Haze over HTTPS or localhost.");
    const data = new TextEncoder().encode(salt + ":" + password);
    const digest = await crypto.subtle.digest("SHA-256", data);
    return toHex(digest);
  }

  /* ---------------- lock overlay ---------------- */

  function buildOverlay() {
    if (overlay) return;
    overlay = document.createElement("div");
    overlay.id = "hz-lock";
    overlay.className = "hz-lock";
    overlay.hidden = true;

    card = document.createElement("div");
    card.className = "hz-lock-card";
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");
    card.setAttribute("aria-label", "Haze is locked");

    const mark = document.createElement("span");
    mark.className = "hz-lock-mark";
    mark.textContent = "Haze";

    const title = document.createElement("h2");
    title.textContent = "Haze is locked";

    const sub = document.createElement("p");
    sub.textContent = "Enter your password to continue.";

    const form = document.createElement("form");
    form.className = "hz-lock-form";
    form.autocomplete = "off";

    input = document.createElement("input");
    input.type = "password";
    input.className = "hz-lock-input";
    input.id = "hz-lock-input";
    input.placeholder = "Password";
    input.setAttribute("aria-label", "Password");
    input.autocomplete = "current-password";
    input.maxLength = 128;

    const submit = document.createElement("button");
    submit.type = "submit";
    submit.className = "hz-lock-submit";
    submit.textContent = "Unlock";

    form.append(input, submit);

    errEl = document.createElement("p");
    errEl.className = "hz-lock-err";
    errEl.id = "hz-lock-err";
    errEl.setAttribute("aria-live", "assertive");

    const forgot = document.createElement("button");
    forgot.type = "button";
    forgot.className = "hz-lock-forgot";
    forgot.id = "hz-lock-forgot";
    forgot.textContent = "Forgot password? Wipe Haze data on this device";
    forgot.addEventListener("click", () => {
      try {
        localStorage.clear();
        sessionStorage.clear();
      } catch {}
      try {
        window.location.reload();
      } catch {}
    });

    const note = document.createElement("p");
    note.className = "hz-lock-note";
    note.textContent = "This is a local screen lock for this browser. It does not encrypt your data.";

    card.append(mark, title, sub, form, errEl, forgot, note);
    overlay.appendChild(card);
    document.body.appendChild(overlay);

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const rec = readRecord();
      if (!rec) {
        hideOverlay();
        return;
      }
      const attempt = input.value;
      if (!attempt) {
        errEl.textContent = "Type your password.";
        input.focus();
        return;
      }
      try {
        const hash = await hashPassword(attempt, rec.salt);
        if (hash !== rec.hash) {
          errEl.textContent = "Wrong password. Try again.";
          card.classList.remove("is-shake");
          void card.offsetWidth;
          card.classList.add("is-shake");
          input.select();
          return;
        }
      } catch (err) {
        errEl.textContent = err && err.message ? err.message : "Could not check the password.";
        return;
      }
      input.value = "";
      errEl.textContent = "";
      try {
        sessionStorage.setItem(SESSION_KEY, "1");
      } catch {}
      hideOverlay();
      toast("Unlocked");
    });
  }

  function showOverlay() {
    buildOverlay();
    locked = true;
    overlay.hidden = false;
    document.documentElement.classList.add("haze-locked");
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch {}
    errEl.textContent = "";
    input.value = "";
    setTimeout(() => input.focus({ preventScroll: true }), 40);
  }

  function hideOverlay() {
    locked = false;
    if (overlay) overlay.hidden = true;
    document.documentElement.classList.remove("haze-locked");
  }

  function lock() {
    const rec = readRecord();
    if (!rec) {
      toast("Set a password in Settings → Privacy & data first");
      return false;
    }
    showOverlay();
    return true;
  }

  function isLocked() {
    return locked;
  }

  /* ---------------- settings card ---------------- */

  function settingsHost() {
    return document.getElementById("lock-card");
  }

  let statusEl = null;
  let toggleEl = null;
  let newInput = null;
  let confirmInput = null;
  let saveBtn = null;
  let nowBtn = null;
  let clearBtn = null;

  function paintSettings() {
    if (!statusEl) return;
    const rec = readRecord();
    if (!rec) {
      statusEl.textContent = "No password set. The lock is off.";
      if (toggleEl) toggleEl.checked = false;
      if (clearBtn) clearBtn.hidden = true;
      if (nowBtn) nowBtn.textContent = "Lock now";
      return;
    }
    const on = !!rec.enabled && rec.onStart !== false;
    statusEl.textContent = on
      ? "Password set. Haze locks when it opens (once per browser session, and with Lock now)."
      : "Password set, but the lock is off. Turn on “Lock when Haze opens” or press Lock now.";
    if (toggleEl) toggleEl.checked = on;
    if (clearBtn) clearBtn.hidden = false;
  }

  function wireSettings() {
    const host = settingsHost();
    if (!host) return;
    statusEl = document.getElementById("lock-status");
    toggleEl = document.getElementById("lock-enabled-toggle");
    newInput = document.getElementById("lock-new");
    confirmInput = document.getElementById("lock-confirm");
    saveBtn = document.getElementById("lock-save");
    nowBtn = document.getElementById("lock-now");
    clearBtn = document.getElementById("lock-clear");

    saveBtn?.addEventListener("click", async () => {
      const pw = newInput.value;
      const again = confirmInput.value;
      if (pw.length < MIN_LENGTH) {
        statusEl.textContent = "Use at least " + MIN_LENGTH + " characters.";
        newInput.focus();
        return;
      }
      if (pw !== again) {
        statusEl.textContent = "The two passwords do not match.";
        confirmInput.focus();
        return;
      }
      try {
        const salt = randomSalt();
        const hash = await hashPassword(pw, salt);
        const ok = writeRecord({ enabled: true, onStart: true, salt, hash, v: 1 });
        if (!ok) {
          statusEl.textContent = "Could not save the password — browser storage is full or blocked.";
          return;
        }
        try {
          sessionStorage.setItem(SESSION_KEY, "1");
        } catch {}
        newInput.value = "";
        confirmInput.value = "";
        paintSettings();
        toast("Password set. Haze will lock when it opens next time.");
      } catch (err) {
        statusEl.textContent = err && err.message ? err.message : "Could not set the password.";
      }
    });

    toggleEl?.addEventListener("change", () => {
      const rec = readRecord();
      if (!rec) {
        toggleEl.checked = false;
        statusEl.textContent = "Set a password first.";
        toast("Set a password first");
        return;
      }
      rec.enabled = toggleEl.checked;
      rec.onStart = toggleEl.checked;
      writeRecord(rec);
      if (toggleEl.checked) {
        try {
          sessionStorage.removeItem(SESSION_KEY);
        } catch {}
      }
      paintSettings();
      toast(toggleEl.checked ? "Lock when Haze opens: on" : "Lock when Haze opens: off");
    });

    nowBtn?.addEventListener("click", () => {
      const rec = readRecord();
      if (!rec) {
        statusEl.textContent = "Set a password first.";
        toast("Set a password first");
        newInput?.focus();
        return;
      }
      lock();
    });

    clearBtn?.addEventListener("click", () => {
      clearRecord();
      try {
        sessionStorage.removeItem(SESSION_KEY);
      } catch {}
      paintSettings();
      toast("Password removed");
    });

    paintSettings();
  }

  /* ---------------- keep shortcuts out while locked ---------------- */

  window.addEventListener(
    "keydown",
    (event) => {
      if (!locked) return;
      const target = event.target;
      if (target && overlay && overlay.contains(target)) return;
      event.stopPropagation();
      if (event.key !== "Tab") event.preventDefault();
    },
    true
  );

  /* ---------------- start ---------------- */

  function start() {
    buildOverlay();
    wireSettings();
    const rec = readRecord();
    if (!rec || !rec.enabled || rec.onStart === false) return;
    let unlockedThisSession = false;
    try {
      unlockedThisSession = sessionStorage.getItem(SESSION_KEY) === "1";
    } catch {}
    if (!unlockedThisSession) showOverlay();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();

  window.hazeLock = {
    lock,
    isLocked,
    hasPassword: () => !!readRecord(),
  };
})();
