// modules/features.js — Özellikler ve Modüller (aç/kapat) kataloğu, profiller,
// saf yardımcılar ve erişilebilir ayarlar modalı.
// Sıfır dış bağımlılık, sıfır innerHTML; Node birim testlerinde güvenle import edilir.

import { foldTr } from "../markdown-shared.js";
import { observeDialogFocus } from "./a11y.js";

export const FEATURES_STORAGE_KEY = "murekkep-features-v1";

export const FEATURE_GROUPS = Object.freeze([
  Object.freeze({
    id: "personal",
    title: "Kişisel & Dil Çalışma Akışları",
    description: "Kişisel çalışma alışkanlıkları için tasarlanan özel entegrasyonlar.",
  }),
  Object.freeze({
    id: "workspace",
    title: "Üretkenlik & Kasa Araçları",
    description: "Günlük planlama, görev takibi, istatistik ve kasa bakım araçları.",
  }),
  Object.freeze({
    id: "editor",
    title: "Zengin Editör & Görsel Araçlar",
    description: "Veritabanı, çizim, ses, harita, matematik ve görsel eklentiler.",
  }),
]);

export const FEATURE_CATALOG = Object.freeze([
  // Kişisel & Dil Çalışma Akışları
  Object.freeze({
    id: "flashcardBridge",
    group: "personal",
    title: "Kartlar (FSRS-6 & Kokoro-82M Ses)",
    description: "FSRS-6 günlük ısınma çekmecesi, seçili metinden/tablodan fiş gönderme ve Kokoro-82M yerel seslendirme (Alt+R).",
    badge: "Kişisel",
    iconName: "cards",
    keywords: "kartlar fsrs flashcard kokoro tts seslendirme fis isinma warmup alt+r ingilizce dil",
  }),
  Object.freeze({
    id: "studyLab",
    group: "personal",
    title: "Dil & Çalışma Laboratuvarı",
    description: "Ses kartlarında A–B döngüsü ve dalga formu, dikte kısayolları (Alt+Boşluk/←/→/↓), Dikte Diff ve (XX dk) çalışma çubuğu.",
    badge: "Kişisel",
    iconName: "book-open",
    keywords: "chorusing golgeleme shadowing dikte dictation diff calisma kagidi worksheet sure zamanlayici",
  }),
  Object.freeze({
    id: "tradingPack",
    group: "personal",
    title: "Trading Journal Paketi",
    description: "/trading şablon komutu ve veritabanında Net PnL, Kazanma Oranı, Profit Factor ve Equity Curve özet şeridi.",
    badge: "Kişisel",
    iconName: "activity",
    keywords: "trading trade journal forex pnl win rate profit factor equity curve sablon",
  }),

  // Üretkenlik & Kasa Araçları
  Object.freeze({
    id: "journal",
    group: "workspace",
    title: "Günlük & Yarına Not Bırak",
    description: "Kenar çubuğu Günlük kısayolu, günlük arşivi, gece yarısı geçişi ve Yarına Not/Görev Bırak kartı.",
    badge: "",
    iconName: "calendar",
    keywords: "gunluk journal bugun yarin arsiv devir rollover takvim",
  }),
  Object.freeze({
    id: "todosCenter",
    group: "workspace",
    title: "Kasa Geneli Açık Görevler",
    description: "Tüm notlardaki tamamlanmamış `- [ ]` maddelerini tek çekmecede toplayıp hızlıca işaretleyin.",
    badge: "",
    iconName: "check-circle",
    keywords: "gorev todo checklist yapilacaklar merkez cekmece",
  }),
  Object.freeze({
    id: "activityHeatmap",
    group: "workspace",
    title: "Aktivite Isı Haritası & Yazma Serisi",
    description: "Son 30–365 günlük yazma yoğunluğu ısı haritası, kelime artışı ve aktif seri göstergesi.",
    badge: "",
    iconName: "activity",
    keywords: "aktivite isi haritasi heatmap seri streak istatistik yazma",
  }),
  Object.freeze({
    id: "vaultAudit",
    group: "workspace",
    title: "Kasa Sağlık & Tekilleştirme Denetçisi",
    description: "Yetim dosyalar, kırık wikilinkler, büyük ekler ve SHA-256 yinelenen medya denetimi.",
    badge: "",
    iconName: "shield",
    keywords: "kasa saglik denetim audit yetim kirik sha256 tekillestirme temizlik",
  }),
  Object.freeze({
    id: "versionHistory",
    group: "workspace",
    title: "Yerel Sürüm Geçmişi",
    description: "Üst çubuktan notun önceki yerel anlık görüntülerini satır farkıyla (diff) görüp geri yükleyin.",
    badge: "",
    iconName: "history",
    keywords: "surum gecmisi history snapshot diff geri yukle yedek",
  }),
  Object.freeze({
    id: "splitAndHover",
    group: "workspace",
    title: "Yan Yana Panel & Bağlantı Önizleme",
    description: "İki notu yan yana açma (Alt+Tık) ve wikilink çipleri üzerinde bekleyince hızlı not önizlemesi.",
    badge: "Alt+Tık",
    iconName: "columns",
    keywords: "yan yana split pane karsilastir referans hover onizleme wikilink",
  }),

  // Zengin Editör & Görsel Araçlar
  Object.freeze({
    id: "database",
    group: "editor",
    title: "Gömülü Veritabanı (murekkep-db)",
    description: "/veritabanı komutu ve Notion benzeri Tablo, Galeri, Kanban ve Takvim görünümü ekleme araçları.",
    badge: "",
    iconName: "database",
    keywords: "veritabani database notion tablo galeri kanban takvim csv",
  }),
  Object.freeze({
    id: "canvasAndGraph",
    group: "editor",
    title: "Görsel Harita (.canvas) & Bağlantı Grafiği",
    description: "Obsidian uyumlu .canvas zihin haritası oluşturma ve kasa geneli not bağlantı ağı grafiği.",
    badge: "",
    iconName: "map",
    keywords: "canvas gorsel harita zihin haritasi tuval graph baglanti agi network",
  }),
  Object.freeze({
    id: "drawingAndInk",
    group: "editor",
    title: "Çizim Tahtası & Sayfa Üstü Mürekkep",
    description: "Excalidraw tarzı SVG çizim tahtası, çizim düzenleme düğmesi ve not üstüne serbest çizim katmanı.",
    badge: "",
    iconName: "pen-tool",
    keywords: "cizim excalidraw eskiz tahta ustune ciz ink murekkep kalem svg",
  }),
  Object.freeze({
    id: "audioRecorder",
    group: "editor",
    title: "Ses Kaydedici & Kayıt Arşivi",
    description: "Doğrudan tarayıcıdan mikrofon kaydı alıp nota gömme ve ses kayıtlarını yönetme paneli.",
    badge: "",
    iconName: "mic",
    keywords: "ses kayit mikrofon audio record speaking arsiv",
  }),
  Object.freeze({
    id: "youtubeMini",
    group: "editor",
    title: "Mini YouTube Oynatıcı & Zaman Damgası",
    description: "YouTube kartlarında 'Sayfada Oynat' düğmesi, zaman damgalı link yakalama ve Alt+T ekleme.",
    badge: "Alt+T",
    iconName: "youtube",
    keywords: "youtube video mini oynatici zaman damgasi timestamp alt+t",
  }),
  Object.freeze({
    id: "mathAndCodeHighlight",
    group: "editor",
    title: "Matematik (MathML) & Kod Renklendirme",
    description: "Satır içi/blok LaTeX ($...$, $$...$$) MathML görünümü ve kod bloklarında sözdizimi renklendirme önizlemesi.",
    badge: "",
    iconName: "code",
    keywords: "matematik latex mathml formul kod renklendirme syntax highlight",
  }),
  Object.freeze({
    id: "pets",
    group: "editor",
    title: "Piksel Dostlar",
    description: "Ekranın alt kenarında dolaşan, top oynayan isteğe bağlı piksel hayvan karakterler.",
    badge: "Eğlence",
    iconName: "paw",
    keywords: "piksel dost hayvan kedi kopek tilki pet eglence",
  }),
]);

