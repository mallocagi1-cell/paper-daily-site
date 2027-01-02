// Bundled only into the two private shells. No public session hint or event collector.
function privateAccount(api, zhTitle, enTitle) {
  const $ = selector => document.querySelector(selector);
  const notice = $("#notice");
  let lang = new URLSearchParams(location.search).get("lang");
  // A Chinese console link has no query parameter, even after a previous English visit.
  if (!lang && $("#pd-admin") && document.referrer.startsWith(location.origin + "/")) {
    const source = new URL(document.referrer);
    if (!source.pathname.startsWith("/en/") && source.searchParams.get("lang") !== "en") lang = "zh";
  }
  try { lang ||= localStorage.getItem("pd-lang"); } catch { /* Storage may be disabled. */ }
  const en = lang === "en" || (!lang && document.referrer.startsWith(location.origin + "/en/"));
  const tr = (zh, english) => en ? english : zh;
  document.documentElement.lang = tr("zh-CN", "en");
  $("main h1").textContent = tr(zhTitle, enTitle);
  document.title = $("main h1").textContent + " · Paper Daily";
  if (en) {
    document.body.classList.add("lang-en");
    const template = $("#private-en").content;
    $(".pd-admin-nav")?.replaceWith(template.querySelector(".pd-admin-nav"));
    $(".navwrap").replaceWith(template.querySelector(".navwrap"));
    $(".mobile-nav").replaceWith(template.querySelector(".mobile-nav"));
    $(".site-foot").replaceWith(template.querySelector(".site-foot"));
  }
  $("#private-en").remove();
  document.body.classList.add("locale-ready");
  const profile = $("#pd-profile"), menu = $("#pd-menu"), login = $(".pd-account [data-login]");
  const loginURL = api + "/auth/google/start?" + new URLSearchParams({ origin: location.origin, next: location.pathname });
  login.removeAttribute("aria-haspopup");
  login.onclick = () => location.assign(loginURL);
  function showMenu(open) {
    profile.setAttribute("aria-expanded", String(open));
    menu.hidden = !open;
  }
  profile.onclick = () => showMenu(menu.hidden);
  document.addEventListener("click", e => { if (!e.target.closest(".pd-account")) showMenu(false); });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && !menu.hidden) { showMenu(false); profile.focus(); }
  });
  $("#pd-logout").onclick = async () => {
    try {
      const response = await fetch(api + "/auth/logout", { method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" }, body: "{}" });
      if (!response.ok && response.status !== 401) throw new Error();
      display(null);
      location.reload();
    } catch {
      showMenu(false);
      notice.textContent = tr("退出失败，请重试。", "Sign out failed. Please retry.");
    }
  };

  let session;
  function display(user, admin = false) {
    session = { id: user?.id, admin };
    showMenu(false);
    const items = $("#pd-admin-items");
    const nav = $(".pd-admin-nav");
    if (nav && (!user || admin !== true)) nav.hidden = true;
    items.replaceChildren();
    if (user && admin === true) items.append($("#pd-admin-menu").content.cloneNode(true));
    const name = user?.display_name || user?.name || user?.email || user?.id || "";
    $("#pd-profile span").textContent = $("#pd-identity strong").textContent = name;
    $("#pd-profile b").textContent = $("#pd-identity b").textContent = Array.from(name)[0] || "";
    $("#pd-identity small").textContent = user?.email || "";
    profile.setAttribute("aria-label", name);
    login.hidden = !!user;
    profile.hidden = !user;
    document.body.classList.add("session-ready");
  }
  // A different tab can change accounts while a private form is open.
  window.addEventListener("focus", async () => {
    const current = session;
    if (!current) return;
    try {
      const response = await fetch(api + "/me", { credentials: "include", cache: "no-store" });
      if (!response.ok && ![401, 403].includes(response.status)) return;
      const user = response.ok ? (await response.json()).user : null;
      if (session === current &&
          (user?.id !== current.id || (user?.is_admin === true) !== current.admin)) {
        display(null);
        location.reload();
      }
    } catch { /* Retry on the next focus. */ }
  });
  window.addEventListener("pageshow", event => {
    if (event.persisted) {
      display(null);
      location.reload();
    }
  });
  return { display, loginURL, tr, en };
}

(() => {
  "use strict";
  const base = (window.PD_API || document.currentScript?.dataset.api || document.body.dataset.api ||
    document.documentElement.dataset.api || "https://api.paper-daily.com/v1").replace(/\/$/, "");
  const api = base.endsWith("/v1") ? base : base + "/v1";
  const { display, tr, en } = privateAccount(api, "管理后台", "Admin");
  const root = document.querySelector("#pd-admin");
  let viewer;
  const nav = root.querySelector("nav"), panel = root.querySelector("#panel");
  const notice = root.querySelector("#notice");
  const usd = n => "$" + Number(n).toFixed(6);
  const time = value => value
    ? new Date(value).toLocaleString(en ? "en-GB" : "zh-CN", { timeZone: "Asia/Shanghai" }) + " UTC+8"
    : tr("长期", "Permanent");
  const tiers = ["free", "pro", "admin"], statuses = ["active", "limited", "suspended"];
  function el(tag, ...children) {
    const node = document.createElement(tag);
    node.append(...children);
    return node;
  }
  function box(title, ...children) {
    return el("section", el("h2", title), ...children);
  }
  function group(cls, ...children) {
    const node = el("div", ...children);
    node.className = cls;
    return node;
  }
  function table(headings, rows) {
    const row = (tag, cells) => el("tr", ...cells.map(c => el(tag, c ?? "—")));
    const result = el("table", el("thead", row("th", headings)), el("tbody", ...rows.map(r => row("td", r))));
    return rows.length ? result : el("p", tr("暂无记录", "No records"));
  }
  async function run(task) {
    notice.textContent = "";
    const controls = [...root.querySelectorAll("button")];
    controls.forEach(b => b.disabled = true);
    try {
      await task();
    } catch (error) {
      if ([401, 403].includes(error.status)) {
        nav.hidden = true;
        if (error.status === 401) viewer = null;
        display(viewer);
        const link = el("a", tr("返回首页登录", "Return home to sign in"));
        link.href = en ? "/en/" : "/";
        panel.replaceChildren(box(error.status === 401 ? tr("请先登录", "Sign in first") : tr("无访问权限", "Access denied"), tr("此页仅限管理员。", "Administrators only."), el("p", link)));
        notice.textContent = "";
      } else {
        notice.textContent = error.status === 409 ? tr("余额不足，操作未执行。", "Insufficient balance. No changes made.") : tr("操作失败，请检查输入或稍后重试。", "Check your input or try again later.");
        notice.scrollIntoView();
      }
    } finally {
      controls.forEach(b => b.disabled = false);
    }
  }
  async function request(path, data) {
    const response = await fetch(api + "/admin/" + path, { credentials: "include", cache: "no-store",
      ...(data && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }) });
    if (!response.ok) throw response;
    return response.json();
  }
  function button(label, action, selected) {
    const b = el("button", label);
    b.type = "button";
    if (selected !== undefined) b.setAttribute("aria-pressed", String(selected));
    b.onclick = () => run(action);
    return b;
  }
  function form(fields, submit, action) {
    const f = el("form");
    for (const [name, label, type, value, min, max] of fields) {
      const input = el(Array.isArray(type) ? "select" : "input");
      input.name = name;
      if (Array.isArray(type)) {
        for (const option of type) input.add(new Option(option || tr("不变更", "No change"), option));
      } else input.type = type;
      if (value != null) input.value = value;
      if (min != null) input.min = min;
      if (max != null) input.max = max;
      if (type === "number" && name !== "daily_free_override") input.required = true;
      f.append(el("label", label, input));
    }
    f.append(el("button", submit));
    f.onsubmit = event => {
      event.preventDefault();
      if (f.querySelector("button").disabled) return;
      const data = {};
      for (const input of f.elements) {
        if (!input.name) continue;
        const v = input.value.trim();
        data[input.name] = input.type === "number" ? (v ? Number(v) : null) :
          input.type === "datetime-local" ? (v ? new Date(v).toISOString() : null) :
          input.type === "select-one" ? v || null : v;
      }
      run(() => action(data));
    };
    return f;
  }

  async function overview() {
    const { today, period, circuit, top_users, top_users_by_cost, top_papers, daily } = await request("overview?days=7");
    const stats = (label, s) => box(label, el("strong", s.calls), tr(" 次问答 · ", " calls · ") + s.active_users + tr(" 人", " users"),
      el("p", tr("输入 / 输出 Token　", "Input / output tokens  ") + s.prompt_tokens + " / " + s.output_tokens), tr("预估成本　", "Estimated cost  ") + usd(s.est_cost_usd));
    function meter(label, value, cap, format) {
      const bar = el("progress");
      bar.max = cap || 1;
      bar.value = cap ? value : 1;
      return el("label", label + "　" + format(value) + " / " + format(cap), bar);
    }
    const ranking = rows => table([tr("用户", "User"), tr("次数", "Calls"), tr("预估成本", "Estimated cost")], rows.map(r => [r.email || r.user_id, r.calls, usd(r.est_cost_usd)]));
    const leaders = box(tr("用户前十", "Top 10 users"), ranking(top_users));
    function sort(rows) { leaders.lastChild.replaceWith(ranking(rows)); }
    leaders.insertBefore(group("row", button(tr("按次数", "By calls"), () => sort(top_users)),
      button(tr("按成本", "By cost"), () => sort(top_users_by_cost))), leaders.lastChild);
    panel.replaceChildren(group("grid", stats(tr("今日", "Today"), today), stats(tr("近 7 天", "Last 7 days"), period)),
      box(tr("全站日额度 · ", "Daily site quota · ") + (circuit.open ? tr("已熔断", "Paused") : tr("正常", "Active")),
        group("grid", meter(tr("调用次数", "Calls"), today.calls, circuit.call_cap, String),
          meter(tr("预估成本", "Estimated cost"), today.est_cost_usd, circuit.cost_cap_usd, usd))),
      group("grid", leaders, box(tr("论文前十", "Top 10 papers"), table([tr("论文", "Paper"), tr("问答次数", "Calls")], top_papers.map(p => [p.slug, p.calls])))),
      box(tr("每日用量", "Daily usage"), table([tr("日期", "Date"), tr("次数", "Calls"), tr("人数", "Users"), tr("预估成本", "Estimated cost")], daily.map(d =>
        [d.day_key, d.calls, d.active_users, usd(d.est_cost_usd)]))));
  }

  function userCard(user) {
    const path = "users/" + encodeURIComponent(user.id) + "/";
    const card = box(user.email || user.id), details = el("div");
    async function change(route, values) {
      if (values.tier === "admin" && !confirm(tr("授予此账号全部管理权限？", "Grant full administrator access to this account?"))) return;
      const { account } = await request(path + route, values);
      if (user.id === viewer.id && account.effective_tier !== "admin") {
        display(viewer);
        location.reload();
        return;
      }
      card.replaceWith(userCard({ ...user, ...account }));
      notice.textContent = tr("账户已更新。", "Account updated.");
    }
    async function inspect() {
      if (details.childElementCount) return details.replaceChildren();
      const { ledger, usage_logs } = await request(path + "ledger");
      details.append(el("h3", tr("积分明细", "Credit ledger")), table([tr("时间 / 备注", "Time / note"), tr("原因", "Reason"), tr("变动", "Change"), tr("余额", "Balance")], ledger.map(l =>
        [time(l.created_at) + " " + (l.meta_json || l.ref_id || ""), l.reason, l.delta, l.balance_after])),
        el("h3", tr("问答记录", "Q&A history")), table([tr("论文 / 时间", "Paper / time"), tr("状态 / 计费", "Status / charge"), tr("模型 / Token", "Model / tokens"), tr("预估成本", "Estimated cost")], usage_logs.map(l =>
          [l.slug + " · " + time(l.created_at), l.status + " / " + l.charge_type,
            (l.model || "—") + " · " + l.prompt_tokens + "/" + l.output_tokens, usd(l.est_cost_usd)])));
    }
    const expiry = user.tier_expires_at && new Date(user.tier_expires_at);
    const local = expiry && new Date(+expiry - expiry.getTimezoneOffset() * 60000).toISOString().slice(0,16);
    card.append(el("small", user.id), el("p", user.effective_tier + tr(" · 到期 ", " · Expires ") + time(user.tier_expires_at) +
      tr(" · 积分 ", " · Credits ") + user.balance + tr(" · 今日免费已用 ", " · Free calls today ") + user.daily_free_used + "/" + (user.daily_free_limit ?? "∞") +
      tr(" · 累计问答 ", " · Total calls ") + user.total_calls),
      group("row", ...tiers.map(tier => button(tier, () => change("tier", { tier, tier_expires_at: null }), user.tier === tier))),
      group("row", ...statuses.map((status, i) => button([tr("正常", "Active"),tr("限制", "Limited"),tr("暂停", "Suspended")][i],
        () => change("tier", { status }), status === user.status))),
      form([["daily_free_override",tr("每日免费（空为默认）", "Daily free calls (blank for default)"),"number",user.daily_free_override,0],
        ["tier_expires_at",tr("到期（本地时间）", "Expires (local time)"),"datetime-local",local]], tr("保存设置", "Save settings"), v => change("tier", v)),
      form([["delta",tr("积分变动（可填负数）", "Credit change (may be negative)"),"number"],["note",tr("备注", "Note"),"text"]], tr("调整积分", "Adjust credits"), v => change("credits", v)),
      button(tr("查看 / 收起明细", "Toggle details"), inspect), details);
    return card;
  }
  async function users({ q = "" } = {}) {
    const result = await request("users?limit=50&q=" + encodeURIComponent(q));
    panel.replaceChildren(form([["q",tr("邮箱或用户 ID", "Email or user ID"),"search",q]], tr("搜索", "Search"), users),
      ...result.users.map(userCard));
    if (!result.users.length) panel.append(tr("没有匹配的用户", "No matching users"));
  }

  async function promos() {
    const list = el("div"), output = el("div");
    async function refresh() {
      const data = await request("promos");
      list.replaceChildren(table([tr("兑换码 / 备注", "Code / note"), tr("奖励", "Reward"), tr("已用 / 上限", "Used / limit"), tr("到期", "Expires")], data.promos.map(p =>
        [p.code + " " + (p.note || ""), p.grant_credits + tr(" 积分 ", " credits ") + (p.grant_tier ?
          p.grant_tier + " " + (p.grant_days ? p.grant_days + tr(" 天", " days") : tr("长期", "Permanent")) : ""),
          p.used_count + " / " + p.max_uses, time(p.expires_at)])));
    }
    const create = form([["count",tr("数量", "Quantity"),"number",1,1,50],["prefix",tr("前缀", "Prefix"),"text"],
      ["grant_credits",tr("积分", "Credits"),"number",20,0],["grant_tier",tr("等级", "Tier"),["",...tiers]],
      ["grant_days",tr("天数（0 为长期）", "Days (0 for permanent)"),"number",0,0],["max_uses",tr("使用上限", "Usage limit"),"number",1,1],
      ["expires_at",tr("截止（本地时间）", "Expires (local time)"),"datetime-local"],["note",tr("备注", "Note"),"text"]], tr("生成兑换码", "Generate codes"), async values => {
      if (values.grant_tier === "admin" && !confirm(tr("兑换者将获得全部管理权限。继续？", "Anyone redeeming this code will get full admin access. Continue?"))) return;
      const result = await request("promos", values);
      const codes = el("textarea");
      codes.readOnly = true;
      codes.setAttribute("aria-label", tr("新兑换码", "New codes"));
      codes.value = result.promos.map(p => p.code).join("\n");
      output.replaceChildren(codes, button(tr("复制全部", "Copy all"), async () => {
        codes.select();
        await navigator.clipboard.writeText(codes.value);
        notice.textContent = tr("已复制全部兑换码。", "All codes copied.");
      }));
      await refresh();
    });
    await refresh();
    panel.replaceChildren(box(tr("批量生成", "Generate codes"), create, output), box(tr("已有兑换码", "Existing codes"), list));
  }
  // Real links keep direct URLs, modified clicks and browser history in sync.
  const tab = new URLSearchParams(location.search).get("tab");
  const section = tab === "users" || tab === "promos" ? tab : "overview";
  const current = nav.querySelector('[data-section="' + section + '"]');
  current.setAttribute("aria-current", "page");
  if (section !== "overview") {
    for (const link of document.querySelectorAll(".lang-sw a[data-pd-lang]")) {
      const target = new URL(link.href);
      target.searchParams.set("tab", section);
      link.href = target;
    }
  }
  nav.onkeydown = event => {
    if (event.key === " " && event.target.matches("a")) {
      event.preventDefault();
      if (!event.repeat) event.target.click();
    }
  };
  run(async () => {
    notice.textContent = tr("正在验证权限…", "Checking permissions…");
    const response = await fetch(api + "/me", { credentials: "include", cache: "no-store" });
    if (!response.ok) throw response;
    viewer = (await response.json()).user;
    if (viewer?.is_admin !== true) throw new Response(null, { status: viewer ? 403 : 401 });
    display(viewer, true);
    nav.hidden = false;
    const bounds = nav.getBoundingClientRect();
    const active = current.getBoundingClientRect();
    if (active.right > bounds.right) nav.scrollLeft += Math.ceil(active.right - bounds.right);
    else if (active.left < bounds.left) nav.scrollLeft -= Math.ceil(bounds.left - active.left);
    notice.textContent = tr("正在加载…", "Loading…");
    await { overview, users, promos }[section]();
    notice.textContent = "";
  });
})();

