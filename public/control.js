/* ==========================================================================
   haze control — performance + customization panel
   --------------------------------------------------------------------------
   A real GX-style surface. Every number comes from the browser: frames from
   requestAnimationFrame, heap from performance.memory when exposed, storage
   from navigator.storage, latency from a measured fetch, proxy status from the
   live controller, and tabs from window.hazeBrowser. Nothing is fabricated.
   ========================================================================== */

(() => {
  "use strict";
  if (window.hazeControl) return;

  const $ = (id, host = document) => {
    const key = String(id || "").replace(/^#/, "");
    return host.getElementById ? host.getElementById(key) : document.getElementById(key);
  };
  const qs = (sel, host = document) => host.querySelector(sel);
  const qsa = (sel, host = document) => [...host.querySelectorAll(sel)];
  const esc = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const prefs = () => {
    try {
      return window.hazePro?.prefs?.() || JSON.parse(localStorage.getItem("haze-settings") || "{}");
    } catch {
      return {};
    }
  };
  const setPrefs = (patch) => {
    try {
      window.hazePro?.set?.(patch);
    } catch {}
  };
  const toast = (message, ms) => {
    try {
      window.hazePro?.toast?.(message, ms);
    } catch {}
  };
  const browser = () => window.hazeBrowser || null;
  const fmtBytes = (n) => {
    const v = Number(n) || 0;
    if (v < 1024) return v + " B";
    if (v < 1048576) return (v / 1024).toFixed(1) + " KB";
    if (v < 1073741824) return (v / 1048576).toFixed(1) + " MB";
    return (v / 1073741824).toFixed(2) + " GB";
  };

  /* ------------------------------------------------------------------------
     live frame meter
     ------------------------------------------------------------------------ */

  let fps = 60;
  let frames = 0;
  let fpsMark = performance.now();
  (function loop() {
    requestAnimationFrame(function tick(now) {
      frames++;
      if (now - fpsMark >= 1000) {
        fps = Math.round((frames * 1000) / (now - fpsMark));
        frames = 0;
        fpsMark = now;
      }
      requestAnimationFrame(tick);
    });
  })();

  let storage = { usage: 0, quota: 0 };
  let latency = 0;
  let measuring = false;
  async function measure() {
    if (measuring) return;
    measuring = true;
    const started = performance.now();
    try {
      await fetch("/favicon.svg?ping=" + Date.now(), { cache: "no-store", mode: "no-cors" });
      latency = Math.max(1, Math.round(performance.now() - started));
    } catch {
      latency = 0;
    }
    try {
      const estimate = await navigator.storage?.estimate?.();
      if (estimate) storage = { usage: estimate.usage || 0, quota: estimate.quota || 0 };
    } catch {}
    measuring = false;
    paintStats();
  }

  function proxyStatus() {
    const live = window.$haze;
    const settings = prefs();
    if (live?.ready) return { label: "ready", tone: "ok" };
    if (live?.initError) return { label: "offline", tone: "bad" };
    if (settings.proxyEngine && !["scramjet", "ultraviolet"].includes(settings.proxyEngine)) {
      return { label: "external", tone: "warn" };
    }
    return { label: "starting", tone: "warn" };
  }

  /* ------------------------------------------------------------------------
     panel
     ------------------------------------------------------------------------ */

  const root = document.createElement("div");
  root.id = "hz-gx";
  root.className = "hz-gx";
  root.hidden = true;
  root.innerHTML =
    '<div class="hz-gx-scrim" data-gx-close></div>' +
    '<aside class="hz-gx-panel" role="dialog" aria-modal="true" aria-labelledby="hz-gx-title" tabindex="-1">' +
    '<header class="hz-gx-head">' +
    '<div class="hz-gx-brand"><span class="hz-gx-mark">haze</span><span class="hz-gx-tag">CONTROL</span></div>' +
    '<div class="hz-gx-head-copy"><h2 id="hz-gx-title">Performance &amp; customization</h2><p>Live measurements, not decoration.</p></div>' +
    '<button class="hz-gx-x" type="button" data-gx-close aria-label="Close control centre">×</button>' +
    "</header>" +
    '<div class="hz-gx-scroll">' +
    '<section class="hz-gx-sec hz-gx-stats-sec">' +
    '<div class="hz-gx-sec-head"><h3>Live session</h3><span id="hz-gx-live" class="hz-gx-live"><i></i> live</span></div>' +
    '<div class="hz-gx-stats">' +
    '<div class="hz-gx-stat"><span>Frames</span><b id="hz-gx-fps">—</b><small>requestAnimationFrame</small></div>' +
    '<div class="hz-gx-stat"><span>Proxy</span><b id="hz-gx-proxy">—</b><small id="hz-gx-engine">engine</small></div>' +
    '<div class="hz-gx-stat"><span>Tabs</span><b id="hz-gx-tabs">—</b><small>open now</small></div>' +
    '<div class="hz-gx-stat"><span>Origin latency</span><b id="hz-gx-latency">—</b><small>real fetch</small></div>' +
    '<div class="hz-gx-stat"><span>JS heap</span><b id="hz-gx-heap">—</b><small>if exposed</small></div>' +
    '<div class="hz-gx-stat"><span>Storage</span><b id="hz-gx-storage">—</b><small>navigator.storage</small></div>' +
    "</div>" +
    '<div class="hz-gx-meter"><i id="hz-gx-storage-bar"></i></div>' +
    "</section>" +
    '<section class="hz-gx-sec">' +
    '<div class="hz-gx-sec-head"><h3>Connection</h3><button type="button" class="hz-gx-mini" id="hz-gx-measure">Measure</button></div>' +
    '<div class="hz-gx-kv"><div><span>Status</span><b id="hz-gx-conn-state">—</b></div>' +
    '<div><span>Engine</span><b id="hz-gx-conn-engine">—</b></div>' +
    '<div><span>Transport</span><b id="hz-gx-conn-wisp">—</b></div>' +
    '<div><span>Service worker</span><b id="hz-gx-conn-sw">—</b></div>' +
    '<div><span>Network</span><b id="hz-gx-conn-net">—</b></div></div>' +
    "</section>" +
    '<section class="hz-gx-sec">' +
    '<div class="hz-gx-sec-head"><h3>Tabs</h3><button type="button" class="hz-gx-mini" id="hz-gx-newtab">+ New</button></div>' +
    '<div class="hz-gx-tabs" id="hz-gx-tab-list"></div>' +
    "</section>" +
    '<section class="hz-gx-sec">' +
    '<div class="hz-gx-sec-head"><h3>Quick tuning</h3><span>saved</span></div>' +
    '<label class="hz-gx-range"><span>Glow intensity</span><b id="hz-gx-glow-value">50%</b><input id="hz-gx-glow" type="range" min="0" max="100" step="5" value="50" /></label>' +
    '<label class="hz-gx-field"><span>Motion speed</span><select id="hz-gx-motion"><option value="normal">Normal</option><option value="fast">Fast</option><option value="slow">Slow</option></select></label>' +
    '<div class="hz-gx-toggles">' +
    '<button type="button" class="hz-gx-toggle" data-gx-pref="reducedMotion"><span><b>Reduced motion</b><small>No transitions or ambient movement.</small></span><i></i></button>' +
    '<button type="button" class="hz-gx-toggle" data-gx-pref="performanceMode"><span><b>Performance mode</b><small>Fewer blurs, no background effects.</small></span><i></i></button>' +
    '<button type="button" class="hz-gx-toggle" data-gx-pref="soundEffects"><span><b>Interface sounds</b><small>A quiet click on controls.</small></span><i></i></button>' +
    "</div>" +
    "</section>" +
    '<section class="hz-gx-sec">' +
    '<div class="hz-gx-sec-head"><h3>Theme deck</h3><span id="hz-gx-theme-name">—</span></div>' +
    '<div class="hz-gx-themes" id="hz-gx-themes"></div>' +
    "</section>" +
    '<section class="hz-gx-sec">' +
    '<div class="hz-gx-sec-head"><h3>Maintenance</h3><span>local</span></div>' +
    '<div class="hz-gx-actions">' +
    '<button type="button" data-gx-action="cache">Clear cache</button>' +
    '<button type="button" data-gx-action="settings">All settings</button>' +
    '<button type="button" data-gx-action="history">History</button>' +
    '<button type="button" data-gx-action="downloads">Downloads</button>' +
    '<button type="button" data-gx-action="lock">Lock Haze</button>' +
    '<button type="button" data-gx-action="reload" class="danger">Reconnect Haze</button>' +
    "</div>" +
    '<p class="hz-gx-note">CPU, RAM and bandwidth are not available to web pages, so they are absent here. Origin latency measures this deployment, not the Wisp tunnel.</p>' +
    "</section>" +
    "</div>" +
    '<footer class="hz-gx-foot"><span>Haze</span><span>Alt C</span><span id="hz-gx-size">—</span></footer>' +
    "</aside>";
  document.body.appendChild(root);
  const panel = qs(".hz-gx-panel", root);

  let lastFocus = null;
  let tickTimer = 0;

  function paintStats() {
    const fpsEl = $("#hz-gx-fps");
    if (fpsEl) fpsEl.textContent = fps + " fps";
    const proxy = proxyStatus();
    const proxyEl = $("#hz-gx-proxy");
    if (proxyEl) {
      proxyEl.textContent = proxy.label;
      proxyEl.dataset.tone = proxy.tone;
    }
    const engineEl = $("#hz-gx-engine");
    if (engineEl) engineEl.textContent = prefs().proxyEngine || "scramjet";
    const tabsEl = $("#hz-gx-tabs");
    if (tabsEl) tabsEl.textContent = String(browser()?.tabs?.().length || 0);
    const lat = $("#hz-gx-latency");
    if (lat) lat.textContent = latency ? latency + " ms" : "—";
    const heap = $("#hz-gx-heap");
    if (heap) {
      const mem = performance.memory;
      heap.textContent = mem?.usedJSHeapSize ? (mem.usedJSHeapSize / 1048576).toFixed(1) + " MB" : "not exposed";
    }
    const storageEl = $("#hz-gx-storage");
    if (storageEl) storageEl.textContent = storage.usage ? fmtBytes(storage.usage) : "—";
    const bar = $("#hz-gx-storage-bar");
    if (bar) bar.style.width = storage.quota ? Math.min(100, (storage.usage / storage.quota) * 100) + "%" : "0%";
    const size = $("#hz-gx-size");
    if (size) size.textContent = innerWidth + " × " + innerHeight;
    const state = $("#hz-gx-conn-state");
    if (state) state.textContent = proxy.label;
    const cEngine = $("#hz-gx-conn-engine");
    if (cEngine) cEngine.textContent = prefs().proxyEngine || "scramjet";
    const wisp = $("#hz-gx-conn-wisp");
    if (wisp) {
      let value = "";
      try {
        value = localStorage.getItem("haze-wisp-url") || "";
      } catch {}
      wisp.textContent = value || window.__HAZE_WISP_URL || "mercure demo exit";
    }
    const sw = $("#hz-gx-conn-sw");
    if (sw) sw.textContent = navigator.serviceWorker?.controller ? "active" : "not controlling";
    const net = $("#hz-gx-conn-net");
    if (net) {
      const connection = navigator.connection;
      net.textContent = navigator.onLine
        ? "online" + (connection?.effectiveType ? " · " + connection.effectiveType : "")
        : "offline";
    }
    paintTabs();
    paintThemes();
    paintToggles();
  }

  function paintTabs() {
    const host = $("#hz-gx-tab-list");
    if (!host) return;
    const list = browser()?.tabs?.() || [];
    host.textContent = "";
    if (!list.length) {
      host.innerHTML = '<p class="hz-gx-empty">No tabs open.</p>';
      return;
    }
    for (const tab of list) {
      const row = document.createElement("div");
      row.className = "hz-gx-tab" + (browser()?.active?.()?.id === tab.id ? " is-active" : "");
      row.innerHTML =
        '<span class="hz-gx-tab-kind">' + (tab.kind === "url" ? "↗" : "⌂") + "</span>" +
        '<div><b>' + esc(tab.label || tab.url || "tab") + "</b><small>" + esc(tab.kind === "url" ? tab.url : "haze://" + (tab.view || "home")) + "</small></div>" +
        '<button type="button" data-gx-tab="' + tab.id + '" title="Focus tab">Open</button>' +
        '<button type="button" data-gx-tab-close="' + tab.id + '" class="danger" title="Close tab">×</button>';
      host.appendChild(row);
    }
  }

  function paintThemes() {
    const host = $("#hz-gx-themes");
    if (!host) return;
    const themes = window.hazeTheme?.list || window.hazeSettingsBridge?.themes || [];
    const current = window.hazeTheme?.current?.() || document.documentElement.dataset.theme;
    host.textContent = "";
    for (const theme of themes.slice(0, 12)) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "hz-gx-theme" + (theme.id === current ? " is-active" : "");
      button.title = theme.label;
      button.dataset.gxTheme = theme.id;
      button.innerHTML = '<i style="background:linear-gradient(135deg,' + theme.from + "," + theme.to + ')"></i><span>' + esc(theme.label) + "</span>";
      button.addEventListener("click", () => {
        window.hazeTheme?.apply?.(theme.id);
        paintThemes();
      });
      host.appendChild(button);
    }
    const name = $("#hz-gx-theme-name");
    if (name) {
      const found = themes.find((t) => t.id === current);
      name.textContent = found?.label || current || "custom";
    }
  }

  const TOGGLE_KEYS = ["reducedMotion", "performanceMode", "soundEffects"];
  function paintToggles() {
    const settings = prefs();
    qsa("[data-gx-pref]").forEach((button) => {
      const key = button.dataset.gxPref;
      const on = !!settings[key];
      button.classList.toggle("on", on);
      button.setAttribute("aria-pressed", String(on));
    });
    const glow = $("#hz-gx-glow");
    if (glow) glow.value = String(settings.glow ?? 50);
    const glowValue = $("#hz-gx-glow-value");
    if (glowValue) glowValue.textContent = Math.round(Number(settings.glow ?? 50)) + "%";
    const motion = $("#hz-gx-motion");
    if (motion) motion.value = settings.animationSpeed || "normal";
  }

  function refresh() {
    paintStats();
    paintTabs();
    paintThemes();
    paintToggles();
    measure();
  }

  function open() {
    if (!root.hidden) return;
    lastFocus = document.activeElement;
    root.hidden = false;
    root.classList.add("is-open");
    refresh();
    document.dispatchEvent(new CustomEvent("haze:surface", { detail: { name: "control", open: true } }));
    clearInterval(tickTimer);
    tickTimer = setInterval(() => {
      if (!root.hidden) paintStats();
    }, 1200);
    setTimeout(() => panel.focus({ preventScroll: true }), 30);
  }

  function close() {
    if (root.hidden) return;
    root.hidden = true;
    root.classList.remove("is-open");
    clearInterval(tickTimer);
    tickTimer = 0;
    document.dispatchEvent(new CustomEvent("haze:surface", { detail: { name: "control", open: false } }));
    if (lastFocus && typeof lastFocus.focus === "function") lastFocus.focus({ preventScroll: true });
  }

  function toggle() {
    if (root.hidden) open();
    else close();
  }

  root.addEventListener("click", (event) => {
    if (event.target.closest("[data-gx-close]")) {
      close();
      return;
    }
    const theme = event.target.closest("[data-gx-theme]");
    if (theme) {
      window.hazeTheme?.apply?.(theme.dataset.gxTheme);
      paintThemes();
      return;
    }
    const tab = event.target.closest("[data-gx-tab]");
    if (tab) {
      browser()?.activate?.(Number(tab.dataset.gxTab));
      paintTabs();
      return;
    }
    const tabClose = event.target.closest("[data-gx-tab-close]");
    if (tabClose) {
      browser()?.closeTab?.(Number(tabClose.dataset.gxTabClose));
      paintTabs();
      return;
    }
    const prefButton = event.target.closest("[data-gx-pref]");
    if (prefButton) {
      const key = prefButton.dataset.gxPref;
      const next = !prefs()[key];
      setPrefs({ [key]: next });
      paintToggles();
      toast((key === "reducedMotion" ? "Reduced motion" : key === "performanceMode" ? "Performance mode" : "Interface sounds") + (next ? " on" : " off"));
      return;
    }
    const action = event.target.closest("[data-gx-action]");
    if (action) {
      const name = action.dataset.gxAction;
      if (name === "cache") {
        window.hazePro?.cache?.();
        return;
      }
      if (name === "settings") {
        close();
        window.hazeSettings?.open?.("general");
        return;
      }
      if (name === "history") {
        close();
        window.hazeLibrary?.open?.("history");
        return;
      }
      if (name === "downloads") {
        close();
        window.hazeLibrary?.open?.("downloads");
        return;
      }
      if (name === "lock") {
        close();
        window.hazeLock?.lock?.();
        return;
      }
      if (name === "reload") {
        close();
        location.reload();
        return;
      }
    }
  });

  $("#hz-gx-measure")?.addEventListener("click", () => {
    toast("Measuring…");
    measure();
  });
  $("#hz-gx-newtab")?.addEventListener("click", () => {
    browser()?.newTab?.();
    paintTabs();
  });
  $("#hz-gx-glow")?.addEventListener("input", (event) => {
    const value = Number(event.target.value);
    setPrefs({ glow: value });
    const label = $("#hz-gx-glow-value");
    if (label) label.textContent = value + "%";
  });
  $("#hz-gx-motion")?.addEventListener("change", (event) => {
    setPrefs({ animationSpeed: event.target.value });
    paintToggles();
  });

  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape" && !root.hidden) {
        event.preventDefault();
        close();
        return;
      }
      const tag = event.target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || event.target?.isContentEditable) return;
      if (event.altKey && !event.ctrlKey && !event.metaKey && String(event.key).toLowerCase() === "c") {
        event.preventDefault();
        if (window.hazeDesktop?.isLocked?.()) return;
        toggle();
      }
    },
    true
  );

  document.addEventListener("haze:tabs-changed", () => {
    if (!root.hidden) paintTabs();
  });
  document.addEventListener("haze:themechange", () => {
    if (!root.hidden) paintThemes();
  });
  window.addEventListener("online", paintStats);
  window.addEventListener("offline", paintStats);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && !root.hidden) refresh();
  });

  if (window.hazeOS?.registerCommands) {
    window.hazeOS.registerCommands([
      ["control", "open the performance and customization panel"],
    ]);
    window.hazeOS.onLine?.((line) => {
      if (String(line || "").trim().toLowerCase() === "control") {
        open();
        return true;
      }
      return false;
    });
  }

  window.hazeControl = {
    open,
    close,
    toggle,
    isOpen: () => !root.hidden,
    measure,
  };
})();
