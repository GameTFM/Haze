"use strict";

/* ==========================================================================
   haze pro — the premium shell layer
   --------------------------------------------------------------------------
   Everything here is real: settings persist in the same localStorage store the
   browser shell already uses, themes write CSS variables, the library reads
   and writes the existing bookmark/history records, downloads use fetch +
   IndexedDB, and every navigation goes through window.hazeBrowser.
   ========================================================================== */

(() => {
  if (window.hazePro) return;

  const $ = (id, host = document) => {
    const key = String(id || "").replace(/^#/, "");
    return host.getElementById ? host.getElementById(key) : document.getElementById(key);
  };
  const qs = (sel, root = document) => root.querySelector(sel);
  const qsa = (sel, root = document) => [...root.querySelectorAll(sel)];
  const STORE_KEY = "haze-settings";
  const BOOKMARKS_KEY = "haze-bookmarks";
  const HISTORY_KEY = "haze-history";
  const SEARCH_HISTORY_KEY = "haze-search-history-v1";
  const SIDEBAR_KEY = "haze-sidebar-v1";
  const CUSTOM_THEMES_KEY = "haze-custom-themes-v1";
  const DOWNLOADS_KEY = "haze-downloads-v1";
  const READING_KEY = "haze-reading-v1";

  const bridge = () => window.hazeSettingsBridge || null;
  const browser = () => window.hazeBrowser || null;

  function readJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }
  function writeJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  }
  function readPrefs() {
    const live = bridge()?.get?.();
    if (live && typeof live === "object") return live;
    return readJSON(STORE_KEY, {}) || {};
  }
  function patchPrefs(patch) {
    const live = bridge();
    if (live?.set) live.set(patch);
    else writeJSON(STORE_KEY, { ...readPrefs(), ...patch });
    document.dispatchEvent(new CustomEvent("haze:prefs", { detail: patch }));
    return { ...readPrefs(), ...patch };
  }
  function toast(message, ms = 2600) {
    try {
      if (bridge()?.toast) return bridge().toast(message, ms);
      if (window.hazeOSBridge?.toast) return window.hazeOSBridge.toast(message, ms);
    } catch {}
    const el = document.createElement("div");
    el.className = "haze-toast";
    el.textContent = message;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), ms);
  }
  const esc = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /* ======================================================================
     colour helpers
     ====================================================================== */

  function normHex(value, fallback = "#000000") {
    let hex = String(value || "").trim();
    if (/^#?[0-9a-f]{3}$/i.test(hex)) {
      hex = "#" + hex.replace("#", "").split("").map((c) => c + c).join("");
    }
    if (/^[0-9a-f]{6}$/i.test(hex)) hex = "#" + hex;
    return /^#[0-9a-f]{6}$/i.test(hex) ? hex.toLowerCase() : fallback;
  }
  function hexRgb(hex) {
    const clean = normHex(hex).slice(1);
    return [0, 2, 4].map((i) => parseInt(clean.slice(i, i + 2), 16));
  }
  function rgbHex(rgb) {
    return "#" + rgb.map((n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0")).join("");
  }
  function mixHex(a, b, amount) {
    const A = hexRgb(a);
    const B = hexRgb(b);
    return rgbHex(A.map((n, i) => n + (B[i] - n) * amount));
  }
  function luminance(hex) {
    const c = hexRgb(hex).map((v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function contrastOn(hex) {
    return luminance(hex) > 0.46 ? "#080808" : "#ffffff";
  }
  function alpha(hex, a) {
    const [r, g, b] = hexRgb(hex);
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }

  const ACCENTS = [
    ["#ff3b4e", "red"],
    ["#ff6b35", "ember"],
    ["#ffcf5c", "gold"],
    ["#34e08a", "green"],
    ["#00e5d0", "teal"],
    ["#4a9eff", "blue"],
    ["#a563ff", "purple"],
    ["#ff2bd6", "magenta"],
    ["#ff9ecb", "sakura"],
    ["#f5f5f5", "white"],
  ];

  const CUSTOM_VARS = [
    "--bg", "--bg-elev", "--panel", "--border", "--text", "--muted",
    "--accent", "--accent-contrast", "--glow", "--grid-line",
  ];

  const root = document.documentElement;

  function clearCustomVars() {
    CUSTOM_VARS.forEach((name) => root.style.removeProperty(name));
    root.style.removeProperty("color-scheme");
    root.classList.remove("hz-custom-theme");
    if (root.dataset.theme === "custom") {
      const dark = window.hazeTheme?.dark;
      if (dark) root.dataset.theme = dark;
    }
  }

  function applyAccent(prefs) {
    const accent = normHex(prefs.accent, "");
    if (!accent) {
      if (!(prefs.customThemeActive && prefs.customTheme)) {
        root.style.removeProperty("--accent");
        root.style.removeProperty("--accent-contrast");
        root.style.removeProperty("--hz-side-accent");
      }
      return;
    }
    root.style.setProperty("--accent", accent);
    root.style.setProperty("--accent-contrast", contrastOn(accent));
    root.style.setProperty("--hz-side-accent", accent);
    const strength = Math.max(0, Math.min(100, Number(prefs.glow ?? 50)));
    root.style.setProperty("--glow", alpha(accent, 0.04 + (strength / 100) * 0.3));
  }

  function applyGlow(prefs) {
    const strength = Math.max(0, Math.min(100, Number(prefs.glow ?? 50)));
    root.style.setProperty("--hz-glow-strength", String(strength / 100));
    const accent = normHex(prefs.accent, "") || getComputedStyle(root).getPropertyValue("--accent").trim() || "#ffffff";
    root.style.setProperty("--glow", alpha(accent, 0.03 + (strength / 100) * 0.3));
  }

  function applyCustomTheme(theme) {
    if (!theme || typeof theme !== "object") return false;
    const bg = normHex(theme.bg, "#070506");
    const panel = normHex(theme.panel, mixHex(bg, "#ffffff", 0.08));
    const text = normHex(theme.text, "#f5f5f5");
    const accent = normHex(theme.accent, "#ff3b4e");
    const border = theme.border ? normHex(theme.border) : mixHex(panel, text, 0.16);
    const muted = theme.muted ? normHex(theme.muted) : mixHex(text, bg, 0.42);
    root.dataset.theme = "custom";
    root.classList.add("hz-custom-theme");
    root.style.colorScheme = luminance(bg) > 0.5 ? "light" : "dark";
    root.style.setProperty("--bg", bg);
    root.style.setProperty("--bg-elev", mixHex(bg, panel, 0.6));
    root.style.setProperty("--panel", panel);
    root.style.setProperty("--border", border);
    root.style.setProperty("--text", text);
    root.style.setProperty("--muted", muted);
    root.style.setProperty("--accent", accent);
    root.style.setProperty("--accent-contrast", contrastOn(accent));
    root.style.setProperty("--glow", alpha(accent, 0.22));
    root.style.setProperty("--grid-line", alpha(text, 0.05));
    return true;
  }

  function applyPreferences() {
    const prefs = readPrefs();
    const customActive = !!(prefs.customThemeActive && prefs.customTheme);
    if (customActive) applyCustomTheme(prefs.customTheme);
    else clearCustomVars();
    applyAccent(prefs);
    applyGlow(prefs);

    const scale = Math.max(0.8, Math.min(1.25, Number(prefs.uiScale || 100) / 100));
    root.style.setProperty("--hz-ui-scale", String(scale));
    root.style.setProperty("--hz-page-zoom", String(Math.max(0.5, Math.min(2, Number(prefs.pageZoom || 100) / 100))));
    root.classList.toggle("hz-reduce", !!prefs.reducedMotion);
    root.classList.toggle("hz-no-newtab-motion", prefs.newTabMotion === false);
    root.classList.toggle("hz-lite", !!prefs.performanceMode);
    root.classList.toggle("hz-corners-square", prefs.corners === "square");
    root.classList.toggle("hz-corners-soft", prefs.corners === "soft");
    root.classList.toggle("hz-density-compact", prefs.density === "compact");
    root.classList.toggle("hz-density-roomy", prefs.density === "roomy");
    root.classList.toggle("hz-buttons-square", prefs.buttonStyle === "square");
    root.classList.toggle("hz-buttons-glow", prefs.buttonStyle === "glow");
    root.classList.toggle("hz-fast-motion", prefs.animationSpeed === "fast");
    root.classList.toggle("hz-slow-motion", prefs.animationSpeed === "slow");
    root.classList.toggle("hz-no-ambient", prefs.ambientEffects === false);
    document.body.classList.toggle("hz-private", !!prefs.privateMode);

    applySidebar();
    syncDashboardVisibility();
    syncSearchEngine();
    updateStar();
  }

  /* ======================================================================
     sidebar
     ====================================================================== */

  const SIDE_ITEMS = {
    home: { label: "Home", icon: "home" },
    newtab: { label: "New tab", icon: "plus" },
    bookmarks: { label: "Bookmarks", icon: "star" },
    history: { label: "History", icon: "clock" },
    downloads: { label: "Downloads", icon: "download" },
    reading: { label: "Reading list", icon: "book" },
    settings: { label: "Settings", icon: "gear" },
    themes: { label: "Themes", icon: "palette" },
    appearance: { label: "Appearance", icon: "sun" },
  };
  const SIDE_MIN = 176;
  const SIDE_MAX = 288;
  /* width default matches :root --hz-side-w in index.css (pre-JS paint) */
  const SIDE_DEFAULT = {
    width: 204,
    mode: "full",
    hidden: [],
    order: ["home", "newtab", "bookmarks", "history", "downloads", "reading", "settings", "themes", "appearance"],
    accent: "",
    open: true,
    itemsHidden: [],
  };
  const SIDE_ICONS = {
    home: '<path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-4.6v-6H9.6v6H5a1 1 0 0 1-1-1z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    star: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8L3.5 9.7l5.9-.8L12 3.5z"/>',
    clock: '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>',
    download: '<path d="M12 4v11"/><path d="M7.5 10.5 12 15l4.5-4.5"/><path d="M5 20h14"/>',
    book: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v18H6.5A2.5 2.5 0 0 1 4 18.5z"/><path d="M8 3v18"/><path d="M12 8h4M12 12h4"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>',
    palette: '<circle cx="12" cy="12" r="8.5"/><circle cx="8.5" cy="10" r="1.1" fill="currentColor" stroke="none"/><circle cx="12" cy="7.5" r="1.1" fill="currentColor" stroke="none"/><circle cx="15.5" cy="10" r="1.1" fill="currentColor" stroke="none"/><path d="M12 20.5c1.2-2.4 1.2-4.1 0-5.5"/>',
    sun: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.4M12 18.1v2.4M2.5 12h2.4M18.1 12h2.4M5 5l1.7 1.7M17.3 17.3L19 19M19 5l-1.7 1.7M6.7 17.3L5 19"/>',
  };
  const sideIcon = (name) =>
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    (SIDE_ICONS[name] || SIDE_ICONS.home) +
    "</svg>";

  function loadSidebar() {
    const saved = readJSON(SIDEBAR_KEY, null);
    const config = { ...SIDE_DEFAULT, ...(saved && typeof saved === "object" ? saved : {}) };
    if (!Array.isArray(config.order)) config.order = [...SIDE_DEFAULT.order];
    config.order = [...new Set(config.order.filter((id) => SIDE_ITEMS[id]))];
    for (const id of SIDE_DEFAULT.order) if (!config.order.includes(id)) config.order.push(id);
    if (!Array.isArray(config.itemsHidden)) config.itemsHidden = [];
    config.width = Math.max(SIDE_MIN, Math.min(SIDE_MAX, Number(config.width) || SIDE_DEFAULT.width));
    config.mode = config.mode === "icons" ? "icons" : "full";
    return config;
  }
  function saveSidebar(config) {
    writeJSON(SIDEBAR_KEY, config);
    applySidebar();
  }

  let sideConfig = loadSidebar();
  let sideHost = null;
  let sideScrim = null;

  function buildSidebar() {
    if (sideHost) return;
    sideHost = document.createElement("aside");
    sideHost.id = "hz-side";
    sideHost.className = "hz-side";
    sideHost.setAttribute("aria-label", "Haze sidebar");
    sideHost.innerHTML =
      '<div class="hz-side-brand"><span class="hz-logo-mark hz-side-mark" aria-hidden="true"></span><span class="hz-side-word">Haze</span>' +
      '<button type="button" class="hz-side-collapse" data-side-toggle aria-label="Collapse sidebar" title="Collapse sidebar">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg></button></div>' +
      '<nav class="hz-side-nav" id="hz-side-nav"></nav>' +
      '<div class="hz-side-foot"><span class="hz-side-status"><i id="hz-side-dot"></i><b id="hz-side-status">proxy</b></span><span class="hz-side-ver">5.0</span></div>';
    document.body.appendChild(sideHost);
    sideScrim = document.createElement("div");
    sideScrim.id = "hz-side-scrim";
    sideScrim.className = "hz-side-scrim";
    sideScrim.addEventListener("click", () => {
      document.body.classList.remove("hz-side-drawer");
      syncSideToggle();
    });
    document.body.appendChild(sideScrim);

    qs("#hz-side-nav", sideHost).addEventListener("click", (event) => {
      const button = event.target.closest("[data-side-item]");
      if (!button) return;
      runSideItem(button.dataset.sideItem);
      if (window.innerWidth <= 900) {
        document.body.classList.remove("hz-side-drawer");
        syncSideToggle();
      }
    });
    qs("[data-side-toggle]", sideHost).addEventListener("click", toggleSidebar);
  }

  function renderSidebar() {
    if (!sideHost) return;
    const nav = $("#hz-side-nav");
    if (!nav) return;
    nav.textContent = "";
    for (const id of sideConfig.order) {
      if (sideConfig.itemsHidden.includes(id)) continue;
      const item = SIDE_ITEMS[id];
      const button = document.createElement("button");
      button.type = "button";
      button.className = "hz-side-item";
      button.dataset.sideItem = id;
      button.title = item.label;
      button.innerHTML = sideIcon(item.icon) + "<span>" + esc(item.label) + "</span>";
      nav.appendChild(button);
    }
    paintSideActive();
  }

  function runSideItem(id) {
    const b = browser();
    if (!b) return;
    document.body.classList.remove("hz-side-browse");
    if (id === "home") b.go("home");
    else if (id === "newtab") b.newTab();
    else if (id === "bookmarks" || id === "history" || id === "downloads" || id === "reading") window.hazeLibrary?.open(id);
    else if (id === "settings") {
      b.go("settings");
      window.hazeSettings?.open("general");
    } else if (id === "themes") {
      b.go("settings");
      window.hazeSettings?.open("customization");
    } else if (id === "appearance") {
      b.go("settings");
      window.hazeSettings?.open("appearance");
    }
  }

  function paintSideActive() {
    if (!sideHost) return;
    const active = browser()?.active?.();
    let view = active?.kind === "view" ? active.view : "";
    const lib = view === "library" ? window.hazeLibrary?.current?.() : "";
    qsa(".hz-side-item", sideHost).forEach((button) => {
      let on = false;
      const id = button.dataset.sideItem;
      if (id === "home" && view === "home") on = true;
      if (id === "bookmarks" && view === "library" && lib === "bookmarks") on = true;
      if (id === "history" && view === "library" && lib === "history") on = true;
      if (id === "downloads" && view === "library" && lib === "downloads") on = true;
      if (id === "reading" && view === "library" && lib === "reading") on = true;
      if (view === "settings") {
        const cat = state.category;
        if (id === "themes") on = cat === "customization";
        else if (id === "appearance") on = cat === "appearance";
        else if (id === "settings") on = !["customization", "appearance"].includes(cat);
      }
      button.classList.toggle("is-active", on);
      if (on) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    const dot = $("#hz-side-dot");
    const label = $("#hz-side-status");
    if (dot && label) {
      const state = window.$haze;
      const ready = !!state?.ready;
      dot.classList.toggle("off", !ready);
      label.textContent = ready ? "proxy ready" : state?.initError ? "proxy offline" : "proxy starting";
    }
  }

  function applySidebar() {
    sideConfig = loadSidebar();
    root.style.setProperty("--hz-side-w", sideConfig.width + "px");
    root.style.setProperty("--hz-side-accent", sideConfig.accent || "var(--accent)");
    const isMobile = window.innerWidth <= 900;
    const open = isMobile ? document.body.classList.contains("hz-side-drawer") : sideConfig.open !== false;
    document.body.classList.toggle("hz-side-on", !!open && !isMobile);
    document.body.classList.toggle("hz-side-icons", sideConfig.mode === "icons");
    document.body.classList.toggle("hz-side-drawer", !!open && isMobile);
    renderSidebar();
    syncSideToggle();
  }

  function syncSideToggle() {
    const button = $("#hzb-side");
    if (!button) return;
    const isMobile = window.innerWidth <= 900;
    const browsing = document.body.classList.contains("hzb-browsing");
    const open = isMobile
      ? document.body.classList.contains("hz-side-drawer")
      : browsing
        ? document.body.classList.contains("hz-side-browse")
        : sideConfig.open !== false;
    button.setAttribute("aria-expanded", String(!!open));
    button.classList.toggle("is-active", !!open);
  }

  function toggleSidebar() {
    if (window.innerWidth <= 900) {
      document.body.classList.toggle("hz-side-drawer");
      syncSideToggle();
      return;
    }
    if (document.body.classList.contains("hzb-browsing")) {
      document.body.classList.toggle("hz-side-browse");
      syncSideToggle();
      return;
    }
    sideConfig.open = sideConfig.open === false;
    saveSidebar(sideConfig);
    syncSideToggle();
  }

  /* ======================================================================
     search engine
     ====================================================================== */

  const ENGINE_TEMPLATES = {
    brave: "https://search.brave.com/search?q=%s",
    google: "https://www.google.com/search?q=%s",
    duckduckgo: "https://duckduckgo.com/?q=%s",
    bing: "https://www.bing.com/search?q=%s",
    startpage: "https://www.startpage.com/sp/search?query=%s",
  };

  function syncSearchEngine() {
    const prefs = readPrefs();
    const engine = ENGINE_TEMPLATES[prefs.engine] ? prefs.engine : prefs.engine === "custom" ? "custom" : "brave";
    const template = engine === "custom" && /\u0025s/.test(prefs.customSearch || "")
      ? prefs.customSearch
      : ENGINE_TEMPLATES[engine] || ENGINE_TEMPLATES.brave;
    const hidden = $("#sj-search-engine");
    if (hidden) hidden.value = template;
    const dash = $("#hz-dash-engine-select");
    if (dash) dash.value = engine;
    const legacy = $("#engine-select");
    if (legacy) legacy.value = ENGINE_TEMPLATES[engine] ? engine : "duckduckgo";
    const custom = $("#hz-search-custom");
    if (custom) custom.value = prefs.customSearch || "";
  }

  function setEngine(value) {
    if (value === "custom") {
      const prefs = readPrefs();
      if (!/\u0025s/.test(prefs.customSearch || "")) {
        window.hazeSettings?.open("search");
        toast("Add a custom search URL containing %s first");
        return;
      }
      patchPrefs({ engine: "custom" });
    } else if (ENGINE_TEMPLATES[value]) {
      patchPrefs({ engine: value });
      bridge()?.applyEngine?.(value);
    }
    syncSearchEngine();
  }

  /* ======================================================================
     settings center
     ====================================================================== */

  const CATEGORIES = [
    { id: "general", label: "General", icon: "gear", desc: "Startup, homepage, zoom, density and language." },
    { id: "appearance", label: "Appearance", icon: "sun", desc: "Theme, accent, wallpaper, corners and sidebar." },
    { id: "customization", label: "Customization", icon: "palette", desc: "Custom themes, glow, sounds, cursors and motion." },
    { id: "performance", label: "Performance", icon: "pulse", desc: "Live measurements, cache and reduced resource mode." },
    { id: "privacy", label: "Privacy", icon: "shield", desc: "History, private session, permissions and HTTPS." },
    { id: "proxy", label: "Proxy", icon: "globe", desc: "Engine, tunnel status, timeout and diagnostics." },
    { id: "search", label: "Search", icon: "search", desc: "Provider, custom search, suggestions and history." },
    { id: "home", label: "Home", icon: "home", desc: "Dashboard shelves and home widgets." },
    { id: "about", label: "About", icon: "info", desc: "Version, capabilities and an honest privacy note." },
  ];
  const SET_ICONS = {
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>',
    sun: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.4M12 18.1v2.4M2.5 12h2.4M18.1 12h2.4M5 5l1.7 1.7M17.3 17.3L19 19M19 5l-1.7 1.7M6.7 17.3L5 19"/>',
    palette: '<circle cx="12" cy="12" r="8.5"/><path d="M12 20.5c1.2-2.4 1.2-4.1 0-5.5"/>',
    pulse: '<path d="M3 12h4l2.5-7 4.5 14 2.5-7H21"/>',
    shield: '<path d="M12 3l7 3v6c0 4.4-3 8-7 9.6C8 18 5 14.4 5 10V6l7-3z"/><path d="M9 12l2 2 4-4"/>',
    globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.3 3.6 5.2 3.6 8.5s-1.2 6.2-3.6 8.5c-2.4-2.3-3.6-5.2-3.6-8.5s1.2-6.2 3.6-8.5z"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M15.8 15.8L20.5 20.5"/>',
    home: '<path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-4.6v-6H9.6v6H5a1 1 0 0 1-1-1z"/>',
    info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 10.5v6"/><circle cx="12" cy="7.6" r="1" fill="currentColor" stroke="none"/>',
  };
  const setIcon = (name) =>
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    (SET_ICONS[name] || SET_ICONS.gear) +
    "</svg>";

  const LEGACY_MAP = {
    theme: "appearance",
    wallpaper: "appearance",
    "search engine": "search",
    "ad blocker": "proxy",
    "proxy engine": "proxy",
    appearance: "appearance",
    browsing: "general",
    productivity: "general",
    "privacy & data": "privacy",
    "tab cloak": "privacy",
    widgets: "home",
    about: "about",
  };

  const state = { category: "general", query: "", built: false, statsTimer: 0 };

  function panelFor(category) {
    return qs('.hz-set-panel[data-set-panel="' + category + '"]');
  }

  function newCard(title, desc, body, extraClass = "") {
    return (
      '<article class="settings-card hz-set-card ' + extraClass + '">' +
      "<h3>" + esc(title) + "</h3>" +
      (desc ? '<p class="muted">' + desc + "</p>" : "") +
      body +
      "</article>"
    );
  }

  function buildSettingsCenter() {
    const view = qs(".view-settings");
    if (!view || state.built) return;
    const grid = qs(".settings-grid", view);
    if (!grid) return;
    const legacyCards = [...grid.children];
    state.built = true;

    const shell = document.createElement("div");
    shell.className = "hz-set";
    shell.innerHTML =
      '<aside class="hz-set-side">' +
      '<div class="hz-set-brand"><span>haze</span><b>Settings</b><small>5.0</small></div>' +
      '<label class="hz-set-search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M15.8 15.8 20.5 20.5"/></svg>' +
      '<input id="hz-set-search" type="search" placeholder="Search settings…" autocomplete="off" aria-label="Search settings" /><kbd>/</kbd></label>' +
      '<nav class="hz-set-nav" id="hz-set-nav" aria-label="Settings categories">' +
      CATEGORIES.map(
        (cat) =>
          '<button type="button" class="hz-set-nav-item' + (cat.id === "general" ? " is-active" : "") + '" data-set-go="' + cat.id + '">' +
          setIcon(cat.icon) + "<span>" + esc(cat.label) + "</span></button>"
      ).join("") +
      "</nav>" +
      '<div class="hz-set-side-foot"><span id="hz-set-search-count">52 settings</span><small>saved locally</small></div>' +
      "</aside>" +
      '<div class="hz-set-main" id="hz-set-main">' +
      '<header class="hz-set-top"><div><span class="hz-set-kicker">haze control center</span><h2 id="hz-set-title">General</h2><p id="hz-set-desc">Startup, homepage, zoom, density and language.</p></div>' +
      '<div class="hz-set-top-actions"><button type="button" class="hz-set-reset" data-pro-action="reset-settings" title="Reset Haze settings">Reset</button><button type="button" class="hz-set-close" data-set-close aria-label="Close settings">×</button></div></header>' +
      '<div class="hz-set-panels">' +
      CATEGORIES.map(
        (cat) =>
          '<section class="hz-set-panel" data-set-panel="' + cat.id + '" id="hz-set-' + cat.id + '">' +
          '<div class="hz-set-panel-head"><h2>' + esc(cat.label) + "</h2><p>" + esc(cat.desc) + "</p></div>" +
          '<div class="hz-set-cards"></div></section>'
      ).join("") +
      '<p class="hz-set-empty" id="hz-set-empty" hidden>No settings match that search.</p>' +
      "</div></div>";

    view.textContent = "";
    view.appendChild(shell);

    addNewCards();
    for (const card of legacyCards) {
      const heading = (qs("h3", card)?.textContent || "").trim().toLowerCase();
      let category = "general";
      for (const [key, value] of Object.entries(LEGACY_MAP)) {
        if (heading.includes(key)) {
          category = value;
          break;
        }
      }
      const panel = panelFor(category);
      if (!panel) continue;
      card.classList.add("hz-set-card");
      card.classList.add("hz-legacy-card");
      qs(".hz-set-cards", panel)?.appendChild(card);
    }

    bindSettingsEvents();
    renderCustomThemes();
    renderThemeList();
    syncProControls();
    renderSidebarSettings();
    renderSearchHistory();
    renderPrivacyInfo();
    renderProxyInfo();
    updateCounts();
    state.statsTimer = setInterval(renderPerformance, 1600);
    renderPerformance();
  }

  function addNewCards() {
    const general = panelFor("general");
    const appearance = panelFor("appearance");
    const customization = panelFor("customization");
    const performance = panelFor("performance");
    const privacy = panelFor("privacy");
    const proxy = panelFor("proxy");
    const search = panelFor("search");
    const home = panelFor("home");
    const about = panelFor("about");

    general.insertAdjacentHTML(
      "beforeend",
      '<div class="hz-set-cards">' +
        newCard(
          "Interface",
          "Scale the whole interface, set page zoom for proxied sites and choose your density.",
          '<div class="hz-field-grid">' +
            '<label class="hz-field"><span>Interface scale <b data-pref-value="uiScale">100%</b></span><input type="range" min="85" max="120" step="5" value="100" data-pref="uiScale" data-pref-live="1" /></label>' +
            '<label class="hz-field"><span>Default page zoom <b data-pref-value="pageZoom">100%</b></span><input type="range" min="70" max="150" step="10" value="100" data-pref="pageZoom" data-pref-live="1" /></label>' +
            '<label class="hz-field"><span>Interface density</span><select data-pref="density"><option value="comfortable">Comfortable</option><option value="compact">Compact</option><option value="roomy">Roomy</option></select></label>' +
            '<label class="hz-field"><span>Language</span><select disabled title="This build ships in English"><option>English</option></select><small class="hz-field-note">More translations are not bundled in this build, so the selector is intentionally locked.</small></label>' +
          "</div>" +
          '<label class="hz-toggle"><input type="checkbox" data-pref="bootAnimation" checked /><span><b>Startup animation</b><small>Play the Haze boot sequence. Turn off for an instant start.</small></span></label>' +
          '<div class="hz-inline-actions"><button type="button" class="ghost-btn" data-pro-action="restore-newtab">Open home settings</button></div>',
          "hz-card-general"
        ) +
        '<div class="hz-set-cards" data-set-group="legacy"></div>' +
        "</div>"
    );
    // The legacy group placeholder above is not used; legacy cards append to the panel.
    const placeholder = qs('[data-set-group="legacy"]', general);
    if (placeholder) placeholder.remove();

    appearance.insertAdjacentHTML(
      "beforeend",
      '<div class="hz-set-cards">' +
        newCard(
          "Accent & glow",
          "Override the theme accent and tune how much of it spills into the chrome.",
          '<div class="hz-accent-row" id="hz-accent-row">' +
            ACCENTS.map(
              ([color, name]) =>
                '<button type="button" class="hz-accent-dot" data-accent="' + color + '" style="--dot:' + color + '" title="' + name + '" aria-label="' + name + ' accent"></button>'
            ).join("") +
            '<label class="hz-accent-pick" title="Custom accent"><input id="hz-accent-input" type="color" value="#ff3b4e" aria-label="Custom accent colour" /><span>+</span></label>' +
            '<button type="button" class="hz-accent-reset" data-accent="" title="Use the theme accent">Theme</button>' +
            "</div>" +
            '<label class="hz-field"><span>Glow intensity <b data-pref-value="glow">50%</b></span><input type="range" min="0" max="100" step="5" value="50" data-pref="glow" data-pref-live="1" /></label>' +
            '<div class="hz-segment-row"><span class="hz-segment-label">Theme mode</span><div class="hz-segment" id="hz-theme-mode">' +
            '<button type="button" data-theme-mode="dark">Dark</button><button type="button" data-theme-mode="light">Light</button><button type="button" data-theme-mode="system">System</button></div></div>' +
            '<div class="hz-segment-row"><span class="hz-segment-label">Corners</span><div class="hz-segment" id="hz-corner-mode">' +
            '<button type="button" data-corners="rounded">Rounded</button><button type="button" data-corners="soft">Soft</button><button type="button" data-corners="square">Square</button></div></div>' +
            '<div class="hz-segment-row"><span class="hz-segment-label">Buttons</span><div class="hz-segment" id="hz-button-mode">' +
            '<button type="button" data-button-style="default">Flat</button><button type="button" data-button-style="glow">Glow</button><button type="button" data-button-style="square">Square</button></div></div>',
          "hz-card-accent"
        ) +
        newCard(
          "Sidebar",
          "Collapse to icons, resize the rail, reorder items and hide what you do not use.",
          '<div class="hz-segment-row"><span class="hz-segment-label">Mode</span><div class="hz-segment" id="hz-side-mode">' +
            '<button type="button" data-side-mode="full">Full</button><button type="button" data-side-mode="icons">Icons only</button></div></div>' +
            '<label class="hz-field"><span>Width <b id="hz-side-width-label">' + SIDE_DEFAULT.width + 'px</b></span><input id="hz-side-width" type="range" min="' + SIDE_MIN + '" max="' + SIDE_MAX + '" step="4" value="' + SIDE_DEFAULT.width + '" /></label>' +
            '<label class="hz-field hz-field-inline"><span>Sidebar accent</span><input id="hz-side-accent" type="color" value="#ff3b4e" /><button type="button" class="ghost-btn" data-side-accent-reset>Use theme</button></label>' +
            '<div class="hz-side-items" id="hz-side-items"></div>' +
            '<p class="muted hz-note">Use the arrows to reorder. Hiding an item only hides the rail link; the app still works.</p>',
          "hz-card-sidebar"
        ) +
        "</div>"
    );

    customization.insertAdjacentHTML(
      "beforeend",
      '<div class="hz-set-cards">' +
        newCard(
          "Custom theme",
          "Build a theme from four colours. It is saved with your settings and can be exported.",
          '<div class="hz-theme-builder">' +
            '<label class="hz-field"><span>Name</span><input id="hz-custom-name" type="text" maxlength="36" placeholder="My theme" /></label>' +
            '<div class="hz-color-fields">' +
            '<label class="hz-field"><span>Background</span><input id="hz-custom-bg" type="color" value="#070506" /></label>' +
            '<label class="hz-field"><span>Panel</span><input id="hz-custom-panel" type="color" value="#140a0e" /></label>' +
            '<label class="hz-field"><span>Accent</span><input id="hz-custom-accent" type="color" value="#ff3b4e" /></label>' +
            '<label class="hz-field"><span>Text</span><input id="hz-custom-text" type="color" value="#fff1f2" /></label>' +
            "</div>" +
            '<div class="hz-inline-actions"><button type="button" class="ghost-btn hz-primary-btn" id="hz-custom-save">Save &amp; apply</button>' +
            '<button type="button" class="ghost-btn" data-pro-action="export-theme">Export theme</button>' +
            '<button type="button" class="ghost-btn" data-pro-action="import-theme">Import</button></div>' +
            '<input id="hz-theme-import" type="file" accept="application/json,.json" hidden />' +
          "</div>" +
          '<div class="hz-custom-list" id="hz-custom-list"></div>',
          "hz-card-custom-theme"
        ) +
        newCard(
          "Effects",
          "Sound, cursor glow, ambient motion and animation speed. Everything can be switched off.",
          '<div class="hz-field-grid">' +
            '<label class="hz-field"><span>UI animation speed</span><select data-pref="animationSpeed"><option value="normal">Normal</option><option value="fast">Fast</option><option value="slow">Slow</option></select></label>' +
            '<label class="hz-field"><span>Ambient background</span><select data-pref="ambientEffects"><option value="on">Animated</option><option value="off">Still</option></select></label>' +
            '<label class="hz-field"><span>Startup style</span><select data-pref="bootStyle"><option value="sequence">Boot sequence</option><option value="instant">Instant</option></select></label>' +
          "</div>" +
          '<label class="hz-toggle"><input type="checkbox" data-pref="soundEffects" /><span><b>Interface sounds</b><small>A quiet click on primary controls.</small></span></label>' +
          '<label class="hz-toggle"><input type="checkbox" data-pref="cursorTrail" /><span><b>Cursor glow</b><small>A soft accent light follows the pointer.</small></span></label>' +
          '<label class="hz-toggle"><input type="checkbox" data-pref="newTabMotion" checked /><span><b>New tab animations</b><small>Fog burst, rings, sparks and the staggered entrance. Plays even when your system asks for reduced motion.</small></span></label>' +
          '<label class="hz-toggle"><input type="checkbox" data-pref="reducedMotion" /><span><b>Reduced motion</b><small>Disable transitions and ambient animation.</small></span></label>' +
          '<label class="hz-toggle"><input type="checkbox" data-pref="loadFavicons" checked /><span><b>Remote favicons</b><small>Load site icons from Google’s favicon service. Turn off to reduce image requests.</small></span></label>',
          "hz-card-effects"
        ) +
        "</div>"
    );

    performance.insertAdjacentHTML(
      "beforeend",
      '<div class="hz-set-cards">' +
        newCard(
          "Live performance",
          "Only measurements this browser actually exposes. Unsupported values are labelled, never invented.",
          '<div class="hz-stat-grid">' +
            '<div class="hz-stat"><span>Frames / second</span><b id="hz-perf-fps">—</b><small>requestAnimationFrame</small></div>' +
            '<div class="hz-stat"><span>JS heap</span><b id="hz-perf-heap">—</b><small>performance.memory</small></div>' +
            '<div class="hz-stat"><span>Storage used</span><b id="hz-perf-storage">—</b><small>navigator.storage</small></div>' +
            '<div class="hz-stat"><span>Origin latency</span><b id="hz-perf-latency">—</b><small>measured round trip</small></div>' +
            '<div class="hz-stat"><span>Open tabs</span><b id="hz-perf-tabs">—</b><small>real tab strip</small></div>' +
            '<div class="hz-stat"><span>Proxy</span><b id="hz-perf-proxy">—</b><small>window.$haze</small></div>' +
          "</div>" +
          '<div class="hz-meter"><div class="hz-meter-fill" id="hz-perf-storage-bar"></div></div>' +
          '<div class="hz-inline-actions"><button type="button" class="ghost-btn" id="hz-perf-refresh">Measure now</button>' +
          '<button type="button" class="ghost-btn" data-pro-action="clear-cache">Clear browsing cache</button></div>' +
          '<p class="muted hz-note">CPU, RAM and bandwidth are not exposed to ordinary web pages, so Haze does not display them. “Origin latency” is a real fetch to this Haze deployment, not a proxy-tunnel measurement. Background-tab suspension is controlled by your browser and cannot be forced by this page.</p>',
          "hz-card-performance"
        ) +
        '<div class="hz-set-cards" data-perf-legacy="1"></div>' +
        "</div>"
    );
    const perfPlaceholder = qs('[data-perf-legacy="1"]', performance);
    if (perfPlaceholder) perfPlaceholder.remove();

    privacy.insertAdjacentHTML(
      "beforeend",
      '<div class="hz-set-cards">' +
        newCard(
          "Private session",
          "Private mode stops Haze from recording local history. It does not hide your traffic from your network or the proxy exit.",
          '<label class="hz-toggle"><input type="checkbox" data-pref="privateMode" /><span><b>Private session</b><small>No new local history while this is on.</small></span></label>' +
          '<div class="hz-inline-actions"><button type="button" class="ghost-btn" data-pro-action="clear-site-data">Clear Haze cache &amp; history</button></div>' +
          '<p class="muted hz-note">Cookies and storage for proxied sites live inside the proxy sandbox. Haze can clear its cache, but it cannot selectively read or delete a proxied site’s cookies.</p>',
          "hz-card-private"
        ) +
        newCard(
          "Permissions & connection",
          "Read live browser permission states and the actual security context of this page.",
          '<div class="hz-perm-list" id="hz-perm-list"></div>' +
          '<div class="hz-kv" id="hz-https-info"></div>' +
          '<p class="muted hz-note">Permission prompts are controlled by your browser. Haze can report the state but cannot grant itself camera, microphone or location access.</p>',
          "hz-card-perms"
        ) +
        "</div>"
    );

    proxy.insertAdjacentHTML(
      "beforeend",
      '<div class="hz-set-cards">' +
        newCard(
          "Connection diagnostics",
          "The engine status comes from the live controller. The tunnel test opens a real WebSocket handshake to your Wisp.",
          '<div class="hz-kv" id="hz-proxy-info"></div>' +
          '<div class="hz-field-grid">' +
            '<label class="hz-field"><span>Connection timeout</span><select data-pref="proxyTimeout"><option value="10">10 seconds</option><option value="20">20 seconds</option><option value="30">30 seconds</option><option value="45">45 seconds</option></select></label>' +
            '<label class="hz-field"><span>Error handling</span><select data-pref="autoReconnect"><option value="on">Retry &amp; rotate Wisp</option><option value="off">Stay on this Wisp</option></select></label>' +
          "</div>" +
          '<div class="hz-inline-actions"><button type="button" class="ghost-btn hz-primary-btn" id="hz-proxy-test">Test Wisp handshake</button>' +
          '<button type="button" class="ghost-btn" data-pro-action="reload">Reconnect Haze</button></div>' +
          '<p class="muted hz-note" id="hz-proxy-test-result">Not tested yet.</p>' +
          '<p class="muted hz-note">Haze is a browsing proxy, not a VPN. Sites reached through it see the Wisp exit, and the Wisp operator can observe traffic metadata. No credential or secret key is ever exposed to this page.</p>',
          "hz-card-proxy"
        ) +
        "</div>"
    );

    search.insertAdjacentHTML(
      "beforeend",
      '<div class="hz-set-cards">' +
        newCard(
          "Custom provider & suggestions",
          "Any provider that accepts a query in the URL can be used. Keep %s where the query belongs.",
          '<div class="hz-field"><span>Search URL template</span><div class="hz-inline-actions"><input id="hz-search-custom" type="text" maxlength="400" placeholder="https://example.com/search?q=%s" /><button type="button" class="ghost-btn" id="hz-search-custom-save">Save &amp; use</button></div><small class="hz-field-note">Example: https://search.brave.com/search?q=%s</small></div>' +
          '<label class="hz-toggle"><input type="checkbox" data-pref="searchSuggestions" checked /><span><b>Search suggestions</b><small>Fetch suggestions from the Haze suggestion endpoint while typing.</small></span></label>' +
          '<div class="hz-search-history"><div class="hz-block-head"><span>Recent searches</span><button type="button" class="hz-link-btn" data-pro-action="clear-search-history">Clear</button></div><div id="hz-search-history"></div></div>',
          "hz-card-search"
        ) +
        "</div>"
    );

    home.insertAdjacentHTML(
      "beforeend",
      '<div class="hz-set-cards">' +
        newCard(
          "Dashboard shelves",
          "Choose what the new-tab dashboard shows. Changes apply immediately.",
          '<label class="hz-toggle"><input type="checkbox" data-pref="dashRecent" checked /><span><b>Recently visited</b><small>Your latest local history, three sites.</small></span></label>' +
          '<label class="hz-toggle"><input type="checkbox" data-pref="dashFavorites" checked /><span><b>Favorites</b><small>Bookmarks pinned as favorites.</small></span></label>' +
          '<label class="hz-toggle"><input type="checkbox" data-pref="dashTop" checked /><span><b>Frequently visited</b><small>Hosts ranked by how often they appear in local history.</small></span></label>' +
          '<label class="hz-toggle"><input type="checkbox" data-pref="dashClosed" checked /><span><b>Recently closed</b><small>Tabs closed during this session.</small></span></label>' +
          '<div class="hz-inline-actions"><button type="button" class="ghost-btn" data-pro-action="open-home">Open the dashboard</button><button type="button" class="ghost-btn" data-pro-action="open-bookmarks">Manage bookmarks</button></div>',
          "hz-card-dashboard"
        ) +
        "</div>"
    );

    about.insertAdjacentHTML(
      "beforeend",
      '<div class="hz-set-cards">' +
        newCard(
          "Haze 5.0 — the honest version",
          "A browser-shaped proxy shell. No claims of anonymity, encryption or magic.",
          '<div class="hz-about-grid">' +
            '<div><b>Proxy</b><span>Scramjet v2 or Ultraviolet, transport via Wisp.</span></div>' +
            '<div><b>Storage</b><span>Preferences and library stay in this browser.</span></div>' +
            '<div><b>Accounts</b><span>Optional Haze ID saved in Cloudflare D1.</span></div>' +
            '<div><b>Limits</b><span>Downloads are subject to CORS; proxied downloads are handled by the browser.</span></div>' +
          "</div>" +
          '<p class="muted hz-note">Haze does not promise to hide your identity from your network, your device, the Wisp operator or the destination site. It is a browsing workspace, not a VPN.</p>',
          "hz-card-about"
        ) +
        "</div>"
    );
  }

  function updateCounts() {
    const count = qsa(".settings-card").length;
    const target = $("#hz-set-search-count");
    if (target) target.textContent = count + " settings";
  }

  function syncProControls() {
    const prefs = readPrefs();
    qsa("[data-pref]").forEach((el) => {
      const key = el.dataset.pref;
      if (!(key in prefs)) return;
      const value = prefs[key];
      if (el.type === "checkbox") el.checked = !!value;
      else if (el.tagName === "SELECT") el.value = String(value);
      else el.value = value;
    });
    qsa("[data-pref-value]").forEach((el) => {
      const key = el.dataset.prefValue;
      const value = prefs[key] ?? (key === "uiScale" ? 100 : key === "pageZoom" ? 100 : 50);
      el.textContent = Math.round(Number(value)) + "%";
    });
    qsa("[data-pref='ambientEffects']").forEach((el) => {
      el.value = prefs.ambientEffects === false ? "off" : "on";
    });
    qsa("[data-pref='autoReconnect']").forEach((el) => {
      el.value = prefs.autoReconnect === false ? "off" : "on";
    });
    const accent = normHex(prefs.accent, "");
    qsa("[data-accent]").forEach((button) => {
      button.classList.toggle("is-active", button.dataset.accent === accent);
    });
    const input = $("#hz-accent-input");
    if (input && accent) input.value = accent;
    qsa("[data-corners]").forEach((b) => b.classList.toggle("is-active", (prefs.corners || "rounded") === b.dataset.corners));
    qsa("[data-button-style]").forEach((b) => b.classList.toggle("is-active", (prefs.buttonStyle || "default") === b.dataset.buttonStyle));
    qsa("[data-side-mode]").forEach((b) => b.classList.toggle("is-active", sideConfig.mode === b.dataset.sideMode));
    const width = $("#hz-side-width");
    if (width) width.value = String(sideConfig.width);
    const widthLabel = $("#hz-side-width-label");
    if (widthLabel) widthLabel.textContent = sideConfig.width + "px";
  }

  function setCategory(id, scroll = true) {
    const cat = CATEGORIES.find((item) => item.id === id) || CATEGORIES[0];
    state.category = cat.id;
    qsa("[data-set-go]").forEach((button) => button.classList.toggle("is-active", button.dataset.setGo === cat.id));
    const title = $("#hz-set-title");
    const desc = $("#hz-set-desc");
    if (title) title.textContent = cat.label;
    if (desc) desc.textContent = cat.desc;
    filterSettings("");
    if (scroll) {
      const scroller = $("#hz-set-main");
      const behavior = prefsReduced() ? "auto" : "smooth";
      const style = scroller ? getComputedStyle(scroller) : null;
      const innerScroll = !!style && (style.overflowY === "auto" || style.overflowY === "scroll");
      if (scroller && innerScroll) {
        scroller.scrollTo({ top: 0, behavior });
      } else {
        const chrome = document.querySelector(".hzb-chrome");
        const side = qs(".hz-set-side");
        const offset = (chrome ? chrome.getBoundingClientRect().height : 0) + (side ? side.getBoundingClientRect().height : 0) + 8;
        const top = window.scrollY + (scroller ? scroller.getBoundingClientRect().top : 0) - offset;
        window.scrollTo({ top: Math.max(0, top), behavior });
      }
    }
    paintSideActive();
  }

  function prefsReduced() {
    return !!readPrefs().reducedMotion || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function openSettings(category) {
    const b = browser();
    if (b?.go) b.go("settings");
    buildSettingsCenter();
    requestAnimationFrame(() => setCategory(category || "general"));
  }

  function filterSettings(query) {
    state.query = String(query || "").trim().toLowerCase();
    const panels = qsa(".hz-set-panel");
    let visible = 0;
    if (!state.query) {
      panels.forEach((panel) => {
        panel.hidden = panel.dataset.setPanel !== state.category;
        qsa(".settings-card", panel).forEach((card) => (card.hidden = false));
      });
      qs("#hz-set-empty")?.setAttribute("hidden", "");
      updateCounts();
      return;
    }
    panels.forEach((panel) => {
      let any = false;
      qsa(".settings-card", panel).forEach((card) => {
        const match = (card.textContent || "").toLowerCase().includes(state.query);
        card.hidden = !match;
        if (match) any = true;
      });
      panel.hidden = !any;
      if (any) visible++;
    });
    const empty = $("#hz-set-empty");
    if (empty) empty.hidden = visible > 0;
    const count = $("#hz-set-search-count");
    if (count) count.textContent = visible + " categories";
  }

  function bindSettingsEvents() {
    const shell = qs(".hz-set");
    if (!shell) return;
    const search = $("#hz-set-search");
    search?.addEventListener("input", () => filterSettings(search.value));
    shell.addEventListener("click", (event) => {
      const go = event.target.closest("[data-set-go]");
      if (go) {
        const search = $("#hz-set-search");
        if (search?.value) {
          search.value = "";
          filterSettings("");
        }
        setCategory(go.dataset.setGo);
        return;
      }
      if (event.target.closest("[data-set-close]")) {
        browser()?.go?.("home");
        return;
      }
      const accent = event.target.closest("[data-accent]");
      if (accent) {
        const value = accent.dataset.accent || "";
        patchPrefs({ accent: value });
        applyPreferences();
        syncProControls();
        toast(value ? "Accent applied" : "Following the theme accent");
        return;
      }
      const mode = event.target.closest("[data-theme-mode]");
      if (mode) {
        setThemeMode(mode.dataset.themeMode);
        return;
      }
      const corners = event.target.closest("[data-corners]");
      if (corners) {
        patchPrefs({ corners: corners.dataset.corners });
        applyPreferences();
        syncProControls();
        return;
      }
      const buttonStyle = event.target.closest("[data-button-style]");
      if (buttonStyle) {
        patchPrefs({ buttonStyle: buttonStyle.dataset.buttonStyle });
        applyPreferences();
        syncProControls();
        return;
      }
      const sideMode = event.target.closest("[data-side-mode]");
      if (sideMode) {
        sideConfig.mode = sideMode.dataset.sideMode;
        saveSidebar(sideConfig);
        syncProControls();
        return;
      }
      const action = event.target.closest("[data-pro-action]");
      if (action) runProAction(action.dataset.proAction, action);
    });
    shell.addEventListener("change", (event) => {
      const el = event.target.closest("[data-pref]");
      if (!el) return;
      const key = el.dataset.pref;
      let value;
      if (el.type === "checkbox") value = el.checked;
      else if (key === "ambientEffects") value = el.value !== "off";
      else if (key === "autoReconnect") value = el.value !== "off";
      else value = el.value;
      patchPrefs({ [key]: value });
      applyPreferences();
      syncProControls();
      if (key.startsWith("dash") || key === "loadFavicons") renderDashboard();
      if (key === "privateMode") toast(value ? "Private session on — history paused" : "Private session off");
    });
    shell.addEventListener("input", (event) => {
      const el = event.target.closest("[data-pref][data-pref-live]");
      if (!el) return;
      const key = el.dataset.pref;
      const value = Number(el.value);
      const label = qs('[data-pref-value="' + key + '"]');
      if (label) label.textContent = value + "%";
      patchPrefs({ [key]: value });
      applyPreferences();
    });
    $("#hz-accents")?.addEventListener("click", () => {});
  }

  function setThemeMode(mode) {
    const prefs = readPrefs();
    const themes = window.hazeTheme;
    const chosen = mode === "system"
      ? (window.matchMedia("(prefers-color-scheme: light)").matches ? themes.default : themes.dark)
      : mode === "light" ? themes.default : themes.dark;
    patchPrefs({ themeMode: mode, theme: chosen, customThemeActive: false });
    bridge()?.applyTheme?.(chosen);
    clearCustomVars();
    applyPreferences();
    qsa("[data-theme-mode]").forEach((b) => b.classList.toggle("is-active", b.dataset.themeMode === mode));
    toast(mode === "system" ? "Following the system theme" : mode === "light" ? "Light theme" : "Dark theme");
  }

  function runProAction(action, source) {
    if (action === "reset-settings") {
      proConfirm("Reset Haze settings? Themes, accent, sidebar and dashboard choices return to defaults. Bookmarks, history and downloads stay.").then((ok) => {
        if (!ok) return;
        try {
          localStorage.removeItem(STORE_KEY);
          localStorage.removeItem(SIDEBAR_KEY);
          localStorage.removeItem(CUSTOM_THEMES_KEY);
        } catch {}
        location.reload();
      });
      return;
    }
    if (action === "restore-newtab") {
      openSettings("general");
      setTimeout(() => $("#newtab-select")?.focus(), 120);
      return;
    }
    if (action === "open-home") {
      browser()?.go?.("home");
      return;
    }
    if (action === "open-bookmarks") {
      window.hazeLibrary?.open("bookmarks");
      return;
    }
    if (action === "clear-cache") {
      clearBrowsingCache();
      return;
    }
    if (action === "clear-site-data") {
      proConfirm("Clear Haze cache and local history? Bookmarks, settings and downloads stay.").then((ok) => {
        if (!ok) return;
        try {
          localStorage.removeItem(HISTORY_KEY);
        } catch {}
        window.dispatchEvent(new CustomEvent("haze:history-changed"));
        clearBrowsingCache();
      });
      return;
    }
    if (action === "reload") {
      location.reload();
      return;
    }
    if (action === "export-theme") {
      exportTheme();
      return;
    }
    if (action === "import-theme") {
      $("#hz-theme-import")?.click();
      return;
    }
    if (action === "clear-search-history") {
      try {
        localStorage.removeItem(SEARCH_HISTORY_KEY);
      } catch {}
      renderSearchHistory();
      toast("Search history cleared");
      return;
    }
    if (action === "clear-finished-downloads") {
      window.hazeLibrary?.clearFinished?.();
      return;
    }
    if (source) source.blur?.();
  }

  async function clearBrowsingCache() {
    let removed = 0;
    try {
      if (window.caches) {
        const keys = await caches.keys();
        for (const key of keys) {
          await caches.delete(key);
          removed++;
        }
      }
    } catch {}
    try {
      if (navigator.storage?.getDirectory) {
        // leave IndexedDB and localStorage intact: user data is not cache
      }
    } catch {}
    toast(removed ? "Cleared " + removed + " cache store" + (removed === 1 ? "" : "s") : "No browser cache to clear");
    renderPerformance();
  }

  /* ======================================================================
     custom themes
     ====================================================================== */

  function loadCustomThemes() {
    const list = readJSON(CUSTOM_THEMES_KEY, []);
    return Array.isArray(list) ? list.filter((t) => t && typeof t === "object" && t.name) : [];
  }
  function saveCustomThemes(list) {
    writeJSON(CUSTOM_THEMES_KEY, list.slice(0, 30));
    renderCustomThemes();
  }
  function renderCustomThemes() {
    const host = $("#hz-custom-list");
    if (!host) return;
    const list = loadCustomThemes();
    if (!list.length) {
      host.innerHTML = '<p class="hz-empty-line">No custom themes yet. Build one above, then export it to keep it safe.</p>';
      return;
    }
    host.innerHTML = "";
    for (const theme of list) {
      const row = document.createElement("div");
      row.className = "hz-custom-theme";
      row.innerHTML =
        '<span class="hz-theme-chip" style="--chip-bg:' + normHex(theme.bg) + ";--chip-accent:" + normHex(theme.accent) + '"></span>' +
        "<b>" + esc(theme.name) + "</b>" +
        '<span class="hz-theme-actions"><button type="button" data-custom-apply="' + esc(theme.id) + '">Apply</button>' +
        '<button type="button" data-custom-delete="' + esc(theme.id) + '" class="danger">Delete</button></span>';
      host.appendChild(row);
    }
    host.onclick = (event) => {
      const apply = event.target.closest("[data-custom-apply]");
      const del = event.target.closest("[data-custom-delete]");
      if (apply) {
        const theme = loadCustomThemes().find((t) => t.id === apply.dataset.customApply);
        if (!theme) return;
        patchPrefs({ customTheme: theme, customThemeActive: true });
        applyCustomTheme(theme);
        applyPreferences();
        toast("Applied " + theme.name);
      } else if (del) {
        const theme = loadCustomThemes().find((t) => t.id === del.dataset.customDelete);
        if (!theme) return;
        proConfirm("Delete the theme “" + theme.name + "”?").then((ok) => {
          if (!ok) return;
          saveCustomThemes(loadCustomThemes().filter((t) => t.id !== theme.id));
          if (readPrefs().customTheme?.id === theme.id) {
            patchPrefs({ customThemeActive: false, customTheme: null });
            applyPreferences();
          }
        });
      }
    };
  }

  function saveCustomThemeFromForm() {
    const prefs = readPrefs();
    const name = ($("#hz-custom-name")?.value || "").trim() || "Untitled theme";
    const theme = {
      id: "custom-" + Date.now().toString(36),
      name: name.slice(0, 36),
      bg: normHex($("#hz-custom-bg")?.value, "#070506"),
      panel: normHex($("#hz-custom-panel")?.value, "#140a0e"),
      accent: normHex($("#hz-custom-accent")?.value, "#ff3b4e"),
      text: normHex($("#hz-custom-text")?.value, "#fff1f2"),
      createdAt: Date.now(),
    };
    const list = loadCustomThemes();
    const existing = list.find((t) => t.name.toLowerCase() === theme.name.toLowerCase());
    if (existing) {
      existing.bg = theme.bg;
      existing.panel = theme.panel;
      existing.accent = theme.accent;
      existing.text = theme.text;
      patchPrefs({ customTheme: existing, customThemeActive: true, theme: prefs.theme });
    } else {
      list.push(theme);
      patchPrefs({ customTheme: theme, customThemeActive: true, theme: prefs.theme });
    }
    saveCustomThemes(list);
    applyCustomTheme(existing || theme);
    applyPreferences();
    toast("Theme saved and applied");
  }

  function exportTheme() {
    const prefs = readPrefs();
    const payload = {
      kind: "haze-theme",
      version: 1,
      theme: prefs.customTheme || null,
      accent: prefs.accent || "",
      glow: prefs.glow ?? 50,
      corners: prefs.corners || "rounded",
      buttonStyle: prefs.buttonStyle || "default",
      customThemes: loadCustomThemes(),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "haze-theme.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast("Theme exported");
  }

  function importTheme(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result || "{}"));
        if (!data || (data.kind !== "haze-theme" && !data.theme)) throw new Error("Not a Haze theme file");
        const list = loadCustomThemes();
        if (data.theme) {
          const theme = { ...data.theme, id: data.theme.id || "custom-" + Date.now().toString(36), name: data.theme.name || "Imported theme" };
          if (!list.some((t) => t.id === theme.id)) list.push(theme);
          patchPrefs({
            customTheme: theme,
            customThemeActive: true,
            accent: data.accent || "",
            glow: Number(data.glow ?? 50),
            corners: data.corners || "rounded",
            buttonStyle: data.buttonStyle || "default",
          });
        }
        if (Array.isArray(data.customThemes)) {
          for (const item of data.customThemes) {
            if (item && item.name && !list.some((t) => t.id === item.id)) list.push(item);
          }
        }
        saveCustomThemes(list);
        applyPreferences();
        syncProControls();
        toast("Theme imported");
      } catch (error) {
        toast("Could not import that theme");
      }
    };
    reader.readAsText(file);
  }

  function renderThemeList() {
    const grid = $("#theme-grid");
    if (!grid) return;
    qsa(".theme-swatch", grid).forEach((button) => {
      button.addEventListener("click", () => {
        setTimeout(() => {
          clearCustomVars();
          applyPreferences();
          paintThemeMode();
        }, 0);
      });
    });
    paintThemeMode();
  }

  function paintThemeMode() {
    const prefs = readPrefs();
    const themes = window.hazeTheme;
    const fallbackMode = themes && themes.default === themes.dark ? "dark" : "light";
    qsa("[data-theme-mode]").forEach((b) => b.classList.toggle("is-active", b.dataset.themeMode === (prefs.themeMode || fallbackMode)));
  }

  /* ======================================================================
     sidebar settings UI
     ====================================================================== */

  function renderSidebarSettings() {
    const host = $("#hz-side-items");
    if (!host) return;
    host.innerHTML = "";
    sideConfig.order.forEach((id, index) => {
      const item = SIDE_ITEMS[id];
      const row = document.createElement("div");
      row.className = "hz-side-config" + (sideConfig.itemsHidden.includes(id) ? " is-hidden" : "");
      row.innerHTML =
        '<span class="hz-side-config-ico">' + sideIcon(item.icon) + "</span>" +
        "<b>" + esc(item.label) + "</b>" +
        '<span class="hz-side-config-actions">' +
        '<button type="button" data-side-up="' + id + '" title="Move up" ' + (index === 0 ? "disabled" : "") + ">↑</button>" +
        '<button type="button" data-side-down="' + id + '" title="Move down" ' + (index === sideConfig.order.length - 1 ? "disabled" : "") + ">↓</button>" +
        '<button type="button" data-side-hide="' + id + '" title="' + (sideConfig.itemsHidden.includes(id) ? "Show" : "Hide") + '">' + (sideConfig.itemsHidden.includes(id) ? "○" : "●") + "</button>" +
        "</span>";
      host.appendChild(row);
    });
    const width = $("#hz-side-width");
    if (width) width.value = String(sideConfig.width);
    const label = $("#hz-side-width-label");
    if (label) label.textContent = sideConfig.width + "px";
    const accent = $("#hz-side-accent");
    if (accent && sideConfig.accent) accent.value = sideConfig.accent;
    qsa("[data-side-mode]").forEach((b) => b.classList.toggle("is-active", sideConfig.mode === b.dataset.sideMode));
  }

  function bindSidebarSettings() {
    document.addEventListener("click", (event) => {
      const up = event.target.closest("[data-side-up]");
      const down = event.target.closest("[data-side-down]");
      const hide = event.target.closest("[data-side-hide]");
      if (up || down || hide) {
        const id = (up || down || hide).dataset.sideUp || (up || down || hide).dataset.sideDown || (up || down || hide).dataset.sideHide;
        const index = sideConfig.order.indexOf(id);
        if (up && index > 0) {
          [sideConfig.order[index - 1], sideConfig.order[index]] = [sideConfig.order[index], sideConfig.order[index - 1]];
        } else if (down && index >= 0 && index < sideConfig.order.length - 1) {
          [sideConfig.order[index + 1], sideConfig.order[index]] = [sideConfig.order[index], sideConfig.order[index + 1]];
        } else if (hide) {
          sideConfig.itemsHidden = sideConfig.itemsHidden.includes(id)
            ? sideConfig.itemsHidden.filter((x) => x !== id)
            : [...sideConfig.itemsHidden, id];
        }
        saveSidebar(sideConfig);
        renderSidebarSettings();
        syncProControls();
        return;
      }
      if (event.target.closest("[data-side-accent-reset]")) {
        sideConfig.accent = "";
        saveSidebar(sideConfig);
        syncProControls();
        return;
      }
    });
    document.addEventListener("input", (event) => {
      if (event.target.id === "hz-side-width") {
        sideConfig.width = Number(event.target.value);
        const label = $("#hz-side-width-label");
        if (label) label.textContent = sideConfig.width + "px";
        saveSidebar(sideConfig);
      } else if (event.target.id === "hz-side-accent") {
        sideConfig.accent = event.target.value;
        saveSidebar(sideConfig);
      }
    });
    document.addEventListener("change", (event) => {
      if (event.target.id === "hz-side-accent") {
        sideConfig.accent = event.target.value;
        saveSidebar(sideConfig);
      }
    });
  }

  /* ======================================================================
     custom provider, search history
     ====================================================================== */

  function recordSearch(value) {
    const text = String(value || "").trim();
    if (!text || text.length < 2) return;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) || /^[\w-]+(\.[\w-]+)+(\/|$)/.test(text)) return;
    const list = readJSON(SEARCH_HISTORY_KEY, []);
    const next = [text, ...(Array.isArray(list) ? list : []).filter((x) => x !== text)].slice(0, 30);
    writeJSON(SEARCH_HISTORY_KEY, next);
    renderSearchHistory();
  }

  function renderSearchHistory() {
    const host = $("#hz-search-history");
    if (!host) return;
    const list = readJSON(SEARCH_HISTORY_KEY, []);
    if (!Array.isArray(list) || !list.length) {
      host.innerHTML = '<p class="hz-empty-line">No searches recorded yet.</p>';
      return;
    }
    host.innerHTML = "";
    for (const text of list.slice(0, 8)) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "hz-search-chip";
      button.textContent = text;
      button.addEventListener("click", () => {
        const hidden = $("#sj-search-engine");
        const template = hidden?.value || ENGINE_TEMPLATES.brave;
        browser()?.openUrl?.(template.replace("%s", encodeURIComponent(text)));
      });
      host.appendChild(button);
    }
  }

  function bindSearchSettings() {
    document.addEventListener("change", (event) => {
      if (event.target?.id === "engine-select") syncSearchEngine();
    });
    $("#hz-search-custom-save")?.addEventListener("click", () => {
      const value = ($("#hz-search-custom")?.value || "").trim();
      if (!/\u0025s/.test(value) || !/^https?:\/\//i.test(value)) {
        toast("Use a full http(s) URL containing %s");
        return;
      }
      patchPrefs({ customSearch: value, engine: "custom" });
      syncSearchEngine();
      toast("Custom search provider saved");
    });
    document.addEventListener("submit", (event) => {
      const form = event.target;
      if (form.id === "sj-form") recordSearch($("#sj-address")?.value);
      if (form.id === "hzb-form") recordSearch($("#hzb-url")?.value);
    }, true);
  }

  /* ======================================================================
     dashboard
     ====================================================================== */

  function hostOf(url) {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return String(url || "").replace(/^https?:\/\//, "").split("/")[0];
    }
  }
  function labelOf(url) {
    return hostOf(url) || "site";
  }
  function favicon(url) {
    if (readPrefs().loadFavicons === false) {
      return "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
    }
    return "https://www.google.com/s2/favicons?domain=" + encodeURIComponent(hostOf(url)) + "&sz=64";
  }

  function renderDashboard() {
    const host = $("#hz-dash");
    if (!host) return;
    const prefs = readPrefs();
    const history = bridge()?.loadHistory?.() || readJSON(HISTORY_KEY, []);
    const bookmarks = bridge()?.loadBookmarks?.() || readJSON(BOOKMARKS_KEY, []);
    const closed = browser()?.closedTabs?.() || [];

    const recent = $("#hz-dash-recent");
    if (recent) {
      const items = (Array.isArray(history) ? history : []).slice(0, 4);
      recent.innerHTML = "";
      if (!items.length) recent.innerHTML = '<p class="hz-dash-empty">Sites you visit will land here.</p>';
      for (const item of items) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "hz-dash-item";
        button.title = item.url;
        button.innerHTML = '<img alt="" src="' + favicon(item.url) + '" />' + "<span>" + esc(labelOf(item.url)) + "</span>";
        button.addEventListener("click", () => browser()?.openUrl?.(item.url));
        recent.appendChild(button);
      }
    }

    const favorites = $("#hz-dash-favorites");
    if (favorites) {
      const items = (Array.isArray(bookmarks) ? bookmarks : []).filter((b) => b.pinned !== false).slice(0, 4);
      favorites.innerHTML = "";
      if (!items.length) {
        favorites.innerHTML = '<p class="hz-dash-empty">Star a site to keep it here. <button type="button" data-dash-add-current>Add current</button></p>';
      }
      for (const item of items) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "hz-dash-item";
        button.title = item.url;
        button.innerHTML = '<img alt="" src="' + favicon(item.url) + '" />' + "<span>" + esc(item.title || item.label || labelOf(item.url)) + "</span>";
        button.addEventListener("click", () => browser()?.openUrl?.(item.url));
        favorites.appendChild(button);
      }
    }

    const topHost = $("#hz-dash-top");
    if (topHost) {
      const counts = new Map();
      for (const item of Array.isArray(history) ? history : []) {
        const hostName = hostOf(item.url);
        if (!hostName) continue;
        const entry = counts.get(hostName) || { host: hostName, url: item.url, count: 0 };
        entry.count += 1;
        counts.set(hostName, entry);
      }
      const items = [...counts.values()].sort((a, b) => b.count - a.count).slice(0, 4);
      topHost.innerHTML = "";
      if (!items.length) topHost.innerHTML = '<p class="hz-dash-empty">Visit a few sites and your most-used hosts appear here.</p>';
      for (const item of items) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "hz-dash-item";
        button.title = item.url;
        button.innerHTML = '<img alt="" src="' + favicon(item.url) + '" />' + "<span>" + esc(item.host) + "</span><em>" + item.count + "</em>";
        button.addEventListener("click", () => browser()?.openUrl?.(item.url));
        topHost.appendChild(button);
      }
    }

    const closedHost = $("#hz-dash-closed");
    if (closedHost) {
      const items = (Array.isArray(closed) ? closed : []).slice(-3).reverse();
      closedHost.innerHTML = "";
      if (!items.length) closedHost.innerHTML = '<p class="hz-dash-empty">Closed tabs appear here this session.</p>';
      for (const item of items) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "hz-dash-item hz-dash-closed-item";
        button.title = item.url || item.label;
        button.innerHTML = '<span class="hz-dash-close-mark">×</span><span>' + esc(item.label || labelOf(item.url)) + "</span>";
        button.addEventListener("click", () => browser()?.openUrl?.(item.url || "haze://" + (item.view || "home")));
        closedHost.appendChild(button);
      }
    }

    const engine = $("#hz-dash-engine-select");
    if (engine) {
      const current = prefs.engine || "brave";
      engine.value = ENGINE_TEMPLATES[current] ? current : current === "custom" ? "custom" : "brave";
    }
    syncDashboardVisibility();
    updateStar();
  }

  function syncDashboardVisibility() {
    const prefs = readPrefs();
    const host = $("#hz-dash");
    if (!host) return;
    const recent = qs('[data-dash-block="recent"]', host);
    const favorites = qs('[data-dash-block="favorites"]', host);
    const top = qs('[data-dash-block="top"]', host);
    const closed = qs('[data-dash-block="closed"]', host);
    if (recent) recent.hidden = prefs.dashRecent === false;
    if (favorites) favorites.hidden = prefs.dashFavorites === false;
    if (top) top.hidden = prefs.dashTop === false;
    if (closed) closed.hidden = prefs.dashClosed === false;
  }

  function initDashboard() {
    renderDashboard();
    const dashHost = $("#hz-dash");
    const dashToggle = $("#hz-dash-toggle");
    if (dashHost && dashToggle) {
      dashToggle.addEventListener("click", () => {
        const open = dashHost.getAttribute("data-open") === "1";
        dashHost.setAttribute("data-open", open ? "0" : "1");
        dashToggle.setAttribute("aria-expanded", String(!open));
        if (!open) renderDashboard();
      });
    }
    const engine = $("#hz-dash-engine-select");
    engine?.addEventListener("change", () => setEngine(engine.value));
    $("#hz-dash-customize")?.addEventListener("click", () => openSettings("home"));
    qs("[data-dash-clear='recent']")?.addEventListener("click", () => {
      try {
        localStorage.removeItem(HISTORY_KEY);
      } catch {}
      window.dispatchEvent(new CustomEvent("haze:history-changed"));
      renderDashboard();
      toast("Dashboard recents cleared");
    });
    qs("[data-dash-open='bookmarks']")?.addEventListener("click", () => window.hazeLibrary?.open("bookmarks"));
    qs("[data-dash-restore]")?.addEventListener("click", () => {
      browser()?.restoreClosed?.();
      renderDashboard();
    });
    document.addEventListener("click", (event) => {
      if (event.target.closest("[data-dash-add-current]")) {
        window.hazeLibrary?.addCurrent?.();
      }
    });
    window.addEventListener("haze:history-changed", renderDashboard);
    window.addEventListener("haze:bookmarks-changed", renderDashboard);
    document.addEventListener("haze:tabs-changed", renderDashboard);
    document.addEventListener("haze:navigate", renderDashboard);
    setTimeout(renderDashboard, 500);
  }

  /* ======================================================================
     bookmark helpers
     ====================================================================== */

  function normalizeUrl(raw) {
    let url = String(raw || "").trim();
    if (!url) return "";
    if (!/^https?:\/\//i.test(url)) url = "https://" + url;
    try {
      return new URL(url).href;
    } catch {
      return "";
    }
  }
  function bookmarkList() {
    const list = bridge()?.loadBookmarks?.() || readJSON(BOOKMARKS_KEY, []);
    return Array.isArray(list) ? list.filter((b) => b && b.url) : [];
  }
  function saveBookmarkList(list) {
    if (bridge()?.saveBookmarks) bridge().saveBookmarks(list);
    else {
      writeJSON(BOOKMARKS_KEY, list);
      window.dispatchEvent(new CustomEvent("haze:bookmarks-changed"));
    }
    renderDashboard();
    updateStar();
    window.hazeLibrary?.render?.();
  }
  function findBookmark(url) {
    const target = normalizeUrl(url);
    return bookmarkList().find((b) => normalizeUrl(b.url) === target);
  }
  function addBookmark(data) {
    const url = normalizeUrl(data.url);
    if (!url) {
      toast("That address is not valid");
      return null;
    }
    const list = bookmarkList();
    if (findBookmark(url)) {
      toast("Already bookmarked");
      return null;
    }
    const item = {
      url,
      label: data.title || labelOf(url),
      title: data.title || labelOf(url),
      folder: String(data.folder || "").trim().slice(0, 40),
      pinned: data.pinned !== false,
      createdAt: Date.now(),
    };
    list.push(item);
    saveBookmarkList(list);
    toast("Bookmarked " + item.title);
    return item;
  }
  function removeBookmark(url) {
    saveBookmarkList(bookmarkList().filter((b) => normalizeUrl(b.url) !== normalizeUrl(url)));
  }
  function toggleCurrentBookmark() {
    const tab = browser()?.active?.();
    if (!tab || tab.kind !== "url" || !tab.url) {
      toast("Open a site first, then bookmark it");
      return;
    }
    const existing = findBookmark(tab.url);
    if (existing) {
      removeBookmark(tab.url);
      toast("Bookmark removed");
    } else {
      addBookmark({ url: tab.url, title: tab.label || labelOf(tab.url) });
    }
    updateStar();
  }
  function updateStar() {
    const star = $("#hzb-star");
    if (!star) return;
    const tab = browser()?.active?.();
    const on = !!(tab?.kind === "url" && findBookmark(tab.url));
    star.classList.toggle("is-on", on);
    star.setAttribute("aria-pressed", String(on));
    star.title = on ? "Remove bookmark (Ctrl+D)" : "Bookmark this page (Ctrl+D)";
  }

  /* ======================================================================
     library
     ====================================================================== */

  const LIB_COPY = {
    bookmarks: {
      title: "Bookmarks",
      sub: "The sites you keep, saved on this device.",
    },
    history: {
      title: "History",
      sub: "A local record of sites opened through Haze.",
    },
    downloads: {
      title: "Downloads",
      sub: "Real files fetched by this browser, with live progress.",
    },
    reading: {
      title: "Reading list",
      sub: "Pages you saved for later, kept on this device.",
    },
  };
  const libState = { tab: "bookmarks", query: "", folder: "all" };

  function openLibrary(tab) {
    const target = tab === "history" || tab === "downloads" || tab === "reading" ? tab : "bookmarks";
    const b = browser();
    if (b?.go) b.go("library");
    libState.tab = target;
    setTimeout(() => setLibraryTab(target), 0);
  }

  function setLibraryTab(tab) {
    libState.tab = tab === "history" || tab === "downloads" || tab === "reading" ? tab : "bookmarks";
    qsa("[data-lib-tab]").forEach((button) => {
      const on = button.dataset.libTab === libState.tab;
      button.classList.toggle("is-active", on);
      button.setAttribute("aria-selected", String(on));
    });
    const copy = LIB_COPY[libState.tab];
    const title = $("#hz-lib-title");
    const sub = $("#hz-lib-sub");
    if (title) title.textContent = copy.title;
    if (sub) sub.textContent = copy.sub;
    renderLibrary();
    paintSideActive();
  }

  function renderLibrary() {
    const body = $("#hz-lib-body");
    const actions = $("#hz-lib-actions");
    if (!body || !actions) return;
    qsa("[data-lib-tab]").forEach((button) => {
      const counts = {
        bookmarks: bookmarkList().length,
        history: (bridge()?.loadHistory?.() || readJSON(HISTORY_KEY, [])).length,
        downloads: downloads().length,
        reading: readingList().length,
      };
      const el = button.querySelector("span");
      if (el) el.textContent = String(counts[button.dataset.libTab] || 0);
    });
    if (libState.tab === "bookmarks") renderBookmarks(body, actions);
    else if (libState.tab === "history") renderHistory(body, actions);
    else if (libState.tab === "reading") renderReading(body, actions);
    else renderDownloads(body, actions);
    updateStar();
  }

  function renderBookmarks(body, actions) {
    actions.innerHTML =
      '<button type="button" class="hz-lib-primary" data-lib-add-bookmark>+ Bookmark</button>' +
      '<button type="button" class="hz-lib-ghost" data-lib-import>Import</button>' +
      '<button type="button" class="hz-lib-ghost" data-lib-export>Export</button>' +
      '<input id="hz-bookmark-import" type="file" accept="application/json,.json" hidden />';
    const folders = ["all", ...new Set(bookmarkList().map((b) => b.folder).filter(Boolean))];
    if (!folders.includes(libState.folder) && libState.folder !== "unfiled") libState.folder = "all";
    const filtered = bookmarkList().filter((b) => {
      if (libState.folder === "unfiled") return !b.folder;
      if (libState.folder !== "all") return b.folder === libState.folder;
      return true;
    }).filter((b) => {
      const q = libState.query.toLowerCase();
      return !q || (b.title || b.label || "").toLowerCase().includes(q) || b.url.toLowerCase().includes(q) || (b.folder || "").toLowerCase().includes(q);
    });
    body.innerHTML =
      '<div class="hz-lib-toolbar">' +
      '<label class="hz-lib-search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M15.8 15.8 20.5 20.5"/></svg><input id="hz-lib-search" type="search" placeholder="Filter bookmarks…" value="' + esc(libState.query) + '" /></label>' +
      '<select id="hz-lib-folder" aria-label="Folder">' + folders.map((f) => '<option value="' + esc(f) + '"' + (libState.folder === f ? " selected" : "") + ">" + (f === "all" ? "All folders" : esc(f)) + "</option>").join("") + '<option value="unfiled"' + (libState.folder === "unfiled" ? " selected" : "") + ">Unfiled</option></select>" +
      "</div>" +
      '<div class="hz-lib-list" id="hz-bookmark-list"></div>';
    const listHost = $("#hz-bookmark-list");
    if (!filtered.length) {
      listHost.innerHTML = '<div class="hz-lib-empty"><b>No bookmarks here yet</b><span>Use the star in the toolbar, or add one above.</span></div>';
      return;
    }
    const groups = new Map();
    for (const item of filtered) {
      const folder = item.folder || "Unfiled";
      if (!groups.has(folder)) groups.set(folder, []);
      groups.get(folder).push(item);
    }
    for (const [folder, items] of groups) {
      const group = document.createElement("section");
      group.className = "hz-lib-group";
      group.innerHTML = '<div class="hz-lib-group-head"><b>' + esc(folder) + '</b><span>' + items.length + "</span></div>";
      const rows = document.createElement("div");
      rows.className = "hz-lib-rows";
      for (const item of items) {
        const row = document.createElement("div");
        row.className = "hz-lib-row";
        row.innerHTML =
          '<img class="hz-lib-fav" alt="" src="' + favicon(item.url) + '" />' +
          '<div class="hz-lib-row-main"><b>' + esc(item.title || item.label || labelOf(item.url)) + "</b><small>" + esc(item.url) + "</small></div>" +
          '<div class="hz-lib-row-actions">' +
          '<button type="button" data-bm-open="' + esc(item.url) + '" title="Open">Open</button>' +
          '<button type="button" data-bm-pin="' + esc(item.url) + '" class="' + (item.pinned !== false ? "is-on" : "") + '" title="' + (item.pinned !== false ? "Unpin favorite" : "Pin favorite") + '">★</button>' +
          '<button type="button" data-bm-edit="' + esc(item.url) + '" title="Edit">Edit</button>' +
          '<button type="button" data-bm-delete="' + esc(item.url) + '" class="danger" title="Delete">×</button>' +
          "</div>";
        rows.appendChild(row);
      }
      group.appendChild(rows);
      listHost.appendChild(group);
    }
  }

  function renderHistory(body, actions) {
    actions.innerHTML =
      '<button type="button" class="hz-lib-ghost" data-lib-export-history>Export</button>' +
      '<button type="button" class="hz-lib-danger" data-lib-clear-history>Clear history</button>';
    const list = (bridge()?.loadHistory?.() || readJSON(HISTORY_KEY, [])) || [];
    const q = libState.query.toLowerCase();
    const filtered = list.filter((item) => !q || item.url.toLowerCase().includes(q));
    body.innerHTML =
      '<div class="hz-lib-toolbar"><label class="hz-lib-search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M15.8 15.8 20.5 20.5"/></svg><input id="hz-lib-search" type="search" placeholder="Search history…" value="' + esc(libState.query) + '" /></label>' +
      '<span class="hz-lib-pill">' + (readPrefs().privateMode ? "Private session" : readPrefs().recordHistory ? "Recording on" : "Recording off") + "</span></div>" +
      '<div class="hz-lib-list" id="hz-history-list"></div>';
    const host = $("#hz-history-list");
    if (!filtered.length) {
      host.innerHTML = '<div class="hz-lib-empty"><b>No history yet</b><span>Turn on “Remember visited sites” in Settings → General, then browse.</span></div>';
      return;
    }
    const groups = new Map();
    for (const item of filtered) {
      const date = new Date(item.t || Date.now());
      const key = date.toDateString();
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    }
    for (const [day, items] of groups) {
      const group = document.createElement("section");
      group.className = "hz-lib-group";
      group.innerHTML = '<div class="hz-lib-group-head"><b>' + esc(dayLabel(day)) + '</b><span>' + items.length + "</span></div>";
      const rows = document.createElement("div");
      rows.className = "hz-lib-rows";
      for (const item of items) {
        const row = document.createElement("div");
        row.className = "hz-lib-row";
        row.innerHTML =
          '<img class="hz-lib-fav" alt="" src="' + favicon(item.url) + '" />' +
          '<div class="hz-lib-row-main"><b>' + esc(labelOf(item.url)) + "</b><small>" + esc(item.url) + "</small></div>" +
          '<time class="hz-lib-time">' + new Date(item.t || Date.now()).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) + "</time>" +
          '<div class="hz-lib-row-actions"><button type="button" data-hist-open="' + esc(item.url) + '">Open</button><button type="button" data-hist-delete="' + esc(item.url) + '" class="danger">×</button></div>';
        rows.appendChild(row);
      }
      group.appendChild(rows);
      host.appendChild(group);
    }
  }

  function dayLabel(value) {
    const date = new Date(value);
    const today = new Date();
    const yesterday = new Date(Date.now() - 86400000);
    if (date.toDateString() === today.toDateString()) return "Today";
    if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
    return date.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" });
  }

  /* ======================================================================
     reading list
     ====================================================================== */

  let readingItems = readJSON(READING_KEY, []);
  if (!Array.isArray(readingItems)) readingItems = [];

  function readingList() {
    return readingItems;
  }

  function saveReadingList() {
    writeJSON(READING_KEY, readingItems.slice(0, 400));
    const count = $("#hz-lib-count-reading");
    if (count) count.textContent = String(readingItems.length);
    window.dispatchEvent(new CustomEvent("haze:reading-changed"));
  }

  function findReading(url) {
    const target = normalizeUrl(url);
    return readingItems.find((item) => normalizeUrl(item.url) === target) || null;
  }

  function pageTitleNow() {
    try {
      const frame = document.getElementById("sj-frame");
      const title = frame?.contentDocument?.title || "";
      if (title.trim()) return title.trim().slice(0, 120);
    } catch {}
    return "";
  }

  function currentPageUrl() {
    const tab = browser()?.active?.();
    if (!tab || tab.kind !== "url") return "";
    const live = browser()?.currentUrl?.();
    return live || tab.url || "";
  }

  function addReading(url, title) {
    const normalized = normalizeUrl(url);
    if (!normalized) return null;
    const existing = findReading(normalized);
    if (existing) return existing;
    const item = {
      url: normalized,
      title: String(title || pageTitleNow() || labelOf(normalized)).trim().slice(0, 120),
      addedAt: Date.now(),
      read: false,
    };
    readingItems.unshift(item);
    if (readingItems.length > 400) readingItems.length = 400;
    saveReadingList();
    return item;
  }

  function removeReading(url) {
    const target = normalizeUrl(url);
    const before = readingItems.length;
    readingItems = readingItems.filter((item) => normalizeUrl(item.url) !== target);
    if (readingItems.length !== before) saveReadingList();
  }

  function toggleReadingRead(url) {
    const item = findReading(url);
    if (!item) return;
    item.read = !item.read;
    saveReadingList();
  }

  function addCurrentReading() {
    const tab = browser()?.active?.();
    if (tab?.kind === "url") {
      const url = currentPageUrl();
      if (findReading(url)) {
        toast("Already in your reading list");
        return;
      }
      addReading(url, pageTitleNow() || tab.label);
      toast("Saved to reading list");
      return;
    }
    openModal({
      title: "Add to reading list",
      description: "Paste an address to save it for later.",
      fields: [
        { name: "url", label: "Address", placeholder: "https://example.com", required: true },
        { name: "title", label: "Name (optional)", placeholder: "Article title" },
      ],
      submit: "Save page",
    }).then((values) => {
      if (!values?.url) return;
      const url = normalizeUrl(values.url);
      if (!url) {
        toast("That address is not valid");
        return;
      }
      const existing = findReading(url);
      if (existing) {
        const title = String(values.title || "").trim().slice(0, 120);
        if (title && title !== existing.title) {
          existing.title = title;
          saveReadingList();
          toast("Reading list entry updated");
        } else {
          toast("Already in your reading list");
        }
        return;
      }
      addReading(url, values.title || labelOf(url));
      toast("Saved to reading list");
    });
  }

  function toggleReading(url, title) {
    if (!url) return false;
    const existing = findReading(url);
    if (existing) {
      removeReading(url);
      toast("Removed from reading list");
      return false;
    }
    addReading(url, title);
    toast("Saved to reading list");
    return true;
  }

  function markAllReadingRead() {
    let changed = 0;
    for (const item of readingItems) {
      if (!item.read) {
        item.read = true;
        changed++;
      }
    }
    if (changed) saveReadingList();
    toast(changed ? "Marked " + changed + " page" + (changed === 1 ? "" : "s") + " read" : "Everything is already read");
  }

  function clearReadReading() {
    const read = readingItems.filter((item) => item.read);
    if (!read.length) {
      toast("No read pages to clear");
      return;
    }
    proConfirm("Remove " + read.length + " read page" + (read.length === 1 ? "" : "s") + " from your reading list?").then((ok) => {
      if (!ok) return;
      readingItems = readingItems.filter((item) => !item.read);
      saveReadingList();
      toast("Read pages removed");
    });
  }

  function renderReading(body, actions) {
    const unread = readingItems.filter((item) => !item.read).length;
    const read = readingItems.length - unread;
    actions.innerHTML =
      '<button type="button" class="hz-lib-primary" data-lib-add-reading>+ Add page</button>' +
      (unread ? '<button type="button" class="hz-lib-ghost" data-lib-reading-markall>Mark all read</button>' : "") +
      (read ? '<button type="button" class="hz-lib-ghost" data-lib-reading-clear-read>Clear read</button>' : "");
    const q = libState.query.trim().toLowerCase();
    const filtered = readingItems.filter((item) => {
      if (!q) return true;
      return (item.title || "").toLowerCase().includes(q) || item.url.toLowerCase().includes(q);
    });
    body.innerHTML =
      '<div class="hz-lib-toolbar">' +
      '<label class="hz-lib-search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M15.8 15.8 20.5 20.5"/></svg><input id="hz-lib-search" type="search" placeholder="Filter reading list…" value="' + esc(libState.query) + '" /></label>' +
      '<span class="hz-lib-pill">' + unread + ' unread</span><span class="hz-lib-pill">' + read + ' read</span>' +
      "</div>" +
      '<div class="hz-lib-list" id="hz-reading-list"></div>';
    const host = $("#hz-reading-list");
    if (!filtered.length) {
      host.innerHTML = '<div class="hz-lib-empty"><b>' + (readingItems.length ? "No pages match that filter" : "Your reading list is empty") + '</b><span>' + (readingItems.length ? "Try another word." : "Open a page, then use Page tools → Save to reading list.") + "</span></div>";
      return;
    }
    const group = document.createElement("section");
    group.className = "hz-lib-group";
    group.innerHTML = '<div class="hz-lib-group-head"><b>Saved for later</b><span>' + filtered.length + "</span></div>";
    const rows = document.createElement("div");
    rows.className = "hz-lib-rows";
    for (const item of filtered) {
      const row = document.createElement("div");
      row.className = "hz-lib-row" + (item.read ? " is-read" : "");
      const when = new Date(item.addedAt || Date.now());
      row.innerHTML =
        '<img class="hz-lib-fav" alt="" src="' + favicon(item.url) + '" />' +
        '<div class="hz-lib-row-main"><b>' + esc(item.title || labelOf(item.url)) + (item.read ? '<span class="hz-lib-read-mark">read</span>' : "") + "</b><small>" + esc(item.url) + "</small></div>" +
        '<time class="hz-lib-time" datetime="' + when.toISOString() + '">' + esc(dayLabel(when.toDateString())) + "</time>" +
        '<div class="hz-lib-row-actions">' +
        '<button type="button" data-reading-open="' + esc(item.url) + '" title="Open" aria-label="Open ' + esc(item.title || labelOf(item.url)) + '">Open</button>' +
        '<button type="button" data-reading-toggle="' + esc(item.url) + '" class="' + (item.read ? "is-on" : "") + '" title="' + (item.read ? "Mark unread" : "Mark read") + '" aria-label="' + (item.read ? "Mark unread: " : "Mark read: ") + esc(item.title || labelOf(item.url)) + '" aria-pressed="' + (item.read ? "true" : "false") + '">' + (item.read ? "✓" : "○") + "</button>" +
        '<button type="button" data-reading-remove="' + esc(item.url) + '" class="danger" title="Remove" aria-label="Remove from reading list: ' + esc(item.title || labelOf(item.url)) + '">×</button>' +
        "</div>";
      rows.appendChild(row);
    }
    group.appendChild(rows);
    host.appendChild(group);
  }

  function bindLibraryEvents() {
    $("#hz-lib-tabs")?.addEventListener("click", (event) => {
      const tab = event.target.closest("[data-lib-tab]");
      if (tab) {
        libState.query = "";
        libState.folder = "all";
        setLibraryTab(tab.dataset.libTab);
      }
    });
    document.addEventListener("click", (event) => {
      const add = event.target.closest("[data-lib-add-bookmark]");
      if (add) {
        openBookmarkDialog();
        return;
      }
      if (event.target.closest("[data-lib-import]")) {
        $("#hz-bookmark-import")?.click();
        return;
      }
      if (event.target.closest("[data-lib-export]")) {
        exportBookmarks();
        return;
      }
      if (event.target.closest("[data-lib-export-history]")) {
        exportHistory();
        return;
      }
      if (event.target.closest("[data-lib-clear-history]")) {
        proConfirm("Clear all local history? Bookmarks and downloads are not affected.").then((ok) => {
          if (!ok) return;
          try {
            localStorage.removeItem(HISTORY_KEY);
          } catch {}
          window.dispatchEvent(new CustomEvent("haze:history-changed"));
          renderLibrary();
          toast("History cleared");
        });
        return;
      }
      if (event.target.closest("[data-lib-clear-finished]")) {
        window.hazeLibrary?.clearFinished?.();
        return;
      }
      if (event.target.closest("[data-lib-add-reading]")) {
        addCurrentReading();
        return;
      }
      if (event.target.closest("[data-lib-reading-markall]")) {
        markAllReadingRead();
        return;
      }
      if (event.target.closest("[data-lib-reading-clear-read]")) {
        clearReadReading();
        return;
      }
      const readingOpen = event.target.closest("[data-reading-open]");
      if (readingOpen) return void browser()?.openUrl?.(readingOpen.dataset.readingOpen);
      const readingToggle = event.target.closest("[data-reading-toggle]");
      if (readingToggle) {
        toggleReadingRead(readingToggle.dataset.readingToggle);
        return;
      }
      const readingRemove = event.target.closest("[data-reading-remove]");
      if (readingRemove) {
        const url = readingRemove.dataset.readingRemove;
        const item = findReading(url);
        proConfirm("Remove “" + (item?.title || url) + "” from your reading list?").then((ok) => {
          if (!ok) return;
          removeReading(url);
        });
        return;
      }
      const openBm = event.target.closest("[data-bm-open]");
      if (openBm) return void browser()?.openUrl?.(openBm.dataset.bmOpen);
      const pinBm = event.target.closest("[data-bm-pin]");
      if (pinBm) {
        const list = bookmarkList();
        const item = list.find((b) => normalizeUrl(b.url) === normalizeUrl(pinBm.dataset.bmPin));
        if (item) {
          item.pinned = item.pinned === false;
          saveBookmarkList(list);
          renderLibrary();
        }
        return;
      }
      const editBm = event.target.closest("[data-bm-edit]");
      if (editBm) {
        const item = bookmarkList().find((b) => normalizeUrl(b.url) === normalizeUrl(editBm.dataset.bmEdit));
        if (item) openBookmarkDialog(item);
        return;
      }
      const delBm = event.target.closest("[data-bm-delete]");
      if (delBm) {
        const url = delBm.dataset.bmDelete;
        const item = findBookmark(url);
        proConfirm("Delete bookmark “" + (item?.title || item?.label || url) + "”?").then((ok) => {
          if (!ok) return;
          removeBookmark(url);
          renderLibrary();
        });
        return;
      }
      const histOpen = event.target.closest("[data-hist-open]");
      if (histOpen) return void browser()?.openUrl?.(histOpen.dataset.histOpen);
      const histDelete = event.target.closest("[data-hist-delete]");
      if (histDelete) {
        const list = (bridge()?.loadHistory?.() || readJSON(HISTORY_KEY, [])).filter((item) => item.url !== histDelete.dataset.histDelete);
        writeJSON(HISTORY_KEY, list);
        window.dispatchEvent(new CustomEvent("haze:history-changed"));
        renderLibrary();
        return;
      }
    });
    document.addEventListener("input", (event) => {
      if (event.target.id === "hz-lib-search") {
        libState.query = event.target.value;
        clearTimeout(bindLibraryEvents._timer);
        bindLibraryEvents._timer = setTimeout(() => {
          const scroll = event.target.selectionStart;
          renderLibrary();
          const next = $("#hz-lib-search");
          if (next) {
            next.focus();
            next.setSelectionRange(scroll, scroll);
          }
        }, 140);
      }
    });
    document.addEventListener("change", (event) => {
      if (event.target.id === "hz-lib-folder") {
        libState.folder = event.target.value;
        renderLibrary();
      }
      if (event.target.id === "hz-bookmark-import") {
        importBookmarks(event.target.files?.[0]);
      }
    });
    window.addEventListener("haze:reading-changed", () => {
      if (browser()?.active?.()?.view === "library") renderLibrary();
    });
  }

  function openBookmarkDialog(existing) {
    const fields = [
      { name: "title", label: "Name", value: existing?.title || existing?.label || "", placeholder: "YouTube" },
      { name: "url", label: "Address", value: existing?.url || "", placeholder: "https://youtube.com", required: true },
      { name: "folder", label: "Folder", value: existing?.folder || "", placeholder: "Media" },
    ];
    openModal({
      title: existing ? "Edit bookmark" : "Add bookmark",
      description: "Bookmarks stay in this browser and appear on the home dashboard.",
      fields,
      submit: existing ? "Save changes" : "Add bookmark",
    }).then((values) => {
      if (!values) return;
      const url = normalizeUrl(values.url);
      if (!url) {
        toast("That address is not valid");
        return;
      }
      const list = bookmarkList();
      if (existing) {
        const item = list.find((b) => normalizeUrl(b.url) === normalizeUrl(existing.url));
        if (item) {
          item.title = values.title.trim() || labelOf(url);
          item.label = item.title;
          item.url = url;
          item.folder = values.folder.trim();
          saveBookmarkList(list);
          toast("Bookmark updated");
        }
      } else {
        addBookmark({ url, title: values.title.trim(), folder: values.folder });
      }
      renderLibrary();
    });
  }

  function exportBookmarks() {
    const blob = new Blob([JSON.stringify({ kind: "haze-bookmarks", version: 1, bookmarks: bookmarkList() }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "haze-bookmarks.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast("Bookmarks exported");
  }
  function exportHistory() {
    const list = bridge()?.loadHistory?.() || readJSON(HISTORY_KEY, []);
    const blob = new Blob([JSON.stringify({ kind: "haze-history", version: 1, history: list }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "haze-history.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast("History exported");
  }
  function importBookmarks(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result || "{}"));
        const items = Array.isArray(data) ? data : Array.isArray(data.bookmarks) ? data.bookmarks : [];
        if (!items.length) throw new Error("empty");
        const list = bookmarkList();
        let added = 0;
        for (const raw of items) {
          const url = normalizeUrl(raw.url);
          if (!url || list.some((b) => normalizeUrl(b.url) === url)) continue;
          list.push({
            url,
            label: String(raw.title || raw.label || labelOf(url)).slice(0, 90),
            title: String(raw.title || raw.label || labelOf(url)).slice(0, 90),
            folder: String(raw.folder || "").slice(0, 40),
            pinned: raw.pinned !== false,
            createdAt: raw.createdAt || Date.now(),
          });
          added++;
        }
        saveBookmarkList(list);
        renderLibrary();
        toast(added ? "Imported " + added + " bookmark" + (added === 1 ? "" : "s") : "Nothing new to import");
      } catch {
        toast("Could not import that bookmark file");
      }
    };
    reader.readAsText(file);
  }

  /* ======================================================================
     downloads
     ====================================================================== */

  let dlFilesDb = null;
  function dlDb() {
    if (!("indexedDB" in window)) return Promise.reject(new Error("IndexedDB unavailable"));
    if (!dlFilesDb) {
      dlFilesDb = new Promise((resolve, reject) => {
        const req = indexedDB.open("haze-downloads-v1", 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains("files")) req.result.createObjectStore("files");
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dlFilesDb;
  }
  async function dlPut(id, blob) {
    const db = await dlDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction("files", "readwrite");
      tx.objectStore("files").put(blob, id);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  }
  async function dlGet(id) {
    const db = await dlDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("files", "readonly");
      const req = tx.objectStore("files").get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }
  async function dlDelete(id) {
    try {
      const db = await dlDb();
      await new Promise((resolve) => {
        const tx = db.transaction("files", "readwrite");
        tx.objectStore("files").delete(id);
        tx.oncomplete = resolve;
        tx.onerror = resolve;
      });
    } catch {}
  }

  let dlList = readJSON(DOWNLOADS_KEY, []);
  if (!Array.isArray(dlList)) dlList = [];
  for (const item of dlList) {
    if (item.status === "downloading") {
      item.status = "failed";
      item.error = "Interrupted by a reload";
      item.speed = 0;
    }
  }
  const dlControllers = new Map();

  function downloads() {
    return dlList;
  }
  function saveDownloads() {
    writeJSON(DOWNLOADS_KEY, dlList);
    const count = $("#hz-lib-count-downloads");
    if (count) count.textContent = String(dlList.length);
  }
  function downloadById(id) {
    return dlList.find((d) => d.id === id);
  }
  function formatBytes(n) {
    const value = Number(n) || 0;
    if (value < 1024) return value + " B";
    if (value < 1048576) return (value / 1024).toFixed(1) + " KB";
    if (value < 1073741824) return (value / 1048576).toFixed(1) + " MB";
    return (value / 1073741824).toFixed(2) + " GB";
  }
  function formatSpeed(bytes, ms) {
    if (!bytes || !ms) return "—";
    return formatBytes(bytes / (ms / 1000)) + "/s";
  }

  function startDownload(rawUrl, name, retryId) {
    let url;
    try {
      url = new URL(rawUrl, location.href);
    } catch {
      toast("Enter a full http(s) URL");
      return;
    }
    if (!/^https?:$/.test(url.protocol)) {
      toast("Only http and https downloads are supported");
      return;
    }
    const id = retryId || (crypto.randomUUID ? crypto.randomUUID() : "dl-" + Date.now().toString(36));
    const item = retryId
      ? downloadById(retryId)
      : {
          id,
          url: url.href,
          name: (name || url.pathname.split("/").filter(Boolean).pop() || "download").slice(0, 90),
          status: "downloading",
          received: 0,
          total: 0,
          started: Date.now(),
          ended: 0,
          speed: 0,
          type: "",
          error: "",
          createdAt: Date.now(),
        };
    if (!item) return;
    if (retryId) {
      item.status = "downloading";
      item.received = 0;
      item.total = 0;
      item.started = Date.now();
      item.ended = 0;
      item.speed = 0;
      item.error = "";
    } else {
      dlList.unshift(item);
    }
    saveDownloads();
    renderLibrary();
    const controller = new AbortController();
    dlControllers.set(id, controller);
    fetch(item.url, { mode: "cors", credentials: "omit", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("HTTP " + response.status);
        const total = Number(response.headers.get("content-length") || 0);
        item.total = total;
        item.type = response.headers.get("content-type") || "";
        const disposition = response.headers.get("content-disposition") || "";
        const match = disposition.match(/filename\*?=(?:UTF-8'')?["']?([^"';]+)/i);
        if (match) item.name = decodeURIComponent(match[1]).slice(0, 90);
        const reader = response.body?.getReader();
        if (!reader) {
          const blob = await response.blob();
          item.received = blob.size;
          await dlPut(id, blob);
          item.status = "done";
          item.ended = Date.now();
          item.speed = 0;
          saveDownloads();
          renderLibrary();
          return;
        }
        const chunks = [];
        let received = 0;
        let lastPaint = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          received += value.byteLength;
          item.received = received;
          item.speed = received / Math.max(0.25, (Date.now() - item.started) / 1000);
          const now = performance.now();
          if (now - lastPaint > 140) {
            lastPaint = now;
            saveDownloads();
            renderLibrary();
          }
        }
        const blob = new Blob(chunks, { type: item.type || "application/octet-stream" });
        await dlPut(id, blob);
        item.received = blob.size;
        item.total = item.total || blob.size;
        item.status = "done";
        item.ended = Date.now();
        item.speed = 0;
        saveDownloads();
        renderLibrary();
        toast("Downloaded " + item.name);
      })
      .catch((error) => {
        if (error?.name === "AbortError") {
          item.status = "cancelled";
          item.error = "Cancelled";
        } else {
          item.status = "failed";
          item.error = error?.message || "Network or CORS blocked";
        }
        item.ended = Date.now();
        item.speed = 0;
        saveDownloads();
        renderLibrary();
      })
      .finally(() => {
        dlControllers.delete(id);
      });
  }

  function cancelDownload(id) {
    dlControllers.get(id)?.abort();
  }
  async function openDownload(id, save) {
    const item = downloadById(id);
    if (!item) return;
    try {
      const blob = await dlGet(id);
      if (!blob) {
        toast("The file is no longer stored on this device");
        return;
      }
      const url = URL.createObjectURL(blob);
      if (save) {
        const a = document.createElement("a");
        a.href = url;
        a.download = item.name || "haze-download";
        a.click();
      } else {
        const win = window.open(url, "_blank", "noopener");
        if (!win) toast("Popup blocked — use Save instead");
      }
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      toast("Could not open that download");
    }
  }
  async function deleteDownload(id, quiet) {
    const item = downloadById(id);
    if (!item) return;
    if (!quiet) {
      const ok = await proConfirm("Remove “" + item.name + "” and its stored file?");
      if (!ok) return;
    }
    dlControllers.get(id)?.abort();
    dlList = dlList.filter((d) => d.id !== id);
    dlDelete(id);
    saveDownloads();
    renderLibrary();
  }
  async function clearFinishedDownloads() {
    const finished = dlList.filter((d) => d.status === "done" || d.status === "failed" || d.status === "cancelled");
    if (!finished.length) {
      toast("No finished downloads to clear");
      return;
    }
    const ok = await proConfirm("Clear " + finished.length + " finished download" + (finished.length === 1 ? "" : "s") + " and their stored files?");
    if (!ok) return;
    for (const item of finished) {
      dlList = dlList.filter((d) => d.id !== item.id);
      dlDelete(item.id);
    }
    saveDownloads();
    renderLibrary();
    toast("Finished downloads cleared");
  }

  function renderDownloads(body, actions) {
    actions.innerHTML =
      '<button type="button" class="hz-lib-primary" data-lib-add-download>+ Download</button>' +
      '<button type="button" class="hz-lib-ghost" data-lib-clear-finished>Clear finished</button>';
    body.innerHTML =
      '<div class="hz-lib-toolbar"><span class="hz-lib-pill">' + dlList.length + " files</span><span class=\"hz-lib-note\">Direct downloads only; proxied page downloads stay in your browser.</span></div>" +
      '<div class="hz-dl-list" id="hz-dl-list"></div>';
    const host = $("#hz-dl-list");
    if (!dlList.length) {
      host.innerHTML = '<div class="hz-lib-empty"><b>No downloads yet</b><span>Add a direct file URL. Files are stored locally and can be opened or saved again.</span></div>';
      return;
    }
    for (const item of dlList) {
      const row = document.createElement("div");
      row.className = "hz-dl-row";
      const pct = item.total ? Math.min(100, Math.round((item.received / item.total) * 100)) : item.status === "done" ? 100 : 0;
      const status = item.status === "downloading" ? formatSpeed(item.received, Date.now() - item.started) : item.status;
      row.innerHTML =
        '<div class="hz-dl-icon">↓</div>' +
        '<div class="hz-dl-main"><b>' + esc(item.name || "download") + "</b><small>" + esc(item.url) + "</small>" +
        '<div class="hz-dl-bar"><i style="width:' + pct + '%"></i></div>' +
        '<div class="hz-dl-meta"><span>' + esc(item.status === "failed" ? "Failed — " + item.error : item.status === "done" ? formatBytes(item.received) : formatBytes(item.received) + (item.total ? " / " + formatBytes(item.total) : "")) + "</span><span>" + esc(status) + "</span></div></div>" +
        '<div class="hz-dl-actions">' +
        (item.status === "downloading" ? '<button type="button" data-dl-cancel="' + item.id + '">Cancel</button>' : "") +
        (item.status === "failed" || item.status === "cancelled" ? '<button type="button" data-dl-retry="' + item.id + '">Retry</button>' : "") +
        (item.status === "done" ? '<button type="button" data-dl-open="' + item.id + '">Open</button><button type="button" data-dl-save="' + item.id + '">Save</button>' : "") +
        '<button type="button" data-dl-remove="' + item.id + '" class="danger">×</button></div>';
      host.appendChild(row);
    }
    if (qs("[data-lib-clear-finished]")) {
      // no-op; kept for clarity
    }
  }

  function bindDownloads() {
    document.addEventListener("click", (event) => {
      if (event.target.closest("[data-lib-add-download]")) {
        openModal({
          title: "Add a download",
          description: "The file is fetched directly by this browser. If the server blocks cross-origin reads, use the proxied page instead.",
          fields: [
            { name: "url", label: "File URL", placeholder: "https://example.com/file.zip", required: true },
            { name: "name", label: "Name (optional)", placeholder: "file.zip" },
          ],
          submit: "Start download",
        }).then((values) => {
          if (values?.url) startDownload(values.url, values.name);
        });
        return;
      }
      const id = (event.target.closest("[data-dl-open]") || {}).dataset?.dlOpen;
      if (id) return void openDownload(id, false);
      const save = (event.target.closest("[data-dl-save]") || {}).dataset?.dlSave;
      if (save) return void openDownload(save, true);
      const cancel = (event.target.closest("[data-dl-cancel]") || {}).dataset?.dlCancel;
      if (cancel) return void cancelDownload(cancel);
      const retry = (event.target.closest("[data-dl-retry]") || {}).dataset?.dlRetry;
      if (retry) {
        const item = downloadById(retry);
        if (item) startDownload(item.url, item.name, item.id);
        return;
      }
      const remove = (event.target.closest("[data-dl-remove]") || {}).dataset?.dlRemove;
      if (remove) deleteDownload(remove);
    });
    window.hazeLibrary = {
      open: openLibrary,
      setTab: setLibraryTab,
      current: () => libState.tab,
      render: renderLibrary,
      addCurrent: toggleCurrentBookmark,
      toggle: toggleCurrentBookmark,
      reading: {
        list: readingList,
        has: (url) => !!findReading(url),
        toggle: toggleReading,
        addCurrent: addCurrentReading,
        remove: removeReading,
      },
      add: addBookmark,
      remove: removeBookmark,
      download: startDownload,
      clearFinished: clearFinishedDownloads,
    };
  }

  /* ======================================================================
     modal + confirm
     ====================================================================== */

  function openModal({ title, description, fields, submit, danger }) {
    return new Promise((resolve) => {
      const overlay = document.createElement("div");
      overlay.className = "hz-modal-overlay";
      const card = document.createElement("div");
      card.className = "hz-modal-card";
      card.setAttribute("role", "dialog");
      card.setAttribute("aria-modal", "true");
      card.innerHTML =
        '<div class="hz-modal-head"><div><h3>' + esc(title) + "</h3>" + (description ? "<p>" + esc(description) + "</p>" : "") + "</div><button type=\"button\" class=\"hz-modal-x\" aria-label=\"Close\">×</button></div>" +
        '<form class="hz-modal-form">' +
        fields.map((field) =>
          '<label class="hz-field"><span>' + esc(field.label) + "</span><input type=\"" + (field.type || "text") + "\" name=\"" + esc(field.name) + "\" value=\"" + esc(field.value || "") + "\" placeholder=\"" + esc(field.placeholder || "") + "\"" + (field.required ? " required" : "") + " /></label>"
        ).join("") +
        '<div class="hz-modal-actions"><button type="button" class="ghost-btn" data-modal-cancel>Cancel</button><button type="submit" class="ghost-btn hz-primary-btn' + (danger ? " danger" : "") + '">' + esc(submit || "Save") + "</button></div>" +
        "</form>";
      overlay.appendChild(card);
      document.body.appendChild(overlay);
      const form = qs("form", card);
      const close = (value) => {
        overlay.remove();
        document.removeEventListener("keydown", onKey, true);
        resolve(value);
      };
      const onKey = (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          close(null);
        }
      };
      document.addEventListener("keydown", onKey, true);
      qs(".hz-modal-x", card).addEventListener("click", () => close(null));
      qs("[data-modal-cancel]", card).addEventListener("click", () => close(null));
      overlay.addEventListener("click", (event) => {
        if (event.target === overlay) close(null);
      });
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        const values = {};
        for (const field of fields) values[field.name] = form.elements[field.name]?.value ?? "";
        for (const field of fields) {
          if (field.required && !String(values[field.name] || "").trim()) {
            form.elements[field.name]?.focus();
            return;
          }
        }
        close(values);
      });
      setTimeout(() => (qs("input", form) || form).focus(), 40);
    });
  }

  function proConfirm(message) {
    return new Promise((resolve) => {
      const overlay = document.createElement("div");
      overlay.className = "hz-modal-overlay";
      const card = document.createElement("div");
      card.className = "hz-modal-card hz-confirm-card";
      card.setAttribute("role", "alertdialog");
      card.innerHTML =
        '<div class="hz-modal-head"><div><h3>Are you sure?</h3><p>' + esc(message) + "</p></div></div>" +
        '<div class="hz-modal-actions"><button type="button" class="ghost-btn" data-confirm-no>Cancel</button><button type="button" class="ghost-btn hz-danger-btn" data-confirm-yes>Confirm</button></div>';
      overlay.appendChild(card);
      document.body.appendChild(overlay);
      const close = (value) => {
        overlay.remove();
        document.removeEventListener("keydown", onKey, true);
        resolve(value);
      };
      const onKey = (event) => {
        if (event.key === "Escape") close(false);
        if (event.key === "Enter") close(true);
      };
      document.addEventListener("keydown", onKey, true);
      qs("[data-confirm-no]", card).addEventListener("click", () => close(false));
      qs("[data-confirm-yes]", card).addEventListener("click", () => close(true));
      overlay.addEventListener("click", (event) => {
        if (event.target === overlay) close(false);
      });
      setTimeout(() => qs("[data-confirm-yes]", card)?.focus(), 40);
    });
  }

  /* ======================================================================
     live performance / permissions / proxy
     ====================================================================== */

  let fpsFrames = 0;
  let fpsValue = 60;
  let fpsLast = performance.now();
  (function fpsLoop() {
    requestAnimationFrame(function tick(now) {
      fpsFrames++;
      if (now - fpsLast >= 1000) {
        fpsValue = Math.round((fpsFrames * 1000) / (now - fpsLast));
        fpsFrames = 0;
        fpsLast = now;
      }
      requestAnimationFrame(tick);
    });
  })();

  let lastLatency = 0;
  let lastStorage = { usage: 0, quota: 0 };
  let measuring = false;
  async function measureLatency() {
    const started = performance.now();
    try {
      await fetch("/favicon.svg?ping=" + Date.now(), { cache: "no-store", mode: "no-cors" });
      lastLatency = Math.max(1, Math.round(performance.now() - started));
    } catch {
      lastLatency = 0;
    }
    return lastLatency;
  }
  async function measureStorage() {
    try {
      const estimate = await navigator.storage?.estimate?.();
      if (estimate) lastStorage = { usage: estimate.usage || 0, quota: estimate.quota || 0 };
    } catch {}
    return lastStorage;
  }

  function proxyState() {
    const state = window.$haze;
    const prefs = readPrefs();
    if (state?.ready) return "ready";
    if (state?.initError) return "offline";
    if (prefs.proxyEngine && !["scramjet", "ultraviolet"].includes(prefs.proxyEngine)) return "external";
    return "starting";
  }

  function renderPerformance() {
    const state = window.$haze;
    const fps = $("#hz-perf-fps");
    if (fps) fps.textContent = fpsValue + " fps";
    const heap = $("#hz-perf-heap");
    if (heap) {
      const memory = performance.memory;
      heap.textContent = memory?.usedJSHeapSize ? (memory.usedJSHeapSize / 1048576).toFixed(1) + " MB" : "not exposed";
    }
    const storage = $("#hz-perf-storage");
    if (storage) storage.textContent = lastStorage.usage ? formatBytes(lastStorage.usage) + (lastStorage.quota ? " / " + formatBytes(lastStorage.quota) : "") : "—";
    const latency = $("#hz-perf-latency");
    if (latency) latency.textContent = lastLatency ? lastLatency + " ms" : "—";
    const tabs = $("#hz-perf-tabs");
    if (tabs) tabs.textContent = String(browser()?.tabs?.().length || 0);
    const proxy = $("#hz-perf-proxy");
    if (proxy) proxy.textContent = proxyState();
    const bar = $("#hz-perf-storage-bar");
    if (bar && lastStorage.quota) bar.style.width = Math.min(100, (lastStorage.usage / lastStorage.quota) * 100) + "%";
    const info = $("#hz-proxy-info");
    if (info) renderProxyInfo();
    updateCounts();
  }

  async function refreshMeasurements() {
    if (measuring) return;
    measuring = true;
    await Promise.all([measureLatency(), measureStorage()]);
    measuring = false;
    renderPerformance();
    renderProxyInfo();
  }

  function renderPrivacyInfo() {
    const host = $("#hz-perm-list");
    if (!host) return;
    const names = ["geolocation", "notifications", "camera", "microphone", "clipboard-read"];
    const labels = { geolocation: "Location", notifications: "Notifications", camera: "Camera", microphone: "Microphone", "clipboard-read": "Clipboard read" };
    host.innerHTML = "";
    for (const name of names) {
      const row = document.createElement("div");
      row.className = "hz-perm";
      row.innerHTML = "<span>" + labels[name] + "</span><b class=\"hz-perm-state\">checking…</b>";
      host.appendChild(row);
      if (navigator.permissions?.query) {
        navigator.permissions
          .query({ name })
          .then((status) => {
            const el = qs(".hz-perm-state", row);
            if (el) el.textContent = status.state;
            status.onchange = () => {
              if (el) el.textContent = status.state;
            };
          })
          .catch(() => {
            const el = qs(".hz-perm-state", row);
            if (el) el.textContent = "not supported";
          });
      } else {
        const el = qs(".hz-perm-state", row);
        if (el) el.textContent = "not supported";
      }
    }
    const https = $("#hz-https-info");
    if (https) {
      https.innerHTML =
        "<div><span>Protocol</span><b>" + esc(location.protocol.replace(":", "")) + "</b></div>" +
        "<div><span>Secure context</span><b>" + (window.isSecureContext ? "yes" : "no") + "</b></div>" +
        "<div><span>Origin</span><b>" + esc(location.origin) + "</b></div>" +
        "<div><span>Service worker</span><b>" + (navigator.serviceWorker?.controller ? "active" : "not controlling") + "</b></div>";
    }
  }

  function renderProxyInfo() {
    const info = $("#hz-proxy-info");
    if (!info) return;
    const prefs = readPrefs();
    let wisp = "";
    try {
      wisp = localStorage.getItem("haze-wisp-url") || "";
    } catch {}
    if (!wisp) wisp = window.__HAZE_WISP_URL || "wss://wisp.mercurywork.shop/";
    info.innerHTML =
      "<div><span>Status</span><b>" + esc(proxyState()) + "</b></div>" +
      "<div><span>Engine</span><b>" + esc(prefs.proxyEngine || "scramjet") + "</b></div>" +
      "<div><span>Wisp</span><b class=\"hz-proxy-wisp\">" + esc(wisp) + "</b></div>" +
      "<div><span>Service worker</span><b>" + (navigator.serviceWorker?.controller ? "active" : "not controlling") + "</b></div>";
    const test = $("#hz-proxy-test-result");
    if (test && test.dataset.idle === "1") test.textContent = "Not tested yet.";
  }

  async function testWisp() {
    const result = $("#hz-proxy-test-result");
    const button = $("#hz-proxy-test");
    let wisp = "";
    try {
      wisp = localStorage.getItem("haze-wisp-url") || "";
    } catch {}
    if (!wisp) wisp = window.__HAZE_WISP_URL || "wss://wisp.mercurywork.shop/";
    if (!/^wss?:\/\//i.test(wisp)) {
      if (result) result.textContent = "The Wisp URL is not a ws:// or wss:// address.";
      return;
    }
    button.disabled = true;
    if (result) result.textContent = "Opening WebSocket handshake to " + wisp + "…";
    const started = performance.now();
    const ok = await new Promise((resolve) => {
      let socket;
      try {
        socket = new WebSocket(wisp);
      } catch {
        resolve(false);
        return;
      }
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        try {
          socket.close();
        } catch {}
        resolve(value);
      };
      const timer = setTimeout(() => finish(false), 8000);
      socket.addEventListener("open", () => {
        clearTimeout(timer);
        finish(true);
      }, { once: true });
      socket.addEventListener("error", () => {
        clearTimeout(timer);
        finish(false);
      }, { once: true });
    });
    const ms = Math.round(performance.now() - started);
    if (result) {
      result.dataset.idle = "0";
      result.textContent = ok
        ? "Handshake succeeded in " + ms + " ms. Traffic through this exit is observable by its operator."
        : "Handshake failed after " + ms + " ms. Check the Wisp URL in Settings → Proxy." ;
    }
    button.disabled = false;
  }

  /* ======================================================================
     effects
     ====================================================================== */

  let audioCtx = null;
  function playClick() {
    if (!readPrefs().soundEffects) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.value = 520;
      gain.gain.value = 0.024;
      osc.connect(gain).connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.045);
    } catch {}
  }

  let cursorEl = null;
  function initEffects() {
    document.addEventListener("click", (event) => {
      if (event.target.closest("button, .hz-side-item, .hzb-tab, .hz-dash-item")) playClick();
    });
    cursorEl = document.createElement("div");
    cursorEl.className = "hz-cursor-glow";
    cursorEl.setAttribute("aria-hidden", "true");
    document.body.appendChild(cursorEl);
    let raf = 0;
    let x = -200;
    let y = -200;
    document.addEventListener("pointermove", (event) => {
      if (!readPrefs().cursorTrail) return;
      x = event.clientX;
      y = event.clientY;
      if (!raf) {
        raf = requestAnimationFrame(() => {
          cursorEl.style.transform = "translate3d(" + x + "px," + y + "px,0)";
          raf = 0;
        });
      }
    });
    document.documentElement.classList.toggle("hz-cursor-on", !!readPrefs().cursorTrail);
    document.addEventListener("haze:prefs", () => {
      document.documentElement.classList.toggle("hz-cursor-on", !!readPrefs().cursorTrail);
    });
  }

  /* ======================================================================
     shortcuts
     ====================================================================== */

  function initShortcuts() {
    window.addEventListener("keydown", (event) => {
      const b = browser();
      if (!b) return;
      const key = String(event.key || "").toLowerCase();
      const mod = event.ctrlKey || event.metaKey;
      const typing = event.target?.tagName === "INPUT" || event.target?.tagName === "TEXTAREA" || event.target?.isContentEditable;
      if (mod && !event.shiftKey && key === "t") {
        event.preventDefault();
        b.newTab();
        return;
      }
      if (mod && key === "w") {
        event.preventDefault();
        const tab = b.active?.();
        if (tab) b.closeTab?.(tab.id);
        return;
      }
      if (mod && key === "l") {
        event.preventDefault();
        $("#hzb-url")?.focus();
        $("#hzb-url")?.select?.();
        return;
      }
      if (mod && key === "r") {
        event.preventDefault();
        b.reload?.();
        return;
      }
      if (mod && !event.shiftKey && key === "d") {
        event.preventDefault();
        toggleCurrentBookmark();
        return;
      }
      if (mod && key === "h") {
        event.preventDefault();
        window.hazeLibrary?.open("history");
        return;
      }
      if (mod && key === "j") {
        event.preventDefault();
        window.hazeLibrary?.open("downloads");
        return;
      }
      if (mod && event.shiftKey && key === "t") {
        event.preventDefault();
        b.restoreClosed?.();
        return;
      }
      if (event.altKey && key === "arrowleft") {
        event.preventDefault();
        b.step?.(-1);
        return;
      }
      if (event.altKey && key === "arrowright") {
        event.preventDefault();
        b.step?.(1);
        return;
      }
      if (key === "/" && !mod && !event.altKey && !typing) {
        const active = b.active?.();
        if (active?.kind === "view" && active.view === "settings") {
          event.preventDefault();
          $("#hz-set-search")?.focus();
          return;
        }
      }
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        const search = $("#hz-set-search");
        if (search && document.activeElement === search && search.value) {
          search.value = "";
          filterSettings("");
        }
      }
    });
  }

  /* ======================================================================
     wiring
     ====================================================================== */

  function bindShellButtons() {
    $("#hzb-side")?.addEventListener("click", toggleSidebar);
    $("#hzb-star")?.addEventListener("click", toggleCurrentBookmark);
    $("#hzb-control")?.addEventListener("click", () => window.hazeControl?.toggle?.());
    $("#hzb-fullscreen")?.addEventListener("click", () => {
      if (document.fullscreenElement) document.exitFullscreen?.();
      else document.documentElement.requestFullscreen?.().catch?.(() => toast("Fullscreen is blocked in this context"));
    });
    $("#hz-custom-save")?.addEventListener("click", saveCustomThemeFromForm);
    $("#hz-theme-import")?.addEventListener("change", (event) => importTheme(event.target.files?.[0]));
    $("#hz-proxy-test")?.addEventListener("click", testWisp);
    $("#hz-perf-refresh")?.addEventListener("click", refreshMeasurements);
    document.addEventListener("fullscreenchange", () => {
      const button = $("#hzb-fullscreen");
      if (button) button.classList.toggle("is-active", !!document.fullscreenElement);
    });
    const dragTheme = $("#hz-custom-bg");
    dragTheme?.addEventListener("input", () => {
      const panel = $("#hz-custom-panel");
      if (panel) panel.value = mixHex(normHex(dragTheme.value), "#ffffff", 0.08);
    });
  }

  function initThemeWatcher() {
    document.addEventListener("haze:themechange", (event) => {
      if (event.detail?.source !== "builtin") return;
      clearCustomVars();
      patchPrefs({ customThemeActive: false });
      applyPreferences();
      paintThemeMode();
    });
    const media = window.matchMedia("(prefers-color-scheme: light)");
    media.addEventListener?.("change", () => {
      if (readPrefs().themeMode === "system") setThemeMode("system");
    });
  }

  function init() {
    buildSidebar();
    buildSettingsCenter();
    const secureBadge = $("#hzb-secure");
    if (secureBadge) secureBadge.hidden = location.protocol !== "https:";
    bindSidebarSettings();
    bindSearchSettings();
    bindLibraryEvents();
    bindDownloads();
    bindShellButtons();
    initDashboard();
    initEffects();
    initShortcuts();
    initThemeWatcher();
    applyPreferences();
    syncProControls();
    paintThemeMode();
    paintSideActive();
    refreshMeasurements();
    setInterval(refreshMeasurements, 20000);
    document.addEventListener("haze:navigate", () => {
      paintSideActive();
      syncSideToggle();
      updateStar();
      if (browser()?.active?.()?.view === "settings") setCategory(state.category, false);
    });
    document.addEventListener("haze:tabs-changed", () => {
      paintSideActive();
      updateStar();
      renderDashboard();
    });
    document.addEventListener("haze:proxy-ready", () => {
      paintSideActive();
      refreshMeasurements();
    });
    document.addEventListener("haze:proxy-error", () => paintSideActive());
    window.addEventListener("resize", () => {
      applySidebar();
    });
    if (browser()?.active?.()?.view === "settings") setCategory("general", false);
    document.documentElement.classList.add("hz-pro-ready");
  }

  window.hazePro = {
    prefs: readPrefs,
    set: patchPrefs,
    apply: applyPreferences,
    settings: openSettings,
    sidebar: { toggle: toggleSidebar, config: () => loadSidebar() },
    dashboard: renderDashboard,
    theme: { applyCustom: applyCustomTheme, clear: clearCustomVars, accents: ACCENTS },
    library: () => window.hazeLibrary,
    measure: refreshMeasurements,
    cache: clearBrowsingCache,
    toast,
  };
  window.hazeSettings = { open: openSettings, categories: CATEGORIES };
  window.hazeProLibrary = { open: openLibrary, setTab: setLibraryTab };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
