"use strict";

/* Some hosts (sandboxed preview iframes, browsers with third-party storage
   blocked) throw on every storage access. This module used to read storage
   unguarded at top level, so a single SecurityError killed the whole file
   before a single click handler was attached — every button looked dead.
   Bind a safe store up front, and fall back to memory for this session. */
function hazeSafeStorage(kind) {
  try {
    const store = window[kind];
    const probe = "__haze_probe__";
    store.setItem(probe, "1");
    store.removeItem(probe);
    return store;
  } catch {
    const memory = new Map();
    return {
      getItem: (key) => (memory.has(String(key)) ? memory.get(String(key)) : null),
      setItem: (key, value) => { memory.set(String(key), String(value)); },
      removeItem: (key) => { memory.delete(String(key)); },
      clear: () => { memory.clear(); },
      key: (index) => Array.from(memory.keys())[index] ?? null,
      get length() { return memory.size; },
    };
  }
}
const localStorage = hazeSafeStorage("localStorage");
const sessionStorage = hazeSafeStorage("sessionStorage");

/**
 * @type {HTMLFormElement}
 */
const form = document.getElementById("sj-form");
/**
 * @type {HTMLInputElement}
 */
const address = document.getElementById("sj-address");
/**
 * @type {HTMLInputElement}
 */
const searchEngine = document.getElementById("sj-search-engine");
/**
 * @type {HTMLParagraphElement}
 */
const error = document.getElementById("sj-error");
/**
 * @type {HTMLPreElement}
 */
const errorCode = document.getElementById("sj-error-code");
/**
 * @type {HTMLButtonElement}
 */
const frameExit = document.getElementById("frame-exit");

// classic-script bundles expose their APIs as globals (template wiring):
//   /scramjet/scramjet.js      -> $scramjet (runtime + defaultConfig)
//   /controller/controller.api.js -> $scramjetController (Controller class)
//   /epoxy/index.js            -> EpoxyTransport (scramjet wisp transport)
//   /baremux/index.js          -> BareMux (ultraviolet transport mux)
//   /uv/uv.bundle.js + uv.config.js -> Ultraviolet codec + __uv$config
// read defensively: a blocked or failed proxy bundle must not take the whole
// shell down with it (that left the page looking fine with a dead dock)
/* filled by ensureEngineScripts() when the proxy starts */
let Controller = null;
let defaultConfig = null;
let SJTransport = null;

/* surface failures before anything below can throw, with the file and line */
let lastErrorNote = 0;
function surfaceFailure(message) {
  if (!message) return;
  const now = Date.now();
  if (now - lastErrorNote < 5000) return;
  lastErrorNote = now;
  try {
    hazeToast(message, 7000);
  } catch {}
}
window.addEventListener("error", (event) => {
  const file = String(event?.filename || "").split("/").pop();
  const at = file ? ` at ${file}:${event.lineno || 0}` : "";
  surfaceFailure(event?.message ? "haze script error: " + event.message + at : "");
});
window.addEventListener("unhandledrejection", (event) => {
  const reason = event?.reason;
  const text = reason && (reason.message || String(reason));
  surfaceFailure(text ? "haze hit an error: " + text : "");
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let controller = null;
/** @type {any} */
let activeFrame = null;

/* ================================================================
   sidebar navigation
   ================================================================ */

const navItems = document.querySelectorAll(".nav-item");
const views = document.querySelectorAll(".view");

function toggleView(view) {
  if (window.hazeWindows?.intercept?.(view)) return;
  navItems.forEach((b) => b.classList.toggle("active", b.dataset.view === view));
  views.forEach((v) => v.classList.toggle("active", v.dataset.viewSection === view));

  /* every view fills the window edge-to-edge beside the sidebar;
     the AI chat keeps its own sidebar visible instead */
  document.body.classList.toggle("fullbleed", view !== "ai");
  document.body.classList.toggle("ai-immerse", view === "ai");
  window.scrollTo(0, 0);
}

navItems.forEach((btn) => {
  btn.addEventListener("click", () => {
    toggleView(btn.dataset.view);
  });
});

/* ================================================================
   haze games pane (fullscreen buttons removed)
   ================================================================ */

const gamesWrap = document.querySelector(".games-wrap");

/* ================================================================
   real online count (heartbeat to the worker, id dedupes per browser)
   ================================================================ */

(function initOnlineCount() {
  const el = document.getElementById("b-online-tx");
  if (!el) return;
  let cid = self.crypto?.randomUUID ? crypto.randomUUID() : "c-" + Date.now().toString(36) + Math.random().toString(36).slice(2);
  try {
    cid = localStorage.getItem("haze-cid") || cid;
    localStorage.setItem("haze-cid", cid);
  } catch {}
  async function beat() {
    try {
      const r = await fetch(`/api/online?cid=${encodeURIComponent(cid)}`, { cache: "no-store" });
      if (!r.ok) return;
      const d = await r.json();
      if (Number.isFinite(d.online)) el.textContent = `${d.online} online`;
    } catch {}
  }
  beat();
  setInterval(beat, 25000);
})();

/* ================================================================
   settings: themes / wallpaper / search engine (persisted locally)
   ================================================================ */

const STORE_KEY = "haze-settings";

function loadSettings() {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
  } catch {
    return {};
  }
}
function saveSettings(patch) {
  const next = { ...loadSettings(), ...patch };
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(next));
  } catch {}
}

/* ---- themes ---- */

const DEFAULT_THEME = "lumen";
const DARK_THEME = "haze-dark";
const THEMES = [
  { id: "lumen", label: "Haze Air", from: "#f5f5f7", to: "#0071e3" },
  { id: "cinema", label: "Haze Cinema", from: "#0b0907", to: "#e9b95c" },
  { id: "haze-dark", label: "Haze Dark", from: "#0d0d0d", to: "#2a2a2a" },
  { id: "haze-red", label: "Haze Red", from: "#160608", to: "#ff3b4e" },
  { id: "haze-purple", label: "Haze Purple", from: "#100620", to: "#a563ff" },
  { id: "haze-blue", label: "Haze Blue", from: "#04101e", to: "#4a9eff" },
  { id: "haze-green", label: "Haze Green", from: "#03150d", to: "#34e08a" },
  { id: "midnight", label: "Haze Midnight", from: "#04070d", to: "#12315e" },
  { id: "cyberpunk", label: "Haze Cyberpunk", from: "#08040f", to: "#ff2bd6" },
  { id: "amoled", label: "Haze AMOLED", from: "#000000", to: "#101010" },
  { id: "minimal", label: "Haze Minimal", from: "#f4f4f2", to: "#d9d9d5" },
  { id: "haze", label: "white", from: "#ffffff", to: "#d9d9d4" },
  { id: "glass", label: "Liquid Glass", from: "#f5f7fb", to: "#c3cfe6" },
  { id: "galaxy", label: "Galaxy", from: "#07020f", to: "#3b2470" },
  { id: "cream", label: "Cream", from: "#faf8f2", to: "#e6ddc8" },
  { id: "rose", label: "Rose", from: "#0c0507", to: "#6e2440" },
  { id: "matrix", label: "Matrix", from: "#010602", to: "#0c4d26" },
  { id: "sakura", label: "Sakura", from: "#1c0a10", to: "#7a3b52" },
  { id: "emerald", label: "Emerald", from: "#03130c", to: "#0d5c38" },
  { id: "ruby", label: "Ruby", from: "#160404", to: "#8b1622" },
  { id: "golden", label: "Golden", from: "#100c00", to: "#8a6d1b" },
];

/* ---- font picker ---- */
const FONTS = [
  { id: "system", label: "System (default)" },
  { id: "outfit", label: "Outfit" },
  { id: "fredoka", label: "Fredoka" },
  { id: "quicksand", label: "Quicksand" },
  { id: "indie", label: "Indie Flower" },
  { id: "mono", label: "Mono" },
];
function applyFont(id) {
  const stack = {
    system: null,
    outfit: "'Outfit', -apple-system, 'Segoe UI', system-ui, sans-serif",
    fredoka: "'Fredoka', -apple-system, 'Segoe UI', system-ui, sans-serif",
    quicksand: "'Quicksand', -apple-system, 'Segoe UI', system-ui, sans-serif",
    indie: "'Indie Flower', 'Comic Sans MS', cursive",
    mono: "ui-monospace, 'Cascadia Code', Consolas, monospace",
  }[id] || null;
  /* inject/update a <style> so iframes and all views pick it up site-wide */
  let style = document.getElementById("haze-font-style");
  if (!style) {
    style = document.createElement("style");
    style.id = "haze-font-style";
    document.head.appendChild(style);
  }
  style.textContent = stack ? "body, .widget, .settings-card, .palette, .haze-toast, .haze-modal, .side-nav, .frame-bar { font-family: " + stack + " !important; }" : "";
  saveSettings({ font: id });
  const sel = document.getElementById("font-select");
  if (sel) sel.value = id;
}
function ensureFontLink() {
  /* Google Fonts: the families behind the picker (only loads the css once) */
  if (document.getElementById("haze-font-link")) return;
  const link = document.createElement("link");
  link.id = "haze-font-link";
  link.rel = "stylesheet";
  link.href = "https://fonts.googleapis.com/css2?family=Fredoka:wght@400;600&family=Outfit:wght@400;600&family=Quicksand:wght@400;600&family=Indie+Flower&display=swap";
  document.head.appendChild(link);
}

const themeGrid = document.getElementById("theme-grid");

for (const t of THEMES) {
  const swatch = document.createElement("button");
  swatch.type = "button";
  swatch.className = "theme-swatch";
  swatch.dataset.theme = t.id;
  swatch.innerHTML = `<span class="swatch" style="background:linear-gradient(135deg, ${t.from}, ${t.to})"></span><span>${t.label}</span>`;
  swatch.addEventListener("click", () => applyTheme(t.id));
  themeGrid.appendChild(swatch);
}

function applyTheme(id) {
  if (!THEMES.some((t) => t.id === id)) id = DEFAULT_THEME;
  document.documentElement.dataset.theme = id;
  document.documentElement.classList.remove("hz-custom-theme");
  document.documentElement.removeAttribute("data-hz-custom");
  saveSettings({ theme: id });
  themeGrid.querySelectorAll(".theme-swatch").forEach((el) => {
    el.classList.toggle("active", el.dataset.theme === id);
  });
  document.dispatchEvent(new CustomEvent("haze:themechange", { detail: { id, source: "builtin" } }));
}

/* ---- wallpaper: full-resolution images persist in IndexedDB ---- */

const wallpaperInput = document.getElementById("wallpaper-input");
const wallpaperClear = document.getElementById("wallpaper-clear");
const wallpaperPreview = document.getElementById("wallpaper-preview");
const wallpaperLayer = document.getElementById("wallpaper");

const WALLPAPER_DB = "haze-media";
const WALLPAPER_STORE = "assets";
const WALLPAPER_KEY = "wallpaper";
let wallpaperObjectUrl = "";
let wallpaperDbPromise = null;

