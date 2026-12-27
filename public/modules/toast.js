// modules/toast.js — Bildirim yöneticisi (yalnızca error / warn / action).

const SVG_NS = "http://www.w3.org/2000/svg";
const MAX_VISIBLE_TOASTS = 5;

function defaultIcon(name, size = 16) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.5");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("icon");
  const use = document.createElementNS(SVG_NS, "use");
  use.setAttribute("href", `#icon-${name}`);
  svg.appendChild(use);
  return svg;
}

function defaultMakeEl(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

export function createToastManager(containerEl, {
  maxVisible = MAX_VISIBLE_TOASTS,
  icon = defaultIcon,
  makeEl = defaultMakeEl,
} = {}) {
  const activeToasts = new Map();

  function dismissToast(key, entry) {
    if (!entry || entry.closed) return;
    entry.closed = true;
    clearTimeout(entry.timer);
    activeToasts.delete(key);
    entry.el.classList.remove("is-visible");
    setTimeout(() => entry.el.remove(), 220);
  }

  function show(message, kind = "info") {
    if (kind !== "error" && kind !== "warn" && kind !== "action") return;
    const text = String(message || "").trim();
    if (!text || !containerEl) return;
    const key = `${kind}::${text}`;
    const duration = kind === "error" ? 6000 : 4000;
    const existing = activeToasts.get(key);
    if (existing) {
      clearTimeout(existing.timer);
      existing.timer = setTimeout(() => dismissToast(key, existing), duration);
      return;
    }
    while (activeToasts.size >= maxVisible) {
      const oldest = activeToasts.entries().next().value;
      if (!oldest) break;
      dismissToast(oldest[0], oldest[1]);
    }
    const node = makeEl("div", `toast toast-${kind}`);
    node.setAttribute("role", kind === "error" ? "alert" : "status");
    const icWrap = makeEl("span", "toast-icon");
    icWrap.appendChild(icon(kind === "action" ? "info" : "alert-triangle", 16));
    node.appendChild(icWrap);
    node.appendChild(makeEl("span", "toast-msg", text));
    const closeBtn = makeEl("button", "toast-close", "×");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Bildirimi kapat");
    node.appendChild(closeBtn);
    const entry = { el: node, timer: null, closed: false };
    const close = () => dismissToast(key, entry);
    closeBtn.addEventListener("click", (e) => { e.stopPropagation(); close(); });
    node.addEventListener("click", close);
    entry.timer = setTimeout(close, duration);
    activeToasts.set(key, entry);
    containerEl.appendChild(node);
    requestAnimationFrame(() => node.classList.add("is-visible"));
  }

  function clear() {
    for (const [key, entry] of [...activeToasts.entries()]) {
      dismissToast(key, entry);
    }
  }

  return { show, clear };
}
