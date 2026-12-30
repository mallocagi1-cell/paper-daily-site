(() => {
  "use strict";
  const base = (window.PD_API || document.currentScript?.dataset.api || document.body.dataset.api ||
    document.documentElement.dataset.api || "https://api.paper-daily.com/v1").replace(/\/$/, "");
  const api = base + (base.endsWith("/v1") ? "" : "/v1") + "/admin/";
  const nav = document.querySelector("nav"), panel = document.querySelector("#panel");
  const notice = document.querySelector("#notice");
  const usd = n => "$" + Number(n).toFixed(6);
  const time = value => value ? new Date(value).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" }) : "长期";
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
    const tr = (tag, cells) => el("tr", ...cells.map(c => el(tag, c ?? "—")));
    const result = el("table", el("thead", tr("th", headings)), el("tbody", ...rows.map(r => tr("td", r))));
    return rows.length ? result : el("p", "暂无记录");
  }
  async function run(task) {
    notice.textContent = "";
    const controls = [...document.querySelectorAll("button")];
    controls.forEach(b => b.disabled = true);
    try {
      await task();
    } catch (error) {
      if ([401, 403].includes(error.status)) {
        nav.hidden = true;
        const link = el("a", "返回首页登录");
        link.href = "/";
        panel.replaceChildren(box(error.status === 401 ? "请先登录" : "无访问权限", "此页仅限管理员。", el("p", link)));
        notice.textContent = "";
      } else {
        notice.textContent = error.status === 409 ? "余额不足，操作未执行。" : "操作失败，请检查输入或稍后重试。";
        notice.scrollIntoView();
      }
    } finally {
      controls.forEach(b => b.disabled = false);
    }
  }
  async function request(path, data) {
    const response = await fetch(api + path, { credentials: "include", cache: "no-store",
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
        for (const option of type) input.add(new Option(option || "不变更", option));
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
    const stats = (label, s) => box(label, el("strong", s.calls), " 次问答 · " + s.active_users + " 人",
      el("p", "输入 / 输出 Token　" + s.prompt_tokens + " / " + s.output_tokens), "预估成本　" + usd(s.est_cost_usd));
    function meter(label, value, cap, format) {
      const bar = el("progress");
      bar.max = cap || 1;
      bar.value = cap ? value : 1;
      return el("label", label + "　" + format(value) + " / " + format(cap), bar);
    }
    const ranking = rows => table(["用户", "次数", "预估成本"], rows.map(r => [r.email || r.user_id, r.calls, usd(r.est_cost_usd)]));
    const leaders = box("用户前十", ranking(top_users));
    function sort(rows) { leaders.lastChild.replaceWith(ranking(rows)); }
    leaders.insertBefore(group("row", button("按次数", () => sort(top_users)),
      button("按成本", () => sort(top_users_by_cost))), leaders.lastChild);
    panel.replaceChildren(group("grid", stats("今日", today), stats("近 7 天", period)),
      box("全站日额度 · " + (circuit.open ? "已熔断" : "正常"),
        group("grid", meter("调用次数", today.calls, circuit.call_cap, String),
          meter("预估成本", today.est_cost_usd, circuit.cost_cap_usd, usd))),
      group("grid", leaders, box("论文前十", table(["论文", "问答次数"], top_papers.map(p => [p.slug, p.calls])))),
      box("每日用量", table(["日期", "次数", "人数", "预估成本"], daily.map(d =>
        [d.day_key, d.calls, d.active_users, usd(d.est_cost_usd)]))));
  }

  function userCard(user) {
    const path = "users/" + encodeURIComponent(user.id) + "/";
    const card = box(user.email || user.id), details = el("div");
    async function change(route, values) {
      if (values.tier === "admin" && !confirm("授予此账号全部管理权限？")) return;
      const { account } = await request(path + route, values);
      card.replaceWith(userCard({ ...user, ...account }));
      notice.textContent = "账户已更新。";
    }
    async function inspect() {
      if (details.childElementCount) return details.replaceChildren();
      const { ledger, usage_logs } = await request(path + "ledger");
      details.append(el("h3", "积分明细"), table(["时间 / 备注", "原因", "变动", "余额"], ledger.map(l =>
        [time(l.created_at) + " " + (l.meta_json || l.ref_id || ""), l.reason, l.delta, l.balance_after])),
        el("h3", "问答记录"), table(["论文 / 时间", "状态 / 计费", "模型 / Token", "预估成本"], usage_logs.map(l =>
          [l.slug + " · " + time(l.created_at), l.status + " / " + l.charge_type,
            (l.model || "—") + " · " + l.prompt_tokens + "/" + l.output_tokens, usd(l.est_cost_usd)])));
    }
    const expiry = user.tier_expires_at && new Date(user.tier_expires_at);
    const local = expiry && new Date(+expiry - expiry.getTimezoneOffset() * 60000).toISOString().slice(0,16);
    card.append(el("small", user.id), el("p", user.effective_tier + " · 到期 " + time(user.tier_expires_at) +
      " · 积分 " + user.balance + " · 今日免费已用 " + user.daily_free_used + "/" + (user.daily_free_limit ?? "∞") +
      " · 累计问答 " + user.total_calls),
      group("row", ...tiers.map(tier => button(tier, () => change("tier", { tier, tier_expires_at: null }), user.tier === tier))),
      group("row", ...statuses.map((status, i) => button(["正常","限制","暂停"][i],
        () => change("tier", { status }), status === user.status))),
      form([["daily_free_override","每日免费（空为默认）","number",user.daily_free_override,0],
        ["tier_expires_at","到期（本地时间）","datetime-local",local]], "保存设置", v => change("tier", v)),
      form([["delta","积分变动（可填负数）","number"],["note","备注","text"]], "调整积分", v => change("credits", v)),
      button("查看 / 收起明细", inspect), details);
    return card;
  }
  async function users({ q = "" } = {}) {
    const result = await request("users?limit=50&q=" + encodeURIComponent(q));
    panel.replaceChildren(form([["q","邮箱或用户 ID","search",q]], "搜索", users),
      ...result.users.map(userCard));
    if (!result.users.length) panel.append("没有匹配的用户");
  }

  async function promos() {
    const list = el("div"), output = el("div");
    async function refresh() {
      const data = await request("promos");
      list.replaceChildren(table(["兑换码 / 备注", "奖励", "已用 / 上限", "到期"], data.promos.map(p =>
        [p.code + " " + (p.note || ""), p.grant_credits + " 积分 " + (p.grant_tier ?
          p.grant_tier + " " + (p.grant_days ? p.grant_days + " 天" : "长期") : ""),
          p.used_count + " / " + p.max_uses, time(p.expires_at)])));
    }
    const create = form([["count","数量","number",1,1,50],["prefix","前缀","text"],
      ["grant_credits","积分","number",20,0],["grant_tier","等级",["",...tiers]],
      ["grant_days","天数（0 为长期）","number",0,0],["max_uses","使用上限","number",1,1],
      ["expires_at","截止（本地时间）","datetime-local"],["note","备注","text"]], "生成兑换码", async values => {
      if (values.grant_tier === "admin" && !confirm("兑换者将获得全部管理权限。继续？")) return;
      const result = await request("promos", values);
      const codes = el("textarea");
      codes.readOnly = true;
      codes.setAttribute("aria-label", "新兑换码");
      codes.value = result.promos.map(p => p.code).join("\n");
      output.replaceChildren(codes, button("复制全部", async () => {
        codes.select();
        await navigator.clipboard.writeText(codes.value);
        notice.textContent = "已复制全部兑换码。";
      }));
      await refresh();
    });
    await refresh();
    panel.replaceChildren(box("批量生成", create, output), box("已有兑换码", list));
  }
  function select(i) {
    return run(async () => {
      await [overview, users, promos][i]();
      nav.hidden = false;
      [...nav.children].forEach((b, j) => b.setAttribute("aria-pressed", String(i === j)));
    });
  }
  [...nav.children].forEach((b, i) => b.onclick = () => select(i));
  select(0);
})();
