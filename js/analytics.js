// Only closed event dimensions and sanitized first-party visit metadata leave the browser.
(function startAnalytics() {
  "use strict";
  // The deferred script also runs on stale links while 404 recovery redirects.
  if (document.body?.classList.contains("nf") || document.querySelector("main.nf-page")) {
    window.pdTrack = () => {};
    return;
  }
  const localTest = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) &&
    window.__PD_ANALYTICS_TEST__ === true;
  const excluded = () => /^\/(?:en\/)?(?:monitor|moderation|settings)(?:\/|$)/i.test(location.pathname);
  if ((!localTest && !["paper-daily.com", "www.paper-daily.com"].includes(location.hostname)) ||
      navigator.doNotTrack === "1" || window.doNotTrack === "1" || excluded()) return;
  if (document.visibilityState === "prerender" || document.prerendering === true) {
    document.addEventListener("prerenderingchange", startAnalytics, { once: true });
    return;
  }
  const automated = navigator.webdriver === true || window.callPhantom || window._phantom || window.__nightmare;

  const endpoint = "https://api.paper-daily.com/v1/e";
  // Keep these checks in sync on the client and at the ingestion boundary.
  const privateNumber = /(?:\d{1,3}\.){3}\d{1,3}|(?:\d[-_]?){10,}/;
  const opaqueToken = /[a-z0-9]{32,}|(?:[a-z0-9]{8,}[_-]){3}[a-z0-9]{8,}|eyJ[a-z0-9_-]+\.[a-z0-9_-]+\./i;
  const uuidPattern = /[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}/i;
  function safeSlug(value) {
    return typeof value === "string" && /^[a-z0-9][a-z0-9._-]{0,119}$/i.test(value) &&
      !privateNumber.test(value) && !opaqueToken.test(value) && !uuidPattern.test(value);
  }

  function safePath(value) {
    const path = typeof value === "string" ? value.split(/[?#]/, 1)[0] : "";
    if (!path.startsWith("/") || path.length > 240 || path.includes("//") ||
        !path.split("/").every(part => !part || safeSlug(part))) return "";
    if (/^\/(?:en\/)?(?:monitor|moderation|settings|auth|account|reset|profile)(?:\/|$)/i.test(path)) return "";
    return path.replace(/^(\/(?:en\/)?search)\/.*/i, "$1/");
  }

  function attribution(fields) {
    const host = fields.ref_host;
    const result = { ref_host: safeSlug(host) && /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(host) &&
      !/(^|\.)paper-daily\.com$/i.test(host) ? host.toLowerCase() : "" };
    for (const key of ["utm_source", "utm_medium", "utm_campaign"])
      result[key] = safeSlug(fields[key]) ? fields[key].slice(0, 64) : "";
    return result;
  }

  function randomId() {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, "0")).join("");
  }

  let vid = randomId(), sid = randomId();
  let host = "";
  try { host = new URL(document.referrer).hostname; } catch {}
  const params = new URLSearchParams(location.search);
  let source = attribution({ ref_host: host, utm_source: params.get("utm_source"),
    utm_medium: params.get("utm_medium"), utm_campaign: params.get("utm_campaign") });
  try {
    const saved = localStorage.getItem("pd_vid_v1");
    if (/^[a-f0-9]{32}$/.test(saved)) vid = saved;
    else localStorage.setItem("pd_vid_v1", vid);
  } catch {}
  try {
    const saved = JSON.parse(sessionStorage.getItem("pd_visit_v1"));
    if (/^[a-f0-9]{32}$/.test(saved?.sid)) {
      sid = saved.sid;
      source = attribution(saved);
    } else sessionStorage.setItem("pd_visit_v1", JSON.stringify({ sid, ...source }));
  } catch {}
  const encode = events => JSON.stringify({ vid, sid, ...source, auto: automated ? 1 : undefined, events });
  const tracks = ["generative", "personalization", "retrieval", "infra", "embodied", "all"];
  const details = new Map(Object.entries({
    deep_complete: [], page_view: [], card_click: [], deep_open: [], track_switch: ["click", "swipe"],
    deep_scroll: ["50", "90"], date_pick: ["daily", "weekly", "deep", "other"],
    search_submit: ["0", "1-5", "6-20", "21+"], bookmark_toggle: ["add", "remove"],
    share_click: ["poster", "quote", "link", "other"], reaction_click: ["add", "remove", "toggle"]
  }));
  const queue = [];
  let timer, path, page, lang, track, slug;
  const reached = new Set();

  function flush() {
    clearTimeout(timer);
    if (!queue.length) return;
    const body = encode(queue.splice(0));
    try {
      if (navigator.sendBeacon(endpoint, new Blob([body], { type: "text/plain" }))) return;
    } catch {}
    try {
      fetch(endpoint, { method: "POST", body, keepalive: true, credentials: "include",
        headers: { "Content-Type": "text/plain" } }).catch(() => {});
    } catch {}
  }

  function trackEvent(name, opts = {}) {
    const allowed = details.get(name);
    if (excluded() || !allowed || !opts || (allowed.length && !allowed.includes(opts.detail))) return;
    const target = opts.track ?? track;
    const event = { event_name: name, path: safePath(path), lang, page_type: page,
      track: tracks.includes(target) ? target : "", detail: allowed.length ? opts.detail : "" };
    const id = ["card_click", "deep_open"].includes(name) ? opts.slug : slug;
    if (safeSlug(id)) event.slug = id;
    // Every allowed field is ASCII, so string length equals UTF-8 bytes.
    if (encode([...queue, event]).length > 2048) flush();
    queue.push(event);
    if (queue.length >= 8) flush();
    else if (queue.length === 1) timer = setTimeout(flush, 2000);
  }
  window.pdTrack = trackEvent;

  function paperSlug(link) {
    if (link?.origin === location.origin)
      return link.pathname.match(/^\/(?:en\/)?papers\/([^/]+)(?:\/(?:index\.html)?)?$/)?.[1];
  }

  function navigate(ev) {
    if (path === location.pathname) return;
    path = location.pathname;
    lang = path.startsWith("/en/") || document.documentElement.lang.startsWith("en") ? "en" : "zh";
    const parts = path.replace(/^\/(?:en\/)?/, "").replace(/index\.html$/, "").split("/").filter(Boolean);
    const root = parts[0];
    slug = paperSlug(location);
    if (slug) page = "deep_article";
    else if (root === "deep-readings") page = "deep_index";
    else if (!root || root === "archive" || /^\d{4}-\d\d-\d\d$/.test(root)) page = "daily";
    else page = ["weekly", "timemachine", "search", "library"].includes(root) ? root : "other";
    track = ev?.detail?.track ?? (slug ? document.querySelector("[data-deep-paper]")?.dataset.paperTrack :
      parts.find(part => tracks.includes(part)) || document.querySelector(".daily-tabs .active")?.dataset.track);
    if (!track && (page === "daily" || page === "weekly"))
      track = tracks.find(key => document.body.classList.contains("t-" + key));
    if (page === "deep_index" && !track) track = "all";
    reached.clear();
    clearTimeout(dwellTimer);
    elapsed = 0;
    visibleSince = null;
    trackEvent("page_view");
    resume();
  }

  document.addEventListener("click", ev => {
    if (ev.defaultPrevented) return;
    const action = ev.target.closest("[data-ss]")?.dataset.ss;
    if (["card", "copy", "wx", "sys", "x"].includes(action)) {
      trackEvent("share_click", { detail: "quote" });
      return;
    }
    const reader = ev.target.closest(".tm-read[data-dive]");
    if (reader) {
      const article = paperSlug(new URL(reader.dataset.dive, document.baseURI));
      if (article) trackEvent("deep_open", { slug: article });
      return;
    }
    if (page.startsWith("deep_") && ev.target.closest(".date-picker-item, .date-picker-dropdown a")) {
      trackEvent("date_pick", { detail: "deep" });
      return;
    }
    if (ev.target.closest("button,input,select,textarea")) return;
    const link = ev.target.closest("a[href]");
    if (link?.closest(".date-picker-dropdown")) {
      trackEvent("date_pick", { detail: page });
      return;
    }
    const card = ev.target.closest("[data-paper-id],.rel-card,#pk-l .pr");
    const article = link && !link.getAttribute("href").startsWith("#") && paperSlug(link);
    if (!card && !article) return;
    const target = card?.dataset.paperTrack ?? Array.from(card?.classList || [])
      .find(c => c.startsWith("t-"))?.slice(2);
    if (card) trackEvent("card_click", { track: target,
      slug: article || paperSlug(card.querySelector('a[href*="papers/"]')) || card.dataset.paperId?.replace(/^arxiv:/i, "") });
    if (article) trackEvent("deep_open", { slug: article, track: target });
  }, true);

  document.addEventListener("change", ev => {
    if (page.startsWith("deep_") && ev.target.matches('input[type="date"],.date-picker select'))
      trackEvent("date_pick", { detail: "deep" });
  });

  let elapsed, visibleSince, dwellTimer;
  function pause() {
    clearTimeout(dwellTimer);
    if (visibleSince !== null) elapsed += performance.now() - visibleSince;
    visibleSince = null;
    flush();
  }
  function resume() {
    if (page !== "deep_article" || document.visibilityState !== "visible" || visibleSince !== null) return;
    visibleSince = performance.now();
    depth();
  }
  function depth() {
    if (visibleSince === null || document.visibilityState !== "visible" || reached.has("complete")) return;
    const article = document.querySelector("#article, article.deep-read-article") || document.querySelector("article");
    const rect = article?.getBoundingClientRect();
    const progress = rect?.height ? (innerHeight - rect.top) / rect.height :
      (scrollY + innerHeight) / document.documentElement.scrollHeight;
    for (const threshold of [50, 90]) {
      if (progress * 100 >= threshold && !reached.has(threshold)) {
        reached.add(threshold);
        trackEvent("deep_scroll", { detail: String(threshold), slug });
      }
    }
    const remaining = 30000 - elapsed - (performance.now() - visibleSince);
    if (remaining <= 0 && reached.has(90) && article?.id === "article") {
      reached.add("complete");
      trackEvent("deep_complete");
    } else if (remaining > 0 && reached.has(90)) {
      clearTimeout(dwellTimer);
      dwellTimer = setTimeout(depth, Math.ceil(remaining));
    }
  }
  navigate();
  window.addEventListener("pd:navigate", navigate);
  window.addEventListener("scroll", depth, { passive: true });
  window.addEventListener("pagehide", pause);
  window.addEventListener("pageshow", resume);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" ? resume() : pause());
})();