function wallpaperDb() {
  if (!("indexedDB" in window)) return Promise.reject(new Error("IndexedDB unavailable"));
  if (!wallpaperDbPromise) {
    wallpaperDbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(WALLPAPER_DB, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(WALLPAPER_STORE)) {
          req.result.createObjectStore(WALLPAPER_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return wallpaperDbPromise;
}

async function putWallpaperBlob(blob) {
  const db = await wallpaperDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(WALLPAPER_STORE, "readwrite");
    tx.objectStore(WALLPAPER_STORE).put(blob, WALLPAPER_KEY);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

async function getWallpaperBlob() {
  const db = await wallpaperDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(WALLPAPER_STORE, "readonly");
    const req = tx.objectStore(WALLPAPER_STORE).get(WALLPAPER_KEY);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

async function deleteWallpaperBlob() {
  try {
    const db = await wallpaperDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(WALLPAPER_STORE, "readwrite");
      tx.objectStore(WALLPAPER_STORE).delete(WALLPAPER_KEY);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch {}
}

function paintWallpaper(value = "") {
  const on = !!value;
  if (wallpaperLayer) {
    wallpaperLayer.style.backgroundImage = value;
    wallpaperLayer.classList.toggle("visible", on);
  }
  document.documentElement.classList.toggle("has-wallpaper", on);
  if (wallpaperPreview) {
    wallpaperPreview.style.backgroundImage = value;
    wallpaperPreview.hidden = !on;
  }
  if (wallpaperClear) wallpaperClear.hidden = !on;
}

function setWallpaperImage(blob) {
  if (!(blob instanceof Blob)) return;
  const nextUrl = URL.createObjectURL(blob);
  if (wallpaperObjectUrl) URL.revokeObjectURL(wallpaperObjectUrl);
  wallpaperObjectUrl = nextUrl;
  try {
    localStorage.removeItem("haze-wallpaper");
    localStorage.removeItem("haze-wallpaper-css");
  } catch {}
  paintWallpaper(`url("${nextUrl}")`);
}

function setWallpaperCss(css, persist = true) {
  if (wallpaperObjectUrl) {
    URL.revokeObjectURL(wallpaperObjectUrl);
    wallpaperObjectUrl = "";
  }
  if (persist) {
    try {
      localStorage.setItem("haze-wallpaper-css", css);
      localStorage.removeItem("haze-wallpaper");
    } catch {}
    deleteWallpaperBlob();
  }
  paintWallpaper(css);
}

function clearWallpaper() {
  if (wallpaperObjectUrl) {
    URL.revokeObjectURL(wallpaperObjectUrl);
    wallpaperObjectUrl = "";
  }
  try {
    localStorage.removeItem("haze-wallpaper");
    localStorage.removeItem("haze-wallpaper-css");
  } catch {}
  paintWallpaper("");
  deleteWallpaperBlob();
}

async function restoreWallpaper() {
  let preset = "";
  try { preset = localStorage.getItem("haze-wallpaper-css") || ""; } catch {}
  if (preset) {
    setWallpaperCss(preset, false);
    return;
  }

  try {
    const stored = await getWallpaperBlob();
    if (stored) {
      setWallpaperImage(stored);
      return;
    }
  } catch {}

  // Migrate the old small-image localStorage value to a full-resolution blob.
  let legacy = "";
  try { legacy = localStorage.getItem("haze-wallpaper") || ""; } catch {}
  if (!legacy) {
    paintWallpaper("");
    return;
  }
  try {
    const response = await fetch(legacy);
    const blob = await response.blob();
    await putWallpaperBlob(blob);
    setWallpaperImage(blob);
  } catch {
    paintWallpaper(`url("${legacy}")`);
  }
}

/* low-resolution uploads are scaled up to a 4K long edge (3840px) */
const WALLPAPER_4K = 3840;

async function prepareWallpaper(file) {
  if (typeof createImageBitmap !== "function") return { blob: file, upscaled: false };
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return { blob: file, upscaled: false };
  }
  const longEdge = Math.max(bitmap.width || 0, bitmap.height || 0);
  if (!longEdge || longEdge >= WALLPAPER_4K) {
    bitmap.close?.();
    return { blob: file, upscaled: false };
  }
  const scale = WALLPAPER_4K / longEdge;
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close?.();
    return { blob: file, upscaled: false };
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();
  /* webp keeps transparency; if the browser cannot encode it, keep the original */
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", 0.95));
  if (!blob || blob.type !== "image/webp") return { blob: file, upscaled: false };
  return { blob, upscaled: true, width, height };
}

wallpaperInput?.addEventListener("change", async () => {
  const file = wallpaperInput.files && wallpaperInput.files[0];
  if (!file) return;
  if (!file.type.startsWith("image/")) {
    hazeToast("Choose an image file for your wallpaper");
    wallpaperInput.value = "";
    return;
  }
  if (file.size > 64 * 1024 * 1024) {
    hazeToast("That wallpaper is over 64 MB — try a smaller 4K image");
    wallpaperInput.value = "";
    return;
  }
  const prepared = await prepareWallpaper(file);
  const blob = prepared.blob;
  try {
    await deleteWallpaperBlob();
    await putWallpaperBlob(blob);
    setWallpaperImage(blob);
    hazeToast(
      prepared.upscaled
        ? `Low-res image upscaled to ${prepared.width}×${prepared.height} and saved`
        : "Wallpaper saved at full resolution"
    );
  } catch {
    setWallpaperImage(blob);
    hazeToast(
      prepared.upscaled
        ? `Upscaled to ${prepared.width}×${prepared.height} — this browser could not save it`
        : "Wallpaper applied — this browser could not save it"
    );
  }
  wallpaperInput.value = "";
});

wallpaperClear?.addEventListener("click", () => {
  clearWallpaper();
  hazeToast("Wallpaper removed");
});

/* ---- search engine ---- */

const engineSelect = document.getElementById("engine-select");
const ENGINES = {
  brave: "https://search.brave.com/search?q=%s",
  google: "https://www.google.com/search?q=%s",
  duckduckgo: "https://duckduckgo.com/?q=%s",
  bing: "https://www.bing.com/search?q=%s",
  startpage: "https://www.startpage.com/sp/search?query=%s",
};
const SEARCH_PLACEHOLDER = "Search or enter a web address";
const ENGINE_PLACEHOLDERS = {
  brave: SEARCH_PLACEHOLDER,
  google: SEARCH_PLACEHOLDER,
  duckduckgo: SEARCH_PLACEHOLDER,
  bing: SEARCH_PLACEHOLDER,
  startpage: SEARCH_PLACEHOLDER,
};

function applyEngine(id) {
  const template = ENGINES[id] || ENGINES.duckduckgo;
  searchEngine.value = template;
  address.placeholder = ENGINE_PLACEHOLDERS[id] || ENGINE_PLACEHOLDERS.duckduckgo;
  engineSelect.value = ENGINES[id] ? id : "duckduckgo";
}

engineSelect.addEventListener("change", () => {
  saveSettings({ engine: engineSelect.value });
  applyEngine(engineSelect.value);
});

/* ---- proxy engine (scramjet | ultraviolet) ---- */

const proxyEngineSelect = document.getElementById("proxy-engine-select");
const engineFoot = document.getElementById("engine-foot");

// scramjet + ultraviolet run inside this page (service worker + wisp).
// gust, rammerhead, holy unblocker and corrosion are whole proxy apps that
// need a server of their own, so they open as their own page.
const PROXY_ENGINES = {
  scramjet: { label: "Scramjet v2.1", short: "scramjet", foot: "scramjet v2.1", kind: "engine" },
  ultraviolet: { label: "Ultraviolet", short: "ultraviolet", foot: "ultraviolet", kind: "engine" },
  gust: { label: "GUST", short: "gust", foot: "gust", kind: "external", server: "https://gust-browser.vercel.app", entry: "" },
  rammerhead: { label: "Rammerhead", short: "rammerhead", foot: "rammerhead", kind: "external", server: "", entry: "/rammerhead.html" },
  holy: { label: "Holy Unblocker", short: "holy", foot: "holy unblocker", kind: "external", server: "", entry: "/" },
  corrosion: { label: "Corrosion", short: "corrosion", foot: "corrosion", kind: "external", server: "", entry: "/" },
};

function proxyServers() {
  const map = loadSettings().proxyServers;
  return map && typeof map === "object" ? map : {};
}

function proxyServerFor(id) {
  const saved = proxyServers()[id];
  return (saved || PROXY_ENGINES[id]?.server || "").replace(/\/+$/, "");
}

function applyProxyEngine(id) {
  const engine = PROXY_ENGINES[id] ? id : "scramjet";
  proxyEngineSelect.value = engine;
  address.placeholder =
    ENGINE_PLACEHOLDERS[loadSettings().engine] || ENGINE_PLACEHOLDERS.duckduckgo;
  if (engineFoot) engineFoot.textContent = PROXY_ENGINES[engine].foot;
  const chip = document.getElementById("shell-proxy-tx");
  if (chip) {
    chip.textContent = "VPN";
    chip.parentElement.title = PROXY_ENGINES[engine].label + " tunnel";
  }
  const row = document.getElementById("proxy-server-row");
  const note = document.getElementById("proxy-server-note");
  const external = PROXY_ENGINES[engine].kind === "external";
  if (row) row.hidden = !external;
  if (note) {
    note.textContent = external
      ? PROXY_ENGINES[engine].label +
        (proxyServerFor(engine)
          ? " opens at " + proxyServerFor(engine) + " in a new tab; the address you searched is copied for you to paste inside it."
          : " needs a server — paste yours above (a full URL).")
      : "";
  }
  const input = document.getElementById("proxy-server-input");
  if (input && external) input.value = proxyServers()[engine] || "";
}

/* ---- hero clock (top of home) ---- */

const heroClockTime = document.getElementById("hero-clock-time");
const heroClockDate = document.getElementById("hero-clock-date");

function tickHeroClock() {
  if (!heroClockTime || !heroClockDate) return;
  const now = new Date();
  const time = now.toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
  const [clock, ...period] = time.split(/\s+/);
  if (period.length) {
    const suffix = document.createElement("span");
    suffix.className = "hero-clock-period";
    suffix.textContent = period.join(" ");
    heroClockTime.replaceChildren(clock, suffix);
  } else {
    heroClockTime.textContent = clock;
  }
  heroClockTime.setAttribute("aria-label", time);
  heroClockDate.textContent = now.toLocaleDateString([], {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}
tickHeroClock();
setInterval(tickHeroClock, 1000);

/* ---- dynamic island (top-center pill: time | weather, click to expand) ---- */

const diEl = document.getElementById("di");
const diTime = document.getElementById("di-time");
const diWx = document.getElementById("di-wx");
const diEmoji = document.getElementById("di-emoji");
const diTemp = document.getElementById("di-temp");
const diDate = document.getElementById("di-date");
const diCond = document.getElementById("di-cond");
const diHl = document.getElementById("di-hl");

function diTick() {
  const now = new Date();
  diTime.textContent = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  diDate.textContent = now.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
}
diTick();
setInterval(diTick, 1000);

diEl.addEventListener("click", () => diEl.classList.toggle("open"));
diEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); diEl.classList.toggle("open"); }
});
document.addEventListener("click", (e) => {
  if (!diEl.contains(e.target)) diEl.classList.remove("open");
});

/* weather: no key needed — ipapi.co for coarse location, Open-Meteo for forecast */
const DI_WX_CODES = {
  0: ["☀️", "Clear"], 1: ["🌤️", "Mostly clear"], 2: ["⛅", "Partly cloudy"], 3: ["☁️", "Overcast"],
  45: ["🌫️", "Fog"], 48: ["🌫️", "Fog"], 51: ["🌦️", "Light drizzle"], 53: ["🌦️", "Drizzle"],
  55: ["🌦️", "Drizzle"], 61: ["🌧️", "Light rain"], 63: ["🌧️", "Rain"], 65: ["🌧️", "Heavy rain"],
  66: ["🌧️", "Freezing rain"], 67: ["🌧️", "Freezing rain"], 71: ["🌨️", "Light snow"], 73: ["🌨️", "Snow"],
  75: ["❄️", "Heavy snow"], 77: ["❄️", "Snow"], 80: ["🌦️", "Showers"], 81: ["🌦️", "Showers"],
  82: ["🌧️", "Heavy showers"], 85: ["🌨️", "Snow showers"], 86: ["🌨️", "Snow showers"],
  95: ["⛈️", "Thunderstorm"], 96: ["⛈️", "Thunderstorm"], 99: ["⛈️", "Thunderstorm"],
};

async function loadDiWeather() {
  try {
    const loc = await (await fetch("https://ipapi.co/json/", { signal: AbortSignal.timeout(8000) })).json();
    const { latitude, longitude, city } = loc;
    if (typeof latitude !== "number") throw new Error("no location");
    const wxUrl = `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}` +
      `&current=temperature_2m,weather_code,apparent_temperature&daily=temperature_2m_max,temperature_2m_min` +
      `&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=auto`;
    const wx = await (await fetch(wxUrl, { signal: AbortSignal.timeout(8000) })).json();
    const cur = wx.current;
    const [emoji, label] = DI_WX_CODES[cur.weather_code] || ["🌡️", "—"];
    diEmoji.textContent = "";
    diTemp.textContent = `${Math.round(cur.temperature_2m)}°`;
    diCond.textContent = `${label}${city ? " · " + city : ""}`;
    const d = wx.daily;
    if (d) diHl.textContent = `H ${Math.round(d.temperature_2m_max[0])}° / L ${Math.round(d.temperature_2m_min[0])}° – feels ${Math.round(cur.apparent_temperature)}°`;
    diWx.style.display = "";
  } catch {
    /* offline or blocked — island just shows the time */
  }
}
const runWhenIdle = (fn, ms = 400) => {
  if (typeof requestIdleCallback === "function") requestIdleCallback(fn, { timeout: 2500 });
  else setTimeout(fn, ms);
};
runWhenIdle(loadDiWeather);
setInterval(loadDiWeather, 15 * 60 * 1000);

/* ---- quote of the day (rotates daily, cycles with visits) ---- */

const QUOTES = [
  { text: "The only way to do great work is to love what you do.", author: "Steve Jobs" },
  { text: "Simplicity is the ultimate sophistication.", author: "Leonardo da Vinci" },
  { text: "Life is what happens when you're busy making other plans.", author: "John Lennon" },
  { text: "The future belongs to those who believe in the beauty of their dreams.", author: "Eleanor Roosevelt" },
  { text: "It does not matter how slowly you go as long as you do not stop.", author: "Confucius" },
  { text: "Success is not final, failure is not fatal: it is the courage to continue that counts.", author: "Winston Churchill" },
  { text: "Believe you can and you're halfway there.", author: "Theodore Roosevelt" },
  { text: "Stay hungry, stay foolish.", author: "Stewart Brand" },
  { text: "The best way to predict the future is to invent it.", author: "Alan Kay" },
  { text: "Do what you can, with what you have, where you are.", author: "Theodore Roosevelt" },
  { text: "Everything you can imagine is real.", author: "Pablo Picasso" },
  { text: "Talk is cheap. Show me the code.", author: "Linus Torvalds" },
  { text: "Your love makes me strong. Your hate makes me unstoppable.", author: "Cristiano Ronaldo" },
  { text: "Talent without working hard is nothing.", author: "Cristiano Ronaldo" },
  { text: "I am not a perfectionist, but I like to feel that things are done well.", author: "Cristiano Ronaldo" },
  { text: "In the middle of difficulty lies opportunity.", author: "Albert Einstein" },
  { text: "Whether you think you can or you think you can't, you're right.", author: "Henry Ford" },
  { text: "The journey of a thousand miles begins with a single step.", author: "Lao Tzu" },
];

(function initQuoteSlideshow() {
  const textEl = document.getElementById("hero-quote-text");
  const authorEl = document.getElementById("hero-quote-author");
  const QUOTE_INTERVAL = 8000; // ms per quote

  // start from the daily quote, then slide forward through the list
  let index = Math.floor(Date.now() / 86400000) % QUOTES.length;
  let paused = false;

  function render() {
    const q = QUOTES[index];
    textEl.textContent = "\u201C" + q.text + "\u201D";
    authorEl.textContent = "\u2014 " + q.author;
  }

  function slideTo(nextIndex) {
    index = (nextIndex + QUOTES.length) % QUOTES.length;
    const quote = document.getElementById("hero-quote");
    quote.classList.add("fading");
    setTimeout(() => {
      render();
      quote.classList.remove("fading");
    }, 350); // matches the CSS fade duration
  }

  setInterval(() => {
    if (!paused && !document.hidden) slideTo(index + 1);
  }, QUOTE_INTERVAL);

  // click = next quote, hover = pause so you can finish reading
  const quote = document.getElementById("hero-quote");
  quote.style.cursor = "pointer";
  quote.title = "Click for the next quote";
  quote.addEventListener("click", () => slideTo(index + 1));
  quote.addEventListener("mouseenter", () => (paused = true));
  quote.addEventListener("mouseleave", () => (paused = false));

  render();
})();

/* ---- widgets (toggled in settings, all off by default) ---- */

const WIDGET_KEYS = ["clock", "notes", "todo", "quicklinks", "calendar", "stopwatch", "battery", "pomodoro", "weather", "currency", "countdown", "passgen", "habits", "dice", "worldclock", "timer", "ip", "quote"];
const widgetsRow = document.getElementById("widgets");
const widgetClock = document.getElementById("widget-clock");
const widgetNotes = document.getElementById("widget-notes");
const widgetTodo = document.getElementById("widget-todo");
const widgetQuicklinks = document.getElementById("widget-quicklinks");
const widgetCalendar = document.getElementById("widget-calendar");
const widgetStopwatch = document.getElementById("widget-stopwatch");
const widgetBattery = document.getElementById("widget-battery");
const widgetPassgen = document.getElementById("widget-passgen");
const widgetMusic = document.getElementById("widget-music");
// { title, cover, kind: "spotify" | "preview" } - single source of truth for the music widget.
// declared here (not in the music section) because applyWidgets runs at load time
let nowPlaying = null;
const widgetToggles = Object.fromEntries(
  WIDGET_KEYS.map((k) => [k, document.getElementById("widget-toggle-" + k)])
);

function applyWidgets(prefs) {
  // prefs is the raw settings object - widget prefs are stored as widget_<name>
  const on = (k) => !!prefs["widget_" + k];
  // every toggleable widget flips its own hidden flag (music is handled separately below)
  for (const k of WIDGET_KEYS) {
    const el = document.getElementById("widget-" + k);
    if (el) el.hidden = !on(k);
  }
  // music widget isn't a toggle - it shows automatically whenever something is playing
  widgetMusic.hidden = !nowPlaying;
  widgetsRow.hidden = !WIDGET_KEYS.some((k) => k !== "clock" && on(k)) && !nowPlaying;
  for (const k of WIDGET_KEYS) widgetToggles[k].checked = on(k);
  updateMusicWidget();
}

for (const k of WIDGET_KEYS) {
  widgetToggles[k].addEventListener("change", () => {
    saveSettings({ ["widget_" + k]: widgetToggles[k].checked });
    applyWidgets(loadSettings());
  });
}

// music widget stop button - unmounts the Spotify player and kills any preview
(function initMusicWidget() {
  const stopBtn = document.getElementById("widget-music-stop");
  if (!stopBtn) return;
  stopBtn.addEventListener("click", () => {
    stopMusicPreview();
    stopFullSong();
    stopSpotifyPlayer();
  });
})();

// clock
const clockTime = document.getElementById("widget-clock-time");
const clockDate = document.getElementById("widget-clock-date");
function tickClock() {
  const now = new Date();
  clockTime.textContent = now.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
  clockDate.textContent = now.toLocaleDateString([], {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}
tickClock();
setInterval(tickClock, 1000);

// notes
const notesArea = document.getElementById("widget-notes-area");
let notesTimer = null;
notesArea.value = localStorage.getItem("haze-widget-notes") || "";
notesArea.addEventListener("input", () => {
  clearTimeout(notesTimer);
  notesTimer = setTimeout(() => {
    try {
      localStorage.setItem("haze-widget-notes", notesArea.value);
    } catch {}
  }, 300);
});

// todo
const todoInput = document.getElementById("widget-todo-input");
const todoAdd = document.getElementById("widget-todo-add");
const todoList = document.getElementById("widget-todo-list");
let todos = [];
try {
  todos = JSON.parse(localStorage.getItem("haze-widget-todos") || "[]");
} catch {}

function saveTodos() {
  try {
    localStorage.setItem("haze-widget-todos", JSON.stringify(todos));
  } catch {}
}

function renderTodos() {
  todoList.innerHTML = "";
  for (const [i, t] of todos.entries()) {
    const li = document.createElement("li");
    if (t.done) li.className = "done";
    const check = document.createElement("input");
    check.type = "checkbox";
    check.checked = t.done;
    check.addEventListener("change", () => {
      todos[i].done = check.checked;
      saveTodos();
      renderTodos();
    });
    const label = document.createElement("span");
    label.textContent = t.text;
    const del = document.createElement("button");
    del.type = "button";
    del.innerHTML = "&#10005;";
    del.title = "Remove";
    del.addEventListener("click", () => {
      todos.splice(i, 1);
      saveTodos();
      renderTodos();
    });
    li.append(check, label, del);
    todoList.appendChild(li);
  }
}

function addTodo() {
  const text = todoInput.value.trim();
  if (!text) return;
  todos.push({ text, done: false });
  todoInput.value = "";
  saveTodos();
  renderTodos();
}

todoAdd.addEventListener("click", addTodo);
todoInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") addTodo();
});
renderTodos();

// quick links
const qlInput = document.getElementById("widget-quicklinks-url");
const qlAdd = document.getElementById("widget-quicklinks-add");
const qlList = document.getElementById("widget-quicklinks-list");
let quicklinks = [];
try {
  quicklinks = JSON.parse(localStorage.getItem("haze-widget-quicklinks") || "[]");
} catch {}

function saveQuicklinks() {
  try {
    localStorage.setItem("haze-widget-quicklinks", JSON.stringify(quicklinks));
  } catch {}
}

function renderQuicklinks() {
  qlList.innerHTML = "";
  for (const [i, q] of quicklinks.entries()) {
    const li = document.createElement("li");
    const open = document.createElement("button");
    open.type = "button";
    open.textContent = q.label;
    open.title = q.url;
    open.addEventListener("click", () => {
      address.value = q.url;
      launch(q.url).catch((err) => {
        console.error(err);
        error.textContent = "Navigation failed.";
      });
    });
    const del = document.createElement("button");
    del.type = "button";
    del.className = "ql-del";
    del.innerHTML = "&#10005;";
    del.title = "Remove";
    del.addEventListener("click", (e) => {
      e.stopPropagation();
      quicklinks.splice(i, 1);
      saveQuicklinks();
      renderQuicklinks();
    });
    li.append(open, del);
    qlList.appendChild(li);
  }
}

qlAdd.addEventListener("click", () => {
  let raw = qlInput.value.trim();
  if (!raw) return;
  if (!/^https?:\/\//i.test(raw)) raw = "https://" + raw;
  let label = raw;
  try {
    label = new URL(raw).hostname.replace(/^www\./, "");
  } catch {}
  quicklinks.push({ url: raw, label });
  qlInput.value = "";
  saveQuicklinks();
  renderQuicklinks();
});
qlInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") qlAdd.click();
});
renderQuicklinks();

// calendar
const calLabel = document.getElementById("widget-calendar-label");
const calGrid = document.getElementById("widget-calendar-grid");
let calView = new Date();
calView.setDate(1);

function renderCalendar() {
  calLabel.textContent = calView.toLocaleDateString([], { month: "long", year: "numeric" });
  calGrid.innerHTML = "";
  for (const dow of ["S", "M", "T", "W", "T", "F", "S"]) {
    const el = document.createElement("div");
    el.className = "cal-dow";
    el.textContent = dow;
    calGrid.appendChild(el);
  }
  const y = calView.getFullYear();
  const m = calView.getMonth();
  const firstDow = new Date(y, m, 1).getDay();
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  const daysPrev = new Date(y, m, 0).getDate();
  const today = new Date();
  for (let i = 0; i < 42; i++) {
    const el = document.createElement("div");
    el.className = "cal-day";
    if (i < firstDow) {
      el.textContent = daysPrev - firstDow + 1 + i;
      el.classList.add("dim");
    } else if (i - firstDow + 1 > daysInMonth) {
      el.textContent = i - firstDow + 1 - daysInMonth;
      el.classList.add("dim");
    } else {
      const day = i - firstDow + 1;
      el.textContent = day;
      if (
        day === today.getDate() &&
        m === today.getMonth() &&
        y === today.getFullYear()
      )
        el.classList.add("today");
    }
    calGrid.appendChild(el);
  }
}

document.getElementById("widget-calendar-prev").addEventListener("click", () => {
  calView.setMonth(calView.getMonth() - 1);
  renderCalendar();
});
document.getElementById("widget-calendar-next").addEventListener("click", () => {
  calView.setMonth(calView.getMonth() + 1);
  renderCalendar();
});
renderCalendar();

// stopwatch
const swTime = document.getElementById("widget-stopwatch-time");
const swStart = document.getElementById("widget-stopwatch-start");
const swReset = document.getElementById("widget-stopwatch-reset");
let swRunning = false;
let swElapsed = 0;
let swStartedAt = 0;

function swFormat(ms) {
  const total = Math.floor(ms / 100);
  const tenths = total % 10;
  const secs = Math.floor(total / 10) % 60;
  const mins = Math.floor(total / 600);
  const pad = (n) => String(n).padStart(2, "0");
  return pad(mins) + ":" + pad(secs) + "." + tenths;
}

function swRender() {
  swTime.textContent = swFormat(swElapsed);
  swStart.textContent = swRunning ? "Pause" : swElapsed ? "Resume" : "Start";
}
setInterval(() => {
  if (swRunning) {
    swElapsed = Date.now() - swStartedAt;
    swRender();
  }
}, 100);

swStart.addEventListener("click", () => {
  if (swRunning) {
    swRunning = false;
  } else {
    swStartedAt = Date.now() - swElapsed;
    swRunning = true;
  }
  swRender();
});
swReset.addEventListener("click", () => {
  swRunning = false;
  swElapsed = 0;
  swRender();
});
swRender();

// battery
const batLevel = document.getElementById("widget-battery-level");
const batStatus = document.getElementById("widget-battery-status");
const batFill = document.getElementById("widget-battery-fill");

async function initBattery() {
  if (!navigator.getBattery) {
    batLevel.textContent = "N/A";
    batStatus.textContent = "Battery API unavailable";
    batFill.style.width = "0%";
    return;
  }
  try {
    const bat = await navigator.getBattery();
    const render = () => {
      const pct = Math.round(bat.level * 100);
      batLevel.textContent = pct + "%";
      batStatus.textContent = bat.charging ? "Charging" : "On battery";
      batFill.style.width = pct + "%";
    };
    render();
    bat.addEventListener("levelchange", render);
    bat.addEventListener("chargingchange", render);
  } catch {
    batLevel.textContent = "N/A";
    batStatus.textContent = "Battery API unavailable";
  }
}
initBattery();

proxyEngineSelect.addEventListener("change", () => {
  saveSettings({ proxyEngine: proxyEngineSelect.value });
  // mark the intentional switch so the controllerchange guard doesn't
  // reload-loop when the other engine's service worker takes over
  sessionStorage.setItem("haze-engine-switch", String(Date.now()));
  location.reload();
});

// per-engine server url (gust / rammerhead / holy unblocker / corrosion)
document.getElementById("proxy-server-save")?.addEventListener("click", () => {
  const input = document.getElementById("proxy-server-input");
  const id = proxyEngineSelect.value;
  const url = (input?.value || "").trim().replace(/\/+$/, "");
  const map = { ...proxyServers() };
  if (url) map[id] = url;
  else delete map[id];
  saveSettings({ proxyServers: map });
  applyProxyEngine(id);
  hazeToast(url ? "Server saved for " + PROXY_ENGINES[id].label : "Server cleared");
});

// wisp server: the transport scramjet/ultraviolet speak to
const wispInput = document.getElementById("wisp-url-input");
if (wispInput) {
  try {
    wispInput.value = localStorage.getItem("haze-wisp-url") || "";
  } catch {}
}
document.getElementById("wisp-url-save")?.addEventListener("click", () => {
  const url = (wispInput?.value || "").trim();
  try {
    if (url) localStorage.setItem("haze-wisp-url", url);
    else localStorage.removeItem("haze-wisp-url");
    localStorage.removeItem("haze-wisp-bad");
  } catch {}
  hazeToast(url ? "Wisp saved — reloading" : "Wisp reset — reloading");
  setTimeout(() => location.reload(), 500);
});

/* ---- ad blocker ---- */

const ADBLOCK_KEY = "haze-adblock";
const adblockToggle = document.getElementById("adblock-toggle");
const adblockCountEl = document.getElementById("adblock-count");
const shieldBtn = document.getElementById("hzb-shield");
const shieldBadge = document.getElementById("hzb-shield-count");
const DATASAVER_KEY = "haze-datasaver";
const datasaverToggle = document.getElementById("datasaver-toggle");
const datasaverCountEl = document.getElementById("datasaver-count");
const savingsModeBtn = document.getElementById("hz-savings-mode");
const savingsResetBtn = document.getElementById("hz-savings-reset");
const savingsTrackersEl = document.getElementById("hz-savings-trackers");
const savingsAdsEl = document.getElementById("hz-savings-ads");
const savingsDataEl = document.getElementById("hz-savings-data");
const savingsDataUnitEl = document.getElementById("hz-savings-data-unit");
const savingsTimeEl = document.getElementById("hz-savings-time");
const savingsTimeUnitEl = document.getElementById("hz-savings-time-unit");
let adblockOn = true;
let adblockTotal = 0;
let dataSaverOn = false;
let dataSaverSkipped = 0;
try {
  adblockOn = localStorage.getItem(ADBLOCK_KEY) !== "0";
  dataSaverOn = localStorage.getItem(DATASAVER_KEY) === "1";
} catch {}

/* Lifetime counters. The worker reports its current session totals; the page
 * records only the delta for that session so reloads do not double-count and
 * a worker restart starts a new session instead of resetting the display. */
const SAVINGS_KEY = "haze-savings-v1";
const savings = {
  trackers: 0,
  ads: 0,
  bytes: 0,
  session: "",
  rawTrackers: 0,
  rawAds: 0,
  rawBytes: 0,
};
try {
  const saved = JSON.parse(localStorage.getItem(SAVINGS_KEY) || "null");
  if (saved && typeof saved === "object") {
    savings.trackers = Math.max(0, Number(saved.trackers) || 0);
    savings.ads = Math.max(0, Number(saved.ads) || 0);
    savings.bytes = Math.max(0, Number(saved.bytes) || 0);
    savings.session = typeof saved.session === "string" ? saved.session : "";
    savings.rawTrackers = Math.max(0, Number(saved.rawTrackers) || 0);
    savings.rawAds = Math.max(0, Number(saved.rawAds) || 0);
    savings.rawBytes = Math.max(0, Number(saved.rawBytes) || 0);
  }
} catch {}

const hzFormatCount = (n) => Math.max(0, Math.round(Number(n) || 0)).toLocaleString("en-US");

function hzFormatBytes(n) {
  n = Math.max(0, Number(n) || 0);
  const mb = 1024 * 1024;
  const gb = mb * 1024;
  if (n >= gb * 1024) return [(n / (gb * 1024)).toFixed(1), "TB"];
  if (n >= gb) return [(n / gb).toFixed(n >= gb * 10 ? 0 : 1), "GB"];
  if (n >= mb) return [(n / mb).toFixed(n >= mb * 10 ? 0 : 1), "MB"];
  return [hzFormatCount(n / 1024), "KB"];
}

function hzFormatTime(bytes) {
  /* 8 Mbps ≈ 1 MB/s. A reference speed, clearly labelled as an estimate. */
  const seconds = Math.max(0, Number(bytes) || 0) / 1000000;
  if (seconds < 60) return [hzFormatCount(seconds), "sec"];
  if (seconds < 3600) return [hzFormatCount(seconds / 60), "min"];
  const hours = seconds / 3600;
  return [hours >= 10 ? hzFormatCount(hours) : hours.toFixed(1), "hours"];
}

function saveSavings() {
  try {
    localStorage.setItem(SAVINGS_KEY, JSON.stringify(savings));
  } catch {}
}

function savingsTotal() {
  return Math.max(0, (Number(savings.trackers) || 0) + (Number(savings.ads) || 0));
}

/* The shield badge is a 14px pill, so lifetime totals are shortened there
 * only. The new-tab strip keeps the full grouped number. */
function hzFormatBadge(n) {
  n = Math.max(0, Math.round(Number(n) || 0));
  if (n < 1000) return String(n);
  if (n < 1000000) {
    const k = n / 1000;
    return (k >= 100 ? String(Math.round(k)) : k.toFixed(1).replace(/\.0$/, "")) + "k";
  }
  const m = n / 1000000;
  return (m >= 100 ? String(Math.round(m)) : m.toFixed(1).replace(/\.0$/, "")) + "M";
}

function paintShieldBadge() {
  if (!shieldBadge) return;
  const total = savingsTotal();
  shieldBadge.textContent = hzFormatBadge(total);
  shieldBadge.hidden = total <= 0;
  shieldBadge.title = hzFormatCount(total) + " trackers and ads blocked since the last reset";
}

function paintSavings() {
  if (savingsTrackersEl) savingsTrackersEl.textContent = hzFormatCount(savings.trackers);
  if (savingsAdsEl) savingsAdsEl.textContent = hzFormatCount(savings.ads);
  const data = hzFormatBytes(savings.bytes);
  if (savingsDataEl) savingsDataEl.textContent = data[0];
  if (savingsDataUnitEl) savingsDataUnitEl.textContent = data[1];
  const time = hzFormatTime(savings.bytes);
  if (savingsTimeEl) savingsTimeEl.textContent = time[0];
  if (savingsTimeUnitEl) savingsTimeUnitEl.textContent = time[1];
  if (savingsModeBtn) {
    savingsModeBtn.textContent = dataSaverOn ? "Data saver: on" : "Data saver: off";
    savingsModeBtn.setAttribute("aria-pressed", String(dataSaverOn));
    savingsModeBtn.classList.toggle("is-on", dataSaverOn);
    savingsModeBtn.title = dataSaverOn
      ? "Images, audio and video are skipped on proxied pages. Click to load them again."
      : "Skip images, audio and video on proxied pages to save bandwidth.";
  }
  paintShieldBadge();
}

function recordSavings(data) {
  const session = typeof data.session === "string" ? data.session : "";
  if (!session) return;
  if (session !== savings.session) {
    savings.session = session;
    savings.rawTrackers = 0;
    savings.rawAds = 0;
    savings.rawBytes = 0;
  }
  const next = {
    trackers: Math.max(0, Number(data.trackers) || 0),
    ads: Math.max(0, Number(data.ads) || 0),
    bytes: Math.max(0, Number(data.bytes) || 0),
  };
  savings.trackers += Math.max(0, next.trackers - savings.rawTrackers);
  savings.ads += Math.max(0, next.ads - savings.rawAds);
  savings.bytes += Math.max(0, next.bytes - savings.rawBytes);
  savings.rawTrackers = next.trackers;
  savings.rawAds = next.ads;
  savings.rawBytes = next.bytes;
  saveSavings();
  paintSavings();
}

function paintAdblock() {
  if (adblockToggle) adblockToggle.checked = adblockOn;
  if (shieldBtn) {
    shieldBtn.classList.toggle("is-on", adblockOn);
    shieldBtn.setAttribute("aria-pressed", String(adblockOn));
  }
  if (adblockCountEl) adblockCountEl.textContent = adblockTotal ? adblockTotal + " blocked" : "On";
  paintShieldBadge();
}

function paintDataSaver() {
  if (datasaverToggle) datasaverToggle.checked = dataSaverOn;
  if (datasaverCountEl) {
    datasaverCountEl.textContent = dataSaverOn
      ? dataSaverSkipped > 0
        ? dataSaverSkipped + " skipped"
        : "On"
      : "";
  }
  paintSavings();
}

function postWorker(message) {
  try {
    if (navigator.serviceWorker?.controller) {
      navigator.serviceWorker.controller.postMessage(message);
    } else if (navigator.serviceWorker) {
      navigator.serviceWorker.ready.then((reg) => reg.active?.postMessage(message)).catch(() => {});
    }
  } catch {}
}

function postAdblock() {
  postWorker({ type: "haze-adblock", enabled: adblockOn });
}

function postDataSaver() {
  postWorker({ type: "haze-datasaver", enabled: dataSaverOn });
}

function setAdblock(on) {
  adblockOn = !!on;
  try {
    localStorage.setItem(ADBLOCK_KEY, adblockOn ? "1" : "0");
  } catch {}
  paintAdblock();
  postAdblock();
}

function setDataSaver(on, notify) {
  dataSaverOn = !!on;
  try {
    localStorage.setItem(DATASAVER_KEY, dataSaverOn ? "1" : "0");
  } catch {}
  paintDataSaver();
  postDataSaver();
  if (notify) {
    hazeToast(
      dataSaverOn
        ? "Data saver on — images and media are skipped on proxied pages"
        : "Data saver off — proxied pages load their images and media again"
    );
  }
}

adblockToggle?.addEventListener("change", () => setAdblock(adblockToggle.checked));
shieldBtn?.addEventListener("click", () => setAdblock(!adblockOn));
datasaverToggle?.addEventListener("change", () => setDataSaver(datasaverToggle.checked, true));
savingsModeBtn?.addEventListener("click", () => setDataSaver(!dataSaverOn, true));
savingsResetBtn?.addEventListener("click", () => {
  if (savingsTotal() <= 0 && !(Number(savings.bytes) > 0)) {
    hazeToast("Blocked and savings totals are already at zero");
    return;
  }
  savings.trackers = 0;
  savings.ads = 0;
  savings.bytes = 0;
  /* Keep the last worker totals: they are the baseline for the next delta,
   * so clearing does not immediately re-add this session's blocks. */
  saveSavings();
  paintSavings();
  hazeToast("Blocked and savings totals cleared");
});
if (navigator.serviceWorker) {
  navigator.serviceWorker.addEventListener("message", (event) => {
    const data = event.data || {};
    if (data.type === "haze-adblock-count") {
      adblockTotal = Number(data.count) || 0;
      dataSaverSkipped = Number(data.saved) || 0;
      if (typeof data.dataSaver === "boolean" && data.dataSaver !== dataSaverOn) postDataSaver();
      recordSavings(data);
      paintAdblock();
      paintDataSaver();
    }
  });
  navigator.serviceWorker.ready
    .then(() => {
      postAdblock();
      postDataSaver();
      postWorker({ type: "haze-adblock-query" });
    })
    .catch(() => {});
}
paintAdblock();
paintDataSaver();

/* ---- vpn / tunnel status ---- */

const vpnBtn = document.getElementById("hzb-vpn");
const vpnDot = document.getElementById("vpn-dot");
const vpnStatusEl = document.getElementById("vpn-status");
const vpnServerEl = document.getElementById("vpn-server");
let tunnelUrl = "";

function tunnelHost(url) {
  try {
    return new URL(url).host;
  } catch {
    return url || "no exit";
  }
}

function paintVpn(state, url) {
  if (url) tunnelUrl = url;
  const good = state === "on";
  const bad = state === "bad";
  vpnBtn?.classList.toggle("is-on", good);
  vpnBtn?.classList.toggle("is-bad", bad);
  vpnDot?.classList.toggle("is-on", good);
  vpnDot?.classList.toggle("is-bad", bad);
  if (vpnStatusEl) vpnStatusEl.textContent = good ? "VPN on · tunnel active" : bad ? "Tunnel issue" : "Connecting…";
  if (vpnServerEl) vpnServerEl.textContent = tunnelUrl ? tunnelHost(tunnelUrl) : "no exit selected";
  if (vpnBtn) vpnBtn.title = "VPN · " + (good ? tunnelHost(tunnelUrl) : bad ? "tunnel issue" : "connecting");
}

function openPrivacySettings() {
  window.hazeGo?.("settings");
  setTimeout(() => {
    const card = document.getElementById("privacy-card");
    card?.scrollIntoView({ behavior: "smooth", block: "center" });
    card?.classList.add("proxy-card-flash");
    setTimeout(() => card?.classList.remove("proxy-card-flash"), 1400);
  }, 120);
}

vpnBtn?.addEventListener("click", openPrivacySettings);
document.getElementById("vpn-reconnect")?.addEventListener("click", () => {
  try {
    localStorage.removeItem("haze-wisp-url");
    localStorage.removeItem("haze-wisp-bad");
  } catch {}
  hazeToast("Reconnecting the VPN tunnel…");
  setTimeout(() => location.reload(), 400);
});
paintVpn("connecting");

// compatibility hook for the old proxy chip
document.getElementById("shell-proxy")?.addEventListener("click", openPrivacySettings);

/* ---- restore saved settings ---- */

(function restoreSettings() {
  const s = loadSettings();
  let theme = s.theme;
  try {
    /* Haze Air is the default look. Move the old cinema / dark / white
       defaults over once; a theme chosen after this update stays. */
    if (!localStorage.getItem("haze-theme-default-v4")) {
      if (!theme || theme === "cinema" || theme === DARK_THEME || theme === "haze") theme = DEFAULT_THEME;
      localStorage.setItem("haze-theme-default-v4", "1");
    }
  } catch {}
  applyTheme(theme || DEFAULT_THEME);
  applyEngine(s.engine || "brave");
  applyProxyEngine(s.proxyEngine || "scramjet");
  applyWidgets(s);
  restoreWallpaper();
  /* font picker: only fetch the Google-Families stylesheet when a non-default font is chosen */
  if (s.font && s.font !== "system") {
    ensureFontLink();
    applyFont(s.font);
  }
  /* wire the font select (Deferred — the DOM node exists at this point) */
  const fontSel = document.getElementById("font-select");
  if (fontSel) {
    fontSel.value = s.font || "system";
    fontSel.addEventListener("change", () => {
      if (fontSel.value !== "system") ensureFontLink();
      applyFont(fontSel.value);
      hazeToast("Font: " + (FONTS.find(f => f.id === fontSel.value)?.label || fontSel.value));
    });
  }
})();

/* ================================================================
   tab cloak - disguise the tab as an educational site + about:blank
   ================================================================ */

(function initCloak() {
  const CLOAKS = {
    classroom: { title: "Classes", icon: "https://www.google.com/s2/favicons?domain=classroom.google.com&sz=64" },
    docs: { title: "Google Docs", icon: "https://www.google.com/s2/favicons?domain=docs.google.com&sz=64" },
    drive: { title: "My Drive - Google Drive", icon: "https://www.google.com/s2/favicons?domain=drive.google.com&sz=64" },
    canvas: { title: "Dashboard", icon: "https://www.google.com/s2/favicons?domain=instructure.com&sz=64" },
    khan: { title: "Khan Academy | Free Online Courses, Lessons & Practice", icon: "https://www.google.com/s2/favicons?domain=khanacademy.org&sz=64" },
    desmos: { title: "Desmos | Graphing Calculator", icon: "https://www.google.com/s2/favicons?domain=desmos.com&sz=64" },
    clever: { title: "Clever | Portal", icon: "https://www.google.com/s2/favicons?domain=clever.com&sz=64" },
    wikipedia: { title: "Wikipedia, the free encyclopedia", icon: "https://www.google.com/s2/favicons?domain=en.wikipedia.org&sz=64" },
    slides: { title: "Google Slides", icon: "https://www.gstatic.com/images/branding/product/1x/slides_2020q4_48dp.png" },
    sheets: { title: "Google Sheets", icon: "https://www.gstatic.com/images/branding/product/1x/sheets_2020q4_48dp.png" },
    gmail: { title: "Inbox (1) - Gmail", icon: "https://www.gstatic.com/images/branding/product/1x/gmail_2020q4_48dp.png" },
    quizlet: { title: "Quizlet explanations", icon: "https://www.google.com/s2/favicons?domain=quizlet.com&sz=64" },
    ixl: { title: "IXL | Personalized learning", icon: "https://www.google.com/s2/favicons?domain=ixl.com&sz=64" },
    deltamath: { title: "DeltaMath", icon: "https://www.google.com/s2/favicons?domain=deltamath.com&sz=64" },
  };

  const DEFAULT_TITLE = document.title; // "haze"
  const DEFAULT_ICON = document.querySelector('link[rel="icon"]')?.href || "";
  const faviconLink = document.querySelector('link[rel="icon"]');
  const cloakSelect = document.getElementById("cloak-select");
  const titleInput = document.getElementById("cloak-custom-title");
  const iconInput = document.getElementById("cloak-custom-icon");
  const customApply = document.getElementById("cloak-custom-apply");
  const aboutBtn = document.getElementById("cloak-about-blank");
  const cloakBtn = document.getElementById("hzb-cloak");
  const cloakMenu = document.createElement("div");
  let cloakMenuOpen = false;

  let cloakState = loadSettings().cloak || { preset: "off" };

  function setFavicon(href) {
    if (!href) return;
    if (faviconLink) faviconLink.href = href;
  }

  function applyCloak(state) {
    cloakState = state && state.preset ? state : { preset: "off" };
    if (cloakState.preset === "off") {
      document.title = DEFAULT_TITLE;
      setFavicon(DEFAULT_ICON);
    } else if (cloakState.preset === "custom") {
      document.title = cloakState.title || DEFAULT_TITLE;
      setFavicon(cloakState.icon || DEFAULT_ICON);
    } else {
      const c = CLOAKS[cloakState.preset];
      if (c) {
        document.title = c.title;
        setFavicon(c.icon);
      }
    }
    saveSettings({ cloak: cloakState });
    if (cloakSelect) cloakSelect.value = cloakState.preset === "custom" ? "off" : (cloakState.preset || "off");
    paintCloakQuick();
  }

  const CLOAK_QUICK = [
    ["classroom", "Classroom"],
    ["docs", "Docs"],
    ["drive", "Drive"],
    ["canvas", "Canvas"],
    ["khan", "Khan"],
    ["desmos", "Desmos"],
    ["wikipedia", "Wikipedia"],
    ["gmail", "Gmail"],
  ];

  function paintCloakQuick() {
    const preset = cloakState.preset || "off";
    const label = preset === "custom"
      ? "custom"
      : (CLOAK_QUICK.find(([id]) => id === preset)?.[1] || "off");
    if (cloakBtn) {
      const active = preset !== "off";
      cloakBtn.classList.toggle("is-cloaked", active);
      cloakBtn.setAttribute("aria-label", active ? "Cloak active: " + label + " — open menu" : "Open cloak menu");
      cloakBtn.title = active ? "Cloak: " + label : "Cloak & panic";
    }
    if (!cloakMenu) return;
    cloakMenu.querySelectorAll("[data-cloak-preset]").forEach((button) => {
      button.classList.toggle("active", button.dataset.cloakPreset === preset);
    });
    const live = cloakMenu.querySelector("#hzb-cloak-live");
    if (live) live.textContent = label;
  }

  function buildCloakMenu() {
    cloakMenu.id = "hzb-cloak-menu";
    cloakMenu.className = "hzb-cloak-menu";
    cloakMenu.hidden = true;
    cloakMenu.setAttribute("role", "menu");
    cloakMenu.setAttribute("aria-label", "Tab cloak");
    cloakMenu.innerHTML =
      '<div class="hzb-cloak-head"><div><b>Cloak this tab</b><small>Title + favicon disguise</small></div><span class="hzb-cloak-live" id="hzb-cloak-live">off</span></div>' +
      '<div class="hzb-cloak-grid">' +
      CLOAK_QUICK.map(([id, label]) => {
        const icon = CLOAKS[id]?.icon || "";
        return '<button type="button" class="hzb-cloak-preset" data-cloak-preset="' + id + '" role="menuitem"><img src="' + icon + '" alt="" loading="lazy"><span>' + label + "</span></button>";
      }).join("") +
      "</div>" +
      '<div class="hzb-cloak-actions">' +
      '<button type="button" data-cloak-reset role="menuitem">No cloak</button>' +
      '<button type="button" data-cloak-about role="menuitem">Open in about:blank <span aria-hidden="true">&#8599;</span></button>' +
      '<button type="button" data-cloak-panic role="menuitem">Panic now <span aria-hidden="true">!</span></button>' +
      '<button type="button" data-cloak-settings role="menuitem">All cloak settings <span aria-hidden="true">&#8594;</span></button>' +
      "</div>" +
      '<p class="hzb-cloak-note">Cloak swaps the tab title and favicon only. Panic key opens your safe site instantly.</p>';
    document.body.appendChild(cloakMenu);

    cloakMenu.addEventListener("click", (event) => {
      const presetBtn = event.target.closest("[data-cloak-preset]");
      if (presetBtn) {
        const id = presetBtn.dataset.cloakPreset;
        applyCloak({ preset: id });
        const label = CLOAK_QUICK.find(([key]) => key === id)?.[1] || id;
        hazeToast("Cloak — " + label);
        closeCloakMenu();
        return;
      }
      if (event.target.closest("[data-cloak-reset]")) {
        applyCloak({ preset: "off" });
        hazeToast("Cloak off");
        closeCloakMenu();
        return;
      }
      if (event.target.closest("[data-cloak-about]")) {
        closeCloakMenu();
        openAboutBlank();
        return;
      }
      if (event.target.closest("[data-cloak-panic]")) {
        panicNow();
        return;
      }
      if (event.target.closest("[data-cloak-settings]")) {
        closeCloakMenu();
        window.hazeBrowser?.go?.("settings");
        setTimeout(() => document.getElementById("cloak-card")?.scrollIntoView({ behavior: "smooth", block: "center" }), 100);
      }
    });

    cloakBtn?.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      toggleCloakMenu();
    });
    document.addEventListener(
      "pointerdown",
      (event) => {
        if (!cloakMenuOpen) return;
        if (event.target.closest("#hzb-cloak, #hzb-cloak-menu")) return;
        closeCloakMenu();
      },
      true
    );
    window.addEventListener("resize", closeCloakMenu);
    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && cloakMenuOpen) closeCloakMenu();
    });
  }

  function openCloakMenu() {
    if (!cloakBtn || !cloakMenu || cloakMenuOpen) return;
    window.hazeControl?.close?.();
    const chromeRect = document.querySelector(".hzb-chrome")?.getBoundingClientRect();
    const rect = cloakBtn.getBoundingClientRect();
    cloakMenu.hidden = false;
    cloakMenu.style.top = Math.round((chromeRect?.bottom || rect.bottom) + 8) + "px";
    const menuWidth = cloakMenu.offsetWidth || 352;
    const preferredRight = innerWidth - rect.right;
    const maxRight = Math.max(8, innerWidth - menuWidth - 8);
    cloakMenu.style.right = Math.round(Math.max(8, Math.min(preferredRight, maxRight))) + "px";
    cloakMenuOpen = true;
    cloakBtn.classList.add("is-open");
    cloakBtn.setAttribute("aria-expanded", "true");
    paintCloakQuick();
    document.dispatchEvent(new CustomEvent("haze:surface", { detail: { name: "cloak", open: true } }));
  }

  function closeCloakMenu() {
    if (!cloakMenuOpen || !cloakMenu) return;
    cloakMenuOpen = false;
    cloakMenu.hidden = true;
    cloakBtn?.classList.remove("is-open");
    cloakBtn?.setAttribute("aria-expanded", "false");
    document.dispatchEvent(new CustomEvent("haze:surface", { detail: { name: "cloak", open: false } }));
  }

  function toggleCloakMenu() {
    if (cloakMenuOpen) closeCloakMenu();
    else openCloakMenu();
  }

  cloakSelect.addEventListener("change", () => {
    applyCloak({ preset: cloakSelect.value });
  });

  customApply.addEventListener("click", () => {
    const title = titleInput.value.trim();
    let icon = iconInput.value.trim();
    if (!title && !icon) return; // nothing entered - keep current cloak
    if (icon) {
      if (!/^https?:\/\//i.test(icon)) icon = `https://${icon}`;
      // bare domains (desmos.com) aren't images - route them through
      // google's favicon service so the icon actually resolves
      try {
        const u = new URL(icon);
        const looksLikeImage = /\.(png|jpe?g|gif|svg|ico|webp)(\?|#|$)/i.test(u.pathname);
        if (!looksLikeImage) {
          icon = `https://www.google.com/s2/favicons?domain=${u.hostname}&sz=64`;
        }
      } catch {}
    }
    applyCloak({
      preset: "custom",
      title: title || cloakState.title,
      icon: icon || cloakState.icon,
    });
  });

  // relaunch haze inside about:blank - no address bar, tab inherits the
  // current (cloaked) title + favicon, original tab is closed
  function openAboutBlank() {
    const win = window.open("about:blank", "_blank");
    if (!win) {
      aboutBtn.textContent = "Popup blocked \u2014 allow popups and retry";
      setTimeout(() => (aboutBtn.textContent = "Open in about:blank"), 2500);
      hazeToast("Popup blocked \u2014 allow popups and try again");
      return;
    }
    const doc = win.document;
    const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
    const title = esc(document.title);
    const icon = esc(document.querySelector('link[rel="icon"]')?.href || "");
    doc.open();
    doc.write(
      `<!doctype html><html><head><title>${title}</title>` +
      (icon ? `<link rel="icon" href="${icon}">` : "") +
      `<style>html,body{margin:0;padding:0;height:100%;background:#050505;overflow:hidden}` +
      `iframe{border:0;width:100%;height:100%;display:block}</style></head>` +
      `<body><iframe src="${location.origin}" allow="autoplay; fullscreen" allowfullscreen></iframe></body></html>`
    );
    doc.close();
    // close the original tab; browsers only allow script-close on tabs they
    // opened, so fall back to blanking it out
    window.close();
    setTimeout(() => {
      if (!window.closed) window.location.replace("about:blank");
    }, 150);
  }
  aboutBtn.addEventListener("click", openAboutBlank);

  // panic key: press your chosen key anywhere (outside a text field) ->
  // instantly bail to a safe-looking site. location.replace keeps haze out
  // of back-history. the key itself is user-selectable (default `).
  const panicToggle = document.getElementById("cloak-panic-toggle");
  const panicKeyBtn = document.getElementById("cloak-panic-key");
  const panicCurrent = document.getElementById("cloak-panic-current");
  const PANIC_URL = "https://classroom.google.com/";
  const PANIC_FLAG = "haze-panic";
  const PANIC_KEY_FLAG = "haze-panic-key";

  function panicNow() {
    try {
      window.location.replace(PANIC_URL);
    } catch {}
  }

  function panicKeyLabel(key) {
    if (key === " ") return "Space";
    if (key === "Escape") return "Esc";
    if (key === "ArrowUp") return "\u2191";
    if (key === "ArrowDown") return "\u2193";
    if (key === "ArrowLeft") return "\u2190";
    if (key === "ArrowRight") return "\u2192";
    return key;
  }

  function renderPanicKey() {
    const key = localStorage.getItem(PANIC_KEY_FLAG) || "`";
    panicCurrent.textContent = `current: ${panicKeyLabel(key)}`;
  }

  panicToggle.checked = localStorage.getItem(PANIC_FLAG) === "1";
  panicToggle.addEventListener("change", () => {
    localStorage.setItem(PANIC_FLAG, panicToggle.checked ? "1" : "0");
  });
  renderPanicKey();

  // "set panic key" -> capture the next physical key pressed
  panicKeyBtn.addEventListener("click", () => {
    panicKeyBtn.textContent = "Press any key\u2026";
    panicKeyBtn.disabled = true;
    const capture = (event) => {
      event.preventDefault();
      event.stopPropagation();
      window.removeEventListener("keydown", capture, true);
      if (event.key === "Escape") {
        // Esc cancels capture
        panicKeyBtn.textContent = "Set panic key";
        panicKeyBtn.disabled = false;
        return;
      }
      localStorage.setItem(PANIC_KEY_FLAG, event.key);
      renderPanicKey();
      panicKeyBtn.textContent = "Set panic key";
      panicKeyBtn.disabled = false;
    };
    window.addEventListener("keydown", capture, true);
  });

  window.addEventListener("keydown", (event) => {
    if (!panicToggle.checked) return;
    const tag = (event.target.tagName || "").toLowerCase();
    const typing = tag === "input" || tag === "textarea" || event.target.isContentEditable;
    const chosen = localStorage.getItem(PANIC_KEY_FLAG) || "`";
    if (event.key === chosen && !typing) {
      event.preventDefault();
      panicNow();
    }
  });

  buildCloakMenu();
  cloakSelect.value = cloakState.preset || "off";
  applyCloak(cloakState);
  window.hazeCloak = {
    open: openCloakMenu,
    close: closeCloakMenu,
    toggle: toggleCloakMenu,
    apply: applyCloak,
    state: () => cloakState,
    presets: CLOAKS,
    about: openAboutBlank,
    panic: panicNow,
  };
})();

