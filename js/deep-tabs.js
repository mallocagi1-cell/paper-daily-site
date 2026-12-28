// Track URLs remain static, including on paginated pages. Only the date is local state.
(() => {
  const root = document.querySelector(".deep-index");
  const tabs = root.querySelector(".daily-tabs");
  const links = Array.from(tabs.children);
  const active = tabs.querySelector(".active");
  const base = new URL(links[0].href);
  const params = new URLSearchParams(location.search);
  const legacy = links.find(a => a.dataset.track && a.dataset.track === params.get("track"));
  const en = document.documentElement.lang.startsWith("en");
  const all = en ? "All dates" : "全部日期";
  const heading = root.querySelector(".dr-intro h1");
  const title = heading.textContent;
  const bar = root.querySelector(".dr-filter");
  const toggle = bar.querySelector("[aria-expanded]");
  const clear = bar.querySelector(".dr-clear");
  const panel = bar.querySelector(".date-picker-dropdown");
  const original = root.querySelector(".dr-static");
  const output = root.querySelector(".dr-results");
  const loading = root.querySelector(".dr-loading");
  let request, selected, revision = 0;

  function center() {
    const rect = active.getBoundingClientRect();
    tabs.scrollLeft += rect.left - tabs.getBoundingClientRect().left + (rect.width - tabs.clientWidth) / 2;
  }
  function close() {
    panel.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
  }
  function choose(date) {
    const url = new URL(location.href);
    if (date) url.searchParams.set("date", date);
    else url.searchParams.delete("date");
    if (url.href !== location.href) history.pushState(null, "", url);
    render();
    toggle.focus({preventScroll:true});
  }
  function index() {
    if (!request) request = fetch(new URL("index.json", base)).then(response => {
      if (!response.ok) throw Error(response.status);
      return response.json();
    }).catch(error => { request = null; throw error; });
    return request;
  }
  function button(parent, label, click) {
    const el = document.createElement("button");
    el.type = "button";
    el.textContent = label;
    el.onclick = click;
    parent.append(el);
    return el;
  }
  function failure(node, retry) {
    node.textContent = en ? "Could not load dates. " : "日期加载失败。";
    button(node, en ? "Retry" : "重试", retry);
  }
  async function open() {
    toggle.setAttribute("aria-expanded", "true");
    panel.hidden = false;
    panel.replaceChildren(loading.content.cloneNode(true));
    let days;
    try { days = (await index()).days; }
    catch { failure(panel, open); return; }
    const dates = Object.keys(days).sort().reverse();
    panel.innerHTML = '<form class="date-picker-jump"><input type="date" required><button></button></form><div class="date-picker-list"></div>';
    const input = panel.querySelector("input");
    input.setAttribute("aria-label", en ? "Jump to date" : "跳转日期");
    input.min = dates[dates.length - 1] || "";
    input.max = dates[0] || "";
    input.value = selected;
    panel.querySelector("button").textContent = en ? "Go" : "跳转";
    input.form.onsubmit = event => {
      event.preventDefault();
      const distance = date => Math.abs(Date.parse(date) - input.valueAsNumber);
      choose(dates.reduce((a,b) => distance(a) <= distance(b) ? a : b));
    };
    input.disabled = input.form.querySelector("button").disabled = !dates.length;
    const list = panel.querySelector(".date-picker-list");
    for (const date of ["", ...dates]) {
      const item = button(list, date || all, () => choose(date));
      item.className = "date-picker-item";
      if (selected === date) item.classList.add("active");
      if (date) {
        const count = days[date].length;
        const span = document.createElement("span");
        span.textContent = en ? count + (count === 1 ? " dive" : " dives") : count + " 篇";
        item.append(span);
      }
    }
    panel.scrollTop = 0;
  }
  async function render() {
    close();
    const version = ++revision;
    const date = new URLSearchParams(location.search).get("date") || "";
    selected = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "";
    toggle.textContent = (selected || all) + " ▾";
    clear.hidden = !selected;
    for (const link of links) link.search = selected ? "?date=" + selected : "";
    heading.textContent = selected ? bar.dataset.filtered : title;
    root.querySelector(".dr-summary").hidden = !!selected;
    original.hidden = !!selected;
    output.hidden = !selected;
    output.replaceChildren();
    if (!selected) return;
    output.append(loading.content.cloneNode(true));
    let data;
    try { data = await index(); }
    catch { if (version === revision) failure(output, render); return; }
    if (version !== revision) return;
    const track = active.dataset.track;
    const rows = (data.days[selected] || []).filter(row => !track || row.track === track);
    if (!rows.length) {
      output.innerHTML = '<div class="empty-state"></div>';
      const empty = output.firstChild;
      empty.textContent = en ? "No deep dives for this selection." : "当前筛选下暂无深度解读。";
      empty.append(document.createElement("br"));
      button(empty, en ? "View all dates" : "查看全部日期", () => choose(""));
      if (track) button(empty, en ? "View all tracks" : "查看全部赛道", () => links[0].click());
      return;
    }
    const count = rows.length + (en ? (rows.length === 1 ? " dive" : " dives") : " 篇");
    output.innerHTML = '<section class="dr-date-group" data-date="' + selected +
      '"><h2 class="dr-day"><time>' + selected + '</time> <span>' + count + '</span></h2>' +
      rows.map(row => data.template.replace(/\{(\w+)\}/g, (_, field) => row[field] ?? data.common[field])).join("") +
      '</section>';
    document.dispatchEvent(new Event("pd:report"));
  }
  if (legacy) {
    legacy.search = params.has("date") ? "?date=" + encodeURIComponent(params.get("date")) : "";
    location.replace(legacy.href + location.hash);
    return;
  }
  bar.hidden = false;
  toggle.onclick = () => panel.hidden ? open() : close();
  clear.onclick = () => choose("");
  document.addEventListener("click", e => { if (!bar.contains(e.target)) close(); });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && !panel.hidden) { close(); toggle.focus(); }
  });
  window.addEventListener("popstate", render);
  render();
  center();
  document.fonts.ready.then(center);

  const mobile = matchMedia("(max-width:720px)");
  const reduced = matchMedia("(prefers-reduced-motion:reduce)");
  function blocked() {
    return !panel.hidden || Array.from(document.querySelectorAll(
      '#pk,#kh,#ct-pop,#pd-menu,#pd-notices,dialog[open],[role="dialog"],[aria-modal="true"],.date-picker-dropdown'
    )).some(el => !el.hidden && el.getClientRects().length && getComputedStyle(el).visibility === "visible");
  }
  function reserved(target) {
    if (target.closest(".daily-tabs,.mobile-nav,.dr-filter,button,pre,code,table,.diagram,.mermaid,input,textarea,select,[contenteditable]")) return true;
    for (let el = target; el; el = el.parentElement) {
      if (el.scrollWidth > el.clientWidth + 4 && /^(auto|scroll)$/.test(getComputedStyle(el).overflowX)) return true;
    }
    return false;
  }
  let gesture, swipeTarget, suppressUntil = 0;
  function reset() {
    document.removeEventListener("touchmove", move, true);
    if (gesture && gesture.body.style.transform) {
      const body = gesture.body;
      if (!reduced.matches) body.animate([{transform:body.style.transform}, {transform:"none"}],
        {duration:180, easing:"ease-out"});
      body.style.transform = "";
    }
    gesture = null;
  }
  function move(event) {
    const s = gesture;
    const touch = event.touches[0];
    if (event.touches.length !== 1 || !mobile.matches || blocked()) return reset();
    const dx = touch.clientX - s.x, dy = touch.clientY - s.y;
    if (!s.locked) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 10) return;
      if (Math.abs(dx) < Math.abs(dy) * 1.4) return reset();
      s.locked = true;
    }
    if (event.cancelable) event.preventDefault();
    s.target = dx < 0 ? active.nextElementSibling : active.previousElementSibling;
    if (!reduced.matches) s.body.style.transform = "translateX(" + dx * (s.target ? .68 : .2) + "px)";
  }
  document.addEventListener("touchstart", event => {
    reset();
    suppressUntil = 0;
    if (!mobile.matches || event.touches.length !== 1 || blocked() || reserved(event.target)) return;
    const t = event.touches[0];
    if (t.clientX < 24 || t.clientX > innerWidth - 24) return;
    gesture = {x:t.clientX, y:t.clientY, start:event.timeStamp, body:selected ? output : original};
    document.addEventListener("touchmove", move, {passive:false, capture:true});
  }, {passive:true, capture:true});
  document.addEventListener("touchcancel", reset);
  document.addEventListener("touchend", event => {
    const s = gesture;
    reset();
    if (!s || !s.locked || blocked() || event.touches.length || event.changedTouches.length !== 1 || !getSelection().isCollapsed) return;
    suppressUntil = performance.now() + 450;
    const t = event.changedTouches[0];
    const dx = t.clientX - s.x;
    const flick = Math.abs(dx) >= 40 && Math.abs(dx) / Math.max(1, event.timeStamp - s.start) >= .35;
    if ((Math.abs(dx) > innerWidth * .3 || flick) && Math.abs(dx) > Math.abs(t.clientY - s.y) * 1.4 &&
        s.target && s.target === (dx < 0 ? active.nextElementSibling : active.previousElementSibling)) {
      swipeTarget = s.target;
      try { swipeTarget.click(); } finally { swipeTarget = null; }
    }
  });
  document.addEventListener("click", event => {
    if (event.detail && event.sourceCapabilities?.firesTouchEvents !== false && performance.now() < suppressUntil) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  let width = innerWidth;
  window.addEventListener("resize", () => {
    if (innerWidth === width) return;
    width = innerWidth;
    reset();
    center();
  });
  tabs.addEventListener("click", e => {
    const link = e.target.closest("a");
    if (!link || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || link.href === location.href) return;
    if (link.matches(".track-tab:not(.active)")) {
      window.pdTrack?.("track_switch", { detail: link === swipeTarget ? "swipe" : "click", track: link.dataset.track || "all" });
    }
    ++revision;
    original.hidden = true;
    output.hidden = false;
    output.replaceChildren(loading.content.cloneNode(true));
  });
  window.addEventListener("pageshow", e => { if (e.persisted) render(); });
})();
