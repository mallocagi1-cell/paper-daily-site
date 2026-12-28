// Anonymous visitors can read totals. Only accounts.js can confirm a change.
(() => {
  const root = document.getElementById("pd-rx");
  if (!root) return;
  const buttons = [...root.querySelectorAll(".pd-rx-b")];
  const thanks = root.querySelector(".pd-rx-thx");
  let updated = false;

  function paint(counts) {
    let total = 0;
    for (const button of buttons) {
      const n = counts[button.dataset.k];
      button.querySelector(".pd-rx-n").textContent = n > 0 ? String(n) : "";
      if (n > 0) total += n;
    }
    root.querySelector(".pd-rx-tot").textContent = !total ? "" : root.dataset.lang === "en"
      ? total + (total === 1 ? " reaction" : " reactions") : "已有 " + total + " 次反馈";
  }

  root.addEventListener("pd-reactions", ({ detail }) => {
    for (const button of buttons)
      button.setAttribute("aria-pressed", String(detail.picks.includes(button.dataset.k)));
    if (detail.counts) {
      updated = true;
      paint(detail.counts);
      thanks.hidden = !detail.picks.length;
    }
  });
  for (const button of buttons) button.onclick = () => {
    window.pdTrack?.("reaction_click", { detail: "toggle" });
    root.dispatchEvent(new CustomEvent("pd-react", { detail: button.dataset.k }));
  }
  root.dispatchEvent(new Event("pd-rx-ready"));

  async function read() {
    try {
      const response = await fetch(root.dataset.api + "?slug=" + encodeURIComponent(root.dataset.s),
        { credentials: "omit", signal: AbortSignal.timeout(6000) });
      if (!response.ok) return;
      const { counts } = await response.json();
      if (!updated) paint(counts);
    } catch {} // Never replace confirmed counts with a late or failed initial read.
  }
  if (!window.IntersectionObserver) return read();
  const observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) {
      observer.disconnect();
      read();
    }
  }, { rootMargin: "600px 0px" });
  observer.observe(root);
})();
