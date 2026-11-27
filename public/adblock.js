/* haze ad + tracker blocking for proxied pages.
 *
 * Runs inside the root service worker. Scramjet gives us every request a
 * proxied page makes, so we can drop ad/tracker hosts before the request is
 * tunnelled. Host suffix matching only — no broad keyword rules that would
 * break sign-in, video, or site scripts.
 */
(function () {
  "use strict";

  var BLOCK = [
    "doubleclick.net",
    "googlesyndication.com",
    "googleadservices.com",
    "googletagservices.com",
    "adservice.google.com",
    "amazon-adsystem.com",
    "adsrvr.org",
    "adnxs.com",
    "rubiconproject.com",
    "pubmatic.com",
    "openx.net",
    "criteo.com",
    "criteo.net",
    "taboola.com",
    "outbrain.com",
    "scorecardresearch.com",
    "quantserve.com",
    "moatads.com",
    "adform.net",
    "smartadserver.com",
    "casalemedia.com",
    "33across.com",
    "bidswitch.net",
    "sharethrough.com",
    "spotxchange.com",
    "teads.tv",
    "3lift.com",
    "krxd.net",
    "demdex.net",
    "omtrdc.net",
    "everesttech.net",
    "bluekai.com",
    "exelator.com",
    "rlcdn.com",
    "agkn.com",
    "mathtag.com",
    "turn.com",
    "tapad.com",
    "adsafeprotected.com",
    "doubleverify.com",
    "yieldmo.com",
    "gumgum.com",
    "sovrn.com",
    "lijit.com",
    "indexww.com",
    "zemanta.com",
    "contextweb.com",
    "tremorhub.com",
    "undertone.com",
    "yieldlab.net",
    "stickyadstv.com",
    "innovid.com",
    "serving-sys.com",
    "flashtalking.com",
    "sizmek.com",
    "adcolony.com",
    "applovin.com",
    "unityads.unity3d.com",
    "chartboost.com",
    "vungle.com",
    "ironsrc.com",
  ];

  /* Primarily analytics / cross-site tracking hosts, used only to split the
   * blocked total into the two counters the new tab shows. */
  var TRACKERS = [
    "scorecardresearch.com",
    "quantserve.com",
    "krxd.net",
    "demdex.net",
    "omtrdc.net",
    "everesttech.net",
    "bluekai.com",
    "exelator.com",
    "rlcdn.com",
    "agkn.com",
    "mathtag.com",
    "turn.com",
    "tapad.com",
    "doubleverify.com",
    "adsafeprotected.com",
  ];

  /* Rough response sizes by resource type. These are deliberately labelled as
   * estimates in the UI: the worker never downloads a blocked response. */
  var BYTE_ESTIMATE = {
    document: 24000,
    subdocument: 32000,
    script: 42000,
    stylesheet: 14000,
    image: 28000,
    font: 26000,
    audio: 700000,
    video: 900000,
    xhr: 9000,
    fetch: 9000,
    other: 7000,
  };

  var enabled = true;
  var dataSaver = false;
  var total = 0;
  var ads = 0;
  var trackers = 0;
  var bytesSaved = 0;
  var saved = 0;
  var announceTimer = null;
  var session =
    self.crypto && self.crypto.randomUUID
      ? self.crypto.randomUUID()
      : Date.now().toString(36) + Math.random().toString(36).slice(2);

  function hostBlocked(host) {
    var h = String(host || "").toLowerCase().replace(/\.$/, "");
    if (!h) return false;
    for (var i = 0; i < BLOCK.length; i++) {
      var s = BLOCK[i];
      if (h === s || h.slice(-(s.length + 1)) === "." + s) return true;
    }
    return false;
  }

  function trackerHost(host) {
    var h = String(host || "").toLowerCase().replace(/\.$/, "");
    if (!h) return false;
    for (var i = 0; i < TRACKERS.length; i++) {
      var s = TRACKERS[i];
      if (h === s || h.slice(-(s.length + 1)) === "." + s) return true;
    }
    return false;
  }

  function estimateBytes(request) {
    return BYTE_ESTIMATE[request.destination] || BYTE_ESTIMATE.other;
  }

  function transparentGif() {
    var gif = "R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
    var bytes = Uint8Array.from(atob(gif), function (c) { return c.charCodeAt(0); });
    return new Response(bytes, {
      status: 200,
      headers: { "content-type": "image/gif", "cache-control": "no-store" },
    });
  }

  /* Decode the real destination from a Scramjet or Ultraviolet URL. */
  function targetOf(raw) {
    var u;
    try {
      u = new URL(raw);
    } catch (e) {
      return null;
    }
    var p = u.pathname;
    var encoded = "";
    if (p.indexOf("/~/sj/") === 0) {
      var parts = p.split("/").filter(Boolean); // ~ sj client frame <encoded>
      if (parts.length < 5) return null;
      encoded = parts.slice(4).join("/");
    } else if (p.indexOf("/uv/service/") === 0) {
      encoded = p.slice("/uv/service/".length);
    } else {
      return null;
    }
    try {
      return new URL(decodeURIComponent(encoded));
    } catch (e) {
      return null;
    }
  }

  function shouldBlock(request) {
    if (!enabled) return false;
    var target = targetOf(request.url);
    if (!target) return false;
    if (!/^https?:$/.test(target.protocol)) return false;
    return hostBlocked(target.hostname);
  }

  /* Data saver only touches proxied traffic, so Haze's own shell assets are
   * never affected. Audio/video are the big wins; images are what most pages
   * spend their bytes on. */
  function shouldSave(request) {
    if (!dataSaver) return false;
    var target = targetOf(request.url);
    if (!target || !/^https?:$/.test(target.protocol)) return false;
    var kind = request.destination;
    return kind === "image" || kind === "audio" || kind === "video";
  }

  function announce() {
    if (announceTimer) return;
    announceTimer = setTimeout(function () {
      announceTimer = null;
      try {
        self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (clients) {
          for (var i = 0; i < clients.length; i++) {
            clients[i].postMessage({
              type: "haze-adblock-count",
              count: total,
              ads: ads,
              trackers: trackers,
              bytes: bytesSaved,
              saved: saved,
              session: session,
              enabled: enabled,
              dataSaver: dataSaver,
            });
          }
        });
      } catch (e) {}
    }, 150);
  }

  function blockedResponse(request) {
    total++;
    var target = targetOf(request.url);
    if (target && trackerHost(target.hostname)) trackers++;
    else ads++;
    bytesSaved += estimateBytes(request);
    announce();
    if (request.destination === "script") {
      return new Response("/* blocked by haze */", {
        status: 200,
        headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" },
      });
    }
    if (request.destination === "image") return transparentGif();
    return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
  }

  function savedResponse(request) {
    saved++;
    bytesSaved += estimateBytes(request);
    announce();
    if (request.destination === "image") return transparentGif();
    return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
  }

  function maybeRespond(request) {
    if (shouldBlock(request)) return blockedResponse(request);
    if (shouldSave(request)) return savedResponse(request);
    return null;
  }

  self.HazeAdblock = {
    maybeRespond: maybeRespond,
    shouldBlock: shouldBlock,
    respond: blockedResponse,
    query: announce,
    setEnabled: function (on) {
      enabled = !!on;
      announce();
    },
    setDataSaver: function (on) {
      dataSaver = !!on;
      announce();
    },
    get enabled() {
      return enabled;
    },
    get count() {
      return total;
    },
    get dataSaver() {
      return dataSaver;
    },
    resetCount: function () {
      total = 0;
      ads = 0;
      trackers = 0;
      bytesSaved = 0;
      saved = 0;
      announce();
    },
  };

  self.addEventListener("message", function (event) {
    var data = event.data || {};
    if (data.type === "haze-adblock") self.HazeAdblock.setEnabled(data.enabled);
    if (data.type === "haze-datasaver") self.HazeAdblock.setDataSaver(data.enabled);
    if (data.type === "haze-adblock-query") self.HazeAdblock.query();
    if (data.type === "haze-adblock-reset") self.HazeAdblock.resetCount();
  });
})();