export const DEFAULT_FEATURES = Object.freeze(
  Object.fromEntries(FEATURE_CATALOG.map((item) => [item.id, true]))
);

const MINIMAL_ENABLED = new Set(["versionHistory", "mathAndCodeHighlight"]);
const GENERAL_DISABLED = new Set(["flashcardBridge", "studyLab", "tradingPack", "pets"]);

export const FEATURE_PRESETS = Object.freeze([
  Object.freeze({
    id: "minimal",
    label: "Sade Markdown",
    description: "Yalnızca temel not alma, sürüm geçmişi ve matematik/kod renklendirme.",
    features: Object.freeze(
      Object.fromEntries(FEATURE_CATALOG.map((item) => [item.id, MINIMAL_ENABLED.has(item.id)]))
    ),
  }),
  Object.freeze({
    id: "general",
    label: "Genel Üretkenlik",
    description: "Kişisel/niş alışkanlık modülleri kapalı; genel araç ve editör eklentileri açık.",
    features: Object.freeze(
      Object.fromEntries(FEATURE_CATALOG.map((item) => [item.id, !GENERAL_DISABLED.has(item.id)]))
    ),
  }),
  Object.freeze({
    id: "full",
    label: "Tam Donanım",
    description: "Tüm 16 modül ve kişisel çalışma araçları açık.",
    features: Object.freeze({ ...DEFAULT_FEATURES }),
  }),
]);

