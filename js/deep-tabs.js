// Only follow tracks offered by this edition. Changing tracks starts at page one.
(() => {
  const tabs = document.querySelector(".deep-index .daily-tabs");
  const track = new URLSearchParams(location.search).get("track");
  if (track) {
    const link = Array.from(tabs.children).find(a => a.dataset.track === track);
    if (link) {
      location.replace(link.href + location.hash);
      return;
    }
  }
  const active = tabs.querySelector(".active");
  const rect = active.getBoundingClientRect();
  const strip = tabs.getBoundingClientRect();
  if (rect.right > strip.right || rect.left < strip.left) {
    tabs.scrollLeft += rect.left - strip.left - (strip.width - rect.width) / 2;
  }
})();
