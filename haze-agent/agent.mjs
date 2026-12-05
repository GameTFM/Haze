#!/usr/bin/env node
/**
 * Haze laptop bridge — a deliberately small local action server.
 *
 * It binds to loopback, requires a bearer token, checks the browser origin,
 * and can only open URLs, a fixed set of apps/folders, or lock the screen.
 * It never runs a shell, reads arbitrary files, or controls the mouse/keyboard.
 */
import http from "node:http";
import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const PORT = Number.parseInt(process.env.HAZE_BRIDGE_PORT || "8799", 10);
const TOKEN = process.env.HAZE_BRIDGE_TOKEN || crypto.randomBytes(24).toString("base64url");
const DRY = process.env.HAZE_BRIDGE_DRY_RUN === "1";
const ORIGINS = new Set(
  (
    process.env.HAZE_BRIDGE_ORIGINS ||
    [
      "https://site-6315ef7f4ad841b3a364bd206003cdc2.freebuff.page",
      "http://127.0.0.1:8787",
      "http://localhost:8787",
      "https://haze.freebuff.page",
    ].join(",")
  )
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)
);

const APPS = {
  notepad: {
    label: "Notepad",
    win: ["notepad.exe", []],
    mac: ["open", ["-a", "TextEdit"]],
    linux: ["gedit", []],
  },
  calculator: {
    label: "Calculator",
    win: ["calc.exe", []],
    mac: ["open", ["-a", "Calculator"]],
    linux: ["gnome-calculator", []],
  },
  explorer: {
    label: "File Explorer",
    win: ["explorer.exe", []],
    mac: ["open", [os.homedir()]],
    linux: ["xdg-open", [os.homedir()]],
  },
  settings: {
    label: "Settings",
    win: ["cmd.exe", ["/c", "start", "", "ms-settings:"]],
    mac: ["open", ["x-apple.systempreferences:"]],
    linux: ["gnome-control-center", []],
  },
  terminal: {
    label: "Terminal",
    win: ["cmd.exe", ["/c", "start", "", "cmd.exe"]],
    mac: ["open", ["-a", "Terminal"]],
    linux: ["x-terminal-emulator", []],
  },
};

const FOLDERS = {
  downloads: path.join(os.homedir(), "Downloads"),
  desktop: path.join(os.homedir(), "Desktop"),
  documents: path.join(os.homedir(), "Documents"),
};

function cors(req, res) {
  const origin = req.headers.origin || "";
  if (!ORIGINS.has(origin)) return false;
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "authorization,content-type");
  res.setHeader("Access-Control-Max-Age", "600");
  return true;
}

