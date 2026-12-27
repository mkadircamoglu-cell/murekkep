// modules/a11y.js — Evrensel erişilebilirlik yardımcıları:
// odak tuzağı (focus trap), otomatik dialog gözlemcisi, tablist ok tuşları,
// klavye destekli kenar çubuğu boyutlandırıcısı.

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "area[href]",
  "button:not([disabled])",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  "iframe",
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable=""]',
  '[contenteditable="true"]',
].join(",");

const trapStack = [];

function isVisibleFocusable(el) {
  if (!el || typeof el.focus !== "function") return false;
  if (el.hasAttribute("disabled") || el.getAttribute("aria-hidden") === "true") return false;
  if (el.closest("[hidden], [inert]")) return false;
  if (typeof el.checkVisibility === "function") {
    try {
      return el.checkVisibility({ checkOpacity: false, checkVisibilityCSS: true });
    } catch (_) {
      /* eski motor geri dönüşü */
    }
  }
  const style = window.getComputedStyle(el);
  return style.display !== "none" && style.visibility !== "hidden";
}

function getFocusableElements(root) {
  if (!root) return [];
  return [...root.querySelectorAll(FOCUSABLE_SELECTOR)].filter(isVisibleFocusable);
}

function resolveInitialFocus(modalEl, initialFocus) {
  if (!initialFocus) return null;
  if (typeof initialFocus === "function") return initialFocus();
  if (typeof initialFocus === "string") return modalEl.querySelector(initialFocus);
  return initialFocus;
}

function safeFocus(el) {
  if (!el || typeof el.focus !== "function") return;
  try {
    el.focus({ preventScroll: true });
  } catch (_) {
    try { el.focus(); } catch (_) { /* yoksay */ }
  }
}

