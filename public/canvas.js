// canvas.js — Obsidian JSON Canvas (.canvas) uyumlu görsel harita editörü
// ve vault wikilink bağlantı grafiği (Graph View). Harici kütüphane yok.

const SVG_NS = "http://www.w3.org/2000/svg";

// Obsidian JSON Canvas standart renk kodları (1-6)
const NODE_COLORS = [
  { id: "", label: "Varsayılan", swatch: "var(--surface)", hex: "" },
  { id: "1", label: "Kırmızı", swatch: "#ef4444", hex: "#ef4444" },
  { id: "2", label: "Turuncu", swatch: "#f97316", hex: "#f97316" },
  { id: "3", label: "Sarı", swatch: "#eab308", hex: "#eab308" },
  { id: "4", label: "Yeşil", swatch: "#10b981", hex: "#10b981" },
  { id: "5", label: "Camgöbeği", swatch: "#06b6d4", hex: "#06b6d4" },
  { id: "6", label: "Mor", swatch: "#8b5cf6", hex: "#8b5cf6" },
];

const PRESET_COLOR_HEX = Object.fromEntries(
  NODE_COLORS.filter((c) => c.id && c.hex).map((c) => [c.id, c.hex]),
);

function isValidHexColor(val) {
  return /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(String(val || "").trim());
}

function expandHexColor(val) {
  const s = String(val || "").trim().toLowerCase();
  if (!isValidHexColor(s)) return "";
  if (s.length === 4) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  }
  return s;
}

function resolveCanvasColorHex(color) {
  if (!color) return "";
  const s = String(color).trim();
  if (PRESET_COLOR_HEX[s]) return PRESET_COLOR_HEX[s];
  return expandHexColor(s);
}

function isSafeWebUrl(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.href;
  } catch (_) {
    return null;
  }
}

function ensureCanvasStyles() {
  if (typeof document === "undefined") return;
  if (document.getElementById("murekkep-canvas-4b-styles")) return;
  const st = document.createElement("style");
  st.id = "murekkep-canvas-4b-styles";
  st.textContent = `
.canvas-color-custom {
  position: relative;
  width: 18px;
  height: 18px;
  border-radius: 999px;
  border: 1px dashed var(--ink-3);
  overflow: hidden;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  background: conic-gradient(#ef4444, #eab308, #10b981, #06b6d4, #8b5cf6, #ef4444);
  flex: none;
}
.canvas-color-custom input[type="color"] {
  position: absolute;
  inset: -4px;
  width: 28px;
  height: 28px;
  opacity: 0;
  cursor: pointer;
  border: 0;
  padding: 0;
}
.canvas-color-custom.is-active {
  border: 2px solid var(--ink);
  box-shadow: 0 0 0 2px var(--accent-soft);
}
.canvas-marquee {
  position: absolute;
  border: 1.5px solid var(--accent);
  background: color-mix(in srgb, var(--accent) 14%, transparent);
  border-radius: 4px;
  pointer-events: none;
  z-index: 40;
}
.canvas-node-link-body {
  flex: 1;
  min-height: 0;
  padding: 8px 12px 12px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 4px;
  overflow: hidden;
}
.canvas-node-link-host {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.canvas-node-link-url {
  font-size: 11px;
  color: var(--ink-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.canvas-node-link-body.is-unsafe .canvas-node-link-host { color: var(--danger); }
.canvas-node-md-preview {
  flex: 1;
  min-height: 0;
  padding: 4px 12px 10px;
  overflow: hidden;
  font-size: 13.5px;
  line-height: 1.48;
  color: var(--ink);
  cursor: text;
  user-select: text;
  display: flex;
  flex-direction: column;
  gap: 3px;
  word-break: break-word;
}
.canvas-node.is-overflowing:not(.is-expanded) .canvas-node-md-preview {
  -webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - 26px), transparent 100%);
  mask-image: linear-gradient(to bottom, #000 calc(100% - 26px), transparent 100%);
}
.canvas-node.is-expanded {
  height: auto !important;
  max-height: 540px;
  z-index: 35;
  box-shadow: 0 0 0 3px var(--accent-soft), 0 14px 34px rgba(0, 0, 0, 0.24);
}
.canvas-node.is-expanded .canvas-node-md-preview {
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-width: none;
  padding-bottom: 12px;
}
.canvas-node.is-expanded .canvas-node-md-preview::-webkit-scrollbar,
textarea.canvas-node-text::-webkit-scrollbar {
  display: none;
  width: 0;
  height: 0;
}
.canvas-node-more {
  position: absolute;
  left: 10px;
  bottom: 5px;
  z-index: 4;
  display: none;
  align-items: center;
  justify-content: center;
  height: 18px;
  padding: 0 8px;
  border: 1px solid var(--line-2);
  border-radius: 999px;
  background: color-mix(in srgb, var(--paper) 84%, transparent);
  color: var(--ink-2);
  font-size: 13px;
  font-weight: 700;
  line-height: 1;
  letter-spacing: 1px;
  cursor: pointer;
  backdrop-filter: blur(4px);
  transition: border-color 120ms var(--ease), color 120ms var(--ease), background 120ms var(--ease);
}
.canvas-node-more:hover {
  border-color: var(--accent);
  color: var(--accent);
  background: var(--paper);
}
.canvas-node.is-overflowing:not(.is-expanded) .canvas-node-more {
  display: inline-flex;
}
.canvas-node-md-empty {
  color: var(--ink-3);
  font-style: italic;
}
.canvas-md-h1 { font-size: 16px; font-weight: 700; line-height: 1.25; }
.canvas-md-h2 { font-size: 14.5px; font-weight: 700; line-height: 1.3; }
.canvas-md-h3 { font-size: 13.5px; font-weight: 700; color: var(--ink-2); }
.canvas-md-p { margin: 0; }
.canvas-md-li { display: flex; gap: 6px; align-items: baseline; padding-left: 2px; }
.canvas-md-bullet { color: var(--ink-3); flex: none; font-size: 12px; }
.canvas-md-check { display: flex; gap: 6px; align-items: baseline; }
.canvas-md-check-box { flex: none; color: var(--accent); font-size: 12px; }
.canvas-md-check.is-done { color: var(--ink-3); text-decoration: line-through; }
.canvas-md-quote {
  border-left: 2.5px solid var(--accent);
  padding-left: 8px;
  color: var(--ink-2);
  font-style: italic;
}
.canvas-md-spacer { height: 5px; }
.canvas-md-code {
  font-family: var(--mono, ui-monospace, monospace);
  font-size: 0.9em;
  background: color-mix(in srgb, var(--ink) 8%, transparent);
  padding: 0 4px;
  border-radius: 4px;
}
.canvas-md-wiki {
  color: var(--accent);
  text-decoration: underline;
  text-decoration-style: dotted;
}
.canvas-node-badge.is-link {
  background: color-mix(in srgb, #0ea5e9 18%, transparent);
  color: #0284c7;
}
.canvas-node-badge.is-danger {
  background: var(--danger-soft, rgba(239,68,68,0.16));
  color: var(--danger);
}
`;
  document.head.appendChild(st);
}

// ---------------------------------------------------------------- Hafif XSS-Güvenli Markdown Önizleme

function appendInlineMdDom(parent, raw) {
  const s = String(raw || "");
  const tokenRe = /(`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|\[\[[^\]]+\]\]|\*[^*\n]+\*|_[^_\n]+_)/g;
  let lastIdx = 0;
  let m;
  while ((m = tokenRe.exec(s)) !== null) {
    if (m.index > lastIdx) {
      parent.appendChild(document.createTextNode(s.slice(lastIdx, m.index)));
    }
    const tok = m[0];
    if (tok.startsWith("`") && tok.endsWith("`")) {
      parent.appendChild(el("code", "canvas-md-code", tok.slice(1, -1)));
    } else if ((tok.startsWith("**") && tok.endsWith("**")) || (tok.startsWith("__") && tok.endsWith("__"))) {
      parent.appendChild(el("strong", null, tok.slice(2, -2)));
    } else if (tok.startsWith("~~") && tok.endsWith("~~")) {
      parent.appendChild(el("del", null, tok.slice(2, -2)));
    } else if (tok.startsWith("[[") && tok.endsWith("]]")) {
      parent.appendChild(el("span", "canvas-md-wiki", tok.slice(2, -2)));
    } else if ((tok.startsWith("*") && tok.endsWith("*")) || (tok.startsWith("_") && tok.endsWith("_"))) {
      parent.appendChild(el("em", null, tok.slice(1, -1)));
    } else {
      parent.appendChild(document.createTextNode(tok));
    }
    lastIdx = tokenRe.lastIndex;
  }
  if (lastIdx < s.length) {
    parent.appendChild(document.createTextNode(s.slice(lastIdx)));
  }
}

function buildCardMarkdownPreview(text) {
  const wrap = el("div", "canvas-node-md-preview");
  const raw = String(text || "");
  if (!raw.trim()) {
    wrap.appendChild(el("span", "canvas-node-md-empty", "Not yazın…"));
    return wrap;
  }
  const lines = raw.replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n");
  for (const line of lines) {
    if (!line.trim()) {
      wrap.appendChild(el("div", "canvas-md-spacer"));
      continue;
    }
    const hMatch = line.match(/^(#{1,3})\s+(.*)$/);
    if (hMatch) {
      const cls = hMatch[1].length === 1 ? "canvas-md-h1" : hMatch[1].length === 2 ? "canvas-md-h2" : "canvas-md-h3";
      const hEl = el("div", cls);
      appendInlineMdDom(hEl, hMatch[2]);
      wrap.appendChild(hEl);
      continue;
    }
    const checkMatch = line.match(/^\s*[-*]\s+\[([ xX])\]\s+(.*)$/);
    if (checkMatch) {
      const done = checkMatch[1].toLowerCase() === "x";
      const row = el("div", `canvas-md-check${done ? " is-done" : ""}`);
      row.appendChild(el("span", "canvas-md-check-box", done ? "☑" : "☐"));
      const txt = el("span", null);
      appendInlineMdDom(txt, checkMatch[2]);
      row.appendChild(txt);
      wrap.appendChild(row);
      continue;
    }
    const ulMatch = line.match(/^\s*[-*]\s+(.*)$/);
    if (ulMatch) {
      const row = el("div", "canvas-md-li");
      row.appendChild(el("span", "canvas-md-bullet", "•"));
      const txt = el("span", null);
      appendInlineMdDom(txt, ulMatch[1]);
      row.appendChild(txt);
      wrap.appendChild(row);
      continue;
    }
    const olMatch = line.match(/^\s*(\d+\.)\s+(.*)$/);
    if (olMatch) {
      const row = el("div", "canvas-md-li");
      row.appendChild(el("span", "canvas-md-bullet mono", olMatch[1]));
      const txt = el("span", null);
      appendInlineMdDom(txt, olMatch[2]);
      row.appendChild(txt);
      wrap.appendChild(row);
      continue;
    }
    const qMatch = line.match(/^\s*>\s?(.*)$/);
    if (qMatch) {
      const qEl = el("div", "canvas-md-quote");
      appendInlineMdDom(qEl, qMatch[1]);
      wrap.appendChild(qEl);
      continue;
    }
    const p = el("div", "canvas-md-p");
    appendInlineMdDom(p, line);
    wrap.appendChild(p);
  }
  return wrap;
}

// ---------------------------------------------------------------- Tuval -> Markdown Taslak Aktarımı

function nodeShortLabel(node) {
  if (!node) return "Kart";
  if (node.type === "group") return String(node.label || "Grup").trim() || "Grup";
  if (node.type === "file") {
    return String(node.file || "").split("/").pop()?.replace(/\.md$/i, "") || "Not";
  }
  if (node.type === "link") {
    const safe = isSafeWebUrl(node.url);
    if (!safe) return "Bağlantı";
    try { return new URL(safe).hostname.replace(/^www\./, "") || safe; } catch (_) { return safe; }
  }
  const firstLine = String(node.text || "").split(/\r?\n/).map((l) => l.trim()).find(Boolean) || "";
  if (!firstLine) return "Boş kart";
  const stripped = firstLine.replace(/^#+\s+/, "");
  return stripped.length > 48 ? `${stripped.slice(0, 47)}…` : stripped;
}

function nodeContainsChild(group, child) {
  if (!group || group.type !== "group" || !child || child.id === group.id) return false;
  const gw = group.width || 420;
  const gh = group.height || 280;
  const gArea = gw * gh;
  if (child.type === "group" && ((child.width || 420) * (child.height || 280)) >= gArea) return false;
  const cx = (child.x || 0) + (child.width || 260) / 2;
  const cy = (child.y || 0) + (child.height || 140) / 2;
  return cx >= (group.x || 0) && cx <= (group.x || 0) + gw && cy >= (group.y || 0) && cy <= (group.y || 0) + gh;
}

function sortNodesTopological(nodes, edges) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const indeg = new Map(nodes.map((n) => [n.id, 0]));
  const adj = new Map(nodes.map((n) => [n.id, []]));

  for (const e of edges) {
    if (!e || e.fromNode === e.toNode) continue;
    if (!byId.has(e.fromNode) || !byId.has(e.toNode)) continue;
    adj.get(e.fromNode).push(e.toNode);
    indeg.set(e.toNode, (indeg.get(e.toNode) || 0) + 1);
  }

  const cmpSpatial = (a, b) => ((a.y || 0) - (b.y || 0)) || ((a.x || 0) - (b.x || 0));
  const queue = nodes.filter((n) => (indeg.get(n.id) || 0) === 0).sort(cmpSpatial);
  const visited = new Set();
  const ordered = [];

  while (queue.length) {
    const cur = queue.shift();
    if (visited.has(cur.id)) continue;
    visited.add(cur.id);
    ordered.push(cur);
    for (const nextId of adj.get(cur.id) || []) {
      const d = (indeg.get(nextId) || 0) - 1;
      indeg.set(nextId, d);
      if (d === 0 && !visited.has(nextId)) {
        queue.push(byId.get(nextId));
        queue.sort(cmpSpatial);
      }
    }
  }

  // Döngüde kalan düğümleri uzamsal (y, x) sırayla ekle
  const rest = nodes.filter((n) => !visited.has(n.id)).sort(cmpSpatial);
  ordered.push(...rest);
  return ordered;
}

export function canvasToMarkdown(canvasData, title = "") {
  const nodes = Array.isArray(canvasData?.nodes) ? canvasData.nodes : [];
  const edges = Array.isArray(canvasData?.edges) ? canvasData.edges : [];
  const cleanTitle = String(title || "").trim();
  const sections = [];

  if (cleanTitle) {
    sections.push(`# ${cleanTitle}`);
  }
  if (!nodes.length) {
    return sections.length ? `${sections.join("\n\n")}\n` : "";
  }

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const outgoing = new Map();
  for (const e of edges) {
    if (!e || !byId.has(e.fromNode) || !byId.has(e.toNode)) continue;
    if (!outgoing.has(e.fromNode)) outgoing.set(e.fromNode, []);
    outgoing.get(e.fromNode).push(e);
  }

  const renderNodeBlock = (node) => {
    const lines = [];
    if (node.type === "file") {
      const name = String(node.file || "").split("/").pop()?.replace(/\.md$/i, "") || "Not";
      lines.push(`- [[${name}]]`);
    } else if (node.type === "link") {
      const safe = isSafeWebUrl(node.url);
      if (safe) {
        let label = safe;
        try { label = new URL(safe).hostname.replace(/^www\./, "") || safe; } catch (_) { /* yok */ }
        lines.push(`- [${label}](${safe})`);
      }
    } else if (node.type === "group") {
      lines.push(`## ${String(node.label || "Grup").trim() || "Grup"}`);
    } else {
      const txt = String(node.text || "").trim();
      if (txt) lines.push(txt);
    }

    const outEdges = outgoing.get(node.id) || [];
    for (const e of outEdges) {
      const target = byId.get(e.toNode);
      if (!target) continue;
      const tLabel = nodeShortLabel(target);
      const arrow = e.fromEnd === "arrow" && e.toEnd !== "none" ? "↔" : (e.toEnd === "none" && e.fromEnd !== "arrow" ? "—" : "→");
      const eLabel = e.label ? ` *(${String(e.label).trim()})*` : "";
      lines.push(`> ${arrow} **${tLabel}**${eLabel}`);
    }
    return lines.join("\n").trim();
  };

  const groups = nodes
    .filter((n) => n.type === "group")
    .sort((a, b) => ((a.y || 0) - (b.y || 0)) || ((a.x || 0) - (b.x || 0)));

  const assignedToGroup = new Map(); // childId -> groupId (en küçük grup)
  const groupsByArea = [...groups].sort((a, b) => ((a.width || 420) * (a.height || 280)) - ((b.width || 420) * (b.height || 280)));
  for (const n of nodes) {
    if (n.type === "group") continue;
    const owner = groupsByArea.find((g) => nodeContainsChild(g, n));
    if (owner) assignedToGroup.set(n.id, owner.id);
  }

  // Grup dışı kartları topolojik/(y, x) sırayla aktar
  const standaloneNodes = nodes.filter((n) => n.type !== "group" && !assignedToGroup.has(n.id));
  const orderedStandalone = sortNodesTopological(standaloneNodes, edges);
  for (const node of orderedStandalone) {
    const block = renderNodeBlock(node);
    if (block) sections.push(block);
  }

  // Her grubu ## Başlık ve içindeki sıralı kartlarıyla aktar
  for (const g of groups) {
    const gHeader = renderNodeBlock(g);
    const children = nodes.filter((n) => assignedToGroup.get(n.id) === g.id);
    const orderedChildren = sortNodesTopological(children, edges);
    const gParts = [gHeader];
    for (const c of orderedChildren) {
      const b = renderNodeBlock(c);
      if (b) gParts.push(b);
    }
    const merged = gParts.filter(Boolean).join("\n\n");
    if (merged) sections.push(merged);
  }

  return `${sections.filter(Boolean).join("\n\n")}\n`;
}