/* ================================================================
   music - real Spotify playback via the official embed player
   ================================================================ */

// every playlist below was verified against Spotify's public oembed
// endpoint at build time - these are official Spotify editorial lists,
// kept fresh by Spotify, so they cover the songs people actually look for.
// anything not here can still be played by pasting its link below.
const MUSIC_PLAYLISTS = [
  { cat: "Trending", items: [
    { id: "37i9dQZF1DXcBWIGoYBM5M", title: "Today\u2019s Top Hits", type: "playlist", img: "https://i.scdn.co/image/ab67706f0000000209dec89719704eea4f218966" },
    { id: "37i9dQZF1DX0XUsuxWHRQd", title: "RapCaviar", type: "playlist", img: "https://i.scdn.co/image/ab67706f000000026f25a0d402c37b865b89b807" },
    { id: "37i9dQZF1DXcF6B6QPhFDv", title: "MARROW", type: "playlist", img: "https://i.scdn.co/image/ab67706f000000023487d5e9d273db96ca011f4d" },
    { id: "37i9dQZF1DX10zKzsJ2jva", title: "Viva Latino", type: "playlist", img: "https://i.scdn.co/image/ab67706f00000002e094e442df52f234985c01b1" },
  ]},
  { cat: "Genres", items: [
    { id: "37i9dQZF1DWXRqgorJj26U", title: "Rock Classics", type: "playlist", img: "https://i.scdn.co/image/ab67706f00000002694bf33281695f3b7542a09a" },
    { id: "37i9dQZF1DX1lVhptIYRda", title: "Hot Country", type: "playlist", img: "https://i.scdn.co/image/ab67706f000000025e9a6f2f99379f013752c76b" },
    { id: "37i9dQZF1DX9tPFwDMOaN1", title: "K-Pop ON! (\uc628)", type: "playlist", img: "https://i.scdn.co/image/ab67706f0000000217652c782684018b9271a3b9" },
    { id: "37i9dQZF1DX4dyzvuaRJ0n", title: "mint", type: "playlist", img: "https://i.scdn.co/image/ab67706f00000002ecbd6b2ffda265fead96551c" },
    { id: "37i9dQZF1DX4SBhb3fqCJd", title: "RNB X", type: "playlist", img: "https://i.scdn.co/image/ab67706f0000000277af9ebd0f89df08ffc72f49" },
  ]},
  { cat: "Decades", items: [
    { id: "37i9dQZF1DX4o1oenSJRJd", title: "All Out 2000s", type: "playlist", img: "https://i.scdn.co/image/ab67706f00000002043bfef44142136749fc2917" },
    { id: "37i9dQZF1DX5Ejj0EkURtP", title: "All Out 2010s", type: "playlist", img: "https://i.scdn.co/image/ab67706f00000002ddeb90231491c14812b062ff" },
  ]},
  { cat: "Chill", items: [
    { id: "37i9dQZF1DX4sWSpwq3LiO", title: "Peaceful Piano", type: "playlist", img: "https://i.scdn.co/image/ab67706f0000000270e1fb7db7b45809d6a80377" },
    { id: "37i9dQZF1DWWQRwui0ExPn", title: "lofi beats", type: "playlist", img: "https://i.scdn.co/image/ab67706f00000002266beb50b0032b0f140a749e" },
    { id: "37i9dQZF1DWSqmBTGDYngZ", title: "Songs to Sing in the Shower", type: "playlist", img: "https://i.scdn.co/image/ab67706f00000002b4fc8034217025210cc630c1" },
  ]},
  { cat: "Workout", items: [
    { id: "37i9dQZF1DX76Wlfdnj7AP", title: "Beast Mode", type: "playlist", img: "https://i.scdn.co/image/ab67706f00000002f367481f06b565250cc7b139" },
  ]},
];

function musicEmbedSrc(type, id) {
  return `https://open.spotify.com/embed/${type}/${id}?utm_source=haze&theme=0`;
}

/* ---- now playing: feeds the home-screen music widget ---- */

function setNowPlaying(title, cover, kind) {
  nowPlaying = title ? { title, cover, kind } : null;
  updateMusicWidget();
}

/* ---- transport helpers shared by the widget buttons ---- */

function setMusicKind(kind) {
  if (nowPlaying) {
    nowPlaying.kind = kind;
    updateMusicWidget();
  }
}

function currentTrackKey() {
  return nowPlaying ? nowPlaying.title : null;
}

function addToRecent(title, cover) {
  if (!title) return;
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
    const next = [{ title, cover: cover || "" }, ...list.filter((x) => x.title !== title)].slice(0, 8);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    renderRecent();
  } catch {}
}

function renderRecent() {
  let list = [];
  try {
    list = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
  } catch {}
  const wrap = document.getElementById("music-recent");
  const chips = document.getElementById("music-recent-chips");
  if (!wrap || !chips) return;
  wrap.hidden = !list.length;
  chips.innerHTML = "";
  for (const item of list) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.textContent = item.title.length > 34 ? item.title.slice(0, 33) + "\u2026" : item.title;
    chip.title = item.title;
    chip.addEventListener("click", () => {
      // "artist — title" labels re-search cleanly through /music/yt
      const nav = document.querySelector('.nav-item[data-view="music"]');
      if (nav) nav.click();
      playFromLabel(item.title, item.cover);
    });
    chips.appendChild(chip);
  }
}

// replay from a stored "artist — title" label without re-running /music/search
async function playFromLabel(label, cover) {
  const idx = label.indexOf(" \u2014 ");
  const artist = idx > 0 ? label.slice(0, idx) : "";
  const title = idx > 0 ? label.slice(idx + 3) : label;
  stopMusicPreview();
  stopFullSong();
  await playFullSong(title, artist, cover || "", "", null);
}

function updateMusicWidgetButtons() {
  const pp = document.getElementById("widget-music-playpause");
  if (!pp) return;
  const kind = nowPlaying?.kind || "";
  const paused = kind.endsWith("paused");
  pp.innerHTML = paused
    ? '<svg class="ic" aria-hidden="true"><use href="#hz-play"/></svg>'
    : '<svg class="ic" aria-hidden="true"><use href="#hz-pause"/></svg>';
  pp.disabled = kind.startsWith("spotify"); // Spotify embed manages its own transport
  const seek = document.querySelector(".widget-music-seek");
  if (seek) seek.style.display = kind.startsWith("song") ? "" : "none";
}

function initMusicWidgetTransport() {
  const pp = document.getElementById("widget-music-playpause");
  const prev = document.getElementById("widget-music-prev");
  const next = document.getElementById("widget-music-next");
  const seek = document.querySelector(".widget-music-seek");
  if (pp) {
    pp.addEventListener("click", () => {
      if (!nowPlaying) return;
      // toggle on intent (the widget's own state) - reading the YT player's
      // state here races its async events on rapid clicks
      if (nowPlaying.kind.startsWith("song") && ytPlayer && ytPlayerReady) {
        if (nowPlaying.kind.endsWith("paused")) {
          ytPlayer.playVideo();
          setMusicKind("song");
        } else {
          ytPlayer.pauseVideo();
          setMusicKind("songpaused");
        }
      } else if (nowPlaying.kind.startsWith("preview") && musicAudio) {
        if (musicAudio.paused) {
          musicAudio.play().catch(() => {});
          setMusicKind("preview");
        } else {
          musicAudio.pause();
          setMusicKind("previewpaused");
        }
      }
    });
  }
  if (prev) prev.addEventListener("click", () => musicQueueStep(-1));
  if (next) next.addEventListener("click", () => musicQueueStep(1));
  if (seek) {
    seek.addEventListener("click", (e) => {
      if (!ytPlayer || !ytPlayerReady || !ytCurrent) return;
      const rect = seek.getBoundingClientRect();
      const frac = Math.min(Math.max((e.clientX - rect.left) / rect.width, 0), 1);
      try {
        ytPlayer.seekTo(ytPlayer.getDuration() * frac, true);
      } catch {}
    });
  }
}

function tickMusicWidgetSeek() {
  const fill = document.getElementById("widget-music-seek-fill");
  if (!fill) return;
  try {
    if (ytPlayer && ytPlayerReady && ytPlayer.getPlayerState?.() === 1) {
      const dur = ytPlayer.getDuration();
      const cur = ytPlayer.getCurrentTime();
      if (dur > 0) fill.style.width = `${(cur / dur) * 100}%`;
      return;
    }
  } catch {}
  try {
    if (musicAudio && !musicAudio.paused && Number.isFinite(musicAudio.duration)) {
      fill.style.width = `${(musicAudio.currentTime / musicAudio.duration) * 100}%`;
      return;
    }
  } catch {}
}
setInterval(tickMusicWidgetSeek, 500);

function updateMusicWidget() {
  if (typeof document === "undefined") return;
  const card = document.getElementById("widget-music");
  if (!card) return;
  const playing = Boolean(nowPlaying);
  card.hidden = !playing;
  // the widget row only holds the row widgets now; the clock lives in the home stage
  const rowWidgetOn = WIDGET_KEYS.some((k) => k !== "clock" && widgetToggles[k] && widgetToggles[k].checked);
  widgetsRow.hidden = !(rowWidgetOn || playing);
  if (!playing) return;
  const coverImg = card.querySelector(".widget-music-cover img");
  const coverGlyph = card.querySelector(".widget-music-cover .widget-music-glyph");
  const titleEl = card.querySelector("#widget-music-title");
  const subEl = card.querySelector("#widget-music-sub");
  if (coverImg) {
    if (nowPlaying.cover) {
      coverImg.src = nowPlaying.cover;
      coverImg.style.display = "";
      if (coverGlyph) coverGlyph.style.display = "none";
    } else {
      coverImg.removeAttribute("src");
      coverImg.style.display = "none";
      if (coverGlyph) coverGlyph.style.display = "";
    }
  }
  if (titleEl) titleEl.textContent = nowPlaying.title;
  if (subEl) {
    const subs = { preview: "30s preview \u00b7 playing", song: "Full song \u00b7 playing", spotify: "Spotify \u00b7 playing", songpaused: "Full song \u00b7 paused", previewpaused: "Preview \u00b7 paused", spotifypaused: "Spotify \u00b7 paused" };
    subEl.textContent = subs[nowPlaying.kind] || "playing";
  }
  updateMusicWidgetButtons();
}

function stopSpotifyPlayer() {
  const frame = document.getElementById("music-player-frame");
  const hint = document.getElementById("music-player-hint");
  frame.innerHTML = "";
  frame.hidden = true;
  hint.hidden = false;
  setNowPlaying(null);
}

function mountMusicPlayer(src, label, coverUrl) {
  const frame = document.getElementById("music-player-frame");
  const hint = document.getElementById("music-player-hint");
  stopFullSong(); // never let a full-song player and the Spotify embed run at once
  stopMusicPreview();
  frame.innerHTML = "";
  const iframe = document.createElement("iframe");
  iframe.src = src;
  iframe.height = "352";
  iframe.loading = "lazy";
  iframe.allowFullscreen = true;
  iframe.title = label || "Spotify player";
  iframe.allow = "autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture";
  frame.appendChild(iframe);
  frame.hidden = false;
  hint.hidden = true;
  setNowPlaying(label || "Spotify", coverUrl, "spotify");
}

const MUSIC_FAVS_KEY = "haze-music-favs";
const RECENT_KEY = "haze-music-recent";

function loadMusicFavs() {
  try {
    return JSON.parse(localStorage.getItem(MUSIC_FAVS_KEY) || "[]");
  } catch {
    return [];
  }
}

function saveMusicFavs(ids) {
  localStorage.setItem(MUSIC_FAVS_KEY, JSON.stringify(ids.slice(0, 20)));
}

// re-render the grid without losing the tab you're on
function renderMusicCatSafe() {
  renderMusicGrid(document.getElementById("music-grid").dataset.cat);
}

function renderMusicGrid(preserveCat) {
  const grid = document.getElementById("music-grid");
  const catsBar = document.getElementById("music-cats");
  const currentCat = preserveCat || grid.dataset.cat || null;
  grid.innerHTML = "";
  catsBar.innerHTML = "";

  // favorites category first - only present when something is starred.
  // works on a local copy; the constant itself must stay pristine so
  // re-renders never stack duplicate Favorites groups
  const favIds = loadMusicFavs();
  const groups = MUSIC_PLAYLISTS.map((g) => ({ ...g }));
  if (favIds.length) {
    const favs = favIds
      .map((id) => MUSIC_PLAYLISTS.flatMap((g) => g.items).find((p) => p.id === id))
      .filter(Boolean);
    if (favs.length) {
      groups.unshift({ cat: "Favorites", items: favs, virtual: true });
    }
  }

  for (const group of groups) {
    const catBtn = document.createElement("button");
    catBtn.type = "button";
    catBtn.className = "music-cat";
    catBtn.setAttribute("role", "tab");
    catBtn.textContent = group.cat;
    catBtn.dataset.cat = group.cat;
    catBtn.addEventListener("click", () => {
      catsBar
        .querySelectorAll(".music-cat")
        .forEach((b) => b.classList.toggle("active", b === catBtn));
      applyMusicCat(group.cat);
    });
    catsBar.appendChild(catBtn);

    for (const pl of group.items) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "music-card";
      card.dataset.cat = group.cat;
      card.innerHTML = `
        <span class="music-card-cover">
          <span class="music-card-glyph"><svg class="ic" aria-hidden="true"><use href="#hz-note"/></svg></span>
          <img src="${pl.img}" alt="" loading="lazy" onerror="this.style.display='none'" />
        </span>
        <span class="music-card-title">${pl.title}</span>
        <span class="music-card-sub">Spotify \u00b7 ${group.virtual ? "Favorites" : group.cat}</span>
        <span class="music-card-note">click to play</span>`;
      if (!group.virtual) {
        const star = document.createElement("button");
        star.type = "button";
        star.className = "music-star" + (favIds.includes(pl.id) ? " active" : "");
        star.title = favIds.includes(pl.id) ? "Remove from favorites" : "Add to favorites";
        star.innerHTML = '<svg class="ic" aria-hidden="true"><use href="#hz-star"/></svg>';
        star.addEventListener("click", (e) => {
          e.stopPropagation();
          const cur = loadMusicFavs();
          const next = cur.includes(pl.id) ? cur.filter((x) => x !== pl.id) : [...cur, pl.id];
          saveMusicFavs(next);
          renderMusicCatSafe();
        });
        card.appendChild(star);
      }
      card.addEventListener("click", () => {
        mountMusicPlayer(musicEmbedSrc(pl.type, pl.id), pl.title, pl.img);
      });
      grid.appendChild(card);
    }
  }

  // restore the category you were on (falls back to the first tab)
  const target = currentCat ? catsBar.querySelector(`[data-cat="${currentCat.replace(/"/g, "\\\\\"")}"]`) : null;
  const chosen = target || catsBar.querySelector(".music-cat");
  if (chosen) {
    chosen.classList.add("active");
    applyMusicCat(chosen.dataset.cat);
  }
}

// show only the active category's cards
function applyMusicCat(cat) {
  const grid = document.getElementById("music-grid");
  grid.dataset.cat = cat;
  for (const card of grid.querySelectorAll(".music-card")) {
    card.hidden = card.dataset.cat !== cat;
  }
}

(function initMusic() {
  const addForm = document.getElementById("music-add-form");
  const addInput = document.getElementById("music-add-input");
  const hint = document.getElementById("music-player-hint");

  renderMusicGrid();

  addForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const raw = addInput.value.trim();
    if (!raw) return;
    await runMusicSearch(raw, hint);
  });

  // search as you type (3+ chars, small debounce)
  let searchTimer = null;
  addInput.addEventListener("input", () => {
    const raw = addInput.value.trim();
    clearTimeout(searchTimer);
    if (raw.length < 3) return;
    searchTimer = setTimeout(() => runMusicSearch(raw, hint), 350);
  });
})();

/* ---------------- haze music side nav + right rail ---------------- */
(function initMusicNav() {
  const navBtns = [...document.querySelectorAll(".nxm-nav")];
  if (!navBtns.length) return;
  const input = document.getElementById("music-add-input");
  const results = document.getElementById("music-results");
  const grid = document.getElementById("music-grid");
  const likedCount = document.getElementById("music-liked-count");
  const likedEmpty = document.getElementById("music-liked-empty");
  const histEmpty = document.getElementById("music-history-empty");
  const railLists = document.getElementById("music-rail-lists");
  function setNav(name) {
    navBtns.forEach((b) => b.classList.toggle("on", b.dataset.nx === name));
  }
  function refreshLiked() {
    if (!likedCount) return;
    try { paintLikedCount(); } catch {}
  }
  function refreshHistory() {
    const recent = document.getElementById("music-recent");
    const has = recent && !recent.hidden;
    if (histEmpty) histEmpty.hidden = !!has;
  }
  function buildRail() {
    if (!railLists || railLists.dataset.built) return;
    try {
      for (const g of MUSIC_PLAYLISTS) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "nxm-pl";
        b.textContent = g.cat;
        b.addEventListener("click", () => {
          try { applyMusicCat(g.cat); } catch {}
          setNav("browse");
          grid?.scrollIntoView({ behavior: "smooth", block: "start" });
        });
        railLists.appendChild(b);
      }
      railLists.dataset.built = "1";
    } catch {}
  }
  navBtns.forEach((b) => b.addEventListener("click", () => {
    const name = b.dataset.nx;
    setNav(name);
    if (name === "search" && input) input.focus();
    else if (name === "browse") {
      if (input) input.value = "";
      if (results) results.hidden = true;
      try { renderMusicCatSafe(); } catch {}
    }
    else if (name === "liked") { try { openLikedSongsPanel(); } catch {} }
    else if (name === "queue") {
      const target = results && !results.hidden ? results : document.querySelector(".music-player");
      if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    else if (name === "recent") {
      const recent = document.getElementById("music-recent");
      if (recent) recent.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }));
  document.getElementById("music-library-btn")?.addEventListener("click", () => { try { openLikedSongsPanel(); } catch {} });
  document.getElementById("music-liked-open")?.addEventListener("click", () => { try { openLikedSongsPanel(); } catch {} });
  document.getElementById("music-grid-next")?.addEventListener("click", () => {
    document.getElementById("music-grid")?.scrollBy({ left: 380, behavior: "smooth" });
  });
  grid?.addEventListener("click", () => { refreshLiked(); });
  try {
    const _smf = saveMusicFavs;
    saveMusicFavs = function (ids) { _smf(ids); refreshLiked(); };
  } catch {}
  buildRail();
  refreshLiked();
  try {
    const _rr = renderRecent;
    renderRecent = function () { _rr(); refreshHistory(); };
  } catch {}
  refreshHistory();
})();

/* ---------------- song search (real catalog results) ---------------- */

let musicSearchAbort = null;
let musicResultsBox = null;

async function runMusicSearch(raw, hint) {
  if (musicSearchAbort) musicSearchAbort.abort();
  musicSearchAbort = new AbortController();

  if (!musicResultsBox) musicResultsBox = document.getElementById("music-results");
  hint.hidden = false;
  hint.textContent = `Searching \u201c${raw}\u201d\u2026`;
  try {
    const res = await fetch((typeof HazeApi === "function" ? HazeApi(`/music/search?q=${encodeURIComponent(raw)}`) : `/music/search?q=${encodeURIComponent(raw)}`), {
      signal: musicSearchAbort.signal,
    });
    if (!res.ok) {
      let msg = "Search failed \u2014 try again.";
      try {
        const data = await res.json();
        if (data.error) msg = data.error;
      } catch {}
      throw new Error(msg);
    }
    const data = await res.json();
    renderMusicResults(data.results || [], raw);
    hint.hidden = true;
  } catch (err) {
    if (err.name === "AbortError") return;
    hint.textContent = String(err.message || err);
  }
}

function escMusic(s) {
  return String(s).replace(/</g, "&lt;");
}

function renderMusicResults(results, query) {
  const box = musicResultsBox;
  const topcount = document.getElementById("music-topcount");
  if (!results.length) {
    box.innerHTML = `<p class="music-results-empty">No songs found for \u201c${escMusic(query)}\u201d.</p>`;
    box.hidden = false;
    if (topcount) topcount.textContent = "";
    return;
  }
  if (topcount) topcount.textContent = results.length + (results.length === 1 ? " track" : " tracks");
  box.innerHTML =
    `<div class="music-thead" aria-hidden="true"><span>#</span><span></span><span>Title</span><span>Album</span><span>Time</span><span></span><span></span></div>` +
    results
      .map((t, i) => {
        const label = `${t.artist} \u2014 ${t.title}`;
        const liked = isSongLiked(label);
        const mins = Math.floor(t.duration / 60);
        const secs = String(t.duration % 60).padStart(2, "0");
        return `
      <div class="music-track" data-label="${escMusic(label)}">
        <span class="music-track-num">${i + 1}</span>
        <img src="${t.cover}" alt="" loading="lazy" onerror="this.style.visibility='hidden'" />
        <div class="music-track-meta">
          <span class="music-track-title">${escMusic(t.title)}</span>
          <span class="music-track-sub" data-artist="${escMusic(t.artist)}">${escMusic(t.artist)}</span>
        </div>
        <a class="music-track-album" href="${t.spotify}" target="_blank" rel="noopener noreferrer" title="Open on Spotify">${escMusic(t.album || t.title)}</a>
        <span class="music-track-time">${mins}:${secs}</span>
        <button class="music-track-like${liked ? " active" : ""}" type="button" title="Like this song"><svg class="ic" aria-hidden="true"><use href="#${liked ? "hz-heart-fill" : "hz-heart"}"/></svg></button>
        <button class="music-track-play" type="button" data-preview="${t.preview || ""}" title="Play full song"><svg class="ic" aria-hidden="true"><use href="#hz-play"/></svg></button>
      </div>`;
      })
      .join("");
  box.hidden = false;

  for (const row of box.querySelectorAll(".music-track")) {
    const playBtn = row.querySelector(".music-track-play");
    const likeBtn = row.querySelector(".music-track-like");
    if (likeBtn) {
      likeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleLikedSong(row.dataset.label || "", row.querySelector("img")?.src || "");
        paintResultHearts();
      });
    }
    if (playBtn) {
      playBtn.addEventListener("click", () => {
        const wasPlaying = playBtn.classList.contains("playing");
        stopMusicPreview();
        stopFullSong();
        if (!wasPlaying) {
          playBtn.classList.add("playing");
          playBtn.innerHTML = '<svg class="ic" aria-hidden="true"><use href="#hz-pause"/></svg>';
          playFullSong(
            row.querySelector(".music-track-title").textContent,
            row.querySelector(".music-track-sub").dataset.artist || "",
            row.querySelector("img")?.src || "",
            playBtn.dataset.preview || "",
            playBtn
          );
        }
      });
    }
  }
}

function paintResultHearts() {
  const box = musicResultsBox;
  if (box) {
    for (const row of box.querySelectorAll(".music-track")) {
      const likeBtn = row.querySelector(".music-track-like");
      if (!likeBtn) continue;
      const liked = isSongLiked(row.dataset.label || "");
      likeBtn.classList.toggle("active", liked);
      likeBtn.innerHTML = `<svg class="ic" aria-hidden="true"><use href="#${liked ? "hz-heart-fill" : "hz-heart"}"/></svg>`;
    }
  }
  try { paintLikedCount(); } catch {}
}

let musicAudio = null;
let musicPlayBtn = null;

function resetMusicPlayBtn() {
  if (musicPlayBtn) {
    musicPlayBtn.classList.remove("playing");
    musicPlayBtn.innerHTML = '<svg class="ic" aria-hidden="true"><use href="#hz-play"/></svg>';
    musicPlayBtn = null;
  }
}

function playPreview(url, title, btn) {
  if (musicAudio) {
    musicAudio.pause();
    musicAudio.src = "";
  }
  musicAudio = new Audio(url);
  musicAudio.volume = ytVolume;
  musicAudio.playbackRate = musicSpeed;
  if (title) addToRecent(title, null);
  // let the element's own events drive the widget's play/pause state
  musicAudio.addEventListener("pause", () => {
    if (nowPlaying?.kind?.startsWith("preview")) setMusicKind("previewpaused");
  });
  musicAudio.addEventListener("playing", () => {
    if (nowPlaying?.kind?.startsWith("preview")) setMusicKind("preview");
  });
  musicPlayBtn = btn;
  musicAudio.addEventListener("ended", () => {
    document.getElementById("music-preview-bar").hidden = true;
    resetMusicPlayBtn();
    setNowPlaying(null);
    musicQueueStep(1); // shuffle/repeat move the queue forward
  });
  musicAudio.addEventListener("error", () => {
    document.getElementById("music-preview-bar").hidden = true;
    const hint = document.getElementById("music-player-hint");
    hint.hidden = false;
    hint.textContent = "Preview failed to load.";
  });
  musicAudio.play().catch(() => {
    const hint = document.getElementById("music-player-hint");
    hint.hidden = false;
    hint.textContent = "Browser blocked autoplay \u2014 click play again.";
  });
  document.getElementById("music-preview-title").textContent = title;
  document.getElementById("music-preview-bar").hidden = false;
  setNowPlaying(title || "Preview", null, "preview");
}

function stopMusicPreview() {
  if (musicAudio) {
    musicAudio.pause();
    musicAudio.src = "";
    musicAudio = null;
  }
  document.getElementById("music-preview-bar").hidden = true;
  resetMusicPlayBtn();
  setNowPlaying(null);
}

/* ---- queue: shuffle / repeat / auto-advance over the visible search rows ---- */

let musicSpeed = 1;
let ytVolume = 0.9;
let repeatMode = "off"; // off | one | all
let shuffleOn = false;

function visibleTrackRows() {
  return [...document.querySelectorAll("#music-results .music-track")];
}

function rowKeyOf(row) {
  const t = row?.querySelector(".music-track-title")?.textContent || "";
  const a = row?.querySelector(".music-track-sub")?.dataset.artist || "";
  return `${a} \u2014 ${t}`;
}

function musicQueueStep(dir) {
  const rows = visibleTrackRows();
  if (!rows.length) return;
  const keys = rows.map(rowKeyOf);
  if (repeatMode === "one" && dir === 1) {
    replayCurrent();
    return;
  }
  let idx = keys.indexOf(currentTrackKey());
  if (shuffleOn) {
    let pick;
    do {
      pick = rows[Math.floor(Math.random() * rows.length)];
    } while (rows.length > 1 && keys[idx] === rowKeyOf(pick));
    clickRowPlay(pick);
    return;
  }
  let nextIdx = idx + dir;
  if (nextIdx >= rows.length) {
    if (repeatMode === "all") nextIdx = 0;
    else {
      setNowPlaying(null);
      return;
    }
  }
  if (nextIdx < 0) nextIdx = rows.length - 1;
  clickRowPlay(rows[nextIdx]);
}

function replayCurrent() {
  const row = visibleTrackRows().find((r) => rowKeyOf(r) === currentTrackKey());
  if (row) clickRowPlay(row);
}

function clickRowPlay(row) {
  const btn = row?.querySelector(".music-track-play");
  if (btn) btn.click();
}

function setRepeatMode(mode) {
  repeatMode = mode;
  const btn = document.getElementById("music-repeat");
  if (btn) {
    btn.classList.toggle("on", mode !== "off");
    btn.textContent = mode === "one" ? " Repeat: one" : mode === "all" ? " Repeat: all" : " Repeat: off";
  }
}

function setShuffle(on) {
  shuffleOn = on;
  const btn = document.getElementById("music-shuffle");
  if (btn) btn.classList.toggle("on", on);
}

function applyMusicSpeed(rate) {
  musicSpeed = rate;
  try {
    if (musicAudio) musicAudio.playbackRate = rate;
  } catch {}
  try {
    if (ytPlayer && ytPlayerReady && ytPlayer.setPlaybackRate) ytPlayer.setPlaybackRate(rate);
  } catch {}
}

function startSleepTimer(minutes) {
  document.getElementById("widget-music")?.classList.add("sleep-armed");
  const stop = () => {
    document.getElementById("widget-music")?.classList.remove("sleep-armed");
    stopMusicPreview();
    stopFullSong();
    stopSpotifyPlayer();
    hazeToast("Sleep timer \u2014 music stopped");
  };
  // gentle fade in the last 10 seconds, then stop
  setTimeout(() => {
    let v = ytVolume;
    const fade = setInterval(() => {
      v -= 0.1;
      try {
        if (ytPlayer && ytPlayerReady) ytPlayer.setVolume(Math.max(v, 0) * 100);
        if (musicAudio) musicAudio.volume = Math.max(v, 0);
      } catch {}
      if (v <= 0) {
        clearInterval(fade);
        stop();
      }
    }, 1000);
  }, Math.max(minutes * 60 - 10, 5) * 1000);
}

