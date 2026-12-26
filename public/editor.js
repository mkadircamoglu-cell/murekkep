// editor.js — Notion-benzeri blok editörü (contentEditable), slash menü,
// [[ wikilink otomatik tamamlama, YouTube kartları, dosya yükleme blokları.
// Kullanıcı içeriği asla innerHTML ile basılmaz; her şey textContent / DOM ile kurulur.

import {
  uid, parseInline, stripInline, isSafeUrl, isSafeImageSrc, isImageName, isAudioName,
  parseYouTubeId, youtubeThumb, foldTr, foldWikiTr, serializeBlocks, parseBlocks, noteBasename,
} from "./markdown.js";
import {
  renderDatabaseBlock, createEmptyDatabase, createTradingJournalDatabase, cloneDbData,
} from "./database.js";

const SVG_NS = "http://www.w3.org/2000/svg";
function icon(name, size = 18) {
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
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

const TEXT_TYPES = new Set(["paragraph", "heading", "todo", "bullet", "numbered", "quote", "callout"]);
const LIST_TYPES = new Set(["todo", "bullet", "numbered"]);
const TYPE_LABELS = {
  paragraph: "Metin", heading: "Başlık", todo: "Yapılacaklar", bullet: "Madde",
  numbered: "Numaralı liste", quote: "Alıntı", callout: "Bilgi kutusu", code: "Kod",
  details: "Açılır bölüm", audio: "Ses kaydı", table: "Tablo", database: "Veritabanı",
};

const CALLOUT_ORDER = ["info", "tip", "warning", "danger"];
const CALLOUT_INFO = {
  info: { icon: "info", label: "Bilgi" },
  note: { icon: "info", label: "Not" },
  tip: { icon: "sparkles", label: "İpucu" },
  hint: { icon: "sparkles", label: "İpucu" },
  success: { icon: "check", label: "Başarı" },
  warning: { icon: "alert-triangle", label: "Uyarı" },
  caution: { icon: "alert-triangle", label: "Dikkat" },
  important: { icon: "alert-triangle", label: "Önemli" },
  danger: { icon: "alert-triangle", label: "Tehlike" },
  error: { icon: "alert-triangle", label: "Hata" },
};
function calloutToneOf(raw) {
  const k = String(raw || "info").toLowerCase();
  if (k === "tip" || k === "hint" || k === "success") return "tip";
  if (k === "warning" || k === "caution" || k === "important") return "warning";
  if (k === "danger" || k === "error" || k === "bug") return "danger";
  return "info";
}

const SLASH_ITEMS = [
  { id: "heading1", label: "Başlık 1", hint: "H1", icon: "heading-1", keys: "h1 baslik 1 buyuk" },
  { id: "heading2", label: "Başlık 2", hint: "H2", icon: "heading-2", keys: "h2 baslik 2" },
  { id: "heading3", label: "Başlık 3", hint: "H3", icon: "heading-3", keys: "h3 baslik 3" },
  { id: "todo", label: "Yapılacaklar", hint: "☐", icon: "check-square", keys: "todo yapilacak gorev checkbox" },
  { id: "bullet", label: "Madde", hint: "•", icon: "list", keys: "madde bullet liste" },
  { id: "numbered", label: "Numaralı liste", hint: "1.", icon: "list-ordered", keys: "numarali numbered sira" },
  { id: "quote", label: "Alıntı", hint: "“”", icon: "quote", keys: "alinti quote" },
  { id: "callout", label: "Bilgi kutusu", hint: "[!info]", icon: "info", keys: "callout bilgi kutu not uyari ipucu" },
  { id: "details", label: "Açılır bölüm", hint: "▶", icon: "chevron-right", keys: "acilir toggle details summary gizli cevap anahtar spoiler katlanir" },
  { id: "table", label: "Tablo", hint: "| |", icon: "table", keys: "tablo table satir sutun markdown" },
  { id: "database", label: "Veritabanı", hint: "tablo + galeri", icon: "database", keys: "veritabani database notion tablo galeri kayit" },
  { id: "trading", label: "Trading Journal", hint: "şablon", icon: "database", keys: "trading trade journal gunluk forex rr pnl galeri sablon" },
  { id: "code", label: "Kod bloğu", hint: "```", icon: "code", keys: "kod code" },
  { id: "drawing", label: "Çizim", hint: "eskiz", icon: "pen-tool", keys: "cizim sketch eskiz kalem draw tahta" },
  { id: "audio", label: "Ses kaydı", hint: "mikrofon", icon: "mic", keys: "ses kayit mikrofon audio voice speaking record" },
  { id: "media", label: "Görsel / Dosya", hint: "yükle", icon: "image", keys: "gorsel dosya yukle image file upload" },
  { id: "youtube", label: "YouTube", hint: "video", icon: "youtube", keys: "youtube video yt" },
  { id: "hr", label: "Ayırıcı", hint: "—", icon: "minus", keys: "ayirici hr cizgi" },
];

export function createEditor({ root, container, callbacks = {} }) {
  let blocks = [];
  let activeId = null;
  let noteGen = 0;
  let popup = null; // { el, items, active, onSelect, kind, blockId }
  let wikiTimer = null;
  let wikiSeq = 0;
  let wikiCache = [];
  let dragDepth = 0;
  const pendingFiles = new Map(); // blockId -> File
  let previewQueue = [];
  let previewInFlight = 0;

  // Çoklu blok seçimi, geri al / yinele ve blok sürükleme durumu
  const selectedIds = new Set();
  let selectionAnchorId = null;
  let selectionFocusId = null;
  let dragSelect = null; // { startBlockId, startX, startY, startedInEditable, active }
  let suppressNextClickClear = false;
  let dragAutoScrollRaf = 0;
  let lastPointerY = 0;
  let undoStack = [];
  let redoStack = [];
  let undoTypingTimer = null;
  let undoTypingPending = false;
  let draggingBlockId = null;
  let dragDropTargetId = null;
  let dragDropPos = "after"; // "before" | "after"
  const MAX_HISTORY = 80;

  const dropOverlay = (() => {
    const d = el("div", "drop-overlay");
    const inner = el("div", "drop-overlay-inner");
    inner.appendChild(icon("upload", 28));
    inner.appendChild(el("p", null, "Dosyaları bırakın"));
    inner.appendChild(el("small", null, "Görseller ve ekler notun assets klasörüne kaydedilir"));
    d.appendChild(inner);
    root.appendChild(d);
    return d;
  })();

  // Seçili metin için yüzen biçimlendirme çubuğu
  const formatBar = (() => {
    const bar = el("div", "format-bar");
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", "Metin biçimlendirme");
    bar.hidden = true;
    const btns = [
      { cmd: "bold", label: "B", title: "Kalın (Ctrl+B)", cls: "fmt-bold" },
      { cmd: "italic", label: "I", title: "İtalik (Ctrl+I)", cls: "fmt-italic" },
      { cmd: "strike", label: "S", title: "Üstü çizili (Ctrl+Shift+X)", cls: "fmt-strike" },
      { cmd: "code", label: "</>", title: "Satır içi kod (Ctrl+E)", cls: "fmt-code mono" },
      { cmd: "link", label: "", title: "Bağlantı ekle (Ctrl+Shift+K)", cls: "fmt-link", iconName: "link-2" },
    ];
    for (const b of btns) {
      const btn = el("button", `format-btn ${b.cls}`);
      btn.type = "button";
      btn.dataset.fmt = b.cmd;
      btn.title = b.title;
      btn.setAttribute("aria-label", b.title);
      if (b.iconName) btn.appendChild(icon(b.iconName, 14));
      else btn.textContent = b.label;
      btn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        applyInlineFormat(b.cmd);
      });
      bar.appendChild(btn);
    }
    document.body.appendChild(bar);
    return bar;
  })();

  function hideFormatBar() {
    formatBar.hidden = true;
  }

  function cloneBlocks(list) {
    return (list || []).map((b) => ({
      ...b,
      preview: b.preview ? { ...b.preview } : b.preview,
      headers: Array.isArray(b.headers) ? [...b.headers] : b.headers,
      aligns: Array.isArray(b.aligns) ? [...b.aligns] : b.aligns,
      rows: Array.isArray(b.rows) ? b.rows.map((r) => [...r]) : b.rows,
      data: b.type === "database" ? cloneDbData(b.data) : b.data,
    }));
  }

  function pushUndo({ fromTyping = false } = {}) {
    if (fromTyping) {
      if (undoTypingPending) {
        clearTimeout(undoTypingTimer);
        undoTypingTimer = setTimeout(() => { undoTypingPending = false; }, 650);
        return;
      }
      undoTypingPending = true;
      clearTimeout(undoTypingTimer);
      undoTypingTimer = setTimeout(() => { undoTypingPending = false; }, 650);
    } else {
      undoTypingPending = false;
      clearTimeout(undoTypingTimer);
    }
    const ed = activeId ? editableOf(activeId) : null;
    const caretOffset = ed ? (plainOffsetIn(ed) ?? 0) : 0;
    undoStack.push({ blocks: cloneBlocks(blocks), activeId, caretOffset });
    if (undoStack.length > MAX_HISTORY) undoStack.shift();
    redoStack = [];
  }

  function restoreSnapshot(snap) {
    if (!snap) return;
    clearBlockSelection();
    hideFormatBar();
    closePopup(false);
    blocks = cloneBlocks(snap.blocks);
    if (!blocks.length) blocks = [{ id: uid(), type: "paragraph", text: "" }];
    renderAll();
    const targetId = snap.activeId && byId(snap.activeId) ? snap.activeId : blocks[0].id;
    focusBlock(targetId, snap.caretOffset ?? "end");
    notifyChange({ immediate: true });
  }

  function undo() {
    if (!undoStack.length) return false;
    syncAll();
    const ed = activeId ? editableOf(activeId) : null;
    const caretOffset = ed ? (plainOffsetIn(ed) ?? 0) : 0;
    redoStack.push({ blocks: cloneBlocks(blocks), activeId, caretOffset });
    const prev = undoStack.pop();
    restoreSnapshot(prev);
    return true;
  }

  function redo() {
    if (!redoStack.length) return false;
    syncAll();
    const ed = activeId ? editableOf(activeId) : null;
    const caretOffset = ed ? (plainOffsetIn(ed) ?? 0) : 0;
    undoStack.push({ blocks: cloneBlocks(blocks), activeId, caretOffset });
    const next = redoStack.pop();
    restoreSnapshot(next);
    return true;
  }

  function syncBlockSelectionUI() {
    container.querySelectorAll(".block.is-selected").forEach((n) => {
      if (!selectedIds.has(n.dataset.id)) n.classList.remove("is-selected");
    });
    for (const id of selectedIds) {
      blockEl(id)?.classList.add("is-selected");
    }
  }

  function clearBlockSelection({ clearDomSelection = false } = {}) {
    if (clearDomSelection) {
      const sel = window.getSelection();
      if (sel && sel.rangeCount) {
        const range = sel.getRangeAt(0);
        if (container.contains(range.commonAncestorContainer) || range.commonAncestorContainer === container) {
          sel.removeAllRanges();
        }
      }
    }
    if (!selectedIds.size) return;
    selectedIds.clear();
    selectionAnchorId = null;
    selectionFocusId = null;
    container.querySelectorAll(".block.is-selected").forEach((n) => n.classList.remove("is-selected"));
  }

  function syncDomRangeForSelectedBlocks() {
    if (!selectedIds.size) return;
    let firstEl = null;
    let lastEl = null;
    for (const b of blocks) {
      if (!selectedIds.has(b.id)) continue;
      const node = blockEl(b.id);
      if (!node) continue;
      if (!firstEl) firstEl = node;
      lastEl = node;
    }
    if (!firstEl || !lastEl) return;
    if (document.activeElement && container.contains(document.activeElement)) {
      document.activeElement.blur();
    }
    const sel = window.getSelection();
    if (!sel) return;
    try {
      const range = document.createRange();
      range.setStartBefore(firstEl);
      range.setEndAfter(lastEl);
      sel.removeAllRanges();
      sel.addRange(range);
    } catch {
      /* yoksay */
    }
  }

  function selectBlockRange(fromId, toId) {
    const a = blocks.findIndex((b) => b.id === fromId);
    const b = blocks.findIndex((b) => b.id === toId);
    if (a === -1 || b === -1) return;
    selectedIds.clear();
    const start = Math.min(a, b);
    const end = Math.max(a, b);
    for (let i = start; i <= end; i += 1) selectedIds.add(blocks[i].id);
    selectionAnchorId = fromId;
    selectionFocusId = toId;
    syncBlockSelectionUI();
  }

  function blockIdAtY(clientY) {
    const nodes = container.querySelectorAll(":scope > .block");
    if (!nodes.length) return null;
    const firstRect = nodes[0].getBoundingClientRect();
    if (clientY <= firstRect.top) return nodes[0].dataset.id || null;
    const lastNode = nodes[nodes.length - 1];
    const lastRect = lastNode.getBoundingClientRect();
    if (clientY >= lastRect.bottom) return lastNode.dataset.id || null;
    let closestId = null;
    let closestDist = Infinity;
    for (const node of nodes) {
      const rect = node.getBoundingClientRect();
      if (clientY >= rect.top && clientY <= rect.bottom) {
        return node.dataset.id || null;
      }
      const mid = (rect.top + rect.bottom) / 2;
      const dist = Math.abs(clientY - mid);
      if (dist < closestDist) {
        closestDist = dist;
        closestId = node.dataset.id || null;
      }
    }
    return closestId;
  }

  // ------------------------------------------------------------- yardımcılar

  const blockEl = (id) => container.querySelector(`.block[data-id="${CSS.escape(id)}"]`);
  const editableOf = (id) => blockEl(id)?.querySelector(".block-editable");
  const byId = (id) => blocks.find((b) => b.id === id);

  function plainOffsetIn(elRoot) {
    const sel = window.getSelection();
    if (!sel.rangeCount) return 0;
    const range = sel.getRangeAt(0);
    if (!elRoot.contains(range.startContainer)) return null;
    const pre = range.cloneRange();
    pre.selectNodeContents(elRoot);
    pre.setEnd(range.startContainer, range.startOffset);
    return pre.toString().length;
  }

  function setCaretByPlainOffset(elRoot, offset) {
    const walker = document.createTreeWalker(elRoot, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    let n0;
    while ((n0 = walker.nextNode())) textNodes.push(n0);
    let remaining = offset;
    let lastText = null;
    for (let idx = 0; idx < textNodes.length; idx += 1) {
      const node = textNodes[idx];
      lastText = node;
      const len = node.nodeValue.length;
      const atBoundary = remaining === len;
      // Sınırda (örn. strong'un hemen sonu) careti mümkünse sonraki düğümün
      // başında, yani inline elementin dışında tut.
      if (remaining < len || (atBoundary && idx === textNodes.length - 1)) {
        const r = document.createRange();
        r.setStart(node, Math.min(remaining, len));
        r.collapse(true);
        const sel = window.getSelection();
        sel.removeAllRanges(); sel.addRange(r);
        return;
      }
      remaining -= len;
    }
    const r = document.createRange();
    if (lastText) r.setStart(lastText, lastText.nodeValue.length);
    else r.setStart(elRoot, 0);
    r.collapse(true);
    const sel = window.getSelection();
    sel.removeAllRanges(); sel.addRange(r);
  }

  function textBeforeCaret(elRoot) {
    const sel = window.getSelection();
    if (!sel.rangeCount) return "";
    const range = sel.getRangeAt(0);
    if (!elRoot.contains(range.startContainer)) return "";
    const pre = range.cloneRange();
    pre.selectNodeContents(elRoot);
    pre.setEnd(range.startContainer, range.startOffset);
    return pre.toString();
  }

  function caretRect(elRoot) {
    const sel = window.getSelection();
    if (sel.rangeCount) {
      const range = sel.getRangeAt(0);
      const rects = range.getClientRects();
      if (rects.length) return rects[0];
    }
    return elRoot.getBoundingClientRect();
  }

  // ------------------------------------------------------------- inline DOM <-> ham

  function appendInline(parent, tokens) {
    for (const tok of tokens) {
      if (tok.type === "text") {
        parent.appendChild(document.createTextNode(tok.text));
      } else if (tok.type === "strong") {
        const s = el("strong"); appendInline(s, tok.children); parent.appendChild(s);
      } else if (tok.type === "em") {
        const s = el("em"); appendInline(s, tok.children); parent.appendChild(s);
      } else if (tok.type === "del") {
        const s = el("del"); appendInline(s, tok.children); parent.appendChild(s);
      } else if (tok.type === "code") {
        const s = el("code"); s.textContent = tok.text; parent.appendChild(s);
      } else if (tok.type === "link") {
        if (tok.safe && isSafeUrl(tok.url)) {
          const a = document.createElement("a");
          a.setAttribute("href", tok.url);
          a.setAttribute("target", "_blank");
          a.setAttribute("rel", "noopener noreferrer");
          a.title = `${tok.url} (Ctrl/⌘+tık: yeni sekmede aç)`;
          a.classList.add("inline-link");
          appendInline(a, tok.children);
          parent.appendChild(a);
        } else {
          parent.appendChild(document.createTextNode(tok.raw));
        }
      } else if (tok.type === "wikilink") {
        const chip = el("span", "wiki-chip");
        chip.contentEditable = "false";
        chip.dataset.wiki = tok.raw;
        chip.dataset.title = tok.title;
        chip.dataset.heading = tok.heading || "";
        chip.setAttribute("role", "button");
        chip.setAttribute("tabindex", "0");
        chip.title = tok.heading ? `${tok.title}#${tok.heading}` : tok.title;
        chip.appendChild(icon("link-2", 12));
        const visible = tok.alias || tok.title || (tok.heading ? `#${tok.heading}` : tok.raw);
        chip.appendChild(document.createTextNode(visible));
        parent.appendChild(chip);
      } else if (tok.type === "embedImage") {
        const chip = el("span", "wiki-chip embed-chip");
        chip.contentEditable = "false";
        chip.dataset.embed = tok.raw || tok.name;
        chip.appendChild(icon("image", 12));
        chip.appendChild(document.createTextNode(tok.name));
        parent.appendChild(chip);
      } else if (tok.type === "inlineImage") {
        const chip = el("span", "wiki-chip inline-image-chip");
        chip.contentEditable = "false";
        chip.dataset.inlineImage = tok.raw;
        chip.title = tok.raw;
        chip.appendChild(icon("image", 12));
        chip.appendChild(document.createTextNode(tok.alt || tok.url || "görsel"));
        parent.appendChild(chip);
      }
    }
  }

  // Kenar boşluklarını işaretin dışına taşır; boş vurgu üretmez.
  function wrapEmphasis(inner, mark) {
    if (!inner.trim()) return inner;
    const lead = inner.match(/^\s*/)[0];
    const trail = inner.match(/\s*$/)[0];
    return lead + mark + inner.trim() + mark + trail;
  }

  function serializeNodes(nodes) {
    let out = "";
    for (const node of nodes) {
      if (node.nodeType === Node.TEXT_NODE) { out += node.nodeValue; continue; }
      if (node.nodeType !== Node.ELEMENT_NODE) continue;
      const n = node;
      if (n.dataset && n.dataset.wiki != null) { out += `[[${n.dataset.wiki}]]`; continue; }
      if (n.dataset && n.dataset.embed != null) { out += `![[${n.dataset.embed}]]`; continue; }
      if (n.dataset && n.dataset.inlineImage != null) { out += n.dataset.inlineImage; continue; }
      const tag = n.tagName;
      if (tag === "BR") { out += "\n"; continue; }
      if (tag === "STRONG" || tag === "B") { out += wrapEmphasis(serializeNodes(n.childNodes), "**"); continue; }
      if (tag === "EM" || tag === "I") { out += wrapEmphasis(serializeNodes(n.childNodes), "*"); continue; }
      if (tag === "DEL" || tag === "S" || tag === "STRIKE") { out += wrapEmphasis(serializeNodes(n.childNodes), "~~"); continue; }
      if (tag === "CODE") { out += `\`${n.textContent}\``; continue; }
      if (tag === "A") {
        const href = n.getAttribute("href") || "";
        out += `[${serializeNodes(n.childNodes)}](${href})`;
        continue;
      }
      if (tag === "DIV" || tag === "P") { out += serializeNodes(n.childNodes) + "\n"; continue; }
      out += serializeNodes(n.childNodes);
    }
    return out;
  }

  function syncTextBlock(block) {
    const target = editableOf(block.id);
    if (target) block.text = serializeNodes(target.childNodes).replace(/\n+$/, (m, off, s) => (s.trim() === "" ? "" : m));
    if (target) syncEmptyClass(target);
  }

  function syncEmptyClass(target) {
    const empty = !target.querySelector("[data-wiki],[data-embed]") && target.textContent.trim() === "";
    target.classList.toggle("is-empty", empty);
  }

  /** Tüm blokları DOM'dan senkronlar (kaydetmeden önce çağrılır). */
  function syncAll() {
    for (const b of blocks) {
      if (TEXT_TYPES.has(b.type)) syncTextBlock(b);
      if (b.type === "code") {
        const wrap = blockEl(b.id);
        const ta = wrap?.querySelector(".code-input");
        const lang = wrap?.querySelector(".code-lang");
        if (ta) b.code = ta.value;
        if (lang) b.lang = lang.value.trim();
      }
      if (b.type === "details" && b.isEditing) {
        const wrap = blockEl(b.id);
        const sumIn = wrap?.querySelector(".details-summary-input");
        const bodyIn = wrap?.querySelector(".details-body-input");
        if (sumIn) b.summary = sumIn.value;
        if (bodyIn) b.text = bodyIn.value;
      }
    }
    renumberMarkers();
  }

  function renumberMarkers() {
    let n = 0;
    let prevNumbered = false;
    for (const b of blocks) {
      if (b.type !== "numbered") { n = 0; prevNumbered = false; continue; }
      n = (prevNumbered && !b.newGroup) ? n + 1 : (b.number || 1);
      prevNumbered = true;
      const m = blockEl(b.id)?.querySelector(".marker-number");
      if (m) m.textContent = `${n}.`;
    }
  }

  // ------------------------------------------------------------- render

  function renderEditable(block, target) {
    target.textContent = "";
    appendInline(target, parseInline(block.text || ""));
    syncEmptyClass(target);
  }

  function mediaActions(block, { editableDrawing = false } = {}) {
    const wrap = el("div", "media-actions");
    if (editableDrawing) {
      const editBtn = el("button", "mini-btn media-edit-draw", "Düzenle");
      editBtn.type = "button";
      editBtn.dataset.action = "edit-drawing";
      editBtn.setAttribute("aria-label", "Çizimi düzenle");
      wrap.appendChild(editBtn);
    }
    const remove = el("button", "icon-btn media-remove", null);
    remove.type = "button";
    remove.dataset.action = "remove-block";
    remove.setAttribute("aria-label", "Bloğu kaldır");
    remove.appendChild(icon("x", 16));
    wrap.appendChild(remove);
    blockEl(block.id); // (no-op guard)
    return wrap;
  }

  function renderImageBody(block) {
    const fig = el("figure", "media-block image-block");
    const isDrawingSvg = !!(block.name && /^cizim-.*\.svg$/i.test(block.name));
    if (isDrawingSvg) fig.classList.add("is-drawing");
    if (block.uploadState === "uploading") {
      const ph = el("div", "upload-placeholder");
      ph.appendChild(el("span", "spinner"));
      ph.appendChild(el("span", null, `Yükleniyor: ${block.fileName || ""}`));
      fig.appendChild(ph);
    } else if (block.uploadState === "error") {
      const ph = el("div", "upload-placeholder upload-error");
      ph.appendChild(icon("alert-triangle", 18));
      ph.appendChild(el("span", null, `Yüklenemedi: ${block.fileName || ""}`));
      const retry = el("button", "mini-btn", "Tekrar dene");
      retry.type = "button"; retry.dataset.action = "retry-upload";
      ph.appendChild(retry);
      fig.appendChild(ph);
    } else {
      const vq = block.cacheBust ? `?v=${encodeURIComponent(String(block.cacheBust))}` : "";
      const src = block.name
        ? `/api/assets/${encodeURIComponent(block.name)}${vq}`
        : (isSafeImageSrc(block.url) ? block.url : "");
      if (src) {
        const img = document.createElement("img");
        img.src = src;
        img.alt = block.alt || block.name || "görsel";
        img.loading = "lazy";
        img.draggable = false;
        img.dataset.action = "image-open";
        img.addEventListener("error", () => {
          fig.classList.add("image-error");
          const cap = fig.querySelector("figcaption");
          if (cap) cap.textContent = "Görüntü yüklenemedi — dosya vault/assets içinde olmayabilir.";
        });
        fig.appendChild(img);
      } else {
        fig.appendChild(el("div", "upload-placeholder", "Görüntü kaynağı geçersiz."));
      }
      const cap = document.createElement("figcaption");
      cap.className = "media-caption mono";
      cap.textContent = block.name || block.url || "";
      fig.appendChild(cap);
    }
    fig.appendChild(mediaActions(block, { editableDrawing: isDrawingSvg }));
    return fig;
  }

  function renderFileBody(block) {
    const row = el("div", "media-block file-block");
    if (block.uploadState === "uploading") {
      row.appendChild(el("span", "spinner"));
      const mid = el("div", "file-meta");
      mid.appendChild(el("span", "file-name", block.fileName || "dosya"));
      mid.appendChild(el("small", "mono", "yükleniyor…"));
      row.appendChild(mid);
    } else if (block.uploadState === "error") {
      row.appendChild(icon("alert-triangle", 20));
      const mid = el("div", "file-meta");
      mid.appendChild(el("span", "file-name", block.fileName || "dosya"));
      mid.appendChild(el("small", null, "Yüklenemedi"));
      row.appendChild(mid);
      const retry = el("button", "mini-btn", "Tekrar dene");
      retry.type = "button"; retry.dataset.action = "retry-upload";
      row.appendChild(retry);
    } else {
      const iconBox = el("span", "file-icon-box");
      iconBox.appendChild(icon(isImageName(block.name) ? "image" : "file-text", 20));
      row.appendChild(iconBox);
      const mid = el("div", "file-meta");
      mid.appendChild(el("span", "file-name", block.name || "dosya"));
      mid.appendChild(el("small", "mono", "assets/"));
      row.appendChild(mid);
      if (block.name) {
        const open = document.createElement("a");
        open.className = "mini-btn as-link";
        open.href = `/api/assets/${encodeURIComponent(block.name)}`;
        open.target = "_blank";
        open.rel = "noopener noreferrer";
        open.textContent = "Aç";
        row.appendChild(open);
      }
    }
    const rm = el("button", "icon-btn media-remove-inline", null);
    rm.type = "button"; rm.dataset.action = "remove-block";
    rm.setAttribute("aria-label", "Bloğu kaldır");
    rm.appendChild(icon("x", 16));
    row.appendChild(rm);
    return row;
  }

  function audioSrcFor(block) {
    const target = block.path || block.name || "";
    if (!target) return "";
    const from = callbacks.getNotePath?.() || "";
    const qs = new URLSearchParams({ path: target });
    if (from) qs.set("from", from);
    if (block.cacheBust) qs.set("v", String(block.cacheBust));
    return `/api/audio/file?${qs.toString()}`;
  }

  function renderAudioBody(block) {
    const wrap = el("div", "media-block audio-block");
    const head = el("div", "audio-head");
    const iconBox = el("span", "audio-icon-box");
    iconBox.appendChild(icon("mic", 17));
    head.appendChild(iconBox);

    const meta = el("div", "audio-meta");
    meta.appendChild(el("span", "audio-title", block.title || block.name || "Ses kaydı"));
    const sub = block.path && block.path !== block.title ? block.path : (block.name || "");
    if (sub) meta.appendChild(el("small", "audio-path mono", sub));
    head.appendChild(meta);

    const rateBtn = el("button", "mini-btn audio-rate-btn mono", "1×");
    rateBtn.type = "button";
    rateBtn.dataset.action = "cycle-audio-rate";
    rateBtn.dataset.rate = "1";
    rateBtn.title = "Oynatma hızını değiştir";
    rateBtn.setAttribute("aria-label", "Oynatma hızı: 1×");
    head.appendChild(rateBtn);

    const src = audioSrcFor(block);
    if (src) {
      const dl = document.createElement("a");
      dl.className = "mini-btn as-link audio-open-btn";
      dl.href = src;
      dl.download = block.name || "ses-kaydi";
      dl.title = "Ses dosyasını indir";
      dl.textContent = "İndir";
      head.appendChild(dl);
    }

    const rm = el("button", "icon-btn media-remove-inline", null);
    rm.type = "button";
    rm.dataset.action = "remove-block";
    rm.setAttribute("aria-label", "Ses bloğunu kaldır");
    rm.appendChild(icon("x", 16));
    head.appendChild(rm);
    wrap.appendChild(head);

    if (src) {
      const player = document.createElement("audio");
      player.className = "audio-player";
      player.controls = true;
      player.preload = "metadata";
      player.src = src;
      player.addEventListener("error", () => {
        if (wrap.querySelector(".audio-error")) return;
        wrap.classList.add("is-audio-error");
        wrap.appendChild(el("p", "audio-error", "Ses dosyası bulunamadı — dosya mevcut dizinde veya kasada olmayabilir."));
      });
      wrap.appendChild(player);
    } else {
      wrap.appendChild(el("p", "audio-error", "Ses dosyası yolu geçersiz."));
    }
    return wrap;
  }

  function renderYoutubeBody(block) {
    const wrap = el("div", "media-block youtube-block");
    if (block.status === "editing" || !block.url) {
      const form = document.createElement("form");
      form.className = "yt-edit-form";
      form.dataset.ytForm = block.id;
      const ic = el("span", "yt-edit-icon"); ic.appendChild(icon("youtube", 22));
      form.appendChild(ic);
      const input = document.createElement("input");
      input.type = "url";
      input.className = "yt-url-input";
      input.placeholder = "YouTube bağlantısını yapıştırın";
      input.setAttribute("aria-label", "YouTube bağlantısı");
      input.autocomplete = "off";
      input.spellcheck = false;
      form.appendChild(input);
      const btn = el("button", "mini-btn primary", "Ekle");
      btn.type = "submit";
      form.appendChild(btn);
      const hint = el("small", "yt-edit-hint", "Bağlantı, başlığıyla birlikte notun Markdown kaynağına yazılır.");
      wrap.appendChild(form);
      wrap.appendChild(hint);
      requestAnimationFrame(() => { if (document.contains(input)) input.focus(); });
      return wrap;
    }
    const card = document.createElement("a");
    card.className = "yt-card";
    card.href = block.videoId && block.url ? block.url : "#";
    if (block.url) { card.target = "_blank"; card.rel = "noopener noreferrer"; }
    card.setAttribute("aria-label", `${block.title || "YouTube videosu"} (yeni sekmede aç)`);

    const thumbWrap = el("span", "yt-thumb");
    const thumbSrc = block.thumbnail && /^https:\/\//i.test(block.thumbnail)
      ? block.thumbnail
      : (block.videoId ? youtubeThumb(block.videoId) : "");
    if (thumbSrc) {
      const img = document.createElement("img");
      img.src = thumbSrc;
      img.alt = "";
      img.loading = "lazy";
      img.draggable = false;
      thumbWrap.appendChild(img);
    }
    const play = el("span", "yt-play");
    play.appendChild(icon("play", 18));
    thumbWrap.appendChild(play);
    if (block.status === "loading") {
      const badge = el("span", "yt-loading-badge");
      badge.appendChild(el("span", "spinner light"));
      badge.appendChild(document.createTextNode(" Bağlantı alınıyor…"));
      thumbWrap.appendChild(badge);
    }
    card.appendChild(thumbWrap);

    const info = el("span", "yt-info");
    const title = el("span", "yt-title", block.title || "YouTube videosu");
    info.appendChild(title);
    if (block.authorName) info.appendChild(el("span", "yt-channel mono", block.authorName));
    if (block.warning) {
      const warn = el("span", "yt-warning");
      warn.appendChild(icon("alert-triangle", 13));
      warn.appendChild(document.createTextNode(` ${block.warning}`));
      info.appendChild(warn);
    } else if (block.status === "loading") {
      info.appendChild(el("span", "yt-channel mono", "başlık alınıyor…"));
    }
    card.appendChild(info);
    const ext = el("span", "yt-ext");
    ext.appendChild(icon("external-link", 16));
    card.appendChild(ext);
    wrap.appendChild(card);

    const rm = el("button", "icon-btn media-remove", null);
    rm.type = "button"; rm.dataset.action = "remove-block";
    rm.setAttribute("aria-label", "YouTube bloğunu kaldır");
    rm.appendChild(icon("x", 16));
    wrap.appendChild(rm);
    return wrap;
  }

  function httpUrl(value) {
    try {
      const u = new URL(String(value || ""));
      return (u.protocol === "http:" || u.protocol === "https:") && !u.username && !u.password ? u.href : "";
    } catch (_) { return ""; }
  }

  function pumpLinkPreviews() {
    while (previewInFlight < 3 && previewQueue.length) {
      const job = previewQueue.shift();
      const block = byId(job.id);
      if (!block || block.type !== "linkPreview" || block.status !== "loading") continue;
      previewInFlight += 1;
      Promise.resolve()
        .then(() => callbacks.fetchLinkPreview?.(block.url))
        .then((result) => {
          if (job.gen !== noteGen) return;
          const current = byId(job.id);
          if (!current || current.type !== "linkPreview") return;
          current.preview = result?.preview || null;
          current.status = result?.fallback ? "fallback" : "ready";
          rerenderBlock(current.id);
        })
        .catch(() => {
          if (job.gen !== noteGen) return;
          const current = byId(job.id);
          if (!current || current.type !== "linkPreview") return;
          current.status = "fallback";
          rerenderBlock(current.id);
        })
        .finally(() => {
          previewInFlight -= 1;
          pumpLinkPreviews();
        });
    }
  }

  function queueLinkPreview(block) {
    if (!httpUrl(block.url) || block.status !== "idle") return;
    block.status = "loading";
    previewQueue.push({ id: block.id, gen: noteGen });
    pumpLinkPreviews();
  }

  function renderLinkPreviewBody(block) {
    const wrap = el("div", "media-block link-preview-block");
    const preview = block.preview || {};
    const target = httpUrl(block.url);
    const card = document.createElement("a");
    card.className = "link-preview-card";
    card.href = target || "#";
    card.target = "_blank";
    card.rel = "noopener noreferrer";
    card.setAttribute("aria-label", `${preview.title || block.title || "Bağlantı"} (yeni sekmede aç)`);

    const imageUrl = httpUrl(preview.image);
    if (imageUrl) {
      const image = document.createElement("img");
      image.className = "link-preview-image";
      image.src = imageUrl;
      image.alt = "";
      image.loading = "lazy";
      image.draggable = false;
      image.addEventListener("error", () => image.remove());
      card.appendChild(image);
    }

    const content = el("span", "link-preview-content");
    let domain = "";
    try { domain = new URL(target).hostname.replace(/^www\./i, ""); } catch (_) { /* no-op */ }
    const fallbackTitle = block.title && block.title !== block.url ? block.title : domain;
    content.appendChild(el("span", "link-preview-title", preview.title || fallbackTitle || "Bağlantı"));
    if (preview.description) content.appendChild(el("span", "link-preview-description", preview.description));
    const footer = el("span", "link-preview-footer");
    const iconUrl = httpUrl(preview.icon);
    if (iconUrl) {
      const siteIcon = document.createElement("img");
      siteIcon.className = "link-preview-icon";
      siteIcon.src = iconUrl;
      siteIcon.alt = "";
      siteIcon.loading = "lazy";
      siteIcon.addEventListener("error", () => { siteIcon.replaceWith(icon("link-2", 13)); });
      footer.appendChild(siteIcon);
    } else footer.appendChild(icon("link-2", 13));
    footer.appendChild(el("span", "link-preview-domain", preview.siteName || domain));
    if (block.status === "loading") {
      footer.appendChild(el("span", "link-preview-loading", "Önizleme alınıyor…"));
    } else if (block.status === "fallback" && !preview.description) {
      footer.appendChild(el("span", "link-preview-loading", "Önizleme kullanılamıyor"));
    }
    content.appendChild(footer);
    card.appendChild(content);
    wrap.appendChild(card);

    const remove = el("button", "icon-btn media-remove link-preview-remove", null);
    remove.type = "button";
    remove.dataset.action = "remove-block";
    remove.setAttribute("aria-label", "Bağlantı kartını kaldır");
    remove.appendChild(icon("x", 16));
    wrap.appendChild(remove);
    return wrap;
  }

  function renderCodeBody(block) {
    const wrap = el("div", "code-block");
    const head = el("div", "code-head");
    const langInput = document.createElement("input");
    langInput.className = "code-lang mono";
    langInput.value = block.lang || "";
    langInput.placeholder = "dil";
    langInput.setAttribute("aria-label", "Kod dili");
    langInput.spellcheck = false;
    head.appendChild(langInput);
    const headRight = el("div", "code-head-right");
    headRight.appendChild(el("span", "code-head-hint mono", "Ctrl+Enter: yeni blok"));
    const copyBtn = el("button", "code-copy-btn mono", "Kopyala");
    copyBtn.type = "button";
    copyBtn.dataset.action = "copy-code";
    copyBtn.setAttribute("aria-label", "Kodu kopyala");
    headRight.appendChild(copyBtn);
    head.appendChild(headRight);
    wrap.appendChild(head);
    const ta = document.createElement("textarea");
    ta.className = "code-input mono";
    ta.value = block.code || "";
    ta.spellcheck = false;
    ta.setAttribute("aria-label", "Kod bloğu");
    ta.rows = Math.max(2, String(block.code || "").split("\n").length);
    wrap.appendChild(ta);
    requestAnimationFrame(() => autoResizeCode(ta));
    return wrap;
  }

  function autoResizeCode(ta) {
    ta.style.height = "auto";
    ta.style.height = `${ta.scrollHeight}px`;
  }

  function renderTableBody(block) {
    if (!Array.isArray(block.headers) || !block.headers.length) block.headers = ["Sütun 1", "Sütun 2"];
    if (!Array.isArray(block.aligns)) block.aligns = block.headers.map(() => "");
    if (!Array.isArray(block.rows)) block.rows = [];

    const wrap = el("div", "md-table-block");
    const scroller = el("div", "md-table-scroll");
    const table = el("table", "md-table");

    const bindCell = (cellEl, getVal, setVal, { isHeader = false } = {}) => {
      const renderDisplay = () => {
        cellEl.textContent = "";
        const val = String(getVal() ?? "");
        const span = el("div", "md-table-cell-text");
        if (val) appendInline(span, parseInline(val));
        else span.classList.add("is-empty");
        cellEl.appendChild(span);
      };
      renderDisplay();
      cellEl.addEventListener("click", (e) => {
        if (e.target.closest("a, [data-wiki], input")) return;
        if (cellEl.querySelector("input")) return;
        const inp = document.createElement("input");
        inp.type = "text";
        inp.className = "md-table-input";
        inp.value = String(getVal() ?? "");
        inp.setAttribute("aria-label", isHeader ? "Tablo başlığı" : "Tablo hücresi");
        let finished = false;
        const commitVal = () => {
          if (finished) return;
          finished = true;
          const prev = String(getVal() ?? "");
          if (inp.value !== prev) {
            pushUndo();
            setVal(inp.value);
            notifyChange({ immediate: true });
          }
          renderDisplay();
        };
        inp.addEventListener("blur", commitVal);
        inp.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter") { ev.preventDefault(); inp.blur(); }
          else if (ev.key === "Escape") { ev.preventDefault(); finished = true; renderDisplay(); }
        });
        cellEl.textContent = "";
        cellEl.appendChild(inp);
        inp.focus();
        inp.select();
      });
    };

    const thead = document.createElement("thead");
    const hTr = document.createElement("tr");
    block.headers.forEach((_, ci) => {
      const th = document.createElement("th");
      if (block.aligns[ci]) th.style.textAlign = block.aligns[ci];
      bindCell(th, () => block.headers[ci], (v) => { block.headers[ci] = v; }, { isHeader: true });
      hTr.appendChild(th);
    });
    const addColTh = el("th", "md-table-action-col");
    const addColBtn = el("button", "md-table-mini-btn", "+");
    addColBtn.type = "button";
    addColBtn.title = "Sütun ekle";
    addColBtn.addEventListener("click", () => {
      pushUndo();
      block.headers.push(`Sütun ${block.headers.length + 1}`);
      block.aligns.push("");
      for (const r of block.rows) r.push("");
      rerenderBlock(block.id);
      notifyChange({ immediate: true });
    });
    addColTh.appendChild(addColBtn);
    hTr.appendChild(addColTh);
    thead.appendChild(hTr);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");
    block.rows.forEach((row, ri) => {
      const tr = document.createElement("tr");
      block.headers.forEach((_, ci) => {
        const td = document.createElement("td");
        if (block.aligns[ci]) td.style.textAlign = block.aligns[ci];
        bindCell(td, () => row[ci] ?? "", (v) => { row[ci] = v; });
        tr.appendChild(td);
      });
      const actTd = el("td", "md-table-action-col");
      const rmRowBtn = el("button", "md-table-row-del");
      rmRowBtn.type = "button";
      rmRowBtn.title = "Satırı sil";
      rmRowBtn.appendChild(icon("x", 12));
      rmRowBtn.addEventListener("click", () => {
        pushUndo();
        block.rows.splice(ri, 1);
        rerenderBlock(block.id);
        notifyChange({ immediate: true });
      });
      actTd.appendChild(rmRowBtn);
      tr.appendChild(actTd);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    scroller.appendChild(table);
    wrap.appendChild(scroller);

    const foot = el("div", "md-table-foot");
    const addRowBtn = el("button", "md-table-add-row", "+ Satır ekle");
    addRowBtn.type = "button";
    addRowBtn.addEventListener("click", () => {
      pushUndo();
      block.rows.push(block.headers.map(() => ""));
      rerenderBlock(block.id);
      notifyChange({ immediate: true });
    });
    foot.appendChild(addRowBtn);
    if (block.headers.length > 1) {
      const delColBtn = el("button", "md-table-add-row", "− Son sütunu sil");
      delColBtn.type = "button";
      delColBtn.addEventListener("click", () => {
        pushUndo();
        block.headers.pop();
        block.aligns.pop();
        for (const r of block.rows) r.pop();
        rerenderBlock(block.id);
        notifyChange({ immediate: true });
      });
      foot.appendChild(delColBtn);
    }
    wrap.appendChild(foot);
    return wrap;
  }

  function renderDetailsContent(markdownText, depth = 0) {
    const frag = document.createDocumentFragment();
    const raw = String(markdownText || "");
    if (!raw.trim()) {
      frag.appendChild(el("p", "details-empty", "İçerik yok"));
      return frag;
    }
    const innerBlocks = parseBlocks(raw);
    let num = 0;
    let prevNumbered = false;
    for (const ib of innerBlocks) {
      if (ib.type === "numbered") {
        num = (prevNumbered && !ib.newGroup) ? num + 1 : (ib.number || 1);
        prevNumbered = true;
      } else {
        num = 0;
        prevNumbered = false;
      }

      if (ib.type === "paragraph") {
        const p = el("div", "details-item details-paragraph details-inline");
        appendInline(p, parseInline(ib.text || ""));
        frag.appendChild(p);
      } else if (ib.type === "heading") {
        const h = el("div", "details-item details-heading details-inline");
        h.dataset.level = String(ib.level || 1);
        appendInline(h, parseInline(ib.text || ""));
        frag.appendChild(h);
      } else if (ib.type === "bullet" || ib.type === "numbered" || ib.type === "todo") {
        const row = el("div", `details-item details-list details-${ib.type}`);
        if (ib.indent) row.style.marginLeft = `${Math.min(64, ib.indent * 9)}px`;
        if (ib.type === "bullet") {
          row.appendChild(el("span", "details-marker details-marker-bullet", "•"));
        } else if (ib.type === "numbered") {
          row.appendChild(el("span", "details-marker details-marker-number", `${num}.`));
        } else {
          const box = el("span", `details-todo-box${ib.checked ? " is-checked" : ""}`);
          if (ib.checked) box.appendChild(icon("check", 12));
          row.appendChild(box);
        }
        const txt = el("div", `details-inline${ib.type === "todo" && ib.checked ? " is-done" : ""}`);
        appendInline(txt, parseInline(ib.text || ""));
        row.appendChild(txt);
        frag.appendChild(row);
      } else if (ib.type === "quote") {
        const q = el("blockquote", "details-item details-quote details-inline");
        appendInline(q, parseInline(ib.text || ""));
        frag.appendChild(q);
      } else if (ib.type === "callout") {
        const tone = calloutToneOf(ib.calloutType);
        const meta = CALLOUT_INFO[String(ib.calloutType || "info").toLowerCase()] || CALLOUT_INFO[tone] || CALLOUT_INFO.info;
        const box = el("div", "details-item details-callout");
        box.dataset.callout = tone;
        const ic = el("span", "details-callout-icon");
        ic.appendChild(icon(meta.icon, 15));
        box.appendChild(ic);
        const col = el("div", "details-callout-body");
        if (ib.title) {
          const titleEl = el("div", "details-callout-title details-inline");
          appendInline(titleEl, parseInline(ib.title));
          col.appendChild(titleEl);
        }
        if (ib.text) {
          const bodyEl = el("div", "details-inline");
          appendInline(bodyEl, parseInline(ib.text));
          col.appendChild(bodyEl);
        }
        box.appendChild(col);
        frag.appendChild(box);
      } else if (ib.type === "code") {
        const wrap = el("div", "details-item details-code");
        const head = el("div", "details-code-head");
        head.appendChild(el("span", "details-code-lang mono", ib.lang || "kod"));
        const copyBtn = el("button", "code-copy-btn mono", "Kopyala");
        copyBtn.type = "button";
        copyBtn.dataset.action = "copy-nested-code";
        copyBtn.setAttribute("aria-label", "Kodu kopyala");
        head.appendChild(copyBtn);
        wrap.appendChild(head);
        const pre = el("pre", "details-code-pre mono");
        const codeEl = document.createElement("code");
        codeEl.textContent = ib.code || "";
        pre.appendChild(codeEl);
        wrap.appendChild(pre);
        frag.appendChild(wrap);
      } else if (ib.type === "table") {
        const sc = el("div", "details-item md-table-scroll");
        const tbl = el("table", "md-table");
        const thd = document.createElement("thead");
        const htr = document.createElement("tr");
        (ib.headers || []).forEach((h, ci) => {
          const th = document.createElement("th");
          if (ib.aligns?.[ci]) th.style.textAlign = ib.aligns[ci];
          appendInline(th, parseInline(h || ""));
          htr.appendChild(th);
        });
        thd.appendChild(htr);
        tbl.appendChild(thd);
        const tbd = document.createElement("tbody");
        for (const row of ib.rows || []) {
          const tr = document.createElement("tr");
          (ib.headers || []).forEach((_, ci) => {
            const td = document.createElement("td");
            if (ib.aligns?.[ci]) td.style.textAlign = ib.aligns[ci];
            appendInline(td, parseInline(row[ci] || ""));
            tr.appendChild(td);
          });
          tbd.appendChild(tr);
        }
        tbl.appendChild(tbd);
        sc.appendChild(tbl);
        frag.appendChild(sc);
      } else if (ib.type === "hr") {
        const hr = el("div", "details-item details-hr");
        hr.appendChild(el("span", "hr-line"));
        frag.appendChild(hr);
      } else if (ib.type === "image") {
        const src = ib.name
          ? `/api/assets/${encodeURIComponent(ib.name)}`
          : (isSafeImageSrc(ib.url) ? ib.url : "");
        if (src) {
          const fig = el("figure", "details-item details-image");
          const img = document.createElement("img");
          img.src = src;
          img.alt = ib.alt || ib.name || "görsel";
          img.loading = "lazy";
          img.draggable = false;
          img.dataset.action = "image-open";
          fig.appendChild(img);
          frag.appendChild(fig);
        }
      } else if (ib.type === "audio") {
        const src = audioSrcFor(ib);
        if (src) {
          const box = el("div", "details-item details-audio");
          box.appendChild(el("span", "details-audio-name mono", ib.title || ib.name || "Ses kaydı"));
          const player = document.createElement("audio");
          player.className = "audio-player";
          player.controls = true;
          player.preload = "metadata";
          player.src = src;
          box.appendChild(player);
          frag.appendChild(box);
        }
      } else if (ib.type === "file" && ib.name) {
        const a = document.createElement("a");
        a.className = "details-item inline-link";
        a.href = `/api/assets/${encodeURIComponent(ib.name)}`;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.textContent = ib.name;
        frag.appendChild(a);
      } else if ((ib.type === "youtube" || ib.type === "linkPreview") && ib.url && isSafeUrl(ib.url)) {
        const p = el("div", "details-item details-paragraph");
        const a = document.createElement("a");
        a.className = "inline-link";
        a.href = ib.url;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.textContent = ib.title || ib.url;
        p.appendChild(a);
        frag.appendChild(p);
      } else if (ib.type === "details" && depth < 6) {
        const nestedOpen = !!ib.defaultOpen;
        const box = el("div", "details-item details-box details-nested");
        box.dataset.open = nestedOpen ? "true" : "false";
        const head = el("div", "details-head");
        const toggle = el("button", "details-toggle");
        toggle.type = "button";
        toggle.dataset.action = "toggle-nested-details";
        toggle.setAttribute("aria-expanded", nestedOpen ? "true" : "false");
        const chev = el("span", "details-chevron");
        chev.appendChild(icon("chevron-right", 15));
        toggle.appendChild(chev);
        const sumEl = el("span", "details-summary");
        appendInline(sumEl, parseInline(ib.summary || "Ayrıntılar"));
        toggle.appendChild(sumEl);
        head.appendChild(toggle);
        box.appendChild(head);
        const content = el("div", "details-content");
        content.hidden = !nestedOpen;
        content.appendChild(renderDetailsContent(ib.text || "", depth + 1));
        box.appendChild(content);
        frag.appendChild(box);
      } else if (ib.text) {
        const p = el("div", "details-item details-paragraph details-inline");
        appendInline(p, parseInline(ib.text));
        frag.appendChild(p);
      }
    }
    return frag;
  }

  function renderDetailsBody(block) {
    if (block.isEditing) {
      const box = el("div", "details-box is-editing");
      box.dataset.open = "true";
      const head = el("div", "details-edit-head");
      const chev = el("span", "details-chevron");
      chev.appendChild(icon("chevron-right", 15));
      head.appendChild(chev);
      const sumIn = document.createElement("input");
      sumIn.type = "text";
      sumIn.className = "details-summary-input";
      sumIn.value = block.summary || "";
      sumIn.placeholder = "Açılır başlık (ör. Cevap Anahtarı)";
      sumIn.setAttribute("aria-label", "Açılır bölüm başlığı");
      head.appendChild(sumIn);
      const doneBtn = el("button", "mini-btn primary details-done-btn", "Tamam");
      doneBtn.type = "button";
      doneBtn.dataset.action = "done-details";
      head.appendChild(doneBtn);
      box.appendChild(head);

      const ta = document.createElement("textarea");
      ta.className = "details-body-input mono";
      ta.value = block.text || "";
      ta.placeholder = "Açıldığında görünecek Markdown içeriği…";
      ta.setAttribute("aria-label", "Açılır bölüm içeriği");
      ta.spellcheck = true;
      ta.rows = Math.max(3, String(block.text || "").split("\n").length);
      box.appendChild(ta);

      const foot = el("div", "details-edit-foot");
      foot.appendChild(el("span", "details-edit-hint mono", "Markdown desteklenir · Ctrl+Enter: tamamla"));
      box.appendChild(foot);

      requestAnimationFrame(() => { if (document.contains(ta)) autoResizeCode(ta); });
      return box;
    }

    const isOpen = !!block.isOpen;
    const box = el("div", "details-box");
    box.dataset.open = isOpen ? "true" : "false";

    const head = el("div", "details-head");
    const toggle = el("button", "details-toggle");
    toggle.type = "button";
    toggle.dataset.action = "toggle-details";
    toggle.setAttribute("aria-expanded", isOpen ? "true" : "false");
    const chev = el("span", "details-chevron");
    chev.appendChild(icon("chevron-right", 15));
    toggle.appendChild(chev);
    const sumEl = el("span", "details-summary");
    const sumText = String(block.summary || "").trim();
    if (sumText) {
      appendInline(sumEl, parseInline(sumText));
    } else {
      sumEl.classList.add("is-placeholder");
      sumEl.textContent = "Ayrıntılar";
    }
    toggle.appendChild(sumEl);
    head.appendChild(toggle);

    const editBtn = el("button", "icon-btn details-edit-btn");
    editBtn.type = "button";
    editBtn.dataset.action = "edit-details";
    editBtn.setAttribute("aria-label", "Açılır bölümü düzenle");
    editBtn.title = "Düzenle";
    editBtn.appendChild(icon("edit", 14));
    head.appendChild(editBtn);
    box.appendChild(head);

    const content = el("div", "details-content");
    content.hidden = !isOpen;
    content.appendChild(renderDetailsContent(block.text || "", 0));
    box.appendChild(content);

    return box;
  }

  function buildBlockElement(block) {
    const wrap = el("div", `block block-${block.type}`);
    wrap.dataset.id = block.id;
    if (block.type === "heading") wrap.dataset.level = String(block.level || 1);
    if (block.type === "callout") wrap.dataset.callout = calloutToneOf(block.calloutType);

    // Sol kontrol rayı: + (yeni blok) ve tutamak (menü)
    const gutter = el("div", "block-gutter");
    gutter.setAttribute("aria-hidden", "false");
    const plus = el("button", "gutter-btn", null);
    plus.type = "button";
    plus.dataset.action = "add-block";
    plus.setAttribute("aria-label", "Altına blok ekle");
    plus.appendChild(icon("plus", 16));
    const grip = el("button", "gutter-btn gutter-grip", null);
    grip.type = "button";
    grip.draggable = true;
    grip.dataset.action = "block-menu";
    grip.setAttribute("aria-label", "Blok menüsü veya sürükle");
    grip.title = "Sürükle: taşı · Tıkla: menü · Shift+tık: çoklu seç";
    grip.appendChild(icon("grip", 16));
    gutter.appendChild(plus);
    gutter.appendChild(grip);
    wrap.appendChild(gutter);

    const body = el("div", "block-body");
    if ((block.type === "bullet" || block.type === "todo" || block.type === "numbered") && block.indent) {
      body.style.marginLeft = `${Math.min(72, block.indent * 9)}px`;
    }
    if (TEXT_TYPES.has(block.type)) {
      const row = el("div", "block-text-row");
      if (block.type === "todo") {
        const cb = el("button", "todo-check", null);
        cb.type = "button";
        cb.dataset.action = "toggle-todo";
        cb.setAttribute("role", "checkbox");
        cb.setAttribute("aria-checked", block.checked ? "true" : "false");
        cb.setAttribute("aria-label", block.checked ? "Yapılmadı olarak işaretle" : "Yapıldı olarak işaretle");
        if (block.checked) cb.appendChild(icon("check", 13));
        row.appendChild(cb);
      }
      if (block.type === "bullet") row.appendChild(el("span", "marker marker-bullet", "•"));
      if (block.type === "numbered") row.appendChild(el("span", "marker marker-number", "1."));
      if (block.type === "callout") {
        const tone = calloutToneOf(block.calloutType);
        const meta = CALLOUT_INFO[String(block.calloutType || "info").toLowerCase()] || CALLOUT_INFO[tone] || CALLOUT_INFO.info;
        const badge = el("button", "callout-badge");
        badge.type = "button";
        badge.dataset.action = "cycle-callout";
        badge.title = `${block.title || meta.label} — türü değiştirmek için tıklayın`;
        badge.setAttribute("aria-label", `Kutu türü: ${meta.label} (değiştirmek için tıklayın)`);
        badge.appendChild(icon(meta.icon, 16));
        row.appendChild(badge);
      }
      const ed = el("div", "block-editable");
      ed.contentEditable = "true";
      ed.spellcheck = true;
      ed.setAttribute("role", block.type === "heading" ? "heading" : "textbox");
      if (block.type === "heading") ed.setAttribute("aria-level", String(block.level || 1));
      ed.setAttribute("aria-label", TYPE_LABELS[block.type] || "Metin");
      ed.dataset.placeholder =
        block.type === "heading" ? "Başlık" :
        block.type === "todo" ? "Yapılacak" :
        block.type === "callout" ? "Bilgi, ipucu veya önemli not…" :
        block.type === "quote" ? "Alıntı" : "Yazın veya / yazın";
      renderEditable(block, ed);
      if (block.type === "todo" && block.checked) ed.classList.add("is-done");
      row.appendChild(ed);
      body.appendChild(row);
    } else if (block.type === "code") {
      body.appendChild(renderCodeBody(block));
    } else if (block.type === "details") {
      body.appendChild(renderDetailsBody(block));
    } else if (block.type === "table") {
      body.appendChild(renderTableBody(block));
    } else if (block.type === "database") {
      body.appendChild(renderDatabaseBlock(block, {
        pushUndo,
        onMutate: ({ rerender = true, immediate = true } = {}) => {
          if (rerender) rerenderBlock(block.id);
          notifyChange({ immediate });
        },
        rerenderOnly: () => rerenderBlock(block.id),
        onOpenRowDetail: (payload) => callbacks.onOpenDbRow?.(payload),
      }));
    } else if (block.type === "hr") {
      const hrBox = el("div", "hr-block");
      hrBox.appendChild(el("span", "hr-line"));
      body.appendChild(hrBox);
    } else if (block.type === "image") {
      body.appendChild(renderImageBody(block));
    } else if (block.type === "audio") {
      body.appendChild(renderAudioBody(block));
    } else if (block.type === "file") {
      body.appendChild(renderFileBody(block));
    } else if (block.type === "youtube") {
      body.appendChild(renderYoutubeBody(block));
    } else if (block.type === "linkPreview") {
      body.appendChild(renderLinkPreviewBody(block));
      queueLinkPreview(block);
    }
    wrap.appendChild(body);
    return wrap;
  }

  function renderAll() {
    container.textContent = "";
    for (const b of blocks) container.appendChild(buildBlockElement(b));
    renumberMarkers();
    if (activeId && byId(activeId)) markActive();
  }

  function rerenderBlock(id, { keepCaretOffset = null } = {}) {
    const idx = blocks.findIndex((b) => b.id === id);
    if (idx === -1) return;
    const old = blockEl(id);
    const wasFocused = old && old.contains(document.activeElement);
    const fresh = buildBlockElement(blocks[idx]);
    if (old) old.replaceWith(fresh); else container.appendChild(fresh);
    renumberMarkers();
    if (wasFocused) {
      const ed = fresh.querySelector(".block-editable");
      if (ed) setCaretByPlainOffset(ed, keepCaretOffset ?? ed.textContent.length);
      if (blocks[idx].type === "code") fresh.querySelector(".code-input")?.focus();
      if (blocks[idx].type === "details") {
        const target = blocks[idx].isEditing
          ? fresh.querySelector(".details-summary-input")
          : fresh.querySelector(".details-toggle");
        target?.focus();
      }
    }
  }

  function markActive() {
    container.querySelectorAll(".block.is-active").forEach((n) => n.classList.remove("is-active"));
    const n = activeId ? blockEl(activeId) : null;
    if (n) n.classList.add("is-active");
  }

  // ------------------------------------------------------------- popover (slash / wiki / blok menü)

  function closePopup(restoreFocus = false) {
    if (!popup) return;
    const returnTo = popup.returnTo;
    popup.el.remove();
    popup = null;
    wikiSeq += 1;
    if (restoreFocus && returnTo && document.contains(returnTo)) returnTo.focus();
  }

  function openPopup({ items, activeIndex = 0, onSelect, kind, blockId = null, anchorRect, returnTo = null, wide = false }) {
    closePopup(false);
    // Liste daralınca eski seçim indeksi aralık dışında kalabilir; kırp.
    const safeActive = items.length
      ? Math.min(Math.max(0, Number.isFinite(activeIndex) ? Math.trunc(activeIndex) : 0), items.length - 1)
      : 0;
    const pop = el("div", `popover${wide ? " popover-wide" : ""}`);
    pop.setAttribute("role", "listbox");
    pop.setAttribute("aria-label", kind === "slash" ? "Blok türleri" : kind === "wiki" ? "Not bağlantıları" : "Blok menüsü");
    const list = el("div", "popover-list");
    const selectableItems = [];
    items.forEach((item) => {
      if (item.separator) {
        const sep = el("div", "popover-sep");
        sep.setAttribute("role", "separator");
        list.appendChild(sep);
        return;
      }
      const i = selectableItems.length;
      selectableItems.push(item);
      const btn = el("button", `popover-item${item.danger ? " is-danger" : ""}`);
      btn.type = "button";
      btn.dataset.index = String(i);
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", i === safeActive ? "true" : "false");
      if (item.iconName) {
        const ic = el("span", "popover-item-icon");
        ic.appendChild(icon(item.iconName, 16));
        btn.appendChild(ic);
      }
      const main = el("span", "popover-item-main");
      main.appendChild(el("span", "popover-item-label", item.label));
      if (item.sub) main.appendChild(el("small", "popover-item-sub mono", item.sub));
      btn.appendChild(main);
      if (item.hint) btn.appendChild(el("span", "popover-item-hint mono", item.hint));
      btn.addEventListener("mouseenter", () => setPopupActive(i, false));
      btn.addEventListener("mousedown", (e) => { e.preventDefault(); selectPopupItem(i); });
      btn.addEventListener("click", (e) => { e.preventDefault(); });
      list.appendChild(btn);
    });
    pop.appendChild(list);
    document.body.appendChild(pop);
    const boundedActive = selectableItems.length ? Math.min(safeActive, selectableItems.length - 1) : 0;
    popup = { el: pop, items: selectableItems, active: boundedActive, onSelect, kind, blockId, returnTo };
    positionPopup(anchorRect);
    if (selectableItems.length) setPopupActive(boundedActive, false);
    return pop;
  }

  function positionPopup(rect) {
    if (!popup) return;
    const pop = popup.el;
    const w = Math.min(320, window.innerWidth - 16);
    const h = Math.min(pop.offsetHeight || 300, window.innerHeight - 16);
    let left = Math.max(8, Math.min(rect.left, window.innerWidth - w - 8));
    let top = rect.bottom + 6;
    if (top + h > window.innerHeight - 8) top = Math.max(8, rect.top - h - 6);
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
    pop.style.width = `${w}px`;
  }

  function setPopupActive(i, scroll = true) {
    if (!popup || i < 0 || i >= popup.items.length) return;
    popup.active = i;
    popup.el.querySelectorAll(".popover-item").forEach((n, j) => {
      n.classList.toggle("is-selected", j === i);
      n.setAttribute("aria-selected", j === i ? "true" : "false");
      if (j === i && scroll) n.scrollIntoView({ block: "nearest" });
    });
  }

  function selectPopupItem(i) {
    if (!popup) return;
    const item = popup.items[i];
    const cb = popup.onSelect;
    closePopup(false);
    if (item && cb) cb(item);
  }

  function movePopupActive(delta) {
    if (!popup || !popup.items.length) return;
    const next = (popup.active + delta + popup.items.length) % popup.items.length;
    setPopupActive(next, true);
  }

  // ------------------------------------------------------------- slash menü

  function slashItemsFor(query) {
    const q = foldTr(query).replace(/^(h)([123])$/, "$1$2");
    if (!q) return SLASH_ITEMS;
    return SLASH_ITEMS.filter((it) => foldTr(`${it.label} ${it.keys}`).includes(q));
  }

  function openSlashMenu(block, elRoot) {
    const edText = serializeNodes(elRoot.childNodes);
    const m = edText.match(/(^|[\s\n])\/([^\s/]*)$/);
    if (!m) { if (popup?.kind === "slash") closePopup(false); return false; }
    const query = m[2];
    const items = slashItemsFor(query).map((it) => ({ ...it, label: it.label }));
    if (!items.length) { if (popup?.kind === "slash") closePopup(false); return false; }
    const rect = caretRect(elRoot);
    if (popup?.kind === "slash" && popup.blockId === block.id) {
      // yeniden konumlandır + tazele
      const keep = Math.min(popup.active, items.length - 1);
      closePopup(false);
      openPopup({ items, activeIndex: keep, kind: "slash", blockId: block.id, anchorRect: rect, onSelect: (it) => applySlash(it.id, block), returnTo: elRoot });
    } else {
      openPopup({ items, activeIndex: 0, kind: "slash", blockId: block.id, anchorRect: rect, onSelect: (it) => applySlash(it.id, block), returnTo: elRoot });
    }
    return true;
  }

  function applySlash(action, block) {
    const idx = blocks.findIndex((b) => b.id === block.id);
    if (idx === -1) return;
    const clearPrefix = () => {
      block.text = String(block.text || "").replace(/(^|[\s\n])\/[^\s/]*$/, "$1").trim();
    };
    clearPrefix();
    if (action === "drawing") {
      block.type = "paragraph";
      rerenderBlock(block.id);
      focusBlock(block.id, "end");
      callbacks.requestDrawing?.(block.id);
      notifyChange();
      return;
    }
    if (action === "audio") {
      block.type = "paragraph";
      rerenderBlock(block.id);
      focusBlock(block.id, "end");
      callbacks.requestAudioRecorder?.(block.id);
      notifyChange();
      return;
    }
    if (action === "media") {
      block.type = "paragraph";
      rerenderBlock(block.id);
      focusBlock(block.id, "end");
      callbacks.requestFilePicker?.(block.id);
      notifyChange();
      return;
    }
    if (action === "youtube") {
      const yt = { id: uid(), type: "youtube", url: "", videoId: null, title: "YouTube videosu", authorName: "", thumbnail: "", status: "editing", warning: "" };
      if (block.text) {
        block.type = "paragraph";
        blocks.splice(idx + 1, 0, yt);
        rerenderBlock(block.id);
        blockEl(block.id)?.after(buildBlockElement(yt));
        focusBlock(yt.id, 0);
      } else {
        // Boş blokta kimliği koru: yeni kimlikle rerender, DOM'da karşılığı
        // olmadığı için eski slash bloğunu yetim bırakırdı.
        yt.id = block.id;
        blocks[idx] = yt;
        rerenderBlock(yt.id);
        focusBlock(yt.id, 0);
      }
      notifyChange();
      return;
    }
    if (action === "hr") {
      if (block.text) {
        block.type = "paragraph";
        const hr = { id: uid(), type: "hr" };
        const nb = { id: uid(), type: "paragraph", text: "" };
        blocks.splice(idx + 1, 0, hr, nb);
        rerenderBlock(block.id);
        let anchor = blockEl(block.id);
        for (const b of [hr, nb]) { const fresh = buildBlockElement(b); anchor?.after(fresh); anchor = fresh; }
        focusBlock(nb.id, 0);
      } else {
        block.type = "hr"; block.text = "";
        rerenderBlock(block.id);
        const nb = { id: uid(), type: "paragraph", text: "" };
        blocks.splice(idx + 1, 0, nb);
        const fresh = buildBlockElement(nb);
        blockEl(block.id)?.after(fresh);
        focusBlock(nb.id, 0);
      }
      notifyChange();
      return;
    }
    if (action === "heading1" || action === "heading2" || action === "heading3") {
      block.type = "heading";
      block.level = Number(action.slice(-1));
      rerenderBlock(block.id);
      focusBlock(block.id, "end");
    } else if (action === "code") {
      block.type = "code";
      block.code = block.text ? stripInline(block.text) : "";
      block.text = "";
      rerenderBlock(block.id);
      blockEl(block.id)?.querySelector(".code-input")?.focus();
    } else if (action === "callout") {
      block.type = "callout";
      block.calloutType = block.calloutType || "info";
      rerenderBlock(block.id);
      focusBlock(block.id, "end");
    } else if (action === "details") {
      block.type = "details";
      block.summary = block.text ? stripInline(block.text) : "";
      block.text = "";
      block.openTag = "<details>";
      block.defaultOpen = false;
      block.isOpen = true;
      block.isEditing = true;
      block.hasSummary = true;
      block.sameLineSummary = false;
      block.singleLine = false;
      block.blankAfterSummary = true;
      block.blankBeforeClose = true;
      rerenderBlock(block.id);
      blockEl(block.id)?.querySelector(".details-summary-input")?.focus();
    } else if (action === "table") {
      block.type = "table";
      block.headers = ["Başlık 1", "Başlık 2", "Başlık 3"];
      block.aligns = ["", "", ""];
      block.rows = [["", "", ""], ["", "", ""]];
      block.text = "";
      rerenderBlock(block.id);
    } else if (action === "database" || action === "trading") {
      const dbData = action === "trading" ? createTradingJournalDatabase() : createEmptyDatabase();
      if (block.text) {
        block.type = "paragraph";
        const dbBlock = { id: uid(), type: "database", fence: "```", info: "murekkep-db", data: dbData };
        blocks.splice(idx + 1, 0, dbBlock);
        rerenderBlock(block.id);
        blockEl(block.id)?.after(buildBlockElement(dbBlock));
      } else {
        block.type = "database";
        block.fence = "```";
        block.info = "murekkep-db";
        block.data = dbData;
        block.text = "";
        rerenderBlock(block.id);
      }
      if (action === "trading") callbacks.onSuggestWidePage?.();
    } else {
      block.type = action; // todo | bullet | numbered | quote
      rerenderBlock(block.id);
      focusBlock(block.id, "end");
    }
    renumberMarkers();
    notifyChange();
  }

  // ------------------------------------------------------------- wikilink menüsü

  function wikiQueryOf(elRoot) {
    const before = textBeforeCaret(elRoot);
    const m = before.match(/\[\[([^\[\]\n]*)$/);
    if (!m) return null;
    return m[1];
  }

  function flattenIndex(notes, query) {
    const rawQuery = query || "";
    // Başlık kısmı ilk # sonrasının tamamıdır; başlıkta ikinci # de olabilir.
    const hashAt = rawQuery.indexOf("#");
    const titleQuery = (hashAt === -1 ? rawQuery : rawQuery.slice(0, hashAt)).split("|")[0];
    const qTitle = foldTr(titleQuery);
    const qHead = hashAt === -1 ? "" : foldTr(rawQuery.slice(hashAt + 1).split("|")[0]);
    const samePage = rawQuery.startsWith("#");
    const qualifiedQuery = titleQuery.includes("/");
    const currentPath = callbacks.getNotePath?.() || "";
    const baseCounts = new Map();
    for (const note of notes || []) {
      const key = foldWikiTr(noteBasename(note.path));
      baseCounts.set(key, (baseCounts.get(key) || 0) + 1);
    }
    const targetFor = (note) => {
      const base = noteBasename(note.path);
      // Klasör yolu yazıldıysa veya aynı dosya adı birden fazlaysa tam yolu
      // kullan; böylece [[Not]] yanlışlıkla başka klasördeki nota gitmez.
      return (qualifiedQuery || baseCounts.get(foldWikiTr(base)) > 1)
        ? note.path.replace(/\.md$/i, "")
        : base;
    };
    const out = [];
    for (const note of notes || []) {
      if (samePage && note.path !== currentPath) continue;
      const noteHit = !qTitle || foldTr(note.title).includes(qTitle) || foldTr(note.path).includes(qTitle);
      const headNeedle = rawQuery.includes("#") ? qHead : qTitle;
      // Başlık yalnızca eşleşmesi, not başlığıyla eşleşmese de önerilir
      // ([[Karar]] -> Toplantı notunun "Kararlar" başlığı). Ama # içeren
      // sorguda not kısmı eşleşmiyorsa başka notların başlıkları karışmaz.
      const headingMatches = (note.headings || []).filter((h) => {
        const plain = stripInline(h.text || "");
        return !headNeedle || foldTr(h.text).includes(headNeedle) || foldTr(plain).includes(headNeedle);
      });
      const headingSource = rawQuery.includes("#")
        ? (noteHit ? headingMatches : [])
        : (noteHit ? (note.headings || []) : headingMatches);
      if (!samePage && !rawQuery.includes("#") && noteHit) {
        out.push({ kind: "note", label: note.title, sub: note.path, targetTitle: targetFor(note), heading: "", iconName: "file-text" });
      }
      for (const h of headingSource) {
        // Başlık hedefi görünen metindir; ** / ` gibi satır içi işaretler
        // wikilink hedefine taşınmaz, aksi halde tıklamada eşleşmez.
        const plain = stripInline(h.text || "");
        if (!plain) continue;
        out.push({
          kind: "heading", label: plain, sub: samePage ? "bu not · başlık" : `${note.title} · başlığı`,
          targetTitle: samePage ? "" : targetFor(note), heading: plain, iconName: "heading",
        });
      }
      if (out.length >= 12) break;
    }
    return out.slice(0, 12);
  }

  function updateWikiMenu(block, elRoot) {
    const query = wikiQueryOf(elRoot);
    if (query === null) {
      if (popup?.kind === "wiki" && popup.blockId === block.id) closePopup(false);
      return false;
    }
    const rect = caretRect(elRoot);
    const renderItems = (items, active = 0) => {
      if (!items.length) {
        if (popup?.kind === "wiki") closePopup(false);
        return;
      }
      openPopup({
        items, activeIndex: active, kind: "wiki", blockId: block.id, anchorRect: rect, wide: true,
        onSelect: (item) => applyWikiSelection(block, elRoot, item),
        returnTo: elRoot,
      });
    };
    // Yerelde tam indeks varsa anında filtrele. Tam indeks, sunucudan
    // sorguya göre süzülmüş liste yerine bir kez alınır; böylece aynı adlı
    // notların sayımı ve başlık eşleşmeleri eksiksiz kalır.
    if (wikiCache.length) {
      const local = flattenIndex(wikiCache, query);
      if (local.length) renderItems(local, popup?.kind === "wiki" ? popup.active : 0);
      else if (popup?.kind === "wiki" && popup.blockId === block.id) closePopup(false);
    }
    clearTimeout(wikiTimer);
    const seq = ++wikiSeq;
    if (!wikiCache.length) {
      wikiTimer = setTimeout(async () => {
        try {
          const data = await callbacks.getIndex?.("");
          if (seq !== wikiSeq) return;
          wikiCache = data?.notes || [];
          // Hâlâ aynı blokta [[... açık mı kontrol et
          if (!document.contains(elRoot) || wikiQueryOf(elRoot) === null) return;
          renderItems(flattenIndex(wikiCache, query));
        } catch (_) {
          // Çevrimdışı: menüyü sessizce kapat, yazma kesilmesin.
        }
      }, 140);
    }
    return true;
  }

  function applyWikiSelection(block, elRoot, item) {
    const insert = item.heading ? `[[${item.targetTitle}#${item.heading}]]` : `[[${item.targetTitle}]]`;
    const sel = window.getSelection();
    const anchor = sel.rangeCount ? sel.getRangeAt(0).startContainer : null;
    if (anchor && anchor.nodeType === Node.TEXT_NODE && elRoot.contains(anchor)) {
      const before = textBeforeCaret(elRoot);
      const m = before.match(/\[\[([^\[\]\n]*)$/);
      if (m) {
        const caretNodeOffset = sel.getRangeAt(0).startOffset;
        const matchLen = 2 + m[1].length;
        const localStart = caretNodeOffset - matchLen;
        if (localStart >= 0) {
          anchor.nodeValue =
            anchor.nodeValue.slice(0, localStart) + insert + anchor.nodeValue.slice(caretNodeOffset);
          block.text = serializeNodes(elRoot.childNodes);
          const plain = plainOffsetIn(elRoot) ?? 0;
          rerenderBlock(block.id, { keepCaretOffset: plain });
          // Çipi bulup sonrasına caret koy
          const fresh = editableOf(block.id);
          const chips = fresh?.querySelectorAll("[data-wiki]");
          if (fresh && chips?.length) {
            let target = null;
            chips.forEach((c) => { if (c.dataset.wiki === insert.slice(2, -2)) target = c; });
            const node = target || chips[chips.length - 1];
            const r = document.createRange();
            r.setStartAfter(node); r.collapse(true);
            sel.removeAllRanges(); sel.addRange(r);
          }
          notifyChange();
          return;
        }
      }
    }
    // Yedek yol: düz metni ham olarak birleştir
    const raw = String(block.text || "");
    const replaced = raw.replace(/\[\[[^\[\]\n]*$/, insert);
    block.text = replaced === raw ? raw + insert : replaced;
    rerenderBlock(block.id);
    focusBlock(block.id, "end");
    notifyChange();
  }

  // ------------------------------------------------------------- kısayollar / otomatik biçim

  function tryShortcut(block, elRoot) {
    if (block.type !== "paragraph") return false;
    const raw = String(block.text || "");
    const caret = plainOffsetIn(elRoot) ?? raw.length;
    let m;
    const convert = (type, rest, extra = {}) => {
      block.type = type;
      block.text = rest;
      Object.assign(block, extra);
      rerenderBlock(block.id, { keepCaretOffset: 0 });
      if (type === "code") blockEl(block.id)?.querySelector(".code-input")?.focus();
      else focusBlock(block.id, caret <= (raw.length - rest.length) ? 0 : "end");
      notifyChange();
      return true;
    };
    if ((m = raw.match(/^```\s*$/)) && caret >= 3) return convert("code", "", { code: "" });
    if ((m = raw.match(/^#{1,3}\s/)) && caret >= m[0].length) {
      return convert("heading", raw.slice(m[0].length), { level: m[0].trim().length });
    }
    if ((m = raw.match(/^(-\s*)?\[\s?\]\s/)) && caret >= m[0].length) {
      return convert("todo", raw.slice(m[0].length), { checked: false });
    }
    if ((m = raw.match(/^(\d+)[.)]\s/)) && caret >= m[0].length) {
      return convert("numbered", raw.slice(m[0].length), { number: parseInt(m[1], 10), indent: 0 });
    }
    if ((m = raw.match(/^[-*+]\s/)) && caret >= m[0].length) {
      return convert("bullet", raw.slice(m[0].length));
    }
    if ((m = raw.match(/^>\s/)) && caret >= m[0].length) {
      return convert("quote", raw.slice(m[0].length));
    }
    return false;
  }

  function tryAutoformat(block, elRoot) {
    const walker = document.createTreeWalker(elRoot, NodeFilter.SHOW_TEXT);
    let node;
    const patterns = [
      /\[\[([^\]]+)\]\]/,
      /\[([^\]]+)\]\(([^)\s]+)\)/,
      /\*\*([^*]+)\*\*/,
      /~~([^~]+)~~/,
      /`([^`]+)`/,
      /(?<!\*)\*([^*\s][^*]*)\*(?!\*)/,
    ];
    while ((node = walker.nextNode())) {
      const parent = node.parentElement;
      if (!parent || parent.closest("strong, em, del, code, a, [data-wiki], [data-embed]")) continue;
      for (const p of patterns) {
        const m = node.nodeValue.match(p);
        if (!m) continue;
        if (p.source.startsWith("\\[")) {
          // [@link](url): yalnızca güvenli URL'de dönüştür; değilse olduğu gibi bırak
          if (!isSafeUrl(m[2])) continue;
        }
        const off = stripInline(textBeforeCaret(elRoot)).length;
        syncTextBlock(block);
        rerenderBlock(block.id, { keepCaretOffset: off });
        return true;
      }
    }
    return false;
  }

  // ------------------------------------------------------------- biçimlendirme çubuğu

  function updateFormatBar() {
    if (popup || selectedIds.size > 0) { hideFormatBar(); return; }
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) { hideFormatBar(); return; }
    const range = sel.getRangeAt(0);
    const startBlockEl = (range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement)?.closest?.(".block-editable");
    const endBlockEl = (range.endContainer.nodeType === 1 ? range.endContainer : range.endContainer.parentElement)?.closest?.(".block-editable");
    if (!startBlockEl || startBlockEl !== endBlockEl || !container.contains(startBlockEl)) {
      hideFormatBar();
      return;
    }
    const text = sel.toString();
    if (!text.trim()) { hideFormatBar(); return; }
    const rect = range.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) { hideFormatBar(); return; }
    formatBar.hidden = false;
    const bw = formatBar.offsetWidth || 190;
    const bh = formatBar.offsetHeight || 36;
    const left = Math.max(8, Math.min(rect.left + rect.width / 2 - bw / 2, window.innerWidth - bw - 8));
    let top = rect.top - bh - 8;
    if (top < 8) top = rect.bottom + 8;
    formatBar.style.left = `${left}px`;
    formatBar.style.top = `${top}px`;
  }

  function applyInlineFormat(cmd) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    const ed = (range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement)?.closest?.(".block-editable");
    if (!ed || !container.contains(ed)) return;
    const blockWrap = ed.closest(".block");
    const block = blockWrap ? byId(blockWrap.dataset.id) : null;
    if (!block) return;
    pushUndo();
    if (cmd === "bold") {
      document.execCommand("bold", false, null);
    } else if (cmd === "italic") {
      document.execCommand("italic", false, null);
    } else if (cmd === "strike") {
      document.execCommand("strikeThrough", false, null);
    } else if (cmd === "code") {
      const selected = sel.toString();
      if (!selected) return;
      const codeEl = (range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement)?.closest?.("code");
      if (codeEl && ed.contains(codeEl)) {
        const txt = document.createTextNode(codeEl.textContent);
        codeEl.replaceWith(txt);
      } else {
        range.deleteContents();
        const c = el("code", null, selected);
        range.insertNode(c);
        const r = document.createRange();
        r.setStartAfter(c);
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
      }
    } else if (cmd === "link") {
      const selected = sel.toString();
      if (!selected) return;
      const savedRange = range.cloneRange();
      hideFormatBar();
      const ask = callbacks.requestPrompt
        ? callbacks.requestPrompt({
            title: "Bağlantı ekle",
            message: "Seçili metnin yönleneceği web adresini girin.",
            placeholder: "https://ornek.com",
            defaultValue: "https://",
            confirmLabel: "Ekle",
          })
        : Promise.resolve(null);
      ask.then((url) => {
        if (!url || !document.contains(ed)) return;
        const clean = url.trim();
        if (!isSafeUrl(clean)) {
          callbacks.onMessage?.("Geçerli bir bağlantı adresi değil.", "error");
          return;
        }
        const curBlock = byId(block.id);
        if (!curBlock) return;
        pushUndo();
        const a = document.createElement("a");
        a.setAttribute("href", clean);
        a.setAttribute("target", "_blank");
        a.setAttribute("rel", "noopener noreferrer");
        a.classList.add("inline-link");
        a.textContent = selected;
        savedRange.deleteContents();
        savedRange.insertNode(a);
        const r = document.createRange();
        r.setStartAfter(a);
        r.collapse(true);
        const s2 = window.getSelection();
        s2?.removeAllRanges();
        s2?.addRange(r);
        syncTextBlock(curBlock);
        notifyChange();
      });
      return;
    }
    syncTextBlock(block);
    notifyChange();
    hideFormatBar();
  }

  // ------------------------------------------------------------- çoklu blok seçimi ve silme

  function getCrossBlockSelection() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
    const range = sel.getRangeAt(0);
    const startNode = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
    const endNode = range.endContainer.nodeType === 1 ? range.endContainer : range.endContainer.parentElement;
    const startWrap = startNode?.closest?.(".block");
    const endWrap = endNode?.closest?.(".block");
    if (!startWrap || !endWrap || !container.contains(startWrap) || !container.contains(endWrap)) return null;
    if (startWrap === endWrap) return null;
    const a = blocks.findIndex((b) => b.id === startWrap.dataset.id);
    const b = blocks.findIndex((b) => b.id === endWrap.dataset.id);
    if (a === -1 || b === -1) return null;
    const startIdx = Math.min(a, b);
    const endIdx = Math.max(a, b);
    return { startIdx, endIdx, startBlock: blocks[startIdx], endBlock: blocks[endIdx], range };
  }

  function deleteCrossBlockSelection(info, { insertText = "" } = {}) {
    if (!info) return false;
    const { startIdx, endIdx, startBlock, endBlock, range } = info;
    pushUndo();
    hideFormatBar();
    closePopup(false);
    clearBlockSelection();

    const startIsText = TEXT_TYPES.has(startBlock.type);
    const endIsText = TEXT_TYPES.has(endBlock.type);
    let beforeRaw = "";
    let beforePlainLen = 0;
    let afterRaw = "";

    if (startIsText) {
      const startEd = editableOf(startBlock.id);
      if (startEd) {
        const br = document.createRange();
        br.selectNodeContents(startEd);
        if (startEd.contains(range.startContainer)) {
          br.setEnd(range.startContainer, range.startOffset);
        } else {
          br.collapse(true);
        }
        beforePlainLen = br.toString().length;
        beforeRaw = serializeNodes(br.cloneContents().childNodes).replace(/\n+$/, "");
      }
    }
    if (endIsText) {
      const endEd = editableOf(endBlock.id);
      if (endEd) {
        const ar = document.createRange();
        ar.selectNodeContents(endEd);
        if (endEd.contains(range.endContainer)) {
          ar.setStart(range.endContainer, range.endOffset);
        } else {
          ar.collapse(false);
        }
        afterRaw = serializeNodes(ar.cloneContents().childNodes).replace(/^\n+/, "");
      }
    }

    // Aradaki (ve gerektiğinde uçtaki) blokları DOM ve modelden kaldır
    if (startIsText && endIsText) {
      for (let i = startIdx + 1; i <= endIdx; i += 1) {
        pendingFiles.delete(blocks[i].id);
        blockEl(blocks[i].id)?.remove();
      }
      blocks.splice(startIdx + 1, endIdx - startIdx);
      startBlock.text = beforeRaw + insertText + afterRaw;
      rerenderBlock(startBlock.id);
      focusBlock(startBlock.id, beforePlainLen + insertText.length);
    } else if (startIsText) {
      for (let i = startIdx + 1; i <= endIdx; i += 1) {
        pendingFiles.delete(blocks[i].id);
        blockEl(blocks[i].id)?.remove();
      }
      blocks.splice(startIdx + 1, endIdx - startIdx);
      startBlock.text = beforeRaw + insertText;
      rerenderBlock(startBlock.id);
      focusBlock(startBlock.id, beforePlainLen + insertText.length);
    } else if (endIsText) {
      for (let i = startIdx; i < endIdx; i += 1) {
        pendingFiles.delete(blocks[i].id);
        blockEl(blocks[i].id)?.remove();
      }
      blocks.splice(startIdx, endIdx - startIdx);
      endBlock.text = insertText + afterRaw;
      rerenderBlock(endBlock.id);
      focusBlock(endBlock.id, insertText.length);
    } else {
      for (let i = startIdx; i <= endIdx; i += 1) {
        pendingFiles.delete(blocks[i].id);
        blockEl(blocks[i].id)?.remove();
      }
      blocks.splice(startIdx, endIdx - startIdx + 1);
      if (!blocks.length) {
        const nb = { id: uid(), type: "paragraph", text: insertText };
        blocks.push(nb);
        container.appendChild(buildBlockElement(nb));
        focusBlock(nb.id, insertText.length);
      } else {
        const neighbor = blocks[Math.min(startIdx, blocks.length - 1)];
        focusBlock(neighbor.id, TEXT_TYPES.has(neighbor.type) ? "end" : 0);
      }
    }
    renumberMarkers();
    notifyChange({ immediate: true });
    return true;
  }

  function removeBlocks(idSet) {
    if (!idSet || !idSet.size) return;
    pushUndo();
    hideFormatBar();
    closePopup(false);
    let firstRemovedIdx = blocks.length;
    const toRemove = new Set(idSet);
    for (let i = blocks.length - 1; i >= 0; i -= 1) {
      if (toRemove.has(blocks[i].id)) {
        firstRemovedIdx = Math.min(firstRemovedIdx, i);
        pendingFiles.delete(blocks[i].id);
        blockEl(blocks[i].id)?.remove();
        blocks.splice(i, 1);
      }
    }
    clearBlockSelection();
    if (!blocks.length) {
      const nb = { id: uid(), type: "paragraph", text: "" };
      blocks.push(nb);
      container.appendChild(buildBlockElement(nb));
      focusBlock(nb.id, 0);
    } else {
      const neighbor = blocks[Math.min(firstRemovedIdx, blocks.length - 1)];
      if (neighbor) focusBlock(neighbor.id, TEXT_TYPES.has(neighbor.type) ? "end" : 0);
    }
    renumberMarkers();
    notifyChange({ immediate: true });
  }

  function duplicateBlock(id) {
    const idx = blocks.findIndex((b) => b.id === id);
    if (idx === -1) return;
    pushUndo();
    const copy = { ...blocks[idx], id: uid() };
    if (copy.preview) copy.preview = { ...copy.preview };
    if (Array.isArray(copy.headers)) copy.headers = [...copy.headers];
    if (Array.isArray(copy.aligns)) copy.aligns = [...copy.aligns];
    if (Array.isArray(copy.rows)) copy.rows = copy.rows.map((r) => [...r]);
    if (copy.type === "database") copy.data = cloneDbData(copy.data);
    insertBlockAfter(id, copy);
    focusBlock(copy.id, TEXT_TYPES.has(copy.type) ? "end" : 0);
    notifyChange({ immediate: true });
  }

  function moveBlockByDelta(id, delta) {
    const idx = blocks.findIndex((b) => b.id === id);
    const targetIdx = idx + delta;
    if (idx === -1 || targetIdx < 0 || targetIdx >= blocks.length) return;
    pushUndo();
    const [item] = blocks.splice(idx, 1);
    blocks.splice(targetIdx, 0, item);
    const elNode = blockEl(id);
    const targetEl = blockEl(blocks[delta < 0 ? targetIdx + 1 : targetIdx - 1].id);
    if (elNode && targetEl) {
      if (delta < 0) targetEl.before(elNode);
      else targetEl.after(elNode);
    } else {
      renderAll();
    }
    renumberMarkers();
    focusBlock(id, TEXT_TYPES.has(item.type) ? "end" : 0);
    notifyChange({ immediate: true });
  }

  function moveBlocksToTarget(movingIds, targetId, pos = "after") {
    const moveSet = new Set(movingIds);
    if (!moveSet.size || moveSet.has(targetId)) return;
    pushUndo();
    const moving = blocks.filter((b) => moveSet.has(b.id));
    const remaining = blocks.filter((b) => !moveSet.has(b.id));
    const tIdx = remaining.findIndex((b) => b.id === targetId);
    if (tIdx === -1) return;
    const insertAt = pos === "before" ? tIdx : tIdx + 1;
    remaining.splice(insertAt, 0, ...moving);
    blocks = remaining;
    renderAll();
    syncBlockSelectionUI();
    notifyChange({ immediate: true });
  }

  // ------------------------------------------------------------- blok işlemleri

  function notifyChange(opts = {}) {
    callbacks.onChange?.(opts);
  }

  function insertBlockAfter(refId, newBlock) {
    const idx = refId ? blocks.findIndex((b) => b.id === refId) : blocks.length - 1;
    const at = idx === -1 ? blocks.length : idx + 1;
    blocks.splice(at, 0, newBlock);
    const refEl = refId ? blockEl(refId) : container.lastElementChild;
    const fresh = buildBlockElement(newBlock);
    if (refEl) refEl.after(fresh); else container.appendChild(fresh);
    renumberMarkers();
    return newBlock;
  }

  function removeBlock(id) {
    if (selectedIds.size > 1 && selectedIds.has(id)) {
      removeBlocks(selectedIds);
      return;
    }
    const idx = blocks.findIndex((b) => b.id === id);
    if (idx === -1) return;
    pushUndo();
    pendingFiles.delete(id);
    blocks.splice(idx, 1);
    blockEl(id)?.remove();
    clearBlockSelection();
    if (!blocks.length) {
      const nb = { id: uid(), type: "paragraph", text: "" };
      blocks.push(nb);
      container.appendChild(buildBlockElement(nb));
      focusBlock(nb.id, 0);
    } else {
      const neighbor = blocks[Math.min(idx, blocks.length - 1)];
      if (neighbor) focusBlock(neighbor.id, TEXT_TYPES.has(neighbor.type) ? "end" : 0);
    }
    renumberMarkers();
    notifyChange({ immediate: true });
  }

  function convertBlock(block, newType) {
    pushUndo();
    const wasCode = block.type === "code";
    const plain = wasCode ? String(block.code || "") : stripInline(block.text || "");
    const priorText = wasCode ? plain : String(block.text || "");
    if (newType === "code") {
      block.code = block.type === "code" ? block.code : plain;
      block.type = "code"; block.text = "";
      rerenderBlock(block.id);
      blockEl(block.id)?.querySelector(".code-input")?.focus();
    } else if (newType === "details") {
      const lines = priorText.split("\n");
      block.type = "details";
      block.summary = lines.length > 1 ? stripInline(lines[0]) : stripInline(priorText);
      block.text = lines.length > 1 ? lines.slice(1).join("\n").trim() : "";
      block.openTag = "<details>";
      block.defaultOpen = false;
      block.isOpen = true;
      block.isEditing = true;
      block.hasSummary = true;
      block.sameLineSummary = false;
      block.singleLine = false;
      block.blankAfterSummary = true;
      block.blankBeforeClose = true;
      rerenderBlock(block.id);
      blockEl(block.id)?.querySelector(".details-summary-input")?.focus();
    } else if (newType === "hr") {
      block.type = "hr";
      rerenderBlock(block.id);
      const nb = { id: uid(), type: "paragraph", text: "" };
      insertBlockAfter(block.id, nb);
      focusBlock(nb.id, 0);
    } else {
      block.type = newType;
      if (newType === "heading" && !block.level) block.level = 1;
      if (newType === "todo" && block.checked == null) block.checked = false;
      if (newType === "callout" && !block.calloutType) block.calloutType = "info";
      block.text = priorText;
      rerenderBlock(block.id);
      focusBlock(block.id, "end");
    }
    renumberMarkers();
    notifyChange({ immediate: true });
  }

  function splitBlock(block, elRoot) {
    pushUndo();
    const range = window.getSelection().getRangeAt(0);
    const beforeRange = document.createRange();
    beforeRange.selectNodeContents(elRoot);
    beforeRange.setEnd(range.startContainer, range.startOffset);
    const afterRange = document.createRange();
    afterRange.selectNodeContents(elRoot);
    afterRange.setStart(range.endContainer, range.endOffset);
    const beforeRaw = serializeNodes(beforeRange.cloneContents().childNodes).replace(/\n+$/, "");
    const afterRaw = serializeNodes(afterRange.cloneContents().childNodes).replace(/^\n+/, "");

    if (!beforeRaw.trim() && !afterRaw.trim() && ["bullet", "numbered", "todo", "quote", "callout", "heading"].includes(block.type)) {
      block.type = "paragraph"; block.level = undefined;
      block.text = "";
      rerenderBlock(block.id);
      focusBlock(block.id, 0);
      notifyChange({ immediate: true });
      return;
    }
    block.text = beforeRaw;
    const newType = (block.type === "heading" || block.type === "callout") ? "paragraph" : block.type;
    const nb = { id: uid(), type: newType, text: afterRaw, checked: false };
    if (newType === "todo") nb.checked = false;
    if (newType === "bullet" || newType === "numbered" || newType === "todo") nb.indent = block.indent || 0;
    insertBlockAfter(block.id, nb);
    rerenderBlock(block.id);
    focusBlock(nb.id, 0);
    notifyChange();
  }

  function focusBlock(id, offset = "end") {
    const b = byId(id);
    if (!b) return;
    activeId = id;
    markActive();
    const wrap = blockEl(id);
    if (!wrap) return;
    wrap.scrollIntoView({ block: "nearest", behavior: "auto" });
    if (b.type === "code") { wrap.querySelector(".code-input")?.focus(); return; }
    if (b.type === "details") {
      const target = b.isEditing
        ? wrap.querySelector(".details-summary-input")
        : wrap.querySelector(".details-toggle");
      target?.focus();
      return;
    }
    if (b.type === "youtube" && b.status === "editing") { wrap.querySelector(".yt-url-input")?.focus(); return; }
    const ed = wrap.querySelector(".block-editable");
    if (!ed) return;
    ed.focus();
    setCaretByPlainOffset(ed, offset === "end" ? ed.textContent.length : offset === "start" ? 0 : offset);
  }

  function handleBackspaceAtStart(block, elRoot) {
    const idx = blocks.findIndex((b) => b.id === block.id);
    const isEmpty = !String(block.text || "").trim();
    if (isEmpty && block.type !== "paragraph") {
      pushUndo();
      block.type = "paragraph"; block.text = "";
      rerenderBlock(block.id);
      focusBlock(block.id, 0);
      notifyChange({ immediate: true });
      return true;
    }
    if (idx <= 0) return false;
    const prev = blocks[idx - 1];
    if (!TEXT_TYPES.has(prev.type)) {
      if (block.type !== "paragraph") {
        pushUndo();
        block.type = "paragraph";
        rerenderBlock(block.id);
        focusBlock(block.id, 0);
        notifyChange({ immediate: true });
        return true;
      }
      if (isEmpty && blocks.length > 1) {
        // Boş paragrafta Backspace: üstteki kartı/bloğu değil, bu boş paragrafı sil!
        pushUndo();
        blocks.splice(idx, 1);
        blockEl(block.id)?.remove();
        const nextFocus = blocks[Math.min(idx, blocks.length - 1)] || blocks[idx - 1];
        if (nextFocus) focusBlock(nextFocus.id, TEXT_TYPES.has(nextFocus.type) ? 0 : "end");
        renumberMarkers();
        notifyChange({ immediate: true });
        return true;
      }
      return false;
    }
    pushUndo();
    syncTextBlock(prev);
    syncTextBlock(block);
    const prevPlainLen = editableOf(prev.id)?.textContent.length ?? stripInline(prev.text || "").length;
    prev.text = String(prev.text || "") + String(block.text || "");
    blocks.splice(idx, 1);
    blockEl(block.id)?.remove();
    rerenderBlock(prev.id);
    focusBlock(prev.id, prevPlainLen);
    notifyChange({ immediate: true });
    return true;
  }

  // ------------------------------------------------------------- YouTube

  function submitYoutube(blockId, rawUrl) {
    const idx = blocks.findIndex((b) => b.id === blockId);
    if (idx === -1) return;
    const url = String(rawUrl || "").trim();
    const videoId = parseYouTubeId(url);
    if (!videoId) {
      callbacks.onMessage?.("Geçerli bir YouTube bağlantısı değil.", "error");
      return;
    }
    const block = blocks[idx];
    const gen = noteGen;
    block.type = "youtube";
    block.url = url;
    block.videoId = videoId;
    block.title = "YouTube videosu";
    block.authorName = "";
    block.thumbnail = youtubeThumb(videoId);
    block.status = "loading";
    block.warning = "";
    rerenderBlock(block.id);
    notifyChange(); // hemen [YouTube videosu](url) olarak kaydedilir
    const finish = (video, fallback) => {
      if (gen !== noteGen) return;
      const cur = byId(block.id);
      if (!cur || cur.type !== "youtube") return;
      cur.url = video?.url || url;
      cur.videoId = video?.videoId || videoId;
      cur.title = video?.title || "YouTube videosu";
      cur.authorName = video?.authorName || "";
      cur.thumbnail = video?.thumbnail && /^https:\/\//i.test(video.thumbnail)
        ? video.thumbnail
        : youtubeThumb(cur.videoId || videoId);
      cur.status = fallback ? "fallback" : "ready";
      cur.warning = fallback ? "Başlık alınamadı — bağlantı korundu." : "";
      rerenderBlock(cur.id);
      notifyChange();
    };
    Promise.resolve()
      .then(() => callbacks.fetchYoutube?.(url))
      .then((res) => {
        if (res?.fallback) finish(res.video, true);
        else finish(res?.video || res, false);
      })
      .catch((err) => {
        if (err?.video) finish(err.video, true);
        else finish(null, true);
      });
  }

  function insertYoutube(url, afterId) {
    const videoId = parseYouTubeId(url);
    if (!videoId) return false;
    const idx = afterId ? blocks.findIndex((b) => b.id === afterId) : -1;
    const active = idx === -1 ? null : blocks[idx];
    if (active && TEXT_TYPES.has(active.type) && !String(active.text || "").trim()) {
      const yt = { id: active.id, type: "youtube", url: "", videoId: null, title: "YouTube videosu", authorName: "", thumbnail: "", status: "editing", warning: "" };
      blocks[idx] = yt;
      submitYoutube(yt.id, url);
      focusBlock(yt.id, 0);
      return true;
    }
    const yt = { id: uid(), type: "youtube", url: "", videoId: null, title: "YouTube videosu", authorName: "", thumbnail: "", status: "editing", warning: "" };
    if (idx === -1) {
      blocks.push(yt);
      container.appendChild(buildBlockElement(yt));
    } else {
      blocks.splice(idx + 1, 0, yt);
      blockEl(active.id)?.after(buildBlockElement(yt));
    }
    submitYoutube(yt.id, url);
    return true;
  }

  function insertLinkPreview(url, afterId) {
    const safeUrl = httpUrl(url);
    if (!safeUrl) return false;
    const idx = afterId ? blocks.findIndex((b) => b.id === afterId) : -1;
    const active = idx === -1 ? null : blocks[idx];
    const preview = {
      id: uid(), type: "linkPreview", url: safeUrl, title: safeUrl,
      rawMarkdown: safeUrl, status: "idle", preview: null,
    };
    if (active && TEXT_TYPES.has(active.type) && !String(active.text || "").trim()) {
      preview.id = active.id;
      blocks[idx] = preview;
      rerenderBlock(preview.id);
    } else if (idx === -1) {
      blocks.push(preview);
      container.appendChild(buildBlockElement(preview));
    } else {
      blocks.splice(idx + 1, 0, preview);
      blockEl(active.id)?.after(buildBlockElement(preview));
    }
    notifyChange();
    return true;
  }

  // ------------------------------------------------------------- Dosya yükleme

  function uploadBlock(block, file) {
    const gen = noteGen;
    block.uploadState = "uploading";
    block.fileName = file.name;
    pendingFiles.set(block.id, file);
    rerenderBlock(block.id);
    Promise.resolve()
      .then(() => callbacks.uploadFile?.(file))
      .then((asset) => {
        if (gen !== noteGen) return;
        const cur = byId(block.id);
        if (!cur) return;
        pendingFiles.delete(block.id);
        cur.uploadState = undefined;
        cur.name = asset.name;
        const img = asset.isImage ?? isImageName(asset.name);
        const aud = !img && isAudioName(asset.name);
        cur.type = img ? "image" : aud ? "audio" : "file";
        if (img) { cur.url = ""; cur.alt = asset.name; }
        if (aud) { cur.path = asset.path || `assets/${asset.name}`; cur.title = asset.name; cur.embedRaw = asset.name; }
        cur.className = undefined;
        rerenderBlock(cur.id);
        notifyChange();
        callbacks.onMessage?.(`"${asset.name}" yüklendi.`, "success");
      })
      .catch(() => {
        if (gen !== noteGen) return;
        const cur = byId(block.id);
        if (!cur) return;
        cur.uploadState = "error";
        rerenderBlock(cur.id);
        callbacks.onMessage?.(`"${file.name}" yüklenemedi. Tekrar deneyebilirsiniz.`, "error");
      });
  }

  function insertFiles(files, afterId = null) {
    const list = [...(files || [])];
    if (!list.length) return;
    let insertAfter = afterId || activeId;
    for (const file of list) {
      const isImg = isImageName(file.name) || file.type.startsWith("image/");
      const block = {
        id: uid(), type: isImg ? "image" : "file",
        name: "", url: "", alt: file.name, fileName: file.name, uploadState: "uploading",
      };
      if (insertAfter && byId(insertAfter)) {
        const idx = blocks.findIndex((b) => b.id === insertAfter);
        blocks.splice(idx + 1, 0, block);
        blockEl(insertAfter)?.after(buildBlockElement(block));
      } else {
        blocks.push(block);
        container.appendChild(buildBlockElement(block));
      }
      insertAfter = block.id;
      uploadBlock(block, file);
    }
    const target = blocks.find((b) => b.fileName && b.uploadState === "uploading");
    if (target) blockEl(target.id)?.scrollIntoView({ block: "nearest" });
  }

  // ------------------------------------------------------------- blok menüsü

  function openBlockMenu(block, anchorEl) {
    const rect = anchorEl.getBoundingClientRect();
    const items = [];
    const multiCount = selectedIds.size > 1 && selectedIds.has(block.id) ? selectedIds.size : 0;
    if (!multiCount && (TEXT_TYPES.has(block.type) || block.type === "code")) {
      const push = (id, label, iconName, hint) => items.push({ id, label, iconName, hint });
      push("paragraph", "Metin", "type", "¶");
      push("heading1", "Başlık 1", "heading-1", "H1");
      push("heading2", "Başlık 2", "heading-2", "H2");
      push("heading3", "Başlık 3", "heading-3", "H3");
      push("todo", "Yapılacaklar", "check-square", "☐");
      push("bullet", "Madde", "list", "•");
      push("numbered", "Numaralı liste", "list-ordered", "1.");
      push("quote", "Alıntı", "quote", "“”");
      push("callout", "Bilgi kutusu", "info", "[!info]");
      push("details", "Açılır bölüm", "chevron-right", "▶");
      if (block.type !== "code") push("code", "Kod bloğu", "code", "```");
      items.push({ id: "__sep1", label: "", separator: true });
    } else if (!multiCount && block.type === "details") {
      items.push({
        id: block.isEditing ? "done-details" : "edit-details",
        label: block.isEditing ? "Önizlemeye dön" : "İçeriği düzenle",
        iconName: "edit",
      });
      items.push({ id: "__sep1", label: "", separator: true });
    }
    if (!multiCount) {
      const idx = blocks.findIndex((b) => b.id === block.id);
      if (idx > 0) items.push({ id: "move-up", label: "Yukarı taşı", iconName: "chevron-up", hint: "Alt+Shift+↑" });
      if (idx !== -1 && idx < blocks.length - 1) items.push({ id: "move-down", label: "Aşağı taşı", iconName: "chevron-down", hint: "Alt+Shift+↓" });
      items.push({ id: "duplicate", label: "Çoğalt", iconName: "copy", hint: "Ctrl+D" });
      items.push({ id: "__sep2", label: "", separator: true });
    }
    items.push({
      id: "delete",
      label: multiCount ? `${multiCount} bloğu sil` : "Bloğu sil",
      iconName: "trash",
      danger: true,
    });
    openPopup({
      items, activeIndex: 0, kind: "block", blockId: block.id, anchorRect: rect,
      returnTo: anchorEl.querySelector?.(".block-editable") || document.activeElement,
      onSelect: (item) => {
        const cur = byId(block.id);
        if (!cur) return;
        if (item.id === "delete") { removeBlock(cur.id); return; }
        if (item.id === "duplicate") { duplicateBlock(cur.id); return; }
        if (item.id === "move-up") { moveBlockByDelta(cur.id, -1); return; }
        if (item.id === "move-down") { moveBlockByDelta(cur.id, 1); return; }
        if (item.id === "edit-details") {
          cur.isEditing = true;
          cur.isOpen = true;
          rerenderBlock(cur.id);
          blockEl(cur.id)?.querySelector(".details-summary-input")?.focus();
          return;
        }
        if (item.id === "done-details") {
          syncAll();
          cur.isEditing = false;
          rerenderBlock(cur.id);
          return;
        }
        if (item.id.startsWith("heading")) { cur.level = Number(item.id.slice(-1)); convertBlock(cur, "heading"); return; }
        convertBlock(cur, item.id);
      },
    });
  }

  // ------------------------------------------------------------- olaylar

  function handleTextInput(block, elRoot, { immediate = false } = {}) {
    pushUndo({ fromTyping: true });
    syncTextBlock(block);
    syncEmptyClass(elRoot);
    notifyChange({ immediate });
    if (tryShortcut(block, elRoot)) return;
    if (popup?.kind === "wiki" && popup.blockId === block.id) {
      if (updateWikiMenu(block, elRoot)) return;
    }
    if (wikiQueryOf(elRoot) !== null) {
      if (popup?.kind === "slash") closePopup(false);
      updateWikiMenu(block, elRoot);
      return;
    }
    if (popup?.kind === "slash" && popup.blockId === block.id) {
      if (openSlashMenu(block, elRoot)) return;
    }
    const before = textBeforeCaret(elRoot);
    if (/(^|[\s\n])\/([^\s/]*)$/.test(before)) {
      openSlashMenu(block, elRoot);
      return;
    }
    if (popup?.kind === "slash") closePopup(false);
    tryAutoformat(block, elRoot);
  }

  container.addEventListener("input", (e) => {
    const blockWrap = e.target.closest(".block");
    if (!blockWrap) return;
    if (e.target.closest?.(".db-block, .md-table-block")) return;
    const block = byId(blockWrap.dataset.id);
    if (!block) return;
    if (e.target.classList.contains("code-input")) {
      pushUndo({ fromTyping: true });
      block.code = e.target.value;
      autoResizeCode(e.target);
      notifyChange();
      return;
    }
    if (e.target.classList.contains("code-lang")) {
      // Yalnızca dil belirtecini güncelle; info string'deki title gibi
      // diğer nitelikler serileştirmede korunur.
      block.lang = e.target.value.trim();
      notifyChange();
      return;
    }
    if (e.target.classList.contains("details-summary-input")) {
      pushUndo({ fromTyping: true });
      block.summary = e.target.value;
      block.hasSummary = true;
      notifyChange();
      return;
    }
    if (e.target.classList.contains("details-body-input")) {
      pushUndo({ fromTyping: true });
      block.text = e.target.value;
      autoResizeCode(e.target);
      notifyChange();
      return;
    }
    if (e.target.classList.contains("block-editable")) {
      const isDelete = typeof e.inputType === "string" && e.inputType.startsWith("delete");
      handleTextInput(block, e.target, { immediate: isDelete });
    }
  });

  // Ctrl+Backspace / Ctrl+Delete sonrası Chromium'da input olayı kaçsa bile değişikliği yakala
  container.addEventListener("keyup", (e) => {
    if (e.key !== "Backspace" && e.key !== "Delete") return;
    const ed = e.target.closest?.(".block-editable");
    if (!ed) return;
    const blockWrap = ed.closest(".block");
    const block = blockWrap ? byId(blockWrap.dataset.id) : null;
    if (!block) return;
    const prevText = block.text;
    syncTextBlock(block);
    if (block.text !== prevText) {
      notifyChange({ immediate: true });
    }
  });

  container.addEventListener("submit", (e) => {
    const form = e.target.closest("[data-yt-form]");
    if (!form) return;
    e.preventDefault();
    const input = form.querySelector(".yt-url-input");
    submitYoutube(form.dataset.ytForm, input?.value || "");
  });

  // Çoklu blok seçimi veya bloklar arası seçimde global klavye olayları
  document.addEventListener("keydown", (e) => {
    if (container.hidden || !document.contains(container)) return;
    const targetTag = e.target?.tagName;
    const inOtherInput = (targetTag === "INPUT" || targetTag === "TEXTAREA") && !container.contains(e.target);
    if (inOtherInput) return;

    const mod = e.ctrlKey || e.metaKey;

    // Geri al / Yinele (editör içindeyken veya blok seçiliyken)
    if (mod && !e.altKey && (container.contains(document.activeElement) || selectedIds.size > 0)) {
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) {
        if (undo()) { e.preventDefault(); return; }
      } else if ((k === "z" && e.shiftKey) || k === "y") {
        if (redo()) { e.preventDefault(); return; }
      }
    }

    // Açık çoklu blok seçimi (selectedIds)
    if (selectedIds.size > 0) {
      if (e.key === "Backspace" || e.key === "Delete") {
        e.preventDefault();
        removeBlocks(selectedIds);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        clearBlockSelection({ clearDomSelection: true });
        return;
      }
      if (mod && !e.altKey && e.key.toLowerCase() === "a") {
        e.preventDefault();
        selectedIds.clear();
        for (const b of blocks) selectedIds.add(b.id);
        selectionAnchorId = blocks[0]?.id || null;
        selectionFocusId = blocks[blocks.length - 1]?.id || null;
        syncBlockSelectionUI();
        syncDomRangeForSelectedBlocks();
        hideFormatBar();
        return;
      }
      if (e.shiftKey && !mod && !e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        e.preventDefault();
        const delta = e.key === "ArrowUp" ? -1 : 1;
        const anchor = selectionAnchorId || blocks.find((b) => selectedIds.has(b.id))?.id;
        const curFocus = selectionFocusId || anchor;
        const curIdx = blocks.findIndex((b) => b.id === curFocus);
        if (anchor && curIdx !== -1) {
          const nextIdx = Math.max(0, Math.min(blocks.length - 1, curIdx + delta));
          selectBlockRange(anchor, blocks[nextIdx].id);
          syncDomRangeForSelectedBlocks();
          blockEl(blocks[nextIdx].id)?.scrollIntoView({ block: "nearest" });
        }
        return;
      }
    }

    // Tarayıcı üzerinden birden fazla blok boyunca yapılan metin seçimi
    const cross = getCrossBlockSelection();
    if (cross) {
      if (e.key === "Backspace" || e.key === "Delete") {
        e.preventDefault();
        deleteCrossBlockSelection(cross);
        return;
      }
      if (e.key === "Enter" && !e.shiftKey && !mod && !e.altKey) {
        e.preventDefault();
        deleteCrossBlockSelection(cross);
        const cur = activeId ? byId(activeId) : null;
        const curEd = cur ? editableOf(cur.id) : null;
        if (cur && curEd) splitBlock(cur, curEd);
        return;
      }
      if (e.key.length === 1 && !mod && !e.altKey) {
        e.preventDefault();
        deleteCrossBlockSelection(cross, { insertText: e.key });
        return;
      }
    }
  });

  // Çoklu blok kopyala / kes (temiz Markdown olarak)
  document.addEventListener("copy", (e) => {
    if (container.hidden) return;
    if (selectedIds.size > 0) {
      const chosen = blocks.filter((b) => selectedIds.has(b.id));
      if (!chosen.length) return;
      e.preventDefault();
      syncAll();
      e.clipboardData?.setData("text/plain", serializeBlocks(chosen, { notePath: callbacks.getNotePath?.() || "" }));
      return;
    }
    const cross = getCrossBlockSelection();
    if (cross) {
      e.preventDefault();
      syncAll();
      const slice = blocks.slice(cross.startIdx, cross.endIdx + 1);
      e.clipboardData?.setData("text/plain", serializeBlocks(slice, { notePath: callbacks.getNotePath?.() || "" }));
    }
  });

  document.addEventListener("cut", (e) => {
    if (container.hidden) return;
    if (selectedIds.size > 0) {
      const chosen = blocks.filter((b) => selectedIds.has(b.id));
      if (!chosen.length) return;
      e.preventDefault();
      syncAll();
      e.clipboardData?.setData("text/plain", serializeBlocks(chosen, { notePath: callbacks.getNotePath?.() || "" }));
      removeBlocks(selectedIds);
      return;
    }
    const cross = getCrossBlockSelection();
    if (cross) {
      e.preventDefault();
      syncAll();
      const slice = blocks.slice(cross.startIdx, cross.endIdx + 1);
      e.clipboardData?.setData("text/plain", serializeBlocks(slice, { notePath: callbacks.getNotePath?.() || "" }));
      deleteCrossBlockSelection(cross);
    }
  });

  document.addEventListener("paste", (e) => {
    if (container.hidden || !document.contains(container)) return;
    if (selectedIds.size === 0) return;
    const targetTag = e.target?.tagName;
    const inOtherInput = (targetTag === "INPUT" || targetTag === "TEXTAREA") && !container.contains(e.target);
    if (inOtherInput) return;
    const text = e.clipboardData?.getData("text/plain") || "";
    if (!text) return;
    e.preventDefault();
    const idxs = blocks
      .map((b, i) => (selectedIds.has(b.id) ? i : -1))
      .filter((i) => i !== -1);
    if (!idxs.length) return;
    const parsed = parseBlocks(text).filter((b) => !(b.type === "paragraph" && !String(b.text || "").trim()));
    const replacement = parsed.length ? parsed : [{ id: uid(), type: "paragraph", text }];
    pushUndo();
    hideFormatBar();
    closePopup(false);
    const firstIdx = idxs[0];
    for (let i = blocks.length - 1; i >= 0; i -= 1) {
      if (!selectedIds.has(blocks[i].id)) continue;
      pendingFiles.delete(blocks[i].id);
      blockEl(blocks[i].id)?.remove();
      blocks.splice(i, 1);
    }
    clearBlockSelection({ clearDomSelection: true });
    blocks.splice(firstIdx, 0, ...replacement);
    const anchorBefore = firstIdx > 0 ? blockEl(blocks[firstIdx - 1].id) : null;
    const freshEls = replacement.map((b) => buildBlockElement(b));
    let cursor = anchorBefore;
    for (const node of freshEls) {
      if (cursor) cursor.after(node);
      else container.prepend(node);
      cursor = node;
    }
    renumberMarkers();
    const lastNew = replacement[replacement.length - 1];
    focusBlock(lastNew.id, TEXT_TYPES.has(lastNew.type) ? "end" : 0);
    notifyChange({ immediate: true });
  });

  document.addEventListener("selectionchange", () => {
    if (container.hidden) { hideFormatBar(); return; }
    updateFormatBar();
  });

  container.addEventListener("keydown", (e) => {
    // Açık popover klavye denetimi en üstte
    if (popup && (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === "Escape" || e.key === "Tab")) {
      if (e.key === "ArrowDown") { e.preventDefault(); movePopupActive(1); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); movePopupActive(-1); return; }
      if (e.key === "Enter") { e.preventDefault(); selectPopupItem(popup.active); return; }
      if (e.key === "Escape") { e.preventDefault(); closePopup(true); return; }
      if (e.key === "Tab") { closePopup(false); return; }
    }

    // Wikilink çipi klavye ile: odak çipteyken Enter/Space hedefi açar.
    const wikiChip = e.target.closest?.("[data-wiki]");
    if (wikiChip && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      callbacks.onWikiClick?.(wikiChip.dataset.title, wikiChip.dataset.heading || "");
      return;
    }

    const blockWrap = e.target.closest(".block");
    if (!blockWrap) return;
    if (e.target.closest?.(".db-block, .md-table-block")) return;
    const block = byId(blockWrap.dataset.id);
    if (!block) return;

    // Alt+Shift+Up/Down ile bloğu yukarı/aşağı taşı
    if (e.altKey && e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      moveBlockByDelta(block.id, e.key === "ArrowUp" ? -1 : 1);
      return;
    }

    // Ctrl+D ile bloğu çoğalt
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "d") {
      e.preventDefault();
      duplicateBlock(block.id);
      return;
    }

    if (e.target.classList.contains("code-input")) {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        pushUndo();
        syncAll();
        const nb = { id: uid(), type: "paragraph", text: "" };
        insertBlockAfter(block.id, nb);
        focusBlock(nb.id, 0);
        notifyChange({ immediate: true });
      } else if (e.key === "Tab") {
        e.preventDefault();
        pushUndo({ fromTyping: true });
        const ta = e.target;
        ta.setRangeText("  ", ta.selectionStart, ta.selectionEnd, "end");
        block.code = ta.value;
        autoResizeCode(ta);
        notifyChange();
      }
      return;
    }
    if (e.target.classList.contains("code-lang") && e.key === "Enter") {
      e.preventDefault();
      blockEl(block.id)?.querySelector(".code-input")?.focus();
      return;
    }
    if (e.target.classList.contains("details-summary-input")) {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter" || e.key === "Escape") {
        e.preventDefault();
        syncAll();
        block.isEditing = false;
        rerenderBlock(block.id);
        notifyChange({ immediate: true });
      } else if (e.key === "Enter") {
        e.preventDefault();
        blockEl(block.id)?.querySelector(".details-body-input")?.focus();
      }
      return;
    }
    if (e.target.classList.contains("details-body-input")) {
      if (((e.ctrlKey || e.metaKey) && e.key === "Enter") || e.key === "Escape") {
        e.preventDefault();
        syncAll();
        block.isEditing = false;
        rerenderBlock(block.id);
        notifyChange({ immediate: true });
      } else if (e.key === "Tab") {
        e.preventDefault();
        pushUndo({ fromTyping: true });
        const ta = e.target;
        ta.setRangeText("  ", ta.selectionStart, ta.selectionEnd, "end");
        block.text = ta.value;
        autoResizeCode(ta);
        notifyChange();
      }
      return;
    }
    if (e.target.classList.contains("yt-url-input")) return; // form submit halleder

    const ed = e.target.closest(".block-editable");
    if (!ed) return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === "a") {
        // İki aşamalı Ctrl+A: ilk basışta mevcut blok, ikinci basışta tüm bloklar
        const sel = window.getSelection();
        const plainLen = ed.textContent.length;
        const selectedLen = sel ? sel.toString().length : 0;
        if (plainLen === 0 || selectedLen >= plainLen) {
          e.preventDefault();
          sel?.removeAllRanges();
          ed.blur();
          selectedIds.clear();
          for (const b of blocks) selectedIds.add(b.id);
          selectionAnchorId = blocks[0]?.id || null;
          selectionFocusId = blocks[blocks.length - 1]?.id || null;
          syncBlockSelectionUI();
          syncDomRangeForSelectedBlocks();
          hideFormatBar();
          return;
        }
      }
      if (k === "b") { e.preventDefault(); applyInlineFormat("bold"); return; }
      if (k === "i") { e.preventDefault(); applyInlineFormat("italic"); return; }
      if (k === "e") { e.preventDefault(); applyInlineFormat("code"); return; }
      if (k === "x" && e.shiftKey) { e.preventDefault(); applyInlineFormat("strike"); return; }
      if (k === "k" && e.shiftKey) { e.preventDefault(); applyInlineFormat("link"); return; }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      syncTextBlock(block);
      splitBlock(block, ed);
      return;
    }
    const sel = window.getSelection();
    const isCollapsed = !sel || !sel.rangeCount || sel.isCollapsed;
    const off = plainOffsetIn(ed);
    if (e.key === "Backspace" && isCollapsed && off === 0) {
      if (handleBackspaceAtStart(block, ed)) e.preventDefault();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && (e.key === "Backspace" || e.key === "Delete")) {
      const targetId = block.id;
      const beforeText = block.text;
      requestAnimationFrame(() => {
        const cur = byId(targetId);
        if (!cur) return;
        syncTextBlock(cur);
        if (cur.text !== beforeText) {
          notifyChange({ immediate: true });
        }
      });
    }
    if (e.key === "Delete" && isCollapsed && off !== null && off === ed.textContent.length) {
      const idx = blocks.findIndex((b) => b.id === block.id);
      const next = blocks[idx + 1];
      if (next) {
        e.preventDefault();
        if (TEXT_TYPES.has(next.type) && TEXT_TYPES.has(block.type)) {
          pushUndo();
          syncTextBlock(block); syncTextBlock(next);
          const len = ed.textContent.length;
          block.text = String(block.text || "") + String(next.text || "");
          blocks.splice(idx + 1, 1);
          blockEl(next.id)?.remove();
          rerenderBlock(block.id, { keepCaretOffset: len });
          renumberMarkers();
          notifyChange({ immediate: true });
        } else if (!TEXT_TYPES.has(next.type) && next.type !== "code" && next.type !== "details" && next.type !== "table" && next.type !== "database") {
          pushUndo();
          pendingFiles.delete(next.id);
          blocks.splice(idx + 1, 1);
          blockEl(next.id)?.remove();
          renumberMarkers();
          notifyChange({ immediate: true });
        }
      }
      return;
    }
    if (e.key === "ArrowUp" && !e.shiftKey && off === 0) {
      const idx = blocks.findIndex((b) => b.id === block.id);
      const prev = blocks[idx - 1];
      if (prev && TEXT_TYPES.has(prev.type)) { e.preventDefault(); focusBlock(prev.id, "end"); }
      return;
    }
    if (e.key === "ArrowDown" && !e.shiftKey && off === ed.textContent.length) {
      const idx = blocks.findIndex((b) => b.id === block.id);
      const next = blocks[idx + 1];
      if (next && TEXT_TYPES.has(next.type)) { e.preventDefault(); focusBlock(next.id, 0); }
      return;
    }
    if (e.key === "Tab") {
      e.preventDefault();
      if (LIST_TYPES.has(block.type)) {
        pushUndo();
        syncTextBlock(block);
        block.indent = Math.max(0, (block.indent || 0) + (e.shiftKey ? -2 : 2));
        rerenderBlock(block.id, { keepCaretOffset: off });
        notifyChange({ immediate: true });
        return;
      }
      pushUndo({ fromTyping: true });
      document.execCommand("insertText", false, "  ");
      syncTextBlock(block);
      notifyChange();
    }
  });

  // Blok sürükle-bırak sıralama
  function clearDropIndicators() {
    container.querySelectorAll(".block.drop-before, .block.drop-after").forEach((n) => {
      n.classList.remove("drop-before", "drop-after");
    });
  }

  container.addEventListener("dragstart", (e) => {
    const grip = e.target.closest?.(".gutter-grip");
    if (!grip) return;
    const wrap = grip.closest(".block");
    if (!wrap) return;
    draggingBlockId = wrap.dataset.id;
    wrap.classList.add("is-dragging");
    closePopup(false);
    hideFormatBar();
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/x-murekkep-block", draggingBlockId);
  });

  container.addEventListener("dragover", (e) => {
    if (!draggingBlockId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const targetWrap = e.target.closest?.(".block");
    if (!targetWrap || targetWrap.dataset.id === draggingBlockId) {
      clearDropIndicators();
      dragDropTargetId = null;
      return;
    }
    const rect = targetWrap.getBoundingClientRect();
    const pos = e.clientY < rect.top + rect.height / 2 ? "before" : "after";
    clearDropIndicators();
    targetWrap.classList.add(pos === "before" ? "drop-before" : "drop-after");
    dragDropTargetId = targetWrap.dataset.id;
    dragDropPos = pos;
  });

  container.addEventListener("drop", (e) => {
    if (!draggingBlockId) return;
    e.preventDefault();
    const moving = selectedIds.size > 1 && selectedIds.has(draggingBlockId)
      ? [...selectedIds]
      : [draggingBlockId];
    const targetId = dragDropTargetId;
    const pos = dragDropPos;
    clearDropIndicators();
    container.querySelectorAll(".block.is-dragging").forEach((n) => n.classList.remove("is-dragging"));
    draggingBlockId = null;
    dragDropTargetId = null;
    if (targetId) moveBlocksToTarget(moving, targetId, pos);
  });

  container.addEventListener("dragend", () => {
    draggingBlockId = null;
    dragDropTargetId = null;
    clearDropIndicators();
    container.querySelectorAll(".block.is-dragging").forEach((n) => n.classList.remove("is-dragging"));
  });

  container.addEventListener("click", (e) => {
    if (suppressNextClickClear) {
      e.stopPropagation();
      return;
    }
    const chip = e.target.closest("[data-wiki]");
    if (chip) {
      e.preventDefault();
      callbacks.onWikiClick?.(chip.dataset.title, chip.dataset.heading || "");
      return;
    }
    const embed = e.target.closest("[data-embed]");
    if (embed) {
      e.preventDefault();
      callbacks.onMessage?.("Gömülü görsel bloğa çevrilmedi; Markdown kaynağında düzenlenebilir.", "info");
      return;
    }
    const link = e.target.closest("a.inline-link");
    if (link) {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const href = link.getAttribute("href") || "";
        if (isSafeUrl(href)) window.open(href, "_blank", "noopener,noreferrer");
      }
      // Düz tık: contentEditable içinde caret konumlandırmaya bırak (sayfada gezinme yok).
      return;
    }
    const actionEl = e.target.closest("[data-action]");
    if (!actionEl) {
      if (selectedIds.size > 0) clearBlockSelection();
      return;
    }
    const blockWrap = e.target.closest(".block");
    const block = blockWrap ? byId(blockWrap.dataset.id) : null;
    if (!block) return;
    const action = actionEl.dataset.action;
    if (action === "toggle-todo") {
      pushUndo();
      block.checked = !block.checked;
      actionEl.setAttribute("aria-checked", block.checked ? "true" : "false");
      actionEl.textContent = "";
      if (block.checked) actionEl.appendChild(icon("check", 13));
      editableOf(block.id)?.classList.toggle("is-done", block.checked);
      notifyChange({ immediate: true });
    } else if (action === "cycle-callout") {
      pushUndo();
      const curTone = calloutToneOf(block.calloutType);
      const nextTone = CALLOUT_ORDER[(CALLOUT_ORDER.indexOf(curTone) + 1) % CALLOUT_ORDER.length];
      block.calloutType = nextTone;
      rerenderBlock(block.id);
      notifyChange({ immediate: true });
    } else if (action === "toggle-details") {
      block.isOpen = !block.isOpen;
      const box = actionEl.closest(".details-box");
      if (box) {
        box.dataset.open = block.isOpen ? "true" : "false";
        actionEl.setAttribute("aria-expanded", block.isOpen ? "true" : "false");
        const content = box.querySelector(":scope > .details-content");
        if (content) content.hidden = !block.isOpen;
      }
    } else if (action === "toggle-nested-details") {
      const box = actionEl.closest(".details-box");
      if (box) {
        const nextOpen = box.dataset.open !== "true";
        box.dataset.open = nextOpen ? "true" : "false";
        actionEl.setAttribute("aria-expanded", nextOpen ? "true" : "false");
        const content = box.querySelector(":scope > .details-content");
        if (content) content.hidden = !nextOpen;
      }
    } else if (action === "edit-details") {
      block.isEditing = true;
      block.isOpen = true;
      rerenderBlock(block.id);
      blockEl(block.id)?.querySelector(".details-summary-input")?.focus();
    } else if (action === "done-details") {
      syncAll();
      block.isEditing = false;
      rerenderBlock(block.id);
      notifyChange({ immediate: true });
    } else if (action === "copy-nested-code") {
      const codeWrap = actionEl.closest(".details-code");
      const codeText = codeWrap?.querySelector("pre")?.textContent || "";
      navigator.clipboard?.writeText(codeText).then(() => {
        actionEl.textContent = "Kopyalandı";
        actionEl.classList.add("is-copied");
        setTimeout(() => {
          if (document.contains(actionEl)) {
            actionEl.textContent = "Kopyala";
            actionEl.classList.remove("is-copied");
          }
        }, 1600);
      }).catch(() => {
        callbacks.onMessage?.("Panoya kopyalanamadı.", "error");
      });
    } else if (action === "cycle-audio-rate") {
      const rates = [1, 1.25, 1.5, 0.75];
      const curRate = Number(actionEl.dataset.rate || "1");
      const nextRate = rates[(rates.indexOf(curRate) + 1) % rates.length];
      actionEl.dataset.rate = String(nextRate);
      actionEl.textContent = `${nextRate}×`;
      actionEl.setAttribute("aria-label", `Oynatma hızı: ${nextRate}×`);
      const player = actionEl.closest(".audio-block")?.querySelector("audio");
      if (player) player.playbackRate = nextRate;
    } else if (action === "remove-block") {
      removeBlock(block.id);
    } else if (action === "retry-upload") {
      const file = pendingFiles.get(block.id);
      if (file) uploadBlock(block, file);
      else callbacks.onMessage?.("Dosya yeniden yüklenemiyor; dosyayı tekrar bırakın.", "error");
    } else if (action === "copy-code") {
      const codeText = String(block.code || "");
      navigator.clipboard?.writeText(codeText).then(() => {
        actionEl.textContent = "Kopyalandı";
        actionEl.classList.add("is-copied");
        setTimeout(() => {
          if (document.contains(actionEl)) {
            actionEl.textContent = "Kopyala";
            actionEl.classList.remove("is-copied");
          }
        }, 1600);
      }).catch(() => {
        callbacks.onMessage?.("Panoya kopyalanamadı.", "error");
      });
    } else if (action === "add-block") {
      pushUndo();
      const nb = { id: uid(), type: "paragraph", text: "" };
      insertBlockAfter(block.id, nb);
      focusBlock(nb.id, 0);
    } else if (action === "block-menu") {
      if (e.shiftKey && selectionAnchorId) {
        selectBlockRange(selectionAnchorId, block.id);
        syncDomRangeForSelectedBlocks();
        return;
      }
      if (e.ctrlKey || e.metaKey) {
        if (selectedIds.has(block.id)) selectedIds.delete(block.id);
        else selectedIds.add(block.id);
        selectionAnchorId = block.id;
        selectionFocusId = block.id;
        syncBlockSelectionUI();
        if (selectedIds.size > 0) syncDomRangeForSelectedBlocks();
        return;
      }
      selectionAnchorId = block.id;
      selectionFocusId = block.id;
      openBlockMenu(block, actionEl);
    } else if (action === "edit-drawing") {
      if (block.name && callbacks.onEditDrawing) {
        callbacks.onEditDrawing(block.name, block.id);
      }
    } else if (action === "image-open") {
      const src = actionEl.getAttribute("src") || "";
      const alt = actionEl.getAttribute("alt") || block.name || "";
      if (src && callbacks.onImageClick) callbacks.onImageClick(src, alt);
      else callbacks.onMessage?.("Görseller vault/assets klasöründe saklanır.", "info");
    }
  });

  // Bloklar arası fareyle sürükleyerek çoklu seçim (contenteditable sınırını aşar)
  function stopDragAutoScroll() {
    if (dragAutoScrollRaf) {
      cancelAnimationFrame(dragAutoScrollRaf);
      dragAutoScrollRaf = 0;
    }
  }

  function stepDragAutoScroll() {
    dragAutoScrollRaf = 0;
    if (!dragSelect || !dragSelect.active) return;
    const scroller = root.closest(".page-scroll");
    if (!scroller) return;
    const rect = scroller.getBoundingClientRect();
    const edge = 48;
    let dy = 0;
    if (lastPointerY < rect.top + edge) {
      dy = -Math.max(4, Math.round(((rect.top + edge - lastPointerY) / edge) * 18));
    } else if (lastPointerY > rect.bottom - edge) {
      dy = Math.max(4, Math.round(((lastPointerY - (rect.bottom - edge)) / edge) * 18));
    }
    if (dy !== 0) {
      const prevTop = scroller.scrollTop;
      scroller.scrollTop += dy;
      if (scroller.scrollTop !== prevTop) {
        const targetId = blockIdAtY(lastPointerY);
        if (targetId) selectBlockRange(dragSelect.startBlockId, targetId);
      }
    }
    dragAutoScrollRaf = requestAnimationFrame(stepDragAutoScroll);
  }

  function finishDragSelect() {
    stopDragAutoScroll();
    if (!dragSelect) return;
    const wasActive = dragSelect.active;
    dragSelect = null;
    if (wasActive) {
      container.classList.remove("is-block-selecting");
      suppressNextClickClear = true;
      setTimeout(() => { suppressNextClickClear = false; }, 0);
      if (selectedIds.size > 0) {
        syncDomRangeForSelectedBlocks();
      }
    }
  }

  const dragSurface = root.closest(".page-scroll") || root;
  dragSurface.addEventListener("click", (e) => {
    if (!suppressNextClickClear) return;
    suppressNextClickClear = false;
    e.preventDefault();
    e.stopPropagation();
  }, true);

  dragSurface.addEventListener("mousedown", (e) => {
    if (container.hidden || e.button !== 0) return;
    if (root.classList.contains("is-inking") || dragSurface.classList.contains("is-inking")) return;
    // Scrollbar tıklamasını yoksay
    if (dragSurface !== root && e.target === dragSurface && e.clientX >= dragSurface.clientWidth + dragSurface.getBoundingClientRect().left) {
      return;
    }
    if (e.target.closest(".page-head, .journal-tomorrow-card, .journal-future-banner, .rich-safety-note, .source-editor, .source-hint, .page-loading, .toc-panel, aside")) {
      if (selectedIds.size > 0) clearBlockSelection({ clearDomSelection: true });
      return;
    }
    if (e.target.closest(".gutter-grip, .gutter-btn, button, input, textarea, select, audio, video, .code-block, .details-box, .db-block, .md-table-block, .audio-block, [data-wiki], [data-embed]")) {
      return;
    }
    const directWrap = e.target.closest?.(".block");
    const insideContainer = directWrap && container.contains(directWrap);
    const onEmptySurface = e.target === container
      || e.target === root
      || e.target === dragSurface
      || e.target.classList?.contains("page-layout");
    if (!insideContainer && !onEmptySurface) return;
    if (!insideContainer) {
      const cRect = container.getBoundingClientRect();
      if (e.clientY < cRect.top - 8) return;
    }

    const startBlockId = insideContainer ? directWrap.dataset.id : blockIdAtY(e.clientY);
    if (!startBlockId) return;

    if (e.shiftKey && selectedIds.size > 0 && selectionAnchorId) {
      e.preventDefault();
      selectBlockRange(selectionAnchorId, startBlockId);
      syncDomRangeForSelectedBlocks();
      suppressNextClickClear = true;
      setTimeout(() => { suppressNextClickClear = false; }, 0);
      return;
    }

    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (selectedIds.size > 0) {
      clearBlockSelection({ clearDomSelection: true });
    }

    dragSelect = {
      startBlockId,
      startX: e.clientX,
      startY: e.clientY,
      startedInEditable: !!e.target.closest?.(".block-editable"),
      active: false,
    };
    lastPointerY = e.clientY;
  });

  window.addEventListener("mousemove", (e) => {
    if (!dragSelect) return;
    if ((e.buttons & 1) === 0) {
      finishDragSelect();
      return;
    }
    lastPointerY = e.clientY;
    const targetBlockId = blockIdAtY(e.clientY);
    if (!targetBlockId) return;

    if (!dragSelect.active) {
      const crossedBlock = targetBlockId !== dragSelect.startBlockId;
      const movedEnough = !dragSelect.startedInEditable
        && Math.hypot(e.clientX - dragSelect.startX, e.clientY - dragSelect.startY) >= 6;
      if (!crossedBlock && !movedEnough) return;

      dragSelect.active = true;
      if (document.activeElement && container.contains(document.activeElement)) {
        document.activeElement.blur();
      }
      window.getSelection()?.removeAllRanges();
      hideFormatBar();
      closePopup(false);
      container.classList.add("is-block-selecting");
      if (!dragAutoScrollRaf) {
        dragAutoScrollRaf = requestAnimationFrame(stepDragAutoScroll);
      }
    }

    e.preventDefault();
    selectBlockRange(dragSelect.startBlockId, targetBlockId);
  });

  window.addEventListener("mouseup", () => {
    if (dragSelect) finishDragSelect();
  });

  window.addEventListener("blur", () => {
    if (dragSelect) finishDragSelect();
  });

  // Sayfanın altındaki boş alana tıklayınca son bloğa odaklan veya yeni paragraf aç
  root.addEventListener("click", (e) => {
    if (suppressNextClickClear) return;
    if (container.hidden) return;
    if (e.target !== root && e.target !== container) return;
    if (selectedIds.size > 0) clearBlockSelection({ clearDomSelection: true });
    const last = blocks[blocks.length - 1];
    if (last && last.type === "paragraph" && !String(last.text || "").trim()) {
      focusBlock(last.id, 0);
    } else {
      const nb = { id: uid(), type: "paragraph", text: "" };
      insertBlockAfter(last?.id || null, nb);
      focusBlock(nb.id, 0);
    }
  });

  container.addEventListener("focusin", (e) => {
    const wrap = e.target.closest(".block");
    if (wrap) {
      activeId = wrap.dataset.id;
      markActive();
      if (popup && popup.blockId && popup.blockId !== wrap.dataset.id) closePopup(false);
    }
  });

  // Menü açıkken başka bir yere tıklamak menüyü kapatır; klavye olayları
  // artık eski bloğun menüsüne gitmez.
  document.addEventListener("pointerdown", (e) => {
    if (popup && !popup.el.contains(e.target)) closePopup(false);
    if (!formatBar.hidden && !formatBar.contains(e.target)) {
      requestAnimationFrame(() => updateFormatBar());
    }
  }, true);

  container.addEventListener("paste", (e) => {
    const data = e.clipboardData;
    if (!data) return;
    const blockWrap = e.target.closest(".block");
    const block = blockWrap ? byId(blockWrap.dataset.id) : null;
    const ed = e.target.closest(".block-editable");

    if (data.files && data.files.length) {
      e.preventDefault();
      insertFiles([...data.files], block?.id || null);
      return;
    }
    const text = data.getData("text/plain") || "";
    const trimmed = text.trim();
    // YouTube kartı yalnızca gerçek metin bloğuna yapıştırmada açılır;
    // kod bloğu / URL girişi / diğer alanlarda düz yapıştırma olur.
    const inEditable = !!e.target.closest(".block-editable");
    if (inEditable && parseYouTubeId(trimmed) && /^\S+$/.test(trimmed)) {
      e.preventDefault();
      if (block) insertYoutube(trimmed, block.id);
      return;
    }
    if (inEditable && /^https?:\/\/\S+$/i.test(trimmed) && httpUrl(trimmed)) {
      e.preventDefault();
      if (block) insertLinkPreview(trimmed, block.id);
      return;
    }
    if (!ed || !block) return;
    e.preventDefault();
    const cross = getCrossBlockSelection();
    if (cross) {
      deleteCrossBlockSelection(cross, { insertText: text });
      return;
    }
    // Çok satırlı yapıştırma: boş bloktaysa blok blok böl
    const isEmptyBlock = !String(block.text || "").trim();
    if (isEmptyBlock && /\n/.test(trimmed)) {
      const parsed = parseBlocks(text).filter((b) => !(b.type === "paragraph" && !b.text.trim()));
      if (parsed.length > 1 || (parsed.length === 1 && parsed[0].type !== "paragraph")) {
        pushUndo();
        const idx = blocks.findIndex((b) => b.id === block.id);
        blocks.splice(idx, 1, ...parsed);
        const freshEls = parsed.map((b) => buildBlockElement(b));
        const old = blockEl(block.id);
        let last = old;
        freshEls.forEach((n) => { if (last) last.after(n); else container.appendChild(n); last = n; });
        old?.remove();
        renumberMarkers();
        focusBlock(parsed[parsed.length - 1].id, "end");
        notifyChange({ immediate: true });
        return;
      }
    }
    pushUndo({ fromTyping: true });
    if (!document.execCommand("insertText", false, text)) {
      const sel = window.getSelection();
      if (sel.rangeCount) {
        const range = sel.getRangeAt(0);
        range.deleteContents();
        range.insertNode(document.createTextNode(text));
        range.collapse(false);
      }
    }
    handleTextInput(block, ed);
  });

  // Sürükle-bırak (yalnızca dışarıdan bırakılan dosyalar için; sayfa içi sürüklemeleri yoksay)
  let internalDrag = false;
  document.addEventListener("dragstart", () => { internalDrag = true; }, true);
  document.addEventListener("dragend", () => {
    internalDrag = false;
    dragDepth = 0;
    dropOverlay.classList.remove("is-visible");
  }, true);

  function isExternalFileDrag(e) {
    if (internalDrag || draggingBlockId) return false;
    return !!e.dataTransfer?.types?.includes("Files");
  }

  root.addEventListener("dragenter", (e) => {
    if (!isExternalFileDrag(e)) return;
    dragDepth += 1;
    dropOverlay.classList.add("is-visible");
  });
  root.addEventListener("dragover", (e) => {
    if (isExternalFileDrag(e)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    }
  });
  root.addEventListener("dragleave", (e) => {
    if (!isExternalFileDrag(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropOverlay.classList.remove("is-visible");
  });
  root.addEventListener("drop", (e) => {
    const external = isExternalFileDrag(e);
    internalDrag = false;
    dragDepth = 0;
    dropOverlay.classList.remove("is-visible");
    if (!external) return;
    if (e.dataTransfer?.files?.length) {
      e.preventDefault();
      insertFiles([...e.dataTransfer.files], activeId);
    }
  });
  document.addEventListener("dragover", (e) => { if (isExternalFileDrag(e)) e.preventDefault(); });
  document.addEventListener("drop", (e) => {
    if (isExternalFileDrag(e)) e.preventDefault();
    internalDrag = false;
  });
  document.addEventListener("scroll", (e) => {
    if (!formatBar.hidden) hideFormatBar();
    if (!popup || popup.el.contains(e.target)) return;
    // Kaydırma menüyü kapatmaz; bağlı olduğu bloğun altında yeniden konumlanır.
    const anchor = (popup.blockId && blockEl(popup.blockId)) || popup.returnTo;
    if (anchor && document.contains(anchor)) positionPopup(anchor.getBoundingClientRect());
  }, true);
  window.addEventListener("resize", () => { closePopup(false); hideFormatBar(); });

  // ------------------------------------------------------------- genel API

  return {
    setBlocks(newBlocks, { focus = false } = {}) {
      noteGen += 1;
      closePopup(false);
      hideFormatBar();
      clearBlockSelection();
      undoStack = [];
      redoStack = [];
      undoTypingPending = false;
      clearTimeout(undoTypingTimer);
      blocks = newBlocks && newBlocks.length ? newBlocks : [{ id: uid(), type: "paragraph", text: "" }];
      wikiCache = [];
      renderAll();
      if (blocks[0]) activeId = blocks[0].id;
      markActive();
      if (focus) focusBlock(blocks[0].id, 0);
    },
    getBlocks() {
      syncAll();
      return blocks;
    },
    serializeBody() {
      syncAll();
      return serializeBlocks(blocks, { notePath: callbacks.getNotePath?.() || "" });
    },
    getWordCount() {
      let n = 0;
      for (const b of blocks) {
        if (b.type === "table") {
          const all = [...(b.headers || []), ...(b.rows || []).flat()].join(" ");
          const words = stripInline(all).match(/\S+/g);
          if (words) n += words.length;
          continue;
        }
        if (b.type === "database") {
          const d = b.data || {};
          const parts = [d.title || ""];
          for (const row of d.rows || []) {
            if (row.notes) parts.push(row.notes);
            for (const val of Object.values(row.values || {})) {
              if (typeof val === "string") parts.push(val);
            }
          }
          const words = stripInline(parts.join(" ")).match(/\S+/g);
          if (words) n += words.length;
          continue;
        }
        const t = b.type === "code"
          ? String(b.code || "")
          : b.type === "details"
            ? [b.summary, b.text].filter(Boolean).join(" ")
            : String(b.text || "");
        const words = stripInline(t).match(/\S+/g);
        if (words) n += words.length;
      }
      return n;
    },
    getHeadings() {
      return blocks
        .filter((b) => b.type === "heading")
        .map((b) => ({ id: b.id, level: b.level || 1, text: stripInline(b.text || "") }));
    },
    getTodoStats() {
      let total = 0;
      let done = 0;
      const walkTodos = (list) => {
        for (const b of list || []) {
          if (b.type === "todo") {
            total += 1;
            if (b.checked) done += 1;
          } else if (b.type === "details" && b.text) {
            walkTodos(parseBlocks(b.text));
          }
        }
      };
      walkTodos(blocks);
      return { total, done };
    },
    focusBlock,
    focusFirst() {
      if (blocks.length) focusBlock(blocks[0].id, 0);
    },
    scrollToBlock(id) {
      const n = blockEl(id);
      if (!n) return false;
      n.scrollIntoView({ block: "center", behavior: "smooth" });
      n.classList.add("block-flash");
      setTimeout(() => n.classList.remove("block-flash"), 1200);
      focusBlock(id, 0);
      return true;
    },
    insertFiles,
    insertImageAsset(asset, afterId = null) {
      if (!asset || !asset.name) return null;
      pushUndo();
      const targetId = afterId || activeId || (blocks[blocks.length - 1]?.id ?? null);
      const targetIdx = targetId ? blocks.findIndex((b) => b.id === targetId) : -1;
      const imgBlock = {
        id: uid(),
        type: "image",
        name: asset.name,
        url: asset.url || `/api/assets/${encodeURIComponent(asset.name)}`,
        alt: asset.name,
        raw: asset.markdown || `![[${asset.name}]]`,
        cacheBust: asset.mtime || Date.now(),
      };
      if (targetIdx !== -1 && blocks[targetIdx].type === "paragraph" && !String(blocks[targetIdx].text || "").trim()) {
        imgBlock.id = blocks[targetIdx].id;
        blocks[targetIdx] = imgBlock;
        rerenderBlock(imgBlock.id);
        const nb = { id: uid(), type: "paragraph", text: "" };
        blocks.splice(targetIdx + 1, 0, nb);
        blockEl(imgBlock.id)?.after(buildBlockElement(nb));
        focusBlock(nb.id, 0);
      } else {
        insertBlockAfter(targetId, imgBlock);
        const nb = { id: uid(), type: "paragraph", text: "" };
        insertBlockAfter(imgBlock.id, nb);
        focusBlock(nb.id, 0);
      }
      notifyChange({ immediate: true });
      return imgBlock;
    },
    insertAudioAsset(audio, afterId = null) {
      if (!audio || !audio.name) return null;
      pushUndo();
      const targetId = afterId || activeId || (blocks[blocks.length - 1]?.id ?? null);
      const targetIdx = targetId ? blocks.findIndex((b) => b.id === targetId) : -1;
      const embedTarget = audio.embedTarget || audio.name;
      const audBlock = {
        id: uid(),
        type: "audio",
        name: audio.name,
        path: audio.path || embedTarget,
        title: audio.title || audio.name,
        embedRaw: embedTarget,
        cacheBust: audio.mtime || Date.now(),
      };
      if (targetIdx !== -1 && blocks[targetIdx].type === "paragraph" && !String(blocks[targetIdx].text || "").trim()) {
        audBlock.id = blocks[targetIdx].id;
        blocks[targetIdx] = audBlock;
        rerenderBlock(audBlock.id);
        const nb = { id: uid(), type: "paragraph", text: "" };
        blocks.splice(targetIdx + 1, 0, nb);
        blockEl(audBlock.id)?.after(buildBlockElement(nb));
        focusBlock(nb.id, 0);
      } else {
        insertBlockAfter(targetId, audBlock);
        const nb = { id: uid(), type: "paragraph", text: "" };
        insertBlockAfter(audBlock.id, nb);
        focusBlock(nb.id, 0);
      }
      notifyChange({ immediate: true });
      return audBlock;
    },
    insertDatabaseBlock(data, afterId = null) {
      pushUndo();
      const targetId = afterId || activeId || (blocks[blocks.length - 1]?.id ?? null);
      const targetIdx = targetId ? blocks.findIndex((b) => b.id === targetId) : -1;
      const dbBlock = {
        id: uid(),
        type: "database",
        fence: "```",
        info: "murekkep-db",
        data: cloneDbData(data || createEmptyDatabase()),
      };
      if (targetIdx !== -1 && blocks[targetIdx].type === "paragraph" && !String(blocks[targetIdx].text || "").trim()) {
        dbBlock.id = blocks[targetIdx].id;
        blocks[targetIdx] = dbBlock;
        rerenderBlock(dbBlock.id);
      } else {
        insertBlockAfter(targetId, dbBlock);
      }
      notifyChange({ immediate: true });
      return dbBlock;
    },
    refreshAssetImages(assetName, version = Date.now()) {
      if (!assetName) return;
      for (const b of blocks) {
        if (b.type === "image" && b.name === assetName) {
          b.cacheBust = version;
          rerenderBlock(b.id);
        }
      }
    },
    insertYoutubeUrl(url) {
      return insertYoutube(url, activeId);
    },
    undo,
    redo,
    closeMenus() { closePopup(false); hideFormatBar(); },
    isMenuOpen() { return !!popup; },
    getActiveBlockId() { return activeId; },
  };
}
