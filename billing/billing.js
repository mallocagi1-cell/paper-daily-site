(() => {
  "use strict";
  const $ = selector => document.querySelector(selector);
  const base = (window.PD_API || document.currentScript?.dataset.api || "https://api.paper-daily.com/v1").replace(/\/$/, "");
  const api = base.endsWith("/v1") ? base : base + "/v1";
  const request = (path, options) => fetch(api + "/qa/" + path, { credentials: "include", cache: "no-store", ...options });
  const notice = $("#notice"), account = $("#account"), identity = $("#identity");
  const form = $("form"), input = $("input"), submit = $("form button");
  let lang = new URLSearchParams(location.search).get("lang");
  try { lang ||= localStorage.getItem("pd-lang"); } catch { /* Storage may be disabled. */ }
  const en = lang === "en";
  const tr = (zh, english) => en ? english : zh;
  document.documentElement.lang = tr("zh-CN", "en");
  $("h1").textContent = tr("额度与账单", "Billing & Credits");
  document.title = $("h1").textContent + " · Paper Daily";
  $("#language").textContent = tr("EN", "中文");
  $("#language").onclick = () => {
    const next = tr("en", "zh");
    try { localStorage.setItem("pd-lang", next); } catch { /* Use the URL. */ }
    location.search = "?lang=" + next;
  };
  $("#promo h2").textContent = tr("兑换积分或 Pro", "Redeem credits or Pro");
  input.placeholder = tr("输入兑换码", "Enter code");
  input.setAttribute("aria-label", input.placeholder);
  submit.textContent = tr("兑换", "Redeem");

  function el(tag, ...children) {
    const node = document.createElement(tag);
    node.append(...children);
    return node;
  }
  const date = new Intl.DateTimeFormat(document.documentElement.lang, {
    timeZone: "Asia/Shanghai", year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit"
  });
  const time = value => date.format(new Date(value));
  const reasons = {
    signup_bonus: tr("注册赠送", "Sign-up bonus"), qa_ask: tr("问答消耗", "Q&A"),
    qa_refund: tr("失败退回", "Q&A refund"), promo_redeem: tr("兑换码", "Redemption"),
    billing_purchase: tr("购买积分", "Purchase"), billing_refund: tr("购买退款", "Purchase refund"),
    admin_grant: tr("管理员发放", "Admin grant"), admin_deduct: tr("管理员扣除", "Admin deduction")
  };
  const modes = { low: tr("低", "Low"), mid: tr("中", "Mid"), high: tr("高", "High") };
  const charges = { free_daily: tr("每日免费", "Daily free"), credit: tr("积分", "Credits"), admin: "Admin" };
  const statuses = { ok: tr("成功", "Success"), upstream_error: tr("失败已退回", "Refunded"),
    quota_blocked: tr("未获额度", "Blocked"), circuit_open: tr("全站限额", "Site limit") };

  function history(section, title, labels, rows) {
    section.replaceChildren(el("h2", title));
    if (!rows.length) return section.append(el("p", tr("暂无记录", "No activity yet")));
    const head = el("tr", ...labels.map(label => el("th", label)));
    const body = el("tbody");
    for (const row of rows) {
      body.append(el("tr", ...row.map((value, index) => {
        const cell = el("td", value);
        cell.dataset.label = labels[index];
        return cell;
      })));
    }
    section.append(el("table", el("thead", head), body));
  }

  function render(data) {
    identity.textContent = data.user.name || data.user.email || data.user.id;
    const tier = { free: "Free", pro: "Pro", admin: "Admin" }[data.tier];
    const plan = el("section", el("h2", tr("当前会员", "Current tier")), el("strong", tier));
    if (data.tier === "pro" && data.tier_expires_at)
      plan.append(el("small", tr("有效期至 ", "Expires ") + time(data.tier_expires_at)));
    const quota = data.tier === "admin" ? tr("不限", "Unlimited") : data.daily_free_used + " / " + data.daily_free_limit;
    $("#summary").replaceChildren(plan,
      el("section", el("h2", tr("今日免费额度", "Today's free quota")), el("strong", quota),
        el("small", tr("已用 / 总额 · UTC+8", "Used / limit · UTC+8"))),
      el("section", el("h2", tr("积分余额", "Credit balance")), el("strong", data.balance)));
    const when = tr("时间", "Time") + " (UTC+8)";
    history($("#ledger"), tr("积分流水", "Credit Ledger"),
      [when, tr("原因", "Reason"), tr("变动", "Change"), tr("余额", "Balance")],
      data.ledger.map(r => [time(r.created_at), reasons[r.reason] || r.reason,
        (r.delta > 0 ? "+" : "") + r.delta, r.balance_after]));
    history($("#usage"), tr("问答消耗记录", "Usage History"),
      [when, tr("论文", "Paper"), tr("模型", "Model"), tr("思考强度", "Thinking"),
        tr("输入 / 输出", "Tokens in / out"), tr("计费", "Charge"), tr("状态", "Status")],
      data.usage.map(r => {
        const paper = el("a", r.slug);
        paper.href = "/papers/" + encodeURIComponent(r.slug) + "/";
        return [time(r.created_at), paper, r.model, modes[r.thinking_mode],
          r.prompt_tokens + " / " + r.output_tokens, charges[r.charge_type], statuses[r.status] || r.status];
      }));
    account.hidden = false;
  }

  function signIn() {
    account.hidden = true;
    input.value = "";
    const link = el("a", tr("登录", "Sign in"));
    link.href = api + "/auth/google/start?" + new URLSearchParams({ origin: location.origin, next: "/billing/" });
    identity.replaceChildren(link);
    notice.textContent = tr("登录后查看额度与账单。", "Sign in to view your billing history.");
  }

  async function refresh(success = "") {
    notice.textContent = tr("正在更新…", "Updating…");
    try {
      const response = await request("billing");
      if (response.status === 401) return signIn();
      if (!response.ok) throw new Error();
      render(await response.json());
      notice.textContent = success;
    } catch {
      notice.textContent = success + tr("账单加载失败，请刷新页面。", " Could not load billing. Please reload.");
    }
  }

  form.onsubmit = async event => {
    event.preventDefault();
    const code = input.value.trim();
    if (!code || submit.disabled) return;
    submit.disabled = input.disabled = true;
    notice.textContent = tr("正在兑换…", "Redeeming…");
    try {
      const response = await request("redeem", { method: "POST",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
      if (response.status === 401) return signIn();
      if ([400, 404, 409].includes(response.status)) {
        notice.textContent = tr("兑换码无效、已过期或已使用。", "Invalid, expired or already used code.");
        return;
      }
      if (!response.ok) throw new Error();
      input.value = "";
      await refresh(tr("兑换成功。", "Code redeemed."));
    } catch {
      notice.textContent = tr("兑换失败，请重试。", "Could not redeem this code. Please try again.");
    } finally {
      submit.disabled = input.disabled = false;
    }
  };
  window.addEventListener("pageshow", event => {
    if (event.persisted) {
      account.hidden = true;
      identity.replaceChildren();
      refresh();
    }
  });
  refresh();
})();