(function initMusicControlsRow() {
  const shuffleBtn = document.getElementById("music-shuffle");
  const repeatBtn = document.getElementById("music-repeat");
  const sleepBtn = document.getElementById("music-sleep");
  const speedSel = document.getElementById("music-speed");
  const volSlider = document.getElementById("music-volume");
  shuffleBtn?.addEventListener("click", () => setShuffle(!shuffleOn));
  repeatBtn?.addEventListener("click", () => {
    setRepeatMode(repeatMode === "off" ? "all" : repeatMode === "all" ? "one" : "off");
  });
  sleepBtn?.addEventListener("click", () => {
    const raw = prompt("Stop music after how many minutes?", "30");
    const mins = parseFloat(raw || "");
    if (Number.isFinite(mins) && mins > 0) startSleepTimer(mins);
  });
  speedSel?.addEventListener("change", () => applyMusicSpeed(parseFloat(speedSel.value) || 1));
  volSlider?.addEventListener("input", () => setMusicVolume(parseInt(volSlider.value, 10) / 100));
})();

/* ---- volume + mute (both sliders, the widget mute button, M key) ---- */

let musicMuted = false;
let musicVolumeBeforeMute = 0.9;

function setMusicVolume(v, opts) {
  const fromMute = opts?.fromMute;
  ytVolume = Math.min(Math.max(v, 0), 1);
  if (!fromMute) musicMuted = ytVolume === 0;
  try {
    if (ytPlayer && ytPlayerReady) ytPlayer.setVolume(musicMuted ? 0 : ytVolume * 100);
  } catch {}
  try {
    if (musicAudio) musicAudio.volume = musicMuted ? 0 : ytVolume;
  } catch {}
  saveSettings({ volume: Math.round(ytVolume * 100) });
  paintMusicVolume();
}

function paintMusicVolume() {
  const pct = Math.round((musicMuted ? 0 : ytVolume) * 100);
  for (const id of ["music-volume", "widget-music-vol"]) {
    const el = document.getElementById(id);
    if (el) el.value = String(pct);
  }
  const muteBtn = document.getElementById("widget-music-mute");
  if (muteBtn) {
    muteBtn.innerHTML = musicMuted || ytVolume === 0
      ? '<svg class="ic" aria-hidden="true"><use href="#hz-volx"/></svg>'
      : '<svg class="ic" aria-hidden="true"><use href="#hz-vol"/></svg>';
    muteBtn.classList.toggle("muted", musicMuted || ytVolume === 0);
  }
  const card = document.getElementById("widget-music");
  if (card) card.classList.toggle("vol-muted", musicMuted || ytVolume === 0);
}

function toggleMusicMute() {
  if (musicMuted || ytVolume === 0) {
    musicMuted = false;
    setMusicVolume(musicVolumeBeforeMute || 0.9, { fromMute: true });
  } else {
    musicVolumeBeforeMute = ytVolume;
    musicMuted = true;
    setMusicVolume(ytVolume, { fromMute: true });
    hazeToast("Muted \u2014 press M to unmute");
  }
}

(function initWidgetMusicVolume() {
  const slider = document.getElementById("widget-music-vol");
  const muteBtn = document.getElementById("widget-music-mute");
  const saved = loadSettings().volume;
  if (typeof saved === "number" && saved >= 0 && saved <= 100) ytVolume = saved / 100;
  slider?.addEventListener("input", () => setMusicVolume(parseInt(slider.value, 10) / 100));
  muteBtn?.addEventListener("click", toggleMusicMute);
  paintMusicVolume();
})();

/* ---- liked songs (the little heart on the widget + music view) ---- */

const MUSIC_LIKED_KEY = "haze-music-liked";
let likedPanel = null;

function loadLikedSongs() {
  try {
    return JSON.parse(localStorage.getItem(MUSIC_LIKED_KEY) || "[]");
  } catch {
    return [];
  }
}

function isSongLiked(label) {
  return loadLikedSongs().some((s) => s.label === label);
}

function paintLikedCount() {
  const el = document.getElementById("music-liked-count");
  if (el) el.textContent = String(loadLikedSongs().length);
  const empty = document.getElementById("music-liked-empty");
  if (empty) empty.hidden = loadLikedSongs().length > 0;
}

function toggleLikedSong(label, cover) {
  if (!label) return;
  const list = loadLikedSongs();
  const i = list.findIndex((s) => s.label === label);
  if (i >= 0) {
    list.splice(i, 1);
    hazeToast("Removed from liked songs");
  } else {
    list.unshift({ label, cover: cover || "", t: Date.now() });
    hazeToast("Liked \u2014 " + label);
  }
  localStorage.setItem(MUSIC_LIKED_KEY, JSON.stringify(list.slice(0, 100)));
  paintLikeButtons();
  try { paintLikedCount(); } catch {}
}

function paintLikeButtons() {
  const likeBtn = document.getElementById("widget-music-like");
  if (likeBtn && nowPlaying) {
    const liked = isSongLiked(nowPlaying.title);
    likeBtn.innerHTML = liked
      ? '<svg class="ic" aria-hidden="true"><use href="#hz-heart-fill"/></svg>'
      : '<svg class="ic" aria-hidden="true"><use href="#hz-heart"/></svg>';
    likeBtn.classList.toggle("active", liked);
  }
}

function openLikedSongsPanel() {
  if (likedPanel) likedPanel.remove();
  likedPanel = document.createElement("div");
  likedPanel.className = "haze-modal-overlay";
  const box = document.createElement("div");
  box.className = "haze-modal";
  const h = document.createElement("h3");
  h.textContent = "Liked songs";
  box.appendChild(h);
  const list = loadLikedSongs();
  if (!list.length) {
    const p = document.createElement("p");
    p.className = "muted";
    p.textContent = "Nothing liked yet \u2014 tap the heart on the music widget.";
    box.appendChild(p);
  } else {
    const ul = document.createElement("ul");
    for (const [i, song] of list.entries()) {
      const li = document.createElement("li");
      const play = document.createElement("button");
      play.className = "ghost-btn";
      play.textContent = song.label.length > 40 ? song.label.slice(0, 39) + "\u2026" : song.label;
      play.addEventListener("click", () => {
        likedPanel.remove();
        likedPanel = null;
        playFromLabel(song.label, song.cover);
      });
      const del = document.createElement("button");
      del.textContent = "\u2715";
      del.title = "Unlike";
      del.addEventListener("click", () => {
        const cur = loadLikedSongs();
        cur.splice(i, 1);
        localStorage.setItem(MUSIC_LIKED_KEY, JSON.stringify(cur));
        openLikedSongsPanel(); // re-render in place
        paintLikeButtons();
      });
      li.append(play, del);
      ul.appendChild(li);
    }
    box.appendChild(ul);
  }
  const close = document.createElement("button");
  close.className = "ghost-btn modal-close";
  close.textContent = "Close";
  close.addEventListener("click", () => {
    likedPanel.remove();
    likedPanel = null;
  });
  box.appendChild(close);
  likedPanel.appendChild(box);
  document.body.appendChild(likedPanel);
  likedPanel.addEventListener("click", (e) => {
    if (e.target === likedPanel) {
      likedPanel.remove();
      likedPanel = null;
    }
  });
}

(function initMusicLikeButton() {
  const likeBtn = document.getElementById("widget-music-like");
  likeBtn?.addEventListener("click", () => toggleLikedSong(nowPlaying?.title, nowPlaying?.cover));
  try { paintLikedCount(); } catch {}
  // keyboard: L likes the current song (guarded against typing elsewhere)
  window.addEventListener("keydown", (event) => {
    const tag = (event.target.tagName || "").toLowerCase();
    const typing = tag === "input" || tag === "textarea" || event.target.isContentEditable;
    if (typing || event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === "l" || event.key === "L") {
      if (nowPlaying) toggleLikedSong(nowPlaying.title, nowPlaying.cover);
    } else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      if (ytPlayer && ytPlayerReady && nowPlaying?.kind?.startsWith("song")) {
        try {
          ytPlayer.seekTo(Math.max(ytPlayer.getCurrentTime() + (event.key === "ArrowRight" ? 10 : -10), 0), true);
        } catch {}
      }
    }
  });
})();

(function initMusicPreviewBar() {
  document
    .getElementById("music-preview-stop")
    .addEventListener("click", stopMusicPreview);
})();

initMusicWidgetTransport();
renderRecent();

/* ---------------- full songs via YouTube's official embed ----------------
   The 30s previews are Apple/Deezer clips - short by design. Whole songs
   play through YouTube's keyless, login-free embed player instead: the
   30s preview starts instantly for feedback, then hands off to the full
   track as soon as the embed is ready. Songs whose videos refuse embedding
   just keep the preview. */

let ytPlayer = null;
let ytPlayerReady = false;
let ytPending = null; // { videoId } waiting for the player to finish mounting
let ytFailTimer = null;
let ytApiPromise = null;
let ytCurrent = null; // { title, cover, fallbackUrl, btn }

function ytLoadApi() {
  if (!ytApiPromise) {
    ytApiPromise = new Promise((resolve, reject) => {
      if (window.YT && window.YT.Player) {
        resolve();
        return;
      }
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        if (typeof prev === "function") prev();
        resolve();
      };
      const s = document.createElement("script");
      s.src = "https://www.youtube.com/iframe_api";
      s.onerror = () => reject(new Error("api-load-failed"));
      document.head.appendChild(s);
      setTimeout(() => reject(new Error("api-timeout")), 10000);
    });
  }
  return ytApiPromise;
}

function teardownYtPlayer() {
  clearTimeout(ytFailTimer);
  ytFailTimer = null;
  try {
    ytPlayer?.destroy();
  } catch {}
  ytPlayer = null;
  ytPlayerReady = false;
  ytPending = null;
}

function stopFullSong() {
  ytCurrent = null;
  teardownYtPlayer();
}

function hideFullSongPlayer() {
  const frame = document.getElementById("music-player-frame");
  frame.innerHTML = "";
  frame.hidden = true;
  document.getElementById("music-player-hint").hidden = false;
}

// embed refused / never started - keep the 30s preview if it is already
// rolling, otherwise start it
function ytKeepOrRestartPreview(message) {
  const hint = document.getElementById("music-player-hint");
  hint.hidden = false;
  hint.textContent = message;
  const cur = ytCurrent;
  if (cur?.fallbackUrl && musicAudio && !musicAudio.paused) return; // preview already playing
  if (cur?.fallbackUrl) {
    playPreview(cur.fallbackUrl, cur.title, cur.btn);
  } else {
    setNowPlaying(null);
    hint.textContent = "Couldn't play this song.";
  }
}

function ytFallbackToPreview() {
  const fb = ytCurrent?.fallbackUrl;
  teardownYtPlayer();
  hideFullSongPlayer();
  if (fb) {
    ytKeepOrRestartPreview("Full song unavailable for this one \u2014 playing the 30s preview.");
  } else {
    setNowPlaying(null);
    document.getElementById("music-player-hint").textContent =
      "This song can't be played full-length and has no preview.";
  }
}

function armYtFailureTimer() {
  clearTimeout(ytFailTimer);
  // embed refusals surface within seconds; 8s also covers slow starts
  ytFailTimer = setTimeout(() => {
    const state = ytPlayer?.getPlayerState?.();
    if (state !== 1 && state !== 3) ytFallbackToPreview();
  }, 8000);
}

function ensureYtPlayer() {
  const frame = document.getElementById("music-player-frame");
  frame.innerHTML = "";
  const mount = document.createElement("div");
  mount.id = "yt-mount";
  frame.appendChild(mount);
  frame.hidden = false;
  document.getElementById("music-player-hint").hidden = true;
  ytPlayerReady = false;
  ytPlayer = new window.YT.Player("yt-mount", {
    width: "100%",
    height: "352",
    playerVars: {
      autoplay: 1,
      playsinline: 1,
      origin: location.origin,
      enablejsapi: 1,
    },
    events: {
      onReady: (e) => {
        ytPlayerReady = true;
        try {
          e.target.getIframe().allow = "autoplay; encrypted-media";
          e.target.getIframe().title = "Full song player";
        } catch {}
        const pending = ytPending;
        ytPending = null;
        if (pending?.videoId) {
          e.target.loadVideoById(pending.videoId);
          e.target.playVideo();
          armYtFailureTimer();
        }
      },
      onStateChange: (e) => {
        if (e.data === YT.PlayerState.PLAYING) {
          clearTimeout(ytFailTimer);
          // hand off from the 30s preview that started on click
          if (musicAudio) stopMusicPreview();
          setNowPlaying(ytCurrent?.title || "YouTube", ytCurrent?.cover, "song");
          if (ytCurrent?.title) addToRecent(ytCurrent.title, ytCurrent.cover);
          try {
            ytPlayer.setVolume(musicMuted ? 0 : ytVolume * 100);
            ytPlayer.setPlaybackRate(musicSpeed);
          } catch {}
          paintMusicVolume();
          paintLikeButtons();
        }
        if (e.data === YT.PlayerState.PAUSED) {
          setMusicKind("songpaused");
        }
        if (e.data === YT.PlayerState.ENDED) {
          const wasRepeatOne = repeatMode === "one";
          setNowPlaying(null);
          setTimeout(() => {
            stopFullSong();
            hideFullSongPlayer();
            if (wasRepeatOne) replayCurrent();
            else musicQueueStep(1);
          }, 0);
        }
      },
      onError: () => ytFallbackToPreview(),
    },
  });
}

async function playFullSong(title, artist, cover, fallbackUrl, btn) {
  teardownYtPlayer();
  stopSpotifyPlayer(); // the playlist embed never plays alongside a song
  const label = artist ? `${artist} \u2014 ${title}` : String(title);
  ytCurrent = { title: label, cover, fallbackUrl, btn: btn || null };
  setNowPlaying(label, cover, "song");
  const hint = document.getElementById("music-player-hint");
  hint.hidden = false;
  hint.textContent = `Loading the full song for \u201c${title}\u201d\u2026`;
  let videoId = null;
  try {
    const r = await fetch(typeof HazeApi === "function" ? HazeApi(`/music/yt?q=${encodeURIComponent(`${artist} ${title}`.trim())}`) : `/music/yt?q=${encodeURIComponent(`${artist} ${title}`.trim())}`);
    if (r.ok) videoId = (await r.json()).videoId || null;
  } catch {}
  if (ytCurrent?.title !== label) return; // another song or stop landed meanwhile
  if (!videoId) {
    ytKeepOrRestartPreview("No full song found \u2014 playing the 30s preview.");
    return;
  }
  try {
    await ytLoadApi();
  } catch {
    ytApiPromise = null; // allow a retry on the next click
    ytKeepOrRestartPreview("Couldn't reach YouTube \u2014 staying on the 30s preview.");
    return;
  }
  if (ytCurrent?.title !== label) return;
  if (ytPlayer && ytPlayerReady) {
    ytPlayer.loadVideoById(videoId);
    ytPlayer.playVideo();
    armYtFailureTimer();
  } else {
    ytPending = { videoId };
    ensureYtPlayer();
  }
}

/* ================================================================
   chat - one global room hosted by the haze server
   ================================================================ */

(function initChat() {
  const $ = (id) => document.getElementById(id);
  const authCard = $("chat-auth");
  const authForm = $("chat-auth-form");
  const nameInput = $("chat-name");
  const passInput = $("chat-password");
  const authError = $("chat-auth-error");
  const authSubmit = $("chat-auth-submit");
  const guestBtn = $("chat-guest-btn");
  const room = $("chat-room");
  const youName = $("chat-you-name");
  const logoutBtn = $("chat-logout");
  const log = $("chat-log");
  const form = $("chat-form");
  const input = $("chat-input");

  const TOKEN_KEY = "haze-chat-token";
  const NAME_KEY = "haze-chat-name";

  let token = localStorage.getItem(TOKEN_KEY) || "";
  let pollTimer = null;
  let lastStamp = 0;
  let lastOnlineCount = null;
  let myName = "";
  let unread = 0;
  let audioCtx = null;
  const knownIds = new Set();
  const REACT_EMOJIS = ["\u2764\uFE0F", "\ud83d\ude02", "\ud83d\udc4d", "\ud83d\udd25", "\ud83d\ude32"];

  // mention ping: the same short note you hear on real chat apps
  function chatPing() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.value = 840;
      gain.gain.setValueAtTime(0.06, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.2);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.22);
    } catch {}
  }

  // rich text, safely: plain text nodes + mention/link elements - never innerHTML
  function buildChatText(textEl, raw) {
    textEl.textContent = "";
    const combined = /@([A-Za-z0-9_.\\-]{3,16})|(https?:\/\/[^\s"'<>]{4,})/g;
    let cursor = 0, mk;
    while ((mk = combined.exec(raw))) {
      if (mk.index > cursor) textEl.appendChild(document.createTextNode(raw.slice(cursor, mk.index)));
      if (mk[1] !== undefined) {
        const me = myName && mk[1].toLowerCase() === myName.toLowerCase();
        const at = document.createElement(me ? "mark" : "span");
        at.className = "chat-mention" + (me ? " chat-mention-me" : "");
        at.textContent = "@" + mk[1];
        textEl.appendChild(at);
        if (me) textEl.classList.add("chat-mentions-me");
      } else {
        try {
          const a = document.createElement("a");
          a.className = "chat-link";
          a.href = mk[2];
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          a.textContent = mk[2];
          textEl.appendChild(a);
        } catch {
          textEl.appendChild(document.createTextNode(mk[2]));
        }
      }
      cursor = combined.lastIndex;
    }
    if (cursor < raw.length) textEl.appendChild(document.createTextNode(raw.slice(cursor)));
  }

  function applyReacts(row, r, mine) {
    let wrap = row.querySelector(".chat-react");
    const key = JSON.stringify([r || {}, (mine || []).slice().sort()]);
    if (row._reactKey === key) return;
    row._reactKey = key;
    if (!Object.keys(r || {}).length) {
      if (wrap) wrap.remove();
      return;
    }
    if (!wrap) {
      wrap = document.createElement("span");
      wrap.className = "chat-react";
      row.appendChild(wrap);
    }
    wrap.innerHTML = "";
    for (const emoji of Object.keys(r)) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.dataset.react = emoji;
      chip.className = "chat-react-chip" + ((mine || []).includes(emoji) ? " on" : "");
      chip.textContent = emoji + " " + r[emoji];
      wrap.appendChild(chip);
    }
  }

  function escChat(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function showAuth() {
    authCard.hidden = false;
    room.hidden = true;
    stopPolling();
  }

  function showRoom(name) {
    authCard.hidden = true;
    room.hidden = false;
    youName.textContent = name;
    myName = name;
  }

  function renderMessages(messages) {
    for (const m of messages) {
      if (knownIds.has(m.id)) {
        // reaction-only update on a message we already have on screen
        applyReacts(log.querySelector(`[data-mid="${CSS.escape(m.id)}"]`), m.r, m.mine);
        continue;
      }
      knownIds.add(m.id);
      const row = document.createElement("div");
      row.className = "chat-msg";
      row.dataset.mid = m.id;
      const time = new Date(m.t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      row.innerHTML = `<span class="chat-msg-head"><strong class="chat-msg-user">${escChat(m.u)}</strong>${m.g ? '<span class="chat-msg-guest">guest</span>' : ""}<time>${time}</time></span>`;
      const text = document.createElement("span");
      text.className = "chat-msg-text";
      buildChatText(text, m.text); // text nodes + safe mention/link elements only
      row.appendChild(text);
      // hover reaction bar + current chips
      const acts = document.createElement("span");
      acts.className = "chat-msg-acts";
      for (const emoji of REACT_EMOJIS) {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = emoji;
        b.title = "React " + emoji;
        b.dataset.react = emoji;
        acts.appendChild(b);
      }
      row.appendChild(acts);
      applyReacts(row, m.r, m.mine);
      log.appendChild(row);
      // background notification: count every new message, beep on @mentions of me
      if (m.u !== myName) {
        if (document.hidden) {
          unread++;
          document.title = `haze (${unread})`;
          if (myName && m.text.toLowerCase().includes("@" + myName.toLowerCase())) chatPing();
        }
        if (myName && m.text.toLowerCase().includes("@" + myName.toLowerCase())) {
          const chip = document.createElement("span");
          chip.className = "chat-msg-ping";
          chip.title = "You were mentioned";
          row.querySelector(".chat-msg-head").appendChild(chip);
        }
      }
    }
    while (log.children.length > 300) log.removeChild(log.firstChild);
    if (messages.length) {
      const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 160;
      if (nearBottom || lastStamp === 0) log.scrollTop = log.scrollHeight;
    }
  }

  async function pollOnce() {
    try {
      const res = await fetch((typeof HazeApi === "function" ? HazeApi(`/chat/messages?since=${lastStamp}`) : `/chat/messages?since=${lastStamp}`), {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        logout();
        return;
      }
      if (!res.ok) return;
      const data = await res.json();
      const onlineChip = document.getElementById("chat-online");
      if (onlineChip) {
        const n = (data.online || []).length;
        if (n !== lastOnlineCount) {
          onlineChip.textContent = n === 1 ? "1 online" : `${n} online`;
          onlineChip.classList.toggle("active", n > 1);
          lastOnlineCount = n;
        }
      }
      if (data.messages?.length) {
        renderMessages(data.messages);
        lastStamp = Math.max(lastStamp, ...data.messages.map((m) => m.t));
      }
      if (data.reacted?.length) {
        // reaction changes on older messages (past the since-tail)
        for (const rr of data.reacted) {
          applyReacts(log.querySelector(`[data-mid="${CSS.escape(rr.id)}"]`), rr.r, rr.mine);
        }
      }
      window._hazeChatOnline = data.online || [];
      window._hazeSetTypers?.(data.typers || []);
    } catch {}
  }

  function startPolling() {
    stopPolling();
    pollOnce();
    pollTimer = setInterval(() => {
      if (!document.hidden) pollOnce();
    }, 2000);
  }

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function logout() {
    token = "";
    localStorage.removeItem(TOKEN_KEY);
    stopPolling();
    log.innerHTML = "";
    knownIds.clear();
    lastStamp = 0;
    lastOnlineCount = null;
    showAuth();
  }

  authForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    authError.textContent = "";
    authSubmit.disabled = true;
    try {
      const res = await fetch((typeof HazeApi === "function" ? HazeApi("/chat/auth") : "/chat/auth"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: nameInput.value.trim(), password: passInput.value }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't join \u2014 try again.");
      adoptSession(data);
    } catch (err) {
      authError.textContent = String(err.message || err);
    } finally {
      authSubmit.disabled = false;
    }
  });

  // guest join: no password needed. a name typed above is claimed if free,
  // otherwise the server hands out Guest-####. guests are ephemeral - their
  // name frees up when the session expires, and an account registering the
  // same name always outranks the guest.
  guestBtn.addEventListener("click", async () => {
    authError.textContent = "";
    guestBtn.disabled = true;
    try {
      const res = await fetch((typeof HazeApi === "function" ? HazeApi("/chat/guest") : "/chat/guest"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: nameInput.value.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't join \u2014 try again.");
      adoptSession(data);
    } catch (err) {
      authError.textContent = String(err.message || err);
    } finally {
      guestBtn.disabled = false;
    }
  });

  function adoptSession(data) {
    token = data.token;
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(NAME_KEY, data.user.name);
    passInput.value = "";
    showRoom(data.user.name);
    startPolling();
    input.focus();
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    let text = input.value.trim();
    if (!text || !token) return;
    input.value = "";
    if (text === "/shrug") text = "\u00af\\_(\u30c4)_/\u00af"; // shell folk know
    try {
      const res = await fetch((typeof HazeApi === "function" ? HazeApi("/chat/messages") : "/chat/messages"), {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ text }),
      });
      if (res.status === 401) {
        logout();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (data.message) {
        renderMessages([data.message]);
        lastStamp = Math.max(lastStamp, data.message.t);
      }
    } catch {
      input.value = text; // network hiccup - give the text back
    }
  });

  logoutBtn.addEventListener("click", logout);

  // reset hook the slash-command block uses when it clears the local log
  window._hazeChatClearIds = () => { knownIds.clear(); lastStamp = 0; };

  // reactions: toggled from the hover bar or from any chip
  log.addEventListener("click", async (event) => {
    const btn = event.target.closest("[data-react]");
    if (!btn || !token) return;
    const row = btn.closest(".chat-msg");
    const id = row && row.dataset.mid;
    if (!id) return;
    try {
      const res = await fetch((typeof HazeApi === "function" ? HazeApi("/chat/react") : "/chat/react"), {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ id, emoji: btn.dataset.react }),
      });
      if (res.status === 401) { logout(); return; }
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      if (data && data.r !== undefined) applyReacts(row, data.r, data.mine);
    } catch {}
  });

  // unread badge lives in the tab title until the tab is seen again
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && unread) {
      unread = 0;
      document.title = "haze";
    }
  });

  // resume an existing session silently
  if (token) {
    const savedName = localStorage.getItem(NAME_KEY) || "";
    if (savedName) {
      showRoom(savedName);
      startPolling(); // a bad token logs itself out on the first poll
    } else {
      token = "";
      localStorage.removeItem(TOKEN_KEY);
    }
  }
})();

/* ================================================================
   proxied frame
   ================================================================ */

// which proxy backend navigations go through - "scramjet" (Frame objects)
// or "ultraviolet" (plain iframe + /uv/service/ prefix)
const proxyEngine = PROXY_ENGINES[loadSettings().proxyEngine]
  ? loadSettings().proxyEngine
  : "scramjet";
let proxyReady = false;

function ensureFrame() {
  if (activeFrame) return;
  const frameEl = document.createElement("iframe");
  frameEl.id = "sj-frame";
  frameEl.style.cssText =
    "position:absolute;inset:0;width:100%;height:100%;border:none;background:var(--bg);";
  const host = document.getElementById("hzb-frame-host");
  (host || document.body).appendChild(frameEl);
  activeFrame =
    proxyEngine === "ultraviolet" ? frameEl : controller.createFrame(frameEl);
  frameExit.hidden = true;
}

/* ---- external proxies: gust, rammerhead, holy unblocker, corrosion ---- */

function openExternalProxy(id, url) {
  const mode = PROXY_ENGINES[id];
  const server = proxyServerFor(id);
  if (!server) {
    error.textContent =
      mode.label + " needs its own server — add one in Settings → Proxy engine.";
    toggleView(hasView("settings") ? "settings" : "home");
    return Promise.resolve();
  }
  // these proxies do not document a deep-link parameter, so the address is
  // copied to the clipboard and pasted inside the app instead of guessing
  const dest = server + (mode.entry || "/");
  let opened = null;
  try {
    opened = window.open(dest, "_blank");
  } catch {}
  if (opened) {
    try {
      opened.opener = null;
    } catch {}
  } else {
    hazeToast(
      mode.label +
        " was blocked by the popup blocker — allow popups for haze, or pick Scramjet in Settings → Proxy engine",
      7000
    );
    return Promise.resolve();
  }
  if (url) {
    try {
      navigator.clipboard?.writeText(url).catch(() => {});
    } catch {}
  }
  hazeToast(
    mode.label + " opened in a new tab" + (url ? " — address copied, paste it there" : "")
  );
  return Promise.resolve();
}

function waitForProxy(timeoutMs = 25000) {
  if (proxyReady) return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      document.removeEventListener("haze:proxy-ready", onReady);
      document.removeEventListener("haze:proxy-error", onError);
      resolve(ok);
    };
    const onReady = () => done(true);
    const onError = () => done(false);
    const timer = setTimeout(() => done(proxyReady), timeoutMs);
    document.addEventListener("haze:proxy-ready", onReady);
    document.addEventListener("haze:proxy-error", onError);
  });
}

async function launchRaw(url) {
  const engineId = loadSettings().proxyEngine || "scramjet";
  const mode = PROXY_ENGINES[engineId];
  if (mode && mode.kind === "external") {
    error.textContent = "";
    errorCode.textContent = "";
    return openExternalProxy(engineId, url);
  }
  if (!proxyReady) {
    error.textContent = "Starting proxy…";
    await waitForProxy();
  }
  if (!proxyReady) {
    error.textContent = "The proxy is still starting — try again in a moment.";
    return Promise.resolve();
  }
  error.textContent = "";
  errorCode.textContent = "";
  ensureFrame();
  if (proxyEngine === "ultraviolet") {
    activeFrame.src =
      window.__uv$config.prefix + window.__uv$config.encodeUrl(url);
  } else {
    try {
      activeFrame.go(url);
    } catch (e) {
      return Promise.reject(e);
    }
  }
  watchProxiedPage(url);
  return Promise.resolve();
}

function launch(url) {
  if (window.hazeBrowser?.openUrl) return window.hazeBrowser.openUrl(url);
  return launchRaw(url);
}

/* ---- wisp watchdog: a dead wisp shows up as the controller's internal
   error page inside the frame. when that happens, rotate to the next wisp
   server and reopen the same address instead of leaving the error on screen. */

// Public Wisp exits. The same-origin /wisp/ worker in this deploy accepts a
// socket but stalls TLS streams, so it must not be preferred over a working
// exit. Users can still paste a private Wisp in Settings.
const WISP_CANDIDATES = ["wss://wisp.mercurywork.shop/"];
const DEFAULT_WISP = WISP_CANDIDATES[0];

function markWispBad(url) {
  try {
    localStorage.setItem("haze-wisp-bad", url);
  } catch {}
}

function nextWisp(current) {
  let bad = "";
  try {
    bad = localStorage.getItem("haze-wisp-bad") || "";
  } catch {}
  const list = [...new Set([current, ...WISP_CANDIDATES].filter(Boolean))];
  const clean = list.filter((u) => u !== bad);
  const pool = clean.length ? clean : list;
  return pool.find((u) => u !== current) || "";
}

