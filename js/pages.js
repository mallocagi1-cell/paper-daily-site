(function () {
  "use strict";
  const IS_EN = (document.documentElement.lang || "").toLowerCase().indexOf("en") === 0;
  function TR(zh, en) { return IS_EN ? en : zh; }
  // Paper Daily static SPA — design direction C "Newsletter / magazine" (2026-10-10).
  // Display order everywhere (user preference); data.json "tracks" overrides at boot.
  let TRACKS = ["generative", "personalization", "retrieval", "agentic", "infra", "frontier", "embodied"];
  let TRACK_LABELS = {
    personalization: "Personalization", generative: "Generative", retrieval: "AI Search",
    agentic: "Agentic", infra: "Infra", frontier: "Frontier", embodied: "Embodied AI",
  };
  let TRACK_ZH = {
    personalization: TR("个性化推荐", ""), generative: TR("生成式推荐", ""), retrieval: TR("AI 搜索", ""),
    agentic: TR("智能体搜索", ""), infra: TR("系统与索引", ""), frontier: TR("大模型前沿", ""), embodied: TR("具身智能", ""),
  };
  // Track scope (redefined 2026-10-24): shown as a tooltip on the track tabs.
  const TRACK_DESC = {
    personalization: TR("推荐建模（非生成式）：长序列/用户兴趣建模、多目标/多任务、模型结构、特征交叉、CTR/CVR、位置偏差、校准，以及推荐模型 Scaling Law / Scaling Up",
      "Recsys modelling (non-generative): long user-behaviour sequences, user interest, multi-objective/multi-task, architecture, feature crossing, CTR/CVR, position bias, calibration, plus recsys scaling laws / scaling up"),
    generative: TR("生成式推荐：语义 ID、生成式召回/排序、端到端生成式链路，以及基于 LLM 的推荐（含对话式推荐）",
      "Generative recommendation: semantic IDs, generative retrieval/ranking, end-to-end generative pipelines, plus LLM-based recommenders incl. conversational recommendation"),
    retrieval: TR("AI 搜索：查询理解与改写、语义召回、多模态匹配、相关性与重排、RAG 链路、问答与深度研究；Agent 论文只收信息获取类，通用 Agent 不收（2026-10-24 起合并原检索与智能体搜索）",
      "AI Search: query understanding & rewriting, semantic retrieval, multimodal matching, relevance & reranking, RAG pipelines, QA & deep research; agent papers only when the task is information-seeking, generic agents excluded (merges the former Retrieval and Agentic tracks from 2026-10-24)"),
    agentic: TR("智能体搜索（旧方向，仅 2026-10-24 之前的日报；之后并入 AI 搜索）", "Agentic search (legacy track, issues before 2026-10-24; merged into AI Search afterwards)"),
    frontier: TR("大模型前沿：科研自动化、通用智能体、推理与后训练",
      "Frontier: automated research, general agents, reasoning and post-training"),
    embodied: TR("具身智能（2026-10-27 至 2026-12-06）：VLA 与机器人基础模型、机器人操作与移动、具身规划与世界模型、仿真到真机、人形与灵巧手",
      "Embodied AI (2026-10-27 to 2026-12-06): vision-language-action and robot foundation models, manipulation and navigation, embodied planning and world models, sim-to-real, humanoids and dexterous hands"),
  };
  // AI Search merge (2026-10-24): `retrieval` slug = AI Search; agentic -> retrieval alias from the cutover on.
  let AI = { cutover: "2026-10-24", track: "retrieval", alias: { agentic: "retrieval" }, subarea_labels: {
    query: { zh: "查询理解与改写", en: "Query Understanding & Rewriting" }, retrieval: { zh: "语义召回", en: "Semantic Retrieval" },
    multimodal: { zh: "多模态匹配", en: "Multimodal Matching" }, relevance: { zh: "相关性与重排", en: "Relevance & Reranking" },
    rag: { zh: "RAG 链路", en: "RAG Pipeline" }, qa: { zh: "问答与深度研究", en: "QA & Deep Research" } } };
  function aiMerged(date) { return !!date && date >= AI.cutover; }
  function aliasTrack(t, date, available) {
    const to = AI.alias && AI.alias[t];
    return to && aiMerged(date) && (!available || (available.indexOf(t) === -1 && available.indexOf(to) !== -1)) ? to : t;
  }
  function subareaHtml(p, track) {
    if (track !== AI.track || !p || !p.subarea) return "";
    const L = (AI.subarea_labels || {})[p.subarea];
    if (!L) return "";
    return '<span class="chip sub" title="' + escapeHtml(TR("AI 搜索子方向 · " + L.en, "AI Search sub-area · " + L.en)) + '">' + escapeHtml(TR(L.zh, L.en)) + "</span>";
  }
  function trackTitle(t) { return TRACK_DESC[t] ? ' title="' + escapeHtml(TRACK_DESC[t]) + '"' : ""; }
  const SOURCE_LABELS = {
    arxiv: "arXiv", huggingface: "HuggingFace", semantic_scholar: "Semantic Scholar",
    github: "GitHub", web_search: TR("网页来源", "Web source"), blog_rss: TR("技术博客", "Tech blog"),
  };
  const DIMS = [
    ["business_relevance", "Relevance", TR("相关", "Rel")], ["technical_novelty", "Novelty", TR("新颖", "Nov")],
    ["practicality", "Practical", TR("实用", "Prac")], ["evidence_quality", "Evidence", TR("证据", "Evid")],
    ["timeliness", "Timely", TR("时效", "Time")],
  ];
  const WEEKDAY_ZH = [TR("日", "Sun"), TR("一", "Mon"), TR("二", "Tue"), TR("三", "Wed"), TR("四", "Thu"), TR("五", "Fri"), TR("六", "Sat")];

  let DATA = { days: [], day_count: 0, latest_date: null, generated_at: "" };
  let reportCache = {};

  // ---------- small helpers ----------
  // ==text== -> key-info highlight (bold + accent); apply after escaping
  // concept tip [[词|解释]] -> same span.ct as dive pages (seo.ct); runs on already-escaped text
  const CT_RX = /\[\[([^\[\]|]+)\|([^\[\]]+)\]\]/g;
  function ctText(s) {
    return String(s).replace(CT_RX, function (_, w, t) {
      return '<span class="ct" role="button" tabindex="0" aria-expanded="false" data-tip="' + t.trim() + '">' + w + "</span>";
    });
  }
  function hlText(s) { return ctText(s).replace(/==(?=\S)(.+?)(?<=\S)==/g, '<strong class="hl">$1</strong>'); }
  function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function num(v) {
    const n = Number(v);
    return v === null || v === undefined || v === "" || !isFinite(n) ? null : n;
  }
  function fmt2(v) { const n = num(v); return n === null ? "-" : n.toFixed(2); }
  function pad2(v) { const n = parseInt(v, 10); return isNaN(n) ? escapeHtml(v) : (n < 10 ? "0" + n : String(n)); }
  function weekdayChinese(dateStr) {
    const d = new Date(dateStr + "T00:00:00");
    return Number.isNaN(d.getTime()) ? "" : TR("周", "") + WEEKDAY_ZH[d.getDay()];
  }
  function trackClass(t) { return "t-" + String(t || "").toLowerCase().replace(/[^a-z0-9_-]/g, ""); }
  function trackLabel(t) { return TRACK_LABELS[t] || t; }
  // Reader-facing provenance for web-fallback / blog sources (internal `source` values unchanged).
  const PROGRAM_RE = /(\/(session|sessions|program|programme|schedule|accepted|accepted-papers|proceedings|agenda)s?([-\/_#]|\d|$)|programs\.sigchi\.org\/|\/program\/content\/|openreview\.net\/(group|forum))/i;
  const BLOG_RE = /(\/blog|blog\.|\/engineering|\/research\/(blog|pubs?)|tech\.meituan|medium\.com|developer\.nvidia\.com|substack\.com|\/news\/|\/posts?\/|ai\.meta\.com|research\.google|openai\.com\/(index|research)|mp\.weixin\.qq\.com|zhuanlan\.zhihu|juejin\.cn|infoq\.)/i;
  function sourceLabel(src, url) {
    const s = String(src || "").toLowerCase(), u = String(url || "");
    const blogSrc = /_blog$/.test(s) || s === "blog_rss" || s === "industry_blog";
    const webSrc = s === "web_search" || s === "web" || s === "websearch";
    if (webSrc && /arxiv\.org\//i.test(u)) return "arXiv";
    if (webSrc && /openreview\.net\/forum/i.test(u)) return "OpenReview";
    if (webSrc && PROGRAM_RE.test(u)) return TR("会议日程", "Conference program");
    if (blogSrc || ((webSrc) && BLOG_RE.test(u))) return TR("技术博客", "Tech blog");
    if (webSrc) return TR("网页来源", "Web source");
    if (s === "conference_papers") return hostLabel(u);
    return SOURCE_LABELS[src] || src || "Unknown";
  }
  // Conference-source records (OpenAlex / OpenReview / DBLP) are labelled by the host they link to, never by the
  // generic word "Conference" (2026-10-27); mirrors report_render.host_label.
  function hostLabel(u) {
    if (/arxiv\.org\/|doi\.org\/10\.48550\/arxiv/i.test(u)) return "arXiv";
    if (/openreview\.net\//i.test(u)) return "OpenReview";
    if (/(^|\/\/)(dx\.)?doi\.org\/|dl\.acm\.org\/doi\//i.test(u)) return "DOI";
    if (/dblp\.(org|uni-trier\.de)\//i.test(u)) return "DBLP";
    if (/openalex\.org\//i.test(u)) return "OpenAlex";
    if (/ceur-ws\.org\//i.test(u)) return "CEUR-WS";
    if (/aclanthology\.org\//i.test(u)) return "ACL Anthology";
    return TR("原文", "Source");
  }
  // verified venue ("KDD 2026") for conference-source records, else sourceLabel (report_render.paper_source_label)
  function paperSource(p) {
    const b = p && p.venue_badge;
    if (p && p.source === "conference_papers" && b && b.label && b.url && /^https?:\/\//.test(b.url)) return b.label;
    return sourceLabel(p && p.source, p && p.url);
  }
  function truncate(text, n) { const t = String(text || ""); return t.length <= n ? t : t.slice(0, n) + "..."; }
  function companiesOf(p) {
    let c = p.company || [];
    if (typeof c === "string") c = [c];
    return c.filter(Boolean).map(String);
  }
  function compHtml(p, max) {
    const L = (p.company_logos && p.company_logos.length) ? p.company_logos
      : companiesOf(p).map(function (n) { return { name: n, logo: null, hue: 210 }; });
    return L.slice(0, max || 99).map(function (c) {
      const icon = c.logo
        ? '<img class="clogo" src="' + escapeHtml((document.documentElement.getAttribute("data-root") || "") + c.logo) + '" alt="" width="16" height="16" loading="lazy" decoding="async" onerror="this.remove()">'
        : '<span class="clogo mono" style="--h:' + (Number(c.hue) || 0) + '" aria-hidden="true">' + escapeHtml(String(c.name || "?").trim().charAt(0).toUpperCase()) + "</span>";
      return '<span class="cname">' + icon + escapeHtml(c.name) + "</span>";
    });
  }
  function venueHtml(p) {
    const b = p.venue_badge;
    if (!b || !b.url || !/^https?:\/\//.test(b.url)) return "";
    const root = document.documentElement.getAttribute("data-root") || "";
    return '<a class="vbadge" href="' + escapeHtml(b.url) + '" target="_blank" rel="noopener" title="' +
      escapeHtml(TR("录用于 " + b.label, b.title || b.label)) + '"><img class="vlogo" src="' + escapeHtml(root + b.logo) +
      '" alt="" height="14" loading="lazy" decoding="async" onerror="this.remove()">' + TR("已录用 ", "") + escapeHtml(b.label) + "</a>";
  }
  function linkLabel(p) {
    const url = String(p.url || "");
    if (url.indexOf("arxiv.org") !== -1) return "arXiv";
    return p.source ? paperSource(p) : TR("原文", "Source");
  }
  function dimLine(sc) {
    if (!sc || typeof sc !== "object" || !Object.keys(sc).length) return "";
    return DIMS.map(function (d) { return d[1] + " " + escapeHtml(sc[d[0]] != null ? sc[d[0]] : "-"); }).join(" · ");
  }
  function xpBlock(inner, cls) {
    return '<div class="xp ' + (cls || "") + '"><div class="xp-body">' + inner +
      TR('</div><button type="button" class="xp-btn" aria-expanded="false">展开全文 &#9662;</button></div>', '</div><button type="button" class="xp-btn" aria-expanded="false">Read more &#9662;</button></div>');
  }
  function measureXp(root) {
    (root || document).querySelectorAll(".xp").forEach(function (x) {
      if (x.classList.contains("open")) return;
      const b = x.querySelector(".xp-body");
      if (b) x.classList.toggle("can", b.scrollHeight > b.clientHeight + 2);
    });
  }
  function readingMinutes(dr) {
    return dr.minutes || (dr.chars ? Math.ceil(dr.chars / 400) : 0);
  }

  function sourceAttrs(url) {
    return 'href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer"';
  }

  function cardTitle(title, dive, url) {
    const attrs = dive ? 'href="' + dive + '"' : url ? sourceAttrs(url) : "";
    return attrs ? "<a " + attrs + ">" + title + "</a>" : title;
  }

  const DAILY_OWL = '<svg class="pd-daily-owl owl" xmlns="http://www.w3.org/2000/svg" viewBox="8 6 48 52" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path class="o c" d="M13 9.5 22.5 18.2C25.3 16.9 28.6 16.2 32 16.2S38.7 16.9 41.5 18.2L51 9.5 49 24.6C51 28 52 31.4 52 35.2 52 42.8 43 48 32 48S12 42.8 12 35.2C12 31.4 13 28 15 24.6Z" stroke-width="3"/><circle class="c" cx="24.3" cy="31.5" r="6.9"/><circle class="c" cx="39.7" cy="31.5" r="6.9"/><path d="M31.2 30.9Q32 29.3 32.8 30.9" stroke-width="2.2"/><circle class="f" cx="24.3" cy="33.4" r="2.9"/><circle class="h" cx="25.3" cy="32.4" r=".9"/><circle class="f" cx="39.7" cy="33.4" r="2.9"/><circle class="h" cx="40.7" cy="32.4" r=".9"/><path d="M19.2 22.6 28.8 24.2M44.8 22.6 35.2 24.2" stroke-width="2.4"/><path class="r" d="M10.6 44.2Q21.3 41 32 45 42.7 41 53.4 44.2V56Q42.7 53.4 32 57 21.3 53.4 10.6 56Z"/><path class="c o" d="M13 43Q22.6 40.2 32 43.8V55Q22.6 51.6 13 54ZM51 43Q41.4 40.2 32 43.8V55Q41.4 51.6 51 54Z" stroke-width="2.4"/><path d="M17 46.6q4.6-1.2 10 .4M37 47q5.4-1.6 10-.4" stroke-width="1.5"/></svg>';

  function cardFooter(p, dive, weekly) {
    const source = p.url ? '<a class="paper-source" ' + sourceAttrs(p.url) + '>' + escapeHtml(linkLabel(p)) + " ↗</a>" : "";
    const authors = escapeHtml(truncate(p.authors, weekly ? 120 : 100));
    let cta = "";
    if (dive && weekly) {
      const minutes = readingMinutes(p.deep_reading);
      const time = minutes ? " · " + escapeHtml(minutes) + TR(" 分钟", " min") : "";
      cta = '<a class="chip deep dive-cta" href="' + dive + '">📖 ' + TR("深度解读", "Deep dive") + time + ' →</a>';
    } else if (dive) {
      cta = '<a class="dr-read-link dive-cta" href="' + dive + '" aria-label="' + TR("阅读深度解读", "Read deep dive") + '">' +
        DAILY_OWL + '<span class="lbl">' + TR("深度解读", "Deep read") + '<span class="ar">→</span></span></a>';
    }
    return '<div class="row-foot"><div class="foot-links"><span>' + authors + '</span>' + source + '</div><div class="card-actions">' + cta + '</div></div>';
  }

  // ---------- routes (clean URLs, 2026-10-26) ----------
  // Real paths, relative to the shell's <base href> ("/" or "/en/"); every one is also a static page:
  //   ""  (latest day)  |  <date>/  (default = first track)  |  <date>/<track>/  |  archive/  (latest day, picker open)
  //   weekly/  (latest week)  |  weekly/<yyyy>-w<ww>/  |  weekly/<yyyy>-w<ww>/<track>/      (ISO week of the Monday)
  //   "#paper-<id>" on a day view scrolls to / highlights that paper card.
  // Legacy hash routes (#/view/<date>/<track>?p=<id>, #/<date>/<track>, #/reports/..., #/weekly[/<monday>][/<track>],
  // #/weekly/<track>, #/archive) are still parsed and replaced by their clean URL (history.replaceState) on render.
  const BASE = (function () { try { return new URL(document.baseURI).pathname; } catch (e) { return "/"; } })();
  const isDate = function (s) { return /^\d{4}-\d{2}-\d{2}$/.test(s || ""); };
  function relPath() {
    let p = location.pathname;
    p = p.indexOf(BASE) === 0 ? p.slice(BASE.length) : p.replace(/^\//, "");
    return p.replace(/(^|\/)index\.html$/, "$1");
  }
  function hashFocus() {
    const h = location.hash || "";
    if (h.indexOf("#paper-") !== 0) return null;
    try { return decodeURIComponent(h.slice(7)); } catch (e) { return h.slice(7); }
  }
  function parseLegacyHash(full) {
    const qi = full.indexOf("?");
    const raw = (qi >= 0 ? full.slice(0, qi) : full) || "/";
    let focus = null;
    if (qi >= 0) {
      full.slice(qi + 1).split("&").forEach(function (kv) {
        const i = kv.indexOf("=");
        if (i > 0 && kv.slice(0, i) === "p") {
          try { focus = decodeURIComponent(kv.slice(i + 1)); } catch (e) { focus = kv.slice(i + 1); }
        }
      });
    }
    const parts = raw.split("/").filter(Boolean);
    if (parts[0] === "weekly") {
      return { weekly: true, week: isDate(parts[1]) ? parts[1] : null, track: (isDate(parts[1]) ? parts[2] : parts[1]) || null, legacy: true };
    }
    if (parts[0] === "archive") return { date: null, track: null, archive: true, legacy: true };
    if ((parts[0] === "view" || parts[0] === "reports") && isDate(parts[1])) {
      return { date: parts[1], track: parts[2] || null, focus: focus, legacy: true };
    }
    if (isDate(parts[0])) return { date: parts[0], track: parts[1] || null, focus: focus, legacy: true };
    return { date: null, track: null, legacy: true };
  }
  function parseRoute() {
    if ((location.hash || "").indexOf("#/") === 0) return parseLegacyHash(location.hash.slice(1));
    const parts = relPath().split("/").filter(Boolean);
    if (parts[0] === "weekly") {
      const m = /^(\d{4})-w(\d{2})$/.exec(parts[1] || "");
      return { weekly: true, weekLabel: m ? parts[1] : null, track: (m ? parts[2] : parts[1]) || null };
    }
    if (parts[0] === "archive") return { date: null, track: null, archive: true };
    if (isDate(parts[0])) return { date: parts[0], track: parts[1] || null, focus: hashFocus() };
    return { date: null, track: null, focus: hashFocus(), home: true };
  }
  function reportDataHref(date, track) { return "reports/" + date + "/" + track + "/report_data.json"; }
  function deepPath(slug) { return "papers/" + encodeURIComponent(slug) + "/"; }
  function dayPath(date, track) {
    const i = dayIndex(date);
    const ts = i >= 0 ? orderTracks(DATA.days[i].tracks) : [];
    return date + "/" + (track && ts.length && track !== ts[0] ? track + "/" : "");
  }
  function paperFrag(id) { return id ? "#paper-" + encodeURIComponent(id).replace(/%3A/gi, ":") : ""; }
  function weekLabel(w) { return w.iso_year + "-w" + ("0" + w.iso_week).slice(-2); }
  function weekPath(w, track) {
    const wt = weekTracks(w);
    return "weekly/" + weekLabel(w) + "/" + (track && track !== wt[0] ? track + "/" : "");
  }
  // in-app navigation: real URL in the address bar, no reload (the target is also a static page)
  function navigate(path, replace) {
    try {
      if (replace) history.replaceState(null, "", path || BASE);
      else history.pushState(null, "", path || BASE);
    } catch (e) { location.href = path || BASE; return; }
    render();
    if (!replace && !swipeScrollY) window.scrollTo(0, 0);
  }
  // ---------- day report body (lead story + cards) ----------
  function paperAttrs(p, track) {
    return ["id", "title", "url", "track"].map(function (key) {
      const value = key === "track" ? track : key === "id" ? (p.id || p.paper_id || p.url || p.title) : p[key];
      return 'data-paper-' + key + '="' + escapeHtml(String(value || "")) + '"';
    }).join(" ");
  }

  function pidOf(p, i) { return String(p.id || "p" + i); }

  function insightInner(p) {
    let s = "";
    if (p.key_insight) s += '<p><b class="lab">INSIGHT</b>' + hlText(escapeHtml(p.key_insight)) + "</p>";
    if (p.business_connection) s += TR('<p><b class="lab">业务关联</b>', '<p><b class="lab">Business link</b>') + escapeHtml(p.business_connection) + "</p>";
    if (p.evidence) s += TR('<p><b class="lab">证据</b>', '<p><b class="lab">Evidence</b>') + escapeHtml(p.evidence) + "</p>";
    return s;
  }

  function titleText(text) {
    if (!text.includes("&")) return text;
    const decoder = document.createElement("textarea");
    decoder.innerHTML = text.replace(/</g, "&lt;");
    return decoder.value;
  }

  function cardTitles(p) {
    const title = p.title || "Untitled";
    const zh = !IS_EN && ((p.title_zh || "").trim() || (p.headline_zh || "").trim());
    const localized = zh && titleText(zh);
    const heading = localized && localized !== titleText(title).trim() ? localized : title;
    return {
      heading: escapeHtml(heading),
      subtitle: heading !== title ? '<div class="sub-en">' + escapeHtml(title) + '</div>' : ""
    };
  }

  function dailyDive(p) {
    const dr = p.deep_reading;
    return dr && dr.slug && (!dr.status || dr.status === "completed") ? deepPath(dr.slug) : "";
  }

  function paperBadges(paper, track) {
    return venueHtml(paper) + subareaHtml(paper, track) +
      compHtml(paper, 3).map(c => '<span class="chip">' + c + '</span>').join("");
  }

  function dailyRow(p, i, track) {
    const badges = paperBadges(p, track);
    const dive = dailyDive(p);
    const titles = cardTitles(p);
    const summary = (p.summary || p.key_insight || "").replace(/<mark>(.+?)<\/mark>/g, "==$1==");
    return '<article class="daily-paper ' + (i ? "item " : "lead ") + trackClass(track) +
      '" id="paper-' + escapeHtml(pidOf(p, i)) + '" ' + paperAttrs(p, track) + ' data-card>' +
      '<div class="top"><span class="idx">' + pad2(i + 1) + '</span>' +
      (i ? "" : '<span class="lead-tag">' + TR("今日必读", "Lead Story") + '</span>') +
      '<span class="score">' + fmt2(p.total_score == null ? p.adjusted_score : p.total_score) + ' / 5</span>' +
      (i && dive ? '<span class="deep-tag">' + TR("深度解读", "Deep dive") + '</span>' : "") +
      '<time>' + escapeHtml(p.published) + '</time></div><h2>' +
      cardTitle(titles.heading, dive, p.url) + '</h2>' + titles.subtitle +
      (badges ? '<div class="daily-badges">' + badges + '</div>' : "") +
      '<p>' + hlText(escapeHtml(summary)) + '</p>' + cardFooter(p, dive, false) + '</article>';
  }

  function renderReportBody(report, r) {
    const papers = (report.papers || []).filter(p => p.card_status !== "withheld");
    let out = "";
    const n = papers.length;
    const dives = papers.filter(p => dailyDive(p)).length;
    const stats = TR(n + " 篇精选 · " + dives + " 篇深读",
      n + (n === 1 ? " pick" : " picks") + " · " + dives + (dives === 1 ? " deep dive" : " deep dives"));
    const brief = '<span class="brief"><b>' + TR("HOOT 导读", "HOOT") + '</b>' + stats + '</span>';
    if (n && n <= 3) out = '<div class="brief-strip">' + brief + '</div>';
    if (n > 3) {
      out += '<details class="issue-toc"><summary>' + brief + TR("本期目录", "Contents") + '</summary><ol>' +
        papers.map(function (p, i) {
          return '<li><a class="outline-paper" href="#paper-' + escapeHtml(pidOf(p, i)) + '" title="' + escapeHtml(p.title) + '"><i>' +
            pad2(i + 1) + "</i><span>" + cardTitles(p).heading + "</span></a></li>";
        }).join("") + "</ol></details>";
    }
    if (!papers.length) {
      out += TR('<div class="empty-state"><span class="icon">&#128237;</span><h3>本期无入选论文</h3><p>该方向当日没有入选论文。</p></div>', '<div class="empty-state"><span class="icon">&#128237;</span><h3>No papers selected</h3><p>No papers were selected for this track on this day.</p></div>');
    } else {
      out += papers.map((p, i) => dailyRow(p, i, r.track)).join("");
    }
    return out;
  }

  // ---------- day view (往期 date navigator + track ribbon) ----------
  const state = { view: "daily", date: null, week: null, track: null, pickerOpen: false };

  function orderTracks(list) {
    return (list || []).slice().sort(function (a, b) {
      const ia = TRACKS.indexOf(a), ib = TRACKS.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
  }
  function dayIndex(date) {
    for (let i = 0; i < DATA.days.length; i++) if (DATA.days[i].date === date) return i;
    return -1;
  }
  function nearestDayIndex(date) {
    const target = new Date(date + "T00:00:00").getTime();
    if (Number.isNaN(target)) return 0;
    let best = 0, bestDiff = Infinity;
    DATA.days.forEach(function (d, i) {
      const diff = Math.abs(new Date(d.date + "T00:00:00").getTime() - target);
      if (diff < bestDiff) { bestDiff = diff; best = i; }
    });
    return best;
  }
  // Resolve a (possibly partial / stale) route to an existing date + track.
  function resolve(route) {
    let idx = 0, notice = "";
    if (route.date) {
      idx = dayIndex(route.date);
      if (idx < 0) {
        idx = nearestDayIndex(route.date);
        notice = route.date + TR(" 没有日报，已显示最近的 ", " has no issue; showing the nearest, ") + DATA.days[idx].date;
      }
    }
    const day = DATA.days[idx];
    const tracks = orderTracks(day.tracks);
    let track = tracks[0] || "";
    if (route.track) {
      const to = aliasTrack(route.track, day.date, tracks); // agentic -> AI Search from the cutover
      if (to !== route.track) {
        route.track = to;
      }
    }
    if (route.track) {
      if (tracks.indexOf(route.track) !== -1) track = route.track;
      else if (!notice) notice = day.date + TR(" 没有 ", " has no ") + trackLabel(route.track) + TR(" 日报，已显示 ", " issue; showing ") + trackLabel(track);
    }
    return { idx: idx, date: day.date, tracks: tracks, track: track, notice: notice };
  }
  function go(date, track) { navigate(dayPath(date, track)); }
  function issueNo(idx) { const d = DATA.days[idx]; return d && d.issue_no ? d.issue_no : DATA.days.length - idx; } // counted from the oldest day; latest = day_count

  // 2026-11-01 (Felix, option A): the nav issue label ("第 N 期" / "Issue N") is gone; the date bar keeps it.
  function setBodyTrack(track) {
    document.body.className = document.body.className.replace(/\bt-[a-z0-9_-]+\b/g, "").trim() + " " + trackClass(track);
  }

  function renderDateNav(r) {
    const n = DATA.days.length;
    const issue = TR("第 ", "Issue ") + issueNo(r.idx) + TR(" 期", "");
    const oldest = DATA.days[n - 1].date;
    const latest = DATA.days[0].date;
    const items = DATA.days.map(function (d) {
      const badges = orderTracks(d.tracks).map(function (t) {
        return '<span class="dp-track-badge ' + trackClass(t) + '">' + escapeHtml(trackLabel(t)) + "</span>";
      }).join("");
      return '<li class="date-picker-item' + (d.date === r.date ? " active" : "") + '" data-date="' + escapeHtml(d.date) +
        '" tabindex="0" role="option"><span class="dp-date">' + escapeHtml(d.date) + '</span><span class="dp-weekday">' +
        escapeHtml(weekdayChinese(d.date)) + '</span><span class="dp-tracks">' + badges + "</span></li>";
    }).join("");
    return (
      '<div class="date-nav" id="date-nav">' +
      '<div class="date-label" id="date-label" role="button" tabindex="0" aria-haspopup="listbox" aria-expanded="' +
      (state.pickerOpen ? "true" : "false") + TR('" title="往期：选择日期">', '" title="Archive: pick a date">') +
      '<time datetime="' + escapeHtml(r.date) + '">' + escapeHtml(r.date.slice(5)) + "</time>" +
      '<span class="daily-issue"> · ' + issue + '</span>' +
      '<span class="date-caret' + (state.pickerOpen ? " open" : "") + '">▾</span></div>' +
      '<div class="date-picker-dropdown" id="date-picker"' + (state.pickerOpen ? "" : " hidden") + ">" +
      '<div class="daily-picker-issue">' + issue + '</div>' +
      '<div class="date-picker-jump"><input type="date" id="date-jump" value="' + escapeHtml(r.date) + '" min="' + escapeHtml(oldest) +
      '" max="' + escapeHtml(latest) + TR('" aria-label="跳转日期"><button type="button" data-date-go>Go</button></div>', '" aria-label="Jump to date"><button type="button" data-date-go>Go</button></div>') +
      TR('<div class="date-picker-count">往期 · ', '<div class="date-picker-count">Archive · ') + n + TR(" 天有日报（无日报的日期自动跳到最近一期）</div>", " English issues (dates without one jump to the nearest)</div>") +
      '<ul class="date-picker-list" role="listbox">' + items + "</ul></div></div>"
    );
  }

  const mobileDaily = window.matchMedia("(max-width:720px)");
  function anchorOffset() {
    return mobileDaily.matches ? document.querySelector(".navwrap").offsetHeight + 8 : 16;
  }
  function placeDailyPicker() {
    const bar = document.querySelector(".daily-controls:not(.weekly-controls) .issue-bar");
    const brand = document.querySelector(".nav .hb");
    const picker = document.getElementById("date-nav");
    if (!bar || !brand || !picker) return;
    if (mobileDaily.matches) brand.after(picker);
    else bar.prepend(picker);
  }
  mobileDaily.addEventListener("change", placeDailyPicker);

  let swipe = null;
  // Set only during the delegated tab click that commits a swipe.
  let swipeScrollY = 0;
  let swipeTab;
  function clickFromSwipe(tab) {
    swipeTab = tab;
    try { tab.click(); } finally { swipeTab = null; }
  }
  function reportViewportBottom() {
    const nav = document.querySelector(".mobile-nav");
    return nav && nav.offsetHeight ? nav.getBoundingClientRect().top : window.innerHeight;
  }
  let suppressClickUntil = 0;
  function overlayOpen() {
    const overlays = document.querySelectorAll(
      '#date-picker, #pk, #kh, #ct-pop, #pd-menu, #pd-notices, dialog[open], [role="dialog"], [aria-modal="true"]'
    );
    return Array.from(overlays).some(function (el) {
      return !el.hidden && el.getClientRects().length && getComputedStyle(el).visibility === "visible";
    });
  }
  function ownsHorizontalGesture(target) {
    if (target.closest(".daily-tabs, .mobile-nav, pre, code, table, .diagram, .mermaid, input, textarea, select, [contenteditable]")) return true;
    for (let el = target; el; el = el.parentElement) {
      if (el.scrollWidth > el.clientWidth + 4 && /^(auto|scroll)$/.test(getComputedStyle(el).overflowX)) return true;
    }
    return false;
  }
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const touchOptions = { passive: true, capture: true };
  const translate = x => "translate3d(" + x + "px,0,0)";

  // Measure in scroll-content coordinates so moving the row never feeds back
  // into the next frame. The resting underline inherits its tab's size and theme.
  let tabFrame;
  function tabPosition(el) {
    const row = el.closest(".daily-tabs");
    const rect = el.getBoundingClientRect();
    const left = rect.left - row.getBoundingClientRect().left + row.scrollLeft;
    const center = left + (rect.width - row.clientWidth) / 2;
    return {
      left, width: rect.width,
      color: getComputedStyle(el).getPropertyValue("--tc"),
      scroll: Math.max(0, Math.min(row.scrollWidth - row.clientWidth, center))
    };
  }

  function paintedTab(line) {
    const current = tabPosition(line);
    current.offset = current.left - tabPosition(line.parentElement).left;
    current.scroll = line.closest(".daily-tabs").scrollLeft;
    current.color = getComputedStyle(line).backgroundColor;
    return current;
  }

  function drawTabs(active, from, to, progress) {
    const line = active.querySelector(".tab-indicator");
    const mix = (a, b) => a + (b - a) * progress;
    line.style.left = ((from.offset || 0) + (to.left - from.left) * progress) + "px";
    line.style.width = mix(from.width, to.width) + "px";
    line.style.backgroundColor = "color-mix(in srgb," + from.color + "," + to.color + " " + progress * 100 + "%)";
    active.parentElement.scrollLeft = mix(from.scroll, to.scroll);
  }

  function followTabs(s, offset) {
    if (!s.tabTarget) return;
    drawTabs(s.active, s.tabStart, s.tabTarget, Math.abs(offset) / s.width);
  }

  function placeTabs(active, previous) {
    cancelAnimationFrame(tabFrame);
    const row = active.parentElement;
    const line = active.querySelector(".tab-indicator");
    line.removeAttribute("style");
    const destination = tabPosition(active);
    if (!previous || reducedMotion.matches || !mobileDaily.matches) {
      row.scrollLeft = destination.scroll;
      return;
    }
    // The active dot and bold label change tab widths on shell replacement.
    // Start at the old painted position, including any unfinished click animation.
    const start = performance.now();
    function slide(now) {
      if (!active.isConnected) return;
      const remaining = Math.max(0, 1 - Math.max(0, now - start) / 260);
      if (remaining && mobileDaily.matches && !reducedMotion.matches) {
        drawTabs(active, destination, previous, remaining ** 3);
        tabFrame = requestAnimationFrame(slide);
      } else {
        line.removeAttribute("style");
        row.scrollLeft = destination.scroll;
      }
    }
    slide(start);
  }

  function clearSwipe(keepTabs) {
    document.removeEventListener("touchmove", moveSwipe, true);
    if (!swipe) return;
    const s = swipe;
    swipe = null;
    if (s.animations) s.animations.forEach(animation => animation.cancel());
    if (s.preview) s.preview.remove();
    if (s.locked && !s.reduce) {
      cancelAnimationFrame(tabFrame);
      if (!keepTabs && s.active.isConnected) {
        const line = s.active.querySelector(".tab-indicator");
        placeTabs(s.active, parseFloat(line.style.left) ? paintedTab(line) : null);
      }
      // Synchronize pending CSSOM writes before removing the inline style in Chromium.
      s.body.getAttribute("style");
      for (const [attr, value] of Object.entries(s.original)) {
        if (value === null) s.body.removeAttribute(attr);
        else s.body.setAttribute(attr, value);
      }
    }
  }

  function showNeighbour(s, target) {
    if (s.preview) s.preview.remove();
    s.preview = null;
    s.target = target;
    if (!s.reduce) s.tabTarget = target ? tabPosition(target) : s.tabStart;
    if (!target || s.reduce) return;
    const preview = document.createElement("div");
    preview.className = "track-preview";
    preview.setAttribute("aria-hidden", "true");
    preview.setAttribute("inert", "");
    preview.style.top = s.top + "px";
    preview.style.bottom = s.bottomInset + "px";
    const content = document.createElement("div");
    content.className = "track-preview-content";
    preview.appendChild(content);
    document.body.appendChild(preview);
    s.preview = preview;
    const track = target.dataset.track;
    loadReport(state.date, track).then(function (report) {
      if (!preview.isConnected) return;
      // Strip anchors and account/keyboard hooks before attaching any preview cards.
      const template = document.createElement("template");
      template.innerHTML = renderReportBody(report, { track: track });
      template.content.querySelectorAll("[id]").forEach(el => el.removeAttribute("id"));
      template.content.querySelectorAll("[data-card]").forEach(function (card) {
        card.removeAttribute("data-card");
        for (const name of card.getAttributeNames()) {
          if (name.startsWith("data-paper-")) card.removeAttribute(name);
        }
      });
      content.appendChild(template.content);
      // The clipped preview scrolls independently. The browser clamps short reports
      // to their last screenful, or to zero if the entire report fits.
      preview.scrollTop = s.top - s.reportTop;
    }).catch(function () {}); // Real navigation handles failures and offers retry.
  }

  function moveSwipe(ev) {
    const s = swipe;
    if (ev.touches.length !== 1) return clearSwipe();
    const t = ev.touches[0];
    const dx = swipeDistance(s, t), dy = t.clientY - s.y;
    if (!s.locked) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 9) return;
      if (Math.abs(dy) >= Math.abs(dx)) return clearSwipe();
      s.locked = true;
      if (!s.reduce) {
        cancelAnimationFrame(tabFrame);
        s.tabStart = paintedTab(s.active.querySelector(".tab-indicator"));
        s.reportTop = s.body.getBoundingClientRect().top;
        s.top = Math.max(s.reportTop, document.querySelector(".navwrap").getBoundingClientRect().bottom,
          s.active.parentElement.getBoundingClientRect().bottom);
        s.bottomInset = window.innerHeight - reportViewportBottom();
        s.original = { style: s.body.getAttribute("style"), class: s.body.getAttribute("class") };
        s.body.classList.add("paging");
      }
    }
    if (ev.cancelable) ev.preventDefault();
    sampleSwipe(s, dx, ev.timeStamp);
    const direction = dx < 0 ? -1 : 1;
    if (direction !== s.direction) {
      s.direction = direction;
      showNeighbour(s, direction < 0 ? s.active.nextElementSibling : s.active.previousElementSibling);
    }
    if (s.reduce) return;
    positionPanels(s, s.target ? dx : dx * 0.27);
  }

  function swipeDistance(s, touch) {
    return Math.max(-s.width, Math.min(s.width, touch.clientX - s.x));
  }

  function positionPanels(s, offset) {
    followTabs(s, offset);
    s.offset = offset;
    s.body.style.transform = translate(offset);
    if (s.preview) s.preview.style.transform = translate(offset - s.direction * s.width);
  }

  function sampleSwipe(s, x, time) {
    const samples = s.samples;
    const last = samples[samples.length - 1];
    if (x === last.x) return;
    s.lastDirection = Math.sign(x - last.x);
    samples.push({ x, time });
    // Keep an earlier point even when the browser coalesces several moves into one.
    while (samples.length > 2 && samples[1].time <= time - 100) samples.shift();
  }

  function isFlick(s, releaseTime) {
    const samples = s.samples;
    const last = samples[samples.length - 1];
    if (releaseTime - last.time > 80 || s.lastDirection !== s.direction) return false;
    // Measure motion up to the last move, excluding the delay before touchend.
    let i = samples.length - 2;
    while (i > 0 && last.time - samples[i].time < 60) i--;
    const first = samples[i];
    return (last.x - first.x) * s.direction / Math.max(1, last.time - first.time) >= 0.35;
  }

  function finishSwipe(s, commit) {
    if (swipe !== s) return;
    const navigate = commit && s.target.isConnected && !overlayOpen();
    if (!s.reduce) followTabs(s, navigate ? s.direction * s.width : 0);
    clearSwipe(navigate);
    if (navigate) {
      suppressClickUntil = performance.now() + 450;
      swipeScrollY = window.scrollY;
      try { clickFromSwipe(s.target); } finally { swipeScrollY = 0; }
    }
  }

  document.addEventListener("touchstart", function (ev) {
    const settling = swipe && swipe.animations && ev.touches.length === 1;
    if (!settling) clearSwipe();
    suppressClickUntil = 0;
    if (!mobileDaily.matches || state.view !== "daily" || ev.touches.length !== 1) return;
    const t = ev.touches[0];
    if (t.clientX < 24 || t.clientX > window.innerWidth - 24) return;
    const active = document.querySelector(".daily-tabs .track-tab.active");
    const body = document.getElementById("report-body");
    if (!active || !body || overlayOpen() || ownsHorizontalGesture(ev.target)) return;
    let start = 0;
    if (settling) {
      // Freeze the composited frame, then continue from that exact displacement.
      const offset = new DOMMatrixReadOnly(getComputedStyle(body).transform).m41;
      cancelAnimationFrame(tabFrame);
      swipe.animations.forEach(function (animation) {
        animation.onfinish = null;
        animation.cancel();
      });
      swipe.animations = null;
      positionPanels(swipe, offset);
      start = swipe.target ? offset : offset / 0.27;
    } else {
      swipe = { active, body, width: window.innerWidth, reduce: reducedMotion.matches };
    }
    swipe.x = t.clientX - start;
    swipe.y = t.clientY;
    swipe.lastDirection = 0;
    swipe.samples = [{ x: start, time: ev.timeStamp }];
    document.addEventListener("touchmove", moveSwipe, { passive: false, capture: true });
  }, touchOptions);
  document.addEventListener("touchcancel", () => clearSwipe(), touchOptions);
  let lastWidth = window.innerWidth;
  window.addEventListener("resize", function () {
    if (lastWidth === window.innerWidth) return;
    lastWidth = window.innerWidth;
    // A queued resize may arrive after a new gesture started at the new width.
    if (swipe?.width === lastWidth) return;
    clearSwipe();
    const active = document.querySelector(".daily-tabs:not(.weekly-tabs) .active");
    if (mobileDaily.matches && active && !swipe) placeTabs(active);
  });
  document.addEventListener("touchend", function (ev) {
    const s = swipe;
    if (!s || s.animations) return;
    document.removeEventListener("touchmove", moveSwipe, true);
    if (!s.locked || ev.touches.length || ev.changedTouches.length !== 1 || overlayOpen()) return clearSwipe();
    suppressClickUntil = performance.now() + 450;
    const dx = swipeDistance(s, ev.changedTouches[0]);
    sampleSwipe(s, dx, ev.timeStamp);
    const commit = s.target && Math.sign(dx) === s.direction &&
      (Math.abs(dx) > s.width * 0.3 || isFlick(s, ev.timeStamp));
    if (s.reduce) return finishSwipe(s, commit);

    const end = commit ? s.direction * s.width : 0;
    const timing = { duration: 280 + 60 * Math.abs(end - s.offset) / s.width,
      easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" };
    function settle(panel, to) {
      return panel.animate([{ transform: panel.style.transform }, { transform: translate(to) }], timing);
    }
    s.animations = [settle(s.body, end)];
    if (s.preview) s.animations.push(settle(s.preview, end - s.direction * s.width));
    // Use the panel's eased progress, including when a second touch grabs it.
    function followSettle() {
      const progress = s.animations[0].effect.getComputedTiming().progress;
      followTabs(s, s.offset + (end - s.offset) * progress);
      tabFrame = requestAnimationFrame(followSettle);
    }
    tabFrame = requestAnimationFrame(followSettle);
    s.animations[0].onfinish = () => finishSwipe(s, commit);
  }, touchOptions);
  // A compatibility click can hit a different card after render. A new touch starts a fresh tap.
  document.addEventListener("click", function (ev) {
    if (!suppressClickUntil || !mobileDaily.matches || !ev.detail || performance.now() > suppressClickUntil) return;
    suppressClickUntil = 0;
    ev.preventDefault();
    ev.stopImmediatePropagation();
  }, true);

  function renderShell(r, content = reportLoading) {
    const oldLine = mobileDaily.matches && !reducedMotion.matches && document.querySelector(".daily-tabs .tab-indicator");
    const previous = oldLine && paintedTab(oldLine);
    const main = document.getElementById("main");
    const day = DATA.days[r.idx];
    const meta = day.meta || {};
    const tabs = r.tracks.map(function (t) {
      const c = meta[t] && meta[t].papers_selected != null ? meta[t].papers_selected : "-";
      return '<a class="track-tab ' + trackClass(t) + (t === r.track ? " active" : "") + '" data-track="' + escapeHtml(t) +
        '" href="' + dayPath(r.date, t) + '"' + trackTitle(t) + (t === r.track ? ' aria-current="page"' : "") + "><b>" +
        escapeHtml(TR(TRACK_ZH[t] || trackLabel(t), trackLabel(t))) + '</b><em>' + escapeHtml(c) + '</em></a>';
    }).join("");
    main.innerHTML =
      '<div class="daily-controls"><div class="ribbon track-tabs daily-tabs">' + tabs + '</div>' +
      '<div class="issue-bar">' + renderDateNav(r) + '</div></div>' +
      (r.notice ? '<div class="pages-notice">' + escapeHtml(r.notice) + "</div>" : "") +
      // 2026-10-26 (Felix: "存在的意义是什么"): the "standalone report ↗ · 深度解读 N 篇 →" row under the
      // report is gone; the old standalone report pages are now redirect stubs to /<date>/<track>/, 深度解读 is in the nav.
      '<div id="report-body">' + content + '</div>';
    // Keep the document tall through the shell's layout reads until the report replaces the skeleton.
    if (swipeScrollY && content === reportLoading) {
      main.querySelector("#report-body .pd-loading").style.minHeight = (swipeScrollY + window.innerHeight) + "px";
    }
    placeDailyPicker();
    const tabsRow = main.querySelector(".daily-tabs");
    const active = tabsRow.querySelector(".active");
    if (active) {
      active.insertAdjacentHTML("beforeend", '<span class="tab-indicator" aria-hidden="true"></span>');
      if (mobileDaily.matches) placeTabs(active, previous);
      else if (tabsRow.scrollWidth > tabsRow.clientWidth) tabsRow.scrollLeft = tabPosition(active).scroll;
    }
    setBodyTrack(r.track);
  }

  function loadReport(date, track) {
    const key = date + "/" + track;
    if (reportCache[key]) return reportCache[key];
    reportCache[key] = fetch(reportDataHref(date, track)).then(function (res) {
      if (!res.ok) throw new Error("report_data.json " + res.status);
      return res.json();
    }).catch(function (err) {
      delete reportCache[key];
      throw err;
    });
    return reportCache[key];
  }

  let renderSeq = 0;
  function setNavActive(which) {
    document.querySelectorAll(".mobile-nav [data-tab]").forEach(function (link) {
      if (which === link.dataset.tab) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    [["nav-reports", "reports"], ["nav-weekly", "weekly"], ["nav-archive", "archive"]].forEach(function (x) {
      const el = document.getElementById(x[0]);
      if (el) el.classList.toggle("active", which === x[1]);
    });
  }

  // Per-view document title / description (hash routes share one URL; static tags describe the home page).
  const HOME_TITLE = document.title;
  const descEl = document.querySelector('meta[name="description"]');
  const HOME_DESC = descEl ? descEl.getAttribute("content") : "";
  function setDocMeta(route) {
    let t = HOME_TITLE, d = HOME_DESC;
    if (route.weekly) {
      t = TR("周榜 Weekly Top ", "Weekly Top ") + (DATA.weekly_top_n || 10) + (route.week ? " · " + route.week + TR(" 周", " week") : "") + " · Paper Daily";
      d = TR("Paper Daily 周榜：按周汇总搜索、推荐与 GenAI 各方向日报入选论文，按偏好调整分排序、去重后的每周 Top ", "Paper Daily weekly ranking: deduplicated top ") +
        (DATA.weekly_top_n || 10) + TR("，附深度解读链接。", " papers per track each week, with deep-dive links.");
    } else if (route.archive) {
      t = TR("往期日报 · ", "Archive · ") + (DATA.days || []).length + TR(" 期 · Paper Daily", " issues · Paper Daily");
    } else if (route.date && !route.home) {  // "/" keeps the branded home title (render() fills route.date for home too)
      t = route.date + (route.track ? " " + trackLabel(route.track) : "") + TR(" 论文日报 · Paper Daily", " papers · Paper Daily");
    }
    document.title = t;
    if (descEl) descEl.setAttribute("content", d);
  }

  // language toggle -> the same view in the other edition when it exists there, else its home
  function syncLangToggle(path, route) {
    const a = document.querySelector(".lang-tg[data-base]");
    if (!a) return;
    let p = path || "";
    // Default tracks may differ between editions. Use the other edition's clean path.
    if (route && isDate(p.split("/")[0]) && DATA.counterpart_tracks) {
      const tracks = DATA.counterpart_tracks[route.date] || [];
      p = tracks.includes(route.track) ? route.date + "/" + (tracks[0] === route.track ? "" : route.track + "/") : "";
    } else if (!IS_EN) {
      const parts = p.split("/").filter(Boolean);
      const ed = DATA.en_dates || [], ew = DATA.en_weeks || [];
      if (isDate(parts[0]) && ed.indexOf(parts[0]) === -1) p = "";
      if (parts[0] === "weekly" && parts[1] && ew.indexOf(parts[1]) === -1) p = "weekly/";
    }
    a.setAttribute("href", a.getAttribute("data-base") + p);
  }
  // Same-site links to app views (home, <date>/..., weekly/..., archive/) render in place via pushState;
  // in-page "#..." anchors scroll without a reload (the <base href> would otherwise point them at the root).
  const APP_RE = /^(|\d{4}-\d{2}-\d{2}\/([a-z_-]+\/)?|weekly\/(\d{4}-w\d{2}\/([a-z_-]+\/)?)?|archive\/)$/;
  let lastHref = null;
  function renderIfMoved() { if (location.href !== lastHref) render(); }
  document.addEventListener("click", function (ev) {
    if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    const a = ev.target && ev.target.closest ? ev.target.closest("a[href]") : null;
    if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download") || a.id === "nav-archive") return;
    if (a.matches(".track-tab:not(.active)")) {
      window.pdTrack?.("track_switch", { detail: a === swipeTab ? "swipe" : "click", track: a.dataset.track });
    }
    const raw = a.getAttribute("href") || "";
    if (raw.charAt(0) === "#" && raw.indexOf("#/") !== 0) {
      ev.preventDefault();
      let id = raw.slice(1);
      try { id = decodeURIComponent(id); } catch (e) { /* keep */ }
      const el = id && document.getElementById(id);
      if (el) window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top - anchorOffset(), behavior: "smooth" });
      return;
    }
    let u;
    try { u = new URL(raw, document.baseURI); } catch (e) { return; }
    if (u.origin !== location.origin || u.pathname.indexOf(BASE) !== 0) return;
    const rel = u.pathname.slice(BASE.length).replace(/(^|\/)index\.html$/, "$1");
    if (!APP_RE.test(rel)) return;
    ev.preventDefault();
    if (lastHref === null) { location.href = u.href; return; } // data.json not rendered yet
    navigate(u.pathname + u.search + u.hash);
  });
  // canonical clean URL of the resolved view (fixes legacy #/ routes, index.html, /<date>/<default track>/, aliases)
  function canonicalize(path, focus) {
    const want = BASE + path;
    const frag = focus ? paperFrag(focus) : (location.hash.indexOf("#/") === 0 ? "" : location.hash);
    if (location.pathname !== want || location.hash !== frag) {
      try { history.replaceState(history.state, "", want + location.search + frag); } catch (e) { /* ignore */ }
    }
  }
  const homeNotes = document.getElementById("home-notes");
  function hasStaticContent() {
    return !!document.querySelector("#main > .seo-static");
  }
  function render() {
    clearSwipe();
    // A mobile daily picker lives outside #main, which is replaced on navigation.
    const previousPicker = document.querySelector(".nav > #date-nav");
    if (previousPicker) previousPicker.remove();
    const route = parseRoute();
    if (route.weekly) {
      setNavActive("weekly");
      renderWeekly(route);
      return;
    }
    setNavActive(route.archive ? "archive" : "reports");
    if (!DATA.days.length) {
      if (hasStaticContent()) return;
      document.getElementById("main").innerHTML =
        '<div class="empty-state"><span class="icon">📰</span><h3>No reports yet</h3><p>No report_data.json files found.</p></div>';
      return;
    }
    const r = resolve(route);
    if (route.archive) canonicalize("archive/", null);
    else if (route.home && !route.focus) canonicalize("", null);
    else canonicalize(dayPath(r.date, r.track), route.focus);
    afterRoute(route.archive ? "archive/" : relPath(), Object.assign({}, route, { date: r.date, track: r.track }));
    state.view = "daily";
    state.date = r.date;
    state.track = r.track;
    state.pickerOpen = false;
    const keepStatic = hasStaticContent();
    function mountDaily(content) {
      renderShell(r, content);
      if (route.home && homeNotes && homeNotes.querySelector("[role=note]:not([hidden])")) {
        document.querySelector("#main .issue-bar").appendChild(homeNotes);
        homeNotes.hidden = false;
      }
      if (route.archive) setPicker(true);
    }
    if (!keepStatic) mountDaily();
    const seq = ++renderSeq;
    const savedY = swipeScrollY;
    loadReport(r.date, r.track)
      .then(function (report) {
        if (seq !== renderSeq) return; // user switched again meanwhile
        const content = renderReportBody(report, r);
        if (keepStatic) mountDaily(content);
        const body = document.getElementById("report-body");
        if (!keepStatic) body.innerHTML = content;
        document.dispatchEvent(new Event("pd:report"));
        measureXp(body);
        if (savedY) {
          const reportBottom = body.getBoundingClientRect().bottom + window.scrollY;
          const destination = reportBottom >= savedY + reportViewportBottom() ? savedY : 0;
          if (window.scrollY !== destination) window.scrollTo(0, destination);
        }
        if (route.focus) focusPaper(route.focus);
      })
      .catch(function (err) {
        if (seq !== renderSeq || hasStaticContent()) return;
        if (savedY) window.scrollTo(0, 0);
        document.getElementById("report-body").innerHTML =
          '<div class="empty-state"><h3>Failed to load report</h3><p>' + escapeHtml(String(err)) +
          '</p><p><a class="open-raw" href="' + escapeHtml(BASE + dayPath(r.date, r.track)) + '" onclick="location.reload();return false">Reload</a></p></div>';
      });
    if (mobileDaily.matches) {
      const index = r.tracks.indexOf(r.track);
      [r.tracks[index - 1], r.tracks[index + 1]].forEach(function (track) {
        if (track) loadReport(r.date, track).catch(function () {});
      });
    }
    // Warm the cache for the neighbouring (older) day so prev-clicks feel instant.
    const older = DATA.days[r.idx + 1];
    if (older) loadReport(older.date, orderTracks(older.tracks)[0]).catch(function () {});
  }

  function afterRoute(path, route) {
    lastHref = location.href;
    syncLangToggle(path, route);
    try { setDocMeta(route); } catch (e) { /* never block rendering */ }
    try { window.dispatchEvent(new CustomEvent("pd:navigate", { detail: { track: route.track } })); } catch (e) { /* old browsers */ }
  }

  // Scroll to (and briefly highlight) a paper card on a day view: /<date>/<track>/#paper-<id>
  function focusPaper(pid) {
    const el = document.getElementById("paper-" + pid);
    if (!el) return;
    el.classList.add("weekly-focus");
    window.scrollTo(0, window.scrollY + el.getBoundingClientRect().top - anchorOffset());
    setTimeout(function () { el.classList.remove("weekly-focus"); }, 2400);
  }

  // ---------- 周榜 (weekly ranking) ----------
  // Precomputed at build time (weekly/<monday>.json, index in data.json "weeks"):
  // Mon–Sun weeks, per track dedupe by arXiv id / URL / title, adjusted_score desc then
  // total_score desc, top N papers. Top 3 = featured entries, then ranked list.
  let weekCache = {};
  function todayShanghai() {
    try {
      return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    } catch (e) { return new Date().toISOString().slice(0, 10); }
  }
  function weekInProgress(w) { const today = todayShanghai(); return w.week_start <= today && today <= w.week_end; }
  function weekRangeLabel(w) {
    const end = w.week_end.slice(0, 4) === w.week_start.slice(0, 4) ? w.week_end.slice(5) : w.week_end;
    return w.week_start + " ~ " + end;
  }
  function weekIndex(monday) {
    const ws = DATA.weeks || [];
    for (let i = 0; i < ws.length; i++) if (ws[i].week_start === monday) return i;
    return -1;
  }
  function weekIndexForDate(dateStr) {
    const ws = DATA.weeks || [];
    for (let i = 0; i < ws.length; i++) if (ws[i].week_start <= dateStr && dateStr <= ws[i].week_end) return i;
    const target = new Date(dateStr + "T00:00:00").getTime();
    let best = 0, bestDiff = Infinity;
    ws.forEach(function (w, i) {
      const diff = Math.abs(new Date(w.week_start + "T00:00:00").getTime() - target);
      if (diff < bestDiff) { bestDiff = diff; best = i; }
    });
    return best;
  }
  // weeks whose Sunday is on/after the AI Search cutover have no Agentic tab (weekly.py pools its info-seeking papers into AI Search)
  function weekTracks(w) { return w && Array.isArray(w.tracks) && w.tracks.length ? orderTracks(w.tracks) : TRACKS; }
  function goWeek(i) {
    const w = (DATA.weeks || [])[i];
    if (!w) return;
    const wt = weekTracks(w), st = state.track ? aliasTrack(state.track, w.week_end, wt) : null;
    window.pdTrack?.("date_pick", { detail: "weekly" });
    navigate(weekPath(w, st && wt.indexOf(st) !== -1 ? st : wt[0]));
  }
  function resolveWeek(route) {
    const ws = DATA.weeks || [];
    let idx = 0, notice = "";
    if (route.weekLabel) {
      idx = -1;
      for (let i = 0; i < ws.length; i++) if (weekLabel(ws[i]) === route.weekLabel) idx = i;
      if (idx < 0) { notice = route.weekLabel + TR(" 没有周榜，已显示最近一周", " has no ranking; showing the latest week"); idx = 0; }
    } else if (route.week) {
      idx = weekIndex(route.week);
      if (idx < 0) {
        idx = weekIndexForDate(route.week);
        notice = route.week + TR(" 所在周没有日报，已显示 ", " falls in a week without issues; showing ") + weekRangeLabel(ws[idx]);
      }
    }
    const wt = weekTracks(ws[idx]);
    let track = wt[0];
    if (route.track) route.track = aliasTrack(route.track, ws[idx].week_end, wt);
    if (route.track) {
      if (wt.indexOf(route.track) !== -1) track = route.track;
      else if (!notice) notice = TR("未知方向 ", "Unknown track ") + route.track + TR("，已显示 ", "; showing ") + trackLabel(track);
    }
    return { idx: idx, week: ws[idx], track: track, notice: notice };
  }

  function renderWeekNav(r) {
    const ws = DATA.weeks;
    const n = ws.length;
    const w = r.week;
    const items = ws.map(function (x) {
      const live = weekInProgress(x);
      return '<li class="date-picker-item' + (x.week_start === w.week_start ? " active" : "") + '" data-week="' + escapeHtml(x.week_start) +
        '" tabindex="0" role="option"><span class="dp-date">' + escapeHtml(weekRangeLabel(x)) + TR('</span><span class="dp-weekday">第', '</span><span class="dp-weekday">W') +
        escapeHtml(x.iso_week) + TR('周</span><span class="dp-tracks"><span class="dp-track-badge">', '</span><span class="dp-tracks"><span class="dp-track-badge">') + escapeHtml(x.day_count) + TR(" 天日报</span>", " days</span>") +
        (live ? TR('<span class="dp-track-badge weekly-live-badge">进行中</span>', '<span class="dp-track-badge weekly-live-badge">In progress</span>') : "") + "</span></li>";
    }).join("");
    const live = weekInProgress(w);
    return (
      '<div class="date-nav weekly-nav" id="date-nav">' +
      TR('<button class="date-nav-btn" type="button" data-week-prev title="上一周 (更早)" aria-label="上一周"', '<button class="date-nav-btn" type="button" data-week-prev title="Previous week" aria-label="Previous week"') + (r.idx >= n - 1 ? " disabled" : "") + ">&#8249;</button>" +
      '<div class="date-label" id="date-label" role="button" tabindex="0" aria-haspopup="listbox" aria-expanded="' +
      (state.pickerOpen ? "true" : "false") + TR('" title="选择周">', '" title="Pick a week">') +
      '<span class="weekly-range">' + TR("第", "W") + escapeHtml(w.iso_week) + TR("周", "") + " · " +
      escapeHtml(w.week_start.slice(5).replace("-", ".")) + "–" + escapeHtml(w.week_end.slice(5).replace("-", ".")) + "</span>" +
      '<span class="date-caret' + (state.pickerOpen ? " open" : "") + '">&#9660;</span>' +
      (live ? TR('<span class="date-latest-tag weekly-live-tag">进行中</span>', '<span class="date-latest-tag weekly-live-tag">In progress</span>') : r.idx === 0 ? TR('<span class="date-latest-tag">最新</span>', '<span class="date-latest-tag">Latest</span>') : "") +
      "</div>" +
      TR('<button class="date-nav-btn" type="button" data-week-next title="下一周 (更新)" aria-label="下一周"', '<button class="date-nav-btn" type="button" data-week-next title="Next week" aria-label="Next week"') + (r.idx <= 0 ? " disabled" : "") + ">&#8250;</button>" +
      '<div class="date-picker-dropdown" id="date-picker"' + (state.pickerOpen ? "" : " hidden") + ">" +
      '<div class="date-picker-jump"><input type="date" id="week-jump" value="' + escapeHtml(w.week_start) + '" min="' +
      escapeHtml(ws[n - 1].week_start) + '" max="' + escapeHtml(ws[0].week_end) + TR('" aria-label="跳转到某天所在周"><button type="button" data-week-go>Go</button></div>', '" aria-label="Jump to the week of a date"><button type="button" data-week-go>Go</button></div>') +
      '<div class="date-picker-count">' + n + TR(" 周有日报 · 周一至周日</div>", " weeks · Mon–Sun</div>") +
      '<ul class="date-picker-list" role="listbox">' + items + "</ul></div></div>"
    );
  }

  function renderWeeklyShell(r, content = reportLoading) {
    const main = document.getElementById("main");
    const counts = r.week.unique_counts || {};
    const tabs = weekTracks(r.week).map(function (t) {
      const c = counts[t] || 0;
      return '<a class="track-tab ' + trackClass(t) + (t === r.track ? " active" : "") + (c ? "" : " weekly-empty-tab") + '" data-track="' +
        escapeHtml(t) + '" href="' + weekPath(r.week, t) + '"' + trackTitle(t) + (t === r.track ? ' aria-current="page"' : "") +
        '><b>' + escapeHtml(TR(TRACK_ZH[t] || trackLabel(t), trackLabel(t))) + '</b><em>' + escapeHtml(c) + '</em></a>';
    }).join("");
    const previous = main.querySelector(".weekly-tabs");
    const offset = previous && previous.scrollLeft;
    main.innerHTML =
      '<div class="daily-controls weekly-controls"><div class="ribbon track-tabs daily-tabs weekly-tabs">' + tabs + '</div>' +
      '<div class="issue-bar">' + renderWeekNav(r) + '</div></div>' +
      (r.notice ? '<div class="pages-notice">' + escapeHtml(r.notice) + "</div>" : "") +
      '<div class="weekly-pager"><div id="report-body">' + content + '</div></div>';
    setBodyTrack(r.track);
    const row = main.querySelector(".weekly-tabs");
    const active = row.querySelector(".active");
    if (active && row.scrollWidth > row.clientWidth) {
      const left = active.getBoundingClientRect().left - row.getBoundingClientRect().left +
        (active.offsetWidth - row.clientWidth) / 2;
      if (previous && !weeklyReduced.matches) {
        row.scrollLeft = offset;
        row.scrollTo({ left: left, behavior: "smooth" });
      } else row.scrollLeft = left;
    }
  }

  function shortDay(d) { return d.slice(5) + " " + weekdayChinese(d); }

  function weeklyParts(paper, track) {
    const pid = paper.id || "w" + paper.weekly_rank;
    let scoreLine = "Total " + fmt2(paper.total_score);
    if (paper.adjusted_score != null) {
      const bonus = num(paper.preference_bonus);
      scoreLine += TR(" · 偏好 ", " · bonus ") + (bonus === null ? "-" : (bonus >= 0 ? "+" : "") + bonus.toFixed(2)) + " · Adjusted " + fmt2(paper.adjusted_score);
    }
    const apps = (paper.appearances || []).map(function (a) {
      return '<a href="' + dayPath(a.date, a.track || track) + paperFrag(a.id || pid) + '">' + escapeHtml(shortDay(a.date)) +
        (a.rank != null ? TR(" · 当日 #", " · #") + escapeHtml(a.rank) : "") + "</a>";
    }).join("");
    const dr = paper.deep_reading && paper.deep_reading.status === "completed" ? paper.deep_reading : null;
    const dive = dr && dr.slug ? deepPath(dr.slug) : "";
    const chips = paperBadges(paper, track);
    const dl = dimLine(paper.scores);
    const titles = cardTitles(paper);
    const date = paper.best_date || paper.appearances?.[0]?.date || "";
    return {
      pid: pid,
      rankDate: date ? '<time class="rank-date" datetime="' + escapeHtml(date) + '">' + escapeHtml(date.slice(5)) + '</time>' : "",
      chips: chips,
      scoreLine: '<div class="weekly-score-line">' + escapeHtml(scoreLine) + "</div>",
      meta: '<div class="foot">' + [escapeHtml(paperSource(paper)), paper.published ? escapeHtml(paper.published) : ""]
        .filter(Boolean).join(" · ") + (dl ? ' · <span class="score-detail">' + dl + "</span>" : "") + "</div>",
      apps: TR('<div class="dr-appearances weekly-appearances">出现于日报：', '<div class="dr-appearances weekly-appearances">Appeared in: ') + apps + "</div>",
      title: cardTitle(titles.heading, dive, paper.url),
      footer: cardFooter(paper, dive, true),
      subtitle: titles.subtitle,
    };
  }

  function renderPodium(paper, track) {
    const k = weeklyParts(paper, track);
    const n = paper.weekly_rank;
    const ins = insightInner(paper);
    const sum = paper.summary ? (n === 1 ? "<p>" + hlText(escapeHtml(paper.summary)) + "</p>" : xpBlock("<p>" + hlText(escapeHtml(paper.summary)) + "</p>", "sum")) : "";
    return (
      '<div class="pod g' + n + " weekly-card " + trackClass(track) + '" id="paper-' + escapeHtml(k.pid) + '" ' + paperAttrs(paper, track) + ' data-card>' +
      '<div class="ph"><span class="medal m' + n + ' weekly-rank weekly-rank-' + n + '">' + pad2(n) + TR('</span><span class="big badge" title="周榜排序分 (adjusted_score，缺失时为 total_score)">', '</span><span class="big badge" title="Weekly rank score (adjusted_score, else total_score)">') +
      fmt2(paper.rank_score) + "</span>" + k.rankDate + "</div>" +
      '<h4 class="card-title">' + k.title + "</h4>" + k.subtitle +
      (k.chips ? "<div>" + k.chips + "</div>" : "") +
      '<div class="paper-body">' + sum + "</div>" +
      (ins ? '<div class="ins">' + xpBlock(ins) + "</div>" : "") +
      k.scoreLine + k.meta + k.apps + k.footer + "</div>"
    );
  }

  function renderRow(paper, track) {
    const k = weeklyParts(paper, track);
    const ins = insightInner(paper);
    const body = (paper.summary ? "<p>" + hlText(escapeHtml(paper.summary)) + "</p>" : "") + ins;
    return (
      '<div class="rr weekly-card ' + trackClass(track) + '" id="paper-' + escapeHtml(k.pid) + '" ' + paperAttrs(paper, track) + ' data-card>' +
      '<span class="weekly-rank weekly-rank-' + escapeHtml(paper.weekly_rank) + '">' + pad2(paper.weekly_rank) + "</span>" + k.rankDate +
      '<div class="rr-body"><h5 class="card-title">' + k.title + "</h5>" + k.subtitle +
      (k.chips ? "<div>" + k.chips + "</div>" : "") + k.meta +
      (body ? '<div class="paper-body">' + xpBlock(body, "sum") + "</div>" : "") +
      k.scoreLine + k.apps + "</div>" +
      TR('<span class="s badge" title="周榜排序分">', '<span class="s badge" title="Weekly rank score">') + fmt2(paper.rank_score) + "</span>" + k.footer + "</div>"
    );
  }

  function renderWeeklyBody(r, wk) {
    const td = (wk.tracks || {})[r.track] || { papers: [], raw_count: 0, unique_count: 0, days: [] };
    const papers = td.papers || [];
    const dayLinks = (td.days || []).map(function (d) { return '<a href="' + dayPath(d, r.track) + '">' + escapeHtml(shortDay(d)) + "</a>"; }).join(" · ");
    const footer = dayLinks ? '<div class="weekly-days">' + TR("当周日报：", "Issues this week: ") + dayLinks + "</div>" : "";
    if (!papers.length) {
      const msg = (td.days || []).length
        ? TR("本周该方向的日报没有入选论文。", "No papers selected for this track this week.")
        : TR("本周 ", "Week ") + escapeHtml(weekRangeLabel(r.week)) + TR(" 没有 ", " has no ") + escapeHtml(trackLabel(r.track)) + TR(" 日报", " issues") +
          ((r.week.days || []).length ? TR("（本周日报日期：", " (issue dates: ") + r.week.days.map(shortDay).map(escapeHtml).join(TR("、", ", ")) + TR("）", ")") : "") + TR("。", ".");
      return TR('<div class="empty-state"><span class="icon">📭</span><h3>暂无周榜数据</h3><p>', '<div class="empty-state"><span class="icon">📭</span><h3>No weekly data</h3><p>') + msg + "</p></div>" + footer;
    }
    const top = papers.slice(0, 3), rest = papers.slice(3);
    return '<div class="podium">' + top.map(function (p) { return renderPodium(p, r.track); }).join("") + "</div>" +
      (rest.length ? TR('<div class="secT"><h3>第 4 – ', '<div class="secT"><h3>#4 – ') + papers.length + TR(' 名</h3><span>&#128214; = 已有深度解读 · 点击日期回到当日日报</span></div>', '</h3><span>&#128214; = has a deep dive · click a date to open that issue</span></div>') +
        '<div class="rest">' + rest.map(function (p) { return renderRow(p, r.track); }).join("") + "</div>" : "") + footer;
  }

  const weeklyReduced = window.matchMedia("(prefers-reduced-motion: reduce)");

  function bindWeeklyPager(body, r, wk) {
    const pager = body.parentElement;
    const active = document.querySelector(".weekly-tabs .active");
    let drag = null;

    function reset() {
      if (!drag) return;
      clearTimeout(drag.timer);
      if (drag.preview) drag.preview.remove();
      body.style.transition = "";
      body.style.transform = "";
      drag = null;
    }

    function translate(panel, x) {
      panel.style.transform = "translate3d(" + x + "px,0,0)";
    }

    function position(dx) {
      const side = dx < 0 ? 1 : -1;
      if (side !== drag.side) {
        drag.side = side;
        drag.target = side === 1 ? active.nextElementSibling : active.previousElementSibling;
        if (drag.preview) drag.preview.remove();
        drag.preview = null;
        if (drag.target && !drag.reduced) {
          const preview = document.createElement("div");
          preview.className = "weekly-preview";
          preview.setAttribute("aria-hidden", "true");
          preview.setAttribute("inert", "");
          preview.innerHTML = renderWeeklyBody({ week: r.week, track: drag.target.dataset.track }, wk);
          // Decorate only this detached list. The real report event belongs to navigation.
          document.dispatchEvent(new CustomEvent("pd:weekly-preview", { detail: preview }));
          preview.querySelectorAll("[id]").forEach(function (el) { el.removeAttribute("id"); });
          pager.append(preview);
          measureXp(preview);
          drag.preview = preview;
        }
      }
      if (drag.reduced) return;
      translate(body, drag.target ? dx : dx * 0.3);
      if (drag.preview) translate(drag.preview, dx + side * drag.width);
    }

    pager.addEventListener("touchstart", function (ev) {
      if (ev.touches.length !== 1) return reset();
      if (drag || !mobileDaily.matches || !active || ownsHorizontalGesture(ev.target) || overlayOpen()) return;
      const t = ev.touches[0];
      if (t.clientX < 24 || t.clientX > window.innerWidth - 24) return;
      drag = { x: t.clientX, y: t.clientY, width: pager.clientWidth, reduced: weeklyReduced.matches,
        samples: [{ x: t.clientX, time: ev.timeStamp }] };
    }, touchOptions);

    pager.addEventListener("touchmove", function (ev) {
      if (!drag || drag.timer) return;
      if (ev.touches.length !== 1 || !mobileDaily.matches) return reset();
      const t = ev.touches[0];
      const dx = t.clientX - drag.x, dy = t.clientY - drag.y;
      if (!drag.side) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 9) return;
        if (Math.abs(dx) <= Math.abs(dy)) return reset();
      }
      drag.samples.push({ x: t.clientX, time: ev.timeStamp });
      while (drag.samples[0].time < ev.timeStamp - 100) drag.samples.shift();
      position(dx);
    }, touchOptions);

    pager.addEventListener("touchcancel", reset, touchOptions);
    pager.addEventListener("touchend", function (ev) {
      if (!drag || drag.timer) return;
      if (!drag.side || ev.touches.length || ev.changedTouches.length !== 1 ||
          !mobileDaily.matches || overlayOpen()) return reset();
      suppressClickUntil = performance.now() + 450;
      const x = ev.changedTouches[0].clientX;
      const dx = x - drag.x;
      position(dx);
      const sample = drag.samples.find(function (s) { return ev.timeStamp - s.time <= 100; });
      const elapsed = sample && ev.timeStamp - sample.time;
      const vx = elapsed ? (x - sample.x) / elapsed : 0;
      const commit = drag.target && (Math.abs(dx) > drag.width * 0.3 || vx * Math.sign(dx) > 0.35);
      function finish() {
        const target = drag.target;
        reset();
        if (commit && target.isConnected && mobileDaily.matches && !overlayOpen()) clickFromSwipe(target);
      }
      if (drag.reduced) return finish();
      // Flush the final finger position before transitioning both panels together.
      body.getBoundingClientRect();
      const transition = "transform 300ms cubic-bezier(0.22, 1, 0.36, 1)";
      body.style.transition = transition;
      translate(body, commit ? -drag.side * drag.width : 0);
      if (drag.preview) {
        drag.preview.style.transition = transition;
        translate(drag.preview, commit ? 0 : drag.side * drag.width);
      }
      drag.timer = setTimeout(finish, 320);
    }, touchOptions);
  }

  function loadWeek(monday) {
    if (weekCache[monday]) return Promise.resolve(weekCache[monday]);
    const wi = weekIndex(monday);
    const h = wi >= 0 && DATA.weeks[wi].hash ? DATA.weeks[wi].hash : DATA.asset_version;
    return fetch("weekly/" + monday + ".json" + (h ? "?v=" + h : "")).then(function (res) {
      if (!res.ok) throw new Error("weekly/" + monday + ".json " + res.status);
      return res.json().then(function (json) { weekCache[monday] = json; return json; });
    });
  }

  function renderWeekly(route) {
    if (!DATA.weeks || !DATA.weeks.length) {
      if (hasStaticContent()) return;
      document.getElementById("main").innerHTML = TR('<div class="empty-state"><span class="icon">🏆</span><h3>暂无周榜</h3><p>还没有任何日报数据。</p></div>', '<div class="empty-state"><span class="icon">🏆</span><h3>No weekly ranking</h3><p>No issues yet.</p></div>');
      return;
    }
    const r = resolveWeek(route);
    const latest = r.idx === 0 && r.track === weekTracks(r.week)[0] && !route.weekLabel && !route.week;
    canonicalize(latest ? "weekly/" : weekPath(r.week, r.track), null);
    afterRoute(relPath(), Object.assign({}, route, { week: r.week.week_start, track: r.track }));
    state.view = "weekly";
    state.week = r.week.week_start;
    state.track = r.track;
    state.pickerOpen = false;
    const keepStatic = hasStaticContent();
    if (!keepStatic) renderWeeklyShell(r);
    const seq = ++renderSeq;
    loadWeek(r.week.week_start)
      .then(function (wk) {
        if (seq !== renderSeq) return;
        const content = renderWeeklyBody(r, wk);
        if (keepStatic) renderWeeklyShell(r, content);
        const body = document.getElementById("report-body");
        if (!keepStatic) body.innerHTML = content;
        bindWeeklyPager(body, r, wk);
        document.dispatchEvent(new Event("pd:report"));
        measureXp(body);
      })
      .catch(function (err) {
        if (seq !== renderSeq || hasStaticContent()) return;
        document.getElementById("report-body").innerHTML = TR('<div class="empty-state"><h3>周榜加载失败</h3><p>', '<div class="empty-state"><h3>Failed to load weekly ranking</h3><p>') + escapeHtml(String(err)) + "</p></div>";
      });
    const older = DATA.weeks[r.idx + 1];
    if (older) loadWeek(older.week_start).catch(function () {});
  }

  function jumpWeek(value) {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
    goWeek(weekIndexForDate(value));
  }

  function setPicker(open) {
    state.pickerOpen = open;
    const dd = document.getElementById("date-picker");
    const label = document.getElementById("date-label");
    if (!dd || !label) return;
    dd.hidden = !open;
    label.setAttribute("aria-expanded", open ? "true" : "false");
    const caret = label.querySelector(".date-caret");
    if (caret) caret.classList.toggle("open", open);
    if (state.view === "daily") {
      const route = parseRoute();
      setNavActive(open || route.archive ? "archive" : "reports");
    }
    if (open) {
      const active = dd.querySelector(".date-picker-item.active");
      if (active) dd.scrollTop = Math.max(0, active.offsetTop - dd.clientHeight / 2);
    }
  }

  function goToDayIndex(i) {
    const d = DATA.days[i];
    if (!d) return;
    // Keep the current track if the target day has it, else its first track (native resets to first).
    const tracks = orderTracks(d.tracks);
    window.pdTrack?.("date_pick", { detail: "daily" });
    go(d.date, tracks.indexOf(state.track) !== -1 ? state.track : tracks[0]);
  }
  function jumpTo(value) {
    if (!value) return;
    const i = dayIndex(value);
    goToDayIndex(i >= 0 ? i : nearestDayIndex(value));
  }

  // 往期 nav item: open the date picker on the day view (navigating there first if needed).
  function openArchive() {
    if (state.view === "daily" && document.getElementById("date-label")) {
      const nav = document.getElementById("date-nav");
      if (nav && nav.getBoundingClientRect().top < 0) window.scrollTo(0, 0);
      setPicker(!state.pickerOpen);
      return;
    }
    navigate("archive/");
  }

  // ---------- theme (light / dark, persisted; follows prefers-color-scheme until chosen) ----------
  function themeLabel() {
    const b = document.getElementById("theme-toggle");
    if (!b) return;
    const d = document.documentElement.getAttribute("data-theme") === "dark";
    b.innerHTML = (d ? "&#9681;" : "&#9680;") + '<span class="tg-l"> ' + (d ? TR("浅色模式", "Light") : TR("深色模式", "Dark")) + "</span>";
    b.setAttribute("aria-pressed", d ? "true" : "false");
  }
  function setTheme(t, store) {
    document.documentElement.setAttribute("data-theme", t);
    if (store) { try { localStorage.setItem("pd-theme", t); } catch (e) { /* private mode */ } }
    themeLabel();
  }
  try {
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", function (e) {
      let s = null;
      try { s = localStorage.getItem("pd-theme"); } catch (x) { /* ignore */ }
      if (s !== "light" && s !== "dark") setTheme(e.matches ? "dark" : "light", false);
    });
  } catch (e) { /* old browsers */ }

  // Keep the localized first-paint skeleton for subsequent daily and weekly switches.
  const reportLoading = document.querySelector(".seo-boot").innerHTML;
  function boot() {
    themeLabel();
    fetch("data.json")
      .then(function (res) { if (!res.ok) throw new Error("data.json " + res.status); return res.json(); })
      .then(function (json) {
        DATA = json;
        DATA.days = DATA.days || [];
        if (Array.isArray(DATA.tracks) && DATA.tracks.length) TRACKS = DATA.tracks.slice();
        if (DATA.track_labels) TRACK_LABELS = Object.assign({}, TRACK_LABELS, DATA.track_labels);
        if (DATA.track_labels_zh) TRACK_ZH = Object.assign({}, TRACK_ZH, DATA.track_labels_zh);
        if (DATA.ai_search) {
          AI = Object.assign({}, AI, DATA.ai_search);
          if (AI.desc) TRACK_DESC[AI.track] = TR(AI.desc.zh, AI.desc.en);
        }
        // footer is static now (magazine.site_footer, same on every page); nothing to rewrite here
        render();
        window.addEventListener("popstate", renderIfMoved);
        window.addEventListener("hashchange", function () { if ((location.hash || "").indexOf("#/") === 0) render(); });
      })
      .catch(function (err) {
        if (hasStaticContent()) return;
        document.getElementById("main").innerHTML = '<div class="empty-state"><h3>Failed to load data.json</h3><p>' + escapeHtml(String(err)) + "</p></div>";
      });
  }

  document.addEventListener("click", function (ev) {
    const t = ev.target;
    if (!t || !t.closest) return;
    if (t.closest("#theme-toggle")) {
      setTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark", true);
      return;
    }
    if (t.closest("#nav-archive")) { ev.preventDefault(); openArchive(); return; }
    const xb = t.closest(".xp-btn");
    if (xb) {
      const x = xb.closest(".xp");
      const o = !x.classList.contains("open");
      x.classList.toggle("open", o);
      xb.innerHTML = o ? TR("收起 &#9652;", "Collapse &#9652;") : TR("展开全文 &#9662;", "Read more &#9662;");
      xb.setAttribute("aria-expanded", o ? "true" : "false");
      return;
    }
    if (t.closest("[data-week-prev]")) { goWeek(weekIndex(state.week) + 1); return; }
    if (t.closest("[data-week-next]")) { goWeek(weekIndex(state.week) - 1); return; }
    if (t.closest("[data-week-go]")) { const winp = document.getElementById("week-jump"); jumpWeek(winp && winp.value); return; }
    const witem = t.closest(".date-picker-item[data-week]");
    if (witem) { goWeek(weekIndex(witem.getAttribute("data-week"))); return; }
    if (t.closest("#date-label")) { setPicker(!state.pickerOpen); return; }
    if (t.closest("[data-date-go]")) { const inp = document.getElementById("date-jump"); jumpTo(inp && inp.value); return; }
    const item = t.closest(".date-picker-item");
    if (item) { jumpTo(item.getAttribute("data-date")); return; }
    if (state.pickerOpen && !t.closest("#date-picker")) setPicker(false);
  });

  document.addEventListener("keydown", function (ev) {
    const t = ev.target;
    if (ev.key === "Escape" && state.pickerOpen) { setPicker(false); return; }
    if (t && t.id === "date-jump" && ev.key === "Enter") { jumpTo(t.value); return; }
    if (t && t.id === "week-jump" && ev.key === "Enter") { jumpWeek(t.value); return; }
    if (t && t.classList && (t.classList.contains("date-picker-item") || t.id === "date-label") && (ev.key === "Enter" || ev.key === " ")) {
      ev.preventDefault();
      if (t.id === "date-label") setPicker(!state.pickerOpen);
      else if (t.hasAttribute("data-week")) goWeek(weekIndex(t.getAttribute("data-week")));
      else jumpTo(t.getAttribute("data-date"));
    }
  });

  let rz;
  window.addEventListener("resize", function () { clearTimeout(rz); rz = setTimeout(function () { measureXp(); }, 150); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { measureXp(); });

  // Seasonal notes are inserted at DOMContentLoaded, before the first route renders.
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();

/* CONCEPT_TIP_BEGIN — concept term popover (Felix 2026-11-03, owner t676u). Markup from deep_readings._inline:
   <span class="ct" role="button" tabindex="0" aria-expanded="false" data-tip="…">词</span>. The explanation lives only
   in data-tip, so selection / SELSHARE / Hoot anchors never see it. One floating popover is appended to <body>
   (position:fixed) -> no layout shift. Click/tap/Enter/Space toggles; Esc, outside click, scroll or resize closes.
   This block is also inlined into static deep pages by deep_reading_pages.TOC_JS. */
(function(){
  if (window.__pdCT) return; window.__pdCT = 1;
  var pop = null, cur = null;
  function close(){ if(!cur) return; cur.setAttribute('aria-expanded','false'); cur.removeAttribute('aria-describedby'); cur=null; if(pop) pop.hidden=true; }
  function place(t){
    var r=t.getBoundingClientRect(), vw=document.documentElement.clientWidth, w=Math.min(300, vw-24);
    pop.style.width=w+'px';
    var x=Math.max(12, Math.min(r.left + r.width/2 - w/2, vw - w - 12));
    pop.style.left=x+'px'; pop.style.top='0px'; pop.hidden=false;
    var h=pop.offsetHeight, y=r.bottom+8, up=false;
    if(y+h>window.innerHeight-8 && r.top-h-8>8){ y=r.top-h-8; up=true; }
    pop.style.top=y+'px'; pop.classList.toggle('up',up);
    pop.style.setProperty('--ax', Math.max(14, Math.min(w-14, r.left + r.width/2 - x))+'px');
  }
  function open(t){
    if(!pop){ pop=document.createElement('div'); pop.id='ct-pop'; pop.className='ct-pop'; pop.setAttribute('role','tooltip'); pop.hidden=true; document.body.appendChild(pop); }
    if(cur && cur!==t) close();
    cur=t; pop.textContent=t.getAttribute('data-tip')||'';
    t.setAttribute('aria-expanded','true'); t.setAttribute('aria-describedby','ct-pop'); place(t);
  }
  function toggle(t){ if(cur===t) close(); else open(t); }
  document.addEventListener('click', function(e){
    var t=e.target.closest && e.target.closest('.ct');
    if(t){
      var s=window.getSelection && window.getSelection();
      if(s && !s.isCollapsed && String(s).length>1) return;   // a drag-select ending on the term is SELSHARE's, not ours
      e.preventDefault(); toggle(t); return;
    }
    if(pop && !pop.contains(e.target)) close();
  });
  document.addEventListener('keydown', function(e){
    if(e.key==='Escape' && cur){ var t=cur; e.preventDefault(); e.stopImmediatePropagation(); close(); t.focus(); return; }
    var t=e.target.closest && e.target.closest('.ct');
    if(t && (e.key==='Enter' || e.key===' ')){ e.preventDefault(); e.stopImmediatePropagation(); toggle(t); }
  }, true);   // capture: our Esc must win over page-level Esc shortcuts while a popover is open
  window.addEventListener('scroll', close, {passive:true}); window.addEventListener('resize', close);
})();
/* CONCEPT_TIP_END */
