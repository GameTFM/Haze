// ../OneDrive/Desktop/haze/api/_haze.mjs
import { createFreebuffAuth, isSameOriginRequest } from "@freebuff/auth";
import { connect } from "cloudflare:sockets";
var UA = "haze/1.0";
var MUSIC_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
async function fetchJson(url, timeoutMs = 8e3, ua = UA) {
  const r = await fetch(url, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: { "User-Agent": ua, Accept: "application/json" }
  });
  if (!r.ok) throw new Error(`upstream ${r.status}`);
  return r.json();
}
var norm = (s) => String(s || "").toLowerCase().replace(/\(.*?\)/g, "").replace(/[^a-z0-9]+/g, " ").trim();
async function musicSearch(q, limit = 24) {
  limit = Math.min(Math.max(parseInt(limit) || 24, 1), 40);
  const itunes = fetchJson(
    `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&entity=song&limit=${Math.ceil(limit / 2)}`,
    8e3,
    MUSIC_UA
  ).then(
    (data) => (data.results || []).map((t) => ({
      title: String(t.trackName || ""),
      artist: String(t.artistName || ""),
      album: String(t.collectionName || ""),
      cover: String(t.artworkUrl100 || "").replace("100x100", "600x600"),
      duration: Math.round((t.trackTimeMillis || 0) / 1e3),
      preview: String(t.previewUrl || ""),
      spotify: `https://open.spotify.com/search/${encodeURIComponent(`${t.artistName || ""} ${t.trackName || ""}`)}`
    }))
  ).catch(() => []);
  const deezer = fetchJson(
    `https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=${limit}`,
    8e3,
    MUSIC_UA
  ).then(
    (data) => (data.data || []).slice().sort((a2, b2) => (b2.rank || 0) - (a2.rank || 0)).map((t) => ({
      title: String(t.title || ""),
      artist: String(t.artist?.name || ""),
      album: String(t.album?.title || ""),
      cover: String(t.album?.cover_medium || t.album?.cover_small || ""),
      duration: Number(t.duration) || 0,
      preview: String(t.preview || ""),
      spotify: `https://open.spotify.com/search/${encodeURIComponent(`${t.artist?.name || ""} ${t.title || ""}`)}`
    }))
  ).catch(() => []);
  const [a, b] = await Promise.all([itunes, deezer]);
  if (!a.length && !b.length) throw new Error("neither catalog was reachable");
  const seen = /* @__PURE__ */ new Set();
  const merged = [];
  for (const t of [...a, ...b]) {
    if (!t.title || !t.artist) continue;
    const key = `${norm(t.artist)}|${norm(t.title)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(t);
    if (merged.length >= limit) break;
  }
  return merged;
}
var YT_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
function ytExtractInitialData(html) {
  const marker = "ytInitialData";
  let idx = html.indexOf(marker);
  while (idx !== -1) {
    const brace = html.indexOf("{", idx + marker.length);
    const close = html.indexOf("<\/script>", brace);
    if (brace !== -1 && close !== -1) {
      let depth = 0, inStr = false, esc = false, end = -1;
      for (let i = brace; i <= close && i < html.length; i++) {
        const ch = html[i];
        if (inStr) {
          if (esc) esc = false;
          else if (ch === "\\") esc = true;
          else if (ch === '"') inStr = false;
          continue;
        }
        if (ch === '"') inStr = true;
        else if (ch === "{") depth++;
        else if (ch === "}") {
          depth--;
          if (depth === 0) {
            end = i + 1;
            break;
          }
        }
      }
      if (end !== -1) {
        try {
          return JSON.parse(html.slice(brace, end));
        } catch {
        }
      }
    }
    idx = html.indexOf(marker, idx + 1);
  }
  throw new Error("couldn't parse YouTube results");
}
function ytCollect(node, out = []) {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const x of node) ytCollect(x, out);
    return out;
  }
  const vr = node.videoRenderer;
  if (vr && typeof vr.videoId === "string") {
    const owner = vr.ownerText?.runs?.[0]?.text || vr.longBylineText?.runs?.[0]?.text || "";
    out.push({ videoId: vr.videoId, owner: String(owner) });
  }
  for (const v of Object.values(node)) ytCollect(v, out);
  return out;
}
async function youtubeResolve(q) {
  const r = await fetch(
    `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&sp=EgIQAQ%3D%3D`,
    { signal: AbortSignal.timeout(8e3), headers: { "User-Agent": YT_UA, "Accept-Language": "en-US,en;q=0.9" } }
  );
  if (!r.ok) throw new Error(`upstream ${r.status}`);
  const vids = ytCollect(ytExtractInitialData(await r.text()));
  for (const v of vids) {
    if (v.owner.toLowerCase().includes("vevo")) continue;
    return v.videoId;
  }
  return null;
}
var GAMES_MIRROR = "https://cdn.jsdelivr.net/gh/freebuisness";
var GAMES_FILE_RE = /^[a-z0-9_-]+\.html$/i;
// Per-game replacements for mirror files that no longer play.
var GAMES_OVERRIDES = {
  "435-fix.html": "https://slay3rzz.github.io/fc4e8813-3c89-4a21-bd68-18eb126e4e38/content/v6p9d9t4.ssl.hwcdn.net/html/1643267/"
};
async function gamesZonesText() {
  const r = await fetch(`${GAMES_MIRROR}/assets@main/zones.json`, {
    signal: AbortSignal.timeout(12e3),
    headers: { "User-Agent": UA }
  });
  if (!r.ok) throw new Error(`upstream ${r.status}`);
  return r.text();
}
var users = /* @__PURE__ */ new Map();
var guests = /* @__PURE__ */ new Map();
var messages = [];
var typing = /* @__PURE__ */ new Map();
var reacts = /* @__PURE__ */ new Map(); // messageId -> Map(emoji -> Set(userId))
var REACT_EMOJIS = ["\u2764\ufe0f", "\ud83d\ude02", "\ud83d\udc4d", "\ud83d\udd25", "\ud83d\ude32"]; // love laugh thumbsup fire wow
var SECRET = typeof process !== "undefined" && process.env?.CHAT_SECRET || "haze-serverless-dev-secret";
var enc = new TextEncoder();
function b64url(bytes) {
  const bin = String.fromCharCode(...new Uint8Array(bytes));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function unb64url(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}
async function hmacSign(value) {
  const key = await crypto.subtle.importKey("raw", enc.encode(SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(value)));
}
async function pbkdfHash(password, saltB64) {
  const key = await crypto.subtle.importKey("raw", enc.encode(String(password)), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: unb64url(saltB64), iterations: 1e5 },
    key,
    256
  );
  return b64url(bits);
}
function randHex(n) {
  return [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
var chatNameRe = /^[a-zA-Z0-9_\-.]{3,16}$/;
async function chatMakeToken(userId) {
  const exp = Date.now() + 7 * 24 * 60 * 60 * 1e3;
  const body = `${userId}.${exp}`;
  return `${body}.${await hmacSign(body)}`;
}
async function chatVerifyToken(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) return null;
  const [uid, expStr, sig] = parts;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Date.now()) return null;
  const want = await hmacSign(`${uid}.${expStr}`);
  if (sig !== want) return null;
  if (uid.startsWith("g_")) {
    const g = guests.get(uid);
    return g ? { userId: uid, name: g.name, guest: true } : null;
  }
  const u = users.get(uid);
  return u ? { userId: uid, name: u.name, guest: false } : null;
}
function chatUserFromAuthHeader(header) {
  const h = String(header || "");
  return h.startsWith("Bearer ") ? h.slice(7) : null;
}
var chatStore = { users, guests, messages, typing, reacts, REACT_EMOJIS, randHex, pbkdfHash, b64url };

// ../OneDrive/Desktop/haze/worker.js
var ONLINE_MS = 15e3;
var json = (data, status = 200, headers = {}) => Response.json(data, { status, headers });
async function readBody(request) {
  try {
    return await request.json();
  } catch {
    return {};
  }
}

// Hosted AI keys are paid by the owner, so they're never reachable anonymously:
// a server-key request must be same-origin and carry a signed-in Haze account.
var AI_DAILY_LIMIT = 200;
var aiSchemaReady = false;

function aiKeyFor(request, env, headerName, envName) {
  const sent = String(request.headers.get(headerName) || "").trim();
  if (sent) return { key: /^[A-Za-z0-9._-]{10,256}$/.test(sent) ? sent : "", source: "user" };
  const secret = String((env && env[envName]) || "").trim();
  return { key: /^[A-Za-z0-9._-]{10,256}$/.test(secret) ? secret : "", source: "server" };
}

async function aiGuard(request, env, source) {
  if (source !== "server") return null;
  if (env.APP_ORIGIN && !isSameOriginRequest(request, env.APP_ORIGIN)) {
    return json({ error: "Cross-origin request refused." }, 403);
  }
  const user = await currentUser(request, env);
  if (!user) {
    return json({
      error: "Sign in to use Haze's hosted AI models, or add your own key in Models to keep going without an account."
    }, 401);
  }
  if (!env.DB) return json({ error: "Hosted AI needs account storage on this deployment." }, 503);
  try {
    if (!aiSchemaReady) {
      await env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS haze_ai_usage (sub TEXT NOT NULL, day TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(sub, day))"
      ).run();
      aiSchemaReady = true;
    }
    const day = new Date().toISOString().slice(0, 10);
    const row = await env.DB.prepare("SELECT count FROM haze_ai_usage WHERE sub = ? AND day = ?")
      .bind(user.sub, day)
      .first();
    if (Number(row && row.count) >= AI_DAILY_LIMIT) {
      return json({ error: "Daily hosted-AI limit reached. Add your own key in Models for unlimited use." }, 429);
    }
    await env.DB.prepare(
      "INSERT INTO haze_ai_usage (sub, day, count) VALUES (?, ?, 1) ON CONFLICT(sub, day) DO UPDATE SET count = count + 1"
    ).bind(user.sub, day).run();
  } catch (e) {
    console.error("haze ai quota:", e?.message || e);
    return json({ error: "Could not check the hosted-AI limit right now." }, 503);
  }
  return null;
}

var routes = {
  // ---- vercel ai gateway relay (one key, ~500 models across every vendor) ----
  // The key never reaches the browser: it lives in Sites → Secrets as
  // AI_GATEWAY_API_KEY and is swapped in here.
  async gwModels(request, env) {
    if (env.APP_ORIGIN && !isSameOriginRequest(request, env.APP_ORIGIN)) {
      return json({ error: "Cross-origin request refused." }, 403);
    }
    const key = String((env && env.AI_GATEWAY_API_KEY) || "").trim();
    if (!key) return json({ error: "AI Gateway key is not set (Sites → Secrets → AI_GATEWAY_API_KEY)." }, 501);
    try {
      const r = await fetch("https://ai-gateway.vercel.sh/v1/models", {
        headers: { Authorization: "Bearer " + key },
        signal: AbortSignal.timeout(15000)
      });
      return new Response(await r.text().catch(() => ""), {
        status: r.status,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
      });
    } catch (e) {
      return json({ error: String(e?.message || e) }, 502);
    }
  },
  async gwChat(request, env) {
    if (request.method !== "POST") return json({ error: "POST only." }, 405);
    const key = String((env && env.AI_GATEWAY_API_KEY) || "").trim();
    if (!key) return json({ error: "Vercel AI Gateway is not configured on this deployment yet (add AI_GATEWAY_API_KEY in Sites → Secrets)." }, 501);
    const blocked = await aiGuard(request, env, "server");
    if (blocked) return blocked;
    const body = await readBody(request);
    const model = String((body && body.model) || "");
    const messages2 = body && body.messages;
    if (!Array.isArray(messages2) || !messages2.length) return json({ error: "messages required" }, 400);
    // gateway ids are always "vendor/model"; anything else 400s upstream anyway
    if (!/^[a-z0-9][a-z0-9._-]{0,40}\/[a-z0-9][a-z0-9._:-]{0,80}$/.test(model)) return json({ error: "bad model id" }, 400);
    try {
      const r = await fetch("https://ai-gateway.vercel.sh/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
        body: JSON.stringify({ model: model, messages: messages2, stream: true }),
        signal: AbortSignal.timeout(120000)
      });
      if (!r.ok) {
        const raw = await r.text().catch(() => "");
        let msg = raw.slice(0, 300);
        try { const j = JSON.parse(raw); if (j && j.error && j.error.message) msg = j.error.message; } catch {}
        if (r.status === 403 && /credit card|customer_verification_required/i.test(raw)) {
          msg = "The Vercel AI Gateway key is valid, but the account has no card on file yet, so it will not serve requests. Add one at vercel.com → AI (free credits), then send again.";
        }
        return json({ error: msg }, r.status);
      }
      return new Response(r.body, {
        status: 200,
        headers: { "Content-Type": r.headers.get("content-type") || "text/event-stream", "Cache-Control": "no-store" }
      });
    } catch (e) {
      return json({ error: String(e?.message || e) }, 502);
    }
  },
  // ---- airforce relay (api.airforce, OpenAI-compatible; hosts claude-fable-5.1 etc.) ----
  // The browser sends its locally-stored key in the x-airforce-key header;
  // we swap it into Authorization upstream and stream the answer straight back.
  async afModels(request, env) {
    const auth = aiKeyFor(request, env, "x-airforce-key", "AIRFORCE_API_KEY");
    if (!auth.key) return json({ error: "Add your airforce key in Models → Airforce." }, 401);
    const key = auth.key;
    try {
      const r = await fetch("https://api.airforce/v1/models", {
        headers: { Authorization: "Bearer " + key },
        signal: AbortSignal.timeout(15000)
      });
      if (!r.ok) return new Response(await r.text().catch(() => ""), { status: r.status });
      return new Response(await r.text(), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
    } catch (e) {
      return json({ error: String(e?.message || e) }, 502);
    }
  },
  async afChat(request, env) {
    if (request.method !== "POST") return json({ error: "POST only." }, 405);
    const auth = aiKeyFor(request, env, "x-airforce-key", "AIRFORCE_API_KEY");
    if (!auth.key) return json({ error: "Add your airforce key in Models → Airforce." }, 401);
    const blocked = await aiGuard(request, env, auth.source);
    if (blocked) return blocked;
    const key = auth.key;
    const body = await readBody(request);
    const { model, messages: messages2 } = body || {};
    if (!Array.isArray(messages2) || !messages2.length) return json({ error: "messages required" }, 400);
    const modelId = typeof model === "string" && /^[\w.:-]{1,96}$/.test(model) ? model : "claude-fable-5.1";
    try {
      const r = await fetch("https://api.airforce/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
        body: JSON.stringify({ model: modelId, messages: messages2, stream: true }),
        signal: AbortSignal.timeout(120000)
      });
      if (!r.ok) return new Response(await r.text().catch(() => ""), { status: r.status });
      return new Response(r.body, {
        status: 200,
        headers: { "Content-Type": r.headers.get("content-type") || "text/event-stream", "Cache-Control": "no-store" }
      });
    } catch (e) {
      return json({ error: String(e?.message || e) }, 502);
    }
  },
  // ---- openrouter relay (free NVIDIA Nemotron models) ----
  // Browser-sent key wins (x-openrouter-key), then the owner's server secret.
  async orChat(request, env) {
    if (request.method !== "POST") return json({ error: "POST only." }, 405);
    const auth = aiKeyFor(request, env, "x-openrouter-key", "OPENROUTER_API_KEY");
    const key = auth.key;
    if (!key) return json({ error: "Create a free key at openrouter.ai/settings/keys, then paste it in Models → OpenRouter (it stays in your browser)." }, 401);
    const blocked = await aiGuard(request, env, auth.source);
    if (blocked) return blocked;
    const body = await readBody(request);
    const { model, messages: messages2 } = body || {};
    if (!Array.isArray(messages2) || !messages2.length) return json({ error: "messages required" }, 400);
    /* explicit allowlist: the browser may pick any listed id, nothing else */
    const models = [
      "openai/gpt-oss-20b", "openai/gpt-oss-120b",
      "nvidia/nemotron-3-ultra-550b-a55b", "nvidia/nemotron-3.5-super-vl", "google/gemma-4-26b-a4b-it",
      "nvidia/nemotron-3-ultra-550b-a55b:free", "nvidia/nemotron-3.5-super-vl:free",
      "nvidia/nemotron-3.5-lightning:free", "google/gemma-4-26b-a4b-it:free",
      "google/gemma-4-31b-it:free", "inclusionai/ling-3.2-flash:free",
      "anthropic/claude-fable-5.2", "anthropic/claude-fable-5.1", "anthropic/claude-opus-5.5",
      "anthropic/claude-sonnet-5.5", "anthropic/claude-haiku-5.5",
      "openai/gpt-6.2-astra", "openai/gpt-6.2-astra-pro", "openai/gpt-6-astra", "openai/gpt-6-astra-pro",
      "openai/gpt-6.2-sol", "openai/gpt-6-sol", "openai/gpt-6-luna",
      "google/gemini-4-neon", "google/gemini-4-hydrogen", "google/gemini-3.8-flash",
      "x-ai/grok-4.7", "moonshotai/kimi-k3.1-pro", "deepseek/deepseek-v4.1-flash", "qwen/qwen4-max"
    ];
    const modelId = models.includes(String(model || "")) ? String(model) : "openai/gpt-oss-20b";
    try {
      const r = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
        body: JSON.stringify({
          model: modelId,
          messages: messages2,
          stream: true,
          ...(Number(body && body.max_tokens) > 0 ? { max_tokens: Math.min(Math.floor(Number(body.max_tokens)), 8192) } : {})
        }),
        signal: AbortSignal.timeout(120000)
      });
      if (!r.ok) return new Response(await r.text().catch(() => ""), { status: r.status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
      return new Response(r.body, {
        status: 200,
        headers: { "Content-Type": r.headers.get("content-type") || "text/event-stream", "Cache-Control": "no-store" }
      });
    } catch (e) {
      return json({ error: String(e?.message || e) }, 502);
    }
  },
  // ---- gemini relay (Google Generative Language; the key is a server secret) ----
  // Google SSE is translated to OpenAI-style chunks so the page parses one format.
  async gmChat(request, env) {
    if (request.method !== "POST") return json({ error: "POST only." }, 405);
    const key = String((env && env.GEMINI_API_KEY) || "").trim();
    if (!key) return json({ error: "Gemini is not configured on this site." }, 401);
    const blocked = await aiGuard(request, env, "server");
    if (blocked) return blocked;
    const body = await readBody(request);
    const { model, messages: gmMsgs } = body || {};
    if (!Array.isArray(gmMsgs) || !gmMsgs.length) return json({ error: "messages required" }, 400);
    /* Google retires model ids often (2.5 flash already 404s on new keys), so any
       well-formed id passes through; the fallback is the current stable flash. */
    const modelId = /^[a-z0-9][a-z0-9.-]{2,60}$/i.test(String(model || ""))
      ? String(model)
      : "gemini-3.5-flash";
    const sys = gmMsgs.filter((m) => m.role === "system").map((m) => String(m.content || "")).join("\n").trim();
    const contents = gmMsgs.filter((m) => m.role !== "system").map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: String(m.content || "") }]
    }));
    const payload = { contents, generationConfig: { thinkingConfig: { includeThoughts: true } } };
    if (sys) payload.systemInstruction = { parts: [{ text: sys }] };
    try {
      const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(modelId) + ":streamGenerateContent?alt=sse", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(120000)
      });
      if (!r.ok) return new Response(await r.text().catch(() => ""), { status: r.status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
      const dec = new TextDecoder();
      const enc = new TextEncoder();
      let buf = "";
      const out = new TransformStream({
        transform(chunk, ctrl) {
          buf += dec.decode(chunk, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop();
          for (const raw of lines) {
            const line = raw.trim();
            if (!line.startsWith("data:")) continue;
            const data = line.slice(5).trim();
            if (!data) continue;
            let j;
            try { j = JSON.parse(data); } catch { continue; }
            const cand = j.candidates && j.candidates[0];
            const parts = (cand && cand.content && cand.content.parts) || [];
            for (const p of parts) {
              const text = typeof p.text === "string" ? p.text : "";
              if (!text) continue;
              const delta = p.thought ? { reasoning: text } : { content: text };
              ctrl.enqueue(enc.encode("data: " + JSON.stringify({ choices: [{ delta }] }) + "\n\n"));
            }
          }
        },
        flush(ctrl) { ctrl.enqueue(enc.encode("data: [DONE]\n\n")); }
      });
      return new Response(r.body.pipeThrough(out), { status: 200, headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store" } });
    } catch (e) {
      return json({ error: String(e?.message || e) }, 502);
    }
  },
  // ---- groq relay (free-tier groq models: llama, gpt-oss, kimi, qwen, gemma) ----
  // Browser-sent key wins (x-groq-key, free at console.groq.com/keys), then server secret.
  async gqChat(request, env) {
    if (request.method !== "POST") return json({ error: "POST only." }, 405);
    const auth = aiKeyFor(request, env, "x-groq-key", "GROQ_API_KEY");
    const key = auth.key;
    if (!key) return json({ error: "Create a free key at console.groq.com/keys, then paste it in Models → Groq (it stays in your browser)." }, 401);
    const blocked = await aiGuard(request, env, auth.source);
    if (blocked) return blocked;
    const body = await readBody(request);
    const { model, messages: messages3 } = body || {};
    if (!Array.isArray(messages3) || !messages3.length) return json({ error: "messages required" }, 400);
    const modelId = /^(openai\/gpt-oss-120b|openai\/gpt-oss-20b|qwen\/qwen3\.8-27b|allam-2-7b)$/.test(model)
      ? model
      : "openai/gpt-oss-20b";
    try {
      const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
        body: JSON.stringify({ model: modelId, messages: messages3, stream: true }),
        signal: AbortSignal.timeout(120000)
      });
      if (!r.ok) return new Response(await r.text().catch(() => ""), { status: r.status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
      return new Response(r.body, {
        status: 200,
        headers: { "Content-Type": r.headers.get("content-type") || "text/event-stream", "Cache-Control": "no-store" }
      });
    } catch (e) {
      return json({ error: String(e?.message || e) }, 502);
    }
  },
  // ---- deepseek relay (Anthropic-compatible endpoint; deepseek-flash + deepseek-v4-pro) ----
  // Browser-sent key wins (x-deepseek-key, from platform.deepseek.com/api_keys), then server secret.
  async dsChat(request, env) {
    if (request.method !== "POST") return json({ error: "POST only." }, 405);
    const auth = aiKeyFor(request, env, "x-deepseek-key", "DEEPSEEK_API_KEY");
    const key = auth.key;
    if (!key) return json({ error: "Add a DeepSeek API key: get one at platform.deepseek.com/api_keys, then paste it in Models → DeepSeek (it stays in your browser)." }, 401);
    const blocked = await aiGuard(request, env, auth.source);
    if (blocked) return blocked;
    const body = await readBody(request);
    const { model, messages: messages4 } = body || {};
    if (!Array.isArray(messages4) || !messages4.length) return json({ error: "messages required" }, 400);
    /* DeepSeek's Anthropic API accepts any model name: claude-opus* → deepseek-v4-pro,
       other claude* → deepseek-flash; direct deepseek names pass through, anything else 400s */
    const modelId
      = model === "deepseek-flash" || model === "deepseek-v4-pro" ? model
      : /^claude-opus/.test(model || "") ? "deepseek-v4-pro"
      : "deepseek-flash";
    try {
      const r = await fetch("https://api.deepseek.com/anthropic/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: modelId, max_tokens: 2048, messages: messages4, stream: true }),
        signal: AbortSignal.timeout(120000)
      });
      if (!r.ok) return new Response(await r.text().catch(() => ""), { status: r.status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
      return new Response(r.body, {
        status: 200,
        headers: { "Content-Type": r.headers.get("content-type") || "text/event-stream", "Cache-Control": "no-store" }
      });
    } catch (e) {
      return json({ error: String(e?.message || e) }, 502);
    }
  },
  // ---- ollama cloud relay (OpenAI-compatible; free-plan models verified live) ----
  // Browser-sent key wins (x-ollama-key, from ollama.com/settings/keys), then server secret.
  async olChat(request, env) {
    if (request.method !== "POST") return json({ error: "POST only." }, 405);
    const auth = aiKeyFor(request, env, "x-ollama-key", "OLLAMA_API_KEY");
    const key = auth.key;
    if (!key) return json({ error: "Add an Ollama API key: get one at ollama.com/settings/keys, then paste it in Models → Ollama (it stays in your browser)." }, 401);
    const blocked = await aiGuard(request, env, auth.source);
    if (blocked) return blocked;
    const body = await readBody(request);
    const { model, messages: messages5 } = body || {};
    if (!Array.isArray(messages5) || !messages5.length) return json({ error: "messages required" }, 400);
    /* only the Free-plan chat models are allowlisted; everything else 402s upstream */
    const modelId = /^(gemma4:31b|gpt-oss:20b|beam|nemotron-3-nano:30b|nemotron-3-super)$/.test(model)
      ? model
      : "gemma4:31b";
    try {
      const r = await fetch("https://ollama.com/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
        body: JSON.stringify({ model: modelId, messages: messages5, stream: true }),
        signal: AbortSignal.timeout(120000)
      });
      if (!r.ok) return new Response(await r.text().catch(() => ""), { status: r.status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
      return new Response(r.body, {
        status: 200,
        headers: { "Content-Type": r.headers.get("content-type") || "text/event-stream", "Cache-Control": "no-store" }
      });
    } catch (e) {
      return json({ error: String(e?.message || e) }, 502);
    }
  },
  // ---- music ----
  async musicSearch(url) {
    const q = String(url.searchParams.get("q") || "").trim();
    if (!q) return json({ error: "Type a song name to search." }, 400);
    try {
      const results = await musicSearch(q, url.searchParams.get("limit"));
      return json(
        { total: results.length, results },
        200,
        { "Cache-Control": "no-store" }
      );
    } catch {
      return json({ error: "Search failed \u2014 try again." }, 502);
    }
  },
  async musicYt(url) {
    const q = String(url.searchParams.get("q") || "").trim().slice(0, 200);
    if (!q) return json({ error: "Missing q." }, 400);
    try {
      const videoId = await youtubeResolve(q);
      return json({ videoId }, 200, { "Cache-Control": "no-store" });
    } catch {
      return json({ error: "YouTube search failed." }, 502);
    }
  },
  // ---- chat ----
  async chatAuth(request) {
    if (request.method !== "POST") return json({ error: "POST only." }, 405);
    const body = await readBody(request);
    const name = String(body.name || "").trim();
    const password = String(body.password || "");
    if (!chatNameRe.test(name))
      return json({ error: "Name must be 3-16 letters, numbers, _ - or ." }, 400);
    if (password.length < 4)
      return json({ error: "Password needs at least 4 characters." }, 400);
    const key = name.toLowerCase();
    let user = chatStore.users.get(key);
    if (user) {
      if (await chatStore.pbkdfHash(password, user.salt) !== user.hash)
        return json({ error: "That name is taken and the password doesn't match." }, 401);
    } else {
      const salt = chatStore.b64url(crypto.getRandomValues(new Uint8Array(16)));
      user = {
        id: chatStore.randHex(8),
        name,
        salt,
        hash: await chatStore.pbkdfHash(password, salt),
        createdAt: Date.now()
      };
      chatStore.users.set(key, user);
    }
    return json({
      token: await chatMakeToken(key),
      user: { id: user.id, name: user.name, createdAt: user.createdAt }
    });
  },
  async chatGuest(request) {
    if (request.method !== "POST") return json({ error: "POST only." }, 405);
    const body = await readBody(request);
    const taken = (n) => chatStore.users.has(n.toLowerCase()) || [...chatStore.guests.values()].some(
      (g) => g.name.toLowerCase() === n.toLowerCase()
    );
    const wanted = String(body.name || "").trim();
    let name;
    if (chatNameRe.test(wanted) && !taken(wanted)) name = wanted;
    else {
      let c = `Guest-${Math.floor(1e3 + Math.random() * 9e3)}`, guard = 0;
      while (taken(c) && guard++ < 20)
        c = `Guest-${Math.floor(1e3 + Math.random() * 9e3)}`;
      name = c;
    }
    const id = `g_${chatStore.randHex(6)}`;
    const now = Date.now();
    chatStore.guests.set(id, { id, name, createdAt: now });
    return json({
      token: await chatMakeToken(id),
      user: { id, name, createdAt: now, guest: true }
    });
  },
  async chatMessages(request, url) {
    const token = chatUserFromAuthHeader(request.headers.get("authorization"));
    const user = token ? await chatVerifyToken(token) : null;
    if (!user) return json({ error: "Log in to read the room." }, 401);
    const now = Date.now();
    const self = user.userId.startsWith("g_") ? chatStore.guests.get(user.userId) : chatStore.users.get(user.userId);
    if (self) self.lastSeen = now;
    if (request.method === "GET") {
      for (const [id, t] of chatStore.typing)
        if (now - t.at > 4e3) chatStore.typing.delete(id);
      const online = [
        ...[...chatStore.users.values()].filter((u) => u.lastSeen && now - u.lastSeen <= ONLINE_MS).map((u) => u.name),
        ...[...chatStore.guests.values()].filter((g) => g.lastSeen && now - g.lastSeen <= ONLINE_MS).map((g) => g.name)
      ];
      const typers = [...chatStore.typing.values()].filter((t) => t.name !== user.name).map((t) => t.name);
      const since = Math.max(parseInt(url.searchParams.get("since") || "") || 0, 0);
      const list = chatStore.messages;
      let start = 0;
      if (since > 0) while (start < list.length && list[start].t <= since) start++;
      else start = Math.max(list.length - 80, 0);
      // reactions ride along with each message: r = { "👍": 3 },
      // mine = ["❤️"] is this user's own active reactions (for the highlight)
      const out = [];
      for (let i = start; i < list.length; i++) {
        const m = list[i];
        const rx = chatStore.reacts.get(m.id);
        if (!rx) { out.push(m); continue; }
        const r = {};
        const mine = [];
        for (const [emoji, who] of rx) {
          if (!who.size) continue;
          r[emoji] = who.size;
          if (who.has(user.userId)) mine.push(emoji);
        }
        if (mine.length) out.push({ ...m, r, mine });
        else if (Object.keys(r).length) out.push({ ...m, r });
        else out.push(m);
      }
      // late reaction changes on older messages: every currently-reacted
      // message (up to 200 back) rides along so existing clients update
      const reacted = [];
      const ra = Math.max(list.length - 200, 0);
      for (let i = ra; i < list.length; i++) {
        const m = list[i];
        const rx = chatStore.reacts.get(m.id);
        if (!rx) continue;
        const r = {};
        const mine = [];
        for (const [emoji, who] of rx)
          if (who.size) { r[emoji] = who.size; if (who.has(user.userId)) mine.push(emoji); }
        if (Object.keys(r).length) reacted.push({ id: m.id, r, mine });
      }
      return json(
        { now, online, typers, messages: out, reacted },
        200,
        { "Cache-Control": "no-store" }
      );
    }
    if (request.method === "POST") {
      const body = await readBody(request);
      const text = String(body.text || "").trim();
      if (body.typing === true && !text) {
        chatStore.typing.set(user.userId, { name: user.name, at: now });
        return json({ ok: true });
      }
      if (!text) return json({ error: "Type a message first." }, 400);
      if (text.length > 500)
        return json({ error: "Message too long (500 max)." }, 400);
      chatStore.typing.delete(user.userId);
      const msg = { id: chatStore.randHex(6), u: user.name, text, t: Date.now() };
      if (user.guest) msg.g = true;
      chatStore.messages.push(msg);
      return json({ ok: true, message: msg });
    }
    return json({ error: "GET or POST only." }, 405);
  },
  // ---- chat reactions ----
  // POST { id, emoji } toggles the caller's reaction on that message.
  // Only message authors can react to their own message? No - anyone reacts
  // to anything; guests and accounts alike.
  async chatReact(request) {
    if (request.method !== "POST") return json({ error: "POST only." }, 405);
    const token = chatUserFromAuthHeader(request.headers.get("authorization"));
    const user = token ? await chatVerifyToken(token) : null;
    if (!user) return json({ error: "Log in first." }, 401);
    const body = await readBody(request);
    const id = String(body.id || "");
    const emoji = String(body.emoji || "");
    if (!chatStore.REACT_EMOJIS.includes(emoji))
      return json({ error: "Unknown reaction." }, 400);
    const msg = chatStore.messages.find((m) => m.id === id);
    if (!msg) return json({ error: "Message no longer exists." }, 404);
    let rx = chatStore.reacts.get(id);
    if (!rx) { rx = new Map(); chatStore.reacts.set(id, rx); }
    let who = rx.get(emoji);
    if (!who) { who = new Set(); rx.set(emoji, who); }
    let on;
    if (who.has(user.userId)) { who.delete(user.userId); on = false; }
    else { who.add(user.userId); on = true; }
    // compact: drop empty emoji rows and empty maps
    if (!who.size) rx.delete(emoji);
    if (!rx.size) chatStore.reacts.delete(id);
    const r = {};
    const rx2 = chatStore.reacts.get(id);
    const mine = [];
    if (rx2) for (const [e2, who2] of rx2) if (who2.size) { r[e2] = who2.size; if (who2.has(user.userId)) mine.push(e2); }
    return json({ ok: true, id, r, mine, on });
  },
  // ---- games ----
  async gamesZones() {
    try {
      const text = await gamesZonesText();
      return new Response(text, {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "public, max-age=300"
        }
      });
    } catch {
      return json({ error: "Couldn't fetch the games catalog." }, 502);
    }
  },
  async gamesPlay(file) {
    const f = String(file || "").toLowerCase();
    if (!GAMES_FILE_RE.test(f)) return new Response("bad game file", { status: 400 });
    // The mirror's 435-fix.html is a truncated Construct 2 wrapper whose
    // data.js lived on a Weebly preview host that now serves an empty file
    // ("Project model unavailable"). Serve the complete copy instead and add
    // a <base> so its relative scripts and data.js resolve there.
    const override = GAMES_OVERRIDES[f];
    if (override) {
      try {
        const r = await fetch(override + "index.html", {
          signal: AbortSignal.timeout(12e3),
          headers: { "User-Agent": UA }
        });
        if (!r.ok) throw new Error(`upstream ${r.status}`);
        let html = await r.text();
        // static.itch.io/htmlgame.js replaces the page with a "don't hotlink"
        // warning whenever the game is framed by the arcade, so drop it.
        html = html.replace(/<script[^>]*static\.itch\.io[^>]*>\s*<\/script>/gi, "");
        const base = `<base href="${override}">`;
        html = /<head[^>]*>/i.test(html)
          ? html.replace(/<head[^>]*>/i, (m) => m + base)
          : base + html;
        return new Response(html, {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store"
          }
        });
      } catch {
        /* fall through to the mirror copy */
      }
    }
    try {
      // Any valid filename on the freebuisness/html mirror plays. The zones
      // catalog is a curated subset; the flux reference (blockfreeubg/flux)
      // points at the same mirror for its larger 3.3k-game catalog, so the
      // whitelist no longer limits what can launch.
      const r = await fetch(`${GAMES_MIRROR}/html@main/${encodeURIComponent(f)}`, {
        signal: AbortSignal.timeout(12e3),
        headers: { "User-Agent": "haze/1.0" }
      });
      if (!r.ok) throw new Error(`upstream ${r.status}`);
      return new Response(await r.text(), {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "public, max-age=300"
        }
      });
    } catch {
      return new Response("Couldn't load that game \u2014 try again.", { status: 502 });
    }
  },
  // ---- AI relay ----
  async aiRelay(request, env) {
    if (request.method !== "POST") return json({ error: "POST only." }, 405);
    const body = await readBody(request);
    const { model, messages: messages2 } = body || {};
    if (!Array.isArray(messages2) || !messages2.length)
      return json({ error: "messages required" }, 400);
    const wanted = typeof model === "string" && /^[\w.-]{1,64}$/.test(model) ? model : "openai-fast";
    const rawToken = typeof body.token === "string" ? body.token.trim() : "";
    const token = /^[A-Za-z0-9._~-]{20,256}$/.test(rawToken) ? rawToken : "";
    // Optional server key lifts Pollinations' shared-IP daily free limit. The
    // browser path in copilot.js is primary; this remains the last fallback.
    const pollKey = String((env && env.POLLINATIONS_API_KEY) || "").trim();
    const auth = token || (/^[A-Za-z0-9._~-]{20,256}$/.test(pollKey) ? pollKey : "");
    const callUpstream = (m) => fetch("https://text.pollinations.ai/openai", {
      method: "POST",
      headers: auth ? { "Content-Type": "application/json", Authorization: "Bearer " + auth } : { "Content-Type": "application/json" },
      body: JSON.stringify({ model: m, messages: messages2, stream: true, referrer: "haze" }),
      signal: AbortSignal.timeout(6e4)
    });
    try {
      let upstream = await callUpstream(wanted);
      /* with a seed token, surface the real error instead of silently downgrading;
         keyless requests get the anonymous openai-fast fallback */
      if (!upstream.ok && !token && [402, 403, 404].includes(upstream.status) && wanted !== "openai-fast")
        upstream = await callUpstream("openai-fast");
      if (!upstream.ok)
        return new Response(await upstream.text().catch(() => ""), {
          status: upstream.status
        });
      return new Response(upstream.body, {
        status: 200,
        headers: {
          "Content-Type": upstream.headers.get("content-type") || "text/event-stream"
        }
      });
    } catch (e) {
      return json({ error: String(e?.message || e) }, 502);
    }
  },
  // ---- search suggestions (duckduckgo autocomplete, straight back) ----
  async suggest(url) {
    const q = String(url.searchParams.get("q") || "").slice(0, 128);
    if (!q) return json({ suggestions: [] }, 200, { "Cache-Control": "no-store" });
    try {
      const r = await fetch("https://duckduckgo.com/ac/?q=" + encodeURIComponent(q) + "&type=list", {
        signal: AbortSignal.timeout(8000),
        headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" }
      });
      if (!r.ok) return json({ suggestions: [] }, 200, { "Cache-Control": "no-store" });
      const data = await r.json().catch(() => null);
      const list = Array.isArray(data) && Array.isArray(data[1]) ? data[1].slice(0, 8) : [];
      return json({ suggestions: list }, 200, { "Cache-Control": "no-store" });
    } catch {
      return json({ suggestions: [] }, 200, { "Cache-Control": "no-store" });
    }
  },
  // ---- online presence (heartbeat count) ----
  async onlineBeat(url) {
    const cid = String(url.searchParams.get("cid") || "").replace(/[^\w-]/g, "").slice(0, 64);
    const now = Date.now();
    if (cid) onlineCid.set(cid, now);
    for (const [k, t] of onlineCid) if (now - t > ONLINE_TTL) onlineCid.delete(k);
    return json({ online: onlineCid.size, now }, 200, { "Cache-Control": "no-store" });
  }
};
var ONLINE_TTL = 75e3;
var onlineCid = new Map();

// ---- wisp (websocket TCP proxy for the browsing engine, per wisp.mercurywork.shop) ----
var WISP_TD = new TextDecoder();
var WISP_TC = new TextEncoder();
var WISP_PORTS = new Set([80, 443, 8080, 8443]);
var WISP_MAX_STREAMS = 48;
var WISP_MAX_CONNS_PER_IP = 8;
var WISP_HANDSHAKE_MS = 10000;
var wispConns = new Map();

function wispHostBlocked(host) {
  const h = String(host || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (!h) return true;
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^169\.254\./.test(h) || /^192\.168\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (h === "::1" || /^f[cd][0-9a-f]{2}:/i.test(h) || /^fe80:/i.test(h)) return true;
  return false;
}

function wispFrame(type, streamId, payload) {
  var p = payload || new Uint8Array(0);
  var out = new Uint8Array(5 + p.length);
  var view = new DataView(out.buffer);
  view.setUint8(0, type);
  view.setUint32(1, streamId, true);
  out.set(p, 5);
  return out;
}
function wispParse(bytes) {
  var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  var type = view.getUint8(0);
  var streamId = view.getUint32(1, true);
  var pkt = { type: type, streamId: streamId, streamType: 0, port: 0, host: "" };
  if (type === 1 && bytes.length >= 8) {
    pkt.streamType = view.getUint8(5);
    pkt.port = view.getUint16(6, true);
    pkt.host = WISP_TD.decode(bytes.subarray(8)).trim();
  }
  return pkt;
}
function wispGrant(n) {
  var p = new Uint8Array(4);
  new DataView(p.buffer).setUint32(0, n, true);
  return p;
}
class WispProxy {
  constructor(ws) {
    this.ws = ws;
    this.streams = new Map();
    this.opening = new Map();
    this.received = 0;
    this.granted = false;
    this.closed = false;
    this.handshakeTimer = setTimeout(() => {
      if (!this.granted) this.cleanup();
    }, WISP_HANDSHAKE_MS);
    ws.addEventListener("message", (event) => { this.onFrame(event.data).catch((e) => console.log("[wisp] msg err", e?.message || e)); });
    ws.addEventListener("close", () => this.cleanup());
    ws.addEventListener("error", () => this.cleanup());
  }
  async onFrame(data) {
    try {
      var arr;
      if (typeof data === "string") { arr = WISP_TC.encode(data); }
      else if (data instanceof Blob) { arr = new Uint8Array(await data.arrayBuffer()); }
      else { arr = new Uint8Array(data);
        if (arr.length === 0 && data && data.size) arr = new Uint8Array(await data.arrayBuffer());
      }
      if (!arr || !arr.length) return;
      this.route(arr);
    } catch (e) { console.log("[wisp] parse err", e?.message || e); }
  }
  grant(id, n) { this.send(3, id, wispGrant(n)); }
  send(type, id, payload) {
    try { this.ws.send(wispFrame(type, id, payload)); } catch (e) {}
  }
  cleanup() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.handshakeTimer);
    for (var [id, s] of [...this.streams.entries()]) {
      this.streams.delete(id);
      try { s.close(); } catch (e) {}
    }
    for (var id of [...this.opening.keys()]) this.opening.delete(id);
    try { this.ws.close(1000); } catch (e) {}
  }
  closeStream(id, reason) {
    var s = this.streams.get(id);
    this.streams.delete(id);
    this.opening.delete(id);
    try { s.close(); } catch (e) {}
    if (reason != null) this.send(4, id, new Uint8Array([reason]));
  }
  route(bytes) {
    if (bytes.length < 5) return;
    var pkt = wispParse(bytes);
    if (pkt.type === 5) {
      // wisp v2 handshake: report version 2.0, no negotiated extensions
      clearTimeout(this.handshakeTimer);
      this.send(5, 0, new Uint8Array([2, 0]));
      return;
    }
    if (!this.granted) {
      // v1 baseline: grant the client's initial send buffer on stream 0
      this.granted = true;
      clearTimeout(this.handshakeTimer);
      this.grant(0, 128);
    }
    if (pkt.type === 1) {
      if (pkt.streamType !== 1) {
        this.closeStream(pkt.streamId, 0x41); // InvalidInfo: no UDP ext
        return;
      }
      if (!WISP_PORTS.has(pkt.port)) {
        this.closeStream(pkt.streamId, 0x41); // web ports only
        return;
      }
      if (wispHostBlocked(pkt.host)) {
        this.closeStream(pkt.streamId, 0x42); // UnreachableHost: no internal targets
        return;
      }
      this.openStream(pkt.streamId, pkt.host, pkt.port);
      return;
    }
    if (pkt.type === 2) {
      var s = this.streams.get(pkt.streamId);
      if (!s) {
        // stream still connecting: hold the data until it opens
        var pend = this.opening.get(pkt.streamId);
        if (pend) pend.push(bytes.subarray(5));
        else this.closeStream(pkt.streamId, 0x43); // NoResponse
        return;
      }
      s.received++;
      if (s.received % 64 === 0) this.grant(pkt.streamId, 128);
      Promise.resolve(s.writer.write(bytes.subarray(5))).catch(() => this.closeStream(pkt.streamId, 0x03));
      return;
    }
    if (pkt.type === 4) {
      this.closeStream(pkt.streamId, null);
      return;
    }
    // 0x03 CONTINUE from client: we always pump, so nothing to do
  }
  async openStream(id, host, port) {
    if (this.closed) return;
    if (this.streams.size + this.opening.size >= WISP_MAX_STREAMS) {
      this.closeStream(id, 0x41); // stream budget for this socket is spent
      return;
    }
    if (this.streams.has(id) || this.opening.has(id)) return;
    var pend = [];
    this.opening.set(id, pend);
    var socket;
    var writer;
    try {
      socket = connect({ hostname: host, port: Number(port) || 80 });
      await Promise.race([
        socket.opened,
        new Promise((_, reject) => setTimeout(() => reject(new Error("connect timeout")), 8000))
      ]);
      writer = socket.writable.getWriter();
    } catch (e) {
      console.log("[wisp] openStream failed", id, e?.message || e);
      this.opening.delete(id);
      this.closeStream(id, 0x42); // UnreachableHost
      return;
    }
    if (!this.streams.has(id)) {
      var entry = { socket, writer, received: 0, close: () => { try { socket.close(); } catch (e) {} } };
      this.streams.set(id, entry);
    }
    this.opening.delete(id);
    if (pend.length) {
      for (var chunk of pend) {
        try { await writer.write(chunk); } catch (e) { this.closeStream(id, 0x03); return; }
      }
    }
    (async () => {
      try {
        var reader = socket.readable.getReader();
        while (true) {
          var { done, value } = await reader.read();
          if (done) break;
          if (!this.streams.has(id)) break;
          this.send(2, id, value);
        }
        this.closeStream(id, null);
      } catch (e) {
        this.closeStream(id, 0x03); // NetworkError
      }
      try { writer.releaseLock(); } catch (e) {}
    })();
  }
}
async function handleWisp(request, ctx, env) {
  if ((request.headers.get("Upgrade") || "").toLowerCase() !== "websocket") {
    return new Response("Expected websocket upgrade", { status: 426 });
  }
  const expected = String((env && env.APP_ORIGIN) || "").replace(/\/$/, "");
  const origin = String(request.headers.get("Origin") || "");
  if (expected && origin !== expected) {
    return new Response("Origin not allowed", { status: 403 });
  }
  // An Origin header alone is spoofable outside a browser, so the tunnel is
  // tied to a real account instead of being an anonymous TCP relay.
  const user = await currentUser(request, env);
  if (!user) {
    return new Response("Sign in to use the Wisp tunnel", { status: 401 });
  }
  const ip = String(request.headers.get("cf-connecting-ip") || "local").slice(0, 64);
  const open = wispConns.get(ip) || 0;
  if (open >= WISP_MAX_CONNS_PER_IP) {
    return new Response("Too many tunnel connections", { status: 429 });
  }
  wispConns.set(ip, open + 1);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    const left = (wispConns.get(ip) || 1) - 1;
    if (left > 0) wispConns.set(ip, left);
    else wispConns.delete(ip);
  };
  var pair = new WebSocketPair();
  var [client, server] = Object.values(pair);
  server.accept();
  var proxy = new WispProxy(server);
  server.addEventListener("close", release);
  server.addEventListener("error", release);
  if (ctx && ctx.waitUntil) {
    ctx.waitUntil(new Promise((resolve) => {
      server.addEventListener("close", resolve);
      server.addEventListener("error", resolve);
    }));
  }
  return new Response(null, { status: 101, webSocket: client });
}

var authClient = null;
var authHandler = null;
var accountSchemaReady = false;
var hazeSchemaReady = false;
var ACCOUNT_NO_STORE = { "Cache-Control": "private, no-store" };
var HAZE_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
var HAZE_PASSWORD_ITERATIONS = 100000;

function hazeSecure(env) {
  try { return new URL(env.APP_ORIGIN).protocol === "https:"; } catch { return true; }
}

function hazeSessionCookieName(env) {
  return hazeSecure(env) ? "__Host-haze_session" : "haze_session";
}

function hazeCookie(env, name, value, maxAge) {
  return name + "=" + value + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + maxAge + (hazeSecure(env) ? "; Secure" : "");
}

function hazeClearSessionCookie(env) {
  return hazeCookie(env, hazeSessionCookieName(env), "", 0);
}

function hazeFreebuffClears(env) {
  const names = hazeSecure(env) ? ["__Host-freebuff_session", "freebuff_session"] : ["freebuff_session"];
  return names.map((name) => hazeCookie(env, name, "", 0));
}

function hazeReadCookie(request, name) {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const at = part.indexOf("=");
    if (at < 0) continue;
    if (part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return "";
}

function hazeRandomBytes(length) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

function hazeB64url(bytes) {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function hazeFromB64url(value) {
  const text = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = text + "=".repeat((4 - (text.length % 4)) % 4);
  const raw = atob(padded);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function hazeHex(bytes) {
  let text = "";
  for (const byte of bytes) text += byte.toString(16).padStart(2, "0");
  return text;
}

function hazeFromHex(value) {
  const text = String(value || "");
  const bytes = new Uint8Array(Math.floor(text.length / 2));
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(text.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

async function hazeSha256(value) {
  const bits = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return hazeHex(new Uint8Array(bits));
}

async function hazePasswordHash(password, saltHex, iterations) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: hazeFromHex(saltHex), iterations, hash: "SHA-256" },
    key,
    256
  );
  return hazeHex(new Uint8Array(bits));
}

function hazeEqual(left, right) {
  const a = String(left || "");
  const b = String(right || "");
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function hazeWithCookies(response, cookies) {
  if (!cookies || !cookies.length) return response;
  const headers = new Headers(response.headers);
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function ensureHazeSchema(env) {
  if (!env.DB) return false;
  if (hazeSchemaReady) return true;
  await env.DB.batch([
    env.DB.prepare(
      "CREATE TABLE IF NOT EXISTS haze_users (" +
        "id TEXT PRIMARY KEY, email TEXT NOT NULL COLLATE NOCASE UNIQUE, name TEXT, " +
        "salt TEXT NOT NULL, hash TEXT NOT NULL, iterations INTEGER NOT NULL, created_at INTEGER NOT NULL)"
    ),
    env.DB.prepare(
      "CREATE TABLE IF NOT EXISTS haze_sessions (" +
        "token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)"
    ),
    env.DB.prepare("CREATE INDEX IF NOT EXISTS haze_sessions_user ON haze_sessions(user_id)"),
    env.DB.prepare(
      "CREATE TABLE IF NOT EXISTS haze_auth_rate (key TEXT PRIMARY KEY, count INTEGER NOT NULL, reset_at INTEGER NOT NULL)"
    )
  ]);
  hazeSchemaReady = true;
  return true;
}

async function hazeRateAllowed(env, key, limit, windowMs) {
  const now = Date.now();
  const row = await env.DB.prepare("SELECT count, reset_at FROM haze_auth_rate WHERE key = ?").bind(key).first();
  if (!row || Number(row.reset_at) <= now) {
    await env.DB.prepare(
      "INSERT INTO haze_auth_rate (key, count, reset_at) VALUES (?, 1, ?) " +
        "ON CONFLICT(key) DO UPDATE SET count = 1, reset_at = excluded.reset_at"
    ).bind(key, now + windowMs).run();
    return true;
  }
  if (Number(row.count) >= limit) return false;
  await env.DB.prepare("UPDATE haze_auth_rate SET count = count + 1 WHERE key = ?").bind(key).run();
  return true;
}

async function hazeCreateSession(env, userId) {
  const token = hazeB64url(hazeRandomBytes(32));
  const tokenHash = await hazeSha256(token);
  const now = Date.now();
  await env.DB.prepare(
    "INSERT INTO haze_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)"
  ).bind(tokenHash, userId, now, now + HAZE_SESSION_TTL_MS).run();
  try { await env.DB.prepare("DELETE FROM haze_sessions WHERE expires_at <= ?").bind(now).run(); } catch {}
  return token;
}

async function hazeSessionUser(request, env) {
  if (!env.DB) return null;
  const token = hazeReadCookie(request, hazeSessionCookieName(env));
  if (!token || token.length > 120) return null;
  await ensureHazeSchema(env);
  const tokenHash = await hazeSha256(token);
  const row = await env.DB.prepare(
    "SELECT s.expires_at, u.id, u.email, u.name FROM haze_sessions s " +
      "JOIN haze_users u ON u.id = s.user_id WHERE s.token_hash = ?"
  ).bind(tokenHash).first();
  if (!row) return null;
  if (Number(row.expires_at) <= Date.now()) {
    try { await env.DB.prepare("DELETE FROM haze_sessions WHERE token_hash = ?").bind(tokenHash).run(); } catch {}
    return null;
  }
  return { sub: "haze:" + row.id, email: row.email, name: row.name || row.email, picture: null, provider: "haze" };
}

async function currentUser(request, env) {
  try {
    const haze = await hazeSessionUser(request, env);
    if (haze) return haze;
  } catch (e) {
    console.error("haze id read:", e?.message || e);
  }
  if (authClient) {
    try {
      const user = await authClient.getUser(request);
      if (user) return { ...user, provider: "freebuff" };
    } catch (e) {
      console.error("freebuff session read:", e?.message || e);
    }
  }
  return null;
}

function hazeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function hazeValidEmail(email) {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

function hazeName(value, email) {
  const name = String(value || "").trim().replace(/\s+/g, " ").slice(0, 80);
  return name || email.split("@")[0];
}

function hazePublicUser(row) {
  return { sub: "haze:" + row.id, email: row.email, name: row.name || row.email, picture: null, provider: "haze" };
}

async function hazeRegister(request, env) {
  if (request.method !== "POST") return json({ error: "POST only." }, 405, ACCOUNT_NO_STORE);
  if (!isSameOriginRequest(request, env.APP_ORIGIN)) return json({ error: "Cross-origin request refused." }, 403, ACCOUNT_NO_STORE);
  if (!env.DB) return json({ error: "Accounts are not configured." }, 503, ACCOUNT_NO_STORE);
  const body = await readBody(request);
  const email = hazeEmail(body.email);
  const password = typeof body.password === "string" ? body.password : "";
  if (!hazeValidEmail(email)) return json({ error: "Enter a valid email address." }, 400, ACCOUNT_NO_STORE);
  if (password.length < 8 || password.length > 200) return json({ error: "Use a password between 8 and 200 characters." }, 400, ACCOUNT_NO_STORE);
  const ip = request.headers.get("cf-connecting-ip") || "local";
  let stage = "schema";
  try {
    await ensureHazeSchema(env);
    stage = "rate";
    if (!(await hazeRateAllowed(env, "register:" + ip, 10, 10 * 60 * 1000))) {
      return json({ error: "Too many attempts. Try again in a few minutes." }, 429, ACCOUNT_NO_STORE);
    }
    stage = "lookup";
    const existing = await env.DB.prepare("SELECT id FROM haze_users WHERE email = ?").bind(email).first();
    if (existing) return json({ error: "An account with that email already exists. Sign in instead." }, 409, ACCOUNT_NO_STORE);
    stage = "hash";
    const salt = hazeHex(hazeRandomBytes(16));
    const hash = await hazePasswordHash(password, salt, HAZE_PASSWORD_ITERATIONS);
    stage = "insert";
    const id = "hz_" + hazeB64url(hazeRandomBytes(12));
    const name = hazeName(body.name, email);
    await env.DB.prepare(
      "INSERT INTO haze_users (id, email, name, salt, hash, iterations, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).bind(id, email, name, salt, hash, HAZE_PASSWORD_ITERATIONS, Date.now()).run();
    stage = "session";
    const token = await hazeCreateSession(env, id);
    const user = hazePublicUser({ id, email, name });
    return hazeWithCookies(json({ ok: true, user }, 200, ACCOUNT_NO_STORE), [
      hazeCookie(env, hazeSessionCookieName(env), token, HAZE_SESSION_TTL_MS / 1000),
      ...hazeFreebuffClears(env)
    ]);
  } catch (e) {
    console.error("haze id register:", stage, e?.message || e);
    return json({ error: "Could not create the account right now." }, 503, ACCOUNT_NO_STORE);
  }
}

async function hazeLogin(request, env) {
  if (request.method !== "POST") return json({ error: "POST only." }, 405, ACCOUNT_NO_STORE);
  if (!isSameOriginRequest(request, env.APP_ORIGIN)) return json({ error: "Cross-origin request refused." }, 403, ACCOUNT_NO_STORE);
  if (!env.DB) return json({ error: "Accounts are not configured." }, 503, ACCOUNT_NO_STORE);
  const body = await readBody(request);
  const email = hazeEmail(body.email);
  const password = typeof body.password === "string" ? body.password : "";
  if (!hazeValidEmail(email) || !password || password.length > 200) {
    return json({ error: "Email or password is incorrect." }, 401, ACCOUNT_NO_STORE);
  }
  const ip = request.headers.get("cf-connecting-ip") || "local";
  try {
    await ensureHazeSchema(env);
    if (!(await hazeRateAllowed(env, "login:" + ip + ":" + email, 8, 10 * 60 * 1000))) {
      return json({ error: "Too many attempts. Try again in a few minutes." }, 429, ACCOUNT_NO_STORE);
    }
    const row = await env.DB.prepare(
      "SELECT id, email, name, salt, hash, iterations FROM haze_users WHERE email = ?"
    ).bind(email).first();
    if (!row) {
      await hazePasswordHash(password, "00000000000000000000000000000000", HAZE_PASSWORD_ITERATIONS);
      return json({ error: "Email or password is incorrect." }, 401, ACCOUNT_NO_STORE);
    }
    const hash = await hazePasswordHash(password, row.salt, Number(row.iterations) || HAZE_PASSWORD_ITERATIONS);
    if (!hazeEqual(hash, row.hash)) return json({ error: "Email or password is incorrect." }, 401, ACCOUNT_NO_STORE);
    const token = await hazeCreateSession(env, row.id);
    return hazeWithCookies(json({ ok: true, user: hazePublicUser(row) }, 200, ACCOUNT_NO_STORE), [
      hazeCookie(env, hazeSessionCookieName(env), token, HAZE_SESSION_TTL_MS / 1000),
      ...hazeFreebuffClears(env)
    ]);
  } catch (e) {
    console.error("haze id login:", e?.message || e);
    return json({ error: "Could not sign in right now." }, 503, ACCOUNT_NO_STORE);
  }
}

async function hazeLogout(request, env) {
  if (request.method !== "POST") return json({ error: "POST only." }, 405, ACCOUNT_NO_STORE);
  if (!isSameOriginRequest(request, env.APP_ORIGIN)) return json({ error: "Cross-origin request refused." }, 403, ACCOUNT_NO_STORE);
  const token = hazeReadCookie(request, hazeSessionCookieName(env));
  if (token && env.DB) {
    try {
      await ensureHazeSchema(env);
      await env.DB.prepare("DELETE FROM haze_sessions WHERE token_hash = ?").bind(await hazeSha256(token)).run();
    } catch (e) {
      console.error("haze id logout:", e?.message || e);
    }
  }
  return hazeWithCookies(json({ ok: true }, 200, ACCOUNT_NO_STORE), [hazeClearSessionCookie(env)]);
}

function setupAuth(env) {
  if (!authHandler) {
    const origin = String(env.APP_ORIGIN || "");
    const local = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(origin);
    authClient = createFreebuffAuth({
      clientId: env.FREEBUFF_CLIENT_ID,
      issuer: env.FREEBUFF_ISSUER,
      baseUrl: origin,
      allowInsecureLocalhost: local
    });
    authHandler = authClient.wrap((request, env2, ctx2) => worker_default.fetch(request, env2, ctx2));
  }
  return authHandler;
}

async function ensureAccountSchema(env) {
  if (!env.DB) return false;
  if (!accountSchemaReady) {
    await env.DB.prepare(
      "CREATE TABLE IF NOT EXISTS haze_accounts (" +
        "sub TEXT PRIMARY KEY, email TEXT, name TEXT, picture TEXT, " +
        "data TEXT NOT NULL, updated_at INTEGER NOT NULL)"
    ).run();
    accountSchemaReady = true;
  }
  return true;
}

async function accountMe(request, env) {
  if (request.method !== "GET") return json({ error: "GET only." }, 405, ACCOUNT_NO_STORE);
  if (!authClient && !env.DB) return json({ error: "Accounts are not configured." }, 503, ACCOUNT_NO_STORE);
  const user = await currentUser(request, env);
  if (!user) return json({ error: "Sign in required." }, 401, ACCOUNT_NO_STORE);
  let storage = false;
  try {
    storage = await ensureAccountSchema(env);
  } catch (e) {
    console.error("haze account schema:", e?.message || e);
  }
  if (!storage) return json({ user, data: null, updatedAt: null, storage: false }, 200, ACCOUNT_NO_STORE);
  let row = null;
  try {
    row = await env.DB.prepare("SELECT data, updated_at FROM haze_accounts WHERE sub = ?")
      .bind(user.sub)
      .first();
  } catch (e) {
    console.error("haze account read:", e?.message || e);
    return json({ error: "Account storage is unavailable." }, 503, ACCOUNT_NO_STORE);
  }
  let data = null;
  if (row && row.data) {
    try { data = JSON.parse(row.data); } catch {}
  }
  return json({ user, data, updatedAt: row?.updated_at || null, storage: true }, 200, ACCOUNT_NO_STORE);
}

async function accountSave(request, env) {
  if (request.method !== "PUT") return json({ error: "PUT only." }, 405, ACCOUNT_NO_STORE);
  if (!env.DB) return json({ error: "Account storage is unavailable." }, 503, ACCOUNT_NO_STORE);
  if (!isSameOriginRequest(request, env.APP_ORIGIN)) {
    return json({ error: "Cross-origin request refused." }, 403, ACCOUNT_NO_STORE);
  }
  const user = await currentUser(request, env);
  if (!user) return json({ error: "Sign in required." }, 401, ACCOUNT_NO_STORE);
  const body = await readBody(request);
  const data = body && body.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return json({ error: "Expected a data object." }, 400, ACCOUNT_NO_STORE);
  }
  let encoded;
  try { encoded = JSON.stringify(data); } catch {}
  if (!encoded || encoded.length > 120000) {
    return json({ error: "Saved data is too large." }, 413, ACCOUNT_NO_STORE);
  }
  if (!env.DB) return json({ error: "Account storage is unavailable." }, 503, ACCOUNT_NO_STORE);
  try {
    await ensureAccountSchema(env);
    const now = Date.now();
    await env.DB.prepare(
      "INSERT INTO haze_accounts (sub, email, name, picture, data, updated_at) " +
        "VALUES (?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT(sub) DO UPDATE SET email=excluded.email, name=excluded.name, " +
        "picture=excluded.picture, data=excluded.data, updated_at=excluded.updated_at"
    ).bind(user.sub, user.email || null, user.name || null, user.picture || null, encoded, now).run();
    return json({ ok: true, updatedAt: now }, 200, ACCOUNT_NO_STORE);
  } catch (e) {
    console.error("haze account write:", e?.message || e);
    return json({ error: "Account storage is unavailable." }, 503, ACCOUNT_NO_STORE);
  }
}

// ---- GitHub repo runner ----
// /gh/<owner>/<repo>@<ref>/<path> serves a repo's files from the jsDelivr mirror.
// jsDelivr labels .html as text/plain, which browsers render as source; here the
// worker answers with text/html and rewrites root-absolute asset paths, so the
// repo opens as a real hosted page on this origin (no iframe, no file listing).
async function ghProxy(request, url) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  const rest = url.pathname.slice("/gh/".length);
  const parts = rest.split("/");
  const spec = (parts[0] || "") + "/" + (parts[1] || "");
  const filePath = parts.slice(2).join("/");
  const m = /^([A-Za-z0-9._-]{1,80})\/([A-Za-z0-9._-]{1,120})@([A-Za-z0-9._/-]{1,160})$/.exec(spec);
  if (!m || !filePath || filePath.includes("..")) {
    return new Response("Expected /gh/owner/repo@branch/file", { status: 400 });
  }
  const [, owner, repo, ref] = m;
  const basePath = "/gh/" + owner + "/" + repo + "@" + ref + "/";
  // root-absolute paths in the page mean "site root", which for the repo is the
  // folder the entry page lives in (public/, dist/, ...)
  const dirPath = basePath + filePath.replace(/[^/]*$/, "");
  // l= is the generator's fresh-link token: it must not reach the mirror
  const query = new URLSearchParams(url.search);
  query.delete("l");
  const extra = query.toString();
  const upstream =
    "https://cdn.jsdelivr.net/gh/" +
    owner + "/" + repo + "@" + ref + "/" + filePath +
    (extra ? "?" + extra : "");
  let res;
  try {
    res = await fetch(upstream, {
      headers: { "User-Agent": "haze/1.0", Accept: "*/*" },
      signal: AbortSignal.timeout(15000),
      cf: { cacheEverything: true, cacheTtl: 300 },
    });
  } catch (e) {
    return new Response("The mirror did not answer.", { status: 504 });
  }
  if (!res.ok) {
    return new Response("Not found on the mirror.", { status: res.status });
  }
  const type = (res.headers.get("content-type") || "").toLowerCase();
  // jsDelivr labels every .html as text/plain; the extension is the real signal
  if (type.includes("html") || /\.html?$/i.test(filePath)) {
    let html = await res.text();
    // a repo page must not register a service worker that would control this
    // origin, and its own worker paths only exist in its real deployment
    const swGuard =
      '<script>try{Object.defineProperty(navigator,"serviceWorker",{value:undefined,configurable:true})}catch(e){}</script>';
    html = html
      .replace(/<base\b[^>]*>/gi, "")
      .replace(/<head([^>]*)>/i, "<head$1>" + swGuard)
      .replace(/(\s(?:src|href|action)\s*=\s*["'])\/(?!\/)/gi, "$1" + dirPath);
    return new Response(request.method === "HEAD" ? null : html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "public, max-age=60",
        "X-Haze-Repo": owner + "/" + repo + "@" + ref,
      },
    });
  }
  return new Response(request.method === "HEAD" ? null : res.body, {
    status: 200,
    headers: {
      "Content-Type": type || "application/octet-stream",
      "Cache-Control": "public, max-age=300",
    },
  });
}

var worker_default = {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const p = url.pathname;
    if (p === "/music/search") return routes.musicSearch(url);
    if (p === "/search/suggest") return routes.suggest(url);
    if (p === "/music/yt") return routes.musicYt(url);
    if (p === "/chat/auth") return routes.chatAuth(request);
    if (p === "/chat/guest") return routes.chatGuest(request);
    if (p === "/chat/messages") return routes.chatMessages(request, url);
    if (p === "/chat/react") return routes.chatReact(request);
    if (p === "/games/zones.json") return routes.gamesZones();
    if (p.startsWith("/games/play/"))
      return routes.gamesPlay(decodeURIComponent(p.slice("/games/play/".length).split("/")[0]));
    if (p === "/ai/relay") return routes.aiRelay(request, env);
    if (p === "/ai/airforce/models") return routes.afModels(request, env);
    if (p === "/ai/airforce") return routes.afChat(request, env);
    if (p === "/ai/openrouter") return routes.orChat(request, env);
    if (p === "/ai/gemini") return routes.gmChat(request, env);
    if (p === "/ai/groq") return routes.gqChat(request, env);
    if (p === "/ai/deepseek") return routes.dsChat(request, env);
    if (p === "/ai/ollama") return routes.olChat(request, env);
    if (p === "/ai/gateway/models") return routes.gwModels(request, env);
    if (p === "/ai/gateway") return routes.gwChat(request, env);
    if (p === "/api/online") return routes.onlineBeat(url);
    if (p === "/api/auth/haze/register") return hazeRegister(request, env);
    if (p === "/api/auth/haze/login") return hazeLogin(request, env);
    if (p === "/api/auth/haze/logout") return hazeLogout(request, env);
    if (p === "/api/account/me") return accountMe(request, env);
    if (p === "/api/account/data") return accountSave(request, env);
    if (p.startsWith("/gh/")) return ghProxy(request, url);
    if (p === "/wisp/" || p.startsWith("/wisp/"))
      return handleWisp(request, ctx, env);
    return env.ASSETS.fetch(request);
  }
};
export default {
  async fetch(request, env, ctx) {
    if (!env.FREEBUFF_CLIENT_ID || !env.APP_ORIGIN) {
      return worker_default.fetch(request, env, ctx);
    }
    try {
      const response = await setupAuth(env)(request, env, ctx);
      if (new URL(request.url).pathname === "/auth/freebuff/callback" && response.status === 303) {
        return hazeWithCookies(response, [hazeClearSessionCookie(env)]);
      }
      return response;
    } catch (e) {
      console.error("haze auth unavailable:", e?.message || e);
      return worker_default.fetch(request, env, ctx);
    }
  }
};