let wispWatch = null;
function watchProxiedPage(url) {
  clearInterval(wispWatch);
  const started = Date.now();
  wispWatch = setInterval(() => {
    const el = document.getElementById("sj-frame");
    if (!el) {
      clearInterval(wispWatch);
      return;
    }
    let txt = "";
    try {
      txt = (el.contentDocument?.body?.innerText || "").slice(0, 600);
    } catch {
      clearInterval(wispWatch); // cross-origin: nothing we can inspect
      return;
    }
    if (/Wisp WebSocket failed|websocket did not open|Internal Service Worker Error/i.test(txt)) {
      clearInterval(wispWatch);
      if (loadSettings().autoReconnect === false) {
        error.textContent = "The Wisp connection failed. Auto-retry is off in Settings → Proxy.";
        return;
      }
      const current = typeof HazeWisp === "function" ? HazeWisp() : "";
      const next = nextWisp(current);
      if (!next) {
        error.textContent = "The wisp server refused the connection. Paste a working wisp in Settings → Proxy engine.";
        return;
      }
      let tries = 0;
      try {
        tries = Number(sessionStorage.getItem("haze-wisp-tries") || 0);
      } catch {}
      if (tries >= 2) {
        error.textContent = "No wisp server would connect. Paste a working one in Settings → Proxy engine.";
        return;
      }
      try {
        sessionStorage.setItem("haze-wisp-tries", String(tries + 1));
        sessionStorage.setItem("haze-resume", url || "");
        localStorage.setItem("haze-wisp-url", next);
      } catch {}
      markWispBad(current);
      error.textContent = "Wisp didn't connect — retrying with " + next.replace(/^wss?:\/\//, "") + "…";
      setTimeout(() => location.reload(), 900);
      return;
    }
    if (txt.trim().length > 0 || Date.now() - started > 15000) {
      clearInterval(wispWatch);
      try {
        sessionStorage.removeItem("haze-wisp-tries");
      } catch {}
    }
  }, 1200);
}

frameExit?.addEventListener("click", () => {
  if (activeFrame) {
    try {
      activeFrame.destroy?.();
    } catch {}
    const el = document.getElementById("sj-frame");
    if (el) el.remove();
    activeFrame = null;
  }
  frameExit.hidden = true;
});

/* exposed for the apps hub iframe (same origin): tiles ask the parent to
   either flip to a built-in view or launch a GitHub app through the proxy */
window.hazeLaunch = (url) => launch(url);
window.hazeGo = (view) => toggleView(hasView(view) ? view : "home");
function hasView(v) {
  return [...document.querySelectorAll(".view")].some((s) => s.dataset.viewSection === v);
}

/* ================================================================
   service worker + controller init (scramjet v2)
   ================================================================ */

// if this page loaded under an older service worker and a new one just took
// over, reload once so the page boots with scripts served by the new worker -
// except right after an intentional engine switch, where the new worker is
// expected (reloading again would loop)
const hadControllerAtLoad = !!navigator.serviceWorker.controller;
navigator.serviceWorker.addEventListener("controllerchange", () => {
  const switched = Number(sessionStorage.getItem("haze-engine-switch") || 0);
  if (switched && Date.now() - switched < 15000) {
    sessionStorage.removeItem("haze-engine-switch");
    return;
  }
  if (hadControllerAtLoad) location.reload();
});

// wait until the service worker actually controls this page (or time out)
async function waitForControl(timeoutMs = 10000) {
  if (navigator.serviceWorker.controller) return;
  const ready = navigator.serviceWorker.ready.then(() => {});
  const changed = new Promise((resolve) => {
    const onChange = () => {
      navigator.serviceWorker.removeEventListener("controllerchange", onChange);
      resolve();
    };
    navigator.serviceWorker.addEventListener("controllerchange", onChange, {
      once: true,
    });
  });
  await Promise.race([ready, changed, sleep(timeoutMs)]);
}

// wisp server the x8rr/scramjet-templates html template ships with
const TEMPLATE_WISP = DEFAULT_WISP;

function wispAlive(url, ms = 6000) {
  return new Promise((resolve) => {
    let ws;
    try {
      ws = new WebSocket(url);
    } catch {
      resolve(false);
      return;
    }
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      try {
        ws.close();
      } catch {}
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), ms);
    ws.addEventListener("open", () => {
      clearTimeout(timer);
      done(true);
    }, { once: true });
    ws.addEventListener("error", () => {
      clearTimeout(timer);
      done(false);
    }, { once: true });
    ws.addEventListener("close", () => done(false), { once: true });
  });
}

/* The proxy bundles are large (epoxy alone is ~1.7 MB), so they are fetched
   only when the proxy starts instead of blocking the first paint. */
const ENGINE_SCRIPTS = {
  scramjet: [
    "/scramjet/scramjet.js?v=2.1.0",
    "/controller/controller.api.js?v=2.1.0",
    "/epoxy/index.js",
  ],
  ultraviolet: [
    "/uv/uv.bundle.js",
    "/uv/uv.config.js",
    "/baremux/index.js",
  ],
};
let engineScriptsPromise = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector('script[data-haze-engine="' + src + '"]')) {
      resolve();
      return;
    }
    const s = document.createElement("script");
    s.src = src;
    s.dataset.hazeEngine = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("Could not load " + src));
    document.head.appendChild(s);
  });
}

function ensureEngineScripts(engine) {
  if (engineScriptsPromise) return engineScriptsPromise;
  const list = ENGINE_SCRIPTS[engine] || ENGINE_SCRIPTS.scramjet;
  engineScriptsPromise = list
    .reduce((chain, src) => chain.then(() => loadScript(src)), Promise.resolve())
    .then(() => {
      const controllerApi = self.$scramjetController || {};
      const scramjetApi = self.$scramjet || {};
      Controller = controllerApi.Controller || null;
      defaultConfig = scramjetApi.defaultConfig || null;
      SJTransport = (self.EpoxyTransport && self.EpoxyTransport.default) || null;
    })
    .catch((err) => {
      engineScriptsPromise = null;
      try {
        window.__hazeShowLocalScreen?.();
      } catch {}
      throw err;
    });
  return engineScriptsPromise;
}

async function init() {
  error.textContent = "starting proxy engine...";
  errorCode.textContent = "";
  let chosenWisp = "";

  const engine = PROXY_ENGINES[loadSettings().proxyEngine]
    ? loadSettings().proxyEngine
    : "scramjet";

  // fail with a readable message instead of a TypeError deep in the init
  if (PROXY_ENGINES[engine].kind !== "external") {
    await ensureEngineScripts(engine);
    if (engine === "ultraviolet" && !self.BareMux) {
      throw new Error("ultraviolet transport (bare-mux) did not load — /baremux/index.js is blocked or missing");
    }
    if (engine !== "ultraviolet" && (!Controller || !SJTransport)) {
      throw new Error("proxy engine files did not load — /scramjet, /controller or /epoxy is blocked or missing");
    }
  }

  // gust / rammerhead / holy unblocker / corrosion are their own apps: there is
  // no service worker of ours to register, searches just open them
  if (PROXY_ENGINES[engine].kind === "external") {
    proxyReady = true;
    error.textContent = "";
    window.$haze = { controller: null, ready: true, initError: null, engine };
    document.dispatchEvent(new CustomEvent("haze:proxy-ready", { detail: { engine } }));
    return;
  }

  const registration = await navigator.serviceWorker.register(
    engine === "ultraviolet" ? "/uv/sw.js" : "./sw.js",
    engine === "ultraviolet" ? { scope: window.__uv$config.prefix } : undefined
  );
  if (engine === "ultraviolet") {
    // uv's worker only claims /uv/service/ so it never controls this page -
    // wait for the registration itself to activate (instant on repeat visits)
    if (!registration.active) {
      const w = registration.installing || registration.waiting;
      if (w) {
        await new Promise((resolve) => {
          w.addEventListener("statechange", () => {
            if (w.state === "activated") resolve();
          });
          setTimeout(resolve, 15000);
        });
      }
    }

    // bare-mux hosts the transport inside a shared worker; the epoxy wisp
    // transport (module) is imported into it. uv.config carries the transport
    // path + wisp url. getTransport() returns the transport *name* (empty on a
    // fresh worker), so compare against the configured path.
    const connection = new BareMux.BareMuxConnection("/baremux/worker.js");
    let current = "";
    try {
      current = await connection.getTransport();
    } catch {}
    if (current !== window.__uv$config.transport) {
      await connection.setTransport(window.__uv$config.transport, [
        { wisp: window.__uv$config.wsTransportUrl },
      ]);
    }
  } else {
    await waitForControl();
    const sw = navigator.serviceWorker.controller ?? registration.active;
    if (!sw) throw new Error("No service worker available for the proxy");

    const wispUrl =
      typeof HazeWisp === "function"
        ? HazeWisp()
        : (location.protocol === "https:" ? "wss" : "ws") + "://" + location.host + "/wisp/";

    // template wiring: transport first, then the controller with the runtime's
    // own defaultConfig - and controller.wait() gates on wasm + RPC readiness.
    // epoxy's init() awaits its own embedded wasm before constructing the
    // client, so there is no cold-start race to work around.
    //
    // a wisp the user saved by hand wins; otherwise try the one that ships
    // with x8rr/scramjet-templates first and this site's own /wisp/ after it
    let configuredWisp = "";
    try {
      configuredWisp = localStorage.getItem("haze-wisp-url") || "";
      // Migrate away from the known-broken static-host /wisp/ endpoint. A
      // self-hosted same-origin Wisp on a real Node host is still allowed.
      if (location.hostname.endsWith("freebuff.page") && configuredWisp.indexOf(location.host + "/wisp/") !== -1) {
        localStorage.removeItem("haze-wisp-url");
        configuredWisp = "";
      }
      if ((localStorage.getItem("haze-wisp-bad") || "").includes("mercurywork.shop")) {
        localStorage.removeItem("haze-wisp-bad");
      }
    } catch {}
    if (!configuredWisp && window.__HAZE_WISP_URL) configuredWisp = window.__HAZE_WISP_URL;

    const wispOrder = [...new Set([configuredWisp, ...WISP_CANDIDATES].filter(Boolean))];
    chosenWisp = wispOrder[0] || wispUrl;
    for (const candidate of wispOrder) {
      if (await wispAlive(candidate)) {
        chosenWisp = candidate;
        break;
      }
    }
    if (chosenWisp !== wispOrder[0]) {
      console.warn("haze: wisp fallback →", chosenWisp);
    }

    const transport = new SJTransport({ wisp: chosenWisp });
    await transport.init();

    controller = new Controller({
      serviceworker: sw,
      transport,
      scramjetConfig: defaultConfig,
      /* the version suffix makes the injected runtime and wasm fetch past a
         copy the browser cached before the 2.1.0 upgrade */
      config: {
        scramjetPath: "/scramjet/scramjet.js?v=2.1.0",
        wasmPath: "/scramjet/scramjet.wasm?v=2.1.0",
        injectPath: "/controller/controller.inject.js?v=2.1.0",
      },
    });

    // gates on RPC setup + scramjet wasm preload
    const waitMs = Math.max(8, Math.min(60, Number(loadSettings().proxyTimeout) || 20)) * 1000;
    await Promise.race([controller.wait(), sleep(waitMs)]);
  }

  proxyReady = true;
  window.$haze = { controller, ready: true, initError: null, engine };
  paintVpn("on", chosenWisp);
  postAdblock();
  error.textContent = "";
  document.dispatchEvent(new CustomEvent("haze:proxy-ready", { detail: { engine } }));
}

function startProxy() {
  init().catch((err) => {
    console.error("haze: controller init failed", err);
    window.$haze = { controller: null, ready: false, initError: String(err) };
    paintVpn("bad");
    document.dispatchEvent(new CustomEvent("haze:proxy-error", { detail: { error: String(err) } }));
    const blocked = /service ?worker|SecurityError|sandbox/i.test(String(err));
    error.textContent = blocked
      ? "The proxy needs a normal browser tab — this embedded preview blocks service workers. Open haze in Chrome, Edge or Safari."
      : "Failed to initialize the proxy.";
    errorCode.textContent = String(err);
  });
}

/* Start the proxy after the UI has painted, not before it. */
function scheduleProxyStart() {
  if (typeof requestIdleCallback === "function") requestIdleCallback(startProxy, { timeout: 900 });
  else setTimeout(startProxy, 80);
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", scheduleProxyStart, { once: true });
else scheduleProxyStart();

/* reopen the page that was loading when the wisp watchdog rotated servers */
(function resumeAfterWispSwap() {
  let url = "";
  try {
    url = sessionStorage.getItem("haze-resume") || "";
    sessionStorage.removeItem("haze-resume");
  } catch {}
  if (!url) return;
  // only resume after an actual reload (the watchdog reloads this tab); a new
  // tab can inherit sessionStorage and must not open a page by itself.
  let navType = "";
  try {
    navType = performance.getEntriesByType("navigation")[0]?.type || "";
  } catch {}
  if (!navType && performance.navigation) {
    navType = performance.navigation.type === 1 ? "reload" : "navigate";
  }
  if (navType !== "reload") return;
  let ticks = 0;
  const timer = setInterval(() => {
    ticks++;
    if (window.$haze?.ready) {
      clearInterval(timer);
      launch(url).catch(() => {});
    } else if (ticks > 40) {
      clearInterval(timer);
    }
  }, 500);
})();

/* ================================================================
   home form + shortcuts
   ================================================================ */

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!address.value.trim()) return;
  const url = window.search(address.value, searchEngine.value);
  recordHistory(url);
  if (loadSettings().openInNew) {
    let opened = null;
    try {
      opened = window.open(url, "_blank");
    } catch {}
    if (opened) {
      try {
        opened.opener = null;
      } catch {}
      return;
    }
    hazeToast("Popup blocked — opening here instead");
  }
  launch(url).catch((err) => {
    console.error(err);
    error.textContent = "Navigation failed.";
    errorCode.textContent = String(err);
  });
});

/* Enter always navigates, even where implicit form submission is swallowed
   (sandboxed previews and some in-app browsers do exactly that). */
address.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.isComposing) return;
  event.preventDefault();
  // a dispatched submit event runs the handler above even where the browser
  // refuses to submit the form itself (sandboxed previews, in-app browsers)
  form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
});

document.querySelectorAll(".shortcuts button").forEach((btn) => {
  btn.addEventListener("click", () => {
    const url = btn.dataset.url;
    address.value = url;
    launch(url).catch((err) => {
      console.error(err);
      error.textContent = "Navigation failed.";
      errorCode.textContent = String(err);
    });
  });
});

/* ================================================================
   search suggestions (type in the address bar, pick one)
   ================================================================ */

const suggestBox = document.createElement("div");
suggestBox.className = "sj-suggestlist";
suggestBox.hidden = true;
form.appendChild(suggestBox);

let suggestTimer = null;
let suggestItems = [];
let suggestIndex = -1;
let suggestCtl = null;

function hideSuggestions() {
  suggestIndex = -1;
  suggestItems = [];
  suggestBox.hidden = true;
  suggestBox.innerHTML = "";
}

function renderSuggestions(list) {
  suggestBox.innerHTML = "";
  suggestItems = list;
  suggestIndex = -1;
  if (!list.length) { hideSuggestions(); return; }
  list.forEach((text) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = text;
    b.addEventListener("mousedown", (e) => {
      e.preventDefault(); // don't blur the input before we launch
      pick(text);
    });
    suggestBox.appendChild(b);
  });
  suggestBox.hidden = false;
}

async function fetchSuggestions(q) {
  if (loadSettings().searchSuggestions === false) { hideSuggestions(); return; }
  if (!q || q.length < 2) { hideSuggestions(); return; }
  try {
    if (suggestCtl) suggestCtl.abort();
    suggestCtl = new AbortController();
    const res = await fetch(`/search/suggest?q=${encodeURIComponent(q)}`, { signal: suggestCtl.signal });
    if (!res.ok) { hideSuggestions(); return; }
    const data = await res.json();
    const list = (data && Array.isArray(data.suggestions)) ? data.suggestions.slice(0, 8) : [];
    if (address.value.trim() !== q) return; // stale answer for an older query
    renderSuggestions(list);
  } catch (e) {
    if (!e || e.name !== "AbortError") hideSuggestions();
  }
}

function pick(text) {
  hideSuggestions();
  address.value = text;
  form.dispatchEvent(new Event("submit", { cancelable: true }));
}

address.addEventListener("input", () => {
  clearTimeout(suggestTimer);
  const q = address.value.trim();
  if (!q) { hideSuggestions(); return; }
  suggestTimer = setTimeout(() => fetchSuggestions(q), 180);
});

address.addEventListener("keydown", (e) => {
  if (suggestBox.hidden) return;
  if (e.key === "ArrowDown") {
    e.preventDefault();
    suggestIndex = (suggestIndex + 1) % suggestItems.length;
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    suggestIndex = (suggestIndex - 1 + suggestItems.length) % suggestItems.length;
  } else if (e.key === "Escape") {
    hideSuggestions();
    return;
  } else return;
  [...suggestBox.children].forEach((b, i) => b.classList.toggle("active", i === suggestIndex));
  if (suggestIndex >= 0 && suggestItems[suggestIndex]) address.value = suggestItems[suggestIndex];
});

address.addEventListener("blur", () => setTimeout(hideSuggestions, 150));
form.addEventListener("submit", hideSuggestions);

/* ================================================================
   shared ui helpers: toast, modal, prompt
   ================================================================ */

const $haze = (id) => document.getElementById(id);

function hazeToast(message, ms = 2600) {
  const el = document.createElement("div");
  el.className = "haze-toast";
  el.textContent = message;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), ms);
}



/* ?reset=1 clears saved haze state and reloads clean — the escape hatch when
   a saved setting or a half-written cache wedges the app. */
(function hazeResetFromQuery() {
  let params;
  try {
    params = new URLSearchParams(location.search);
  } catch {
    return;
  }
  if (!params.has("reset")) return;
  try {
    Object.keys(localStorage)
      .filter((key) => key === STORE_KEY || key.indexOf("haze-") === 0)
      .forEach((key) => localStorage.removeItem(key));
    sessionStorage.clear();
  } catch {}
  params.delete("reset");
  const query = params.toString();
  location.replace(location.pathname + (query ? "?" + query : "") + location.hash);
})();

// shared two-note chime for timers and alarms
function alarmChime(times = 2) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    for (let i = 0; i < times; i++) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = i % 2 ? 660 : 880;
      g.gain.value = 0.07;
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + i * 0.3);
      o.stop(ctx.currentTime + i * 0.3 + 0.2);
    }
    setTimeout(() => ctx.close(), times * 350 + 400);
  } catch {}
}

function hazeConfirm(message) {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "haze-modal-overlay";
    const box = document.createElement("div");
    box.className = "haze-modal";
    const p = document.createElement("p");
    p.textContent = message;
    const row = document.createElement("div");
    row.className = "cloak-custom-row";
    const yes = document.createElement("button");
    yes.className = "ghost-btn";
    yes.textContent = "Confirm";
    const no = document.createElement("button");
    no.className = "ghost-btn";
    no.textContent = "Cancel";
    yes.addEventListener("click", () => { overlay.remove(); resolve(true); });
    no.addEventListener("click", () => { overlay.remove(); resolve(false); });
    row.append(yes, no);
    box.append(p, row);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) { overlay.remove(); resolve(false); }
    });
  });
}

function hazePromptModal(message, initial) {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "haze-modal-overlay";
    const box = document.createElement("div");
    box.className = "haze-modal";
    const p = document.createElement("p");
    p.textContent = message;
    const input = document.createElement("input");
    input.type = "text";
    input.value = initial || "";
    const row = document.createElement("div");
    row.className = "cloak-custom-row";
    const ok = document.createElement("button");
    ok.className = "ghost-btn";
    ok.textContent = "OK";
    const cancel = document.createElement("button");
    cancel.className = "ghost-btn";
    cancel.textContent = "Cancel";
    ok.addEventListener("click", () => { overlay.remove(); resolve(input.value.trim() || null); });
    cancel.addEventListener("click", () => { overlay.remove(); resolve(null); });
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") ok.click(); });
    row.append(ok, cancel);
    box.append(p, input, row);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
    input.focus();
  });
}

/* ================================================================
   greeting under the logo
   ================================================================ */
(function initGreeting() {
  const el = $haze("greeting");
  if (!el) return;
  const h = new Date().getHours();
  const word = h < 5 ? "Up late" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
  const spice = ["you've got this", "stay sharp", "make it count", "one tab at a time", "browse safe"];
  el.textContent = word + " \u2014 " + spice[new Date().getDate() % spice.length];
  el.hidden = false;
})();

/* ================================================================
   new widgets
   ================================================================ */

// pomodoro: 25/5 cycles with a soft chime at each switch
(function initPomodoroWidget() {
  const timeEl = $haze("widget-pomodoro-time");
  const phaseEl = $haze("widget-pomodoro-phase");
  const startBtn = $haze("widget-pomodoro-start");
  const resetBtn = $haze("widget-pomodoro-reset");
  if (!timeEl) return;
  let phase = "focus";
  let remain = 25 * 60;
  let running = false;
  let iv = null;
  const chime = (up) => {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = up ? 880 : 660;
      g.gain.value = 0.06;
      o.connect(g).connect(ctx.destination);
      o.start();
      setTimeout(() => { o.stop(); ctx.close(); }, 220);
    } catch {}
  };
  const paint = () => {
    timeEl.textContent = String(Math.floor(remain / 60)).padStart(2, "0") + ":" + String(remain % 60).padStart(2, "0");
    phaseEl.textContent = (phase === "focus" ? "Focus" : "Break") + (running ? "" : " \u00b7 paused");
  };
  const tick = () => {
    remain--;
    if (remain <= 0) {
      phase = phase === "focus" ? "break" : "focus";
      remain = (phase === "focus" ? 25 : 5) * 60;
      chime(phase === "focus");
      hazeToast(phase === "focus" ? "Break over \u2014 back to focus" : "Focus done \u2014 take 5");
    }
    paint();
  };
  startBtn.addEventListener("click", () => {
    running = !running;
    startBtn.textContent = running ? "Pause" : "Start";
    if (running) iv = setInterval(tick, 1000);
    else clearInterval(iv);
    paint();
  });
  resetBtn.addEventListener("click", () => {
    clearInterval(iv);
    running = false;
    phase = "focus";
    remain = 25 * 60;
    startBtn.textContent = "Start";
    paint();
  });
  paint();
})();

// weather: open-meteo, geolocation with a New York fallback
(function initWeatherWidget() {
  const tempEl = $haze("widget-weather-temp");
  const descEl = $haze("widget-weather-desc");
  if (!tempEl) return;
  const CODES = { 0: "Clear", 1: "Mostly clear", 2: "Partly cloudy", 3: "Overcast", 45: "Fog", 48: "Icy fog", 51: "Drizzle", 53: "Drizzle", 55: "Heavy drizzle", 61: "Light rain", 63: "Rain", 65: "Heavy rain", 71: "Light snow", 73: "Snow", 75: "Heavy snow", 80: "Showers", 81: "Showers", 82: "Heavy showers", 95: "Storm", 96: "Storm + hail", 99: "Storm + hail" };
  async function load(lat, lon, label) {
    try {
      const r = await fetch("https://api.open-meteo.com/v1/forecast?latitude=" + lat + "&longitude=" + lon + "&current=temperature_2m,weather_code");
      const d = await r.json();
      tempEl.textContent = Math.round(d.current.temperature_2m) + "\u00b0C";
      descEl.textContent = (CODES[d.current.weather_code] || "\u2014") + " \u00b7 " + label;
    } catch {
      descEl.textContent = "Weather unavailable";
    }
  }
  const start = () => {
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => load(pos.coords.latitude.toFixed(3), pos.coords.longitude.toFixed(3), "your area"),
        () => load(40.71, -74.01, "New York"),
        { timeout: 6000 }
      );
    } else {
      load(40.71, -74.01, "New York");
    }
  };
  /* wait until the first paint is done so geolocation and the forecast never hold it up */
  runWhenIdle(start, 600);
})();

// currency converter: exchangerate.host, no key
(function initCurrencyWidget() {
  const from = $haze("widget-currency-from");
  const to = $haze("widget-currency-to");
  const amount = $haze("widget-currency-amount");
  const result = $haze("widget-currency-result");
  const rateEl = $haze("widget-currency-rate");
  if (!from) return;
  const CURRENCIES = ["USD", "EUR", "GBP", "JPY", "CAD", "AUD", "INR", "CNY", "BRL", "MXN", "KRW", "CHF", "SEK", "NOK", "DKK", "PLN", "TRY", "ZAR", "NZD", "SGD"];
  for (const c of CURRENCIES) {
    for (const sel of [from, to]) {
      const opt = document.createElement("option");
      opt.value = c;
      opt.textContent = c;
      sel.appendChild(opt);
    }
  }
  from.value = "USD";
  to.value = "EUR";
  let rates = null;
  async function convert() {
    const amt = parseFloat(amount.value);
    if (!Number.isFinite(amt)) return;
    try {
      if (!rates) {
        const r = await fetch("https://api.exchangerate.host/latest?base=" + from.value);
        rates = (await r.json()).rates || {};
      }
      const out = amt * (rates[to.value] || 0);
      result.textContent = out.toLocaleString(undefined, { maximumFractionDigits: 2 }) + " " + to.value;
      rateEl.textContent = "1 " + from.value + " = " + (rates[to.value] || 0).toFixed(4) + " " + to.value;
    } catch {
      result.textContent = "\u2014";
      rateEl.textContent = "Rates unavailable";
    }
  }
  for (const el of [from, to, amount]) el.addEventListener("change", () => { rates = null; convert(); });
  convert();
})();

// countdown to any date, persisted
(function initCountdownWidget() {
  const timeEl = $haze("widget-countdown-time");
  const dateEl = $haze("widget-countdown-date");
  const labelEl = $haze("widget-countdown-label");
  if (!timeEl) return;
  try {
    const saved = JSON.parse(localStorage.getItem("haze-widget-countdown") || "{}");
    if (saved.date) dateEl.value = saved.date;
    if (saved.label) labelEl.value = saved.label;
  } catch {}
  let doneShown = false;
  function save() {
    try {
      localStorage.setItem("haze-widget-countdown", JSON.stringify({ date: dateEl.value, label: labelEl.value }));
    } catch {}
  }
  function tick() {
    if (!dateEl.value) {
      timeEl.textContent = "set a date";
      return;
    }
    const target = new Date(dateEl.value).getTime();
    const diff = target - Date.now();
    if (diff <= 0) {
      timeEl.textContent = "arrived";
      if (!doneShown) {
        doneShown = true;
        hazeToast("Countdown reached: " + (labelEl.value || "your date"));
      }
      return;
    }
    doneShown = false;
    const d = Math.floor(diff / 86400000);
    const h = Math.floor((diff % 86400000) / 3600000);
    const m = Math.floor((diff % 3600000) / 60000);
    const s = Math.floor((diff % 60000) / 1000);
    timeEl.textContent = d ? d + "d " + h + "h " + m + "m" : h + "h " + m + "m " + s + "s";
  }
  dateEl.addEventListener("change", () => { save(); tick(); });
  labelEl.addEventListener("input", save);
  tick();
  setInterval(tick, 1000);
})();

// habit tracker with streaks
(function initHabitsWidget() {
  const list = $haze("widget-habits-list");
  const summary = $haze("widget-habits-summary");
  const input = $haze("widget-habits-input");
  const addBtn = $haze("widget-habits-add");
  if (!list) return;
  let habits = [];
  try {
    habits = JSON.parse(localStorage.getItem("haze-widget-habits") || "[]");
  } catch {}
  const today = () => new Date().toISOString().slice(0, 10);
  const save = () => {
    try { localStorage.setItem("haze-widget-habits", JSON.stringify(habits)); } catch {}
  };
  function render() {
    list.innerHTML = "";
    let done = 0;
    for (const [i, habit] of habits.entries()) {
      const li = document.createElement("li");
      if (habit.last === today()) {
        li.className = "done";
        done++;
      }
      const check = document.createElement("input");
      check.type = "checkbox";
      check.checked = habit.last === today();
      check.addEventListener("change", () => {
        if (check.checked) {
          const yest = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
          habit.streak = habit.last === yest ? (habit.streak || 0) + 1 : 1;
          habit.last = today();
        } else {
          habit.last = "";
          habit.streak = 0;
        }
        save();
        render();
      });
      const name = document.createElement("span");
      name.textContent = habit.name;
      const streak = document.createElement("span");
      streak.className = "habit-streak";
      streak.textContent = (habit.streak || 0) + " day";
      const del = document.createElement("button");
      del.className = "habit-del";
      del.textContent = "\u2715";
      del.title = "Remove habit";
      del.addEventListener("click", () => {
        habits.splice(i, 1);
        save();
        render();
      });
      li.append(check, name, streak, del);
      list.appendChild(li);
    }
    summary.textContent = habits.length ? done + "/" + habits.length + " done today" : "No habits yet";
  }
  function addHabit() {
    const name = input.value.trim();
    if (!name || habits.length >= 8) return;
    habits.push({ name, last: "", streak: 0 });
    input.value = "";
    save();
    render();
  }
  addBtn.addEventListener("click", addHabit);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") addHabit(); });
  render();
})();

// dice roller
(function initDiceWidget() {
  const face = $haze("widget-dice-face");
  const rollBtn = $haze("widget-dice-roll");
  const sides = $haze("widget-dice-sides");
  if (!face) return;
  rollBtn.addEventListener("click", () => {
    const n = parseInt(sides.value) || 6;
    let spins = 0;
    const iv = setInterval(() => {
      face.textContent = String(1 + Math.floor(Math.random() * n));
      if (++spins > 8) {
        clearInterval(iv);
        face.textContent = String(1 + Math.floor(Math.random() * n));
      }
    }, 60);
  });
})();

// world clock
(function initWorldClockWidget() {
  const localEl = $haze("widget-worldclock-local");
  if (!localEl) return;
  const zones = [
    ["widget-worldclock-ny", "America/New_York"],
    ["widget-worldclock-lon", "Europe/London"],
    ["widget-worldclock-tok", "Asia/Tokyo"],
  ];
  function tick() {
    const now = new Date();
    localEl.textContent = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    for (const [id, tz] of zones) {
      const el = $haze(id);
      if (el) el.textContent = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", timeZone: tz });
    }
  }
  tick();
  setInterval(tick, 15000);
})();

// quick timer with title-bar countdown + chime
(function initTimerWidget() {
  const timeEl = $haze("widget-timer-time");
  const minEl = $haze("widget-timer-min");
  const secEl = $haze("widget-timer-sec");
  const goBtn = $haze("widget-timer-start");
  if (!timeEl) return;
  let remain = 0;
  let iv = null;
  let baseTitle = null;
  function paint() {
    timeEl.textContent = String(Math.floor(remain / 60)).padStart(2, "0") + ":" + String(remain % 60).padStart(2, "0");
  }
  function finish() {
    clearInterval(iv);
    iv = null;
    if (baseTitle) {
      document.title = baseTitle;
      baseTitle = null;
    }      hazeToast("Timer done!");
    alarmChime(3);
    paint();
  }
  goBtn.addEventListener("click", () => {
    if (iv) {
      clearInterval(iv);
      iv = null;
      if (baseTitle) {
        document.title = baseTitle;
        baseTitle = null;
      }
      goBtn.textContent = "Go";
      return;
    }
    remain = (parseInt(minEl.value) || 0) * 60 + (parseInt(secEl.value) || 0);
    if (remain <= 0) return;
    baseTitle = document.title;
    goBtn.textContent = "Stop";
    paint();
    iv = setInterval(() => {
      remain--;
      paint();
      document.title = timeEl.textContent + " \u2014 haze";
      if (remain <= 0) {
        goBtn.textContent = "Go";
        finish();
      }
    }, 1000);
  });
})();

// connection info
(function initIpWidget() {
  const addr = $haze("widget-ip-addr");
  const net = $haze("widget-ip-net");
  if (!addr) return;
  runWhenIdle(() => {
    fetch("https://api.ipify.org?format=json")
      .then((r) => r.json())
      .then((d) => {
        addr.textContent = "IP: " + d.ip;
      })
      .catch(() => {
        addr.textContent = "IP unavailable";
      });
  }, 700);
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  if (net) {
    net.textContent = conn ? (conn.effectiveType || "?").toUpperCase() + " \u00b7 " + (conn.downlink || "?") + " Mb/s" : navigator.onLine ? "Online" : "Offline";
  }
})();

// daily quote (rotates by date)
(function initQuoteWidget() {
  const el = $haze("widget-quote-text");
  if (!el) return;
  const QUOTES = [
    ["Simplicity is the ultimate sophistication.", "Leonardo da Vinci"],
    ["The best way out is always through.", "Robert Frost"],
    ["Stay hungry, stay foolish.", "Steve Jobs"],
    ["What we know is a drop, what we don't know is an ocean.", "Isaac Newton"],
    ["Music is the shorthand of emotion.", "Leo Tolstoy"],
    ["Action is the foundational key to all success.", "Pablo Picasso"],
    ["Turn your wounds into wisdom.", "Oprah Winfrey"],
  ];
  const pick = QUOTES[new Date().getDate() % QUOTES.length];
  el.textContent = "\u201c" + pick[0] + "\u201d \u2014 " + pick[1];
})();

// password generator: crypto-random, click to copy
(function initPassgenWidget() {
  const out = $haze("widget-passgen-out");
  const btn = $haze("widget-passgen-new");
  const len = $haze("widget-passgen-len");
  if (!out) return;
  // unambiguous set - no 0/O, 1/l/I lookalikes
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*?";
  function gen() {
    const n = parseInt(len?.value, 10) || 16;
    const buf = new Uint32Array(n);
    crypto.getRandomValues(buf);
    out.textContent = [...buf].map((v) => chars[v % chars.length]).join("");
  }
  out.style.cursor = "pointer";
  out.title = "Click to copy";
  out.addEventListener("click", () => {
    navigator.clipboard?.writeText(out.textContent).then(
      () => hazeToast("Password copied"),
      () => hazeToast("Couldn't copy \u2014 select it manually")
    );
  });
  btn?.addEventListener("click", gen);
  len?.addEventListener("change", gen);
  gen();
})();

