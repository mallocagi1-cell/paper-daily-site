(() => {
  "use strict";
  const $ = selector => document.querySelector(selector);
  const dialog = $("#pd-login");
  if (!dialog) return;
  const api = "https://api.paper-daily.com/v1";
  const en = document.documentElement.lang.startsWith("en") || location.pathname.startsWith("/en/");
  const labels = dialog.dataset;
  const attrKey = "pd_attribution_v1";
  function firstVisit() {
    let saved;
    try { saved = JSON.parse(sessionStorage.getItem(attrKey)); } catch {}
    const attr = {};
    const sensitive = /(?:\d{1,3}\.){3}\d{1,3}|\b\d{6}\b|[a-f0-9]{32,}/i;
    const path = saved ? saved.landing_path : location.pathname;
    if (typeof path === "string" && !sensitive.test(path) && /^\/(?!\/)[\w./-]{0,255}$/.test(path))
      attr.landing_path = path;
    let host = saved?.referrer_host;
    if (!saved && document.referrer) {
      try {
        const ref = new URL(document.referrer);
        if (/^https?:$/.test(ref.protocol)) host = ref.hostname;
      } catch {}
    }
    if (typeof host === "string" && host.length <= 253 && !sensitive.test(host) && host !== location.hostname &&
        !/(^|\.)paper-daily\.com$/i.test(host) && /^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/i.test(host))
      attr.referrer_host = host;
    const query = new URLSearchParams(location.search);
    for (const key of ["utm_source", "utm_medium", "utm_campaign"]) {
      const value = saved ? saved[key] : query.get(key);
      if (typeof value === "string" && !sensitive.test(value) && /^[\p{L}\p{N}_. -]{1,80}$/u.test(value))
        attr[key] = value.trim();
    }
    try { sessionStorage.setItem(attrKey, JSON.stringify(attr)); } catch {}
    return attr;
  }
  const attribution = $(".pd-admin-nav") ? {} : firstVisit();
  const routes = { bookmarks: "/bookmarks", read_history: "/read", reactions: "/reactions" };
  const stamps = { bookmarks: "saved_at", read_history: "read_at", reactions: "created_at", comments: "created_at" };
  const storageKey = lane => "pd_" + lane + "_v1";
  const template = $("#pd-controls");
  const library = $("#pd-library");
  const trackNames = new Map(Object.entries(library ? JSON.parse(library.dataset.tracks || "{}") : {}));
  const importLabels = library && JSON.parse(library.dataset.importLabels);
  if (library) trackNames.set("external", importLabels.personal);
  const trackLabel = key => trackNames.get(key) || visible(key);
  const profile = $("#pd-profile");
  const menu = $("#pd-menu");
  const form = $("#pd-auth");
  const code = form.elements.code;
  const deep = $("[data-deep-paper]");
  const rx = $("#pd-rx");
  const byPage = new Map();
  const reactionLabels = library ? JSON.parse($(".pd-tabs").dataset.labels) : {};
  let user = null, lane = "all", signingOut = false;
  window.PDAccounts = { api, get userId() { return user?.id; } };
  let index = new Map();
  let loadingLibrary = !!library;
  let requestedLane = false;
  const indexReady = library && loadIndex();
  let state = anonymous();
  let pending = [];
  let flushing = false;
  let importing = false, syncFailed = false;
  let accountReady;

  function load(key) {
    try {
      const rows = JSON.parse(localStorage.getItem(key));
      if (Array.isArray(rows)) return rows.filter(row => row && typeof row === "object");
    } catch {}
    return [];
  }

  function store(key, value) {
    try {
      if (value.length) localStorage.setItem(key, JSON.stringify(value));
      else localStorage.removeItem(key);
    } catch { notice(labels.offline); }
  }

  function anonymous() {
    return { comments: [], bookmarks: [], reactions: [], read_history: load(storageKey("read_history")) };
  }

  function notice(text) {
    $("#pd-status").textContent = text;
    $("#pd-status").hidden = !text;
  }

  let feedbackTimer;
  function feedback(remove) {
    const toast = $("#pd-feedback");
    clearTimeout(feedbackTimer);
    toast.textContent = remove ? labels.removed : labels.added + " · ";
    if (!remove) link(toast, labels.view, $("#pd-home").href);
    toast.hidden = false;
    feedbackTimer = setTimeout(() => { toast.hidden = true; }, 2200);
  }

  async function request(path, body, method = body ? "POST" : "GET") {
    const account = user;
    const response = await fetch(api + path, {
      method, credentials: "include", signal: AbortSignal.timeout(12000),
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined
    });
    if (response.status === 403 && user === account && account?.is_admin &&
        (path.startsWith("/admin/") || path === "/me")) {
      showAccount({ ...account, is_admin: false });
    }
    if (response.status === 401 && user === account) {
      if (user) showAccount(null);
      if (path !== "/me" && !path.startsWith("/auth/")) openLogin();
    }
    if (!response.ok) throw Object.assign(new Error(response.status === 429 ? labels.limit :
      response.status === 400 ? labels.invalid : labels.offline), { status: response.status });
    return response.json();
  }

  function paper(node) {
    const d = node.dataset;
    return { paper_id: d.paperId, title: d.paperTitle, url: d.paperUrl, track: d.paperTrack };
  }

  function apply({ key, item, remove }) {
    state[key] = state[key].filter(row => key === "reactions"
      ? row.page_key !== item.page_key || row.reaction !== item.reaction
      : row.paper_id !== item.paper_id);
    if (!remove) state[key].unshift(item);
  }

  // Keep failed writes (including removals) private to the account that made them.
  const queueKey = () => "pd_pending_v1_" + user.id;
  async function flush() {
    if (!user || flushing || importing) return;
    flushing = true;
    try {
      while (pending.length) {
        const { key, item, remove } = pending[0];
        if (remove && key === "reactions") await request(routes[key], item, "DELETE");
        else if (remove) await request(routes[key] + "/" + encodeURIComponent(item.paper_id), null, "DELETE");
        else await request(routes[key], item);
        pending.shift();
        store(queueKey(), pending);
      }
      notice("");
    } catch { notice(labels.pending); }
    finally { flushing = false; }
  }

  function record(node, key) {
    if (key === "bookmarks" && !user) return openLogin();
    if (key === "bookmarks" && importing) return notice(labels.offline);
    const item = paper(node);
    if (!item.paper_id) return;
    const remove = key === "bookmarks" && state.bookmarks.some(row => row.paper_id === item.paper_id);
    commit(key, item, remove);
  }

  function commit(key, item, remove) {
    item[stamps[key]] = Math.floor(Date.now() / 1000);
    const change = { key, item, remove };
    apply(change);
    if (key === "bookmarks") {
      window.pdTrack?.("bookmark_toggle", { detail: remove ? "remove" : "add", track: item.track });
      feedback(remove);
    }
    if (user) {
      pending.push(change);
      store(queueKey(), pending);
      flush();
    } else if (key === "read_history") store(storageKey(key), state[key]);
    // Keep an activated library link attached until the browser follows it.
    if (library && key === "read_history") setTimeout(render, 0);
    else render();
  }

  function paintReactions(counts) {
    if (!rx) return;
    const picks = state.reactions.filter(row => row.page_key === rx.dataset.s).map(row => row.reaction);
    rx.dispatchEvent(new CustomEvent("pd-reactions", { detail: { picks, counts } }));
  }

  if (rx && deep) {
    let changes = Promise.resolve();
    rx.addEventListener("pd-rx-ready", () => paintReactions());
    rx.addEventListener("pd-react", ({ detail: reaction }) => {
      // Serialize toggles so each decision uses the last confirmed library state.
      changes = changes.then(() => toggle(reaction));
    });
    async function toggle(reaction) {
      await accountReady;
      if (!user) return openLogin();
      if (importing) return notice(labels.offline);
      const item = { page_key: rx.dataset.s, reaction, title: deep.dataset.paperTitle, url: location.pathname };
      const remove = state.reactions.some(row => row.page_key === item.page_key && row.reaction === reaction);
      try {
        const result = await request("/reactions", item, remove ? "DELETE" : "POST");
        apply({ key: "reactions", item, remove });
        paintReactions(result.counts);
      } catch { notice(labels.offline); }
    }
  }

  const bell = $("#pd-bell"), panel = $("#pd-notices"), messages = $("#pd-messages");
  const authKey = "pd_auth_ui_v1";
  let unreadTimer, refreshing = false, lastRefresh = 0, unreadVersion = 0;
  function setUnread(n) {
    unreadVersion++;
    const badge = bell.querySelector("small");
    badge.hidden = !n;
    badge.textContent = n > 99 ? "99+" : String(n);
  }

  async function refreshUnread() {
    if (!user || document.visibilityState !== "visible" || refreshing || Date.now() - lastRefresh < 2500) return;
    const account = user, version = unreadVersion;
    refreshing = true;
    lastRefresh = Date.now();
    try {
      const data = await request("/me");
      if (user === account && (data.user?.id !== account.id || data.user?.is_admin !== account.is_admin)) {
        showAccount(null);
        location.reload();
        return;
      }
      if (user === account && version === unreadVersion && data.unread_notifications != null) {
        setUnread(data.unread_notifications);
      }
    } catch {} // Keep the current badge until the next successful refresh.
    finally { refreshing = false; }
  }

  function scheduleUnread() {
    clearInterval(unreadTimer);
    if (user && document.visibilityState === "visible") unreadTimer = setInterval(refreshUnread, 30000);
  }
  document.addEventListener("visibilitychange", () => {
    scheduleUnread();
    refreshUnread();
  });
  window.addEventListener("focus", refreshUnread);
  window.addEventListener("pageshow", event => {
    if (event.persisted && user) {
      lastRefresh = 0;
      refreshUnread();
    }
  });

  const translations = JSON.parse($("#pd-moderation, #pd-settings, #pd-monitor")?.dataset.translation || "{}");
  const tr = english => translations[english] || english;
  const kinds = {
    organic: tr("Organic"), admin: tr("Admin"), bot: tr("Bot")
  };

  function showLoading(container, variant, label = labels.loading) {
    const skeleton = document.createElement("div");
    skeleton.className = "pd-loading pd-loading--" + variant;
    skeleton.setAttribute("role", "status");
    skeleton.setAttribute("aria-busy", "true");
    skeleton.setAttribute("aria-label", label);
    skeleton.innerHTML = "<div></div>".repeat(variant === "compact" ? 1 : 3);
    container.replaceChildren(skeleton);
  }

  function block(parent, className, tag = "div") {
    const node = element(tag, "", parent);
    node.className = className;
    return node;
  }

  function segments(parent, options, initial, change, label) {
    const group = block(parent, "pd-segments");
    // Keep native selection semantics for keyboard and assistive technology.
    const select = label ? element("select", "", group) : null;
    if (select) select.setAttribute("aria-label", tr(label));
    const buttons = {};
    function sync(value) {
      for (const [id, button] of Object.entries(buttons))
        button.setAttribute("aria-pressed", String(id === value));
    }
    for (const [id, name] of Object.entries(options)) {
      const button = buttons[id] = element("button", tr(name), group);
      button.type = "button";
      if (select) {
        element("option", tr(name), select).value = id;
        button.tabIndex = -1;
        button.setAttribute("aria-hidden", "true");
      }
      button.onclick = () => {
        if (select) select.value = id;
        sync(id);
        change(id);
      };
    }
    if (select) {
      select.value = initial;
      select.onchange = () => { sync(select.value); change(select.value); };
    }
    sync(initial);
    return select;
  }

  const shanghaiDay = (ts = Math.floor(Date.now() / 1000)) =>
    new Date((ts + 28800) * 1000).toISOString().slice(0, 10);
  const shiftShanghaiDay = (dayStr, delta) => {
    const ms = Date.parse(dayStr + "T00:00:00+08:00");
    return Number.isFinite(ms) ? shanghaiDay(Math.floor(ms / 1000) + delta * 86400) : shanghaiDay();
  };
  const shanghaiTime = ts => ts
    ? new Date(ts * 1000).toLocaleTimeString(en ? "en-GB" : "zh-CN", {
        hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false, timeZone: "Asia/Shanghai"
      })
    : "—";

  function monitorPanel() {
    const root = $("#pd-monitor-body");
    if (!root) return;
    root.replaceChildren();
    const headingRow = $(".pd-monitor-heading");
    headingRow?.querySelector(".pd-refresh")?.remove();
    function prompt(restricted = false) {
      root.replaceChildren();
      const notice = block(root, "pd-notice");
      element("p", tr(restricted ? "Administrators only" : "Sign in with an administrator account."), notice);
      if (restricted) return;
      const button = element("button", tr("Sign in"), notice);
      button.type = "button";
      button.dataset.login = "";
      button.setAttribute("aria-haspopup", "dialog");
    }
    if (user?.is_admin !== true) return prompt(Boolean(user));

    const todayStr = shanghaiDay();
    const minDayStr = shiftShanghaiDay(todayStr, -89);
    const validRanges = ["24h", "7d", "30d", "90d"];
    const validTraffic = ["engaged", "organic", "all", "admin", "bot"];
    const validViews = ["overview", "visitors", "health"];
    const validMetrics = ["dau", "pv"];
    const validEntries = ["landing_pages", "utm"];
    const validLogins = ["all", "signed_in", "anonymous"];
    const validEngages = ["all", "deep", "interactive"];
    const validSubs = ["api", "accounts"];

    const params = new URLSearchParams(location.search);
    const pick = (key, allowed, fallback) => allowed.includes(params.get(key)) ? params.get(key) : fallback;
    const rawDay = params.get("day");
    const initDay = rawDay && /^\d{4}-\d{2}-\d{2}$/.test(rawDay) ? rawDay : todayStr;

    const mState = {
      view: pick("view", validViews, "overview"),
      range: pick("range", validRanges, "30d"),
      traffic: pick("traffic", validTraffic, "organic"),
      day: initDay,
      metric: pick("metric", validMetrics, "dau"),
      entry: pick("entry", validEntries, "landing_pages"),
      login: pick("login", validLogins, "all"),
      engage: pick("engage", validEngages, "all"),
      sub: pick("sub", validSubs, "api")
    };

    function syncUrl() {
      try {
        const next = new URL(location.href);
        next.searchParams.set("view", mState.view);
        next.searchParams.set("range", mState.range);
        next.searchParams.set("traffic", mState.traffic);
        next.searchParams.set("day", mState.day);
        next.searchParams.set("metric", mState.metric);
        next.searchParams.set("entry", mState.entry);
        if (mState.login !== "all") next.searchParams.set("login", mState.login);
        else next.searchParams.delete("login");
        if (mState.engage !== "all") next.searchParams.set("engage", mState.engage);
        else next.searchParams.delete("engage");
        if (mState.view === "health") next.searchParams.set("sub", mState.sub);
        else next.searchParams.delete("sub");
        history.replaceState(null, "", next.pathname + next.search + next.hash);
      } catch {}
    }

    const options = { engaged: "Engaged", organic: "Organic", all: "All", admin: "Admin", bot: "Bot" };
    const rangeOptions = { "24h": "Today", "7d": "7d", "30d": "30d", "90d": "90d" };
    const viewTitles = { overview: "Overview", visitors: "Visitors", health: "Health & accounts" };

    // Put compact refresh button in the page heading row
    const refresh = element("button", "↻", headingRow || root);
    refresh.type = "button";
    refresh.className = "pd-refresh";
    refresh.title = tr("Refresh");
    refresh.setAttribute("aria-label", refresh.title);
    refresh.onclick = () => {
      timelineCache.clear();
      visitorsDayLoaded = null;
      reloadAll();
    };

    // 1. Segmented pill view switcher FIRST (visually distinct from admin-nav underline tabs)
    const switcherBar = block(root, "pd-view-bar");
    const viewGroup = block(switcherBar, "pd-segments pd-view-switcher");
    for (const [id, title] of Object.entries(viewTitles)) {
      const btn = element("button", tr(title), viewGroup);
      btn.type = "button";
      btn.dataset.view = id;
      btn.onclick = () => activateView(id);
    }

    // 2. Context-aware filter strip BELOW the view switcher (hidden on Visitors!)
    const filterStrip = block(root, "pd-row pd-filter-strip");
    const rangeWrap = block(filterStrip, "pd-control-wrap");
    const rangeSelect = segments(rangeWrap, rangeOptions, mState.range, val => {
      mState.range = val;
      syncUrl();
      reloadGlobal();
    }, "Time window");
    const trafficWrap = block(filterStrip, "pd-control-wrap");
    const trafficSelect = segments(trafficWrap, options, mState.traffic, val => {
      mState.traffic = val;
      syncUrl();
      reloadGlobal();
    }, "Traffic");
    const healthScopeBadge = element("span", tr("Site-wide"), filterStrip);
    healthScopeBadge.className = "pd-scope-badge";
    healthScopeBadge.dataset.sitewide = "true";

    const viewContainer = block(root, "pd-view-host");
    const overviewView = block(viewContainer, "pd-view pd-view-overview", "section");
    const visitorsView = block(viewContainer, "pd-view pd-view-visitors", "section");
    const healthView = block(viewContainer, "pd-view pd-view-health", "section");
    const viewNodes = { overview: overviewView, visitors: visitorsView, health: healthView };

    function updateFilterStrip() {
      const v = mState.view;
      filterStrip.hidden = v === "visitors";
      rangeWrap.hidden = v === "visitors";
      trafficWrap.hidden = v !== "overview";
      healthScopeBadge.hidden = v !== "health";
    }

    let globalVersion = 0;
    let visitorsVersion = 0;
    let visitorsDayLoaded = null;
    const timelineCache = new Map();
    let lastHealthData = null;

    function activateView(view, shouldLoadVisitors = true) {
      mState.view = view;
      viewContainer.dataset.view = view;
      for (const [id, node] of Object.entries(viewNodes)) node.hidden = id !== view;
      for (const btn of viewGroup.children)
        btn.setAttribute("aria-pressed", String(btn.dataset.view === view));
      updateFilterStrip();
      syncUrl();
      if (view === "visitors" && shouldLoadVisitors && visitorsDayLoaded !== mState.day) {
        reloadVisitors();
      }
    }

    function openVisitorsForDay(dayStr) {
      if (!dayStr || !/^\d{4}-\d{2}-\d{2}$/.test(dayStr)) return;
      mState.day = dayStr;
      activateView("visitors", false);
      reloadVisitors();
    }

    async function reloadGlobal() {
      const current = ++globalVersion;
      const traffic = mState.traffic;
      const windowVal = mState.range;
      showLoading(overviewView, "metrics");
      showLoading(healthView, "metrics");
      try {
        const ovUrl = "/admin/monitor/overview?window=" + windowVal + "&traffic=";
        const [audData, ovData, siteData] = await Promise.all([
          request("/admin/monitor/audience?window=" + windowVal + "&traffic=" + traffic),
          request(ovUrl + traffic),
          traffic === "engaged" ? request(ovUrl + "all") : null
        ]);
        if (current !== globalVersion || !root.isConnected) return;
        const mergedOverview = siteData ? { ...siteData, behavior: ovData.behavior } : ovData;
        lastHealthData = mergedOverview;
        renderOverviewView(overviewView, audData, mergedOverview, mState, {
          onMetricChange: key => { mState.metric = key; syncUrl(); },
          onEntryChange: key => { mState.entry = key; syncUrl(); },
          onSelectDay: openVisitorsForDay
        });
        renderHealthView(healthView, mergedOverview, mState, sub => {
          mState.sub = sub;
          syncUrl();
          if (lastHealthData) renderHealthView(healthView, lastHealthData, mState, () => {});
        });
      } catch (error) {
        if (current !== globalVersion || !root.isConnected) return;
        if (error.status === 401 || error.status === 403) return prompt(error.status === 403);
        for (const target of [overviewView, healthView]) {
          target.replaceChildren();
          block(target, "pd-notice").textContent = labels.offline;
        }
      }
    }

    async function reloadVisitors() {
      const current = ++visitorsVersion;
      const dayStr = mState.day;
      visitorsDayLoaded = dayStr;
      showLoading(visitorsView, "metrics");
      try {
        const data = await request("/admin/monitor/engaged-visitors?day=" + encodeURIComponent(dayStr));
        if (current !== visitorsVersion || !root.isConnected) return;
        renderVisitorsView(visitorsView, data, mState, {
          todayStr,
          minDayStr,
          timelineCache,
          onChangeDay: nextDay => {
            mState.day = nextDay;
            syncUrl();
            reloadVisitors();
          },
          onFilterChange: (key, val) => {
            mState[key] = val;
            syncUrl();
          },
          fetchTimeline: async vid => {
            const cacheKey = dayStr + ":" + vid;
            if (timelineCache.has(cacheKey)) return timelineCache.get(cacheKey);
            const res = await request("/admin/monitor/engaged-visitors?day=" + encodeURIComponent(dayStr) + "&vid=" + encodeURIComponent(vid));
            timelineCache.set(cacheKey, res);
            return res;
          }
        });
      } catch (error) {
        if (current !== visitorsVersion || !root.isConnected) return;
        if (error.status === 401 || error.status === 403) return prompt(error.status === 403);
        visitorsView.replaceChildren();
        block(visitorsView, "pd-notice").textContent = labels.offline;
      }
    }

    function reloadAll() {
      reloadGlobal();
      if (mState.view === "visitors") reloadVisitors();
    }

    activateView(mState.view, false);
    reloadAll();
    void rangeSelect;
    void trafficSelect;
  }

  const date = (ts, options = { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) =>
    ts ? new Date(ts * 1000).toLocaleString(en ? "en-GB" : "zh-CN", { ...options, timeZone: "Asia/Shanghai" }) : "—";
  function badge(parent, key) {
    const tag = element("span", key === "engaged" ? tr("Engaged") : kinds[key], parent);
    tag.className = "pd-kind " + key;
  }

  function trend(root, series, keys, hourly, title, onSelect) {
    root.replaceChildren();
    if (!series.length) return element("small", tr("No records"), root);
    const audience = keys[0] === "dau" || keys[0] === "pv";
    const peak = Math.max(1, ...series.flatMap(point => keys.map(key => point[key])));
    const sparse = audience && series.filter(p => p[keys[0]]).length <= 1;
    const compact = matchMedia("(max-width: 760px)").matches;
    const height = !audience ? 106 : sparse ? 70 : compact ? 118 : 176;
    const baseline = sparse ? height - 6 : height;
    const last = series.length - 1;
    const ticks = audience && !sparse ? 4 : 2;
    const max = audience ? Math.ceil(peak / ticks) * ticks : peak;
    const x = i => last ? 100 * i / last : 50;
    const y = n => baseline - (baseline - 10) * n / max;
    function svgNode(tag, attrs, parent) {
      const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
      for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
      parent.append(node);
      return node;
    }
    const plot = block(root, "pd-plot" + (onSelect ? " pd-plot--interactive" : ""));
    const chart = svgNode("svg", { width: "100%", height: height + 30, role: "img",
      tabindex: 0, "aria-label": title }, plot);
    const levels = Array.from({ length: ticks + 1 }, (_, i) => Math.round(i * max / ticks));
    for (const n of new Set(levels)) {
      svgNode("line", { x1: 0, x2: "100%", y1: y(n), y2: y(n) }, chart);
      svgNode("text", { x: -10, y: y(n) + 4, "text-anchor": "end" }, chart).textContent = n;
    }
    const tickCount = Math.min(6, last);
    for (let i = 0; i <= tickCount; i++) {
      const index = Math.round(i * last / (tickCount || 1));
      const text = svgNode("text", { x: x(index) + "%", y: height + 23, "text-anchor": "middle" }, chart);
      if (i % 2 && i !== tickCount) text.classList.add("pd-minor");
      text.textContent = date(series[index].ts, hourly ? { hour: "2-digit", minute: "2-digit" } : { month: "numeric", day: "numeric" });
    }
    const curves = svgNode("g", {}, chart);
    const observer = new ResizeObserver(([entry]) => {
      if (!chart.isConnected) return observer.disconnect();
      if (audience && !sparse && compact !== matchMedia("(max-width: 760px)").matches) {
        observer.disconnect();
        return trend(root, series, keys, hourly, title, onSelect);
      }
      curves.setAttribute("transform", "scale(" + entry.contentRect.width / 100 + " 1)");
    });
    observer.observe(chart);
    for (const key of keys.slice().reverse()) {
      const points = series.map((p, i) => x(i) + "," + y(p[key])).join(" ");
      const gradient = svgNode("linearGradient", { id: "fill-" + key, x2: 0, y2: 1, class: key }, curves);
      for (const [offset, opacity] of [[0, .18], [1, .015]])
        svgNode("stop", { offset, "stop-color": "currentColor", "stop-opacity": opacity }, gradient);
      svgNode("polygon", { points: "0," + baseline + " " + points + " 100," + baseline, fill: "url(#fill-" + key + ")" }, curves);
      svgNode("polyline", { class: key, points }, curves);
      svgNode("circle", { cx: x(last) + "%", cy: y(series[last][key]), r: 4, class: key }, chart);
    }
    const guide = svgNode("line", { y1: 0, y2: height, visibility: "hidden", class: "pd-guide" }, chart);
    const tip = block(plot, "pd-tooltip", "output");
    tip.hidden = true;
    let index = last;
    function show(i) {
      index = Math.max(0, Math.min(i, last));
      const point = series[index];
      const pos = x(index) + "%";
      guide.setAttribute("visibility", "visible");
      guide.setAttribute("x1", pos);
      guide.setAttribute("x2", pos);
      tip.hidden = false;
      tip.style.left = pos;
      tip.style.transform = index > last / 2 ? "translateX(-100%)" : "";
      tip.textContent = date(point.ts, hourly ? undefined : { month: "short", day: "numeric" });
      for (const key of keys) element("span", (kinds[key] || key.toUpperCase()) + "  " + point[key], tip);
      if (onSelect) element("small", tr("Click to inspect effective visitors"), tip);
    }
    const pickIndex = e => {
      const rect = chart.getBoundingClientRect();
      return rect.width ? Math.round((e.clientX - rect.left) * last / rect.width) : last;
    };
    chart.onpointermove = e => show(pickIndex(e));
    chart.onclick = e => {
      const idx = Math.max(0, Math.min(pickIndex(e), last));
      show(idx);
      if (onSelect && series[idx]) onSelect(series[idx]);
    };
    chart.onfocus = () => show(index);
    chart.onblur = chart.onpointerleave = () => {
      tip.hidden = true;
      guide.setAttribute("visibility", "hidden");
    };
    chart.onkeydown = e => {
      if (e.key === "Escape") chart.onblur();
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") show(index + (e.key === "ArrowLeft" ? -1 : 1));
      if ((e.key === "Enter" || e.key === " ") && onSelect && series[index]) {
        e.preventDefault();
        onSelect(series[index]);
      }
    };
  }

  function monitorTable(parent, title, headers, records, routes = false, weights = []) {
    parent = block(parent, "pd-box pd-list");
    const heading = block(parent, "pd-row");
    element("h3", title, heading);
    if (!records.length) return element("small", tr("No records"), parent);
    const wrap = element("div", "", parent);
    wrap.className = "pd-table";
    const grid = element("table", "", wrap);
    const hint = element("button", "", heading);
    hint.type = "button";
    hint.className = "pd-scroll-hint";
    hint.hidden = true;
    const atEnd = () => wrap.scrollLeft + wrap.clientWidth >= wrap.scrollWidth - 1;
    function updateHint() {
      hint.hidden = wrap.clientWidth === 0 || wrap.scrollWidth <= wrap.clientWidth + 1;
      if (!hint.hidden) hint.textContent = atEnd() ? "← " + tr("Scroll left") : tr("Scroll right") + " →";
    }
    hint.onclick = () => wrap.scrollTo({ left: atEnd() ? 0 : wrap.scrollLeft + wrap.clientWidth * 0.8 });
    wrap.onscroll = updateHint;
    const observer = new ResizeObserver(() => {
      if (wrap.isConnected) updateHint();
      else observer.disconnect();
    });
    observer.observe(wrap);
    observer.observe(grid);
    const head = grid.createTHead().insertRow();
    for (const label of headers) element("th", label, head);
    const body = grid.createTBody();
    const max = Math.max(1, ...weights);
    for (const [index, record] of records.entries()) {
      const row = body.insertRow();
      if (routes) row.className = record[4] ? "pd-failing" : "pd-healthy";
      record.forEach((value, i) => {
        const cell = row.insertCell();
        if (headers[i] === tr("Traffic")) badge(cell, value);
        else cell.textContent = typeof value === "string" ? publicText(value) : value ?? "—";
        if (!i && weights.length) meter(cell, weights[index] / max);
      });
    }
  }

  function meter(parent, fraction) {
    const track = block(parent, "pd-meter");
    element("span", "", track).style.width = 100 * fraction + "%";
  }

  function publicText(value) {
    if (!value || /@|(?:\d{1,3}\.){3}\d{1,3}|[a-f0-9]{32,}|[?&]token=|bearer /i.test(value)) return "—";
    return en && /[\u3400-\u9fff]/.test(value) ? "—" : value;
  }

  function renderOverviewView(root, audData, ovData, mState, callbacks) {
    root.replaceChildren();
    const filter = mState.traffic;
    const percent = rate => rate == null ? "—" : (rate * 100).toFixed(1) + "%";
    const y = audData.yesterday;
    const latest = audData.today ?? audData.series[audData.series.length - 1];
    const isTodayWindow = mState.range === "24h";
    const rangeLabel = tr(mState.range === "24h" ? "Today" : mState.range);

    const behavior = ovData?.behavior;
    const engaged = filter === "engaged";
    const all = filter === "all";
    const keys = Object.keys(kinds).filter(k => all || filter === k);
    const behaviorKeys = engaged ? ["engaged"] : keys;
    const behaviorRows = items => items.filter(row => behaviorKeys.includes(row.traffic_class));
    const sum = field => behavior ? behaviorKeys.reduce((n, key) => n + (behavior.totals[key]?.[field] ?? 0), 0) : 0;

    // 1. Unified 6-card KPI grid (consistent white cards, explicit time scope on each)
    const kpiGrid = block(root, "pd-kpi-grid");
    const tDay = latest?.ts ? shanghaiDay(latest.ts) : shanghaiDay();
    const yDay = y?.ts ? shanghaiDay(y.ts) : shiftShanghaiDay(shanghaiDay(), -1);

    function addKpiCard(title, value, sub, clickDay) {
      const card = clickDay
        ? element("button", "", kpiGrid)
        : element("div", "", kpiGrid);
      card.className = "pd-box pd-kpi-card" + (clickDay ? " pd-kpi-link" : "");
      if (clickDay) {
        card.type = "button";
        card.dataset.day = clickDay;
        card.onclick = () => callbacks.onSelectDay(clickDay);
      }
      element("span", title, card).className = "pd-kpi-label";
      element("strong", value ?? "—", card);
      if (sub) {
        const note = element("small", sub, card);
        if (clickDay) note.className = "pd-kpi-hint";
      }
    }

    addKpiCard(
      tr("Today's engaged DAU (partial)"),
      engaged ? latest?.dau : latest?.engaged_dau,
      tr("Inspect →"),
      tDay
    );
    addKpiCard(
      tr("Yesterday's engaged DAU"),
      engaged ? y.dau : y.engaged_dau,
      tr("Inspect →"),
      yDay
    );
    addKpiCard(
      tr(isTodayWindow ? "Today's DAU / PV" : "Yesterday's DAU / PV"),
      isTodayWindow
        ? (latest?.dau ?? 0) + " / " + (latest?.pv ?? 0)
        : y.dau + " / " + y.pv,
      tr("New / returning") + " " + y.new_visitors + " / " + y.returning_visitors
    );
    addKpiCard(
      tr("Deep completion rate"),
      percent(audData.deep_completion_rate),
      rangeLabel + " · ≥30% & ≥30s"
    );
    addKpiCard(
      tr("7-day return rate"),
      percent(audData.return_rate_7d),
      tr("7-day cohort")
    );
    addKpiCard(
      tr("Interactions"),
      sum("interactions"),
      rangeLabel + " · " + tr("Excludes page views")
    );

    // 2. DAU / PV Trend Chart (clicking any day jumps to Effective visitors)
    const chart = block(root, "pd-box pd-chart");
    const head = block(chart, "pd-row");
    element("h3", tr("Audience trend"), head);
    const todaySpan = element("span", "", head);
    const plot = block(chart, "pd-chart-body");
    function draw(key) {
      todaySpan.textContent = tr("Today") + " " + key.toUpperCase() + "  " + (latest?.[key] ?? "—");
      trend(
        plot,
        audData.series,
        [key],
        false,
        tr(key === "dau" ? "Daily active visitors" : "Page views"),
        point => callbacks.onSelectDay(shanghaiDay(point.ts))
      );
    }
    segments(head, { dau: "DAU", pv: "PV" }, mState.metric, key => {
      callbacks.onMetricChange(key);
      draw(key);
    });
    draw(mState.metric);
    const note = block(chart, "pd-row pd-note");
    element("small", tr("Shanghai time · Click any day on the chart to inspect effective visitors"), note);

    // 3. Traffic sources (fixed 4-column grid!) + Landing pages / UTM
    const pair = block(root, "pd-pair");
    const sources = block(pair, "pd-box");
    const heading = block(sources, "pd-row");
    const total = audData.sources.reduce((acc, row) => acc + row.sessions, 0);
    element("h3", tr("Traffic sources"), heading);
    element("small", total + " " + tr("Sessions"), heading);
    const sourceNames = { x: "X", substack: "Substack", direct: tr("Direct"), search: tr("Search"), other: tr("Other") };
    for (const r of [...audData.sources].sort((a, b) => b.sessions - a.sessions)) {
      const row = block(sources, "pd-source pd-source--4");
      element("span", sourceNames[r.source], row);
      const share = total ? r.sessions / total : 0;
      meter(row, share);
      element("small", percent(share), row);
      element("span", r.sessions, row);
    }
    const entries = block(pair, "pd-box");
    const switcher = block(entries, "pd-row");
    const list = block(entries, "pd-entries");
    function showEntries(key) {
      list.replaceChildren();
      if (!audData[key].length) element("small", tr("No records"), list);
      for (const r of audData[key]) {
        const row = block(list, "pd-row");
        const item = element("span", publicText(r.path || r.utm_campaign), row);
        if (key === "utm") element("small", publicText(r.utm_source) + " / " + publicText(r.utm_medium), item);
        element("span", r.sessions, row);
      }
    }
    segments(switcher, { landing_pages: "Landing pages", utm: "UTM campaigns" }, mState.entry, key => {
      callbacks.onEntryChange(key);
      showEntries(key);
    });
    element("small", tr("Sessions"), switcher);
    showEntries(mState.entry);

    // 4. Compact Top engaged papers (Top 10, no redundant Traffic column) + collapsed breakdown accordion
    if (behavior) {
      const labelMap = (names, code) => Object.hasOwn(names, code) ? tr(names[code]) : code;
      const names = {
        page_view: "Page views", card_click: "Card clicks", deep_open: "Deep opens",
        deep_complete: "Deep completions", deep_scroll: "Deep read depth", track_switch: "Track switches",
        date_pick: "Date picks", search_submit: "Searches", bookmark_toggle: "Bookmarks",
        share_click: "Shares", reaction_click: "Reactions"
      };
      const pagesMap = {
        daily: "Daily report", weekly: "Weekly report", deep_index: "Deep dive index",
        deep_article: "Deep article", timemachine: "Time machine", search: "Search", library: "Library", other: "Other"
      };
      const detailsMap = {
        click: "Click", swipe: "Swipe", add: "Add", remove: "Remove", toggle: "Toggle",
        poster: "Poster", quote: "Quote", link: "Link", daily: "Daily report", deep: "Deep dive index",
        weekly: "Weekly report", other: "Other", "50": "50%", "90": "90%"
      };
      const tracksMap = {
        generative: "Generative", personalization: "Personalization", retrieval: "AI Search",
        infra: "Infrastructure", embodied: "Embodied AI", all: "All tracks"
      };
      const language = code => tr(code === "zh" ? "Chinese" : "English");

      const papers = behaviorRows(behavior.top_papers).slice(0, 10);
      monitorTable(root, tr("Top engaged papers"), [
        tr("Paper / slug"), tr("Track"), tr("Language"),
        tr("Card clicks"), tr("Deep opens"), tr("50% scroll"), tr("90% scroll")
      ], papers.map(r => [
        r.slug, labelMap(tracksMap, r.track) || "—", language(r.lang),
        r.card_clicks, r.deep_opens, r.deep_scroll_50, r.deep_scroll_90
      ]), false, papers.map(r => r.total ?? r.card_clicks + r.deep_opens + r.deep_scroll_50 + r.deep_scroll_90));

      // 5. Collapsed details accordion for funnel + page/event breakdown
      const details = block(root, "pd-box pd-details", "details");
      element("summary", tr("Page & event breakdown"), details);
      const body = block(details, "pd-details-body");

      const funnelPair = block(body, "pd-pair");
      function breakdown(title, items) {
        const panel = block(funnelPair, "pd-box");
        element("h3", tr(title), panel);
        const peak = Math.max(1, ...items.map(item => sum(item[1])));
        for (const [labelText, field] of items) {
          const row = block(panel, "pd-source");
          element("span", tr(labelText), row);
          meter(row, sum(field) / peak);
          element("span", sum(field), row);
        }
      }
      breakdown("Reading funnel", [
        ["Card clicks", "card_clicks"], ["Deep opens", "deep_opens"],
        ["50% scroll", "deep_scroll_50"], ["90% scroll", "deep_scroll_90"], ["Deep completions", "deep_completions"]
      ]);
      breakdown("Engagement", [
        ["Track switches", "track_switches"], ["Date picks", "date_picks"],
        ["Searches", "searches"], ["Bookmarks", "bookmarks"], ["Shares", "shares"], ["Reactions", "reactions"]
      ]);

      const detailsPair = block(body, "pd-pair");
      const showTrafficCol = all;
      monitorTable(
        detailsPair,
        tr("Page views by page type"),
        showTrafficCol ? [tr("Page type"), tr("Language"), tr("Traffic"), tr("Count")] : [tr("Page type"), tr("Language"), tr("Count")],
        behaviorRows(behavior.pages).map(r => showTrafficCol
          ? [labelMap(pagesMap, r.page_type), language(r.lang), r.traffic_class, r.count]
          : [labelMap(pagesMap, r.page_type), language(r.lang), r.count])
      );
      monitorTable(
        detailsPair,
        tr("Event breakdown"),
        showTrafficCol ? [tr("Event"), tr("Detail"), tr("Traffic"), tr("Count")] : [tr("Event"), tr("Detail"), tr("Count")],
        behaviorRows(behavior.events).map(r => showTrafficCol
          ? [labelMap(names, r.event_name), labelMap(detailsMap, r.detail) || "—", r.traffic_class, r.count]
          : [labelMap(names, r.event_name), labelMap(detailsMap, r.detail) || "—", r.count])
      );
    }
  }

  function renderVisitorsView(root, data, mState, opts) {
    root.replaceChildren();
    const { todayStr, minDayStr, onChangeDay, onFilterChange, fetchTimeline } = opts;

    // Compact single-row day picker (no redundant h2 or duplicate scope badges)
    const dayBar = block(root, "pd-row pd-day-bar");
    const navGroup = block(dayBar, "pd-day-nav");
    const prevBtn = element("button", "‹", navGroup);
    prevBtn.type = "button";
    prevBtn.className = "pd-btn-subtle pd-btn-icon";
    prevBtn.title = tr("Previous day");
    prevBtn.setAttribute("aria-label", tr("Previous day"));
    prevBtn.disabled = data.day <= minDayStr;
    prevBtn.onclick = () => onChangeDay(shiftShanghaiDay(data.day, -1));

    const dateInput = element("input", "", navGroup);
    dateInput.type = "date";
    dateInput.className = "pd-date-input";
    dateInput.setAttribute("aria-label", tr("Select date"));
    dateInput.min = minDayStr;
    dateInput.max = todayStr;
    dateInput.value = data.day;
    dateInput.onchange = () => {
      if (dateInput.value) onChangeDay(dateInput.value);
    };

    const nextBtn = element("button", "›", navGroup);
    nextBtn.type = "button";
    nextBtn.className = "pd-btn-subtle pd-btn-icon";
    nextBtn.title = tr("Next day");
    nextBtn.setAttribute("aria-label", tr("Next day"));
    nextBtn.disabled = data.day >= todayStr;
    nextBtn.onclick = () => onChangeDay(shiftShanghaiDay(data.day, 1));

    const quickGroup = block(dayBar, "pd-day-quick");
    const yestStr = shiftShanghaiDay(todayStr, -1);
    for (const [labelText, target] of [["Today", todayStr], ["Yesterday", yestStr]]) {
      const qBtn = element("button", tr(labelText), quickGroup);
      qBtn.type = "button";
      qBtn.className = "pd-btn-subtle";
      qBtn.setAttribute("aria-pressed", String(data.day === target));
      qBtn.onclick = () => onChangeDay(target);
    }

    // Compact filter bar with distinct login/engagement groups + inline count summary
    const filterBar = block(root, "pd-row pd-filter-bar");
    const filterControls = block(filterBar, "pd-row pd-filter-controls");
    const summaryText = element("small", "", filterBar);
    summaryText.className = "pd-visitor-summary";
    const listHost = block(root, "pd-visitor-list");

    const sourceNames = { x: "X", substack: "Substack", direct: tr("Direct"), search: tr("Search"), other: tr("Other") };
    const eventLabels = {
      page_view: "Page view", card_click: "Card click", deep_open: "Deep open",
      deep_complete: "Deep complete", track_switch: "Track switch", date_pick: "Date pick",
      search_submit: "Search", bookmark_toggle: "Bookmark", share_click: "Share", reaction_click: "Reaction"
    };
    const detailLabels = {
      click: "Click", swipe: "Swipe", add: "Add", remove: "Remove", toggle: "Toggle",
      poster: "Poster", quote: "Quote", link: "Link", daily: "Daily report", deep: "Deep dive index",
      weekly: "Weekly report", other: "Other"
    };
    const trackLabels = {
      generative: "Generative", personalization: "Personalization", retrieval: "AI Search",
      infra: "Infrastructure", embodied: "Embodied AI", all: "All tracks"
    };

    function humanEvent(ev) {
      if (ev.event === "deep_scroll") {
        return tr("Deep scroll") + " " + (ev.detail || "") + "%";
      }
      return tr(eventLabels[ev.event] || ev.event);
    }

    function formatSource(v) {
      if (v.ref_host) return (sourceNames[v.source] || v.source) + " (" + publicText(v.ref_host) + ")";
      if (v.utm_source) return (sourceNames[v.source] || v.source) + " (utm:" + publicText(v.utm_source) + ")";
      return sourceNames[v.source] || tr("Direct");
    }

    function renderList() {
      listHost.replaceChildren();
      const filtered = (data.visitors || []).filter(v => {
        if (mState.login === "signed_in" && !v.signed_in) return false;
        if (mState.login === "anonymous" && v.signed_in) return false;
        if (mState.engage === "deep" && !v.has_deep_read) return false;
        if (mState.engage === "interactive" && !v.has_interaction) return false;
        return true;
      });
      const s = data.summary || { signed_in: 0, anonymous: 0, with_deep_read: 0, with_interaction: 0 };
      summaryText.textContent = [
        tr("Showing") + " " + filtered.length + "/" + data.total + " " + tr("effective visitors"),
        tr("Logged in") + " " + s.signed_in,
        tr("Deep reads") + " " + s.with_deep_read
      ].join(" · ");

      if (!filtered.length) {
        const empty = block(listHost, "pd-box pd-empty");
        element("small", tr(data.total ? "No visitors match the current filters." : "No effective organic visitors recorded on this day."), empty);
        return;
      }

      for (const v of filtered) {
        const card = block(listHost, "pd-box pd-visitor-item");
        const rowBtn = element("button", "", card);
        rowBtn.type = "button";
        rowBtn.className = "pd-visitor-row";
        rowBtn.setAttribute("aria-expanded", "false");

        const top = block(rowBtn, "pd-visitor-top");
        const idGroup = block(top, "pd-visitor-id");
        const code = element("code", "#" + v.short_id, idGroup);
        code.className = "pd-vid";
        const loginTag = element("span", tr(v.signed_in ? "Logged in" : "Anonymous"), idGroup);
        loginTag.className = "pd-pill " + (v.signed_in ? "pd-pill--signed" : "pd-pill--anon");
        if (v.returning) {
          const retTag = element("span", tr("Returning"), idGroup);
          retTag.className = "pd-pill pd-pill--ret";
        }
        const metaGroup = block(top, "pd-visitor-meta");
        element("span", formatSource(v), metaGroup);
        const span = shanghaiTime(v.first_at) + (v.last_at !== v.first_at ? " – " + shanghaiTime(v.last_at) : "") + " UTC+8";
        element("span", span, metaGroup);
        element("span", v.event_count + " " + tr("events"), metaGroup);
        const chev = element("span", "▸", metaGroup);
        chev.className = "pd-chevron";
        chev.setAttribute("aria-hidden", "true");

        const entryLine = block(rowBtn, "pd-visitor-entry");
        element("small", tr("Entry") + ": " + publicText(v.entry_path || "/"), entryLine);

        const chips = block(rowBtn, "pd-visitor-chips");
        const c = v.counts || {};
        const chipItems = [
          ["Viewed", v.page_views, "pages"],
          ["Card clicks", c.card_click],
          ["Deep opens", c.deep_open],
          ["50% scroll", c.deep_scroll_50],
          ["90% scroll", c.deep_scroll_90],
          ["Deep completions", c.deep_complete],
          ["Searches", c.search_submit],
          ["Bookmarks", c.bookmark_toggle],
          ["Shares", c.share_click],
          ["Reactions", c.reaction_click],
          ["Track switches", c.track_switch],
          ["Date picks", c.date_pick]
        ];
        for (const [lbl, count, unit] of chipItems) {
          if (!count) continue;
          const text = unit ? (tr(lbl) + " " + count + " " + tr(unit)) : (tr(lbl) + " " + count);
          const chip = element("span", text, chips);
          chip.className = "pd-chip";
        }
        for (const slug of (v.slugs || []).slice(0, 6)) {
          const slugChip = element("span", publicText(slug), chips);
          slugChip.className = "pd-chip pd-chip--slug";
        }

        const timelineBox = block(card, "pd-timeline");
        timelineBox.hidden = true;

        rowBtn.onclick = async () => {
          const expanded = rowBtn.getAttribute("aria-expanded") === "true";
          if (expanded) {
            rowBtn.setAttribute("aria-expanded", "false");
            chev.textContent = "▸";
            timelineBox.hidden = true;
            return;
          }
          rowBtn.setAttribute("aria-expanded", "true");
          chev.textContent = "▾";
          timelineBox.hidden = false;
          if (timelineBox.dataset.loaded === "true") return;
          showLoading(timelineBox, "compact");
          try {
            const detail = await fetchTimeline(v.vid);
            timelineBox.replaceChildren();
            timelineBox.dataset.loaded = "true";
            const evs = detail.events || [];
            if (!evs.length) {
              element("small", tr("No records"), timelineBox);
              return;
            }
            const ol = element("ol", "", timelineBox);
            ol.className = "pd-timeline-list";
            for (const ev of evs) {
              const li = element("li", "", ol);
              element("time", shanghaiTime(ev.ts), li);
              const evTag = element("span", humanEvent(ev), li);
              evTag.className = "pd-timeline-event";
              const targetParts = [];
              if (ev.path) targetParts.push(publicText(ev.path));
              if (ev.slug && (!ev.path || !ev.path.includes(ev.slug))) targetParts.push(publicText(ev.slug));
              if (ev.track) targetParts.push(tr(trackLabels[ev.track] || ev.track));
              element("span", targetParts.join(" · ") || "—", li).className = "pd-timeline-target";
              if (ev.detail && ev.event !== "deep_scroll") {
                const det = element("small", tr(detailLabels[ev.detail] || ev.detail), li);
                det.className = "pd-timeline-detail";
              }
            }
          } catch {
            timelineBox.replaceChildren();
            element("small", labels.offline, timelineBox);
          }
        };
      }
    }

    segments(filterControls, { all: "All", signed_in: "Logged in", anonymous: "Anonymous" }, mState.login, val => {
      onFilterChange("login", val);
      renderList();
    }, "Login status");
    segments(filterControls, { all: "All", deep: "Deep reads", interactive: "Interactive" }, mState.engage, val => {
      onFilterChange("engage", val);
      renderList();
    }, "Engagement type");

    renderList();

    const privacy = block(root, "pd-privacy-note");
    element("small", tr("Organic engaged visitors only · Timelines use anonymous browser IDs (vid), never linked to user accounts (user_id). Raw events retained 90 days."), privacy);
  }

  function renderHealthView(root, data, mState, onSubChange) {
    root.replaceChildren();
    const totals = data.traffic.totals;
    const requests = tr("Requests"), reads = tr("Reads");
    const bookmarks = tr("Bookmarks"), comments = tr("Comments");
    const latency = tr("Avg / max"), type = tr("Traffic");
    const source = tr("Referrer"), landing = tr("Landing page");
    const name = tr("Reader"), when = tr("Time");
    const keys = Object.keys(kinds);
    const label = (names, code) => Object.hasOwn(names, code) ? tr(names[code]) : code;

    // Sub-toggle: API health | Accounts & community (eliminates the two-half split)
    const subRow = block(root, "pd-row pd-sub-bar");
    const health = block(root, "pd-health", "section");
    const accounts = block(root, "pd-accounts", "section");
    function applySub(sub) {
      mState.sub = sub;
      health.hidden = sub !== "api";
      accounts.hidden = sub !== "accounts";
    }
    segments(subRow, { api: "API health", accounts: "Accounts & community" }, mState.sub, val => {
      applySub(val);
      onSubChange(val);
    }, "Health section");

    const routeNames = {
      me: "Account status /me", reads: "Reading history", bookmarks: "Bookmarks",
      comments: "Comments", reactions: "Reactions", auth: "Sign in", profile: "Profile and account",
      events: "Behavior events", admin: "Administration", health: "Health check", other: "Other"
    };
    const eventNames = {
      otp_send: "Code sent", login_success: "Signed in", signup: "Sign-up", login_fail: "Sign-in failed",
      otp_verify_fail: "Incorrect code", rate_limited: "Rate limit reached", logout: "Signed out",
      export: "Data export", account_export: "Data export", delete: "Account deletion",
      account_delete: "Account deletion", admin_action: "Admin action"
    };

    // 1. API Health sub-view: Status + KPI strip FIRST, then API trend chart, then tables
    const errors = keys.reduce((acc, key) => acc + (data.alerts?.[key] ?? totals[key]?.["5xx"] ?? 0), 0);
    block(health, errors ? "pd-failing" : "pd-healthy").textContent =
      errors ? tr("Server errors") + " · " + errors : tr("No server errors");

    const totalReqs = keys.reduce((acc, k) => acc + (totals[k]?.requests ?? 0), 0);
    const total5xx = keys.reduce((acc, k) => acc + (totals[k]?.server_err_5xx ?? totals[k]?.["5xx"] ?? 0), 0);
    const total4xx = keys.reduce((acc, k) => acc + (totals[k]?.client_err_4xx ?? totals[k]?.["4xx"] ?? 0), 0);
    const weightedAvg = totalReqs
      ? Math.round(keys.reduce((acc, k) => acc + (totals[k]?.avg_ms ?? 0) * (totals[k]?.requests ?? 0), 0) / totalReqs)
      : 0;
    const maxLatency = Math.max(0, ...keys.map(k => totals[k]?.max_ms ?? 0));
    const rate5xx = totalReqs ? total5xx / totalReqs : null;

    const apiKpis = block(health, "pd-kpi-grid pd-kpi-grid--3");
    function addMiniCard(parent, lbl, value, detail, alert = false) {
      const box = block(parent, "pd-box pd-kpi-card" + (alert ? " pd-alert" : ""));
      element("span", lbl, box).className = "pd-kpi-label";
      element("strong", value, box);
      if (detail) element("small", detail, box);
    }
    addMiniCard(apiKpis, requests, totalReqs,
      kinds.organic + " " + (totals.organic?.requests ?? 0) + " · " + kinds.admin + " " + (totals.admin?.requests ?? 0) + " · " + kinds.bot + " " + (totals.bot?.requests ?? 0));
    addMiniCard(apiKpis, tr("5xx error rate"), rate5xx == null ? "—" : (100 * rate5xx).toFixed(2) + "%",
      "5xx · " + total5xx + " · " + tr("4xx") + " · " + total4xx, total5xx > 0);
    addMiniCard(apiKpis, tr("Average latency"), weightedAvg + " ms", tr("Max ") + maxLatency + " ms");

    const requestsPanel = block(health, "pd-box pd-requests");
    const legend = block(requestsPanel, "pd-row pd-trend-legend");
    element("h3", tr("API request trends"), legend);
    for (const key of keys) badge(legend, key);
    element("small", tr("Shanghai time · ") +
      (data.window === "24h" ? tr("Hourly") : tr("Daily")), legend);
    trend(block(requestsPanel, "pd-chart-body"), data.traffic.series, keys,
      data.window === "24h", tr("Requests by traffic class"));

    monitorTable(health, tr("Route health"), [tr("Route"), type, requests, tr("4xx blocked/unauth"), tr("5xx server"), latency + " (ms)"],
      data.routes.map(r => [label(routeNames, r.route_group), r.traffic_class, r.requests, r["4xx"], r["5xx"], r.avg_ms + " / " + r.max_ms]), true);
    monitorTable(health, tr("Recent audit events"), [when, type, tr("Event"), name, tr("Provider"), source, landing],
      data.audit.map(r => [date(r.created_at), r.traffic_class, label(eventNames, r.event_type), r.display_name, r.provider, r.referrer_host, r.landing_path]));

    // 2. Accounts & Community sub-view
    const orgUsers = data.users.organic || { total: 0, today: 0, last_7_days: 0, window: 0 };
    const orgAct = data.activity.organic || { active_users: 0, reads: 0, bookmarks: 0, comments: 0, reactions: 0 };
    const accKpis = block(accounts, "pd-kpi-grid pd-kpi-grid--3");
    addMiniCard(accKpis, tr("Registered"), orgUsers.total, tr("Today ") + orgUsers.today + tr(" · 7 days ") + orgUsers.last_7_days);
    addMiniCard(accKpis, tr("Active readers"), orgAct.active_users, tr("New in window ") + orgUsers.window);
    addMiniCard(accKpis, reads, orgAct.reads, bookmarks + " " + orgAct.bookmarks + " · " + comments + " " + orgAct.comments + " · " + tr("Reactions ") + orgAct.reactions);

    monitorTable(accounts, tr("Reader directory"),
      [name, type, tr("Providers"), tr("Joined"), reads, bookmarks, comments, tr("Last active")],
      data.directory.map(r => [
        r.display_name || r.id, r.is_admin ? "admin" : "organic", r.providers.join(", "), date(r.created_at),
        r.reads, r.bookmarks, r.comments, date(r.last_active)]));
    const sources = data.attribution;
    const showEvent = sources.some(r => r.event_type);
    monitorTable(accounts, tr("Signup sources"), [type, ...(showEvent ? [tr("Event")] : []), source, "UTM", landing, tr("Signups")],
      sources.map(r => [r.traffic_class, ...(showEvent ? [label(eventNames, r.event_type)] : []),
        r.referrer_host, r.utm_source, r.landing_path, r.signups]));

    applySub(mState.sub);
  }

  let feedVersion = 0;
  function moderationPanel(allowed) {
    const panel = $("#pd-console");
    if (!panel) return;
    feedVersion++;
    const list = $("#pd-mod-list"), tools = $("#pd-mod-tools"), status = panel.querySelector("[role=status]");
    panel.hidden = !allowed;
    $("#pd-checking").hidden = true;
    $("#pd-restricted").hidden = allowed;
    list.replaceChildren();
    tools.replaceChildren();
    status.textContent = "";
    if (!allowed) return;
    const base = "/admin/moderation/";
    const tabs = panel.querySelectorAll("[data-feed]");
    const types = { comments: tr("Comments"), profiles: tr("Profiles"),
      reports: tr("Reports"), logs: tr("Audit log"), rules: tr("Rules") };
    const actions = {
      approve_comment: tr("Approve"), hide_comment: tr("Hide"),
      approve_profile: tr("Approve"), reject_profile: tr("Reject"),
      reset_profile: tr("Reset profile"), ban_user: tr("Ban"), unban_user: tr("Unban"),
      mute_user: tr("Mute"), unmute_user: tr("Unmute"),
      dismiss_report: tr("Dismiss"), resolve_report: tr("Resolve")
    };
    const states = { approved: tr("Approved"), pending_review: tr("Under review"),
      hidden: tr("Hidden"), rejected: tr("Rejected"), open: tr("Open"),
      dismissed: tr("Dismissed"), resolved: tr("Resolved") };
    const levels = { block: tr("Block"), review: tr("Review"), allow: tr("Allow") };
    let tab, filter = "";
    function select(parent, label, options) {
      const field = element("select", "", parent);
      field.setAttribute("aria-label", label);
      for (const [key, text] of Object.entries(options)) field.add(new Option(text, key));
      return field;
    }
    function input(parent, label, maxLength) {
      const field = element("input", "", parent);
      field.placeholder = label;
      field.setAttribute("aria-label", label);
      field.maxLength = maxLength;
      return field;
    }
    async function change(button, endpoint, payload, method) {
      const version = feedVersion;
      button.disabled = true;
      try {
        await request(base + endpoint, payload, method);
        if (version === feedVersion) await loadFeed();
      } catch (e) {
        if (version === feedVersion) status.textContent = e.status === 409 ?
          tr("Rule already exists.") : tr("Action failed. Refresh and retry.");
      } finally { button.disabled = false; }
    }
    function card(type, row) {
      const article = element("article", "", list);
      const state = row.moderation_status || row.profile_moderation_status || row.status;
      const stamp = new Date((row.updated_at || row.created_at) * 1000).toLocaleString(en ? "en" : "zh");
      element("small", [stamp, row.page_key, states[state], row.author_name || row.display_name,
        row.moderation_reason || row.profile_moderation_reason].filter(Boolean).join(" · "), article);
      const bar = element("div", "", article);
      bar.className = "pd-mod-bar";
      function line(text) {
        if (!text) return;
        const paragraph = document.createElement("p");
        paragraph.textContent = text;
        bar.before(paragraph);
      }
      function command(action, id, duration) {
        const button = element("button", actions[action], bar);
        button.onclick = () => change(button, "action", { action, target_id: id, duration: duration?.value });
      }
      if (type === "rules") {
        line([levels[row.action], row.raw_pattern, row.category, row.note].filter(Boolean).join(" · "));
        const remove = element("button", tr("Delete"), bar);
        remove.onclick = () => change(remove, "rules/" + encodeURIComponent(row.id), undefined, "DELETE");
        return;
      }
      if (type === "logs") {
        line([row.actor_type, row.actor_id, actions[row.action] || row.action, row.target_type, row.target_id,
          row.reason, row.snapshot_json].filter(Boolean).join(" · "));
        return;
      }
      if (type === "profiles") {
        line(row.bio);
        if (row.pending_display_name != null) line(tr("Nickname · ") + row.pending_display_name);
        if (row.pending_bio != null) line(tr("Bio · ") + row.pending_bio);
        if (state === "pending_review") {
          command("approve_profile", row.id);
          command("reject_profile", row.id);
        }
        command("reset_profile", row.id);
      } else {
        line(row.body);
        if (type === "reports") {
          line([states[row.status], row.reason, row.detail].filter(Boolean).join(" · "));
          if (row.status === "open") {
            command("resolve_report", row.id);
            command("dismiss_report", row.id);
          }
        }
        command("approve_comment", row.comment_id || row.id);
        command("hide_comment", row.comment_id || row.id);
      }
      const uid = row.user_id || row.id;
      if (row.muted_until > Date.now() / 1000) command("unmute_user", uid);
      else command("mute_user", uid, select(bar, actions.mute_user, {
        "24h": tr("24 hours"), "7d": tr("7 days"), permanent: tr("Permanent") }));
      command(row.banned_at != null ? "unban_user" : "ban_user", uid);
    }
    async function loadFeed() {
      const version = ++feedVersion;
      list.replaceChildren();
      showLoading(status, "list");
      try {
        const data = await request(base + tab + filter);
        if (version !== feedVersion) return;
        status.textContent = "";
        for (const [key, rows] of Object.entries(data)) {
          if (!Array.isArray(rows)) continue;
          const type = key.replace(/^(pending_|open_)/, "");
          element("h2", types[type] + " · " + (data.counts?.[key] ?? rows.length), list);
          for (const row of rows) card(type, row);
        }
      } catch {
        if (version === feedVersion) status.textContent = tr("Could not load. Select the tab to retry.");
      }
    }
    function openTab(name) {
      tab = name;
      filter = "";
      for (const btn of tabs) btn.setAttribute("aria-pressed", btn.dataset.feed === name);
      tools.replaceChildren();
      if (name !== "queue") {
        const form = element("form", "", tools);
        form.className = "pd-mod-bar";
        if (name === "recent") {
          const q = input(form, tr("Keyword"), 160);
          const state = select(form, tr("Status"), { "": tr("All statuses"), ...states });
          element("button", tr("Filter"), form);
          form.onsubmit = e => {
            e.preventDefault();
            filter = "?" + new URLSearchParams({ q: q.value, status: state.value });
            loadFeed();
          };
        } else {
          const pattern = input(form, tr("Keyword or phrase"), 160);
          pattern.required = true;
          const level = select(form, tr("Action"), levels);
          const category = input(form, tr("Category"), 64);
          const note = input(form, tr("Note"), 300);
          const add = element("button", tr("Add rule"), form);
          form.onsubmit = e => {
            e.preventDefault();
            change(add, "rules", { pattern: pattern.value, action: level.value, category: category.value || "political", note: note.value });
          };
        }
      }
      loadFeed();
    }
    for (const btn of tabs) btn.onclick = () => openTab(btn.dataset.feed);
    openTab("queue");
  }

  function showAccount(account) {
    user = account;
    if (!user) document.dispatchEvent(new CustomEvent("pd-account"));
    const allowed = user?.is_admin === true;
    const items = $("#pd-admin-items");
    items.replaceChildren();
    if (allowed) items.append($("#pd-admin-menu").content.cloneNode(true));
    const nav = $(".pd-admin-nav");
    if (nav) nav.hidden = !allowed;
    moderationPanel(allowed);
    monitorPanel();
    scheduleUnread();
    $(".pd-account [data-login]").hidden = !!user;
    profile.hidden = bell.hidden = !user;
    if (!user) {
      try { localStorage.removeItem(authKey); } catch {}
      showMenu(false);
      closeNotices();
      profile.querySelector("b").replaceChildren();
      profile.querySelector("span").textContent = "";
      return;
    }
    const name = user.display_name?.trim() || "Reader";
    try { localStorage.setItem(authKey, JSON.stringify({ name, avatar_url: user.avatar_url || "" })); } catch {}
    avatar($("#pd-identity b"), user.avatar_url, name);
    $("#pd-identity strong").textContent = name;
    $("#pd-identity small").textContent = user.email || "";
    profile.setAttribute("aria-label", name);
    avatar(profile.querySelector("b"), user.avatar_url, name);
    profile.querySelector("span").textContent = name;
    if (library) {
      avatar($("#pd-reader b"), user.avatar_url, name);
      $("#pd-reader strong").textContent = name;
      $("#pd-reader p").textContent = user.bio || "";
    }
  }

  async function connect(account, unread) {
    showAccount(account);
    if (unread != null) setUnread(unread);
    else refreshUnread();
    if ($("#pd-editor")) initEditor();
    document.dispatchEvent(new CustomEvent("pd-account", { detail: account }));
    pending = load(queueKey());
    const history = anonymous().read_history;
    const marker = "pd_synced_v1_" + user.id;
    let synced = false;
    importing = true;
    try { synced = sessionStorage.getItem(marker) === "1"; } catch {}
    try {
      let remote;
      if (synced && !history.length) remote = await request("/library");
      else {
        do {
          remote = await request("/sync", { read_history: history.slice(0, 500) });
          history.splice(0, 500);
          store(storageKey("read_history"), history);
        } while (history.length);
        try { sessionStorage.setItem(marker, "1"); } catch {}
      }
      const next = { comments: [], reactions: [], ...remote };
      if (!Object.keys(stamps).every(key => Array.isArray(next[key]))) throw new Error("Invalid library");
      state = next;
      syncFailed = false;
    } catch {
      syncFailed = true;
      notice(labels.pending);
    } finally {
      importing = false;
    }
    pending.forEach(apply);
    if (!syncFailed) flush();
    render();
  }

  function visible(value, fallback = "") {
    return !value || (en && /\p{Script=Han}/u.test(value)) ? fallback : value;
  }

  function element(tag, text, parent) {
    const node = document.createElement(tag);
    node.textContent = text;
    parent.append(node);
    return node;
  }

  function applyIndex(data) {
    index = new Map(Object.entries(data));
    byPage.clear();
    for (const [id, meta] of index) {
      for (const path of [meta.deep_en, meta.deep_zh]) {
        const slug = path?.match(/\/papers\/([^/]+)\/?$/);
        if (slug) byPage.set(slug[1], id);
      }
    }
  }

  async function loadIndex() {
    const key = "pd_paper_meta_v2";
    try {
      const cached = JSON.parse(sessionStorage.getItem(key));
      if (cached?.expires > Date.now()) {
        applyIndex(cached.data);
        return;
      }
    } catch {}

    if (en) return;
    try {
      const response = await fetch("/data/paper-meta-index.json", { signal: AbortSignal.timeout(12000) });
      if (response.status !== 200) return;
      const data = await response.json();
      applyIndex(data);
      try {
        sessionStorage.setItem(key, JSON.stringify({ expires: Date.now() + 15 * 60 * 1000, data }));
      } catch {} // The in-memory index still works when storage is full.
    } catch {} // Keep stored titles if the index is unavailable or times out.
  }

  function arxivId(input) {
    if (typeof input !== "string" || input.length > 256) return null;
    const match = /^(?:arxiv:\s*|https?:\/\/(?:(?:www|export)\.)?arxiv\.org\/(?:abs|pdf|html|format)\/)?(\d{4}\.\d{4,5}|[a-z]+(?:-[a-z]+)*(?:\.[a-z]+)?\/\d{7})(?:v[1-9]\d*)?(?:\.pdf)?$/i.exec(input.trim());
    return match ? match[1] : null;
  }

  function setupImport() {
    const toggle = $("#pd-add-paper"), panel = $("#pd-import"), input = $("#pd-arxiv");
    const submit = panel.querySelector("button"), status = $("#pd-import-status");
    const invalid = importLabels.invalid;
    function open(show) {
      toggle.setAttribute("aria-expanded", String(show));
      panel.hidden = !show;
      if (show) input.focus();
      else toggle.focus();
    }
    toggle.onclick = () => open(panel.hidden);
    input.oninput = () => { status.textContent = ""; };
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && !panel.hidden) open(false);
    });
    panel.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled || !user) return;
      const raw = input.value, id = arxivId(raw);
      if (!id) { status.textContent = invalid; return; }
      const paper_id = "arxiv:" + id;
      const account = user.id;
      showLoading(status, "compact", importLabels.loading);
      submit.disabled = input.readOnly = true;
      try {
        await indexReady;
        if (user?.id !== account) return;
        let item = state.bookmarks.find(row => row.paper_id === paper_id);
        let already = !!item;
        const site = index.get(paper_id);
        if (!already) {
          if (site) {
            item = { paper_id, title: site.title || site.title_en, url: site.url || site.arxiv,
              track: site.track, saved_at: Math.floor(Date.now() / 1000) };
            await request("/bookmarks", item);
          } else {
            const result = await request("/bookmarks/arxiv", { input: raw });
            already = result.already;
            item = result.bookmark;
            if (item.track === "external") Object.assign(item, result.meta, { is_external: true });
          }
          if (user?.id !== account) return;
          apply({ key: "bookmarks", item });
        }
        input.value = "";
        status.textContent = already ? importLabels.already : site ? importLabels.site : importLabels.added;
        if (lane !== "all") lane = personal(item) ? "external" : "bookmarks";
        $("#pd-filter").value = track = "";
        sort = "recent";
        render();
        const card = document.getElementById("pd-bookmark-" + paper_id);
        if (card) {
          if (already) card.scrollIntoView({ block: "nearest" });
          card.classList.add("pd-highlight");
          setTimeout(() => card.classList.remove("pd-highlight"), 1800);
        }
      } catch (error) {
        status.textContent = error.status === 400 ? invalid :
          error.status === 404 ? importLabels.missing :
          error.status === 429 ? importLabels.limit :
          importLabels.offline;
      } finally {
        submit.disabled = input.readOnly = false;
      }
    };
  }

  const personal = row => row.track === "external";

  function renderPersonal(entry, row) {
    entry.className = "pd-item-personal";
    const meta = element("small", "", entry);
    element("span", trackLabel("external"), meta).className = "pd-origin";
    const details = [visible(row.primary_category), row.published_at?.slice(0, 4)].filter(Boolean);
    if (details.length) meta.append(details.join(" · "));
    element("code", row.paper_id.replace(/^arxiv:/, "arXiv:"), meta);
    element("time", dateFormat.format(new Date(row.time)), meta);
    const heading = element("h2", "", entry);
    if (!link(heading, row.title, row.url, true)) heading.textContent = row.title;
    const authors = (row.authors || []).map(name => visible(name)).filter(Boolean);
    if (authors.length) element("div", authors.slice(0, 3).join(", ") + (authors.length > 3 ? " et al." : ""), entry);
    const links = element("footer", "", entry);
    link(links, importLabels.view, row.url, true);
    if (row.read) element("span", importLabels.done, links);
    else element("button", importLabels.mark, links).onclick = () => record(entry, "read_history");
  }

  function hydrate(row, bookmarks, read) {
    if (personal(row)) {
      const saved = bookmarks.get(row.paper_id);
      return { ...saved, ...row, saved: !!saved, read: read.has(row.paper_id),
        title: visible(row.title, row.paper_id), track: "external",
        url: "https://arxiv.org/abs/" + row.paper_id.replace(/^arxiv:/, "") };
    }
    const paper_id = row.paper_id || byPage.get(row.page_key) || row.page_key;
    const meta = index.get(paper_id) || {};
    // Activity URLs may point to a dive in the other language.
    const deepLink = en ? meta.deep_en : meta.deep_zh;
    const source = meta.url || (/^https?:\/\//i.test(row.url || "") ? row.url : "");
    const original = visible(meta.title, visible(row.title, visible(paper_id, "Paper")));
    const title = en || /\p{Script=Han}/u.test(original) ? visible(meta.title_en, original) : original;
    return { ...row, paper_id, title, heading: en ? "" : meta.title_zh || meta.headline_zh || "",
      alternateTitle: en ? "" : (title === original ? meta.title_en : original),
      track: visible(meta.track || row.track), url: source,
      deep: deepLink, daily: en ? meta.daily_en : meta.daily_zh,
      summary: visible(en ? meta.summary_en : meta.summary_zh || meta.summary_en),
      score: meta.score, arxiv: meta.arxiv };
  }

  function link(parent, label, href, external = false) {
    if (!href) return false;
    try {
      const url = new URL(href, location.origin);
      if (!/^https?:$/.test(url.protocol)) return false;
      const anchor = element("a", label, parent);
      anchor.href = url.href;
      if (external) {
        anchor.target = "_blank";
        anchor.rel = "noopener noreferrer";
      }
      return true;
    } catch { return false; }
  }

  const dateFormat = new Intl.DateTimeFormat(en ? "en-US" : "zh-CN", {
    month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit"
  });

  function renderEntry(items, row) {
    const text = items.dataset;
    const entry = element("article", "", items);
    Object.assign(entry.dataset, { paperId: row.paper_id, paperTitle: row.title,
      paperUrl: row.url || "", paperTrack: row.track });
    if (row.kind === "bookmarks") entry.id = "pd-bookmark-" + row.paper_id;
    if (!personal(row) || row.saved) {
      entry.append(template.content.cloneNode(true));
    }
    if (personal(row)) return renderPersonal(entry, row);
    const meta = element("small", "", entry);
    if (row.kind !== "bookmarks") {
      const label = row.kind === "read_history" ? text.history : text[row.kind];
      element("span", reactionLabels[row.reaction] ? label + " · " + reactionLabels[row.reaction] : label, meta);
    }
    if (row.track) element("b", trackLabel(row.track), meta);
    if (row.score != null) element("strong", Number(row.score).toFixed(2) + " / 5", meta);
    if (row.kind !== "bookmarks" && row.deep) element("span", text.deep, meta);
    const date = new Date(row.time);
    if (Number.isFinite(date.getTime())) element("time", dateFormat.format(date), meta);
    const heading = element("h2", "", entry);
    const source = row.arxiv || row.url;
    if (!link(heading, row.heading || row.title, row.deep || source, !row.deep))
      heading.textContent = row.heading || row.title;
    if (row.heading && row.heading !== row.title) element("div", row.title, entry).className = "sub-en";
    if (row.body) {
      const chars = Array.from(row.body);
      element("p", chars.slice(0, 160).join("") + (chars.length > 160 ? "…" : ""), entry);
    } else if (row.summary) element("p", row.summary, entry);
    const links = element("footer", "", entry);
    link(links, text.day, row.daily);
    if (source && source !== row.deep)
      link(links, /arxiv[.]org/i.test(source) ? "arXiv ↗" : text.source + " ↗", source, true);
    if (link(links, "📖 " + text.deep + " →", row.deep)) links.lastElementChild.className = "dive-cta";
  }

  let track = "", sort = "recent";
  function renderFilters(rows) {
    const group = $("#pd-tracks");
    if (group.children.length === 1) {
      for (const key of ["generative", "personalization", "retrieval", "infra", "frontier"]) {
        const button = element("button", trackLabel(key), group);
        button.dataset.paperTrack = button.value = key;
      }
    }
    const available = new Set(rows.map(row => row.track));
    let count = 0;
    for (const button of group.children) {
      button.hidden = button.value !== "" && !available.has(button.value);
      if (button.value && !button.hidden) count++;
    }
    group.hidden = (lane !== "all" && lane !== "bookmarks") || count < 2;
    if (group.hidden || !available.has(track)) track = "";
    const toggle = $("#pd-track-toggle");
    if (group.hidden) toggle.setAttribute("aria-expanded", "false");
    toggle.querySelector("span").textContent = track ? trackLabel(track) : toggle.dataset.all;
    for (const button of group.children) button.setAttribute("aria-pressed", button.value === track);
    for (const button of $("#pd-sort").children) button.setAttribute("aria-pressed", button.value === sort);
  }

  function renderLibrary() {
    $("#pd-add-paper").hidden = !user;
    $("#pd-add-paper").disabled = importing;
    if (!user) {
      $("#pd-import").hidden = true;
      $("#pd-add-paper").setAttribute("aria-expanded", "false");
      $("#pd-import").reset();
      $("#pd-import-status").textContent = "";
    }
    $("#pd-local").hidden = !!user;
    $("#pd-reader").hidden = !user;
    $("#pd-member").hidden = !!user || lane !== "activity";
    $("#pd-sort").hidden = lane === "external";
    const external = state.bookmarks.filter(personal);
    const curated = state.bookmarks.filter(row => !personal(row));
    const activity = ["reactions", "comments"];
    const interactions = ["bookmarks", ...activity];
    const total = interactions.reduce((n, k) => n + state[k].length, 0);
    const counts = { all: total, activity: state.reactions.length + state.comments.length,
      bookmarks: curated.length, external: external.length };
    for (const tab of library.querySelectorAll("[data-lane]")) {
      tab.setAttribute("aria-pressed", tab.dataset.lane === lane);
      tab.querySelector("span").textContent = counts[tab.dataset.lane] ?? state[tab.dataset.lane].length;
    }
    if (loadingLibrary) return;
    const kinds = lane === "all" ? interactions : lane === "activity" ? activity :
      [lane === "external" ? "bookmarks" : lane];
    const source = lane === "external" ? external : lane === "bookmarks" ? curated : null;
    const bookmarks = new Map(state.bookmarks.map(row => [row.paper_id, row]));
    const read = new Set(state.read_history.map(row => row.paper_id));
    const rows = kinds.flatMap(kind =>
      (source || state[kind]).map(row => {
        const time = row[stamps[kind]];
        return { ...hydrate(row, bookmarks, read), kind, time: time < 1e12 ? time * 1000 : time };
      }));
    renderFilters(rows);
    const items = $("#pd-items");
    items.replaceChildren();
    items.removeAttribute("aria-busy");
    const query = $("#pd-filter").value.trim().toLowerCase();
    rows.sort((a, b) => sort === "score" ? (b.score ?? -1) - (a.score ?? -1) :
      b.time - a.time);
    for (const row of rows) {
      if (track && row.track !== track) continue;
      if (![row.heading, row.title, row.alternateTitle, row.summary, row.body, row.authors?.join(" "), reactionLabels[row.reaction], row.paper_id, row.track, trackLabel(row.track)]
          .join(" ").toLowerCase().includes(query)) continue;
      renderEntry(items, row);
    }
    const empty = $("#pd-empty");
    empty.hidden = !!items.childElementCount || !$("#pd-member").hidden;
    const message = query || track ? "none" : lane === "read_history" ? "read" : empty.dataset[lane] ? lane : "start";
    empty.querySelector("a").hidden = lane === "external";
    empty.querySelector("span").textContent = empty.dataset[message];
  }

  function render() {
    paintReactions();
    if (library) renderLibrary();
    renderSaveButtons(document);
  }

  function renderSaveButtons(root) {
    const saved = new Set(state.bookmarks.map(row => row.paper_id));
    for (const card of root.querySelectorAll("[data-card][data-paper-track]")) {
      if (card.querySelector(".pd-save")) continue;
      const slot = card.querySelector(".card-actions") || card.querySelector(".art .k, .top, .ph, .rr-body h5, .eb .meta");
      if (slot) slot.insertBefore(template.content.cloneNode(true), slot.querySelector(".dive-cta"));
    }
    for (const button of root.querySelectorAll(".pd-save")) {
      const card = button.closest("[data-paper-track]") || deep;
      if (!card) continue;
      const active = saved.has(card.dataset.paperId);
      const label = active ? button.dataset.on : button.dataset.off;
      const action = active && library ? importLabels.remove : label;
      button.setAttribute("aria-pressed", active);
      button.setAttribute("aria-label", action);
      button.title = action;
      button.querySelector("span").textContent = label;
    }
  }

  function avatar(node, src, name) {
    node.textContent = Array.from(name || "?")[0].toUpperCase();
    if (!src || !/^(?:https:\/\/|\/assets\/(?:accounts\/avatars|rx\/hoot)\/[\w-]+\.svg$|data:image\/(?:webp|jpeg|png);base64,)/i.test(src)) return;
    const img = new Image();
    img.alt = "";
    img.referrerPolicy = "no-referrer";
    img.onerror = () => img.remove();
    img.src = src;
    node.append(img);
  }

  async function compress(file) {
    const image = await createImageBitmap(file);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 160;
    const side = Math.min(image.width, image.height);
    canvas.getContext("2d").drawImage(image, (image.width - side) / 2, (image.height - side) / 2,
      side, side, 0, 0, 160, 160);
    image.close();
    for (const type of ["image/webp", "image/jpeg"]) {
      for (const quality of [.9, .75, .55]) {
        const data = canvas.toDataURL(type, quality);
        if (!data.startsWith("data:" + type + ";base64,")) break;
        if (atob(data.split(",")[1]).length <= 48 * 1024) return data;
      }
    }
    throw new Error();
  }

  function initDataControls() {
    const download = $("#pd-export"), panel = $("#pd-delete");
    const input = $("#pd-confirm"), confirm = $("#pd-delete-confirm");
    download.onclick = async () => {
      download.disabled = true;
      try {
        const data = await request("/me/export");
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
        link.download = "paper-daily-account-export.json";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      } catch (error) { notice(error.message); }
      finally { download.disabled = false; }
    };
    panel.ontoggle = () => {
      if (panel.open) input.focus();
      else { input.value = ""; confirm.disabled = true; }
    };
    input.oninput = () => { confirm.disabled = signingOut || input.value !== "DELETE"; };
    confirm.onclick = async () => {
      if (signingOut || input.value !== "DELETE") return;
      signingOut = confirm.disabled = true;
      try {
        await request("/me/delete", { confirm: "DELETE" });
        try {
          localStorage.removeItem(queueKey());
          for (const key of Object.keys(routes)) localStorage.removeItem(storageKey(key));
          sessionStorage.removeItem("pd_synced_v1_" + user.id);
          sessionStorage.removeItem(attrKey);
        } catch {}
        pending = [];
        state = anonymous();
        showAccount(null);
        location.reload();
      } catch (error) {
        signingOut = false;
        input.oninput();
        notice(error.message);
      }
    };
  }

  function initEditor() {
    initDataControls();
    const editor = $("#pd-editor"), details = $("#pd-details"), file = $("#pd-file");
    const { display_name: name, bio } = details.elements;
    const save = details.querySelector("[type=submit]"), error = details.querySelector("[role=alert]");
    const choices = details.querySelectorAll("[data-avatar]");
    let photo, revision = 0, loading = false, saving = false;
    function refresh() {
      const size = field => Array.from(field.value.trim()).length;
      name.previousElementSibling.textContent = size(name) + "/40";
      bio.previousElementSibling.textContent = size(bio) + "/160";
      save.disabled = restricted || saving || loading || !size(name) || size(name) > 40 || size(bio) > 160;
    }
    function select(src) {
      revision++;
      loading = false;
      error.textContent = "";
      photo = src;
      avatar(editor.querySelector("b"), src, name.value.trim() || user.email);
      for (const button of choices) button.setAttribute("aria-pressed", button.dataset.avatar === src);
      refresh();
    }
    $("#pd-settings-login").hidden = true;
    $("#pd-email").textContent = user.email || "";
    const review = $("#pd-review");
    const restricted = user.banned_at != null || user.muted_until > Date.now() / 1000;
    review.replaceChildren();
    if (restricted) element("p", user.banned_at != null ? tr("Your account is banned.") :
      tr("Your account is muted."), review);
    for (const [label, value] of [[tr("Nickname"), user.pending_display_name], [tr("Bio"), user.pending_bio]]) {
      if (value != null) element("p", label + tr(" · Under review · ") + value, review).className = "pd-review-badge";
    }
    name.value = user.pending_display_name ?? user.display_name ?? "";
    bio.value = user.pending_bio ?? user.bio ?? "";
    select(user.avatar_url || "");
    editor.hidden = false;
    editor.onkeydown = event => event.stopPropagation();
    $("#pd-clear").onclick = () => select("");
    for (const button of choices) button.onclick = () => select(button.dataset.avatar);
    $("#pd-upload").onclick = () => file.click();
    file.onchange = async () => {
      const source = file.files[0];
      if (!source) return;
      file.value = "";
      const version = ++revision;
      loading = true;
      refresh();
      try {
        const src = await compress(source);
        if (version === revision) select(src);
      } catch {
        if (version !== revision) return;
        loading = false;
        error.textContent = details.dataset.image;
        refresh();
      }
    };
    name.oninput = () => {
      if (!photo) avatar(editor.querySelector("b"), "", name.value.trim() || user.email);
      refresh();
    };
    bio.oninput = refresh;
    details.onsubmit = async event => {
      event.preventDefault();
      if (save.disabled) return;
      saving = true;
      refresh();
      try {
        const data = { display_name: name.value.trim(), bio: bio.value.trim(), avatar_url: photo };
        showAccount((await request("/profile", data, "PATCH")).user);
        if (user.profile_moderation_status === "pending_review") initEditor();
        else location.assign($("#pd-home").href);
      } catch (e) {
        error.textContent = e.status === 422 ? tr("Please revise this content before posting.") : details.dataset.error;
      }
      finally { saving = false; refresh(); }
    };
  }

  function openLogin() {
    if (dialog.open) return;
    // Forward in-page anchors without carrying query strings or fragment parameters into OAuth state.
    const anchor = /^#[a-z][\w-]{0,99}$/i.test(location.hash) ? location.hash : "";
    const next = location.pathname + anchor;
    $("#pd-google").href = api + "/auth/google/start?" +
      new URLSearchParams({ next, origin: location.origin, ...attribution });
    // Prevent even transient focus during showModal, before a soft keyboard can open.
    const emailPanel = $("#pd-email-step");
    emailPanel.inert = true;
    try {
      dialog.showModal();
      $("#pd-close").focus();
    }
    finally { emailPanel.inert = false; }
  }
  document.addEventListener("pd-login-request", () => openLogin());

  function scheduleWelcome() {
    const welcome = $("#pd-welcome");
    const preview = new URLSearchParams(location.search).get("preview_welcome") === "1";
    if (!welcome || (!preview && (navigator.webdriver || !profile.hidden))) return;
    const key = "pd_welcome_v1_seen";
    function markSeen() {
      try { localStorage.setItem(key, "1"); } catch {}
    }
    function dismiss() {
      markSeen();
      welcome.close();
    }
    const track = welcome.querySelector(".pd-welcome-track");
    const dots = welcome.querySelectorAll(".pd-welcome-dots button");
    const primary = $("#pd-welcome-login"), secondary = $("#pd-welcome-later");
    const next = primary.textContent, skip = secondary.textContent;
    const last = dots.length - 1;
    let current = -1;

    function select(index) {
      if (index === current) return;
      current = index;
      dots.forEach((dot, i) => {
        dot.setAttribute("aria-current", i === index ? "step" : "false");
        track.children[i].setAttribute("aria-hidden", String(i !== index));
      });
      primary.textContent = index === last ? primary.dataset.last : next;
      secondary.textContent = index === last ? secondary.dataset.last : skip;
    }

    function goTo(index) {
      if (index < 0 || index > last) return;
      const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
      track.scrollTo({ left: index * track.clientWidth, behavior: reduced ? "instant" : "smooth" });
    }
    dots.forEach((dot, i) => { dot.onclick = () => goTo(i); });
    track.addEventListener("scroll", () => {
      if (!track.clientWidth) return;
      const index = Math.round(track.scrollLeft / track.clientWidth);
      select(Math.max(0, Math.min(last, index)));
    });
    $("#pd-welcome-close").onclick = secondary.onclick = dismiss;
    primary.onclick = () => {
      if (current !== last) return goTo(current + 1);
      dismiss();
      openLogin();
    };
    welcome.oncancel = dismiss;
    welcome.onclick = event => { if (event.target === welcome) dismiss(); };
    welcome.addEventListener("keydown", event => {
      event.stopPropagation();
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        goTo(current + (event.key === "ArrowRight" ? 1 : -1));
      }
    });

    async function show() {
      if (!preview) {
        const session = await initialSession.catch(() => null);
        if (Date.now() > Date.parse("2027-01-02T23:59:59+08:00")) return;
        if (session?.user || user || !profile.hidden) return;
        try {
          if (localStorage.getItem(key) === "1") return;
          // A preview origin may not be allowed to read /me. Respect any local sign-in hint.
          if (!session && localStorage.getItem(authKey)) return;
        } catch { return; }
      }
      if ($("dialog[open]")) return;
      for (const layer of document.querySelectorAll('#pk, [role="dialog"], [aria-modal="true"]')) {
        if (layer.getClientRects().length && getComputedStyle(layer).visibility === "visible") return;
      }
      select(0);
      welcome.showModal();
      markSeen();
      track.scrollLeft = 0;
    }
    const delay = () => setTimeout(show, 600);
    if (document.readyState === "complete") delay();
    else window.addEventListener("load", delay, { once: true });
  }

  function emailStep(verify) {
    $("#pd-email-step").hidden = verify;
    $("#pd-send").type = verify ? "button" : "submit";
    $("#pd-verify").hidden = !verify;
    $("#pd-verify strong").textContent = verify ? form.elements.email.value : "";
    $("#pd-error").textContent = "";
    code.required = verify;
    code.value = "";
    (verify ? code : form.elements.email).focus();
  }
  $("#pd-change-email").onclick = () => emailStep(false);

  async function authenticate(verify) {
    const error = $("#pd-error");
    error.textContent = "";
    const email = form.elements.email.value;
    form.elements.email.readOnly = true;
    for (const b of form.querySelectorAll("button:not(#pd-close)")) b.disabled = true;
    try {
      if (verify) {
        const result = await request("/auth/email/verify", { email, code: code.value, attribution });
        dialog.close();
        accountReady = connect(result.user);
        await accountReady;
      } else {
        await request("/auth/email/request", { email });
        emailStep(true);
      }
    } catch (e) { error.textContent = [labels.limit, labels.invalid].includes(e.message) ? e.message : labels.offline; }
    finally {
      form.elements.email.readOnly = false;
      for (const b of form.querySelectorAll("button")) b.disabled = false;
    }
  }

  form.onsubmit = event => { event.preventDefault(); authenticate(code.required); };
  $("#pd-resend").onclick = () => authenticate(false);
  $("#pd-close").onclick = () => dialog.close();
  dialog.addEventListener("keydown", event => event.stopPropagation());
  dialog.onclick = event => { if (event.target === dialog) dialog.close(); };
  $("#pd-logout").onclick = async () => {
    try {
      signingOut = true;
      await request("/auth/logout", {});
      try { if (user) sessionStorage.removeItem("pd_synced_v1_" + user.id); } catch {}
      showAccount(null);
      location.reload();
    } catch { signingOut = false; notice(labels.offline); }
  };
  let noticeVersion = 0;
  function closeNotices() {
    noticeVersion++;
    panel.hidden = true;
    bell.setAttribute("aria-expanded", "false");
  }

  async function markRead(body) {
    const data = await request("/notifications/read", body);
    setUnread(data.unread_count);
  }

  $("#pd-read-all").onclick = async () => {
    try {
      await markRead({ all: true });
      $("#pd-read-all").disabled = true;
      for (const item of messages.children) item.classList.remove("unread");
    } catch { notice(labels.offline); }
  };

  async function openNotices() {
    const version = ++noticeVersion;
    panel.hidden = false;
    bell.setAttribute("aria-expanded", "true");
    showLoading(messages, "compact");
    $("#pd-read-all").disabled = true;
    try {
      const data = await request("/notifications");
      if (version !== noticeVersion) return;
      setUnread(data.unread_count);
      $("#pd-read-all").disabled = !data.unread_count;
      messages.textContent = data.notifications.length ? "" : panel.dataset.empty;
      for (const row of data.notifications) {
        const a = element("a", "", messages);
        a.href = (en ? "/en" : "") + "/papers/" + encodeURIComponent(row.page_slug) +
          "/#comment-" + encodeURIComponent(row.comment_id);
        a.classList.toggle("unread", !row.is_read);
        avatar(element("b", "", a), row.actor_avatar, row.actor_name);
        const text = element("span", row.actor_name + " " +
          panel.dataset.reply.replace("{title}", () => row.page_title || row.page_slug), a);
        element("small", row.excerpt, text);
        element("time", new Date(row.created_at * 1000).toLocaleString(en ? "en" : "zh"), text);
        a.onclick = async event => {
          event.preventDefault();
          try { await markRead({ id: row.id }); }
          catch { notice(labels.offline); }
          closeNotices();
          location.assign(a.href);
        };
      }
    } catch { if (version === noticeVersion) messages.textContent = labels.offline; }
  }

  function showMenu(open) {
    menu.hidden = !open;
    profile.setAttribute("aria-expanded", open);
  }
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !panel.hidden) { event.preventDefault(); closeNotices(); bell.focus(); }
    if (event.key === "Escape" && !menu.hidden) { event.preventDefault(); showMenu(false); profile.focus(); }
  });
  document.addEventListener("click", event => {
    const target = event.target;
    if (target.closest("#pd-bell")) {
      if (panel.hidden) openNotices();
      else closeNotices();
    } else if (!target.closest("#pd-notices")) closeNotices();
    showMenu(!!target.closest("#pd-profile") && menu.hidden);
    if (target.closest("[data-login]")) openLogin();
    const action = target.closest(".pd-save");
    if (action) {
      const card = action.closest("[data-paper-track]") || deep;
      accountReady.then(() => record(card, "bookmarks"));
    }
    const tab = target.closest("[data-lane]");
    if (tab) { requestedLane = true; lane = tab.dataset.lane; track = ""; sort = "recent"; render(); }
  });

  function readLink(event) {
    if (event.type === "auxclick" && event.button !== 1) return;
    const anchor = event.target.closest("a[href]");
    const card = anchor?.closest("[data-card][data-paper-track], #pd-items article");
    if (!card || anchor.getAttribute("href") === "#") return;
    if (library && anchor.pathname === location.pathname && anchor.origin === location.origin) return;
    if (anchor.matches("h2 a, h3 a, h4 a, h5 a, .eb a.dr, .pap-list a, .dr-read-link, .chip.deep, .btn.w, .btn.ghost") ||
        anchor.getAttribute("href") === card.dataset.paperUrl || /(^|[.])arxiv[.]org$/i.test(anchor.hostname))
      record(card, "read_history");
  }
  document.addEventListener("click", readLink, true);
  document.addEventListener("auxclick", readLink, true);

  if (library) {
    const tab = location.hash.slice(1) || new URLSearchParams(location.search).get("tab");
    requestedLane = !!tab;
    if (tab === "history") lane = "read_history";
    else if (tab === "external" || tab === "added") lane = "external";
    else if (["activity", "comments", "reactions"].includes(tab)) lane = "activity";
    else if (Object.keys(stamps).includes(tab)) lane = tab;
    else if (tab) lane = "bookmarks";
    setupImport();
    $("#pd-filter").oninput = render;
    const picker = $(".pd-track-picker"), toggle = $("#pd-track-toggle");
    function closeTracks() {
      toggle.setAttribute("aria-expanded", "false");
    }
    toggle.onclick = () => toggle.setAttribute("aria-expanded", toggle.getAttribute("aria-expanded") !== "true");
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && toggle.getAttribute("aria-expanded") === "true") {
        event.stopPropagation();
        closeTracks();
        toggle.focus();
      }
    }, true);
    picker.addEventListener("focusout", event => {
      if (event.relatedTarget && !picker.contains(event.relatedTarget)) closeTracks();
    });
    document.addEventListener("click", event => {
      if (!picker.contains(event.target)) closeTracks();
    });
    library.addEventListener("click", event => {
      const button = event.target.closest("#pd-tracks button, #pd-sort button");
      if (!button) return;
      if (button.parentElement.id === "pd-tracks") {
        track = button.value;
        closeTracks();
        toggle.focus();
      } else sort = button.value;
      render();
    });
  }
  document.addEventListener("pd:report", render);
  document.addEventListener("pd:weekly-preview", event => renderSaveButtons(event.detail));
  window.addEventListener("online", () => importing || syncFailed ? location.reload() : flush());
  window.addEventListener("storage", event => {
    if (!user && event.key === storageKey("read_history")) { state = anonymous(); render(); }
  });
  if (deep && $("#article")) {
    record(deep, "read_history");
    const dock = $(".pd-mobile-dock"), header = $(".pd-header"), end = $("#pd-rx");
    const compact = matchMedia("(min-width: 721px) and (max-width: 1388px)");
    let lastY = scrollY, upward = 0;
    function updateDock() {
      const delta = lastY - scrollY;
      lastY = scrollY;
      if (!compact.matches || !end || delta < 0 || lastY < 260 ||
          header.getBoundingClientRect().bottom > 0 || end.getBoundingClientRect().top <= innerHeight) {
        upward = 0;
        dock.inert = true;
      } else {
        upward += delta;
        if (upward > 12) dock.inert = false;
      }
    }
    dock.querySelector("[aria-controls]").addEventListener("click", () => {
      const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
      end.scrollIntoView({ behavior: reduced ? "instant" : "smooth" });
    });
    window.addEventListener("scroll", updateDock, { passive: true });
    window.addEventListener("resize", updateDock);
    new ResizeObserver(updateDock).observe($("#article"));
  } else render();
  const initialSession = request("/me");
  accountReady = initialSession.then(result => {
    if (user || signingOut) return;
    if (result.user) return connect(result.user, result.unread_notifications);
    showAccount(null);
  }).catch(() => {
    const waiting = $("#pd-monitor-body, #pd-checking");
    if (!user && waiting) waiting.textContent = labels.offline;
    // A failed /me leaves local history available. Recover from unexpected
    // connect errors too, before the initial render reads the account state.
    if (user) {
      state = anonymous();
      syncFailed = true;
      notice(labels.pending);
    }
  });
  if (library) accountReady.finally(async () => {
    // connect() includes the initial sync. Anonymous visitors with no rows
    // can see the empty state without waiting for an unrelated index.
    if (user || state.read_history.length) await indexReady;
    const onlyHistory = !state.bookmarks.length && !state.reactions.length && !state.comments.length;
    if (!requestedLane && (!user || syncFailed) && onlyHistory && state.read_history.length)
      lane = "read_history";
    loadingLibrary = false;
    render();
  });
  scheduleWelcome();
})();
