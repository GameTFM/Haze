"use strict";

/* ==========================================================================
   haze cinema — the movies view
   --------------------------------------------------------------------------
   Four real catalogues, no invented results:

   Classics  Internet Archive's feature_films collection: classic pictures,
             mostly public domain, that play from Archive files. No key.
   OpenFlix  eight public-domain picks from OpenFlix's licence-recorded
             catalogue, each played from the Archive item whose upload
             declares its licence. No key.
   Anime     AniList's public GraphQL API: covers, scores, trailers and the
             official streaming links each title lists. No key.
   Films/TV  TMDB, with the viewer's own free v3 key stored in this browser.
             Metadata, trailers and legal where-to-watch offers only.

   Haze never hosts a film and never proxies an unlicensed stream. An Internet
   Archive item plays in a native <video> element from the item's own .mp4
   file, with its item page as the fallback. Every other title links out to its
   official page.
   ========================================================================== */

(() => {
  const view = document.querySelector(".view-movies");
  if (!view) return;

  const $ = (id) => document.getElementById(id);
  const grid = $("mv-grid");
  const form = $("mv-form");
  const input = $("mv-q");
  const tabs = $("mv-tabs");
  const sorts = $("mv-sorts");
  const keyBox = $("mv-key");
  const statusEl = $("mv-status");
  const emptyEl = $("mv-empty");
  const moreBtn = $("mv-more");
  const countEl = $("mv-count");
  const listPill = $("mv-list-count");
  const modal = $("mv-modal");
  const sheetBody = $("mv-sheet-body");

  if (!grid || !form || !tabs) return;

  /* The view sits inside the animated app layer, so a fixed sheet inside it
     stays under the fixed browser chrome. Move the dialog to the body once. */
  if (modal && modal.parentElement !== document.body) document.body.appendChild(modal);

  /* ------------------------------------------------------------ helpers */

  const esc = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const decode = (value) => {
    const area = document.createElement("textarea");
    area.innerHTML = String(value ?? "");
    return area.value;
  };

  const stripHtml = (value) =>
    decode(String(value ?? "").replace(/<br\s*\/?>|<\/p>|<\/div>/gi, " ").replace(/<[^>]*>/g, " "))
      .replace(/\s+/g, " ")
      .trim();

  const first = (value) => (Array.isArray(value) ? value[0] : value);

  const yearOf = (value) => {
    const text = String(value ?? "");
    const match = text.match(/\d{4}/);
    return match ? match[0] : "";
  };

  const tmdbImg = (path, size = "w342") => (path ? "https://image.tmdb.org/t/p/" + size + path : "");

  const region = (() => {
    const lang = navigator.language || "en-US";
    try {
      return (new Intl.Locale(lang).region || "US").toUpperCase();
    } catch {
      const part = lang.split("-")[1];
      return part ? part.toUpperCase() : "US";
    }
  })();

  const num = (value) => Number(value || 0).toLocaleString();

  /* ------------------------------------------------------------- state */

  const KEY_STORE = "haze-movies-tmdb-v1";
  const LIST_STORE = "haze-movies-list-v1";

  const state = {
    source: "classics",
    query: "",
    page: 1,
    sort: 0,
    booted: false,
    editingKey: false,
    items: [],
    total: 0,
    byKey: new Map(),
    token: 0,
  };

  const ANIME_SORTS = [
    { label: "Trending", sort: ["TRENDING_DESC"] },
    { label: "Popular", sort: ["POPULARITY_DESC"] },
    { label: "Top rated", sort: ["SCORE_DESC"] },
    { label: "New this season", sort: ["START_DATE_DESC"], status: "RELEASING" },
  ];

  const LABELS = { classics: "films", openflix: "picks", anime: "anime", films: "titles", list: "saved" };

  const openflixCatalog = () => (Array.isArray(window.HAZE_OPENFLIX) ? window.HAZE_OPENFLIX : []);

  /* a catalogue id can change when a better upload turns up; follow the old
     id so a saved row still finds its film */
  function openflixRow(id) {
    return openflixCatalog().find((row) => row.id === id || (Array.isArray(row.legacyIds) && row.legacyIds.includes(id))) || null;
  }

  /* ---------------------------------------------------- archive player */

  const ARCHIVE_NOTE = "If the player does not start, open the item page on the Internet Archive in a new tab.";

  const archivePageUrl = (id) => "https://archive.org/details/" + encodeURIComponent(id);

  function archivePageLink(id, primary) {
    return (
      '<a' +
      (primary ? ' class="is-play"' : "") +
      ' href="' +
      archivePageUrl(id) +
      '" target="_blank" rel="noopener noreferrer">Archive page ↗</a>'
    );
  }

  /* The Archive lists every derivative of an item. The film is the longest
     .mp4 cut: that skips trailers, samples and short clips. Encodes of that
     cut finish within a second of each other, so the largest of them wins and
     the player gets the best picture. A catalogue row can pin one file for an
     item that holds several films, such as a serial with twelve chapters. */
  function archiveSeconds(value) {
    if (Array.isArray(value)) value = value[0];
    const text = String(value ?? "").trim();
    if (!text) return 0;
    if (/^\d+(\.\d+)?$/.test(text)) return Number(text);
    const parts = text.split(":").map(Number);
    if (parts.length < 2 || parts.some((part) => !Number.isFinite(part))) return 0;
    return parts.reduce((total, part) => total * 60 + part, 0);
  }

  function archiveFilmFile(files, pinned) {
    const rows = (Array.isArray(files) ? files : [])
      .filter((file) => file && file.private !== "true" && /\.mp4$/i.test(String(file.name || "")))
      .map((file) => ({ name: String(file.name), seconds: archiveSeconds(file.length), size: Number(file.size) || 0 }))
      .filter((file) => file.seconds > 0 || file.size > 0);
    const named = pinned ? rows.filter((file) => file.name.includes(pinned)) : [];
    const pool = named.length ? named : rows;
    if (!pool.length) return null;
    /* no durations at all: the largest file is the film, not a thumbnail clip */
    const longest = pool.reduce((most, file) => Math.max(most, file.seconds), 0);
    const cut = longest ? pool.filter((file) => file.seconds && longest - file.seconds <= 1) : pool;
    return cut.slice().sort((a, b) => b.size - a.size)[0];
  }

  function archiveFileUrl(id, name) {
    const path = String(name)
      .split("/")
      .filter((part) => part && part !== "." && part !== "..")
      .map(encodeURIComponent)
      .join("/");
    return "https://archive.org/download/" + encodeURIComponent(id) + "/" + path;
  }

  /* metadata is fetched once per item while the page is open; a request that
     hangs must not leave the sheet on "Loading" forever */
  const archiveMetaCache = new Map();
  function archiveMeta(id) {
    if (archiveMetaCache.has(id)) return archiveMetaCache.get(id);
    const control = new AbortController();
    const timer = setTimeout(() => control.abort(), 7000);
    const load = getJson("https://archive.org/metadata/" + encodeURIComponent(id), { signal: control.signal })
      .catch(() => {
        archiveMetaCache.delete(id);
        return null;
      })
      .finally(() => clearTimeout(timer));
    archiveMetaCache.set(id, load);
    if (archiveMetaCache.size > 40) archiveMetaCache.delete(archiveMetaCache.keys().next().value);
    return load;
  }

  async function archiveFilm(id, pinned) {
    const meta = await archiveMeta(id);
    const data = meta?.metadata || {};
    const file = archiveFilmFile(meta?.files, pinned);
    return {
      data,
      file: file ? { name: file.name, seconds: file.seconds, url: archiveFileUrl(id, file.name) } : null,
    };
  }

  function runtimeText(seconds) {
    const total = Math.round(Number(seconds || 0) / 60);
    if (!total) return "";
    const hours = Math.floor(total / 60);
    const minutes = total % 60;
    return hours ? hours + " h" + (minutes ? " " + minutes + " min" : "") : minutes + " min";
  }

  function archiveFacts(data) {
    const d = data || {};
    const subjects = Array.isArray(d.subject) ? d.subject : String(d.subject || "").split(";");
    return {
      title: stripHtml(first(d.title)) || "",
      year: yearOf(first(d.year) || first(d.date)) || "",
      overview: stripHtml(first(d.description)) || "",
      tags: subjects.map((tag) => String(tag).trim()).filter(Boolean).slice(0, 6),
      runtime: first(d.runtime) ? String(first(d.runtime)) : "",
      creator: stripHtml(first(d.creator)) || "",
    };
  }

  function playerHtml(item, film) {
    if (!film) return "";
    const page = archivePageUrl(item.id);
    return (
      '<div class="mv-player">' +
      '<video controls preload="metadata" playsinline poster="' +
      esc(item.poster || "") +
      '" aria-label="Play ' +
      esc(item.title) +
      ' from the Internet Archive">' +
      '<source src="' +
      esc(film.url) +
      '" type="video/mp4" />' +
      "Your browser cannot play this file. " +
      '<a href="' +
      page +
      '" target="_blank" rel="noopener noreferrer">Open the archive page ↗</a>' +
      "</video>" +
      '<p class="mv-player-note">Plays here from the Internet Archive\'s own MP4 file. Haze hosts no film. ' +
      "Use the archive page link above if the player will not start.</p>" +
      "</div>"
    );
  }

  function playerFail() {
    const box = sheetBody.querySelector(".mv-player");
    if (!box || box.querySelector(".mv-player-error") || !activeDetail) return;
    box.insertAdjacentHTML(
      "beforeend",
      '<p class="mv-player-note is-error mv-player-error">This file did not load. ' +
        '<a href="' +
        archivePageUrl(activeDetail.id) +
        '" target="_blank" rel="noopener noreferrer">Open the archive page ↗</a>.</p>'
    );
  }

  function wirePlayer() {
    const video = sheetBody.querySelector(".mv-player video");
    if (!video) return;
    /* a late error from a sheet that is already gone must not touch the next one */
    const fail = () => {
      if (video.isConnected) playerFail();
    };
    video.addEventListener("error", fail);
    video.querySelector("source")?.addEventListener("error", fail);
  }

  function stopPlayer() {
    const video = sheetBody.querySelector("video");
    if (!video) return;
    video.pause();
    video.removeAttribute("src");
  }

  /* the declaration carried by the archive upload, never an assumption */
  const OPENFLIX_LICENSES = {
    ccpd: { label: "Creative Commons Public Domain", note: "declared by this Internet Archive upload" },
    pdm: { label: "Public Domain Mark 1.0", note: "declared by this Internet Archive upload" },
    none: { label: "No licence declared", note: "this upload states no licence; the film is still widely listed as public domain" },
  };

  function openflixLicense(item) {
    const lic = OPENFLIX_LICENSES[item.license] || OPENFLIX_LICENSES.none;
    const label = item.licenseUrl
      ? '<a href="' + esc(item.licenseUrl) + '" target="_blank" rel="noopener noreferrer">' + esc(lic.label) + " ↗</a>"
      : esc(lic.label);
    return label + " — " + esc(lic.note) + ". Check before reuse.";
  }

  function readKey() {
    try {
      return String(localStorage.getItem(KEY_STORE) || "").trim();
    } catch {
      return "";
    }
  }

  function writeKey(value) {
    try {
      if (value) localStorage.setItem(KEY_STORE, value);
      else localStorage.removeItem(KEY_STORE);
    } catch {}
  }

  function validKey(value) {
    return /^[a-f0-9]{32}$/i.test(String(value || "").trim());
  }

  function readList() {
    try {
      const value = JSON.parse(localStorage.getItem(LIST_STORE) || "[]");
      if (!Array.isArray(value)) return [];
      const out = [];
      const seen = new Set();
      let changed = false;
      for (const item of value) {
        if (!item || !item.key || !item.title) continue;
        let row = item;
        /* move a saved row to the catalogue's current id for the same film */
        if (item.source === "openflix") {
          const match = openflixRow(item.id);
          if (match && match.id !== item.id) {
            row = Object.assign({}, item, { id: match.id, key: "openflix:" + match.id });
            changed = true;
          }
        }
        if (seen.has(row.key)) {
          changed = true;
          continue;
        }
        seen.add(row.key);
        out.push(row);
      }
      if (changed) writeList(out);
      return out;
    } catch {
      return [];
    }
  }

  function writeList(items) {
    try {
      localStorage.setItem(LIST_STORE, JSON.stringify(items.slice(0, 240)));
    } catch {}
  }

  const isSaved = (key) => readList().some((item) => item.key === key);

  function toggleSaved(item) {
    const list = readList();
    const at = list.findIndex((entry) => entry.key === item.key);
    if (at >= 0) list.splice(at, 1);
    else
      list.unshift({
        key: item.key,
        source: item.source,
        id: item.id,
        /* TMDB needs movie vs tv when the saved row is reopened */
        type: item.type || "",
        title: item.title,
        year: item.year || "",
        poster: item.poster || "",
      });
    writeList(list);
    paintListCount();
    return at < 0;
  }

  function paintListCount() {
    if (listPill) listPill.textContent = String(readList().length);
  }

  /* ----------------------------------------------------------- internet */

  async function getJson(url, options) {
    const res = await fetch(url, options);
    if (!res.ok) throw new Error("The source answered " + res.status + ".");
    return res.json();
  }

  async function searchArchive(term, page) {
    const terms = ["collection:feature_films", "mediatype:movies"];
    if (term) terms.push("title:(" + term.replace(/[()":]/g, " ") + ")");
    const params = new URLSearchParams();
    params.set("q", terms.join(" AND "));
    ["identifier", "title", "year", "description"].forEach((field) => params.append("fl[]", field));
    params.append("sort[]", "downloads desc");
    params.set("rows", "30");
    params.set("page", String(page));
    params.set("output", "json");
    const data = await getJson("https://archive.org/advancedsearch.php?" + params.toString());
    const docs = data?.response?.docs || [];
    return {
      total: Number(data?.response?.numFound || 0),
      items: docs
        .filter((doc) => doc.identifier)
        .map((doc) => ({
          key: "archive:" + doc.identifier,
          source: "classics",
          id: doc.identifier,
          title: stripHtml(first(doc.title)) || doc.identifier,
          year: yearOf(first(doc.year)),
          poster: "https://archive.org/services/img/" + encodeURIComponent(doc.identifier),
          overview: stripHtml(first(doc.description)),
          badge: "Free film",
        })),
    };
  }

  async function anilist(query, variables) {
    const res = await fetch("https://graphql.anilist.co", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ query, variables }),
    });
    if (!res.ok) throw new Error("AniList answered " + res.status + ".");
    const json = await res.json();
    if (json.errors?.length) throw new Error(json.errors[0].message || "AniList refused the query.");
    return json.data;
  }

  const ANIME_FIELDS = "id title { romaji english } seasonYear coverImage { large extraLarge } bannerImage description episodes status averageScore genres";

  function openflixItem(row) {
    return {
      key: "openflix:" + row.id,
      source: "openflix",
      id: row.id,
      title: row.title,
      year: row.year ? String(row.year) : "",
      poster: "https://archive.org/services/img/" + encodeURIComponent(row.id),
      overview: row.synopsis || "",
      badge: row.kind === "Serial" ? "Serial" : "OpenFlix",
      genre: row.genre || "",
      kind: row.kind || "Film",
      license: row.license || "none",
      licenseUrl: row.licenseUrl || "",
    };
  }

  function animeItem(media) {
    return {
      key: "anime:" + media.id,
      source: "anime",
      id: String(media.id),
      title: media.title?.english || media.title?.romaji || "Anime " + media.id,
      year: media.seasonYear ? String(media.seasonYear) : "",
      poster: media.coverImage?.large || media.coverImage?.extraLarge || "",
      backdrop: media.bannerImage || "",
      overview: stripHtml(media.description),
      rating: media.averageScore ? media.averageScore + "%" : "",
      badge: "Anime",
    };
  }

  async function listAnime(term, page, sortIndex) {
    const sort = ANIME_SORTS[sortIndex] || ANIME_SORTS[0];
    const query = `query ($page: Int, $perPage: Int, $search: String, $sort: [MediaSort], $status: MediaStatus) {
      Page(page: $page, perPage: $perPage) {
        pageInfo { total hasNextPage }
        media(type: ANIME, search: $search, sort: $sort, status: $status, isAdult: false) { ${ANIME_FIELDS} }
      }
    }`;
    const data = await anilist(query, {
      page,
      perPage: 30,
      search: term || undefined,
      sort: sort.sort,
      status: sort.status || undefined,
    });
    const rows = data?.Page?.media || [];
    return {
      total: Number(data?.Page?.pageInfo?.total || rows.length),
      hasNext: Boolean(data?.Page?.pageInfo?.hasNextPage),
      items: rows.map(animeItem),
    };
  }

  async function animeDetail(id) {
    const query = `query ($id: Int) {
      Media(id: $id, type: ANIME) {
        ${ANIME_FIELDS}
        format duration
        trailer { id site }
        externalLinks { id site url type }
      }
    }`;
    const data = await anilist(query, { id: Number(id) });
    return data?.Media || null;
  }

  async function tmdb(path, params = {}) {
    const key = readKey();
    if (!key) throw new Error("Add your own free TMDB key first.");
    const url = new URL("https://api.themoviedb.org/3" + path);
    url.searchParams.set("api_key", key);
    for (const [name, value] of Object.entries(params)) if (value !== undefined && value !== null) url.searchParams.set(name, String(value));
    const res = await fetch(url);
    if (res.status === 401) throw new Error("TMDB rejected that key. Save a valid v3 key and try again.");
    if (!res.ok) throw new Error("TMDB answered " + res.status + ".");
    return res.json();
  }

  function tmdbItem(row, forcedType) {
    const type = row.media_type || forcedType || "movie";
    return {
      key: "tmdb:" + type + ":" + row.id,
      source: "films",
      id: String(row.id),
      type,
      title: row.title || row.name || "Untitled",
      year: yearOf(row.release_date || row.first_air_date),
      poster: tmdbImg(row.poster_path),
      backdrop: tmdbImg(row.backdrop_path, "w1280"),
      overview: row.overview || "",
      rating: row.vote_average ? Number(row.vote_average).toFixed(1) : "",
      badge: type === "tv" ? "Series" : "Film",
    };
  }

  async function listTmdb(term, page) {
    const data = term
      ? await tmdb("/search/multi", { query: term, page })
      : await tmdb("/trending/all/week", { page });
    const rows = (data.results || []).filter((row) => row.media_type !== "person");
    return {
      total: Number(data.total_results || rows.length),
      hasNext: page < Number(data.total_pages || 1),
      items: rows.map((row) => tmdbItem(row)),
    };
  }

  /* ------------------------------------------------------------ renders */

  function skeletons(count) {
    const parts = [];
    for (let i = 0; i < count; i++) parts.push('<span class="mv-card is-skeleton" aria-hidden="true"><span class="mv-poster"></span></span>');
    grid.innerHTML = parts.join("");
  }

  function cardHtml(item) {
    const fallback = esc(item.title);
    const image = item.poster ? '<img src="' + esc(item.poster) + '" alt="" loading="lazy" decoding="async" />' : "";
    const rating = item.rating ? '<span class="mv-rate">' + esc(item.rating) + "</span>" : "";
    const card =
      '<button class="mv-card" type="button" data-mv-key="' + esc(item.key) + '">' +
      '<span class="mv-poster">' +
      image +
      '<span class="mv-fallback">' + fallback + "</span>" +
      (item.badge ? '<span class="mv-badge">' + esc(item.badge) + "</span>" : "") +
      rating +
      "</span>" +
      '<span class="mv-card-title">' + fallback + "</span>" +
      (item.year ? '<span class="mv-card-year">' + esc(item.year) + "</span>" : "") +
      "</button>";
    if (state.source !== "list") return card;
    /* a card is a button, so the remove control sits beside it, not inside it */
    return (
      '<div class="mv-card-wrap">' +
      card +
      '<button class="mv-remove" type="button" data-mv-remove="' + esc(item.key) + '" aria-label="Remove ' + fallback + ' from your list">×</button>' +
      "</div>"
    );
  }

  function addItems(items, append) {
    for (const item of items) state.byKey.set(item.key, item);
    if (!append) grid.innerHTML = "";
    state.items = append ? state.items.concat(items) : items.slice();
    if (items.length) grid.insertAdjacentHTML("beforeend", items.map(cardHtml).join(""));
  }

  function setStatus(text, kind) {
    if (!statusEl) return;
    statusEl.className = "mv-status" + (kind ? " is-" + kind : "");
    statusEl.innerHTML = text || "";
  }

  function setEmpty(html) {
    if (!emptyEl) return;
    if (!html) {
      emptyEl.hidden = true;
      emptyEl.innerHTML = "";
      return;
    }
    emptyEl.hidden = false;
    emptyEl.innerHTML = html;
  }

  function paintTools() {
    if (sorts) {
      if (state.source === "anime") {
        sorts.hidden = false;
        sorts.innerHTML = ANIME_SORTS.map(
          (sort, index) =>
            '<button class="mv-sort' + (state.sort === index ? " is-active" : "") + '" type="button" data-mv-sort="' + index + '">' + esc(sort.label) + "</button>"
        ).join("");
      } else {
        sorts.hidden = true;
        sorts.innerHTML = "";
      }
    }
    if (keyBox) {
      if (state.source === "films") {
        keyBox.hidden = false;
        const key = readKey();
        if (key && !state.editingKey) {
          keyBox.innerHTML =
            '<span class="mv-key-note">TMDB key saved on this device.</span>' +
            '<button type="button" data-mv-key-edit>Change key</button>' +
            '<button type="button" data-mv-key-clear>Remove</button>';
        } else {
          keyBox.innerHTML =
            '<input id="mv-key-input" type="password" autocomplete="off" spellcheck="false" placeholder="TMDB v3 API key (32 letters)" aria-label="TMDB API key" />' +
            '<button type="button" class="is-primary" data-mv-key-save>Save key</button>' +
            '<a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener noreferrer">Get a free key ↗</a>';
        }
      } else {
        keyBox.hidden = true;
        keyBox.innerHTML = "";
      }
    }
  }

  function paintTabs() {
    tabs.querySelectorAll("[data-mv-tab]").forEach((button) => {
      const on = button.dataset.mvTab === state.source;
      button.classList.toggle("is-active", on);
      button.setAttribute("aria-selected", String(on));
    });
    const placeholders = {
      classics: "Search Internet Archive films — nosferatu, chaplin, metropolis",
      openflix: "Search the OpenFlix picks — horror, comedy, mystery",
      anime: "Search anime — frieren, akira, one piece",
      films: "Search films and TV — dune, severance",
      list: "Filter your saved list",
    };
    if (input) {
      input.placeholder = placeholders[state.source] || "Search";
      input.value = state.query;
    }
  }

  function paintTotals() {
    if (countEl) {
      const total = state.total || state.items.length;
      countEl.textContent = total ? num(total) + " " + (LABELS[state.source] || "titles") : "";
    }
  }

  /* -------------------------------------------------------------- loads */

  function errorHtml(error) {
    const message = error?.message || "The source did not answer.";
    return esc(message) + ' <button type="button" data-mv-retry>Retry</button>';
  }

  async function load(reset) {
    const token = ++state.token;
    /* a source that needs a key shows its setup card, not a wall of false
       loading placeholders */
    const needsKey = state.source === "films" && !readKey();
    if (reset) {
      state.page = 1;
      state.items = [];
      state.total = 0;
      state.byKey.clear();
      setEmpty("");
      grid.innerHTML = "";
      if (state.source !== "list" && !needsKey) skeletons(12);
    }
    if (moreBtn) moreBtn.hidden = true;
    setStatus("Loading " + (state.source === "classics" ? "classics from the Internet Archive" : state.source === "anime" ? "anime from AniList" : state.source === "films" ? "films from TMDB" : "your list") + "…");

    try {
      let out = { items: [], total: 0, hasNext: false };
      if (state.source === "classics") {
        out = await searchArchive(state.query, state.page);
        if (token !== state.token) return;
        addItems(out.items, !reset);
        if (moreBtn) moreBtn.hidden = out.items.length < 30;
        state.total = out.total;
        if (!out.items.length) {
          setEmpty(
            "<strong>No film matches “" + esc(state.query) + "”.</strong>Try a shorter title, or clear the search to see the most watched Internet Archive classics."
          );
        }
      } else if (state.source === "openflix") {
        const term = state.query.toLowerCase();
        const items = openflixCatalog()
          .slice()
          .sort((a, b) => Number(b.views || 0) - Number(a.views || 0))
          .filter((row) => !term || (String(row.title) + " " + String(row.genre)).toLowerCase().includes(term))
          .map(openflixItem);
        addItems(items, false);
        if (moreBtn) moreBtn.hidden = true;
        /* the shelf total is the catalogue, not the filtered subset */
        state.total = openflixCatalog().length;
        if (!items.length) {
          setEmpty("<strong>No pick matches “" + esc(state.query) + "”.</strong>Try a genre, or clear the search.");
        }
      } else if (state.source === "anime") {
        out = await listAnime(state.query, state.page, state.sort);
        if (token !== state.token) return;
        addItems(out.items, !reset);
        if (moreBtn) moreBtn.hidden = !out.hasNext;
        state.total = out.total;
        if (!out.items.length) {
          setEmpty("<strong>No anime matches “" + esc(state.query) + "”.</strong>AniList had no result for that title. Try a shorter search.");
        }
      } else if (state.source === "films") {
        if (!readKey()) {
          if (moreBtn) moreBtn.hidden = true;
          if (countEl) countEl.textContent = "";
          grid.innerHTML = "";
          setEmpty(
            "<strong>Films and TV need a free TMDB key.</strong>" +
              "TMDB keeps the catalogue of films, series, trailers and legal where-to-watch offers. Make a free account, copy the <code>API Key (v3 auth)</code> value, and save it above. " +
              'The key stays in this browser. <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener noreferrer">Open TMDB settings ↗</a>'
          );
          setStatus("");
          return;
        }
        out = await listTmdb(state.query, state.page);
        if (token !== state.token) return;
        addItems(out.items, !reset);
        if (moreBtn) moreBtn.hidden = !out.hasNext;
        state.total = out.total;
        if (!out.items.length) setEmpty("<strong>No title matches “" + esc(state.query) + "”.</strong>Try another spelling.");
      } else {
        const term = state.query.toLowerCase();
        const items = readList().filter((item) => !term || item.title.toLowerCase().includes(term));
        addItems(items, false);
        if (moreBtn) moreBtn.hidden = true;
        state.total = items.length;
        setStatus("");
        if (!items.length) {
          setEmpty(
            "<strong>Your list is empty.</strong>Open any film, anime or series and press <b>Save to my list</b>. Entries stay on this device."
          );
        }
      }
      if (token !== state.token) return;
      if (state.source === "list") setStatus("");
      else if (state.items.length) {
        setStatus(
          state.source === "classics"
            ? "Showing " + num(state.items.length) + " of " + num(state.total) + " Internet Archive films."
            : state.source === "openflix"
            ? "Showing " + state.items.length + " of " + num(state.total) + " OpenFlix picks."
            : state.source === "anime"
            ? "Showing " + num(state.items.length) + " of " + num(state.total) + " anime titles."
            : "Showing " + num(state.items.length) + " of " + num(state.total) + " titles."
        );
      }
      paintTotals();
    } catch (error) {
      if (token !== state.token) return;
      if (reset) {
        grid.innerHTML = "";
        if (moreBtn) moreBtn.hidden = true;
      } else {
        /* a failed next page must not erase the page already on screen */
        state.page = Math.max(1, state.page - 1);
        if (moreBtn) moreBtn.hidden = false;
      }
      setStatus("Could not load " + (LABELS[state.source] || "results") + ": " + errorHtml(error), "error");
    }
  }

  /* ------------------------------------------------------------- detail */

  let activeDetail = null;
  let detailToken = 0;

  function closeDetail() {
    if (!modal) return;
    /* a detail still loading must not fill the sheet after it closes */
    detailToken += 1;
    stopPlayer();
    modal.hidden = true;
    sheetBody.innerHTML = "";
    document.body.classList.remove("mv-open");
    activeDetail = null;
    document.removeEventListener("keydown", onKey);
    if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
    lastFocus = null;
  }

  function onKey(event) {
    if (event.key === "Escape") {
      closeDetail();
      return;
    }
    if (event.key !== "Tab") return;
    /* keep Tab inside the sheet: the page behind it stays put */
    const sheet = modal.querySelector(".mv-sheet");
    const nodes = [...sheet.querySelectorAll('a[href], button:not([disabled]), video[controls], [tabindex]:not([tabindex="-1"])')].filter(
      (node) => node.offsetParent !== null
    );
    if (!nodes.length) return;
    const firstNode = nodes[0];
    const lastNode = nodes[nodes.length - 1];
    if (event.shiftKey && document.activeElement === firstNode) {
      event.preventDefault();
      lastNode.focus();
    } else if (!event.shiftKey && document.activeElement === lastNode) {
      event.preventDefault();
      firstNode.focus();
    }
  }

  let lastFocus = null;

  function openDetail(item) {
    if (!modal || !sheetBody) return;
    stopPlayer();
    activeDetail = item;
    lastFocus = document.activeElement;
    modal.hidden = false;
    document.body.classList.add("mv-open");
    document.addEventListener("keydown", onKey);
    sheetBody.innerHTML = '<p class="mv-loading"><i></i>Loading ' + esc(item.title) + "…</p>";
    requestAnimationFrame(() => modal.querySelector(".mv-x")?.focus());
    renderDetail(item).catch((error) => {
      sheetBody.innerHTML =
        '<div style="padding:8px 2px"><p class="mv-status is-error">Could not open this title: ' + esc(error?.message || "unknown error") + "</p>" +
        '<div class="mv-actions"><button type="button" data-mv-close>Close</button></div></div>';
    });
  }

  function heroHtml(item, backdrop, meta, overview, tags, actions, extra) {
    return (
      '<div class="mv-hero">' +
      (backdrop ? '<img class="mv-hero-bg" src="' + esc(backdrop) + '" alt="" />' : "") +
      '<div class="mv-detail">' +
      (item.poster
        ? '<img class="mv-detail-poster" src="' + esc(item.poster) + '" alt="' + esc(item.title) + ' poster" />'
        : '<span class="mv-detail-poster"></span>') +
      "<div>" +
      "<h3>" + esc(item.title) + "</h3>" +
      '<p class="mv-detail-meta">' + esc(meta.filter(Boolean).join(" · ")) + "</p>" +
      (overview ? '<p class="mv-detail-overview">' + esc(overview) + "</p>" : "") +
      (tags.length ? '<div class="mv-tag-row">' + tags.map((tag) => '<span class="mv-tag">' + esc(tag) + "</span>").join("") + "</div>" : "") +
      '<div class="mv-actions">' + actions + "</div>" +
      "</div></div></div>" +
      (extra || "")
    );
  }

  function saveButton(item) {
    const on = isSaved(item.key);
    return '<button type="button" data-mv-save class="' + (on ? "is-saved" : "") + '">' + (on ? "Saved ✓" : "Save to my list") + "</button>";
  }

  function providerSection(title, providers, link) {
    if (!providers?.length) return "";
    return (
      '<div class="mv-section"><h4>' + esc(title) + '</h4><div class="mv-link-row">' +
      providers
        .map((provider) => {
          const href = link || "#";
          const logo = provider.logo_path ? '<img src="' + esc(tmdbImg(provider.logo_path, "w92")) + '" alt="" />' : "";
          return '<a class="mv-provider" href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' + logo + esc(provider.provider_name || "Provider") + "</a>";
        })
        .join("") +
      "</div></div>"
    );
  }

  async function renderDetail(item) {
    const token = ++detailToken;
    if (item.source === "classics") return renderArchiveDetail(item, token);
    if (item.source === "openflix") return renderOpenflixDetail(item, token);
    if (item.source === "anime") return renderAnimeDetail(item, token);
    if (item.source === "films") return renderTmdbDetail(item, token);
    throw new Error("Unknown source");
  }

  async function renderOpenflixDetail(item, token) {
    /* a saved row keeps only the basics: take the licence fields back from the
       catalogue so the credit is never missing */
    const row = openflixRow(item.id);
    const base = row ? openflixItem(row) : item;
    const film = await archiveFilm(base.id, row?.fileHint);
    if (token !== detailToken) return;
    const facts = archiveFacts(film.data);
    const runtime = runtimeText(film.file?.seconds) || facts.runtime;
    const playLabel = base.kind === "Serial" ? "▶ Play chapter" : "▶ Play film";
    const actions =
      (film.file ? '<button type="button" class="is-play" data-mv-play>' + playLabel + "</button>" : "") +
      archivePageLink(base.id, !film.file) +
      saveButton(base);
    const extra =
      playerHtml(base, film.file) +
      '<div class="mv-section"><h4>Licence and credit</h4>' +
      '<p class="mv-note">' + openflixLicense(base) + "</p>" +
      '<p class="mv-note">Selection from <a href="https://github.com/AhmedMuraat/OpenFlix" target="_blank" rel="noopener noreferrer">OpenFlix ↗</a>, MIT licence. ' +
      (film.file
        ? ARCHIVE_NOTE
        : "This item has no MP4 file in its metadata; open the item page on the Internet Archive instead.") +
      " Haze hosts no film and proxies no stream." +
      "</p></div>";
    sheetBody.innerHTML = heroHtml(
      base,
      "",
      [base.year, base.kind, base.genre, runtime],
      base.overview,
      [base.genre, base.kind].filter(Boolean),
      actions,
      extra
    );
    wirePlayer();
  }

  async function renderArchiveDetail(item, token) {
    const film = await archiveFilm(item.id);
    if (token !== detailToken) return;
    const facts = archiveFacts(film.data);
    const title = facts.title || item.title;
    const year = facts.year || item.year;
    const overview = facts.overview || item.overview;
    const runtime = runtimeText(film.file?.seconds) || facts.runtime;
    const detail = Object.assign({}, item, { title, year });
    const actions =
      (film.file ? '<button type="button" class="is-play" data-mv-play>▶ Play film</button>' : "") +
      archivePageLink(item.id, !film.file) +
      saveButton(detail);
    sheetBody.innerHTML = heroHtml(
      detail,
      "",
      [year, runtime, facts.creator],
      overview,
      facts.tags,
      actions,
      playerHtml(detail, film.file) +
        '<div class="mv-section"><h4>Playback and rights</h4><p class="mv-note">' +
        (film.file
          ? ARCHIVE_NOTE
          : "This item has no MP4 file in its metadata; open the item page on the Internet Archive to watch it.") +
        " Haze hosts no film and proxies no stream. The Internet Archive marks the <code>feature_films</code> collection as mostly public domain; check the item page for its own rights note.</p></div>"
    );
    wirePlayer();
  }

  async function renderAnimeDetail(item, token) {
    const media = await animeDetail(item.id);
    if (token !== detailToken) return;
    if (!media) throw new Error("AniList did not return this title.");
    const base = animeItem(media);
    const statusText = { RELEASING: "Airing", FINISHED: "Finished", NOT_YET_RELEASED: "Not aired yet", CANCELLED: "Cancelled" }[media.status] || media.status || "";
    const meta = [base.year, media.format, media.episodes ? media.episodes + " episodes" : "", media.duration ? media.duration + " min" : "", statusText, base.rating ? base.rating + " score" : ""];
    const tags = (media.genres || []).slice(0, 6);
    const links = (media.externalLinks || []).filter((link) => link.type === "STREAMING" && /^https?:/i.test(link.url || ""));
    /* AniList spells the site "youtube" in lowercase */
    const trailer = media.trailer && /^youtube$/i.test(media.trailer.site || "") && media.trailer.id ? "https://www.youtube.com/watch?v=" + media.trailer.id : "";
    const actions =
      (trailer ? '<a class="is-play" href="' + esc(trailer) + '" target="_blank" rel="noopener noreferrer">▶ Trailer ↗</a>' : "") +
      saveButton(base) +
      '<a href="https://anilist.co/anime/' + encodeURIComponent(item.id) + '" target="_blank" rel="noopener noreferrer">AniList page ↗</a>';
    const watch = links.length
      ? '<div class="mv-section"><h4>Official streaming links</h4><div class="mv-link-row">' +
        links.map((link) => '<a class="mv-provider" href="' + esc(link.url) + '" target="_blank" rel="noopener noreferrer">' + esc(link.site || "Watch") + "</a>").join("") +
        '</div><p class="mv-note">These are the legal services AniList lists for this title. Many have a free ad-supported tier.</p></div>'
      : '<div class="mv-section"><h4>Where to watch</h4><p class="mv-note">AniList lists no streaming link for this title. Crunchyroll, Tubi, Pluto TV and RetroCrush carry much of the legal free catalogue.</p></div>';
    sheetBody.innerHTML = heroHtml(base, base.backdrop, meta, base.overview, tags, actions, watch);
  }

  async function renderTmdbDetail(item, token) {
    const type = item.type || (/^tmdb:tv:/.test(item.key || "") ? "tv" : "movie");
    const [details, providers] = await Promise.all([
      tmdb("/" + type + "/" + encodeURIComponent(item.id), { append_to_response: "videos" }),
      tmdb("/" + type + "/" + encodeURIComponent(item.id) + "/watch/providers").catch(() => null),
    ]);
    if (token !== detailToken) return;
    const base = tmdbItem(details, type);
    const genres = (details.genres || []).map((genre) => genre.name);
    const runtime = details.runtime ? details.runtime + " min" : details.episode_run_time?.[0] ? details.episode_run_time[0] + " min" : "";
    const meta = [base.year, runtime, genres.join(", "), details.vote_average ? Number(details.vote_average).toFixed(1) + "/10" : ""];
    const videos = details.videos?.results || [];
    const yt = videos.filter((video) => video.site === "YouTube");
    const trailer =
      yt.find((video) => video.type === "Trailer" && video.official) || yt.find((video) => video.type === "Trailer") || yt[0] || null;
    const regionData = providers?.results?.[region] || null;
    const seen = new Set();
    const dedupe = (rows) =>
      (rows || []).filter((row) => {
        const id = row.provider_id ?? row.provider_name;
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      });
    const free = dedupe([...(regionData?.free || []), ...(regionData?.ads || [])]);
    seen.clear();
    const flatrate = dedupe(regionData?.flatrate);
    seen.clear();
    const rentBuy = dedupe([...(regionData?.rent || []), ...(regionData?.buy || [])]);
    const justWatch = regionData?.link || "https://www.justwatch.com/" + region.toLowerCase() + "/search?q=" + encodeURIComponent(base.title);
    const anyOffer = free.length + flatrate.length + rentBuy.length > 0;
    const actions =
      (trailer ? '<a class="is-play" href="https://www.youtube.com/watch?v=' + esc(trailer.key) + '" target="_blank" rel="noopener noreferrer">▶ Trailer ↗</a>' : "") +
      saveButton(base) +
      '<a href="' + esc(justWatch) + '" target="_blank" rel="noopener noreferrer">Where to watch ↗</a>';
    const watch =
      (anyOffer
        ? providerSection("Free with ads · " + region, free, justWatch) +
          providerSection("Included with a subscription", flatrate, justWatch) +
          providerSection("Rent or buy", rentBuy, justWatch)
        : '<div class="mv-section"><h4>Where to watch</h4><p class="mv-note">' +
          (providers ? "TMDB lists no legal offer for " + esc(region) + " right now." : "Could not reach TMDB's provider list just now.") +
          ' <a href="' + esc(justWatch) + '" target="_blank" rel="noopener noreferrer">Check JustWatch for this title ↗</a></p></div>') +
      '<div class="mv-section"><h4>Rights</h4><p class="mv-note">Provider names come from TMDB; each chip opens the JustWatch page for this title. ' +
      "Haze does not host or proxy the film. Availability is the listing TMDB holds for " + esc(region) + ".</p></div>";
    sheetBody.innerHTML = heroHtml(base, base.backdrop, meta, base.overview, genres, actions, watch);
  }

  /* ------------------------------------------------------------ wiring */

  tabs.addEventListener("click", (event) => {
    const button = event.target.closest("[data-mv-tab]");
    if (!button) return;
    const source = button.dataset.mvTab;
    if (!source || source === state.source) return;
    state.source = source;
    state.query = "";
    state.sort = 0;
    paintTabs();
    paintTools();
    load(true);
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    state.query = String(input?.value || "").trim();
    load(true);
  });

  if (sorts) {
    sorts.addEventListener("click", (event) => {
      const button = event.target.closest("[data-mv-sort]");
      if (!button) return;
      state.sort = Number(button.dataset.mvSort) || 0;
      paintTools();
      load(true);
    });
  }

  if (keyBox) {
    keyBox.addEventListener("click", (event) => {
      const target = event.target.closest("button");
      if (!target) return;
      if (target.hasAttribute("data-mv-key-edit")) {
        state.editingKey = true;
        paintTools();
        $("mv-key-input")?.focus();
      } else if (target.hasAttribute("data-mv-key-clear")) {
        writeKey("");
        state.editingKey = false;
        paintTools();
        load(true);
      } else if (target.hasAttribute("data-mv-key-save")) {
        const field = $("mv-key-input");
        const value = String(field?.value || "").trim();
        if (!validKey(value)) {
          setStatus("That key does not look right. A TMDB v3 key is 32 letters and numbers.", "error");
          field?.focus();
          return;
        }
        writeKey(value);
        state.editingKey = false;
        setStatus("");
        paintTools();
        load(true);
      }
    });
  }

  if (moreBtn) {
    moreBtn.addEventListener("click", () => {
      state.page += 1;
      load(false);
    });
  }

  if (statusEl) {
    statusEl.addEventListener("click", (event) => {
      if (event.target.closest("[data-mv-retry]")) load(true);
    });
  }

  grid.addEventListener("click", (event) => {
    const remove = event.target.closest("[data-mv-remove]");
    if (remove) {
      event.preventDefault();
      event.stopPropagation();
      const list = readList().filter((item) => item.key !== remove.dataset.mvRemove);
      writeList(list);
      paintListCount();
      if (state.source === "list") load(true);
      return;
    }
    const card = event.target.closest(".mv-card[data-mv-key]");
    if (!card) return;
    const item = state.byKey.get(card.dataset.mvKey);
    if (item) openDetail(item);
  });

  grid.addEventListener(
    "load",
    (event) => {
      if (event.target.tagName === "IMG") event.target.classList.add("is-in");
    },
    true
  );
  grid.addEventListener(
    "error",
    (event) => {
      if (event.target.tagName === "IMG") {
        event.target.classList.remove("is-in");
        event.target.style.display = "none";
      }
    },
    true
  );

  if (modal) {
    modal.addEventListener("click", (event) => {
      if (event.target.closest("[data-mv-close]")) {
        closeDetail();
        return;
      }
      const play = event.target.closest("[data-mv-play]");
      if (play) {
        const video = sheetBody.querySelector(".mv-player video");
        if (video) {
          video.scrollIntoView({ block: "center", behavior: "smooth" });
          if (video.paused) {
            const started = video.play();
            if (started?.catch) started.catch(() => playerFail());
          }
        }
        return;
      }
      const save = event.target.closest("[data-mv-save]");
      if (save && activeDetail) {
        const on = toggleSaved(activeDetail);
        save.classList.toggle("is-saved", on);
        save.textContent = on ? "Saved ✓" : "Save to my list";
        /* the grid behind the sheet is the list itself: keep it in step */
        if (state.source === "list") load(true);
      }
    });
  }

  paintListCount();
  paintTabs();
  paintTools();

  /* load the first page only when the view is really on screen */
  const boot = () => {
    if (state.booted) return;
    if (!view.classList.contains("active")) return;
    state.booted = true;
    load(true);
  };
  const observer = new MutationObserver(boot);
  observer.observe(view, { attributes: true, attributeFilter: ["class"] });
  boot();

})();