/* ================================================================
   appearance: accent color, glass, particles, sidebar, density
   ================================================================ */

/* lives up here because initAppearance() can start the particle canvas while
   loading, and a `let` declared next to initParticles() below would still be in
   its TDZ at that moment (ReferenceError that killed the whole shell) */
let particlesStarted = false;

(function initAppearance() {
  const ACCENTS = ["#ffffff", "#b79bff", "#6ea8ff", "#7dffb2", "#ffd166", "#ff7d9c", "#ff9d5c"];
  const row = $haze("accent-row");
  const s = loadSettings();
  if (row) {
    for (const color of ACCENTS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.style.background = color;
      btn.title = color;
      btn.classList.toggle("active", (s.accent || "#ffffff") === color);
      btn.addEventListener("click", () => {
        document.documentElement.style.setProperty("--accent", color);
        row.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b === btn));
        saveSettings({ accent: color });
      });
      row.appendChild(btn);
    }
    if (s.accent && ACCENTS.includes(s.accent)) {
      document.documentElement.style.setProperty("--accent", s.accent);
    }
  }

  const glassToggle = $haze("glass-toggle");
  const applyGlass = (on) => document.documentElement.classList.toggle("glass-mode", on);
  glassToggle.checked = !!s.glassMode;
  applyGlass(!!s.glassMode);
  glassToggle.addEventListener("change", () => {
    saveSettings({ glassMode: glassToggle.checked });
    applyGlass(glassToggle.checked);
  });

  const particlesToggle = $haze("particles-toggle");
  particlesToggle.checked = !!s.particles;
  particlesToggle.addEventListener("change", () => {
    saveSettings({ particles: particlesToggle.checked });
    document.documentElement.classList.toggle("particles-on", particlesToggle.checked);
    if (particlesToggle.checked) initParticles();
  });
  if (s.particles) {
    document.documentElement.classList.add("particles-on");
    initParticles();
  }

  const compactToggle = $haze("compact-toggle");
  compactToggle.checked = !!s.compact;
  compactToggle.addEventListener("change", () => {
    saveSettings({ compact: compactToggle.checked });
    document.documentElement.classList.toggle("compact", compactToggle.checked);
  });
  if (s.compact) document.documentElement.classList.add("compact");

  const webglToggle = $haze("webgl-toggle");
  webglToggle.checked = !!s.webglTilt;
  webglToggle.addEventListener("change", () => {
    saveSettings({ webglTilt: webglToggle.checked });
    document.documentElement.classList.toggle("webgl-tilt", webglToggle.checked);
  });
  if (s.webglTilt) document.documentElement.classList.add("webgl-tilt");

  // reduce transparency: solid panels everywhere (works with or without glass)
  const opaqueToggle = $haze("opaque-toggle");
  opaqueToggle.checked = !!s.opaqueMode;
  opaqueToggle.addEventListener("change", () => {
    saveSettings({ opaqueMode: opaqueToggle.checked });
    document.documentElement.classList.toggle("opaque-mode", opaqueToggle.checked);
  });
  if (s.opaqueMode) document.documentElement.classList.add("opaque-mode");

  // new tab burst: opt-out here or in the settings centre, never forced off by
  // the OS-level reduced-motion flag (the old CSS media query did exactly that)
  const newTabMotionToggle = $haze("newtab-motion-toggle");
  const syncNewTabMotion = (on) => {
    document.documentElement.classList.toggle("hz-no-newtab-motion", !on);
    if (newTabMotionToggle) newTabMotionToggle.checked = on;
  };
  syncNewTabMotion(loadSettings().newTabMotion !== false);
  newTabMotionToggle?.addEventListener("change", () => {
    saveSettings({ newTabMotion: newTabMotionToggle.checked });
    syncNewTabMotion(newTabMotionToggle.checked);
  });
  document.addEventListener("haze:prefs", (event) => {
    const detail = event.detail || {};
    if ("newTabMotion" in detail) syncNewTabMotion(detail.newTabMotion !== false);
  });

})();

// quick jump dropdown in Settings -> Browsing
(function initQuickJump() {
  const sel = $haze("quick-jump-select");
  const go = $haze("quick-jump-go");
  go?.addEventListener("click", () => {
    const url = sel?.value;
    if (!url) {
      hazeToast("Pick a site first");
      return;
    }
    sel.value = "";
    launch(url).catch(() => {});
  });
})();

// real 3D tilt on cards + widgets (pointer-driven, cheap rAF batching)
(function initTilt() {
  const fine = window.matchMedia("(pointer: fine)").matches;
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!fine || calm) return;
  // entrance animations (rise-in, fill-mode both) keep overriding inline
  // transforms forever - once they've played out, drop them so tilt wins
  const clearEntrance = () => {
    if (!document.documentElement.classList.contains("webgl-tilt")) return;
    for (const el of document.querySelectorAll(".settings-card, .widget")) {
      el.style.animation = "none";
    }
  };
  setTimeout(clearEntrance, 1500);
  let raf = 0;
  let px = 0, py = 0;
  const applyTilt = () => {
    raf = 0;
    for (const el of document.querySelectorAll(".settings-card, .widget")) {
      const r = el.getBoundingClientRect();
      if (px < r.left - 40 || px > r.right + 40 || py < r.top - 40 || py > r.bottom + 40) {
        el.style.transform = "";
        continue;
      }
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const dx = (px - cx) / (r.width / 2);
      const dy = (py - cy) / (r.height / 2);
      el.style.transform = `perspective(900px) rotateX(${(-dy * 4).toFixed(2)}deg) rotateY(${(dx * 4).toFixed(2)}deg) translateZ(0)`;
    }
  };
  window.addEventListener("pointermove", (e) => {
    px = e.clientX;
    py = e.clientY;
    if (!document.documentElement.classList.contains("webgl-tilt")) return;
    if (!raf) raf = requestAnimationFrame(applyTilt);
  }, { passive: true });
  // clear transforms when the toggle flips off; clear entrance fills when on
  new MutationObserver(() => {
    const on = document.documentElement.classList.contains("webgl-tilt");
    if (on) clearEntrance();
    else {
      for (const el of document.querySelectorAll(".settings-card, .widget")) el.style.transform = "";
    }
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
})();

// floating particle background (2d canvas - cheap and everywhere)
function initParticles() {
  if (particlesStarted) return;
  particlesStarted = true;
  const canvas = document.createElement("canvas");
  canvas.id = "particles-canvas";
  document.body.appendChild(canvas);
  const ctx = canvas.getContext("2d");
  let w, h, dots;
  function resize() {
    w = canvas.width = innerWidth;
    h = canvas.height = innerHeight;
  }
  resize();
  addEventListener("resize", resize);
  dots = Array.from({ length: 46 }, () => ({
    x: Math.random() * w,
    y: Math.random() * h,
    r: 1 + Math.random() * 2.2,
    vx: (Math.random() - 0.5) * 0.35,
    vy: (Math.random() - 0.5) * 0.35,
    a: 0.15 + Math.random() * 0.4,
  }));
  (function frame() {
    ctx.clearRect(0, 0, w, h);
    for (const d of dots) {
      d.x += d.vx;
      d.y += d.vy;
      if (d.x < 0 || d.x > w) d.vx *= -1;
      if (d.y < 0 || d.y > h) d.vy *= -1;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255,255,255,${d.a})`;
      ctx.fill();
    }
    requestAnimationFrame(frame);
  })();
}

/* ================================================================
   wallpaper extras: presets + blur
   ================================================================ */

(function initWallpaperExtras() {
  const PRESETS = [
    ["midnight gradient", "linear-gradient(135deg,#0f2027,#203a43,#2c5364)"],
    ["dusk", "linear-gradient(135deg,#355c7d,#6c5b7b,#c06c84)"],
    ["ember", "linear-gradient(135deg,#200122,#6f0000)"],
    ["mint", "linear-gradient(135deg,#0ba360,#3cba92)"],
    ["deep sea", "linear-gradient(135deg,#2b5876,#4e4376)"],
    ["cotton", "linear-gradient(135deg,#a8c0ff,#3f2b96)"],
  ];
  const wrap = $haze("wallpaper-presets");
  if (wrap) {
    for (const [name, css] of PRESETS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.title = name;
      btn.style.background = css;
      btn.addEventListener("click", () => {
        setWallpaperCss(css);
        hazeToast("Wallpaper: " + name);
      });
      wrap.appendChild(btn);
    }
  }
  const blurToggle = $haze("wallpaper-blur-toggle");
  blurToggle.checked = !!loadSettings().wallpaperBlur;
  blurToggle.addEventListener("change", () => {
    saveSettings({ wallpaperBlur: blurToggle.checked });
    document.documentElement.classList.toggle("wallpaper-blur", blurToggle.checked);
  });
  if (loadSettings().wallpaperBlur) document.documentElement.classList.add("wallpaper-blur");
})();

/* ================================================================
   command palette (ctrl/alt+k) + shortcut hints
   ================================================================ */

const paletteOverlay = $haze("palette-overlay");
const paletteInput = $haze("palette-input");
const paletteList = $haze("palette-list");
let paletteItems = [];
let paletteIndex = 0;

function paletteOpen() {
  paletteOverlay.hidden = false;
  paletteInput.value = "";
  paletteRender("");
  paletteInput.focus();
}

function paletteClose() {
  paletteOverlay.hidden = true;
}

function paletteCommands() {
  const cmds = [
    { label: "Go: Home", run: () => clickNav("home"), key: "1" },
    { label: "Go: haze games", run: () => clickNav("games"), key: "2" },

    { label: "Go: Music", run: () => clickNav("music"), key: "3" },
    { label: "Go: Chat", run: () => clickNav("chat"), key: "4" },
    { label: "Go: Settings", run: () => clickNav("settings"), key: "5" },
    { label: "Open terminal", run: () => window.hazeOS?.terminal(), key: "`" },
    { label: "Keyboard shortcuts", run: () => window.hazeOS?.shortcuts(), key: "?" },
    { label: "Cycle theme", run: () => window.hazeOS?.nextTheme() },

    { label: "Toggle liquid glass", run: () => $haze("glass-toggle").click() },
    { label: "Toggle particles", run: () => $haze("particles-toggle").click() },
    { label: "Toggle compact layout", run: () => $haze("compact-toggle").click() },
    { label: "Shuffle music results", run: () => setShuffle(!shuffleOn) },
    { label: "Cycle repeat mode", run: () => setRepeatMode(repeatMode === "off" ? "all" : repeatMode === "all" ? "one" : "off") },
    { label: "Stop all music", run: () => { stopMusicPreview(); stopFullSong(); stopSpotifyPlayer(); } },
    { label: "Mute / unmute music", run: () => toggleMusicMute() },
    { label: "Volume up", run: () => setMusicVolume(ytVolume + 0.1) },
    { label: "Volume down", run: () => setMusicVolume(ytVolume - 0.1) },
    { label: "Liked songs", run: () => openLikedSongsPanel() },
    { label: "Generate a password", run: () => { saveSettings({ widget_passgen: true }); applyWidgets(loadSettings()); clickNav("home"); } },
    { label: "Surprise me (random shortcut)", run: openRandomShortcut },
    { label: "View local history", run: () => $haze("history-view-btn").click() },
    { label: "Download notes as .txt", run: () => $haze("notes-export-btn").click() },
    { label: "Export settings", run: () => $haze("export-data-btn").click() },
    { label: "Lock Haze", run: () => window.hazeLock?.lock?.() },
    { label: "Inspect element", run: () => window.hazeInspect?.open?.() },
    { label: "Panic (cloaked redirect)", run: () => window.location.replace("https://classroom.google.com/") },
  ];
  const s = loadSettings();
  if (s.proxyEngine === "ultraviolet") {
    cmds.push({ label: "Switch to Scramjet v2.1", run: () => { $haze("proxy-engine-select").value = "scramjet"; $haze("proxy-engine-select").dispatchEvent(new Event("change")); } });
  } else {
    cmds.push({ label: "Switch to Ultraviolet", run: () => { $haze("proxy-engine-select").value = "ultraviolet"; $haze("proxy-engine-select").dispatchEvent(new Event("change")); } });
  }
  const activePage = window.hazeBrowser?.active?.();
  if (activePage?.kind === "url") {
    cmds.push({ label: "Find in page", run: () => window.hazeBrowser?.find?.() });
    cmds.push({ label: "Toggle reading view", run: () => window.hazeBrowser?.reader?.() });
    cmds.push({ label: "Save to reading list", run: () => window.hazeLibrary?.reading?.addCurrent?.() });
  }
  cmds.push({ label: "Open reading list", run: () => window.hazeLibrary?.open?.("reading") });
  for (const bm of loadBookmarks().slice(0, 6)) {
    cmds.push({ label: "Open: " + bm.label, run: () => launch(bm.url).catch(() => {}) });
  }
  return cmds;
}

function clickNav(view) {
  if (window.hazeBrowser?.go) {
    window.hazeBrowser.go(view);
    return;
  }
  toggleView(view);
}

function paletteRender(q) {
  // fuzzy subsequence match with streak scoring - "lqd gls" finds "Toggle liquid glass"
  function fuzzyScore(label, query) {
    if (!query) return 1;
    let i = 0, score = 0, streak = 0;
    for (const ch of label.toLowerCase()) {
      if (ch === query[i]) {
        i++;
        streak++;
        score += 2 + streak;
        if (i === query.length) return score;
      } else {
        streak = 0;
      }
    }
    return 0;
  }
  paletteItems = paletteCommands()
    .map((c) => ({ c, s: fuzzyScore(c.label, q.toLowerCase()) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .map((x) => x.c);
  if (q.startsWith("http") || (q.includes(".") && !q.includes(" "))) {
    paletteItems.unshift({ label: "Open \u201c" + q + "\u201d through the proxy", run: () => launch(window.search(q, searchEngine.value)).catch(() => {}) });
  }
  paletteIndex = 0;
  paletteList.innerHTML = "";
  if (!paletteItems.length) {
    const p = document.createElement("div");
    p.className = "palette-empty";
    p.textContent = "Nothing matches \u2014 try a URL.";
    paletteList.appendChild(p);
    return;
  }
  paletteItems.forEach((item, i) => {
    const div = document.createElement("div");
    div.className = "palette-item" + (i === 0 ? " active" : "");
    const span = document.createElement("span");
    span.textContent = item.label;
    div.appendChild(span);
    if (item.key) {
      const k = document.createElement("span");
      k.className = "palette-key";
      k.textContent = item.key;
      div.appendChild(k);
    }
    div.addEventListener("click", () => {
      paletteClose();
      item.run();
    });
    paletteList.appendChild(div);
  });
}

paletteInput?.addEventListener("input", () => paletteRender(paletteInput.value.trim()));
paletteInput?.addEventListener("keydown", (e) => {
  const items = paletteList.querySelectorAll(".palette-item");
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    paletteIndex = (paletteIndex + (e.key === "ArrowDown" ? 1 : items.length - 1)) % Math.max(items.length, 1);
    items.forEach((el, i) => el.classList.toggle("active", i === paletteIndex));
    items[paletteIndex]?.scrollIntoView({ block: "nearest" });
  } else if (e.key === "Enter") {
    e.preventDefault();
    const item = paletteItems[paletteIndex];
    if (item) {
      paletteClose();
      item.run();
    }
  }
});
paletteOverlay?.addEventListener("click", (e) => {
  if (e.target === paletteOverlay) paletteClose();
});

window.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey || event.altKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    if (paletteOverlay.hidden) paletteOpen();
    else paletteClose();
  }
  if (event.key === "Escape" && !paletteOverlay.hidden) paletteClose();
  if (!paletteOverlay.hidden && /^[1-5]$/.test(event.key)) {
    const map = { 1: "home", 2: "games", 3: "music", 4: "chat", 5: "settings" };
    paletteClose();
    clickNav(map[event.key]);
  }
});

// global keyboard shortcuts (ignored while typing)
window.addEventListener("keydown", (event) => {
  const tag = (event.target.tagName || "").toLowerCase();
  const typing = tag === "input" || tag === "textarea" || event.target.isContentEditable;
  if (typing || event.ctrlKey || event.altKey || event.metaKey) return;
  if (event.key === "/") {
    event.preventDefault();
    // focus the search field of whatever view is open, not only the home one
    const openView = document.querySelector(".view.active");
    const field = openView?.querySelector('input[type="search"], input[type="text"], input[type="url"]') || address;
    field.focus();
    field.select?.();
  } else if (event.key === "m") {
    toggleMusicMute();
  } else if (event.key === "g") {
    clickNav("games");
  } else if (event.key === "c") {
    clickNav("chat");
  }
});

/* ================================================================
   chat upgrades: typing indicator + message filter
   ================================================================ */

(function initChatExtras() {
  const input = $haze("chat-input");
  const compose = $haze("chat-form");
  const log = $haze("chat-log");
  if (!input || !log) return;

  // typing indicator pings while the composer has text
  let lastTypingSent = 0;
  input.addEventListener("input", () => {
    if (Date.now() - lastTypingSent < 1500) return;
    lastTypingSent = Date.now();
    const token = localStorage.getItem("haze-chat-token");
    if (!token) return;
    fetch((typeof HazeApi === "function" ? HazeApi("/chat/messages") : "/chat/messages"), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify({ typing: true, text: "" }),
    }).catch(() => {});
  });

  // "who's typing" line above the composer
  const typingLine = document.createElement("div");
  typingLine.className = "chat-typing";
  compose.parentElement.insertBefore(typingLine, compose);
  window._hazeSetTypers = (names) => {
    typingLine.textContent = !names.length ? "" : names.length === 1 ? names[0] + " is typing\u2026" : names.slice(0, 3).join(", ") + " are typing\u2026";
  };

  // type-to-filter the message log
  const searchBox = document.createElement("input");
  searchBox.type = "text";
  searchBox.placeholder = "Filter messages\u2026";
  searchBox.style.cssText = "width:100%;margin:6px 0;padding:7px 10px;border-radius:9px;background:var(--bg-elev);border:1px solid var(--border);color:var(--text);font-family:inherit;font-size:0.82rem;";
  log.parentElement.insertBefore(searchBox, log);
  searchBox.addEventListener("input", () => {
    const q = searchBox.value.toLowerCase();
    for (const row of log.querySelectorAll(".chat-msg")) {
      row.hidden = Boolean(q) && !row.textContent.toLowerCase().includes(q);
    }
  });

  // /me actions: "/me dances" sends "* dances", rendered italic.
  // capture phase so the text is rewritten before the normal send runs.
  compose.addEventListener(
    "submit",
    () => {
      const val = input.value.trim();
      if (val.toLowerCase().startsWith("/me ")) {
        input.value = "* " + val.slice(4);
      }
    },
    true
  );
  // italicize action rows as they appear (server stores plain text)
  new MutationObserver(() => {
    for (const row of log.querySelectorAll(".chat-msg")) {
      const text = row.querySelector(".chat-msg-text");
      if (text && text.textContent.startsWith("* ")) row.classList.add("chat-action");
    }
  }).observe(log, { childList: true });

  function insertAtCaret(el, txt) {
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? start;
    el.setRangeText(txt, start, end, "end");
    el.focus();
  }

  // ---- emoji picker: a small palette above the composer ----
  const EMOJIS = ["😀","😂","😅","❤️","👍","🔥","🎮","😎","🤔","🎉","🎵","🙈"];
  const pal = document.createElement("div");
  pal.className = "chat-emoji-pal";
  pal.hidden = true;
  for (const e of EMOJIS) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = e;
    b.addEventListener("click", () => {
      insertAtCaret(input, e);
      pal.hidden = true;
      input.focus();
    });
    pal.appendChild(b);
  }
  compose.parentElement.insertBefore(pal, compose);
  const emojiBtn = document.createElement("button");
  emojiBtn.type = "button";
  emojiBtn.className = "chat-emoji-btn";
  emojiBtn.textContent = "😀";
  emojiBtn.title = "Emoji";
  emojiBtn.addEventListener("click", () => {
    pal.hidden = !pal.hidden;
    input.focus();
  });
  compose.insertBefore(emojiBtn, compose.querySelector("button[type=submit]"));

  // ---- @mention autocomplete from the live online list ----
  const acMenu = document.createElement("div");
  acMenu.className = "chat-mention-menu";
  acMenu.hidden = true;
  compose.parentElement.insertBefore(acMenu, compose);
  let acNames = [];

  function activeMention() {
    const caret = input.selectionStart ?? 0;
    return input.value.slice(0, caret).match(/@([A-Za-z0-9_.\-]{0,16})$/);
  }

  input.addEventListener("input", () => {
    const mm = activeMention();
    if (!mm) { acMenu.hidden = true; acNames = []; return; }
    const names = window._hazeChatOnline || [];
    const meNow = (document.getElementById("chat-you-name")?.textContent || "").trim().toLowerCase();
    const frag = mm[1].toLowerCase();
    acNames = names
      .filter((n) => n.toLowerCase() !== meNow)
      .filter((n) => !frag || n.toLowerCase().includes(frag))
      .slice(0, 6);
    if (!acNames.length) { acMenu.hidden = true; return; }
    acMenu.innerHTML = "";
    for (const n of acNames) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = n;
      b.addEventListener("click", () => completeMention(n));
      acMenu.appendChild(b);
    }
    acMenu.children[0]?.classList.add("on");
    acMenu.hidden = false;
  });

  function completeMention(name) {
    const caret = input.selectionStart ?? 0;
    const mm = activeMention();
    if (!mm) return;
    input.setRangeText("@" + name + " ", caret - mm[0].length, caret, "end");
    acMenu.hidden = true;
    input.focus();
  }

  input.addEventListener("keydown", (event) => {
    if (acMenu.hidden) return;
    const kids = [...acMenu.children];
    const active = kids.findIndex((b) => b.classList.contains("on"));
    const idx = Math.max(active, 0);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      kids.forEach((b) => b.classList.remove("on"));
      kids[(idx + 1) % kids.length].classList.add("on");
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      kids.forEach((b) => b.classList.remove("on"));
      kids[(idx + kids.length - 1) % kids.length].classList.add("on");
    } else if (event.key === "Enter" || event.key === "Tab") {
      event.preventDefault();
      completeMention(kids[idx].textContent);
    } else if (event.key === "Escape") {
      acMenu.hidden = true;
    }
  });

  // ---- fun slash commands, rewritten before send (capture phase) ----
  compose.addEventListener(
    "submit",
    (event) => {
      const val = input.value.trim();
      const low = val.toLowerCase();
      if (low.startsWith("/clear")) {
        event.preventDefault();
        event.stopPropagation();
        log.innerHTML = "";
        knownLocalClear();
        input.value = "";
        return;
      }
      if (low.startsWith("/roll")) {
        const max = Math.min(Math.max(parseInt(val.slice(5).trim() || "20", 10) || 20, 2), 1000);
        input.value = `* rolls ${1 + Math.floor(Math.random() * max)} (1-${max})`;
      } else if (low.startsWith("/flip")) {
        input.value = `* flips a coin \u2014 ${Math.random() < 0.5 ? "Heads" : "Tails"}`;
      }
    },
    true
  );

  function knownLocalClear() {
    // knownIds lives in the main chat closure; clear through its reset hook
    window._hazeChatClearIds?.();
  }
})();

$haze("export-data-btn")?.addEventListener("click", () => {
  const dump = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    dump[k] = localStorage.getItem(k);
  }
  const blob = new Blob([JSON.stringify(dump, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "haze-settings.json";
  a.click();
  URL.revokeObjectURL(a.href);
  hazeToast("Settings exported");
});

$haze("import-data-btn")?.addEventListener("click", () => $haze("import-data-file").click());
$haze("import-data-file")?.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const dump = JSON.parse(String(reader.result));
      if (!await hazeConfirm("Import these settings? This overwrites current ones.")) return;
      for (const [k, v] of Object.entries(dump)) {
        if (k === "haze-chat-token") continue; // never import someone's session
        localStorage.setItem(k, v);
      }
      hazeToast("Imported \u2014 reloading");
      setTimeout(() => location.reload(), 700);
    } catch {
      hazeToast("That file isn't a haze export");
    }
  };
  reader.readAsText(file);
});

$haze("wipe-btn")?.addEventListener("click", async () => {
  if (!await hazeConfirm("Wipe ALL local haze data (themes, widgets, favorites, history)? Chat accounts stay on the server.")) return;
  if (!await hazeConfirm("Really wipe everything?")) return;
  await deleteWallpaperBlob();
  localStorage.clear();
  sessionStorage.clear();
  location.reload();
});

$haze("notes-export-btn")?.addEventListener("click", () => {
  const text = $haze("widget-notes-area")?.value || "";
  const blob = new Blob([text], { type: "text/plain" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "haze-notes.txt";
  a.click();
  URL.revokeObjectURL(a.href);
  hazeToast("Notes downloaded");
});

/* ================================================================
   alarm (settings) - fires once when the clock hits the time
   ================================================================ */

(function initAlarm() {
  const input = $haze("timer-alarm-input");
  const toggle = $haze("alarm-toggle");
  const setBtn = $haze("timer-alarm-btn");
  if (!input) return;
  let firedFor = null;
  const s = loadSettings();
  if (s.alarmTime) input.value = s.alarmTime;
  toggle.checked = !!s.alarmOn;
  setBtn.addEventListener("click", () => {
    saveSettings({ alarmTime: input.value });
    hazeToast("Alarm set for " + (input.value || "\u2014 set a time first"));
  });
  toggle.addEventListener("change", () => saveSettings({ alarmOn: toggle.checked }));
  setInterval(() => {
    const s2 = loadSettings();
    if (!s2.alarmOn || !s2.alarmTime) return;
    const now = new Date().toTimeString().slice(0, 5);
    if (now === s2.alarmTime && firedFor !== now) {
      firedFor = now;        hazeToast("Alarm \u2014 it's " + now);
      alarmChime(6);
    }
  }, 5000);
})();

/* ================================================================
   fun: click-lock mode, title effects, konami
   ================================================================ */

// click-lock: every click needs a 1.5s hold - no accidental clicks
(function initClickLock() {
  const toggle = $haze("clicklock-toggle");
  if (!toggle) return;
  toggle.checked = !!loadSettings().clickLock;
  let armed = false;
  let timer = null;
  const LOCKED = "haze-click-locked";
  toggle.addEventListener("change", () => {
    saveSettings({ clickLock: toggle.checked });
    if (!toggle.checked) document.removeEventListener("click", guard, true);
    else document.addEventListener("click", guard, true);
    hazeToast(toggle.checked ? "Click-lock on \u2014 hold 1.5s to click" : "Click-lock off");
  });
  function guard(e) {
    if (armed) {
      armed = false;
      return; // let this one through
    }
    e.preventDefault();
    e.stopPropagation();
    clearTimeout(timer);
    timer = setTimeout(() => {
      armed = true;
      e.target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      setTimeout(() => { armed = false; }, 50);
    }, 1500);
  }
})();

// konami code \u2192 confetti burst
(function initKonami() {
  const SEQ = ["ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowLeft", "ArrowRight", "ArrowLeft", "ArrowRight", "b", "a"];
  let pos = 0;
  function confettiBurst() {
    const colors = ["#fff", "#b79bff", "#6ea8ff", "#7dffb2", "#ffd166", "#ff7d9c"];
    for (let i = 0; i < 80; i++) {
      const p = document.createElement("div");
      p.style.cssText =
        "position:fixed;z-index:6000;pointer-events:none;width:8px;height:8px;border-radius:2px;left:" +
        innerWidth / 2 + "px;top:" + innerHeight / 3 + "px;background:" +
        colors[i % colors.length] + ";opacity:1;transition:transform 1.4s cubic-bezier(.2,.7,.3,1),opacity 1.4s;";
      document.body.appendChild(p);
      const ang = Math.random() * Math.PI * 2;
      const dist = 120 + Math.random() * 340;
      requestAnimationFrame(() => {
        p.style.transform = `translate(${Math.cos(ang) * dist}px,${Math.sin(ang) * dist + 220}px) rotate(${Math.random() * 720}deg)`;
        p.style.opacity = "0";
      });
      setTimeout(() => p.remove(), 1500);
    }
  }
  window.hazeConfetti = confettiBurst;
  window.addEventListener("keydown", (e) => {
    pos = e.key === SEQ[pos] ? pos + 1 : e.key === SEQ[0] ? 1 : 0;
    if (pos === SEQ.length) {
      pos = 0;
      hazeToast("Konami! You found it.");
      confettiBurst();
    }
  });
})();

// widget delete button: adds an \u2715 to each toggleable widget's header
(function initWidgetDelete() {
  document.querySelectorAll("#widgets .widget h4").forEach((h4) => {
    const card = h4.closest(".widget");
    if (!card || card.id === "widget-music") return;
    const key = card.id.replace("widget-", "");
    if (!WIDGET_KEYS.includes(key)) return;
    const del = document.createElement("button");
    del.type = "button";
    del.className = "habit-del";
    del.innerHTML = "&#10005;";
    del.title = "Hide this widget";
    del.addEventListener("click", () => {
      saveSettings({ ["widget_" + key]: false });
      applyWidgets(loadSettings());
      hazeToast("Widget hidden \u2014 re-enable it in Settings");
    });
    h4.appendChild(del);
  });
})();

/* ================================================================
   shortcuts: surprise me, shuffle, custom pins
   ================================================================ */

const BOOKMARKS_KEY = "haze-bookmarks";

function loadBookmarks() {
  try {
    return JSON.parse(localStorage.getItem(BOOKMARKS_KEY) || "[]");
  } catch {
    return [];
  }
}

function renderCustomShortcuts() {
  const nav = $haze("shortcuts") || document.querySelector(".hzb-quick");
  if (!nav) return;
  nav.querySelectorAll("[data-custom]").forEach((el) => el.remove());
  for (const bm of loadBookmarks().filter((b) => b && b.url && b.pinned !== false)) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "hzb-quick-btn";
    btn.dataset.url = bm.url;
    btn.dataset.custom = "1";
    btn.title = bm.url;
    const ico = document.createElement("span");
    ico.className = "hzb-quick-ico";
    ico.setAttribute("aria-hidden", "true");
    ico.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M12 3.8l2.5 5.1 5.6.8-4.1 4 1 5.6-5-2.7-5 2.7 1-5.6-4.1-4 5.6-.8z"/></svg>';
    btn.append(ico, document.createTextNode(bm.label || bm.url));
    btn.addEventListener("click", (event) => {
      // the browser shell's delegated [data-url] handler already opened it
      if (event.defaultPrevented) return;
      if (window.hazeBrowser?.openUrl) window.hazeBrowser.openUrl(bm.url);
      else launch(bm.url).catch(() => {});
    });
    nav.appendChild(btn);
  }
}
renderCustomShortcuts();
window.addEventListener("haze:bookmarks-changed", renderCustomShortcuts);
window.hazeShortcuts = { render: renderCustomShortcuts, load: loadBookmarks };

function openRandomShortcut() {
  const pins = [...document.querySelectorAll("#shortcuts button[data-url], .hzb-quick button[data-url]")];
  if (!pins.length) return;
  const pick = pins[Math.floor(Math.random() * pins.length)];
  if (window.hazeBrowser?.openUrl) window.hazeBrowser.openUrl(pick.dataset.url);
  else launch(pick.dataset.url).catch(() => {});
}
$haze("shortcut-random")?.addEventListener("click", openRandomShortcut);

$haze("shortcut-shuffle")?.addEventListener("click", () => {
  const nav = $haze("shortcuts");
  const pins = [...nav.querySelectorAll("button")];
  for (let i = pins.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    nav.appendChild(pins[j]);
    [pins[i], pins[j]] = [pins[j], pins[i]];
  }
  hazeToast("Shortcuts shuffled");
});

$haze("shortcut-edit")?.addEventListener("click", () => {
  navItems.forEach((b) => b.classList.toggle("active", b.dataset.view === "settings"));
  views.forEach((v) => v.classList.toggle("active", v.dataset.viewSection === "settings"));
  $haze("bookmark-add-input")?.focus();
});

$haze("bookmark-add-btn")?.addEventListener("click", () => {
  const input = $haze("bookmark-add-input");
  let raw = (input?.value || "").trim();
  if (!raw) return;
  if (!/^https?:\/\//i.test(raw)) raw = "https://" + raw;
  let label = raw;
  try {
    label = new URL(raw).hostname.replace(/^www\./, "");
  } catch {}
  const pins = loadBookmarks();
  if (pins.some((p) => p.url === raw)) {
    hazeToast("Already pinned");
    return;
  }
  pins.push({ url: raw, label, title: label, folder: "", pinned: true, createdAt: Date.now() });
  try { localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(pins)); } catch {}
  input.value = "";
  renderCustomShortcuts();
  window.dispatchEvent(new CustomEvent("haze:bookmarks-changed"));
  hazeToast("Pinned " + label);
});

/* ================================================================
   browsing: open-in-new-tab, local history, new-tab page
   ================================================================ */

const HISTORY_KEY = "haze-history";
const newtabSelect = $haze("newtab-select");
const newtabUrl = $haze("newtab-url");

function loadHistory() {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
  } catch {
    return [];
  }
}

