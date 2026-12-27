(() => {
  "use strict";
  const $ = selector => document.querySelector(selector);
  const dialog = $("#pd-login");
  if (!dialog) return;
  const api = "https://api.paper-daily.com/v1";
  const en = document.documentElement.lang.startsWith("en") || location.pathname.startsWith("/en/");
  const labels = dialog.dataset;
  const routes = { bookmarks: "/bookmarks", read_history: "/read", reactions: "/reactions" };
  const stamps = { bookmarks: "saved_at", read_history: "read_at", reactions: "created_at", comments: "created_at" };
  const storageKey = lane => "pd_" + lane + "_v1";
  const template = $("#pd-controls");
  const library = $("#pd-library");
  const trackNames = new Map(Object.entries(library ? JSON.parse(library.dataset.tracks || "{}") : {}));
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
  let index = new Map();
  let waitingForIndex = library && !en;
  if (library) loadIndex();
  let state = anonymous();
  let pending = [];
  let flushing = false;
  let importing = false;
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
    const response = await fetch(api + path, {
      method, credentials: "include", signal: AbortSignal.timeout(12000),
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined
    });
    if (response.status === 401 && path !== "/me" && !path.startsWith("/auth/")) openLogin();
    if (!response.ok) throw new Error(response.status === 429 ? labels.limit :
      response.status === 400 ? labels.invalid : labels.offline);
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
    if (key === "bookmarks") feedback(remove);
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

  function showAccount(account) {
    user = account;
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
    importing = true;
    pending = load(queueKey());
    const history = anonymous().read_history;
    const marker = "pd_synced_v1_" + user.id;
    let synced = false;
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
      state = { comments: [], reactions: [], ...remote };
      pending.forEach(apply);
      importing = false;
      flush();
    } catch {
      pending.forEach(apply);
      notice(labels.pending);
    }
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

  function loadIndex() {
    const key = "pd_paper_meta_v1";
    try {
      const cached = JSON.parse(sessionStorage.getItem(key));
      if (cached?.expires > Date.now()) {
        applyIndex(cached.data);
        waitingForIndex = false;
        return;
      }
    } catch {}

    const items = $("#pd-items");
    function ready() {
      waitingForIndex = false;
      items.removeAttribute("aria-busy");
      renderLibrary();
    }
    if (waitingForIndex) items.setAttribute("aria-busy", "true");
    const timer = waitingForIndex && setTimeout(ready, 1700);
    fetch("/data/paper-meta-index.json").then(response => {
      if (!response.ok) throw new Error(response.status);
      return response.json();
    }).then(data => {
      applyIndex(data);
      try {
        sessionStorage.setItem(key, JSON.stringify({ expires: Date.now() + 15 * 60 * 1000, data }));
      } catch {} // The in-memory index still works when storage is full.
    }).catch(() => {}).finally(() => {
      clearTimeout(timer);
      ready();
    });
  }

  function hydrate(row) {
    const paper_id = row.paper_id || byPage.get(row.page_key) || row.page_key;
    const meta = index.get(paper_id) || {};
    const fallback = row.page_key && /^[a-z0-9-]+$/.test(row.page_key)
      ? (en ? "/en" : "") + "/papers/" + row.page_key + "/" : "";
    const deepLink = (en ? meta.deep_en : meta.deep_zh) ||
      (row.page_key && (meta.deep_zh || meta.deep_en || row.url || fallback));
    const title = visible(meta.title_en, visible(meta.title, visible(row.title, visible(paper_id, "Paper"))));
    return { ...row, paper_id, title, heading: en ? "" : meta.title_zh || "",
      track: visible(meta.track || row.track), url: meta.url || row.url,
      deep: deepLink, daily: en ? meta.daily_en : meta.daily_zh,
      summary: visible(en ? meta.summary_en : meta.summary_zh || meta.summary_en),
      score: meta.score, arxiv: meta.arxiv };
  }

  function link(parent, label, href) {
    if (!href) return false;
    try {
      const url = new URL(href, location.origin);
      if (!/^https?:$/.test(url.protocol)) return false;
      element("a", label, parent).href = url.href;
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
    entry.append(template.content.cloneNode(true));
    const meta = element("small", "", entry);
    const label = row.kind === "read_history" ? text.history : text[row.kind];
    element("span", reactionLabels[row.reaction] ? label + " · " + reactionLabels[row.reaction] : label, meta);
    if (row.track) element("b", trackLabel(row.track), meta);
    if (row.score != null) element("strong", Number(row.score).toFixed(2) + " / 5", meta);
    if (row.deep) element("span", text.deep, meta);
    const date = new Date(row.time);
    if (Number.isFinite(date.getTime())) element("time", dateFormat.format(date), meta);
    const heading = element("h2", "", entry);
    if (!link(heading, row.heading || row.title, row.deep || row.arxiv || row.url || row.daily))
      heading.textContent = row.heading || row.title;
    if (row.heading && row.heading !== row.title) element("div", row.title, entry);
    if (row.body) {
      const chars = Array.from(row.body);
      element("p", chars.slice(0, 160).join("") + (chars.length > 160 ? "…" : ""), entry);
    } else if (row.summary) element("p", row.summary, entry);
    const links = element("footer", "", entry);
    link(links, text.read, row.deep);
    link(links, text.day, row.daily);
    const source = row.arxiv || row.url;
    if (source && source !== row.deep)
      link(links, /arxiv[.]org/i.test(source) ? "arXiv ↗" : text.source + " ↗", source);
  }

  let track = "", sort = "recent";
  function renderFilters(rows) {
    const group = $("#pd-tracks");
    const keys = new Set(["generative", "personalization", "retrieval", "infra", "frontier"]);
    for (const row of rows) if (row.track) keys.add(row.track);
    if (!keys.has(track)) track = "";
    for (const button of group.querySelectorAll("[data-paper-track]")) {
      if (!keys.has(button.value)) button.remove();
      else keys.delete(button.value);
    }
    for (const key of keys) {
      const button = element("button", trackLabel(key), group);
      button.dataset.paperTrack = button.value = key;
    }
    for (const button of group.children) button.setAttribute("aria-pressed", button.value === track);
    for (const button of $("#pd-sort").children) button.setAttribute("aria-pressed", button.value === sort);
  }

  function renderLibrary() {
    $("#pd-local").hidden = !!user;
    $("#pd-reader").hidden = !user;
    $("#pd-member").hidden = !!user || lane !== "comments";
    const interactions = ["bookmarks", "reactions", "comments"];
    const total = interactions.reduce((n, k) => n + state[k].length, 0);
    for (const tab of library.querySelectorAll("[data-lane]")) {
      tab.setAttribute("aria-pressed", tab.dataset.lane === lane);
      tab.querySelector("span").textContent = tab.dataset.lane === "all" ? total : state[tab.dataset.lane].length;
    }
    if (waitingForIndex) return;
    const kinds = lane === "all" ? interactions : [lane];
    const rows = kinds.flatMap(kind =>
      state[kind].map(row => {
        const time = row[stamps[kind]];
        return { ...hydrate(row), kind, time: time < 1e12 ? time * 1000 : time };
      }));
    renderFilters(rows);
    const items = $("#pd-items");
    items.replaceChildren();
    const query = $("#pd-filter").value.trim().toLowerCase();
    rows.sort((a, b) => sort === "score" ? (b.score ?? -1) - (a.score ?? -1) :
      b.time - a.time);
    for (const row of rows) {
      if (track && row.track !== track) continue;
      if (![row.heading, row.title, row.summary, row.body, reactionLabels[row.reaction], row.paper_id, row.track, trackLabel(row.track)]
          .join(" ").toLowerCase().includes(query)) continue;
      renderEntry(items, row);
    }
    const empty = $("#pd-empty");
    empty.hidden = !!items.childElementCount || !$("#pd-member").hidden;
    const message = query || track ? "none" : lane === "read_history" ? "read" : empty.dataset[lane] ? lane : "start";
    empty.querySelector("span").textContent = empty.dataset[message];
  }

  function render() {
    paintReactions();
    if (library) renderLibrary();
    const saved = new Set(state.bookmarks.map(row => row.paper_id));
    for (const card of document.querySelectorAll("[data-card][data-paper-track]")) {
      if (card.querySelector(".pd-save")) continue;
      const slot = card.querySelector(".art .k, .top, .ph, .rr-body h5, .eb .meta");
      if (slot) slot.append(template.content.cloneNode(true));
    }
    for (const button of document.querySelectorAll(".pd-save")) {
      const card = button.closest("[data-paper-track]") || deep;
      if (!card) continue;
      const active = saved.has(card.dataset.paperId);
      const label = active ? button.dataset.on : button.dataset.off;
      button.setAttribute("aria-pressed", active);
      button.setAttribute("aria-label", label);
      button.title = label;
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

  function initEditor() {
    const editor = $("#pd-editor"), details = $("#pd-details"), file = $("#pd-file");
    const { display_name: name, bio } = details.elements;
    const save = details.querySelector("[type=submit]"), error = details.querySelector("[role=alert]");
    const choices = details.querySelectorAll("[data-avatar]");
    let photo, revision = 0, loading = false, saving = false;
    function refresh() {
      const size = field => Array.from(field.value.trim()).length;
      name.previousElementSibling.textContent = size(name) + "/40";
      bio.previousElementSibling.textContent = size(bio) + "/160";
      save.disabled = saving || loading || !size(name) || size(name) > 40 || size(bio) > 160;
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
    name.value = user.display_name || "";
    bio.value = user.bio || "";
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
        location.assign($("#pd-home").href);
      } catch { error.textContent = details.dataset.error; }
      finally { saving = false; refresh(); }
    };
  }

  function openLogin() {
    if (dialog.open) return;
    $("#pd-google").href = api + "/auth/google/start?next=" +
      encodeURIComponent(location.pathname + location.search + location.hash) + "&origin=" + encodeURIComponent(location.origin);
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
        const result = await request("/auth/email/verify", { email, code: code.value });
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
    messages.textContent = "…";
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
    if (tab) { lane = tab.dataset.lane; track = ""; sort = "recent"; render(); }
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
    if (tab === "history") lane = "read_history";
    else if (Object.keys(stamps).includes(tab)) lane = tab;
    else if (tab) lane = "bookmarks";
    $("#pd-filter").oninput = render;
    library.addEventListener("click", event => {
      const button = event.target.closest("#pd-tracks button, #pd-sort button");
      if (!button) return;
      if (button.parentElement.id === "pd-tracks") track = button.value;
      else sort = button.value;
      render();
    });
  }
  document.addEventListener("pd:report", render);
  window.addEventListener("online", () => importing ? location.reload() : flush());
  window.addEventListener("storage", event => {
    if (!user && event.key === storageKey("read_history")) { state = anonymous(); render(); }
  });
  if (deep && $("#article")) {
    record(deep, "read_history");
    const dock = $(".pd-mobile-dock"), header = $(".pd-header"), end = $("#pd-rx");
    const compact = matchMedia("(max-width: 1180px)");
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
    // A failed background session check leaves anonymous browsing available.
  });
  scheduleWelcome();
})();
