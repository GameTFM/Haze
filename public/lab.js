/* ============================================================
   haze lab — 26 tools that run entirely in this tab.
   No imports, no network calls: every tool is plain DOM + JS.
   ============================================================ */

(() => {
  const grid = document.getElementById("lab-grid");
  const deck = document.getElementById("lab-deck");
  const search = document.getElementById("lab-search");
  const count = document.getElementById("lab-count");
  const drawer = document.getElementById("lab-drawer");
  const scrim = document.getElementById("lab-scrim");
  const drawerBody = document.getElementById("lab-drawer-body");
  const drawerIcon = document.getElementById("lab-drawer-icon");
  const drawerTitle = document.getElementById("lab-drawer-title");
  const drawerDesc = document.getElementById("lab-drawer-desc");
  const closeBtn = document.getElementById("lab-close");
  if (!grid || !deck || !drawer) return;

  /* ---------------- tiny DOM helpers ---------------- */

  function el(tag, attrs, ...kids) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (value == null || value === false) continue;
      if (key === "class") node.className = value;
      else if (key === "text") node.textContent = value;
      else if (key.startsWith("on") && typeof value === "function") {
        node.addEventListener(key.slice(2), value);
      } else if (key in node) node[key] = value;
      else node.setAttribute(key, value);
    }
    for (const kid of kids.flat(3)) {
      if (kid == null || kid === false) continue;
      node.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return node;
  }

  const field = (label, control) =>
    el("label", { class: "lab-field" }, el("span", {}, label), control);

  const input = (value, placeholder, attrs = {}) =>
    el("input", { class: "lab-input", type: "text", value: value || "", placeholder: placeholder || "", ...attrs });

  const area = (value, placeholder, rows = 5) =>
    el("textarea", { class: "lab-area", placeholder: placeholder || "", rows, spellcheck: false }, value || "");

  const out = () => el("div", { class: "lab-out", role: "status", "aria-live": "polite" });

  const hint = (text) => el("p", { class: "lab-hint", text: text || "" });

  const row = (...kids) => el("div", { class: "lab-row" }, ...kids);

  const button = (label, onClick, primary) =>
    el("button", {
      class: "lab-btn" + (primary ? " is-primary" : ""),
      type: "button",
      text: label,
      onclick: onClick,
    });

  const actions = (...kids) => el("div", { class: "lab-actions" }, ...kids);

  const live = (node, fn) => {
    ["input", "change"].forEach((ev) => node.addEventListener(ev, fn));
    return node;
  };

  function debounce(fn, ms) {
    let timer = 0;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), ms);
    };
  }

  async function copyText(text) {
    if (!text) return false;
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      try {
        const temp = el("textarea", { value: text, style: "position:fixed;opacity:0;left:-9999px" });
        document.body.append(temp);
        temp.select();
        const ok = document.execCommand("copy");
        temp.remove();
        return ok;
      } catch {
        return false;
      }
    }
  }

  const toast = (message) => {
    if (window.hazeOSBridge && typeof window.hazeOSBridge.toast === "function") {
      window.hazeOSBridge.toast(message);
    }
  };

  /* A copy button that also flips its own label for a moment. */
  function copyBtn(getText, label = "Copy") {
    const btn = button(label, async () => {
      const text = typeof getText === "function" ? getText() : getText;
      const ok = await copyText(text);
      toast(ok ? "Copied to clipboard" : "Copy blocked by the browser");
      if (!ok) return;
      btn.textContent = "Copied";
      setTimeout(() => { btn.textContent = label; }, 1100);
    });
    return btn;
  }

  const enc = new TextEncoder();
  const dec = new TextDecoder();

  function b64encode(text) {
    const bytes = enc.encode(text);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  }

  function b64decode(text) {
    const bin = atob(String(text).replace(/\s+/g, ""));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return dec.decode(bytes);
  }

  const hexOf = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(" ");

  function randomInt(max) {
    if (max <= 0) return 0;
    const limit = Math.floor(0xffffffff / max) * max;
    const buf = new Uint32Array(1);
    let value = 0;
    do {
      crypto.getRandomValues(buf);
      value = buf[0];
    } while (value >= limit);
    return value % max;
  }

  function fmtDuration(ms) {
    const total = Math.max(0, Math.floor(ms));
    const h = Math.floor(total / 3600000);
    const m = Math.floor((total % 3600000) / 60000);
    const s = Math.floor((total % 60000) / 1000);
    const cs = Math.floor((total % 1000) / 10);
    const pad = (n) => String(n).padStart(2, "0");
    return (h ? h + ":" : "") + pad(m) + ":" + pad(s) + "." + pad(cs);
  }

  /* ---------------- tool registry ---------------- */

  const CATS = [
    { id: "convert", name: "Convert", glyph: "⇄" },
    { id: "generate", name: "Generate", glyph: "✦" },
    { id: "text", name: "Text", glyph: "¶" },
    { id: "code", name: "Code", glyph: "</>" },
    { id: "time", name: "Time", glyph: "◷" },
    { id: "system", name: "System", glyph: "▣" },
  ];

  const TOOLS = [];

  const tool = (def) => TOOLS.push(def);

  /* ============ CONVERT ============ */

  tool({
    id: "base64",
    cat: "convert",
    icon: "64",
    name: "Base64",
    desc: "Encode or decode UTF-8 text and data URLs.",
    render(body) {
      const text = area("", "Paste text or a base64 string...");
      const result = out();
      const note = hint("Base64 is encoding, not encryption — anyone can read it.");
      const encode = () => {
        try {
          result.textContent = b64encode(text.value);
          note.textContent = "Encoded as UTF-8 base64.";
          note.className = "lab-hint";
        } catch (err) {
          result.textContent = "";
          note.textContent = "Could not encode: " + err.message;
          note.className = "lab-hint is-bad";
        }
      };
      const decode = () => {
        try {
          result.textContent = b64decode(text.value);
          note.textContent = "Decoded as UTF-8.";
          note.className = "lab-hint is-good";
        } catch {
          result.textContent = "";
          note.textContent = "That is not valid base64.";
          note.className = "lab-hint is-bad";
        }
      };
      body.append(
        field("Input", text),
        actions(
          button("Encode", encode, true),
          button("Decode", decode),
          copyBtn(() => result.textContent)
        ),
        result,
        note
      );
      live(text, debounce(encode, 160));
      encode();
    },
  });

  tool({
    id: "url",
    cat: "convert",
    icon: "%",
    name: "URL encode",
    desc: "Escape or unescape query strings and full URLs.",
    render(body) {
      const text = area("", "hello world & more");
      const result = out();
      const note = hint("");
      const run = (decode) => {
        try {
          result.textContent = decode ? decodeURIComponent(text.value) : encodeURIComponent(text.value);
          note.textContent = decode ? "Decoded." : "Encoded for use inside a URL component.";
          note.className = "lab-hint";
        } catch {
          note.textContent = "That string has a broken escape sequence (like a lone %).";
          note.className = "lab-hint is-bad";
        }
      };
      body.append(
        field("Input", text),
        actions(button("Encode", () => run(false), true), button("Decode", () => run(true)), copyBtn(() => result.textContent)),
        result,
        note
      );
      live(text, debounce(() => run(false), 160));
      run(false);
    },
  });

  tool({
    id: "json",
    cat: "convert",
    icon: "{}",
    name: "JSON format",
    desc: "Pretty-print, minify and validate JSON with the error position.",
    render(body) {
      const text = area("", '{"hello":"world","n":42}');
      const result = out();
      const note = hint("");
      const parse = () => {
        try {
          return { ok: true, value: JSON.parse(text.value) };
        } catch (err) {
          return { ok: false, error: err.message };
        }
      };
      const pretty = () => {
        const p = parse();
        if (!p.ok) {
          result.textContent = "";
          note.textContent = p.error;
          note.className = "lab-hint is-bad";
          return;
        }
        result.textContent = JSON.stringify(p.value, null, 2);
        note.textContent = "Valid JSON.";
        note.className = "lab-hint is-good";
      };
      const minify = () => {
        const p = parse();
        if (!p.ok) {
          note.textContent = p.error;
          note.className = "lab-hint is-bad";
          return;
        }
        result.textContent = JSON.stringify(p.value);
        note.textContent = "Minified — " + result.textContent.length + " bytes.";
        note.className = "lab-hint is-good";
      };
      body.append(
        field("JSON", text),
        actions(button("Format", pretty, true), button("Minify", minify), copyBtn(() => result.textContent)),
        result,
        note
      );
      live(text, debounce(pretty, 240));
      pretty();
    },
  });

  tool({
    id: "base",
    cat: "convert",
    icon: "01",
    name: "Number base",
    desc: "Convert between binary, octal, decimal and hex, without overflow.",
    render(body) {
      const value = input("255", "255");
      const base = el(
        "select",
        { class: "lab-select" },
        el("option", { value: "10" }, "Decimal (10)"),
        el("option", { value: "16" }, "Hex (16)"),
        el("option", { value: "8" }, "Octal (8)"),
        el("option", { value: "2" }, "Binary (2)")
      );
      const result = el("dl", { class: "lab-kv" });
      const note = hint("");
      const run = () => {
        const raw = value.value.trim().replace(/[_\s]/g, "").toLowerCase();
        const radix = Number(base.value);
        let big = null;
        try {
          if (!raw) throw new Error("empty");
          if (radix === 10) {
            if (!/^-?\d+$/.test(raw)) throw new Error("bad");
            big = BigInt(raw);
          } else if (radix === 16) {
            if (!/^-?[0-9a-f]+$/.test(raw)) throw new Error("bad");
            big = raw.startsWith("-") ? -BigInt("0x" + raw.slice(1)) : BigInt("0x" + raw);
          } else if (radix === 8) {
            if (!/^-?[0-7]+$/.test(raw)) throw new Error("bad");
            big = raw.startsWith("-") ? -BigInt("0o" + raw.slice(1)) : BigInt("0o" + raw);
          } else {
            if (!/^-?[01]+$/.test(raw)) throw new Error("bad");
            big = raw.startsWith("-") ? -BigInt("0b" + raw.slice(1)) : BigInt("0b" + raw);
          }
        } catch {
          big = null;
        }
        if (big == null) {
          note.textContent = "Not a valid digit for that base.";
          note.className = "lab-hint is-bad";
          result.replaceChildren();
          return;
        }
        note.textContent = "Signed 64-bit safe: values use BigInt, so they never lose precision.";
        note.className = "lab-hint";
        const rows = [
          ["Decimal", big.toString(10)],
          ["Hex", big.toString(16).toUpperCase()],
          ["Octal", big.toString(8)],
          ["Binary", big.toString(2)],
        ];
        result.replaceChildren(
          ...rows.flatMap(([k, v]) => [el("dt", { text: k }), el("dd", { text: v })])
        );
      };
      body.append(row(field("Value", value), field("From base", base)), actions(button("Convert", run, true)), result, note);
      live(value, debounce(run, 130));
      base.addEventListener("change", run);
      run();
    },
  });

  tool({
    id: "hexbin",
    cat: "convert",
    icon: "0x",
    name: "Hex / binary",
    desc: "Turn text into hex or bits, and back again.",
    render(body) {
      const text = area("", "haze");
      const mode = el(
        "select",
        { class: "lab-select" },
        el("option", { value: "th" }, "Text → hex"),
        el("option", { value: "hb" }, "Hex → text"),
        el("option", { value: "tb" }, "Text → binary"),
        el("option", { value: "bt" }, "Binary → text")
      );
      const result = out();
      const note = hint("");
      const run = () => {
        const v = text.value;
        try {
          if (mode.value === "th") result.textContent = hexOf(enc.encode(v));
          else if (mode.value === "tb") {
            result.textContent = Array.from(enc.encode(v), (b) => b.toString(2).padStart(8, "0")).join(" ");
          } else if (mode.value === "hb") {
            const clean = v.replace(/[^0-9a-f]/gi, "");
            if (clean.length % 2) throw new Error("odd");
            result.textContent = dec.decode(Uint8Array.from(clean.match(/.{2}/g) || [], (h) => parseInt(h, 16)));
          } else {
            const clean = v.replace(/[^01]/g, "");
            if (!clean.length || clean.length % 8) throw new Error("padding");
            result.textContent = dec.decode(Uint8Array.from(clean.match(/.{8}/g), (b) => parseInt(b, 2)));
          }
          note.textContent = "UTF-8 bytes, space separated.";
          note.className = "lab-hint";
        } catch {
          result.textContent = "";
          note.textContent = "Bad input for that direction — check for odd digits or missing bits.";
          note.className = "lab-hint is-bad";
        }
      };
      body.append(field("Mode", mode), field("Input", text), actions(button("Convert", run, true), copyBtn(() => result.textContent)), result, note);
      live(text, debounce(run, 180));
      mode.addEventListener("change", run);
      run();
    },
  });

  /* ============ GENERATE ============ */

  tool({
    id: "password",
    cat: "generate",
    icon: "✦",
    name: "Password",
    desc: "Cryptographically strong passwords with a live entropy read-out.",
    render(body) {
      const length = el("input", { class: "lab-input", type: "range", min: 8, max: 64, value: 20 });
      const lengthLabel = el("b", { text: "20" });
      const boxes = {
        lower: el("input", { type: "checkbox", checked: true }),
        upper: el("input", { type: "checkbox", checked: true }),
        digits: el("input", { type: "checkbox", checked: true }),
        symbols: el("input", { type: "checkbox", checked: true }),
      };
      const result = out();
      const strength = hint("");
      const classes = {
        lower: "abcdefghijkmnopqrstuvwxyz",
        upper: "ABCDEFGHJKLMNPQRSTUVWXYZ",
        digits: "23456789",
        symbols: "!@#$%^&*()-_=+[]{};:,.?/",
      };
      const generate = () => {
        const on = Object.keys(boxes).filter((k) => boxes[k].checked);
        if (!on.length) {
          result.textContent = "";
          strength.textContent = "Pick at least one character set.";
          strength.className = "lab-hint is-bad";
          return;
        }
        const pool = on.map((k) => classes[k]).join("");
        const chars = on.map((k) => classes[k][randomInt(classes[k].length)]);
        while (chars.length < length.value) chars.push(pool[randomInt(pool.length)]);
        for (let i = chars.length - 1; i > 0; i -= 1) {
          const j = randomInt(i + 1);
          [chars[i], chars[j]] = [chars[j], chars[i]];
        }
        const value = chars.join("");
        result.textContent = value;
        const bits = Math.round(length.value * Math.log2(pool.length));
        const label = bits < 60 ? "fine for a throwaway" : bits < 90 ? "solid" : bits < 128 ? "strong" : "paranoid-grade";
        strength.textContent = bits + " bits of entropy — " + label + ".";
        strength.className = "lab-hint " + (bits < 60 ? "is-bad" : "is-good");
      };
      length.addEventListener("input", () => {
        lengthLabel.textContent = length.value;
        generate();
      });
      Object.values(boxes).forEach((b) => b.addEventListener("change", generate));
      body.append(
        field("Length", row(length, lengthLabel)),
        el(
          "div",
          { class: "lab-checks" },
          ...Object.entries(boxes).map(([k, box]) => el("label", { class: "lab-check" }, box, " " + k))
        ),
        actions(button("Generate", generate, true), copyBtn(() => result.textContent)),
        result,
        strength
      );
      generate();
    },
  });

  tool({
    id: "uuid",
    cat: "generate",
    icon: "ID",
    name: "UUID",
    desc: "Batch-generate RFC 4122 v4 identifiers.",
    render(body) {
      const howMany = el(
        "select",
        { class: "lab-select" },
        [1, 5, 10, 25, 100].map((n) => el("option", { value: String(n), selected: n === 5 }, n + (n === 1 ? " id" : " ids")))
      );
      const result = out();
      const make = () => {
        const out = [];
        const n = Number(howMany.value);
        for (let i = 0; i < n; i += 1) {
          if (crypto.randomUUID) out.push(crypto.randomUUID());
          else {
            const b = crypto.getRandomValues(new Uint8Array(16));
            b[6] = (b[6] & 0x0f) | 0x40;
            b[8] = (b[8] & 0x3f) | 0x80;
            const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
            out.push(h.slice(0, 8) + "-" + h.slice(8, 12) + "-" + h.slice(12, 16) + "-" + h.slice(16, 20) + "-" + h.slice(20));
          }
        }
        result.textContent = out.join("\n");
      };
      body.append(field("How many", howMany), actions(button("Generate", make, true), copyBtn(() => result.textContent)), result);
      howMany.addEventListener("change", make);
      make();
    },
  });

  tool({
    id: "random",
    cat: "generate",
    icon: "??",
    name: "Random number",
    desc: "Unbiased integers from the browser's CSPRNG.",
    render(body) {
      const min = input("1", "min", { type: "number" });
      const max = input("100", "max", { type: "number" });
      const howMany = input("5", "count", { type: "number", min: 1, max: 200 });
      const unique = el("input", { type: "checkbox" });
      const result = out();
      const note = hint("");
      const run = () => {
        const lo = Math.ceil(Number(min.value));
        const hi = Math.floor(Number(max.value));
        const n = Math.max(1, Math.min(200, Number(howMany.value) || 1));
        if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi < lo) {
          result.textContent = "";
          note.textContent = "Max must be greater than or equal to min.";
          note.className = "lab-hint is-bad";
          return;
        }
        if (unique.checked && n > hi - lo + 1) {
          note.textContent = "Only " + (hi - lo + 1) + " unique values exist in that range.";
          note.className = "lab-hint is-bad";
          return;
        }
        const picked = [];
        const used = new Set();
        let guard = 0;
        while (picked.length < n && guard < n * 40) {
          const v = lo + randomInt(hi - lo + 1);
          guard += 1;
          if (unique.checked && used.has(v)) continue;
          used.add(v);
          picked.push(v);
        }
        result.textContent = picked.join("  ");
        note.textContent = "Range " + lo + " – " + hi + " · " + picked.length + " value" + (picked.length === 1 ? "" : "s") + ".";
        note.className = "lab-hint";
      };
      body.append(row(field("Min", min), field("Max", max), field("Count", howMany)), el("label", { class: "lab-check" }, unique, " unique"), actions(button("Roll", run, true), copyBtn(() => result.textContent)), result, note);
      [min, max, howMany].forEach((n) => live(n, debounce(run, 150)));
      unique.addEventListener("change", run);
      run();
    },
  });

  tool({
    id: "lorem",
    cat: "generate",
    icon: "¶",
    name: "Lorem ipsum",
    desc: "Placeholder paragraphs for layouts and mockups.",
    render(body) {
      const howMany = el(
        "select",
        { class: "lab-select" },
        [1, 2, 3, 4, 5].map((n) => el("option", { value: String(n), selected: n === 3 }, n + " paragraph" + (n === 1 ? "" : "s")))
      );
      const sentences = [
        "Lorem ipsum dolor sit amet, consectetur adipiscing elit.",
        "Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.",
        "Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris.",
        "Duis aute irure dolor in reprehenderit in voluptate velit esse cillum.",
        "Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia.",
        "Curabitur pretium tincidunt lacus, nulla gravida orci a odio.",
        "Nullam varius, turpis et commodo pharetra, est eros bibendum elit.",
        "Integer in mauris eu nibh euismod gravida duis ac tellus et risus.",
        "Praesent blandit nibh at felis, sed nec eros vestibulum nisl.",
        "Phasellus sed laoreet massa, id commodo nunc, mauris ut ligula.",
      ];
      const result = out();
      const make = () => {
        const paras = [];
        for (let p = 0; p < Number(howMany.value); p += 1) {
          const list = [];
          const n = 3 + randomInt(3);
          for (let s = 0; s < n; s += 1) list.push(sentences[randomInt(sentences.length)]);
          paras.push(list.join(" "));
        }
        result.textContent = paras.join("\n\n");
      };
      body.append(field("How much", howMany), actions(button("Generate", make, true), copyBtn(() => result.textContent)), result);
      howMany.addEventListener("change", make);
      make();
    },
  });

  tool({
    id: "color",
    cat: "generate",
    icon: "◐",
    name: "Colour palette",
    desc: "Build a five-swatch harmony from any base hex.",
    render(body) {
      const base = input("#6ea8ff", "#6ea8ff");
      const harmony = el(
        "select",
        { class: "lab-select" },
        el("option", { value: "analogous" }, "Analogous"),
        el("option", { value: "complement" }, "Complementary"),
        el("option", { value: "triad" }, "Triadic"),
        el("option", { value: "mono" }, "Monochrome")
      );
      const swatches = el("div", { class: "lab-swatches" });
      const note = hint("Click a swatch to copy its hex value.");
      const hexToHsl = (hex) => {
        const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
        if (!m) return null;
        const int = parseInt(m[1], 16);
        const r = (int >> 16) / 255;
        const g = ((int >> 8) & 255) / 255;
        const b = (int & 255) / 255;
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        let h = 0;
        const l = (max + min) / 2;
        const d = max - min;
        const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
        if (d) {
          if (max === r) h = ((g - b) / d) % 6;
          else if (max === g) h = (b - r) / d + 2;
          else h = (r - g) / d + 4;
          h *= 60;
          if (h < 0) h += 360;
        }
        return { h, s: s * 100, l: l * 100 };
      };
      const hslToHex = ({ h, s, l }) => {
        const sn = s / 100;
        const ln = l / 100;
        const c = (1 - Math.abs(2 * ln - 1)) * sn;
        const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
        const m = ln - c / 2;
        let r = 0;
        let g = 0;
        let b = 0;
        if (h < 60) [r, g, b] = [c, x, 0];
        else if (h < 120) [r, g, b] = [x, c, 0];
        else if (h < 180) [r, g, b] = [0, c, x];
        else if (h < 240) [r, g, b] = [0, x, c];
        else if (h < 300) [r, g, b] = [x, 0, c];
        else [r, g, b] = [c, 0, x];
        const to = (v) => Math.round((v + m) * 255).toString(16).padStart(2, "0");
        return "#" + to(r) + to(g) + to(b);
      };
      const run = () => {
        const hsl = hexToHsl(base.value);
        if (!hsl) {
          note.textContent = "Enter a hex colour like #6ea8ff.";
          note.className = "lab-hint is-bad";
          swatches.replaceChildren();
          return;
        }
        note.textContent = "Click a swatch to copy its hex value.";
        note.className = "lab-hint";
        const offsets =
          harmony.value === "complement"
            ? [0, 0, 180, 180, 0]
            : harmony.value === "triad"
              ? [0, 120, 240, 0, 120]
              : harmony.value === "mono"
                ? [0, 0, 0, 0, 0]
                : [0, -28, 28, -52, 52];
        const lights = harmony.value === "mono" ? [-24, -12, 0, 12, 24] : [0, 6, -6, 12, -12];
        const colours = offsets.map((off, i) =>
          hslToHex({ h: (hsl.h + off + 360) % 360, s: Math.max(6, Math.min(96, hsl.s + (i % 2 ? -8 : 6))), l: Math.max(12, Math.min(88, hsl.l + lights[i])) })
        );
        swatches.replaceChildren(
          ...colours.map((hex) =>
            el("button", {
              class: "lab-swatch",
              type: "button",
              style: "background:" + hex,
              text: hex,
              title: "Copy " + hex,
              onclick: async () => {
                const ok = await copyText(hex);
                toast(ok ? hex + " copied" : "Copy blocked by the browser");
              },
            })
          )
        );
      };
      live(base, debounce(run, 200));
      harmony.addEventListener("change", run);
      body.append(row(field("Base colour", base), field("Harmony", harmony)), swatches, note);
      run();
    },
  });

  /* ============ TEXT ============ */

  tool({
    id: "case",
    cat: "text",
    icon: "Aa",
    name: "Case converter",
    desc: "UPPER, lower, Title, sentence, camelCase, snake_case, kebab-case.",
    render(body) {
      const text = area("", "the quick brown fox");
      const result = out();
      const note = hint("");
      const words = (v) =>
        v
          .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
          .replace(/[_\-]+/g, " ")
          .trim()
          .split(/\s+/)
          .filter(Boolean);
      const modes = {
        UPPER: (v) => v.toUpperCase(),
        lower: (v) => v.toLowerCase(),
        Title: (v) => v.replace(/\w\S*/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase()),
        Sentence: (v) => v.toLowerCase().replace(/(^\s*\w|[.!?]\s+\w)/g, (c) => c.toUpperCase()),
        camelCase: (v) => words(v).map((w, i) => (i ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase())).join(""),
        snake_case: (v) => words(v).map((w) => w.toLowerCase()).join("_"),
        "kebab-case": (v) => words(v).map((w) => w.toLowerCase()).join("-"),
      };
      const set = (name) => {
        result.textContent = modes[name](text.value);
        note.textContent = name;
        note.className = "lab-hint";
      };
      const buttons = Object.keys(modes).map((name) => button(name, () => set(name)));
      body.append(
        field("Text", text),
        actions(...buttons.slice(0, 4)),
        actions(...buttons.slice(4), copyBtn(() => result.textContent)),
        result,
        note
      );
      live(text, debounce(() => set("Title"), 220));
      set("Title");
    },
  });

  tool({
    id: "count",
    cat: "text",
    icon: "#",
    name: "Word count",
    desc: "Characters, words, sentences, paragraphs and reading time.",
    render(body) {
      const text = area("", "Paste an essay, a tweet, or a whole chapter...");
      const stats = el("dl", { class: "lab-kv" });
      const run = () => {
        const v = text.value;
        const words = v.trim() ? v.trim().split(/\s+/).filter(Boolean).length : 0;
        const sentences = v.trim() ? (v.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || []).length : 0;
        const paragraphs = v.trim() ? v.trim().split(/\n\s*\n/).filter((p) => p.trim()).length : 0;
        const rows = [
          ["Characters", v.length],
          ["No spaces", v.replace(/\s/g, "").length],
          ["Words", words],
          ["Sentences", sentences],
          ["Paragraphs", paragraphs],
          ["Lines", v ? v.split("\n").length : 0],
          ["Reading", words ? Math.max(1, Math.round(words / 220)) + " min" : "0 min"],
          ["Speaking", words ? Math.max(1, Math.round(words / 130)) + " min" : "0 min"],
        ];
        stats.replaceChildren(...rows.flatMap(([k, val]) => [el("dt", { text: k }), el("dd", { text: String(val) })]));
      };
      body.append(field("Text", text), stats);
      live(text, run);
      run();
    },
  });

  tool({
    id: "lines",
    cat: "text",
    icon: "≡",
    name: "Line sorter",
    desc: "Sort, dedupe, reverse, trim or shuffle a list — one per line.",
    render(body) {
      const text = area("", "banana\napple\ncherry\napple");
      const result = out();
      const note = hint("");
      const apply = (fn, label) => {
        const lines = text.value.split("\n");
        result.textContent = fn(lines).join("\n");
        note.textContent = label + " — " + (result.textContent ? result.textContent.split("\n").length : 0) + " lines.";
        note.className = "lab-hint";
      };
      const dedupe = (lines) => [...new Set(lines.map((l) => l.trim()))];
      const shuffle = (lines) => {
        const copy = lines.slice();
        for (let i = copy.length - 1; i > 0; i -= 1) {
          const j = randomInt(i + 1);
          [copy[i], copy[j]] = [copy[j], copy[i]];
        }
        return copy;
      };
      body.append(
        field("One item per line", text),
        actions(
          button("A → Z", () => apply((l) => l.slice().sort((a, b) => a.localeCompare(b)), "Sorted A → Z"), true),
          button("Z → A", () => apply((l) => l.slice().sort((a, b) => b.localeCompare(a)), "Sorted Z → A")),
          button("Unique", () => apply(dedupe, "Duplicates removed")),
          button("Reverse", () => apply((l) => l.slice().reverse(), "Reversed")),
          button("Trim", () => apply((l) => l.map((s) => s.trim()).filter(Boolean), "Trimmed")),
          button("Shuffle", () => apply(shuffle, "Shuffled")),
          copyBtn(() => result.textContent)
        ),
        result,
        note
      );
      apply((l) => l, "Ready");
    },
  });

  tool({
    id: "replace",
    cat: "text",
    icon: "⌕",
    name: "Find & replace",
    desc: "Plain or regex replacement with a match count.",
    render(body) {
      const text = area("", "");
      const find = input("", "find this");
      const replace = input("", "replace with");
      const regex = el("input", { type: "checkbox" });
      const ignore = el("input", { type: "checkbox", checked: true });
      const result = out();
      const note = hint("");
      const run = () => {
        const needle = find.value;
        if (!needle) {
          result.textContent = text.value;
          note.textContent = "Type something to find.";
          note.className = "lab-hint";
          return;
        }
        try {
          const pattern = regex.checked ? new RegExp(needle, ignore.checked ? "gi" : "g") : null;
          let hits = 0;
          const next = pattern
            ? text.value.replace(pattern, () => { hits += 1; return replace.value; })
            : text.value.replaceAll(
                ignore.checked ? new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi") : needle,
                () => { hits += 1; return replace.value; }
              );
          result.textContent = next;
          note.textContent = hits + " replacement" + (hits === 1 ? "" : "s") + (regex.checked ? " · regex mode" : "");
          note.className = hits ? "lab-hint is-good" : "lab-hint";
        } catch (err) {
          note.textContent = "Bad pattern: " + err.message;
          note.className = "lab-hint is-bad";
        }
      };
      [text, find, replace].forEach((n) => live(n, debounce(run, 180)));
      [regex, ignore].forEach((n) => n.addEventListener("change", run));
      body.append(
        field("Text", text),
        row(field("Find", find), field("Replace", replace)),
        el("div", { class: "lab-checks" }, el("label", { class: "lab-check" }, regex, " regex"), el("label", { class: "lab-check" }, ignore, " ignore case")),
        actions(copyBtn(() => result.textContent)),
        result,
        note
      );
      run();
    },
  });

  tool({
    id: "slug",
    cat: "text",
    icon: "/",
    name: "Slugify",
    desc: "Turn a title into a clean URL slug.",
    render(body) {
      const text = input("", "10 Reasons Haze Is Different");
      const sep = el("select", { class: "lab-select" }, el("option", { value: "-" }, "hyphen"), el("option", { value: "_" }, "underscore"));
      const result = out();
      const run = () => {
        result.textContent = text.value
          .normalize("NFKD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, sep.value)
          .replace(new RegExp("^" + sep.value + "+|" + sep.value + "+$", "g"), "");
      };
      body.append(field("Title", text), field("Separator", sep), actions(copyBtn(() => result.textContent)), result);
      live(text, run);
      sep.addEventListener("change", run);
      run();
    },
  });

  /* ============ CODE ============ */

  tool({
    id: "hash",
    cat: "code",
    icon: "#",
    name: "Hash",
    desc: "SHA-1, SHA-256, SHA-384 and SHA-512 digests via Web Crypto.",
    render(body) {
      const text = area("", "hash me");
      const algo = el(
        "select",
        { class: "lab-select" },
        ["SHA-256", "SHA-1", "SHA-384", "SHA-512"].map((a) => el("option", { value: a }, a))
      );
      const result = out();
      const note = hint("");
      let seq = 0;
      const run = async () => {
        const mine = ++seq;
        if (!(window.crypto && crypto.subtle)) {
          note.textContent = "Web Crypto is unavailable on this page (needs https or localhost).";
          note.className = "lab-hint is-bad";
          return;
        }
        try {
          const digest = await crypto.subtle.digest(algo.value, enc.encode(text.value));
          if (mine !== seq) return;
          result.textContent = hexOf(new Uint8Array(digest));
          note.textContent = algo.value + " · " + text.value.length + " chars in.";
          note.className = "lab-hint is-good";
        } catch (err) {
          note.textContent = "Hash failed: " + err.message;
          note.className = "lab-hint is-bad";
        }
      };
      body.append(field("Algorithm", algo), field("Text", text), actions(button("Hash", run, true), copyBtn(() => result.textContent)), result, note);
      live(text, debounce(run, 220));
      algo.addEventListener("change", run);
      run();
    },
  });

  tool({
    id: "regex",
    cat: "code",
    icon: ".*",
    name: "Regex tester",
    desc: "See every match and capture group as you type.",
    render(body) {
      const pattern = input("\\b(\\w+)@(\\w+\\.\\w+)\\b", "pattern");
      const flags = input("gi", "flags");
      const text = area("", "ada@example.com, grace@navy.mil");
      const result = out();
      const note = hint("");
      const run = () => {
        let re;
        try {
          re = new RegExp(pattern.value, flags.value.replace(/[^gimsuy]/g, ""));
        } catch (err) {
          result.textContent = "";
          note.textContent = "Invalid pattern: " + err.message;
          note.className = "lab-hint is-bad";
          return;
        }
        const lines = [];
        let m;
        let guard = 0;
        while ((m = re.exec(text.value)) && guard < 500) {
          guard += 1;
          lines.push("match " + lines.length + 1 + " @" + m.index + ": " + JSON.stringify(m[0]));
          for (let i = 1; i < m.length; i += 1) lines.push("  $" + i + " = " + JSON.stringify(m[i] == null ? null : m[i]));
          if (!re.global) break;
          if (m[0] === "") re.lastIndex += 1;
        }
        result.textContent = lines.length ? lines.join("\n") : "No matches.";
        note.textContent = guard + " match" + (guard === 1 ? "" : "es");
        note.className = "lab-hint";
      };
      [pattern, flags, text].forEach((n) => live(n, debounce(run, 180)));
      body.append(row(field("Pattern", pattern), field("Flags", flags)), field("Test string", text), result, note);
      run();
    },
  });

  tool({
    id: "entities",
    cat: "code",
    icon: "&",
    name: "HTML entities",
    desc: "Escape markup for display, or unescape it back.",
    render(body) {
      const text = area("", '<a href="/x">haze & co</a>');
      const result = out();
      const note = hint("");
      const escape = () => {
        result.textContent = text.value
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;")
          .replace(/'/g, "&#39;");
        note.textContent = "Safe to drop inside HTML.";
        note.className = "lab-hint is-good";
      };
      const unescape = () => {
        const temp = el("textarea");
        temp.innerHTML = text.value;
        result.textContent = temp.value;
        note.textContent = "Entities decoded.";
        note.className = "lab-hint";
      };
      body.append(field("Input", text), actions(button("Escape", escape, true), button("Unescape", unescape), copyBtn(() => result.textContent)), result, note);
      live(text, debounce(escape, 200));
      escape();
    },
  });

  tool({
    id: "jwt",
    cat: "code",
    icon: "J",
    name: "JWT decoder",
    desc: "Read a token's header and claims without sending it anywhere.",
    render(body) {
      const text = area("", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.signature");
      const result = out();
      const note = hint("Decoding only — Haze never verifies or stores the signature.");
      const decodePart = (part) => {
        const padded = part.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((part.length + 3) % 4);
        return JSON.parse(decodeURIComponent(escape(atob(padded))));
      };
      const run = () => {
        const token = text.value.trim();
        if (!token) {
          result.textContent = "";
          return;
        }
        const bits = token.split(".");
        if (bits.length < 2) {
          note.textContent = "A JWT needs at least a header and a payload, separated by dots.";
          note.className = "lab-hint is-bad";
          return;
        }
        try {
          const header = decodePart(bits[0]);
          const payload = decodePart(bits[1]);
          result.textContent = "HEADER\n" + JSON.stringify(header, null, 2) + "\n\nPAYLOAD\n" + JSON.stringify(payload, null, 2);
          note.textContent = "Decoded locally. Check exp: " + (payload.exp ? new Date(payload.exp * 1000).toLocaleString() : "no expiry claim") + ".";
          note.className = "lab-hint is-good";
        } catch {
          note.textContent = "That token is not valid base64url JSON.";
          note.className = "lab-hint is-bad";
        }
      };
      body.append(field("Token", text), actions(button("Decode", run, true), copyBtn(() => result.textContent)), result, note);
      live(text, debounce(run, 200));
      run();
    },
  });

  tool({
    id: "diff",
    cat: "code",
    icon: "±",
    name: "Text diff",
    desc: "Line-by-line comparison between two blocks.",
    render(body) {
      const left = area("", "alpha\nbravo\ncharlie", 4);
      const right = area("", "alpha\nbravo two\ncharlie\ndelta", 4);
      const result = out();
      const note = hint("");
      const run = () => {
        const A = left.value.split("\n");
        const B = right.value.split("\n");
        if (A.length * B.length > 250000) {
          note.textContent = "Too large to diff here — keep each side under ~500 lines.";
          note.className = "lab-hint is-bad";
          return;
        }
        const dp = Array.from({ length: A.length + 1 }, () => new Int32Array(B.length + 1));
        for (let i = A.length - 1; i >= 0; i -= 1) {
          for (let j = B.length - 1; j >= 0; j -= 1) {
            dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
          }
        }
        const lines = [];
        let i = 0;
        let j = 0;
        let added = 0;
        let removed = 0;
        while (i < A.length && j < B.length) {
          if (A[i] === B[j]) { lines.push("  " + A[i]); i += 1; j += 1; }
          else if (dp[i + 1][j] >= dp[i][j + 1]) { lines.push("- " + A[i]); i += 1; removed += 1; }
          else { lines.push("+ " + B[j]); j += 1; added += 1; }
        }
        while (i < A.length) { lines.push("- " + A[i]); i += 1; removed += 1; }
        while (j < B.length) { lines.push("+ " + B[j]); j += 1; added += 1; }
        result.textContent = lines.join("\n");
        note.textContent = "+" + added + " added · -" + removed + " removed";
        note.className = "lab-hint";
      };
      [left, right].forEach((n) => live(n, debounce(run, 260)));
      body.append(field("Original", left), field("Changed", right), result, note);
      run();
    },
  });

  tool({
    id: "jsdelivr",
    cat: "code",
    icon: "⇗",
    name: "Game link gen",
    desc: "Paste a GitHub repo and get a play link that runs it plus rotating jsDelivr mirrors.",
    render(body) {
      const source = input("", "https://github.com/GameTFM/Haze");
      const refInput = input("", "main, a tag or a commit — optional");
      const result = out();
      const note = hint("Paste a GitHub repo or file link. You get a live-site link that runs it with real content types, plus its jsDelivr CDN copy.");
      let current = "";
      let cdnUrl = "";
      let newLink = null;
      const ENTRY = [
        "index.html",
        "public/index.html",
        "docs/index.html",
        "dist/index.html",
        "build/index.html",
        "site/index.html",
        "www/index.html",
        "app/index.html",
      ];

      const setNote = (text, kind = "") => {
        note.textContent = text;
        note.className = "lab-hint" + (kind ? " is-" + kind : "");
      };

      const show = (play, file) => {
        cdnUrl = file || "";
        current = play || cdnUrl;
        result.textContent = "";
        const line = (label, url) => {
          if (!url) return;
          const row = el("div", {}, el("span", { class: "lab-out-label", text: label }));
          row.append(el("a", { class: "lab-link", href: url, target: "_blank", rel: "noopener", text: url }));
          result.append(row);
        };
        line("play ", play);
        line("file ", file);
      };

      function parse(value) {
        const raw = String(value || "").trim();
        if (!raw) return null;
        if (/^npm:/i.test(raw)) return { kind: "npm", name: raw.replace(/^npm:/i, "").trim() };
        let url;
        try {
          url = new URL(/^https?:\/\//i.test(raw) ? raw : "https://" + raw);
        } catch {
          return null;
        }
        const host = url.hostname.replace(/^www\./, "");
        const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
        if (host === "github.com") {
          if (parts.length < 2) return null;
          const [owner, repo, mode, ...rest] = parts;
          if (mode === "tree" || mode === "blob") {
            return { kind: "gh", owner, repo, ref: rest.shift() || "", path: rest.join("/") };
          }
          return { kind: "gh", owner, repo };
        }
        if (host === "raw.githubusercontent.com") {
          const [owner, repo, ref, ...rest] = parts;
          if (!owner || !repo || !ref) return null;
          return { kind: "gh", owner, repo, ref, path: rest.join("/") };
        }
        if (host === "cdn.jsdelivr.net") return { kind: "passthrough", url: url.href };
        if (host === "npmjs.com" || host === "registry.npmjs.org") {
          const at = parts.indexOf("package");
          const name = at >= 0 ? parts[at + 1] : parts[0];
          return name ? { kind: "npm", name } : null;
        }
        return null;
      }

      async function repoInfo(owner, repo) {
        try {
          const res = await fetch("https://api.github.com/repos/" + owner + "/" + repo, {
            cache: "no-store",
            headers: { Accept: "application/vnd.github+json" },
          });
          if (!res.ok) return { branch: "", pages: false };
          const data = await res.json();
          return {
            branch: typeof data?.default_branch === "string" ? data.default_branch : "",
            pages: !!data?.has_pages,
          };
        } catch {
          return { branch: "", pages: false };
        }
      }

      async function probe(url) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 15000);
        try {
          let res = await fetch(url, { method: "HEAD", cache: "no-store", signal: ctrl.signal });
          if (res.status === 405 || res.status === 501) res = await fetch(url, { cache: "no-store", signal: ctrl.signal });
          const length = Number(res.headers.get("content-length"));
          return {
            ok: res.ok,
            status: res.status,
            type: (res.headers.get("content-type") || "unknown").split(";")[0],
            size: Number.isFinite(length) && length > 0
              ? (length > 1024 ? (length / 1024).toFixed(1) + " KB" : length + " B")
              : "",
          };
        } catch (err) {
          return { ok: false, status: 0, type: "", size: "", error: String(err?.message || err) };
        } finally {
          clearTimeout(timer);
        }
      }

      async function make() {
        const parsed = parse(source.value);
        if (!parsed) {
          setNote("That is not a GitHub, jsDelivr or npm link.", "bad");
          return;
        }

        if (parsed.kind === "passthrough") {
          show("", parsed.url);
          const res = await probe(parsed.url);
          setNote(
            res.ok ? "200 OK · " + res.type + " — already live on jsDelivr." : "jsDelivr returned " + (res.status || "a network error") + " for that link.",
            res.ok ? "good" : "bad"
          );
          return;
        }

        if (parsed.kind === "npm") {
          show("", "https://cdn.jsdelivr.net/npm/" + parsed.name + "/");
          const res = await probe(current);
          setNote(
            res.ok ? "200 OK · " + res.type + " — live on jsDelivr." : "That npm package was not found on jsDelivr.",
            res.ok ? "good" : "bad"
          );
          return;
        }

        const typedRef = refInput.value.trim();
        const info = await repoInfo(parsed.owner, parsed.repo);
        let ref = typedRef || parsed.ref || "";
        let guessed = false;
        if (!ref) {
          ref = info.branch || "main";
          guessed = true;
        }

        const path = (parsed.path || "").replace(/\/+$/, "");
        const looksLikeFile = /\.[a-z0-9]{2,6}$/i.test(path);
        const MIRRORS = [
          "jsdelivr.b-cdn.net",
          "cdn.jsdelivr.net",
          "fastly.jsdelivr.net",
          "gcore.jsdelivr.net",
          "testingcf.jsdelivr.net",
        ];
        let mirror = MIRRORS[Math.floor(Math.random() * MIRRORS.length)];
        const fileBase = (branch) => "https://" + mirror + "/gh/" + parsed.owner + "/" + parsed.repo + "@" + branch + "/";

        // one GitHub API call lists the whole tree, so the entry page is found
        // without guessing (raw.githack blocks HEAD, so it cannot be probed)
        const listTree = async (branch) => {
          try {
            const res = await fetch(
              "https://api.github.com/repos/" + parsed.owner + "/" + parsed.repo +
                "/git/trees/" + encodeURIComponent(branch) + "?recursive=1",
              { cache: "no-store", headers: { Accept: "application/vnd.github+json" } }
            );
            if (!res.ok) return null;
            const data = await res.json();
            if (!Array.isArray(data?.tree)) return null;
            return data.tree.filter((node) => node.type === "blob").map((node) => node.path);
          } catch {
            return null;
          }
        };

        const findEntry = async (branch) => {
          if (looksLikeFile) return path;
          const tree = await listTree(branch);
          if (!tree) return path ? path + "/index.html" : "index.html";
          const byLower = new Map(tree.map((file) => [file.toLowerCase(), file]));
          for (const candidate of ENTRY) {
            const wanted = ((path ? path + "/" : "") + candidate).replace(/^\/+/, "").toLowerCase();
            if (byLower.has(wanted)) return byLower.get(wanted);
          }
          const under = tree
            .filter((file) => /\/index\.html$/i.test(file) && (!path || file.startsWith(path + "/")))
            .sort((a, b) => a.split("/").length - b.split("/").length);
          return under[0] || "";
        };

        setNote("Looking for an entry page…");
        let entry = await findEntry(ref);
        if (!entry && guessed) {
          const alt = ref === "master" ? "main" : "master";
          const second = await findEntry(alt);
          if (second) {
            ref = alt;
            entry = second;
          }
        }

        const isPage = !!entry && /\.html?$/i.test(entry);
        const wantsFile = !isPage && looksLikeFile;
        const fileUrl = wantsFile ? fileBase(ref) + path : "";
        const pageBase = isPage
          ? location.origin + "/gh/" + parsed.owner + "/" + parsed.repo + "@" + ref + "/" + entry
          : "";
        // every generation gets its own token, so you always get a fresh link
        const freshPlay = () =>
          pageBase ? pageBase + "?l=" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) : "";

        newLink = pageBase
          ? () => {
              show(freshPlay(), fileUrl);
              setNote("New link generated \u2014 same repo, fresh URL.", "good");
            }
          : null;
        show(freshPlay(), fileUrl);

        if (isPage) {
          setNote("Hosted on this site \u2014 a new link every time, served as a real page.", "good");
        } else if (wantsFile) {
          const res = await probe(fileUrl);
          setNote(
            (res.ok ? "200 \u00b7 " + res.type + " \u2014 " : "") + "that is a file, not a page, so the link opens the file itself.",
            res.ok ? "good" : "bad"
          );
        } else {
          setNote("No index.html found in this repo \u2014 nothing to run. Try the folder that holds the game's page.", "bad");
        }
      }

      [source, refInput].forEach((node) =>
        node.addEventListener("keydown", (event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            make();
          }
        })
      );

      body.append(
        field("GitHub repo, file or npm package", source),
        field("Branch, tag or commit", refInput),
        actions(
          button("Make link", make, true),
          copyBtn(() => current, "Copy play link"),
          button("Open", () => {
            if (current) window.open(current, "_blank", "noopener");
          }),
          button("New link", () => newLink?.()),
          copyBtn(() => cdnUrl, "Copy file")
        ),
        result,
        note
      );
      source.focus();
    },
  });

  /* ============ TIME ============ */

  tool({
    id: "timestamp",
    cat: "time",
    icon: "◷",
    name: "Timestamp",
    desc: "Unix seconds, milliseconds, ISO and local time in one view.",
    render(body) {
      const value = input(String(Math.floor(Date.now() / 1000)), "unix seconds or milliseconds");
      const result = el("dl", { class: "lab-kv" });
      const note = hint("");
      const run = () => {
        const raw = Number(value.value.trim());
        if (!Number.isFinite(raw) || value.value.trim() === "") {
          result.replaceChildren(el("dt", { text: "Status" }), el("dd", { text: "Enter a number" }));
          note.textContent = "";
          return;
        }
        const ms = Math.abs(raw) < 1e12 ? raw * 1000 : raw;
        const date = new Date(ms);
        if (Number.isNaN(date.getTime())) {
          note.textContent = "That is not a real date.";
          note.className = "lab-hint is-bad";
          return;
        }
        const diff = date.getTime() - Date.now();
        const abs = Math.abs(diff);
        const unit = abs < 60000 ? Math.round(abs / 1000) + "s" : abs < 3600000 ? Math.round(abs / 60000) + "m" : abs < 86400000 ? Math.round(abs / 3600000) + "h" : Math.round(abs / 86400000) + "d";
        const rows = [
          ["Unix (s)", Math.floor(ms / 1000)],
          ["Unix (ms)", ms],
          ["ISO", date.toISOString()],
          ["Local", date.toLocaleString()],
          ["UTC", date.toUTCString()],
          ["Relative", diff >= 0 ? "in " + unit : unit + " ago"],
        ];
        result.replaceChildren(...rows.flatMap(([k, v]) => [el("dt", { text: k }), el("dd", { text: String(v) })]));
        note.textContent = "Reads values under 1e12 as seconds, larger as milliseconds.";
        note.className = "lab-hint";
      };
      body.append(field("Timestamp", value), actions(button("Now", () => { value.value = String(Date.now()); run(); }, true), button("Seconds", () => { value.value = String(Math.floor(Date.now() / 1000)); run(); })), result, note);
      live(value, debounce(run, 160));
      run();
    },
  });

  tool({
    id: "stopwatch",
    cat: "time",
    icon: "▶",
    name: "Stopwatch",
    desc: "Precise elapsed time with laps.",
    render(body) {
      const clock = el("div", { class: "lab-clock", text: "00:00.00" });
      const laps = el("ul", { class: "lab-laps" });
      let started = 0;
      let elapsed = 0;
      let timer = 0;
      let running = false;
      const paint = () => { clock.textContent = fmtDuration(elapsed + (running ? performance.now() - started : 0)); };
      const tick = () => { paint(); timer = requestAnimationFrame(tick); };
      const start = button("Start", () => {
        if (running) {
          elapsed += performance.now() - started;
          running = false;
          cancelAnimationFrame(timer);
          start.textContent = "Resume";
        } else {
          started = performance.now();
          running = true;
          timer = requestAnimationFrame(tick);
          start.textContent = "Pause";
        }
        paint();
      }, true);
      const lap = button("Lap", () => {
        const now = elapsed + (running ? performance.now() - started : 0);
        laps.prepend(el("li", {}, el("span", { text: "Lap " + (laps.children.length + 1) }), el("span", { text: fmtDuration(now) })));
      });
      const reset = button("Reset", () => {
        cancelAnimationFrame(timer);
        running = false;
        elapsed = 0;
        start.textContent = "Start";
        laps.replaceChildren();
        paint();
      });
      body.append(clock, actions(start, lap, reset), laps);
      paint();
      return () => cancelAnimationFrame(timer);
    },
  });

  tool({
    id: "countdown",
    cat: "time",
    icon: "⏱",
    name: "Countdown",
    desc: "A minute timer that keeps the tab honest.",
    render(body) {
      const minutes = input("5", "minutes", { type: "number", min: 0, max: 600 });
      const seconds = input("0", "seconds", { type: "number", min: 0, max: 59 });
      const clock = el("div", { class: "lab-clock", text: "05:00" });
      const note = hint("Set a time, then start. Closing the drawer stops the timer.");
      let remaining = 300000;
      let endAt = 0;
      let ticker = 0;
      let running = false;
      const paint = () => {
        const total = Math.max(0, running ? endAt - Date.now() : remaining);
        const m = Math.floor(total / 60000);
        const s = Math.floor((total % 60000) / 1000);
        clock.textContent = String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
        if (running && total <= 0) {
          running = false;
          clearInterval(ticker);
          note.textContent = "Time.";
          note.className = "lab-hint is-good";
          toast("Haze Lab timer finished");
        }
      };
      const start = button("Start", () => {
        if (running) {
          remaining = Math.max(0, endAt - Date.now());
          running = false;
          clearInterval(ticker);
          start.textContent = "Resume";
          paint();
          return;
        }
        const ms = (Number(minutes.value) || 0) * 60000 + (Number(seconds.value) || 0) * 1000;
        if (ms <= 0) {
          note.textContent = "Give it at least one second.";
          note.className = "lab-hint is-bad";
          return;
        }
        if (remaining <= 0 || remaining > ms) remaining = ms;
        endAt = Date.now() + remaining;
        running = true;
        start.textContent = "Pause";
        note.textContent = "Running.";
        note.className = "lab-hint";
        ticker = setInterval(paint, 200);
        paint();
      }, true);
      const reset = button("Reset", () => {
        clearInterval(ticker);
        running = false;
        remaining = ((Number(minutes.value) || 0) * 60000) + (Number(seconds.value) || 0) * 1000;
        start.textContent = "Start";
        note.textContent = "Set a time, then start.";
        note.className = "lab-hint";
        paint();
      });
      body.append(row(field("Minutes", minutes), field("Seconds", seconds)), clock, actions(start, reset), note);
      paint();
      return () => clearInterval(ticker);
    },
  });

  /* ============ SYSTEM ============ */

  tool({
    id: "device",
    cat: "system",
    icon: "▣",
    name: "Device info",
    desc: "What this browser tells a page about itself.",
    render(body) {
      const nav = navigator;
      const uaData = nav.userAgentData;
      const rows = [
        ["Browser", (uaData && uaData.brands ? uaData.brands.map((b) => b.brand + " " + b.version).join(", ") : nav.userAgent)],
        ["Platform", (uaData && uaData.platform) || nav.platform || "unknown"],
        ["Mobile", uaData ? String(uaData.mobile) : String(/Mobi|Android/i.test(nav.userAgent))],
        ["Cores", nav.hardwareConcurrency || "unknown"],
        ["Memory", nav.deviceMemory ? nav.deviceMemory + " GB" : "not exposed"],
        ["Screen", screen.width + " × " + screen.height + " @ " + window.devicePixelRatio + "x"],
        ["Window", innerWidth + " × " + innerHeight],
        ["Colour", matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"],
        ["Language", nav.language + (nav.languages ? " (" + nav.languages.slice(0, 3).join(", ") + ")" : "")],
        ["Timezone", Intl.DateTimeFormat().resolvedOptions().timeZone],
        ["Online", String(nav.onLine)],
        ["Touch", String(nav.maxTouchPoints > 0)],
        ["Cookies", navigator.cookieEnabled ? "enabled" : "blocked"],
        ["Service worker", "serviceWorker" in navigator ? "available" : "blocked"],
      ];
      const dl = el("dl", { class: "lab-kv" }, ...rows.flatMap(([k, v]) => [el("dt", { text: k }), el("dd", { text: String(v) })]));
      body.append(el("p", { class: "lab-note", text: "This is exactly what any site can read. None of it leaves this page." }), dl);
    },
  });

  tool({
    id: "clipboard",
    cat: "system",
    icon: "▤",
    name: "Clipboard",
    desc: "Stage text, copy it, or read what is already copied.",
    render(body) {
      const text = area("", "Type or paste here, then copy.");
      const result = out();
      const note = hint("Reading the clipboard needs permission from your browser.");
      body.append(
        field("Scratchpad", text),
        actions(
          button("Copy", async () => {
            const ok = await copyText(text.value);
            note.textContent = ok ? "Copied." : "The browser blocked the copy.";
            note.className = "lab-hint " + (ok ? "is-good" : "is-bad");
          }, true),
          button("Paste", async () => {
            try {
              const value = await navigator.clipboard.readText();
              text.value = value;
              result.textContent = value;
              note.textContent = "Read from the clipboard.";
              note.className = "lab-hint is-good";
            } catch {
              note.textContent = "Paste needs clipboard-read permission (or press Ctrl+V in the box).";
              note.className = "lab-hint is-bad";
            }
          }),
          button("Clear", () => { text.value = ""; result.textContent = ""; })
        ),
        result,
        note
      );
    },
  });

  tool({
    id: "units",
    cat: "system",
    icon: "↔",
    name: "Unit converter",
    desc: "Length, mass, data, speed and temperature.",
    render(body) {
      const groups = {
        length: { m: 1, km: 1000, cm: 0.01, mm: 0.001, mi: 1609.344, yd: 0.9144, ft: 0.3048, in: 0.0254 },
        mass: { kg: 1, g: 0.001, mg: 0.000001, t: 1000, lb: 0.45359237, oz: 0.028349523125 },
        data: { B: 1, KB: 1024, MB: 1048576, GB: 1073741824, TB: 1099511627776 },
        speed: { "m/s": 1, "km/h": 1 / 3.6, mph: 0.44704, kn: 0.514444 },
        temperature: { C: 1, F: 1, K: 1 },
      };
      const kind = el("select", { class: "lab-select" }, Object.keys(groups).map((k) => el("option", { value: k }, k)));
      const from = el("select", { class: "lab-select" });
      const to = el("select", { class: "lab-select" });
      const value = input("1", "value", { type: "number", step: "any" });
      const result = out();
      const note = hint("");
      const fill = () => {
        const units = Object.keys(groups[kind.value]);
        from.replaceChildren(...units.map((u) => el("option", { value: u }, u)));
        to.replaceChildren(...units.map((u) => el("option", { value: u, selected: u === units[1] }, u)));
      };
      const run = () => {
        const v = Number(value.value);
        if (!Number.isFinite(v)) {
          result.textContent = "";
          return;
        }
        let answer;
        if (kind.value === "temperature") {
          const c = from.value === "C" ? v : from.value === "F" ? (v - 32) * (5 / 9) : v - 273.15;
          answer = to.value === "C" ? c : to.value === "F" ? c * (9 / 5) + 32 : c + 273.15;
        } else {
          answer = (v * groups[kind.value][from.value]) / groups[kind.value][to.value];
        }
        const rounded = Math.abs(answer) >= 1e6 || (Math.abs(answer) > 0 && Math.abs(answer) < 1e-4) ? answer.toExponential(6) : Number(answer.toFixed(8));
        result.textContent = v + " " + from.value + "  =  " + rounded + " " + to.value;
        note.textContent = "";
        note.className = "lab-hint";
      };
      fill();
      kind.addEventListener("change", () => { fill(); run(); });
      [from, to, value].forEach((n) => live(n, run));
      body.append(field("Category", kind), field("Amount", value), row(field("From", from), field("To", to)), actions(button("Convert", run, true), copyBtn(() => result.textContent)), result, note);
      run();
    },
  });

  /* ---------------- draw the deck + grid ---------------- */

  let activeCat = "all";
  let query = "";

  const matches = (item) =>
    (activeCat === "all" || item.cat === activeCat) &&
    (!query || (item.name + " " + item.desc + " " + item.id).toLowerCase().includes(query));

  function renderDeck() {
    const all = el(
      "button",
      {
        class: "lab-tab" + (activeCat === "all" ? " is-active" : ""),
        type: "button",
        role: "tab",
        "aria-selected": String(activeCat === "all"),
        onclick: () => { activeCat = "all"; renderDeck(); renderGrid(); },
      },
      "All",
      el("span", { text: String(TOOLS.length) })
    );
    const rest = CATS.map((cat) => {
      const n = TOOLS.filter((t) => t.cat === cat.id).length;
      return el(
        "button",
        {
          class: "lab-tab" + (activeCat === cat.id ? " is-active" : ""),
          type: "button",
          role: "tab",
          "aria-selected": String(activeCat === cat.id),
          onclick: () => { activeCat = cat.id; renderDeck(); renderGrid(); },
        },
        cat.glyph + "  " + cat.name,
        el("span", { text: String(n) })
      );
    });
    deck.replaceChildren(all, ...rest);
  }

  function renderGrid() {
    const list = TOOLS.filter(matches);
    if (count) count.textContent = list.length + " tool" + (list.length === 1 ? "" : "s");
    if (!list.length) {
      grid.replaceChildren(el("div", { class: "lab-empty", text: "No tool matches “" + query + "”. Try base64, hash, timer or units." }));
      return;
    }
    grid.replaceChildren(
      ...list.map((item) =>
        el(
          "button",
          { class: "lab-card", type: "button", "data-cat": item.cat, "data-tool": item.id, onclick: () => openTool(item) },
          el("div", { class: "lab-card-top" }, el("span", { class: "lab-ico", text: item.icon }), el("h3", { text: item.name })),
          el("p", { text: item.desc }),
          el("span", { class: "lab-go" }, "open", el("i", { text: "→" }))
        )
      )
    );
  }

  /* ---------------- drawer ---------------- */

  let cleanup = null;
  let lastCard = null;

  function openTool(item) {
    if (cleanup) { cleanup(); cleanup = null; }
    lastCard = document.activeElement;
    drawerIcon.textContent = item.icon;
    drawerIcon.setAttribute("data-cat", item.cat);
    drawerTitle.textContent = item.name;
    drawerDesc.textContent = item.desc;
    drawerBody.replaceChildren();
    try {
      cleanup = item.render(drawerBody) || null;
    } catch (err) {
      drawerBody.append(el("p", { class: "lab-hint is-bad", text: "This tool failed to start: " + err.message }));
    }
    drawer.hidden = false;
    scrim.hidden = false;
    requestAnimationFrame(() => {
      drawer.classList.add("is-open");
      scrim.classList.add("is-open");
    });
    document.body.classList.add("lab-open");
    closeBtn.focus();
  }

  function closeTool() {
    if (cleanup) { cleanup(); cleanup = null; }
    drawer.classList.remove("is-open");
    scrim.classList.remove("is-open");
    document.body.classList.remove("lab-open");
    setTimeout(() => {
      if (drawer.classList.contains("is-open")) return;
      drawer.hidden = true;
      scrim.hidden = true;
    }, 300);
    if (lastCard && document.contains(lastCard)) lastCard.focus();
    lastCard = null;
  }

  closeBtn.addEventListener("click", closeTool);
  scrim.addEventListener("click", closeTool);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !drawer.hidden) closeTool();
    if (event.key === "/" && !drawer.hidden) return;
    if (event.key === "/" && search && document.querySelector(".view-lab.active") && document.activeElement !== search) {
      event.preventDefault();
      search.focus();
    }
  });

  if (search) {
    search.addEventListener("input", debounce(() => {
      query = search.value.trim().toLowerCase();
      renderGrid();
    }, 120));

    /* When the Lab view opens, put the cursor in the search box. */
    document.addEventListener("haze:navigate", (event) => {
      if (event.detail && event.detail.view === "lab") setTimeout(() => search.focus(), 60);
    });
  }

  renderDeck();
  renderGrid();
})();
