// database.js — Notion-benzeri not içi veritabanı bloğu (Tablo + Bağlı Galeri +
// Sütun tipleri + Alt hesaplamalar + Satır detay penceresi).
// Kullanıcı içeriği asla innerHTML ile basılmaz; tüm DOM textContent ile kurulur.

import { uid, foldTr } from "./markdown.js";

const SVG_NS = "http://www.w3.org/2000/svg";

function icon(name, size = 15) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.6");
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

export const DB_COL_TYPES = [
  { id: "title", label: "Başlık (Ana)" },
  { id: "text", label: "Metin" },
  { id: "date", label: "Tarih" },
  { id: "select", label: "Seçim etiketi" },
  { id: "number", label: "Sayı" },
  { id: "percent", label: "Yüzde (%)" },
  { id: "currency", label: "Para birimi" },
  { id: "progress", label: "İlerleme çubuğu" },
  { id: "checkbox", label: "Onay kutusu" },
];

export const DB_TAG_COLORS = [
  { id: "gray", label: "Gri" },
  { id: "green", label: "Yeşil" },
  { id: "red", label: "Kırmızı" },
  { id: "blue", label: "Mavi" },
  { id: "amber", label: "Sarı" },
  { id: "purple", label: "Mor" },
  { id: "teal", label: "Turkuaz" },
  { id: "pink", label: "Pembe" },
];

export const DB_CALCS = [
  { id: "none", label: "Yok" },
  { id: "count", label: "Satır sayısı (COUNT)" },
  { id: "sum", label: "Toplam (SUM)" },
  { id: "avg", label: "Ortalama (AVG)" },
  { id: "min", label: "En düşük (MIN)" },
  { id: "max", label: "En yüksek (MAX)" },
  { id: "checked", label: "İşaretli sayısı" },
  { id: "percentChecked", label: "İşaretli oranı (%)" },
  { id: "percentUnchecked", label: "İşaretsiz oranı (%)" },
];

const COL_TYPE_BADGE = {
  title: "Aa",
  text: "≡",
  date: "📅",
  select: "◉",
  number: "#",
  percent: "%",
  currency: "$",
  progress: "▬",
  checkbox: "☑",
};

function todayIso() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function createTradingJournalDatabase() {
  return {
    version: 1,
    title: "Trades",
    views: {
      table: true,
      gallery: true,
      galleryTitle: "Trades Gallery",
      galleryCols: 5,
      galleryProps: ["winLoss"],
    },
    columns: [
      { id: "asset", name: "Asset", type: "title", calc: "count" },
      { id: "date", name: "Date", type: "date", calc: "none" },
      {
        id: "direction", name: "Direction", type: "select", calc: "none",
        options: [
          { label: "Long", color: "green" },
          { label: "Short", color: "red" },
        ],
      },
      {
        id: "tradeType", name: "Trade Type", type: "select", calc: "none",
        options: [
          { label: "Day Trade", color: "gray" },
          { label: "Swing", color: "blue" },
          { label: "Scalp", color: "purple" },
        ],
      },
      {
        id: "play", name: "Play / Setup", type: "select", calc: "none",
        options: [
          { label: "Continuation", color: "gray" },
          { label: "Reversal", color: "amber" },
        ],
      },
      { id: "risk", name: "Risk %", type: "percent", calc: "none" },
      { id: "confidence", name: "Confidence", type: "progress", max: 10, calc: "none" },
      { id: "forecastRR", name: "Forecasted RR", type: "number", calc: "none" },
      { id: "winLoss", name: "Win/Loss", type: "checkbox", calc: "percentChecked" },
      { id: "closingRR", name: "Closing RR", type: "number", calc: "sum" },
      { id: "pnl", name: "PnL", type: "currency", currency: "$", calc: "sum" },
    ],
    rows: [
      {
        id: uid(),
        values: {
          asset: "E/U",
          date: todayIso(),
          direction: "Long",
          tradeType: "Day Trade",
          play: "Continuation",
          risk: 1,
          confidence: 8,
          forecastRR: 2,
          winLoss: true,
          closingRR: 2,
          pnl: 100,
        },
        notes: "",
        images: [],
      },
    ],
  };
}

export function createEmptyDatabase() {
  return {
    version: 1,
    title: "Veritabanı",
    views: {
      table: true,
      gallery: true,
      galleryTitle: "Galeri",
      galleryCols: 4,
      galleryProps: ["status", "done"],
    },
    columns: [
      { id: "title", name: "Ad", type: "title", calc: "count" },
      { id: "date", name: "Tarih", type: "date", calc: "none" },
      {
        id: "status", name: "Durum", type: "select", calc: "none",
        options: [
          { label: "Planlandı", color: "gray" },
          { label: "Devam ediyor", color: "blue" },
          { label: "Tamamlandı", color: "green" },
        ],
      },
      { id: "done", name: "Onay", type: "checkbox", calc: "percentChecked" },
      { id: "value", name: "Değer", type: "number", calc: "sum" },
    ],
    rows: [
      {
        id: uid(),
        values: { title: "İlk kayıt", date: todayIso(), status: "Planlandı", done: false, value: 0 },
        notes: "",
        images: [],
      },
    ],
  };
}

export function cloneDbData(data) {
  try {
    return JSON.parse(JSON.stringify(data || {}));
  } catch (_) {
    return createEmptyDatabase();
  }
}

export function normalizeDbData(raw) {
  const d = (raw && typeof raw === "object") ? raw : createEmptyDatabase();
  if (!d.title || typeof d.title !== "string") d.title = "Veritabanı";
  if (!d.views || typeof d.views !== "object") {
    d.views = { table: true, gallery: false, galleryTitle: "Galeri", galleryCols: 4, galleryProps: [] };
  }
  if (typeof d.views.table !== "boolean") d.views.table = true;
  if (typeof d.views.gallery !== "boolean") d.views.gallery = false;
  if (!d.views.galleryTitle) d.views.galleryTitle = `${d.title} Gallery`;
  if (![3, 4, 5].includes(Number(d.views.galleryCols))) d.views.galleryCols = 5;
  if (!Array.isArray(d.views.galleryProps)) d.views.galleryProps = [];
  if (!Array.isArray(d.columns) || !d.columns.length) {
    d.columns = [{ id: "title", name: "Ad", type: "title", calc: "count" }];
  }
  for (const col of d.columns) {
    if (!col.id) col.id = uid();
    if (!col.name) col.name = "Sütun";
    if (!col.type) col.type = "text";
    if (!col.calc) col.calc = "none";
    if (col.type === "select" && !Array.isArray(col.options)) col.options = [];
    if (col.type === "progress" && !(Number(col.max) > 0)) col.max = 10;
    if (col.type === "currency" && !col.currency) col.currency = "$";
  }
  if (!d.columns.some((c) => c.type === "title")) {
    d.columns[0].type = "title";
  }
  if (!Array.isArray(d.rows)) d.rows = [];
  for (const row of d.rows) {
    if (!row.id) row.id = uid();
    if (!row.values || typeof row.values !== "object") row.values = {};
    if (typeof row.notes !== "string") row.notes = "";
    if (!Array.isArray(row.images)) row.images = [];
  }
  return d;
}

// ---------------------------------------------------------------- Biçimlendirme

const dateDisplayFmt = new Intl.DateTimeFormat("tr-TR", {
  day: "numeric",
  month: "long",
  year: "numeric",
});

function formatDateValue(raw) {
  if (!raw) return "";
  const m = String(raw).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(raw);
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(dt.getTime())) return String(raw);
  return dateDisplayFmt.format(dt);
}

