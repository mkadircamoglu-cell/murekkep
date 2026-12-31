// app.js — Mürekkep uygulama kabuğu: API istemcisi, ağaç, kayıt kuyruğu,
// başlık/rename akışı, hash routing, oluşturma/silme, görünüm anahtarı.

import { createEditor } from "./editor.js";
import { createPets, drawPetSprite } from "./pets.js";
import { createDrawingModal, createNoteInkOverlay } from "./drawing.js";
import { createAudioRecorder } from "./audio.js";
import { createRowDetailModal, createTradingJournalDatabase, createEmptyDatabase } from "./database.js";
import { createCanvasEditor, createGraphModal } from "./canvas.js";
import {
  parseFrontmatter, parseBlocks, serializeBlocks, foldTr, foldWikiTr, countWordsInMarkdown,
  analyzeRichSafety, noteBasename, rewriteWikiTargets, stripInline, stripDatabaseRowsFromMarkdown,
  parseYouTubeId,
} from "./markdown.js";
import { ApiError, CLIENT_ID, canUseKeepalive, withBaseMtime, isConflictError, api } from "./modules/api.js";
import { createToastManager } from "./modules/toast.js";
import { observeDialogFocus, wireTablistArrows, enhanceSidebarResizer } from "./modules/a11y.js";
import {
  createKokoroPlayer, createFlashcardSenderModal, createFsrsWarmupDrawer,
  enhanceAudioCard, attachDictationShortcuts, createWorksheetBar,
  createDictationDiffModal, extractMinutesFromHeading,
} from "./modules/study-lab.js";
import { createMiniYouTubePlayer, parseYouTubeTime } from "./modules/youtube-player.js";
import {
  createActivityModal, createTodosDrawer, createAuditModal,
  createHistoryModal, createSplitPane, createWikiHoverPreview,
} from "./modules/workspace-panels.js";
import {
  FEATURES_STORAGE_KEY, DEFAULT_FEATURES, normalizeFeatures,
  applyFeatureDatasetToRoot, createFeaturesModal,
} from "./modules/features.js";

// ---------------------------------------------------------------- DOM yardımcıları

const $ = (sel, root = document) => root.querySelector(sel);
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
function makeEl(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
const dateFmt = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
const shortDayFmt = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "short" });
const fullDayFmt = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "long", year: "numeric", weekday: "long" });
function localDateKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function addDaysDateKey(dateKey, delta = 1) {
  const [y, m, d] = String(dateKey || localDateKey()).split("-").map(Number);
  return localDateKey(new Date(y, m - 1, d + delta, 12, 0, 0));
}
function dateFromKey(dateKey) {
  const [y, m, d] = String(dateKey || localDateKey()).split("-").map(Number);
  return new Date(y, m - 1, d, 12, 0, 0);
}
const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------------------------------------------------------------- Durum

function loadJsonStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) {
    return fallback;
  }
}
function saveJsonStorage(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) { /* yoksay */ }
}

const state = {
  tree: [],
  current: null, // { path, title, frontmatter, mtime }
  currentCanvas: null, // { path, title, data, mtime }
  currentZincir: false,
  canvasDirty: false,
  mode: "rich", // rich | source
  dirty: false,
  saving: false,
  savedContent: "",
  lastRenderedContent: "",
  expanded: new Set(),
  pinned: new Set(loadJsonStorage("murekkep-pins", [])),
  orderMap: loadJsonStorage("murekkep-order", {}),
  journal: {
    enabled: true,
    folder: "Günlük",
    autoOpenOnStart: false,
    autoRollover: true,
    template: "## Bugün\n\n- \n\n## Notlar\n\n",
  },
  journalTodayKey: localDateKey(),
  journalEntries: [],
  journalTodayEntry: null,
  journalTomorrowEntry: null,
  journalTomorrow: null, // { date, title, path, exists, items: [] }
  journalTomorrowKind: "todo", // todo | note
  journalArchive: [],
  journalArchiveOpen: false,
  suppressHash: false,
  switching: false,
  pendingFileAfterId: null,
  pendingRename: null,
  creating: false,
  draggingItem: null, // { type: 'note'|'folder', path, parent }
  trashCount: 0,
  features: normalizeFeatures(loadJsonStorage(FEATURES_STORAGE_KEY, null), DEFAULT_FEATURES),
};
applyFeatureDatasetToRoot(state.features);

function isFeatureEnabled(id) {
  return state.features[id] !== false;
}

let saveTimer = null;
let saveChain = null;
let saveRetryAttempt = 0;
let nextSaveRetryAt = 0;
const SAVE_RETRY_DELAYS = [500, 1500, 4000];
let saveConflictActive = false;
let saveConflictModalOpen = false;
let saveConflictPath = null;
let confirmDismissValue = false;

const els = {
  app: $(".app"),
  sidebar: $("#sidebar"),
  resizer: $("#sidebar-resizer"),
  backdrop: $("#sidebar-backdrop"),
  treeWrap: $("#tree-wrap"),
  journalTodayBox: $("#journal-today-box"),
  journalArchiveBox: $("#journal-archive-box"),
  pinnedSection: $("#pinned-section"),
  tree: $("#tree"),
  treeRootDrop: $("#tree-root-drop"),
  search: $("#search-input"),
  newBtn: $("#new-note-btn"),
  vaultLabel: $("#vault-label"),
  vaultCount: $("#vault-count"),
  crumbPath: $("#crumb-path"),
  crumbTitle: $("#crumb-title"),
  saveStatus: $("#save-status"),
  saveDot: $("#save-dot"),
  saveText: $("#save-status-text"),
  uploadBtn: $("#upload-btn"),
  deleteBtn: $("#delete-btn"),
  viewRich: $("#view-rich-btn"),
  viewSource: $("#view-source-btn"),
  editorSection: $("#editor-section"),
  safetyNote: $("#rich-safety-note"),
  safetySwitch: $("#rich-safety-switch"),
  tocRail: $("#toc-rail"),
  tocList: $("#toc-list"),
  titleInput: $("#note-title"),
  metaDate: $("#meta-date"),
  metaWords: $("#meta-words"),
  metaReadtime: $("#meta-readtime"),
  metaPath: $("#meta-path"),
  todoProgress: $("#todo-progress"),
  todoProgressFill: $("#todo-progress-fill"),
  todoProgressLabel: $("#todo-progress-label"),
  blocks: $("#editor-blocks"),
  source: $("#source-editor"),
  sourceHint: $("#source-hint"),
  backlinksToggle: $("#backlinks-toggle"),
  backlinksCount: $("#backlinks-count"),
  backlinksSection: $("#backlinks-section"),
  backlinksList: $("#backlinks-list"),
  emptyState: $("#empty-state"),
  emptyNewBtn: $("#empty-new-btn"),
  loading: $("#page-loading"),
  fileInput: $("#file-input"),
  modal: $("#confirm-modal"),
  modalTitle: $("#confirm-title"),
  modalMessage: $("#confirm-message"),
  modalConfirm: $("#confirm-confirm"),
  modalCancel: $("#confirm-cancel"),
  promptModal: $("#prompt-modal"),
  promptForm: $("#prompt-form"),
  promptTitle: $("#prompt-title"),
  promptMessage: $("#prompt-message"),
  promptInput: $("#prompt-input"),
  promptCancel: $("#prompt-cancel"),
  promptConfirm: $("#prompt-confirm"),
  cmdModal: $("#cmd-modal"),
  cmdInput: $("#cmd-input"),
  cmdResults: $("#cmd-results"),
  trashBtn: $("#trash-btn"),
  trashBadge: $("#trash-badge"),
  trashModal: $("#trash-modal"),
  trashList: $("#trash-list"),
  trashEmptyBtn: $("#trash-empty-btn"),
  trashClose: $("#trash-close"),
  toastWrap: $("#toast-wrap"),
  toggleSidebar: $("#sidebar-toggle"),
  focusToggle: $("#focus-toggle"),
  themeBtn: $("#theme-btn"),
  themeBtnDot: $("#theme-btn-dot"),
  themeBtnLabel: $("#theme-btn-label"),
  themePanel: $("#theme-panel"),
  themePanelBody: $("#theme-panel-body"),
  customBgLayer: $("#custom-bg-layer"),
  bgFileInput: $("#bg-file-input"),
  bgUploadBtn: $("#bg-upload-btn"),
  bgUrlBtn: $("#bg-url-btn"),
  bgClearBtn: $("#bg-clear-btn"),
  bgSliders: $("#bg-sliders"),
  bgOpacity: $("#bg-opacity"),
  bgOpacityVal: $("#bg-opacity-val"),
  bgBlur: $("#bg-blur"),
  bgBlurVal: $("#bg-blur-val"),
  newFolderBtn: $("#new-folder-btn"),
  lightbox: $("#lightbox"),
  lightboxImg: $("#lightbox-img"),
  lightboxCaption: $("#lightbox-caption"),
  lightboxClose: $("#lightbox-close"),
  petsBtn: $("#pets-btn"),
  petsPanel: $("#pets-panel"),
  petsEnabled: $("#pets-enabled"),
  petsGrid: $("#pets-grid"),
  petsBallBtn: $("#pets-ball-btn"),
  pageScroll: $("#page-scroll"),
  canvasSection: $("#canvas-section"),
  zincirSection: $("#zincir-section"),
  zincirFrame: $("#zincir-frame"),
  zincirSidebarBtn: $("#zincir-sidebar-btn"),
  zincirOpenBtn: $("#zincir-open-btn"),
  zincirSidebarBadge: $("#zincir-sidebar-badge"),
  newCanvasBtn: $("#new-canvas-btn"),
  inkToggleBtn: $("#ink-toggle-btn"),
  noteInkSvg: $("#note-ink-svg"),
  noteInkBar: $("#note-ink-bar"),
  drawBtn: $("#draw-btn"),
  audioBtn: $("#audio-btn"),
  audioPanel: $("#audio-panel"),
  wideToggleBtn: $("#wide-toggle-btn"),
  dbDetailModal: $("#db-detail-modal"),
  viewToggle: $(".view-toggle"),
  sidebarQuickbar: $("#sidebar-quickbar"),
  journalTodayBtn: $("#journal-today-btn"),
  journalTodayBadge: $("#journal-today-badge"),
  journalSettingsBtn: $("#journal-settings-btn"),
  sidebarDrawBtn: $("#sidebar-draw-btn"),
  graphOpenBtn: $("#graph-open-btn"),
  drawModal: $("#draw-modal"),
  journalModal: $("#journal-modal"),
  journalTodayLabel: $("#journal-today-label"),
  journalModalOpenToday: $("#journal-modal-open-today"),
  journalSettingsForm: $("#journal-settings-form"),
  journalEnabled: $("#journal-enabled"),
  journalAutoOpen: $("#journal-auto-open"),
  journalAutoRollover: $("#journal-auto-rollover"),
  journalFolder: $("#journal-folder"),
  journalTemplate: $("#journal-template"),
  journalArchiveCount: $("#journal-archive-count"),
  journalArchiveList: $("#journal-archive-list"),
  journalClose: $("#journal-close"),
  journalFutureBanner: $("#journal-future-banner"),
  journalFutureBannerText: $("#journal-future-banner-text"),
  journalBackTodayBtn: $("#journal-back-today-btn"),
  journalTomorrowCard: $("#journal-tomorrow-card"),
  jtCountPill: $("#jt-count-pill"),
  jtDateLabel: $("#jt-date-label"),
  jtCarryBtn: $("#jt-carry-btn"),
  jtCarryLabel: $("#jt-carry-label"),
  jtOpenTomorrowBtn: $("#jt-open-tomorrow-btn"),
  jtForm: $("#jt-form"),
  jtKindTodo: $("#jt-kind-todo"),
  jtKindNote: $("#jt-kind-note"),
  jtInput: $("#jt-input"),
  jtSubmitBtn: $("#jt-submit-btn"),
  jtList: $("#jt-list"),
  jtEmpty: $("#jt-empty"),
  graphModal: $("#graph-modal"),
  notePickerModal: $("#note-picker-modal"),
  notePickerSearch: $("#note-picker-search"),
  notePickerList: $("#note-picker-list"),
  notePickerCancel: $("#note-picker-cancel"),
  vaultSwitcherBtn: $("#vault-switcher-btn"),
  vaultModal: $("#vault-modal"),
  vaultModalClose: $("#vault-modal-close"),
  vaultListCount: $("#vault-list-count"),
  vaultList: $("#vault-list"),
  vaultTabCreate: $("#vault-tab-create"),
  vaultTabOpen: $("#vault-tab-open"),
  vaultCreateForm: $("#vault-create-form"),
  vaultCreateName: $("#vault-create-name"),
  vaultCreateParent: $("#vault-create-parent"),
  vaultCreateError: $("#vault-create-error"),
  vaultOpenForm: $("#vault-open-form"),
  vaultOpenPath: $("#vault-open-path"),
  vaultOpenName: $("#vault-open-name"),
  vaultOpenError: $("#vault-open-error"),
  vaultBrowseBtn: $("#vault-browse-btn"),
  vaultBrowser: $("#vault-browser"),
  vaultBrowserUp: $("#vault-browser-up"),
  vaultBrowserPath: $("#vault-browser-path"),
  vaultBrowserPick: $("#vault-browser-pick"),
  vaultBrowserList: $("#vault-browser-list"),
  pageLayout: $(".page-layout"),
  todosOpenBtn: $("#todos-open-btn"),
  activityOpenBtn: $("#activity-open-btn"),
  auditOpenBtn: $("#audit-open-btn"),
  warmupToggleBtn: $("#warmup-toggle-btn"),
  warmupBadge: $("#warmup-badge"),
  splitToggleBtn: $("#split-toggle-btn"),
  historyOpenBtn: $("#history-open-btn"),
  fsrsWarmupSlot: $("#fsrs-warmup-slot"),
  worksheetBarSlot: $("#worksheet-bar-slot"),
  splitPaneHost: $("#split-pane-host"),
  sidebarQuickTools: $("#sidebar-quick-tools"),
  featuresBtn: $("#features-btn"),
};

const THEMES = [
  { id: "oled", label: "Zifiri", group: "dark", bg: "#040507", accent: "#a78bfa", keys: "zifiri oled simsiyah siyah ultra koyu mor" },
  { id: "dark", label: "Koyu", group: "dark", bg: "#141518", accent: "#818cf8", keys: "koyu dark grafit obsidian" },
  { id: "midnight", label: "Gece", group: "dark", bg: "#0f172a", accent: "#38bdf8", keys: "gece midnight lacivert mavi" },
  { id: "forest", label: "Orman", group: "dark", bg: "#0a120f", accent: "#34d399", keys: "orman forest yesil zumrut koyu" },
  { id: "crimson", label: "Kızıl Gece", group: "dark", bg: "#100b0e", accent: "#fb7185", keys: "kizil crimson bordo pembe koyu" },
  { id: "nord", label: "Nord", group: "dark", bg: "#191e27", accent: "#88c0d0", keys: "nord buz mavi kuzey koyu" },
  { id: "amber", label: "Amber Gece", group: "dark", bg: "#110f0c", accent: "#f59e0b", keys: "amber altin kahve espresso koyu" },
  { id: "light", label: "Aydınlık", group: "light", bg: "#ffffff", accent: "#4f46e5", keys: "aydinlik light beyaz acik" },
  { id: "sepia", label: "Sıcak", group: "light", bg: "#faf6ee", accent: "#b45309", keys: "sicak sepia kagit krem acik" },
];
const THEME_BY_ID = new Map(THEMES.map((t) => [t.id, t]));

function renderThemePanel() {
  if (!els.themePanelBody) return;
  const activeId = document.documentElement.dataset.theme || "light";
  els.themePanelBody.textContent = "";
  const groups = [
    { key: "dark", title: "KOYU TEMALAR" },
    { key: "light", title: "AÇIK TEMALAR" },
  ];
  for (const g of groups) {
    els.themePanelBody.appendChild(makeEl("div", "theme-panel-group-label mono", g.title));
    const grid = makeEl("div", "theme-grid");
    for (const t of THEMES.filter((x) => x.group === g.key)) {
      const btn = makeEl("button", `theme-card${t.id === activeId ? " is-active" : ""}`);
      btn.type = "button";
      btn.setAttribute("aria-pressed", t.id === activeId ? "true" : "false");
      const preview = makeEl("span", "theme-card-preview");
      preview.style.background = t.bg;
      preview.style.setProperty("--preview-accent", t.accent);
      btn.appendChild(preview);
      btn.appendChild(makeEl("span", "theme-card-label", t.label));
      btn.addEventListener("click", () => {
        setTheme(t.id);
        renderThemePanel();
      });
      grid.appendChild(btn);
    }
    els.themePanelBody.appendChild(grid);
  }
}

function positionThemePanel() {
  if (!els.themePanel || els.themePanel.hidden || !els.themeBtn) return;
  const rect = els.themeBtn.getBoundingClientRect();
  const h = els.themePanel.offsetHeight || 380;
  const w = Math.min(304, window.innerWidth - 16);
  const left = Math.max(8, Math.min(rect.left - 80, window.innerWidth - w - 8));
  const top = Math.max(8, Math.min(rect.top - h - 10, window.innerHeight - h - 8));
  els.themePanel.style.left = `${left}px`;
  els.themePanel.style.top = `${top}px`;
}

function toggleThemePanel(force) {
  if (!els.themePanel || !els.themeBtn) return;
  const open = force !== undefined ? !!force : els.themePanel.hidden;
  els.themePanel.hidden = !open;
  els.themeBtn.setAttribute("aria-expanded", open ? "true" : "false");
  if (open) {
    renderThemePanel();
    syncBgControls();
    positionThemePanel();
  }
}

// Sunucu bazlı tercih senkronizasyonu (tüm tarayıcılarda ortak)
let applyingRemotePrefs = false;
let prefsPushTimer = null;
let prefsPendingPatch = {};

function pushPrefsPatch(patch) {
  if (applyingRemotePrefs || !patch) return;
  for (const [k, v] of Object.entries(patch)) {
    if ((k === "bg" || k === "pets" || k === "features") && v && typeof v === "object") {
      prefsPendingPatch[k] = { ...(prefsPendingPatch[k] || {}), ...v };
    } else {
      prefsPendingPatch[k] = v;
    }
  }
  clearTimeout(prefsPushTimer);
  prefsPushTimer = setTimeout(() => {
    const payload = prefsPendingPatch;
    prefsPendingPatch = {};
    api.savePrefs(payload).catch(() => { /* çevrimdışıysa yerel kopya korunur */ });
  }, 120);
}

// Özel arka plan (sunucu vault/.murekkep/bg.* + URL; yerel IndexedDB yalnızca ilk göç için)
const BG_STORAGE_KEY = "murekkep-bg-v1";
let bgObjectUrl = null;
const bgState = (() => {
  const saved = loadJsonStorage(BG_STORAGE_KEY, null);
  if (saved && typeof saved === "object") {
    return {
      kind: (saved.kind === "file" || saved.kind === "blob" || saved.kind === "url") ? saved.kind : "none",
      url: typeof saved.url === "string" ? saved.url : "",
      opacity: Number.isFinite(saved.opacity) ? Math.min(85, Math.max(8, saved.opacity)) : 35,
      blur: Number.isFinite(saved.blur) ? Math.min(20, Math.max(0, saved.blur)) : 4,
      version: Number.isFinite(saved.version) ? saved.version : 0,
    };
  }
  return { kind: "none", url: "", opacity: 35, blur: 4, version: 0 };
})();

