// modules/workspace-panels.js — Çalışma alanı panelleri ve modalları:
// 1. Aktivite Isı Haritası (createActivityModal)
// 2. Kasa Geneli Açık Görevler Çekmecesi (createTodosDrawer)
// 3. Kasa Denetçisi (createAuditModal)
// 4. Sürüm Geçmişi & Satır Farkı Diff (createHistoryModal)
// 5. Yan Yana Referans Okuyucu (createSplitPane)
// 6. Wikilink Hover Önizleme (createWikiHoverPreview)
// Sıfır bağımlılık, sıfır innerHTML (%100 XSS-güvenli DOM inşası).

import { observeDialogFocus, wireTablistArrows } from "./a11y.js";
import { CLIENT_ID } from "./api.js";
import { renderHighlightedCode } from "./math-highlight.js";
import {
  foldTr,
  foldWikiTr,
  locateFrontmatter,
  isFenceLine,
  isFenceClosingLine,
} from "../markdown-shared.js";

const STYLE_ID = "mk-workspace-panels-style";
const HOVER_DELAY_MS = 350;
const HOVER_CACHE_MAX = 40;
const HOVER_CACHE_TTL_MS = 60_000;
const HOVER_EXCERPT_LEN = 280;
const DIFF_LCS_CELL_LIMIT = 250_000;

// --- Ortak Yardımcılar -------------------------------------------------------

function el(tag, cls = "", text = null) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== null && text !== undefined) node.textContent = String(text);
  return node;
}

function clearEl(node) {
  while (node && node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${Math.max(0, Math.round(n))} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDateTr(input) {
  if (!input) return "";
  if (typeof input === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input)) {
    const [y, m, d] = input.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    return dt.toLocaleDateString("tr-TR", { day: "numeric", month: "short", year: "numeric" });
  }
  const dt = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(dt.getTime())) return String(input);
  return dt.toLocaleString("tr-TR", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatShortDateTr(dateStr) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return String(dateStr || "");
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("tr-TR", { day: "numeric", month: "short" });
}

function mondayOffset(dateStr) {
  const [y, m, d] = String(dateStr).split("-").map(Number);
  const utcDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return (utcDay + 6) % 7; // Pzt = 0 .. Paz = 6
}

function isSafeAssetUrl(url) {
  const u = String(url || "").trim();
  return u.startsWith("/api/assets/") && !u.includes("..") && !/[\r\n]/.test(u);
}

function isSafeExternalUrl(url) {
  const u = String(url || "").trim();
  if (!u) return false;
  if (u.startsWith("/api/assets/") || u.startsWith("#")) return true;
  try {
    const parsed = new URL(u, window.location.href);
    return parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "mailto:";
  } catch {
    return false;
  }
}

function noteBasename(relPath) {
  const s = String(relPath || "").replace(/\\/g, "/");
  const base = s.slice(s.lastIndexOf("/") + 1);
  return base.replace(/\.md$/i, "");
}

function stripFrontmatter(content) {
  const loc = locateFrontmatter(content);
  if (!loc.has) return String(content ?? "");
  return loc.lines.slice(loc.closeIndex + 1).join("\n");
}

function extractPlainExcerpt(content, maxLen = HOVER_EXCERPT_LEN) {
  const body = stripFrontmatter(content);
  const lines = body.split("\n");
  const kept = [];
  let fence = null;
  for (const raw of lines) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (fence) {
      if (isFenceClosingLine(line, fence)) fence = null;
      continue;
    }
    const f = isFenceLine(line);
    if (f) {
      fence = f;
      continue;
    }
    kept.push(line);
  }
  const plain = kept
    .join(" ")
    .replace(/!\[\[[^\]]+\]\]/g, "")
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/g, "")
    .replace(/[*_~>]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= maxLen) return plain;
  const cut = plain.slice(0, maxLen);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > maxLen * 0.65 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

async function resolveWikiPath(api, rawTarget) {
  const target = String(rawTarget || "").trim().replace(/^\/+/, "");
  if (!target) return null;
  const noExt = target.replace(/\.md$/i, "");
  const wanted = foldWikiTr(noExt);
  const qualified = noExt.includes("/");
  const byShallowPath = (a, b) => {
    const depth = (p) => String(p).split("/").length;
    return depth(a.path) - depth(b.path) || a.path.length - b.path.length || a.path.localeCompare(b.path, "tr");
  };

  if (typeof api?.index === "function") {
    try {
      const idx = await api.index(noExt);
      const notes = Array.isArray(idx?.notes) ? idx.notes : [];
      const exact = notes.filter((n) => {
        if (!n?.path) return false;
        if (foldWikiTr(noteBasename(n.path)) === wanted) return true;
        if (!qualified) return false;
        const p = foldWikiTr(n.path.replace(/\.md$/i, ""));
        return p === wanted || p.endsWith(`/${wanted}`);
      });
      exact.sort(byShallowPath);
      if (exact[0]) return exact[0];
      const byTitle = notes.filter((n) => n?.title && foldWikiTr(n.title) === wanted);
      byTitle.sort(byShallowPath);
      if (byTitle[0]) return byTitle[0];
    } catch {
      /* doğrudan path denemesine düş */
    }
  }
  if (/\.md$/i.test(target)) {
    return { path: target, title: noteBasename(target) };
  }
  return null;
}

