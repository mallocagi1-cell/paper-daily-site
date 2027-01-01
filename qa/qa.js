(() => {
  "use strict";
  const article = document.getElementById("article");
  const share = window.PDSelShare;
  if (!article || !share) return;
  const { title, lang, url } = JSON.parse(document.getElementById("pd-share-data").textContent);
  const slug = new URL(url).pathname.split("/").filter(Boolean).pop();
  const tr = (zh, en) => lang === "en" ? en : zh;
  const ask = tr("问夜读鸮", "Ask Hoot");
  const mobile = matchMedia("(max-width: 768px)");
  const base = (window.__PD_QA_API_BASE__ || window.PD_API || document.currentScript?.dataset.api || window.PDAccounts?.api ||
    document.getElementById("pd-google")?.href.split("/auth/")[0] || "/v1").replace(/\/$/, "");
  const api = base + (base.endsWith("/v1") ? "/qa" : "/v1/qa");
  const request = (path, options) => fetch(api + path, { credentials: "include", ...options });
  const failure = tr("暂时无法完成，请重试。", "Couldn’t finish. Please try again.");
  let owner, quota, active, pending, previousFocus;
  let threads = [], mode = "paper", busy = false, loadFailed = false, loading = false;
  const highlights = new Map();

  function node(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = "pd-qa-" + cls;
    if (text) el.textContent = text;
    return el;
  }
  function button(cls, label, action) {
    const el = node("button", cls, label);
    el.type = "button";
    el.onclick = action;
    return el;
  }
  function owl() {
    const img = node("img");
    img.src = "/mascot/hoot-companion.svg?v=380e7303a3";
    img.setAttribute("data-no-lightbox", "");
    img.alt = "";
    return img;
  }
  const entry = button("entry", "", () => open(active));
  const count = node("span", "count");
  entry.setAttribute("aria-label", ask);
  entry.append(owl(), node("span", "label", ask), count);
  const grip = node("div", "grip");
  const drawer = node("section", "drawer");
  drawer.setAttribute("role", "dialog");
  drawer.setAttribute("aria-label", ask);
  const header = node("div", "head");
  const closeBtn = button("close", "×", close);
  closeBtn.setAttribute("aria-label", tr("关闭", "Close"));
  const expand = button("expand", "", () => setWide(!isWide()));
  function isWide() { return drawer.classList.contains("pd-qa-wide"); }
  function setWide(wide) {
    const top = body.scrollTop;
    const atEnd = top > 0 && body.scrollHeight - top - body.clientHeight < 2;
    drawer.classList.toggle("pd-qa-wide", wide);
    drawer.setAttribute("aria-modal", String(mobile.matches && wide));
    sizeLabel(wide);
    body.scrollTop = atEnd ? body.scrollHeight : top;
  }
  function sizeLabel(wide) {
    expand.textContent = wide ? tr("还原", "Restore") : tr("放大", "Expand");
    expand.setAttribute("aria-label", expand.textContent + tr("伴读抽屉", " reading panel"));
    expand.setAttribute("aria-pressed", String(wide));
  }
  drawer.setAttribute("aria-modal", "false");
  sizeLabel(false);
  header.append(owl(), node("strong", "", ask), expand, closeBtn);
  const tabs = node("div", "tabs");
  const labels = { highlight: tr("划词批注", "Highlights"), paper: tr("整篇问答", "Paper Q&A") };
  for (const kind in labels) {
    const tab = button("tab", "", () => {
      if (busy) return;
      mode = kind;
      active = null;
      render();
    });
    tab.dataset.kind = kind;
    tabs.append(tab);
  }
  const body = node("div", "body"), status = node("div", "status");
  status.setAttribute("role", "status");
  const form = node("form", "form"), input = node("textarea"), send = node("button", "send", tr("发送", "Send"));
  input.maxLength = 1000;
  input.rows = 2;
  input.placeholder = tr("想问这篇论文什么？", "Ask about this paper…");
  input.setAttribute("aria-label", input.placeholder);
  const billing = node("a", "billing", tr("额度与账单 →", "Billing & Credits →"));
  billing.href = "/billing/";
  const footer = node("div", "footer");
  footer.append(status, billing);
  const controls = node("div", "controls"), thinking = node("div", "thinking");
  thinking.setAttribute("role", "group");
  thinking.title = tr("思考强度", "Thinking mode");
  thinking.setAttribute("aria-label", thinking.title);
  const modes = ["low", "mid", "high"];
  let thinkingMode = "mid";
  try {
    const saved = localStorage.getItem("pd_qa_thinking_mode");
    if (modes.includes(saved)) thinkingMode = saved;
  } catch { /* Storage may be disabled. */ }
  modes.forEach((value, index) => {
    const choice = button("level", tr(["低", "中", "高"][index], ["Low", "Mid", "High"][index]), () => {
      thinkingMode = value;
      for (const item of thinking.children) item.setAttribute("aria-pressed", String(item === choice));
      try { localStorage.setItem("pd_qa_thinking_mode", value); } catch { /* In-page only. */ }
    });
    choice.value = value;
    choice.setAttribute("aria-pressed", String(value === thinkingMode));
    thinking.append(choice);
  });
  const upgrade = tr("旗舰模型仅限 Pro 会员使用。", "Upgrade to Pro to use flagship models.");
  let selectedModel;
  const modelSelect = node("select", "model");
  modelSelect.setAttribute("aria-label", tr("选择问答模型", "Select Q&A model"));
  const modelLabels = new Map();
  const unavailable = tr("问答模型暂不可用", "No models available");
  modelSelect.add(new Option(tr("正在加载模型…", "Loading models…"), ""));
  function setModels(models, defaultModel) {
    modelLabels.clear();
    modelSelect.replaceChildren();
    for (const { id, label, tier_required } of models) {
      modelLabels.set(id, label);
      const option = new Option(label, id);
      if (tier_required === "pro") {
        option.dataset.pro = "true";
        option.append(" ", node("span", "pro", "Pro"));
      }
      modelSelect.add(option);
    }
    if (!models.length) return modelSelect.add(new Option(unavailable, ""));
    let saved;
    try { saved = localStorage.getItem("pd_qa_model"); } catch { /* Storage may be disabled. */ }
    const preferred = models.find(m => m.id === saved && (m.tier_required !== "pro" || quota.effective_tier !== "free"));
    selectedModel = preferred?.id || defaultModel || models[0].id;
    modelSelect.value = selectedModel;
  }
  modelSelect.onchange = () => {
    if (modelSelect.selectedOptions[0].dataset.pro && quota.effective_tier === "free") {
      modelSelect.value = selectedModel;
      status.textContent = upgrade;
      return;
    }
    status.textContent = "";
    selectedModel = modelSelect.value;
    try { localStorage.setItem("pd_qa_model", selectedModel); } catch { /* Keep the in-page choice. */ }
  };
  controls.append(modelSelect, thinking);
  form.append(controls, input, send);
  drawer.append(grip, header, tabs, body, form, footer);
  drawer.inert = true;
  const splitter = node("div", "splitter");
  document.body.append(drawer, splitter);

  // Keep the preferred width across viewport changes. CSS clamps both sides together.
  const widthKey = "pd-qa-width";
  let resize;
  function preferWidth(px) {
    document.body.style.setProperty("--qa-custom", px + "px");
  }
  try {
    const saved = Number(localStorage.getItem(widthKey));
    if (Number.isFinite(saved) && saved >= 320) preferWidth(saved);
  } catch { /* Storage can be unavailable in private browsing. */ }
  splitter.onpointerdown = e => {
    if (mobile.matches || drawer.inert || !e.isPrimary || e.button !== 0 || resize) return;
    e.preventDefault();
    splitter.setPointerCapture(e.pointerId);
    resize = { id: e.pointerId, x: e.clientX, width: drawer.getBoundingClientRect().width };
    document.body.classList.add("pd-qa-resizing");
  };
  splitter.onpointermove = e => {
    if (resize?.id !== e.pointerId || e.clientX === resize.x && !resize.moved) return;
    resize.moved = true;
    preferWidth(resize.width + resize.x - e.clientX);
    if (isWide()) setWide(false);
  };
  function finishResize() {
    if (!resize) return;
    const { id, moved } = resize;
    resize = null;
    if (splitter.hasPointerCapture(id)) splitter.releasePointerCapture(id);
    if (moved && !mobile.matches) {
      const width = Math.round(drawer.getBoundingClientRect().width);
      preferWidth(width);
      try { localStorage.setItem(widthKey, String(width)); } catch { /* Session only. */ }
    }
    document.body.classList.remove("pd-qa-resizing");
  }
  splitter.onpointerup = splitter.onpointercancel = splitter.onlostpointercapture = finishResize;
  window.addEventListener("blur", finishResize);

  const aside = article.parentElement.querySelector("aside.aside");
  function placeEntry() {
    const tools = article.matches(".deep-read-article") && document.querySelector(".reader-tools");
    if (tools) {
      if (entry.parentElement !== tools) tools.prepend(entry);
      return;
    }
    let target = article.parentElement;
    if (mobile.matches) target = document.querySelector(".reader-launch") || document.body;
    else if (aside && aside.offsetWidth >= 180) {
      // Include the flex gap and the trigger when measuring a short sticky rail.
      const last = aside.lastElementChild === entry ? entry.previousElementSibling : aside.lastElementChild;
      const used = last ? last.offsetTop + last.offsetHeight + parseFloat(getComputedStyle(aside).rowGap) : 0;
      if (used + 48 <= parseFloat(getComputedStyle(aside).maxHeight)) target = aside;
    }
    if (entry.parentElement !== target) target.append(entry);
  }
  placeEntry();
  document.addEventListener("pd-reader-change", placeEntry);
  window.addEventListener("resize", placeEntry);
  if (aside) new ResizeObserver(placeEntry).observe(aside);

  // iOS moves the visual viewport independently of the layout viewport.
  const viewport = window.visualViewport;
  function fitKeyboard() {
    if (!viewport || !mobile.matches || drawer.inert) {
      drawer.style.removeProperty("--qa-bottom");
      drawer.style.removeProperty("--qa-visible");
      return;
    }
    const bottom = Math.max(0, innerHeight - viewport.height - viewport.offsetTop);
    drawer.style.setProperty("--qa-bottom", bottom + "px");
    drawer.style.setProperty("--qa-visible", viewport.height + "px");
  }
  viewport?.addEventListener("resize", fitKeyboard);
  viewport?.addEventListener("scroll", fitKeyboard);

  let drag;
  grip.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    drag = { y: e.clientY, height: drawer.getBoundingClientRect().height };
  };
  grip.onpointermove = e => {
    if (!drag || !grip.hasPointerCapture(e.pointerId)) return;
    drawer.classList.add("pd-qa-dragging");
    drawer.style.height = Math.max(100, drag.height + drag.y - e.clientY) + "px";
  };
  function stopDrag() {
    drag = null;
    drawer.classList.remove("pd-qa-dragging");
    drawer.style.removeProperty("height");
  }
  grip.onpointerup = e => {
    if (!drag || !grip.hasPointerCapture(e.pointerId)) return;
    const dy = e.clientY - drag.y;
    stopDrag();
    if (dy > 64 && !isWide()) close();
    else if (Math.abs(dy) > 48) setWide(dy < 0);
  };
  grip.onlostpointercapture = stopDrag;

  function open(thread) {
    if (drawer.inert) previousFocus = document.activeElement;
    active = thread;
    if (thread) mode = thread.kind;
    drawer.inert = false;
    fitKeyboard();
    document.body.classList.add("pd-qa-open");
    render();
    if (!mobile.matches) (form.hidden ? closeBtn : input).focus({ preventScroll: true });
  }
  function close() {
    finishResize();
    stopDrag();
    drawer.inert = true;
    setWide(false);
    document.body.classList.remove("pd-qa-open");
    entry.setAttribute("aria-expanded", "false");
    syncMarks();
    positionPills();
    (previousFocus?.isConnected && previousFocus !== document.body ? previousFocus : entry).focus({ preventScroll: true });
  }
  document.addEventListener("keydown", e => {
    if (drawer.inert || e.defaultPrevented || document.querySelector("dialog[open]")) return;
    if (e.target === modelSelect && CSS.supports("selector(:open)") && modelSelect.matches(":open")) return;
    if (e.key === "Escape") { e.preventDefault(); close(); }
    if (mobile.matches && isWide() && e.key === "Tab") {
      const items = [...drawer.querySelectorAll("button,textarea,input,select,a[href]")].filter(b => !b.disabled && b.offsetWidth);
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first || !e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    }
  });
  window.addEventListener("pd:qa:ask-selection", ({ detail }) => {
    if (busy) return open(active);
    const existing = threads.find(t => t.anchor && t.anchor === detail.anchor);
    open(existing || { kind: detail.anchor ? "highlight" : "paper", anchor: detail.anchor || null,
      quote_text: detail.text, section_title: detail.sectionTitle, messages: [] });
  });

  // Wrap text fragments separately so links, emphasis and cross-paragraph selections retain their DOM.
  function markThread(thread) {
    const range = share.resolveAnchor(thread.anchor);
    if (!range) return;
    const walker = share.walker(article), pieces = [];
    let text;
    while ((text = walker.nextNode())) {
      if (!range.intersectsNode(text)) continue;
      const start = text === range.startContainer ? range.startOffset : 0;
      const end = text === range.endContainer ? range.endOffset : text.length;
      if (end > start && text.data.slice(start, end).trim()) pieces.push({ text, start, end });
      if (text === range.endContainer) break;
    }
    if (!pieces.length) return;
    const marks = pieces.map(({ text, start, end }) => {
      if (end < text.length) text.splitText(end);
      const part = start ? text.splitText(start) : text;
      const mark = node("mark", "hl");
      mark.dataset.threadId = thread.id;
      part.before(mark);
      mark.append(part);
      return mark;
    });
    const block = marks[0].closest("p,li,blockquote,h2,h3,h4,dd,dt") || marks[0];
    const pill = button("pill", "", e => {
      e.preventDefault();
      if (!busy) open(thread);
    });
    pill.dataset.threadId = thread.id;
    pill.dataset.turns = thread.messages.filter(m => m.role === "user").length;
    pill.setAttribute("aria-label", labels.highlight + " " + pill.dataset.turns);
    // Keep counts in CSS so neither article context nor saved text offsets include them.
    if (mobile.matches) marks[marks.length - 1].after(pill);
    else document.body.append(pill);
    highlights.set(thread.id, { marks, block, pill });
  }
  article.addEventListener("click", e => {
    const mark = e.target.closest(".pd-qa-hl");
    if (!mark || e.target.closest(".pd-qa-pill") || !getSelection().isCollapsed) return;
    e.preventDefault();
    if (!busy) open(threads.find(t => t.id === mark.dataset.threadId));
  });
  function syncMarks() {
    article.querySelectorAll(".pd-qa-block").forEach(el => el.classList.remove("pd-qa-block"));
    for (const [id, { marks, block }] of highlights) {
      const selected = !drawer.inert && id === active?.id;
      marks.forEach(m => m.classList.toggle("selected", selected));
      if (selected) block.classList.add("pd-qa-block");
    }
  }
  function positionPills() {
    if (mobile.matches || !drawer.inert) return;
    const edge = article.getBoundingClientRect().right;
    let bottom = 0;
    const rows = [...highlights.values()].filter(({ block, pill }) => {
      pill.hidden = !block.getClientRects().length;
      return !pill.hidden;
    }).sort((a,b) => a.block.getBoundingClientRect().top - b.block.getBoundingClientRect().top);
    for (const { block, pill } of rows) {
      const y = Math.max(bottom, block.getBoundingClientRect().top + scrollY);
      pill.style.top = y + "px";
      pill.style.left = Math.min(edge + 4, document.documentElement.clientWidth - 40) + "px";
      bottom = y + 36;
    }
  }
  function rebuildMarks() {
    for (const { marks, pill } of highlights.values()) {
      pill.remove();
      for (const mark of marks) mark.replaceWith(...mark.childNodes);
    }
    highlights.clear();
    for (const t of threads) if (t.kind === "highlight") markThread(t);
    syncMarks();
    positionPills();
  }
  const observer = new ResizeObserver(positionPills);
  observer.observe(document.body);
  observer.observe(article);
  article.addEventListener('pd-slide-change', positionPills);
  mobile.addEventListener("change", () => {
    finishResize();
    stopDrag();
    fitKeyboard();
    setWide(isWide());
    for (const { marks, pill } of highlights.values()) {
      pill.hidden = false;
      if (mobile.matches) marks[marks.length - 1].after(pill);
      else document.body.append(pill);
    }
    positionPills();
  });
  window.addEventListener("resize", positionPills);

  let cancelFlash;
  function flashRange(range, target) {
    const flash = CSS.highlights && window.Highlight && new Highlight(range);
    let animation;
    if (flash) CSS.highlights.set("pd-qa-flash", flash);
    else {
      const background = "color-mix(in srgb,var(--tc) 35%,transparent)";
      animation = target.animate([{ background }, { background }], { duration: 1300, fill: "forwards" });
    }

    // Count from the last scroll event, including interrupted jumps and browsers
    // without scrollend. Bound the lifetime even if the reader keeps scrolling.
    let idle;
    function extend() {
      clearTimeout(idle);
      idle = setTimeout(clear, 1300);
    }
    function clear() {
      window.removeEventListener("scroll", extend);
      clearTimeout(idle);
      clearTimeout(limit);
      animation?.cancel();
      if (flash && CSS.highlights.get("pd-qa-flash") === flash) CSS.highlights.delete("pd-qa-flash");
      cancelFlash = null;
    }
    const limit = setTimeout(clear, 15000);
    cancelFlash = clear;
    window.addEventListener("scroll", extend);
    extend();
  }

  function locate() {
    const mark = highlights.get(active?.id)?.marks[0];
    let range;
    if (!mark && active?.anchor) {
      try { range = share.resolveAnchor?.(active.anchor); }
      catch { return; }
    }
    const target = mark || range?.startContainer.parentElement;
    if (!target || !article.contains(target) || range?.collapsed) return;
    target.dispatchEvent(new Event('pd-slide-reveal', {bubbles:true}));
    cancelFlash?.();
    for (let p = target.closest("details"); p; p = p.parentElement.closest("details")) p.open = true;
    if (mobile.matches) close();
    // A Range can start far from the center of a long paragraph.
    if (range) {
      const rect = range.getBoundingClientRect();
      window.scrollBy({ top: rect.top + (rect.height - innerHeight) / 2, behavior: "smooth" });
      flashRange(range, target);
      return;
    }
    mark.scrollIntoView({ block: "center", behavior: "smooth" });
    target.animate([{ background: "color-mix(in srgb,var(--tc) 35%,transparent)" }, {}], 1300);
  }

  // Load the same vendored distribution used by math_render.py, once per page.
  let mathReady;
  function loadMath() {
    if (!mathReady) {
      mathReady = new Promise((resolve, reject) => {
        if (![...document.styleSheets].some(s => s.href && new URL(s.href).pathname === "/vendor/katex/katex.min.css")) {
          const css = document.createElement("link");
          css.rel = "stylesheet";
          css.href = "/vendor/katex/katex.min.css";
          document.head.append(css);
        }
        if (window.katex?.render) return resolve();
        const script = document.createElement("script");
        script.src = "/vendor/katex/katex.min.js?v=e8d8855059";
        script.onload = resolve;
        script.onerror = reject;
        document.head.append(script);
      });
    }
    return mathReady;
  }
  function literal(token) {
    if (token.startsWith("`")) {
      const fence = token.match(/^`+/)[0];
      let code = token.slice(fence.length, -fence.length);
      if (fence.length >= 3) code = code.replace(/^[\w+-]*\n/, "");
      return node("code", fence.length >= 3 ? "fence" : "", code);
    }
    const displayMode = token.startsWith("$$") || token.startsWith("\\[");
    const n = token.startsWith("$") && !displayMode ? 1 : 2;
    const math = token.slice(n, -n), el = node("span", "math", token);
    if (displayMode) el.classList.add("pd-qa-display");
    loadMath().then(() => {
      if (!el.isConnected) return;
      window.katex.render(math, el, { displayMode, output: "html", strict: "ignore",
        throwOnError: false, trust: false, maxSize: 10 });
    }).catch(() => { el.textContent = token; });
    return el;
  }
  function safeLink(href) {
    // Browsers normalize backslashes and strip some control characters before navigation.
    if (/[\s\x00-\x1f\x7f\\]/.test(href) || !/^(?:https?:\/\/[^/]|\/(?!\/))/i.test(href)) return false;
    try {
      const url = new URL(href, location.href);
      return href.startsWith("/") ? url.origin === location.origin : /^https?:$/.test(url.protocol);
    } catch { return false; }
  }
  function inline(root, text, literals, inTable = false) {
    const tokens = /(\x00\d+\x00|\[[^\[\]\n]+\]\((?:[^()\n]|\([^()\n]*\))+\)|\*\*[^*]+\*\*|原文依据|工程视角|Paper basis|Engineering view)/g;
    for (const [i, token] of text.split(tokens).entries()) {
      if (!(i % 2)) root.append(token);
      else if (token.startsWith("\x00")) {
        const value = literals[Number(token.slice(1,-1))];
        root.append(literal(inTable && value.startsWith("`") ? value.replace(/\\\|/g, "|") : value));
      } else if (token.startsWith("[")) {
        const end = token.indexOf("](");
        const href = token.slice(end + 2, -1);
        if (!safeLink(href)) {
          root.append(token.replace(/\x00(\d+)\x00/g, (_, i) => literals[i]));
          continue;
        }
        const link = node("a");
        link.href = href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        inline(link, token.slice(1, end), literals, inTable);
        root.append(link);
      } else if (token.startsWith("*")) {
        const bold = node("strong");
        inline(bold, token.slice(2,-2), literals, inTable);
        root.append(bold);
      } else root.append(node("span", /^(原|P)/.test(token) ? "basis" : "view", token));
    }
  }
  function tableCells(line) {
    const cells = [];
    let cell = "", escaped = false;
    for (const ch of line.trim()) {
      if (ch !== "|") cell += ch;
      else if (escaped) cell = cell.slice(0, -1) + "|";
      else { cells.push(cell.trim()); cell = ""; }
      escaped = ch === "\\" && !escaped;
    }
    if (cell) cells.push(cell.trim());
    if (cells[0] === "") cells.shift();
    return cells;
  }
  function tableAt(parent, lines, start, literals) {
    const rules = tableCells(lines[start + 1]);
    if (!rules.length || !rules.every(rule => /^:?-+:?$/.test(rule))) return start;
    const headings = tableCells(lines[start]);
    if (headings.length !== rules.length) return start;
    const wrap = node("div", "tbl-wrap"), table = node("table");
    const head = node("thead"), body = node("tbody");
    function row(section, cells) {
      const tr = node("tr");
      rules.forEach((rule, i) => {
        const cell = node(section === head ? "th" : "td");
        if (section === head) cell.scope = "col";
        if (rule.endsWith(":")) cell.style.textAlign = rule.startsWith(":") ? "center" : "right";
        inline(cell, cells[i] || "", literals, true);
        tr.append(cell);
      });
      section.append(tr);
    }
    row(head, headings);
    let end = start + 1;
    while (lines[end + 1]?.includes("|")) row(body, tableCells(lines[++end]));
    table.append(head, body);
    wrap.append(table);
    parent.append(wrap);
    return end;
  }
  function markdown(root, text) {
    // Hide code and TeX before splitting lines or interpreting Markdown punctuation.
    const literals = [], stack = [];
    const protectedText = text.replace(/\0/g, "�").replace(/\r\n?/g, "\n").replace(
      /`{3}[\s\S]*?(?:`{3}|$)|`{2}[^\n]+?`{2}|`[^`\n]+`|\$\$[\s\S]+?\$\$|\$[^$\n]+?\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\]/g,
      token => "\x00" + (literals.push(token) - 1) + "\x00");
    const fragment = document.createDocumentFragment();
    const lines = protectedText.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim()) continue;
      const content = line.trimStart();
      const indent = line.slice(0, line.length - content.length).replace(/\t/g, "    ").length;
      const marker = /^(?:[-*+]|(\d{1,9})[.)])\s+/.exec(content);
      while (stack.length && (indent < stack.at(-1).indent || (!marker && indent === stack.at(-1).indent))) stack.pop();
      let level = stack.at(-1);
      if (!marker && line.includes("|") && lines[i + 1]?.includes("|")) {
        const end = tableAt(level?.item || fragment, lines, i, literals);
        if (end > i) { i = end; continue; }
      }
      if (marker) {
        const tag = marker[1] ? "ol" : "ul";
        if (level?.indent === indent && level.tag !== tag) {
          stack.pop();
          level = stack.at(-1);
        }
        if (!level || level.indent < indent) {
          const list = node(tag);
          if (marker[1]) list.start = Number(marker[1]);
          (level?.item || fragment).append(list);
          level = { indent, tag, list };
          stack.push(level);
        }
        level.item = node("li");
        level.list.append(level.item);
      } else if (level) level.item.append(node("br"));
      const part = level ? level.item : node("p");
      inline(part, content.slice(marker?.[0].length || 0).replace(/^#{1,6}\s+/, ""), literals);
      if (!level) fragment.append(part);
    }
    root.replaceChildren(fragment);
  }
  function question(content) {
    const row = node("div", "question-row");
    row.append(node("div", "question", content));
    body.append(row);
  }
  function answer(content, model) {
    const block = node("div", "answer");
    if (content) markdown(block, content);
    else block.append(node("span", "waiting", tr("正在思考…", "Thinking…")));
    block.setAttribute("role", "status");
    const byline = node("small", "byline", tr("夜读鸮 · AI 伴读", "Hoot · AI reading companion"));
    if (model) byline.append(node("span", "model-tag", modelLabels.get(model) || model));
    body.append(byline, block);
    if (content) {
      const copy = button("copy", tr("复制", "Copy"), async () => {
        try {
          await navigator.clipboard.writeText(content);
          copy.textContent = tr("已复制", "Copied");
        } catch { status.textContent = tr("请手动复制", "Please copy manually"); }
      });
      body.append(copy);
    }
    return block;
  }
  function starters() {
    const headings = share.getBlocks().filter(b => b.matches("h2,h3")).map(b => b.textContent.trim().slice(0,48));
    const topic = headings[0] || title.slice(0,48), method = headings[1] || topic;
    const prompts = [
      tr(`《${title.slice(0,52)}》解决了什么问题？`, `What problem does “${title.slice(0,52)}” address?`),
      tr(`「${topic}」有哪些原文依据？`, `What evidence supports “${topic}”?`),
      tr(`如何在工程中验证「${method}」？`, `How would you test “${method}” in production?`)
    ];
    body.append(node("p", "", tr("我是夜读鸮。我们可以从这篇论文的一个问题开始。",
      "I’m Hoot. Let’s explore a question about this paper.")));
    for (const prompt of prompts) body.append(button("row", prompt, () => {
      input.value = prompt;
      input.focus();
    }));
  }
  function render() {
    status.textContent = "";
    count.textContent = threads.length || "";
    entry.setAttribute("aria-expanded", String(!drawer.inert));
    syncMarks();
    body.replaceChildren();
    for (const tab of tabs.children) {
      const kind = tab.dataset.kind;
      tab.textContent = labels[kind] + " " + threads.filter(t => t.kind === kind).length;
      tab.setAttribute("aria-pressed", String(mode === kind));
      tab.disabled = busy;
    }
    billing.hidden = !owner;
    for (const item of thinking.children) item.disabled = busy || loading;
    form.hidden = !owner || loadFailed || (mode === "highlight" && !active);

    modelSelect.disabled = send.disabled = busy || loading || !modelSelect.value;
    const canLocate = highlights.has(active?.id) || (active?.anchor && share.resolveAnchor);
    const locateLabel = tr("定位原文 ↗", "Locate ↗");
    if (active?.quote_text) {
      const quote = node("blockquote", "", active.quote_text);
      if (canLocate) {
        quote.tabIndex = 0;
        quote.setAttribute("role", "button");
        quote.setAttribute("aria-label", locateLabel + " " + active.quote_text);
        quote.onclick = locate;
        quote.onkeydown = e => {
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          locate();
        };
      }
      body.append(quote);
    }
    const actions = node("div", "actions");
    if (canLocate) actions.append(button("locate", locateLabel, locate));
    if (actions.childElementCount || active?.id) body.append(actions);
    if (!owner) {
      body.append(node("p", "", tr("登录后可以提问，随时回来看批注。", "Sign in to ask questions and revisit your highlights.")),
        button("login", tr("登录", "Sign in"), () => {
          close();
          document.dispatchEvent(new CustomEvent("pd-login-request"));
        }));
    } else if (loading) {
      body.append(node("small", "", tr("正在读取问答…", "Loading conversations…")));
    } else if (loadFailed) {
      body.append(node("p", "", failure), button("row", tr("重试", "Retry"), () => load(owner)));
    } else if (active) {
      if (active.id && !busy) actions.append(button("delete", tr("删除", "Delete"), remove));
      for (const m of active.messages) {
        if (m.role === "user") question(m.content);
        else answer(m.content, m.model);
      }
      if (pending) {
        question(pending.question);
        pending.target = answer(pending.content, pending.model);
      }
      if (active.messages.length || pending) body.append(node("small", "", tr("回答由 AI 生成，请对照原文", "AI-generated answer. Check against the paper.")));
      if (active.id && !busy) body.append(button("row", labels[mode] + " ↑", () => { active = null; render(); }));
    } else {
      const saved = threads.filter(t => t.kind === mode);
      if (!saved.length && mode === "paper") starters();
      if (!saved.length && mode === "highlight") body.append(node("p", "", tr("选中正文，点击夜读鸮提问。", "Select a passage and tap Hoot to ask.")));
      for (const t of saved) body.append(button("row", (t.quote_text || t.messages[0]?.content || title).slice(0,120), () => open(t)));
    }
    body.scrollTop = pending ? body.scrollHeight : 0;
  }

  let revision = 0;
  async function load(id) {
    const version = ++revision;
    if (owner && owner !== id) {
      active = pending = quota = null;
      clearDraft();
      mode = "paper";
      busy = false;
      threads = [];
      rebuildMarks();
    }
    owner = id;
    loading = !!owner;
    loadFailed = false;
    if (!owner) return render();
    render();
    try {
      const response = await request("/threads?" + new URLSearchParams({ slug, lang }));
      if (version !== revision) return;
      if (response.status === 401) return load(null);
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (version !== revision) return;
      threads = data.threads;
      quota = data.quota;
      setModels(data.models || [], data.default_model);
      if (active?.id) active = threads.find(t => t.id === active.id);
      else if (active?.anchor) active = threads.find(t => t.anchor === active.anchor) || active;
      rebuildMarks();
    } catch {
      if (version !== revision) return;
      loadFailed = true;
    }
    loading = false;
    render();
  }
  async function remove() {
    if (busy || !confirm(tr("删除这条问答及其全部追问？", "Delete this conversation and all replies?"))) return;
    const version = ++revision, id = active.id;
    busy = true;
    render();
    try {
      const response = await request("/threads/" + encodeURIComponent(id), { method: "DELETE" });
      if (version !== revision) return;
      if (response.status === 401) return load(null);
      if (!response.ok && response.status !== 404) throw new Error();
      threads = threads.filter(t => t.id !== id);
      active = null;
      rebuildMarks();
      busy = false;
      render();
    } catch {
      if (version !== revision) return;
      busy = false;
      render();
      status.textContent = failure;
    }
  }
  async function readEvents(response, turn) {
    const reader = response.body.getReader(), decoder = new TextDecoder();
    let buffer = "";
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done || pending !== turn) throw new Error();
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop();
        for (const frame of frames) {
          const name = /^event: *(\w+)/m.exec(frame)?.[1];
          if (!name) continue;
          const data = JSON.parse(/^data: *(.*)$/m.exec(frame)[1]);
          if (name === "error") throw new Error();
          if (name === "meta") turn.id = data.thread_id;
          if (name === "delta") {
            const follow = body.scrollHeight - body.scrollTop - body.clientHeight < 80;
            turn.content += data.text;
            if (turn.content.trim()) markdown(turn.target, turn.content);
            if (follow) body.scrollTop = body.scrollHeight;
          }
          if (name === "done" && data.thread_id === turn.id && turn.content) return data;
        }
      }
    } finally { await reader.cancel().catch(() => {}); }
  }
  let edits = 0;
  input.oninput = () => { edits++; };
  function clearDraft() {
    input.value = "";
    input.style.height = "";
    input.scrollTop = 0;
  }
  form.onsubmit = async e => {
    e.preventDefault();
    const question = input.value.trim();
    const model = modelSelect.value;
    if (!question || !model || busy || loading || form.hidden) return;
    const version = ++revision;
    const context = [title, ...share.getBlocks().map(b => b.textContent)].join("\n").slice(0,24000);
    if (!active) active = { kind: "paper", messages: [] };
    const { id, kind, anchor, quote_text, section_title } = active;
    const draft = input.value, sentAt = edits;
    clearDraft();
    pending = { question, model, content: "" };
    busy = true;
    render();
    let message = failure;
    try {
      const response = await request("/ask", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug, lang, thread_id: id, kind, anchor, quote_text, section_title,
          question, model, thinking_mode: thinkingMode, article_context: context })
      });
      if (version !== revision) return;
      if (response.status === 401) {
        load(null);
        status.textContent = tr("登录已过期，请重新登录。", "Session expired. Sign in again.");
        return;
      }
      if ([402, 429, 403, 503].includes(response.status)) {
        const data = await response.json();
        if (version !== revision) return;
        quota = data.quota || quota;
        if (data.error === "pro_required") message = upgrade;
        else if (response.status === 402) message = tr("积分不足，请切换标准模型或兑换积分。", "Low balance. Switch models or redeem a code.");
        else if (data.error === "qa_unavailable") message = unavailable;
        else if (response.status === 503)
          message = tr("今日全站 AI 问答额度已达上限，明天再来", "Site-wide Q&A limit reached. Try again tomorrow.");
        else if (response.status === 403)
          message = tr("此账号已暂停问答。", "Q&A is suspended for this account.");
        else if (data.error === "account_limited")
          message = tr("账号受限，今日额度已用完。", "Restricted account. Daily limit reached.");
        else {
          message = tr("额度已用完，请兑换或明天再来。", "Redeem a code or try again tomorrow.");
        }
      }
      if (!response.ok) throw new Error();
      const done = await readEvents(response, pending);
      if (version !== revision) return;
      quota = done.quota;
      active.id = done.thread_id;
      active.messages.push({ role: "user", content: question, id: done.user_message_id },
        { role: "assistant", content: pending.content, model: done.model || model, id: done.assistant_message_id });
      threads = [active, ...threads.filter(t => t !== active)];
      message = "";
      rebuildMarks();
    } catch {
      if (version === revision && edits === sentAt && !input.value) input.value = draft;
    } finally {
      if (version === revision) {
        busy = false;
        pending = null;
        render();
        status.textContent = message;
        if (active?.messages.length > 2) body.scrollTop = body.scrollHeight;
      }
    }
  };
  input.onkeydown = e => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !mobile.matches) {
      e.preventDefault();
      form.requestSubmit();
    }
  };
  document.addEventListener("pd-account", e => {
    if (owner !== e.detail?.id) load(e.detail?.id);
  });
  load(window.PDAccounts?.userId);
})();