function openBgDb() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) { reject(new Error("IndexedDB yok")); return; }
    const req = indexedDB.open("murekkep-ui", 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains("kv")) req.result.createObjectStore("kv");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbSetBg(blob) {
  const db = await openBgDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("kv", "readwrite");
    tx.objectStore("kv").put(blob, "bg-image");
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
async function idbGetBg() {
  const db = await openBgDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("kv", "readonly");
    const req = tx.objectStore("kv").get("bg-image");
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}
async function idbClearBg() {
  try {
    const db = await openBgDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction("kv", "readwrite");
      tx.objectStore("kv").delete("bg-image");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (_) { /* yoksay */ }
}

function saveBgMeta() {
  saveJsonStorage(BG_STORAGE_KEY, bgState);
}

function syncBgControls() {
  const active = bgState.kind !== "none";
  if (els.bgClearBtn) els.bgClearBtn.hidden = !active;
  if (els.bgSliders) els.bgSliders.hidden = !active;
  if (els.bgOpacity) els.bgOpacity.value = String(bgState.opacity);
  if (els.bgOpacityVal) els.bgOpacityVal.textContent = `${bgState.opacity}%`;
  if (els.bgBlur) els.bgBlur.value = String(bgState.blur);
  if (els.bgBlurVal) els.bgBlurVal.textContent = `${bgState.blur}px`;
  positionThemePanel();
}

function applyBgVisual(src) {
  const active = !!src;
  const cssUrl = active ? `url("${src.replace(/"/g, '\\"')}")` : "none";
  document.documentElement.classList.toggle("has-custom-bg", active);
  document.documentElement.style.setProperty("--custom-bg-image", cssUrl);
  if (els.customBgLayer) {
    els.customBgLayer.style.backgroundImage = active ? cssUrl : "";
  }
  // Görünürlük arttıkça üstteki tema tülü azalır (100 - opacity)
  document.documentElement.style.setProperty("--bg-veil", `${100 - bgState.opacity}%`);
  document.documentElement.style.setProperty("--bg-blur", `${bgState.blur}px`);
  syncBgControls();
}

async function restoreCustomBg() {
  if (bgState.kind === "file") {
    applyBgVisual(`/api/prefs/bg?v=${bgState.version || 1}`);
    return;
  }
  if (bgState.kind === "url" && bgState.url) {
    applyBgVisual(bgState.url);
    return;
  }
  if (bgState.kind === "blob") {
    try {
      const blob = await idbGetBg();
      if (blob) {
        if (bgObjectUrl) URL.revokeObjectURL(bgObjectUrl);
        bgObjectUrl = URL.createObjectURL(blob);
        applyBgVisual(bgObjectUrl);
        return;
      }
    } catch (_) { /* yoksay */ }
    bgState.kind = "none";
    saveBgMeta();
  }
  applyBgVisual("");
}

async function clearCustomBg() {
  if (bgObjectUrl) { URL.revokeObjectURL(bgObjectUrl); bgObjectUrl = null; }
  bgState.kind = "none";
  bgState.url = "";
  bgState.version = 0;
  saveBgMeta();
  await idbClearBg();
  applyBgVisual("");
  try { await api.clearBg(); } catch (_) { /* çevrimdışı */ }
  toast("Özel arka plan kaldırıldı.", "info");
}

els.bgUploadBtn?.addEventListener("click", () => {
  els.bgFileInput?.click();
});
els.bgFileInput?.addEventListener("change", async () => {
  const file = els.bgFileInput.files?.[0];
  els.bgFileInput.value = "";
  if (!file) return;
  if (!file.type.startsWith("image/")) {
    toast("Lütfen bir görsel dosyası seçin.", "error");
    return;
  }
  try {
    const res = await api.uploadBg(file);
    if (bgObjectUrl) { URL.revokeObjectURL(bgObjectUrl); bgObjectUrl = null; }
    await idbClearBg();
    bgState.kind = "file";
    bgState.url = "";
    bgState.version = res.version || Date.now();
    saveBgMeta();
    applyBgVisual(`/api/prefs/bg?v=${bgState.version}`);
    toast("Özel arka plan ayarlandı (tüm tarayıcılarla senkron).", "success");
  } catch (err) {
    toast(err.message || "Arka plan görseli kaydedilemedi.", "error");
  }
});
els.bgUrlBtn?.addEventListener("click", async () => {
  toggleThemePanel(false);
  const raw = await showPrompt({
    title: "Arka plan görsel URL'si",
    message: "Doğrudan bir görsel bağlantısı (https://...) yapıştırın.",
    placeholder: "https://.../duvar-kagidi.jpg",
    defaultValue: bgState.kind === "url" ? bgState.url : "",
    confirmLabel: "Uygula",
  });
  if (!raw || !raw.trim()) return;
  const u = raw.trim();
  if (!/^https?:\/\//i.test(u)) {
    toast("Geçerli bir http(s) görsel adresi girin.", "error");
    return;
  }
  if (bgObjectUrl) { URL.revokeObjectURL(bgObjectUrl); bgObjectUrl = null; }
  await idbClearBg();
  bgState.kind = "url";
  bgState.url = u;
  bgState.version = 0;
  saveBgMeta();
  applyBgVisual(u);
  pushPrefsPatch({ bg: { kind: "url", url: u, opacity: bgState.opacity, blur: bgState.blur, version: 0 } });
  toast("Özel arka plan ayarlandı.", "success");
});
els.bgClearBtn?.addEventListener("click", () => { void clearCustomBg(); });
els.bgOpacity?.addEventListener("input", () => {
  bgState.opacity = Number(els.bgOpacity.value) || 35;
  document.documentElement.style.setProperty("--bg-veil", `${100 - bgState.opacity}%`);
  if (els.bgOpacityVal) els.bgOpacityVal.textContent = `${bgState.opacity}%`;
  saveBgMeta();
  pushPrefsPatch({ bg: { opacity: bgState.opacity } });
});
els.bgBlur?.addEventListener("input", () => {
  bgState.blur = Number(els.bgBlur.value) || 0;
  document.documentElement.style.setProperty("--bg-blur", `${bgState.blur}px`);
  if (els.bgBlurVal) els.bgBlurVal.textContent = `${bgState.blur}px`;
  saveBgMeta();
  pushPrefsPatch({ bg: { blur: bgState.blur } });
});
void restoreCustomBg();

function setTheme(theme, { sync = true } = {}) {
  const meta = THEME_BY_ID.get(theme) || THEME_BY_ID.get("light");
  document.documentElement.dataset.theme = meta.id;
  document.querySelector("#theme-color")?.setAttribute("content", meta.bg);
  try { localStorage.setItem("murekkep-theme", meta.id); } catch (_) { /* depolama kapalı olabilir */ }
  if (els.themeBtnDot) {
    els.themeBtnDot.style.background = `linear-gradient(135deg, ${meta.bg} 52%, ${meta.accent} 52%)`;
  }
  if (els.themeBtnLabel) els.themeBtnLabel.textContent = meta.label;
  if (sync) pushPrefsPatch({ theme: meta.id });
}

try {
  setTheme(localStorage.getItem("murekkep-theme") || "light", { sync: false });
} catch (_) {
  setTheme("light", { sync: false });
}

els.themeBtn?.addEventListener("click", (e) => {
  e.stopPropagation();
  toggleThemePanel();
});
document.addEventListener("pointerdown", (e) => {
  if (!els.themePanel || els.themePanel.hidden) return;
  if (els.themePanel.contains(e.target) || els.themeBtn?.contains(e.target)) return;
  toggleThemePanel(false);
});

function openLightbox(src, alt) {
  if (!els.lightbox || !els.lightboxImg) return;
  els.lightboxImg.src = src;
  els.lightboxImg.alt = alt || "";
  if (els.lightboxCaption) els.lightboxCaption.textContent = alt || "";
  els.lightbox.hidden = false;
  els.lightboxClose?.focus();
}

function closeLightbox() {
  if (!els.lightbox || els.lightbox.hidden) return;
  els.lightbox.hidden = true;
  if (els.lightboxImg) els.lightboxImg.removeAttribute("src");
}

els.lightboxClose?.addEventListener("click", closeLightbox);
els.lightbox?.addEventListener("click", (e) => {
  if (e.target === els.lightbox) closeLightbox();
});

// Odak modu (kenar çubuğunu gizleme) + kenar çubuğu genişlik ayarı
const SIDEBAR_MIN_W = 220;
const SIDEBAR_MAX_W = 440;
let sidebarResizerCtl = null;

function clampSidebarWidth(w) {
  return Math.max(SIDEBAR_MIN_W, Math.min(SIDEBAR_MAX_W, Math.round(w)));
}
function getSidebarWidth() {
  const raw = Number.parseInt(getComputedStyle(document.documentElement).getPropertyValue("--sidebar-w"), 10);
  if (Number.isFinite(raw)) return clampSidebarWidth(raw);
  const rectW = els.sidebar?.getBoundingClientRect().width;
  if (Number.isFinite(rectW) && rectW > 0) return clampSidebarWidth(rectW);
  return 280;
}
function applySidebarWidth(w) {
  const clamped = clampSidebarWidth(w);
  document.documentElement.style.setProperty("--sidebar-w", `${clamped}px`);
  sidebarResizerCtl?.sync(clamped);
  return clamped;
}
function commitSidebarWidth(w) {
  const clamped = clampSidebarWidth(w);
  try { localStorage.setItem("murekkep-sidebar-width", String(clamped)); } catch (_) { /* yoksay */ }
  pushPrefsPatch({ sidebarWidth: clamped });
}

function setFocusMode(on, { sync = true } = {}) {
  els.app?.classList.toggle("is-focus-mode", !!on);
  els.focusToggle?.setAttribute("aria-pressed", on ? "true" : "false");
  try { localStorage.setItem("murekkep-focus", on ? "1" : "0"); } catch (_) { /* yoksay */ }
  if (sync) pushPrefsPatch({ focusMode: !!on });
}
try {
  if (localStorage.getItem("murekkep-focus") === "1") setFocusMode(true, { sync: false });
  const savedW = Number.parseInt(localStorage.getItem("murekkep-sidebar-width") || "", 10);
  if (Number.isFinite(savedW) && savedW >= SIDEBAR_MIN_W && savedW <= SIDEBAR_MAX_W) {
    applySidebarWidth(savedW);
  }
} catch (_) { /* yoksay */ }

els.focusToggle?.addEventListener("click", () => {
  setFocusMode(!els.app?.classList.contains("is-focus-mode"));
});

sidebarResizerCtl = enhanceSidebarResizer(els.resizer, {
  getWidth: getSidebarWidth,
  setWidth: applySidebarWidth,
  commitWidth: commitSidebarWidth,
  min: SIDEBAR_MIN_W,
  max: SIDEBAR_MAX_W,
});

els.resizer?.addEventListener("pointerdown", (e) => {
  if (window.innerWidth <= 900) return;
  e.preventDefault();
  els.resizer.classList.add("is-dragging");
  document.body.style.userSelect = "none";
  document.body.style.cursor = "col-resize";
  const onMove = (ev) => {
    applySidebarWidth(ev.clientX);
  };
  const onUp = (ev) => {
    els.resizer.classList.remove("is-dragging");
    document.body.style.userSelect = "";
    document.body.style.cursor = "";
    const w = applySidebarWidth(ev.clientX);
    commitSidebarWidth(w);
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
});

// Özel metin giriş modalı (tarayıcı window.prompt yerine)
let promptResolve = null;
function showPrompt({ title = "Giriş", message = "", placeholder = "", defaultValue = "", confirmLabel = "Tamam" } = {}) {
  return new Promise((resolve) => {
    promptResolve = resolve;
    els.promptTitle.textContent = title;
    els.promptMessage.textContent = message;
    els.promptMessage.hidden = !message;
    els.promptInput.placeholder = placeholder;
    els.promptInput.value = defaultValue;
    els.promptConfirm.textContent = confirmLabel;
    els.promptModal.hidden = false;
    requestAnimationFrame(() => {
      els.promptInput.focus();
      els.promptInput.select();
    });
  });
}
function closePrompt(value) {
  if (!els.promptModal || els.promptModal.hidden) return;
  els.promptModal.hidden = true;
  const r = promptResolve;
  promptResolve = null;
  if (r) r(value);
}
els.promptForm?.addEventListener("submit", (e) => {
  e.preventDefault();
  closePrompt(els.promptInput.value);
});
els.promptCancel?.addEventListener("click", () => closePrompt(null));
els.promptModal?.addEventListener("click", (e) => { if (e.target === els.promptModal) closePrompt(null); });

// ---------------------------------------------------------------- Bildirimler (yalnızca error / warn / action)

const toastManager = createToastManager(els.toastWrap, { icon, makeEl });
const toast = (message, kind = "info") => toastManager.show(message, kind);

let confirmResolve = null;
function showConfirm({ title, message, confirmLabel = "Tamam", cancelLabel = "Vazgeç", danger = false, dismissValue = false }) {
  return new Promise((resolve) => {
    confirmResolve = resolve;
    confirmDismissValue = dismissValue;
    els.modalTitle.textContent = title;
    els.modalMessage.textContent = message;
    els.modalConfirm.textContent = confirmLabel;
    els.modalCancel.textContent = cancelLabel;
    els.modalConfirm.classList.toggle("btn-danger", danger);
    els.modal.hidden = false;
    els.modalCancel.focus();
  });
}
function closeConfirm(result) {
  els.modal.hidden = true;
  confirmDismissValue = false;
  if (confirmResolve) confirmResolve(result);
  confirmResolve = null;
}
els.modalConfirm.addEventListener("click", () => closeConfirm(true));
els.modalCancel.addEventListener("click", () => closeConfirm(false));
els.modal.addEventListener("click", (e) => { if (e.target === els.modal) closeConfirm(confirmDismissValue); });

// Tüm modal dialog pencereleri için merkezi Focus Trap (non-modal araç panelleri hariç: #audio-panel, #theme-panel, #pets-panel)
for (const [modalEl, opts] of [
  [els.modal, { initialFocus: els.modalCancel }],
  [els.promptModal, { initialFocus: els.promptInput }],
  [els.cmdModal, { initialFocus: els.cmdInput }],
  [els.trashModal, { initialFocus: els.trashClose }],
  [els.journalModal, {}],
  [els.graphModal, {}],
  [els.notePickerModal, { initialFocus: els.notePickerSearch }],
  [els.vaultModal, { initialFocus: els.vaultCreateName }],
  [els.dbDetailModal, {}],
  [els.lightbox, { initialFocus: els.lightboxClose }],
  [els.drawModal, {}],
]) {
  if (modalEl) observeDialogFocus(modalEl, opts);
}

// Tüm [role="tablist"] sekmeleri için ok tuşu / Home / End gezintisi
document.querySelectorAll('[role="tablist"]').forEach((tablistEl) => {
  wireTablistArrows(tablistEl);
});

function setSidebarOpen(open) {
  els.sidebar.classList.toggle("is-open", open);
  els.backdrop.hidden = !open;
  els.toggleSidebar?.setAttribute("aria-expanded", open ? "true" : "false");
}

// ---------------------------------------------------------------- Kayıt durumu

function setSaveStatus(kind, text) {
  els.saveStatus.dataset.state = kind;
  els.saveText.textContent = text;
  els.saveDot.className = "save-dot";
  if (kind) els.saveDot.classList.add(`dot-${kind}`);
}

function currentContent() {
  if (!state.current) return "";
  if (state.mode === "source") {
    const v = els.source.value;
    return v.endsWith("\n") || v === "" ? v : v + "\n";
  }
  const body = editor.serializeBody();
  return state.current.frontmatter + body + (body.endsWith("\n") || body === "" ? "" : "\n");
}

let uiMetricsTimer = null;
function scheduleUiMetrics() {
  clearTimeout(uiMetricsTimer);
  uiMetricsTimer = setTimeout(() => {
    updateWordCount();
    rebuildToc();
    syncWorksheetBar();
  }, 120);
}

function resetSaveConflict() {
  saveConflictActive = false;
  saveConflictPath = null;
  saveRetryAttempt = 0;
  nextSaveRetryAt = 0;
}

async function handleSaveConflict(targetPath) {
  if (!targetPath || saveConflictModalOpen) return;
  if (!state.current || state.current.path !== targetPath) return;
  saveConflictModalOpen = true;
  clearTimeout(saveTimer);
  saveTimer = null;
  setSaveStatus("error", "Çakışma!");
  try {
    const choice = await showConfirm({
      title: "Dosya diskte değişmiş",
      message: "Bu not başka bir yerde (ör. Obsidian veya başka bir sekmede) güncellendi. Diskteki sürümü yükleyebilir ya da kendi yazdığınız sürümü üzerine yazabilirsiniz.",
      confirmLabel: "Diskteki (Obsidian) Hali Yükle",
      cancelLabel: "Benim Yazdığımı Üzerine Yaz",
      danger: false,
      dismissValue: null,
    });
    if (!state.current || state.current.path !== targetPath) return;
    if (choice === true) {
      const data = await api.note(targetPath);
      if (!state.current || state.current.path !== targetPath || !data?.note) return;
      const note = data.note;
      const { frontmatter, body } = parseFrontmatter(note.content || "");
      state.current.frontmatter = frontmatter;
      state.current.mtime = note.mtime ?? state.current.mtime;
      state.current.title = note.title ?? state.current.title;
      state.savedContent = note.content || "";
      state.dirty = false;
      resetSaveConflict();
      els.titleInput.value = note.title || "";
      if (state.mode === "source") els.source.value = note.content || "";
      else editor.setBlocks(parseBlocks(body));
      state.lastRenderedContent = currentContent();
      updateMeta();
      rebuildToc();
      syncWorksheetBar();
      setSaveStatus("saved", "Diskteki sürüm yüklendi");
      toast("Diskteki güncel sürüm yüklendi.", "action");
    } else if (choice === false) {
      saveConflictActive = false;
      saveConflictPath = null;
      await flushSave({ force: true });
      toast("Sizin sürümünüz diske kaydedildi.", "action");
    } else {
      // Escape / dış tıklama: iki sürümü de koru, otomatik kaydı durdur.
      saveConflictActive = true;
      saveConflictPath = targetPath;
      state.dirty = true;
      setSaveStatus("error", "Çakışma!");
      toast("Çakışma çözülmedi. Otomatik kayıt duraklatıldı; çözmek için “Çakışma!” durumuna tıklayın.", "warn");
    }
  } catch (err) {
    saveConflictActive = true;
    saveConflictPath = targetPath;
    state.dirty = true;
    setSaveStatus("error", "Çakışma!");
    toast(`Çakışma çözülemedi: ${err.message}`, "error");
  } finally {
    saveConflictModalOpen = false;
  }
}

els.saveStatus?.addEventListener("click", () => {
  if (saveConflictActive && state.current && state.current.path === saveConflictPath) {
    void handleSaveConflict(state.current.path);
  }
});

function scheduleSave({ immediate = false, retryDelay = null } = {}) {
  if (!state.current) return;
  state.dirty = true;
  if (saveConflictActive && state.current.path === saveConflictPath) {
    setSaveStatus("error", "Çakışma!");
    return;
  }
  if (!saveChain) setSaveStatus("dirty", "Kaydedilmemiş değişiklikler");
  clearTimeout(saveTimer);
  const delay = Number.isFinite(retryDelay) ? retryDelay : (immediate ? 40 : 350);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    flushSave().catch((err) => {
      if (isConflictError(err)) return;
      if (err?.code === "timeout" || err?.code === "network") {
        const backoff = SAVE_RETRY_DELAYS[Math.min(saveRetryAttempt, SAVE_RETRY_DELAYS.length - 1)];
        saveRetryAttempt += 1;
        nextSaveRetryAt = Date.now() + backoff;
        setSaveStatus("error", "Yeniden deneniyor…");
        scheduleSave({ retryDelay: backoff });
        return;
      }
      setSaveStatus("error", "Kayıt hatası");
      toast(err.message || "Not kaydedilemedi.", "error");
    });
  }, delay);
}

function saveKeepalive() {
  if (!state.current || !state.dirty) return;
  if (saveConflictActive && state.current.path === saveConflictPath) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  const snapshot = currentContent();
  if (snapshot === state.savedContent) {
    state.dirty = false;
    setSaveStatus("saved", "Kaydedildi");
    return;
  }
  const targetPath = state.current.path;
  const payload = JSON.stringify(withBaseMtime({ path: targetPath, content: snapshot }, state.current.mtime));
  const useKeepalive = canUseKeepalive(payload);
  state.savedContent = snapshot;
  state.dirty = false;
  setSaveStatus("saving", "Kaydediliyor…");
  fetch("/api/note", {
    method: "PUT",
    headers: { "Content-Type": "application/json", "X-Client-Id": CLIENT_ID },
    body: payload,
    keepalive: useKeepalive,
  }).then(async (res) => {
    if (!state.current || state.current.path !== targetPath) return;
    if (res.ok) {
      try {
        const data = await res.json();
        if (data?.note?.mtime != null && state.current?.path === targetPath) {
          state.current.mtime = data.note.mtime;
        }
      } catch (_) { /* gövde boş olabilir */ }
      if (!state.dirty) setSaveStatus("saved", "Kaydedildi");
    } else if (res.status === 409) {
      state.dirty = true;
      saveConflictActive = true;
      saveConflictPath = targetPath;
      setSaveStatus("error", "Çakışma!");
    } else {
      state.dirty = true;
      setSaveStatus("error", "Kayıt hatası");
    }
  }).catch(() => {
    if (!state.current || state.current.path !== targetPath) return;
    state.dirty = true;
    setSaveStatus("error", "Kayıt hatası");
  });
}

async function flushSave({ keepalive = false, force = false } = {}) {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (!state.current) return;
  if (saveConflictActive && state.current.path === saveConflictPath && !force) {
    setSaveStatus("error", "Çakışma!");
    throw new ApiError("Dosya diskte değişmiş; çakışma çözülene kadar otomatik kayıt durduruldu.", {
      status: 409,
      code: "mtime_conflict",
    });
  }
  if (!state.dirty && !force) {
    if (els.saveStatus.dataset.state !== "saved") setSaveStatus("saved", "Kaydedildi");
    return;
  }
  if (saveChain) return saveChain;
  let settled = false;
  let chain = null;
  chain = (async () => {
    try {
      // eslint-disable-next-line no-constant-condition
      while (true) {
        if (!state.current) break;
        const targetPath = state.current.path;
        const snapshot = currentContent();
        if (snapshot === state.savedContent && !force) {
          state.dirty = false;
          state.lastRenderedContent = snapshot;
          setSaveStatus("saved", "Kaydedildi");
          break;
        }
        setSaveStatus("saving", "Kaydediliyor…");
        const baseMtime = force ? null : (state.current.mtime ?? null);
        const res = await api.save(targetPath, snapshot, { keepalive, baseMtime });
        if (!state.current || state.current.path !== targetPath) break;
        force = false;
        saveRetryAttempt = 0;
        nextSaveRetryAt = 0;
        state.savedContent = snapshot;
        state.lastRenderedContent = snapshot;
        if (res.note) {
          state.current.mtime = res.note.mtime ?? state.current.mtime;
          // Başlık input'unda bekleyen (henüz rename edilmemiş) bir başlık varsa PUT yanıtı onu ezmesin.
          if (els.titleInput.value.trim() === state.current.title) {
            state.current.title = res.note.title ?? state.current.title;
          }
        }
        updateMeta();
        if (isTomorrowJournalPath(targetPath)) {
          void refreshJournalTomorrow();
        }
        if (currentContent() === state.savedContent) {
          state.dirty = false;
          setSaveStatus("saved", "Kaydedildi");
          break;
        }
        // Yazım sürerken içerik değişti: son hali tekrar kaydet.
      }
    } catch (err) {
      if (isConflictError(err) && state.current) {
        const conflictPath = state.current.path;
        saveConflictActive = true;
        saveConflictPath = conflictPath;
        state.dirty = true;
        setSaveStatus("error", "Çakışma!");
        setTimeout(() => { void handleSaveConflict(conflictPath); }, 0);
      }
      throw err;
    } finally {
      settled = true;
      if (chain && saveChain === chain) saveChain = null;
    }
  })();
  if (!settled) saveChain = chain;
  return chain;
}

// ---------------------------------------------------------------- Editör köprüsü

const editor = createEditor({
  root: els.editorSection,
  container: els.blocks,
  callbacks: {
    onChange(opts = {}) {
      if (!state.current) return;
      state.dirty = true;
      scheduleSave({ immediate: !!opts.immediate });
      scheduleUiMetrics();
    },
    onImageClick(src, alt) {
      openLightbox(src, alt);
    },
    requestPrompt(opts) {
      return showPrompt(opts);
    },
    onMessage: (msg, kind) => toast(msg, kind === "error" ? "error" : kind === "info" ? "info" : "success"),
    onToast: (msg, kind) => toast(msg, kind),
    async getIndex(q) {
      return api.index(q);
    },
    async fetchYoutube(url) {
      return api.youtube(url);
    },
    async fetchLinkPreview(url) {
      return api.linkPreview(url);
    },
    async uploadFile(file) {
      return api.upload(file, { dedupe: true });
    },
    requestFilePicker(afterId) {
      state.pendingFileAfterId = afterId || null;
      els.fileInput.click();
    },
    requestDrawing(afterId) {
      drawingModal?.openNew({ afterBlockId: afterId || editor.getActiveBlockId() });
    },
    requestAudioRecorder(afterId) {
      audioRecorder?.open({ afterBlockId: afterId || editor.getActiveBlockId(), tab: "record" });
    },
    onOpenDbRow(payload) {
      rowDetailModal?.open(payload);
    },
    onSuggestWidePage() {
      if (!isWidePageEnabled()) applyWidePage(true, { persist: true });
    },
    onEditDrawing(assetName, blockId) {
      void drawingModal?.openEdit({ assetName, blockId });
    },
    getNotePath() {
      return state.current?.path || "";
    },
    onWikiClick(title, heading, opts) {
      void handleWikiClick(title, heading, opts);
    },
    onSpeakText(text) {
      if (text) void kokoroPlayer?.speak(text);
    },
    onSendFlashcard(payload) {
      flashcardModal?.open({
        ...(payload || {}),
        notePath: state.current?.path || "",
        noteTitle: state.current?.title || "",
      });
    },
    onPlayYouTubeInline(info) {
      miniYouTubePlayer?.open(info);
    },
    onOpenYouTubeTimestamp(href) {
      if (!isFeatureEnabled("youtubeMini")) return false;
      const videoId = parseYouTubeId(href);
      const startSec = parseYouTubeTime(href);
      if (!videoId || startSec <= 0 || !miniYouTubePlayer) return false;
      return miniYouTubePlayer.open({ videoId, url: href, startSec });
    },
    isFeatureEnabled(id) {
      return isFeatureEnabled(id);
    },
  },
});

const drawingModal = createDrawingModal({
  modalEl: els.drawModal,
  onToast: (msg, kind) => toast(msg, kind),
  async onSave({ svgText, context }) {
    if (context.mode === "edit" && context.assetName) {
      const asset = await api.updateAsset(context.assetName, svgText, "image/svg+xml");
      editor.refreshAssetImages(asset.name, asset.mtime || Date.now());
      toast("Çizim güncellendi.", "success");
      return;
    }
    const stamp = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
    const rand = Math.random().toString(36).slice(2, 6);
    const fileName = `cizim-${stamp}-${rand}.svg`;
    const file = new File([svgText], fileName, { type: "image/svg+xml" });
    const asset = await api.upload(file);
    if (state.current && state.mode === "rich") {
      editor.insertImageAsset(asset, context.afterBlockId);
      toast("Çizim nota eklendi.", "success");
    } else if (state.current && state.mode === "source") {
      els.source.value = `${els.source.value.trimEnd()}\n\n${asset.markdown}\n`;
      state.dirty = true;
      scheduleSave({ immediate: true });
      toast("Çizim nota eklendi.", "success");
    } else {
      // Açık bir not yoksa çizim için otomatik yeni not oluşturup aç
      const title = `Çizim · ${shortDayFmt.format(new Date())}`;
      const created = await api.create({ title, content: `${asset.markdown}\n` });
      await refreshTree();
      if (created?.note?.path) await openNote(created.note.path);
      toast("Çizim için yeni not oluşturuldu.", "success");
    }
  },
});

const audioRecorder = createAudioRecorder({
  panelEl: els.audioPanel,
  triggerBtn: els.audioBtn,
  getContext() {
    const notePath = state.current?.path || "";
    const folder = notePath ? pathFolder(notePath) : (state.currentCanvas?.path ? pathFolder(state.currentCanvas.path) : "");
    const noteBase = notePath ? noteBasename(notePath) : "";
    return { notePath, folder, noteBase };
  },
  async onSaveAudio(payload) {
    const res = await api.saveAudio(payload);
    if (res?.audio?.replacedTrashPath || res?.replacedTrashPath) {
      void refreshTrashCount();
    }
    return res;
  },
  async onListAudio() {
    return api.listAudio();
  },
  async onDeleteAudio(audioPath) {
    const res = await api.deleteAudio(audioPath);
    void refreshTrashCount();
    return res;
  },
  onConfirm: (opts) => showConfirm(opts),
  onInsertAudio(audio, afterBlockId) {
    if (!audio || !audio.name) return;
    const target = audio.embedTarget || audio.name;
    const md = `![[${target}]]`;
    if (state.current && state.mode === "rich") {
      editor.insertAudioAsset({ ...audio, embedTarget: target }, afterBlockId);
    } else if (state.current && state.mode === "source") {
      els.source.value = `${els.source.value.trimEnd()}\n\n${md}\n`;
      state.dirty = true;
      scheduleSave({ immediate: true });
    }
  },
  onToast: (msg, kind) => toast(msg, kind),
  onEnhanceAudio: (card, player, ctx) => {
    if (!isFeatureEnabled("studyLab")) return null;
    return enhanceAudioCard(card, player, ctx);
  },
});

const rowDetailModal = createRowDetailModal({
  modalEl: els.dbDetailModal,
  onUploadFile: (file, opts) => api.upload(file, { dedupe: true, ...(opts || {}) }),
  onOpenImage: (src, alt) => openLightbox(src, alt),
  onAnnotateImage(imgName) {
    if (!isFeatureEnabled("drawingAndInk")) {
      toast("Çizim modülü kapalı (Özellikler: Ctrl+,).", "info");
      return;
    }
    if (imgName && /^cizim-.*\.svg$/i.test(imgName)) {
      void drawingModal?.openEdit({ assetName: imgName });
      return;
    }
    if (imgName) {
      toast("Bu görsel düzenlenebilir Mürekkep çizimi değil; yeni çizim tahtası açılıyor.", "info");
    }
    drawingModal?.openNew({ afterBlockId: editor.getActiveBlockId() });
  },
  onToast: (msg, kind) => toast(msg, kind),
});

const WIDE_PAGE_KEY = "murekkep-wide-page";
function isWidePageEnabled() {
  return !!els.editorSection?.classList.contains("is-wide");
}
function applyWidePage(enabled, { persist = true } = {}) {
  const on = Boolean(enabled);
  els.editorSection?.classList.toggle("is-wide", on);
  if (els.wideToggleBtn) {
    els.wideToggleBtn.setAttribute("aria-pressed", on ? "true" : "false");
    els.wideToggleBtn.classList.toggle("is-active", on);
  }
  if (persist) {
    try { localStorage.setItem(WIDE_PAGE_KEY, on ? "1" : "0"); } catch (_) { /* yoksay */ }
  }
}
try {
  if (localStorage.getItem(WIDE_PAGE_KEY) === "1") applyWidePage(true, { persist: false });
} catch (_) { /* yoksay */ }
els.wideToggleBtn?.addEventListener("click", () => {
  applyWidePage(!isWidePageEnabled(), { persist: true });
});

async function duplicateNoteFlow(notePath, noteTitle, { asTemplate = false } = {}) {
  if (!notePath) return;
  try {
    if (state.current && state.current.path === notePath) {
      await flushSave();
    }
    const res = await api.note(notePath);
    const srcNote = res?.note;
    if (!srcNote) return;
    const looksTemplate = asTemplate || /\b(template|sablon|şablon)\b/i.test(foldTr(noteTitle || srcNote.title || ""));
    const suggested = looksTemplate ? "" : `${srcNote.title || noteBasename(notePath)} (Kopya)`;
    const nextTitle = await showPrompt({
      title: looksTemplate ? "Şablondan yeni not oluştur" : "Notu çoğalt",
      message: looksTemplate
        ? "Yeni notun adını girin (veritabanı sütunları ve galeri korunur, satırlar boş başlar)."
        : "Çoğaltılacak yeni notun adını girin.",
      placeholder: "ör. Eylül E/U veya Aralık 2026",
      defaultValue: suggested,
      confirmLabel: "Oluştur",
    });
    if (!nextTitle || !nextTitle.trim()) return;
    const { body } = parseFrontmatter(srcNote.content || "");
    const nextBody = looksTemplate ? stripDatabaseRowsFromMarkdown(body) : body;
    const folder = pathFolder(notePath);
    const created = await api.create({ title: nextTitle.trim(), folder, content: nextBody });
    await refreshTree();
    if (created?.note?.path) {
      await openNote(created.note.path);
      toast(`"${created.note.title}" oluşturuldu.`, "success");
    }
  } catch (err) {
    toast(err?.message || "Not çoğaltılamadı.", "error");
  }
}

async function insertOrCreateDatabase(kind = "trading") {
  const dbData = kind === "trading" ? createTradingJournalDatabase() : createEmptyDatabase();
  if (kind === "trading") applyWidePage(true, { persist: true });
  if (state.current && state.mode === "rich") {
    editor.insertDatabaseBlock(dbData, editor.getActiveBlockId());
    toast(kind === "trading" ? "Trading Journal eklendi." : "Veritabanı eklendi.", "success");
    return;
  }
  const md = serializeBlocks([{ id: "db", type: "database", fence: "```", info: "murekkep-db", data: dbData }]);
  if (state.current && state.mode === "source") {
    els.source.value = `${els.source.value.trimEnd()}\n\n${md}\n`;
    state.dirty = true;
    scheduleSave({ immediate: true });
    toast(kind === "trading" ? "Trading Journal eklendi." : "Veritabanı eklendi.", "success");
    return;
  }
  const title = kind === "trading" ? "Trading Journal" : "Yeni Veritabanı";
  const created = await api.create({ title, content: `${md}\n` });
  await refreshTree();
  if (created?.note?.path) await openNote(created.note.path);
}

// ---------------------------------------------------------------- Not Üstü Doğrudan Çizim (Ink Overlay)

let inkSaveTimer = null;
let inkPendingPayload = null;
let inkLoadSeq = 0;
let inkMtime = null;
let inkSaveInFlight = false;
let inkSaveChain = null;

function flushInkSave({ keepalive = false } = {}) {
  clearTimeout(inkSaveTimer);
  inkSaveTimer = null;
  if (!inkPendingPayload) return inkSaveChain || Promise.resolve();
  const payload = inkPendingPayload;
  inkPendingPayload = null;
  const { path, refWidth, strokes } = payload;
  const baseMtime = payload.baseMtime ?? inkMtime;
  inkSaveInFlight = true;
  const req = api.saveInk(path, { refWidth, strokes }, { keepalive, baseMtime })
    .then((res) => {
      if (state.current?.path === path && typeof res?.ink?.mtime === "number" && res.ink.mtime > 0) {
        inkMtime = res.ink.mtime;
      }
    })
    .catch((err) => {
      if (isConflictError(err)) {
        toast("Sayfa çizimi diskte değişmiş; çakışma oluştu.", "error");
        return;
      }
      toast(`Sayfa çizimi kaydedilemedi: ${err.message}`, "error");
    })
    .finally(() => {
      inkSaveInFlight = false;
      if (inkSaveChain === req) inkSaveChain = null;
    });
  inkSaveChain = req;
  return req;
}

const noteInk = createNoteInkOverlay({
  scrollEl: els.pageScroll,
  pageEl: els.editorSection,
  svgEl: els.noteInkSvg,
  barEl: els.noteInkBar,
  toggleBtn: els.inkToggleBtn,
  onChange({ refWidth, strokes }) {
    if (!state.current) return;
    inkPendingPayload = { path: state.current.path, refWidth, strokes, baseMtime: inkMtime };
    clearTimeout(inkSaveTimer);
    inkSaveTimer = setTimeout(() => { void flushInkSave(); }, 320);
  },
});

async function loadNoteInk(notePath) {
  if (!noteInk || !notePath) return;
  const seq = ++inkLoadSeq;
  try {
    const res = await api.ink(notePath);
    if (seq !== inkLoadSeq || state.current?.path !== notePath) return;
    inkMtime = typeof res?.ink?.mtime === "number" && res.ink.mtime > 0 ? res.ink.mtime : null;
    noteInk.setInk(res?.ink || { refWidth: 720, strokes: [] });
  } catch (_) {
    if (seq === inkLoadSeq) {
      inkMtime = null;
      noteInk.setInk({ refWidth: 720, strokes: [] });
    }
  }
}

// ---------------------------------------------------------------- Görsel Harita & Bağlantı Grafiği

let canvasSaveTimer = null;
let canvasSaveChain = null;
let notePickerCallback = null;

function openNotePicker(onSelect) {
  if (!els.notePickerModal) return;
  notePickerCallback = onSelect;
  els.notePickerSearch.value = "";
  renderNotePicker("");
  els.notePickerModal.hidden = false;
  els.notePickerSearch.focus();
}

function closeNotePicker() {
  if (!els.notePickerModal) return;
  els.notePickerModal.hidden = true;
  notePickerCallback = null;
}

function renderNotePicker(q) {
  if (!els.notePickerList) return;
  els.notePickerList.textContent = "";
  const needle = foldTr(q || "");
  const notes = flattenTree(state.tree).filter((n) => !needle || noteMatches(n, needle));
  if (!notes.length) {
    els.notePickerList.appendChild(makeEl("p", "trash-empty", "Eşleşen not bulunamadı."));
    return;
  }
  for (const n of notes.slice(0, 80)) {
    const btn = makeEl("button", "note-picker-item");
    btn.type = "button";
    btn.appendChild(icon("file-text", 15));
    const meta = makeEl("div", "note-picker-meta");
    meta.appendChild(makeEl("strong", null, n.title || n.name));
    meta.appendChild(makeEl("small", "mono", n.path));
    btn.appendChild(meta);
    btn.addEventListener("click", () => {
      const cb = notePickerCallback;
      closeNotePicker();
      cb?.(n.path);
    });
    els.notePickerList.appendChild(btn);
  }
}

els.notePickerSearch?.addEventListener("input", () => renderNotePicker(els.notePickerSearch.value));
els.notePickerCancel?.addEventListener("click", closeNotePicker);
els.notePickerModal?.addEventListener("click", (e) => {
  if (e.target === els.notePickerModal) closeNotePicker();
});

const graphModal = createGraphModal({
  modalEl: els.graphModal,
  fetchGraph: () => api.graph(),
  onOpenNote: (path) => { void openNote(path); },
});

const canvasEditor = els.canvasSection ? createCanvasEditor({
  root: els.canvasSection,
  callbacks: {
    onChange(nextData) {
      if (!state.currentCanvas) return;
      state.currentCanvas.data = nextData;
      state.canvasDirty = true;
      scheduleCanvasSave();
    },
    onOpenNote(notePath) {
      void openNote(notePath);
    },
    onPickNote(cb) {
      openNotePicker(cb);
    },
    onOpenGraph() {
      void graphModal?.open();
    },
    prompt: (opts) => showPrompt(opts),
    async onRename(rawTitle) {
      if (!state.currentCanvas) return;
      const newTitle = String(rawTitle || "").trim();
      if (!newTitle || newTitle === state.currentCanvas.title) return;
      try {
        await flushCanvasSave();
        const res = await api.renameCanvas(state.currentCanvas.path, newTitle);
        const oldPath = res.oldPath;
        const c = res.canvas;
        state.currentCanvas = c;
        replacePathInPrefs(oldPath, c.path);
        setHashForCanvas(c.path);
        await refreshTree();
        updateChrome();
        toast("Harita adı güncellendi.", "success");
      } catch (err) {
        toast(`Harita yeniden adlandırılamadı: ${err.message}`, "error");
      }
    },
    async onExportMarkdown(title, md) {
      try {
        const baseTitle = String(title || state.currentCanvas?.title || "Harita").trim() || "Harita";
        const folder = state.currentCanvas?.path ? pathFolder(state.currentCanvas.path) : "";
        const created = await api.create({
          title: `${baseTitle} (Taslak)`,
          folder,
          content: md,
        });
        await refreshTree();
        if (created?.note?.path) {
          await openNote(created.note.path);
          toast("Harita taslak nota aktarıldı.", "action");
        }
      } catch (err) {
        toast(`Harita taslak nota aktarılamadı: ${err.message}`, "error");
      }
    },
  },
}) : null;

// ---------------------------------------------------------------- Faz 4B: Çalışma Laboratuvarı, Mini YouTube & Çalışma Alanı Panelleri

const kokoroPlayer = createKokoroPlayer({ api, toast });

const fsrsWarmupDrawer = createFsrsWarmupDrawer({
  api,
  toast,
  kokoro: kokoroPlayer,
  onEditCard(card) {
    flashcardModal.openEdit(card);
  },
  onCreateCard() {
    flashcardModal.open({
      notePath: state.current?.path || "",
      noteTitle: state.current?.title || "",
    });
  },
  onConfirm(opts) {
    return showConfirm(opts);
  },
  onCardsMutated() {
    void refreshWarmupBadge();
  },
});
if (els.fsrsWarmupSlot) {
  const drawerNode = fsrsWarmupDrawer.mount(els.fsrsWarmupSlot);
  if (drawerNode && typeof MutationObserver === "function") {
    const syncWarmupBtn = () => {
      const open = fsrsWarmupDrawer.isOpen();
      els.warmupToggleBtn?.setAttribute("aria-pressed", open ? "true" : "false");
      els.warmupToggleBtn?.classList.toggle("is-active", open);
    };
    new MutationObserver(syncWarmupBtn).observe(drawerNode, {
      attributes: true,
      attributeFilter: ["hidden"],
    });
  }
}

const flashcardModal = createFlashcardSenderModal({
  api,
  toast,
  onSent() {
    void refreshWarmupBadge();
    void fsrsWarmupDrawer.refreshIfOpen();
  },
});

const dictationDiffModal = createDictationDiffModal();

const worksheetBar = createWorksheetBar({
  containerEl: els.worksheetBarSlot || null,
  onToggleAllDetails(open) {
    editor.toggleAllDetails(open);
    worksheetBar.setDetailsExpanded(open);
  },
  onOpenDictationDiff() {
    dictationDiffModal.open();
  },
  onOpenWarmup() {
    fsrsWarmupDrawer.toggle();
  },
});
if (els.worksheetBarSlot) els.worksheetBarSlot.hidden = true;
if (worksheetBar?.el) worksheetBar.el.hidden = true;

function syncWorksheetBar() {
  if (!worksheetBar?.el || !els.worksheetBarSlot) return;
  if (!isFeatureEnabled("studyLab") || !state.current || state.currentCanvas || state.mode !== "rich") {
    els.worksheetBarSlot.hidden = true;
    worksheetBar.el.hidden = true;
    return;
  }
  const info = editor.getWorksheetInfo();
  const hasTimedHeading = (info.headings || []).some((h) => extractMinutesFromHeading(h.text) !== null);
  const show = info.detailsCount > 0 || hasTimedHeading;
  els.worksheetBarSlot.hidden = !show;
  worksheetBar.el.hidden = !show;
  if (show) {
    worksheetBar.scanHeadings(els.blocks);
    worksheetBar.setDetailsExpanded(info.allDetailsOpen);
  }
}

async function refreshWarmupBadge() {
  if (!isFeatureEnabled("flashcardBridge")) {
    if (els.warmupBadge) els.warmupBadge.hidden = true;
    worksheetBar?.setWarmupCount(-1);
    return null;
  }
  try {
    const summary = await fsrsWarmupDrawer.refreshBadge();
    if (!summary || typeof summary !== "object") {
      if (els.warmupBadge) els.warmupBadge.hidden = true;
      worksheetBar?.setWarmupCount(-1);
      return null;
    }
    const rawCount = summary.remaining_today != null
      ? Number(summary.remaining_today)
      : (Number(summary.due_reviews || 0) + Number(summary.new_allowed_today || 0));
    const count = Number.isFinite(rawCount) && rawCount > 0 ? Math.floor(rawCount) : 0;
    if (els.warmupBadge) {
      if (count > 0) {
        els.warmupBadge.textContent = count > 99 ? "99+" : String(count);
        els.warmupBadge.hidden = false;
      } else {
        els.warmupBadge.hidden = true;
      }
    }
    worksheetBar?.setWarmupCount(count);
    return summary;
  } catch (_) {
    if (els.warmupBadge) els.warmupBadge.hidden = true;
    return null;
  }
}

attachDictationShortcuts({
  getActiveAudio: () => editor.getActiveAudioEl() || document.querySelector("audio"),
  isEnabled: () => isFeatureEnabled("studyLab"),
});

const miniYouTubePlayer = createMiniYouTubePlayer({
  onInsertTimestamp(mdText) {
    if (state.mode === "source" && els.source) {
      const start = els.source.selectionStart ?? els.source.value.length;
      const end = els.source.selectionEnd ?? start;
      els.source.setRangeText(mdText, start, end, "end");
      state.dirty = true;
      scheduleSave();
    } else if (state.current) {
      editor.insertTextAtCaret(mdText);
    }
  },
  toast,
});

const activityModal = createActivityModal({ api, toast });

const todosDrawer = createTodosDrawer({
  api,
  toast,
  onOpenNote(p) {
    void openNote(p);
  },
});

const auditModal = createAuditModal({
  api,
  toast,
  onOpenNote(p) {
    void openNote(p);
  },
});

const historyModal = createHistoryModal({
  api,
  toast,
  onRestored(note, res) {
    const n = note?.note || note || res?.note || null;
    if (n && n.content != null) {
      clearTimeout(saveTimer);
      saveTimer = null;
      state.dirty = false;
      resetSaveConflict();
      applyRemoteNote(n, { fromPoll: true });
      setSaveStatus("saved", "Sürüm geri yüklendi");
    }
  },
});

const splitPane = createSplitPane({
  api,
  onOpenPrimary(p) {
    void openNote(p);
  },
});

function syncSplitPaneUi() {
  const open = Boolean(splitPane?.isOpen());
  if (els.splitPaneHost) els.splitPaneHost.hidden = !open;
  els.pageLayout?.classList.toggle("has-split-pane", open);
  if (els.splitToggleBtn) {
    els.splitToggleBtn.setAttribute("aria-pressed", open ? "true" : "false");
    els.splitToggleBtn.classList.toggle("is-active", open);
  }
}

async function openSplit(notePath) {
  if (!notePath || !splitPane) return null;
  if (els.splitPaneHost) els.splitPaneHost.hidden = false;
  const res = await splitPane.open(notePath);
  syncSplitPaneUi();
  return res;
}

function closeSplit() {
  splitPane?.close();
  syncSplitPaneUi();
}

if (els.splitPaneHost) {
  els.splitPaneHost.appendChild(splitPane.el);
  if (typeof MutationObserver === "function") {
    new MutationObserver(() => syncSplitPaneUi()).observe(splitPane.el, {
      attributes: true,
      attributeFilter: ["hidden"],
    });
  }
}

const wikiHoverPreview = createWikiHoverPreview({
  api,
  containerEl: els.blocks,
  isEnabled: () => isFeatureEnabled("splitAndHover"),
});
void wikiHoverPreview;

const EDITOR_AFFECTING_FEATURES = [
  "mathAndCodeHighlight", "studyLab", "tradingPack",
  "flashcardBridge", "youtubeMini", "drawingAndInk",
];

function syncSidebarQuickContainers() {
  if (els.sidebarQuickbar) {
    const btns = [els.journalTodayBtn, els.journalSettingsBtn, els.sidebarDrawBtn, els.newCanvasBtn].filter(Boolean);
    els.sidebarQuickbar.hidden = btns.length > 0 && btns.every((b) => b.hidden);
  }
  if (els.sidebarQuickTools) {
    const btns = [els.todosOpenBtn, els.activityOpenBtn, els.auditOpenBtn].filter(Boolean);
    els.sidebarQuickTools.hidden = btns.length > 0 && btns.every((b) => b.hidden);
  }
}

function applyFeaturesUi({ prevFeatures = null } = {}) {
  applyFeatureDatasetToRoot(state.features);

  const fcOn = isFeatureEnabled("flashcardBridge");
  if (els.warmupToggleBtn) els.warmupToggleBtn.hidden = !fcOn;
  if (els.fsrsWarmupSlot) els.fsrsWarmupSlot.hidden = !fcOn;
  if (!fcOn) {
    fsrsWarmupDrawer?.close();
    kokoroPlayer?.close();
    flashcardModal?.close();
    if (els.warmupBadge) els.warmupBadge.hidden = true;
    worksheetBar?.setWarmupCount(-1);
  } else if (prevFeatures && !prevFeatures.flashcardBridge) {
    void refreshWarmupBadge();
  }

  const labOn = isFeatureEnabled("studyLab");
  if (!labOn) {
    dictationDiffModal?.close();
  }
  syncWorksheetBar();

  const todosOn = isFeatureEnabled("todosCenter");
  if (els.todosOpenBtn) els.todosOpenBtn.hidden = !todosOn;
  if (!todosOn) todosDrawer?.close();

  const actOn = isFeatureEnabled("activityHeatmap");
  if (els.activityOpenBtn) els.activityOpenBtn.hidden = !actOn;
  if (!actOn) activityModal?.close();

  const auditOn = isFeatureEnabled("vaultAudit");
  if (els.auditOpenBtn) els.auditOpenBtn.hidden = !auditOn;
  if (!auditOn) auditModal?.close();

  const histOn = isFeatureEnabled("versionHistory");
  if (els.historyOpenBtn) els.historyOpenBtn.hidden = !histOn;
  if (!histOn) historyModal?.close();

  const splitOn = isFeatureEnabled("splitAndHover");
  if (els.splitToggleBtn) els.splitToggleBtn.hidden = !splitOn;
  if (!splitOn) {
    closeSplit();
    wikiHoverPreview?.hide();
  }

  const canvasOn = isFeatureEnabled("canvasAndGraph");
  if (els.graphOpenBtn) els.graphOpenBtn.hidden = !canvasOn;
  if (els.newCanvasBtn) els.newCanvasBtn.hidden = !canvasOn;
  if (!canvasOn) graphModal?.close();

  const drawOn = isFeatureEnabled("drawingAndInk");
  if (els.drawBtn) els.drawBtn.hidden = !drawOn;
  if (els.sidebarDrawBtn) els.sidebarDrawBtn.hidden = !drawOn;
  if (els.inkToggleBtn) els.inkToggleBtn.hidden = !drawOn;
  if (els.noteInkSvg) els.noteInkSvg.hidden = !drawOn;
  if (!drawOn) {
    noteInk?.setActive(false);
    drawingModal?.close();
  }

  const audioOn = isFeatureEnabled("audioRecorder");
  if (els.audioBtn) els.audioBtn.hidden = !audioOn;
  if (!audioOn && audioRecorder?.isOpen() && !audioRecorder.isActive()) {
    audioRecorder.close();
  }

  if (!isFeatureEnabled("youtubeMini")) {
    miniYouTubePlayer?.close();
  }

  const petsOn = isFeatureEnabled("pets");
  if (els.petsBtn) els.petsBtn.hidden = !petsOn;
  if (!petsOn) togglePetsPanel(false);

  const journalOn = isFeatureEnabled("journal");
  if (els.journalTodayBtn) els.journalTodayBtn.hidden = !journalOn || !state.journal.enabled;
  if (els.journalSettingsBtn) els.journalSettingsBtn.hidden = !journalOn;
  if (!journalOn) closeJournalModal();

  syncSidebarQuickContainers();

  if (prevFeatures && state.current && !state.currentCanvas && state.mode === "rich") {
    const editorChanged = EDITOR_AFFECTING_FEATURES.some((k) => Boolean(prevFeatures[k]) !== Boolean(state.features[k]));
    if (editorChanged) {
      editor.refreshForFeatures();
    }
  }
}

function setFeatures(patchOrNext, { sync = true, skipJournalSync = false } = {}) {
  const prev = { ...state.features };
  const next = normalizeFeatures(
    { ...prev, ...(patchOrNext && typeof patchOrNext === "object" ? patchOrNext : {}) },
    DEFAULT_FEATURES
  );
  state.features = next;
  saveJsonStorage(FEATURES_STORAGE_KEY, next);

  const petsChanged = prev.pets !== next.pets;
  const journalChanged = prev.journal !== next.journal;

  if (petsChanged && typeof pets !== "undefined") {
    const curPets = pets.getConfig();
    if (curPets.enabled !== next.pets) {
      pets.applyConfig({ ...curPets, enabled: next.pets });
      renderPetsPanel();
      if (sync) pushPrefsPatch({ pets: pets.getConfig() });
    }
  }

  if (!skipJournalSync && (journalChanged || state.journal.enabled !== next.journal)) {
    state.journal.enabled = next.journal;
    if (sync) pushPrefsPatch({ journal: { ...state.journal } });
    syncJournalUi();
    void refreshJournalSidebar();
    renderJournalTomorrowCard();
    renderTree();
  }

  applyFeaturesUi({ prevFeatures: prev });
  if (sync) pushPrefsPatch({ features: next });
  if (featuresModal?.isOpen()) featuresModal.refresh();
}

const featuresModal = createFeaturesModal({
  getFeatures: () => state.features,
  onChange(patch) {
    setFeatures(patch, { sync: true });
  },
  icon,
  toast,
});

els.activityOpenBtn?.addEventListener("click", () => { void activityModal.open(); });
els.todosOpenBtn?.addEventListener("click", () => { void todosDrawer.open(); });
els.auditOpenBtn?.addEventListener("click", () => { void auditModal.open(); });
els.historyOpenBtn?.addEventListener("click", () => {
  if (!state.current || state.currentCanvas) {
    toast("Sürüm geçmişi için önce bir not açın.", "warn");
    return;
  }
  void historyModal.open(state.current.path, {
    currentContent: currentContent(),
    title: state.current.title,
  });
});
els.warmupToggleBtn?.addEventListener("click", () => {
  fsrsWarmupDrawer.toggle();
  els.warmupToggleBtn.setAttribute("aria-pressed", fsrsWarmupDrawer.isOpen() ? "true" : "false");
  els.warmupToggleBtn.classList.toggle("is-active", fsrsWarmupDrawer.isOpen());
});
els.splitToggleBtn?.addEventListener("click", () => {
  if (splitPane.isOpen()) closeSplit();
  else openNotePicker((p) => { void openSplit(p); });
});

function scheduleCanvasSave({ immediate = false } = {}) {
  if (!state.currentCanvas) return;
  clearTimeout(canvasSaveTimer);
  setSaveStatus("saving", "Kaydediliyor…");
  if (immediate) {
    flushCanvasSave().catch(() => {});
    return;
  }
  canvasSaveTimer = setTimeout(() => {
    flushCanvasSave().catch(() => {});
  }, 500);
}

async function flushCanvasSave({ keepalive = false } = {}) {
  clearTimeout(canvasSaveTimer);
  canvasSaveTimer = null;
  if (!state.currentCanvas || !state.canvasDirty) return;
  const targetPath = state.currentCanvas.path;
  const baseMtime = state.currentCanvas.mtime ?? null;
  const payload = canvasEditor ? canvasEditor.getData() : state.currentCanvas.data;
  state.canvasDirty = false;
  setSaveStatus("saving", "Kaydediliyor…");
  const run = async () => {
    try {
      const res = await api.saveCanvas(targetPath, payload, { keepalive, baseMtime });
      if (state.currentCanvas && state.currentCanvas.path === targetPath && res?.canvas) {
        state.currentCanvas.mtime = res.canvas.mtime ?? state.currentCanvas.mtime;
      }
      if (!state.canvasDirty) setSaveStatus("saved", "Kaydedildi");
    } catch (err) {
      state.canvasDirty = true;
      if (isConflictError(err)) {
        setSaveStatus("error", "Çakışma!");
        toast("Harita diskte değişmiş; yeniden yükleyip tekrar deneyin.", "error");
      } else {
        setSaveStatus("error", "Kayıt hatası");
        toast(`Harita kaydedilemedi: ${err.message}`, "error");
      }
      throw err;
    }
  };
  const next = (canvasSaveChain || Promise.resolve()).then(run, run);
  canvasSaveChain = next;
  next.finally(() => {
    if (canvasSaveChain === next) canvasSaveChain = null;
  });
  return next;
}

// ---------------------------------------------------------------- Ağaç + Sıralama + Sürükle-Bırak + Sabitleme

function flattenTree(nodes, acc = []) {
  for (const n of nodes || []) {
    if (n.type === "note") acc.push(n);
    if (n.children) flattenTree(n.children, acc);
  }
  return acc;
}

function flattenAllItems(nodes, acc = []) {
  for (const n of nodes || []) {
    if (n.type === "note" || n.type === "canvas") acc.push(n);
    if (n.children) flattenAllItems(n.children, acc);
  }
  return acc;
}

function pickInitialItem() {
  const allItems = flattenAllItems(state.tree);
  const byPath = new Map(allItems.map((n) => [n.path, n]));

  // 1) Sabitlenenler varsa önce ilk sabitlenen öğeyi seç.
  for (const p of state.pinned) {
    const item = byPath.get(p);
    if (item) return item;
  }

  // 2) Kenar çubuğu sırasıyla Günlük klasörü dışındaki ilk notu (yoksa ilk haritayı) seç.
  const journalFolderFold = state.journal.enabled ? foldTr(state.journal.folder || "Günlük") : "";
  const visibleNotes = [];
  const visibleCanvases = [];
  const walk = (nodes, parentPath = "") => {
    const ordered = sortNodesForFolder(nodes, parentPath);
    for (const node of ordered) {
      if (node.type === "folder") {
        if (journalFolderFold && foldTr(node.path) === journalFolderFold) continue;
        walk(node.children || [], node.path);
      } else if (node.type === "note") {
        visibleNotes.push(node);
      } else if (node.type === "canvas") {
        visibleCanvases.push(node);
      }
    }
  };
  walk(state.tree, "");
  return visibleNotes[0] || visibleCanvases[0] || null;
}

async function openInitialItem() {
  if (state.journal.enabled && state.journal.autoOpenOnStart) {
    await openTodayJournal();
    return;
  }
  const initial = pickInitialItem();
  if (initial?.type === "canvas") {
    await openCanvas(initial.path);
  } else if (initial?.type === "note") {
    await openNote(initial.path);
  } else {
    showEmptyState();
  }
}

function parentFolderOf(p) {
  const i = String(p || "").lastIndexOf("/");
  return i === -1 ? "" : p.slice(0, i);
}

function savePins({ sync = true } = {}) {
  const arr = [...state.pinned];
  saveJsonStorage("murekkep-pins", arr);
  if (sync) pushPrefsPatch({ pinned: arr });
}

function saveOrderMap({ sync = true } = {}) {
  saveJsonStorage("murekkep-order", state.orderMap);
  if (sync) pushPrefsPatch({ orderMap: state.orderMap });
}

function replacePathInPrefs(oldPath, newPath) {
  if (!oldPath || oldPath === newPath) return;
  if (state.pinned.has(oldPath)) {
    state.pinned.delete(oldPath);
    if (newPath) state.pinned.add(newPath);
    savePins();
  }
  let changed = false;
  for (const key of Object.keys(state.orderMap)) {
    const arr = state.orderMap[key];
    if (!Array.isArray(arr)) continue;
    const idx = arr.indexOf(oldPath);
    if (idx !== -1) {
      if (newPath && parentFolderOf(newPath) === key) arr[idx] = newPath;
      else arr.splice(idx, 1);
      changed = true;
    }
  }
  if (changed) saveOrderMap();
}

function sortNodesForFolder(nodes, parentPath) {
  const saved = Array.isArray(state.orderMap[parentPath]) ? state.orderMap[parentPath] : null;
  if (!saved || !saved.length) return nodes || [];
  const rank = new Map();
  saved.forEach((p, idx) => rank.set(p, idx));
  return [...(nodes || [])].sort((a, b) => {
    const ra = rank.has(a.path) ? rank.get(a.path) : Number.MAX_SAFE_INTEGER;
    const rb = rank.has(b.path) ? rank.get(b.path) : Number.MAX_SAFE_INTEGER;
    if (ra !== rb) return ra - rb;
    if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
    return String(a.name || "").localeCompare(String(b.name || ""), "tr");
  });
}

function nodesInParent(parentPath) {
  if (!parentPath) return state.tree;
  const walk = (list) => {
    for (const n of list || []) {
      if (n.type === "folder" && n.path === parentPath) return n.children || [];
      if (n.children) {
        const hit = walk(n.children);
        if (hit) return hit;
      }
    }
    return null;
  };
  return walk(state.tree) || [];
}

function reorderInParent(parentPath, draggedPath, targetPath, pos) {
  if (draggedPath === targetPath) return;
  const siblings = sortNodesForFolder(nodesInParent(parentPath), parentPath).map((n) => n.path);
  const fromIdx = siblings.indexOf(draggedPath);
  if (fromIdx === -1) return;
  siblings.splice(fromIdx, 1);
  let toIdx = siblings.indexOf(targetPath);
  if (toIdx === -1) return;
  if (pos === "after") toIdx += 1;
  siblings.splice(toIdx, 0, draggedPath);
  state.orderMap[parentPath] = siblings;
  saveOrderMap();
  renderTree();
}

function clearTreeDropIndicators() {
  els.treeWrap?.querySelectorAll(".tree-drop-before, .tree-drop-after, .tree-drop-into").forEach((n) => {
    n.classList.remove("tree-drop-before", "tree-drop-after", "tree-drop-into");
  });
  els.treeRootDrop?.classList.remove("is-over");
}

async function moveNoteToFolder(notePath, destFolder) {
  if (!notePath) return;
  const currentParent = parentFolderOf(notePath);
  if (currentParent === destFolder) return;
  if (state.pendingRename) { try { await state.pendingRename; } catch (_) { /* yoksay */ } }
  const isCurrent = state.current?.path === notePath;
  if (isCurrent && state.dirty) {
    try { await flushSave(); } catch (err) { toast(`Taşımadan önce kaydedilemedi: ${err.message}`, "error"); return; }
  }
  try {
    const data = await api.moveNote(notePath, destFolder);
    const moved = data.note;
    if (moved) {
      replacePathInPrefs(notePath, moved.path);
      if (destFolder) state.expanded.add(destFolder);
      if (isCurrent && state.current) {
        state.current.path = moved.path;
        state.current.mtime = moved.mtime ?? state.current.mtime;
        if (moved.content) {
          state.savedContent = moved.content;
          if (state.mode === "source") els.source.value = moved.content;
        }
        setHashForPath(moved.path);
        updateMeta();
        void loadBacklinks(moved.path);
      }
      await refreshTree();
      toast(destFolder ? `Not “${destFolder}” klasörüne taşındı.` : "Not kök dizine taşındı.", "success");
    }
  } catch (err) {
    toast(`Not taşınamadı: ${err.message}`, "error");
  }
}

async function promptCreateFolder() {
  const raw = await showPrompt({
    title: "Yeni klasör",
    message: "Klasör adını girin. Alt klasör için “Projeler/Fikirler” gibi yazabilirsiniz.",
    placeholder: "örn. Projeler",
    confirmLabel: "Oluştur",
  });
  if (!raw || !raw.trim()) return;
  try {
    const data = await api.createFolder(raw.trim());
    const p = data.folder?.path;
    if (p) {
      const parts = p.split("/");
      for (let i = 1; i <= parts.length; i += 1) {
        state.expanded.add(parts.slice(0, i).join("/"));
      }
    }
    await refreshTree();
    toast(`“${data.folder?.name || raw.trim()}” klasörü oluşturuldu.`, "success");
  } catch (err) {
    toast(`Klasör oluşturulamadı: ${err.message}`, "error");
  }
}

async function promptRenameFolder(folderPath, currentName) {
  const raw = await showPrompt({
    title: "Klasörü yeniden adlandır",
    message: `“${currentName}” klasörü için yeni bir ad girin.`,
    placeholder: "Yeni klasör adı",
    defaultValue: currentName,
    confirmLabel: "Kaydet",
  });
  if (!raw || !raw.trim() || raw.trim() === currentName) return;
  try {
    const data = await api.renameFolder(folderPath, raw.trim());
    const newPath = data.newPath;
    if (state.expanded.has(folderPath)) {
      state.expanded.delete(folderPath);
      state.expanded.add(newPath);
    }
    // Açık not bu klasörün içindeyse yolunu güncelle
    if (state.current && (state.current.path.startsWith(`${folderPath}/`))) {
      const suffix = state.current.path.slice(folderPath.length);
      const nextNotePath = `${newPath}${suffix}`;
      replacePathInPrefs(state.current.path, nextNotePath);
      state.current.path = nextNotePath;
      setHashForPath(nextNotePath);
      updateMeta();
    }
    replacePathInPrefs(folderPath, newPath);
    await refreshTree();
    toast("Klasör yeniden adlandırıldı.", "success");
  } catch (err) {
    toast(`Klasör yeniden adlandırılamadı: ${err.message}`, "error");
  }
}

async function confirmDeleteFolder(folderPath, folderName) {
  const ok = await showConfirm({
    title: "Klasör silinsin mi?",
    message: `“${folderName}” klasörü ve içindeki tüm notlar çöp kutusuna taşınacak (vault/.trash). İstediğiniz zaman çöp kutusundan geri yükleyebilirsiniz.`,
    confirmLabel: "Klasörü sil",
    danger: true,
  });
  if (!ok) return;
  if (state.pendingRename) { try { await state.pendingRename; } catch (_) { /* yoksay */ } }
  const currentInside = state.current && state.current.path.startsWith(`${folderPath}/`);
  if (currentInside && state.dirty) {
    try { await flushSave(); } catch (_) { /* yine de silme dene */ }
  }
  try {
    await api.deleteFolder(folderPath);
    state.expanded.delete(folderPath);
    if (currentInside) {
      state.current = null;
      state.dirty = false;
      state.savedContent = "";
      resetSaveConflict();
      inkMtime = null;
      editor.setBlocks([]);
      if (els.safetyNote) els.safetyNote.hidden = true;
      els.titleInput.value = "";
      window.history.replaceState(null, "", "#/");
      showEmptyState();
      updateChrome();
    }
    await refreshTree();
    void refreshTrashCount();
    toast(`“${folderName}” çöp kutusuna taşındı.`, "success");
  } catch (err) {
    toast(`Klasör silinemedi: ${err.message}`, "error");
  }
}

function togglePin(notePath) {
  if (state.pinned.has(notePath)) state.pinned.delete(notePath);
  else state.pinned.add(notePath);
  savePins();
  renderTree();
}

function noteMatches(note, q) {
  return foldTr(note.title).includes(q) || foldTr(note.path).includes(q);
}

function attachTreeDragHandlers(row, node, parentPath) {
  row.draggable = true;
  row.addEventListener("dragstart", (e) => {
    state.draggingItem = { type: node.type, path: node.path, parent: parentPath };
    row.classList.add("is-dragging");
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/x-murekkep-tree", JSON.stringify(state.draggingItem));
    if (node.type === "note" && parentPath) {
      if (els.treeRootDrop) els.treeRootDrop.hidden = false;
    }
  });
  row.addEventListener("dragend", () => {
    state.draggingItem = null;
    row.classList.remove("is-dragging");
    clearTreeDropIndicators();
    if (els.treeRootDrop) els.treeRootDrop.hidden = true;
  });
  row.addEventListener("dragover", (e) => {
    const drag = state.draggingItem;
    if (!drag || drag.path === node.path) return;
    // Bir klasörü kendi alt öğesinin içine sürüklemeyi engelle
    if (drag.type === "folder" && node.path.startsWith(`${drag.path}/`)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    clearTreeDropIndicators();
    const rect = row.getBoundingClientRect();
    const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
    if (node.type === "folder" && drag.type === "note" && relY > 0.25 && relY < 0.75) {
      row.classList.add("tree-drop-into");
      row.dataset.dropMode = "into";
    } else if (drag.parent === parentPath) {
      const mode = relY < 0.5 ? "before" : "after";
      row.classList.add(mode === "before" ? "tree-drop-before" : "tree-drop-after");
      row.dataset.dropMode = mode;
    } else if (drag.type === "note") {
      // Farklı klasörden sürüklenen not: hedefin klasörüne (veya hedef klasörse içine) taşı
      if (node.type === "folder") {
        row.classList.add("tree-drop-into");
        row.dataset.dropMode = "into";
      } else {
        const mode = relY < 0.5 ? "before" : "after";
        row.classList.add(mode === "before" ? "tree-drop-before" : "tree-drop-after");
        row.dataset.dropMode = "move-sibling";
      }
    }
  });
  row.addEventListener("dragleave", () => {
    row.classList.remove("tree-drop-before", "tree-drop-after", "tree-drop-into");
  });
  row.addEventListener("drop", (e) => {
    const drag = state.draggingItem;
    if (!drag || drag.path === node.path) return;
    e.preventDefault();
    const mode = row.dataset.dropMode;
    clearTreeDropIndicators();
    if (els.treeRootDrop) els.treeRootDrop.hidden = true;
    state.draggingItem = null;
    if (mode === "into" && node.type === "folder" && drag.type === "note") {
      void moveNoteToFolder(drag.path, node.path);
    } else if ((mode === "before" || mode === "after") && drag.parent === parentPath) {
      reorderInParent(parentPath, drag.path, node.path, mode);
    } else if (mode === "move-sibling" && drag.type === "note") {
      void moveNoteToFolder(drag.path, parentPath);
    }
  });
}

function buildTreeInto(parent, nodes, query, parentPath = "", depth = 0) {
  const ordered = sortNodesForFolder(nodes, parentPath);
  const journalFolderFold = state.journal.enabled ? foldTr(state.journal.folder || "Günlük") : "";
  for (const node of ordered) {
    if (node.type === "folder") {
      if (journalFolderFold && foldTr(node.path) === journalFolderFold) continue;
      const kidsWrap = document.createElement("div");
      const tmp = document.createElement("div");
      buildTreeInto(tmp, node.children || [], query, node.path, depth + 1);
      const visibleKids = tmp.children.length;
      if (query && visibleKids === 0 && !foldTr(node.name).includes(query)) continue;
      const isOpen = query ? true : state.expanded.has(node.path);
      const row = makeEl("div", `tree-row tree-folder${isOpen ? " is-open" : ""}`);
      row.dataset.folder = node.path;
      row.setAttribute("role", "button");
      row.setAttribute("tabindex", "0");
      row.setAttribute("aria-expanded", isOpen ? "true" : "false");
      const chev = makeEl("span", "tree-chevron");
      const chevIcon = icon(isOpen ? "chevron-down" : "chevron-right", 14);
      chev.appendChild(chevIcon);
      row.appendChild(chev);
      const fic = makeEl("span", "tree-icon");
      const folderIcon = icon(isOpen ? "folder-open" : "folder", 16);
      fic.appendChild(folderIcon);
      row.appendChild(fic);
      row.appendChild(makeEl("span", "tree-label", node.name));

      const actions = makeEl("span", "tree-row-actions");
      const addInFolder = makeEl("button", "tree-action-btn icon-btn", null);
      addInFolder.type = "button";
      addInFolder.title = `"${node.name}" içinde yeni not`;
      addInFolder.setAttribute("aria-label", `"${node.name}" klasöründe yeni not oluştur`);
      addInFolder.appendChild(icon("plus", 14));
      addInFolder.addEventListener("click", (e) => {
        e.stopPropagation();
        state.expanded.add(node.path);
        void createNote({ folder: node.path });
      });
      const renFolder = makeEl("button", "tree-action-btn icon-btn", null);
      renFolder.type = "button";
      renFolder.title = "Klasörü yeniden adlandır";
      renFolder.setAttribute("aria-label", `"${node.name}" klasörünü yeniden adlandır`);
      renFolder.appendChild(icon("edit", 13));
      renFolder.addEventListener("click", (e) => {
        e.stopPropagation();
        void promptRenameFolder(node.path, node.name);
      });
      const delFolder = makeEl("button", "tree-action-btn tree-delete icon-btn", null);
      delFolder.type = "button";
      delFolder.title = "Klasörü sil";
      delFolder.setAttribute("aria-label", `"${node.name}" klasörünü sil`);
      delFolder.appendChild(icon("trash", 14));
      delFolder.addEventListener("click", (e) => {
        e.stopPropagation();
        void confirmDeleteFolder(node.path, node.name);
      });
      actions.appendChild(addInFolder);
      actions.appendChild(renFolder);
      actions.appendChild(delFolder);
      row.appendChild(actions);

      const toggleFolder = () => {
        const nextOpen = !state.expanded.has(node.path);
        if (nextOpen) state.expanded.add(node.path);
        else state.expanded.delete(node.path);
        if (query || foldTr(els.search.value)) {
          renderTree();
          return;
        }
        kidsWrap.hidden = !nextOpen;
        row.setAttribute("aria-expanded", nextOpen ? "true" : "false");
        row.classList.toggle("is-open", nextOpen);
        chevIcon.firstElementChild?.setAttribute("href", nextOpen ? "#icon-chevron-down" : "#icon-chevron-right");
        folderIcon.firstElementChild?.setAttribute("href", nextOpen ? "#icon-folder-open" : "#icon-folder");
      };
      row.addEventListener("click", toggleFolder);
      row.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleFolder(); }
      });
      attachTreeDragHandlers(row, node, parentPath);
      parent.appendChild(row);
      kidsWrap.className = "tree-children";
      kidsWrap.hidden = !isOpen;
      kidsWrap.appendChild(tmp);
      parent.appendChild(kidsWrap);
    } else if (node.type === "note") {
      if (state.pinned.has(node.path)) continue;
      if (query && !noteMatches(node, query)) continue;
      const isActive = state.current && state.current.path === node.path;
      const row = makeEl("div", `tree-row tree-note${isActive ? " is-active" : ""}`);
      row.dataset.path = node.path;
      row.setAttribute("role", "button");
      row.setAttribute("tabindex", "0");
      row.setAttribute("aria-current", isActive ? "page" : "false");
      row.title = `${node.path} (sürükleyip sıralayın veya klasöre taşıyın)`;
      const fic = makeEl("span", "tree-icon");
      fic.appendChild(icon("file-text", 15));
      row.appendChild(fic);
      row.appendChild(makeEl("span", "tree-label", node.title || node.name.replace(/\.md$/, "")));

      const actions = makeEl("span", "tree-row-actions");
      const dupBtn = makeEl("button", "tree-action-btn icon-btn", null);
      dupBtn.type = "button";
      dupBtn.title = "Notu çoğalt";
      dupBtn.setAttribute("aria-label", `"${node.title}" notunu çoğalt`);
      dupBtn.appendChild(icon("copy", 13));
      dupBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void duplicateNoteFlow(node.path, node.title, { asTemplate: false });
      });
      const pinBtn = makeEl("button", "tree-action-btn tree-pin icon-btn", null);
      pinBtn.type = "button";
      pinBtn.title = "Üste sabitle";
      pinBtn.setAttribute("aria-label", `"${node.title}" notunu sabitle`);
      pinBtn.appendChild(icon("pin", 13));
      pinBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        togglePin(node.path);
      });
      const del = makeEl("button", "tree-action-btn tree-delete icon-btn", null);
      del.type = "button";
      del.title = "Notu sil";
      del.setAttribute("aria-label", `"${node.title}" notunu sil`);
      del.appendChild(icon("trash", 14));
      del.addEventListener("click", (e) => {
        e.stopPropagation();
        void confirmDelete(node.path, node.title);
      });
      actions.appendChild(dupBtn);
      actions.appendChild(pinBtn);
      actions.appendChild(del);
      row.appendChild(actions);

      row.addEventListener("click", (e) => {
        if (e.altKey) { e.preventDefault(); void openSplit(node.path); return; }
        void openNote(node.path);
      });
      row.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); void openNote(node.path); }
      });
      attachTreeDragHandlers(row, node, parentPath);
      parent.appendChild(row);
    } else if (node.type === "canvas") {
      if (state.pinned.has(node.path)) continue;
      if (query && !noteMatches(node, query)) continue;
      const isActive = state.currentCanvas && state.currentCanvas.path === node.path;
      const row = makeEl("div", `tree-row tree-note tree-canvas${isActive ? " is-active" : ""}`);
      row.dataset.path = node.path;
      row.setAttribute("role", "button");
      row.setAttribute("tabindex", "0");
      row.setAttribute("aria-current", isActive ? "page" : "false");
      row.title = `${node.path} (görsel harita)`;
      const fic = makeEl("span", "tree-icon");
      fic.appendChild(icon("map", 15));
      row.appendChild(fic);
      row.appendChild(makeEl("span", "tree-label", node.title || node.name.replace(/\.canvas$/i, "")));

      const actions = makeEl("span", "tree-row-actions");
      const pinBtn = makeEl("button", "tree-action-btn tree-pin icon-btn", null);
      pinBtn.type = "button";
      pinBtn.title = "Üste sabitle";
      pinBtn.setAttribute("aria-label", `"${node.title}" haritasını sabitle`);
      pinBtn.appendChild(icon("pin", 13));
      pinBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        togglePin(node.path);
      });
      const del = makeEl("button", "tree-action-btn tree-delete icon-btn", null);
      del.type = "button";
      del.title = "Haritayı sil";
      del.setAttribute("aria-label", `"${node.title}" haritasını sil`);
      del.appendChild(icon("trash", 14));
      del.addEventListener("click", (e) => {
        e.stopPropagation();
        void confirmDeleteCanvas(node.path, node.title);
      });
      actions.appendChild(pinBtn);
      actions.appendChild(del);
      row.appendChild(actions);

      row.addEventListener("click", () => { void openCanvas(node.path); });
      row.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); void openCanvas(node.path); }
      });
      parent.appendChild(row);
    }
  }
}