function recordHistory(url) {
  if (loadSettings().recordHistory === false) return;
  if (loadSettings().privateMode) return;
  try {
    const list = loadHistory().filter((h) => h.url !== url);
    list.unshift({ url, t: Date.now() });
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 300)));
    window.dispatchEvent(new CustomEvent("haze:history-changed"));
  } catch {}
}

const historyToggle = $haze("history-toggle");
if (historyToggle) {
  historyToggle.checked = loadSettings().recordHistory !== false;
  historyToggle.addEventListener("change", () => {
    saveSettings({ recordHistory: historyToggle.checked });
    hazeToast(historyToggle.checked ? "Local history on" : "Local history off");
    window.dispatchEvent(new CustomEvent("haze:history-changed"));
  });
}

function applyNewtab() {
  const mode = newtabSelect?.value || "home";
  if (newtabUrl) newtabUrl.hidden = mode !== "url";
}

newtabSelect?.addEventListener("change", () => {
  saveSettings({ newtab: newtabSelect.value });
  applyNewtab();
});
newtabUrl?.addEventListener("change", () => {
  saveSettings({ newtabUrl: newtabUrl.value.trim() });
  hazeToast("New-tab page saved");
});

// record proxied shortcut launches too
document.querySelectorAll(".shortcuts").forEach((nav) => {
  nav.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-url]");
    if (btn) recordHistory(btn.dataset.url);
  });
});

$haze("history-view-btn")?.addEventListener("click", () => {
  const list = loadHistory();
  const overlay = document.createElement("div");
  overlay.className = "haze-modal-overlay";
  const box = document.createElement("div");
  box.className = "haze-modal";
  const h = document.createElement("h3");
  h.textContent = "Local history";
  box.appendChild(h);
  if (!list.length) {
    const p = document.createElement("p");
    p.className = "muted";
    p.textContent = "Nothing recorded yet.";
    box.appendChild(p);
  } else {
    const ul = document.createElement("ul");
    for (const item of list.slice(0, 40)) {
      const li = document.createElement("li");
      const time = document.createElement("time");
      time.textContent = new Date(item.t).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
      const a = document.createElement("a");
      a.href = item.url;
      a.textContent = item.url.length > 46 ? item.url.slice(0, 45) + "\u2026" : item.url;
      a.style.color = "var(--text)";
      a.addEventListener("click", (e) => {
        e.preventDefault();
        overlay.remove();
        launch(item.url).catch(() => {});
      });
      li.append(time, a);
      ul.appendChild(li);
    }
    box.appendChild(ul);
  }
  const close = document.createElement("button");
  close.className = "ghost-btn modal-close";
  close.textContent = "Close";
  close.addEventListener("click", () => overlay.remove());
  box.appendChild(close);
  overlay.appendChild(box);
  document.body.appendChild(overlay);
});

$haze("history-clear-btn")?.addEventListener("click", async () => {
  if (await hazeConfirm("Clear all local history?")) {
    localStorage.removeItem(HISTORY_KEY);
    hazeToast("History cleared");
  }
});