function parseNum(v) {
  if (v === "" || v === null || v === undefined) return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(",", ".").replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? n : null;
}

function formatNumberClean(n, maxFrac = 2) {
  if (n === null || !Number.isFinite(n)) return "";
  const rounded = Math.round(n * 1000) / 1000;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(maxFrac).replace(/\.?0+$/, "");
}

function formatCurrency(n, sym = "$") {
  if (n === null || !Number.isFinite(n)) return "";
  const neg = n < 0;
  const abs = Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${neg ? "-" : ""}${sym}${abs}`;
}

function formatPercent(n) {
  if (n === null || !Number.isFinite(n)) return "";
  return `${n.toFixed(2)}%`;
}

function optionColorOf(col, label) {
  const opt = (col.options || []).find((o) => o.label === label);
  return opt?.color || "gray";
}

function computeCalculation(col, rows) {
  const calc = col.calc || "none";
  if (calc === "none") return "";
  if (calc === "count") return `COUNT ${rows.length}`;
  if (calc === "checked") {
    const c = rows.filter((r) => Boolean(r.values?.[col.id])).length;
    return `CHECKED ${c}`;
  }
  if (calc === "percentChecked" || calc === "percentUnchecked") {
    if (!rows.length) return "0%";
    const c = rows.filter((r) => Boolean(r.values?.[col.id])).length;
    const pct = calc === "percentChecked" ? (c / rows.length) * 100 : ((rows.length - c) / rows.length) * 100;
    return `${Number(pct.toFixed(3))}%`;
  }
  const nums = rows.map((r) => parseNum(r.values?.[col.id])).filter((n) => n !== null);
  if (!nums.length) {
    if (calc === "sum" && col.type === "currency") return `SUM ${formatCurrency(0, col.currency || "$")}`;
    return "";
  }
  let val = 0;
  let prefix = "";
  if (calc === "sum") { val = nums.reduce((a, b) => a + b, 0); prefix = "SUM"; }
  else if (calc === "avg") { val = nums.reduce((a, b) => a + b, 0) / nums.length; prefix = "AVG"; }
  else if (calc === "min") { val = Math.min(...nums); prefix = "MIN"; }
  else if (calc === "max") { val = Math.max(...nums); prefix = "MAX"; }
  else return "";

  if (col.type === "currency") return `${prefix} ${formatCurrency(val, col.currency || "$")}`;
  if (col.type === "percent") return `${prefix} ${formatPercent(val)}`;
  return `${prefix} ${formatNumberClean(val, 2)}`;
}

// ---------------------------------------------------------------- Yüzen açılır menü (db-popover)

let activeDbPopover = null;

function closeDbPopover() {
  if (!activeDbPopover) return;
  activeDbPopover.remove();
  activeDbPopover = null;
}

function openDbPopover(anchorEl, contentEl, { width = 240 } = {}) {
  closeDbPopover();
  const pop = el("div", "db-popover");
  pop.appendChild(contentEl);
  document.body.appendChild(pop);
  activeDbPopover = pop;

  const rect = anchorEl.getBoundingClientRect();
  const w = Math.min(width, window.innerWidth - 16);
  pop.style.width = `${w}px`;
  const h = Math.min(pop.offsetHeight || 260, window.innerHeight - 16);
  let left = Math.max(8, Math.min(rect.left, window.innerWidth - w - 8));
  let top = rect.bottom + 6;
  if (top + h > window.innerHeight - 8) top = Math.max(8, rect.top - h - 6);
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
  return pop;
}

if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", (e) => {
    if (activeDbPopover && !activeDbPopover.contains(e.target)) closeDbPopover();
  }, true);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && activeDbPopover) {
      e.stopPropagation();
      closeDbPopover();
    }
  }, true);
}

// ---------------------------------------------------------------- Görünüm durumu (filtre/sırala/ara)

const viewStateByBlock = new Map();

function getViewState(blockId) {
  let st = viewStateByBlock.get(blockId);
  if (!st) {
    st = { search: "", searchOpen: false, filter: null, sort: null };
    viewStateByBlock.set(blockId, st);
  }
  return st;
}

function applyFilterAndSort(data, st) {
  let list = [...data.rows];
  const q = foldTr(st.search || "");
  if (q) {
    list = list.filter((row) => {
      const hay = [
        row.notes || "",
        ...Object.values(row.values || {}).map((v) => String(v ?? "")),
      ].join(" ");
      return foldTr(hay).includes(q);
    });
  }
  if (st.filter && st.filter.colId) {
    const { colId, value } = st.filter;
    const col = data.columns.find((c) => c.id === colId);
    if (col) {
      if (col.type === "checkbox") {
        const want = value === "true";
        list = list.filter((r) => Boolean(r.values?.[colId]) === want);
      } else if (value !== "") {
        const needle = foldTr(value);
        list = list.filter((r) => foldTr(String(r.values?.[colId] ?? "")).includes(needle));
      }
    }
  }
  if (st.sort && st.sort.colId) {
    const { colId, dir } = st.sort;
    const col = data.columns.find((c) => c.id === colId);
    if (col) {
      const mult = dir === "desc" ? -1 : 1;
      list.sort((a, b) => {
        const va = a.values?.[colId];
        const vb = b.values?.[colId];
        if (col.type === "number" || col.type === "percent" || col.type === "currency" || col.type === "progress") {
          const na = parseNum(va);
          const nb = parseNum(vb);
          if (na === null && nb === null) return 0;
          if (na === null) return 1;
          if (nb === null) return -1;
          return (na - nb) * mult;
        }
        if (col.type === "checkbox") {
          return ((va ? 1 : 0) - (vb ? 1 : 0)) * mult;
        }
        return String(va ?? "").localeCompare(String(vb ?? ""), "tr") * mult;
      });
    }
  }
  return list;
}

// ---------------------------------------------------------------- Ana Veritabanı Bloğu

export function renderDatabaseBlock(block, ctx) {
  const data = normalizeDbData(block.data);
  block.data = data;
  const st = getViewState(block.id);
  const titleCol = data.columns.find((c) => c.type === "title") || data.columns[0];
  const visibleRows = applyFilterAndSort(data, st);

  const root = el("div", "db-block");

  const commit = ({ rerender = true, immediate = true } = {}) => {
    ctx.onMutate?.({ rerender, immediate });
  };

  function addNewRow({ openDetail = false } = {}) {
    ctx.pushUndo?.();
    const values = {};
    for (const col of data.columns) {
      if (col.type === "date") values[col.id] = todayIso();
      else if (col.type === "checkbox") values[col.id] = false;
      else values[col.id] = "";
    }
    const row = { id: uid(), values, notes: "", images: [] };
    data.rows.push(row);
    commit({ rerender: true, immediate: true });
    if (openDetail) {
      ctx.onOpenRowDetail?.({ block, data, row, commit });
    }
  }

  function deleteRow(rowId) {
    const idx = data.rows.findIndex((r) => r.id === rowId);
    if (idx === -1) return;
    ctx.pushUndo?.();
    data.rows.splice(idx, 1);
    commit({ rerender: true, immediate: true });
  }

  // ---------------- Popover açıcılar

  function openSelectPopover(anchor, col, row) {
    const box = el("div", "db-pop-body");
    const curVal = String(row.values?.[col.id] ?? "");

    const list = el("div", "db-select-list");
    for (const opt of col.options || []) {
      const btn = el("button", `db-select-opt${opt.label === curVal ? " is-selected" : ""}`);
      btn.type = "button";
      const pill = el("span", "db-pill", opt.label);
      pill.dataset.color = opt.color || "gray";
      btn.appendChild(pill);
      if (opt.label === curVal) btn.appendChild(icon("check", 13));
      btn.addEventListener("click", () => {
        ctx.pushUndo?.();
        row.values[col.id] = opt.label;
        closeDbPopover();
        commit({ rerender: true });
      });
      list.appendChild(btn);
    }
    if (curVal) {
      const clr = el("button", "db-pop-action", "Seçimi temizle");
      clr.type = "button";
      clr.addEventListener("click", () => {
        ctx.pushUndo?.();
        row.values[col.id] = "";
        closeDbPopover();
        commit({ rerender: true });
      });
      list.appendChild(clr);
    }
    box.appendChild(list);

    const addForm = document.createElement("form");
    addForm.className = "db-add-opt-form";
    const inp = document.createElement("input");
    inp.type = "text";
    inp.className = "db-pop-input";
    inp.placeholder = "Yeni seçenek ekle…";
    addForm.appendChild(inp);

    let chosenColor = "gray";
    const swatches = el("div", "db-color-row");
    for (const c of DB_TAG_COLORS) {
      const sw = el("button", `db-color-dot${c.id === chosenColor ? " is-active" : ""}`);
      sw.type = "button";
      sw.dataset.color = c.id;
      sw.title = c.label;
      sw.addEventListener("click", () => {
        chosenColor = c.id;
        swatches.querySelectorAll(".db-color-dot").forEach((n) => n.classList.toggle("is-active", n === sw));
      });
      swatches.appendChild(sw);
    }
    addForm.appendChild(swatches);

    const sub = el("button", "mini-btn primary db-pop-submit", "Ekle ve Seç");
    sub.type = "submit";
    addForm.appendChild(sub);

    addForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const label = inp.value.trim();
      if (!label) return;
      ctx.pushUndo?.();
      if (!Array.isArray(col.options)) col.options = [];
      if (!col.options.some((o) => o.label === label)) {
        col.options.push({ label, color: chosenColor });
      }
      row.values[col.id] = label;
      closeDbPopover();
      commit({ rerender: true });
    });
    box.appendChild(addForm);
    openDbPopover(anchor, box, { width: 245 });
    requestAnimationFrame(() => inp.focus());
  }

  function openColumnMenu(anchor, col, colIdx) {
    const box = el("div", "db-pop-body");
    const nameIn = document.createElement("input");
    nameIn.type = "text";
    nameIn.className = "db-pop-input";
    nameIn.value = col.name;
    nameIn.placeholder = "Sütun adı";
    box.appendChild(nameIn);

    const typeSel = document.createElement("select");
    typeSel.className = "db-pop-select";
    for (const t of DB_COL_TYPES) {
      const opt = document.createElement("option");
      opt.value = t.id;
      opt.textContent = t.label;
      if (t.id === col.type) opt.selected = true;
      typeSel.appendChild(opt);
    }
    if (col.type === "title") typeSel.disabled = true;
    box.appendChild(typeSel);

    const extraRow = el("div", "db-pop-row");
    const currIn = document.createElement("input");
    currIn.type = "text";
    currIn.className = "db-pop-input";
    currIn.maxLength = 4;
    currIn.value = col.currency || "$";
    currIn.placeholder = "Para simgesi ($, €, ₺)";

    const maxIn = document.createElement("input");
    maxIn.type = "number";
    maxIn.className = "db-pop-input";
    maxIn.min = "1";
    maxIn.value = String(col.max || 10);
    maxIn.placeholder = "Maks değer (10)";

    const syncExtra = () => {
      extraRow.textContent = "";
      if (typeSel.value === "currency") extraRow.appendChild(currIn);
      else if (typeSel.value === "progress") extraRow.appendChild(maxIn);
    };
    syncExtra();
    typeSel.addEventListener("change", syncExtra);
    box.appendChild(extraRow);

    const saveBtn = el("button", "mini-btn primary db-pop-submit", "Kaydet");
    saveBtn.type = "button";
    saveBtn.addEventListener("click", () => {
      ctx.pushUndo?.();
      col.name = nameIn.value.trim() || col.name;
      if (col.type !== "title") col.type = typeSel.value;
      if (col.type === "currency") col.currency = currIn.value.trim() || "$";
      if (col.type === "progress") col.max = Math.max(1, Number(maxIn.value) || 10);
      if (col.type === "select" && !Array.isArray(col.options)) col.options = [];
      closeDbPopover();
      commit({ rerender: true });
    });
    box.appendChild(saveBtn);

    const actions = el("div", "db-pop-actions");
    if (colIdx > 0) {
      const leftBtn = el("button", "db-pop-action", "← Sola taşı");
      leftBtn.type = "button";
      leftBtn.addEventListener("click", () => {
        ctx.pushUndo?.();
        const [moved] = data.columns.splice(colIdx, 1);
        data.columns.splice(colIdx - 1, 0, moved);
        closeDbPopover();
        commit({ rerender: true });
      });
      actions.appendChild(leftBtn);
    }
    if (colIdx < data.columns.length - 1) {
      const rightBtn = el("button", "db-pop-action", "Sağa taşı →");
      rightBtn.type = "button";
      rightBtn.addEventListener("click", () => {
        ctx.pushUndo?.();
        const [moved] = data.columns.splice(colIdx, 1);
        data.columns.splice(colIdx + 1, 0, moved);
        closeDbPopover();
        commit({ rerender: true });
      });
      actions.appendChild(rightBtn);
    }
    if (col.type !== "title" && data.columns.length > 1) {
      const delBtn = el("button", "db-pop-action is-danger", "Sütunu sil");
      delBtn.type = "button";
      delBtn.addEventListener("click", () => {
        ctx.pushUndo?.();
        data.columns.splice(colIdx, 1);
        data.views.galleryProps = (data.views.galleryProps || []).filter((id) => id !== col.id);
        closeDbPopover();
        commit({ rerender: true });
      });
      actions.appendChild(delBtn);
    }
    box.appendChild(actions);
    openDbPopover(anchor, box, { width: 245 });
    requestAnimationFrame(() => nameIn.focus());
  }

  function openAddColumnPopover(anchor) {
    const form = document.createElement("form");
    form.className = "db-pop-body";
    form.appendChild(el("div", "db-pop-title", "Yeni sütun ekle"));
    const nameIn = document.createElement("input");
    nameIn.type = "text";
    nameIn.className = "db-pop-input";
    nameIn.placeholder = "ör. Session, Possible RR…";
    form.appendChild(nameIn);

    const typeSel = document.createElement("select");
    typeSel.className = "db-pop-select";
    for (const t of DB_COL_TYPES.filter((x) => x.id !== "title")) {
      const opt = document.createElement("option");
      opt.value = t.id;
      opt.textContent = t.label;
      typeSel.appendChild(opt);
    }
    form.appendChild(typeSel);

    const submit = el("button", "mini-btn primary db-pop-submit", "Sütun Ekle");
    submit.type = "submit";
    form.appendChild(submit);

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const name = nameIn.value.trim();
      if (!name) return;
      ctx.pushUndo?.();
      const type = typeSel.value;
      const newCol = {
        id: `c_${uid()}`,
        name,
        type,
        calc: type === "checkbox" ? "percentChecked" : (type === "number" || type === "currency") ? "sum" : "none",
      };
      if (type === "select") newCol.options = [];
      if (type === "currency") newCol.currency = "$";
      if (type === "progress") newCol.max = 10;
      data.columns.push(newCol);
      closeDbPopover();
      commit({ rerender: true });
    });

    openDbPopover(anchor, form, { width: 245 });
    requestAnimationFrame(() => nameIn.focus());
  }

  function openCalcPopover(anchor, col) {
    const box = el("div", "db-pop-body");
    box.appendChild(el("div", "db-pop-title", `${col.name} · Hesaplama`));
    const list = el("div", "db-pop-actions");
    const allowed = DB_CALCS.filter((c) => {
      if (c.id === "none" || c.id === "count") return true;
      if (col.type === "checkbox") return ["checked", "percentChecked", "percentUnchecked"].includes(c.id);
      if (["number", "percent", "currency", "progress"].includes(col.type)) {
        return ["sum", "avg", "min", "max"].includes(c.id);
      }
      return false;
    });
    for (const item of allowed) {
      const btn = el("button", `db-pop-action${col.calc === item.id ? " is-selected" : ""}`, item.label);
      btn.type = "button";
      btn.addEventListener("click", () => {
        ctx.pushUndo?.();
        col.calc = item.id;
        closeDbPopover();
        commit({ rerender: true });
      });
      list.appendChild(btn);
    }
    box.appendChild(list);
    openDbPopover(anchor, box, { width: 230 });
  }

  function openFilterPopover(anchor) {
    const box = el("div", "db-pop-body");
    box.appendChild(el("div", "db-pop-title", "Filtrele"));
    const colSel = document.createElement("select");
    colSel.className = "db-pop-select";
    for (const c of data.columns) {
      const opt = document.createElement("option");
      opt.value = c.id;
      opt.textContent = c.name;
      if (st.filter?.colId === c.id) opt.selected = true;
      colSel.appendChild(opt);
    }
    box.appendChild(colSel);

    const valWrap = el("div", "db-pop-row");
    let currentValInput = null;
    const renderValControl = () => {
      valWrap.textContent = "";
      const col = data.columns.find((c) => c.id === colSel.value);
      if (col?.type === "checkbox") {
        const sel = document.createElement("select");
        sel.className = "db-pop-select";
        for (const [v, lbl] of [["true", "İşaretli (Win)"], ["false", "İşaretsiz (Loss)"]]) {
          const o = document.createElement("option");
          o.value = v; o.textContent = lbl;
          if (st.filter?.value === v) o.selected = true;
          sel.appendChild(o);
        }
        currentValInput = sel;
        valWrap.appendChild(sel);
      } else if (col?.type === "select" && col.options?.length) {
        const sel = document.createElement("select");
        sel.className = "db-pop-select";
        const allOpt = document.createElement("option");
        allOpt.value = ""; allOpt.textContent = "Tümü";
        sel.appendChild(allOpt);
        for (const o of col.options) {
          const opt = document.createElement("option");
          opt.value = o.label; opt.textContent = o.label;
          if (st.filter?.value === o.label) opt.selected = true;
          sel.appendChild(opt);
        }
        currentValInput = sel;
        valWrap.appendChild(sel);
      } else {
        const inp = document.createElement("input");
        inp.type = "text";
        inp.className = "db-pop-input";
        inp.placeholder = "İçeren metin…";
        inp.value = st.filter?.colId === colSel.value ? (st.filter?.value || "") : "";
        currentValInput = inp;
        valWrap.appendChild(inp);
      }
    };
    renderValControl();
    colSel.addEventListener("change", renderValControl);
    box.appendChild(valWrap);

    const btnRow = el("div", "db-pop-btn-row");
    const applyBtn = el("button", "mini-btn primary", "Uygula");
    applyBtn.type = "button";
    applyBtn.addEventListener("click", () => {
      const val = currentValInput?.value ?? "";
      st.filter = val === "" ? null : { colId: colSel.value, value: val };
      closeDbPopover();
      ctx.rerenderOnly?.();
    });
    const clearBtn = el("button", "mini-btn", "Temizle");
    clearBtn.type = "button";
    clearBtn.addEventListener("click", () => {
      st.filter = null;
      closeDbPopover();
      ctx.rerenderOnly?.();
    });
    btnRow.appendChild(applyBtn);
    btnRow.appendChild(clearBtn);
    box.appendChild(btnRow);
    openDbPopover(anchor, box, { width: 250 });
  }

  function openSortPopover(anchor) {
    const box = el("div", "db-pop-body");
    box.appendChild(el("div", "db-pop-title", "Sırala"));
    const colSel = document.createElement("select");
    colSel.className = "db-pop-select";
    for (const c of data.columns) {
      const opt = document.createElement("option");
      opt.value = c.id;
      opt.textContent = c.name;
      if (st.sort?.colId === c.id) opt.selected = true;
      colSel.appendChild(opt);
    }
    box.appendChild(colSel);

    const dirSel = document.createElement("select");
    dirSel.className = "db-pop-select";
    for (const [v, lbl] of [["asc", "Artan (A→Z / 0→9)"], ["desc", "Azalan (Z→A / 9→0)"]]) {
      const opt = document.createElement("option");
      opt.value = v; opt.textContent = lbl;
      if (st.sort?.dir === v) opt.selected = true;
      dirSel.appendChild(opt);
    }
    box.appendChild(dirSel);

    const btnRow = el("div", "db-pop-btn-row");
    const applyBtn = el("button", "mini-btn primary", "Uygula");
    applyBtn.type = "button";
    applyBtn.addEventListener("click", () => {
      st.sort = { colId: colSel.value, dir: dirSel.value };
      closeDbPopover();
      ctx.rerenderOnly?.();
    });
    const clearBtn = el("button", "mini-btn", "Sıfırla");
    clearBtn.type = "button";
    clearBtn.addEventListener("click", () => {
      st.sort = null;
      closeDbPopover();
      ctx.rerenderOnly?.();
    });
    btnRow.appendChild(applyBtn);
    btnRow.appendChild(clearBtn);
    box.appendChild(btnRow);
    openDbPopover(anchor, box, { width: 245 });
  }

  function openGalleryPropsPopover(anchor) {
    const box = el("div", "db-pop-body");
    box.appendChild(el("div", "db-pop-title", "Kartta görünecek alanlar"));
    const list = el("div", "db-pop-checks");
    for (const col of data.columns) {
      if (col.id === titleCol.id) continue;
      const lbl = el("label", "db-pop-check");
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = (data.views.galleryProps || []).includes(col.id);
      cb.addEventListener("change", () => {
        ctx.pushUndo?.();
        const set = new Set(data.views.galleryProps || []);
        if (cb.checked) set.add(col.id);
        else set.delete(col.id);
        data.views.galleryProps = [...set];
        commit({ rerender: true });
      });
      lbl.appendChild(cb);
      lbl.appendChild(document.createTextNode(col.name));
      list.appendChild(lbl);
    }
    box.appendChild(list);

    box.appendChild(el("div", "db-pop-title", "Satır başına kart sayısı"));
    const colBtns = el("div", "db-pop-btn-row");
    for (const n of [3, 4, 5]) {
      const b = el("button", `mini-btn${data.views.galleryCols === n ? " primary" : ""}`, String(n));
      b.type = "button";
      b.addEventListener("click", () => {
        ctx.pushUndo?.();
        data.views.galleryCols = n;
        closeDbPopover();
        commit({ rerender: true });
      });
      colBtns.appendChild(b);
    }
    box.appendChild(colBtns);
    openDbPopover(anchor, box, { width: 235 });
  }

  // ---------------- Üst araç çubuğu (Başlık + Filtre/Sırala/Ara/Görünüm/+Yeni)

  const head = el("div", "db-head");
  const titleInput = document.createElement("input");
  titleInput.type = "text";
  titleInput.className = "db-title-input";
  titleInput.value = data.title || "Trades";
  titleInput.setAttribute("aria-label", "Veritabanı başlığı");
  titleInput.addEventListener("change", () => {
    ctx.pushUndo?.();
    data.title = titleInput.value.trim() || "Veritabanı";
    commit({ rerender: false });
  });
  head.appendChild(titleInput);

  const tools = el("div", "db-tools");

  const filterBtn = el("button", `db-tool-btn${st.filter ? " is-active" : ""}`);
  filterBtn.type = "button";
  filterBtn.title = "Filtrele";
  filterBtn.appendChild(icon("filter", 14));
  if (st.filter) {
    const fc = data.columns.find((c) => c.id === st.filter.colId);
    filterBtn.appendChild(el("span", "db-tool-badge", fc ? fc.name : "Filtre"));
  }
  filterBtn.addEventListener("click", () => openFilterPopover(filterBtn));
  tools.appendChild(filterBtn);

  const sortBtn = el("button", `db-tool-btn${st.sort ? " is-active" : ""}`);
  sortBtn.type = "button";
  sortBtn.title = "Sırala";
  sortBtn.appendChild(icon("arrow-up-down", 14));
  if (st.sort) {
    const sc = data.columns.find((c) => c.id === st.sort.colId);
    sortBtn.appendChild(el("span", "db-tool-badge", `${sc ? sc.name : ""} ${st.sort.dir === "desc" ? "↓" : "↑"}`));
  }
  sortBtn.addEventListener("click", () => openSortPopover(sortBtn));
  tools.appendChild(sortBtn);

  const searchBtn = el("button", `db-tool-btn${st.searchOpen || st.search ? " is-active" : ""}`);
  searchBtn.type = "button";
  searchBtn.title = "Tabloda ara";
  searchBtn.appendChild(icon("search", 14));
  searchBtn.addEventListener("click", () => {
    st.searchOpen = !st.searchOpen;
    if (!st.searchOpen) st.search = "";
    ctx.rerenderOnly?.();
  });
  tools.appendChild(searchBtn);

  const toggleTableBtn = el("button", `db-tool-btn${data.views.table ? " is-active" : ""}`);
  toggleTableBtn.type = "button";
  toggleTableBtn.title = "Tablo görünümünü aç/kapat";
  toggleTableBtn.appendChild(icon("table", 14));
  toggleTableBtn.addEventListener("click", () => {
    if (data.views.table && !data.views.gallery) return; // en az bir görünüm açık kalsın
    ctx.pushUndo?.();
    data.views.table = !data.views.table;
    commit({ rerender: true });
  });
  tools.appendChild(toggleTableBtn);

  const toggleGalleryBtn = el("button", `db-tool-btn${data.views.gallery ? " is-active" : ""}`);
  toggleGalleryBtn.type = "button";
  toggleGalleryBtn.title = "Bağlı Galeri görünümünü aç/kapat";
  toggleGalleryBtn.appendChild(icon("grid", 14));
  toggleGalleryBtn.addEventListener("click", () => {
    if (data.views.gallery && !data.views.table) return;
    ctx.pushUndo?.();
    data.views.gallery = !data.views.gallery;
    commit({ rerender: true });
  });
  tools.appendChild(toggleGalleryBtn);

  const newBtn = el("button", "db-new-btn", "Yeni");
  newBtn.type = "button";
  newBtn.prepend(icon("plus", 14));
  newBtn.addEventListener("click", () => addNewRow({ openDetail: false }));
  tools.appendChild(newBtn);

  head.appendChild(tools);
  root.appendChild(head);

  if (st.searchOpen) {
    const searchRow = el("div", "db-search-row");
    const sInp = document.createElement("input");
    sInp.type = "search";
    sInp.className = "db-search-input";
    sInp.placeholder = "Satırlarda ve notlarda ara…";
    sInp.value = st.search || "";
    sInp.addEventListener("input", () => {
      st.search = sInp.value;
      ctx.rerenderOnly?.();
    });
    searchRow.appendChild(sInp);
    root.appendChild(searchRow);
    requestAnimationFrame(() => {
      if (document.contains(sInp) && document.activeElement !== sInp) {
        sInp.focus();
        sInp.setSelectionRange(sInp.value.length, sInp.value.length);
      }
    });
  }

  // ---------------- 1) TABLO GÖRÜNÜMÜ

  if (data.views.table) {
    const scroller = el("div", "db-table-scroll");
    const table = el("table", "db-table");

    // Başlık satırı
    const thead = document.createElement("thead");
    const headTr = document.createElement("tr");
    data.columns.forEach((col, colIdx) => {
      const th = document.createElement("th");
      th.className = `db-th db-col-${col.type}`;
      const btn = el("button", "db-th-btn");
      btn.type = "button";
      btn.title = `${col.name} sütununu düzenle`;
      btn.appendChild(el("span", "db-th-icon", COL_TYPE_BADGE[col.type] || "≡"));
      btn.appendChild(el("span", "db-th-label", col.name));
      btn.addEventListener("click", () => openColumnMenu(btn, col, colIdx));
      th.appendChild(btn);
      headTr.appendChild(th);
    });
    const addColTh = el("th", "db-th db-th-add");
    const addColBtn = el("button", "db-add-col-btn", "+");
    addColBtn.type = "button";
    addColBtn.title = "Yeni sütun ekle";
    addColBtn.setAttribute("aria-label", "Yeni sütun ekle");
    addColBtn.addEventListener("click", () => openAddColumnPopover(addColBtn));
    addColTh.appendChild(addColBtn);
    headTr.appendChild(addColTh);
    thead.appendChild(headTr);
    table.appendChild(thead);

    // Veri satırları
    const tbody = document.createElement("tbody");
    for (const row of visibleRows) {
      const tr = document.createElement("tr");
      tr.className = "db-tr";
      for (const col of data.columns) {
        const td = document.createElement("td");
        td.className = `db-td db-cell-${col.type}`;
        const rawVal = row.values?.[col.id];

        if (col.type === "title") {
          const wrap = el("div", "db-title-cell");
          const inp = document.createElement("input");
          inp.type = "text";
          inp.className = "db-cell-input db-cell-title-input";
          inp.value = String(rawVal ?? "");
          inp.placeholder = "Adsız";
          inp.setAttribute("aria-label", col.name);
          inp.addEventListener("change", () => {
            ctx.pushUndo?.();
            row.values[col.id] = inp.value;
            commit({ rerender: true });
          });
          wrap.appendChild(inp);

          const metaCount = (row.notes?.trim() ? 1 : 0) + (row.images?.length || 0);
          if (metaCount > 0) {
            const badge = el("span", "db-row-meta mono", String(metaCount));
            badge.title = `${row.images?.length || 0} görsel · ${row.notes?.trim() ? "not var" : "not yok"}`;
            wrap.appendChild(badge);
          }

          const openBtn = el("button", "db-open-btn", "AÇ");
          openBtn.type = "button";
          openBtn.title = "Detay notları ve grafikleri aç";
          openBtn.addEventListener("click", () => {
            ctx.onOpenRowDetail?.({ block, data, row, commit });
          });
          wrap.appendChild(openBtn);
          td.appendChild(wrap);
        } else if (col.type === "checkbox") {
          const cb = el("button", `db-check${rawVal ? " is-checked" : ""}`);
          cb.type = "button";
          cb.setAttribute("role", "checkbox");
          cb.setAttribute("aria-checked", rawVal ? "true" : "false");
          cb.setAttribute("aria-label", col.name);
          if (rawVal) cb.appendChild(icon("check", 12));
          cb.addEventListener("click", () => {
            ctx.pushUndo?.();
            row.values[col.id] = !row.values[col.id];
            commit({ rerender: true });
          });
          td.appendChild(cb);
        } else if (col.type === "select") {
          const btn = el("button", "db-select-cell");
          btn.type = "button";
          if (rawVal) {
            const pill = el("span", "db-pill", String(rawVal));
            pill.dataset.color = optionColorOf(col, String(rawVal));
            btn.appendChild(pill);
          } else {
            btn.appendChild(el("span", "db-empty-cell", "—"));
          }
          btn.addEventListener("click", () => openSelectPopover(btn, col, row));
          td.appendChild(btn);
        } else if (col.type === "date") {
          const wrap = el("div", "db-date-cell");
          const label = el("span", "db-date-text", formatDateValue(rawVal) || "—");
          const inp = document.createElement("input");
          inp.type = "date";
          inp.className = "db-date-native";
          inp.value = String(rawVal || "");
          inp.setAttribute("aria-label", col.name);
          inp.addEventListener("change", () => {
            ctx.pushUndo?.();
            row.values[col.id] = inp.value;
            commit({ rerender: true });
          });
          wrap.appendChild(label);
          wrap.appendChild(inp);
          td.appendChild(wrap);
        } else if (col.type === "progress") {
          const max = Math.max(1, Number(col.max) || 10);
          const num = parseNum(rawVal);
          const pct = num === null ? 0 : Math.max(0, Math.min(100, (num / max) * 100));
          const btn = el("button", "db-progress-cell");
          btn.type = "button";
          btn.title = `${col.name} (0–${max})`;
          btn.appendChild(el("span", "db-progress-val mono", num === null ? "" : formatNumberClean(num, 1)));
          const track = el("span", "db-progress-track");
          const fill = el("span", "db-progress-fill");
          fill.style.width = `${pct}%`;
          track.appendChild(fill);
          btn.appendChild(track);
          btn.addEventListener("click", () => {
            const inp = document.createElement("input");
            inp.type = "number";
            inp.step = "any";
            inp.min = "0";
            inp.max = String(max);
            inp.className = "db-cell-input db-cell-num-input mono";
            inp.value = num === null ? "" : String(num);
            const done = () => {
              const next = parseNum(inp.value);
              ctx.pushUndo?.();
              row.values[col.id] = next === null ? "" : Math.max(0, Math.min(max, next));
              commit({ rerender: true });
            };
            inp.addEventListener("blur", done);
            inp.addEventListener("keydown", (e) => {
              if (e.key === "Enter") { e.preventDefault(); inp.blur(); }
              if (e.key === "Escape") { e.preventDefault(); ctx.rerenderOnly?.(); }
            });
            btn.replaceWith(inp);
            inp.focus();
            inp.select();
          });
          td.appendChild(btn);
        } else if (col.type === "number" || col.type === "percent" || col.type === "currency") {
          const num = parseNum(rawVal);
          const display =
            num === null ? "" :
            col.type === "currency" ? formatCurrency(num, col.currency || "$") :
            col.type === "percent" ? formatPercent(num) :
            formatNumberClean(num, 2);
          const btn = el("button", "db-num-cell mono", display);
          btn.type = "button";
          if (col.type === "currency" && num !== null) {
            btn.classList.add(num > 0 ? "is-pos" : num < 0 ? "is-neg" : "is-zero");
          }
          btn.addEventListener("click", () => {
            const inp = document.createElement("input");
            inp.type = "number";
            inp.step = "any";
            inp.className = "db-cell-input db-cell-num-input mono";
            inp.value = num === null ? "" : String(num);
            const done = () => {
              const next = parseNum(inp.value);
              ctx.pushUndo?.();
              row.values[col.id] = next === null ? "" : next;
              commit({ rerender: true });
            };
            inp.addEventListener("blur", done);
            inp.addEventListener("keydown", (e) => {
              if (e.key === "Enter") { e.preventDefault(); inp.blur(); }
              if (e.key === "Escape") { e.preventDefault(); ctx.rerenderOnly?.(); }
            });
            btn.replaceWith(inp);
            inp.focus();
            inp.select();
          });
          td.appendChild(btn);
        } else {
          const inp = document.createElement("input");
          inp.type = "text";
          inp.className = "db-cell-input";
          inp.value = String(rawVal ?? "");
          inp.setAttribute("aria-label", col.name);
          inp.addEventListener("change", () => {
            ctx.pushUndo?.();
            row.values[col.id] = inp.value;
            commit({ rerender: true });
          });
          td.appendChild(inp);
        }
        tr.appendChild(td);
      }

      const actTd = el("td", "db-td db-td-actions");
      const rmBtn = el("button", "db-row-del");
      rmBtn.type = "button";
      rmBtn.title = "Satırı sil";
      rmBtn.setAttribute("aria-label", "Satırı sil");
      rmBtn.appendChild(icon("x", 13));
      rmBtn.addEventListener("click", () => deleteRow(row.id));
      actTd.appendChild(rmBtn);
      tr.appendChild(actTd);

      tbody.appendChild(tr);
    }

    // "+ Yeni satır" satırı
    const addRowTr = el("tr", "db-add-row-tr");
    const addRowTd = document.createElement("td");
    addRowTd.colSpan = data.columns.length + 1;
    const addRowBtn = el("button", "db-add-row-btn", "+ Yeni satır");
    addRowBtn.type = "button";
    addRowBtn.addEventListener("click", () => addNewRow({ openDetail: false }));
    addRowTd.appendChild(addRowBtn);
    addRowTr.appendChild(addRowTd);
    tbody.appendChild(addRowTr);
    table.appendChild(tbody);

    // Alt hesaplama satırı (COUNT / Win% / SUM)
    const tfoot = document.createElement("tfoot");
    const footTr = el("tr", "db-foot-tr");
    for (const col of data.columns) {
      const td = el("td", `db-foot-td db-cell-${col.type}`);
      const calcText = computeCalculation(col, visibleRows);
      const calcBtn = el("button", `db-calc-btn mono${calcText ? " has-val" : ""}`, calcText || "Hesapla");
      calcBtn.type = "button";
      calcBtn.title = `${col.name} sütunu hesaplamasını değiştir`;
      calcBtn.addEventListener("click", () => openCalcPopover(calcBtn, col));
      td.appendChild(calcBtn);
      footTr.appendChild(td);
    }
    footTr.appendChild(el("td", "db-foot-td"));
    tfoot.appendChild(footTr);
    table.appendChild(tfoot);

    scroller.appendChild(table);
    root.appendChild(scroller);
  }

  // ---------------- 2) BAĞLI GALERİ GÖRÜNÜMÜ (Trades Gallery)

  if (data.views.gallery) {
    const gallery = el("section", "db-gallery");
    const gHead = el("div", "db-gallery-head");
    const gTitleWrap = el("div", "db-gallery-title-wrap");
    gTitleWrap.appendChild(icon("grid", 14));
    const gTitleIn = document.createElement("input");
    gTitleIn.type = "text";
    gTitleIn.className = "db-gallery-title-input";
    gTitleIn.value = data.views.galleryTitle || `${data.title} Gallery`;
    gTitleIn.setAttribute("aria-label", "Galeri başlığı");
    gTitleIn.addEventListener("change", () => {
      ctx.pushUndo?.();
      data.views.galleryTitle = gTitleIn.value.trim() || "Galeri";
      commit({ rerender: false });
    });
    gTitleWrap.appendChild(gTitleIn);
    gHead.appendChild(gTitleWrap);

    const gTools = el("div", "db-tools");
    const propsBtn = el("button", "db-tool-btn");
    propsBtn.type = "button";
    propsBtn.title = "Galeri kart ayarları";
    propsBtn.appendChild(icon("sliders", 14));
    propsBtn.addEventListener("click", () => openGalleryPropsPopover(propsBtn));
    gTools.appendChild(propsBtn);

    const gNewBtn = el("button", "db-new-btn", "Yeni");
    gNewBtn.type = "button";
    gNewBtn.prepend(icon("plus", 14));
    gNewBtn.addEventListener("click", () => addNewRow({ openDetail: true }));
    gTools.appendChild(gNewBtn);

    gHead.appendChild(gTools);
    gallery.appendChild(gHead);

    const grid = el("div", "db-gallery-grid");
    grid.style.setProperty("--db-gallery-cols", String(data.views.galleryCols || 5));

    if (!visibleRows.length) {
      gallery.appendChild(el("p", "db-gallery-empty", "Gösterilecek kayıt yok."));
    } else {
      const shownPropIds = data.views.galleryProps || [];
      for (const row of visibleRows) {
        const card = el("article", "db-card");
        card.setAttribute("tabindex", "0");
        card.setAttribute("role", "button");
        const titleText = String(row.values?.[titleCol.id] || "Adsız");
        card.setAttribute("aria-label", `${titleText} detayını aç`);

        const cover = el("div", "db-card-cover");
        const coverImgName = row.images?.[0] || "";
        if (coverImgName) {
          const img = document.createElement("img");
          img.src = `/api/assets/${encodeURIComponent(coverImgName)}`;
          img.alt = titleText;
          img.loading = "lazy";
          img.draggable = false;
          cover.appendChild(img);
        } else {
          cover.classList.add("is-empty");
          cover.appendChild(el("span", "db-card-cover-hint", "+ Grafik ekle"));
        }
        card.appendChild(cover);

        const body = el("div", "db-card-body");
        const nameRow = el("div", "db-card-title");
        nameRow.appendChild(icon("file-text", 13));
        nameRow.appendChild(el("span", null, titleText));
        body.appendChild(nameRow);

        for (const pid of shownPropIds) {
          const col = data.columns.find((c) => c.id === pid);
          if (!col) continue;
          const val = row.values?.[col.id];
          if (col.type === "checkbox") {
            const pRow = el("div", "db-card-prop");
            const cb = el("button", `db-check db-check-sm${val ? " is-checked" : ""}`);
            cb.type = "button";
            cb.setAttribute("role", "checkbox");
            cb.setAttribute("aria-checked", val ? "true" : "false");
            if (val) cb.appendChild(icon("check", 11));
            cb.addEventListener("click", (e) => {
              e.stopPropagation();
              ctx.pushUndo?.();
              row.values[col.id] = !row.values[col.id];
              commit({ rerender: true });
            });
            pRow.appendChild(cb);
            pRow.appendChild(el("span", "db-card-prop-label", col.name));
            body.appendChild(pRow);
          } else if (col.type === "select" && val) {
            const pRow = el("div", "db-card-prop");
            const pill = el("span", "db-pill", String(val));
            pill.dataset.color = optionColorOf(col, String(val));
            pRow.appendChild(pill);
            body.appendChild(pRow);
          } else if (val !== "" && val !== undefined && val !== null) {
            const pRow = el("div", "db-card-prop mono");
            const num = parseNum(val);
            const txt =
              col.type === "currency" && num !== null ? formatCurrency(num, col.currency || "$") :
              col.type === "percent" && num !== null ? formatPercent(num) :
              col.type === "date" ? formatDateValue(val) :
              String(val);
            pRow.appendChild(el("span", "db-card-prop-val", `${col.name}: ${txt}`));
            body.appendChild(pRow);
          }
        }

        card.appendChild(body);
        card.addEventListener("click", () => {
          ctx.onOpenRowDetail?.({ block, data, row, commit });
        });
        card.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            ctx.onOpenRowDetail?.({ block, data, row, commit });
          }
        });
        grid.appendChild(card);
      }
      gallery.appendChild(grid);
    }
    root.appendChild(gallery);
  }

  return root;
}

// ---------------------------------------------------------------- Satır Detay Penceresi (Modal)

export function createRowDetailModal({ modalEl, onUploadFile, onOpenImage, onToast }) {
  if (!modalEl) return null;

  let active = null; // { block, data, row, commit }
  let uploading = false;

  const backdrop = modalEl.querySelector(".db-detail-backdrop");
  const closeBtn = modalEl.querySelector("#db-detail-close");
  const deleteBtn = modalEl.querySelector("#db-detail-delete");
  const titleInput = modalEl.querySelector("#db-detail-title");
  const propsEl = modalEl.querySelector("#db-detail-props");
  const notesInput = modalEl.querySelector("#db-detail-notes");
  const stampBtn = modalEl.querySelector("#db-detail-stamp");
  const imagesEl = modalEl.querySelector("#db-detail-images");
  const addImgBtn = modalEl.querySelector("#db-detail-add-img");
  const imgInput = modalEl.querySelector("#db-detail-img-input");
  const dropZone = modalEl.querySelector("#db-detail-dropzone");

  function autoSizeNotes() {
    if (!notesInput) return;
    notesInput.style.height = "auto";
    notesInput.style.height = `${Math.max(120, notesInput.scrollHeight)}px`;
  }

  function renderProps() {
    if (!propsEl || !active) return;
    propsEl.textContent = "";
    const { data, row, commit } = active;
    for (const col of data.columns) {
      if (col.type === "title") continue;
      const line = el("div", "db-prop-row");
      const label = el("div", "db-prop-label");
      label.appendChild(el("span", "db-th-icon", COL_TYPE_BADGE[col.type] || "≡"));
      label.appendChild(el("span", null, col.name));
      line.appendChild(label);

      const valBox = el("div", "db-prop-val");
      const rawVal = row.values?.[col.id];

      if (col.type === "checkbox") {
        const cb = el("button", `db-check${rawVal ? " is-checked" : ""}`);
        cb.type = "button";
        cb.setAttribute("role", "checkbox");
        cb.setAttribute("aria-checked", rawVal ? "true" : "false");
        if (rawVal) cb.appendChild(icon("check", 12));
        cb.addEventListener("click", () => {
          row.values[col.id] = !row.values[col.id];
          renderProps();
          commit({ rerender: true });
        });
        valBox.appendChild(cb);
      } else if (col.type === "select") {
        const sel = document.createElement("select");
        sel.className = "db-detail-select";
        const empty = document.createElement("option");
        empty.value = ""; empty.textContent = "— Seç —";
        sel.appendChild(empty);
        for (const o of col.options || []) {
          const opt = document.createElement("option");
          opt.value = o.label; opt.textContent = o.label;
          if (o.label === rawVal) opt.selected = true;
          sel.appendChild(opt);
        }
        sel.addEventListener("change", () => {
          row.values[col.id] = sel.value;
          commit({ rerender: true });
        });
        valBox.appendChild(sel);
      } else if (col.type === "date") {
        const inp = document.createElement("input");
        inp.type = "date";
        inp.className = "db-detail-input";
        inp.value = String(rawVal || "");
        inp.addEventListener("change", () => {
          row.values[col.id] = inp.value;
          commit({ rerender: true });
        });
        valBox.appendChild(inp);
      } else if (col.type === "progress") {
        const max = Math.max(1, Number(col.max) || 10);
        const wrap = el("div", "db-detail-progress");
        const range = document.createElement("input");
        range.type = "range";
        range.min = "0";
        range.max = String(max);
        range.step = "1";
        range.value = String(parseNum(rawVal) ?? 0);
        const out = el("span", "mono db-detail-progress-num", `${range.value} / ${max}`);
        range.addEventListener("input", () => {
          out.textContent = `${range.value} / ${max}`;
          row.values[col.id] = Number(range.value);
          commit({ rerender: true });
        });
        wrap.appendChild(range);
        wrap.appendChild(out);
        valBox.appendChild(wrap);
      } else if (col.type === "number" || col.type === "percent" || col.type === "currency") {
        const inp = document.createElement("input");
        inp.type = "number";
        inp.step = "any";
        inp.className = "db-detail-input mono";
        const n = parseNum(rawVal);
        inp.value = n === null ? "" : String(n);
        inp.placeholder = col.type === "currency" ? `${col.currency || "$"}0.00` : col.type === "percent" ? "0.00%" : "0";
        inp.addEventListener("change", () => {
          const next = parseNum(inp.value);
          row.values[col.id] = next === null ? "" : next;
          commit({ rerender: true });
        });
        valBox.appendChild(inp);
      } else {
        const inp = document.createElement("input");
        inp.type = "text";
        inp.className = "db-detail-input";
        inp.value = String(rawVal ?? "");
        inp.placeholder = "Değer girin…";
        inp.addEventListener("change", () => {
          row.values[col.id] = inp.value;
          commit({ rerender: true });
        });
        valBox.appendChild(inp);
      }
      line.appendChild(valBox);
      propsEl.appendChild(line);
    }
  }

  function renderImages() {
    if (!imagesEl || !active) return;
    imagesEl.textContent = "";
    const { row, commit } = active;
    if (!row.images || !row.images.length) {
      imagesEl.appendChild(el("p", "db-detail-img-empty", "Henüz grafik eklenmedi. Ekran görüntüsünü kopyalayıp Ctrl+V ile yapıştırabilirsiniz (ilk görsel otomatik Galeri kapağı olur)."));
      return;
    }
    row.images.forEach((name, idx) => {
      const fig = el("figure", "db-detail-fig");
      const src = `/api/assets/${encodeURIComponent(name)}`;
      const img = document.createElement("img");
      img.src = src;
      img.alt = name;
      img.loading = "lazy";
      img.addEventListener("click", () => onOpenImage?.(src, name));
      fig.appendChild(img);

      const bar = el("figcaption", "db-detail-fig-bar");
      bar.appendChild(el("span", "mono db-detail-fig-name", idx === 0 ? `★ Kapak · ${name}` : name));
      const acts = el("div", "db-detail-fig-acts");
      if (idx > 0) {
        const coverBtn = el("button", "mini-btn", "Kapak yap");
        coverBtn.type = "button";
        coverBtn.addEventListener("click", () => {
          const [picked] = row.images.splice(idx, 1);
          row.images.unshift(picked);
          renderImages();
          commit({ rerender: true });
        });
        acts.appendChild(coverBtn);
      }
      const rmBtn = el("button", "mini-btn danger-ghost", "Kaldır");
      rmBtn.type = "button";
      rmBtn.addEventListener("click", () => {
        row.images.splice(idx, 1);
        renderImages();
        commit({ rerender: true });
      });
      acts.appendChild(rmBtn);
      bar.appendChild(acts);
      fig.appendChild(bar);
      imagesEl.appendChild(fig);
    });
  }

  async function uploadAndAttachFiles(files) {
    if (!active || !onUploadFile || uploading) return;
    const imgFiles = [...(files || [])].filter((f) => f && (f.type?.startsWith("image/") || /\.(png|jpe?g|gif|webp|avif|svg)$/i.test(f.name || "")));
    if (!imgFiles.length) return;
    uploading = true;
    try {
      for (const file of imgFiles) {
        const named = file.name && file.name !== "image.png"
          ? file
          : new File([file], `chart-${Date.now().toString(36)}.png`, { type: file.type || "image/png" });
        const asset = await onUploadFile(named);
        if (asset?.name) {
          if (!Array.isArray(active.row.images)) active.row.images = [];
          active.row.images.push(asset.name);
        }
      }
      renderImages();
      active.commit({ rerender: true });
      onToast?.("Grafik eklendi.", "success");
    } catch (err) {
      onToast?.(err?.message || "Görsel yüklenemedi.", "error");
    } finally {
      uploading = false;
    }
  }

  function open(payload) {
    active = payload;
    const { data, row } = active;
    const titleCol = data.columns.find((c) => c.type === "title") || data.columns[0];
    if (titleInput) titleInput.value = String(row.values?.[titleCol.id] ?? "");
    if (notesInput) {
      notesInput.value = row.notes || "";
    }
    renderProps();
    renderImages();
    modalEl.hidden = false;
    requestAnimationFrame(() => autoSizeNotes());
  }

  function close() {
    if (active && notesInput) {
      active.row.notes = notesInput.value;
      active.commit({ rerender: true });
    }
    active = null;
    modalEl.hidden = true;
  }

  closeBtn?.addEventListener("click", close);
  backdrop?.addEventListener("click", close);
  deleteBtn?.addEventListener("click", () => {
    if (!active) return;
    const { data, row, commit } = active;
    const idx = data.rows.findIndex((r) => r.id === row.id);
    if (idx !== -1) data.rows.splice(idx, 1);
    active = null;
    modalEl.hidden = true;
    commit({ rerender: true });
  });

  titleInput?.addEventListener("input", () => {
    if (!active) return;
    const titleCol = active.data.columns.find((c) => c.type === "title") || active.data.columns[0];
    active.row.values[titleCol.id] = titleInput.value;
    active.commit({ rerender: true, immediate: false });
  });

  notesInput?.addEventListener("input", () => {
    if (!active) return;
    active.row.notes = notesInput.value;
    autoSizeNotes();
    active.commit({ rerender: false, immediate: false });
  });

  stampBtn?.addEventListener("click", () => {
    if (!notesInput || !active) return;
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const stamp = `${pad(now.getHours())}.${pad(now.getMinutes())} : `;
    const start = notesInput.selectionStart ?? notesInput.value.length;
    const end = notesInput.selectionEnd ?? start;
    const prefix = start > 0 && notesInput.value[start - 1] !== "\n" ? "\n\n" : "";
    notesInput.setRangeText(prefix + stamp, start, end, "end");
    active.row.notes = notesInput.value;
    autoSizeNotes();
    notesInput.focus();
    active.commit({ rerender: false, immediate: false });
  });

  addImgBtn?.addEventListener("click", () => imgInput?.click());
  imgInput?.addEventListener("change", () => {
    const files = [...(imgInput.files || [])];
    imgInput.value = "";
    void uploadAndAttachFiles(files);
  });

  modalEl.addEventListener("paste", (e) => {
    if (modalEl.hidden || !active) return;
    const files = e.clipboardData?.files;
    if (files && files.length) {
      e.preventDefault();
      void uploadAndAttachFiles(files);
    }
  });

  dropZone?.addEventListener("dragover", (e) => {
    if (e.dataTransfer?.types?.includes("Files")) {
      e.preventDefault();
      dropZone.classList.add("is-dragover");
    }
  });
  dropZone?.addEventListener("dragleave", () => dropZone.classList.remove("is-dragover"));
  dropZone?.addEventListener("drop", (e) => {
    dropZone.classList.remove("is-dragover");
    if (e.dataTransfer?.files?.length) {
      e.preventDefault();
      void uploadAndAttachFiles(e.dataTransfer.files);
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !modalEl.hidden && !activeDbPopover) {
      close();
    }
  });

  return {
    open,
    close,
    isOpen: () => !modalEl.hidden,
  };
}