const FEATURE_IDS = Object.freeze(FEATURE_CATALOG.map((item) => item.id));
const FEATURE_BY_ID = new Map(FEATURE_CATALOG.map((item) => [item.id, item]));

export function featureAttrName(id) {
  return `data-feat-${String(id || "").replace(/([A-Z])/g, "-$1").toLowerCase()}`;
}

export function normalizeFeatures(raw, base = DEFAULT_FEATURES) {
  const out = {};
  const fallback = base && typeof base === "object" ? base : DEFAULT_FEATURES;
  for (const id of FEATURE_IDS) {
    out[id] = typeof fallback[id] === "boolean" ? fallback[id] : true;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return out;
  }
  for (const id of FEATURE_IDS) {
    if (typeof raw[id] === "boolean") out[id] = raw[id];
  }
  return out;
}

export function detectActivePreset(features) {
  const norm = normalizeFeatures(features);
  for (const preset of FEATURE_PRESETS) {
    const match = FEATURE_IDS.every((id) => norm[id] === preset.features[id]);
    if (match) return preset.id;
  }
  return "custom";
}

export function countEnabledFeatures(features) {
  const norm = normalizeFeatures(features);
  let enabled = 0;
  for (const id of FEATURE_IDS) {
    if (norm[id]) enabled += 1;
  }
  return { enabled, total: FEATURE_IDS.length };
}

export function applyFeatureDatasetToRoot(features, rootEl = typeof document !== "undefined" ? document.documentElement : null) {
  if (!rootEl || typeof rootEl.setAttribute !== "function" || typeof rootEl.removeAttribute !== "function") return;
  const norm = normalizeFeatures(features);
  for (const id of FEATURE_IDS) {
    const attr = featureAttrName(id);
    if (norm[id] === false) rootEl.setAttribute(attr, "0");
    else rootEl.removeAttribute(attr);
  }
}