function renderPinned(q) {
  if (!els.pinnedSection) return 0;
  els.pinnedSection.textContent = "";
  const allItems = flattenAllItems(state.tree);
  const byPath = new Map(allItems.map((n) => [n.path, n]));
  const pinnedNotes = [...state.pinned]
    .map((p) => byPath.get(p))
    .filter((n) => n && (!q || noteMatches(n, q)));
  if (!pinnedNotes.length) {
    els.pinnedSection.hidden = true;
    return 0;
  }
  els.pinnedSection.hidden = false;
  els.pinnedSection.appendChild(makeEl("div", "tree-section-head mono", "SABİTLENENLER"));
  const list = makeEl("div", "tree-list");
  for (const note of pinnedNotes) {
    const isCanvas = note.type === "canvas";
    const isActive = isCanvas
      ? (state.currentCanvas && state.currentCanvas.path === note.path)
      : (state.current && state.current.path === note.path);
    const row = makeEl("div", `tree-row tree-note tree-pinned-note${isCanvas ? " tree-canvas" : ""}${isActive ? " is-active" : ""}`);
    row.dataset.path = note.path;
    row.setAttribute("role", "button");
    row.setAttribute("tabindex", "0");
    row.setAttribute("aria-current", isActive ? "page" : "false");
    row.title = note.path;
    row.draggable = true;
    row.addEventListener("dragstart", (e) => {
      state.draggingItem = { type: "pinned", path: note.path, parent: "__pinned__" };
      row.classList.add("is-dragging");
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/x-murekkep-tree", JSON.stringify(state.draggingItem));
    });
    row.addEventListener("dragend", () => {
      state.draggingItem = null;
      row.classList.remove("is-dragging");
      clearTreeDropIndicators();
    });
    row.addEventListener("dragover", (e) => {
      if (!state.draggingItem || state.draggingItem.type !== "pinned" || state.draggingItem.path === note.path) return;
      e.preventDefault();
      clearTreeDropIndicators();
      const rect = row.getBoundingClientRect();
      const mode = e.clientY < rect.top + rect.height / 2 ? "before" : "after";
      row.classList.add(mode === "before" ? "tree-drop-before" : "tree-drop-after");
      row.dataset.dropMode = mode;
    });
    row.addEventListener("drop", (e) => {
      const drag = state.draggingItem;
      if (!drag || drag.type !== "pinned" || drag.path === note.path) return;
      e.preventDefault();
      const mode = row.dataset.dropMode || "after";
      clearTreeDropIndicators();
      state.draggingItem = null;
      const arr = [...state.pinned];
      const from = arr.indexOf(drag.path);
      if (from === -1) return;
      arr.splice(from, 1);
      let to = arr.indexOf(note.path);
      if (to === -1) return;
      if (mode === "after") to += 1;
      arr.splice(to, 0, drag.path);
      state.pinned = new Set(arr);
      savePins();
      renderTree();
    });
    const fic = makeEl("span", "tree-icon pin-accent");
    fic.appendChild(icon(isCanvas ? "map" : "pin", 13));
    row.appendChild(fic);
    row.appendChild(makeEl("span", "tree-label", note.title || note.name.replace(/\.(md|canvas)$/i, "")));
    const actions = makeEl("span", "tree-row-actions");
    if (!isCanvas) {
      const dupPin = makeEl("button", "tree-action-btn icon-btn", null);
      dupPin.type = "button";
      dupPin.title = "Notu çoğalt";
      dupPin.setAttribute("aria-label", `"${note.title}" notunu çoğalt`);
      dupPin.appendChild(icon("copy", 13));
      dupPin.addEventListener("click", (e) => {
        e.stopPropagation();
        void duplicateNoteFlow(note.path, note.title, { asTemplate: false });
      });
      actions.appendChild(dupPin);
    }
    const unpin = makeEl("button", "tree-action-btn icon-btn", null);
    unpin.type = "button";
    unpin.title = "Sabitlemeyi kaldır";
    unpin.setAttribute("aria-label", `"${note.title}" sabitlemesini kaldır`);
    unpin.appendChild(icon("x", 13));
    unpin.addEventListener("click", (e) => {
      e.stopPropagation();
      togglePin(note.path);
    });
    const del = makeEl("button", "tree-action-btn tree-delete icon-btn", null);
    del.type = "button";
    del.title = isCanvas ? "Haritayı sil" : "Notu sil";
    del.setAttribute("aria-label", `"${note.title}" öğesini sil`);
    del.appendChild(icon("trash", 14));
    del.addEventListener("click", (e) => {
      e.stopPropagation();
      if (isCanvas) void confirmDeleteCanvas(note.path, note.title);
      else void confirmDelete(note.path, note.title);
    });
    actions.appendChild(unpin);
    actions.appendChild(del);
    row.appendChild(actions);
    const openItem = (e) => {
      if (isCanvas) void openCanvas(note.path);
      else if (e?.altKey) { e.preventDefault(); void openSplit(note.path); }
      else void openNote(note.path);
    };
    row.addEventListener("click", openItem);
    row.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openItem(); }
    });
    list.appendChild(row);
  }
  els.pinnedSection.appendChild(list);
  return pinnedNotes.length;
}

