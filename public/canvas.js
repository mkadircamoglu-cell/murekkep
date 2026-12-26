// canvas.js — Obsidian JSON Canvas (.canvas) uyumlu görsel harita editörü
// ve vault wikilink bağlantı grafiği (Graph View). Harici kütüphane yok.

const SVG_NS = "http://www.w3.org/2000/svg";

// Obsidian JSON Canvas standart renk kodları (1-6)
const NODE_COLORS = [
  { id: "", label: "Varsayılan", swatch: "var(--surface)" },
  { id: "1", label: "Kırmızı", swatch: "#ef4444" },
  { id: "2", label: "Turuncu", swatch: "#f97316" },
  { id: "3", label: "Sarı", swatch: "#eab308" },
  { id: "4", label: "Yeşil", swatch: "#10b981" },
  { id: "5", label: "Camgöbeği", swatch: "#06b6d4" },
  { id: "6", label: "Mor", swatch: "#8b5cf6" },
];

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

  let data = { nodes: [], edges: [] };
  let tx = 80;
  let ty = 80;
  let scale = 1;
  let selectedNodeId = null;
  let selectedEdgeId = null;
  let undoStack = [];
  let redoStack = [];
  let dragging = null; // { kind: 'pan'|'node'|'resize'|'connect', ... }
  let tempEdgeEl = null;

  function cloneData(d) {
    return JSON.parse(JSON.stringify(d));
  }

  function pushUndo() {
    undoStack.push(cloneData(data));
    if (undoStack.length > 60) undoStack.shift();
    redoStack = [];
  }

  function notify() {
    updateMeta();
    callbacks.onChange?.(cloneData(data));
  }

  function updateMeta() {
    if (metaCount) {
      metaCount.textContent = `${data.nodes.length} kart · ${data.edges.length} bağlantı`;
    }
    if (zoomLabel) {
      zoomLabel.textContent = `${Math.round(scale * 100)}%`;
    }
    if (deleteSelBtn) deleteSelBtn.hidden = !selectedNodeId && !selectedEdgeId;
    if (edgeLabelBtn) edgeLabelBtn.hidden = !selectedEdgeId;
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
    const node = selectedNodeId ? data.nodes.find((n) => n.id === selectedNodeId) : null;
    colorBar.hidden = !node;
    if (!node) return;
    colorBar.textContent = "";
    for (const c of NODE_COLORS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `canvas-color-dot${(node.color || "") === c.id ? " is-active" : ""}`;
      b.style.background = c.swatch;
      b.title = c.label;
      b.setAttribute("aria-label", `Kart rengi: ${c.label}`);
      b.addEventListener("click", () => {
        pushUndo();
        if (c.id) node.color = c.id;
        else delete node.color;
        renderAll();
        notify();
      });
      colorBar.appendChild(b);
    }
  }

  function renderEdges() {
    if (!edgesSvg) return;
    // Defs (arrow markers) koru, geri kalanı temizle
    const defs = edgesSvg.querySelector("defs");
    edgesSvg.textContent = "";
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
      pathEl.setAttribute("marker-end", isSel ? "url(#canvas-arrow-active)" : "url(#canvas-arrow)");
      pathEl.classList.add("canvas-edge-path");

      g.appendChild(hit);
      g.appendChild(pathEl);

      if (edge.label) {
        const bg = document.createElementNS(SVG_NS, "rect");
        const txt = document.createElementNS(SVG_NS, "text");
        txt.setAttribute("x", String(Math.round(midX)));
        txt.setAttribute("y", String(Math.round(midY)));
        txt.setAttribute("text-anchor", "middle");
        txt.setAttribute("dominant-baseline", "central");
        txt.classList.add("canvas-edge-label");
        txt.textContent = edge.label;
        const w = Math.max(36, edge.label.length * 7.2 + 16);
        bg.setAttribute("x", String(Math.round(midX - w / 2)));
        bg.setAttribute("y", String(Math.round(midY - 12)));
        bg.setAttribute("width", String(Math.round(w)));
        bg.setAttribute("height", "24");
        bg.setAttribute("rx", "6");
        bg.classList.add("canvas-edge-label-bg");
        g.appendChild(bg);
        g.appendChild(txt);
      }

      g.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
        selectedEdgeId = edge.id;
        selectedNodeId = null;
        renderAll();
      });
      g.addEventListener("dblclick", (e) => {
        e.stopPropagation();
        void promptEditEdgeLabel(edge);
      });

      edgesSvg.appendChild(g);
    }
    if (tempEdgeEl) edgesSvg.appendChild(tempEdgeEl);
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
    // Kart sığmıyorsa grubu hafifçe büyüt
    if (cx + 260 + 20 > group.x + group.width) group.width = Math.round(cx + 280 - group.x);
    if (cy + 140 + 20 > group.y + group.height) group.height = Math.round(cy + 160 - group.y);
    addTextCardAt(cx, cy);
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
      const isSel = node.id === selectedNodeId;
      const card = el("div", `canvas-node canvas-node-${node.type}${isSel ? " is-selected" : ""}`);
      card.dataset.nodeId = node.id;
      if (node.color) card.dataset.color = node.color;
      card.style.left = `${node.x}px`;
      card.style.top = `${node.y}px`;
      card.style.width = `${node.width}px`;
      card.style.height = `${node.height}px`;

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
          node.label = inp.value;
          notify();
        });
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
        const ta = document.createElement("textarea");
        ta.className = "canvas-node-text";
        ta.value = node.text || "";
        ta.placeholder = "Not yazın…";
        ta.setAttribute("aria-label", "Harita kartı metni");
        ta.addEventListener("pointerdown", (e) => {
          e.stopPropagation();
          if (selectedNodeId !== node.id) {
            selectedNodeId = node.id;
            selectedEdgeId = null;
            syncSelectionClasses();
          }
        });
        ta.addEventListener("input", () => {
          node.text = ta.value;
          notify();
        });
        card.appendChild(ta);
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
        selectedNodeId = node.id;
        selectedEdgeId = null;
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

      // Kart / Grup taşıma (grup taşınınca içindeki tüm kartlar birlikte hareket eder)
      card.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        selectedNodeId = node.id;
        selectedEdgeId = null;
        syncSelectionClasses();
        pushUndo();
        const members = node.type === "group"
          ? childrenOfGroup(node).map((m) => ({
            node: m,
            cardEl: nodesLayer.querySelector(`.canvas-node[data-node-id="${m.id}"]`),
            origX: m.x,
            origY: m.y,
          }))
          : [];
        dragging = {
          kind: "node",
          node,
          cardEl: card,
          members,
          startX: e.clientX,
          startY: e.clientY,
          origX: node.x,
          origY: node.y,
          moved: false,
        };
      });

      nodesLayer.appendChild(card);
    }
  }

  function syncSelectionClasses() {
    for (const elNode of nodesLayer.querySelectorAll(".canvas-node")) {
      elNode.classList.toggle("is-selected", elNode.dataset.nodeId === selectedNodeId);
    }
    renderEdges();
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
    selectedNodeId = null;
    selectedEdgeId = null;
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
      renderEdges();
      return;
    }
    if (dragging.kind === "resize") {
      const dx = (e.clientX - dragging.startX) / scale;
      const dy = (e.clientY - dragging.startY) / scale;
      dragging.node.width = Math.max(150, Math.round(dragging.origW + dx));
      dragging.node.height = Math.max(80, Math.round(dragging.origH + dy));
      dragging.cardEl.style.width = `${dragging.node.width}px`;
      dragging.cardEl.style.height = `${dragging.node.height}px`;
      renderEdges();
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
            selectedNodeId = null;
            renderAll();
            notify();
          }
        }
      }
    }
  });

  function addTextCardAt(x, y) {
    pushUndo();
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
    selectedNodeId = node.id;
    selectedEdgeId = null;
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
    selectedNodeId = node.id;
    selectedEdgeId = null;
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
    selectedNodeId = node.id;
    selectedEdgeId = null;
    renderAll();
    notify();
  }

  function deleteSelection() {
    if (selectedNodeId) {
      pushUndo();
      data.nodes = data.nodes.filter((n) => n.id !== selectedNodeId);
      data.edges = data.edges.filter((ed) => ed.fromNode !== selectedNodeId && ed.toNode !== selectedNodeId);
      selectedNodeId = null;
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
    selectedNodeId = null;
    selectedEdgeId = null;
    renderAll();
    notify();
    return true;
  }

  function redo() {
    if (!redoStack.length) return false;
    undoStack.push(cloneData(data));
    data = redoStack.pop();
    selectedNodeId = null;
    selectedEdgeId = null;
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

  addNoteBtn?.addEventListener("click", () => {
    callbacks.onPickNote?.((notePath) => addFileCard(notePath));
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
    if (mod && e.key.toLowerCase() === "z" && !e.shiftKey) {
      if (undo()) e.preventDefault();
      return;
    }
    if (mod && (e.key.toLowerCase() === "y" || (e.key.toLowerCase() === "z" && e.shiftKey))) {
      if (redo()) e.preventDefault();
      return;
    }
    if (e.key === "Delete" || e.key === "Backspace") {
      if (deleteSelection()) e.preventDefault();
    }
  });

  return {
    setCanvas({ title, data: incoming }, { fit = true } = {}) {
      data = cloneData(incoming && typeof incoming === "object" ? incoming : { nodes: [], edges: [] });
      if (!Array.isArray(data.nodes)) data.nodes = [];
      if (!Array.isArray(data.edges)) data.edges = [];
      undoStack = [];
      redoStack = [];
      selectedNodeId = null;
      selectedEdgeId = null;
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

  function loop() {
    if (modalEl.hidden) return;
    stepPhysics();
    draw();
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
  });

  canvas?.addEventListener("pointermove", (e) => {
    const pt = screenToWorld(e.clientX, e.clientY);
    if (dragged) {
      dragged.x = pt.x;
      dragged.y = pt.y;
      moved = true;
      alpha = Math.max(alpha, 0.18);
      return;
    }
    if (panning) {
      panX = panning.px + (e.clientX - panning.sx);
      panY = panning.py + (e.clientY - panning.sy);
      moved = true;
      return;
    }
    hovered = hitNode(pt.x, pt.y);
    canvas.style.cursor = hovered ? "pointer" : "grab";
  });

  window.addEventListener("pointerup", () => {
    if (dragged && !moved) {
      const path = dragged.path;
      close();
      onOpenNote?.(path);
    }
    dragged = null;
    panning = null;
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
  }, { passive: false });

  function close() {
    modalEl.hidden = true;
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
  }

  closeBtn?.addEventListener("click", close);
  resetBtn?.addEventListener("click", fitGraph);
  orphansBtn?.addEventListener("click", () => {
    showOrphans = !showOrphans;
    applyFilters({ reseed: false });
    fitGraph();
  });
  labelsBtn?.addEventListener("click", () => {
    const order = ["auto", "off", "on"];
    labelMode = order[(order.indexOf(labelMode) + 1) % order.length];
    syncControlButtons();
  });
  searchInput?.addEventListener("input", () => {
    searchQuery = searchInput.value || "";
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
      if (rafId) cancelAnimationFrame(rafId);
      loop();
    } catch (_) {
      if (statsEl) statsEl.textContent = "Bağlantı haritası yüklenemedi.";
    }
  }

  window.addEventListener("resize", () => {
    if (!modalEl.hidden) resize();
  });

  return { open, close, isOpen: () => !modalEl.hidden };
}
