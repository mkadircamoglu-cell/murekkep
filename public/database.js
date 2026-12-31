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

const VALID_VIEWS = new Set(["table", "gallery", "kanban", "calendar"]);
const VALID_FILTER_OPS = new Set(["contains", "eq", "gt", "lt", "checked", "unchecked"]);

const monthYearFmt = new Intl.DateTimeFormat("tr-TR", {
  month: "long",
  year: "numeric",
});

const TR_WEEKDAYS = ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"];

function ensureDbStyles() {
  if (typeof document === "undefined") return;
  if (document.getElementById("murekkep-db-4b-styles")) return;
  const st = document.createElement("style");
  st.id = "murekkep-db-4b-styles";
  st.textContent = `
.db-view-tabs {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: color-mix(in srgb, var(--paper-2) 60%, transparent);
}
.db-view-tab {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 0;
  background: transparent;
  color: var(--ink-2);
  font: inherit;
  font-size: 11.5px;
  font-weight: 500;
  padding: 4px 8px;
  border-radius: 6px;
  cursor: pointer;
  white-space: nowrap;
  transition: background 120ms var(--ease), color 120ms var(--ease);
}
.db-view-tab:hover { color: var(--ink); background: color-mix(in srgb, var(--ink) 5%, transparent); }
.db-view-tab.is-active { background: var(--surface); color: var(--accent); font-weight: 600; box-shadow: 0 1px 2px rgba(0,0,0,0.08); }

.db-summary-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 16px;
  padding: 10px 14px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: color-mix(in srgb, var(--surface) 88%, var(--paper));
}
.db-summary-metrics {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px 18px;
  min-width: 0;
}
.db-summary-col-sel {
  border: 1px solid var(--line);
  background: var(--paper);
  color: var(--ink-2);
  border-radius: 6px;
  font: inherit;
  font-size: 11.5px;
  padding: 3px 6px;
  max-width: 130px;
}
.db-metric-item {
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.db-metric-label {
  font-size: 10px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--ink-3);
}
.db-metric-val {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--ink);
}
.db-metric-val.is-pos { color: var(--success); }
.db-metric-val.is-neg { color: var(--danger); }
.db-equity-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}
.db-equity-svg {
  width: 180px;
  height: 42px;
  display: block;
  overflow: visible;
}

.db-filter-mode-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.db-filter-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 220px;
  overflow-y: auto;
}
.db-filter-cond {
  display: grid;
  grid-template-columns: 1fr 78px 1fr 24px;
  gap: 4px;
  align-items: center;
}
.db-filter-cond.no-val {
  grid-template-columns: 1fr 1fr 24px;
}
.db-filter-rm {
  border: 1px solid var(--line);
  background: transparent;
  color: var(--ink-3);
  border-radius: 6px;
  width: 24px;
  height: 28px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.db-filter-rm:hover { color: var(--danger); border-color: var(--danger); }
.db-seg-btn-group {
  display: inline-flex;
  border: 1px solid var(--line);
  border-radius: 6px;
  overflow: hidden;
}
.db-seg-btn {
  border: 0;
  background: transparent;
  color: var(--ink-2);
  font-size: 11px;
  font-weight: 600;
  padding: 3px 8px;
  cursor: pointer;
}
.db-seg-btn.is-active { background: var(--accent-soft); color: var(--accent); }

.db-subbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}
.db-subbar-group {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--ink-2);
}

.db-kanban-wrap { display: flex; flex-direction: column; gap: 6px; }
.db-kanban-board {
  display: flex;
  gap: 12px;
  overflow-x: auto;
  padding-bottom: 8px;
  align-items: flex-start;
}
.db-kanban-col {
  flex: 0 0 240px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: color-mix(in srgb, var(--paper-2) 55%, transparent);
  min-height: 120px;
  transition: border-color 120ms var(--ease), background 120ms var(--ease);
}
.db-kanban-col.is-drop-over {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent-soft) 55%, var(--paper));
}
.db-kanban-col-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.db-kanban-count {
  font-size: 11px;
  color: var(--ink-3);
}
.db-kanban-cards {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 44px;
}
.db-kanban-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 9px 10px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
  cursor: grab;
  text-align: left;
  transition: border-color 120ms var(--ease), box-shadow 120ms var(--ease), opacity 120ms var(--ease);
}
.db-kanban-card:hover { border-color: var(--accent); }
.db-kanban-card.is-dragging { opacity: 0.45; cursor: grabbing; }
.db-kanban-card-title { font-size: 13px; font-weight: 600; color: var(--ink); word-break: break-word; }
.db-kanban-card-meta { display: flex; flex-wrap: wrap; gap: 6px; font-size: 11.5px; color: var(--ink-2); }
.db-kanban-card-val.is-pos { color: var(--success); font-weight: 600; }
.db-kanban-card-val.is-neg { color: var(--danger); font-weight: 600; }
.db-kanban-card-thumb { width: 100%; height: 76px; object-fit: cover; border-radius: 5px; display: block; }
.db-kanban-add-btn {
  border: 1px dashed var(--line);
  background: transparent;
  color: var(--ink-3);
  border-radius: 7px;
  padding: 5px 8px;
  font-size: 12px;
  cursor: pointer;
  text-align: left;
}
.db-kanban-add-btn:hover { color: var(--accent); border-color: var(--accent); }

.db-cal-wrap { display: flex; flex-direction: column; gap: 8px; }
.db-cal-title { font-size: 14px; font-weight: 700; color: var(--ink); text-transform: capitalize; min-width: 125px; text-align: center; }
.db-cal-grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  border-top: 1px solid var(--line);
  border-left: 1px solid var(--line);
  border-radius: 10px;
  overflow: hidden;
  background: var(--surface);
}
.db-cal-weekday {
  padding: 6px 4px;
  text-align: center;
  font-size: 11px;
  font-weight: 600;
  color: var(--ink-3);
  border-right: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
  background: color-mix(in srgb, var(--paper-2) 65%, transparent);
}
.db-cal-cell {
  min-height: 78px;
  padding: 5px;
  border-right: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.db-cal-cell.is-outside {
  background: color-mix(in srgb, var(--paper-2) 38%, transparent);
  opacity: 0.6;
}
.db-cal-cell.is-today {
  background: color-mix(in srgb, var(--accent-soft) 45%, transparent);
}
.db-cal-day-num {
  font-size: 11px;
  font-weight: 600;
  color: var(--ink-2);
  align-self: flex-end;
}
.db-cal-cell.is-today .db-cal-day-num {
  background: var(--accent);
  color: #fff;
  border-radius: 999px;
  min-width: 20px;
  height: 20px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0 5px;
}
.db-cal-chip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  border: 1px solid color-mix(in srgb, var(--accent) 28%, var(--line));
  background: var(--accent-soft);
  color: var(--ink);
  border-radius: 5px;
  padding: 2px 5px;
  font-size: 11px;
  cursor: pointer;
  text-align: left;
  width: 100%;
  overflow: hidden;
}
.db-cal-chip:hover { border-color: var(--accent); }
.db-cal-chip-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.db-cal-chip-num { flex: none; font-size: 10px; font-weight: 600; }
.db-cal-chip-num.is-pos { color: var(--success); }
.db-cal-chip-num.is-neg { color: var(--danger); }
.db-cal-undated {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: color-mix(in srgb, var(--paper-2) 45%, transparent);
  font-size: 12px;
  color: var(--ink-2);
}
.db-cal-undated .db-cal-chip { width: auto; max-width: 200px; }

.db-empty-view {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 24px 16px;
  border: 1px dashed var(--line);
  border-radius: 10px;
  color: var(--ink-3);
  font-size: 13px;
  text-align: center;
}
`;
  document.head.appendChild(st);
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
  if (!VALID_VIEWS.has(d.views.activeView)) {
    d.views.activeView = d.views.table ? "table" : (d.views.gallery ? "gallery" : "table");
  }
  const firstSelect = d.columns.find((c) => c.type === "select");
  if (typeof d.views.kanbanColId !== "string") {
    d.views.kanbanColId = firstSelect ? firstSelect.id : "";
  }
  const firstDate = d.columns.find((c) => c.type === "date");
  if (typeof d.views.calendarColId !== "string") {
    d.views.calendarColId = firstDate ? firstDate.id : "";
  }
  if (!Array.isArray(d.views.filters)) {
    if (d.views.filter && typeof d.views.filter === "object" && d.views.filter.colId) {
      const legacyCol = d.columns.find((c) => c.id === d.views.filter.colId);
      const legacyOp = legacyCol?.type === "checkbox"
        ? (d.views.filter.value === "true" ? "checked" : "unchecked")
        : "contains";
      d.views.filters = [{ colId: d.views.filter.colId, op: legacyOp, value: String(d.views.filter.value ?? "") }];
    } else {
      d.views.filters = [];
    }
  } else {
    d.views.filters = d.views.filters
      .filter((f) => f && typeof f === "object" && typeof f.colId === "string" && f.colId)
      .map((f) => ({
        colId: f.colId,
        op: VALID_FILTER_OPS.has(f.op) ? f.op : "contains",
        value: f.value == null ? "" : String(f.value),
      }));
  }
  d.views.filterMode = d.views.filterMode === "or" ? "or" : "and";
  if (d.views.sort && typeof d.views.sort === "object" && typeof d.views.sort.colId === "string" && d.views.sort.colId) {
    d.views.sort = {
      colId: d.views.sort.colId,
      dir: d.views.sort.dir === "desc" ? "desc" : "asc",
    };
  } else {
    d.views.sort = null;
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

export function parseNum(v) {
  if (v === "" || v === null || v === undefined || typeof v === "boolean") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const cleaned = String(v).trim().replace(/[^0-9.,+-]/g, "");
  if (!cleaned || !/\d/.test(cleaned)) return null;

  const signMatch = cleaned.match(/^([+-])(.*)$/);
  const neg = signMatch ? signMatch[1] === "-" : false;
  let body = signMatch ? signMatch[2] : cleaned;
  if (/[+-]/.test(body)) return null;
  const lastDot = body.lastIndexOf(".");
  const lastComma = body.lastIndexOf(",");

  if (lastDot !== -1 && lastComma !== -1) {
    if (lastDot > lastComma) {
      // 1,250.50 (binlik virgül, ondalık nokta)
      body = body.replace(/,/g, "");
    } else {
      // 1.250,50 (Türkçe binlik nokta, ondalık virgül)
      body = body.replace(/\./g, "").replace(/,/g, ".");
    }
  } else if (lastComma !== -1) {
    const parts = body.split(",");
    if (parts.length > 2) {
      // 1,250,000 (çoklu binlik virgül)
      body = body.replace(/,/g, "");
    } else {
      // 12,5 / %12,5 / 0,125
      body = `${parts[0]}.${parts[1]}`;
    }
  } else if (lastDot !== -1) {
    const parts = body.split(".");
    if (parts.length > 2) {
      // 1.250.000 (çoklu binlik nokta)
      body = body.replace(/\./g, "");
    }
  }

  const n = Number(neg ? `-${body}` : body);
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

// ---------------------------------------------------------------- CSV İçe / Dışa Aktarma

function csvEscapeCell(val) {
  if (val === null || val === undefined) return "";
  const s = typeof val === "boolean" ? (val ? "true" : "false") : String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function databaseToCsv(data) {
  const cols = Array.isArray(data?.columns) ? data.columns : [];
  const rows = Array.isArray(data?.rows) ? data.rows : [];
  if (!cols.length) return "";
  const header = cols.map((c) => csvEscapeCell(c.name)).join(",");
  const lines = [header];
  for (const row of rows) {
    const line = cols.map((c) => csvEscapeCell(row?.values?.[c.id])).join(",");
    lines.push(line);
  }
  return lines.join("\n");
}

function detectCsvDelimiter(text) {
  let inQuotes = false;
  let commas = 0;
  let semis = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') { i += 1; continue; }
      inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === "\n" || ch === "\r") break;
      if (ch === ",") commas += 1;
      else if (ch === ";") semis += 1;
    }
  }
  return semis > 0 && commas === 0 ? ";" : ",";
}

export function parseCsvRows(text) {
  if (typeof text !== "string" || !text.length) return [];
  const src = text.replace(/^\uFEFF/, "");
  if (!src.trim()) return [];
  const delim = detectCsvDelimiter(src);
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field === "") {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(field);
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && src[i + 1] === "\n") i += 1;
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }

  if (inQuotes || field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  // Sondaki tamamen boş satırları temizle
  while (rows.length && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === "") {
    rows.pop();
  }
  return rows;
}