function uid(prefix = "n") {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

function sideAnchor(node, side) {
  const x = node.x;
  const y = node.y;
  const w = node.width || 260;
  const h = node.height || 140;
  if (side === "top") return { x: x + w / 2, y, dx: 0, dy: -1 };
  if (side === "bottom") return { x: x + w / 2, y: y + h, dx: 0, dy: 1 };
  if (side === "left") return { x, y: y + h / 2, dx: -1, dy: 0 };
  return { x: x + w, y: y + h / 2, dx: 1, dy: 0 };
}

function autoSides(a, b) {
  const acx = a.x + (a.width || 260) / 2;
  const acy = a.y + (a.height || 140) / 2;
  const bcx = b.x + (b.width || 260) / 2;
  const bcy = b.y + (b.height || 140) / 2;
  const dx = bcx - acx;
  const dy = bcy - acy;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? { fromSide: "right", toSide: "left" } : { fromSide: "left", toSide: "right" };
  }
  return dy >= 0 ? { fromSide: "bottom", toSide: "top" } : { fromSide: "top", toSide: "bottom" };
}

function bezierPath(p1, p2) {
  const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  const c = Math.max(48, Math.min(180, dist * 0.42));
  const c1x = p1.x + p1.dx * c;
  const c1y = p1.y + p1.dy * c;
  const c2x = p2.x + p2.dx * c;
  const c2y = p2.y + p2.dy * c;
  const midX = (p1.x + p2.x) * 0.5 + (p1.dx + p2.dx) * c * 0.12;
  const midY = (p1.y + p2.y) * 0.5 + (p1.dy + p2.dy) * c * 0.12;
  return {
    d: `M ${p1.x} ${p1.y} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${p2.x} ${p2.y}`,
    midX,
    midY,
  };
}

