/* ==========================================================================
   Haze — Inspect element panel
   --------------------------------------------------------------------------
   A developer view for the page open in the proxy tab:
     - a DOM tree of the current page; click any node to see its HTML;
     - "Pick" highlights the hovered node inside the page and selects it on
       click;
     - a console line that runs JavaScript in the page's own context.
   It works when the page frame is same-origin with Haze, which is the normal
   case for pages served through the Scramjet or Ultraviolet proxy. A page
   that blocks access shows a plain note instead.
   ========================================================================== */

(function initInspect() {
  "use strict";
  if (window.hazeInspect) return;

  const MAX_NODES = 420;
  const MAX_DEPTH = 14;
  const MAX_HTML = 6000;
  const HOVER_CLASS = "haze-inspect-hover";
  const STYLE_ID = "__haze-inspect-style";

  let root = null;
  let tagEl = null;
  let pickBtn = null;
  let statusEl = null;
  let treeHost = null;
  let codeHost = null;
  let consoleInput = null;
  let consoleOut = null;

  let frameRef = null;
  let docRef = null;
  let winRef = null;
  let boundLoad = null;
  let picking = false;
  let hovered = null;
  let selected = null;
  let rowButtons = [];
  let log = [];

  /* ---------------- frame access ---------------- */

  function currentFrame() {
    return document.getElementById("hzb-embed-frame") || document.getElementById("sj-frame");
  }

  function resolveFrame() {
    const frame = currentFrame();
    if (!frame) return { ok: false, reason: "no-page", frame: null };
    let doc = null;
    try {
      doc = frame.contentDocument;
    } catch {
      doc = null;
    }
    if (!doc || !doc.documentElement) return { ok: false, reason: "cross-origin", frame };
    if (frameRef !== frame) bindFrame(frame);
    frameRef = frame;
    docRef = doc;
    winRef = frame.contentWindow || null;
    return { ok: true, frame, doc, win: winRef };
  }

  function bindFrame(frame) {
    if (boundLoad) {
      try {
        boundLoad.frame.removeEventListener("load", boundLoad.run);
      } catch {}
    }
    const run = () => {
      if (!isOpen()) return;
      stopPicking();
      renderTree();
    };
    frame.addEventListener("load", run);
    boundLoad = { frame, run };
  }

  /* ---------------- small helpers ---------------- */

  function el(tag, attrs, text) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (value == null) continue;
      if (key === "class") node.className = value;
      else if (key === "onclick") node.addEventListener("click", value);
      else node.setAttribute(key, value);
    }
    if (text != null) node.textContent = text;
    return node;
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function nodeLabel(node) {
    let out = "<";
    out += node.tagName ? node.tagName.toLowerCase() : "node";
    if (node.id) out += "#" + node.id;
    const cls = typeof node.className === "string" ? node.className.trim() : "";
    if (cls) out += "." + cls.split(/\s+/).slice(0, 2).join(".");
    out += ">";
    return out;
  }

  function htmlOf(node) {
    let html = "";
    try {
      html = node.outerHTML || "";
    } catch {
      return "(could not read this node)";
    }
    if (html.length > MAX_HTML) html = html.slice(0, MAX_HTML) + "\n\n… truncated — use Copy HTML for the full element.";
    return html;
  }

  /* ---------------- panel DOM ---------------- */

  function build() {
    if (root) return;
    root = el("div", {
      class: "hz-inspect",
      id: "hz-inspect",
      role: "dialog",
      "aria-label": "Inspect element",
      hidden: "",
    });

    const head = el("header", { class: "hz-inspect-head" });
    head.append(
      el("b", {}, "Inspect element"),
      (tagEl = el("span", { class: "hz-inspect-tag" }, "")),
      (pickBtn = el(
        "button",
        { class: "hz-inspect-btn", type: "button", "aria-pressed": "false", title: "Click an element in the page to select it", onclick: togglePicking },
        "Pick"
      )),
      el("button", { class: "hz-inspect-btn", type: "button", title: "Reload the tree from the page", onclick: () => renderTree() }, "↻"),
      el("button", { class: "hz-inspect-btn", type: "button", title: "Close (Esc)", "aria-label": "Close inspect panel", onclick: close }, "×")
    );

    statusEl = el("div", { class: "hz-inspect-status", "aria-live": "polite" }, "");
    treeHost = el("div", { class: "hz-inspect-tree", role: "tree", "aria-label": "Page elements" });

    const detail = el("div", { class: "hz-inspect-detail" });
    const detailHead = el("div", { class: "hz-inspect-detail-head" });
    detailHead.append(
      el("span", {}, "Selected element"),
      el("button", { class: "hz-inspect-btn", type: "button", title: "Copy this element's HTML", onclick: copySelected }, "Copy HTML")
    );
    codeHost = el("pre", { class: "hz-inspect-code", tabindex: "0" }, "Pick an element in the tree or press Pick.");
    detail.append(detailHead, codeHost);

    const body = el("div", { class: "hz-inspect-body" });
    body.append(treeHost, detail);

    const form = el("form", { class: "hz-inspect-console", autocomplete: "off" });
    consoleInput = el("input", {
      type: "text",
      placeholder: "Run JavaScript in this page… (Enter)",
      "aria-label": "Run JavaScript in the page",
      spellcheck: "false",
      autocomplete: "off",
    });
    form.append(el("span", {}, ">"), consoleInput);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      runConsole();
    });
    consoleOut = el("pre", { class: "hz-inspect-console-out", "aria-live": "polite" }, "");

    root.append(head, statusEl, body, form, consoleOut);
    document.body.appendChild(root);
  }

  /* ---------------- tree ---------------- */

  function walk(node, depth, path, rows) {
    if (!node || node.nodeType !== 1 || rows.length >= MAX_NODES) return;
    rows.push({ node, depth, path });
    if (depth >= MAX_DEPTH) return;
    const tag = node.tagName ? node.tagName.toLowerCase() : "";
    if (tag === "script" || tag === "style" || tag === "noscript" || tag === "template") return;
    const kids = node.children;
    for (let i = 0; i < kids.length; i += 1) {
      walk(kids[i], depth + 1, path.concat(i), rows);
      if (rows.length >= MAX_NODES) return;
    }
  }

  function pathOf(node) {
    if (!docRef || !node || node.nodeType !== 1) return null;
    const path = [];
    let current = node;
    while (current && current !== docRef.documentElement) {
      const parent = current.parentElement;
      if (!parent) return null;
      path.unshift(Array.prototype.indexOf.call(parent.children, current));
      current = parent;
    }
    return current === docRef.documentElement ? path : null;
  }

  function samePath(a, b) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, i) => value === b[i]);
  }

  function markSelected(path) {
    for (let i = 0; i < rowButtons.length; i += 1) {
      const button = rowButtons[i];
      const on = !!path && samePath(button.__path, path);
      button.classList.toggle("is-sel", on);
      if (on && typeof button.scrollIntoView === "function") button.scrollIntoView({ block: "nearest" });
    }
  }

  function renderTree() {
    if (!isOpen()) return;
    const access = resolveFrame();
    const active = window.hazeBrowser?.active?.() || null;
    tagEl.textContent = active?.url || (active?.label ? String(active.label) : "");
    treeHost.textContent = "";
    rowButtons = [];
    selected = null;
    if (!access.ok) {
      statusEl.className = "hz-inspect-status is-bad";
      statusEl.textContent =
        access.reason === "no-page"
          ? "Open a proxied page in a tab first. Inspect works on the page inside the Haze browser."
          : "This page cannot be inspected. Haze can only read pages that share its origin (proxied pages). Open the site through the proxy, or use the browser's own DevTools (F12).";
      codeHost.textContent = "Nothing to inspect.";
      return;
    }
    statusEl.className = "hz-inspect-status";
    const rows = [];
    walk(access.doc.documentElement, 0, [], rows);
    statusEl.textContent =
      "Click a node to read its HTML, or press Pick to select it in the page. " +
      rows.length +
      (rows.length >= MAX_NODES ? "+ nodes (capped)" : " nodes") +
      ".";
    const frag = document.createDocumentFragment();
    for (const row of rows) {
      const tag = row.node.tagName ? row.node.tagName.toLowerCase() : "node";
      const button = el("button", {
        class: "hz-inspect-node",
        type: "button",
        role: "treeitem",
        style: "padding-left:" + (8 + row.depth * 12) + "px",
        title: nodeLabel(row.node),
      });
      const cls = typeof row.node.className === "string" ? row.node.className.trim() : "";
      button.innerHTML =
        "<span class='c'>&lt;</span><span class='t'>" +
        escapeHtml(tag) +
        "</span>" +
        (row.node.id ? "<span class='a'>#" + escapeHtml(String(row.node.id)) + "</span>" : "") +
        (cls
          ? cls
              .split(/\s+/)
              .slice(0, 2)
              .map((c) => "<span class='a'>." + escapeHtml(c) + "</span>")
              .join("")
          : "") +
        "<span class='c'>&gt;</span>";
      button.__path = row.path;
      button.addEventListener("click", () => selectNode(row.node, row.path));
      rowButtons.push(button);
      frag.appendChild(button);
    }
    treeHost.appendChild(frag);
    if (!rows.length) {
      codeHost.textContent = "The page has no elements yet.";
    } else {
      selectNode(access.doc.documentElement, []);
    }
  }

  function selectNode(node, path) {
    if (!node) return;
    selected = node;
    markSelected(path || null);
    codeHost.textContent = htmlOf(node);
  }

  async function copySelected() {
    if (!selected) {
      window.hazeToast?.("Nothing selected yet");
      return;
    }
    let html = "";
    try {
      html = selected.outerHTML || "";
    } catch {}
    try {
      await navigator.clipboard.writeText(html);
      window.hazeToast?.("Element HTML copied");
    } catch {
      window.hazeToast?.("Copy blocked by the browser");
    }
  }

  /* ---------------- picking in the page ---------------- */

  function injectStyle() {
    if (!docRef) return;
    let style = docRef.getElementById(STYLE_ID);
    if (!style) {
      style = docRef.createElement("style");
      style.id = STYLE_ID;
      style.textContent =
        "." + HOVER_CLASS + "{outline:2px solid #3b82f6 !important;outline-offset:2px !important;background-color:rgba(59,130,246,.14) !important;cursor:crosshair !important;}";
      (docRef.head || docRef.documentElement).appendChild(style);
    }
  }

  function onOver(event) {
    const target = event.target;
    if (!target || target.nodeType !== 1) return;
    if (hovered && hovered !== target && hovered.classList) hovered.classList.remove(HOVER_CLASS);
    hovered = target;
    if (target.classList) target.classList.add(HOVER_CLASS);
  }

  function onOut(event) {
    if (!hovered) return;
    if (event.relatedTarget && hovered.contains && hovered.contains(event.relatedTarget)) return;
    if (hovered.classList) hovered.classList.remove(HOVER_CLASS);
    hovered = null;
  }

  function onClick(event) {
    event.preventDefault();
    event.stopImmediatePropagation();
    const target = event.target && event.target.nodeType === 1 ? event.target : null;
    // Drop the hover highlight first so the copied HTML has no inspector class in it.
    if (hovered) {
      try {
        if (hovered.classList) hovered.classList.remove(HOVER_CLASS);
      } catch {}
      hovered = null;
    }
    if (target) selectFromPage(target);
    stopPicking();
  }

  function onKey(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      stopPicking();
    }
  }

  function selectFromPage(node) {
    selected = node;
    markSelected(pathOf(node));
    codeHost.textContent = htmlOf(node);
  }

  function startPicking() {
    const access = resolveFrame();
    if (!access.ok) {
      window.hazeToast?.("Nothing to inspect on this page");
      return;
    }
    if (picking) return;
    picking = true;
    pickBtn.classList.add("is-on");
    pickBtn.setAttribute("aria-pressed", "true");
    injectStyle();
    docRef.addEventListener("mouseover", onOver, true);
    docRef.addEventListener("mouseout", onOut, true);
    docRef.addEventListener("click", onClick, true);
    docRef.addEventListener("keydown", onKey, true);
    window.hazeToast?.("Pick an element in the page — Esc cancels");
  }

  function stopPicking() {
    if (!picking) return;
    picking = false;
    if (pickBtn) {
      pickBtn.classList.remove("is-on");
      pickBtn.setAttribute("aria-pressed", "false");
    }
    if (hovered) {
      try {
        if (hovered.classList) hovered.classList.remove(HOVER_CLASS);
      } catch {}
      hovered = null;
    }
    if (docRef) {
      try {
        docRef.removeEventListener("mouseover", onOver, true);
        docRef.removeEventListener("mouseout", onOut, true);
        docRef.removeEventListener("click", onClick, true);
        docRef.removeEventListener("keydown", onKey, true);
        docRef.getElementById(STYLE_ID)?.remove();
      } catch {}
    }
  }

  function togglePicking() {
    if (picking) stopPicking();
    else startPicking();
  }

  /* ---------------- console ---------------- */

  function logLine(text) {
    log.push(text);
    if (log.length > 6) log.shift();
    consoleOut.textContent = log.join("\n\n");
    consoleOut.scrollTop = consoleOut.scrollHeight;
  }

  function runConsole() {
    const source = consoleInput.value.trim();
    if (!source) return;
    consoleInput.value = "";
    let text = "";
    try {
      const access = resolveFrame();
      if (!access.ok) {
        text = access.reason === "no-page" ? "Open a page first." : "This page is not readable by Haze (cross-origin).";
      } else {
        // Run in the page's own window, like a browser console.
        const result = access.win.eval(source);
        if (result === undefined) text = "undefined";
        else if (typeof result === "string") text = JSON.stringify(result);
        else {
          try {
            text = JSON.stringify(result, null, 2);
          } catch {
            text = String(result);
          }
        }
      }
    } catch (err) {
      text = "Error: " + (err && err.message ? err.message : String(err));
    }
    if (text.length > 1600) text = text.slice(0, 1600) + " …";
    logLine("> " + source + "\n" + text);
  }

  /* ---------------- open / close ---------------- */

  function open() {
    build();
    root.hidden = false;
    renderTree();
  }

  function close() {
    if (!root || root.hidden) return;
    stopPicking();
    root.hidden = true;
    selected = null;
  }

  function isOpen() {
    return !!(root && !root.hidden);
  }

  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" || !isOpen()) return;
      if (picking) {
        stopPicking();
      } else {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    },
    true
  );

  document.addEventListener("haze:tabs-changed", () => {
    if (isOpen()) renderTree();
  });

  window.hazeInspect = { open, close, isOpen };
})();