export function createFeaturesModal({
  getFeatures,
  onChange,
  icon = null,
  toast = null,
} = {}) {
  if (typeof document === "undefined") {
    return {
      el: null,
      open() {},
      close() {},
      toggle() {},
      isOpen: () => false,
      refresh() {},
      destroy() {},
    };
  }

  const makeEl = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };

  const renderIcon = (name, size = 16) => {
    if (typeof icon === "function") return icon(name, size);
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.5");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    use.setAttribute("href", `#icon-${name}`);
    svg.appendChild(use);
    return svg;
  };

  const backdrop = makeEl("div", "mk-feat-backdrop");
  backdrop.id = "features-modal";
  backdrop.hidden = true;
  backdrop.setAttribute("role", "dialog");
  backdrop.setAttribute("aria-modal", "true");
  backdrop.setAttribute("aria-labelledby", "mk-feat-title");

  const dialog = makeEl("div", "mk-feat-dialog");
  backdrop.appendChild(dialog);

  // Header
  const head = makeEl("header", "mk-feat-head");
  const headTitleWrap = makeEl("div", "mk-feat-head-main");
  const titleRow = makeEl("div", "mk-feat-title-row");
  const titleEl = makeEl("h2", "mk-feat-title", "Özellikler ve Modüller");
  titleEl.id = "mk-feat-title";
  const countPill = makeEl("span", "mk-feat-count mono", "16 / 16 açık");
  const presetPill = makeEl("span", "mk-feat-preset-pill mono", "Tam Donanım");
  titleRow.append(titleEl, countPill, presetPill);
  headTitleWrap.append(
    titleRow,
    makeEl("p", "mk-feat-sub", "İhtiyacınız olmayan kişisel veya gelişmiş araçları kapatıp sade bir çalışma alanı oluşturabilirsiniz.")
  );

  const closeBtn = makeEl("button", "icon-btn mk-feat-close");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Özellikler penceresini kapat");
  closeBtn.title = "Kapat (Esc)";
  closeBtn.appendChild(renderIcon("x", 18));
  closeBtn.addEventListener("click", () => close());

  head.append(headTitleWrap, closeBtn);
  dialog.appendChild(head);

  // Controls: presets + search
  const controls = makeEl("div", "mk-feat-controls");
  const presetsRow = makeEl("div", "mk-feat-presets");
  presetsRow.setAttribute("role", "group");
  presetsRow.setAttribute("aria-label", "Hazır modül profilleri");

  const presetBtns = new Map();
  for (const preset of FEATURE_PRESETS) {
    const btn = makeEl("button", "mk-feat-preset-card");
    btn.type = "button";
    btn.dataset.presetId = preset.id;
    btn.setAttribute("aria-pressed", "false");
    const top = makeEl("div", "mk-feat-preset-top");
    top.appendChild(makeEl("strong", null, preset.label));
    const { enabled, total } = countEnabledFeatures(preset.features);
    top.appendChild(makeEl("span", "mk-feat-preset-meta mono", `${enabled}/${total}`));
    btn.append(top, makeEl("small", "mk-feat-preset-desc", preset.description));
    btn.addEventListener("click", () => {
      onChange?.({ ...preset.features }, { presetId: preset.id, presetLabel: preset.label });
      toast?.(`“${preset.label}” profili uygulandı.`, "success");
      refresh();
    });
    presetBtns.set(preset.id, btn);
    presetsRow.appendChild(btn);
  }

  const searchWrap = makeEl("label", "mk-feat-search-wrap");
  searchWrap.appendChild(renderIcon("search", 15));
  const searchInput = document.createElement("input");
  searchInput.type = "search";
  searchInput.className = "mk-feat-search";
  searchInput.placeholder = "Modül veya özellik ara…";
  searchInput.setAttribute("aria-label", "Modül veya özellik ara");
  searchInput.autocomplete = "off";
  searchWrap.appendChild(searchInput);

  controls.append(presetsRow, searchWrap);
  dialog.appendChild(controls);

  // Body (groups + toggle cards)
  const body = makeEl("div", "mk-feat-body");
  dialog.appendChild(body);

  // Footer
  const foot = makeEl("footer", "mk-feat-foot");
  const note = makeEl(
    "p",
    "mk-feat-safety",
    "Kapatılan özellikler yalnızca arayüz araçlarını gizler; notlarınızdaki mevcut Markdown verileri hiçbir zaman silinmez veya bozulmaz."
  );
  const kbdHint = makeEl("span", "mk-feat-kbd mono", "Ctrl + ,");
  foot.append(note, kbdHint);
  dialog.appendChild(foot);

  let searchQuery = "";
  const toggleInputs = new Map();
  const cardEls = new Map();
  const groupRefs = new Map();

  function readCurrent() {
    return normalizeFeatures(typeof getFeatures === "function" ? getFeatures() : DEFAULT_FEATURES);
  }

  function syncStateUi() {
    const cur = readCurrent();
    const { enabled, total } = countEnabledFeatures(cur);
    countPill.textContent = `${enabled} / ${total} açık`;
    const activePresetId = detectActivePreset(cur);
    const activePreset = FEATURE_PRESETS.find((p) => p.id === activePresetId);
    presetPill.textContent = activePreset ? activePreset.label : "Özel";
    presetPill.classList.toggle("is-custom", !activePreset);

    for (const [id, btn] of presetBtns.entries()) {
      const active = id === activePresetId;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    }

    for (const [id, input] of toggleInputs.entries()) {
      const on = !!cur[id];
      if (input.checked !== on) input.checked = on;
      const card = cardEls.get(id);
      if (card) {
        card.classList.toggle("is-enabled", on);
        card.classList.toggle("is-disabled", !on);
      }
    }

    for (const [groupId, ref] of groupRefs.entries()) {
      const groupEnabled = ref.allIds.filter((id) => cur[id]).length;
      const allOn = groupEnabled === ref.allIds.length;
      ref.countEl.textContent = `${groupEnabled}/${ref.allIds.length}`;
      ref.toggleBtn.textContent = allOn ? "Grubu Kapat" : "Grubu Aç";
      ref.allOn = allOn;
    }
  }

  function renderBody() {
    const cur = readCurrent();
    const q = foldTr(searchQuery.trim());
    body.textContent = "";
    toggleInputs.clear();
    cardEls.clear();
    groupRefs.clear();

    let renderedCount = 0;

    for (const group of FEATURE_GROUPS) {
      const items = FEATURE_CATALOG.filter((item) => {
        if (item.group !== group.id) return false;
        if (!q) return true;
        return foldTr(`${item.title} ${item.description} ${item.badge} ${item.keywords} ${group.title}`).includes(q);
      });
      if (!items.length) continue;
      renderedCount += items.length;

      const section = makeEl("section", "mk-feat-group");
      const gHead = makeEl("div", "mk-feat-group-head");
      const gText = makeEl("div", "mk-feat-group-text");
      const gTitleRow = makeEl("div", "mk-feat-group-title-row");
      gTitleRow.appendChild(makeEl("h3", "mk-feat-group-title", group.title));
      const groupAllItems = FEATURE_CATALOG.filter((item) => item.group === group.id);
      const groupAllIds = groupAllItems.map((item) => item.id);
      const groupEnabled = groupAllIds.filter((id) => cur[id]).length;
      const groupCountEl = makeEl("span", "mk-feat-group-count mono", `${groupEnabled}/${groupAllIds.length}`);
      gTitleRow.appendChild(groupCountEl);
      gText.append(gTitleRow, makeEl("p", "mk-feat-group-desc", group.description));

      const gRef = { allIds: groupAllIds, countEl: groupCountEl, toggleBtn: null, allOn: groupEnabled === groupAllIds.length };
      const gToggleBtn = makeEl("button", "mini-btn mk-feat-group-toggle", gRef.allOn ? "Grubu Kapat" : "Grubu Aç");
      gToggleBtn.type = "button";
      gRef.toggleBtn = gToggleBtn;
      gToggleBtn.addEventListener("click", () => {
        const patch = {};
        const nextVal = !gRef.allOn;
        for (const id of groupAllIds) patch[id] = nextVal;
        onChange?.(patch, { groupId: group.id });
        syncStateUi();
      });
      groupRefs.set(group.id, gRef);

      gHead.append(gText, gToggleBtn);
      section.appendChild(gHead);

      const grid = makeEl("div", "mk-feat-grid");
      for (const item of items) {
        const on = !!cur[item.id];
        const card = makeEl("label", `mk-feat-card${on ? " is-enabled" : " is-disabled"}`);
        card.dataset.featureId = item.id;

        const ic = makeEl("span", "mk-feat-card-icon");
        ic.appendChild(renderIcon(item.iconName, 17));

        const info = makeEl("span", "mk-feat-card-info");
        const nameRow = makeEl("span", "mk-feat-card-title-row");
        nameRow.appendChild(makeEl("strong", "mk-feat-card-title", item.title));
        if (item.badge) {
          const badgeCls = item.badge === "Kişisel"
            ? "mk-feat-badge is-personal mono"
            : "mk-feat-badge mono";
          nameRow.appendChild(makeEl("span", badgeCls, item.badge));
        }
        info.append(nameRow, makeEl("span", "mk-feat-card-desc", item.description));

        const sw = makeEl("span", "switch mk-feat-switch");
        const input = document.createElement("input");
        input.type = "checkbox";
        input.checked = on;
        input.setAttribute("aria-label", item.title);
        input.addEventListener("change", () => {
          onChange?.({ [item.id]: input.checked }, { featureId: item.id });
          syncStateUi();
        });
        sw.append(input, makeEl("span", "switch-track"));
        toggleInputs.set(item.id, input);
        cardEls.set(item.id, card);

        card.append(ic, info, sw);
        grid.appendChild(card);
      }
      section.appendChild(grid);
      body.appendChild(section);
    }

    if (!renderedCount) {
      body.appendChild(makeEl("p", "mk-feat-empty", "Aramanızla eşleşen özellik veya modül bulunamadı."));
    }
  }

  function refresh() {
    syncStateUi();
  }

  searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value || "";
    renderBody();
  });

  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });

  document.body.appendChild(backdrop);
  const focusObs = observeDialogFocus(backdrop, { initialFocus: searchInput });

  function open() {
    searchQuery = "";
    searchInput.value = "";
    renderBody();
    syncStateUi();
    backdrop.hidden = false;
    requestAnimationFrame(() => searchInput.focus());
  }

  function close() {
    if (backdrop.hidden) return;
    backdrop.hidden = true;
  }

  function toggle() {
    if (backdrop.hidden) open();
    else close();
  }

  function destroy() {
    focusObs?.disconnect?.();
    backdrop.remove();
  }

  return {
    el: backdrop,
    open,
    close,
    toggle,
    isOpen: () => !backdrop.hidden,
    refresh,
    destroy,
    getMeta: (id) => FEATURE_BY_ID.get(id) || null,
  };
}