export function createCanvasEditor({ root, callbacks = {} }) {
  ensureCanvasStyles();
  const viewport = root.querySelector("#canvas-viewport");
  const world = root.querySelector("#canvas-world");
  const edgesSvg = root.querySelector("#canvas-edges");
  const nodesLayer = root.querySelector("#canvas-nodes");
  const titleInput = root.querySelector("#canvas-title");
  const metaCount = root.querySelector("#canvas-meta-count");
  const zoomLabel = root.querySelector("#canvas-zoom-label");
  const colorBar = root.querySelector("#canvas-color-bar");
  const addCardBtn = root.querySelector("#canvas-add-card");
  const addNoteBtn = root.querySelector("#canvas-add-note");
  const addGroupBtn = root.querySelector("#canvas-add-group");
  const graphBtn = root.querySelector("#canvas-open-graph");
  const fitBtn = root.querySelector("#canvas-fit-btn");
  const zoomInBtn = root.querySelector("#canvas-zoom-in");
  const zoomOutBtn = root.querySelector("#canvas-zoom-out");
  const deleteSelBtn = root.querySelector("#canvas-delete-sel");
  const edgeLabelBtn = root.querySelector("#canvas-edge-label");

  // Faz 4B: index.html düzenlemeden araç çubuğuna eksik kontrolleri ekle
  const toolbar = addGroupBtn?.parentElement || root.querySelector(".canvas-toolbar");

  let addLinkBtn = root.querySelector("#canvas-add-link");
  if (!addLinkBtn && toolbar) {
    addLinkBtn = el("button", "mini-btn", "+ Bağlantı");
    addLinkBtn.type = "button";
    addLinkBtn.id = "canvas-add-link";
    addLinkBtn.title = "Web bağlantısı kartı ekle (http/https)";
    if (addGroupBtn?.nextSibling) toolbar.insertBefore(addLinkBtn, addGroupBtn.nextSibling);
    else toolbar.appendChild(addLinkBtn);
  }

  let edgeArrowsBtn = root.querySelector("#canvas-edge-arrows");
  if (!edgeArrowsBtn && toolbar) {
    edgeArrowsBtn = el("button", "mini-btn", "Yön: Tek →");
    edgeArrowsBtn.type = "button";
    edgeArrowsBtn.id = "canvas-edge-arrows";
    edgeArrowsBtn.title = "Ok uçlarını değiştir (Tek yön / Çift yön / Çizgi)";
    edgeArrowsBtn.hidden = true;
    if (edgeLabelBtn?.nextSibling) toolbar.insertBefore(edgeArrowsBtn, edgeLabelBtn.nextSibling);
    else toolbar.appendChild(edgeArrowsBtn);
  }

  let exportMdBtn = root.querySelector("#canvas-export-md");
  if (!exportMdBtn && toolbar) {
    exportMdBtn = el("button", "mini-btn", "Nota Aktar (.md)");
    exportMdBtn.type = "button";
    exportMdBtn.id = "canvas-export-md";
    exportMdBtn.title = "Tuvali sıralı Markdown taslak notuna aktar";
    if (graphBtn) toolbar.insertBefore(exportMdBtn, graphBtn);
    else toolbar.appendChild(exportMdBtn);
  }

  let marqueeEl = viewport?.querySelector(".canvas-marquee") || null;
  if (!marqueeEl && viewport) {
    marqueeEl = el("div", "canvas-marquee");
    marqueeEl.hidden = true;
    viewport.appendChild(marqueeEl);
  }

  let data = { nodes: [], edges: [] };
  let tx = 80;
  let ty = 80;
  let scale = 1;
  const selectedNodeIds = new Set();
  let selectedEdgeId = null;
  let editingTextNodeId = null;
  let expandedNodeId = null;
  let undoStack = [];
  let redoStack = [];
  let dragging = null; // { kind: 'pan'|'node'|'resize'|'connect'|'marquee', ... }
  let tempEdgeEl = null;
  const edgeDomMap = new Map(); // edge.id -> { group, hitPath, visPath, labelBg, labelText, labelWidth }
  let textUndoTimer = null;
  let textUndoFieldKey = null;

  function cloneData(d) {
    return JSON.parse(JSON.stringify(d));
  }

  function resetTextUndoDebounce() {
    if (textUndoTimer) {
      clearTimeout(textUndoTimer);
      textUndoTimer = null;
    }
    textUndoFieldKey = null;
  }

  function pushUndo() {
    resetTextUndoDebounce();
    undoStack.push(cloneData(data));
    if (undoStack.length > 60) undoStack.shift();
    redoStack = [];
  }

  function pushUndoDebounced(fieldKey, delayMs = 600) {
    if (textUndoTimer && textUndoFieldKey === fieldKey) {
      clearTimeout(textUndoTimer);
    } else {
      undoStack.push(cloneData(data));
      if (undoStack.length > 60) undoStack.shift();
      redoStack = [];
      textUndoFieldKey = fieldKey;
    }
    textUndoTimer = setTimeout(() => {
      textUndoTimer = null;
      textUndoFieldKey = null;
    }, delayMs);
  }

  function notify() {
    updateMeta();
    callbacks.onChange?.(cloneData(data));
  }

  function edgeArrowModeOf(edge) {
    const hasFrom = edge?.fromEnd === "arrow";
    const hasTo = edge?.toEnd !== "none";
    if (hasFrom && hasTo) return "both";
    if (!hasFrom && !hasTo) return "none";
    return "single";
  }

  function edgeArrowLabel(edge) {
    const mode = edgeArrowModeOf(edge);
    if (mode === "both") return "Yön: Çift ↔";
    if (mode === "none") return "Yön: Çizgi —";
    return "Yön: Tek →";
  }

  function ensureArrowMarker(hexColor) {
    if (!edgesSvg || !isValidHexColor(hexColor)) return "";
    const norm = expandHexColor(hexColor);
    const id = `canvas-arrow-c-${norm.slice(1)}`;
    let defs = edgesSvg.querySelector("defs");
    if (!defs) {
      defs = document.createElementNS(SVG_NS, "defs");
      edgesSvg.insertBefore(defs, edgesSvg.firstChild);
    }
    if (!defs.querySelector(`#${id}`)) {
      const marker = document.createElementNS(SVG_NS, "marker");
      marker.setAttribute("id", id);
      marker.setAttribute("viewBox", "0 0 10 10");
      marker.setAttribute("refX", "8");
      marker.setAttribute("refY", "5");
      marker.setAttribute("markerWidth", "7");
      marker.setAttribute("markerHeight", "7");
      marker.setAttribute("orient", "auto-start-reverse");
      const mp = document.createElementNS(SVG_NS, "path");
      mp.setAttribute("d", "M 0 1.5 L 9 5 L 0 8.5 z");
      mp.setAttribute("fill", norm);
      marker.appendChild(mp);
      defs.appendChild(marker);
    }
    return `url(#${id})`;
  }

  function applyEdgeAppearance(visPath, edge, isSel) {
    const colorHex = resolveCanvasColorHex(edge.color);
    let markerUrl;
    if (colorHex) {
      visPath.style.stroke = colorHex;
      markerUrl = ensureArrowMarker(colorHex) || (isSel ? "url(#canvas-arrow-active)" : "url(#canvas-arrow)");
    } else {
      visPath.style.stroke = "";
      markerUrl = isSel ? "url(#canvas-arrow-active)" : "url(#canvas-arrow)";
    }

    if (edge.fromEnd === "arrow") visPath.setAttribute("marker-start", markerUrl);
    else visPath.removeAttribute("marker-start");

    if (edge.toEnd !== "none") visPath.setAttribute("marker-end", markerUrl);
    else visPath.removeAttribute("marker-end");
  }

  function applyNodeColorStyle(card, color) {
    delete card.dataset.color;
    delete card.dataset.customColor;
    card.style.borderColor = "";
    card.style.background = "";
    if (!color) return;
    const s = String(color).trim();
    if (PRESET_COLOR_HEX[s]) {
      card.dataset.color = s;
      return;
    }
    const hex = expandHexColor(s);
    if (hex) {
      card.dataset.customColor = "1";
      card.style.borderColor = hex;
      card.style.background = `color-mix(in srgb, ${hex} 20%, var(--surface))`;
    }
  }

  function updateMeta() {
    if (metaCount) {
      const selInfo = selectedNodeIds.size > 1 ? ` · ${selectedNodeIds.size} seçili` : "";
      metaCount.textContent = `${data.nodes.length} kart · ${data.edges.length} bağlantı${selInfo}`;
    }
    if (zoomLabel) {
      zoomLabel.textContent = `${Math.round(scale * 100)}%`;
    }
    const hasSel = selectedNodeIds.size > 0 || !!selectedEdgeId;
    if (deleteSelBtn) deleteSelBtn.hidden = !hasSel;
    if (edgeLabelBtn) edgeLabelBtn.hidden = !selectedEdgeId;
    if (edgeArrowsBtn) {
      const selEdge = selectedEdgeId ? data.edges.find((ed) => ed.id === selectedEdgeId) : null;
      edgeArrowsBtn.hidden = !selEdge;
      if (selEdge) edgeArrowsBtn.textContent = edgeArrowLabel(selEdge);
    }
    renderColorBar();
  }

  function applyTransform() {
    if (!world || !viewport) return;
    world.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
    const gridStep = Math.max(12, 24 * scale);
    viewport.style.backgroundSize = `${gridStep}px ${gridStep}px`;
    viewport.style.backgroundPosition = `${tx % gridStep}px ${ty % gridStep}px`;
    if (zoomLabel) zoomLabel.textContent = `${Math.round(scale * 100)}%`;
  }

  function clientToWorld(clientX, clientY) {
    const rect = viewport.getBoundingClientRect();
    return {
      x: (clientX - rect.left - tx) / scale,
      y: (clientY - rect.top - ty) / scale,
    };
  }

  function viewportCenterWorld() {
    const rect = viewport.getBoundingClientRect();
    return {
      x: (rect.width / 2 - tx) / scale,
      y: (rect.height / 2 - ty) / scale,
    };
  }

  function renderColorBar() {
    if (!colorBar) return;
    const selNodes = data.nodes.filter((n) => selectedNodeIds.has(n.id));
    const selEdge = !selNodes.length && selectedEdgeId
      ? data.edges.find((ed) => ed.id === selectedEdgeId)
      : null;

    colorBar.hidden = !selNodes.length && !selEdge;
    if (colorBar.hidden) return;
    colorBar.textContent = "";

    const currentColor = selNodes.length
      ? (selNodes[0].color || "")
      : (selEdge?.color || "");
    const isCustomActive = isValidHexColor(currentColor) && !PRESET_COLOR_HEX[currentColor];

    for (const c of NODE_COLORS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `canvas-color-dot${currentColor === c.id ? " is-active" : ""}`;
      b.style.background = c.swatch;
      b.title = selEdge ? `Ok rengi: ${c.label}` : c.label;
      b.setAttribute("aria-label", `${selEdge ? "Ok rengi" : "Kart rengi"}: ${c.label}`);
      b.addEventListener("click", () => {
        pushUndo();
        if (selNodes.length) {
          for (const n of selNodes) {
            if (c.id) n.color = c.id;
            else delete n.color;
          }
        } else if (selEdge) {
          if (c.id) selEdge.color = c.id;
          else delete selEdge.color;
        }
        renderAll();
        notify();
      });
      colorBar.appendChild(b);
    }

    // Özel #RRGGBB renk seçici
    const customWrap = el("label", `canvas-color-custom${isCustomActive ? " is-active" : ""}`);
    customWrap.title = selEdge ? "Özel ok rengi (#RRGGBB)" : "Özel kart rengi (#RRGGBB)";
    const colorIn = document.createElement("input");
    colorIn.type = "color";
    colorIn.value = expandHexColor(currentColor) || "#38bdf8";
    colorIn.setAttribute("aria-label", selEdge ? "Özel ok rengi" : "Özel kart rengi");
    colorIn.addEventListener("input", () => {
      const hex = expandHexColor(colorIn.value);
      if (!hex) return;
      const key = selNodes.length ? `color:${[...selectedNodeIds].sort().join(",")}` : `ecolor:${selEdge?.id}`;
      pushUndoDebounced(key, 400);
      if (selNodes.length) {
        for (const n of selNodes) {
          n.color = hex;
          const cardEl = nodesLayer?.querySelector(`.canvas-node[data-node-id="${n.id}"]`);
          if (cardEl) applyNodeColorStyle(cardEl, hex);
        }
      } else if (selEdge) {
        selEdge.color = hex;
        const entry = edgeDomMap.get(selEdge.id);
        if (entry) applyEdgeAppearance(entry.visPath, selEdge, true);
      }
      colorBar.querySelectorAll(".canvas-color-dot").forEach((d) => d.classList.remove("is-active"));
      customWrap.classList.add("is-active");
      callbacks.onChange?.(cloneData(data));
    });
    colorIn.addEventListener("change", () => {
      resetTextUndoDebounce();
      const hex = expandHexColor(colorIn.value);
      if (!hex) return;
      if (selNodes.length) {
        for (const n of selNodes) n.color = hex;
      } else if (selEdge) {
        selEdge.color = hex;
      }
      renderAll();
      notify();
    });
    customWrap.appendChild(colorIn);
    colorBar.appendChild(customWrap);
  }

  function renderEdges() {
    if (!edgesSvg) return;
    // Defs (arrow markers) koru, geri kalanı temizle
    const defs = edgesSvg.querySelector("defs");
    edgesSvg.textContent = "";
    edgeDomMap.clear();
    if (defs) edgesSvg.appendChild(defs);

    const byId = new Map(data.nodes.map((n) => [n.id, n]));
    for (const edge of data.edges) {
      const a = byId.get(edge.fromNode);
      const b = byId.get(edge.toNode);
      if (!a || !b) continue;
      const fallback = autoSides(a, b);
      const p1 = sideAnchor(a, edge.fromSide || fallback.fromSide);
      const p2 = sideAnchor(b, edge.toSide || fallback.toSide);
      const { d, midX, midY } = bezierPath(p1, p2);
      const isSel = edge.id === selectedEdgeId;

      const g = document.createElementNS(SVG_NS, "g");
      g.classList.add("canvas-edge-group");
      if (isSel) g.classList.add("is-selected");
      g.dataset.edgeId = edge.id;

      // Geniş görünmez tıklama yolu
      const hit = document.createElementNS(SVG_NS, "path");
      hit.setAttribute("d", d);
      hit.setAttribute("fill", "none");
      hit.setAttribute("stroke", "transparent");
      hit.setAttribute("stroke-width", "16");
      hit.classList.add("canvas-edge-hit");

      const pathEl = document.createElementNS(SVG_NS, "path");
      pathEl.setAttribute("d", d);
      pathEl.setAttribute("fill", "none");
      pathEl.classList.add("canvas-edge-path");
      applyEdgeAppearance(pathEl, edge, isSel);

      g.appendChild(hit);
      g.appendChild(pathEl);

      let labelBg = null;
      let labelText = null;
      let labelWidth = 0;
      if (edge.label) {
        labelBg = document.createElementNS(SVG_NS, "rect");
        labelText = document.createElementNS(SVG_NS, "text");
        labelText.setAttribute("x", String(Math.round(midX)));
        labelText.setAttribute("y", String(Math.round(midY)));
        labelText.setAttribute("text-anchor", "middle");
        labelText.setAttribute("dominant-baseline", "central");
        labelText.classList.add("canvas-edge-label");
        labelText.textContent = edge.label;
        labelWidth = Math.max(36, edge.label.length * 7.2 + 16);
        labelBg.setAttribute("x", String(Math.round(midX - labelWidth / 2)));
        labelBg.setAttribute("y", String(Math.round(midY - 12)));
        labelBg.setAttribute("width", String(Math.round(labelWidth)));
        labelBg.setAttribute("height", "24");
        labelBg.setAttribute("rx", "6");
        labelBg.classList.add("canvas-edge-label-bg");
        g.appendChild(labelBg);
        g.appendChild(labelText);
      }

      g.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
        selectedEdgeId = edge.id;
        selectedNodeIds.clear();
        syncSelectionClasses();
      });
      g.addEventListener("dblclick", (e) => {
        e.stopPropagation();
        void promptEditEdgeLabel(edge);
      });

      edgeDomMap.set(edge.id, { group: g, hitPath: hit, visPath: pathEl, labelBg, labelText, labelWidth });
      edgesSvg.appendChild(g);
    }
    if (tempEdgeEl) edgesSvg.appendChild(tempEdgeEl);
  }

  function updateEdgesForNodes(nodeIds) {
    if (!nodeIds || !nodeIds.size) return;
    if (edgeDomMap.size === 0 && data.edges.length > 0) {
      renderEdges();
      return;
    }
    const byId = new Map(data.nodes.map((n) => [n.id, n]));
    for (const edge of data.edges) {
      if (!nodeIds.has(edge.fromNode) && !nodeIds.has(edge.toNode)) continue;
      const entry = edgeDomMap.get(edge.id);
      if (!entry) continue;
      const a = byId.get(edge.fromNode);
      const b = byId.get(edge.toNode);
      if (!a || !b) continue;
      const fallback = autoSides(a, b);
      const p1 = sideAnchor(a, edge.fromSide || fallback.fromSide);
      const p2 = sideAnchor(b, edge.toSide || fallback.toSide);
      const { d, midX, midY } = bezierPath(p1, p2);
      entry.hitPath.setAttribute("d", d);
      entry.visPath.setAttribute("d", d);
      if (entry.labelText) {
        entry.labelText.setAttribute("x", String(Math.round(midX)));
        entry.labelText.setAttribute("y", String(Math.round(midY)));
      }
      if (entry.labelBg) {
        entry.labelBg.setAttribute("x", String(Math.round(midX - entry.labelWidth / 2)));
        entry.labelBg.setAttribute("y", String(Math.round(midY - 12)));
      }
    }
  }

  function syncEdgeSelectionClasses() {
    const edgeById = new Map(data.edges.map((ed) => [ed.id, ed]));
    for (const [edgeId, entry] of edgeDomMap) {
      const isSel = edgeId === selectedEdgeId;
      entry.group.classList.toggle("is-selected", isSel);
      const edge = edgeById.get(edgeId);
      if (edge) applyEdgeAppearance(entry.visPath, edge, isSel);
    }
  }

  function childrenOfGroup(group) {
    if (!group || group.type !== "group") return [];
    const gx1 = group.x;
    const gy1 = group.y;
    const gx2 = group.x + (group.width || 420);
    const gy2 = group.y + (group.height || 280);
    const gArea = (group.width || 420) * (group.height || 280);
    return data.nodes.filter((n) => {
      if (n.id === group.id) return false;
      if (n.type === "group" && (n.width * n.height) >= gArea) return false;
      const cx = n.x + (n.width || 260) / 2;
      const cy = n.y + (n.height || 140) / 2;
      return cx >= gx1 && cx <= gx2 && cy >= gy1 && cy <= gy2;
    });
  }

  function fitGroupToChildren(group) {
    const kids = childrenOfGroup(group);
    if (!kids.length) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const k of kids) {
      minX = Math.min(minX, k.x);
      minY = Math.min(minY, k.y);
      maxX = Math.max(maxX, k.x + (k.width || 260));
      maxY = Math.max(maxY, k.y + (k.height || 140));
    }
    pushUndo();
    const padX = 24;
    const padTop = 48;
    const padBottom = 24;
    group.x = Math.round(minX - padX);
    group.y = Math.round(minY - padTop);
    group.width = Math.max(240, Math.round(maxX - minX + padX * 2));
    group.height = Math.max(160, Math.round(maxY - minY + padTop + padBottom));
    renderAll();
    notify();
  }

  function addCardInsideGroup(group) {
    const kids = childrenOfGroup(group);
    const offset = (kids.length % 5) * 20;
    const cx = group.x + 24 + offset;
    const cy = group.y + 50 + offset;
    // Kart ekleme ve grup büyütme tek bir geri-alma adımında saklanır
    pushUndo();
    if (cx + 260 + 20 > group.x + group.width) group.width = Math.round(cx + 280 - group.x);
    if (cy + 140 + 20 > group.y + group.height) group.height = Math.round(cy + 160 - group.y);
    addTextCardAt(cx, cy, { skipUndo: true });
  }

  function renderNodes() {
    if (!nodesLayer) return;
    nodesLayer.textContent = "";

    // Büyük gruplar en arkada, küçük gruplar önde, kartlar en üstte
    const groups = data.nodes
      .filter((n) => n.type === "group")
      .sort((a, b) => (b.width * b.height) - (a.width * a.height));
    const ordered = [
      ...groups,
      ...data.nodes.filter((n) => n.type !== "group"),
    ];

    for (const node of ordered) {
      const isSel = selectedNodeIds.has(node.id);
      const card = el("div", `canvas-node canvas-node-${node.type}${isSel ? " is-selected" : ""}`);
      card.dataset.nodeId = node.id;
      applyNodeColorStyle(card, node.color);
      card.style.left = `${node.x}px`;
      card.style.top = `${node.y}px`;
      card.style.width = `${node.width}px`;
      card.style.height = `${node.height}px`;
      card.style.minHeight = `${node.height}px`;
      if (node.type === "text" && (editingTextNodeId === node.id || expandedNodeId === node.id)) {
        card.classList.add("is-expanded");
      }

      // Üst sürükleme tutamacı
      const head = el("div", "canvas-node-head");
      if (node.type === "group") {
        const inp = document.createElement("input");
        inp.type = "text";
        inp.className = "canvas-group-title";
        inp.value = node.label || "Grup";
        inp.placeholder = "Grup adı…";
        inp.setAttribute("aria-label", "Grup adı");
        inp.addEventListener("pointerdown", (e) => e.stopPropagation());
        inp.addEventListener("input", () => {
          pushUndoDebounced(`group:${node.id}`);
          node.label = inp.value;
          notify();
        });
        inp.addEventListener("blur", resetTextUndoDebounce);
        head.appendChild(inp);

        const kidsCount = childrenOfGroup(node).length;
        const gActions = el("div", "canvas-group-actions");
        gActions.appendChild(el("span", "canvas-group-count mono", `${kidsCount} kart`));

        const addInGroup = el("button", "canvas-node-open mono", "+ Kart");
        addInGroup.type = "button";
        addInGroup.title = "Bu grubun içine yeni kart ekle";
        addInGroup.addEventListener("pointerdown", (e) => e.stopPropagation());
        addInGroup.addEventListener("click", () => addCardInsideGroup(node));
        gActions.appendChild(addInGroup);

        if (kidsCount > 0) {
          const fitG = el("button", "canvas-node-open mono", "Sığdır");
          fitG.type = "button";
          fitG.title = "Grubu içindeki kartlara göre boyutlandır";
          fitG.addEventListener("pointerdown", (e) => e.stopPropagation());
          fitG.addEventListener("click", () => fitGroupToChildren(node));
          gActions.appendChild(fitG);
        }
        head.appendChild(gActions);
      } else if (node.type === "file") {
        head.appendChild(el("span", "canvas-node-badge mono", "NOT"));
        const openBtn = el("button", "canvas-node-open mono", "Aç ↗");
        openBtn.type = "button";
        openBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
        openBtn.addEventListener("click", () => {
          if (node.file) callbacks.onOpenNote?.(node.file);
        });
        head.appendChild(openBtn);
      } else if (node.type === "link") {
        const safeUrl = isSafeWebUrl(node.url);
        const badge = el("span", `canvas-node-badge mono${safeUrl ? " is-link" : " is-danger"}`, safeUrl ? "BAĞLANTI" : "ENGEL");
        head.appendChild(badge);
        if (safeUrl) {
          const openBtn = el("button", "canvas-node-open mono", "Aç ↗");
          openBtn.type = "button";
          openBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
          openBtn.addEventListener("click", () => {
            window.open(safeUrl, "_blank", "noopener,noreferrer");
          });
          head.appendChild(openBtn);
        }
      } else {
        head.appendChild(el("span", "canvas-node-grip", "⋯"));
      }
      card.appendChild(head);

      // İçerik
      if (node.type === "group") {
        const gBody = el("div", "canvas-group-body");
        if (childrenOfGroup(node).length === 0) {
          gBody.appendChild(el("span", "canvas-group-empty mono", "Kartları buraya sürükleyin veya çift tıklayıp ekleyin"));
        }
        gBody.addEventListener("dblclick", (e) => {
          e.stopPropagation();
          const pt = clientToWorld(e.clientX, e.clientY);
          addTextCardAt(Math.round(pt.x - 130), Math.round(pt.y - 70));
        });
        card.appendChild(gBody);
      } else if (node.type === "text") {
        if (editingTextNodeId === node.id) {
          const ta = document.createElement("textarea");
          ta.className = "canvas-node-text";
          ta.value = node.text || "";
          ta.placeholder = "Not yazın… (Markdown destekli)";
          ta.setAttribute("aria-label", "Harita kartı metni");
          ta.addEventListener("pointerdown", (e) => {
            e.stopPropagation();
            if (!selectedNodeIds.has(node.id) || selectedNodeIds.size > 1) {
              selectedNodeIds.clear();
              selectedNodeIds.add(node.id);
              selectedEdgeId = null;
              syncSelectionClasses();
            }
          });
          ta.addEventListener("input", () => {
            pushUndoDebounced(`text:${node.id}`);
            node.text = ta.value;
            autoSizeCardTextarea(ta, node);
            notify();
          });
          ta.addEventListener("keydown", (e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              ta.blur();
            }
          });
          ta.addEventListener("blur", () => {
            resetTextUndoDebounce();
            if (editingTextNodeId === node.id) {
              editingTextNodeId = null;
              const preview = buildCardMarkdownPreview(node.text || "");
              preview.addEventListener("dblclick", (ev) => {
                ev.stopPropagation();
                enterTextEditMode(node.id);
              });
              ta.replaceWith(preview);
              requestAnimationFrame(() => {
                syncNodeOverflow(card, node);
                syncExpandedClasses();
              });
            }
          });
          card.appendChild(ta);
          requestAnimationFrame(() => autoSizeCardTextarea(ta, node));
        } else {
          const preview = buildCardMarkdownPreview(node.text || "");
          preview.addEventListener("dblclick", (e) => {
            e.stopPropagation();
            enterTextEditMode(node.id);
          });
          card.appendChild(preview);
        }

        const moreBtn = el("button", "canvas-node-more", "⋯");
        moreBtn.type = "button";
        moreBtn.title = "Tüm içeriği göster";
        moreBtn.setAttribute("aria-label", "Kart içeriğinin tamamını göster");
        moreBtn.addEventListener("pointerdown", (e) => {
          e.stopPropagation();
          e.preventDefault();
        });
        moreBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          selectedNodeIds.clear();
          selectedNodeIds.add(node.id);
          selectedEdgeId = null;
          expandedNodeId = node.id;
          syncSelectionClasses();
        });
        card.appendChild(moreBtn);
      } else if (node.type === "file") {
        const body = el("div", "canvas-node-file-body");
        const title = String(node.file || "").split("/").pop()?.replace(/\.md$/i, "") || "Not";
        body.appendChild(el("strong", "canvas-node-file-title", title));
        body.appendChild(el("span", "canvas-node-file-path mono", node.file || ""));
        body.addEventListener("dblclick", (e) => {
          e.stopPropagation();
          if (node.file) callbacks.onOpenNote?.(node.file);
        });
        card.appendChild(body);
      } else if (node.type === "link") {
        const safeUrl = isSafeWebUrl(node.url);
        const body = el("div", `canvas-node-link-body${safeUrl ? "" : " is-unsafe"}`);
        if (safeUrl) {
          let host = safeUrl;
          try { host = new URL(safeUrl).hostname.replace(/^www\./, ""); } catch (_) { /* yok */ }
          body.appendChild(el("strong", "canvas-node-link-host", host));
          body.appendChild(el("span", "canvas-node-link-url mono", safeUrl));
          body.title = safeUrl;
          body.addEventListener("dblclick", (e) => {
            e.stopPropagation();
            window.open(safeUrl, "_blank", "noopener,noreferrer");
          });
        } else {
          body.appendChild(el("strong", "canvas-node-link-host", "Güvensiz bağlantı engellendi"));
          body.appendChild(el("span", "canvas-node-link-url mono", "Yalnızca http:// ve https:// desteklenir"));
        }
        card.appendChild(body);
      }

      // 4 bağlantı noktası (port) — gruplar dahil tüm düğümler oklarla bağlanabilir
      for (const side of ["top", "right", "bottom", "left"]) {
        const port = el("button", `canvas-port canvas-port-${side}`);
        port.type = "button";
        port.dataset.portSide = side;
        port.title = "Bağlantı çek";
        port.setAttribute("aria-label", "Başka karta veya gruba ok ile bağla");
        port.addEventListener("pointerdown", (e) => {
          e.stopPropagation();
          e.preventDefault();
          startConnect(node, side, e);
        });
        card.appendChild(port);
      }

      // Sağ alt boyutlandırma tutamacı
      const resizeHandle = el("div", "canvas-resize-handle");
      resizeHandle.title = "Boyutlandır";
      resizeHandle.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
        e.preventDefault();
        pushUndo();
        selectedNodeIds.clear();
        selectedNodeIds.add(node.id);
        selectedEdgeId = null;
        if (expandedNodeId === node.id) expandedNodeId = null;
        syncSelectionClasses();
        dragging = {
          kind: "resize",
          node,
          cardEl: card,
          startX: e.clientX,
          startY: e.clientY,
          origW: node.width,
          origH: node.height,
        };
      });
      card.appendChild(resizeHandle);

      // Kart / Grup taşıma (çoklu seçim ve grup içindeki tüm kartlar birlikte hareket eder)
      card.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        const wasAlreadyOnlySelected = selectedNodeIds.size === 1 && selectedNodeIds.has(node.id);
        if (e.shiftKey) {
          if (selectedNodeIds.has(node.id)) selectedNodeIds.delete(node.id);
          else selectedNodeIds.add(node.id);
          selectedEdgeId = null;
          syncSelectionClasses();
          return;
        }
        if (!selectedNodeIds.has(node.id)) {
          selectedNodeIds.clear();
          selectedNodeIds.add(node.id);
        }
        selectedEdgeId = null;
        syncSelectionClasses();

        // Çoklu seçim veya grup üyelerini tekilleştirerek topla
        const dragMap = new Map();
        const addMember = (n) => {
          if (!n || dragMap.has(n.id)) return;
          const elCard = nodesLayer.querySelector(`.canvas-node[data-node-id="${n.id}"]`);
          dragMap.set(n.id, { node: n, cardEl: elCard, origX: n.x, origY: n.y });
        };
        for (const sid of selectedNodeIds) {
          const sn = data.nodes.find((x) => x.id === sid);
          if (!sn) continue;
          addMember(sn);
          if (sn.type === "group") {
            for (const kid of childrenOfGroup(sn)) addMember(kid);
          }
        }
        if (!dragMap.has(node.id)) addMember(node);

        const members = [...dragMap.values()].filter((m) => m.node.id !== node.id);
        const movedIds = new Set(dragMap.keys());
        pushUndo();
        dragging = {
          kind: "node",
          node,
          cardEl: card,
          members,
          movedIds,
          startX: e.clientX,
          startY: e.clientY,
          origX: node.x,
          origY: node.y,
          moved: false,
          wasAlreadyOnlySelected,
          clickedPreview: node.type === "text" && editingTextNodeId !== node.id && !!e.target?.closest?.(".canvas-node-md-preview"),
        };
      });

      nodesLayer.appendChild(card);
    }
    requestAnimationFrame(syncAllNodeOverflows);
  }

  function autoSizeCardTextarea(ta, node) {
    if (!ta || !node) return;
    const minH = Math.max(40, (node.height || 140) - 30);
    ta.style.height = "auto";
    ta.style.height = `${Math.min(500, Math.max(minH, ta.scrollHeight))}px`;
  }

  function syncNodeOverflow(cardEl, node) {
    if (!cardEl || !node || node.type !== "text") return;
    const preview = cardEl.querySelector(".canvas-node-md-preview");
    if (!preview) {
      cardEl.classList.remove("is-overflowing");
      return;
    }
    const headEl = cardEl.querySelector(".canvas-node-head");
    const availH = Math.max(20, (node.height || 140) - (headEl?.offsetHeight || 24) - 4);
    const overflowing = preview.scrollHeight > availH + 2;
    cardEl.classList.toggle("is-overflowing", overflowing);
    if (!overflowing && expandedNodeId === node.id) {
      expandedNodeId = null;
      cardEl.classList.remove("is-expanded");
    }
  }

  function syncAllNodeOverflows() {
    if (!nodesLayer) return;
    const byId = new Map(data.nodes.map((n) => [n.id, n]));
    for (const cardEl of nodesLayer.querySelectorAll(".canvas-node.canvas-node-text")) {
      const node = byId.get(cardEl.dataset.nodeId);
      if (node) syncNodeOverflow(cardEl, node);
    }
    syncExpandedClasses();
  }

  function syncExpandedClasses() {
    if (!nodesLayer) return;
    for (const elNode of nodesLayer.querySelectorAll(".canvas-node")) {
      const id = elNode.dataset.nodeId;
      const shouldExpand = id === editingTextNodeId || (id === expandedNodeId && elNode.classList.contains("is-overflowing"));
      elNode.classList.toggle("is-expanded", shouldExpand);
    }
  }

  function enterTextEditMode(nodeId) {
    editingTextNodeId = nodeId;
    expandedNodeId = nodeId;
    selectedNodeIds.clear();
    selectedNodeIds.add(nodeId);
    selectedEdgeId = null;
    renderNodes();
    syncEdgeSelectionClasses();
    updateMeta();
    const ta = nodesLayer.querySelector(`.canvas-node[data-node-id="${nodeId}"] textarea`);
    if (ta) {
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    }
  }

  function syncSelectionClasses() {
    if (expandedNodeId && (!selectedNodeIds.has(expandedNodeId) || selectedNodeIds.size !== 1)) {
      expandedNodeId = null;
    }
    for (const elNode of nodesLayer.querySelectorAll(".canvas-node")) {
      elNode.classList.toggle("is-selected", selectedNodeIds.has(elNode.dataset.nodeId));
    }
    syncExpandedClasses();
    syncEdgeSelectionClasses();
    updateMeta();
  }

  function renderAll() {
    renderNodes();
    renderEdges();
    applyTransform();
    updateMeta();
  }

  function startConnect(fromNode, fromSide, e) {
    const start = sideAnchor(fromNode, fromSide);
    const pathEl = document.createElementNS(SVG_NS, "path");
    pathEl.setAttribute("fill", "none");
    pathEl.setAttribute("marker-end", "url(#canvas-arrow-active)");
    pathEl.classList.add("canvas-edge-path", "is-preview");
    tempEdgeEl = pathEl;
    edgesSvg.appendChild(tempEdgeEl);
    dragging = {
      kind: "connect",
      fromNode,
      fromSide,
      start,
    };
    const pt = clientToWorld(e.clientX, e.clientY);
    const { d } = bezierPath(start, { x: pt.x, y: pt.y, dx: -start.dx, dy: -start.dy });
    tempEdgeEl.setAttribute("d", d);
  }

  async function promptEditEdgeLabel(edge) {
    if (!callbacks.prompt) return;
    const val = await callbacks.prompt({
      title: "Bağlantı etiketi",
      message: "Ok üzerinde görünecek kısa etiketi yazın (kaldırmak için boş bırakın).",
      placeholder: "örn. destekler, neden olur, sonraki adım",
      defaultValue: edge.label || "",
      confirmLabel: "Kaydet",
    });
    if (val === null) return;
    pushUndo();
    const trimmed = val.trim();
    if (trimmed) edge.label = trimmed;
    else delete edge.label;
    renderEdges();
    notify();
  }

  viewport?.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 && e.button !== 1) return;
    selectedEdgeId = null;
    if (e.button === 0 && e.shiftKey) {
      e.preventDefault();
      selectedNodeIds.clear();
      syncSelectionClasses();
      const rect = viewport.getBoundingClientRect();
      if (marqueeEl) {
        marqueeEl.hidden = false;
        marqueeEl.style.left = `${e.clientX - rect.left}px`;
        marqueeEl.style.top = `${e.clientY - rect.top}px`;
        marqueeEl.style.width = "0px";
        marqueeEl.style.height = "0px";
      }
      dragging = {
        kind: "marquee",
        startX: e.clientX,
        startY: e.clientY,
      };
      return;
    }
    selectedNodeIds.clear();
    syncSelectionClasses();
    dragging = {
      kind: "pan",
      startX: e.clientX,
      startY: e.clientY,
      origTx: tx,
      origTy: ty,
    };
    viewport.classList.add("is-panning");
  });

  viewport?.addEventListener("dblclick", (e) => {
    if (e.target !== viewport && e.target !== world && e.target !== edgesSvg && e.target !== nodesLayer) return;
    const pt = clientToWorld(e.clientX, e.clientY);
    addTextCardAt(Math.round(pt.x - 130), Math.round(pt.y - 70));
  });

  viewport?.addEventListener("wheel", (e) => {
    e.preventDefault();
    const rect = viewport.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    const next = Math.max(0.25, Math.min(2.5, scale * factor));
    const ratio = next / scale;
    tx = mx - (mx - tx) * ratio;
    ty = my - (my - ty) * ratio;
    scale = next;
    applyTransform();
  }, { passive: false });

  window.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    if (dragging.kind === "marquee" && viewport) {
      const rect = viewport.getBoundingClientRect();
      const x1 = Math.min(dragging.startX, e.clientX);
      const y1 = Math.min(dragging.startY, e.clientY);
      const x2 = Math.max(dragging.startX, e.clientX);
      const y2 = Math.max(dragging.startY, e.clientY);
      if (marqueeEl) {
        marqueeEl.style.left = `${x1 - rect.left}px`;
        marqueeEl.style.top = `${y1 - rect.top}px`;
        marqueeEl.style.width = `${x2 - x1}px`;
        marqueeEl.style.height = `${y2 - y1}px`;
      }
      const w1 = clientToWorld(x1, y1);
      const w2 = clientToWorld(x2, y2);
      selectedNodeIds.clear();
      for (const n of data.nodes) {
        const nw = n.width || 260;
        const nh = n.height || 140;
        const intersects = !(n.x + nw < w1.x || n.x > w2.x || n.y + nh < w1.y || n.y > w2.y);
        if (intersects) selectedNodeIds.add(n.id);
      }
      syncSelectionClasses();
      return;
    }
    if (dragging.kind === "pan") {
      tx = dragging.origTx + (e.clientX - dragging.startX);
      ty = dragging.origTy + (e.clientY - dragging.startY);
      applyTransform();
      return;
    }
    if (dragging.kind === "node") {
      const dx = (e.clientX - dragging.startX) / scale;
      const dy = (e.clientY - dragging.startY) / scale;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) dragging.moved = true;
      dragging.node.x = Math.round(dragging.origX + dx);
      dragging.node.y = Math.round(dragging.origY + dy);
      dragging.cardEl.style.left = `${dragging.node.x}px`;
      dragging.cardEl.style.top = `${dragging.node.y}px`;
      if (dragging.members && dragging.members.length) {
        for (const m of dragging.members) {
          m.node.x = Math.round(m.origX + dx);
          m.node.y = Math.round(m.origY + dy);
          if (m.cardEl) {
            m.cardEl.style.left = `${m.node.x}px`;
            m.cardEl.style.top = `${m.node.y}px`;
          }
        }
      } else if (dragging.node.type !== "group") {
        // Kart bir grubun üstüne gelince hedef grubu vurgula
        const cx = dragging.node.x + (dragging.node.width || 260) / 2;
        const cy = dragging.node.y + (dragging.node.height || 140) / 2;
        for (const gEl of nodesLayer.querySelectorAll(".canvas-node-group")) {
          const gNode = data.nodes.find((x) => x.id === gEl.dataset.nodeId);
          const inside = gNode && cx >= gNode.x && cx <= gNode.x + gNode.width && cy >= gNode.y && cy <= gNode.y + gNode.height;
          gEl.classList.toggle("is-drop-target", !!inside);
        }
      }
      updateEdgesForNodes(dragging.movedIds);
      return;
    }
    if (dragging.kind === "resize") {
      const dx = (e.clientX - dragging.startX) / scale;
      const dy = (e.clientY - dragging.startY) / scale;
      dragging.node.width = Math.max(150, Math.round(dragging.origW + dx));
      dragging.node.height = Math.max(80, Math.round(dragging.origH + dy));
      dragging.cardEl.style.width = `${dragging.node.width}px`;
      dragging.cardEl.style.height = `${dragging.node.height}px`;
      dragging.cardEl.style.minHeight = `${dragging.node.height}px`;
      syncNodeOverflow(dragging.cardEl, dragging.node);
      updateEdgesForNodes(new Set([dragging.node.id]));
      return;
    }
    if (dragging.kind === "connect" && tempEdgeEl) {
      const pt = clientToWorld(e.clientX, e.clientY);
      const { d } = bezierPath(dragging.start, {
        x: pt.x, y: pt.y, dx: -dragging.start.dx, dy: -dragging.start.dy,
      });
      tempEdgeEl.setAttribute("d", d);
    }
  });

  window.addEventListener("pointerup", (e) => {
    if (!dragging) return;
    const d = dragging;
    dragging = null;
    viewport?.classList.remove("is-panning");

    if (d.kind === "marquee") {
      if (marqueeEl) marqueeEl.hidden = true;
      return;
    }
    if (d.kind === "node") {
      for (const gEl of nodesLayer.querySelectorAll(".canvas-node-group.is-drop-target")) {
        gEl.classList.remove("is-drop-target");
      }
      if (d.moved) {
        renderNodes();
        renderEdges();
        notify();
      } else {
        undoStack.pop();
        if (d.clickedPreview) {
          const isOver = d.cardEl?.classList.contains("is-overflowing");
          if (isOver && expandedNodeId !== d.node.id) {
            expandedNodeId = d.node.id;
            syncExpandedClasses();
          } else if (d.wasAlreadyOnlySelected) {
            enterTextEditMode(d.node.id);
          }
        }
      }
      return;
    }
    if (d.kind === "resize") {
      renderNodes();
      renderEdges();
      notify();
      return;
    }
    if (d.kind === "connect") {
      if (tempEdgeEl) { tempEdgeEl.remove(); tempEdgeEl = null; }
      const targetEl = document.elementFromPoint(e.clientX, e.clientY);
      const portEl = targetEl?.closest?.(".canvas-port");
      const nodeEl = targetEl?.closest?.(".canvas-node");
      const toId = nodeEl?.dataset?.nodeId;
      if (toId && toId !== d.fromNode.id) {
        const toNode = data.nodes.find((n) => n.id === toId);
        if (toNode) {
          const toSide = portEl?.dataset?.portSide || autoSides(d.fromNode, toNode).toSide;
          const dup = data.edges.some((ed) => ed.fromNode === d.fromNode.id && ed.toNode === toId);
          if (!dup) {
            pushUndo();
            const newEdge = {
              id: uid("e"),
              fromNode: d.fromNode.id,
              fromSide: d.fromSide,
              toNode: toId,
              toSide,
            };
            data.edges.push(newEdge);
            selectedEdgeId = newEdge.id;
            selectedNodeIds.clear();
            renderAll();
            notify();
          }
        }
      }
    }
  });

  function addTextCardAt(x, y, { skipUndo = false } = {}) {
    if (!skipUndo) pushUndo();
    const node = {
      id: uid("n"),
      type: "text",
      x: Math.round(x),
      y: Math.round(y),
      width: 260,
      height: 140,
      text: "",
    };
    data.nodes.push(node);
    selectedNodeIds.clear();
    selectedNodeIds.add(node.id);
    selectedEdgeId = null;
    editingTextNodeId = node.id;
    renderAll();
    notify();
    const ta = nodesLayer.querySelector(`.canvas-node[data-node-id="${node.id}"] textarea`);
    ta?.focus();
  }

  function addGroupAt(x, y) {
    pushUndo();
    const node = {
      id: uid("g"),
      type: "group",
      x: Math.round(x),
      y: Math.round(y),
      width: 420,
      height: 280,
      label: "Yeni Grup",
    };
    data.nodes.push(node);
    selectedNodeIds.clear();
    selectedNodeIds.add(node.id);
    selectedEdgeId = null;
    editingTextNodeId = null;
    renderAll();
    notify();
  }

  function addFileCard(notePath) {
    if (!notePath) return;
    const c = viewportCenterWorld();
    const offset = (data.nodes.length % 5) * 24;
    pushUndo();
    const node = {
      id: uid("f"),
      type: "file",
      file: notePath,
      x: Math.round(c.x - 130 + offset),
      y: Math.round(c.y - 60 + offset),
      width: 260,
      height: 112,
    };
    data.nodes.push(node);
    selectedNodeIds.clear();
    selectedNodeIds.add(node.id);
    selectedEdgeId = null;
    editingTextNodeId = null;
    renderAll();
    notify();
  }

  async function addLinkCardPrompt() {
    let raw = null;
    if (callbacks.prompt) {
      raw = await callbacks.prompt({
        title: "Web bağlantısı ekle",
        message: "Kart olarak eklenecek http:// veya https:// bağlantısını girin.",
        placeholder: "https://ornek.com",
        defaultValue: "",
        confirmLabel: "Ekle",
      });
    } else if (typeof window !== "undefined" && typeof window.prompt === "function") {
      raw = window.prompt("Bağlantı URL'si (http:// veya https://):", "");
    }
    if (raw === null) return;
    const safeUrl = isSafeWebUrl(raw);
    if (!safeUrl) {
      callbacks.onToast?.("Yalnızca geçerli http:// veya https:// bağlantıları eklenebilir.", "error");
      return;
    }
    const c = viewportCenterWorld();
    const offset = (data.nodes.length % 5) * 24;
    pushUndo();
    const node = {
      id: uid("l"),
      type: "link",
      url: safeUrl,
      x: Math.round(c.x - 140 + offset),
      y: Math.round(c.y - 59 + offset),
      width: 280,
      height: 118,
    };
    data.nodes.push(node);
    selectedNodeIds.clear();
    selectedNodeIds.add(node.id);
    selectedEdgeId = null;
    editingTextNodeId = null;
    renderAll();
    notify();
  }

  function duplicateSelection() {
    if (!selectedNodeIds.size) return false;
    const toClone = data.nodes.filter((n) => selectedNodeIds.has(n.id));
    if (!toClone.length) return false;
    pushUndo();
    const idMap = new Map();
    const newIds = [];
    for (const orig of toClone) {
      const copy = cloneData(orig);
      const prefix = orig.type === "group" ? "g" : orig.type === "file" ? "f" : orig.type === "link" ? "l" : "n";
      copy.id = uid(prefix);
      copy.x = Math.round((orig.x || 0) + 28);
      copy.y = Math.round((orig.y || 0) + 28);
      idMap.set(orig.id, copy.id);
      data.nodes.push(copy);
      newIds.push(copy.id);
    }
    for (const ed of [...data.edges]) {
      if (idMap.has(ed.fromNode) && idMap.has(ed.toNode)) {
        const copyEdge = cloneData(ed);
        copyEdge.id = uid("e");
        copyEdge.fromNode = idMap.get(ed.fromNode);
        copyEdge.toNode = idMap.get(ed.toNode);
        data.edges.push(copyEdge);
      }
    }
    selectedNodeIds.clear();
    for (const id of newIds) selectedNodeIds.add(id);
    selectedEdgeId = null;
    editingTextNodeId = null;
    renderAll();
    notify();
    return true;
  }

  function deleteSelection() {
    if (selectedNodeIds.size > 0) {
      pushUndo();
      data.nodes = data.nodes.filter((n) => !selectedNodeIds.has(n.id));
      data.edges = data.edges.filter((ed) => !selectedNodeIds.has(ed.fromNode) && !selectedNodeIds.has(ed.toNode));
      selectedNodeIds.clear();
      editingTextNodeId = null;
      renderAll();
      notify();
      return true;
    }
    if (selectedEdgeId) {
      pushUndo();
      data.edges = data.edges.filter((ed) => ed.id !== selectedEdgeId);
      selectedEdgeId = null;
      renderAll();
      notify();
      return true;
    }
    return false;
  }

  function fitView() {
    if (!viewport) return;
    const rect = viewport.getBoundingClientRect();
    if (!data.nodes.length) {
      scale = 1;
      tx = Math.round(rect.width / 2 - 200);
      ty = Math.round(rect.height / 2 - 120);
      applyTransform();
      return;
    }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of data.nodes) {
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + (n.width || 260));
      maxY = Math.max(maxY, n.y + (n.height || 140));
    }
    const pad = 72;
    const bw = Math.max(120, maxX - minX);
    const bh = Math.max(120, maxY - minY);
    const s = Math.min(1.25, Math.max(0.3, Math.min((rect.width - pad * 2) / bw, (rect.height - pad * 2) / bh)));
    scale = s;
    tx = Math.round((rect.width - bw * s) / 2 - minX * s);
    ty = Math.round((rect.height - bh * s) / 2 - minY * s);
    applyTransform();
  }

  function undo() {
    if (!undoStack.length) return false;
    redoStack.push(cloneData(data));
    data = undoStack.pop();
    selectedNodeIds.clear();
    selectedEdgeId = null;
    editingTextNodeId = null;
    renderAll();
    notify();
    return true;
  }

  function redo() {
    if (!redoStack.length) return false;
    undoStack.push(cloneData(data));
    data = redoStack.pop();
    selectedNodeIds.clear();
    selectedEdgeId = null;
    editingTextNodeId = null;
    renderAll();
    notify();
    return true;
  }

  addCardBtn?.addEventListener("click", () => {
    const c = viewportCenterWorld();
    const jitter = (data.nodes.length % 6) * 20;
    addTextCardAt(c.x - 130 + jitter, c.y - 70 + jitter);
  });

  addGroupBtn?.addEventListener("click", () => {
    const c = viewportCenterWorld();
    addGroupAt(c.x - 210, c.y - 140);
  });

  addLinkBtn?.addEventListener("click", () => {
    void addLinkCardPrompt();
  });

  addNoteBtn?.addEventListener("click", () => {
    callbacks.onPickNote?.((notePath) => addFileCard(notePath));
  });

  exportMdBtn?.addEventListener("click", () => {
    const title = (titleInput?.value || "").trim() || "Tuval Taslağı";
    const md = canvasToMarkdown(data, title);
    if (callbacks.onExportMarkdown) {
      callbacks.onExportMarkdown(title, md);
      return;
    }
    // Geri dönüş: kanca bağlı değilse .md taslak indir
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const safeName = title.replace(/[^a-zA-Z0-9çğıöşüÇĞİÖŞÜ _-]+/g, "_").trim() || "tuval";
    a.href = url;
    a.download = `${safeName}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  graphBtn?.addEventListener("click", () => {
    callbacks.onOpenGraph?.();
  });

  fitBtn?.addEventListener("click", fitView);
  zoomInBtn?.addEventListener("click", () => {
    scale = Math.min(2.5, Math.round((scale + 0.15) * 100) / 100);
    applyTransform();
  });
  zoomOutBtn?.addEventListener("click", () => {
    scale = Math.max(0.25, Math.round((scale - 0.15) * 100) / 100);
    applyTransform();
  });
  deleteSelBtn?.addEventListener("click", deleteSelection);
  edgeLabelBtn?.addEventListener("click", () => {
    const edge = selectedEdgeId ? data.edges.find((ed) => ed.id === selectedEdgeId) : null;
    if (edge) void promptEditEdgeLabel(edge);
  });
  edgeArrowsBtn?.addEventListener("click", () => {
    const edge = selectedEdgeId ? data.edges.find((ed) => ed.id === selectedEdgeId) : null;
    if (!edge) return;
    pushUndo();
    const cur = edgeArrowModeOf(edge);
    if (cur === "single") {
      edge.fromEnd = "arrow";
      edge.toEnd = "arrow";
    } else if (cur === "both") {
      edge.fromEnd = "none";
      edge.toEnd = "none";
    } else {
      delete edge.fromEnd;
      delete edge.toEnd;
    }
    const entry = edgeDomMap.get(edge.id);
    if (entry) applyEdgeAppearance(entry.visPath, edge, true);
    notify();
  });

  titleInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); titleInput.blur(); }
  });
  titleInput?.addEventListener("blur", () => {
    callbacks.onRename?.(titleInput.value);
  });

  document.addEventListener("keydown", (e) => {
    if (root.hidden) return;
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || document.activeElement?.isContentEditable) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "d") {
      if (duplicateSelection()) e.preventDefault();
      return;
    }
    if (mod && e.key.toLowerCase() === "z" && !e.shiftKey) {
      if (undo()) e.preventDefault();
      return;
    }
    if (mod && (e.key.toLowerCase() === "y" || (e.key.toLowerCase() === "z" && e.shiftKey))) {
      if (redo()) e.preventDefault();
      return;
    }
    if (e.key === "Escape") {
      if (expandedNodeId) {
        expandedNodeId = null;
        syncExpandedClasses();
        e.preventDefault();
      }
      return;
    }
    if (e.key === "Delete" || e.key === "Backspace") {
      if (deleteSelection()) e.preventDefault();
    }
  });

  return {
    setCanvas({ title, data: incoming }, { fit = true } = {}) {
      resetTextUndoDebounce();
      data = cloneData(incoming && typeof incoming === "object" ? incoming : { nodes: [], edges: [] });
      if (!Array.isArray(data.nodes)) data.nodes = [];
      if (!Array.isArray(data.edges)) data.edges = [];
      undoStack = [];
      redoStack = [];
      selectedNodeIds.clear();
      selectedEdgeId = null;
      editingTextNodeId = null;
      expandedNodeId = null;
      if (titleInput) titleInput.value = title || "";
      renderAll();
      if (fit) requestAnimationFrame(fitView);
    },
    getData() {
      return cloneData(data);
    },
    addFileCard,
    fitView,
  };
}

// ---------------------------------------------------------------- Bağlantı Haritası (Obsidian Tarzı Graph View)

function foldGraphTr(str) {
  return String(str || "")
    .toLocaleLowerCase("tr-TR")
    .replace(/[ı]/g, "i")
    .replace(/\u0307/g, "")
    .trim();
}

// Hızlı O(N log N) Barnes-Hut Quadtree itme kuvveti (650+ notta akıcı 60 FPS)
function buildQuadtree(nodes) {
  if (!nodes.length) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of nodes) {
    if (n.x < minX) minX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.x > maxX) maxX = n.x;
    if (n.y > maxY) maxY = n.y;
  }
  const size = Math.max(maxX - minX, maxY - minY, 100) + 20;
  const root = { x: minX - 10, y: minY - 10, s: size, mass: 0, cx: 0, cy: 0, body: null, kids: null };

  function insert(cell, node, depth) {
    if (cell.mass === 0) {
      cell.body = node;
      cell.mass = 1;
      cell.cx = node.x;
      cell.cy = node.y;
      return;
    }
    if (depth > 16) {
      const m = cell.mass + 1;
      cell.cx = (cell.cx * cell.mass + node.x) / m;
      cell.cy = (cell.cy * cell.mass + node.y) / m;
      cell.mass = m;
      return;
    }
    if (!cell.kids) {
      const hs = cell.s / 2;
      cell.kids = [
        { x: cell.x, y: cell.y, s: hs, mass: 0, cx: 0, cy: 0, body: null, kids: null },
        { x: cell.x + hs, y: cell.y, s: hs, mass: 0, cx: 0, cy: 0, body: null, kids: null },
        { x: cell.x, y: cell.y + hs, s: hs, mass: 0, cx: 0, cy: 0, body: null, kids: null },
        { x: cell.x + hs, y: cell.y + hs, s: hs, mass: 0, cx: 0, cy: 0, body: null, kids: null },
      ];
      const prev = cell.body;
      cell.body = null;
      if (prev) insertIntoChild(cell, prev, depth + 1);
    }
    insertIntoChild(cell, node, depth + 1);
    const m = cell.mass + 1;
    cell.cx = (cell.cx * cell.mass + node.x) / m;
    cell.cy = (cell.cy * cell.mass + node.y) / m;
    cell.mass = m;
  }

  function insertIntoChild(cell, node, depth) {
    const midX = cell.x + cell.s / 2;
    const midY = cell.y + cell.s / 2;
    const idx = (node.x >= midX ? 1 : 0) + (node.y >= midY ? 2 : 0);
    insert(cell.kids[idx], node, depth);
  }

  for (const n of nodes) insert(root, n, 0);
  return root;
}

function applyBarnesHutRepulsion(cell, node, strength, theta = 0.85) {
  if (!cell || cell.mass === 0) return;
  if (cell.body === node) return;
  const dx = cell.cx - node.x;
  const dy = cell.cy - node.y;
  const distSq = dx * dx + dy * dy + 25;
  const dist = Math.sqrt(distSq);
  if (!cell.kids || (cell.s / dist) < theta) {
    const force = (strength * cell.mass) / distSq;
    node.vx -= (dx / dist) * force;
    node.vy -= (dy / dist) * force;
    return;
  }
  for (let i = 0; i < 4; i += 1) {
    if (cell.kids[i].mass > 0) applyBarnesHutRepulsion(cell.kids[i], node, strength, theta);
  }
}

export function createGraphModal({ modalEl, fetchGraph, onOpenNote }) {
  if (!modalEl) return null;
  const canvas = modalEl.querySelector("#graph-canvas");
  const closeBtn = modalEl.querySelector("#graph-close");
  const resetBtn = modalEl.querySelector("#graph-reset-btn");
  const orphansBtn = modalEl.querySelector("#graph-orphans-btn");
  const labelsBtn = modalEl.querySelector("#graph-labels-btn");
  const searchInput = modalEl.querySelector("#graph-search");
  const statsEl = modalEl.querySelector("#graph-stats");
  const ctx = canvas?.getContext("2d");

  let allNodes = [];
  let allEdges = [];
  let nodes = [];
  let edges = [];
  let adjMap = new Map();
  let rafId = null;
  let hovered = null;
  let dragged = null;
  let panX = 0;
  let panY = 0;
  let zoom = 1;
  let panning = null;
  let moved = false;
  let alpha = 1;
  let sleeping = false;
  let showOrphans = true;
  let labelMode = "auto"; // auto | off | on
  let searchQuery = "";

  const CLUSTER_PALETTE = [
    "#38bdf8", // gök mavisi
    "#a78bfa", // lavanta mor
    "#34d399", // zümrüt yeşil
    "#fbbf24", // amber sarı
    "#fb7185", // gül pembe
    "#60a5fa", // parlak mavi
    "#2dd4bf", // turkuaz
    "#f97316", // turuncu
  ];

  function isDarkTheme() {
    const t = document.documentElement.dataset.theme || "light";
    return !["light", "sepia"].includes(t);
  }

  function themeColors() {
    const cs = getComputedStyle(document.documentElement);
    const dark = isDarkTheme();
    return {
      dark,
      bg: cs.getPropertyValue("--paper").trim() || (dark ? "#0f172a" : "#ffffff"),
      accent: cs.getPropertyValue("--accent").trim() || "#38bdf8",
      ink: cs.getPropertyValue("--ink").trim() || (dark ? "#f8fafc" : "#0f172a"),
      ink2: cs.getPropertyValue("--ink-2").trim() || (dark ? "#cbd5e1" : "#475569"),
      edgeColor: dark ? "rgba(186, 214, 248, 0.44)" : "rgba(30, 41, 59, 0.30)",
      orphanColor: dark ? "rgba(148, 163, 184, 0.62)" : "rgba(100, 116, 139, 0.58)",
    };
  }

  function resize() {
    if (!canvas) return;
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(300, Math.round(rect.width * dpr));
    canvas.height = Math.max(240, Math.round(rect.height * dpr));
    canvas.style.width = `${rect.width}px`;
    canvas.style.height = `${rect.height}px`;
    ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function screenToWorld(sx, sy) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (sx - rect.left - rect.width / 2 - panX) / zoom,
      y: (sy - rect.top - rect.height / 2 - panY) / zoom,
    };
  }

  function hitNode(wx, wy) {
    const pad = Math.max(4, 7 / zoom);
    for (let i = nodes.length - 1; i >= 0; i -= 1) {
      const n = nodes[i];
      if (Math.hypot(wx - n.x, wy - n.y) <= n.r + pad) return n;
    }
    return null;
  }

  function fitGraph() {
    if (!canvas || !nodes.length) {
      panX = 0; panY = 0; zoom = 1;
      return;
    }
    const rect = canvas.getBoundingClientRect();
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of nodes) {
      if (n.x < minX) minX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.x > maxX) maxX = n.x;
      if (n.y > maxY) maxY = n.y;
    }
    const bw = Math.max(120, maxX - minX);
    const bh = Math.max(120, maxY - minY);
    const pad = 76;
    zoom = Math.min(1.6, Math.max(0.14, Math.min((rect.width - pad * 2) / bw, (rect.height - pad * 2) / bh)));
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    panX = -cx * zoom;
    panY = -cy * zoom;
  }

  // Bağlı bileşenleri çakışmayan daire paketleme (circle packing) + BFS karahindiba halkalarıyla yerleştir
  function seedClusters(nodeList, edgeList) {
    const byId = new Map(nodeList.map((n) => [n.id, n]));
    const adj = new Map(nodeList.map((n) => [n.id, []]));
    for (const e of edgeList) {
      if (adj.has(e.source) && adj.has(e.target)) {
        adj.get(e.source).push(e.target);
        adj.get(e.target).push(e.source);
      }
    }
    adjMap = adj;

    // Klasör bazlı renk haritası
    const folderColorMap = new Map();
    let colorIdx = 0;
    function colorForNode(n, fallbackIdx) {
      const topFolder = String(n.folder || "").split("/").filter(Boolean)[0] || "";
      if (topFolder) {
        if (!folderColorMap.has(topFolder)) {
          folderColorMap.set(topFolder, CLUSTER_PALETTE[colorIdx % CLUSTER_PALETTE.length]);
          colorIdx += 1;
        }
        return folderColorMap.get(topFolder);
      }
      return CLUSTER_PALETTE[fallbackIdx % CLUSTER_PALETTE.length];
    }

    const visited = new Set();
    const clusters = [];
    const orphans = [];

    for (const n of nodeList) {
      if (visited.has(n.id)) continue;
      if ((adj.get(n.id)?.length || 0) === 0) {
        visited.add(n.id);
        orphans.push(n);
        continue;
      }
      const comp = [];
      const queue = [n.id];
      visited.add(n.id);
      while (queue.length) {
        const cur = queue.shift();
        comp.push(byId.get(cur));
        for (const nb of adj.get(cur) || []) {
          if (!visited.has(nb)) {
            visited.add(nb);
            queue.push(nb);
          }
        }
      }
      clusters.push(comp);
    }

    // Büyük kümeler merkeze yakın, çakışmayan dairesel paketleme
    clusters.sort((a, b) => b.length - a.length);
    const placed = []; // { cx, cy, R }
    const golden = Math.PI * (3 - Math.sqrt(5));

    clusters.forEach((comp, idx) => {
      comp.sort((a, b) => b.deg - a.deg);
      const R = Math.max(62, 44 + Math.sqrt(comp.length) * 32);

      let cx = 0, cy = 0;
      if (idx > 0) {
        let found = false;
        for (let step = 1; step < 600; step += 1) {
          const ang = step * 0.42;
          const rad = 36 + step * 6.5;
          const tx = Math.cos(ang) * rad;
          const ty = Math.sin(ang) * rad;
          const ok = placed.every((p) => Math.hypot(tx - p.cx, ty - p.cy) >= (R + p.R + 48));
          if (ok) { cx = tx; cy = ty; found = true; break; }
        }
        if (!found) {
          const a = idx * golden;
          cx = Math.cos(a) * (300 + idx * 90);
          cy = Math.sin(a) * (300 + idx * 90);
        }
      }
      placed.push({ cx, cy, R });

      // BFS halkaları: ana merkez ortada, 1. derece komşular düzgün çemberde, 2. derece dış halkada
      const rootNode = comp[0];
      const depthMap = new Map([[rootNode.id, 0]]);
      const rings = [[rootNode]];
      const q = [rootNode.id];
      while (q.length) {
        const cur = q.shift();
        const d = depthMap.get(cur);
        for (const nb of adj.get(cur) || []) {
          if (!depthMap.has(nb) && byId.has(nb)) {
            depthMap.set(nb, d + 1);
            if (!rings[d + 1]) rings[d + 1] = [];
            rings[d + 1].push(byId.get(nb));
            q.push(nb);
          }
        }
      }

      rings.forEach((ring, rIdx) => {
        if (!ring) return;
        const ringRad = rIdx === 0
          ? 0
          : Math.max(rIdx * 76, (ring.length * 22) / (Math.PI * 2));
        ring.forEach((node, i) => {
          const angle = (i / Math.max(1, ring.length)) * Math.PI * 2 + rIdx * 0.35;
          node.x = cx + Math.cos(angle) * ringRad;
          node.y = cy + Math.sin(angle) * ringRad;
          node.vx = 0;
          node.vy = 0;
          node.anchorX = cx;
          node.anchorY = cy;
          node.color = colorForNode(node, idx);
        });
      });
    });

    // Bağlı kümelerin dış yarıçapını bulup bağlantısızları hemen dışına düzenli 2-3 halkada diz
    let maxClusterDist = 140;
    for (const p of placed) {
      maxClusterDist = Math.max(maxClusterDist, Math.hypot(p.cx, p.cy) + p.R);
    }
    const orphanStart = maxClusterDist + 72;
    let remaining = orphans.slice();
    let ringIdx = 0;
    while (remaining.length) {
      const r = orphanStart + ringIdx * 34;
      const cap = Math.max(16, Math.floor((2 * Math.PI * r) / 28));
      const slice = remaining.splice(0, cap);
      slice.forEach((node, i) => {
        const a = (i / slice.length) * Math.PI * 2 + ringIdx * 0.15;
        node.x = Math.cos(a) * r;
        node.y = Math.sin(a) * r;
        node.vx = 0;
        node.vy = 0;
        node.anchorX = node.x;
        node.anchorY = node.y;
        node.color = null;
      });
      ringIdx += 1;
    }
  }

  function stepPhysics(dtAlpha = alpha) {
    if (dtAlpha < 0.005 && !dragged) return;
    const nLen = nodes.length;
    if (!nLen) return;

    const tree = buildQuadtree(nodes);
    const repStrength = nLen > 250 ? 1150 : 1550;

    for (let i = 0; i < nLen; i += 1) {
      const n = nodes[i];
      if (n === dragged) { n.vx = 0; n.vy = 0; continue; }
      // Bağlantısızlar yerini korusun (sadece bağlı düğümlere tam itme-çekme uygula)
      if (n.deg === 0) {
        n.vx += (n.anchorX - n.x) * 0.08 * dtAlpha;
        n.vy += (n.anchorY - n.y) * 0.08 * dtAlpha;
        continue;
      }
      applyBarnesHutRepulsion(tree, n, repStrength * dtAlpha, 0.82);
      // Küme merkezine hafif çekim (kümeler dağılmaz ve birbirinin üstüne binmez)
      n.vx += ((n.anchorX || 0) - n.x) * 0.012 * dtAlpha;
      n.vy += ((n.anchorY || 0) - n.y) * 0.012 * dtAlpha;
    }

    const byId = new Map(nodes.map((n) => [n.id, n]));
    for (const e of edges) {
      const a = byId.get(e.source);
      const b = byId.get(e.target);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy) || 0.5;
      // Ferah karahindiba uzunluğu: bağlı notlar asla yapışık durmaz
      const maxDeg = Math.max(a.deg, b.deg);
      const targetDist = Math.min(155, 68 + Math.sqrt(maxDeg) * 14);
      const stiffness = 0.065 * dtAlpha;
      const force = (dist - targetDist) * stiffness;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      if (a !== dragged) { a.vx += fx; a.vy += fy; }
      if (b !== dragged) { b.vx -= fx; b.vy -= fy; }
    }

    const damping = 0.76;
    const maxV = 24;
    for (const n of nodes) {
      if (n === dragged) continue;
      n.vx *= damping;
      n.vy *= damping;
      const speed = Math.hypot(n.vx, n.vy);
      if (speed > maxV) {
        n.vx = (n.vx / speed) * maxV;
        n.vy = (n.vy / speed) * maxV;
      }
      n.x += n.vx;
      n.y += n.vy;
    }

    if (!dragged) alpha *= 0.975;
  }

  function applyFilters({ reseed = false } = {}) {
    nodes = showOrphans ? allNodes : allNodes.filter((n) => n.deg > 0);
    const visibleIds = new Set(nodes.map((n) => n.id));
    edges = allEdges.filter((e) => visibleIds.has(e.source) && visibleIds.has(e.target));
    if (reseed) {
      seedClusters(nodes, edges);
      alpha = 1;
      for (let i = 0; i < 85; i += 1) {
        stepPhysics(Math.max(0.18, 1 - i / 100));
      }
      alpha = 0.28;
      fitGraph();
    }
    if (statsEl) {
      const hiddenCount = allNodes.length - nodes.length;
      const extra = hiddenCount > 0 ? ` (${hiddenCount} bağlantısız gizli)` : "";
      statsEl.textContent = `${nodes.length} not · ${edges.length} bağlantı${extra}`;
    }
    syncControlButtons();
  }

  function syncControlButtons() {
    if (orphansBtn) {
      orphansBtn.classList.toggle("is-active", showOrphans);
      orphansBtn.setAttribute("aria-pressed", showOrphans ? "true" : "false");
    }
    if (labelsBtn) {
      const txt = labelMode === "auto" ? "Etiket: Oto" : (labelMode === "on" ? "Etiket: Açık" : "Etiket: Kapalı");
      labelsBtn.textContent = txt;
      labelsBtn.classList.toggle("is-active", labelMode === "on");
    }
  }

  function drawLabel(n, text, alphaVal, isHighlight, c) {
    if (alphaVal <= 0.04) return;
    const fontSize = Math.max(9.5, Math.min(13.5, 11.5 / Math.pow(zoom, 0.72)));
    ctx.font = `${isHighlight ? 600 : 500} ${fontSize}px 'Public Sans', system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    const ty = n.y + n.r + (4 / Math.max(0.5, zoom));
    const label = text.length > 30 ? `${text.slice(0, 29)}…` : text;
    ctx.globalAlpha = alphaVal;
    ctx.lineWidth = 3 / Math.max(0.5, zoom);
    ctx.strokeStyle = c.bg;
    ctx.lineJoin = "round";
    ctx.strokeText(label, n.x, ty);
    ctx.fillStyle = isHighlight ? c.ink : c.ink2;
    ctx.fillText(label, n.x, ty);
  }

  function draw() {
    if (!ctx || !canvas) return;
    const rect = canvas.getBoundingClientRect();
    const w = rect.width;
    const h = rect.height;
    const c = themeColors();

    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.translate(w / 2 + panX, h / 2 + panY);
    ctx.scale(zoom, zoom);

    const byId = new Map(nodes.map((n) => [n.id, n]));
    const needle = foldGraphTr(searchQuery);
    const matchedIds = new Set();
    if (needle) {
      for (const n of nodes) {
        if (foldGraphTr(n.title).includes(needle) || foldGraphTr(n.path).includes(needle)) {
          matchedIds.add(n.id);
        }
      }
    }

    const focusSet = new Set();
    if (hovered) {
      focusSet.add(hovered.id);
      for (const nb of adjMap.get(hovered.id) || []) focusSet.add(nb);
    } else if (needle) {
      for (const id of matchedIds) focusSet.add(id);
    }
    const hasFocus = !!hovered || !!needle;

    // 1) Bağlantı çizgileri — ekranda her zaman net ve belirgin (>= 1px)
    const baseLineW = Math.max(1.05 / zoom, 1.1);
    for (const e of edges) {
      const a = byId.get(e.source);
      const b = byId.get(e.target);
      if (!a || !b) continue;
      const active = hovered
        ? (e.source === hovered.id || e.target === hovered.id)
        : (needle && matchedIds.has(e.source) && matchedIds.has(e.target));
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = active ? c.accent : c.edgeColor;
      ctx.globalAlpha = hasFocus ? (active ? 0.95 : 0.07) : 1;
      ctx.lineWidth = active ? Math.max(2 / zoom, 2.2) : baseLineW;
      ctx.stroke();
    }

    // 2) Düğümler — minimum ekran boyutu + klasör/küme rengi + merkez parıltısı
    for (const n of nodes) {
      const isHov = hovered && hovered.id === n.id;
      const isMatch = matchedIds.has(n.id);
      const isInFocus = focusSet.has(n.id);
      const dim = hasFocus && !isInFocus;

      const minScreenR = n.deg > 0 ? (3.4 / zoom) : (2.2 / zoom);
      const drawR = Math.max(n.r, minScreenR) * (isHov ? 1.28 : 1);
      const nodeColor = isHov || isMatch
        ? c.accent
        : (n.deg > 0 ? (n.color || c.accent) : c.orphanColor);

      // Büyük merkez düğümlere hafif parıltı halkası
      if (!dim && n.deg >= 6) {
        ctx.globalAlpha = 0.22;
        ctx.beginPath();
        ctx.arc(n.x, n.y, drawR + (4.5 / zoom), 0, Math.PI * 2);
        ctx.fillStyle = nodeColor;
        ctx.fill();
      }

      ctx.globalAlpha = dim ? 0.14 : (n.deg > 0 ? 0.96 : 0.72);
      ctx.beginPath();
      ctx.arc(n.x, n.y, drawR, 0, Math.PI * 2);
      ctx.fillStyle = nodeColor;
      ctx.fill();

      if (n.deg > 0 && !dim) {
        ctx.strokeStyle = c.dark ? "rgba(15, 23, 42, 0.75)" : "rgba(255, 255, 255, 0.85)";
        ctx.lineWidth = Math.max(1 / zoom, 0.9);
        ctx.stroke();
      }

      if (isHov || isMatch) {
        ctx.beginPath();
        ctx.arc(n.x, n.y, drawR + (4 / zoom), 0, Math.PI * 2);
        ctx.strokeStyle = c.accent;
        ctx.lineWidth = 2 / zoom;
        ctx.globalAlpha = 0.85;
        ctx.stroke();
      }
    }

    // 3) Akıllı Etiketler (Obsidian LOD: uzaktayken gizli, yakınlaştıkça veya üzerine gelince belirgin!)
    const autoFade = Math.max(0, Math.min(1, (zoom - 0.85) / 0.55));
    const showNeighborsLabels = hovered && focusSet.size <= 16;

    for (const n of nodes) {
      const isHov = hovered && hovered.id === n.id;
      const isMatch = matchedIds.has(n.id);
      if (isHov) continue; // hovered en son en üstte çizilir

      if (isMatch && matchedIds.size <= 24) {
        drawLabel(n, n.title, 0.95, true, c);
        continue;
      }
      if (showNeighborsLabels && focusSet.has(n.id)) {
        drawLabel(n, n.title, 0.9, false, c);
        continue;
      }
      if (hasFocus) continue;

      if (labelMode === "on") {
        drawLabel(n, n.title, 0.82, false, c);
      } else if (labelMode === "auto") {
        // Büyük merkez düğümler biraz daha erken, küçük yapraklar yakınlaşınca görünür
        const hubBoost = n.deg >= 10 ? 0.35 : (n.deg >= 5 ? 0.18 : 0);
        const a = Math.max(0, Math.min(0.88, autoFade + (zoom > 0.6 ? hubBoost * Math.min(1, (zoom - 0.55) / 0.4) : 0)));
        if (a > 0.08) drawLabel(n, n.title, a, n.deg >= 10, c);
      }
    }

    if (hovered) {
      drawLabel(hovered, hovered.title, 1, true, c);
    }

    ctx.restore();
    ctx.globalAlpha = 1;
  }

  function wake() {
    if (modalEl.hidden) return;
    sleeping = false;
    if (rafId === null) {
      rafId = requestAnimationFrame(loop);
    }
  }

  function loop() {
    rafId = null;
    if (modalEl.hidden) {
      sleeping = true;
      return;
    }
    if (alpha >= 0.005 || dragged || panning) {
      stepPhysics();
    }
    draw();
    if (alpha < 0.005 && !dragged && !panning) {
      sleeping = true;
      return;
    }
    rafId = requestAnimationFrame(loop);
  }

  canvas?.addEventListener("pointerdown", (e) => {
    const pt = screenToWorld(e.clientX, e.clientY);
    const hit = hitNode(pt.x, pt.y);
    moved = false;
    if (hit) {
      dragged = hit;
      alpha = Math.max(alpha, 0.22);
    } else {
      panning = { sx: e.clientX, sy: e.clientY, px: panX, py: panY };
    }
    wake();
  });

  canvas?.addEventListener("pointermove", (e) => {
    const pt = screenToWorld(e.clientX, e.clientY);
    if (dragged) {
      dragged.x = pt.x;
      dragged.y = pt.y;
      moved = true;
      alpha = Math.max(alpha, 0.18);
      wake();
      return;
    }
    if (panning) {
      panX = panning.px + (e.clientX - panning.sx);
      panY = panning.py + (e.clientY - panning.sy);
      moved = true;
      wake();
      return;
    }
    const nextHover = hitNode(pt.x, pt.y);
    if (nextHover !== hovered) {
      hovered = nextHover;
      canvas.style.cursor = hovered ? "pointer" : "grab";
      wake();
    } else {
      canvas.style.cursor = hovered ? "pointer" : "grab";
    }
  });

  window.addEventListener("pointerup", () => {
    if (dragged && !moved) {
      const path = dragged.path;
      close();
      onOpenNote?.(path);
      return;
    }
    const wasActive = !!dragged || !!panning;
    dragged = null;
    panning = null;
    if (wasActive && !modalEl.hidden) wake();
  });

  canvas?.addEventListener("wheel", (e) => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left - rect.width / 2;
    const my = e.clientY - rect.top - rect.height / 2;
    const factor = e.deltaY < 0 ? 1.14 : 0.88;
    const next = Math.max(0.12, Math.min(4.5, zoom * factor));
    const ratio = next / zoom;
    panX = mx - (mx - panX) * ratio;
    panY = my - (my - panY) * ratio;
    zoom = next;
    wake();
  }, { passive: false });

  function close() {
    modalEl.hidden = true;
    sleeping = true;
    dragged = null;
    panning = null;
    if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
  }

  closeBtn?.addEventListener("click", close);
  resetBtn?.addEventListener("click", () => {
    fitGraph();
    wake();
  });
  orphansBtn?.addEventListener("click", () => {
    showOrphans = !showOrphans;
    applyFilters({ reseed: false });
    fitGraph();
    wake();
  });
  labelsBtn?.addEventListener("click", () => {
    const order = ["auto", "off", "on"];
    labelMode = order[(order.indexOf(labelMode) + 1) % order.length];
    syncControlButtons();
    wake();
  });
  searchInput?.addEventListener("input", () => {
    searchQuery = searchInput.value || "";
    wake();
  });
  searchInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      const needle = foldGraphTr(searchQuery);
      if (!needle) return;
      const first = nodes.find((n) => foldGraphTr(n.title).includes(needle) || foldGraphTr(n.path).includes(needle));
      if (first) {
        zoom = Math.max(zoom, 1.35);
        panX = -first.x * zoom;
        panY = -first.y * zoom;
        hovered = first;
        wake();
      }
    }
  });
  modalEl.addEventListener("click", (e) => {
    if (e.target === modalEl) close();
  });

  async function open() {
    modalEl.hidden = false;
    hovered = null;
    dragged = null;
    panning = null;
    sleeping = false;
    searchQuery = "";
    if (searchInput) searchInput.value = "";
    resize();
    syncControlButtons();
    try {
      const data = await fetchGraph();
      const rawNodes = data?.graph?.nodes || [];
      allEdges = data?.graph?.edges || [];
      allNodes = rawNodes.map((n) => {
        const deg = (n.linksIn || 0) + (n.linksOut || 0);
        return {
          ...n,
          deg,
          x: 0,
          y: 0,
          vx: 0,
          vy: 0,
          r: deg === 0 ? 4.2 : Math.max(5.5, Math.min(18, 5.5 + Math.sqrt(deg) * 2.5)),
        };
      });
      applyFilters({ reseed: true });
      if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
      wake();
    } catch (_) {
      if (statsEl) statsEl.textContent = "Bağlantı haritası yüklenemedi.";
    }
  }

  window.addEventListener("resize", () => {
    if (!modalEl.hidden) {
      resize();
      wake();
    }
  });

  return { open, close, isOpen: () => !modalEl.hidden };
}