if (document.documentElement.lang === "en") {

(function(){
  var root=document.documentElement;
  function label(){var b=document.getElementById('theme-toggle');if(!b)return;var d=root.getAttribute('data-theme')==='dark';
    b.innerHTML=(d?'&#9681;':'&#9680;')+'<span class="tg-l"> '+(d?'Light':'Dark')+'</span>';b.setAttribute('aria-pressed',d?'true':'false');}
  function set(t,store){root.setAttribute('data-theme',t);if(store){try{localStorage.setItem('pd-theme',t)}catch(e){}}label();}
  document.addEventListener('click',function(ev){var b=ev.target&&ev.target.closest&&ev.target.closest('#theme-toggle');
    if(b)set(root.getAttribute('data-theme')==='dark'?'light':'dark',true);});
  try{matchMedia('(prefers-color-scheme: dark)').addEventListener('change',function(e){
    var s=null;try{s=localStorage.getItem('pd-theme')}catch(x){}if(s!=='light'&&s!=='dark')set(e.matches?'dark':'light',false);});}catch(e){}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',label);else label();
})();
} else {

(function(){
  var root=document.documentElement;
  function label(){var b=document.getElementById('theme-toggle');if(!b)return;var d=root.getAttribute('data-theme')==='dark';
    b.innerHTML=(d?'&#9681;':'&#9680;')+'<span class="tg-l"> '+(d?'浅色模式':'深色模式')+'</span>';b.setAttribute('aria-pressed',d?'true':'false');}
  function set(t,store){root.setAttribute('data-theme',t);if(store){try{localStorage.setItem('pd-theme',t)}catch(e){}}label();}
  document.addEventListener('click',function(ev){var b=ev.target&&ev.target.closest&&ev.target.closest('#theme-toggle');
    if(b)set(root.getAttribute('data-theme')==='dark'?'light':'dark',true);});
  try{matchMedia('(prefers-color-scheme: dark)').addEventListener('change',function(e){
    var s=null;try{s=localStorage.getItem('pd-theme')}catch(x){}if(s!=='light'&&s!=='dark')set(e.matches?'dark':'light',false);});}catch(e){}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',label);else label();
})();
}
/* Paper Daily site search (2026-10-26, direction A). One static, client-side script loaded on every page:
   (1) a shared engine over the month-sharded JSON index built by site_build/src/search_index.py (substring
       matching on NFKC + lower-cased text, so Chinese works without segmentation; AND of terms; ranking =
       title hits, then date desc, score, track order; one result per paper);
   (2) the ⌘K / Ctrl+K / "/" search overlay opened from the nav pill (#nav-search) — DOM and index are only
       created/fetched on first open; a full-screen sheet on mobile;
   (3) the full results page app (/search/, /en/search/; only when #sq-app exists), whose state lives
       in URL params: q, range (7|30|90|all), from, to (YYYY-MM-DD), deep=1, track=<slug>. */