// ---------------------------------------------------------------- Trading / Sayısal Performans Metrikleri

export function computePerformanceMetrics(rows, colId) {
  const list = Array.isArray(rows) ? rows : [];
  let count = 0;
  let total = 0;
  let wins = 0;
  let losses = 0;
  let breakeven = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let running = 0;
  let peak = 0;
  let maxDrawdown = 0;
  const equity = [];

  for (const r of list) {
    const n = parseNum(r?.values?.[colId]);
    if (n === null) continue;
    count += 1;
    total += n;
    running += n;
    equity.push(running);
    if (running > peak) peak = running;
    const dd = peak - running;
    if (dd > maxDrawdown) maxDrawdown = dd;
    if (n > 0) {
      wins += 1;
      grossProfit += n;
    } else if (n < 0) {
      losses += 1;
      grossLoss += Math.abs(n);
    } else {
      breakeven += 1;
    }
  }

  const winRate = count > 0 ? (wins / count) * 100 : 0;
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : (grossProfit > 0 ? Infinity : 0);
  const avgWin = wins > 0 ? grossProfit / wins : 0;
  const avgLoss = losses > 0 ? -(grossLoss / losses) : 0;

  return {
    count,
    total,
    wins,
    losses,
    breakeven,
    winRate,
    grossProfit,
    grossLoss,
    profitFactor,
    avgWin,
    avgLoss,
    maxDrawdown,
    equity,
  };
}

function buildEquityCurveSvg(equity, finalTotal) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 180 42");
  svg.setAttribute("class", "db-equity-svg");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Kümülatif performans eğrisi");

  const titleEl = document.createElementNS(SVG_NS, "title");
  titleEl.textContent = equity.length
    ? `${equity.length} işlem · Net: ${formatNumberClean(finalTotal, 2)}`
    : "Veri yok";
  svg.appendChild(titleEl);

  const w = 180;
  const h = 42;
  const padX = 4;
  const padY = 4;
  const plotW = w - padX * 2;
  const plotH = h - padY * 2;

  const series = [0, ...equity];
  let minV = Math.min(...series);
  let maxV = Math.max(...series);
  if (minV === maxV) {
    minV -= 1;
    maxV += 1;
  }
  const range = maxV - minV;
  const toX = (i) => padX + (series.length <= 1 ? plotW : (i / (series.length - 1)) * plotW);
  const toY = (v) => padY + (1 - (v - minV) / range) * plotH;

  // Sıfır taban çizgisi
  const zeroY = toY(0);
  const baseLine = document.createElementNS(SVG_NS, "line");
  baseLine.setAttribute("x1", String(padX));
  baseLine.setAttribute("x2", String(w - padX));
  baseLine.setAttribute("y1", zeroY.toFixed(1));
  baseLine.setAttribute("y2", zeroY.toFixed(1));
  baseLine.setAttribute("stroke", "var(--line)");
  baseLine.setAttribute("stroke-width", "1");
  baseLine.setAttribute("stroke-dasharray", "3 3");
  svg.appendChild(baseLine);

  if (!equity.length) return svg;

  const strokeColor = finalTotal >= 0 ? "var(--success)" : "var(--danger)";
  const pts = series.map((v, i) => `${toX(i).toFixed(1)},${toY(v).toFixed(1)}`);

  const areaPts = [
    `${toX(0).toFixed(1)},${zeroY.toFixed(1)}`,
    ...pts,
    `${toX(series.length - 1).toFixed(1)},${zeroY.toFixed(1)}`,
  ].join(" ");
  const polyArea = document.createElementNS(SVG_NS, "polygon");
  polyArea.setAttribute("points", areaPts);
  polyArea.setAttribute("fill", strokeColor);
  polyArea.setAttribute("fill-opacity", "0.14");
  svg.appendChild(polyArea);

  const polyline = document.createElementNS(SVG_NS, "polyline");
  polyline.setAttribute("points", pts.join(" "));
  polyline.setAttribute("fill", "none");
  polyline.setAttribute("stroke", strokeColor);
  polyline.setAttribute("stroke-width", "1.8");
  polyline.setAttribute("stroke-linejoin", "round");
  polyline.setAttribute("stroke-linecap", "round");
  svg.appendChild(polyline);

  const lastX = toX(series.length - 1);
  const lastY = toY(series[series.length - 1]);
  const dot = document.createElementNS(SVG_NS, "circle");
  dot.setAttribute("cx", lastX.toFixed(1));
  dot.setAttribute("cy", lastY.toFixed(1));
  dot.setAttribute("r", "2.6");
  dot.setAttribute("fill", strokeColor);
  svg.appendChild(dot);

  return svg;
}

// ---------------------------------------------------------------- Yüzen açılır menü (db-popover)

let activeDbPopover = null;

