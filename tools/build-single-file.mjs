#!/usr/bin/env node
/* Builds the single-file build of the Haze web app.
 *
 *   node tools/build-single-file.mjs
 *
 * output:
 *   public/haze-site.html  the whole site (index.html + every local style,
 *                          script, icon and the games/AI pages) in one file
 *   public/haze.svg        an SVG document that boots that same file
 *
 * The browsing engine (/scramjet, /uv, /baremux, /epoxy, /controller) is left as
 * script tags pointing at the site root: a service worker and its wasm can only
 * be fetched from a real URL, so they cannot live inside an HTML document.
 * Serve haze-site.html from the site root and the engine resolves as usual.
 *
 * haze.svg frames haze-site.html by URL rather than embedding its bytes. A
 * srcdoc document has the URL about:srcdoc and the origin "null", and scramjet
 * builds every proxy URL against location.href, so a site opened from an
 * embedded copy dies with "Failed to construct 'URL': Invalid URL". Framing the
 * real file keeps the SVG tiny and the proxy working.
 */
import { readFileSync, writeFileSync, statSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const pub = join(root, "public");

const ENGINE_PREFIXES = ["/scramjet/", "/uv/", "/baremux/", "/epoxy/", "/controller/"];

const MIME = {
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
};

/** Resolve a document reference to a file inside public/, or null for remote/engine refs. */
function localFile(ref) {
  if (!ref) return null;
  const clean = ref.split("#")[0].split("?")[0].trim();
  if (!clean || clean.startsWith("#")) return null;
  if (/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(clean)) return null;
  if (clean.startsWith("data:") || clean.startsWith("blob:")) return null;
  if (ENGINE_PREFIXES.some((p) => clean.startsWith(p))) return null;
  const path = join(pub, clean.replace(/^\/+/, ""));
  try {
    return statSync(path).isFile() ? path : null;
  } catch {
    return null;
  }
}

function dataUri(path) {
  const ext = path.slice(path.lastIndexOf(".")).toLowerCase();
  const mime = MIME[ext] || "application/octet-stream";
  return `data:${mime};base64,${readFileSync(path).toString("base64")}`;
}

/* inline scripts must not close their own tag early */
const scriptSafe = (js) => js.replace(/<\/script/gi, "<\\/script");
const styleSafe = (css) => css.replace(/<\/style/gi, "<\\/style");

function inlineLinks(html) {
  return html.replace(/<link\b[^>]*>/gi, (tag) => {
    const href = tag.match(/\bhref=["']([^"']+)["']/i);
    if (!href) return tag;
    const file = localFile(href[1]);

    if (/\brel=["']?icon\b/i.test(tag)) {
      if (!file || !MIME[file.slice(file.lastIndexOf(".")).toLowerCase()]) return tag;
      return `<link rel="icon" href="${dataUri(file)}" type="${MIME[file.slice(file.lastIndexOf(".")).toLowerCase()]}" />`;
    }

    if (!/\brel=["']?stylesheet\b/i.test(tag)) return tag;
    if (!file || !file.endsWith(".css")) return tag;
    return `<style data-inlined="${href[1]}">\n${styleSafe(readFileSync(file, "utf8"))}\n</style>`;
  });
}

function inlineImages(html) {
  return html.replace(/<img\b[^>]*>/gi, (tag) => {
    const src = tag.match(/\bsrc=["']([^"']+)["']/i);
    if (!src) return tag;
    const file = localFile(src[1]);
    if (!file) return tag;
    const ext = file.slice(file.lastIndexOf(".")).toLowerCase();
    if (!MIME[ext]) return tag;
    return tag.replace(src[0], `src="${dataUri(file)}"`);
  });
}

function inlineScripts(html) {
  const deferred = [];
  html = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (tag, attrs, body) => {
    const src = attrs.match(/\bsrc=["']([^"']+)["']/i);
    if (!src || body.trim()) return tag;
    const file = localFile(src[1]);
    if (!file || !file.endsWith(".js")) return tag;

    const code = scriptSafe(readFileSync(file, "utf8"));
    const isModule = /\btype=["']module["']/i.test(attrs);
    const waits = !isModule && (/\bdefer\b/i.test(attrs) || /\basync\b/i.test(attrs));
    const open = isModule
      ? `<script type="module" data-inlined="${src[1]}">`
      : `<script data-inlined="${src[1]}">`;
    const block = `${open}\n${code}\n</script>`;

    // a classic defer/async script used to run after the document was parsed;
    // an inline one would run immediately, so move it to the end of the body
    if (waits) {
      deferred.push(block);
      return `<!-- inlined ${src[1]} (moved to end of body) -->`;
    }
    return block;
  });

  if (deferred.length) {
    // the first </body> in the document can sit inside a template string in one
    // of the scripts we just inlined, so splice at the real end of the body
    const at = html.lastIndexOf("</body>");
    const block = `${deferred.join("\n")}\n`;
    html = at === -1 ? html + block : html.slice(0, at) + block + html.slice(at);
  }
  return html;
}

function inlineFrames(html, depth) {
  if (depth > 0) return html; // sub-pages are leaves
  return html.replace(/<iframe\b([^>]*)>\s*<\/iframe>/gi, (tag, attrs) => {
    const src = attrs.match(/\bsrc=["']([^"']+)["']/i);
    if (!src) return tag;
    const file = localFile(src[1]);
    if (!file || !file.endsWith(".html")) return tag;
    const sub = inlineDocument(readFileSync(file, "utf8"), depth + 1);
    const escaped = sub.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
    const rest = attrs.replace(/\s*src=["'][^"']+["']/i, "");
    return `<iframe${rest} srcdoc="${escaped}"></iframe>`;
  });
}

function inlineDocument(html, depth = 0) {
  let out = inlineLinks(html);
  out = inlineImages(out);
  out = inlineScripts(out);
  out = inlineFrames(out, depth);
  return out;
}

/* ---------------------------------------------------------------- build */

const source = readFileSync(join(pub, "index.html"), "utf8");
let single = inlineDocument(source, 0);

single = single.replace(
  /^<!doctype html>/i,
  `<!doctype html>\n<!-- Haze — the entire site in one document. Generated from public/index.html by tools/build-single-file.mjs. Everything the app is made of is inlined here; the proxy engine (/scramjet, /uv, /epoxy, /controller) still loads from the site root because its service worker and wasm need real URLs. -->`
);

mkdirSync(join(pub), { recursive: true });
writeFileSync(join(pub, "haze-site.html"), single.replace(/\r?\n?$/, "\n"));

const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" style="background:#07070a">
  <title>Haze</title>
  <desc>The Haze web app, running from the single-file build.</desc>
  <foreignObject x="0" y="0" width="100%" height="100%">
    <iframe xmlns="http://www.w3.org/1999/xhtml" id="hz-app" title="Haze" src="haze-site.html" style="display:block;width:100%;height:100%;border:0;background:#07070a"></iframe>
  </foreignObject>
</svg>
`;

writeFileSync(join(pub, "haze.svg"), svg);

const kb = (n) => `${(n / 1024).toFixed(1)} kb`;
console.log(`haze-site.html  ${kb(Buffer.byteLength(single))}`);
console.log(`haze.svg        ${kb(Buffer.byteLength(svg))}`);