(function () {
  "use strict";
  if (window.__pdSearch) return;
  window.__pdSearch = 1;
  var me = document.currentScript, src = (me && me.src) || "";
  var ROOT = src ? new URL("../", src).href : "/";
  var EN = /^en/i.test(document.documentElement.getAttribute("lang") || "");
  var LROOT = ROOT + (EN ? "en/" : "");
  var MAC = /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent || "");
  function TR(zh, en) { return EN ? en : zh; }
  var $ = function (id) { return document.getElementById(id); };
  var app = $("sq-app");

  // Shared by the SPA and static pages. Keep the footer controls themselves
  // so theme handlers and the SPA's changing language URL follow them.
  var desktop = matchMedia("(width > 720px)");
  const bookPath = "M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14";
  function setupRail() {
    var nav = document.querySelector(".navwrap .nav");
    var footer = document.querySelector(".site-foot .sf-tools");
    if (!nav || !footer) return;
    // Immersive articles keep the theme toggle in the footer and language in the action row.
    if (document.querySelector("article.deep-read-article") && document.querySelector(".reader-actions")) {
      document.addEventListener("pd-reader-change", setupRail, {once:true});
      return;
    }
    var root = document.documentElement;
    var toggle = nav.querySelector(".rail-toggle");
    if (!toggle) return;
    function setCollapsed(collapsed) {
      if (collapsed) root.dataset.rail = "collapsed";
      else delete root.dataset.rail;
      toggle.title = collapsed ? toggle.dataset.expand : toggle.dataset.collapse;
      toggle.setAttribute("aria-label", toggle.title);
      toggle.setAttribute("aria-expanded", String(!collapsed));
    }
    setCollapsed(root.dataset.rail === "collapsed");
    toggle.disabled = false;
    toggle.addEventListener("click", function () {
      var collapsed = root.dataset.rail !== "collapsed";
      setCollapsed(collapsed);
      try { localStorage.setItem("pd-rail", collapsed ? "collapsed" : "expanded"); } catch (e) {}
    });
    window.addEventListener("storage", function (event) {
      if (event.key === "pd-rail" || event.key === null) setCollapsed(event.newValue === "collapsed");
    });
    nav.querySelectorAll(".hl a, .rail-library, [data-login]").forEach(function (link) {
      link.title = link.textContent.trim();
    });

    var tools = document.createElement("div");
    tools.className = "rail-tools";
    var language = footer.querySelector(".lang-sw"), theme = $("theme-toggle");
    function placeTools() {
      if (document.querySelector(".reader-actions")) {
        $("nav-rss").before(theme);
        return;
      }
      if (desktop.matches) {
        tools.append(language, theme);
        nav.append(tools);
      } else if (tools.parentNode) {
        $("nav-rss").before(language, theme);
        tools.remove();
      }
    }
    placeTools();
    desktop.addEventListener("change", placeTools);
    document.addEventListener("pd-reader-change", placeTools);

    // Reuse the bottom tabs' line art.
    document.querySelectorAll(".mobile-nav [data-tab]").forEach(function (tab) {
      var key = tab.dataset.tab;
      var link = key === "library" ? nav.querySelector(".rail-library") : $(key === "deep" ? "nav-deep-readings" : "nav-" + key);
      link.prepend(tab.querySelector("svg").cloneNode(true));
    });
  }
  setupRail();

  function setupFloatingNav(bar) {
    const tabs = bar.querySelector(".mobile-tabs");
    const button = bar.querySelector(".mobile-expand");
    const icon = button.querySelector("path");
    function updateIcon() {
      const current = tabs.querySelector("[aria-current] path");
      let path = tabs.querySelector("path").getAttribute("d");
      if (current) path = current.getAttribute("d");
      else if (/\/(deep-readings|papers)\//.test(location.pathname)) path = bookPath;
      else if (app || location.pathname.includes("/search/")) path = "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6";
      icon.setAttribute("d", path);
    }
    new MutationObserver(updateIcon).observe(tabs, {subtree:true, attributeFilter:["aria-current"]});
    updateIcon();

    // Track distance from the last turning point, ignoring elastic overscroll.
    let anchor = window.scrollY;
    function setCollapsed(collapsed, y) {
      anchor = y;
      if (tabs.inert === collapsed) return;
      tabs.inert = collapsed;
      button.inert = !collapsed;
      bar.classList.toggle("is-collapsed", collapsed);
    }
    function onScroll() {
      if (desktop.matches) return;
      const max = document.documentElement.scrollHeight - innerHeight;
      const y = Math.max(0, Math.min(max, window.scrollY));
      if (max <= 144 || y <= 48 || y >= max - 2) {
        setCollapsed(false, y <= 48 ? 0 : y);
      } else if (tabs.inert) {
        anchor = Math.max(anchor, y);
        if (anchor - y >= 20) setCollapsed(false, y);
      } else {
        anchor = Math.min(anchor, y);
        if (y - anchor >= 72) setCollapsed(true, y);
      }
    }
    button.addEventListener("click", event => {
      setCollapsed(false, window.scrollY);
      if (!event.detail) (tabs.querySelector("[aria-current]") || tabs.querySelector("a")).focus({preventScroll:true});
    });
    window.addEventListener("scroll", onScroll, {passive:true});
    desktop.addEventListener("change", () => setCollapsed(false, window.scrollY));
    window.addEventListener("resize", onScroll);
    new ResizeObserver(onScroll).observe(document.body);
  }

  function setupMobileTabs() {
    const bar = document.querySelector(".mobile-nav");
    if (!bar) return;
    setupFloatingNav(bar);
    const links = Array.from(bar.querySelectorAll("a[data-tab]"));
    const initial = bar.querySelector("[aria-current]");
    function select(tab, optimistic = false) {
      // Keep the same speculation candidates until navigation commits. Removing the
      // destination from the rule cancels an in-flight Chromium prefetch.
      const current = bar.querySelector("[data-departing]") || bar.querySelector("[aria-current]");
      for (const link of links) {
        link.toggleAttribute("data-departing", optimistic && link === current);
        link.toggleAttribute("data-pending", optimistic && link === tab);
        if (link === tab) link.setAttribute("aria-current", "page");
        else link.removeAttribute("aria-current");
      }
    }
    // A cached SPA document can have moved between daily, weekly and archive.
    function restore() {
      const path = location.pathname.replace(/^\/(en\/)?/, "").replace(/index\.html$/, "");
      if (!path || /^\d{4}-\d{2}-\d{2}\//.test(path)) select(links.find(a => a.dataset.tab === "reports"));
      else if (path.startsWith("weekly/")) select(links.find(a => a.dataset.tab === "weekly"));
      else select(path === "archive/" ? null : initial);
    }
    let pressed = null, rollback;
    function clearPress() {
      clearTimeout(rollback);
      if (pressed) pressed.removeAttribute("data-pressed");
      pressed = null;
    }
    function cancel() {
      if (!pressed) return;
      const link = pressed;
      clearPress();
      restore();
      // A cancelled gesture must immediately clear the dimmed press feedback.
      for (const animation of link.getAnimations()) {
        if (animation.transitionProperty === "opacity") animation.finish();
      }
    }
    function plainActivation(event, link) {
      return link && !event.defaultPrevented && !event.metaKey && !event.ctrlKey &&
        !event.shiftKey && !event.altKey && (!link.target || link.target === "_self") &&
        !link.hasAttribute("download") && (event.touches || event.button === 0);
    }
    function press(event) {
      const link = event.target.closest("a[data-tab]");
      if (event.isPrimary === false || (event.touches && event.touches.length > 1)) return cancel();
      if (!plainActivation(event, link) || (pressed === link && link.hasAttribute("data-pressed"))) return;
      cancel();
      warm(link);
      pressed = link;
      link.setAttribute("data-pressed", "");
      if (!link.hasAttribute("aria-current")) select(link, true);
    }
    function move(event) {
      if (!pressed) return;
      // Touch pointers stay captured by the original link even when dragged away.
      const point = event.touches ? event.touches[0] : event;
      if (!point || !pressed.contains(document.elementFromPoint(point.clientX, point.clientY))) cancel();
    }
    function release() {
      if (!pressed) return;
      pressed.removeAttribute("data-pressed");
      clearTimeout(rollback);
      rollback = setTimeout(cancel, 400); // Allow a delayed compatibility click.
    }
    bar.addEventListener("pointerdown", press, {passive: true});
    bar.addEventListener("touchstart", press, {passive: true});
    document.addEventListener("touchstart", event => {
      if (event.touches.length > 1) cancel();
    }, {passive: true, capture: true});
    for (const type of ["pointermove", "touchmove"]) document.addEventListener(type, move, {passive: true});
    for (const type of ["pointerup", "touchend"]) document.addEventListener(type, release, {passive: true});
    for (const type of ["pointercancel", "touchcancel", "contextmenu", "scroll"]) {
      document.addEventListener(type, cancel, {passive: true, capture: true});
    }
    window.addEventListener("pageshow", () => { clearPress(); restore(); });

    // Keyboard activation has no preceding press. Let the browser and pages.js route all clicks.
    bar.addEventListener("click", event => {
      const link = event.target.closest("a[data-tab]");
      if (!plainActivation(event, link)) return cancel();
      clearPress();
      if (!link.hasAttribute("aria-current")) select(link, true);
      // A prevented SPA click may already have changed the URL.
      requestAnimationFrame(() => { if (event.defaultPrevented && !pressed) restore(); });
    });

    // Moderate document rules already warm links on pointerdown.
    const nativePrefetch = HTMLScriptElement.supports && HTMLScriptElement.supports("speculationrules");
    const warmed = new Set();
    function warm(link) {
      const net = navigator.connection;
      if (nativePrefetch || link.hasAttribute("aria-current") || link.hasAttribute("data-departing") ||
          link.origin !== location.origin || warmed.has(link.href) ||
          (net && (net.saveData || /2g$/.test(net.effectiveType)))) return;
      warmed.add(link.href);
      fetch(link.href, {credentials: "same-origin"}).catch(() => warmed.delete(link.href));
    }
    if (nativePrefetch) return;
    window.addEventListener("load", () => {
      function idle() { if (bar.offsetWidth) links.forEach(warm); }
      if (window.requestIdleCallback) window.requestIdleCallback(idle);
      else setTimeout(idle, 200);
    }, {once: true});
  }
  setupMobileTabs();

  // ------------------------------------------------------------------ engine
  function norm(s) { s = String(s || ""); try { s = s.normalize("NFKC"); } catch (e) { /* old browsers */ } return s.toLowerCase(); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function isDate(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s || ""); }
  function addDays(d, n) {
    var t = Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) + n * 864e5;
    return new Date(t).toISOString().slice(0, 10);
  }
  var D = { man: null, rows: [], loaded: {}, pending: 0, F: null, labels: {}, colors: {}, order: {}, subs: [], p: null, base: "", err: false };
  function onData(fn) { D.subs.push(fn); }
  function notify() { D.subs.forEach(function (fn) { fn(); }); }
  function loadMan() {
    if (D.p) return D.p;
    var idx = app ? app.getAttribute("data-index") : LROOT + "search-index/manifest.json";
    D.base = idx.replace(/[?#].*$/, "").replace(/[^/]*$/, "");
    D.p = fetch(idx, { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (m) {
        D.man = m; D.F = m.fields;
        m.tracks.forEach(function (t, i) { D.labels[t.slug] = t.label; D.colors[t.slug] = t.color || "#888"; D.order[t.slug] = i; });
        notify();
        return m;
      }, function (e) { D.err = true; notify(); throw e; });
    return D.p;
  }
  function win(st) {  // effective [from, to] (inclusive), "" = open
    if (!D.man) return ["", ""];
    var last = D.man.latest_date;
    if (st.range === "7") return [addDays(last, -6), last];
    if (st.range === "30") return [addDays(last, -29), last];
    if (st.range === "90") return [addDays(last, -89), last];
    if (st.range === "all") return ["", ""];
    var a = st.from, b = st.to;
    if (a && b && a > b) { var t = a; a = b; b = t; }
    return [a, b];
  }
  // shards overlapping the window, newest first; with no query only the newest one is needed for "latest papers"
  function ensure(st, onlyNewest) {
    if (!D.man) return;
    var w = win(st);
    var need = D.man.shards.filter(function (s) { return (!w[0] || s.to >= w[0]) && (!w[1] || s.from <= w[1]); })
      .sort(function (a, b) { return a.to < b.to ? 1 : -1; });
    if (onlyNewest) need = need.slice(0, 1);
    need.forEach(function (s) {
      if (D.loaded[s.file]) return;
      D.loaded[s.file] = "loading";
      D.pending++;
      fetch(D.base + s.file + "?v=" + s.v).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(function (arr) {
          arr.forEach(function (a) {
            var o = {};
            D.F.forEach(function (k, i) { o[k] = a[i]; });
            if (o.url === "@") o.url = "https://arxiv.org/abs/" + String(o.id).slice(6);
            o.nt = norm(o.title) + (!EN && o.title_zh ? " " + norm(o.title_zh) : ""); o.na = norm(o.authors); o.ns = norm(o.summary);
            D.rows.push(o);
          });
          D.loaded[s.file] = "ok";
        })
        .catch(function () { D.loaded[s.file] = "err"; })
        .then(function () { D.pending--; notify(); });
    });
  }
  // Short Latin terms ("id", "llm") match at word starts only, so "ID" doesn't hit "guided".
  function find(hay, t, from) {
    var p = hay.indexOf(t, from || 0);
    if (!/^[a-z0-9]{1,3}$/.test(t)) return p;
    while (p > 0 && /[a-z0-9]/.test(hay.charAt(p - 1))) p = hay.indexOf(t, p + 1);
    return p;
  }
  function terms(q) { return norm(q).split(/\s+/).filter(Boolean); }
  function count(hay, ts) { var n = 0; ts.forEach(function (t) { if (find(hay, t) >= 0) n++; }); return n; }
  function search(st) {
    var w = win(st), ts = terms(st.q), out = [], rows = D.rows;
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (w[0] && r.date < w[0]) continue;
      if (w[1] && r.date > w[1]) continue;
      if (st.deep && !r.deep) continue;
      if (st.track && r.track !== st.track) continue;
      var th = 0;
      if (ts.length) {
        var ok = true;
        for (var j = 0; j < ts.length; j++) {
          var t = ts[j];
          if (find(r.nt, t) < 0 && find(r.na, t) < 0 && find(r.ns, t) < 0) { ok = false; break; }
        }
        if (!ok) continue;
        th = count(r.nt, ts);
      }
      out.push({ r: r, th: th });
    }
    out.sort(function (a, b) {
      return (b.th - a.th) || (a.r.date < b.r.date ? 1 : a.r.date > b.r.date ? -1 : 0) ||
        ((b.r.score || 0) - (a.r.score || 0)) || ((D.order[a.r.track] || 0) - (D.order[b.r.track] || 0));
    });
    // one result per paper (the same paper can be picked on several days / tracks): keep the best-ranked one
    var seen = {}, uniq = [];
    out.forEach(function (x) {
      var k = x.r.id || x.r.nt;
      if (seen[k]) { if (x.r.deep && !seen[k].r.deep) seen[k].r = Object.assign({}, seen[k].r, { deep: x.r.deep, minutes: x.r.minutes }); return; }
      seen[k] = x; uniq.push(x);
    });
    return uniq;
  }
  function cardTitles(r, ts) {
    var original = mark(r.title, ts, 0);
    if (EN || !r.title_zh || r.title_zh === r.title) return { heading: original, subtitle: "" };
    return { heading: mark(r.title_zh, ts, 0), subtitle: '<span class="sub-en">' + original + '</span>' };
  }
  // highlight: map matches found in the normalised string back onto the original characters
  function mark(text, ts, maxLen, around) {
    text = String(text || "");
    var chars = Array.from(text), nstr = "", map = [];
    chars.forEach(function (c, i) { var n = norm(c); for (var k = 0; k < n.length; k++) map.push(i); nstr += n; });
    map.push(chars.length);
    var hit = new Array(chars.length + 1).join("0").split("").map(Number), first = -1;
    ts.forEach(function (t) {
      var p = find(nstr, t);
      while (p >= 0) {
        var a = map[p], b = map[p + t.length - 1];
        for (var x = a; x <= b; x++) hit[x] = 1;
        if (first < 0 || a < first) first = a;
        p = find(nstr, t, p + t.length);
      }
    });
    var s = 0, e = chars.length;
    if (maxLen && chars.length > maxLen) {
      s = around && first > 0 ? Math.max(0, first - Math.floor(maxLen / 3)) : 0;
      e = Math.min(chars.length, s + maxLen);
      if (e - s < maxLen) s = Math.max(0, e - maxLen);
    }
    var html = s > 0 ? "…" : "", open = false;
    for (var i = s; i < e; i++) {
      if (hit[i] && !open) { html += "<mark>"; open = true; }
      if (!hit[i] && open) { html += "</mark>"; open = false; }
      html += esc(chars[i]);
    }
    if (open) html += "</mark>";
    return html + (e < chars.length ? "…" : "");
  }
  // clean URLs (2026-10-26): /<date>/ (default track) or /<date>/<track>/ + #paper-<id>; deep dives /papers/<slug>/
  function reportHref(r) {
    var first = D.man && D.man.first ? D.man.first[r.date] : null;
    return LROOT + r.date + "/" + (first === r.track ? "" : r.track + "/") +
      (r.id ? "#paper-" + encodeURIComponent(r.id).replace(/%3A/gi, ":") : "");
  }
  function deepHref(r) { return r.deep ? LROOT + "papers/" + encodeURIComponent(r.deep) + "/" : ""; }
  // EN fallback (2026-11-04, Felix): the EN index starts 2026-10-16; when an EN query finds < 3 papers, lazy-load the
  // ZH index shards older than that (titles/authors are English) and offer up to 5 links to the ZH pages.
  var Z = { p: null, rows: [], man: null, ready: false };
  function zLoad() {
    if (Z.p || !EN || !D.man) return;
    var cut = D.man.earliest_date, zb = ROOT + "search-index/";
    Z.p = fetch(zb + "manifest.json", { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (m) {
        Z.man = m;
        return Promise.all(m.shards.filter(function (s) { return s.from < cut; }).map(function (s) {
          return fetch(zb + s.file + "?v=" + s.v).then(function (r) { return r.ok ? r.json() : []; }).then(function (arr) {
            arr.forEach(function (a) {
              var o = {}; m.fields.forEach(function (k, i) { o[k] = a[i]; });
              if (o.date >= cut) return;
              o.nt = norm(o.title); o.na = norm(o.authors); Z.rows.push(o);
            });
          }, function () {});
        }));
      }).then(function () { Z.ready = true; notify(); }, function () { Z.ready = true; });
  }
  function zFind(q) {
    var ts = terms(q), seen = {}, out = [];
    if (!ts.length || !Z.ready) return out;
    Z.rows.forEach(function (r) {
      for (var j = 0; j < ts.length; j++) if (find(r.nt, ts[j]) < 0 && find(r.na, ts[j]) < 0) return;
      var k = r.id || r.nt; if (seen[k]) return; seen[k] = 1;
      out.push({ r: r, th: count(r.nt, ts) });
    });
    out.sort(function (a, b) { return (b.th - a.th) || (a.r.date < b.r.date ? 1 : -1); });
    return out.slice(0, 5);
  }
  function zHref(r) {
    if (r.deep) return ROOT + "papers/" + encodeURIComponent(r.deep) + "/";
    var first = Z.man && Z.man.first ? Z.man.first[r.date] : null;
    return ROOT + r.date + "/" + (first === r.track ? "" : r.track + "/") + (r.id ? "#paper-" + encodeURIComponent(r.id).replace(/%3A/gi, ":") : "");
  }
  // returns "" or a small block (cls = list item class); triggers the lazy load when needed
  function zBlock(q, n, cls) {
    if (!EN || !q || n >= 3) return "";
    if (!Z.p) zLoad();
    var z = zFind(q);
    if (!z.length) return "";
    return '<li class="' + cls + ' zh-old"><p class="zh-old-h">Older papers (before ' + esc(D.man.earliest_date) + ') are in the Chinese edition:</p><ul>' +
      z.map(function (x) { return '<li><a href="' + esc(zHref(x.r)) + '" lang="en">' + mark(x.r.title, terms(q), 0) + "</a> <small>" + esc(x.r.date) + "</small></li>"; }).join("") +
      "</ul></li>";
  }
  function srcLabel(u) {
    if (/arxiv\.org\//i.test(u)) return "arXiv";
    if (/openreview\.net\//i.test(u)) return "OpenReview";
    return TR("原文", "Source");
  }
  function fmt2(v) { return v == null || isNaN(v) ? "-" : Number(v).toFixed(2); }
  function params(st) {
    var u = new URLSearchParams();
    if (st.q) u.set("q", st.q);
    if (st.range && st.range !== "all") u.set("range", st.range);
    if (!st.range) { if (st.from) u.set("from", st.from); if (st.to) u.set("to", st.to); }
    if (st.deep) u.set("deep", "1");
    if (st.track) u.set("track", st.track);
    return u.toString();
  }
  var RANGES = [["7", TR("7天", "7d")], ["30", TR("30天", "30d")], ["90", TR("90天", "90d")], ["all", TR("全部", "All")]];
  var ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m20 20-4.6-4.6"/></svg>';
  function editable(el) {
    return el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
  }

  // ------------------------------------------------------------------ nav pill label (⌘K on Mac, Ctrl K elsewhere)
  if (!MAC) [].forEach.call(document.querySelectorAll(".kp-k"), function (k) { k.textContent = "Ctrl K"; });

  // ------------------------------------------------------------------ ⌘K overlay
  var OV = { el: null, st: null, sel: 0, res: [], open: false, y: 0, t: null, lastFocus: null };
  var MAXROWS = 10;
  function ovLoadState() {
    var s = null;
    try { s = JSON.parse(sessionStorage.getItem("pd-search-" + (EN ? "en" : "zh")) || "null"); } catch (e) { /* private mode */ }
    s = s || {};
    return { q: typeof s.q === "string" ? s.q : "", range: ["7", "30", "90", "all"].indexOf(s.range) >= 0 ? s.range : "all",
             from: "", to: "", deep: !!s.deep, track: typeof s.track === "string" ? s.track : "" };
  }
  function ovSave() {
    try { sessionStorage.setItem("pd-search-" + (EN ? "en" : "zh"), JSON.stringify(OV.st)); } catch (e) { /* ignore */ }
  }
  function ovBuild() {
    var el = document.createElement("div");
    el.className = "pk";
    el.id = "pk";
    el.hidden = true;
    el.innerHTML =
      '<div class="pk-scrim" data-pk-close></div>' +
      '<div class="pk-pal" role="dialog" aria-modal="true" aria-label="' + TR("搜索论文", "Search papers") + '">' +
      '<div class="pk-in"><label class="pk-box">' + ICON +
      '<input id="pk-q" type="search" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" role="combobox" aria-expanded="true" aria-controls="pk-l" aria-autocomplete="list" placeholder="' +
      TR("搜索标题、摘要、作者…", "Search titles, summaries, authors…") + '" aria-label="' + TR("搜索论文", "Search papers") + '"></label>' +
      '<kbd class="pk-esc">esc</kbd><button type="button" class="pk-x" data-pk-close>' + TR("取消", "Cancel") + "</button></div>" +
      '<div class="pk-ch" role="toolbar" aria-label="' + TR("筛选", "Filters") + '"></div>' +
      '<div class="pk-body"><div class="pk-g" id="pk-g"></div><ul class="pk-l" id="pk-l" role="listbox"></ul></div>' +
      '<div class="pk-f"><span class="kb"><kbd>↑</kbd><kbd>↓</kbd>' + TR("选择", "select") + '</span><span class="kb"><kbd>↵</kbd>' +
      TR("打开", "open") + '</span><span class="kb"><kbd>esc</kbd>' + TR("关闭", "close") + '</span><a class="pk-all" id="pk-all" href="' +
      LROOT + 'search/"></a></div></div>';
    document.body.appendChild(el);
    OV.el = el;
    var q = $("pk-q");
    q.addEventListener("input", function () {
      clearTimeout(OV.t);
      OV.t = setTimeout(function () { OV.st.q = q.value.trim(); OV.sel = 0; ovSave(); ovRun(); }, 120);
    });
    q.addEventListener("keydown", ovKey);
    el.addEventListener("click", function (ev) {
      var t = ev.target;
      if (t.closest("[data-pk-close]")) { ev.preventDefault(); ovClose(); return; }
      // a result / "see all" link: close the dialog first. In-app targets (/<date>/[<track>/]) are rendered in place
      // by pages.js (pushState), which used to leave the dialog open over the new view (2026-10-26 bug).
      var ra = t.closest("a[href]");
      if (ra && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey && ev.button === 0) { ovClose(true); return; }
      var c = t.closest(".pc");
      if (c) {
        if (c.hasAttribute("data-range")) OV.st.range = c.getAttribute("data-range");
        if (c.hasAttribute("data-deep")) OV.st.deep = !OV.st.deep;
        if (c.hasAttribute("data-track")) OV.st.track = OV.st.track === c.getAttribute("data-track") ? "" : c.getAttribute("data-track");
        OV.sel = 0; ovSave(); ovChips(); ovRun(); q.focus();
        return;
      }
    });
    el.addEventListener("mousemove", function (ev) {
      var r = ev.target.closest && ev.target.closest(".pr");
      if (r) { var i = +r.getAttribute("data-i"); if (i !== OV.sel) { OV.sel = i; ovSel(false); } }
    });
    onData(function () { if (OV.open) ovRun(); });
  }
  function ovChips() {
    var st = OV.st, h = "";
    RANGES.forEach(function (r) { h += '<button type="button" class="pc' + (st.range === r[0] ? " on" : "") + '" data-range="' + r[0] + '" aria-pressed="' + (st.range === r[0]) + '">' + r[1] + "</button>"; });
    h += '<span class="sep"></span><button type="button" class="pc deep' + (st.deep ? " on" : "") + '" data-deep="1" aria-pressed="' + st.deep + '">&#128214; ' + TR("深度解读", "Deep dives") + "</button>";
    if (D.man) {
      h += '<span class="sep"></span>';
      D.man.tracks.forEach(function (t) {
        if (t.slug === "agentic") return;  // legacy track: reachable on the full results page
        h += '<button type="button" class="pc tr' + (st.track === t.slug ? " on" : "") + '" data-track="' + esc(t.slug) + '" style="--c:' + esc(t.color || "#888") +
          '" aria-pressed="' + (st.track === t.slug) + '"><i></i>' + esc(t.short || t.label) + "</button>";
      });
    }
    OV.el.querySelector(".pk-ch").innerHTML = h;
  }
  function ovRow(x, i) {
    var r = x.r, ts = terms(OV.st.q), href = deepHref(r) || reportHref(r);
    var titles = cardTitles(r, ts);
    var yr = D.man && r.date.slice(0, 4) === D.man.latest_date.slice(0, 4);
    return '<li role="presentation"><a class="pr" data-paper-track="' + esc(r.track) + '" role="option" id="pk-o' + i + '" data-i="' + i + '" href="' + esc(href) + '" style="--c:' + esc(D.colors[r.track] || "#888") + '"' +
      (i === OV.sel ? ' aria-selected="true"' : ' aria-selected="false"') + '>' +
      '<span class="d" aria-hidden="true"></span><span class="t">' + titles.heading + "</span>" +
      '<span class="r"><span>' + esc(yr ? r.date.slice(5) : r.date) + "</span>" +
      (r.deep ? '<span class="b" title="' + TR("深度解读", "Deep dive") + '">&#128214; ' + (r.minutes ? r.minutes + "′" : TR("深读", "deep")) + "</span>" : "") + "</span>" +
      titles.subtitle + '<span class="s">' + esc(D.labels[r.track] || r.track) + " · " + mark(r.summary || r.authors || "", ts, 90, true) + "</span></a></li>";
  }
  function pendingRows() {
    return '<li><div class="pd-loading pd-loading--compact" role="status" aria-busy="true" aria-label="' +
      TR("正在加载索引…", "Loading index…") + '"><div></div><div></div></div></li>';
  }
  // Report only completed searches, once per state despite index loads and pagination.
  let lastSearch;
  function reportSearch(st, count) {
    if (!st.q) { lastSearch = null; return; }
    if (D.pending || !window.pdTrack) return;
    const key = JSON.stringify(st);
    if (key === lastSearch) return;
    lastSearch = key;
    window.pdTrack("search_submit", { detail: count === 0 ? "0" : count <= 5 ? "1-5" : count <= 20 ? "6-20" : "21+" });
  }
  function ovRun() {
    if (!OV.el) return;
    var st = OV.st, g = $("pk-g"), l = $("pk-l"), all = $("pk-all");
    if (D.err && !D.man) { g.textContent = TR("索引加载失败，请刷新重试。", "Could not load the search index — please reload."); l.innerHTML = ""; return; }
    if (!D.man) { g.textContent = ""; l.innerHTML = pendingRows(); return; }
    ensure(st, !st.q);
    var res = search(st);
    reportSearch(st, res.length);
    OV.res = res;
    if (OV.sel >= Math.min(res.length, MAXROWS)) OV.sel = 0;
    g.innerHTML = (st.q ? TR("论文 · ", "Papers · ") + res.length : TR("最新论文", "Latest papers"));
    l.innerHTML = res.length ? res.slice(0, MAXROWS).map(ovRow).join("")
      : (D.pending ? "" : '<li class="pk-empty">' + TR("没有找到匹配的论文 — 试试更短的关键词或放宽时间范围。", "No matching papers — try a shorter keyword or a wider range.") + "</li>");
    if (D.pending) l.innerHTML += pendingRows();
    else l.innerHTML += zBlock(st.q, res.length, "pk-zh");
    var qs = params(st);
    all.setAttribute("href", LROOT + "search/" + (qs ? "?" + qs : ""));
    all.innerHTML = st.q ? TR("查看全部 " + res.length + " 条结果 →", "See all " + res.length + " results →") : TR("打开搜索页 →", "Open search page →");
    ovSel(false);
  }
  function ovSel(scroll) {
    var rows = OV.el.querySelectorAll(".pr"), q = $("pk-q");
    [].forEach.call(rows, function (a, i) { a.setAttribute("aria-selected", i === OV.sel ? "true" : "false"); a.classList.toggle("sel", i === OV.sel); });
    if (rows[OV.sel]) { q.setAttribute("aria-activedescendant", rows[OV.sel].id); if (scroll) rows[OV.sel].scrollIntoView({ block: "nearest" }); }
    else q.removeAttribute("aria-activedescendant");
  }
  function ovKey(ev) {
    if (ev.isComposing || ev.keyCode === 229) return;
    var n = Math.min(OV.res.length, MAXROWS);
    if (ev.key === "ArrowDown") { ev.preventDefault(); if (n) { OV.sel = (OV.sel + 1) % n; ovSel(true); } }
    else if (ev.key === "ArrowUp") { ev.preventDefault(); if (n) { OV.sel = (OV.sel - 1 + n) % n; ovSel(true); } }
    else if (ev.key === "Enter") {
      ev.preventDefault();
      clearTimeout(OV.t);
      var q = $("pk-q").value.trim();
      if (q !== OV.st.q) { OV.st.q = q; OV.sel = 0; ovSave(); ovRun(); }
      var a = OV.el.querySelectorAll(".pr")[OV.sel];
      var href = a && OV.st.q ? a.getAttribute("href") : $("pk-all").getAttribute("href");
      if (a && !OV.st.q) href = a.getAttribute("href");
      if (ev.metaKey || ev.ctrlKey) window.open(href, "_blank", "noopener"); else { ovClose(true); location.href = href; }
    } else if (ev.key === "Escape") { ev.preventDefault(); ovClose(); }
    else if (ev.key === "Tab") {  // keep focus inside the dialog
      var f = [].slice.call(OV.el.querySelectorAll(".pk-pal input, .pk-pal button, .pk-pal a")).filter(function (x) { return x.offsetParent; });
      if (f.length) { ev.preventDefault(); var i = f.indexOf(document.activeElement); f[(i + (ev.shiftKey ? -1 : 1) + f.length) % f.length].focus(); }
    }
  }
  function ovOpen() {
    if (OV.open) { $("pk-q").focus(); return; }
    if (!OV.el) { OV.st = ovLoadState(); ovBuild(); }
    OV.open = true;
    OV.lastFocus = document.activeElement;
    OV.y = window.scrollY || window.pageYOffset || 0;
    document.documentElement.classList.add("pk-open");
    document.body.style.top = -OV.y + "px";
    OV.el.hidden = false;
    var q = $("pk-q");
    q.value = OV.st.q;
    ovChips();
    ovRun();
    q.focus();
    try { q.select(); } catch (e) { /* ignore */ }
    loadMan().then(function () { ovChips(); ovRun(); }, function () { ovRun(); });
  }
  function ovClose(leaving) {
    if (!OV.open) return;
    OV.open = false;
    OV.el.hidden = true;
    document.documentElement.classList.remove("pk-open");
    document.body.style.top = "";
    if (!leaving) {
      window.scrollTo(0, OV.y);
      if (OV.lastFocus && OV.lastFocus.focus) try { OV.lastFocus.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    }
  }
  function trigger() {
    if (app) {  // on the results page the page's own input is the search box
      var q = $("sq-q");
      window.scrollTo(0, 0);
      if (q) { q.focus(); try { q.select(); } catch (e) { /* ignore */ } }
      return;
    }
    ovOpen();
  }
  document.addEventListener("click", function (ev) {
    var a = ev.target.closest && ev.target.closest("#nav-search");
    if (!a || ev.button || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    ev.preventDefault();
    trigger();
  });
  document.addEventListener("keydown", function (ev) {
    if (ev.defaultPrevented || ev.isComposing) return;
    var k = (ev.key || "").toLowerCase();
    if (k === "k" && (ev.metaKey || ev.ctrlKey) && !ev.altKey && !ev.shiftKey) {
      ev.preventDefault();
      if (OV.open) ovClose(); else trigger();
      return;
    }
    if (OV.open && ev.key === "Escape") { ev.preventDefault(); ovClose(); return; }
    if (ev.key === "/" && !ev.metaKey && !ev.ctrlKey && !ev.altKey && !OV.open && !editable(ev.target)) {
      ev.preventDefault();
      trigger();
    }
  });
  window.addEventListener("pageshow", function (ev) { if (ev.persisted && OV.open) ovClose(true); });
  window.addEventListener("pd:navigate", function () { if (OV.open) ovClose(true); });

  // ------------------------------------------------------------------ keyboard shortcuts (2026-10-26)
  // Felix: 在列表页的时候，按←→可以在不同track之间切换 (+ more). Only without modifiers, never while typing,
  // never while the search overlay / a lightbox / a date picker is open; touch-only devices never send these keys.
  var KB = { el: null, open: false, sel: -1, g: 0, order: null };
  function vis(e) { return !!(e && (e.offsetWidth || e.offsetHeight || e.getClientRects().length)); }
  function busy() {
    if (OV.open) return true;
    var lb = document.querySelector(".pd-lb");
    if (lb && !lb.hidden) return true;
    var dp = $("date-picker");
    if (dp && !dp.hidden) return true;
    return [].some.call(document.querySelectorAll(".archive-pop, .arch-pop, [data-archive-pop]"), vis);
  }
  function isDeepPage() { return /\/papers\/[^/]+\/$/.test(location.pathname) && !!document.querySelector("article.deep-read-article"); }
  function tabs() { return [].filter.call(document.querySelectorAll(".track-tabs .track-tab"), vis); }
  function cards() {
    var seen = [], out = [];
    [].forEach.call(document.querySelectorAll("#main [data-card], #main .card"), function (c) {
      if (seen.indexOf(c) >= 0 || !vis(c) || (c.parentElement && c.parentElement.closest("[data-card]"))) return;
      seen.push(c); out.push(c);
    });
    return out;
  }
  function moveTab(d) {
    var t = tabs(); if (t.length < 2) return false;
    var i = -1;
    t.forEach(function (a, k) { if (a.classList.contains("active")) i = k; });
    var j = i < 0 ? 0 : i + d;
    if (j < 0 || j >= t.length) return true;  // stop at the ends
    KB.sel = -1;
    t[j].click();
    return true;
  }
  function moveDate(older) {
    var b = document.querySelector(older ? "[data-date-prev], [data-week-prev]" : "[data-date-next], [data-week-next]");
    if (!b || !vis(b)) return false;
    if (!b.disabled) { KB.sel = -1; b.click(); }
    return true;
  }
  function focusCard(d) {
    var cs = cards(); if (!cs.length) return false;
    var threshold = desktop.matches ? 16 : 70;
    var cur = document.querySelector(".kb-focus");
    var i = cur ? cs.indexOf(cur) : -1;
    if (i < 0) {  // start from the first card at/below the viewport top
      i = -1;
      for (var k = 0; k < cs.length; k++) { if (cs[k].getBoundingClientRect().bottom > threshold) { i = d > 0 ? k - 1 : k; break; } }
      if (i === -1 && d < 0) i = cs.length;
    }
    var j = Math.max(0, Math.min(cs.length - 1, i + d));
    if (cur) cur.classList.remove("kb-focus");
    cs[j].classList.add("kb-focus");
    var r = cs[j].getBoundingClientRect();
    if (r.top < threshold || r.top > innerHeight * 0.6) {
      window.scrollTo({ top: window.scrollY + r.top - (desktop.matches ? 16 : 84), behavior: "smooth" });
    }
    return true;
  }
  function openCard(newTab) {
    var c = document.querySelector(".kb-focus"); if (!c || !vis(c)) return false;
    var a = c.querySelector("h2 a, h3 a, h4 a, h5 a, .pap-title a") || c.querySelector("a.chip.deep, a.btn.w, a.dr-read-link, a[href*='papers/']") ||
            c.querySelector("a[href*='arxiv.org/'], a[href*='openreview.net/']");
    if (!a) return false;
    if (newTab || a.target === "_blank") window.open(a.href, "_blank", "noopener,noreferrer"); else location.href = a.href;
    return true;
  }
  function deepStep(d) {
    var here = location.pathname, idx = LROOT + "deep-readings/";
    var go = function (list) {
      var i = list.indexOf(here);
      if (i < 0 || !list[i + d]) { kbToast(d > 0 ? TR("已是最后一篇", "Last deep dive") : TR("已是第一篇", "First deep dive")); return; }
      location.href = list[i + d];
    };
    if (KB.order) return go(KB.order);
    fetch(idx, { cache: "no-cache" }).then(function (r) { return r.text(); }).then(function (h) {
      var re = /class="dr-read-link" href="([^"]+)"/g, m, out = [];
      while ((m = re.exec(h))) {
        var p = new URL(m[1].replace(/&amp;/g, "&"), new URL(idx, location.href)).pathname;
        if (out.indexOf(p) < 0) out.push(p);
      }
      KB.order = out;
      go(KB.order);
    }).catch(function () { /* offline */ });
  }
  // "back to the list": the last list page this tab visited (deep→deep hops via ←/→ don't count), else the deep-readings index
  var LISTKEY = "pd-kb-list";
  function rememberList() { if (!isDeepPage()) try { sessionStorage.setItem(LISTKEY, location.href); } catch (e) {} }
  rememberList();
  window.addEventListener("hashchange", rememberList);
  function deepBack() {
    var ref = document.referrer, last = null;
    try { last = sessionStorage.getItem(LISTKEY); } catch (e) {}
    if (last && (last.indexOf(location.origin + "/en/") === 0) !== EN) last = null;
    if (ref && ref.indexOf(location.origin) === 0 && ref === last && history.length > 1) { history.back(); return; }
    if (last && last.indexOf(location.origin) === 0) { location.href = last; return; }
    location.href = EN ? "/en/deep-readings/" : "/deep-readings/";
  }
  var toastT = null;
  function kbToast(msg) {
    var t = $("kb-toast");
    if (!t) { t = document.createElement("div"); t.id = "kb-toast"; t.className = "kb-toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(function () { t.hidden = true; }, 1400);
  }
  var HELP = [
    [TR("任意页面", "Anywhere"), [["⌘K / Ctrl K", TR("搜索论文", "Search papers")], ["/", TR("搜索论文", "Search papers")], ["g t", TR("今日", "Today")], ["g w", TR("周榜", "Weekly")],
      ["g d", TR("深度解读", "Deep dives")], ["?", TR("显示 / 关闭快捷键", "Show / hide shortcuts")]]],
    [TR("列表页（今日 · 周榜 · 往期 · 深度解读目录）", "List pages (Today · Weekly · Archive · Deep dives)"), [["← →", TR("上一个 / 下一个方向", "Previous / next track")],
      ["[ ]", TR("更早 / 更新一天（周榜：一周）", "Older / newer day (Weekly: week)")], ["j k", TR("下一篇 / 上一篇论文", "Next / previous paper")],
      ["↵ / o", TR("打开深度解读（没有则打开 arXiv）", "Open deep dive (else arXiv)")]]],
    [TR("深度解读页", "Deep-dive pages"), [["← →", TR("上一篇 / 下一篇深度解读（目录顺序）", "Previous / next deep dive (index order)")], ["u / Esc", TR("返回列表", "Back to the list")]]],
  ];
  function helpBuild() {
    var el = document.createElement("div");
    el.className = "pk kh"; el.id = "kh"; el.hidden = true;
    var body = HELP.map(function (g) {
      return '<div class="kh-g">' + esc(g[0]) + '</div><dl class="kh-l">' + g[1].map(function (r) {
        return "<div><dt>" + r[0].split(" / ").map(function (k) { return k.split(" ").map(function (x) { return "<kbd>" + esc(x) + "</kbd>"; }).join(" "); }).join(" <span>/</span> ") +
          "</dt><dd>" + esc(r[1]) + "</dd></div>";
      }).join("") + "</dl>";
    }).join("");
    el.innerHTML = '<div class="pk-scrim" data-kh-close></div><div class="pk-pal kh-pal" role="dialog" aria-modal="true" aria-labelledby="kh-t">' +
      '<div class="pk-in"><b class="kh-t" id="kh-t">' + TR("键盘快捷键", "Keyboard shortcuts") + '</b><kbd class="pk-esc">esc</kbd>' +
      '<button type="button" class="pk-x" data-kh-close>' + TR("关闭", "Close") + "</button></div>" +
      '<div class="pk-body kh-body">' + body + "</div>" +
      '<div class="pk-f"><span>' + TR("在输入框里或按住 ⌘ / Ctrl / Alt 时快捷键不生效", "Shortcuts are off while typing or holding ⌘ / Ctrl / Alt") + "</span></div></div>";
    el.addEventListener("click", function (ev) { if (ev.target.closest("[data-kh-close]")) helpShow(false); });
    document.body.appendChild(el);
    KB.el = el;
  }
  function helpShow(on) {
    if (on && !KB.el) helpBuild();
    if (!KB.el) return;
    KB.open = !!on; KB.el.hidden = !on;
    if (on) { var x = KB.el.querySelector(".pk-x"); try { KB.el.querySelector(".kh-pal").setAttribute("tabindex", "-1"); KB.el.querySelector(".kh-pal").focus(); } catch (e) { if (x) x.focus(); } }
  }
  document.addEventListener("keydown", function (ev) {
    if (ev.defaultPrevented || ev.isComposing || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    var k = ev.key;
    if (KB.open) {
      if (k === "Escape" || k === "?") { ev.preventDefault(); helpShow(false); }
      return;
    }
    if (editable(ev.target) || busy()) return;
    if (ev.shiftKey && k !== "?") return;
    if (KB.g && Date.now() - KB.g < 1200) {
      KB.g = 0;
      var dest = { t: LROOT, w: LROOT + "weekly/", d: LROOT + "deep-readings/" }[k];
      if (dest) { ev.preventDefault(); location.href = dest; }
      return;
    }
    KB.g = 0;
    var done = false, deep = isDeepPage();
    if (k === "?") { helpShow(true); done = true; }
    else if (k === "g") { KB.g = Date.now(); done = true; }
    else if (deep && (k === "ArrowLeft" || k === "ArrowRight")) { deepStep(k === "ArrowRight" ? 1 : -1); done = true; }
    else if (deep && (k === "Escape" || k === "u") && !document.querySelector(".reader-actions,.pd-qa-open,dialog[open]")) { deepBack(); done = true; }
    else if (k === "ArrowLeft" || k === "ArrowRight") done = moveTab(k === "ArrowRight" ? 1 : -1);
    else if (k === "[" || k === "]") done = moveDate(k === "[");
    else if (k === "j" || k === "k") done = focusCard(k === "j" ? 1 : -1);
    else if ((k === "Enter" || k === "o") && !(ev.target.closest && ev.target.closest("a, button, summary, [role=button]"))) done = openCard(false);
    else if (k === "Escape" && document.querySelector(".kb-focus")) { document.querySelector(".kb-focus").classList.remove("kb-focus"); done = true; }
    if (done) ev.preventDefault();
  });
  // SPA re-render (pushState navigation, see pages.js "pd:navigate") drops the highlighted card
  window.addEventListener("pd:navigate", function () { KB.sel = -1; });
  window.addEventListener("popstate", function () { KB.sel = -1; });
  // subtle hint in the footer, desktop / fine pointer only
  if (window.matchMedia && matchMedia("(hover: hover) and (pointer: fine)").matches) {
    var addHint = function () {
      var f = document.querySelector(".site-foot");
      if (!f || f.querySelector(".kb-hint")) return;
      // compact footer: a lone "?" key chip at the end of the line (title / aria-label say what it is)
      var w = document.createElement("span");
      w.className = "kb-hint-w"; w.innerHTML = '<span class="sf-sep">·</span>';
      var b = document.createElement("button");
      b.type = "button"; b.className = "kb-hint"; b.innerHTML = "<kbd>?</kbd>";
      b.title = TR("键盘快捷键", "Keyboard shortcuts"); b.setAttribute("aria-label", b.title);
      b.addEventListener("click", function () { helpShow(true); });
      w.appendChild(b); f.appendChild(w);
    };
    var hintBoot = function () {
      addHint();
      var f = document.querySelector(".site-foot");  // pages.js rewrites the SPA footer once data.json loads
      if (f && window.MutationObserver) new MutationObserver(addHint).observe(f, { childList: true });
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", hintBoot); else hintBoot();
  }

  // ------------------------------------------------------------------ results page (/search/)
  if (!app) return;
  var PAGE = 20;
  var qEl = $("sq-q"), fromEl = $("sq-from"), toEl = $("sq-to"), statusEl = $("sq-status"), listEl = $("sq-results"),
      moreEl = $("sq-more"), subEl = $("sq-sub"), chipsEl = $("sq-chips"), datesEl = $("sq-dates"), clearEl = $("sq-clear"),
      resetEl = $("sq-reset");
  var shown = PAGE, state = readState(), customOpen = !state.range;

  function readState() {
    var u = new URLSearchParams(location.search);
    var s = { q: (u.get("q") || "").trim(), range: u.get("range") || "", from: u.get("from") || "", to: u.get("to") || "",
              deep: u.get("deep") === "1", track: u.get("track") || "" };
    if (!isDate(s.from)) s.from = "";
    if (!isDate(s.to)) s.to = "";
    if (["7", "30", "90", "all"].indexOf(s.range) < 0) s.range = (s.from || s.to) ? "" : "all";
    if (s.from || s.to) s.range = "";
    return s;
  }
  function writeState(push) {
    var qs = params(state), url = location.pathname + (qs ? "?" + qs : "");
    try { history[push ? "pushState" : "replaceState"](null, "", url); } catch (e) { /* file:// */ }
    var lt = document.querySelector(".site-foot .lang-tg");
    if (lt) {
      if (!lt.getAttribute("data-sq-base")) lt.setAttribute("data-sq-base", lt.getAttribute("href"));
      lt.setAttribute("href", lt.getAttribute("data-sq-base") + (qs ? "?" + qs : ""));
    }
    var zl = $("sq-zh-link");
    if (zl) zl.setAttribute("href", ROOT + "search/" + (state.q ? "?q=" + encodeURIComponent(state.q) : ""));
    document.title = (state.q ? state.q + " · " : "") + TR("搜索 · Paper Daily", "Search · Paper Daily");
  }
  function chips() {
    var h = "";
    RANGES.forEach(function (r) {
      h += '<button type="button" class="mc' + (state.range === r[0] ? " on" : "") + '" data-range="' + r[0] + '" aria-pressed="' + (state.range === r[0]) + '">' + r[1] + "</button>";
    });
    h += '<button type="button" class="mc' + (!state.range ? " on" : "") + '" id="sq-custom" aria-expanded="' + customOpen + '" aria-controls="sq-dates">' +
      TR("自定义", "Custom") + ' <span class="cv" aria-hidden="true">▾</span></button>';
    h += '<span class="ms-sep" aria-hidden="true"></span><button type="button" class="mc deep' + (state.deep ? " on" : "") + '" data-deep="1" aria-pressed="' + state.deep + '">&#128214; ' +
      TR("深度解读", "Deep dives") + (state.deep ? " ✓" : "") + "</button>";
    if (D.man) {
      h += '<span class="ms-sep" aria-hidden="true"></span>';
      D.man.tracks.forEach(function (t) {
        h += '<button type="button" class="mc tr' + (state.track === t.slug ? " on" : "") + '" data-track="' + esc(t.slug) + '" style="--c:' + esc(t.color || "#888") +
          '" aria-pressed="' + (state.track === t.slug) + '"><span class="dot"></span>' + esc(t.short || t.label) + "</button>";
      });
    }
    chipsEl.innerHTML = h;
  }
  function syncControls() {
    qEl.value = state.q;
    clearEl.hidden = !state.q;
    if (D.man && state.track && !D.labels[state.track]) state.track = "";
    var w = win(state);
    fromEl.value = state.range ? (state.range === "all" ? "" : w[0]) : state.from;
    toEl.value = state.range ? (state.range === "all" ? "" : w[1]) : state.to;
    datesEl.hidden = !customOpen;
    resetEl.hidden = state.range === "all" && !state.deep && !state.track;
    chips();
  }
  function item(x) {
    var r = x.r, ts = terms(state.q), report = reportHref(r), dh = deepHref(r);
    var titles = cardTitles(r, ts), title = titles.heading;
    var external = r.url ? 'href="' + esc(r.url) + '" target="_blank" rel="noopener noreferrer"' : "";
    var dest = dh ? 'href="' + esc(dh) + '"' : external;
    if (dest) title = "<a " + dest + ">" + title + "</a>";
    var src = external ? '<a ' + external + '>' + srcLabel(r.url) + " &#8599;</a>" : "";
    var cta = dh ? '<a class="dr dive-cta" href="' + esc(dh) + '">📖 ' + TR("深度解读", "Deep dive") +
      (r.minutes ? " · " + esc(r.minutes) + TR(" 分钟", " min") : "") + " →</a>" : "";
    var attrs = 'data-card data-paper-id="' + esc(r.id || r.url || r.title) + '" data-paper-title="' + esc(r.title) +
      '" data-paper-url="' + esc(r.url) + '" data-paper-track="' + esc(r.track) + '"';
    return '<li ' + attrs + ' class="t-' + esc(r.track) + '" style="--c:' + esc(D.colors[r.track] || "#888") + '"><div class="meta"><span class="tk">' + esc(D.labels[r.track] || r.track) + "</span>" +
      '<a class="sq-date" href="' + esc(report) + '">' + esc(r.date) + '</a><span aria-hidden="true">·</span><span class="sc" title="' + TR("综合分", "Score") + '">' + fmt2(r.score) + "</span>" +
      "</div><h3>" + title + "</h3>" + titles.subtitle +
      (r.summary ? "<p>" + mark(r.summary, ts, 220, true) + "</p>" : "") +
      (r.authors ? '<div class="au">' + mark(r.authors, ts, 140) + "</div>" : "") +
      '<div class="row-foot"><div class="more"><a href="' + esc(report) + '">' + TR("在日报中查看", "View in the daily issue") + "</a>" + (src ? " · " + src : "") + "</div>" + cta + "</div></li>";
  }
  function describe(n) {
    var w = win(state), bits = [];
    if (state.range === "7") bits.push(TR("最近 7 天", "last 7 days"));
    else if (state.range === "30") bits.push(TR("最近 30 天", "last 30 days"));
    else if (state.range === "90") bits.push(TR("最近 90 天", "last 90 days"));
    else if (!state.range && (w[0] || w[1])) bits.push((w[0] || "…") + " – " + (w[1] || "…"));
    if (state.deep) bits.push(TR("只看深度解读", "deep dives only"));
    if (state.track) bits.push(D.labels[state.track] || state.track);
    var head = "<b>" + TR(n + " 篇", n + " paper" + (n === 1 ? "" : "s")) + "</b>" + (state.q ? " · “" + esc(state.q) + "”" : "");
    return head + (bits.length ? " · " + esc(bits.join(" · ")) : "");
  }
  var lastKey = "";
  function run() {
    if (!D.man) return;
    var key = JSON.stringify(state);
    if (key !== lastKey) { shown = PAGE; lastKey = key; }
    var res = search(state);
    reportSearch(state, res.length);
    statusEl.innerHTML = describe(res.length);
    if (!res.length && !D.pending) {
      listEl.innerHTML = '<li class="sq-empty"><h3>' + TR("没有找到匹配的论文", "No matching papers") +
        "</h3><p>" + TR("试试更短的关键词、放宽时间范围或取消“深度解读”。", "Try a shorter keyword, a wider date range, or turn off “Deep dives”.") + "</p></li>";
    } else {
      listEl.innerHTML = res.slice(0, shown).map(item).join("");
    }
    if (D.pending) listEl.innerHTML += pendingRows();
    else listEl.innerHTML += zBlock(state.q, res.length, "sq-zh");
    document.dispatchEvent(new Event("pd:report"));
    var left = res.length - shown;
    moreEl.hidden = left <= 0;
    if (left > 0) moreEl.textContent = TR("加载更多（还有 " + left + " 篇）", "Load more (" + left + " more)");
  }
  function update(push) { syncControls(); writeState(push); ensure(state, false); run(); }

  var t0 = null;
  qEl.addEventListener("input", function () {
    clearTimeout(t0);
    clearEl.hidden = !qEl.value;
    t0 = setTimeout(function () { state.q = qEl.value.trim(); update(false); }, 160);
  });
  $("sq-form").addEventListener("submit", function (ev) { ev.preventDefault(); clearTimeout(t0); state.q = qEl.value.trim(); update(true); qEl.blur(); });
  clearEl.addEventListener("click", function () { state.q = ""; update(true); qEl.focus(); });
  chipsEl.addEventListener("click", function (ev) {
    var b = ev.target.closest && ev.target.closest(".mc");
    if (!b) return;
    if (b.id === "sq-custom") { customOpen = !customOpen; syncControls(); if (customOpen) fromEl.focus(); return; }
    if (b.hasAttribute("data-range")) { state.range = b.getAttribute("data-range"); state.from = state.to = ""; customOpen = false; }
    if (b.hasAttribute("data-deep")) state.deep = !state.deep;
    if (b.hasAttribute("data-track")) state.track = state.track === b.getAttribute("data-track") ? "" : b.getAttribute("data-track");
    update(true);
  });
  function onDate() { state.range = ""; state.from = fromEl.value; state.to = toEl.value; if (!state.from && !state.to) state.range = "all"; update(true); }
  fromEl.addEventListener("change", onDate);
  toEl.addEventListener("change", onDate);
  resetEl.addEventListener("click", function () { state = { q: state.q, range: "all", from: "", to: "", deep: false, track: "" }; customOpen = false; update(true); });
  moreEl.addEventListener("click", function () { shown += PAGE; run(); });
  window.addEventListener("popstate", function () { state = readState(); customOpen = !state.range; syncControls(); writeState(false); ensure(state, false); run(); });
  onData(run);

  qEl.value = state.q;
  clearEl.hidden = !state.q;
  chips();
  if (!state.q && window.matchMedia && matchMedia("(min-width: 761px)").matches) qEl.focus();
  loadMan().then(function (m) {
    if (subEl) subEl.textContent = TR("在 " + m.count.toLocaleString() + " 篇论文中搜索标题、摘要、作者 · " + m.deep_count + " 篇有深度解读 · " + m.earliest_date + " – " + m.latest_date,
      "Search " + m.count.toLocaleString() + " papers by title, summary and authors · " + m.deep_count + " deep dives · " + m.earliest_date + " – " + m.latest_date);
    update(false);
  }, function () {
    listEl.replaceChildren();
    statusEl.textContent = TR("索引加载失败，请刷新重试。", "Could not load the search index — please reload.");
  });
})();
