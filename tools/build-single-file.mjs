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
 *
 * Every local reference the build cannot inline is reported as a warning, and
 * the script exits non-zero when that happens: a missing stylesheet, script,
 * image or page must never ship silently as a dead link inside the single file.
 */
import { readFileSync, writeFileSync, statSync } from "node:fs";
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

/* ------------------------------------------------------------- warnings */

const warnings = [];
const reported = new Set();

/** Record a local reference that the build could not fold into the file. */
function warn(message) {
  if (warnings.includes(message)) return;
  warnings.push(message);
  console.warn(`haze: warning: ${message}`);
}

/** Warn once per reference, so the final audit does not repeat a tag's report. */
function warnRef(ref, message) {
  reported.add(cleanRef(ref));
  warn(message);
}

/* ---------------------------------------------------------- resolution */

const cleanRef = (ref) => String(ref ?? "").split("#")[0].split("?")[0].trim();

/** A reference into this site, as a path, or null for anchors, remote URLs and
 *  the engine bundles (served from the site root on purpose). */
function localRef(ref) {
  const clean = cleanRef(ref);
  if (!clean || clean.startsWith("#")) return null;
  if (/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(clean)) return null;
  if (/^(?:data|blob|javascript|mailto|tel|about):/i.test(clean)) return null;
  return ENGINE_PREFIXES.some((prefix) => clean.startsWith(prefix)) ? null : clean;
}

/** Resolve a local reference to a file inside public/, or null when it is not
 *  local or not present on disk. */
function localFile(ref) {
  const clean = localRef(ref);
  if (!clean) return null;
  const path = join(pub, clean.replace(/^\/+/, ""));
  try {
    return statSync(path).isFile() ? path : null;
  } catch {
    return null;
  }
}

/** Missing local file: warn with what referenced it, then let the tag stand. */
function missing(ref, what) {
  if (localRef(ref)) warnRef(ref, `${what} ${ref} is not inlined: no such file in public/`);
}

const extOf = (path) => path.slice(path.lastIndexOf(".")).toLowerCase();

function dataUri(path) {
  const ext = extOf(path);
  const mime = MIME[ext] || "application/octet-stream";
  return `data:${mime};base64,${readFileSync(path).toString("base64")}`;
}

/* inline scripts must not close their own tag early */
const scriptSafe = (js) => js.replace(/<\/script/gi, "<\\/script");
const styleSafe = (css) => css.replace(/<\/style/gi, "<\\/style");

/* Run a tag rewrite over the document's real markup only. Inlined scripts and
   styles contain template strings such as `<img src="${cover}">`; those are
   not document references and must not be treated as missing files. */
function outsideCode(html, transform) {
  const blocks = [];
  const masked = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, (block) => {
    blocks.push(block);
    return `\u0000${blocks.length - 1}\u0000`;
  });
  return transform(masked).replace(/\u0000(\d+)\u0000/g, (_, index) => blocks[Number(index)]);
}