function send(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

function validToken(req) {
  const header = String(req.headers.authorization || "");
  const given = header.startsWith("Bearer ") ? header.slice(7) : "";
  const a = Buffer.from(given);
  const b = Buffer.from(TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function launch(command, args) {
  if (DRY) return;
  const child = spawn(command, args, {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.on("error", () => {});
  child.unref();
}

function openUrl(url) {
  if (process.platform === "win32") launch("rundll32.exe", ["url.dll,FileProtocolHandler", url]);
  else if (process.platform === "darwin") launch("open", [url]);
  else launch("xdg-open", [url]);
}

function openApp(app) {
  const entry = APPS[app];
  const args =
    process.platform === "win32" ? entry.win :
    process.platform === "darwin" ? entry.mac :
    entry.linux;
  launch(args[0], args[1]);
}

function openFolder(folder) {
  const target = FOLDERS[folder];
  if (!target) return false;
  if (process.platform === "win32") launch("explorer.exe", [target]);
  else if (process.platform === "darwin") launch("open", [target]);
  else launch("xdg-open", [target]);
  return true;
}

function lockScreen() {
  if (process.platform === "win32") launch("rundll32.exe", ["user32.dll,LockWorkStation"]);
  else if (process.platform === "darwin") launch("open", ["-a", "ScreenSaverEngine"]);
  else launch("loginctl", ["lock-session"]);
}

let windowStart = 0;
let windowCount = 0;

function rateLimited() {
  const now = Date.now();
  if (now - windowStart > 60_000) {
    windowStart = now;
    windowCount = 0;
  }
  windowCount += 1;
  return windowCount > 30;
}

function runAction(body) {
  const action = String(body?.action || "").toLowerCase();
  if (action === "ping") {
    return { ok: true, action, platform: process.platform, dryRun: DRY };
  }
  if (action === "open_url") {
    let url;
    try {
      url = new URL(String(body.url || ""));
    } catch {
      return { error: "That URL is not valid.", status: 400 };
    }
    if (!/^https?:$/.test(url.protocol)) {
      return { error: "Only http and https URLs are allowed.", status: 400 };
    }
    if (url.href.length > 2000) {
      return { error: "That URL is too long.", status: 400 };
    }
    openUrl(url.href);
    return { ok: true, action, message: "Opened in your default browser." };
  }
  if (action === "open_app") {
    const app = String(body.app || "").toLowerCase();
    if (!APPS[app]) {
      return { error: "That app is not on the allowlist.", status: 400 };
    }
    openApp(app);
    return { ok: true, action, message: "Opened " + APPS[app].label + "." };
  }
  if (action === "open_folder") {
    const folder = String(body.folder || "").toLowerCase();
    if (!FOLDERS[folder] || !openFolder(folder)) {
      return { error: "That folder is not on the allowlist.", status: 400 };
    }
    return { ok: true, action, message: "Opened " + folder + "." };
  }
  if (action === "lock") {
    lockScreen();
    return { ok: true, action, message: "Locking this laptop." };
  }
  return { error: "Unknown action.", status: 400 };
}

const server = http.createServer((req, res) => {
  const allowed = cors(req, res);
  if (req.method === "OPTIONS") {
    if (!allowed) {
      send(res, 403, { ok: false, error: "Origin not allowed." });
      return;
    }
    res.writeHead(204, { "Access-Control-Max-Age": "600" });
    res.end();
    return;
  }
  if (req.method === "GET" && req.url === "/health") {
    send(res, 200, {
      ok: true,
      name: "Haze laptop bridge",
      platform: process.platform,
      version: 1,
      dryRun: DRY,
    });
    return;
  }
  if (req.url !== "/act") {
    send(res, 404, { ok: false, error: "Not found." });
    return;
  }
  if (req.method !== "POST") {
    send(res, 405, { ok: false, error: "Use POST." });
    return;
  }
  if (!allowed) {
    send(res, 403, { ok: false, error: "Origin not allowed." });
    return;
  }
  if (!validToken(req)) {
    send(res, 401, { ok: false, error: "The bridge token is missing or wrong." });
    return;
  }
  if (rateLimited()) {
    send(res, 429, { ok: false, error: "Too many actions. Wait a minute." });
    return;
  }
  let body = "";
  req.on("data", (chunk) => {
    body += chunk;
    if (body.length > 4096) req.destroy();
  });
  req.on("end", () => {
    let data;
    try {
      data = JSON.parse(body || "{}");
    } catch {
      send(res, 400, { ok: false, error: "Invalid JSON." });
      return;
    }
    const result = runAction(data);
    if (result.status) {
      send(res, result.status, { ok: false, error: result.error });
      return;
    }
    send(res, 200, result);
  });
});

server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error("Port " + PORT + " is already in use. Set HAZE_BRIDGE_PORT to another port.");
  } else {
    console.error(error.message);
  }
  process.exit(1);
});

server.listen(PORT, "127.0.0.1", () => {
  console.log("");
  console.log("Haze laptop bridge");
  console.log("  Listening:  http://127.0.0.1:" + PORT);
  console.log("  Token:      " + TOKEN);
  console.log("  Dry run:    " + (DRY ? "yes (actions are not executed)" : "no"));
  console.log("  Actions:    open URL, open allowlisted app/folder, lock screen");
  console.log("");
  console.log("Open Copilot -> laptop button, paste this token, and Connect.");
  console.log("Keep this window open; Ctrl+C stops the bridge.");
  console.log("");
});