// detect a fresh blank tab and turn it into the chosen new-tab page
(function initNewtabDetection() {
  if (window.location.search || window.location.hash) return;
  if (performance.navigation && performance.navigation.type === 1) return; // reload
  if (history.length > 2) return; // not a fresh tab
  const s = loadSettings();
  if (!s.newtab || s.newtab === "home") return;
  let dest = null;
  if (s.newtab === "url" && s.newtabUrl) dest = s.newtabUrl;
  if (dest) {
    if (!/^https?:\/\//i.test(dest)) dest = "https://" + dest;
    window.location.replace(dest);
  }
})();

/* haze gateway links removed — keep the older shared ?lid= links working */
(function hzLidOneload() {
  try {
    const lid = new URLSearchParams(location.search).get("lid");
    if (lid) {
      document.title = "haze \u2014 via " + lid;
      const greeting = document.getElementById("greeting");
      if (greeting && greeting.hidden) {
        greeting.textContent = "entered through " + lid;
        greeting.hidden = false;
      }
    }
  } catch (e) {}
})();
/* ================================================================
   browser shell — dock tiles, tab strip, chrome buttons
   ================================================================ */

(function initBrowserChrome() {
  if (window.hazeBrowser) return;
  const el = (id) => document.getElementById(id);
  const tabsEl = el("hzb-tabs");
  const page = el("hzb-page");
  const pageNote = el("hzb-page-note");
  const urlInput = el("hzb-url");
  const form = el("hzb-form");
  const backBtn = el("hzb-back");
  const fwdBtn = el("hzb-fwd");
  const reloadBtn = el("hzb-reload");
  const stopBtn = el("hzb-stop");
  const pageToolsBtn = el("hzb-page-tools");
  const findBar = el("hzb-find");
  const findInput = el("hzb-find-input");
  const findCount = el("hzb-find-count");
  const findPrevBtn = el("hzb-find-prev");
  const findNextBtn = el("hzb-find-next");
  const findCloseBtn = el("hzb-find-close");
  const SESSION_KEY = "haze-session-v1";
  const SESSION_MAX_TABS = 100;
  let sessionReady = false;
  let sessionRestoreStarted = false;
  let findState = { win: null, doc: null, ranges: [], index: -1, query: "" };
  let findDebounce = 0;
  let readerState = null;
  let pageMenu = null;
  let pageMenuAway = null;
  if (!tabsEl || !page) return;

  const KNOWN = {
    "youtube.com": "YouTube",
    "m.youtube.com": "YouTube",
    "discord.com": "Discord",
    "open.spotify.com": "Spotify",
    "spotify.com": "Spotify",
    "google.com": "Google",
    "www.google.com": "Google",
    "twitch.tv": "Twitch",
  };
  const VIEW_LABELS = {
    home: "New tab", apps: "Apps", lab: "Lab", games: "Games", music: "Music", movies: "Movies", ai: "AI",
    chat: "Chat", settings: "Settings", terminal: "Terminal", library: "Library",
  };

  const HAZE_VIEWS = {
    home: "home", newtab: "home", new: "home", start: "home",
    apps: "apps", app: "apps", lab: "lab", games: "games", music: "music", movies: "movies", cinema: "movies", film: "movies", films: "movies", ai: "ai",
    chat: "chat", settings: "settings", terminal: "terminal", library: "library",
  };

  let tabs = [];
  let activeId = null;
  let seq = 0;
  let freshTabId = null;
  let lastFrameTab = null;
  let embedFrame = null;
  let bridgeFrame = null;
  const closedTabs = [];
  let dragId = null;

  const hostOf = (url) => {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return "";
    }
  };
  const labelForUrl = (url) => {
    const host = hostOf(url);
    return KNOWN[host] || host || "New site";
  };
  const activeTab = () => tabs.find((t) => t.id === activeId) || null;
  const normalizeUrl = (value) => {
    try {
      return new URL(value).href;
    } catch {
      return String(value || "");
    }
  };
  const isYouTubeUrl = (url) => {
    const host = hostOf(url);
    return /(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be)$/i.test(host);
  };
  function youtubeIdFromHref(raw) {
    let text = String(raw || "");
    if (!text) return "";
    for (let i = 0; i < 3; i++) {
      try {
        const decoded = decodeURIComponent(text);
        if (decoded === text) break;
        text = decoded;
      } catch {
        break;
      }
    }
    if (!/(youtube\.com|youtube-nocookie\.com|youtu\.be)/i.test(text)) return "";
    const match = text.match(/(?:[?&]v=|\/embed\/|\/shorts\/|\/live\/|youtu\.be\/)([A-Za-z0-9_-]{6,})/i);
    return match ? match[1] : "";
  }
  const youtubeId = (url) => (isYouTubeUrl(url) ? youtubeIdFromHref(url) : "");
  function youtubeEmbedUrl(url) {
    const id = youtubeId(url);
    if (!id) return "";
    const params = new URLSearchParams({
      autoplay: "1",
      playsinline: "1",
      rel: "0",
      enablejsapi: "1",
      origin: location.origin,
    });
    return "https://www.youtube.com/embed/" + encodeURIComponent(id) + "?" + params.toString();
  }


  function makeTab(data) {
    const tab = {
      id: ++seq,
      kind: data.kind,
      view: data.view || null,
      url: data.url || "",
      label: data.label || "New tab",
      history: data.url ? [data.url] : [],
      at: data.url ? 0 : -1,
      loadedUrl: "",
      pinned: !!data.pinned,
    };
    tabs.push(tab);
    freshTabId = tab.id;
    return tab;
  }

  function note(text) {
    if (!pageNote) return;
    pageNote.textContent = text || "";
    pageNote.hidden = !text;
  }

  let loadTimer = 0;
  function setLoading(on) {
    document.body.classList.toggle("hzb-loading", !!on);
    if (stopBtn) stopBtn.hidden = !on;
    clearTimeout(loadTimer);
    if (on) loadTimer = setTimeout(() => setLoading(false), 12000);
  }

  function stopLoading() {
    setLoading(false);
    clearEmbed();
    hazeFindClose();
    hazeMenuClose();
    hazeReaderReset();
    try {
      activeFrame?.destroy?.();
    } catch {}
    document.getElementById("sj-frame")?.remove();
    activeFrame = null;
    lastFrameTab = null;
    const tab = activeTab();
    if (tab) tab.loadedUrl = "";
    note("Loading stopped.");
    hazeToast("Stopped loading");
  }

  function paintAddress(tab) {
    if (!urlInput) return;
    const internal = tab?.kind === "view";
    urlInput.value = internal ? "haze://" + (tab.view || "home") : (tab?.url || "");
    urlInput.placeholder = "Search or enter address";
    urlInput.classList.toggle("is-haze", internal);
  }

  function openHazeRoute(raw) {
    const route = String(raw || "")
      .replace(/^haze:\/\//i, "")
      .split(/[/?#]/)[0]
      .trim()
      .toLowerCase();
    if (route === "control") {
      window.hazeControl?.open?.();
      return true;
    }
    if (route === "cloak") {
      window.hazeCloak?.open?.();
      return true;
    }
    if (route === "bookmarks" || route === "history" || route === "downloads" || route === "reading") {
      if (window.hazeLibrary?.open) window.hazeLibrary.open(route);
      else go("library");
      return true;
    }
    const target = HAZE_VIEWS[route];
    if (target) {
      go(target);
      return true;
    }
    window.hazeOSBridge?.toast?.("Unknown haze:// route");
    go("apps");
    return true;
  }

  document.addEventListener("haze:surface", (event) => {
    if (!urlInput) return;
    if (event.detail?.open) {
      const name = event.detail.name || "control";
      urlInput.value = "haze://" + name;
      urlInput.classList.add("is-haze");
      urlInput.placeholder = "haze://" + name;
      return;
    }
    paintAddress(activeTab());
  });

  function buttonState() {
    const tab = activeTab();
    const canStep = tab?.kind === "url" && tab.history.length > 1;
    if (backBtn) backBtn.disabled = !canStep || tab.at <= 0;
    if (fwdBtn) fwdBtn.disabled = !canStep || tab.at >= tab.history.length - 1;
  }

  function paintTabs() {
    tabsEl.textContent = "";
    for (const tab of tabs) {
      const button = document.createElement("button");
      button.type = "button";
      const opening = tab.id === freshTabId;
      button.className =
        "hzb-tab" + (tab.id === activeId ? " is-active" : "") + (tab.pinned ? " is-pinned" : "") + (opening ? " is-opening" : "");
      if (opening) {
        const clear = () => button.classList.remove("is-opening");
        button.addEventListener("animationend", clear, { once: true });
        setTimeout(clear, 400);
      }
      button.dataset.tabId = String(tab.id);
      button.draggable = true;
      button.setAttribute("role", "tab");
      button.setAttribute("aria-selected", tab.id === activeId ? "true" : "false");
      button.title = tab.kind === "url" ? tab.url : tab.label;

      const icon = document.createElement("span");
      icon.className = "hzb-tab-icon";
      icon.setAttribute("aria-hidden", "true");
      if (tab.kind === "url") {
        icon.textContent = labelForUrl(tab.url).slice(0, 1).toUpperCase();
        let host = "";
        try {
          host = new URL(tab.url).hostname.replace(/^www\./, "");
        } catch {}
        if (host && loadSettings().loadFavicons !== false) {
          const img = document.createElement("img");
          img.alt = "";
          img.decoding = "async";
          img.referrerPolicy = "no-referrer";
          img.src = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`;
          img.addEventListener("error", () => img.remove(), { once: true });
          icon.appendChild(img);
        }
      } else {
        icon.textContent = tab.view === "home" ? "⌂" : (VIEW_LABELS[tab.view] || tab.label).slice(0, 1);
      }

      const name = document.createElement("span");
      name.className = "hzb-tab-name";
      name.textContent = tab.label;

      const close = document.createElement("span");
      close.className = "hzb-tab-x";
      close.setAttribute("role", "button");
      close.setAttribute("aria-label", "Close tab");
      close.textContent = "×";
      close.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        closeTab(tab.id);
      });

      button.append(icon, name, close);
      button.addEventListener("click", () => activate(tab.id));
      button.addEventListener("auxclick", (event) => {
        if (event.button === 1) {
          event.preventDefault();
          closeTab(tab.id);
        }
      });
      button.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        showTabMenu(tab.id, event.clientX, event.clientY);
      });
      button.addEventListener("dragstart", (event) => {
        dragId = tab.id;
        try {
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", String(tab.id));
        } catch {}
      });
      button.addEventListener("dragover", (event) => {
        if (dragId == null || dragId === tab.id) return;
        event.preventDefault();
        button.classList.add("drag-over");
      });
      button.addEventListener("dragleave", () => button.classList.remove("drag-over"));
      button.addEventListener("drop", (event) => {
        event.preventDefault();
        button.classList.remove("drag-over");
        if (dragId != null) moveTab(dragId, tab.id);
        dragId = null;
      });
      button.addEventListener("dragend", () => {
        dragId = null;
        tabsEl.querySelectorAll(".drag-over").forEach((el) => el.classList.remove("drag-over"));
      });
      tabsEl.appendChild(button);
    }
    freshTabId = null;
    buttonState();
    if (sessionReady) saveTabSession();
    document.dispatchEvent(new CustomEvent("haze:tabs-changed", { detail: { count: tabs.length } }));
    requestAnimationFrame(() => {
      tabsEl.querySelector(".is-active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  }

  function setBrowsing(on) {
    document.body.classList.toggle("hzb-browsing", on);
    page.hidden = !on;
  }

  function clearEmbed() {
    if (embedFrame) {
      try {
        embedFrame.remove();
      } catch {}
      embedFrame = null;
    }
    const proxy = document.getElementById("sj-frame");
    if (proxy) proxy.style.removeProperty("display");
  }

  function showYouTubeEmbed(tab) {
    const src = youtubeEmbedUrl(tab.url);
    const host = document.getElementById("hzb-frame-host");
    if (!src || !host) return false;
    setBrowsing(true);
    const proxy = document.getElementById("sj-frame");
    if (proxy) proxy.style.display = "none";
    if (embedFrame) embedFrame.remove();
    const frame = document.createElement("iframe");
    frame.id = "hzb-embed-frame";
    frame.title = "YouTube video";
    frame.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
    frame.allowFullscreen = true;
    frame.referrerPolicy = "strict-origin-when-cross-origin";
    frame.src = src;
    host.appendChild(frame);
    embedFrame = frame;
    note("");
    return true;
  }

  function installYouTubeLinkBridge() {
    const frame = document.getElementById("sj-frame");
    if (!frame || frame === bridgeFrame) return;
    bridgeFrame = frame;
    const attach = () => {
      let doc = null;
      try {
        doc = frame.contentDocument;
      } catch {}
      if (!doc) return;
      if (doc.__hzbYtBridge) return;
      doc.__hzbYtBridge = true;
      doc.addEventListener(
        "click",
        (event) => {
          const anchor = event.target.closest?.("a[href]");
          if (!anchor) return;
          const id =
            youtubeIdFromHref(anchor.href) ||
            youtubeIdFromHref(anchor.getAttribute("href"));
          if (!id) return;
          event.preventDefault();
          event.stopImmediatePropagation();
          const current = activeTab();
          const stayHere = current?.kind === "url" && isYouTubeUrl(current.url);
          openUrl("https://www.youtube.com/watch?v=" + encodeURIComponent(id), {
            current: stayHere,
          });
        },
        true
      );
    };
    frame.addEventListener("load", attach);
    attach();
  }

  function loadTab(tab, force) {
    if (!tab || tab.kind !== "url") return Promise.resolve();
    const video = youtubeId(tab.url);
    const hasCurrentVideo =
      video && embedFrame && lastFrameTab === tab.id && tab.loadedUrl === tab.url;
    if (!force && lastFrameTab === tab.id && tab.loadedUrl === tab.url && (!video || hasCurrentVideo)) {
      return Promise.resolve();
    }
    tab.loadedUrl = tab.url;
    lastFrameTab = tab.id;
    const externalEngine = PROXY_ENGINES[loadSettings().proxyEngine || "scramjet"]?.kind === "external";

    if (video) {
      note("Loading YouTube player…");
      setLoading(false);
      clearEmbed();
      if (!showYouTubeEmbed(tab)) {
        note("This YouTube video could not be opened.");
      }
      return Promise.resolve();
    }

    clearEmbed();
    setLoading(!externalEngine);
    note("Opening " + labelForUrl(tab.url) + "…");
    let pending;
    try {
      pending = launchRaw(tab.url);
      installYouTubeLinkBridge();
      const frameEl = document.getElementById("sj-frame");
      frameEl?.addEventListener("load", () => setLoading(false), { once: true });
      if (frameEl && !frameEl.dataset.hazePageGuard) {
        frameEl.dataset.hazePageGuard = "1";
        frameEl.addEventListener("load", () => {
          hazeFindClose();
          hazeMenuClose();
          hazeReaderReset();
        });
      }
    } catch (error) {
      setLoading(false);
      note("This page could not be opened. " + String(error));
      return Promise.reject(error);
    }
    return Promise.resolve(pending).then(
      () => {
        note("");
        if (externalEngine) setLoading(false);
      },
      (error) => {
        setLoading(false);
        console.error("haze: navigation failed", error);
        note("This page could not be opened. Check the proxy engine and try again.");
      }
    );
  }

  function showView(tab) {
    clearEmbed();
    hazeFindClose();
    hazeMenuClose();
    hazeReaderReset();
    lastFrameTab = null;
    setLoading(false);
    setBrowsing(false);
    document.body.classList.remove("hz-side-browse");
    note("");
    toggleView(tab.view);
    paintAddress(tab);
    document.title = tab.view === "home" ? "haze" : tab.label + " · haze";
    paintTabs();
    updateChromeState();
    document.dispatchEvent(new CustomEvent("haze:navigate", { detail: { kind: "view", view: tab.view } }));
  }

  function showUrl(tab) {
    setBrowsing(true);
    hazeFindClose();
    hazeMenuClose();
    hazeReaderReset();
    paintAddress(tab);
    document.title = tab.label + " · haze";
    paintTabs();
    updateChromeState();
    document.dispatchEvent(new CustomEvent("haze:navigate", { detail: { kind: "url", url: tab.url } }));
    return loadTab(tab, false);
  }

  function activate(id) {
    const tab = tabs.find((t) => t.id === id);
    if (!tab) return;
    activeId = tab.id;
    if (tab.kind === "view") showView(tab);
    else showUrl(tab);
  }

  function go(view) {
    window.hazeControl?.close?.();
    window.hazeCloak?.close?.();
    const target = hasView(view) ? view : "home";
    let tab = tabs.find((t) => t.kind === "view" && t.view === target);
    if (!tab) {
      tab = makeTab({ kind: "view", view: target, label: VIEW_LABELS[target] || target });
    }
    activeId = tab.id;
    showView(tab);
    window.hazeOSBridge?.closePalette?.();
  }

  function openUrl(input, options = {}) {
    const raw = String(input || "").trim();
    if (!raw) return Promise.resolve();
    if (/^haze:\/\//i.test(raw)) {
      openHazeRoute(raw);
      return Promise.resolve();
    }
    window.hazeControl?.close?.();
    window.hazeCloak?.close?.();
    let url = raw;
    if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) {
      url = window.search ? window.search(raw, searchEngine?.value) : "https://" + raw;
    }
    try {
      recordHistory(url);
    } catch {}
    const key = normalizeUrl(url);
    const current = activeTab();
    if (options.current && current?.kind === "url") {
      if (normalizeUrl(current.url) !== key) {
        current.url = url;
        current.label = labelForUrl(url);
        current.loadedUrl = "";
        current.history = current.history.slice(0, current.at + 1);
        current.history.push(url);
        current.at = current.history.length - 1;
      }
      activeId = current.id;
      return showUrl(current);
    }
    const existing = tabs.find(
      (tab) => tab.kind === "url" && normalizeUrl(tab.url) === key
    );
    if (existing) {
      activeId = existing.id;
      return showUrl(existing);
    }
    const tab = makeTab({ kind: "url", url, label: labelForUrl(url) });
    activeId = tab.id;
    return showUrl(tab);
  }

  function rememberClosed(tab) {
    if (!tab) return;
    closedTabs.push({
      kind: tab.kind,
      view: tab.view,
      url: tab.url,
      label: tab.label,
      pinned: tab.pinned,
    });
    if (closedTabs.length > 15) closedTabs.shift();
  }

  function closeTab(id) {
    const index = tabs.findIndex((t) => t.id === id);
    if (index < 0) return;
    const closing = tabs[index];
    const wasActive = closing.id === activeId;
    rememberClosed(closing);
    tabs.splice(index, 1);
    if (wasActive) {
      const next = tabs[index] || tabs[index - 1] || null;
      if (next) activate(next.id);
    }
    if (!tabs.length) {
      const tab = makeTab({ kind: "view", view: "home", label: "New tab" });
      activeId = tab.id;
      showView(tab);
    }
    paintTabs();
  }

  function closeOtherTabs(id) {
    const keep = tabs.find((t) => t.id === id);
    if (!keep) return;
    for (const tab of tabs) if (tab.id !== id) rememberClosed(tab);
    tabs = [keep];
    activeId = keep.id;
    if (keep.kind === "view") showView(keep);
    else showUrl(keep);
    paintTabs();
  }

  function duplicateTab(id) {
    const source = tabs.find((t) => t.id === id);
    if (!source) return null;
    const tab = makeTab({
      kind: source.kind,
      view: source.view,
      url: source.url,
      label: source.label,
      pinned: source.pinned,
    });
    activeId = tab.id;
    if (tab.kind === "view") showView(tab);
    else showUrl(tab);
    return tab.id;
  }

  function togglePin(id) {
    const tab = tabs.find((t) => t.id === id);
    if (!tab) return;
    tab.pinned = !tab.pinned;
    if (tab.pinned) {
      const index = tabs.indexOf(tab);
      tabs.splice(index, 1);
      tabs.unshift(tab);
    }
    hazeToast(tab.pinned ? "Tab pinned" : "Tab unpinned");
    paintTabs();
  }

  function moveTab(id, beforeId) {
    if (id == null || id === beforeId) return;
    const from = tabs.findIndex((t) => t.id === id);
    if (from < 0) return;
    const [tab] = tabs.splice(from, 1);
    const to = tabs.findIndex((t) => t.id === beforeId);
    tabs.splice(to < 0 ? tabs.length : to, 0, tab);
    paintTabs();
  }

  function restoreClosedTab() {
    const data = closedTabs.pop();
    if (!data) {
      hazeToast("No recently closed tabs");
      return null;
    }
    const tab = makeTab(data);
    activeId = tab.id;
    if (tab.kind === "view") showView(tab);
    else showUrl(tab);
    return tab.id;
  }

  let tabMenu = null;
  function closeTabMenu() {
    if (!tabMenu) return;
    tabMenu.remove();
    tabMenu = null;
  }

  function showTabMenu(id, x, y) {
    const tab = tabs.find((t) => t.id === id);
    if (!tab) return;
    closeTabMenu();
    const menu = document.createElement("div");
    menu.className = "hz-tab-menu";
    menu.setAttribute("role", "menu");
    const actions = [
      ["Activate", () => activate(tab.id)],
      [tab.pinned ? "Unpin tab" : "Pin tab", () => togglePin(tab.id)],
      ["Duplicate tab", () => duplicateTab(tab.id)],
      ["Reload tab", () => (tab.kind === "url" ? loadTab(tab, true) : location.reload())],
      ["Close other tabs", () => closeOtherTabs(tab.id)],
      ["Close tab", () => closeTab(tab.id), true],
    ];
    for (const [label, run, danger] of actions) {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "hz-tab-menu-item" + (danger ? " danger" : "");
      item.textContent = label;
      item.addEventListener("click", () => {
        closeTabMenu();
        run();
      });
      menu.appendChild(item);
    }
    menu.style.left = Math.max(6, Math.min(x, innerWidth - 190)) + "px";
    menu.style.top = Math.max(6, Math.min(y, innerHeight - 230)) + "px";
    document.body.appendChild(menu);
    tabMenu = menu;
    const away = (event) => {
      if (!menu.contains(event.target)) {
        closeTabMenu();
        document.removeEventListener("pointerdown", away, true);
      }
    };
    setTimeout(() => document.addEventListener("pointerdown", away, true), 0);
    menu.querySelector("button")?.focus({ preventScroll: true });
  }

  function step(direction) {
    const tab = activeTab();
    if (!tab || tab.kind !== "url") return;
    const at = tab.at + direction;
    if (at < 0 || at >= tab.history.length) return;
    tab.at = at;
    tab.url = tab.history[at];
    tab.label = labelForUrl(tab.url);
    tab.loadedUrl = "";
    return showUrl(tab);
  }

  /* ---- tab session restore ---- */

  function saveTabSession() {
    if (!sessionReady || loadSettings().restoreSession === false || loadSettings().privateMode) return;
    try {
      const activeIndex = tabs.findIndex((tab) => tab.id === activeId);
      const savedTabs = tabs.slice(0, SESSION_MAX_TABS);
      if (activeIndex >= savedTabs.length && savedTabs.length) {
        savedTabs[savedTabs.length - 1] = tabs[activeIndex];
      }
      const savedActive = activeIndex >= savedTabs.length ? savedTabs.length - 1 : Math.max(0, activeIndex);
      localStorage.setItem(
        SESSION_KEY,
        JSON.stringify({
          version: 1,
          active: savedActive,
          tabs: savedTabs.map((tab) => ({
            kind: tab.kind,
            view: tab.view,
            url: tab.url,
            label: tab.label,
            pinned: !!tab.pinned,
          })),
        })
      );
    } catch {}
  }

  function loadTabSession() {
    try {
      const data = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
      if (!data || !Array.isArray(data.tabs) || !data.tabs.length) return null;
      return {
        active: Number.isFinite(data.active) ? data.active : 0,
        tabs: data.tabs.slice(0, SESSION_MAX_TABS),
      };
    } catch {
      return null;
    }
  }

  function normalizeSavedTab(item) {
    if (!item || typeof item !== "object") return null;
    if (item.kind === "url" && /^https?:\/\//i.test(item.url || "")) {
      return { kind: "url", url: item.url, label: labelForUrl(item.url), pinned: !!item.pinned };
    }
    if (item.kind === "view" && HAZE_VIEWS[item.view]) {
      const view = HAZE_VIEWS[item.view];
      return { kind: "view", view, label: VIEW_LABELS[view] || view, pinned: !!item.pinned };
    }
    return null;
  }

  function bootTabSession(initialHome) {
    const saved = loadTabSession();
    if (!saved || loadSettings().restoreSession === false || loadSettings().privateMode) {
      sessionReady = true;
      saveTabSession();
      return;
    }
    const restore = () => {
      if (sessionRestoreStarted) return;
      sessionRestoreStarted = true;
      if (loadSettings().restoreSession === false) {
        sessionReady = true;
        return;
      }
      if (tabs.length !== 1 || tabs[0].id !== initialHome.id || tabs[0].kind !== "view") {
        sessionReady = true;
        saveTabSession();
        return;
      }
      const restored = saved.tabs.map(normalizeSavedTab).filter(Boolean);
      if (!restored.length) {
        sessionReady = true;
        saveTabSession();
        return;
      }
      tabs = [];
      for (const item of restored) makeTab(item);
      const activeIndex = Math.max(0, Math.min(saved.active, tabs.length - 1));
      activeId = tabs[activeIndex].id;
      sessionReady = true;
      const active = tabs.find((tab) => tab.id === activeId);
      if (active.kind === "view") showView(active);
      else showUrl(active);
      saveTabSession();
      hazeToast("Restored " + tabs.length + " tab" + (tabs.length === 1 ? "" : "s"), 2200);
    };
    if (window.$haze?.ready) setTimeout(restore, 0);
    else document.addEventListener("haze:proxy-ready", restore, { once: true });
  }

  /* ---- current page helpers ---- */

  function hazeFrameNow() {
    const tab = activeTab();
    if (!tab || tab.kind !== "url") return null;
    if (document.getElementById("hzb-embed-frame")) return null;
    const frame = document.getElementById("sj-frame");
    if (!frame || frame.style.display === "none") return null;
    return frame;
  }

  function hazeUrlNow(tab = activeTab()) {
    if (!tab || tab.kind !== "url") return "";
    try {
      const liveFrames = window.$haze?.controller?.frames;
      if (Array.isArray(liveFrames)) {
        const live = liveFrames.find((item) => item?.element?.id === "sj-frame") || liveFrames[liveFrames.length - 1];
        if (live?.url && /^https?:\/\//i.test(live.url)) return live.url;
      }
    } catch {}
    return tab.url || "";
  }

  function hazeTitleNow() {
    const frame = hazeFrameNow();
    try {
      const title = frame?.contentDocument?.title || "";
      if (title.trim()) return title.trim().slice(0, 140);
    } catch {}
    return "";
  }

  /* ---- find in page ---- */

  function hazeFindClear() {
    clearTimeout(findDebounce);
    findDebounce = 0;
    if (findState.win) {
      try { findState.win.CSS?.highlights?.delete("haze-find"); } catch {}
      try { findState.win.getSelection()?.removeAllRanges(); } catch {}
      try { findState.win.document.querySelector("style[data-haze-find]")?.remove(); } catch {}
    }
    findState = { win: null, doc: null, ranges: [], index: -1, query: "" };
  }

  function hazeFindCollect(win, doc, query) {
    const ranges = [];
    if (!doc.body || !query) return ranges;
    const needle = query.toLowerCase();
    const skipTags = /^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA|INPUT|SELECT|OPTION|IFRAME|CANVAS|TEMPLATE)$/i;
    const displayCache = new WeakMap();
    const segments = [];
    let current = null;
    const displayOf = (node) => {
      if (displayCache.has(node)) return displayCache.get(node);
      let display = "";
      try {
        display = win.getComputedStyle(node).display || "";
      } catch {}
      displayCache.set(node, display);
      return display;
    };
    const isBlock = (display) =>
      !!display && display !== "inline" && display !== "contents" && !/^inline-/.test(display);
    const addText = (node) => {
      const text = node.nodeValue || "";
      if (!text) return;
      if (!current) {
        current = { text: "", nodes: [] };
        segments.push(current);
      }
      const start = current.text.length;
      current.text += text;
      current.nodes.push({ node, start, end: start + text.length });
    };
    const stack = [{ node: doc.body, exit: false }];
    while (stack.length && ranges.length < 1000) {
      const item = stack.pop();
      const node = item.node;
      if (item.exit) {
        current = null;
        continue;
      }
      if (node.nodeType === 3) {
        addText(node);
        continue;
      }
      if (node.nodeType !== 1) continue;
      if (skipTags.test(node.tagName)) continue;
      if (node.hidden || node.getAttribute("aria-hidden") === "true") continue;
      const display = displayOf(node);
      if (display === "none") continue;
      if (node.tagName === "BR") {
        current = null;
        continue;
      }
      const block = isBlock(display);
      if (block) current = null;
      if (block) stack.push({ node, exit: true });
      for (let i = node.childNodes.length - 1; i >= 0; i -= 1) {
        stack.push({ node: node.childNodes[i], exit: false });
      }
    }
    for (const segment of segments) {
      if (ranges.length >= 1000) break;
      const lower = segment.text.toLowerCase();
      let from = 0;
      while (ranges.length < 1000) {
        const at = lower.indexOf(needle, from);
        if (at < 0) break;
        const end = at + query.length;
        const first = segment.nodes.find((entry) => at >= entry.start && at < entry.end);
        const last = segment.nodes.find((entry) => end > entry.start && end <= entry.end);
        if (first && last) {
          const range = doc.createRange();
          range.setStart(first.node, at - first.start);
          range.setEnd(last.node, end - last.start);
          ranges.push(range);
        }
        from = at + Math.max(1, query.length);
      }
    }
    try {
      if (ranges.length && win.Highlight && win.CSS?.highlights) {
        const style = doc.createElement("style");
        style.setAttribute("data-haze-find", "");
        style.textContent = "::highlight(haze-find){background:#ffd45e;color:#171208;}";
        (doc.head || doc.documentElement).appendChild(style);
        win.CSS.highlights.set("haze-find", new win.Highlight(...ranges));
      }
    } catch {}
    return ranges;
  }

  function hazeFindUpdate(current, total) {
    if (!findCount) return;
    findCount.textContent = total ? current + "/" + total : "0/0";
    findCount.classList.toggle("is-empty", total === 0 && !!findInput?.value.trim());
  }

  function hazeFindShow() {
    if (!findState.win || !findState.ranges.length) {
      hazeFindUpdate(0, 0);
      return;
    }
    if (findState.index < 0) findState.index = 0;
    const range = findState.ranges[findState.index];
    try {
      const selection = findState.win.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      range.startContainer.parentElement?.scrollIntoView({ block: "center", inline: "nearest" });
    } catch {}
    hazeFindUpdate(findState.index + 1, findState.ranges.length);
  }

  function hazeFindRun(step = 0) {
    if (!findInput) return;
    clearTimeout(findDebounce);
    findDebounce = 0;
    const query = findInput.value.trim();
    if (!query) {
      hazeFindClear();
      hazeFindUpdate(0, 0);
      return;
    }
    const frame = hazeFrameNow();
    if (!frame) {
      hazeFindClear();
      hazeFindUpdate(0, 0);
      return;
    }
    let win = null;
    let doc = null;
    try {
      win = frame.contentWindow;
      doc = frame.contentDocument;
    } catch {}
    if (!win || !doc) {
      hazeFindClear();
      hazeFindUpdate(0, 0);
      return;
    }
    if (findState.doc !== doc || findState.query !== query) {
      hazeFindClear();
      findState = { win, doc, ranges: hazeFindCollect(win, doc, query), index: 0, query };
    }
    if (!findState.ranges.length) {
      hazeFindUpdate(0, 0);
      return;
    }
    if (step) findState.index = (findState.index + step + findState.ranges.length) % findState.ranges.length;
    hazeFindShow();
  }

  function hazeFindOpen() {
    if (!findBar || !findInput) return;
    if (!hazeFrameNow()) {
      hazeToast("Open a page to find text in it");
      return;
    }
    hazeMenuClose();
    findBar.hidden = false;
    findInput.focus();
    findInput.select();
    if (findInput.value.trim()) hazeFindRun(0);
  }

  function hazeFindClose() {
    if (!findBar) return;
    hazeFindClear();
    findBar.hidden = true;
    hazeFindUpdate(0, 0);
    findInput?.blur();
  }

  /* ---- reading view ---- */

  function hazeReaderReset() {
    if (!readerState) return;
    try {
      readerState.doc.getElementById("haze-reader-style")?.remove();
      readerState.doc.documentElement.classList.remove("haze-reader");
    } catch {}
    readerState = null;
  }

  function hazeReaderOn() {
    const frame = hazeFrameNow();
    try {
      return !!frame?.contentDocument?.getElementById("haze-reader-style");
    } catch {
      return false;
    }
  }

  function hazeReaderToggle() {
    const frame = hazeFrameNow();
    if (!frame) {
      hazeToast("Open a page to use reading view");
      return;
    }
    let doc;
    try {
      doc = frame.contentDocument;
    } catch {}
    if (!doc || !doc.body) {
      hazeToast("Reading view is not available on this page");
      return;
    }
    const current = doc.getElementById("haze-reader-style");
    if (current) {
      current.remove();
      doc.documentElement.classList.remove("haze-reader");
      readerState = null;
      hazeToast("Reading view off");
      hazeMenuClose();
      return;
    }
    if ((doc.body.innerText || "").trim().length < 200) {
      hazeToast("This page has no article text to read");
      return;
    }
    const style = doc.createElement("style");
    const rcs = getComputedStyle(document.documentElement);
    const rv = (name, fallback) => rcs.getPropertyValue(name).trim() || fallback;
    const rBg = rv("--bg", "#f5f5f7");
    const rText = rv("--text", "#1d1d1f");
    const rAccent = rv("--accent", "#0071e3");
    style.id = "haze-reader-style";
    style.textContent = [
      "html.haze-reader { background: " + rBg + " !important; }",
      "html.haze-reader body { max-width: 44rem !important; margin: 0 auto !important; padding: 3rem 1.25rem 5rem !important; background: " + rBg + " !important; color: " + rText + " !important; font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', sans-serif !important; font-size: 18px !important; line-height: 1.75 !important; -webkit-font-smoothing: antialiased; }",
      "html.haze-reader body > header, html.haze-reader body > nav, html.haze-reader body > footer, html.haze-reader body > aside, html.haze-reader [role='banner'], html.haze-reader [role='navigation'], html.haze-reader [role='contentinfo'], html.haze-reader .sidebar, html.haze-reader .site-header, html.haze-reader .site-footer, html.haze-reader .global-nav, html.haze-reader #mw-panel, html.haze-reader .vector-sidebar, html.haze-reader .vector-header, html.haze-reader #footer, html.haze-reader .ad, html.haze-reader .ads, html.haze-reader .advert, html.haze-reader .cookie-banner, html.haze-reader .newsletter { display: none !important; }",
      "html.haze-reader h1, html.haze-reader h2, html.haze-reader h3, html.haze-reader h4 { color: " + rText + " !important; line-height: 1.25 !important; letter-spacing: -0.02em !important; }",
      "html.haze-reader p, html.haze-reader li, html.haze-reader blockquote, html.haze-reader dd { font-size: 1.02rem !important; line-height: 1.75 !important; }",
      "html.haze-reader a { color: " + rAccent + " !important; }",
      "html.haze-reader img, html.haze-reader video { max-width: 100% !important; height: auto !important; }",
      "html.haze-reader pre, html.haze-reader code { white-space: pre-wrap !important; overflow-wrap: anywhere !important; }",
      "html.haze-reader ::selection { background: color-mix(in srgb, " + rAccent + " 22%, transparent) !important; color: " + rText + " !important; }",
    ].join("\n");
    (doc.head || doc.documentElement).appendChild(style);
    doc.documentElement.classList.add("haze-reader");
    readerState = { doc };
    hazeToast("Reading view on");
    hazeMenuClose();
  }

  /* ---- page tools menu ---- */

  function hazeMenuClose() {
    if (!pageMenu) return;
    pageMenu.remove();
    pageMenu = null;
    pageToolsBtn?.setAttribute("aria-expanded", "false");
    if (pageMenuAway) {
      document.removeEventListener("pointerdown", pageMenuAway, true);
      pageMenuAway = null;
    }
  }

  function hazeMenuItem(label, key, checked, run) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "hz-tab-menu-item hz-page-menu-item";
    item.setAttribute("role", "menuitem");
    const text = document.createElement("span");
    text.textContent = label;
    item.appendChild(text);
    if (checked) {
      const mark = document.createElement("span");
      mark.className = "hz-page-menu-check";
      mark.textContent = "✓";
      item.appendChild(mark);
    } else if (key) {
      const kbd = document.createElement("span");
      kbd.className = "hz-page-menu-key";
      kbd.textContent = key;
      item.appendChild(kbd);
    }
    item.addEventListener("click", () => {
      hazeMenuClose();
      run();
    });
    return item;
  }

  async function hazeCopy(text) {
    try {
      await navigator.clipboard.writeText(text);
      hazeToast("Copied to clipboard");
    } catch {
      hazeToast("Copy failed — select the address bar instead");
    }
  }

  function hazeMenuToggle() {
    if (pageMenu) {
      hazeMenuClose();
      return;
    }
    const tab = activeTab();
    if (!tab || tab.kind !== "url" || !hazeFrameNow()) {
      hazeToast("Open a page first");
      return;
    }
    const url = hazeUrlNow(tab);
    const title = hazeTitleNow() || tab.label || labelForUrl(url);
    const saved = !!window.hazeLibrary?.reading?.has?.(url);
    const menu = document.createElement("div");
    menu.className = "hz-tab-menu hz-page-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", "Page tools");
    const saveItem = hazeMenuItem(saved ? "Remove from reading list" : "Save to reading list", "", saved, () => {
      const reading = window.hazeLibrary?.reading;
      if (!reading?.toggle) {
        hazeToast("Reading list is still loading");
        return;
      }
      reading.toggle(url, title);
    });
    saveItem.setAttribute("role", "menuitemcheckbox");
    saveItem.setAttribute("aria-checked", saved ? "true" : "false");
    menu.append(
      hazeMenuItem("Find in page", "Ctrl+F", false, hazeFindOpen),
      hazeMenuItem(hazeReaderOn() ? "Exit reading view" : "Reading view", "", false, hazeReaderToggle),
      saveItem,
      hazeMenuItem("Inspect element", "", false, () => window.hazeInspect?.open?.())
    );
    const sep = document.createElement("div");
    sep.className = "hz-page-menu-sep";
    menu.appendChild(sep);
    menu.append(
      hazeMenuItem("Copy page link", "", false, () => hazeCopy(url)),
      hazeMenuItem("Copy title and link", "", false, () => hazeCopy(title + "\n" + url))
    );
    const rect = pageToolsBtn?.getBoundingClientRect();
    if (rect) {
      menu.style.top = Math.round(rect.bottom + 6) + "px";
      menu.style.left = Math.round(Math.max(8, Math.min(rect.left, innerWidth - 248))) + "px";
    }
    document.body.appendChild(menu);
    pageMenu = menu;
    pageToolsBtn?.setAttribute("aria-expanded", "true");
    menu.addEventListener("keydown", (event) => {
      const items = Array.from(menu.querySelectorAll(".hz-page-menu-item"));
      const index = items.indexOf(document.activeElement);
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        items[(index + step + items.length) % items.length]?.focus({ preventScroll: true });
      } else if (event.key === "Home" || event.key === "End") {
        event.preventDefault();
        (event.key === "Home" ? items[0] : items[items.length - 1])?.focus({ preventScroll: true });
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        hazeMenuClose();
        pageToolsBtn?.focus({ preventScroll: true });
      } else if (event.key === "Tab") {
        hazeMenuClose();
        pageToolsBtn?.focus({ preventScroll: true });
      }
    });
    menu.querySelector(".hz-page-menu-item")?.focus({ preventScroll: true });
    setTimeout(() => {
      if (!pageMenu) return;
      pageMenuAway = (event) => {
        if (!menu.contains(event.target) && !pageToolsBtn?.contains(event.target)) hazeMenuClose();
      };
      document.addEventListener("pointerdown", pageMenuAway, true);
    }, 0);
  }

  function navigateAddress() {
    const raw = (urlInput?.value || "").trim();
    if (!raw) return;
    if (/^haze:\/\//i.test(raw)) {
      openHazeRoute(raw);
      return;
    }
    const current = activeTab();
    if (current?.kind === "url") {
      openUrl(raw, { current: true });
    } else {
      openUrl(raw);
    }
  }

  function updateChromeState() {
    buttonState();
  }

  /* Every new tab replays the opening sequence: drop the classes, force a
     reflow, add them back. The classes stay on afterwards and the CSS uses
     backwards fill, so nothing overrides hover or focus styles once done. */
  function animateNewTabPage() {
    const stage = document.querySelector(".view-home .home-stage");
    if (!stage) return;
    const fx = document.getElementById("hz-newtab-fx");
    stage.classList.remove("is-opening");
    fx?.classList.remove("is-open");
    void stage.offsetWidth;
    stage.classList.add("is-opening");
    fx?.classList.add("is-open");
  }

  function newTab() {
    const tab = makeTab({ kind: "view", view: "home", label: "New tab" });
    activeId = tab.id;
    showView(tab);
    animateNewTabPage();
    setTimeout(() => {
      urlInput?.focus();
      urlInput?.select();
    }, 30);
  }

  /* ---- browser chrome wiring ---- */

  el("hzb-new")?.addEventListener("click", newTab);
  el("hzb-brand")?.addEventListener("click", newTab);
  el("hzb-home")?.addEventListener("click", newTab);
  backBtn?.addEventListener("click", () => step(-1));
  fwdBtn?.addEventListener("click", () => step(1));
  reloadBtn?.addEventListener("click", () => {
    const tab = activeTab();
    if (tab?.kind === "url") loadTab(tab, true);
    else location.reload();
  });
  stopBtn?.addEventListener("click", (event) => {
    event.preventDefault();
    stopLoading();
  });
  el("hzb-settings")?.addEventListener("click", () => go("settings"));
  el("hzb-apps")?.addEventListener("click", () => go("apps"));
  el("hzb-theme")?.addEventListener("click", () => {
    const current = document.documentElement.dataset.theme || DEFAULT_THEME;
    const light = current === "haze" || current === "cream" || current === DEFAULT_THEME || current === "minimal";
    applyTheme(light ? DARK_THEME : DEFAULT_THEME);
  });
  /* the start-page search box has its own input; navigateAddress() reads the
     chrome address bar (#hzb-url), which is why Enter here used to do nothing */
  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    const raw = (address?.value || "").trim();
    if (!raw) {
      urlInput?.focus();
      return;
    }
    if (/^haze:\/\//i.test(raw)) {
      openHazeRoute(raw);
      return;
    }
    openUrl(raw);
  });
  urlInput?.addEventListener("focus", () => {
    /* Chrome-like behaviour: clicking the address bar starts a fresh address,
       instead of appending to haze://home or the current URL. Select synchronously
       so the very first typed character already replaces the old value. */
    urlInput.select();
  });
  urlInput?.addEventListener("pointerdown", (event) => {
    if (document.activeElement === urlInput) return;
    event.preventDefault();
    urlInput.focus();
    urlInput.select();
  });
  urlInput?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    navigateAddress();
  });

  document.addEventListener(
    "click",
    (event) => {
      const site = event.target.closest?.("[data-url]");
      if (site && document.body.contains(site)) {
        event.preventDefault();
        openUrl(site.dataset.url);
        return;
      }
      const nav = event.target.closest?.(".nav-item[data-view]");
      if (nav) {
        event.preventDefault();
        go(nav.dataset.view);
      }
    },
    true
  );

  window.hazeGo = go;
  window.hazeLaunch = (url) => openUrl(url);
  window.hazeBrowser = {
    openUrl,
    go,
    newTab,
    activate,
    closeTab,
    closeOtherTabs,
    duplicateTab,
    togglePin,
    moveTab,
    step,
    restoreClosed: restoreClosedTab,
    reload: () => {
      const tab = activeTab();
      if (tab?.kind === "url") loadTab(tab, true);
      else location.reload();
    },
    stop: stopLoading,
    loading: () => document.body.classList.contains("hzb-loading"),
    find: hazeFindOpen,
    reader: hazeReaderToggle,
    pageTools: hazeMenuToggle,
    currentUrl: () => hazeUrlNow(activeTab()),
    saveSession: saveTabSession,
    active: () => activeTab(),
    tabs: () =>
      tabs.map((t) => ({
        id: t.id,
        kind: t.kind,
        view: t.view,
        url: t.url,
        label: t.label,
        pinned: t.pinned,
      })),
    closedTabs: () => closedTabs.slice(),
  };

  findInput?.addEventListener("input", () => {
    clearTimeout(findDebounce);
    findDebounce = setTimeout(() => hazeFindRun(0), 90);
  });
  findInput?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      hazeFindRun(event.shiftKey ? -1 : 1);
    } else if (event.key === "Escape") {
      event.preventDefault();
      hazeFindClose();
    }
  });
  findPrevBtn?.addEventListener("click", () => hazeFindRun(-1));
  findNextBtn?.addEventListener("click", () => hazeFindRun(1));
  findCloseBtn?.addEventListener("click", hazeFindClose);
  pageToolsBtn?.addEventListener("click", (event) => {
    event.preventDefault();
    hazeMenuToggle();
  });
  document.addEventListener("keydown", (event) => {
    const palette = document.getElementById("palette-overlay");
    if (palette && !palette.hidden) return;
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "f") {
      if (activeTab()?.kind !== "url") return;
      event.preventDefault();
      hazeFindOpen();
    } else if (event.key === "Escape") {
      if (findBar && !findBar.hidden) {
        event.preventDefault();
        hazeFindClose();
      } else if (pageMenu) {
        event.preventDefault();
        hazeMenuClose();
      }
    }
  });
  window.addEventListener("beforeunload", saveTabSession);

  const restoreToggle = el("restore-session-toggle");
  if (restoreToggle) {
    restoreToggle.checked = loadSettings().restoreSession !== false;
    restoreToggle.addEventListener("change", () => {
      saveSettings({ restoreSession: restoreToggle.checked });
      if (!restoreToggle.checked) {
        try { localStorage.removeItem(SESSION_KEY); } catch {}
        hazeToast("Haze will start with a clean tab");
      } else {
        saveTabSession();
        hazeToast("Haze will reopen your tabs");
      }
    });
  }

  const home = makeTab({ kind: "view", view: "home", label: "New tab" });
  activeId = home.id;
  showView(home);
  bootTabSession(home);
})();

/* settings bridge — lets the settings centre, library and control panel drive
   the same persisted store and live shell without duplicating module state */
window.hazeTheme = {
  list: THEMES,
  default: DEFAULT_THEME,
  dark: DARK_THEME,
  apply: applyTheme,
  current: () => document.documentElement.dataset.theme || DEFAULT_THEME,
};

window.hazeSettingsBridge = {
  get: loadSettings,
  set: saveSettings,
  toast: hazeToast,
  applyTheme,
  themes: THEMES,
  applyEngine,
  engines: ENGINES,
  recordHistory,
  loadHistory,
  loadBookmarks,
  saveBookmarks(list) {
    try {
      localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(list));
    } catch {}
    renderCustomShortcuts();
    window.dispatchEvent(new CustomEvent("haze:bookmarks-changed"));
  },
};

/* haze os bridge — lets os.js (loaded next) drive the shell without touching module scope */
window.hazeOSBridge = {
  openPalette: paletteOpen,
  closePalette: paletteClose,
  go: (view) => (window.hazeGo ? window.hazeGo(view) : toggleView(view)),
  toast: hazeToast,
};

/* restored home chrome — dock navigation and live active state */
(() => {
  const browser = window.hazeBrowser;
  if (!browser) return;

  const viewButtons = [...document.querySelectorAll(".hz-dock [data-dock-view]")];
  const paint = () => {
    const active = browser.active?.();
    const view = active?.kind === "view" ? active.view : "";
    viewButtons.forEach((button) => {
      const on = button.dataset.dockView === view;
      button.classList.toggle("active", on);
      if (on) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
  };

  viewButtons.forEach((button) => {
    button.addEventListener("click", (event) => {
      event.preventDefault();
      browser.go(button.dataset.dockView);
      paint();
    });
  });

  document.getElementById("hz-dock-start")?.addEventListener("click", (event) => {
    event.preventDefault();
    browser.newTab();
    paint();
  });

  document.getElementById("hz-dock-control")?.addEventListener("click", (event) => {
    event.preventDefault();
    window.hazeControl?.toggle?.();
  });

  document.addEventListener("haze:surface", (event) => {
    if (event.detail?.name !== "control") return;
    document.getElementById("hz-dock-control")?.classList.toggle("active", !!event.detail.open);
  });

  window.addEventListener("focus", paint);
  document.addEventListener("click", () => requestAnimationFrame(paint), true);
  setInterval(paint, 1200);
  paint();
})();

/* ================================================================
   apps library - native haze://apps surface
   ================================================================ */

(() => {
  const grid = document.getElementById("haze-apps-grid");
  if (!grid) return;
  const library = grid.closest(".view-apps");
  const search = document.getElementById("haze-apps-search");
  const empty = document.getElementById("haze-apps-empty");
  const count = document.getElementById("haze-apps-count");
  const filters = [...document.querySelectorAll("[data-app-filter]")];
  const pinnedSection = document.getElementById("haze-apps-pinned-section");
  const pinnedGrid = document.getElementById("haze-apps-pinned-grid");
  const pinnedCount = document.getElementById("haze-apps-pinned-count");
  const recentsSection = document.getElementById("haze-apps-recents-section");
  const recentsGrid = document.getElementById("haze-apps-recents-grid");
  const recentsClear = document.getElementById("haze-apps-recents-clear");

  /* The Apps page shows the UseInterstellar/Interstellar app library
     (web-apps.js) plus custom apps the user adds. Built-in views like Home,
     Lab, Games and Settings stay in the sidebar and palette. */
  const CUSTOM_KEY = "haze-custom-apps-v1";
  const seenAppIds = new Set();
  const APPS = [];
  function readCustomApps() {
    try {
      const stored = JSON.parse(localStorage.getItem(CUSTOM_KEY) || "[]");
      if (!Array.isArray(stored)) return [];
      return stored.filter((app) => app && app.id && app.name && app.url);
    } catch {
      return [];
    }
  }
  let customApps = readCustomApps();
  const catalogueApps = Array.isArray(window.HAZE_WEB_APPS) ? window.HAZE_WEB_APPS : [];
  for (const app of [...catalogueApps, ...customApps]) {
    if (!app || app.hidden || !app.id || seenAppIds.has(app.id)) continue;
    if (!app.url && !app.view && app.kind !== "create" && !app.error) continue;
    seenAppIds.add(app.id);
    APPS.push(app);
  }

  const appById = new Map(APPS.map((app) => [app.id, app]));
  const PIN_KEY = "haze-app-pins-v1";
  const RECENT_KEY = "haze-app-recents-v1";
  const MAX_RECENTS = 6;
  const PIN_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 2.6 5.4 5.9.8-4.3 4.2 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.2l5.9-.8Z"/></svg>';

  let activeFilter = "all";
  let query = "";

  function readStoredIds(key, limit) {
    try {
      const value = JSON.parse(localStorage.getItem(key) || "[]");
      if (!Array.isArray(value)) return [];
      const seen = new Set();
      const ids = [];
      for (const raw of value) {
        if (typeof raw !== "string" || !appById.has(raw) || seen.has(raw)) continue;
        seen.add(raw);
        ids.push(raw);
        if (ids.length >= limit) break;
      }
      return ids;
    } catch {
      return [];
    }
  }

  function saveIds(key, ids) {
    try {
      localStorage.setItem(key, JSON.stringify(ids));
    } catch {}
  }

  let pins = readStoredIds(PIN_KEY, APPS.length);
  let recents = readStoredIds(RECENT_KEY, MAX_RECENTS);

  const escapeHtml = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));

  function routeFor(app) {
    if (app.view) return "haze://" + app.view;
    if (app.kind === "web") return "web app";
    if (app.kind === "create") return "custom app";
    if (app.kind === "tools") return "haze://" + app.action;
    return "haze://" + app.view;
  }

  function appMatches(app) {
    if (activeFilter !== "all" && !(app.groups || []).includes(activeFilter)) return false;
    const needle = query.trim().toLowerCase();
    if (!needle) return true;
    const haystack = (app.name + " " + (app.desc || "") + " " + routeFor(app)).toLowerCase();
    return haystack.includes(needle);
  }

  function createCard(app, source) {
    const isPinned = pins.includes(app.id);
    const off = !!app.error && !app.url;
    const card = document.createElement("article");
    card.className = "haze-app" + (isPinned ? " is-pinned" : "") + (off ? " is-off" : "");
    card.dataset.app = app.id;
    card.dataset.source = source;

    const open = document.createElement("button");
    open.type = "button";
    open.className = "haze-app-open";
    open.dataset.appOpen = app.id;
    open.setAttribute("aria-label", off ? app.name + " — not working right now" : "Open " + app.name + " — " + routeFor(app));
    const icon = app.icon
      ? '<span class="haze-app-icon has-icon" data-icon="' + escapeHtml(app.icon) + '" aria-hidden="true"></span>'
      : '<span class="haze-app-icon tone-' + escapeHtml(app.tone || "slate") + '" aria-hidden="true">' + escapeHtml(app.glyph || "↗") + "</span>";
    open.innerHTML =
      icon +
      '<span class="haze-app-copy"><b>' + escapeHtml(app.name) + "</b><small>" + escapeHtml(app.desc || "") + '</small><code>' + escapeHtml(routeFor(app)) + "</code></span>" +
      '<span class="haze-app-go" aria-hidden="true">&#8599;</span>';

    const pin = document.createElement("button");
    pin.type = "button";
    pin.className = "haze-app-pin";
    pin.dataset.pinApp = app.id;
    pin.setAttribute("aria-pressed", String(isPinned));
    pin.setAttribute("aria-label", (isPinned ? "Unpin " : "Pin ") + app.name);
    pin.title = isPinned ? "Unpin " + app.name : "Pin " + app.name;
    pin.innerHTML = PIN_ICON;

    card.append(open, pin);
    return card;
  }

  function paintSection(section, target, apps, source) {
    const show = apps.length > 0;
    section.hidden = !show;
    target.textContent = "";
    if (!show) return;
    const fragment = document.createDocumentFragment();
    for (const app of apps) fragment.appendChild(createCard(app, source));
    target.appendChild(fragment);
  }

  function render() {
    const visible = APPS.filter(appMatches);
    const pinnedApps = pins.map((id) => appById.get(id)).filter(Boolean).filter(appMatches);
    const recentApps = recents.map((id) => appById.get(id)).filter(Boolean).filter(appMatches);

    paintSection(pinnedSection, pinnedGrid, pinnedApps, "pinned");
    if (pinnedCount) pinnedCount.textContent = String(pinnedApps.length);
    paintSection(recentsSection, recentsGrid, recentApps, "recent");

    grid.textContent = "";
    for (const app of visible) grid.appendChild(createCard(app, "all"));
    if (count) count.textContent = String(visible.length);
    if (empty) empty.hidden = visible.length > 0;

    filters.forEach((button) => {
      const on = button.dataset.appFilter === activeFilter;
      button.classList.toggle("active", on);
      button.setAttribute("aria-selected", String(on));
    });
  }

  function recordRecent(id) {
    if (!appById.has(id)) return;
    const next = [id, ...recents.filter((item) => item !== id)].slice(0, MAX_RECENTS);
    if (next.length === recents.length && next.every((item, index) => item === recents[index])) return;
    recents = next;
    saveIds(RECENT_KEY, recents);
    render();
  }

  function togglePin(id) {
    if (!appById.has(id)) return;
    pins = pins.includes(id) ? pins.filter((item) => item !== id) : [...pins, id];
    saveIds(PIN_KEY, pins);
    render();
    library?.querySelector('[data-pin-app="' + id + '"]')?.focus({ preventScroll: true });
  }

  function saveCustomApps() {
    try {
      localStorage.setItem(CUSTOM_KEY, JSON.stringify(customApps));
    } catch {}
  }

  /* The Interstellar "Create Custom App" tile: ask for a name and a link, then
     add the app to the list and pin it. Custom apps stay in this browser. */
  function createCustomApp() {
    const title = (window.prompt("App name:") || "").trim();
    if (!title) return;
    let url = (window.prompt("App link (for example https://example.com):") || "").trim();
    if (!url) return;
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = "https://" + url;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("bad link");
    } catch {
      hazeToast("That link is not valid.");
      return;
    }
    const app = {
      id: "custom-" + Date.now().toString(36),
      name: "[Custom] " + title,
      kind: "web",
      url,
      icon: "custom",
      glyph: "＋",
      tone: "cyan",
      desc: "Your custom app.",
      groups: ["tools"],
      custom: true,
    };
    customApps.push(app);
    saveCustomApps();
    APPS.push(app);
    appById.set(app.id, app);
    seenAppIds.add(app.id);
    pins = [app.id, ...pins.filter((item) => item !== app.id)];
    saveIds(PIN_KEY, pins);
    // show the new tile right away, even if a filter or search hid it
    activeFilter = "all";
    query = "";
    if (search) search.value = "";
    render();
    hazeToast(app.name + " added to Pinned");
  }

  function launchApp(app) {
    if (!app) return;
    if (app.kind === "create") {
      createCustomApp();
      return;
    }
    if (app.error && !app.url) {
      hazeToast(app.note || app.name + " is not working in the proxy right now.", 4200);
      return;
    }
    if (app.note) hazeToast(app.note, 5200);
    recordRecent(app.id);
    if (app.view) {
      window.hazeBrowser?.go?.(app.view);
      return;
    }
    if (app.kind === "web") {
      window.hazeBrowser?.openUrl?.(app.url);
      return;
    }
    if (app.action === "control") {
      window.hazeControl?.open?.();
      return;
    }
    if (app.action === "cloak") {
      window.hazeCloak?.open?.();
      return;
    }
    if (app.view) window.hazeBrowser?.go?.(app.view);
  }

  library?.addEventListener("click", (event) => {
    const pinButton = event.target.closest?.("[data-pin-app]");
    if (pinButton) {
      event.preventDefault();
      event.stopPropagation();
      togglePin(pinButton.dataset.pinApp);
      return;
    }
    const openButton = event.target.closest?.("[data-app-open]");
    if (!openButton) return;
    event.preventDefault();
    launchApp(appById.get(openButton.dataset.appOpen));
  });

  filters.forEach((button) => {
    button.addEventListener("click", () => {
      activeFilter = button.dataset.appFilter || "all";
      render();
    });
  });

  search?.addEventListener("input", () => {
    query = search.value;
    render();
  });

  recentsClear?.addEventListener("click", () => {
    recents = [];
    try {
      localStorage.removeItem(RECENT_KEY);
    } catch {}
    render();
    search?.focus({ preventScroll: true });
  });

  document.addEventListener("haze:navigate", (event) => {
    const detail = event.detail;
    if (detail?.kind !== "view" || !detail.view || detail.view === "apps") return;
    recordRecent(detail.view);
  });

  document.addEventListener("haze:surface", (event) => {
    if (!event.detail?.open) return;
    const name = event.detail.name;
    if (name === "control" || name === "cloak") recordRecent(name);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
    const tag = event.target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || event.target?.isContentEditable) return;
    if (window.hazeBrowser?.active?.()?.view !== "apps") return;
    event.preventDefault();
    search?.focus();
  });

  render();
})();

/* the UI booted; a served single-file copy uses this to skip its local screen
   (the proxy engine scripts load after first paint, so they are not checked here) */
window.__HAZE_APP_LOADED__ = true;