async function deleteAssetRequest(api, name) {
  if (typeof api?.deleteAsset === "function") {
    return api.deleteAsset(name);
  }
  const res = await fetch(`/api/assets/${encodeURIComponent(name)}`, {
    method: "DELETE",
    headers: { "X-Client-Id": CLIENT_ID },
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* boş gövde */
  }
  if (!res.ok || data?.ok === false) {
    throw new Error(data?.error || `Ek silinemedi (${res.status})`);
  }
  return data;
}

function makeIconBtn(label, ariaLabel, onClick) {
  const btn = el("button", "mk-wp-icon-btn", label);
  btn.type = "button";
  btn.title = ariaLabel;
  btn.setAttribute("aria-label", ariaLabel);
  if (onClick) btn.addEventListener("click", onClick);
  return btn;
}

function mountIfDisconnected(node) {
  if (typeof document !== "undefined" && !node.isConnected) {
    document.body.appendChild(node);
  }
}

function attachEscapeToClose(container, isOpenFn, closeFn) {
  const onKeyDown = (e) => {
    if (e.key === "Escape" && isOpenFn() && !e.defaultPrevented) {
      e.preventDefault();
      e.stopPropagation();
      closeFn();
    }
  };
  document.addEventListener("keydown", onKeyDown, true);
  return () => document.removeEventListener("keydown", onKeyDown, true);
}

// --- Stil Enjeksiyonu (Tema CSS Değişkenleriyle) -----------------------------

function ensureStyles() {
  if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
.mk-wp-backdrop {
  position: fixed;
  inset: 0;
  z-index: 900;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: var(--backdrop, rgba(15, 23, 42, 0.42));
}
.mk-wp-backdrop[hidden] { display: none; }
.mk-wp-dialog {
  width: min(760px, 100%);
  max-height: min(86vh, 780px);
  display: flex;
  flex-direction: column;
  background: var(--paper, #fff);
  color: var(--ink, #18181b);
  border: 1px solid var(--line, #e4e6eb);
  border-radius: 16px;
  box-shadow: var(--shadow-pop, 0 18px 40px rgba(15, 23, 42, 0.16));
  overflow: hidden;
  font-family: var(--font-ui, sans-serif);
}
.mk-wp-dialog--wide { width: min(920px, 100%); }
.mk-wp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-shrink: 0;
  padding: 16px 20px;
  border-bottom: 1px solid var(--line, #e4e6eb);
  background: var(--surface, #f7f8fa);
}
.mk-wp-head-main { min-width: 0; }
.mk-wp-head h2 {
  margin: 0;
  font-family: var(--font-display, serif);
  font-size: 20px;
  font-weight: 620;
  color: var(--ink, #18181b);
}
.mk-wp-sub {
  margin: 3px 0 0;
  font-size: 12.5px;
  color: var(--ink-2, #52525b);
}
.mk-wp-head-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.mk-wp-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 30px;
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--line, #e4e6eb);
  border-radius: 8px;
  background: var(--paper, #fff);
  color: var(--ink-2, #52525b);
  font-size: 15px;
  cursor: pointer;
}
.mk-wp-icon-btn:hover { background: var(--paper-2, #eff1f5); color: var(--ink, #18181b); }
.mk-wp-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--line, #e4e6eb);
  border-radius: 8px;
  background: var(--paper, #fff);
  color: var(--ink, #18181b);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}
.mk-wp-btn:hover:not(:disabled) { background: var(--paper-2, #eff1f5); }
.mk-wp-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.mk-wp-btn--accent {
  background: var(--accent, #4f46e5);
  border-color: var(--accent, #4f46e5);
  color: var(--accent-fg, #fff);
}
.mk-wp-btn--accent:hover:not(:disabled) { filter: brightness(1.06); background: var(--accent, #4f46e5); }
.mk-wp-btn--danger {
  border-color: var(--danger, #dc2626);
  color: var(--danger, #dc2626);
  background: var(--danger-soft, #fef2f2);
}
.mk-wp-btn--danger:hover:not(:disabled) { filter: brightness(0.97); }
.mk-wp-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 16px 20px 20px;
}
@supports not selector(::-webkit-scrollbar) {
  .mk-wp-body,
  .mk-hist-list,
  .mk-diff-box,
  .mk-split-body {
    scrollbar-width: thin;
    scrollbar-color: color-mix(in srgb, var(--ink-3, #8b8d98) 55%, transparent) transparent;
  }
}
.mk-wp-body::-webkit-scrollbar,
.mk-hist-list::-webkit-scrollbar,
.mk-diff-box::-webkit-scrollbar,
.mk-split-body::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}
.mk-wp-body::-webkit-scrollbar-track,
.mk-hist-list::-webkit-scrollbar-track,
.mk-diff-box::-webkit-scrollbar-track,
.mk-split-body::-webkit-scrollbar-track {
  background: transparent;
}
.mk-wp-body::-webkit-scrollbar-thumb,
.mk-hist-list::-webkit-scrollbar-thumb,
.mk-diff-box::-webkit-scrollbar-thumb,
.mk-split-body::-webkit-scrollbar-thumb {
  background: color-mix(in srgb, var(--ink-3, #8b8d98) 45%, transparent);
  border-radius: 999px;
}
.mk-wp-body::-webkit-scrollbar-thumb:hover,
.mk-hist-list::-webkit-scrollbar-thumb:hover,
.mk-diff-box::-webkit-scrollbar-thumb:hover,
.mk-split-body::-webkit-scrollbar-thumb:hover {
  background: color-mix(in srgb, var(--ink-2, #52525b) 65%, transparent);
}
.mk-wp-empty, .mk-wp-loading, .mk-wp-error {
  padding: 28px 16px;
  text-align: center;
  color: var(--ink-2, #52525b);
  font-size: 13.5px;
}
.mk-wp-error { color: var(--danger, #dc2626); }
.mk-wp-mono { font-family: var(--font-mono, monospace); font-size: 12px; }
.mk-wp-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 11.5px;
  background: var(--paper-2, #eff1f5);
  color: var(--ink-2, #52525b);
  white-space: nowrap;
}
.mk-wp-badge--accent {
  background: var(--accent-soft, #eef2ff);
  color: var(--accent, #4f46e5);
}

/* Aktivite KPI & Isı Haritası */
.mk-act-ranges { display: inline-flex; gap: 4px; }
.mk-act-range-btn.is-active {
  background: var(--accent-soft, #eef2ff);
  border-color: var(--accent, #4f46e5);
  color: var(--accent, #4f46e5);
}
.mk-act-kpis {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 16px;
}
.mk-act-kpi {
  padding: 12px 14px;
  border: 1px solid var(--line, #e4e6eb);
  border-radius: 12px;
  background: var(--surface, #f7f8fa);
}
.mk-act-kpi-label { font-size: 11.5px; color: var(--ink-2, #52525b); margin-bottom: 4px; }
.mk-act-kpi-val { font-size: 21px; font-weight: 680; color: var(--ink, #18181b); font-variant-numeric: tabular-nums; }
.mk-hm-wrap {
  padding: 14px;
  border: 1px solid var(--line, #e4e6eb);
  border-radius: 12px;
  background: var(--surface, #f7f8fa);
  overflow-x: auto;
  margin-bottom: 16px;
}
.mk-hm-layout { display: flex; align-items: flex-start; gap: 8px; }
.mk-hm-weekdays {
  display: grid;
  grid-template-rows: repeat(7, 13px);
  gap: 3px;
  font-size: 10px;
  color: var(--ink-3, #8b8d98);
  padding-top: 1px;
  user-select: none;
}
.mk-hm-grid {
  display: grid;
  grid-auto-flow: column;
  grid-template-rows: repeat(7, 13px);
  grid-auto-columns: 13px;
  gap: 3px;
}
.mk-hm-cell {
  width: 13px;
  height: 13px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 3px;
  background: var(--paper-2, #eff1f5);
  cursor: pointer;
}
.mk-hm-cell.is-pad { background: transparent; cursor: default; pointer-events: none; }
.mk-hm-cell[data-score="1"] { background: color-mix(in srgb, var(--accent, #4f46e5) 28%, var(--paper-2, #eff1f5)); }
.mk-hm-cell[data-score="2"] { background: color-mix(in srgb, var(--accent, #4f46e5) 52%, var(--paper-2, #eff1f5)); }
.mk-hm-cell[data-score="3"] { background: color-mix(in srgb, var(--accent, #4f46e5) 76%, var(--paper-2, #eff1f5)); }
.mk-hm-cell[data-score="4"] { background: var(--accent, #4f46e5); }
.mk-hm-cell:focus-visible, .mk-hm-cell:hover { outline: 2px solid var(--ink, #18181b); outline-offset: 1px; }
.mk-hm-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 10px;
  font-size: 12px;
  color: var(--ink-2, #52525b);
  flex-wrap: wrap;
}
.mk-hm-legend { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; color: var(--ink-3, #8b8d98); }
.mk-hm-legend .mk-hm-cell { cursor: default; pointer-events: none; width: 11px; height: 11px; }
.mk-act-section-title { margin: 0 0 8px; font-size: 13px; font-weight: 650; color: var(--ink, #18181b); }
.mk-wp-list { display: flex; flex-direction: column; gap: 8px; }
.mk-wp-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid var(--line, #e4e6eb);
  border-radius: 10px;
  background: var(--surface, #f7f8fa);
}
.mk-wp-row-main { flex: 1; min-width: 0; }
.mk-wp-row-title { font-size: 13.5px; color: var(--ink, #18181b); font-weight: 500; word-break: break-word; }
.mk-wp-row-meta { font-size: 11.5px; color: var(--ink-2, #52525b); margin-top: 2px; word-break: break-word; }

/* Görevler Çekmecesi */
.mk-wp-drawer-backdrop {
  position: fixed;
  inset: 0;
  z-index: 890;
  background: var(--backdrop, rgba(15, 23, 42, 0.35));
  display: flex;
  justify-content: flex-end;
}
.mk-wp-drawer-backdrop[hidden] { display: none; }
.mk-wp-drawer {
  width: min(460px, 100vw);
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--paper, #fff);
  color: var(--ink, #18181b);
  border-left: 1px solid var(--line, #e4e6eb);
  box-shadow: var(--shadow-pop, -8px 0 32px rgba(15, 23, 42, 0.14));
  font-family: var(--font-ui, sans-serif);
}
.mk-todo-controls {
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  gap: 8px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--line, #e4e6eb);
  background: var(--surface, #f7f8fa);
}
.mk-todo-input, .mk-todo-select {
  width: 100%;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--line, #e4e6eb);
  border-radius: 8px;
  background: var(--paper, #fff);
  color: var(--ink, #18181b);
  font-size: 13px;
}
.mk-todo-input:focus, .mk-todo-select:focus { outline: none; border-color: var(--accent, #4f46e5); }
.mk-todo-filter-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.mk-todo-filter-row .mk-todo-select { flex: 1; min-width: 0; }
.mk-todo-check-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  color: var(--ink-2, #52525b);
  white-space: nowrap;
  cursor: pointer;
}
.mk-todo-group {
  border: 1px solid var(--line, #e4e6eb);
  border-radius: 10px;
  background: var(--surface, #f7f8fa);
  overflow: hidden;
  margin-bottom: 10px;
}
.mk-todo-group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--line, #e4e6eb);
  background: var(--paper-2, #eff1f5);
}
.mk-todo-note-btn {
  border: 0;
  background: transparent;
  color: var(--ink, #18181b);
  font-weight: 600;
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
  padding: 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mk-todo-note-btn:hover { color: var(--accent, #4f46e5); text-decoration: underline; }
.mk-todo-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--line, #e4e6eb);
  font-size: 13px;
}
.mk-todo-item:last-child { border-bottom: 0; }
.mk-todo-item input[type="checkbox"] { margin-top: 3px; accent-color: var(--accent, #4f46e5); cursor: pointer; }
.mk-todo-item.is-done .mk-todo-text { text-decoration: line-through; color: var(--ink-3, #8b8d98); }
.mk-todo-text { flex: 1; min-width: 0; line-height: 1.45; word-break: break-word; }

/* Denetçi Sekmeleri */
.mk-audit-tabs {
  display: flex;
  flex-wrap: wrap;
  flex-shrink: 0;
  gap: 2px 6px;
  padding: 8px 20px 0;
  border-bottom: 1px solid var(--line, #e4e6eb);
  background: var(--surface, #f7f8fa);
  overflow: visible;
}
.mk-audit-tab {
  padding: 8px 12px 9px;
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--ink-2, #52525b);
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.3;
  cursor: pointer;
  white-space: nowrap;
}
.mk-audit-tab[aria-selected="true"] {
  color: var(--accent, #4f46e5);
  border-bottom-color: var(--accent, #4f46e5);
}
.mk-audit-thumb {
  width: 44px;
  height: 44px;
  object-fit: cover;
  border-radius: 6px;
  border: 1px solid var(--line, #e4e6eb);
  background: var(--paper-2, #eff1f5);
  flex-shrink: 0;
}
.mk-audit-banner {
  padding: 10px 12px;
  margin-bottom: 12px;
  border-radius: 10px;
  border: 1px solid var(--line, #e4e6eb);
  background: var(--accent-soft, #eef2ff);
  color: var(--ink, #18181b);
  font-size: 12.5px;
}
.mk-dup-group {
  border: 1px solid var(--line, #e4e6eb);
  border-radius: 10px;
  padding: 10px 12px;
  background: var(--surface, #f7f8fa);
  margin-bottom: 10px;
}
.mk-dup-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
  flex-wrap: wrap;
}
.mk-dup-files { display: flex; flex-direction: column; gap: 6px; }
.mk-dup-file { display: flex; align-items: center; gap: 8px; font-size: 12.5px; }

/* Sürüm Geçmişi / Diff */
.mk-hist-grid {
  display: grid;
  grid-template-columns: 260px minmax(0, 1fr);
  gap: 14px;
  min-height: 360px;
}
.mk-hist-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 62vh;
  overflow: auto;
  padding-right: 4px;
}
.mk-hist-item {
  width: 100%;
  text-align: left;
  padding: 10px 11px;
  border: 1px solid var(--line, #e4e6eb);
  border-radius: 10px;
  background: var(--surface, #f7f8fa);
  color: var(--ink, #18181b);
  cursor: pointer;
}
.mk-hist-item:hover { background: var(--paper-2, #eff1f5); }
.mk-hist-item.is-selected {
  border-color: var(--accent, #4f46e5);
  background: var(--accent-soft, #eef2ff);
}
.mk-hist-time { font-size: 12.5px; font-weight: 600; }
.mk-hist-preview {
  margin-top: 3px;
  font-size: 11.5px;
  color: var(--ink-2, #52525b);
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.mk-hist-detail {
  display: flex;
  flex-direction: column;
  min-width: 0;
  border: 1px solid var(--line, #e4e6eb);
  border-radius: 10px;
  overflow: hidden;
  background: var(--paper, #fff);
}
.mk-hist-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-shrink: 0;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--line, #e4e6eb);
  background: var(--surface, #f7f8fa);
  flex-wrap: wrap;
}
.mk-diff-box {
  flex: 1;
  max-height: 54vh;
  overflow: auto;
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  line-height: 1.5;
}
.mk-diff-line {
  display: flex;
  white-space: pre-wrap;
  word-break: break-word;
  padding: 1px 10px;
}
.mk-diff-sign { width: 16px; flex-shrink: 0; user-select: none; color: var(--ink-3, #8b8d98); }
.mk-diff-add { background: var(--tip-soft, rgba(5, 150, 105, 0.14)); color: var(--ink, #18181b); }
.mk-diff-add .mk-diff-sign { color: var(--success, #16a34a); font-weight: 700; }
.mk-diff-del { background: var(--danger-soft, rgba(220, 38, 38, 0.12)); color: var(--ink, #18181b); }
.mk-diff-del .mk-diff-sign { color: var(--danger, #dc2626); font-weight: 700; }
.mk-diff-raw {
  margin: 0;
  padding: 12px;
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--ink, #18181b);
}

/* Split-Pane Referans Okuyucu */
.mk-split-pane {
  display: flex;
  flex-direction: column;
  width: min(48%, 660px);
  min-width: 300px;
  height: 100%;
  background: var(--paper, #fff);
  color: var(--ink, #18181b);
  border-left: 1px solid var(--line, #e4e6eb);
  font-family: var(--font-ui, sans-serif);
}
.mk-split-pane[hidden] { display: none; }
.mk-split-pane--floating {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  z-index: 840;
  width: min(50vw, 660px);
  box-shadow: var(--shadow-pop, -8px 0 32px rgba(15, 23, 42, 0.14));
}
.mk-split-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-shrink: 0;
  gap: 8px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--line, #e4e6eb);
  background: var(--surface, #f7f8fa);
}
.mk-split-title-wrap { min-width: 0; flex: 1; }
.mk-split-title {
  font-family: var(--font-display, serif);
  font-size: 16px;
  font-weight: 620;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.mk-split-path {
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  color: var(--ink-3, #8b8d98);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.mk-split-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 18px 22px 28px;
  font-size: 14.5px;
  line-height: 1.65;
}
.mk-split-body h1, .mk-split-body h2, .mk-split-body h3, .mk-split-body h4 {
  font-family: var(--font-display, serif);
  margin: 1.1em 0 0.45em;
  line-height: 1.3;
}
.mk-split-body p { margin: 0 0 0.75em; }
.mk-split-body blockquote {
  margin: 0.6em 0;
  padding: 4px 12px;
  border-left: 3px solid var(--accent, #4f46e5);
  color: var(--ink-2, #52525b);
  background: var(--surface, #f7f8fa);
}
.mk-split-body pre {
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--surface, #f7f8fa);
  border: 1px solid var(--line, #e4e6eb);
  overflow-x: auto;
  font-family: var(--font-mono, monospace);
  font-size: 12.5px;
}
.mk-split-body code {
  font-family: var(--font-mono, monospace);
  font-size: 0.9em;
  padding: 1px 4px;
  border-radius: 4px;
  background: var(--paper-2, #eff1f5);
}
.mk-split-body pre code { padding: 0; background: transparent; }
.mk-split-wiki {
  border: 0;
  padding: 1px 5px;
  border-radius: 5px;
  background: var(--accent-soft, #eef2ff);
  color: var(--accent, #4f46e5);
  font: inherit;
  cursor: pointer;
}
.mk-split-wiki:hover { text-decoration: underline; }

/* Wiki Hover Popover */
.mk-wiki-popover {
  position: fixed;
  z-index: 980;
  width: min(320px, calc(100vw - 24px));
  padding: 10px 12px;
  border: 1px solid var(--line, #e4e6eb);
  border-radius: 10px;
  background: var(--paper, #fff);
  color: var(--ink, #18181b);
  box-shadow: var(--shadow-pop, 0 12px 28px rgba(15, 23, 42, 0.16));
  pointer-events: none;
  font-family: var(--font-ui, sans-serif);
}
.mk-wiki-popover[hidden] { display: none; }
.mk-wiki-popover-title {
  font-family: var(--font-display, serif);
  font-size: 14px;
  font-weight: 620;
  margin-bottom: 2px;
  color: var(--ink, #18181b);
}
.mk-wiki-popover-path {
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  color: var(--ink-3, #8b8d98);
  margin-bottom: 6px;
  word-break: break-all;
}
.mk-wiki-popover-excerpt {
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--ink-2, #52525b);
  word-break: break-word;
}

@media (max-width: 720px) {
  .mk-act-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .mk-hist-grid { grid-template-columns: 1fr; }
  .mk-split-pane--floating { width: 100vw; }
}
`;
  document.head.appendChild(style);
}

// --- Saf Satır Farkı (Diff) Hesaplayıcı --------------------------------------

/**
 * İki metin arasında basit satır tabanlı diff üretir.
 * @returns {Array<{ type: "equal"|"add"|"del", text: string }>}
 */
export function computeLineDiff(oldText, newText) {
  const a = String(oldText ?? "").replace(/\r\n/g, "\n").split("\n");
  const b = String(newText ?? "").replace(/\r\n/g, "\n").split("\n");

  if (a.length === b.length && a.every((v, i) => v === b[i])) {
    return a.map((text) => ({ type: "equal", text }));
  }

  // Ortak ön ek / son ek kırpması (hem hızlandırır hem büyük dosyalarda LCS yükünü azaltır)
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < a.length - prefix
    && suffix < b.length - prefix
    && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const out = [];
  for (let i = 0; i < prefix; i += 1) out.push({ type: "equal", text: a[i] });

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);

  if (midA.length * midB.length <= DIFF_LCS_CELL_LIMIT) {
    const m = midA.length;
    const n = midB.length;
    const cols = n + 1;
    const dp = new Int32Array((m + 1) * cols);
    for (let i = m - 1; i >= 0; i -= 1) {
      const row = i * cols;
      const nextRow = (i + 1) * cols;
      for (let j = n - 1; j >= 0; j -= 1) {
        if (midA[i] === midB[j]) {
          dp[row + j] = dp[nextRow + j + 1] + 1;
        } else {
          const down = dp[nextRow + j];
          const right = dp[row + j + 1];
          dp[row + j] = down >= right ? down : right;
        }
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        out.push({ type: "equal", text: midA[i] });
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * cols + j] >= dp[i * cols + j + 1]) {
        out.push({ type: "del", text: midA[i] });
        i += 1;
      } else {
        out.push({ type: "add", text: midB[j] });
        j += 1;
      }
    }
    while (i < m) { out.push({ type: "del", text: midA[i] }); i += 1; }
    while (j < n) { out.push({ type: "add", text: midB[j] }); j += 1; }
  } else {
    for (const text of midA) out.push({ type: "del", text });
    for (const text of midB) out.push({ type: "add", text });
  }

  for (let i = a.length - suffix; i < a.length; i += 1) {
    out.push({ type: "equal", text: a[i] });
  }
  return out;
}

// --- 1. Aktivite Isı Haritası Modalı -----------------------------------------

export function createActivityModal({ api, toast } = {}) {
  ensureStyles();

  let currentDays = 90;
  let reqSeq = 0;

  const backdrop = el("div", "mk-wp-backdrop");
  backdrop.hidden = true;
  backdrop.setAttribute("role", "dialog");
  backdrop.setAttribute("aria-modal", "true");
  backdrop.setAttribute("aria-labelledby", "mk-act-title");

  const dialog = el("div", "modal mk-wp-dialog mk-wp-dialog--wide");
  backdrop.appendChild(dialog);

  const head = el("div", "mk-wp-head");
  const headMain = el("div", "mk-wp-head-main");
  const titleEl = el("h2", "", "Yazma Aktivitesi");
  titleEl.id = "mk-act-title";
  const subEl = el("p", "mk-wp-sub", "Son 90 günlük çalışma özeti");
  headMain.appendChild(titleEl);
  headMain.appendChild(subEl);

  const headActions = el("div", "mk-wp-head-actions");
  const rangeWrap = el("div", "mk-act-ranges");
  const rangeBtns = new Map();
  for (const d of [30, 90, 180, 365]) {
    const btn = el("button", "mk-wp-btn mk-act-range-btn", `${d}g`);
    btn.type = "button";
    btn.addEventListener("click", () => {
      currentDays = d;
      void refresh();
    });
    rangeBtns.set(d, btn);
    rangeWrap.appendChild(btn);
  }
  headActions.appendChild(rangeWrap);
  headActions.appendChild(makeIconBtn("↻", "Yenile", () => void refresh()));
  headActions.appendChild(makeIconBtn("×", "Kapat", () => close()));

  head.appendChild(headMain);
  head.appendChild(headActions);
  dialog.appendChild(head);

  const body = el("div", "mk-wp-body");
  dialog.appendChild(body);

  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });

  const focusObs = observeDialogFocus(backdrop);
  const detachEsc = attachEscapeToClose(backdrop, () => !backdrop.hidden, () => close());

  function syncRangeButtons() {
    for (const [d, btn] of rangeBtns.entries()) {
      btn.classList.toggle("is-active", d === currentDays);
    }
  }

  function renderSummary(data) {
    clearEl(body);
    const days = Array.isArray(data?.days) ? data.days : [];
    const totals = data?.totals || {};
    const currentStreak = Number(data?.currentStreak || 0);
    const longestStreak = Number(data?.longestStreak || 0);
    const wordsDelta = Number(totals.wordsDelta || 0);
    const todosChecked = Number(totals.todosChecked || 0);
    const activeDays = Number(totals.activeDays || 0);

    subEl.textContent = `Son ${data?.rangeDays || currentDays} gün · ${activeDays} aktif gün · ${totals.notesEdited || 0} not düzenlendi`;

    const kpis = el("div", "mk-act-kpis");
    const addKpi = (label, value) => {
      const card = el("div", "mk-act-kpi");
      card.appendChild(el("div", "mk-act-kpi-label", label));
      card.appendChild(el("div", "mk-act-kpi-val", value));
      kpis.appendChild(card);
    };
    addKpi("Aktif Seri", `${currentStreak} gün`);
    addKpi("En Uzun Seri", `${longestStreak} gün`);
    addKpi("Toplam Kelime", `${wordsDelta > 0 ? "+" : ""}${wordsDelta.toLocaleString("tr-TR")}`);
    addKpi("Tamamlanan Görev", todosChecked.toLocaleString("tr-TR"));
    body.appendChild(kpis);

    // Isı haritası
    const hmWrap = el("div", "mk-hm-wrap");
    const hmLayout = el("div", "mk-hm-layout");
    const weekdays = el("div", "mk-hm-weekdays");
    ["Pzt", "", "Çar", "", "Cum", "", "Paz"].forEach((lbl) => weekdays.appendChild(el("span", "", lbl)));
    hmLayout.appendChild(weekdays);

    const grid = el("div", "mk-hm-grid");
    grid.setAttribute("role", "grid");
    grid.setAttribute("aria-label", `${data?.rangeDays || currentDays} günlük aktivite ısı haritası`);

    const readout = el("span", "", "Ayrıntı görmek için bir günün üzerine gelin.");
    if (days.length > 0) {
      const padCount = mondayOffset(days[0].date);
      for (let p = 0; p < padCount; p += 1) {
        const pad = el("span", "mk-hm-cell is-pad");
        pad.setAttribute("aria-hidden", "true");
        grid.appendChild(pad);
      }
      for (const day of days) {
        const score = Math.max(0, Math.min(4, Number(day.score || 0)));
        const tip = `${formatDateTr(day.date)}: ${day.wordsDelta > 0 ? "+" : ""}${day.wordsDelta || 0} kelime, ${day.notesEdited || 0} not, ${day.todosChecked || 0} görev tamamlandı${day.inkEdits ? `, ${day.inkEdits} mürekkep` : ""}`;
        const cell = el("button", "mk-hm-cell");
        cell.type = "button";
        cell.dataset.score = String(score);
        cell.title = tip;
        cell.setAttribute("aria-label", tip);
        const showTip = () => { readout.textContent = tip; };
        cell.addEventListener("mouseenter", showTip);
        cell.addEventListener("focus", showTip);
        grid.appendChild(cell);
      }
    }
    hmLayout.appendChild(grid);
    hmWrap.appendChild(hmLayout);

    const footer = el("div", "mk-hm-footer");
    footer.appendChild(readout);
    const legend = el("div", "mk-hm-legend");
    legend.appendChild(el("span", "", "Az"));
    for (let s = 0; s <= 4; s += 1) {
      const sw = el("span", "mk-hm-cell");
      sw.dataset.score = String(s);
      legend.appendChild(sw);
    }
    legend.appendChild(el("span", "", "Çok"));
    footer.appendChild(legend);
    hmWrap.appendChild(footer);
    body.appendChild(hmWrap);

    // Son görevler listesi
    body.appendChild(el("h3", "mk-act-section-title", "Son Görev Hareketleri"));
    const recent = Array.isArray(data?.recentTodos) ? data.recentTodos : [];
    if (!recent.length) {
      body.appendChild(el("div", "mk-wp-empty", "Henüz kaydedilmiş görev hareketi yok."));
      return;
    }
    const list = el("div", "mk-wp-list");
    for (const item of recent) {
      const row = el("div", "mk-wp-row");
      const badge = el("span", item.type === "checked" ? "mk-wp-badge mk-wp-badge--accent" : "mk-wp-badge", item.type === "checked" ? "✓ Tamamlandı" : "+ Eklendi");
      const main = el("div", "mk-wp-row-main");
      main.appendChild(el("div", "mk-wp-row-title", item.text || "(boş görev)"));
      const metaParts = [];
      if (item.note) metaParts.push(item.note);
      if (item.date) metaParts.push(formatShortDateTr(item.date));
      main.appendChild(el("div", "mk-wp-row-meta", metaParts.join(" · ")));
      row.appendChild(main);
      row.appendChild(badge);
      list.appendChild(row);
    }
    body.appendChild(list);
  }

  async function refresh() {
    syncRangeButtons();
    const seq = ++reqSeq;
    clearEl(body);
    body.appendChild(el("div", "mk-wp-loading", "Aktivite verileri yükleniyor…"));
    try {
      const data = await api.activity(currentDays);
      if (seq !== reqSeq) return null;
      renderSummary(data);
      return data;
    } catch (err) {
      if (seq !== reqSeq) return null;
      clearEl(body);
      const msg = err?.message || "Aktivite verisi alınamadı.";
      body.appendChild(el("div", "mk-wp-error", msg));
      toast?.(msg, "error");
      return null;
    }
  }

  function open({ days = 90 } = {}) {
    currentDays = [30, 90, 180, 365].includes(Number(days)) ? Number(days) : 90;
    mountIfDisconnected(backdrop);
    backdrop.hidden = false;
    return refresh();
  }

  function close() {
    backdrop.hidden = true;
  }

  function destroy() {
    detachEsc();
    focusObs.disconnect();
    backdrop.remove();
  }

  return {
    el: backdrop,
    open,
    close,
    refresh,
    isOpen: () => !backdrop.hidden,
    destroy,
  };
}

// --- 2. Kasa Geneli Açık Görevler Çekmecesi ---------------------------------

export function createTodosDrawer({ api, toast, onOpenNote } = {}) {
  ensureStyles();

  let allTodos = [];
  let includeDone = false;
  let searchQuery = "";
  let filterKey = ""; // "" | "folder:..." | "note:..."
  let reqSeq = 0;

  const backdrop = el("div", "mk-wp-drawer-backdrop");
  backdrop.hidden = true;
  backdrop.setAttribute("role", "dialog");
  backdrop.setAttribute("aria-modal", "true");
  backdrop.setAttribute("aria-label", "Kasa geneli görevler");

  const drawer = el("div", "mk-wp-drawer");
  backdrop.appendChild(drawer);

  const head = el("div", "mk-wp-head");
  const headMain = el("div", "mk-wp-head-main");
  headMain.appendChild(el("h2", "", "Görevler"));
  const subEl = el("p", "mk-wp-sub", "Tüm notlardaki açık görevler");
  headMain.appendChild(subEl);
  const headActions = el("div", "mk-wp-head-actions");
  headActions.appendChild(makeIconBtn("↻", "Görevleri yenile", () => void refresh()));
  headActions.appendChild(makeIconBtn("×", "Kapat", () => close()));
  head.appendChild(headMain);
  head.appendChild(headActions);
  drawer.appendChild(head);

  const controls = el("div", "mk-todo-controls");
  const searchInput = el("input", "mk-todo-input");
  searchInput.type = "search";
  searchInput.placeholder = "Görev, not veya etiket ara…";
  searchInput.setAttribute("aria-label", "Görev ara");
  controls.appendChild(searchInput);

  const filterRow = el("div", "mk-todo-filter-row");
  const filterSelect = el("select", "mk-todo-select");
  filterSelect.setAttribute("aria-label", "Klasör veya not filtresi");
  filterRow.appendChild(filterSelect);

  const doneLabel = el("label", "mk-todo-check-label");
  const doneToggle = el("input");
  doneToggle.type = "checkbox";
  doneLabel.appendChild(doneToggle);
  doneLabel.appendChild(el("span", "", "Tamamlananları göster"));
  filterRow.appendChild(doneLabel);
  controls.appendChild(filterRow);
  drawer.appendChild(controls);

  const body = el("div", "mk-wp-body");
  drawer.appendChild(body);

  searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value;
    renderList();
  });
  filterSelect.addEventListener("change", () => {
    filterKey = filterSelect.value;
    renderList();
  });
  doneToggle.addEventListener("change", () => {
    includeDone = doneToggle.checked;
    void refresh();
  });
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });

  const focusObs = observeDialogFocus(backdrop, { initialFocus: searchInput });
  const detachEsc = attachEscapeToClose(backdrop, () => !backdrop.hidden, () => close());

  function populateFilterOptions() {
    const folders = new Set();
    const notes = new Map();
    for (const t of allTodos) {
      folders.add(t.folder || "");
      if (!notes.has(t.path)) notes.set(t.path, t.title || noteBasename(t.path));
    }
    const prev = filterKey;
    clearEl(filterSelect);
    const allOpt = el("option", "", "Tüm klasörler ve notlar");
    allOpt.value = "";
    filterSelect.appendChild(allOpt);

    if (folders.size > 0) {
      const fGroup = document.createElement("optgroup");
      fGroup.label = "Klasörler";
      for (const f of [...folders].sort((a, b) => a.localeCompare(b, "tr"))) {
        const opt = el("option", "", f || "(Kök klasör)");
        opt.value = `folder:${f}`;
        fGroup.appendChild(opt);
      }
      filterSelect.appendChild(fGroup);
    }
    if (notes.size > 0) {
      const nGroup = document.createElement("optgroup");
      nGroup.label = "Notlar";
      for (const [p, title] of [...notes.entries()].sort((a, b) => a[1].localeCompare(b[1], "tr"))) {
        const opt = el("option", "", title);
        opt.value = `note:${p}`;
        nGroup.appendChild(opt);
      }
      filterSelect.appendChild(nGroup);
    }
    const stillValid = [...filterSelect.options].some((o) => o.value === prev);
    filterKey = stillValid ? prev : "";
    filterSelect.value = filterKey;
  }

  function filteredTodos() {
    const q = foldTr(searchQuery);
    return allTodos.filter((t) => {
      if (filterKey.startsWith("folder:")) {
        if ((t.folder || "") !== filterKey.slice("folder:".length)) return false;
      } else if (filterKey.startsWith("note:")) {
        if (t.path !== filterKey.slice("note:".length)) return false;
      }
      if (!q) return true;
      const hay = foldTr(`${t.text} ${t.title} ${t.path} ${(t.tags || []).join(" ")}`);
      return hay.includes(q);
    });
  }

  function renderList() {
    clearEl(body);
    const list = filteredTodos();
    const openCount = list.filter((t) => !t.checked).length;
    subEl.textContent = includeDone
      ? `${list.length} görev (${openCount} açık)`
      : `${openCount} açık görev`;

    if (!list.length) {
      body.appendChild(el("div", "mk-wp-empty", searchQuery || filterKey ? "Filtreye uyan görev bulunamadı." : "Kasadaki tüm görevler tamamlandı."));
      return;
    }

    const groups = new Map();
    for (const todo of list) {
      let g = groups.get(todo.path);
      if (!g) {
        g = { path: todo.path, title: todo.title || noteBasename(todo.path), folder: todo.folder || "", items: [] };
        groups.set(todo.path, g);
      }
      g.items.push(todo);
    }

    for (const group of groups.values()) {
      const card = el("div", "mk-todo-group");
      const gHead = el("div", "mk-todo-group-head");
      const noteBtn = el("button", "mk-todo-note-btn", group.title);
      noteBtn.type = "button";
      noteBtn.title = group.path;
      noteBtn.addEventListener("click", () => onOpenNote?.(group.path, { path: group.path }));
      gHead.appendChild(noteBtn);
      if (group.folder) gHead.appendChild(el("span", "mk-wp-badge", group.folder));
      card.appendChild(gHead);

      for (const todo of group.items) {
        const row = el("label", `mk-todo-item${todo.checked ? " is-done" : ""}`);
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = Boolean(todo.checked);
        cb.setAttribute("aria-label", `${todo.text} görevini ${todo.checked ? "açık yap" : "tamamla"}`);
        cb.addEventListener("change", async () => {
          const nextChecked = cb.checked;
          cb.disabled = true;
          try {
            const res = await api.toggleTodo({
              path: todo.path,
              lineIndex: todo.lineIndex,
              text: todo.text,
              checked: nextChecked,
            });
            todo.checked = Boolean(res?.todo?.checked ?? nextChecked);
            if (!includeDone && todo.checked) {
              allTodos = allTodos.filter((item) => item !== todo);
            }
            populateFilterOptions();
            renderList();
            toast?.(todo.checked ? "Görev tamamlandı." : "Görev yeniden açıldı.", "action");
          } catch (err) {
            cb.checked = !nextChecked;
            toast?.(err?.message || "Görev güncellenemedi.", "error");
          } finally {
            cb.disabled = false;
          }
        });
        row.appendChild(cb);
        row.appendChild(el("span", "mk-todo-text", todo.text));
        card.appendChild(row);
      }
      body.appendChild(card);
    }
  }

  async function refresh() {
    const seq = ++reqSeq;
    clearEl(body);
    body.appendChild(el("div", "mk-wp-loading", "Görevler taranıyor…"));
    try {
      const data = await api.todos({ includeDone });
      if (seq !== reqSeq) return null;
      allTodos = Array.isArray(data?.todos) ? data.todos : [];
      populateFilterOptions();
      renderList();
      return data;
    } catch (err) {
      if (seq !== reqSeq) return null;
      clearEl(body);
      const msg = err?.message || "Görevler yüklenemedi.";
      body.appendChild(el("div", "mk-wp-error", msg));
      toast?.(msg, "error");
      return null;
    }
  }

  function open() {
    mountIfDisconnected(backdrop);
    backdrop.hidden = false;
    return refresh();
  }

  function close() {
    backdrop.hidden = true;
  }

  function destroy() {
    detachEsc();
    focusObs.disconnect();
    backdrop.remove();
  }

  return {
    el: backdrop,
    open,
    close,
    refresh,
    isOpen: () => !backdrop.hidden,
    destroy,
  };
}

// --- 3. Kasa Denetçisi Modalı ------------------------------------------------

export function createAuditModal({ api, toast, onOpenNote } = {}) {
  ensureStyles();

  let report = null;
  let activeTab = "orphanAssets";
  let reqSeq = 0;

  const backdrop = el("div", "mk-wp-backdrop");
  backdrop.hidden = true;
  backdrop.setAttribute("role", "dialog");
  backdrop.setAttribute("aria-modal", "true");
  backdrop.setAttribute("aria-labelledby", "mk-audit-title");

  const dialog = el("div", "modal mk-wp-dialog mk-wp-dialog--wide");
  backdrop.appendChild(dialog);

  const head = el("div", "mk-wp-head");
  const headMain = el("div", "mk-wp-head-main");
  const titleEl = el("h2", "", "Kasa Denetçisi");
  titleEl.id = "mk-audit-title";
  const subEl = el("p", "mk-wp-sub", "Yetim dosyalar, kırık wikilinkler ve mükerrer ekler");
  headMain.appendChild(titleEl);
  headMain.appendChild(subEl);
  const headActions = el("div", "mk-wp-head-actions");
  headActions.appendChild(makeIconBtn("↻", "Denetimi yenile", () => void refresh()));
  headActions.appendChild(makeIconBtn("×", "Kapat", () => close()));
  head.appendChild(headMain);
  head.appendChild(headActions);
  dialog.appendChild(head);

  const tablist = el("div", "mk-audit-tabs");
  tablist.setAttribute("role", "tablist");
  tablist.setAttribute("aria-label", "Denetim bölümleri");

  const tabDefs = [
    { id: "orphanAssets", label: "Yetim Ekler" },
    { id: "orphanAudio", label: "Yetim Sesler" },
    { id: "brokenWikilinks", label: "Kırık Bağlantılar" },
    { id: "duplicates", label: "Mükerrer Dosyalar" },
  ];
  const tabButtons = new Map();
  for (const def of tabDefs) {
    const btn = el("button", "mk-audit-tab", def.label);
    btn.type = "button";
    btn.id = `mk-audit-tab-${def.id}`;
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", def.id === activeTab ? "true" : "false");
    btn.addEventListener("click", () => {
      activeTab = def.id;
      syncTabs();
      renderPanel();
    });
    tabButtons.set(def.id, btn);
    tablist.appendChild(btn);
  }
  dialog.appendChild(tablist);

  const tabArrows = wireTablistArrows(tablist);
  const body = el("div", "mk-wp-body");
  body.setAttribute("role", "tabpanel");
  dialog.appendChild(body);

  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });

  const focusObs = observeDialogFocus(backdrop);
  const detachEsc = attachEscapeToClose(backdrop, () => !backdrop.hidden, () => close());

  function syncTabs() {
    const assets = report?.orphanAssets || [];
    const audio = report?.orphanAudio || [];
    const broken = report?.brokenWikilinks || [];
    const dups = report?.duplicateAssetGroups || [];
    const counts = {
      orphanAssets: assets.length,
      orphanAudio: audio.length,
      brokenWikilinks: broken.length,
      duplicates: dups.length,
    };
    for (const def of tabDefs) {
      const btn = tabButtons.get(def.id);
      btn.setAttribute("aria-selected", def.id === activeTab ? "true" : "false");
      btn.textContent = report ? `${def.label} (${counts[def.id]})` : def.label;
    }
    body.setAttribute("aria-labelledby", `mk-audit-tab-${activeTab}`);
  }

  function renderPanel() {
    clearEl(body);
    if (!report) {
      body.appendChild(el("div", "mk-wp-empty", "Denetim verisi henüz yüklenmedi."));
      return;
    }
    const stats = report.stats || {};
    subEl.textContent = `${stats.notes || 0} not · ${stats.canvases || 0} tuval · ${stats.assets || 0} ek · ${stats.audio || 0} ses`;

    if (activeTab === "orphanAssets") {
      const items = report.orphanAssets || [];
      if (!items.length) {
        body.appendChild(el("div", "mk-wp-empty", "Yetim görsel veya ek bulunamadı. Kasanız tertemiz!"));
        return;
      }
      const bytes = items.reduce((s, a) => s + (a.size || 0), 0);
      body.appendChild(el("div", "mk-audit-banner", `${items.length} yetim ek · toplam ${formatBytes(bytes)} alan`));
      const list = el("div", "mk-wp-list");
      for (const asset of items) {
        const row = el("div", "mk-wp-row");
        if (asset.isImage && isSafeAssetUrl(asset.url)) {
          const img = document.createElement("img");
          img.className = "mk-audit-thumb";
          img.src = asset.url;
          img.alt = asset.name;
          img.loading = "lazy";
          row.appendChild(img);
        }
        const main = el("div", "mk-wp-row-main");
        main.appendChild(el("div", "mk-wp-row-title mk-wp-mono", asset.name));
        main.appendChild(el("div", "mk-wp-row-meta", `${formatBytes(asset.size)}${asset.mtime ? ` · ${formatDateTr(asset.mtime)}` : ""}`));
        row.appendChild(main);
        const delBtn = el("button", "mk-wp-btn mk-wp-btn--danger", "Çöpe Taşı");
        delBtn.type = "button";
        delBtn.addEventListener("click", async () => {
          delBtn.disabled = true;
          try {
            await deleteAssetRequest(api, asset.name);
            report.orphanAssets = report.orphanAssets.filter((a) => a.name !== asset.name);
            syncTabs();
            renderPanel();
            toast?.(`“${asset.name}” çöp kutusuna taşındı.`, "action");
          } catch (err) {
            delBtn.disabled = false;
            toast?.(err?.message || "Ek çöpe taşınamadı.", "error");
          }
        });
        row.appendChild(delBtn);
        list.appendChild(row);
      }
      body.appendChild(list);
      return;
    }

    if (activeTab === "orphanAudio") {
      const items = report.orphanAudio || [];
      if (!items.length) {
        body.appendChild(el("div", "mk-wp-empty", "Yetim ses kaydı bulunamadı."));
        return;
      }
      const bytes = items.reduce((s, a) => s + (a.size || 0), 0);
      body.appendChild(el("div", "mk-audit-banner", `${items.length} yetim ses dosyası · toplam ${formatBytes(bytes)} alan`));
      const list = el("div", "mk-wp-list");
      for (const audio of items) {
        const row = el("div", "mk-wp-row");
        const main = el("div", "mk-wp-row-main");
        main.appendChild(el("div", "mk-wp-row-title mk-wp-mono", audio.path || audio.name));
        main.appendChild(el("div", "mk-wp-row-meta", `${formatBytes(audio.size)}${audio.mtime ? ` · ${formatDateTr(audio.mtime)}` : ""}`));
        row.appendChild(main);
        const delBtn = el("button", "mk-wp-btn mk-wp-btn--danger", "Çöpe Taşı");
        delBtn.type = "button";
        delBtn.addEventListener("click", async () => {
          delBtn.disabled = true;
          try {
            await api.deleteAudio(audio.path);
            report.orphanAudio = report.orphanAudio.filter((a) => a.path !== audio.path);
            syncTabs();
            renderPanel();
            toast?.(`“${audio.name}” çöp kutusuna taşındı.`, "action");
          } catch (err) {
            delBtn.disabled = false;
            toast?.(err?.message || "Ses dosyası çöpe taşınamadı.", "error");
          }
        });
        row.appendChild(delBtn);
        list.appendChild(row);
      }
      body.appendChild(list);
      return;
    }

    if (activeTab === "brokenWikilinks") {
      const items = report.brokenWikilinks || [];
      if (!items.length) {
        body.appendChild(el("div", "mk-wp-empty", "Kırık wikilink bulunamadı."));
        return;
      }
      const list = el("div", "mk-wp-list");
      for (const link of items) {
        const row = el("div", "mk-wp-row");
        const main = el("div", "mk-wp-row-main");
        const titleRow = el("div", "mk-wp-row-title");
        titleRow.appendChild(el("span", "mk-wp-badge mk-wp-badge--accent mk-wp-mono", `[[${link.target}]]`));
        titleRow.appendChild(document.createTextNode(" ← "));
        titleRow.appendChild(el("span", "", link.sourceTitle || link.source));
        main.appendChild(titleRow);
        main.appendChild(el("div", "mk-wp-row-meta", link.excerpt ? `${link.source} · “${link.excerpt}”` : link.source));
        row.appendChild(main);
        const goBtn = el("button", "mk-wp-btn", "Nota Git");
        goBtn.type = "button";
        goBtn.addEventListener("click", () => {
          onOpenNote?.(link.source, { target: link.target });
          close();
        });
        row.appendChild(goBtn);
        list.appendChild(row);
      }
      body.appendChild(list);
      return;
    }

    // Mükerrer Dosya Grupları
    const groups = report.duplicateAssetGroups || [];
    if (!groups.length) {
      body.appendChild(el("div", "mk-wp-empty", "Mükerrer (SHA-256 eşleşen) dosya grubu bulunamadı."));
      return;
    }
    const wastedTotal = groups.reduce((s, g) => s + (g.wastedBytes || 0), 0);
    const dupFilesTotal = groups.reduce((s, g) => s + Math.max(0, (g.count || g.files?.length || 0) - 1), 0);
    body.appendChild(el(
      "div",
      "mk-audit-banner",
      `${groups.length} mükerrer grup · ${dupFilesTotal} fazla kopya · Toplam kazanılabilir alan: ${formatBytes(wastedTotal)}`,
    ));
    for (const grp of groups) {
      const card = el("div", "mk-dup-group");
      const gHead = el("div", "mk-dup-head");
      gHead.appendChild(el("span", "mk-wp-badge mk-wp-mono", `SHA-256: ${String(grp.hash || "").slice(0, 12)}…`));
      gHead.appendChild(el("span", "mk-wp-row-meta", `${grp.count} kopya · dosya başı ${formatBytes(grp.size)} · kazanılabilir ${formatBytes(grp.wastedBytes)}`));
      card.appendChild(gHead);
      const filesWrap = el("div", "mk-dup-files");
      for (const f of grp.files || []) {
        const fRow = el("div", "mk-dup-file");
        if (f.isImage && isSafeAssetUrl(f.url)) {
          const img = document.createElement("img");
          img.className = "mk-audit-thumb";
          img.src = f.url;
          img.alt = f.name;
          img.loading = "lazy";
          fRow.appendChild(img);
        }
        fRow.appendChild(el("span", "mk-wp-mono", f.name));
        filesWrap.appendChild(fRow);
      }
      card.appendChild(filesWrap);
      body.appendChild(card);
    }
  }

  async function refresh() {
    const seq = ++reqSeq;
    clearEl(body);
    body.appendChild(el("div", "mk-wp-loading", "Kasa taranıyor…"));
    try {
      const data = await api.audit();
      if (seq !== reqSeq) return null;
      report = data;
      syncTabs();
      renderPanel();
      return data;
    } catch (err) {
      if (seq !== reqSeq) return null;
      clearEl(body);
      const msg = err?.message || "Kasa denetimi başarısız oldu.";
      body.appendChild(el("div", "mk-wp-error", msg));
      toast?.(msg, "error");
      return null;
    }
  }

  function open(tab) {
    if (tab && tabButtons.has(tab)) activeTab = tab;
    mountIfDisconnected(backdrop);
    backdrop.hidden = false;
    syncTabs();
    return refresh();
  }

  function close() {
    backdrop.hidden = true;
  }

  function destroy() {
    detachEsc();
    tabArrows.destroy();
    focusObs.disconnect();
    backdrop.remove();
  }

  return {
    el: backdrop,
    open,
    close,
    refresh,
    isOpen: () => !backdrop.hidden,
    destroy,
  };
}

// --- 4. Sürüm Geçmişi / Diff Modalı ------------------------------------------

export function createHistoryModal({ api, toast, onRestored } = {}) {
  ensureStyles();

  let activePath = "";
  let currentContent = "";
  let snapshots = [];
  let selectedId = "";
  let selectedSnapshot = null;
  let viewMode = "diff"; // "diff" | "raw"
  let reqSeq = 0;

  const backdrop = el("div", "mk-wp-backdrop");
  backdrop.hidden = true;
  backdrop.setAttribute("role", "dialog");
  backdrop.setAttribute("aria-modal", "true");
  backdrop.setAttribute("aria-labelledby", "mk-hist-title");

  const dialog = el("div", "modal mk-wp-dialog mk-wp-dialog--wide");
  backdrop.appendChild(dialog);

  const head = el("div", "mk-wp-head");
  const headMain = el("div", "mk-wp-head-main");
  const titleEl = el("h2", "", "Sürüm Geçmişi");
  titleEl.id = "mk-hist-title";
  const subEl = el("p", "mk-wp-sub", "");
  headMain.appendChild(titleEl);
  headMain.appendChild(subEl);
  const headActions = el("div", "mk-wp-head-actions");
  headActions.appendChild(makeIconBtn("↻", "Yenile", () => void refresh()));
  headActions.appendChild(makeIconBtn("×", "Kapat", () => close()));
  head.appendChild(headMain);
  head.appendChild(headActions);
  dialog.appendChild(head);

  const body = el("div", "mk-wp-body");
  dialog.appendChild(body);

  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });

  const focusObs = observeDialogFocus(backdrop);
  const detachEsc = attachEscapeToClose(backdrop, () => !backdrop.hidden, () => close());

  function renderDetail(detailEl) {
    clearEl(detailEl);
    if (!selectedSnapshot) {
      detailEl.appendChild(el("div", "mk-wp-empty", "Karşılaştırmak için soldan bir sürüm seçin."));
      return;
    }

    const toolbar = el("div", "mk-hist-toolbar");
    const info = el("div", "mk-wp-row-meta");
    const diff = computeLineDiff(selectedSnapshot.content, currentContent);
    const added = diff.filter((d) => d.type === "add").length;
    const removed = diff.filter((d) => d.type === "del").length;
    info.textContent = `${formatDateTr(selectedSnapshot.time)} · +${added} / -${removed} satır (güncel nota göre)`;
    toolbar.appendChild(info);

    const actions = el("div", "mk-wp-head-actions");
    const modeBtn = el("button", "mk-wp-btn", viewMode === "diff" ? "Sürüm İçeriği" : "Fark (Diff)");
    modeBtn.type = "button";
    modeBtn.addEventListener("click", () => {
      viewMode = viewMode === "diff" ? "raw" : "diff";
      renderDetail(detailEl);
    });
    actions.appendChild(modeBtn);

    const restoreBtn = el("button", "mk-wp-btn mk-wp-btn--accent", "Bu Sürümü Geri Yükle");
    restoreBtn.type = "button";
    restoreBtn.addEventListener("click", async () => {
      if (!activePath || !selectedId) return;
      restoreBtn.disabled = true;
      try {
        const res = await api.historyRestore(activePath, selectedId);
        if (res?.note?.content !== undefined) currentContent = res.note.content;
        toast?.("Sürüm geri yüklendi.", "action");
        onRestored?.(res?.note || null, res);
        close();
      } catch (err) {
        restoreBtn.disabled = false;
        toast?.(err?.message || "Sürüm geri yüklenemedi.", "error");
      }
    });
    actions.appendChild(restoreBtn);
    toolbar.appendChild(actions);
    detailEl.appendChild(toolbar);

    const box = el("div", "mk-diff-box");
    if (viewMode === "raw") {
      box.appendChild(el("pre", "mk-diff-raw", selectedSnapshot.content || ""));
    } else {
      for (const line of diff) {
        const row = el(
          "div",
          `mk-diff-line${line.type === "add" ? " mk-diff-add" : line.type === "del" ? " mk-diff-del" : ""}`,
        );
        row.appendChild(el("span", "mk-diff-sign", line.type === "add" ? "+" : line.type === "del" ? "−" : " "));
        row.appendChild(el("span", "", line.text || " "));
        box.appendChild(row);
      }
    }
    detailEl.appendChild(box);
  }

  function renderAll(listEl, detailEl) {
    clearEl(listEl);
    if (!snapshots.length) {
      clearEl(body);
      body.appendChild(el("div", "mk-wp-empty", "Bu not için henüz kayıtlı sürüm geçmişi yok."));
      return;
    }
    for (const snap of snapshots) {
      const btn = el("button", `mk-hist-item${snap.id === selectedId ? " is-selected" : ""}`);
      btn.type = "button";
      btn.appendChild(el("div", "mk-hist-time", formatDateTr(snap.time)));
      btn.appendChild(el("div", "mk-wp-row-meta", formatBytes(snap.size)));
      if (snap.preview) btn.appendChild(el("div", "mk-hist-preview", snap.preview));
      btn.addEventListener("click", () => void selectSnapshot(snap.id, listEl, detailEl));
      listEl.appendChild(btn);
    }
    renderDetail(detailEl);
  }

  async function selectSnapshot(id, listEl, detailEl) {
    selectedId = id;
    selectedSnapshot = null;
    const seq = ++reqSeq;
    for (const btn of listEl.querySelectorAll(".mk-hist-item")) {
      btn.classList.remove("is-selected");
    }
    const idx = snapshots.findIndex((s) => s.id === id);
    if (idx !== -1 && listEl.children[idx]) listEl.children[idx].classList.add("is-selected");
    clearEl(detailEl);
    detailEl.appendChild(el("div", "mk-wp-loading", "Sürüm yükleniyor…"));
    try {
      const res = await api.historyRead(activePath, id);
      if (seq !== reqSeq) return;
      selectedSnapshot = res?.snapshot || null;
      renderDetail(detailEl);
    } catch (err) {
      if (seq !== reqSeq) return;
      clearEl(detailEl);
      detailEl.appendChild(el("div", "mk-wp-error", err?.message || "Sürüm okunamadı."));
      toast?.(err?.message || "Sürüm okunamadı.", "error");
    }
  }

  async function refresh({ noteContent = null } = {}) {
    if (!activePath) return null;
    const seq = ++reqSeq;
    clearEl(body);
    body.appendChild(el("div", "mk-wp-loading", "Sürüm geçmişi yükleniyor…"));
    try {
      const [histRes, noteRes] = await Promise.all([
        api.historyList(activePath),
        noteContent !== null ? Promise.resolve(null) : api.note(activePath).catch(() => null),
      ]);
      if (seq !== reqSeq) return null;
      snapshots = Array.isArray(histRes?.snapshots) ? histRes.snapshots : [];
      if (noteContent !== null) currentContent = String(noteContent);
      else if (noteRes?.note?.content !== undefined) currentContent = String(noteRes.note.content);

      if (!snapshots.length) {
        clearEl(body);
        body.appendChild(el("div", "mk-wp-empty", "Bu not için henüz kayıtlı sürüm geçmişi yok."));
        return histRes;
      }

      clearEl(body);
      const grid = el("div", "mk-hist-grid");
      const listEl = el("div", "mk-hist-list");
      const detailEl = el("div", "mk-hist-detail");
      grid.appendChild(listEl);
      grid.appendChild(detailEl);
      body.appendChild(grid);

      selectedId = snapshots[0].id;
      renderAll(listEl, detailEl);
      await selectSnapshot(selectedId, listEl, detailEl);
      return histRes;
    } catch (err) {
      if (seq !== reqSeq) return null;
      clearEl(body);
      const msg = err?.message || "Sürüm geçmişi alınamadı.";
      body.appendChild(el("div", "mk-wp-error", msg));
      toast?.(msg, "error");
      return null;
    }
  }

  function open(notePath, { currentContent: passedContent = null, title = "" } = {}) {
    if (!notePath) {
      toast?.("Sürüm geçmişi için açık bir not gerekli.", "warn");
      return Promise.resolve(null);
    }
    activePath = notePath;
    currentContent = passedContent !== null ? String(passedContent) : "";
    viewMode = "diff";
    titleEl.textContent = title ? `Sürüm Geçmişi — ${title}` : "Sürüm Geçmişi";
    subEl.textContent = notePath;
    mountIfDisconnected(backdrop);
    backdrop.hidden = false;
    return refresh({ noteContent: passedContent });
  }

  function close() {
    backdrop.hidden = true;
  }

  function destroy() {
    detachEsc();
    focusObs.disconnect();
    backdrop.remove();
  }

  return {
    el: backdrop,
    open,
    close,
    refresh,
    isOpen: () => !backdrop.hidden,
    destroy,
  };
}

// --- 5. Yan Yana Referans Okuyucu (Split-Pane) -------------------------------

function appendSafeInlineMarkdown(target, text, onWikiClick) {
  const src = String(text ?? "");
  const tokenRe = /(\[\[([^\]\n]+)\]\]|\[([^\]]+)\]\(([^)\s]+)\)|`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*)/g;
  let last = 0;
  let m;
  // eslint-disable-next-line no-cond-assign
  while ((m = tokenRe.exec(src)) !== null) {
    if (m.index > last) target.appendChild(document.createTextNode(src.slice(last, m.index)));
    if (m[2] !== undefined) {
      const raw = m[2];
      const pipe = raw.indexOf("|");
      const targetPart = (pipe === -1 ? raw : raw.slice(0, pipe)).trim();
      const label = (pipe === -1 ? raw : raw.slice(pipe + 1)).trim();
      const hash = targetPart.indexOf("#");
      const wikiTitle = (hash === -1 ? targetPart : targetPart.slice(0, hash)).trim();
      const btn = el("button", "mk-split-wiki", label || wikiTitle);
      btn.type = "button";
      btn.dataset.wiki = "1";
      btn.dataset.title = wikiTitle;
      if (onWikiClick) btn.addEventListener("click", () => onWikiClick(wikiTitle));
      target.appendChild(btn);
    } else if (m[3] !== undefined && m[4] !== undefined) {
      const href = m[4].trim();
      if (isSafeExternalUrl(href)) {
        const a = el("a", "", m[3]);
        a.href = href;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        target.appendChild(a);
      } else {
        target.appendChild(document.createTextNode(m[3]));
      }
    } else if (m[5] !== undefined) {
      target.appendChild(el("code", "", m[5]));
    } else if (m[6] !== undefined) {
      target.appendChild(el("strong", "", m[6]));
    } else if (m[7] !== undefined) {
      target.appendChild(el("em", "", m[7]));
    }
    last = m.index + m[0].length;
  }
  if (last < src.length) target.appendChild(document.createTextNode(src.slice(last)));
}

function defaultRenderMarkdownPreview(content, { onWikiClick } = {}) {
  const frag = document.createDocumentFragment();
  const body = stripFrontmatter(content);
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const fence = isFenceLine(line);
    if (fence) {
      const lang = line.trim().slice(fence.length).trim();
      const codeLines = [];
      i += 1;
      while (i < lines.length && !isFenceClosingLine(lines[i], fence)) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      const pre = document.createElement("pre");
      const code = document.createElement("code");
      code.appendChild(renderHighlightedCode(codeLines.join("\n"), lang));
      pre.appendChild(code);
      frag.appendChild(pre);
      continue;
    }

    if (!line.trim()) {
      i += 1;
      continue;
    }

    const hMatch = line.match(/^\s{0,3}(#{1,6})\s+(.*)$/);
    if (hMatch) {
      const level = Math.min(6, Math.max(1, hMatch[1].length));
      const h = document.createElement(`h${level}`);
      appendSafeInlineMarkdown(h, hMatch[2], onWikiClick);
      frag.appendChild(h);
      i += 1;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const bq = document.createElement("blockquote");
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        const p = document.createElement("p");
        appendSafeInlineMarkdown(p, lines[i].replace(/^\s*>\s?/, ""), onWikiClick);
        bq.appendChild(p);
        i += 1;
      }
      frag.appendChild(bq);
      continue;
    }

    if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(line)) {
      const isOl = /^\s*\d+[.)]\s+/.test(line);
      const list = document.createElement(isOl ? "ol" : "ul");
      while (i < lines.length && /^\s*(?:[-*+]|\d+[.)])\s+/.test(lines[i])) {
        const raw = lines[i].replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "");
        const li = document.createElement("li");
        const taskMatch = raw.match(/^\[([ xX])\]\s+(.*)$/);
        if (taskMatch) {
          const cb = document.createElement("input");
          cb.type = "checkbox";
          cb.disabled = true;
          cb.checked = taskMatch[1] !== " ";
          li.appendChild(cb);
          li.appendChild(document.createTextNode(" "));
          appendSafeInlineMarkdown(li, taskMatch[2], onWikiClick);
        } else {
          appendSafeInlineMarkdown(li, raw, onWikiClick);
        }
        list.appendChild(li);
        i += 1;
      }
      frag.appendChild(list);
      continue;
    }

    const pLines = [];
    while (i < lines.length && lines[i].trim() && !isFenceLine(lines[i]) && !/^\s{0,3}#{1,6}\s+/.test(lines[i]) && !/^\s*>\s?/.test(lines[i])) {
      pLines.push(lines[i]);
      i += 1;
    }
    const p = document.createElement("p");
    appendSafeInlineMarkdown(p, pLines.join(" "), onWikiClick);
    frag.appendChild(p);
  }
  return frag;
}

export function createSplitPane({ api, renderMarkdownPreview, onOpenPrimary } = {}) {
  ensureStyles();

  let activePath = "";
  let reqSeq = 0;

  const pane = el("aside", "mk-split-pane");
  pane.hidden = true;
  pane.setAttribute("aria-label", "Referans okuyucu");

  const head = el("div", "mk-split-head");
  const titleWrap = el("div", "mk-split-title-wrap");
  const titleEl = el("div", "mk-split-title", "Referans Not");
  const pathEl = el("div", "mk-split-path", "");
  titleWrap.appendChild(titleEl);
  titleWrap.appendChild(pathEl);

  const actions = el("div", "mk-wp-head-actions");
  const openPrimaryBtn = el("button", "mk-wp-btn", "Ana Editörde Aç");
  openPrimaryBtn.type = "button";
  openPrimaryBtn.addEventListener("click", () => {
    if (activePath) onOpenPrimary?.(activePath);
  });
  actions.appendChild(openPrimaryBtn);
  actions.appendChild(makeIconBtn("×", "Referans okuyucuyu kapat", () => close()));

  head.appendChild(titleWrap);
  head.appendChild(actions);
  pane.appendChild(head);

  const body = el("div", "mk-split-body");
  pane.appendChild(body);

  async function navigateWiki(wikiTitle) {
    const found = await resolveWikiPath(api, wikiTitle);
    if (found?.path) {
      await open(found.path);
    }
  }

  // Koordinatörün özel renderMarkdownPreview çıktısındaki [data-wiki] tıklamalarını da yakala
  body.addEventListener("click", (e) => {
    const chip = e.target?.closest?.("[data-wiki]");
    if (!chip) return;
    // Varsayılan buton zaten dinleyiciye sahipse iki kez tetikleme
    if (chip.classList.contains("mk-split-wiki")) return;
    e.preventDefault();
    const target = chip.dataset.title || chip.dataset.path || chip.getAttribute("data-wiki") || chip.textContent || "";
    if (target) void navigateWiki(target);
  });

  async function open(notePath) {
    const p = String(notePath || "").trim();
    if (!p) return null;
    if (!pane.isConnected && typeof document !== "undefined") {
      pane.classList.add("mk-split-pane--floating");
      document.body.appendChild(pane);
    }
    pane.hidden = false;
    activePath = p;
    titleEl.textContent = noteBasename(p);
    pathEl.textContent = p;

    const seq = ++reqSeq;
    clearEl(body);
    body.appendChild(el("div", "mk-wp-loading", "Not yükleniyor…"));
    try {
      const res = await api.note(p);
      if (seq !== reqSeq) return null;
      const note = res?.note;
      if (!note) throw new Error("Not bulunamadı.");
      activePath = note.path || p;
      titleEl.textContent = note.title || noteBasename(activePath);
      pathEl.textContent = activePath;
      clearEl(body);
      const rendered = typeof renderMarkdownPreview === "function"
        ? renderMarkdownPreview(note.content || "", {
          path: activePath,
          note,
          onWikiClick: (t) => void navigateWiki(t),
        })
        : defaultRenderMarkdownPreview(note.content || "", {
          onWikiClick: (t) => void navigateWiki(t),
        });
      if (rendered instanceof Node) {
        body.appendChild(rendered);
      } else {
        body.appendChild(el("pre", "mk-diff-raw", String(rendered ?? note.content ?? "")));
      }
      return note;
    } catch (err) {
      if (seq !== reqSeq) return null;
      clearEl(body);
      body.appendChild(el("div", "mk-wp-error", err?.message || "Referans not açılamadı."));
      return null;
    }
  }

  function close() {
    pane.hidden = true;
  }

  function destroy() {
    close();
    pane.remove();
  }

  return {
    el: pane,
    open,
    close,
    isOpen: () => !pane.hidden,
    getPath: () => (pane.hidden ? "" : activePath),
    destroy,
  };
}

// --- 6. Wikilink Hover Önizleme Popover'ı ------------------------------------

export function createWikiHoverPreview({ api, containerEl, isEnabled = null } = {}) {
  ensureStyles();

  const cache = new Map(); // foldWikiTr(target) -> { title, path, excerpt, at }
  const attached = new Set();
  let popover = null;
  let hoverTimer = null;
  let activeChip = null;
  let reqSeq = 0;

  function ensurePopover() {
    if (popover) return popover;
    popover = el("div", "mk-wiki-popover");
    popover.hidden = true;
    popover.setAttribute("role", "tooltip");
    document.body.appendChild(popover);
    return popover;
  }

  function positionPopover(chip) {
    if (!popover || !chip || !chip.getBoundingClientRect) return;
    const rect = chip.getBoundingClientRect();
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const popRect = popover.getBoundingClientRect();
    const pw = popRect.width || 300;
    const ph = popRect.height || 100;

    let left = rect.left;
    if (left + pw > vw - 12) left = vw - pw - 12;
    if (left < 12) left = 12;

    let top = rect.bottom + 8;
    if (top + ph > vh - 12 && rect.top - ph - 8 >= 12) {
      top = rect.top - ph - 8;
    }
    popover.style.left = `${Math.round(left)}px`;
    popover.style.top = `${Math.round(top)}px`;
  }

  function hide() {
    if (hoverTimer !== null) {
      clearTimeout(hoverTimer);
      hoverTimer = null;
    }
    reqSeq += 1;
    activeChip = null;
    if (popover) popover.hidden = true;
  }

  function getCached(key) {
    const entry = cache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.at > HOVER_CACHE_TTL_MS) {
      cache.delete(key);
      return null;
    }
    return entry;
  }

  function setCached(key, val) {
    if (cache.size >= HOVER_CACHE_MAX) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) cache.delete(oldestKey);
    }
    cache.set(key, { ...val, at: Date.now() });
  }

  function showData(chip, info) {
    const pop = ensurePopover();
    clearEl(pop);
    pop.appendChild(el("div", "mk-wiki-popover-title", info.title || noteBasename(info.path)));
    if (info.path) pop.appendChild(el("div", "mk-wiki-popover-path", info.path));
    pop.appendChild(el("div", "mk-wiki-popover-excerpt", info.excerpt || "Bu not henüz boş."));
    pop.hidden = false;
    positionPopover(chip);
  }

  async function loadAndShow(chip, rawTarget) {
    const key = foldWikiTr(rawTarget);
    if (!key) return;
    const cached = getCached(key);
    if (cached) {
      if (activeChip === chip) showData(chip, cached);
      return;
    }
    const seq = ++reqSeq;
    try {
      const found = await resolveWikiPath(api, rawTarget);
      if (seq !== reqSeq || activeChip !== chip) return;
      if (!found?.path) return;
      const res = await api.note(found.path);
      if (seq !== reqSeq || activeChip !== chip) return;
      const note = res?.note;
      if (!note) return;
      const info = {
        title: note.title || found.title || noteBasename(note.path || found.path),
        path: note.path || found.path,
        excerpt: extractPlainExcerpt(note.content || "", HOVER_EXCERPT_LEN),
      };
      setCached(key, info);
      showData(chip, info);
    } catch {
      /* hover önizleme sessizce başarısız olur */
    }
  }

  function onPointerOver(e) {
    if (e.pointerType === "touch") return;
    if (typeof isEnabled === "function" && !isEnabled()) return;
    const chip = e.target?.closest?.("[data-wiki]");
    if (!chip) return;
    if (chip === activeChip) return;
    hide();
    const rawTarget = (chip.dataset.title || chip.dataset.path || chip.getAttribute("data-wiki") || chip.textContent || "").trim();
    if (!rawTarget || rawTarget === "1") return;
    activeChip = chip;
    hoverTimer = setTimeout(() => {
      hoverTimer = null;
      if (activeChip === chip && chip.isConnected) {
        void loadAndShow(chip, rawTarget);
      }
    }, HOVER_DELAY_MS);
  }

  function onPointerOut(e) {
    if (!activeChip) return;
    const related = e.relatedTarget;
    if (related && activeChip.contains(related)) return;
    hide();
  }

  function onPointerMove(e) {
    if (!activeChip) return;
    const chip = e.target?.closest?.("[data-wiki]");
    if (chip !== activeChip) {
      hide();
    }
  }

  function onScroll() {
    if (activeChip || (popover && !popover.hidden)) hide();
  }

  function onKeyDown(e) {
    if (e.key === "Escape") hide();
  }

  function attach(targetEl) {
    if (!targetEl || attached.has(targetEl)) return;
    targetEl.addEventListener("pointerover", onPointerOver);
    targetEl.addEventListener("pointerout", onPointerOut);
    targetEl.addEventListener("pointermove", onPointerMove);
    targetEl.addEventListener("pointerdown", hide);
    attached.add(targetEl);
  }

  window.addEventListener("scroll", onScroll, true);
  window.addEventListener("blur", hide);
  document.addEventListener("keydown", onKeyDown);

  if (containerEl) attach(containerEl);

  function destroy() {
    hide();
    for (const targetEl of attached) {
      targetEl.removeEventListener("pointerover", onPointerOver);
      targetEl.removeEventListener("pointerout", onPointerOut);
      targetEl.removeEventListener("pointermove", onPointerMove);
      targetEl.removeEventListener("pointerdown", hide);
    }
    attached.clear();
    window.removeEventListener("scroll", onScroll, true);
    window.removeEventListener("blur", hide);
    document.removeEventListener("keydown", onKeyDown);
    if (popover) {
      popover.remove();
      popover = null;
    }
  }

  return {
    attach,
    hide,
    clearCache: () => cache.clear(),
    destroy,
  };
}
