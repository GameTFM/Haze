#!/usr/bin/env node
/*
 * Haze proxy compatibility matrix.
 *
 * Opens each site through the real app (address bar / window.hazeLaunch), waits
 * for the Scramjet frame, and records what the frame actually rendered. The
 * result is intentionally about observable output, not HTTP status: a site can
 * return 200 and still be a blank proxy frame.
 *
 * Usage:
 *   npm run test:proxy
 *   npm run test:proxy -- --only youtube,reddit --out compat.json
 *   HAZE_BASE=http://127.0.0.1:8787 npm run test:proxy
 *
 * Flags:
 *   --base <url>         app origin (default: HAZE_BASE or the preview)
 *   --only <a,b>         comma-separated site labels
 *   --timeout <ms>       per-site budget (default 35000)
 *   --concurrency <n>    parallel browsers pages (default 3)
 *   --out <path>         write full JSON results
 *   --headed             show the browser (debugging only)
 *   --strict             exit 1 when any site is not "loaded"
 */
import { chromium } from "playwright-core";
import { writeFileSync } from "node:fs";

const PREVIEW = "https://site-6315ef7f4ad841b3a364bd206003cdc2.freebuff.page";
const BASE = (process.env.HAZE_BASE || arg("base", PREVIEW)).replace(/\/+$/, "");
const TIMEOUT = Number(arg("timeout", 35000));
const CONCURRENCY = Math.max(1, Number(arg("concurrency", 3)) || 3);
const RETRIES = Math.max(1, Number(arg("retries", 2)) || 2);
const HEADED = flag("headed");
const STRICT = flag("strict");
const OUT = arg("out", "");
const ONLY = new Set(
  arg("only", "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
);

const SITES = [
  { name: "example.com", url: "https://example.com/" },
  { name: "wikipedia.org", url: "https://en.wikipedia.org/wiki/Main_Page" },
  { name: "github.com", url: "https://github.com/" },
  { name: "stackoverflow.com", url: "https://stackoverflow.com/questions" },
  { name: "reddit.com", url: "https://www.reddit.com/" },
  { name: "youtube.com", url: "https://www.youtube.com/" },
  { name: "twitch.tv", url: "https://www.twitch.tv/" },
  { name: "discord.com", url: "https://discord.com/" },
  { name: "x.com", url: "https://x.com/" },
  { name: "google.com", url: "https://www.google.com/" },
  { name: "bing.com", url: "https://www.bing.com/" },
  { name: "duckduckgo.com", url: "https://duckduckgo.com/" },
  { name: "open.spotify.com", url: "https://open.spotify.com/" },
  { name: "instagram.com", url: "https://www.instagram.com/" },
  { name: "tiktok.com", url: "https://www.tiktok.com/" },
  { name: "roblox.com", url: "https://www.roblox.com/" },
];

const targets = ONLY.size ? SITES.filter((s) => ONLY.has(s.name)) : SITES;
if (!targets.length) {
  console.error("No sites matched --only. Known labels: " + SITES.map((s) => s.name).join(", "));
  process.exit(2);
}

let browser;
try {
  browser = await launch();
} catch (error) {
  console.error("Could not start a browser: " + (error?.message || error));
  console.error("Install Edge/Chrome, or set HAZE_BROWSER_CHANNEL=chrome|msedge.");
  process.exit(2);
}

console.log(`Haze proxy compatibility — ${BASE}`);
console.log(
  `${targets.length} sites · concurrency ${CONCURRENCY} · ${TIMEOUT}ms each · up to ${RETRIES} attempts\n`
);

const results = new Array(targets.length);
let cursor = 0;
await Promise.all(
  Array.from({ length: Math.min(CONCURRENCY, targets.length) }, async () => {
    while (cursor < targets.length) {
      const index = cursor++;
      results[index] = await checkSiteWithRetries(targets[index], RETRIES);
      const row = results[index];
      console.log(
        `${row.status.padEnd(9)} ${row.site.padEnd(22)} ${String(row.ms + "ms").padEnd(8)} ${
          row.title || row.note
        }${row.attempts > 1 ? ` (${row.attempts}x)` : ""}`.trim()
      );
    }
  })
);

const counts = results.reduce((all, row) => {
  all[row.status] = (all[row.status] || 0) + 1;
  return all;
}, {});
const summary = Object.entries(counts)
  .sort((a, b) => b[1] - a[1])
  .map(([key, value]) => `${key} ${value}`)
  .join(" · ");
const flaky = results.filter((row) => row.status === "loaded" && row.attempts > 1).length;
console.log(`\n${summary}${flaky ? ` · flaky ${flaky}` : ""}`);
const broken = results.filter((row) => row.status !== "loaded");
if (broken.length) {
  console.log("\nNot loaded:");
  for (const row of broken) {
    console.log(`- ${row.site}: ${row.status} — ${row.note || "no detail"}`);
  }
}

if (OUT) {
  writeFileSync(
    OUT,
    JSON.stringify({ base: BASE, at: new Date().toISOString(), results }, null, 2) + "\n"
  );
  console.log(`\nWrote ${OUT}`);
}

await browser.close();
process.exit(STRICT && broken.length ? 1 : 0);

async function launch() {
  const channel = process.env.HAZE_BROWSER_CHANNEL || "";
  const attempts = channel ? [{ channel }] : [{ channel: "msedge" }, { channel: "chrome" }];
  let last;
  for (const attempt of attempts) {
    try {
      return await chromium.launch({ ...attempt, headless: !HEADED });
    } catch (error) {
      last = error;
    }
  }
  try {
    return await chromium.launch({ headless: !HEADED });
  } catch (error) {
    last = error;
  }
  throw last;
}

async function checkSiteWithRetries(site, attempts) {
  let last;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    last = await checkSite(site);
    last.attempts = attempt;
    if (last.status === "loaded") break;
    if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, 900));
  }
  return last;
}