export function createFocusTrap(modalEl, {
  initialFocus = null,
  returnFocusTo = null,
  restoreFocus = true,
} = {}) {
  if (!modalEl) return { release() {} };

  const lastFocused = returnFocusTo instanceof HTMLElement
    ? returnFocusTo
    : (document.activeElement instanceof HTMLElement ? document.activeElement : null);

  let released = false;
  let addedTabIndex = false;
  const entry = { modalEl };

  function onKeyDown(e) {
    if (released || e.defaultPrevented || e.key !== "Tab") return;
    if (trapStack[trapStack.length - 1] !== entry) return;
    const focusables = getFocusableElements(modalEl);
    if (!focusables.length) {
      e.preventDefault();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (!modalEl.contains(active)) {
      e.preventDefault();
      safeFocus(e.shiftKey ? last : first);
      return;
    }
    if (e.shiftKey && (active === first || active === modalEl)) {
      e.preventDefault();
      safeFocus(last);
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      safeFocus(first);
    }
  }

  trapStack.push(entry);
  document.addEventListener("keydown", onKeyDown);

  if (!modalEl.contains(document.activeElement)) {
    const preferred = resolveInitialFocus(modalEl, initialFocus);
    const target = preferred && modalEl.contains(preferred) && isVisibleFocusable(preferred)
      ? preferred
      : getFocusableElements(modalEl)[0];
    if (target) {
      safeFocus(target);
    } else {
      if (!modalEl.hasAttribute("tabindex")) {
        modalEl.setAttribute("tabindex", "-1");
        addedTabIndex = true;
      }
      safeFocus(modalEl);
    }
  }

  function release() {
    if (released) return;
    released = true;
    document.removeEventListener("keydown", onKeyDown);
    const idx = trapStack.indexOf(entry);
    if (idx !== -1) trapStack.splice(idx, 1);
    if (addedTabIndex) {
      modalEl.removeAttribute("tabindex");
      addedTabIndex = false;
    }
    const active = document.activeElement;
    const topTrap = trapStack[trapStack.length - 1];
    const shouldRestore = !active
      || active === document.body
      || active === document.documentElement
      || modalEl.contains(active);
    if (
      restoreFocus
      && shouldRestore
      && lastFocused
      && lastFocused.isConnected
      && !lastFocused.closest("[hidden], [inert]")
      && typeof lastFocused.focus === "function"
      && (!topTrap || topTrap.modalEl.contains(lastFocused))
    ) {
      safeFocus(lastFocused);
    }
  }

  return { release };
}

export function observeDialogFocus(modalEl, { initialFocus = null } = {}) {
  if (!modalEl) return { disconnect() {} };

  let activeTrap = null;
  let lastOutsideFocus = document.activeElement instanceof HTMLElement && !modalEl.contains(document.activeElement)
    ? document.activeElement
    : null;

  function onFocusIn(e) {
    if (modalEl.hidden && e.target instanceof HTMLElement && !modalEl.contains(e.target)) {
      lastOutsideFocus = e.target;
    }
  }

  function sync() {
    if (!modalEl.hidden) {
      if (!activeTrap) {
        const returnFocusTo = !modalEl.contains(document.activeElement)
          ? document.activeElement
          : lastOutsideFocus;
        activeTrap = createFocusTrap(modalEl, { initialFocus, returnFocusTo });
      }
    } else if (activeTrap) {
      const trap = activeTrap;
      activeTrap = null;
      trap.release();
    }
  }

  document.addEventListener("focusin", onFocusIn, true);
  const observer = new MutationObserver(sync);
  observer.observe(modalEl, { attributes: true, attributeFilter: ["hidden"] });
  sync();

  return {
    disconnect() {
      observer.disconnect();
      document.removeEventListener("focusin", onFocusIn, true);
      if (activeTrap) {
        const trap = activeTrap;
        activeTrap = null;
        trap.release();
      }
    },
  };
}

export function wireTablistArrows(tablistEl) {
  if (!tablistEl) return { destroy() {} };

  const getTabs = () => [...tablistEl.querySelectorAll('[role="tab"]')].filter((el) => !el.disabled);

  function syncRovingTabindex() {
    const tabs = getTabs();
    if (!tabs.length) return;
    const selected = tabs.find((t) => t.getAttribute("aria-selected") === "true") || tabs[0];
    for (const tab of tabs) {
      tab.setAttribute("tabindex", tab === selected ? "0" : "-1");
    }
  }

  function onKeyDown(e) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const tabs = getTabs();
    if (!tabs.length) return;
    const currentIdx = tabs.indexOf(document.activeElement);
    if (currentIdx === -1) return;
    let nextIdx = -1;
    if (e.key === "ArrowRight") nextIdx = (currentIdx + 1) % tabs.length;
    else if (e.key === "ArrowLeft") nextIdx = (currentIdx - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = tabs.length - 1;
    else return;
    e.preventDefault();
    const target = tabs[nextIdx];
    for (const tab of tabs) {
      tab.setAttribute("tabindex", tab === target ? "0" : "-1");
    }
    safeFocus(target);
    target.click();
  }

  function onClick() {
    syncRovingTabindex();
  }

  const observer = new MutationObserver(syncRovingTabindex);
  observer.observe(tablistEl, {
    attributes: true,
    attributeFilter: ["aria-selected"],
    subtree: true,
  });

  tablistEl.addEventListener("keydown", onKeyDown);
  tablistEl.addEventListener("click", onClick);
  syncRovingTabindex();

  return {
    destroy() {
      observer.disconnect();
      tablistEl.removeEventListener("keydown", onKeyDown);
      tablistEl.removeEventListener("click", onClick);
    },
  };
}

export function enhanceSidebarResizer(resizerEl, {
  getWidth,
  setWidth,
  commitWidth,
  min = 220,
  max = 440,
} = {}) {
  if (!resizerEl) return { sync() {}, destroy() {} };

  const clamp = (w) => Math.max(min, Math.min(max, Math.round(w)));

  resizerEl.setAttribute("tabindex", "0");
  resizerEl.setAttribute("aria-valuemin", String(min));
  resizerEl.setAttribute("aria-valuemax", String(max));

  function readCurrentWidth() {
    const raw = typeof getWidth === "function" ? getWidth() : min;
    return Number.isFinite(raw) ? clamp(raw) : min;
  }

  function sync(width) {
    const w = Number.isFinite(width) ? clamp(width) : readCurrentWidth();
    resizerEl.setAttribute("aria-valuenow", String(w));
    return w;
  }

  function onKeyDown(e) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const step = e.shiftKey ? 32 : 16;
    const current = readCurrentWidth();
    let next = null;
    if (e.key === "ArrowLeft") next = clamp(current - step);
    else if (e.key === "ArrowRight") next = clamp(current + step);
    else if (e.key === "Home") next = min;
    else if (e.key === "End") next = max;
    else return;
    e.preventDefault();
    setWidth?.(next);
    resizerEl.setAttribute("aria-valuenow", String(next));
    commitWidth?.(next);
  }

  resizerEl.addEventListener("keydown", onKeyDown);
  sync();

  return {
    sync,
    destroy() {
      resizerEl.removeEventListener("keydown", onKeyDown);
    },
  };
}