// Kök dizine sürükle-bırak alanı
els.treeRootDrop?.addEventListener("dragover", (e) => {
  if (!state.draggingItem || state.draggingItem.type !== "note") return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "move";
  clearTreeDropIndicators();
  els.treeRootDrop.classList.add("is-over");
});
els.treeRootDrop?.addEventListener("dragleave", () => {
  els.treeRootDrop.classList.remove("is-over");
});
els.treeRootDrop?.addEventListener("drop", (e) => {
  const drag = state.draggingItem;
  if (!drag || drag.type !== "note") return;
  e.preventDefault();
  clearTreeDropIndicators();
  els.treeRootDrop.hidden = true;
  state.draggingItem = null;
  void moveNoteToFolder(drag.path, "");
});

function renderTree() {
  const q = foldTr(els.search.value);
  const pinnedCount = renderPinned(q);
  els.tree.textContent = "";
  const wrap = makeEl("div", "tree-list");
  buildTreeInto(wrap, state.tree, q, "", 0);
  els.tree.appendChild(wrap);
  if (!wrap.children.length && !pinnedCount) {
    els.tree.appendChild(makeEl("p", "tree-empty", q ? "Sonuç bulunamadı." : "Henüz not yok. İlk notunuzu oluşturun."));
  }
  const count = flattenTree(state.tree).length;
  els.vaultCount.textContent = count ? `${count} not` : "vault boş";
  renderJournalSidebar();
}

async function refreshTree({ keepExpanded = true } = {}) {
  try {
    const data = await api.tree();
    state.tree = data.tree || [];
    if (!keepExpanded) {
      state.expanded = new Set();
      for (const n of state.tree) if (n.type === "folder") state.expanded.add(n.path);
    } else if (!state.expanded.size) {
      for (const n of state.tree) if (n.type === "folder") state.expanded.add(n.path);
    }
    renderTree();
  } catch (err) {
    toast(`Not listesi alınamadı: ${err.message}`, "error");
  }
}

// ---------------------------------------------------------------- Başlık / meta

function pathFolder(path) {
  const i = path.lastIndexOf("/");
  return i === -1 ? "" : path.slice(0, i);
}

function updateChrome() {
  if (state.currentZincir) {
    els.crumbPath.textContent = "2027 /";
    els.crumbTitle.textContent = "Zinciri Kırma";
    document.title = "Zinciri Kırma 2027 · Mürekkep";
    if (els.inkToggleBtn) els.inkToggleBtn.hidden = true;
    if (els.drawBtn) els.drawBtn.hidden = true;
    if (els.uploadBtn) els.uploadBtn.hidden = true;
    if (els.viewToggle) els.viewToggle.hidden = true;
    if (els.wideToggleBtn) els.wideToggleBtn.hidden = true;
    audioRecorder?.onContextChange();
    return;
  }
  if (state.currentCanvas) {
    const folder = pathFolder(state.currentCanvas.path);
    els.crumbPath.textContent = folder ? `${folder} /` : "Harita /";
    els.crumbTitle.textContent = state.currentCanvas.title;
    document.title = `${state.currentCanvas.title} · Harita · Mürekkep`;
    if (els.inkToggleBtn) els.inkToggleBtn.hidden = true;
    if (els.drawBtn) els.drawBtn.hidden = true;
    if (els.uploadBtn) els.uploadBtn.hidden = true;
    if (els.viewToggle) els.viewToggle.hidden = true;
    if (els.wideToggleBtn) els.wideToggleBtn.hidden = true;
    audioRecorder?.onContextChange();
    return;
  }
  if (els.inkToggleBtn) els.inkToggleBtn.hidden = !state.current;
  if (els.drawBtn) els.drawBtn.hidden = !state.current;
  if (els.uploadBtn) els.uploadBtn.hidden = !state.current;
  if (els.viewToggle) els.viewToggle.hidden = !state.current;
  if (els.wideToggleBtn) els.wideToggleBtn.hidden = !state.current;
  if (!state.current) {
    els.crumbPath.textContent = "";
    els.crumbTitle.textContent = "";
    document.title = "Mürekkep";
    audioRecorder?.onContextChange();
    return;
  }
  const folder = pathFolder(state.current.path);
  const eyebrow = $("#meta-path-eyebrow");
  if (eyebrow) eyebrow.textContent = folder ? folder.toLocaleUpperCase("tr-TR") : "KÖK SAYFA";
  els.crumbPath.textContent = folder ? folder + " /" : "";
  els.crumbTitle.textContent = els.titleInput.value || state.current.title;
  document.title = `${state.current.title} · Mürekkep`;
  audioRecorder?.onContextChange();
}

function updateMeta() {
  if (!state.current) return;
  els.metaDate.textContent = state.current.mtime ? dateFmt.format(new Date(state.current.mtime)) : "—";
  els.metaPath.textContent = state.current.path;
  updateChrome();
  updateWordCount();
}

function updateWordCount() {
  if (!state.current) return;
  let n = 0;
  if (state.mode === "source") n = countWordsInMarkdown(els.source.value);
  else n = editor.getWordCount();
  els.metaWords.textContent = `${n} kelime`;
  if (els.metaReadtime) {
    const mins = Math.max(1, Math.ceil(n / 200));
    els.metaReadtime.textContent = n === 0 ? "0 dk" : `~${mins} dk okuma`;
  }
  if (els.todoProgress && els.todoProgressFill && els.todoProgressLabel) {
    if (state.mode === "source") {
      els.todoProgress.hidden = true;
    } else {
      const { total, done } = editor.getTodoStats();
      if (total > 0) {
        const pct = Math.round((done / total) * 100);
        els.todoProgress.hidden = false;
        els.todoProgressFill.style.width = `${pct}%`;
        els.todoProgressLabel.textContent = `${done}/${total} tamamlandı (${pct}%)`;
        els.todoProgress.classList.toggle("is-complete", done === total);
      } else {
        els.todoProgress.hidden = true;
      }
    }
  }
  updateJournalCarryButton();
}

let backlinksSeq = 0;
async function loadBacklinks(notePath) {
  if (!els.backlinksSection || !els.backlinksList || !els.backlinksToggle) return;
  els.backlinksSection.hidden = true;
  els.backlinksToggle.setAttribute("aria-expanded", "false");
  if (!notePath) {
    els.backlinksToggle.hidden = true;
    return;
  }
  const seq = ++backlinksSeq;
  try {
    const data = await api.backlinks(notePath);
    if (seq !== backlinksSeq || state.current?.path !== notePath) return;
    const links = data.backlinks || [];
    els.backlinksList.textContent = "";
    if (!links.length) {
      els.backlinksToggle.hidden = true;
      return;
    }
    els.backlinksToggle.hidden = false;
    if (els.backlinksCount) els.backlinksCount.textContent = `${links.length} bağlantı`;
    for (const item of links) {
      const btn = makeEl("button", "backlink-card");
      btn.type = "button";
      const head = makeEl("span", "backlink-card-head");
      head.appendChild(icon("link-2", 13));
      head.appendChild(makeEl("span", "backlink-card-title", item.title));
      head.appendChild(makeEl("span", "backlink-card-path mono", item.path));
      btn.appendChild(head);
      if (item.excerpt) btn.appendChild(makeEl("span", "backlink-card-excerpt", item.excerpt));
      btn.addEventListener("click", () => { void openNote(item.path); });
      els.backlinksList.appendChild(btn);
    }
  } catch (_) {
    if (seq === backlinksSeq) els.backlinksToggle.hidden = true;
  }
}

els.backlinksToggle?.addEventListener("click", () => {
  if (!els.backlinksSection || !els.backlinksToggle) return;
  const open = els.backlinksSection.hidden;
  els.backlinksSection.hidden = !open;
  els.backlinksToggle.setAttribute("aria-expanded", open ? "true" : "false");
});