async function checkSite(site) {
  const started = Date.now();
  const context = await browser.newContext({ viewport: { width: 1280, height: 820 } });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on("pageerror", (error) => consoleErrors.push(String(error?.message || error).slice(0, 160)));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    // Only errors raised inside the proxied frame belong to this site; the app
    // shell has its own widgets (currency, weather) with unrelated CORS noise.
    const from = message.location()?.url || "";
    if (!from || from === BASE + "/" || from.startsWith(BASE + "/?")) return;
    consoleErrors.push(message.text().slice(0, 160));
  });

  let status = "error";
  let title = "";
  let note = "";
  let finalUrl = "";

  try {
    await page.goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: TIMEOUT });
    await page.waitForFunction(() => window.$haze && window.$haze.ready === true, null, {
      timeout: TIMEOUT,
    });
    await page.evaluate((url) => {
      if (typeof window.hazeLaunch === "function") return window.hazeLaunch(url);
      const input = document.querySelector("#sj-address");
      if (!input) throw new Error("no address bar on the page");
      input.value = url;
      input.form?.requestSubmit?.();
      return null;
    }, site.url);

    const frame = await waitForProxyFrame(page, TIMEOUT);
    if (!frame) {
      status = "no-frame";
      note = (
        await page
          .locator("#sj-error, #hzb-page-note")
          .allInnerTexts()
          .catch(() => [])
      )
        .join(" ")
        .trim();
      note = note || "proxy frame never appeared";
    } else {
      finalUrl = frame.url();
      await frame.waitForLoadState("domcontentloaded", { timeout: 12000 }).catch(() => {});
      await page.waitForTimeout(2000);
      const info = await frame
        .evaluate(() => ({
          title: document.title || "",
          text: (document.body?.innerText || "").replace(/\s+/g, " ").trim(),
        }))
        .catch(() => null);

      if (!info) {
        status = "unreadable";
        note = "frame document could not be inspected";
      } else {
        title = info.title;
        const text = info.text || "";
        const combined = (title + " " + text).slice(0, 4000);
        if (/internal service worker error|wisp websocket failed|websocket did not open|scramjet.*(?:error|failed)/i.test(combined)) {
          status = "proxy-error";
          note = "Scramjet/Wisp error page";
        } else if (
          /just a moment|checking your browser|enable javascript and cookies|attention required|verify you are human|unusual traffic/i.test(
            combined
          )
        ) {
          status = "challenge";
          note = text.slice(0, 120) || title;
        } else if (/you've been blocked|access denied|request blocked|too many requests|rate limit/i.test(combined)) {
          status = "blocked";
          note = text.slice(0, 120) || title;
        } else if (text.length < 40) {
          status = "blank";
          note = "frame body was empty";
        } else {
          status = "loaded";
          note = text.slice(0, 120);
        }
      }
    }
  } catch (error) {
    status = error?.name === "TimeoutError" ? "timeout" : "error";
    note = String(error?.message || error)
      .replace(/\s+/g, " ")
      .slice(0, 140);
  } finally {
    await context.close().catch(() => {});
  }

  return {
    site: site.name,
    url: site.url,
    status,
    ms: Date.now() - started,
    title,
    note,
    finalUrl,
    console: consoleErrors.slice(0, 3),
  };
}

async function waitForProxyFrame(page, timeout) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const frames = page.frames().filter((frame) => frame !== page.mainFrame());
    const hit = frames.find((frame) => /\/~\/sj\//.test(frame.url()) || /\/uv\/service\//.test(frame.url()));
    if (hit) return hit;
    await page.waitForTimeout(250);
  }
  return null;
}

function arg(name, fallback) {
  const index = process.argv.indexOf("--" + name);
  if (index < 0) return fallback;
  const value = process.argv[index + 1];
  return value && !value.startsWith("--") ? value : fallback;
}

function flag(name) {
  return process.argv.includes("--" + name);
}