export function closeDbPopover() {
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
if (typeof window !== "undefined") {
  window.addEventListener("hashchange", closeDbPopover);
}

// ---------------------------------------------------------------- Görünüm durumu (filtre/sırala/ara)

const viewStateByBlock = new Map();

function getViewState(blockId) {
  let st = viewStateByBlock.get(blockId);
  if (!st) {
    const now = new Date();
    st = {
      search: "",
      searchOpen: false,
      metricColId: "",
      calendarMonth: { year: now.getFullYear(), month: now.getMonth() },
    };
    viewStateByBlock.set(blockId, st);
  }
  return st;
}

function rowMatchesFilter(row, filter, col) {
  if (!filter || !col) return true;
  const va = row.values?.[col.id];
  const op = filter.op || "contains";
  if (op === "checked") return Boolean(va) === true;
  if (op === "unchecked") return Boolean(va) === false;

  const target = String(filter.value ?? "");
  if (target === "") return true;

  if (op === "gt" || op === "lt") {
    if (col.type === "date") {
      const da = String(va || "").slice(0, 10);
      const db = target.slice(0, 10);
      if (!da || !db) return false;
      return op === "gt" ? da > db : da < db;
    }
    const na = parseNum(va);
    const nb = parseNum(target);
    if (na === null || nb === null) return false;
    return op === "gt" ? na > nb : na < nb;
  }

  if (op === "eq") {
    if (col.type === "number" || col.type === "percent" || col.type === "currency" || col.type === "progress") {
      const na = parseNum(va);
      const nb = parseNum(target);
      if (na !== null && nb !== null) return na === nb;
    }
    if (col.type === "date") {
      return String(va || "").slice(0, 10) === target.slice(0, 10);
    }
    return foldTr(String(va ?? "")) === foldTr(target);
  }

  return foldTr(String(va ?? "")).includes(foldTr(target));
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
  const activeFilters = (data.views?.filters || []).filter((f) => {
    if (!f || !f.colId) return false;
    if (f.op === "checked" || f.op === "unchecked") return true;
    return String(f.value ?? "") !== "";
  });
  if (activeFilters.length) {
    const colById = new Map(data.columns.map((c) => [c.id, c]));
    const mode = data.views?.filterMode === "or" ? "or" : "and";
    const resolved = activeFilters
      .map((f) => ({ f, col: colById.get(f.colId) }))
      .filter((x) => !!x.col);
    if (resolved.length) {
      list = list.filter((row) => (
        mode === "or"
          ? resolved.some(({ f, col }) => rowMatchesFilter(row, f, col))
          : resolved.every(({ f, col }) => rowMatchesFilter(row, f, col))
      ));
    }
  }
  const sortCfg = data.views?.sort;
  if (sortCfg && sortCfg.colId) {
    const { colId, dir } = sortCfg;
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
  ensureDbStyles();
  const data = normalizeDbData(block.data);
  block.data = data;
  const st = getViewState(block.id);
  const titleCol = data.columns.find((c) => c.type === "title") || data.columns[0];
  const visibleRows = applyFilterAndSort(data, st);

  const root = el("div", "db-block");

  const commit = ({ rerender = true, immediate = true } = {}) => {
    ctx.onMutate?.({ rerender, immediate });
  };

  const bindLiveTextInput = (inp, { getVal, setVal, formatCommit = (v) => v, rerenderOnCommit = true } = {}) => {
    let pushedUndo = false;
    let committed = false;
    inp.addEventListener("input", () => {
      if (!pushedUndo) {
        ctx.pushUndo?.();
        pushedUndo = true;
      }
      committed = false;
      setVal(inp.value);
      commit({ rerender: false, immediate: false });
    });
    const flushCommit = () => {
      if (committed || !document.contains(inp)) return;
      const formatted = formatCommit(inp.value);
      const current = String(getVal() ?? "");
      if (!pushedUndo && formatted !== current) {
        ctx.pushUndo?.();
        pushedUndo = true;
      }
      if (!pushedUndo) return;
      committed = true;
      setVal(formatted);
      if (!rerenderOnCommit && inp.value !== formatted) inp.value = formatted;
      commit({ rerender: rerenderOnCommit, immediate: true });
      if (!rerenderOnCommit) {
        pushedUndo = false;
        committed = false;
      }
    };
    inp.addEventListener("change", flushCommit);
    inp.addEventListener("blur", () => {
      if (!rerenderOnCommit) {
        if (pushedUndo && !committed) flushCommit();
        pushedUndo = false;
        committed = false;
      } else if (pushedUndo && !committed) {
        flushCommit();
      }
    });
  };

  const openRowDetail = (row) => {
    ctx.onOpenRowDetail?.({
      block,
      data,
      row,
      commit,
      pushUndo: ctx.pushUndo,
      onBeforeMutate: () => ctx.pushUndo?.(),
    });
  };

  function addNewRow({ openDetail = false, initialValues = null } = {}) {
    ctx.pushUndo?.();
    const values = {};
    for (const col of data.columns) {
      if (col.type === "date") values[col.id] = todayIso();
      else if (col.type === "checkbox") values[col.id] = false;
      else values[col.id] = "";
    }
    if (initialValues && typeof initialValues === "object") {
      Object.assign(values, initialValues);
    }
    const row = { id: uid(), values, notes: "", images: [] };
    data.rows.push(row);
    commit({ rerender: true, immediate: true });
    if (openDetail) {
      openRowDetail(row);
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
        data.views.filters = (data.views.filters || []).filter((f) => f.colId !== col.id);
        if (data.views.sort?.colId === col.id) data.views.sort = null;
        if (data.views.kanbanColId === col.id) {
          const nextSel = data.columns.find((c) => c.type === "select");
          data.views.kanbanColId = nextSel ? nextSel.id : "";
        }
        if (data.views.calendarColId === col.id) {
          const nextDate = data.columns.find((c) => c.type === "date");
          data.views.calendarColId = nextDate ? nextDate.id : "";
        }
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

  function opsForColumn(col) {
    if (col?.type === "checkbox") {
      return [
        { id: "checked", label: "İşaretli" },
        { id: "unchecked", label: "İşaretsiz" },
      ];
    }
    if (col && ["number", "percent", "currency", "progress", "date"].includes(col.type)) {
      return [
        { id: "eq", label: "=" },
        { id: "gt", label: ">" },
        { id: "lt", label: "<" },
        { id: "contains", label: "İçerir" },
      ];
    }
    if (col?.type === "select") {
      return [
        { id: "eq", label: "=" },
        { id: "contains", label: "İçerir" },
      ];
    }
    return [
      { id: "contains", label: "İçerir" },
      { id: "eq", label: "=" },
    ];
  }

  function defaultFilterForCol(col) {
    if (!col) return { colId: "", op: "contains", value: "" };
    if (col.type === "checkbox") return { colId: col.id, op: "checked", value: "" };
    if (col.type === "select") return { colId: col.id, op: "eq", value: "" };
    return { colId: col.id, op: "contains", value: "" };
  }

  function openFilterPopover(anchor) {
    const box = el("div", "db-pop-body");
    const draftFilters = (data.views.filters || []).map((f) => ({ ...f }));
    let draftMode = data.views.filterMode === "or" ? "or" : "and";
    if (!draftFilters.length) {
      draftFilters.push(defaultFilterForCol(data.columns[0]));
    }

    const modeRow = el("div", "db-filter-mode-row");
    modeRow.appendChild(el("div", "db-pop-title", "Filtreler"));
    const seg = el("div", "db-seg-btn-group");
    const andBtn = el("button", `db-seg-btn${draftMode === "and" ? " is-active" : ""}`, "VE");
    andBtn.type = "button";
    andBtn.title = "Tüm koşullar sağlanmalı (AND)";
    const orBtn = el("button", `db-seg-btn${draftMode === "or" ? " is-active" : ""}`, "VEYA");
    orBtn.type = "button";
    orBtn.title = "Koşullardan biri sağlanmalı (OR)";
    const syncMode = () => {
      andBtn.classList.toggle("is-active", draftMode === "and");
      orBtn.classList.toggle("is-active", draftMode === "or");
    };
    andBtn.addEventListener("click", () => { draftMode = "and"; syncMode(); });
    orBtn.addEventListener("click", () => { draftMode = "or"; syncMode(); });
    seg.appendChild(andBtn);
    seg.appendChild(orBtn);
    modeRow.appendChild(seg);
    box.appendChild(modeRow);

    const listEl = el("div", "db-filter-list");

    const renderConds = () => {
      listEl.textContent = "";
      draftFilters.forEach((cond, idx) => {
        const col = data.columns.find((c) => c.id === cond.colId) || data.columns[0];
        if (col && cond.colId !== col.id) cond.colId = col.id;
        const allowedOps = opsForColumn(col);
        if (!allowedOps.some((o) => o.id === cond.op)) cond.op = allowedOps[0].id;
        const noVal = cond.op === "checked" || cond.op === "unchecked";

        const rowEl = el("div", `db-filter-cond${noVal ? " no-val" : ""}`);

        const colSel = document.createElement("select");
        colSel.className = "db-pop-select";
        colSel.setAttribute("aria-label", "Filtre sütunu");
        for (const c of data.columns) {
          const opt = document.createElement("option");
          opt.value = c.id;
          opt.textContent = c.name;
          if (c.id === cond.colId) opt.selected = true;
          colSel.appendChild(opt);
        }
        colSel.addEventListener("change", () => {
          const nextCol = data.columns.find((c) => c.id === colSel.value);
          const def = defaultFilterForCol(nextCol);
          cond.colId = def.colId;
          cond.op = def.op;
          cond.value = "";
          renderConds();
        });
        rowEl.appendChild(colSel);

        const opSel = document.createElement("select");
        opSel.className = "db-pop-select";
        opSel.setAttribute("aria-label", "Karşılaştırma");
        for (const o of allowedOps) {
          const opt = document.createElement("option");
          opt.value = o.id;
          opt.textContent = o.label;
          if (o.id === cond.op) opt.selected = true;
          opSel.appendChild(opt);
        }
        opSel.addEventListener("change", () => {
          cond.op = opSel.value;
          if (cond.op === "checked" || cond.op === "unchecked") cond.value = "";
          renderConds();
        });
        rowEl.appendChild(opSel);

        if (!noVal) {
          if (col?.type === "select" && cond.op === "eq" && col.options?.length) {
            const valSel = document.createElement("select");
            valSel.className = "db-pop-select";
            const emptyOpt = document.createElement("option");
            emptyOpt.value = "";
            emptyOpt.textContent = "Tümü";
            valSel.appendChild(emptyOpt);
            for (const o of col.options) {
              const opt = document.createElement("option");
              opt.value = o.label;
              opt.textContent = o.label;
              if (cond.value === o.label) opt.selected = true;
              valSel.appendChild(opt);
            }
            valSel.addEventListener("change", () => { cond.value = valSel.value; });
            rowEl.appendChild(valSel);
          } else if (col?.type === "date" && cond.op !== "contains") {
            const valIn = document.createElement("input");
            valIn.type = "date";
            valIn.className = "db-pop-input";
            valIn.value = cond.value || "";
            valIn.addEventListener("input", () => { cond.value = valIn.value; });
            rowEl.appendChild(valIn);
          } else {
            const valIn = document.createElement("input");
            valIn.type = "text";
            valIn.className = "db-pop-input";
            valIn.placeholder = ["number", "percent", "currency", "progress"].includes(col?.type) ? "Sayı…" : "Değer…";
            valIn.value = cond.value || "";
            valIn.addEventListener("input", () => { cond.value = valIn.value; });
            rowEl.appendChild(valIn);
          }
        }

        const rmBtn = el("button", "db-filter-rm", "×");
        rmBtn.type = "button";
        rmBtn.title = "Koşulu kaldır";
        rmBtn.setAttribute("aria-label", "Koşulu kaldır");
        rmBtn.addEventListener("click", () => {
          draftFilters.splice(idx, 1);
          renderConds();
        });
        rowEl.appendChild(rmBtn);
        listEl.appendChild(rowEl);
      });
    };

    renderConds();
    box.appendChild(listEl);

    const addCondBtn = el("button", "db-pop-action", "+ Koşul ekle");
    addCondBtn.type = "button";
    addCondBtn.addEventListener("click", () => {
      draftFilters.push(defaultFilterForCol(data.columns[0]));
      renderConds();
    });
    box.appendChild(addCondBtn);

    const btnRow = el("div", "db-pop-btn-row");
    const applyBtn = el("button", "mini-btn primary", "Uygula");
    applyBtn.type = "button";
    applyBtn.addEventListener("click", () => {
      const cleaned = draftFilters
        .filter((f) => f.colId && (f.op === "checked" || f.op === "unchecked" || String(f.value ?? "") !== ""))
        .map((f) => ({ colId: f.colId, op: f.op, value: String(f.value ?? "") }));
      ctx.pushUndo?.();
      data.views.filters = cleaned;
      data.views.filterMode = draftMode;
      closeDbPopover();
      commit({ rerender: true });
    });
    const clearBtn = el("button", "mini-btn", "Tümünü temizle");
    clearBtn.type = "button";
    clearBtn.addEventListener("click", () => {
      ctx.pushUndo?.();
      data.views.filters = [];
      closeDbPopover();
      commit({ rerender: true });
    });
    btnRow.appendChild(applyBtn);
    btnRow.appendChild(clearBtn);
    box.appendChild(btnRow);
    openDbPopover(anchor, box, { width: 390 });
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
      if (data.views.sort?.colId === c.id) opt.selected = true;
      colSel.appendChild(opt);
    }
    box.appendChild(colSel);

    const dirSel = document.createElement("select");
    dirSel.className = "db-pop-select";
    for (const [v, lbl] of [["asc", "Artan (A→Z / 0→9)"], ["desc", "Azalan (Z→A / 9→0)"]]) {
      const opt = document.createElement("option");
      opt.value = v; opt.textContent = lbl;
      if (data.views.sort?.dir === v) opt.selected = true;
      dirSel.appendChild(opt);
    }
    box.appendChild(dirSel);

    const btnRow = el("div", "db-pop-btn-row");
    const applyBtn = el("button", "mini-btn primary", "Uygula");
    applyBtn.type = "button";
    applyBtn.addEventListener("click", () => {
      ctx.pushUndo?.();
      data.views.sort = { colId: colSel.value, dir: dirSel.value };
      closeDbPopover();
      commit({ rerender: true });
    });
    const clearBtn = el("button", "mini-btn", "Sıfırla");
    clearBtn.type = "button";
    clearBtn.addEventListener("click", () => {
      ctx.pushUndo?.();
      data.views.sort = null;
      closeDbPopover();
      commit({ rerender: true });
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

  // ---------------- Üst araç çubuğu (Başlık + Filtre/Sırala/Ara/CSV/Görünüm/+Yeni)

  const head = el("div", "db-head");
  const titleInput = document.createElement("input");
  titleInput.type = "text";
  titleInput.className = "db-title-input";
  titleInput.value = data.title || "Trades";
  titleInput.setAttribute("aria-label", "Veritabanı başlığı");
  bindLiveTextInput(titleInput, {
    getVal: () => data.title || "",
    setVal: (v) => { data.title = v; },
    formatCommit: (v) => v.trim() || "Veritabanı",
    rerenderOnCommit: false,
  });
  head.appendChild(titleInput);

  const tools = el("div", "db-tools");

  const activeFiltersList = (data.views.filters || []).filter((f) => (
    f && f.colId && (f.op === "checked" || f.op === "unchecked" || String(f.value ?? "") !== "")
  ));
  const filterBtn = el("button", `db-tool-btn${activeFiltersList.length ? " is-active" : ""}`);
  filterBtn.type = "button";
  filterBtn.title = "Çoklu filtre (VE / VEYA)";
  filterBtn.appendChild(icon("filter", 14));
  if (activeFiltersList.length === 1) {
    const fc = data.columns.find((c) => c.id === activeFiltersList[0].colId);
    filterBtn.appendChild(el("span", "db-tool-badge", fc ? fc.name : "1"));
  } else if (activeFiltersList.length > 1) {
    filterBtn.appendChild(el("span", "db-tool-badge", `${activeFiltersList.length} (${data.views.filterMode === "or" ? "VEYA" : "VE"})`));
  }
  filterBtn.addEventListener("click", () => openFilterPopover(filterBtn));
  tools.appendChild(filterBtn);

  const sortBtn = el("button", `db-tool-btn${data.views.sort ? " is-active" : ""}`);
  sortBtn.type = "button";
  sortBtn.title = "Sırala";
  sortBtn.appendChild(icon("arrow-up-down", 14));
  if (data.views.sort) {
    const sc = data.columns.find((c) => c.id === data.views.sort.colId);
    sortBtn.appendChild(el("span", "db-tool-badge", `${sc ? sc.name : ""} ${data.views.sort.dir === "desc" ? "↓" : "↑"}`));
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

  // CSV Dışa / İçe Aktar
  const csvExportBtn = el("button", "db-tool-btn", "CSV İndir");
  csvExportBtn.type = "button";
  csvExportBtn.title = "Veritabanını CSV dosyası olarak indir";
  csvExportBtn.addEventListener("click", () => {
    const csv = `\uFEFF${databaseToCsv(data)}`;
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const safeName = String(data.title || "veritabani").replace(/[^a-zA-Z0-9çğıöşüÇĞİÖŞÜ _-]+/g, "_").trim() || "veritabani";
    a.href = url;
    a.download = `${safeName}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    ctx.onToast?.("CSV indirildi.", "success");
  });
  tools.appendChild(csvExportBtn);

  const csvInput = document.createElement("input");
  csvInput.type = "file";
  csvInput.accept = ".csv,text/csv";
  csvInput.hidden = true;
  csvInput.setAttribute("aria-hidden", "true");
  csvInput.tabIndex = -1;
  csvInput.addEventListener("change", async () => {
    const file = csvInput.files?.[0];
    csvInput.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseCsvRows(text);
      if (parsed.length < 2) {
        ctx.onToast?.("CSV dosyasında içe aktarılacak veri satırı bulunamadı.", "error");
        return;
      }
      const headers = parsed[0].map((h) => String(h || "").trim());
      const bodyRows = parsed.slice(1).filter((r) => r.some((cell) => String(cell ?? "").trim() !== ""));
      if (!bodyRows.length) {
        ctx.onToast?.("CSV dosyasında içe aktarılacak dolu satır yok.", "error");
        return;
      }
      ctx.pushUndo?.();
      const colMap = headers.map((h) => {
        if (!h) return null;
        const fh = foldTr(h);
        let col = data.columns.find((c) => foldTr(c.name) === fh || foldTr(c.id) === fh);
        if (!col) {
          col = { id: `c_${uid()}`, name: h, type: "text", calc: "none" };
          data.columns.push(col);
        }
        return col;
      });
      const colorIds = DB_TAG_COLORS.map((c) => c.id);
      let imported = 0;
      for (const cells of bodyRows) {
        const values = {};
        for (const col of data.columns) {
          values[col.id] = col.type === "checkbox" ? false : "";
        }
        colMap.forEach((col, i) => {
          if (!col) return;
          const raw = String(cells[i] ?? "").trim();
          if (col.type === "checkbox") {
            const norm = foldTr(raw);
            values[col.id] = ["true", "1", "evet", "yes", "x", "ok", "✓", "☑"].includes(norm);
          } else if (col.type === "number" || col.type === "percent" || col.type === "currency" || col.type === "progress") {
            const n = parseNum(raw);
            values[col.id] = n === null ? "" : (col.type === "progress" ? Math.max(0, Math.min(Number(col.max) || 10, n)) : n);
          } else if (col.type === "select") {
            if (raw) {
              if (!Array.isArray(col.options)) col.options = [];
              if (!col.options.some((o) => o.label === raw)) {
                col.options.push({ label: raw, color: colorIds[col.options.length % colorIds.length] });
              }
            }
            values[col.id] = raw;
          } else {
            values[col.id] = raw;
          }
        });
        data.rows.push({ id: uid(), values, notes: "", images: [] });
        imported += 1;
      }
      commit({ rerender: true, immediate: true });
      ctx.onToast?.(`${imported} satır içe aktarıldı.`, "success");
    } catch (err) {
      ctx.onToast?.(err?.message || "CSV içe aktarılamadı.", "error");
    }
  });
  root.appendChild(csvInput);

  const csvImportBtn = el("button", "db-tool-btn", "CSV İçe Aktar");
  csvImportBtn.type = "button";
  csvImportBtn.title = "CSV dosyasından satırları içe aktar";
  csvImportBtn.addEventListener("click", () => csvInput.click());
  tools.appendChild(csvImportBtn);

  // Görünüm sekmeleri (Tablo / Galeri / Kanban / Takvim)
  const viewTabs = el("div", "db-view-tabs");
  viewTabs.setAttribute("role", "tablist");
  viewTabs.setAttribute("aria-label", "Veritabanı görünümü");
  const tabDefs = [
    { id: "table", label: "Tablo", ic: "table" },
    { id: "gallery", label: "Galeri", ic: "grid" },
    { id: "kanban", label: "Kanban", ic: "columns" },
    { id: "calendar", label: "Takvim", ic: "calendar" },
  ];
  for (const td of tabDefs) {
    const btn = el("button", `db-view-tab${data.views.activeView === td.id ? " is-active" : ""}`, td.label);
    btn.type = "button";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", data.views.activeView === td.id ? "true" : "false");
    btn.addEventListener("click", () => {
      if (data.views.activeView === td.id) return;
      ctx.pushUndo?.();
      data.views.activeView = td.id;
      if (td.id === "table") data.views.table = true;
      if (td.id === "gallery") data.views.gallery = true;
      commit({ rerender: true });
    });
    viewTabs.appendChild(btn);
  }
  tools.appendChild(viewTabs);

  if (data.views.activeView === "table") {
    const toggleGalleryBtn = el("button", `db-tool-btn${data.views.gallery ? " is-active" : ""}`);
    toggleGalleryBtn.type = "button";
    toggleGalleryBtn.title = "Tablo altında Bağlı Galeri görünümünü aç/kapat";
    toggleGalleryBtn.appendChild(icon("grid", 14));
    toggleGalleryBtn.addEventListener("click", () => {
      ctx.pushUndo?.();
      data.views.gallery = !data.views.gallery;
      commit({ rerender: true });
    });
    tools.appendChild(toggleGalleryBtn);
  }

  const newBtn = el("button", "db-new-btn", "Yeni");
  newBtn.type = "button";
  newBtn.prepend(icon("plus", 14));
  newBtn.addEventListener("click", () => addNewRow({ openDetail: false }));
  tools.appendChild(newBtn);

  head.appendChild(tools);
  root.appendChild(head);

  let refreshVisibleRows = () => {};

  if (st.searchOpen) {
    const searchRow = el("div", "db-search-row");
    const sInp = document.createElement("input");
    sInp.type = "search";
    sInp.className = "db-search-input";
    sInp.placeholder = "Satırlarda ve notlarda ara…";
    sInp.value = st.search || "";
    sInp.addEventListener("input", () => {
      st.search = sInp.value;
      searchBtn.classList.toggle("is-active", !!(st.searchOpen || st.search));
      refreshVisibleRows();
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

  // ---------------- Trading / Sayısal Performans Özet Şeridi + SVG Equity Curve

  const metricCols = ctx.showPerformanceStrip === false
    ? []
    : data.columns.filter((c) => c.type === "currency" || c.type === "percent");
  let summaryHost = null;
  if (metricCols.length > 0) {
    if (!metricCols.some((c) => c.id === st.metricColId)) {
      const preferred = metricCols.find((c) => c.type === "currency") || metricCols[0];
      st.metricColId = preferred.id;
    }
    summaryHost = el("div", "db-summary-strip");
    root.appendChild(summaryHost);
  }

  function renderSummaryStrip(rows) {
    if (!summaryHost || !metricCols.length) return;
    summaryHost.textContent = "";
    const col = metricCols.find((c) => c.id === st.metricColId) || metricCols[0];
    const dateCol = data.columns.find((c) => c.type === "date");

    // Equity eğrisini kronolojik sırada çiz (tarih sütunu varsa)
    const orderedRows = dateCol
      ? [...rows].sort((a, b) => {
        const da = String(a.values?.[dateCol.id] || "");
        const db = String(b.values?.[dateCol.id] || "");
        if (!da && !db) return 0;
        if (!da) return 1;
        if (!db) return -1;
        return da.localeCompare(db);
      })
      : rows;

    const m = computePerformanceMetrics(orderedRows, col.id);
    const fmtVal = (v) => (
      col.type === "currency"
        ? formatCurrency(v, col.currency || "$")
        : formatPercent(v)
    );

    const metricsEl = el("div", "db-summary-metrics");
    if (metricCols.length > 1) {
      const sel = document.createElement("select");
      sel.className = "db-summary-col-sel";
      sel.setAttribute("aria-label", "Performans sütunu");
      for (const mc of metricCols) {
        const opt = document.createElement("option");
        opt.value = mc.id;
        opt.textContent = mc.name;
        if (mc.id === col.id) opt.selected = true;
        sel.appendChild(opt);
      }
      sel.addEventListener("change", () => {
        st.metricColId = sel.value;
        refreshVisibleRows();
      });
      metricsEl.appendChild(sel);
    }

    const addStat = (label, valueText, cls = "") => {
      const item = el("div", "db-metric-item");
      item.appendChild(el("span", "db-metric-label", label));
      item.appendChild(el("span", `db-metric-val mono${cls ? ` ${cls}` : ""}`, valueText));
      metricsEl.appendChild(item);
    };

    addStat(
      `Net ${col.name}`,
      m.count ? fmtVal(m.total) : "—",
      m.count ? (m.total > 0 ? "is-pos" : m.total < 0 ? "is-neg" : "") : "",
    );
    addStat(
      "Kazanma Oranı",
      m.count ? `${m.winRate.toFixed(1)}% (${m.wins}/${m.count})` : "—",
    );
    addStat(
      "Profit Factor",
      !m.count ? "—" : (Number.isFinite(m.profitFactor) ? m.profitFactor.toFixed(2) : "∞"),
    );
    addStat(
      "Ort. Kazanç / Kayıp",
      m.count ? `${m.wins ? fmtVal(m.avgWin) : "—"} / ${m.losses ? fmtVal(m.avgLoss) : "—"}` : "—",
    );

    summaryHost.appendChild(metricsEl);

    const curveWrap = el("div", "db-equity-wrap");
    curveWrap.appendChild(buildEquityCurveSvg(m.equity, m.total));
    summaryHost.appendChild(curveWrap);
  }

  // ---------------- 1) TABLO GÖRÜNÜMÜ

  let tableEl = null;
  let tbodyEl = null;
  let tfootEl = null;
  let galleryEl = null;
  let galleryContentEl = null;
  let kanbanEl = null;
  let calendarEl = null;

  function renderTableBodyAndFoot(rows) {
    if (!tableEl) return;
    const nextTbody = document.createElement("tbody");
    for (const row of rows) {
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
          bindLiveTextInput(inp, {
            getVal: () => row.values[col.id] ?? "",
            setVal: (v) => { row.values[col.id] = v; },
            rerenderOnCommit: true,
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
            openRowDetail(row);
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
            const origVal = row.values[col.id];
            const readVal = () => {
              const next = parseNum(inp.value);
              return next === null ? "" : Math.max(0, Math.min(max, next));
            };
            let undoSnap = null;
            let pushedUndo = false;
            let finished = false;
            inp.addEventListener("input", () => {
              if (finished) return;
              const nextVal = readVal();
              if (!pushedUndo) {
                undoSnap = ctx.pushUndo?.();
                pushedUndo = true;
              }
              row.values[col.id] = nextVal;
              commit({ rerender: false, immediate: false });
            });
            const done = () => {
              if (finished || !document.contains(inp)) return;
              finished = true;
              const nextVal = readVal();
              if (pushedUndo || nextVal !== origVal) {
                if (!pushedUndo) ctx.pushUndo?.();
                row.values[col.id] = nextVal;
                commit({ rerender: true, immediate: true });
              } else {
                ctx.rerenderOnly?.();
              }
            };
            inp.addEventListener("blur", done);
            inp.addEventListener("keydown", (e) => {
              if (e.key === "Enter") { e.preventDefault(); inp.blur(); }
              if (e.key === "Escape") {
                e.preventDefault();
                finished = true;
                if (pushedUndo) {
                  row.values[col.id] = origVal;
                  ctx.discardTopUndo?.(undoSnap);
                  commit({ rerender: true, immediate: true });
                } else {
                  ctx.rerenderOnly?.();
                }
              }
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
            const origVal = row.values[col.id];
            const readVal = () => {
              const next = parseNum(inp.value);
              return next === null ? "" : next;
            };
            let undoSnap = null;
            let pushedUndo = false;
            let finished = false;
            inp.addEventListener("input", () => {
              if (finished) return;
              const nextVal = readVal();
              if (!pushedUndo) {
                undoSnap = ctx.pushUndo?.();
                pushedUndo = true;
              }
              row.values[col.id] = nextVal;
              commit({ rerender: false, immediate: false });
            });
            const done = () => {
              if (finished || !document.contains(inp)) return;
              finished = true;
              const nextVal = readVal();
              if (pushedUndo || nextVal !== origVal) {
                if (!pushedUndo) ctx.pushUndo?.();
                row.values[col.id] = nextVal;
                commit({ rerender: true, immediate: true });
              } else {
                ctx.rerenderOnly?.();
              }
            };
            inp.addEventListener("blur", done);
            inp.addEventListener("keydown", (e) => {
              if (e.key === "Enter") { e.preventDefault(); inp.blur(); }
              if (e.key === "Escape") {
                e.preventDefault();
                finished = true;
                if (pushedUndo) {
                  row.values[col.id] = origVal;
                  ctx.discardTopUndo?.(undoSnap);
                  commit({ rerender: true, immediate: true });
                } else {
                  ctx.rerenderOnly?.();
                }
              }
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
          bindLiveTextInput(inp, {
            getVal: () => row.values[col.id] ?? "",
            setVal: (v) => { row.values[col.id] = v; },
            rerenderOnCommit: true,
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

      nextTbody.appendChild(tr);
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
    nextTbody.appendChild(addRowTr);

    // Alt hesaplama satırı (COUNT / Win% / SUM)
    const nextTfoot = document.createElement("tfoot");
    const footTr = el("tr", "db-foot-tr");
    for (const col of data.columns) {
      const td = el("td", `db-foot-td db-cell-${col.type}`);
      const calcText = computeCalculation(col, rows);
      const calcBtn = el("button", `db-calc-btn mono${calcText ? " has-val" : ""}`, calcText || "Hesapla");
      calcBtn.type = "button";
      calcBtn.title = `${col.name} sütunu hesaplamasını değiştir`;
      calcBtn.addEventListener("click", () => openCalcPopover(calcBtn, col));
      td.appendChild(calcBtn);
      footTr.appendChild(td);
    }
    footTr.appendChild(el("td", "db-foot-td"));
    nextTfoot.appendChild(footTr);

    if (tbodyEl) tableEl.replaceChild(nextTbody, tbodyEl);
    else tableEl.appendChild(nextTbody);
    tbodyEl = nextTbody;

    if (tfootEl) tableEl.replaceChild(nextTfoot, tfootEl);
    else tableEl.appendChild(nextTfoot);
    tfootEl = nextTfoot;
  }

  function renderGalleryContent(rows) {
    if (!galleryEl) return;
    const nextContent = document.createElement("div");
    nextContent.className = "db-gallery-content";
    if (!rows.length) {
      nextContent.appendChild(el("p", "db-gallery-empty", "Gösterilecek kayıt yok."));
    } else {
      const grid = el("div", "db-gallery-grid");
      grid.style.setProperty("--db-gallery-cols", String(data.views.galleryCols || 5));
      const shownPropIds = data.views.galleryProps || [];
      for (const row of rows) {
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
        card.addEventListener("click", () => openRowDetail(row));
        card.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openRowDetail(row);
          }
        });
        grid.appendChild(card);
      }
      nextContent.appendChild(grid);
    }

    if (galleryContentEl) galleryEl.replaceChild(nextContent, galleryContentEl);
    else galleryEl.appendChild(nextContent);
    galleryContentEl = nextContent;
  }

  function renderKanbanContent(rows) {
    if (!kanbanEl) return;
    kanbanEl.textContent = "";

    const selectCols = data.columns.filter((c) => c.type === "select");
    if (!selectCols.length) {
      const empty = el("div", "db-empty-view");
      empty.appendChild(el("span", null, "Kanban görünümü için en az bir Seçim etiketi (select) sütunu gerekli."));
      const addCol = el("button", "mini-btn primary", "+ Durum sütunu ekle");
      addCol.type = "button";
      addCol.addEventListener("click", () => {
        ctx.pushUndo?.();
        const newCol = {
          id: `c_${uid()}`,
          name: "Durum",
          type: "select",
          calc: "none",
          options: [
            { label: "Yapılacak", color: "gray" },
            { label: "Devam ediyor", color: "blue" },
            { label: "Tamamlandı", color: "green" },
          ],
        };
        data.columns.push(newCol);
        data.views.kanbanColId = newCol.id;
        commit({ rerender: true });
      });
      empty.appendChild(addCol);
      kanbanEl.appendChild(empty);
      return;
    }

    let kanbanCol = selectCols.find((c) => c.id === data.views.kanbanColId) || selectCols[0];
    data.views.kanbanColId = kanbanCol.id;

    const subbar = el("div", "db-subbar");
    const grp = el("div", "db-subbar-group");
    grp.appendChild(el("span", null, "Sütun:"));
    const colSel = document.createElement("select");
    colSel.className = "db-summary-col-sel";
    colSel.setAttribute("aria-label", "Kanban gruplama sütunu");
    for (const sc of selectCols) {
      const opt = document.createElement("option");
      opt.value = sc.id;
      opt.textContent = sc.name;
      if (sc.id === kanbanCol.id) opt.selected = true;
      colSel.appendChild(opt);
    }
    colSel.addEventListener("change", () => {
      ctx.pushUndo?.();
      data.views.kanbanColId = colSel.value;
      commit({ rerender: true });
    });
    grp.appendChild(colSel);
    subbar.appendChild(grp);
    kanbanEl.appendChild(subbar);

    const options = Array.isArray(kanbanCol.options) ? kanbanCol.options : [];
    const optionLabels = new Set(options.map((o) => o.label));
    const lanes = [
      ...options.map((o) => ({ key: o.label, label: o.label, color: o.color || "gray" })),
      { key: "", label: "Belirtilmemiş", color: "gray", isUnspecified: true },
    ];

    const grouped = new Map(lanes.map((l) => [l.key, []]));
    for (const row of rows) {
      const raw = String(row.values?.[kanbanCol.id] ?? "");
      if (raw && optionLabels.has(raw)) {
        grouped.get(raw).push(row);
      } else {
        grouped.get("").push(row);
      }
    }

    let draggedRowId = null;
    const previewCols = data.columns.filter((c) => c.id !== titleCol.id && c.id !== kanbanCol.id).slice(0, 3);

    const board = el("div", "db-kanban-board");
    for (const lane of lanes) {
      const colBox = el("section", "db-kanban-col");
      colBox.dataset.kanbanValue = lane.key;

      const colHead = el("div", "db-kanban-col-head");
      const pill = el("span", "db-pill", lane.label);
      pill.dataset.color = lane.color;
      colHead.appendChild(pill);
      const laneRows = grouped.get(lane.key) || [];
      colHead.appendChild(el("span", "db-kanban-count mono", String(laneRows.length)));
      colBox.appendChild(colHead);

      const cardsWrap = el("div", "db-kanban-cards");

      const handleDrop = (e) => {
        e.preventDefault();
        colBox.classList.remove("is-drop-over");
        const rowId = draggedRowId || e.dataTransfer?.getData("text/plain") || "";
        draggedRowId = null;
        if (!rowId) return;
        const row = data.rows.find((r) => r.id === rowId);
        if (!row) return;
        const prevVal = String(row.values?.[kanbanCol.id] ?? "");
        const prevBucket = (prevVal && optionLabels.has(prevVal)) ? prevVal : "";
        if (prevBucket === lane.key && (!lane.isUnspecified || prevVal === "")) return;
        ctx.pushUndo?.();
        row.values[kanbanCol.id] = lane.key;
        commit({ rerender: true, immediate: true });
      };

      colBox.addEventListener("dragover", (e) => {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
        colBox.classList.add("is-drop-over");
      });
      colBox.addEventListener("dragleave", (e) => {
        if (!colBox.contains(e.relatedTarget)) {
          colBox.classList.remove("is-drop-over");
        }
      });
      colBox.addEventListener("drop", handleDrop);

      for (const row of laneRows) {
        const card = el("article", "db-kanban-card");
        card.draggable = true;
        card.dataset.rowId = row.id;
        card.setAttribute("tabindex", "0");
        card.setAttribute("role", "button");

        const titleText = String(row.values?.[titleCol.id] || "Adsız");
        card.setAttribute("aria-label", `${titleText} detayını aç`);

        if (row.images?.[0]) {
          const thumb = document.createElement("img");
          thumb.className = "db-kanban-card-thumb";
          thumb.src = `/api/assets/${encodeURIComponent(row.images[0])}`;
          thumb.alt = titleText;
          thumb.loading = "lazy";
          thumb.draggable = false;
          card.appendChild(thumb);
        }

        card.appendChild(el("div", "db-kanban-card-title", titleText));

        const meta = el("div", "db-kanban-card-meta mono");
        for (const pc of previewCols) {
          const val = row.values?.[pc.id];
          if (val === "" || val === null || val === undefined || val === false) continue;
          if (pc.type === "checkbox") {
            meta.appendChild(el("span", "db-kanban-card-val", `✓ ${pc.name}`));
          } else if (pc.type === "currency" || pc.type === "percent" || pc.type === "number") {
            const n = parseNum(val);
            if (n === null) continue;
            const txt = pc.type === "currency" ? formatCurrency(n, pc.currency || "$")
              : pc.type === "percent" ? formatPercent(n)
              : formatNumberClean(n, 2);
            const cls = pc.type === "currency" ? (n > 0 ? " is-pos" : n < 0 ? " is-neg" : "") : "";
            meta.appendChild(el("span", `db-kanban-card-val${cls}`, txt));
          } else if (pc.type === "date") {
            meta.appendChild(el("span", "db-kanban-card-val", formatDateValue(val)));
          } else if (pc.type === "select") {
            const p = el("span", "db-pill", String(val));
            p.dataset.color = optionColorOf(pc, String(val));
            meta.appendChild(p);
          } else {
            meta.appendChild(el("span", "db-kanban-card-val", String(val)));
          }
        }
        if (meta.childNodes.length) card.appendChild(meta);

        card.addEventListener("dragstart", (e) => {
          draggedRowId = row.id;
          card.classList.add("is-dragging");
          if (e.dataTransfer) {
            e.dataTransfer.setData("text/plain", row.id);
            e.dataTransfer.effectAllowed = "move";
          }
        });
        card.addEventListener("dragend", () => {
          draggedRowId = null;
          card.classList.remove("is-dragging");
          board.querySelectorAll(".db-kanban-col.is-drop-over").forEach((n) => n.classList.remove("is-drop-over"));
        });
        card.addEventListener("click", () => openRowDetail(row));
        card.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openRowDetail(row);
          }
        });
        cardsWrap.appendChild(card);
      }

      colBox.appendChild(cardsWrap);

      const addInLane = el("button", "db-kanban-add-btn", "+ Kart");
      addInLane.type = "button";
      addInLane.addEventListener("click", () => {
        addNewRow({ openDetail: false, initialValues: { [kanbanCol.id]: lane.key } });
      });
      colBox.appendChild(addInLane);

      board.appendChild(colBox);
    }
    kanbanEl.appendChild(board);
  }

  function renderCalendarContent(rows) {
    if (!calendarEl) return;
    calendarEl.textContent = "";

    const dateCols = data.columns.filter((c) => c.type === "date");
    if (!dateCols.length) {
      const empty = el("div", "db-empty-view");
      empty.appendChild(el("span", null, "Takvim görünümü için en az bir Tarih (date) sütunu gerekli."));
      const addCol = el("button", "mini-btn primary", "+ Tarih sütunu ekle");
      addCol.type = "button";
      addCol.addEventListener("click", () => {
        ctx.pushUndo?.();
        const newCol = { id: `c_${uid()}`, name: "Tarih", type: "date", calc: "none" };
        data.columns.push(newCol);
        data.views.calendarColId = newCol.id;
        commit({ rerender: true });
      });
      empty.appendChild(addCol);
      calendarEl.appendChild(empty);
      return;
    }

    const calCol = dateCols.find((c) => c.id === data.views.calendarColId) || dateCols[0];
    data.views.calendarColId = calCol.id;
    const currencyCol = data.columns.find((c) => c.type === "currency");

    if (!st.calendarMonth) {
      const now = new Date();
      st.calendarMonth = { year: now.getFullYear(), month: now.getMonth() };
    }
    const { year, month } = st.calendarMonth;

    const subbar = el("div", "db-subbar");
    const nav = el("div", "db-subbar-group");
    const prevBtn = el("button", "mini-btn", "‹ Önceki ay");
    prevBtn.type = "button";
    prevBtn.addEventListener("click", () => {
      const d = new Date(year, month - 1, 1);
      st.calendarMonth = { year: d.getFullYear(), month: d.getMonth() };
      renderCalendarContent(applyFilterAndSort(data, st));
    });
    const titleSpan = el("span", "db-cal-title", monthYearFmt.format(new Date(year, month, 1)));
    const nextBtn = el("button", "mini-btn", "Sonraki ay ›");
    nextBtn.type = "button";
    nextBtn.addEventListener("click", () => {
      const d = new Date(year, month + 1, 1);
      st.calendarMonth = { year: d.getFullYear(), month: d.getMonth() };
      renderCalendarContent(applyFilterAndSort(data, st));
    });
    const todayBtn = el("button", "mini-btn", "Bugün");
    todayBtn.type = "button";
    todayBtn.addEventListener("click", () => {
      const now = new Date();
      st.calendarMonth = { year: now.getFullYear(), month: now.getMonth() };
      renderCalendarContent(applyFilterAndSort(data, st));
    });
    nav.appendChild(prevBtn);
    nav.appendChild(titleSpan);
    nav.appendChild(nextBtn);
    nav.appendChild(todayBtn);
    subbar.appendChild(nav);

    if (dateCols.length > 1) {
      const colGrp = el("div", "db-subbar-group");
      colGrp.appendChild(el("span", null, "Tarih sütunu:"));
      const colSel = document.createElement("select");
      colSel.className = "db-summary-col-sel";
      for (const dc of dateCols) {
        const opt = document.createElement("option");
        opt.value = dc.id;
        opt.textContent = dc.name;
        if (dc.id === calCol.id) opt.selected = true;
        colSel.appendChild(opt);
      }
      colSel.addEventListener("change", () => {
        ctx.pushUndo?.();
        data.views.calendarColId = colSel.value;
        commit({ rerender: true });
      });
      colGrp.appendChild(colSel);
      subbar.appendChild(colGrp);
    }
    calendarEl.appendChild(subbar);

    const byDate = new Map();
    const undated = [];
    for (const row of rows) {
      const iso = String(row.values?.[calCol.id] || "").slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
        if (!byDate.has(iso)) byDate.set(iso, []);
        byDate.get(iso).push(row);
      } else {
        undated.push(row);
      }
    }

    const makeChip = (row) => {
      const titleText = String(row.values?.[titleCol.id] || "Adsız");
      const chip = el("button", "db-cal-chip");
      chip.type = "button";
      chip.title = titleText;
      chip.appendChild(el("span", "db-cal-chip-title", titleText));
      if (currencyCol) {
        const n = parseNum(row.values?.[currencyCol.id]);
        if (n !== null) {
          const numSpan = el("span", `db-cal-chip-num mono${n > 0 ? " is-pos" : n < 0 ? " is-neg" : ""}`, formatCurrency(n, currencyCol.currency || "$"));
          chip.appendChild(numSpan);
        }
      }
      chip.addEventListener("click", () => openRowDetail(row));
      return chip;
    };

    const grid = el("div", "db-cal-grid");
    for (const wd of TR_WEEKDAYS) {
      grid.appendChild(el("div", "db-cal-weekday", wd));
    }

    const pad = (n) => String(n).padStart(2, "0");
    const todayKey = todayIso();
    const firstDay = new Date(year, month, 1);
    const startWeekday = (firstDay.getDay() + 6) % 7; // Pazartesi = 0
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const totalCells = Math.ceil((startWeekday + daysInMonth) / 7) * 7;

    for (let i = 0; i < totalCells; i += 1) {
      const cellDate = new Date(year, month, 1 - startWeekday + i);
      const isoKey = `${cellDate.getFullYear()}-${pad(cellDate.getMonth() + 1)}-${pad(cellDate.getDate())}`;
      const isOutside = cellDate.getMonth() !== month;
      const isToday = isoKey === todayKey;

      const cell = el("div", `db-cal-cell${isOutside ? " is-outside" : ""}${isToday ? " is-today" : ""}`);
      cell.appendChild(el("span", "db-cal-day-num mono", String(cellDate.getDate())));

      const dayRows = byDate.get(isoKey) || [];
      for (const row of dayRows) {
        cell.appendChild(makeChip(row));
      }
      grid.appendChild(cell);
    }
    calendarEl.appendChild(grid);

    if (undated.length) {
      const und = el("div", "db-cal-undated");
      und.appendChild(el("span", null, `Tarihsiz (${undated.length}):`));
      for (const row of undated) {
        und.appendChild(makeChip(row));
      }
      calendarEl.appendChild(und);
    }
  }

  refreshVisibleRows = () => {
    const nextRows = applyFilterAndSort(data, st);
    renderSummaryStrip(nextRows);
    renderTableBodyAndFoot(nextRows);
    renderGalleryContent(nextRows);
    renderKanbanContent(nextRows);
    renderCalendarContent(nextRows);
  };

  renderSummaryStrip(visibleRows);

  const activeView = VALID_VIEWS.has(data.views.activeView) ? data.views.activeView : "table";

  if (activeView === "table") {
    const scroller = el("div", "db-table-scroll");
    tableEl = el("table", "db-table");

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
    tableEl.appendChild(thead);

    renderTableBodyAndFoot(visibleRows);

    scroller.appendChild(tableEl);
    root.appendChild(scroller);
  }

  // ---------------- 2) BAĞLI GALERİ GÖRÜNÜMÜ (Trades Gallery)

  if (activeView === "gallery" || (activeView === "table" && data.views.gallery)) {
    galleryEl = el("section", "db-gallery");
    const gHead = el("div", "db-gallery-head");
    const gTitleWrap = el("div", "db-gallery-title-wrap");
    gTitleWrap.appendChild(icon("grid", 14));
    const gTitleIn = document.createElement("input");
    gTitleIn.type = "text";
    gTitleIn.className = "db-gallery-title-input";
    gTitleIn.value = data.views.galleryTitle || `${data.title} Gallery`;
    gTitleIn.setAttribute("aria-label", "Galeri başlığı");
    bindLiveTextInput(gTitleIn, {
      getVal: () => data.views.galleryTitle || "",
      setVal: (v) => { data.views.galleryTitle = v; },
      formatCommit: (v) => v.trim() || "Galeri",
      rerenderOnCommit: false,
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
    galleryEl.appendChild(gHead);

    renderGalleryContent(visibleRows);
    root.appendChild(galleryEl);
  }

  // ---------------- 3) KANBAN GÖRÜNÜMÜ

  if (activeView === "kanban") {
    kanbanEl = el("section", "db-kanban-wrap");
    renderKanbanContent(visibleRows);
    root.appendChild(kanbanEl);
  }

  // ---------------- 4) TAKVİM GÖRÜNÜMÜ

  if (activeView === "calendar") {
    calendarEl = el("section", "db-cal-wrap");
    renderCalendarContent(visibleRows);
    root.appendChild(calendarEl);
  }

  return root;
}

// ---------------------------------------------------------------- Satır Detay Penceresi (Modal)

export function createRowDetailModal({ modalEl, onUploadFile, onOpenImage, onAnnotateImage, onToast, onBeforeMutate }) {
  if (!modalEl) return null;

  let active = null; // { block, data, row, commit, pushUndo, onBeforeMutate }
  let uploading = false;
  let titleUndoArmed = true;
  let notesUndoArmed = true;
  let titleDirty = false;
  let notesDirty = false;

  const triggerUndoHook = () => {
    if (!active) return;
    if (typeof active.onBeforeMutate === "function") active.onBeforeMutate();
    else if (typeof active.pushUndo === "function") active.pushUndo();
    else if (typeof onBeforeMutate === "function") onBeforeMutate();
  };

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
          triggerUndoHook();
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
          triggerUndoHook();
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
          triggerUndoHook();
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
        let progressUndoPushed = false;
        let progressStartVal = Number(range.value);
        const out = el("span", "mono db-detail-progress-num", `${range.value} / ${max}`);
        range.addEventListener("pointerdown", () => {
          progressUndoPushed = false;
          progressStartVal = Number(range.value);
        });
        range.addEventListener("input", () => {
          const nextVal = Number(range.value);
          if (!progressUndoPushed && nextVal !== progressStartVal) {
            triggerUndoHook();
            progressUndoPushed = true;
          }
          out.textContent = `${range.value} / ${max}`;
          row.values[col.id] = nextVal;
          commit({ rerender: false, immediate: false });
        });
        range.addEventListener("change", () => {
          const nextVal = Number(range.value);
          if (!progressUndoPushed && nextVal !== progressStartVal) {
            triggerUndoHook();
          }
          progressUndoPushed = false;
          progressStartVal = nextVal;
          out.textContent = `${range.value} / ${max}`;
          row.values[col.id] = nextVal;
          commit({ rerender: true, immediate: true });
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
          triggerUndoHook();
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
          triggerUndoHook();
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
      const annotateBtn = el("button", "mini-btn", "İşaretle");
      annotateBtn.type = "button";
      annotateBtn.title = "Görseli çizim/işaretleme aracında aç";
      annotateBtn.addEventListener("click", () => {
        onAnnotateImage?.(name);
      });
      acts.appendChild(annotateBtn);
      if (idx > 0) {
        const coverBtn = el("button", "mini-btn", "Kapak yap");
        coverBtn.type = "button";
        coverBtn.addEventListener("click", () => {
          triggerUndoHook();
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
        triggerUndoHook();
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
      const uploadedNames = [];
      for (const file of imgFiles) {
        const named = file.name && file.name !== "image.png"
          ? file
          : new File([file], `chart-${Date.now().toString(36)}.png`, { type: file.type || "image/png" });
        const asset = await onUploadFile(named, { dedupe: true });
        if (asset?.name) uploadedNames.push(asset.name);
      }
      if (uploadedNames.length && active) {
        triggerUndoHook();
        if (!Array.isArray(active.row.images)) active.row.images = [];
        active.row.images.push(...uploadedNames);
        renderImages();
        active.commit({ rerender: true });
        onToast?.("Grafik eklendi.", "success");
      }
    } catch (err) {
      onToast?.(err?.message || "Görsel yüklenemedi.", "error");
    } finally {
      uploading = false;
    }
  }

  function open(payload) {
    active = payload;
    titleUndoArmed = true;
    notesUndoArmed = true;
    titleDirty = false;
    notesDirty = false;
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
    if (active) {
      const nextNotes = notesInput ? notesInput.value : active.row.notes;
      const changedNotes = notesInput && nextNotes !== (active.row.notes || "");
      if (changedNotes) {
        if (notesUndoArmed) triggerUndoHook();
        active.row.notes = nextNotes;
      }
      if (changedNotes || titleDirty || notesDirty) {
        active.commit({ rerender: true });
      }
    }
    active = null;
    titleUndoArmed = true;
    notesUndoArmed = true;
    titleDirty = false;
    notesDirty = false;
    modalEl.hidden = true;
  }

  closeBtn?.addEventListener("click", close);
  backdrop?.addEventListener("click", close);
  deleteBtn?.addEventListener("click", () => {
    if (!active) return;
    const { data, row, commit } = active;
    const idx = data.rows.findIndex((r) => r.id === row.id);
    if (idx !== -1) {
      triggerUndoHook();
      data.rows.splice(idx, 1);
    }
    active = null;
    modalEl.hidden = true;
    commit({ rerender: true });
  });

  titleInput?.addEventListener("input", () => {
    if (!active) return;
    if (titleUndoArmed) {
      triggerUndoHook();
      titleUndoArmed = false;
    }
    titleDirty = true;
    const titleCol = active.data.columns.find((c) => c.type === "title") || active.data.columns[0];
    active.row.values[titleCol.id] = titleInput.value;
    active.commit({ rerender: true, immediate: false });
  });
  titleInput?.addEventListener("blur", () => {
    titleUndoArmed = true;
  });

  notesInput?.addEventListener("input", () => {
    if (!active) return;
    if (notesUndoArmed) {
      triggerUndoHook();
      notesUndoArmed = false;
    }
    notesDirty = true;
    active.row.notes = notesInput.value;
    autoSizeNotes();
    active.commit({ rerender: false, immediate: false });
  });
  notesInput?.addEventListener("blur", () => {
    notesUndoArmed = true;
  });

  stampBtn?.addEventListener("click", () => {
    if (!notesInput || !active) return;
    triggerUndoHook();
    notesUndoArmed = false;
    notesDirty = true;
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