function rebuildToc() {
  els.tocList.textContent = "";
  if (!state.current || state.mode === "source") return;
  const heads = editor.getHeadings();
  for (const h of heads) {
    if (!h.text) continue;
    const li = document.createElement("li");
    const btn = makeEl("button", `toc-item toc-level-${h.level}`, h.text);
    btn.type = "button";
    btn.addEventListener("click", () => {
      const reduced = prefersReducedMotion();
      const target = editor.scrollToBlock(h.id);
      if (target && !reduced) {
        // scrollToBlock anında kaydırır; yumuşak kaydırma için üstte döndür
      }
    });
    li.appendChild(btn);
    els.tocList.appendChild(li);
  }
  if (!heads.length) {
    els.tocList.appendChild(makeEl("p", "toc-empty mono", "başlık yok"));
  }
}

// ---------------------------------------------------------------- Not açma

function setHashForPath(path) {
  const target = `#/not/${encodeURIComponent(path)}`;
  state.suppressHash = true;
  window.history.replaceState(null, "", target);
  state.suppressHash = false;
}

function setHashForCanvas(path) {
  const target = `#/harita/${encodeURIComponent(path)}`;
  state.suppressHash = true;
  window.history.replaceState(null, "", target);
  state.suppressHash = false;
}

function parseHash() {
  const h = window.location.hash || "";
  if (h === "#/zincir" || h === "#/zincir/") {
    return { kind: "zincir" };
  }
  const mc = h.match(/^#\/harita\/(.+)$/);
  if (mc) {
    let p = mc[1];
    try { p = decodeURIComponent(mc[1]); } catch (_) { /* yoksay */ }
    return { kind: "canvas", path: p };
  }
  const m = h.match(/^#\/not\/(.+)$/);
  if (!m) return null;
  let p = m[1];
  try { p = decodeURIComponent(m[1]); } catch (_) { /* yoksay */ }
  return { kind: "note", path: p };
}

function setZincirNavActive(active) {
  els.zincirSidebarBtn?.classList.toggle("is-active", Boolean(active));
  els.zincirOpenBtn?.classList.toggle("is-active", Boolean(active));
}

function syncZincirTheme() {
  const frame = els.zincirFrame;
  if (!frame || !frame.contentWindow) return;
  const cs = getComputedStyle(document.documentElement);
  const pick = (name, fb) => (cs.getPropertyValue(name) || "").trim() || fb;
  const csScheme = (cs.colorScheme || "").trim();
  const colorScheme = csScheme.includes("dark") ? "dark" : "light";
  const theme = {
    paper: pick("--paper", "#f1eee8"),
    surface: pick("--surface", "#ffffff"),
    ink: pick("--ink", "#241d15"),
    muted: pick("--muted", "#6f6659"),
    line: pick("--line", "#ddd5c9"),
    chip: pick("--hover", pick("--paper", "#f6f2eb")),
    colorScheme,
    hasCustomBg: document.documentElement.classList.contains("has-custom-bg"),
    bgVeil: pick("--bg-veil", `${100 - (bgState.opacity ?? 35)}%`),
    bgBlur: pick("--bg-blur", `${bgState.blur ?? 0}px`),
    bgOpacity: bgState.opacity ?? 35,
  };
  try {
    frame.contentWindow.postMessage({ type: "murekkep:theme", theme }, window.location.origin);
  } catch (_) { /* yoksay */ }
}

async function refreshZincirBadge() {
  if (!els.zincirSidebarBadge) return;
  try {
    const res = await fetch("/api/zincir", { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    const days = data?.state?.days || {};
    const w1 = Date.UTC(2027, 0, 4);
    const dayMs = 86400000;
    let completedWeeks = 0;
    for (let w = 0; w < 52; w++) {
      let c = 0;
      for (let d = 0; d < 7; d++) {
        const dt = new Date(w1 + (w * 7 + d) * dayMs);
        const k = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
        if (days[k] && days[k].done) c++;
      }
      if (c >= 4) completedWeeks++;
    }
    els.zincirSidebarBadge.textContent = `${completedWeeks}/52`;
  } catch (_) { /* yoksay */ }
}

function showEmptyState() {
  noteInk?.clearLocal();
  inkMtime = null;
  state.currentZincir = false;
  setZincirNavActive(false);
  if (els.zincirSection) els.zincirSection.hidden = true;
  if (els.canvasSection) els.canvasSection.hidden = true;
  if (els.pageScroll) els.pageScroll.hidden = false;
  els.editorSection.hidden = true;
  els.tocRail.hidden = true;
  els.emptyState.hidden = false;
  syncWorksheetBar();
  updateChrome();
  const firstBtn = els.emptyNewBtn;
  firstBtn?.focus?.({ preventScroll: true });
}

function showEditor() {
  state.currentZincir = false;
  setZincirNavActive(false);
  if (els.zincirSection) els.zincirSection.hidden = true;
  if (els.canvasSection) els.canvasSection.hidden = true;
  if (els.pageScroll) els.pageScroll.hidden = false;
  els.emptyState.hidden = true;
  els.editorSection.hidden = false;
  els.tocRail.hidden = false;
}

function showCanvasView() {
  noteInk?.clearLocal();
  inkMtime = null;
  state.currentZincir = false;
  setZincirNavActive(false);
  if (els.zincirSection) els.zincirSection.hidden = true;
  if (els.pageScroll) els.pageScroll.hidden = true;
  els.emptyState.hidden = true;
  els.editorSection.hidden = true;
  els.tocRail.hidden = true;
  if (els.canvasSection) els.canvasSection.hidden = false;
  syncWorksheetBar();
  updateChrome();
}

function showZincirView() {
  noteInk?.clearLocal();
  inkMtime = null;
  state.currentZincir = true;
  setZincirNavActive(true);
  if (els.pageScroll) els.pageScroll.hidden = true;
  els.emptyState.hidden = true;
  els.editorSection.hidden = true;
  els.tocRail.hidden = true;
  if (els.canvasSection) els.canvasSection.hidden = true;
  if (els.zincirSection) els.zincirSection.hidden = false;
  syncWorksheetBar();
  updateChrome();
}

async function openZincirView() {
  if (state.switching) return;
  if (state.pendingRename) { try { await state.pendingRename; } catch (_) { /* yoksay */ } }
  state.switching = true;
  try {
    await flushInkSave();
    if (state.current && state.dirty) await flushSave();
    if (state.currentCanvas && state.canvasDirty) await flushCanvasSave();
    state.current = null;
    state.currentCanvas = null;
    state.dirty = false;
    state.canvasDirty = false;
    state.savedContent = "";
    resetSaveConflict();
    inkMtime = null;
    showZincirView();
    if (els.zincirFrame) {
      if (!els.zincirFrame.getAttribute("src")) {
        els.zincirFrame.setAttribute("src", "/zincir?embed=1&v=6");
      } else {
        syncZincirTheme();
        try {
          els.zincirFrame.contentWindow?.postMessage({ type: "murekkep:refresh-zincir" }, window.location.origin);
        } catch (_) { /* yoksay */ }
      }
    }
    state.suppressHash = true;
    if (window.location.hash !== "#/zincir") {
      window.location.hash = "#/zincir";
    }
    state.suppressHash = false;
    renderTree();
    setSidebarOpen(false);
  } finally {
    state.switching = false;
  }
}

async function openCanvas(path) {
  if (!path || state.switching) return;
  if (state.pendingRename) { try { await state.pendingRename; } catch (_) { /* yoksay */ } }
  if (state.currentCanvas && state.currentCanvas.path === path) { setHashForCanvas(path); return; }
  state.switching = true;
  try {
    await flushInkSave();
    if (state.current && state.dirty) {
      await flushSave();
    }
    if (state.currentCanvas && state.canvasDirty) {
      await flushCanvasSave();
    }
    const res = await api.canvas(path);
    state.current = null;
    state.dirty = false;
    state.savedContent = "";
    resetSaveConflict();
    inkMtime = null;
    state.currentCanvas = res.canvas;
    state.canvasDirty = false;
    showCanvasView();
    canvasEditor?.setCanvas(res.canvas, { fit: true });
    setHashForCanvas(res.canvas.path);
    const folder = pathFolder(res.canvas.path);
    if (folder) state.expanded.add(folder);
    renderTree();
    updateChrome();
    setSaveStatus("saved", "Kaydedildi");
  } catch (err) {
    if (err.status === 404) {
      toast("Harita bulunamadı.", "error");
      state.currentCanvas = null;
      showEmptyState();
      window.history.replaceState(null, "", "#/");
    } else {
      toast(`Harita açılamadı: ${err.message}`, "error");
    }
  } finally {
    state.switching = false;
  }
}

async function createCanvasFlow({ folder } = {}) {
  const title = await showPrompt({
    title: "Yeni Görsel Harita",
    message: "Zihin haritası / tuval (.canvas) için bir ad yazın. Obsidian ile de uyumludur.",
    placeholder: "örn. Proje Haritası",
    defaultValue: "Yeni Harita",
    confirmLabel: "Oluştur",
  });
  if (title === null) return;
  try {
    if (state.current && state.dirty) await flushSave();
    if (state.currentCanvas && state.canvasDirty) await flushCanvasSave();
    const res = await api.createCanvas({
      title: title.trim() || "Yeni Harita",
      folder,
      data: {
        nodes: [
          {
            id: `n${Date.now().toString(36)}`,
            type: "text",
            x: 120,
            y: 120,
            width: 280,
            height: 140,
            text: `# ${title.trim() || "Yeni Harita"}\n\nFikirlerinizi buraya yazın, boş alana çift tıklayarak yeni kart ekleyin.`,
          },
        ],
        edges: [],
      },
    });
    await refreshTree();
    await openCanvas(res.canvas.path);
    toast("Yeni görsel harita oluşturuldu.", "success");
  } catch (err) {
    toast(`Harita oluşturulamadı: ${err.message}`, "error");
  }
}

async function confirmDeleteCanvas(path, title) {
  const ok = await showConfirm({
    title: "Harita silinsin mi?",
    message: `“${title}” çöp kutusuna taşınacak (vault/.trash). İsterseniz oradan geri yükleyebilirsiniz.`,
    confirmLabel: "Sil",
    danger: true,
  });
  if (!ok) return;
  const isCurrent = state.currentCanvas?.path === path;
  if (isCurrent && state.canvasDirty) {
    try { await flushCanvasSave(); } catch (_) { /* yoksay */ }
  }
  try {
    await api.removeCanvas(path);
    replacePathInPrefs(path, null);
    await refreshTree();
    void refreshTrashCount();
    if (isCurrent) {
      state.currentCanvas = null;
      state.canvasDirty = false;
      window.history.replaceState(null, "", "#/");
      showEmptyState();
      renderTree();
    }
    toast("Harita çöp kutusuna taşındı.", "success");
  } catch (err) {
    toast(`Harita silinemedi: ${err.message}`, "error");
  }
}

async function openNote(path, { focusTitle = false } = {}) {
  if (!path || state.switching) return;
  if (state.pendingRename) { try { await state.pendingRename; } catch (_) { /* rename hatası kullanıcının notunda kalır */ } }
  if (state.current && state.current.path === path && !state.currentCanvas) { setHashForPath(path); return; }
  state.switching = true;
  els.loading.hidden = false;
  try {
    await flushInkSave();
    if (state.currentCanvas && state.canvasDirty) {
      try { await flushCanvasSave(); } catch (_) { /* yoksay */ }
    }
    if (state.current && state.dirty) {
      try {
        await flushSave();
      } catch (err) {
        // Kaydetme hatası (örn. 404): mevcut editörü boşaltma, geçişi durdur.
        setSaveStatus("error", "Kayıt hatası");
        toast(`Kaydedilemediği için not değiştirilemedi: ${err.message}`, "error");
        return;
      }
    }
    const data = await api.note(path);
    const note = data.note;
    const { frontmatter, body } = parseFrontmatter(note.content || "");
    state.currentCanvas = null;
    state.canvasDirty = false;
    state.current = {
      path: note.path,
      title: note.title,
      frontmatter,
      mtime: note.mtime,
    };
    state.savedContent = note.content || "";
    state.dirty = false;
    resetSaveConflict();
    inkMtime = null;
    const richUnsafe = !analyzeRichSafety(body);
    state.mode = richUnsafe ? "source" : "rich";
    syncViewToggle();
    els.titleInput.value = note.title || "";
    editor.setBlocks(parseBlocks(body));
    els.source.value = note.content || "";
    state.lastRenderedContent = currentContent();
    if (els.safetyNote) els.safetyNote.hidden = !richUnsafe;
    showEditor();
    setHashForPath(note.path);
    // Not açılırken başlığın maskeli yükselişi (tek hatırlanacak an)
    const mask = $("#title-mask");
    if (mask) {
      mask.classList.remove("is-revealed");
      void mask.offsetWidth;
      mask.classList.add("is-revealed");
    }
    state.expanded.add(pathFolder(note.path));
    renderTree();
    updateMeta();
    rebuildToc();
    syncWorksheetBar();
    syncJournalPagePanels();
    setSaveStatus("saved", "Kaydedildi");
    void loadBacklinks(note.path);
    noteInk?.clearLocal();
    void loadNoteInk(note.path);
    if (focusTitle) {
      els.titleInput.focus();
      els.titleInput.select();
    }
  } catch (err) {
    if (err.status === 404) {
      toast("Not bulunamadı. Silinmiş olabilir.", "error");
      state.current = null;
      showEmptyState();
      window.history.replaceState(null, "", "#/");
    } else {
      toast(`Not açılamadı: ${err.message}`, "error");
    }
  } finally {
    state.switching = false;
    els.loading.hidden = true;
  }
}

function findHeadingByName(heads, name) {
  // Hem ham hem düz metin karşılaştırması: [[Not#**Kararlar**]] gibi elle
  // yazılmış biçimli hedefler ile alias'tan gelen düz başlıklar eşleşir.
  const raw = foldWikiTr(name);
  const plain = foldWikiTr(stripInline(name));
  return heads.find((h) => {
    const text = foldWikiTr(h.text);
    return text === raw || text === plain;
  });
}

async function handleWikiClick(title, heading, { altKey = false } = {}) {
  // [[#Başlık]] aynı notun içindeki başlığa gider.
  if (!title) {
    if (!heading) return;
    const heads = editor.getHeadings();
    const target = findHeadingByName(heads, heading);
    if (target) editor.scrollToBlock(target.id);
    else toast(`Bu notta “${heading}” başlığı bulunamadı.`, "info");
    return;
  }
  const rawTarget = title.trim().replace(/^\/+/, "").replace(/\.md$/i, "");
  const wanted = foldWikiTr(rawTarget);
  const qualified = rawTarget.includes("/");
  const byShallowPath = (a, b) => {
    const depth = (p) => p.split("/").length;
    return depth(a.path) - depth(b.path) || a.path.length - b.path.length || a.path.localeCompare(b.path, "tr");
  };
  const resolve = () => {
    const notes = flattenTree(state.tree);
    const candidates = wanted ? notes.filter((n) => {
      if (foldWikiTr(noteBasename(n.path)) === wanted) return true;
      if (!qualified) return false;
      // Klasörle nitelenmiş hedefte yalnızca tam yol veya "/" sınırında
      // biten yol eşleşir; "DiğerNot" yanlışlıkla "Not" sayılmaz.
      const path = foldWikiTr(n.path.replace(/\.md$/i, ""));
      return path === wanted || path.endsWith(`/${wanted}`);
    }) : [];
    candidates.sort(byShallowPath);
    if (candidates[0]) return candidates[0];
    // Dosya adı eşleşmesi yoksa frontmatter başlığına son çare olarak bak;
    // orada da aynı "en sığ yol" kuralı geçerli.
    const byTitle = wanted ? notes.filter((n) => foldWikiTr(n.title) === wanted) : [];
    byTitle.sort(byShallowPath);
    return byTitle[0] || null;
  };
  let found = resolve();
  if (!found) {
    // Obsidian gibi dış araçlarla eklenen notlar ağaçta henüz yoksa bir kez
    // tazele; gerçekten yoksa oluşturma onayı göster.
    try { await refreshTree(); } catch (_) { /* aşağıda onay gösterilir */ }
    found = resolve();
  }
  if (!found) {
    const ok = await showConfirm({
      title: "Not bulunamadı",
      message: `“${title}” adında bir not yok. İsterseniz şimdi oluşturabiliriz; bağlantı bu notta kalır.`,
      confirmLabel: "Notu oluştur",
    });
    if (ok) {
      await createNote({ title });
    }
    return;
  }
  if (altKey && isFeatureEnabled("splitAndHover")) {
    void openSplit(found.path);
    return;
  }
  await openNote(found.path);
  if (heading) {
    const heads = editor.getHeadings();
    const target = findHeadingByName(heads, heading);
    if (target) editor.scrollToBlock(target.id);
  } else if (found.path === state.current?.path) {
    els.titleInput.focus();
  }
}

// ---------------------------------------------------------------- Oluşturma / silme / yeniden adlandırma

async function createNote(opts = {}) {
  if (state.creating) return;
  state.creating = true;
  els.newBtn.disabled = true;
  try {
    await createNoteInner(opts);
  } finally {
    state.creating = false;
    els.newBtn.disabled = false;
  }
}

async function createNoteInner({ title = "Adsız not", folder } = {}) {
  if (state.pendingRename) { try { await state.pendingRename; } catch (_) { /* yoksay */ } }
  await flushInkSave();
  if (state.currentCanvas && state.canvasDirty) {
    try { await flushCanvasSave(); } catch (_) { /* yoksay */ }
  }
  if (state.current && state.dirty) {
    try { await flushSave(); } catch (e) { toast(`Önceki değişiklikler kaydedilemedi: ${e.message}`, "error"); return; }
  }
  try {
    const payload = folder ? { title, folder } : { title };
    const data = await api.create(payload);
    await refreshTree();
    const note = data.note;
    if (note) {
      const { frontmatter, body } = parseFrontmatter(note.content || "");
      state.currentCanvas = null;
      state.canvasDirty = false;
      state.current = { path: note.path, title: note.title, frontmatter, mtime: note.mtime };
      state.savedContent = note.content || "";
      state.dirty = false;
      resetSaveConflict();
      inkMtime = null;
      state.mode = "rich";
      syncViewToggle();
      if (els.safetyNote) els.safetyNote.hidden = true;
      els.titleInput.value = note.title || title;
      editor.setBlocks(parseBlocks(body));
      els.source.value = note.content || "";
      state.lastRenderedContent = currentContent();
      showEditor();
      setHashForPath(note.path);
      renderTree();
      updateMeta();
      rebuildToc();
      syncWorksheetBar();
      setSaveStatus("saved", "Kaydedildi");
      void loadBacklinks(note.path);
      inkLoadSeq += 1;
      noteInk?.clearLocal();
      els.titleInput.focus();
      els.titleInput.select();
      toast("Yeni not oluşturuldu.", "success");
    }
  } catch (err) {
    toast(`Not oluşturulamadı: ${err.message}`, "error");
  }
}

async function confirmDelete(path, title) {
  const ok = await showConfirm({
    title: "Not silinsin mi?",
    message: `“${title}” çöp kutusuna taşınacak (vault/.trash). Dosya kalıcı olarak silinmez; isterseniz oradan geri getirebilirsiniz.`,
    confirmLabel: "Sil",
    danger: true,
  });
  if (!ok) return;
  if (state.pendingRename) { try { await state.pendingRename; } catch (_) { /* yoksay */ } }
  const isCurrent = state.current?.path === path;
  if (isCurrent && state.dirty) {
    try { await flushSave(); } catch (e) { toast(`Silmeden önce kaydedilemedi: ${e.message}`, "error"); return; }
  }
  try {
    await api.remove(path);
    replacePathInPrefs(path, null);
    await refreshTree();
    void refreshTrashCount();
    if (isCurrent) {
      state.current = null;
      state.dirty = false;
      state.savedContent = "";
      resetSaveConflict();
      inkMtime = null;
      editor.setBlocks([]);
      if (els.safetyNote) els.safetyNote.hidden = true;
      els.titleInput.value = "";
      window.history.replaceState(null, "", "#/");
      showEmptyState();
      updateChrome();
      renderTree();
    }
    toast("Not çöp kutusuna taşındı.", "success");
  } catch (err) {
    toast(`Not silinemedi: ${err.message}`, "error");
  }
}

async function handleTitleBlur() {
  if (!state.current) return;
  if (state.pendingRename) return state.pendingRename;
  const newTitle = els.titleInput.value.trim();
  if (!newTitle || newTitle === state.current.title) {
    els.titleInput.value = state.current.title;
    updateChrome();
    return;
  }
  const snapshotPath = state.current.path;
  const snapshotTitle = state.current.title;
  const run = (async () => {
    // İçerik her koşulda önce kaydedilir. Kayıt başarısızsa rename'e hiç
    // geçilmez; aksi halde eski dosya yeniden adlandırılıp yazılamayan
    // değişiklikler sessizce kaybolabilir.
    try {
      await flushSave();
    } catch (e) {
      setSaveStatus("error", "Kayıt hatası");
      toast(`Başlık değiştirilemedi; içerik kaydedilemedi: ${e.message}`, "error");
      if (state.current) {
        els.titleInput.value = state.current.title;
        updateChrome();
      }
      return;
    }
    if (!state.current || state.current.path !== snapshotPath) return;
    const contentAtRename = state.mode === "source" ? els.source.value : currentContent();
    const data = await api.rename(snapshotPath, newTitle);
    const note = data.note;
    if (!state.current || (state.current.path !== snapshotPath && state.current.path !== note.path)) return;
    const oldPath = data.oldPath || snapshotPath;
    state.current.path = note.path;
    state.current.title = note.title;
    state.current.mtime = note.mtime ?? state.current.mtime;
    els.titleInput.value = note.title;
    if (note.content) {
      const returned = note.content;
      const parsedRet = parseFrontmatter(returned);
      state.current.frontmatter = parsedRet.frontmatter;
      const nowContent = state.mode === "source" ? els.source.value : currentContent();
      const userTyped = nowContent !== contentAtRename && nowContent !== returned;
      if (!userTyped) {
        // Diskteki güncel içerikten yeniden yükle: backend'in güncellediği
        // kendine wikilinkler editörde de korunur, sonraki autosave geri yazamaz.
        state.savedContent = returned;
        state.dirty = false;
        if (state.mode === "source") els.source.value = returned;
        else editor.setBlocks(parseBlocks(parsedRet.body));
      } else {
        // Rename sırasında yazılan içerik korunur; eski ada giden kendine
        // linkler yenisiyle değiştirilir ve içerik yeni path'e flush edilir.
        const oldBase = noteBasename(snapshotPath);
        const newBase = noteBasename(note.path);
        if (state.mode === "source") {
          const userParsed = parseFrontmatter(nowContent);
          els.source.value = parsedRet.frontmatter + rewriteWikiTargets(userParsed.body, [snapshotTitle, oldBase], newBase);
        } else {
          const blks = editor.getBlocks();
          for (const b of blks) if (typeof b.text === "string") b.text = rewriteWikiTargets(b.text, [snapshotTitle, oldBase], newBase);
          editor.setBlocks(blks);
        }
        state.savedContent = returned;
        state.dirty = true;
      }
    }
    setHashForPath(note.path);
    replacePathInPrefs(oldPath, note.path);
    await refreshTree();
    updateMeta();
    rebuildToc();
    void loadBacklinks(note.path);
    if (state.dirty) {
      try { await flushSave(); } catch (e) { setSaveStatus("error", "Kayıt hatası"); }
    }
    if (data.updatedLinks > 0) toast(`Not yeniden adlandırıldı; ${data.updatedLinks} bağlantı güncellendi.`, "success");
    else if (oldPath !== note.path) toast("Not yeniden adlandırıldı.", "success");
  })();
  state.pendingRename = run;
  try {
    await run;
  } catch (err) {
    setSaveStatus("error", "Başlık değiştirilemedi");
    toast(`Başlık değiştirilemedi: ${err.message} İçerik kaydedildi; başlık yeniden denendiğinde düzelebilir.`, "error");
    updateChrome();
  } finally {
    if (state.pendingRename === run) state.pendingRename = null;
  }
}

// ---------------------------------------------------------------- Görünüm anahtarı

function syncViewToggle() {
  els.viewRich.setAttribute("aria-pressed", state.mode === "rich" ? "true" : "false");
  els.viewSource.setAttribute("aria-pressed", state.mode === "source" ? "true" : "false");
  els.viewRich.classList.toggle("is-active", state.mode === "rich");
  els.viewSource.classList.toggle("is-active", state.mode === "source");
  els.blocks.hidden = state.mode === "source";
  els.source.hidden = state.mode !== "source";
  els.sourceHint.hidden = state.mode !== "source";
}

async function switchToSource() {
  if (!state.current || state.mode === "source") return;
  editor.closeMenus();
  // Kaydedilmemiş değişiklik yoksa diskteki orijinal ham içeriği birebir göster;
  // kaynak moduna geçmek tek başına kayıt tetiklemez.
  els.source.value = state.dirty ? currentContent() : state.savedContent;
  state.mode = "source";
  state.lastRenderedContent = currentContent();
  syncViewToggle();
  updateWordCount();
  rebuildToc();
  syncWorksheetBar();
  els.source.focus();
}

async function switchToRich() {
  if (!state.current || state.mode === "rich") return;
  const full = els.source.value;
  if (els.safetyNote) els.safetyNote.hidden = true;
  const stripOneNl = (s) => String(s).replace(/\n$/, "");
  const unchanged = stripOneNl(full) === stripOneNl(state.savedContent);
  const sourceText = unchanged ? state.savedContent : full;
  const { frontmatter, body } = parseFrontmatter(sourceText);
  state.current.frontmatter = frontmatter;
  state.mode = "rich";
  editor.setBlocks(parseBlocks(body));
  syncViewToggle();
  if (unchanged) {
    state.dirty = false;
    state.lastRenderedContent = currentContent();
    setSaveStatus(state.savedContent ? "saved" : "saved", "Kaydedildi");
  } else {
    state.dirty = true;
    scheduleSave();
  }
  updateMeta();
  rebuildToc();
  syncWorksheetBar();
  editor.focusFirst();
}

// ---------------------------------------------------------------- Çöp kutusu paneli

function updateTrashBadge(count) {
  state.trashCount = count;
  if (!els.trashBadge) return;
  if (count > 0) {
    els.trashBadge.hidden = false;
    els.trashBadge.textContent = count > 99 ? "99+" : String(count);
  } else {
    els.trashBadge.hidden = true;
  }
}

async function refreshTrashCount() {
  try {
    const data = await api.trashList();
    updateTrashBadge((data.items || []).length);
    return data.items || [];
  } catch (_) {
    return [];
  }
}

function renderTrashList(items) {
  if (!els.trashList) return;
  els.trashList.textContent = "";
  if (els.trashEmptyBtn) els.trashEmptyBtn.disabled = !items.length;
  if (!items.length) {
    els.trashList.appendChild(makeEl("p", "trash-empty", "Çöp kutusu boş."));
    return;
  }
  for (const it of items) {
    const row = makeEl("div", "trash-item");
    const ic = makeEl("span", "trash-item-icon");
    ic.appendChild(icon(it.kind === "folder" ? "folder" : "file-text", 16));
    row.appendChild(ic);
    const meta = makeEl("div", "trash-item-meta");
    meta.appendChild(makeEl("span", "trash-item-name", it.displayName || it.originalName));
    const when = it.mtime ? dateFmt.format(new Date(it.mtime)) : "";
    meta.appendChild(makeEl("small", "mono", `${it.kind === "folder" ? "Klasör" : "Not"}${when ? ` · ${when}` : ""}`));
    row.appendChild(meta);
    const restoreBtn = makeEl("button", "mini-btn", "Geri yükle");
    restoreBtn.type = "button";
    restoreBtn.addEventListener("click", async () => {
      try {
        const res = await api.trashRestore(it.name);
        await refreshTree();
        const nextItems = await refreshTrashCount();
        renderTrashList(nextItems);
        toast(`“${it.displayName || it.originalName}” geri yüklendi.`, "success");
        if (res.kind === "note" && res.targetPath) {
          closeTrashModal();
          void openNote(res.targetPath);
        } else if (res.kind === "canvas" && res.targetPath) {
          closeTrashModal();
          void openCanvas(res.targetPath);
        }
      } catch (err) {
        toast(`Geri yüklenemedi: ${err.message}`, "error");
      }
    });
    const delBtn = makeEl("button", "icon-btn trash-purge-btn", null);
    delBtn.type = "button";
    delBtn.title = "Kalıcı olarak sil";
    delBtn.setAttribute("aria-label", `"${it.displayName || it.originalName}" öğesini kalıcı sil`);
    delBtn.appendChild(icon("trash", 15));
    delBtn.addEventListener("click", async () => {
      const ok = await showConfirm({
        title: "Kalıcı olarak silinsin mi?",
        message: `“${it.displayName || it.originalName}” kalıcı olarak silinecek ve geri getirilemeyecek.`,
        confirmLabel: "Kalıcı sil",
        danger: true,
      });
      if (!ok) return;
      try {
        await api.trashPurge(it.name);
        const nextItems = await refreshTrashCount();
        renderTrashList(nextItems);
        toast("Kalıcı olarak silindi.", "success");
      } catch (err) {
        toast(`Silinemedi: ${err.message}`, "error");
      }
    });
    row.appendChild(restoreBtn);
    row.appendChild(delBtn);
    els.trashList.appendChild(row);
  }
}

async function openTrashModal() {
  if (!els.trashModal) return;
  els.trashModal.hidden = false;
  els.trashList.textContent = "";
  els.trashList.appendChild(makeEl("p", "trash-empty", "Yükleniyor…"));
  const items = await refreshTrashCount();
  renderTrashList(items);
  els.trashClose?.focus();
}

function closeTrashModal() {
  if (!els.trashModal || els.trashModal.hidden) return;
  els.trashModal.hidden = true;
}

els.trashBtn?.addEventListener("click", () => { void openTrashModal(); });
els.trashClose?.addEventListener("click", closeTrashModal);
els.trashModal?.addEventListener("click", (e) => { if (e.target === els.trashModal) closeTrashModal(); });
els.trashEmptyBtn?.addEventListener("click", async () => {
  const ok = await showConfirm({
    title: "Çöp kutusu boşaltılsın mı?",
    message: "Çöp kutusundaki tüm notlar ve klasörler kalıcı olarak silinecek. Bu işlem geri alınamaz.",
    confirmLabel: "Tümünü sil",
    danger: true,
  });
  if (!ok) return;
  try {
    await api.trashPurge(null);
    updateTrashBadge(0);
    renderTrashList([]);
    toast("Çöp kutusu boşaltıldı.", "success");
  } catch (err) {
    toast(`Çöp kutusu boşaltılamadı: ${err.message}`, "error");
  }
});

// ---------------------------------------------------------------- Piksel Dostlar

const pets = createPets({
  onChange(cfg) {
    pushPrefsPatch({ pets: cfg });
  },
});

function renderPetsPanel() {
  if (!els.petsPanel || !els.petsGrid) return;
  const cfg = pets.getConfig();
  if (els.petsEnabled) els.petsEnabled.checked = cfg.enabled;
  if (els.petsBtn) els.petsBtn.classList.toggle("is-pets-on", cfg.enabled);
  if (els.petsBallBtn) els.petsBallBtn.disabled = !cfg.enabled;
  els.petsPanel.querySelectorAll("[data-pet-scale]").forEach((btn) => {
    btn.classList.toggle("is-active", Number(btn.dataset.petScale) === cfg.scale);
  });
  els.petsGrid.textContent = "";
  for (const def of pets.defs) {
    const selected = cfg.enabled && cfg.active.includes(def.id);
    const card = makeEl("button", `pet-card${selected ? " is-selected" : ""}`);
    card.type = "button";
    card.setAttribute("aria-pressed", selected ? "true" : "false");
    const cv = document.createElement("canvas");
    cv.className = "pet-card-canvas";
    drawPetSprite(cv, def, "idle", 3, false);
    card.appendChild(cv);
    card.appendChild(makeEl("span", "pet-card-name", def.name));
    card.addEventListener("click", () => {
      pets.togglePet(def.id);
      renderPetsPanel();
    });
    els.petsGrid.appendChild(card);
  }
}

function togglePetsPanel(force) {
  if (!els.petsPanel || !els.petsBtn) return;
  const open = force !== undefined ? !!force : els.petsPanel.hidden;
  els.petsPanel.hidden = !open;
  els.petsBtn.setAttribute("aria-expanded", open ? "true" : "false");
  if (open) {
    renderPetsPanel();
    const rect = els.petsBtn.getBoundingClientRect();
    const w = Math.min(310, window.innerWidth - 16);
    const left = Math.max(8, Math.min(rect.right - w, window.innerWidth - w - 8));
    els.petsPanel.style.left = `${left}px`;
    els.petsPanel.style.top = `${rect.bottom + 8}px`;
    els.petsPanel.style.width = `${w}px`;
  }
}

els.petsBtn?.addEventListener("click", (e) => {
  e.stopPropagation();
  togglePetsPanel();
});
els.petsEnabled?.addEventListener("change", () => {
  pets.setEnabled(els.petsEnabled.checked);
  renderPetsPanel();
});
els.petsPanel?.addEventListener("click", (e) => {
  const scaleBtn = e.target.closest("[data-pet-scale]");
  if (scaleBtn) {
    pets.setScale(Number(scaleBtn.dataset.petScale));
    renderPetsPanel();
  }
});
els.petsBallBtn?.addEventListener("click", () => {
  pets.throwBall();
  togglePetsPanel(false);
});
document.addEventListener("pointerdown", (e) => {
  if (!els.petsPanel || els.petsPanel.hidden) return;
  if (els.petsPanel.contains(e.target) || els.petsBtn?.contains(e.target)) return;
  togglePetsPanel(false);
});
renderPetsPanel();

// ---------------------------------------------------------------- Komut Paleti (Ctrl+K)

let cmdItems = [];
let cmdActive = 0;
let cmdTimer = null;
let cmdSeq = 0;
let cmdAbortCtrl = null;

if (els.cmdInput) {
  els.cmdInput.setAttribute("role", "combobox");
  els.cmdInput.setAttribute("aria-autocomplete", "list");
  els.cmdInput.setAttribute("aria-controls", "cmd-results");
  els.cmdInput.setAttribute("aria-expanded", "false");
  els.cmdInput.removeAttribute("aria-activedescendant");
}

function getQuickCommands(q) {
  const all = [
    { kind: "cmd", id: "open-features", label: "Özellikler ve Modüller (Aç / Kapat)", iconName: "sliders", hint: "Ctrl+,", keys: "ozellikler moduller ayarlar ac kapat profil sade minimal trading kartlar fsrs", run: () => { featuresModal.open(); } },
    { kind: "cmd", id: "new-note", label: "Yeni not oluştur", iconName: "plus", hint: "Eylem", keys: "yeni not olustur ekle", run: () => { void createNote({}); } },
    { kind: "cmd", id: "switch-vault", label: "Kasa / Proje değiştir (Obsidian kasası ekle)", iconName: "folder", hint: "Kasalar", keys: "kasa vault proje degistir yeni kasa obsidian klasor", run: () => { void openVaultModal(); } },
    ...(isFeatureEnabled("journal") ? [
      { kind: "cmd", id: "journal-today", label: "Bugünün günlüğünü aç", iconName: "calendar", hint: "Günlük", keys: "gunluk journal bugun tarih arsiv", run: () => { void openTodayJournal(); } },
      { kind: "cmd", id: "journal-tomorrow-leave", label: "Yarına not veya görev bırak", iconName: "arrow-right", hint: "Günlük", keys: "gunluk yarin not gorev birak tomorrow todo", run: () => { void focusTomorrowComposer(); } },
      { kind: "cmd", id: "journal-tomorrow-open", label: "Yarının günlüğünü aç", iconName: "calendar", hint: "Günlük", keys: "gunluk yarin ac tomorrow sayfa", run: () => { void openTomorrowJournal(); } },
      { kind: "cmd", id: "journal-settings", label: "Günlük ayarları ve arşivi", iconName: "sliders", hint: "Günlük", keys: "gunluk ayar sablon arsiv", run: () => { void openJournalModal(); } },
    ] : []),
    ...(isFeatureEnabled("canvasAndGraph") ? [
      { kind: "cmd", id: "new-canvas", label: "Yeni görsel harita (.canvas) oluştur", iconName: "map", hint: "Harita", keys: "gorsel harita canvas zihin haritasi tuval", run: () => { void createCanvasFlow(); } },
      { kind: "cmd", id: "open-graph", label: "Not bağlantı haritasını aç", iconName: "network", hint: "Harita", keys: "baglanti haritasi graph ag wikilink", run: () => { void graphModal?.open(); } },
    ] : []),
    ...(isFeatureEnabled("activityHeatmap") ? [
      { kind: "cmd", id: "activity-heatmap", label: "Aktivite Isı Haritası & Yazma Serisi", iconName: "activity", hint: "İstatistik", keys: "aktivite isi haritasi heatmap seri streak yazma istatistik", run: () => { void activityModal.open(); } },
    ] : []),
    ...(isFeatureEnabled("todosCenter") ? [
      { kind: "cmd", id: "all-todos", label: "Tüm Açık Görevler", iconName: "check-circle", hint: "Görevler", keys: "tum acik gorevler todo checklist yapilacaklar kasa", run: () => { void todosDrawer.open(); } },
    ] : []),
    ...(isFeatureEnabled("versionHistory") && state.current && !state.currentCanvas ? [{ kind: "cmd", id: "note-history", label: "Not Sürüm Geçmişi", iconName: "history", hint: "Diff", keys: "surum gecmisi history diff snapshot geri yukle", run: () => { void historyModal.open(state.current.path, { currentContent: currentContent(), title: state.current.title }); } }] : []),
    ...(isFeatureEnabled("vaultAudit") ? [
      { kind: "cmd", id: "vault-audit", label: "Kasa Sağlık & Tekilleştirme Denetimi", iconName: "shield", hint: "Denetim", keys: "kasa saglik denetim audit yetim kirik mukerrer sha256 tekillestirme", run: () => { void auditModal.open(); } },
    ] : []),
    ...(isFeatureEnabled("splitAndHover") ? [
      { kind: "cmd", id: "split-pane-open", label: "Yan Yana Referans Not Aç", iconName: "columns", hint: "Alt+Tık", keys: "yan yana referans split pane karsilastir cift pencere", run: () => { openNotePicker((p) => { void openSplit(p); }); } },
    ] : []),
    ...(isFeatureEnabled("flashcardBridge") ? [
      { kind: "cmd", id: "fsrs-warmup", label: "Kartlar: FSRS-6 Günlük Isınma", iconName: "cards", hint: "Blok 1A", keys: "kartlar fsrs isinma warmup tekrar flashcard blok 1a", run: () => { fsrsWarmupDrawer.open("study"); } },
      { kind: "cmd", id: "fsrs-manage", label: "Kartlar: Kartlarımı Yönet (Ekle / Düzenle / Sil)", iconName: "cards", hint: "Yönet", keys: "kartlar yonetim liste ekle duzenle sil askiya al flashcard deste", run: () => { fsrsWarmupDrawer.openManage(); } },
      { kind: "cmd", id: "fsrs-send", label: "Kartlar: Seçili Metinden Fiş Yap", iconName: "cards", hint: "Fiş", keys: "kartlar fis yap flashcard secili metin cloze gonder", run: () => { const sel = editor.getSelectedOrActiveText(); flashcardModal.open({ selectedText: sel.selectedText, fullLine: sel.fullLine, notePath: state.current?.path || "", noteTitle: state.current?.title || "" }); } },
      { kind: "cmd", id: "kokoro-speak", label: "Kokoro-82M ile Seslendir", iconName: "mic", hint: "Alt+R", keys: "kokoro seslendir tts dinle oku telaffuz ses", run: () => { const sel = editor.getSelectedOrActiveText(); const txt = (sel.selectedText || sel.fullLine || "").trim(); if (txt) void kokoroPlayer.speak(txt); else toast("Seslendirilecek metin seçin veya bir bloğa odaklanın.", "warn"); } },
    ] : []),
    ...(isFeatureEnabled("studyLab") ? [
      { kind: "cmd", id: "dictation-diff", label: "Dikte Kıyasla (Diff)", iconName: "code", hint: "Dikte", keys: "dikte kiyasla diff transkript hata karsilastir", run: () => { dictationDiffModal.open(); } },
    ] : []),
    ...(state.current && !state.currentCanvas ? [{ kind: "cmd", id: "toggle-all-details", label: "Tüm Açılır Bölümleri (<details>) Aç / Kapat", iconName: "chevron-down", hint: "Toggle", keys: "tum acilir bolumler details cevap anahtari ac kapat genislet daralt", run: () => { const next = !editor.getWorksheetInfo().allDetailsOpen; editor.toggleAllDetails(next); worksheetBar.setDetailsExpanded(next); syncWorksheetBar(); } }] : []),
    { kind: "cmd", id: "print-pdf", label: "Sayfayı Yazdır / PDF Kaydet", iconName: "download", hint: "Yazdır", keys: "yazdir pdf kaydet print disa aktar", run: () => { window.print(); } },
    ...(isFeatureEnabled("drawingAndInk") ? [
      { kind: "cmd", id: "add-drawing", label: "Çizim tahtasını aç (Excalidraw)", iconName: "pen-tool", hint: "/çizim", keys: "cizim excalidraw eskiz kalem tahta draw whiteboard", run: () => { drawingModal?.openNew({ afterBlockId: editor.getActiveBlockId() }); } },
    ] : []),
    ...(isFeatureEnabled("audioRecorder") ? [
      { kind: "cmd", id: "record-audio", label: "Ses kaydı başlat / kayıtlı sesler", iconName: "mic", hint: "/ses", keys: "ses kayit mikrofon audio voice speaking record", run: () => { audioRecorder?.open({ afterBlockId: state.current ? editor.getActiveBlockId() : null, tab: "record" }); } },
    ] : []),
    ...(isFeatureEnabled("database") && isFeatureEnabled("tradingPack") ? [
      { kind: "cmd", id: "add-trading", label: "Trading Journal şablonu ekle (Tablo + Galeri)", iconName: "database", hint: "/trading", keys: "trading trade journal forex rr pnl galeri sablon tablo", run: () => { void insertOrCreateDatabase("trading"); } },
    ] : []),
    ...(isFeatureEnabled("database") ? [
      { kind: "cmd", id: "add-database", label: "Veritabanı bloğu ekle (Tablo + Galeri)", iconName: "database", hint: "/veritabanı", keys: "veritabani database notion tablo galeri", run: () => { void insertOrCreateDatabase("empty"); } },
    ] : []),
    { kind: "cmd", id: "toggle-wide", label: "Geniş sayfa modunu aç / kapat", iconName: "maximize", hint: "geniş", keys: "genis sayfa wide full width tam genislik", run: () => { applyWidePage(!isWidePageEnabled(), { persist: true }); } },
    ...(state.current ? [
      { kind: "cmd", id: "dup-note", label: "Bu notu çoğalt", iconName: "copy", hint: "kopyala", keys: "cogalt kopyala duplicate not", run: () => { void duplicateNoteFlow(state.current.path, state.current.title, { asTemplate: false }); } },
      { kind: "cmd", id: "dup-template", label: "Şablon olarak çoğalt (tablo satırlarını sıfırla)", iconName: "copy", hint: "şablon", keys: "sablon template cogalt bos ay", run: () => { void duplicateNoteFlow(state.current.path, state.current.title, { asTemplate: true }); } },
    ] : []),
    ...(isFeatureEnabled("drawingAndInk") && state.current ? [{ kind: "cmd", id: "toggle-note-ink", label: noteInk?.isActive() ? "Not üstü çizimi kapat" : "Doğrudan notun üstüne çiz", iconName: "edit", hint: "Sayfa", keys: "ustune ciz kalem fosforlu not ustu eskiz", run: () => { noteInk?.setActive(!noteInk.isActive()); } }] : []),
    { kind: "cmd", id: "new-folder", label: "Yeni klasör oluştur", iconName: "folder-plus", hint: "Eylem", keys: "yeni klasor dizin olustur", run: () => { void promptCreateFolder(); } },
    { kind: "cmd", id: "focus-mode", label: "Odak modunu aç / kapat", iconName: "panel-left", hint: "Ctrl+\\", keys: "odak focus kenar cubugu gizle", run: () => setFocusMode(!els.app?.classList.contains("is-focus-mode")) },
    { kind: "cmd", id: "toggle-view", label: state.mode === "rich" ? "Markdown kaynağına geç" : "Zengin görünüme geç", iconName: "code", hint: "Görünüm", keys: "markdown kaynak zengin gorunum", run: () => { if (state.mode === "rich") void switchToSource(); else void switchToRich(); } },
    { kind: "cmd", id: "open-trash", label: `Çöp kutusunu aç${state.trashCount ? ` (${state.trashCount})` : ""}`, iconName: "trash", hint: "Arşiv", keys: "cop kutusu trash silinen geri yukle", run: () => { void openTrashModal(); } },
    ...(isFeatureEnabled("pets") ? [
      { kind: "cmd", id: "toggle-pets", label: pets.getConfig().enabled ? "Piksel dostları kapat" : "Piksel dostları aç", iconName: "paw", hint: "Eğlence", keys: "piksel dost hayvan kedi kopek pet ac kapat", run: () => { pets.setEnabled(!pets.getConfig().enabled); renderPetsPanel(); } },
      { kind: "cmd", id: "throw-ball", label: "Piksel dostlara top at", iconName: "sparkles", hint: "Eğlence", keys: "top at oyun piksel hayvan kedi kopek", run: () => { if (!pets.getConfig().enabled) { pets.setEnabled(true); renderPetsPanel(); } pets.throwBall(); } },
    ] : []),
    { kind: "cmd", id: "custom-bg", label: "Özel arka plan görseli seç", iconName: "image", hint: "Görünüm", keys: "ozel arka plan duvar kagidi wallpaper resim gorsel", run: () => { els.bgFileInput?.click(); } },
    ...(bgState.kind !== "none" ? [{ kind: "cmd", id: "clear-bg", label: "Özel arka planı kaldır", iconName: "x", hint: "Görünüm", keys: "arka plan kaldir sil sifirla wallpaper", run: () => { void clearCustomBg(); } }] : []),
    ...THEMES.map((t) => ({
      kind: "cmd",
      id: `theme-${t.id}`,
      label: `Tema: ${t.label}`,
      iconName: t.group === "dark" ? "moon" : "sun",
      hint: t.group === "dark" ? "Koyu tema" : "Açık tema",
      keys: `tema ${t.label} ${t.keys}`,
      run: () => { setTheme(t.id); renderThemePanel(); },
    })),
  ];
  const needle = foldTr(q);
  if (!needle) return all.slice(0, 5);
  return all.filter((c) => foldTr(`${c.label} ${c.keys}`).includes(needle));
}

function renderCommandResults() {
  if (!els.cmdResults) return;
  els.cmdResults.textContent = "";
  if (!cmdItems.length) {
    els.cmdInput?.removeAttribute("aria-activedescendant");
    els.cmdResults.appendChild(makeEl("p", "cmd-empty", "Eşleşen not veya komut bulunamadı."));
    return;
  }
  cmdActive = Math.min(Math.max(0, cmdActive), cmdItems.length - 1);
  let lastGroup = "";
  cmdItems.forEach((item, idx) => {
    if (item.group !== lastGroup) {
      lastGroup = item.group;
      els.cmdResults.appendChild(makeEl("div", "cmd-group-label mono", lastGroup));
    }
    const btn = makeEl("button", `cmd-item${idx === cmdActive ? " is-selected" : ""}`);
    btn.type = "button";
    btn.id = `cmd-opt-${idx}`;
    btn.dataset.cmdIdx = String(idx);
    btn.setAttribute("role", "option");
    btn.setAttribute("aria-selected", idx === cmdActive ? "true" : "false");
    const ic = makeEl("span", "cmd-item-icon");
    ic.appendChild(icon(item.iconName || "file-text", 16));
    btn.appendChild(ic);
    const main = makeEl("span", "cmd-item-main");
    main.appendChild(makeEl("span", "cmd-item-label", item.label));
    if (item.sub) main.appendChild(makeEl("small", "cmd-item-sub", item.sub));
    btn.appendChild(main);
    if (item.hint) btn.appendChild(makeEl("span", "cmd-item-hint mono", item.hint));
    btn.addEventListener("mouseenter", () => {
      cmdActive = idx;
      syncCmdSelection(false);
    });
    btn.addEventListener("click", () => executeCommandItem(idx));
    els.cmdResults.appendChild(btn);
  });
  els.cmdInput?.setAttribute("aria-activedescendant", `cmd-opt-${cmdActive}`);
}

function syncCmdSelection(scroll = true) {
  els.cmdResults?.querySelectorAll(".cmd-item").forEach((n) => {
    const active = Number(n.dataset.cmdIdx) === cmdActive;
    n.classList.toggle("is-selected", active);
    n.setAttribute("aria-selected", active ? "true" : "false");
    if (active && scroll) n.scrollIntoView({ block: "nearest" });
  });
  if (cmdItems.length && cmdActive >= 0 && cmdActive < cmdItems.length) {
    els.cmdInput?.setAttribute("aria-activedescendant", `cmd-opt-${cmdActive}`);
  } else {
    els.cmdInput?.removeAttribute("aria-activedescendant");
  }
}

function executeCommandItem(idx) {
  const item = cmdItems[idx];
  if (!item) return;
  closeCommandPalette();
  if (item.kind === "note") void openNote(item.path);
  else if (item.run) item.run();
}

async function queryCommandPalette(q) {
  const seq = ++cmdSeq;
  if (cmdAbortCtrl) {
    try { cmdAbortCtrl.abort(); } catch (_) { /* yoksay */ }
  }
  const ctrl = typeof AbortController === "function" ? new AbortController() : null;
  cmdAbortCtrl = ctrl;
  const cmds = getQuickCommands(q).map((c) => ({ ...c, group: "HIZLI EYLEMLER" }));
  let noteHits = [];
  try {
    const data = await api.search(q, ctrl ? { signal: ctrl.signal } : {});
    if (seq !== cmdSeq || ctrl?.signal?.aborted) return;
    noteHits = (data.results || []).slice(0, 12).map((r) => ({
      kind: "note",
      group: q.trim() ? "NOTLAR VE İÇERİK" : "SON DÜZENLENEN NOTLAR",
      path: r.path,
      label: r.title,
      sub: r.snippet || r.path,
      hint: r.matchType === "content" ? "İçerik" : r.matchType === "heading" ? "Başlık" : r.matchType === "tag" ? "Etiket" : r.path,
      iconName: "file-text",
    }));
  } catch (_) {
    if (seq !== cmdSeq || ctrl?.signal?.aborted) return;
  } finally {
    if (cmdAbortCtrl === ctrl) cmdAbortCtrl = null;
  }
  cmdItems = [...noteHits, ...cmds];
  cmdActive = 0;
  renderCommandResults();
}

function openCommandPalette(initialQuery = "") {
  if (!els.cmdModal) return;
  els.cmdModal.hidden = false;
  els.cmdInput.setAttribute("aria-expanded", "true");
  els.cmdInput.removeAttribute("aria-activedescendant");
  els.cmdInput.value = initialQuery;
  els.cmdInput.focus();
  els.cmdInput.select();
  void queryCommandPalette(initialQuery);
}

function closeCommandPalette() {
  if (!els.cmdModal || els.cmdModal.hidden) return;
  els.cmdModal.hidden = true;
  els.cmdInput?.setAttribute("aria-expanded", "false");
  els.cmdInput?.removeAttribute("aria-activedescendant");
  clearTimeout(cmdTimer);
  cmdSeq += 1;
  if (cmdAbortCtrl) {
    try { cmdAbortCtrl.abort(); } catch (_) { /* yoksay */ }
    cmdAbortCtrl = null;
  }
}

els.cmdModal?.addEventListener("click", (e) => { if (e.target === els.cmdModal) closeCommandPalette(); });
els.cmdInput?.addEventListener("input", () => {
  clearTimeout(cmdTimer);
  const val = els.cmdInput.value;
  cmdTimer = setTimeout(() => { void queryCommandPalette(val); }, 90);
});
els.cmdInput?.addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown") {
    e.preventDefault();
    if (cmdItems.length) { cmdActive = (cmdActive + 1) % cmdItems.length; syncCmdSelection(true); }
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    if (cmdItems.length) { cmdActive = (cmdActive - 1 + cmdItems.length) % cmdItems.length; syncCmdSelection(true); }
  } else if (e.key === "Enter") {
    e.preventDefault();
    executeCommandItem(cmdActive);
  }
});

// ---------------------------------------------------------------- Günlük (Journal)

function getJournalFolder() {
  return (state.journal.folder || "Günlük").trim() || "Günlük";
}

function getExpectedTodayJournalPath() {
  return `${getJournalFolder()}/${localDateKey()}.md`;
}

function getExpectedTomorrowJournalPath() {
  const tomorrowKey = state.journalTomorrow?.date || addDaysDateKey(localDateKey(), 1);
  return `${getJournalFolder()}/${tomorrowKey}.md`;
}

function isTodayJournalPath(notePath) {
  if (!notePath || !state.journal.enabled) return false;
  const expected = getExpectedTodayJournalPath();
  if (foldTr(notePath) === foldTr(expected)) return true;
  return !!(state.journalTodayEntry && foldTr(notePath) === foldTr(state.journalTodayEntry.path));
}

function isTomorrowJournalPath(notePath) {
  if (!notePath || !state.journal.enabled) return false;
  const expected = getExpectedTomorrowJournalPath();
  if (foldTr(notePath) === foldTr(expected)) return true;
  return !!(state.journalTomorrow?.path && foldTr(notePath) === foldTr(state.journalTomorrow.path));
}

function syncJournalUi() {
  const today = new Date();
  state.journalTodayKey = localDateKey(today);
  if (els.journalTodayBadge) {
    els.journalTodayBadge.textContent = shortDayFmt.format(today);
  }
  if (els.journalTodayBtn) {
    els.journalTodayBtn.hidden = !isFeatureEnabled("journal") || !state.journal.enabled;
  }
  if (els.journalSettingsBtn) {
    els.journalSettingsBtn.hidden = !isFeatureEnabled("journal");
  }
  syncSidebarQuickContainers();
  if (els.journalTodayLabel) {
    els.journalTodayLabel.textContent = fullDayFmt.format(today);
  }
  if (els.journalEnabled) els.journalEnabled.checked = !!state.journal.enabled;
  if (els.journalAutoOpen) els.journalAutoOpen.checked = !!state.journal.autoOpenOnStart;
  if (els.journalAutoRollover) els.journalAutoRollover.checked = !!state.journal.autoRollover;
  if (els.journalFolder) els.journalFolder.value = state.journal.folder || "Günlük";
  if (els.journalTemplate) els.journalTemplate.value = state.journal.template ?? "";
}

function setJournalTomorrowKind(kind) {
  state.journalTomorrowKind = kind === "note" ? "note" : "todo";
  const isTodo = state.journalTomorrowKind === "todo";
  els.jtKindTodo?.classList.toggle("is-active", isTodo);
  els.jtKindTodo?.setAttribute("aria-pressed", isTodo ? "true" : "false");
  els.jtKindNote?.classList.toggle("is-active", !isTodo);
  els.jtKindNote?.setAttribute("aria-pressed", !isTodo ? "true" : "false");
  if (els.jtInput) {
    els.jtInput.placeholder = isTodo
      ? "Yarın yapılacak bir görev yaz ve Enter'a bas…"
      : "Yarın için bir not veya hatırlatma yaz…";
  }
}

function getPendingTodosInCurrentNote() {
  if (!state.current || !isTodayJournalPath(state.current.path)) return [];
  const rawBody = state.mode === "source"
    ? parseFrontmatter(els.source.value || "").body
    : editor.serializeBody();
  const lines = String(rawBody || "").replace(/\r\n/g, "\n").split("\n");
  const existing = new Set((state.journalTomorrow?.items || []).map((it) => foldTr(it.text)));
  const seen = new Set();
  const pending = [];
  let inFence = false;
  for (const line of lines) {
    if (/^\s{0,3}(`{3,}|~{3,})/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = line.match(/^\s*[-*+]\s+\[\s\]\s+(.+?)\s*$/);
    if (!m) continue;
    const text = m[1].trim();
    if (!text) continue;
    const key = foldTr(text);
    if (existing.has(key) || seen.has(key)) continue;
    seen.add(key);
    pending.push({ kind: "todo", text });
  }
  return pending;
}

function updateJournalCarryButton() {
  if (!els.jtCarryBtn || !els.jtCarryLabel) return;
  if (!state.current || !isTodayJournalPath(state.current.path)) {
    els.jtCarryBtn.hidden = true;
    return;
  }
  const pending = getPendingTodosInCurrentNote();
  if (!pending.length) {
    els.jtCarryBtn.hidden = true;
    return;
  }
  els.jtCarryLabel.textContent = `Eksik görevleri aktar (${pending.length})`;
  els.jtCarryBtn.hidden = false;
}

let jtBusy = false;
let jtEditingIndex = -1;

function renderJournalTomorrowCard() {
  if (!els.journalTomorrowCard) return;
  const showCard = !!(state.journal.enabled && state.current && !state.currentCanvas && isTodayJournalPath(state.current.path));
  els.journalTomorrowCard.hidden = !showCard;
  if (!showCard) return;

  const tomorrowKey = state.journalTomorrow?.date || addDaysDateKey(localDateKey(), 1);
  const tomorrowTitle = state.journalTomorrow?.title || fullDayFmt.format(dateFromKey(tomorrowKey));
  const items = state.journalTomorrow?.items || [];

  if (els.jtDateLabel) {
    els.jtDateLabel.textContent = `${tomorrowTitle} · ${tomorrowKey}`;
  }
  if (els.jtCountPill) {
    els.jtCountPill.hidden = items.length === 0;
    els.jtCountPill.textContent = String(items.length);
  }
  setJournalTomorrowKind(state.journalTomorrowKind);
  updateJournalCarryButton();

  if (els.jtEmpty) {
    els.jtEmpty.hidden = items.length > 0;
  }
  if (!els.jtList) return;
  els.jtList.hidden = items.length === 0;
  els.jtList.textContent = "";

  for (const item of items) {
    const li = makeEl("li", `jt-item jt-item-${item.kind}${item.checked ? " is-done" : ""}`);

    if (item.kind === "todo") {
      const checkBtn = makeEl("button", `jt-check${item.checked ? " is-checked" : ""}`);
      checkBtn.type = "button";
      checkBtn.setAttribute("aria-label", item.checked ? "Görevi tamamlanmadı işaretle" : "Görevi tamamlandı işaretle");
      checkBtn.setAttribute("aria-pressed", item.checked ? "true" : "false");
      if (item.checked) checkBtn.appendChild(icon("check", 12));
      checkBtn.addEventListener("click", () => {
        void mutateTomorrowItem("update", { index: item.index, checked: !item.checked });
      });
      li.appendChild(checkBtn);
    } else {
      const bulletBtn = makeEl("button", "jt-bullet");
      bulletBtn.type = "button";
      bulletBtn.title = "Göreve çevir";
      bulletBtn.setAttribute("aria-label", "Notu göreve çevir");
      bulletBtn.appendChild(makeEl("span", "jt-bullet-dot"));
      bulletBtn.addEventListener("click", () => {
        void mutateTomorrowItem("update", { index: item.index, kind: "todo" });
      });
      li.appendChild(bulletBtn);
    }

    if (jtEditingIndex === item.index) {
      const editInput = makeEl("input", "jt-edit-input");
      editInput.type = "text";
      editInput.value = item.text;
      editInput.maxLength = 500;
      let committed = false;
      const finish = (save) => {
        if (committed) return;
        committed = true;
        jtEditingIndex = -1;
        const nextVal = editInput.value.trim();
        if (save && nextVal && nextVal !== item.text) {
          void mutateTomorrowItem("update", { index: item.index, text: nextVal });
        } else {
          renderJournalTomorrowCard();
        }
      };
      editInput.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") { ev.preventDefault(); finish(true); }
        else if (ev.key === "Escape") { ev.preventDefault(); finish(false); }
      });
      editInput.addEventListener("blur", () => finish(true));
      li.appendChild(editInput);
      requestAnimationFrame(() => { editInput.focus(); editInput.select(); });
    } else {
      const textSpan = makeEl("span", "jt-text", item.text);
      textSpan.title = "Düzenlemek için çift tıkla";
      textSpan.addEventListener("dblclick", () => {
        jtEditingIndex = item.index;
        renderJournalTomorrowCard();
      });
      li.appendChild(textSpan);
    }

    const actions = makeEl("div", "jt-item-actions");
    const switchBtn = makeEl("button", "jt-item-btn");
    switchBtn.type = "button";
    switchBtn.title = item.kind === "todo" ? "Nota çevir" : "Göreve çevir";
    switchBtn.setAttribute("aria-label", switchBtn.title);
    switchBtn.appendChild(icon(item.kind === "todo" ? "list" : "check-square", 13));
    switchBtn.addEventListener("click", () => {
      void mutateTomorrowItem("update", {
        index: item.index,
        kind: item.kind === "todo" ? "note" : "todo",
      });
    });
    actions.appendChild(switchBtn);

    const editBtn = makeEl("button", "jt-item-btn");
    editBtn.type = "button";
    editBtn.title = "Düzenle";
    editBtn.setAttribute("aria-label", "Maddeyi düzenle");
    editBtn.appendChild(icon("edit", 13));
    editBtn.addEventListener("click", () => {
      jtEditingIndex = item.index;
      renderJournalTomorrowCard();
    });
    actions.appendChild(editBtn);

    const delBtn = makeEl("button", "jt-item-btn jt-item-del");
    delBtn.type = "button";
    delBtn.title = "Kaldır";
    delBtn.setAttribute("aria-label", "Maddeyi kaldır");
    delBtn.appendChild(icon("x", 13));
    delBtn.addEventListener("click", () => {
      void mutateTomorrowItem("delete", { index: item.index });
    });
    actions.appendChild(delBtn);

    li.appendChild(actions);
    els.jtList.appendChild(li);
  }
}

function syncJournalPagePanels() {
  const isToday = !!(state.journal.enabled && state.current && !state.currentCanvas && isTodayJournalPath(state.current.path));
  const isTomorrow = !!(state.journal.enabled && state.current && !state.currentCanvas && isTomorrowJournalPath(state.current.path));

  if (els.journalFutureBanner) {
    els.journalFutureBanner.hidden = !isTomorrow;
    if (isTomorrow && els.journalFutureBannerText) {
      const tomorrowKey = state.journalTomorrow?.date || addDaysDateKey(localDateKey(), 1);
      const tomorrowTitle = state.journalTomorrow?.title || fullDayFmt.format(dateFromKey(tomorrowKey));
      els.journalFutureBannerText.textContent = `Yarının günlük sayfasındasın (${tomorrowTitle}). Bugün yarına bıraktığın görev ve notlar burada toplanır.`;
    }
  }

  renderJournalTomorrowCard();
  if (isToday) {
    void refreshJournalTomorrow();
  }
}

async function refreshJournalTomorrow() {
  if (!state.journal.enabled) return;
  try {
    const res = await api.journalTomorrow();
    if (res?.tomorrow) {
      state.journalTomorrow = res.tomorrow;
      renderJournalSidebar();
      renderJournalTomorrowCard();
    }
  } catch (_) { /* yoksay */ }
}

async function mutateTomorrowItem(action, payload) {
  if (jtBusy) return;
  jtBusy = true;
  try {
    let res = null;
    if (action === "add") {
      res = await api.journalTomorrowAdd(payload);
    } else if (action === "update") {
      res = await api.journalTomorrowUpdate(payload);
    } else if (action === "delete") {
      res = await api.journalTomorrowDelete(payload.index, payload.date);
    }
    if (res?.tomorrow) {
      state.journalTomorrow = res.tomorrow;
      if (res.created) {
        await refreshTree();
        await refreshJournalSidebar();
      } else {
        renderJournalSidebar();
        renderJournalTomorrowCard();
      }
    }
  } catch (err) {
    toast(`Yarına not güncellenemedi: ${err.message}`, "error");
  } finally {
    jtBusy = false;
  }
}

async function openTomorrowJournal() {
  const tomorrowKey = state.journalTomorrow?.date || addDaysDateKey(localDateKey(), 1);
  await openTodayJournal({ date: tomorrowKey });
}

async function focusTomorrowComposer() {
  if (!state.journal.enabled) return;
  if (!state.current || state.currentCanvas || !isTodayJournalPath(state.current.path)) {
    await openTodayJournal();
  }
  syncJournalPagePanels();
  if (window.innerWidth <= 900) setSidebarOpen(false);
  requestAnimationFrame(() => {
    els.journalTomorrowCard?.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "nearest" });
    els.jtInput?.focus();
  });
}

function renderJournalSidebar() {
  if (!els.journalTodayBox || !els.journalArchiveBox) return;
  if (!state.journal.enabled) {
    els.journalTodayBox.hidden = true;
    els.journalArchiveBox.hidden = true;
    return;
  }

  const q = foldTr(els.search?.value || "");
  const todayKey = localDateKey();
  const todayEntry = state.journalTodayEntry;
  const todayLabel = todayEntry?.title || fullDayFmt.format(new Date());
  const isTodayActive = !!(state.current && !state.currentCanvas && isTodayJournalPath(state.current.path));

  // 1) Üstte ayrı "Bugünün Günlüğü" kutusu
  els.journalTodayBox.hidden = false;
  els.journalTodayBox.textContent = "";
  const head = makeEl("div", "journal-box-head");
  head.appendChild(makeEl("span", "tree-section-head mono", "BUGÜNÜN GÜNLÜĞÜ"));
  head.appendChild(makeEl("span", "journal-box-date mono", todayKey));
  els.journalTodayBox.appendChild(head);

  const card = makeEl("button", `journal-today-card${isTodayActive ? " is-active" : ""}`);
  card.type = "button";
  card.title = todayEntry ? todayEntry.path : "Bugünün günlük sayfasını başlat";
  const ic = makeEl("span", "journal-today-ic");
  ic.appendChild(icon("calendar", 15));
  card.appendChild(ic);
  const txt = makeEl("span", "journal-today-text");
  txt.appendChild(makeEl("strong", null, todayLabel));
  txt.appendChild(makeEl("small", null, todayEntry ? "Bugünün sayfasına devam et" : "Yeni gün sayfası oluştur"));
  card.appendChild(txt);
  card.addEventListener("click", () => { void openTodayJournal(); });
  els.journalTodayBox.appendChild(card);

  // 2) En altta ayrı "Günlük Arşivi" bölümü (sadece geçmiş günler)
  const archived = (state.journalArchive || []).filter((item) => {
    if (!q) return true;
    return foldTr(`${item.title || ""} ${item.date || ""} ${item.excerpt || ""}`).includes(q);
  });

  els.journalArchiveBox.hidden = false;
  els.journalArchiveBox.textContent = "";
  const isOpen = q ? archived.length > 0 : state.journalArchiveOpen;

  const toggle = makeEl("button", "journal-archive-toggle");
  toggle.type = "button";
  toggle.setAttribute("aria-expanded", isOpen ? "true" : "false");
  const chev = makeEl("span", "tree-chevron");
  chev.appendChild(icon(isOpen ? "chevron-down" : "chevron-right", 14));
  toggle.appendChild(chev);
  toggle.appendChild(makeEl("span", "tree-section-head mono", "GÜNLÜK ARŞİVİ"));
  toggle.appendChild(makeEl("span", "journal-archive-pill mono", String(state.journalArchive.length)));
  toggle.addEventListener("click", () => {
    state.journalArchiveOpen = !state.journalArchiveOpen;
    renderJournalSidebar();
  });
  els.journalArchiveBox.appendChild(toggle);

  if (isOpen) {
    const listWrap = makeEl("div", "journal-sidebar-list");
    if (!archived.length) {
      listWrap.appendChild(makeEl("p", "journal-sidebar-empty", q ? "Arşivde eşleşen gün yok." : "Henüz arşivlenmiş geçmiş gün yok."));
    } else {
      for (const item of archived) {
        const isActive = !!(state.current && state.current.path === item.path);
        const row = makeEl("button", `tree-row tree-note journal-archive-row${isActive ? " is-active" : ""}`);
        row.type = "button";
        row.title = item.path;
        const fic = makeEl("span", "tree-icon");
        fic.appendChild(icon("file-text", 14));
        row.appendChild(fic);
        row.appendChild(makeEl("span", "tree-label", item.title || item.date));
        row.addEventListener("click", () => { void openNote(item.path); });
        listWrap.appendChild(row);
      }
    }
    els.journalArchiveBox.appendChild(listWrap);
  }
}

async function refreshJournalSidebar() {
  if (!isFeatureEnabled("journal")) {
    state.journal.enabled = false;
    syncJournalUi();
    renderJournalSidebar();
    syncJournalPagePanels();
    return;
  }
  try {
    const res = await api.journal();
    if (res?.config) {
      state.journal = { ...state.journal, ...res.config };
      if (!isFeatureEnabled("journal")) state.journal.enabled = false;
      syncJournalUi();
    }
    state.journalTodayEntry = res?.todayEntry || null;
    state.journalTomorrowEntry = res?.tomorrowEntry || null;
    if (res?.tomorrow) state.journalTomorrow = res.tomorrow;
    state.journalArchive = res?.archive || [];
    state.journalEntries = res?.entries || [];
    renderJournalSidebar();
    syncJournalPagePanels();
  } catch (_) { /* yoksay */ }
}

function renderJournalArchive(entries) {
  state.journalEntries = entries || [];
  const todayKey = localDateKey();
  const tomorrowKey = addDaysDateKey(todayKey, 1);
  state.journalTodayEntry = state.journalEntries.find((e) => !e.archived && e.date === todayKey) || null;
  state.journalTomorrowEntry = state.journalEntries.find((e) => !e.archived && e.date === tomorrowKey) || null;
  state.journalArchive = state.journalEntries.filter((e) => e.archived || e.date < todayKey);
  renderJournalSidebar();
  if (els.journalArchiveCount) els.journalArchiveCount.textContent = String(state.journalArchive.length);
  if (!els.journalArchiveList) return;
  els.journalArchiveList.textContent = "";
  if (!state.journalArchive.length) {
    els.journalArchiveList.appendChild(makeEl("p", "trash-empty", "Henüz arşivlenmiş geçmiş gün yok. Gün bittiğinde eski sayfalar otomatik olarak buraya taşınır."));
    return;
  }
  for (const item of state.journalArchive) {
    const row = makeEl("button", "journal-archive-item");
    row.type = "button";
    const head = makeEl("div", "journal-archive-head");
    head.appendChild(makeEl("span", "journal-archive-date mono", item.date));
    head.appendChild(makeEl("strong", "journal-archive-title", item.title || item.date));
    row.appendChild(head);
    if (item.excerpt) {
      row.appendChild(makeEl("span", "journal-archive-excerpt", item.excerpt));
    }
    row.addEventListener("click", () => {
      closeJournalModal();
      void openNote(item.path);
    });
    els.journalArchiveList.appendChild(row);
  }
}

async function openTodayJournal({ date = null, rollover = false } = {}) {
  try {
    if (state.current && state.dirty) await flushSave();
    if (state.currentCanvas && state.canvasDirty) await flushCanvasSave();
    const targetDate = date || localDateKey();
    const res = await api.journalToday({ date: targetDate });
    state.journalTodayKey = localDateKey();
    if (res.tomorrow) state.journalTomorrow = res.tomorrow;
    renderJournalArchive(res.entries || []);
    if (res.created) {
      await refreshTree();
    }
    if (res.note) {
      await openNote(res.note.path);
      syncJournalPagePanels();
      if (rollover) {
        toast("Yeni gün başladı! Dünkü günlük arşive kaydedildi, yeni sayfa açıldı.", "success");
      } else if (res.created) {
        toast("Bugünün günlük sayfası oluşturuldu.", "success");
      }
    }
  } catch (err) {
    toast(`Günlük açılamadı: ${err.message}`, "error");
  }
}

async function openJournalModal() {
  if (!els.journalModal) return;
  syncJournalUi();
  renderJournalArchive(state.journalEntries || []);
  els.journalModal.hidden = false;
  try {
    const res = await api.journal();
    if (res?.config) {
      state.journal = { ...state.journal, ...res.config };
      if (!isFeatureEnabled("journal")) state.journal.enabled = false;
      syncJournalUi();
    }
    if (res?.tomorrow) state.journalTomorrow = res.tomorrow;
    renderJournalArchive(res?.entries || []);
  } catch (err) {
    if (err.status === 404) {
      toast("Mürekkep sunucusu eski sürümde çalışıyor; lütfen sunucuyu yeniden başlatın.", "error");
    } else {
      toast(`Günlük arşivi alınamadı: ${err.message}`, "error");
    }
  }
}

function closeJournalModal() {
  if (els.journalModal) els.journalModal.hidden = true;
}

function checkMidnightRollover() {
  const nowKey = localDateKey();
  if (nowKey === state.journalTodayKey) return;
  const prevKey = state.journalTodayKey;
  state.journalTodayKey = nowKey;
  syncJournalUi();
  void refreshJournalSidebar();
  if (!state.journal.enabled || !state.journal.autoRollover) return;
  const folder = state.journal.folder || "Günlük";
  const prevJournalPath = `${folder}/${prevKey}.md`;
  if (state.current && state.current.path === prevJournalPath) {
    void openTodayJournal({ date: nowKey, rollover: true });
  }
}

els.jtKindTodo?.addEventListener("click", () => {
  setJournalTomorrowKind("todo");
  els.jtInput?.focus();
});
els.jtKindNote?.addEventListener("click", () => {
  setJournalTomorrowKind("note");
  els.jtInput?.focus();
});
els.jtForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = (els.jtInput?.value || "").trim();
  if (!text || jtBusy) return;
  const kind = state.journalTomorrowKind;
  if (els.jtInput) els.jtInput.value = "";
  await mutateTomorrowItem("add", { text, kind });
  els.jtInput?.focus();
});
els.jtCarryBtn?.addEventListener("click", async () => {
  const pending = getPendingTodosInCurrentNote();
  if (!pending.length || jtBusy) return;
  await mutateTomorrowItem("add", { items: pending, dedupe: true });
});
els.jtOpenTomorrowBtn?.addEventListener("click", () => {
  void openTomorrowJournal();
});
els.journalBackTodayBtn?.addEventListener("click", () => {
  void openTodayJournal();
});

els.journalModalOpenToday?.addEventListener("click", () => {
  closeJournalModal();
  void openTodayJournal();
});
els.journalClose?.addEventListener("click", closeJournalModal);
els.journalModal?.addEventListener("click", (e) => {
  if (e.target === els.journalModal) closeJournalModal();
});
els.journalSettingsForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const next = {
    enabled: !!els.journalEnabled?.checked,
    autoOpenOnStart: !!els.journalAutoOpen?.checked,
    autoRollover: !!els.journalAutoRollover?.checked,
    folder: (els.journalFolder?.value || "Günlük").trim() || "Günlük",
    template: els.journalTemplate?.value ?? "",
  };
  try {
    const nextFeatures = { ...state.features, journal: next.enabled };
    const res = await api.savePrefs({ journal: next, features: nextFeatures });
    if (res?.prefs?.journal) state.journal = { ...state.journal, ...res.prefs.journal };
    else state.journal = next;
    setFeatures({ journal: !!state.journal.enabled }, { sync: false, skipJournalSync: true });
    syncJournalUi();
    const listRes = await api.journal();
    if (listRes?.tomorrow) state.journalTomorrow = listRes.tomorrow;
    renderJournalArchive(listRes?.entries || []);
    syncJournalPagePanels();
    toast("Günlük ayarları kaydedildi.", "success");
  } catch (err) {
    if (err.status === 404) {
      toast("Mürekkep sunucusu eski sürümde çalışıyor; lütfen sunucuyu yeniden başlatın.", "error");
    } else {
      toast(`Günlük ayarları kaydedilemedi: ${err.message}`, "error");
    }
  }
});

setInterval(checkMidnightRollover, 30000);
syncJournalUi();

// ---------------------------------------------------------------- Kasa / Proje Değiştirici (Multi-Vault)

let vaultBrowserState = { current: "", parent: null };
let vaultDefaultParent = "";
let vaultHomeDir = "";

async function flushAllBeforeVaultSwitch() {
  await flushInkSave();
  if (state.pendingRename) { try { await state.pendingRename; } catch (_) { /* yoksay */ } }
  if (state.current && state.dirty) { try { await flushSave(); } catch (_) { /* yoksay */ } }
  if (state.currentCanvas && state.canvasDirty) { try { await flushCanvasSave(); } catch (_) { /* yoksay */ } }
}

async function reloadAfterVaultSwitch() {
  state.current = null;
  state.currentCanvas = null;
  state.dirty = false;
  state.canvasDirty = false;
  resetSaveConflict();
  inkMtime = null;
  state.savedContent = "";
  state.lastRenderedContent = "";
  state.journalTomorrow = null;
  state.journalTomorrowEntry = null;
  noteInk?.clearLocal();
  audioRecorder?.onVaultAudioEvent();
  closeSplit();
  todosDrawer?.close();
  auditModal?.close();
  activityModal?.close();
  historyModal?.close();
  syncWorksheetBar();
  window.history.replaceState(null, "", "#/");

  // Yeni kasanın tercihlerini yükle (tema, arka plan vb. global olduğu için sabit kalır;
  // sabitleme, sıralama ve günlük ayarları yeni kasaya göre güncellenir)
  try {
    const prefRes = await api.getPrefs();
    if (prefRes?.prefs) {
      applyServerPrefs(prefRes.prefs);
    }
  } catch (_) { /* yoksay */ }

  syncJournalUi();
  await refreshJournalSidebar();
  await refreshTree({ keepExpanded: false });
  await loadHealth();
  void refreshWarmupBadge();

  await openInitialItem();
}

function setVaultTab(which) {
  const isCreate = which === "create";
  els.vaultTabCreate?.classList.toggle("is-active", isCreate);
  els.vaultTabCreate?.setAttribute("aria-selected", isCreate ? "true" : "false");
  els.vaultTabOpen?.classList.toggle("is-active", !isCreate);
  els.vaultTabOpen?.setAttribute("aria-selected", !isCreate ? "true" : "false");
  if (els.vaultCreateForm) els.vaultCreateForm.hidden = !isCreate;
  if (els.vaultOpenForm) els.vaultOpenForm.hidden = isCreate;
  if (els.vaultCreateError) els.vaultCreateError.hidden = true;
  if (els.vaultOpenError) els.vaultOpenError.hidden = true;
}

function renderVaultList(data) {
  const list = data?.vaults || [];
  if (data?.defaultParentDir) {
    vaultDefaultParent = data.defaultParentDir;
    if (els.vaultCreateParent) els.vaultCreateParent.placeholder = data.defaultParentDir;
  }
  if (data?.homeDir) vaultHomeDir = data.homeDir;
  if (els.vaultListCount) els.vaultListCount.textContent = String(list.length);
  if (!els.vaultList) return;
  els.vaultList.textContent = "";

  for (const v of list) {
    const row = makeEl("div", `vault-item${v.active ? " is-active" : ""}`);
    const mainBtn = makeEl("button", "vault-item-main");
    mainBtn.type = "button";
    const head = makeEl("div", "vault-item-head");
    head.appendChild(makeEl("strong", null, v.name));
    if (v.active) head.appendChild(makeEl("span", "vault-badge mono", "AKTİF"));
    else if (!v.exists) head.appendChild(makeEl("span", "vault-badge is-missing mono", "BULUNAMADI"));
    else head.appendChild(makeEl("span", "vault-note-count mono", `${v.noteCount} not`));
    mainBtn.appendChild(head);
    mainBtn.appendChild(makeEl("small", "vault-item-path mono", v.path));
    mainBtn.addEventListener("click", async () => {
      if (v.active) { closeVaultModal(); return; }
      try {
        await flushAllBeforeVaultSwitch();
        await api.switchVault(v.id);
        closeVaultModal();
        await reloadAfterVaultSwitch();
      } catch (err) {
        if (els.vaultCreateError) {
          els.vaultCreateError.textContent = err.message;
          els.vaultCreateError.hidden = false;
        }
      }
    });
    row.appendChild(mainBtn);

    const actions = makeEl("div", "vault-item-actions");
    const renBtn = makeEl("button", "icon-btn vault-act-btn");
    renBtn.type = "button";
    renBtn.title = "Görünen adı değiştir";
    renBtn.setAttribute("aria-label", `${v.name} adını değiştir`);
    renBtn.appendChild(icon("edit", 14));
    renBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const nextName = await showPrompt({
        title: "Kasa adını değiştir",
        message: "Yalnızca Mürekkep'te görünen ad değişir; diskteki klasör taşınmaz.",
        defaultValue: v.name,
        confirmLabel: "Kaydet",
      });
      if (!nextName || !nextName.trim()) return;
      try {
        const res = await api.renameVault(v.id, nextName.trim());
        renderVaultList(res);
        await loadHealth();
      } catch (_) { /* yoksay */ }
    });
    actions.appendChild(renBtn);

    if (list.length > 1) {
      const rmBtn = makeEl("button", "icon-btn vault-act-btn vault-act-remove");
      rmBtn.type = "button";
      rmBtn.title = "Listeden çıkar (dosyalar silinmez)";
      rmBtn.setAttribute("aria-label", `${v.name} kasasını listeden çıkar`);
      rmBtn.appendChild(icon("x", 14));
      rmBtn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const ok = await showConfirm({
          title: "Kasa listeden çıkarılsın mı?",
          message: `“${v.name}” yalnızca Mürekkep listesinden kaldırılacak. Diskteki dosyalarınız kesinlikle silinmez.`,
          confirmLabel: "Listeden çıkar",
          danger: true,
        });
        if (!ok) return;
        try {
          const wasActive = v.active;
          if (wasActive) await flushAllBeforeVaultSwitch();
          const res = await api.removeVault(v.id);
          renderVaultList(res);
          if (wasActive) await reloadAfterVaultSwitch();
        } catch (_) { /* yoksay */ }
      });
      actions.appendChild(rmBtn);
    }

    row.appendChild(actions);
    els.vaultList.appendChild(row);
  }
}

async function loadVaultBrowser(dir = "") {
  if (!els.vaultBrowserList) return;
  els.vaultBrowserList.textContent = "";
  els.vaultBrowserList.appendChild(makeEl("p", "trash-empty", "Klasörler yükleniyor…"));
  try {
    const res = await api.browseDir(dir || vaultHomeDir || "");
    vaultBrowserState = { current: res.current, parent: res.parent };
    if (els.vaultBrowserPath) els.vaultBrowserPath.textContent = res.current;
    if (els.vaultBrowserUp) els.vaultBrowserUp.disabled = !res.parent;
    els.vaultBrowserList.textContent = "";
    if (!res.dirs.length) {
      els.vaultBrowserList.appendChild(makeEl("p", "trash-empty", "Alt klasör yok — üstteki “Bunu Seç” ile bu klasörü seçebilirsiniz."));
      return;
    }
    for (const d of res.dirs) {
      const btn = makeEl("button", "vault-browser-item");
      btn.type = "button";
      btn.appendChild(icon("folder", 15));
      btn.appendChild(makeEl("span", "vault-browser-name", d.name));
      if (d.isObsidian) btn.appendChild(makeEl("span", "vault-obsidian-tag mono", "Obsidian"));
      btn.addEventListener("click", () => { void loadVaultBrowser(d.path); });
      els.vaultBrowserList.appendChild(btn);
    }
  } catch (err) {
    els.vaultBrowserList.textContent = "";
    els.vaultBrowserList.appendChild(makeEl("p", "trash-empty", err.message || "Klasör okunamadı."));
  }
}

async function openVaultModal() {
  if (!els.vaultModal) return;
  setVaultTab("create");
  if (els.vaultBrowser) els.vaultBrowser.hidden = true;
  if (els.vaultCreateName) els.vaultCreateName.value = "";
  if (els.vaultCreateParent) els.vaultCreateParent.value = "";
  if (els.vaultOpenPath) els.vaultOpenPath.value = "";
  if (els.vaultOpenName) els.vaultOpenName.value = "";
  els.vaultModal.hidden = false;
  try {
    const res = await api.vaults();
    renderVaultList(res);
  } catch (_) { /* yoksay */ }
  els.vaultCreateName?.focus();
}

function closeVaultModal() {
  if (els.vaultModal) els.vaultModal.hidden = true;
}

els.vaultSwitcherBtn?.addEventListener("click", () => { void openVaultModal(); });
els.vaultModalClose?.addEventListener("click", closeVaultModal);
els.vaultModal?.addEventListener("click", (e) => { if (e.target === els.vaultModal) closeVaultModal(); });
els.vaultTabCreate?.addEventListener("click", () => setVaultTab("create"));
els.vaultTabOpen?.addEventListener("click", () => setVaultTab("open"));

els.vaultBrowseBtn?.addEventListener("click", () => {
  if (!els.vaultBrowser) return;
  const opening = els.vaultBrowser.hidden;
  els.vaultBrowser.hidden = !opening;
  if (opening) {
    void loadVaultBrowser(els.vaultOpenPath?.value?.trim() || vaultHomeDir || "");
  }
});
els.vaultBrowserUp?.addEventListener("click", () => {
  if (vaultBrowserState.parent) void loadVaultBrowser(vaultBrowserState.parent);
});
els.vaultBrowserPick?.addEventListener("click", () => {
  if (vaultBrowserState.current && els.vaultOpenPath) {
    els.vaultOpenPath.value = vaultBrowserState.current;
    if (els.vaultBrowser) els.vaultBrowser.hidden = true;
  }
});

els.vaultCreateForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (els.vaultCreateError) els.vaultCreateError.hidden = true;
  const name = els.vaultCreateName?.value?.trim() || "";
  const parentDir = els.vaultCreateParent?.value?.trim() || "";
  if (!name) return;
  try {
    await flushAllBeforeVaultSwitch();
    const res = await api.createVault({ name, parentDir });
    renderVaultList(res);
    closeVaultModal();
    await reloadAfterVaultSwitch();
  } catch (err) {
    if (els.vaultCreateError) {
      els.vaultCreateError.textContent = err.message || "Kasa oluşturulamadı.";
      els.vaultCreateError.hidden = false;
    }
  }
});

els.vaultOpenForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (els.vaultOpenError) els.vaultOpenError.hidden = true;
  const dirPath = els.vaultOpenPath?.value?.trim() || "";
  const name = els.vaultOpenName?.value?.trim() || "";
  if (!dirPath) return;
  try {
    await flushAllBeforeVaultSwitch();
    const res = await api.openVault({ name, path: dirPath });
    renderVaultList(res);
    closeVaultModal();
    await reloadAfterVaultSwitch();
  } catch (err) {
    if (els.vaultOpenError) {
      els.vaultOpenError.textContent = err.message || "Klasör açılamadı.";
      els.vaultOpenError.hidden = false;
    }
  }
});

// ---------------------------------------------------------------- Tercih & canlı senkronizasyon

function applyServerPrefs(prefs) {
  if (!prefs || typeof prefs !== "object") return;
  applyingRemotePrefs = true;
  try {
    if (prefs.theme) {
      setTheme(prefs.theme, { sync: false });
      renderThemePanel();
    }
    if (Array.isArray(prefs.pinned)) {
      state.pinned = new Set(prefs.pinned);
      savePins({ sync: false });
    }
    if (prefs.orderMap && typeof prefs.orderMap === "object") {
      state.orderMap = prefs.orderMap;
      saveOrderMap({ sync: false });
    }
    if (Number.isFinite(prefs.sidebarWidth) && prefs.sidebarWidth >= SIDEBAR_MIN_W && prefs.sidebarWidth <= SIDEBAR_MAX_W) {
      const w = applySidebarWidth(prefs.sidebarWidth);
      try { localStorage.setItem("murekkep-sidebar-width", String(w)); } catch (_) { /* yoksay */ }
    }
    if (typeof prefs.focusMode === "boolean") {
      setFocusMode(prefs.focusMode, { sync: false });
    }
    if (prefs.pets && typeof prefs.pets === "object") {
      pets.applyConfig(prefs.pets);
      renderPetsPanel();
    }
    if (prefs.bg && typeof prefs.bg === "object") {
      bgState.kind = prefs.bg.kind || "none";
      bgState.url = prefs.bg.url || "";
      bgState.opacity = Number.isFinite(prefs.bg.opacity) ? prefs.bg.opacity : bgState.opacity;
      bgState.blur = Number.isFinite(prefs.bg.blur) ? prefs.bg.blur : bgState.blur;
      bgState.version = Number.isFinite(prefs.bg.version) ? prefs.bg.version : 0;
      saveBgMeta();
      if (bgState.kind === "file") {
        applyBgVisual(`/api/prefs/bg?v=${bgState.version || Date.now()}`);
      } else if (bgState.kind === "url" && bgState.url) {
        applyBgVisual(bgState.url);
      } else {
        applyBgVisual("");
      }
    }
    if (prefs.journal && typeof prefs.journal === "object") {
      state.journal = { ...state.journal, ...prefs.journal };
      syncJournalUi();
    }
    if (prefs.features && typeof prefs.features === "object") {
      setFeatures(prefs.features, { sync: false });
    } else {
      applyFeaturesUi();
    }
    renderTree();
  } finally {
    applyingRemotePrefs = false;
  }
}

async function loadAndSyncPrefs() {
  try {
    const data = await api.getPrefs();
    if (data.exists) {
      applyServerPrefs(data.prefs);
      return;
    }
    // Sunucuda henüz prefs.json yoksa bu tarayıcıdaki mevcut ayarları tek seferlik taşı!
    let bgKind = bgState.kind === "url" ? "url" : "none";
    let bgVersion = 0;
    if (bgState.kind === "blob") {
      try {
        const blob = await idbGetBg();
        if (blob) {
          const up = await api.uploadBg(blob);
          bgKind = "file";
          bgVersion = up.version || Date.now();
          bgState.kind = "file";
          bgState.version = bgVersion;
          saveBgMeta();
          await idbClearBg();
          applyBgVisual(`/api/prefs/bg?v=${bgVersion}`);
        }
      } catch (_) { /* yoksay */ }
    }
    const savedW = Number.parseInt(localStorage.getItem("murekkep-sidebar-width") || "280", 10);
    await api.savePrefs({
      theme: document.documentElement.dataset.theme || "light",
      pinned: [...state.pinned],
      orderMap: state.orderMap,
      sidebarWidth: Number.isFinite(savedW) ? savedW : 280,
      focusMode: !!els.app?.classList.contains("is-focus-mode"),
      pets: pets.getConfig(),
      features: state.features,
      bg: {
        kind: bgKind,
        url: bgKind === "url" ? bgState.url : "",
        opacity: bgState.opacity,
        blur: bgState.blur,
        version: bgVersion,
      },
    });
  } catch (_) {
    // Eski sunucu veya ağ hatası: yerel ayarlarla çalışmaya devam et.
  }
}

let liveEvents = null;
let liveNoteSeq = 0;

const PROTECTED_EDIT_SELECTOR = ".md-table-input, .db-block input, .db-block textarea, .db-block select, .details-summary-input, .details-body-input, .callout-title-input";

function applyRemoteNote(note, { fromPoll = false } = {}) {
  if (!note || !state.current || state.current.path !== note.path) return;
  if (state.dirty || saveChain || saveTimer || state.switching || saveConflictActive) return;
  const active = document.activeElement;
  if (active && active.matches?.(PROTECTED_EDIT_SELECTOR)) return;
  if (typeof note.content !== "string") return;
  if (!fromPoll && note.mtime && state.current.mtime && note.mtime < state.current.mtime) return;
  const domNow = currentContent();
  if (note.content === state.savedContent && domNow === state.lastRenderedContent) return;
  const { frontmatter, body } = parseFrontmatter(note.content || "");
  state.current.frontmatter = frontmatter;
  state.current.mtime = note.mtime ?? state.current.mtime;
  state.current.title = note.title ?? state.current.title;
  state.savedContent = note.content || "";
  els.titleInput.value = note.title || "";
  if (state.mode === "source") els.source.value = note.content || "";
  else editor.setBlocks(parseBlocks(body));
  state.lastRenderedContent = currentContent();
  updateMeta();
  rebuildToc();
  syncWorksheetBar();
}

function syncOpenNoteFromServer(notePath) {
  if (!notePath || !state.current || state.current.path !== notePath) return;
  if (state.dirty || saveChain || saveTimer || state.switching || saveConflictActive) return;
  const seq = ++liveNoteSeq;
  api.note(notePath).then((d) => {
    if (seq !== liveNoteSeq) return;
    if (d?.note) applyRemoteNote(d.note, { fromPoll: true });
  }).catch(() => {});
}

function connectLiveSync() {
  if (typeof window.EventSource !== "function") return;
  if (liveEvents && liveEvents.readyState !== EventSource.CLOSED) return;
  if (liveEvents) {
    try { liveEvents.close(); } catch (_) { /* yoksay */ }
    liveEvents = null;
  }
  try {
    liveEvents = new EventSource("/api/events");
    liveEvents.onmessage = (ev) => {
      let msg = null;
      try { msg = JSON.parse(ev.data); } catch (_) { return; }
      if (!msg || msg.clientId === CLIENT_ID) return;
      if (msg.type === "prefs") {
        api.getPrefs().then((d) => { if (d?.prefs) applyServerPrefs(d.prefs); }).catch(() => {});
      } else if (msg.type === "tree") {
        void refreshTree();
        void refreshJournalSidebar();
        void refreshTrashCount();
        if (state.current && msg.path === state.current.path) {
          syncOpenNoteFromServer(state.current.path);
        }
      } else if (msg.type === "note") {
        if (isTomorrowJournalPath(msg.path)) {
          void refreshJournalTomorrow();
        }
        if (state.current && state.current.path === msg.path) {
          if (typeof msg.content === "string") {
            applyRemoteNote(msg);
          } else {
            syncOpenNoteFromServer(msg.path);
          }
        }
      } else if (msg.type === "canvas") {
        if (state.currentCanvas && state.currentCanvas.path === msg.path && !state.canvasDirty && !canvasSaveTimer) {
          api.canvas(msg.path).then((d) => {
            if (d?.canvas && state.currentCanvas?.path === msg.path && !state.canvasDirty) {
              state.currentCanvas = d.canvas;
              canvasEditor?.setCanvas(d.canvas, { fit: false });
            }
          }).catch(() => {});
        }
      } else if (msg.type === "asset" && msg.name) {
        editor.refreshAssetImages(msg.name, msg.mtime || Date.now());
      } else if (msg.type === "audio") {
        audioRecorder?.onVaultAudioEvent();
      } else if (msg.type === "ink" && state.current && state.current.path === msg.path && !inkPendingPayload) {
        void loadNoteInk(msg.path);
      } else if (msg.type === "vault") {
        void reloadAfterVaultSwitch();
      }
    };
  } catch (_) { /* yoksay */ }
}

function isLiveSyncOpen() {
  return Boolean(liveEvents && typeof window.EventSource === "function" && liveEvents.readyState === EventSource.OPEN);
}

window.addEventListener("focus", () => {
  const sseOpen = isLiveSyncOpen();
  if (!sseOpen) connectLiveSync();
  checkMidnightRollover();
  if (!sseOpen && state.current && !state.dirty && !saveTimer && !saveChain && !saveConflictActive && !state.switching) {
    syncOpenNoteFromServer(state.current.path);
  }
});

// Hafif emniyet ağı (10 sn):
// SSE açıkken gereksiz GET /api/note ve DOM serileştirme yapılmaz.
setInterval(() => {
  if (document.hidden) return;
  const sseOpen = isLiveSyncOpen();
  if (!sseOpen) connectLiveSync();
  if (!state.current || state.switching) return;
  if (state.dirty && !saveTimer && !saveChain && !saveConflictActive && Date.now() >= nextSaveRetryAt) {
    flushSave().catch((err) => {
      if (isConflictError(err)) return;
      if (err?.code === "timeout" || err?.code === "network") {
        const backoff = SAVE_RETRY_DELAYS[Math.min(saveRetryAttempt, SAVE_RETRY_DELAYS.length - 1)];
        saveRetryAttempt += 1;
        nextSaveRetryAt = Date.now() + backoff;
      }
    });
    return;
  }
  if (!sseOpen && !state.dirty && !saveTimer && !saveChain && !saveConflictActive) {
    syncOpenNoteFromServer(state.current.path);
  }
}, 10000);

window.__murekkepSyncState = () => ({
  path: state.current?.path || null,
  mtime: state.current?.mtime || 0,
  dirty: state.dirty,
  hasSaveTimer: !!saveTimer,
  hasSaveChain: !!saveChain,
  sseState: liveEvents ? liveEvents.readyState : -1,
  savedLen: state.savedContent.length,
  lastRenderedLen: state.lastRenderedContent.length,
  domLen: state.current ? currentContent().length : 0,
  hidden: document.hidden,
});

// ---------------------------------------------------------------- Sağlık / açılış

async function loadHealth() {
  try {
    const h = await api.health();
    if (h.vault) {
      const base = h.vault.split("/").filter(Boolean).pop() || "vault";
      els.vaultLabel.textContent = h.vaultName || base;
      els.vaultLabel.title = h.vault;
      if (els.vaultSwitcherBtn) els.vaultSwitcherBtn.title = `${h.vaultName || base} (${h.vault}) — Kasaları yönet ve değiştir`;
    }
    if (typeof h.notes === "number") els.vaultCount.textContent = `${h.notes} not`;
    // Çöp kutusu sayısını arka planda hazırla.
    void refreshTrashCount();
  } catch (_) {
    els.vaultLabel.textContent = "vault · bağlantı yok";
    els.vaultCount.textContent = "sunucuya ulaşılamıyor";
  }
}

async function init() {
  syncViewToggle();
  applyFeaturesUi();
  await loadAndSyncPrefs();
  applyFeaturesUi();
  syncJournalUi();
  await refreshJournalSidebar();
  await refreshTree({ keepExpanded: false });
  await loadHealth();
  void refreshWarmupBadge();
  void refreshZincirBadge();
  connectLiveSync();
  const hashTarget = parseHash();
  if (hashTarget?.kind === "zincir") {
    await openZincirView();
  } else if (hashTarget?.kind === "canvas") {
    await openCanvas(hashTarget.path);
  } else if (hashTarget?.kind === "note") {
    await openNote(hashTarget.path);
    if (!state.current && !state.currentCanvas && !state.currentZincir && flattenAllItems(state.tree).length) showEmptyState();
  } else {
    await openInitialItem();
  }
  if (state.current) updateMeta();
}

// ---------------------------------------------------------------- Olaylar

els.newBtn.addEventListener("click", () => { void createNote({}); });
els.zincirSidebarBtn?.addEventListener("click", () => { void openZincirView(); });
els.zincirOpenBtn?.addEventListener("click", () => { void openZincirView(); });
els.zincirFrame?.addEventListener("load", () => { syncZincirTheme(); });
window.addEventListener("message", (ev) => {
  if (ev.origin !== window.location.origin) return;
  const msg = ev.data;
  if (!msg || typeof msg !== "object") return;
  if (msg.type === "murekkep:zincir-ready") {
    syncZincirTheme();
  } else if (msg.type === "murekkep:zincir-stats" && els.zincirSidebarBadge && typeof msg.completedWeeks === "number") {
    els.zincirSidebarBadge.textContent = `${msg.completedWeeks}/52`;
  } else if (msg.type === "murekkep:open-journal" && typeof msg.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(msg.date)) {
    void openTodayJournal({ date: msg.date });
  }
});
new MutationObserver(() => {
  if (els.zincirFrame?.getAttribute("src")) syncZincirTheme();
}).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class", "style"] });
els.featuresBtn?.addEventListener("click", () => { featuresModal.open(); });
els.newCanvasBtn?.addEventListener("click", () => { void createCanvasFlow(); });
els.newFolderBtn?.addEventListener("click", () => { void promptCreateFolder(); });
els.journalTodayBtn?.addEventListener("click", () => { void openTodayJournal(); });
els.journalSettingsBtn?.addEventListener("click", () => { void openJournalModal(); });
els.sidebarDrawBtn?.addEventListener("click", () => {
  drawingModal?.openNew({ afterBlockId: state.current ? editor.getActiveBlockId() : null });
});
els.graphOpenBtn?.addEventListener("click", () => { void graphModal?.open(); });
els.inkToggleBtn?.addEventListener("click", async () => {
  if (!state.current || !noteInk) return;
  if (!noteInk.isActive() && state.mode === "source") {
    await switchToRich();
  }
  noteInk.setActive(!noteInk.isActive());
});
els.drawBtn?.addEventListener("click", () => {
  if (!state.current) return;
  drawingModal?.openNew({ afterBlockId: editor.getActiveBlockId() });
});
els.audioBtn?.addEventListener("click", () => {
  audioRecorder?.toggle({ afterBlockId: state.current ? editor.getActiveBlockId() : null });
});
els.emptyNewBtn?.addEventListener("click", () => { void createNote({}); });
els.deleteBtn.addEventListener("click", () => {
  if (state.currentCanvas) void confirmDeleteCanvas(state.currentCanvas.path, state.currentCanvas.title);
  else if (state.current) void confirmDelete(state.current.path, state.current.title);
});
els.uploadBtn.addEventListener("click", () => {
  state.pendingFileAfterId = editor.getActiveBlockId();
  els.fileInput.click();
});
els.fileInput.addEventListener("change", () => {
  const files = [...els.fileInput.files];
  els.fileInput.value = "";
  if (files.length) editor.insertFiles(files, state.pendingFileAfterId || editor.getActiveBlockId());
  state.pendingFileAfterId = null;
});
els.viewSource.addEventListener("click", () => { void switchToSource(); });
els.viewRich.addEventListener("click", () => { void switchToRich(); });
els.safetySwitch?.addEventListener("click", () => { void switchToRich(); });

let treeSearchTimer = null;
els.search.addEventListener("input", () => {
  clearTimeout(treeSearchTimer);
  treeSearchTimer = setTimeout(() => {
    treeSearchTimer = null;
    renderTree();
  }, 120);
});

els.titleInput.addEventListener("input", () => updateChrome());
els.titleInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); els.titleInput.blur(); }
});
els.titleInput.addEventListener("blur", () => { void handleTitleBlur(); });

els.source.addEventListener("input", () => {
  if (!state.current) return;
  state.dirty = true;
  scheduleSave();
  updateWordCount();
});
// Kaynak görünümünde Ctrl+Enter ile ana editöre dönmek pratiktir.
els.source.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
    e.preventDefault();
    void switchToRich();
  }
});

els.toggleSidebar?.addEventListener("click", () => {
  setSidebarOpen(!els.sidebar.classList.contains("is-open"));
});
els.backdrop?.addEventListener("click", () => setSidebarOpen(false));

window.addEventListener("hashchange", () => {
  if (state.suppressHash) return;
  const target = parseHash();
  if (target?.kind === "zincir" && !state.currentZincir) void openZincirView();
  else if (target?.kind === "canvas" && target.path !== state.currentCanvas?.path) void openCanvas(target.path);
  else if (target?.kind === "note" && target.path !== state.current?.path) void openNote(target.path);
});

document.addEventListener("keydown", (e) => {
  if (drawingModal?.isOpen()) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === "s") {
    e.preventDefault();
    if (state.currentCanvas) {
      flushCanvasSave().then(() => toast("Harita kaydedildi.", "success")).catch((err) => {
        if (!isConflictError(err)) toast(err.message, "error");
      });
    } else if (state.current) {
      flushSave().then(() => toast("Kaydedildi.", "success")).catch((err) => {
        if (!isConflictError(err)) toast(err.message, "error");
      });
    }
    return;
  }
  if (mod && e.key.toLowerCase() === "k" && !e.shiftKey) {
    e.preventDefault();
    if (els.cmdModal && !els.cmdModal.hidden) closeCommandPalette();
    else openCommandPalette("");
    return;
  }
  if (mod && (e.key === "," || e.code === "Comma") && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    featuresModal.toggle();
    return;
  }
  if (mod && (e.key === "\\" || e.code === "Backslash")) {
    e.preventDefault();
    setFocusMode(!els.app?.classList.contains("is-focus-mode"));
    return;
  }
  if (isFeatureEnabled("youtubeMini") && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase() === "t" && miniYouTubePlayer.isOpen()) {
    e.preventDefault();
    miniYouTubePlayer.insertCurrentTimestamp();
    return;
  }
  if (isFeatureEnabled("flashcardBridge") && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase() === "r") {
    const tag = e.target?.tagName;
    const inSource = state.mode === "source" && e.target === els.source;
    const inOtherField = (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") && !els.blocks?.contains(e.target) && !inSource;
    let text = "";
    if (inSource && els.source) {
      const s = els.source.selectionStart || 0;
      const en = els.source.selectionEnd || 0;
      if (en > s) text = els.source.value.slice(s, en).trim();
    } else {
      const { selectedText, fullLine } = editor.getSelectedOrActiveText();
      text = selectedText || (inOtherField ? "" : fullLine) || "";
    }
    if (text && text.trim()) {
      e.preventDefault();
      void kokoroPlayer.speak(text.trim());
      return;
    }
  }
  if (e.key === "Escape") {
    if (!els.modal.hidden) { closeConfirm(confirmDismissValue); return; }
    if (els.promptModal && !els.promptModal.hidden) { closePrompt(null); return; }
    if (drawingModal?.isOpen()) { drawingModal.close(); return; }
    if (featuresModal?.isOpen()) { featuresModal.close(); return; }
    if (flashcardModal?.isOpen()) { flashcardModal.close(); return; }
    if (dictationDiffModal?.isOpen()) { dictationDiffModal.close(); return; }
    if (activityModal?.isOpen()) { activityModal.close(); return; }
    if (historyModal?.isOpen()) { historyModal.close(); return; }
    if (auditModal?.isOpen()) { auditModal.close(); return; }
    if (todosDrawer?.isOpen()) { todosDrawer.close(); return; }
    if (els.notePickerModal && !els.notePickerModal.hidden) { closeNotePicker(); return; }
    if (els.vaultModal && !els.vaultModal.hidden) { closeVaultModal(); return; }
    if (graphModal?.isOpen()) { graphModal.close(); return; }
    if (noteInk?.isActive()) { noteInk.setActive(false); return; }
    if (els.journalModal && !els.journalModal.hidden) { closeJournalModal(); return; }
    if (els.themePanel && !els.themePanel.hidden) { toggleThemePanel(false); return; }
    if (els.petsPanel && !els.petsPanel.hidden) { togglePetsPanel(false); return; }
    if (els.cmdModal && !els.cmdModal.hidden) { closeCommandPalette(); return; }
    if (els.trashModal && !els.trashModal.hidden) { closeTrashModal(); return; }
    if (els.lightbox && !els.lightbox.hidden) { closeLightbox(); return; }
    if (audioRecorder?.isOpen() && !audioRecorder.isActive()) { audioRecorder.close(); return; }
    if (fsrsWarmupDrawer?.isOpen()) { fsrsWarmupDrawer.close(); return; }
    if (kokoroPlayer?.getState?.().open) { kokoroPlayer.close(); return; }
    if (miniYouTubePlayer?.isOpen()) { miniYouTubePlayer.close(); return; }
    if (els.sidebar.classList.contains("is-open")) {
      setSidebarOpen(false);
      els.toggleSidebar?.focus();
    }
  }
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    if (state.current && state.dirty) flushSave({ keepalive: true }).catch(() => {});
    if (state.currentCanvas && state.canvasDirty) flushCanvasSave({ keepalive: true }).catch(() => {});
    if (inkPendingPayload) flushInkSave({ keepalive: true }).catch(() => {});
  } else if (document.visibilityState === "visible") {
    checkMidnightRollover();
    if (state.current && !state.dirty && !saveChain && els.saveStatus.dataset.state !== "saved") {
      setSaveStatus("saved", "Kaydedildi");
    }
  }
});
function shouldWarnBeforeUnload() {
  if (saveConflictActive || saveChain || canvasSaveChain || inkSaveInFlight) return true;
  if (state.current && state.dirty) {
    const payload = JSON.stringify(withBaseMtime({ path: state.current.path, content: currentContent() }, state.current.mtime));
    if (!canUseKeepalive(payload)) return true;
  }
  if (state.currentCanvas && state.canvasDirty) {
    const data = canvasEditor ? canvasEditor.getData() : state.currentCanvas.data;
    const payload = JSON.stringify(withBaseMtime({ path: state.currentCanvas.path, data }, state.currentCanvas.mtime));
    if (!canUseKeepalive(payload)) return true;
  }
  if (inkPendingPayload) {
    const { path, refWidth, strokes } = inkPendingPayload;
    const payload = JSON.stringify(withBaseMtime({ path, refWidth, strokes }, inkPendingPayload.baseMtime ?? inkMtime));
    if (!canUseKeepalive(payload)) return true;
  }
  return false;
}

window.addEventListener("beforeunload", (e) => {
  const warn = shouldWarnBeforeUnload();
  if (state.current && state.dirty && !saveConflictActive) saveKeepalive();
  if (state.currentCanvas && state.canvasDirty) flushCanvasSave({ keepalive: true }).catch(() => {});
  if (inkPendingPayload) flushInkSave({ keepalive: true }).catch(() => {});
  if (warn) {
    e.preventDefault();
    e.returnValue = "";
  }
});

// Mobilde seçim sonrası drawer'ı kapat
els.treeWrap?.addEventListener("click", (e) => {
  if (e.target.closest(".tree-note") && window.innerWidth <= 900) setSidebarOpen(false);
});
$(".search-box kbd")?.addEventListener("click", (e) => {
  e.preventDefault();
  e.stopPropagation();
  openCommandPalette(els.search.value || "");
});

init().catch((err) => {
  toast(`Uygulama açılamadı: ${err.message}`, "error");
  showEmptyState();
});
