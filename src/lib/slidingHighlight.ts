// One gliding highlight for every "pick one" control. It only sets CSS variables on the
// container (the pill itself is a ::before in index.css), so React's own DOM is untouched.

const GROUPS: [container: string, active: string][] = [
  [".topbar-tabs", ".topbar-tab.active"],
  [".segmented", "button.active"],
  [".premium-tab-track", ".premium-tab.active"],
  [".settings-nav", ".settings-nav-item.active, .settings-nav-sub.active"],
];
const ALL = GROUPS.map(g => g[0]).join(",");

export function installSlidingHighlight() {
  const watched = new Set<HTMLElement>();
  let queued = false;

  const place = (box: HTMLElement) => {
    const selector = GROUPS.find(([container]) => box.matches(container))?.[1];
    const active = selector ? box.querySelector<HTMLElement>(selector) : null;
    if (!active || !active.offsetWidth) {
      box.classList.remove("slide-ready", "slide-animate");
      return;
    }
    const outer = box.getBoundingClientRect();
    const inner = active.getBoundingClientRect();
    box.style.setProperty("--pill-x", `${inner.left - outer.left - box.clientLeft + box.scrollLeft}px`);
    box.style.setProperty("--pill-y", `${inner.top - outer.top - box.clientTop + box.scrollTop}px`);
    box.style.setProperty("--pill-w", `${inner.width}px`);
    box.style.setProperty("--pill-h", `${inner.height}px`);
    if (!box.classList.contains("slide-ready")) {
      box.classList.add("slide-ready");
      // Animate only from the second position on, so it doesn't fly in from the corner.
      requestAnimationFrame(() => requestAnimationFrame(() => box.classList.add("slide-animate")));
    }
  };

  const resized = new ResizeObserver(entries => {
    for (const entry of entries) {
      const box = (entry.target as HTMLElement).closest<HTMLElement>(ALL);
      if (box) place(box);
    }
  });

  const scan = () => {
    queued = false;
    for (const box of watched) {
      if (!box.isConnected) { watched.delete(box); resized.unobserve(box); }
    }
    for (const box of document.querySelectorAll<HTMLElement>(ALL)) {
      if (!watched.has(box)) { watched.add(box); resized.observe(box); }
      place(box);
    }
  };

  const schedule = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(scan);
  };

  const changed = new MutationObserver(schedule);
  // The reading direction and compact mode move everything without changing any class.
  changed.observe(document.documentElement, { attributes: true, attributeFilter: ["dir", "data-compact"] });
  changed.observe(document.body, {
    subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class"],
  });
  window.addEventListener("resize", schedule);
  document.fonts?.ready.then(schedule);
  schedule();
}