function inlineLinks(html) {
  return outsideCode(html, (markup) => markup.replace(/<link\b[^>]*>/gi, (tag) => {
    const href = tag.match(/\bhref=["']([^"']+)["']/i);
    if (!href) return tag;
    const rel = (tag.match(/\brel=["']?([^"'\s>]+)/i)?.[1] ?? "").toLowerCase();
    const isIcon = rel === "icon" || rel === "shortcut";
    if (rel !== "stylesheet" && !isIcon) return tag; // audited at the end

    const file = localFile(href[1]);
    if (!file) {
      missing(href[1], isIcon ? "icon" : "stylesheet");
      return tag;
    }

    if (isIcon) {
      if (!MIME[extOf(file)]) {
        warnRef(href[1], `icon ${href[1]} is not inlined: unsupported image type`);
        return tag;
      }
      return `<link rel="icon" href="${dataUri(file)}" type="${MIME[extOf(file)]}" />`;
    }

    if (!file.endsWith(".css")) {
      warnRef(href[1], `stylesheet ${href[1]} is not inlined: not a .css file`);
      return tag;
    }
    return `<style data-inlined="${href[1]}">\n${styleSafe(readFileSync(file, "utf8"))}\n</style>`;
  }));
}

function inlineImages(html) {
  return outsideCode(html, (markup) => markup.replace(/<img\b[^>]*>/gi, (tag) => {
    const src = tag.match(/\bsrc=["']([^"']+)["']/i);
    if (!src) return tag;

    const srcset = tag.match(/\bsrcset=["']([^"']+)["']/i);
    if (srcset) {
      for (const candidate of srcset[1].split(",")) {
        const ref = candidate.trim().split(/\s+/)[0];
        if (localRef(ref)) warnRef(ref, `image srcset ${ref} is left as a URL: srcset is not inlined`);
      }
    }

    const file = localFile(src[1]);
    if (!file) {
      missing(src[1], "image");
      return tag;
    }
    if (!MIME[extOf(file)]) {
      warnRef(src[1], `image ${src[1]} is not inlined: unsupported image type`);
      return tag;
    }
    return tag.replace(src[0], `src="${dataUri(file)}"`);
  }));
}

function inlineScripts(html) {
  const deferred = [];
  html = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (tag, attrs, body) => {
    const src = attrs.match(/\bsrc=["']([^"']+)["']/i);
    if (!src || body.trim()) return tag;
    const file = localFile(src[1]);
    if (!file) {
      missing(src[1], "script");
      return tag;
    }
    if (!file.endsWith(".js")) {
      warnRef(src[1], `script ${src[1]} is not inlined: not a .js file`);
      return tag;
    }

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
  return outsideCode(html, (markup) => markup.replace(/<iframe\b([^>]*)>\s*<\/iframe>/gi, (tag, attrs) => {
    const src = attrs.match(/\bsrc=["']([^"']+)["']/i);
    if (!src) return tag;
    const file = localFile(src[1]);
    if (!file) {
      missing(src[1], "iframe");
      return tag;
    }
    if (!file.endsWith(".html")) {
      warnRef(src[1], `iframe ${src[1]} is not inlined: not an .html file`);
      return tag;
    }
    if (depth > 0) {
      warnRef(src[1], `iframe ${src[1]} is left as a URL: frames inside an inlined page are not inlined`);
      return tag;
    }
    const sub = inlineDocument(readFileSync(file, "utf8"), depth + 1);
    const escaped = sub.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
    const rest = attrs.replace(/\s*src=["'][^"']+["']/i, "");
    return `<iframe${rest} srcdoc="${escaped}"></iframe>`;
  }));
}

/* Whatever local reference is still in the finished document was not inlined:
   a tag this builder does not handle, or a reference its regex missed. */
const RESOURCE_TAG = /<(script|link|img|iframe|source|video|audio|embed|object|input)\b([^>]*)>/gi;
const RESOURCE_ATTRS = [
  /\bsrc=["']([^"']+)["']/i,
  /\bhref=["']([^"']+)["']/i,
  /\bposter=["']([^"']+)["']/i,
  /\bdata=["']([^"']+)["']/i,
];

function auditLeftovers(html) {
  // scripts and styles hold template strings that look like markup
  // (<img src="${...}">), so audit only the document's own tags
  const markup = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "");
  let tag;
  RESOURCE_TAG.lastIndex = 0;
  while ((tag = RESOURCE_TAG.exec(markup))) {
    const name = tag[1].toLowerCase();
    for (const pattern of RESOURCE_ATTRS) {
      const attr = tag[2].match(pattern);
      if (!attr) continue;
      const ref = attr[1];
      if (!localRef(ref) || reported.has(cleanRef(ref))) continue;
      if (!localFile(ref)) warnRef(ref, `${name} ${ref} is left as a URL: no such file in public/`);
      else warnRef(ref, `${name} ${ref} is left as a URL: not inlined by the builder`);
    }
  }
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

auditLeftovers(single);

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

if (warnings.length) {
  console.warn(
    `haze: ${warnings.length} local reference${warnings.length === 1 ? "" : "s"} could not be inlined — ` +
      `haze-site.html would ship ${warnings.length === 1 ? "it" : "them"} missing. Files were written anyway.`
  );
  process.exitCode = 1;
} else {
  console.log("haze: every local stylesheet, script, image and page was inlined");
}
