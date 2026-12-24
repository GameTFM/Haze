/* Haze — install as an app (ChromeOS, Chrome, Edge) and app deep links.
 *
 * ChromeOS installs Haze as a web app straight from Chrome: own window,
 * Launcher icon and a shelf pin. There is no separate installer file, and
 * Chrome 112+ (desktop and ChromeOS) does not need a second service worker —
 * the root worker (sw.js) belongs to the proxy engine.
 *
 * The manifest (manifest.webmanifest) makes Haze installable. This script adds:
 *   - the "Get the app" button on the home screen and its install panel
 *   - beforeinstallprompt / appinstalled handling (native Chrome install screen)
 *   - ?install=1  opens the install panel
 *   - ?open=apps|games|music|ai|...  app shortcuts from the manifest
 */
(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const VIEWS = {
    home: 1, apps: 1, games: 1, music: 1, movies: 1, ai: 1, chat: 1, library: 1, lab: 1, settings: 1, terminal: 1,
  };

  const backdrop = $("hz-get-backdrop");
  const openBtn = $("hz-get-open");
  const closeBtn = $("hz-get-close");
  const installBtn = $("hz-get-install");
  const stateEl = $("hz-get-state");
  const noteEl = $("hz-get-note");
  const stepsEl = $("hz-get-steps");
  const hintEl = $("hz-get-hint");
  const whereEl = $("hz-get-where");
  // A saved single-file copy has no manifest link, so Chrome cannot install it.
  const hasManifest = !!document.querySelector('link[rel="manifest"]');

  const ua = navigator.userAgent || "";
  const isChromeOS = /CrOS/i.test(ua);
  const isChromium = /Chrome\/\d|Chromium\/\d|Edg\//.test(ua) && !/Firefox\/|FxiOS\//.test(ua);
  const modeQueries = ["(display-mode: standalone)", "(display-mode: window-controls-overlay)", "(display-mode: minimal-ui)"]
    .map((q) => (typeof window.matchMedia === "function" ? window.matchMedia(q) : null))
    .filter(Boolean);

  let deferredPrompt = null; // beforeinstallprompt event; Chrome lets us prompt once
  let installed = false;     // appinstalled fired on this page
  let installing = false;
  let usedPrompt = false;    // Chrome's install screen was already shown on this page
  let lastFocus = null;
  function toast(message, ms) {
    const fn = window.hazeOSBridge?.toast || window.hazeToast;
    if (typeof fn === "function") fn(message, ms);
  }

  function isStandalone() {
    return modeQueries.some((mq) => mq.matches) || navigator.standalone === true;
  }
  function isInstalled() {
    return installed || isStandalone();
  }

  function render() {
    const done = isInstalled();
    const ready = !!deferredPrompt && !done;
    if (stateEl) {
      stateEl.textContent = done ? "Installed" : !hasManifest ? "Open the live site" : ready ? "Ready to install" : "Not installed";
      stateEl.dataset.state = done ? "done" : ready ? "ready" : "idle";
    }
    if (installBtn) {
      installBtn.disabled = done || installing || !hasManifest;
      installBtn.textContent = done ? "Haze is installed" : installing ? "Installing…" : "Install Haze app";
    }
    if (openBtn) openBtn.hidden = isStandalone() || !hasManifest;
    if (hintEl) hintEl.hidden = done || ready || installing || usedPrompt || !hasManifest;
    if (noteEl && !hasManifest && !done) noteEl.textContent = "This saved copy cannot be installed. Open Haze from its live site in Chrome to install the app.";
    if (stepsEl) stepsEl.classList.toggle("is-ready", ready);
    if (whereEl) {
      whereEl.textContent = isChromeOS
        ? "This Chromebook is ready."
        : isChromium
          ? "Chrome and Edge on a Chromebook use the same install."
          : "Open this page in Chrome on your Chromebook to install.";
    }
  }

  /* ---- install panel ---- */

  function open() {
    if (!backdrop) return;
    if (backdrop.hidden) lastFocus = document.activeElement;
    render();
    backdrop.hidden = false;
    (deferredPrompt ? installBtn : closeBtn)?.focus?.();
  }

  function close() {
    if (!backdrop || backdrop.hidden) return;
    backdrop.hidden = true;
    if (lastFocus && typeof lastFocus.focus === "function") lastFocus.focus();
    lastFocus = null;
  }

  openBtn?.addEventListener("click", open);
  closeBtn?.addEventListener("click", close);
  backdrop?.addEventListener("click", (event) => {
    if (event.target === backdrop) close();
  });
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape" && backdrop && !backdrop.hidden) {
        event.preventDefault();
        close();
      }
    },
    true
  );

  installBtn?.addEventListener("click", async () => {
    if (isInstalled() || installing || !hasManifest) return;
    if (!deferredPrompt) {
      if (hintEl) hintEl.hidden = false;
      if (noteEl) noteEl.textContent = "Use the Install icon in Chrome's address bar.";
      return;
    }
    const promptEvent = deferredPrompt;
    deferredPrompt = null; // a beforeinstallprompt event can only be used once
    installing = true;
    usedPrompt = true;
    if (noteEl) noteEl.textContent = "";
    render();
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      installing = false;
      if (choice?.outcome === "accepted") {
        if (noteEl) noteEl.textContent = "Check your Launcher or shelf for Haze.";
        render();
      } else {
        if (noteEl) noteEl.textContent = "Install canceled. You can install again any time.";
        render();
      }
    } catch {
      installing = false;
      if (noteEl) noteEl.textContent = "Chrome could not open the install screen. Use the Install icon in the address bar.";
      render();
    }
  });

  /* ---- browser install events ---- */

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredPrompt = event;
    render();
  });

  window.addEventListener("appinstalled", () => {
    installed = true;
    installing = false;
    deferredPrompt = null;
    if (noteEl) noteEl.textContent = "Haze is in your apps now.";
    render();
    toast("Haze is now an app on this device");
    // the home pill may have just moved (standalone hides it); paint busy views too
    document.dispatchEvent(new CustomEvent("haze:app-installed"));
  });

  modeQueries.forEach((mq) => {
    if (typeof mq.addEventListener === "function") mq.addEventListener("change", render);
    else if (typeof mq.addListener === "function") mq.addListener(render);
  });

  /* ---- deep links: ?install=1 and ?open=apps|games|music|ai|... ---- */

  function applyOpenView(view) {
    if (!view || !VIEWS[view]) return false;
    if (typeof window.hazeGo !== "function") return false;
    try {
      window.hazeGo(view);
    } catch {}
    return true;
  }

  function cleanUrl(remove) {
    try {
      const params = new URLSearchParams(location.search);
      remove.forEach((key) => params.delete(key));
      const rest = params.toString();
      history.replaceState(null, "", location.pathname + (rest ? "?" + rest : "") + location.hash);
    } catch {}
  }

  function readDeepLinks() {
    let params;
    try {
      params = new URLSearchParams(location.search);
    } catch {
      return;
    }
    const remove = [];
    const view = params.get("open");
    if (view && VIEWS[view] && applyOpenView(view)) remove.push("open");
    if (params.get("install") === "1") {
      remove.push("install");
      open();
    }
    if (remove.length) cleanUrl(remove);
  }

  let tries = 0;
  function deepLinkTick() {
    tries++;
    const ready = typeof window.hazeGo === "function";
    if (ready || tries > 200) {
      readDeepLinks();
      return;
    }
    setTimeout(deepLinkTick, 50);
  }

  render();
  deepLinkTick();

  window.hazeInstall = {
    open,
    close,
    state: () => ({
      installed: isInstalled(),
      standalone: isStandalone(),
      installable: hasManifest,
      canInstall: !!deferredPrompt && !isInstalled(),
      installing,
      chromeOS: isChromeOS,
      visible: !!backdrop && !backdrop.hidden,
    }),
  };
})();
