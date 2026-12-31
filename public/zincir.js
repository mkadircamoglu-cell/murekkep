(() => {
  'use strict';

  const TR_DAYS = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];
  const TR_DAYS_SHORT = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
  const TR_MONTHS = [
    'Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran',
    'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık',
  ];
  const TR_MONTHS_SHORT = [
    'Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz',
    'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara',
  ];

  const WEEK1_UTC = Date.UTC(2027, 0, 4);
  const DAY_MS = 86400000;

  function dateKeyFor(week1Based, dayIdx0To6) {
    const ms = WEEK1_UTC + ((week1Based - 1) * 7 + dayIdx0To6) * DAY_MS;
    const d = new Date(ms);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  }

  function parseDateKey(dateKey) {
    const [y, m, d] = dateKey.split('-').map(Number);
    return { y, m, d };
  }

  function formatDateTR(dateKey, dayIdx) {
    const { y, m, d } = parseDateKey(dateKey);
    const dayName = typeof dayIdx === 'number' ? ` ${TR_DAYS[dayIdx]}` : '';
    return `${d} ${TR_MONTHS[m - 1]} ${y}${dayName}`;
  }

  function formatShortTR(dateKey) {
    const { m, d } = parseDateKey(dateKey);
    return `${d} ${TR_MONTHS_SHORT[m - 1]}`;
  }

  function strokeRoleLabel(dayIdx) {
    if (dayIdx < 4) return `${dayIdx + 1}. Gün · Daire Yayı`;
    return `${dayIdx + 1}. Gün · ${dayIdx - 3}. Güneş Işığı`;
  }

  function findWeekDayForDate(dateKey) {
    const { y, m, d } = parseDateKey(dateKey);
    const diff = Math.round((Date.UTC(y, m - 1, d) - WEEK1_UTC) / DAY_MS);
    if (diff < 0 || diff >= 364) return null;
    return { week: Math.floor(diff / 7) + 1, dayIdx: diff % 7 };
  }

  function parseColorRgb(colorStr) {
    if (!colorStr) return null;
    const s = colorStr.trim();
    const hex3 = s.match(/^#([0-9a-fA-F]{3})$/);
    if (hex3) {
      return [
        parseInt(hex3[1][0] + hex3[1][0], 16),
        parseInt(hex3[1][1] + hex3[1][1], 16),
        parseInt(hex3[1][2] + hex3[1][2], 16),
      ];
    }
    const hex6 = s.match(/^#([0-9a-fA-F]{6})$/);
    if (hex6) {
      return [
        parseInt(hex6[1].slice(0, 2), 16),
        parseInt(hex6[1].slice(2, 4), 16),
        parseInt(hex6[1].slice(4, 6), 16),
      ];
    }
    const rgb = s.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
    if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
    return null;
  }

  function isColorDark(colorStr) {
    const rgb = parseColorRgb(colorStr);
    if (!rgb) return true;
    const lum = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
    return lum < 0.52;
  }

  const els = {
    paper: document.getElementById('zk-paper'),
    svgHost: document.getElementById('zk-svg-host'),
    bgImage: document.getElementById('zk-bg-image'),
    bgVeil: document.getElementById('zk-bg-veil'),
    btnAppearance: document.getElementById('btn-appearance'),
    btnToday: document.getElementById('btn-today'),
    saveStatus: document.getElementById('save-status'),
    statWeeks: document.getElementById('stat-weeks'),
    statDays: document.getElementById('stat-days'),
    statStreak: document.getElementById('stat-streak'),
    tooltip: document.getElementById('zk-tooltip'),
    daybarWeek: document.getElementById('daybar-week'),
    daybarDate: document.getElementById('daybar-date'),
    daybarSub: document.getElementById('daybar-sub'),
    daybarActions: document.getElementById('daybar-actions'),
    daybarToggleBtn: document.getElementById('daybar-toggle-btn'),
    daybarJournalBtn: document.getElementById('daybar-journal-btn'),
    daybarMurekkepLink: document.getElementById('daybar-murekkep-link'),
    themePop: document.getElementById('zk-theme-popover'),
    themePopClose: document.getElementById('theme-pop-close'),
    presetGrid: document.getElementById('zk-preset-grid'),
    inputCustomColor: document.getElementById('input-custom-color'),
    customColorHex: document.getElementById('custom-color-hex'),
    btnBgUpload: document.getElementById('btn-bg-upload'),
    btnBgUse: document.getElementById('btn-bg-use'),
    btnBgClear: document.getElementById('btn-bg-clear'),
    inputBgFile: document.getElementById('input-bg-file'),
    dimRow: document.getElementById('zk-dim-row'),
    inputBgDim: document.getElementById('input-bg-dim'),
    bgDimVal: document.getElementById('bg-dim-val'),
    inputShowLegend: document.getElementById('input-show-legend'),
    popover: document.getElementById('zk-week-popover'),
    popTitle: document.getElementById('pop-title'),
    popRange: document.getElementById('pop-range'),
    popCount: document.getElementById('pop-count'),
    popDays: document.getElementById('pop-days'),
    popClose: document.getElementById('pop-close'),
    drawerBackdrop: document.getElementById('zk-drawer-backdrop'),
    drawer: document.getElementById('zk-drawer'),
    drawerKicker: document.getElementById('drawer-kicker'),
    drawerTitle: document.getElementById('drawer-title'),
    drawerClose: document.getElementById('drawer-close'),
    drawerDoneCheck: document.getElementById('drawer-done-check'),
    drawerDoneLabel: document.getElementById('drawer-done-label'),
    drawerSaveStatus: document.getElementById('drawer-save-status'),
    drawerOpenFull: document.getElementById('drawer-open-full'),
    drawerEmpty: document.getElementById('drawer-empty'),
    drawerEmptyPath: document.getElementById('drawer-empty-path'),
    drawerCreateBtn: document.getElementById('drawer-create-btn'),
    drawerEditorWrap: document.getElementById('drawer-editor-wrap'),
    drawerNotePath: document.getElementById('drawer-note-path'),
    drawerSaveBtn: document.getElementById('drawer-save-btn'),
    drawerTextarea: document.getElementById('drawer-textarea'),
  };

  const clientId = `zk-${Math.random().toString(36).slice(2, 10)}`;
  const isEmbed = new URLSearchParams(window.location.search).has('embed') && window.parent !== window;
  if (isEmbed) document.body.classList.add('is-embed');
  const svgCache = {};

  let parentTheme = {
    paper: '#0f1713',
    surface: '#141f1a',
    ink: '#edf2ee',
    muted: '#94a69b',
    line: 'rgba(255, 255, 255, 0.1)',
    chip: 'rgba(255, 255, 255, 0.06)',
    colorScheme: 'dark',
    hasCustomBg: false,
    bgVeil: '35%',
    bgBlur: '0px',
    bgOpacity: 65,
  };
  let murekkepBgInfo = null; // used if opened standalone without parent iframe

  let state = {
    version: 1,
    year: 2027,
    layout: 'sonsuzluk',
    goalText: '',
    yearName: '',
    appearance: {
      preset: 'murekkep',
      customColor: '#0e1411',
      showLegend: false,
      bgDim: 45,
    },
    days: {},
    updatedAt: null,
  };
  let hasBgImage = false;
  let bgVersion = 0;
  let serverToday = '2027-01-04';
  let journalFolder = 'Günlük';
  let journalMap = {};
  let selectedDay = null;
  let drawerDay = null;
  let drawerNotePath = null;
  let drawerDirty = false;
  let saveTimer = null;
  let textSaveTimer = null;
  let journalSaveTimer = null;
  let openPopoverWeek = null;

  function postToParent(payload) {
    if (!isEmbed) return false;
    try {
      window.parent.postMessage(payload, window.location.origin);
      return true;
    } catch {
      return false;
    }
  }

  window.addEventListener('message', (ev) => {
    if (ev.origin !== window.location.origin) return;
    const msg = ev.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'murekkep:theme' && msg.theme) {
      parentTheme = { ...parentTheme, ...msg.theme };
      applyAppearance();
    } else if (msg.type === 'murekkep:refresh-zincir') {
      void fetchState().then(() => {
        applyAppearance();
        renderAllWeeks();
      });
    }
  });

  function setSavePill(text, cls = '') {
    els.saveStatus.textContent = text;
    els.saveStatus.className = `zk-save-pill${cls ? ' ' + cls : ''}`;
  }

  function applyAppearance() {
    const ap = state.appearance || { preset: 'murekkep', customColor: '#0e1411', showLegend: false, bgDim: 45 };
    const r = document.documentElement.style;

    let bg = '#0f1713';
    let dark = true;
    if (ap.preset === 'abanoz') {
      bg = '#080708';
      dark = true;
    } else if (ap.preset === 'kagit') {
      bg = '#ffffff';
      dark = false;
    } else if (ap.preset === 'krem') {
      bg = '#f5efe4';
      dark = false;
    } else if (ap.preset === 'custom') {
      bg = ap.customColor || '#0e1411';
      dark = isColorDark(bg);
    } else if (ap.preset === 'image') {
      bg = '#080708';
      dark = true;
    } else {
      // 'murekkep' -> follow parent active theme & existing Mürekkep wallpaper seamlessly!
      bg = parentTheme.paper || '#0f1713';
      dark = isColorDark(bg);
    }

    const useCustomZincirBg = ap.preset === 'image' && hasBgImage;
    const useMurekkepParentBg = ap.preset === 'murekkep' && isEmbed && Boolean(parentTheme.hasCustomBg);
    const useMurekkepStandaloneBg = ap.preset === 'murekkep' && !isEmbed && Boolean(murekkepBgInfo && murekkepBgInfo.kind && murekkepBgInfo.kind !== 'none');
    const anyImageBg = useCustomZincirBg || useMurekkepParentBg || useMurekkepStandaloneBg;
    const effectiveDark = anyImageBg ? true : dark;

    // CRITICAL for Chromium iframe transparency: root color-scheme MUST match parent when transparent!
    r.colorScheme = useMurekkepParentBg ? (parentTheme.colorScheme || 'dark') : (effectiveDark ? 'dark' : 'light');

    document.body.classList.toggle('theme-dark', effectiveDark);
    document.body.classList.toggle('theme-light', !effectiveDark);
    document.body.classList.toggle('has-wallpaper', anyImageBg);
    document.body.classList.toggle('show-legend', Boolean(ap.showLegend));
    document.body.classList.toggle('transparent-canvas', useMurekkepParentBg);
    document.documentElement.classList.toggle('transparent-canvas', useMurekkepParentBg);

    r.setProperty('--canvas-bg', useMurekkepParentBg ? 'transparent' : bg);

    if (useCustomZincirBg) {
      r.setProperty('--app-bg', '#080708');
      r.setProperty('--disc-empty-bg', 'rgba(10, 12, 12, 0.56)');
      r.setProperty('--bar-bg', 'rgba(12, 12, 14, 0.62)');
      r.setProperty('--bar-ink', '#f2ece2');
      r.setProperty('--bar-muted', '#b8b1a6');
      r.setProperty('--bar-line', 'rgba(255, 255, 255, 0.14)');
      r.setProperty('--chip-bg', 'rgba(255, 255, 255, 0.08)');
      r.setProperty('--pop-bg', '#161417');
      r.setProperty('--pop-ink', '#f2ece2');
      r.setProperty('--pop-muted', '#a6a098');
      r.setProperty('--pop-line', 'rgba(255, 255, 255, 0.14)');
      els.bgImage.hidden = false;
      els.bgVeil.hidden = false;
      els.bgImage.style.filter = 'none';
      els.bgImage.style.transform = 'none';
      els.bgImage.style.backgroundImage = `url('/api/zincir/bg?v=${bgVersion}')`;
      els.bgVeil.style.background = `rgba(8, 7, 8, ${(ap.bgDim ?? 45) / 100})`;
    } else if (useMurekkepStandaloneBg) {
      const bgUrl = murekkepBgInfo.kind === 'url' && murekkepBgInfo.url
        ? murekkepBgInfo.url
        : `/api/prefs/bg?v=${murekkepBgInfo.version || 0}`;
      const blurPx = Number(murekkepBgInfo.blur) || 0;
      const veilPct = Math.max(0, Math.min(95, 100 - (Number(murekkepBgInfo.opacity) || 65)));
      r.setProperty('--app-bg', bg);
      r.setProperty('--disc-empty-bg', 'rgba(10, 16, 13, 0.52)');
      r.setProperty('--bar-bg', 'rgba(12, 20, 16, 0.62)');
      r.setProperty('--bar-ink', '#edf2ee');
      r.setProperty('--bar-muted', '#a5b7ac');
      r.setProperty('--bar-line', 'rgba(255, 255, 255, 0.12)');
      r.setProperty('--chip-bg', 'rgba(255, 255, 255, 0.08)');
      els.bgImage.hidden = false;
      els.bgVeil.hidden = false;
      els.bgImage.style.filter = blurPx > 0 ? `blur(${blurPx}px)` : 'none';
      els.bgImage.style.transform = blurPx > 0 ? 'scale(1.05)' : 'none';
      els.bgImage.style.backgroundImage = `url('${bgUrl}')`;
      els.bgVeil.style.background = `color-mix(in srgb, ${bg} ${veilPct}%, transparent)`;
    } else if (useMurekkepParentBg) {
      // Seamless passthrough of Mürekkep's own .custom-bg-layer with identical .page-scroll veil!
      els.bgImage.hidden = true;
      els.bgVeil.hidden = true;
      const veil = parentTheme.bgVeil || '35%';
      r.setProperty('--app-bg', `color-mix(in srgb, ${parentTheme.paper || '#0f1713'} ${veil}, transparent)`);
      r.setProperty('--disc-empty-bg', 'rgba(10, 16, 13, 0.50)');
      r.setProperty('--bar-bg', `color-mix(in srgb, ${parentTheme.surface || '#141f1a'} 72%, transparent)`);
      r.setProperty('--bar-ink', parentTheme.ink || '#edf2ee');
      r.setProperty('--bar-muted', parentTheme.muted || '#9fb0a6');
      r.setProperty('--bar-line', parentTheme.line || 'rgba(255, 255, 255, 0.12)');
      r.setProperty('--chip-bg', 'rgba(255, 255, 255, 0.09)');
      r.setProperty('--pop-bg', parentTheme.surface || '#141f1a');
      r.setProperty('--pop-ink', parentTheme.ink || '#edf2ee');
      r.setProperty('--pop-muted', parentTheme.muted || '#9fb0a6');
      r.setProperty('--pop-line', parentTheme.line || 'rgba(255, 255, 255, 0.12)');
    } else {
      els.bgImage.hidden = true;
      els.bgVeil.hidden = true;
      r.setProperty('--app-bg', bg);
      r.setProperty('--disc-empty-bg', bg);
      if (ap.preset === 'murekkep' && parentTheme.surface) {
        r.setProperty('--bar-bg', parentTheme.surface);
        r.setProperty('--bar-ink', parentTheme.ink);
        r.setProperty('--bar-muted', parentTheme.muted);
        r.setProperty('--bar-line', parentTheme.line);
        r.setProperty('--chip-bg', parentTheme.chip);
        r.setProperty('--pop-bg', parentTheme.surface);
        r.setProperty('--pop-ink', parentTheme.ink);
        r.setProperty('--pop-muted', parentTheme.muted);
        r.setProperty('--pop-line', parentTheme.line);
      } else if (effectiveDark) {
        r.setProperty('--bar-bg', 'rgba(14, 13, 15, 0.86)');
        r.setProperty('--bar-ink', '#f0eae2');
        r.setProperty('--bar-muted', '#9c9490');
        r.setProperty('--bar-line', 'rgba(255, 255, 255, 0.1)');
        r.setProperty('--chip-bg', 'rgba(255, 255, 255, 0.065)');
        r.setProperty('--pop-bg', '#161417');
        r.setProperty('--pop-ink', '#f0eae2');
        r.setProperty('--pop-muted', '#9c9490');
        r.setProperty('--pop-line', 'rgba(255, 255, 255, 0.12)');
      } else {
        r.setProperty('--bar-bg', 'rgba(255, 255, 255, 0.9)');
        r.setProperty('--bar-ink', '#241d15');
        r.setProperty('--bar-muted', '#6f6659');
        r.setProperty('--bar-line', 'rgba(36, 29, 21, 0.12)');
        r.setProperty('--chip-bg', 'rgba(36, 29, 21, 0.055)');
        r.setProperty('--pop-bg', '#ffffff');
        r.setProperty('--pop-ink', '#241d15');
        r.setProperty('--pop-muted', '#6f6659');
        r.setProperty('--pop-line', '#ddd5c9');
      }
    }

    // Update SVG viewBox (cropped full-screen vs full PDF with legend)
    const svg = els.svgHost.querySelector('svg.zk-svg');
    if (svg) {
      const vb = ap.showLegend ? svg.dataset.vbFull : svg.dataset.vbCrop;
      if (vb) svg.setAttribute('viewBox', vb);
    }

    // Sync appearance popover UI
    els.presetGrid.querySelectorAll('.zk-preset-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.preset === ap.preset);
    });
    els.inputCustomColor.value = ap.customColor || '#0e1411';
    els.customColorHex.textContent = (ap.customColor || '#0e1411').toUpperCase();
    els.inputShowLegend.checked = Boolean(ap.showLegend);
    els.inputBgDim.value = String(ap.bgDim ?? 45);
    els.bgDimVal.textContent = String(ap.bgDim ?? 45);
    if (els.btnBgUse) els.btnBgUse.hidden = !(hasBgImage && ap.preset !== 'image');
    els.btnBgClear.hidden = !hasBgImage;
    els.dimRow.hidden = !useCustomZincirBg;
  }

  function isDayDone(dateKey) {
    return Boolean(state.days && state.days[dateKey] && state.days[dateKey].done);
  }

  function weekStats(weekNum) {
    let total = 0;
    for (let i = 0; i < 7; i++) {
      if (isDayDone(dateKeyFor(weekNum, i))) total++;
    }
    const level = total >= 4 ? Math.min(4, total - 3) : 0;
    return { total, level };
  }

  async function fetchState() {
    const res = await fetch('/api/zincir', { cache: 'no-store' });
    if (!res.ok) throw new Error('Sunucu hatası');
    const data = await res.json();
    state = data.state || state;
    if (!state.appearance) {
      state.appearance = { preset: 'murekkep', customColor: '#0e1411', showLegend: false, bgDim: 45 };
    }
    hasBgImage = Boolean(data.hasBgImage);
    bgVersion = data.bgVersion || 0;
    serverToday = data.today || serverToday;
    journalFolder = data.journalFolder || 'Günlük';
    journalMap = data.journalMap || {};
    syncInlineInputs();
    setSavePill('Kaydedildi ✓');
  }

  function mountInlineInputs() {
    const svg = els.svgHost.querySelector('svg.zk-svg');
    if (!svg) return;
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const XHTML_NS = 'http://www.w3.org/1999/xhtml';
    const specs = [
      { attr: 'goalBox', id: 'input-goal', ph: 'Hedefini ölçüsüyle yaz…', max: 200 },
      { attr: 'yearBox', id: 'input-year-name', ph: 'İlk', max: 80 },
    ];
    for (const sp of specs) {
      const box = svg.dataset[sp.attr];
      if (!box) continue;
      const [x, y, w, h] = box.split(',');
      const fo = document.createElementNS(SVG_NS, 'foreignObject');
      fo.setAttribute('x', x);
      fo.setAttribute('y', y);
      fo.setAttribute('width', w);
      fo.setAttribute('height', h);
      const inp = document.createElementNS(XHTML_NS, 'input');
      inp.setAttribute('type', 'text');
      inp.setAttribute('id', sp.id);
      inp.setAttribute('class', `zk-inline-input ${sp.id}`);
      inp.setAttribute('placeholder', sp.ph);
      inp.setAttribute('maxlength', String(sp.max));
      inp.setAttribute('autocomplete', 'off');
      fo.appendChild(inp);
      svg.appendChild(fo);
    }
  }

  function syncInlineInputs() {
    const gInp = els.svgHost.querySelector('#input-goal');
    const yInp = els.svgHost.querySelector('#input-year-name');
    if (gInp && document.activeElement !== gInp) gInp.value = state.goalText || '';
    if (yInp && document.activeElement !== yInp) yInp.value = state.yearName || '';
  }

  async function persistStateNow() {
    setSavePill('Kaydediliyor…', 'is-saving');
    try {
      const res = await fetch('/api/zincir', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Murekkep-Client': clientId },
        body: JSON.stringify({
          layout: state.layout,
          goalText: state.goalText,
          yearName: state.yearName,
          appearance: state.appearance,
          days: state.days,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data.state) state = data.state;
      if (data.journalMap) journalMap = data.journalMap;
      setSavePill('Kaydedildi ✓');
    } catch (err) {
      console.error('[zincir] save failed:', err);
      setSavePill('Kaydedilemedi!', 'is-error');
    }
  }

  function scheduleSave(delay = 120) {
    clearTimeout(saveTimer);
    setSavePill('Kaydediliyor…', 'is-saving');
    saveTimer = setTimeout(() => { void persistStateNow(); }, delay);
  }

  async function loadLayout(_layoutName, { save = false } = {}) {
    const target = 'sonsuzluk';
    state.layout = target;
    els.paper.dataset.layout = target;
    closeWeekPopover();

    if (!svgCache[target]) {
      const url = '/zincir-sonsuzluk.svg?v=6';
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error(`SVG yüklenemedi: ${url}`);
      svgCache[target] = await res.text();
    }
    els.svgHost.innerHTML = svgCache[target];
    mountInlineInputs();
    bindSvgEvents();
    syncInlineInputs();
    applyAppearance();
    renderAllWeeks();

    if (save) scheduleSave(50);
  }

  function renderWeek(weekNum) {
    const { level } = weekStats(weekNum);
    const disc = els.svgHost.querySelector(`#zk-disc-${weekNum}`);
    if (disc) {
      disc.classList.remove('sun-1', 'sun-2', 'sun-3', 'sun-4', 'is-today-week');
      if (level >= 1) disc.classList.add(`sun-${level}`);
      const todayInfo = findWeekDayForDate(serverToday);
      if (todayInfo && todayInfo.week === weekNum) disc.classList.add('is-today-week');
    }

    // Flip week Monday number color to crisp dark ink when sitting on yellow sun!
    els.svgHost.querySelectorAll(`.zk-week-num[data-week="${weekNum}"]`).forEach((g) => {
      g.classList.toggle('on-sun', level >= 1);
    });

    for (let dayIdx = 0; dayIdx < 7; dayIdx++) {
      const dKey = dateKeyFor(weekNum, dayIdx);
      const done = isDayDone(dKey);
      const stroke = els.svgHost.querySelector(`#zk-s-${weekNum}-${dayIdx}`);
      if (!stroke) continue;
      stroke.classList.toggle('is-done', done);
      stroke.classList.toggle('has-journal', Boolean(journalMap[dKey]));
      stroke.classList.toggle('is-selected', Boolean(selectedDay && selectedDay.date === dKey));
      stroke.classList.remove('ray-tone-2', 'ray-tone-3', 'ray-tone-4');
      if (done && dayIdx >= 4 && level >= 2) {
        stroke.classList.add(`ray-tone-${level}`);
      }
    }
  }

  function renderStats() {
    let completedWeeks = 0;
    let totalDays = 0;
    let curStreak = 0;
    let maxStreak = 0;
    for (let w = 1; w <= 52; w++) {
      const st = weekStats(w);
      totalDays += st.total;
      if (st.total >= 4) {
        completedWeeks++;
        curStreak++;
        if (curStreak > maxStreak) maxStreak = curStreak;
      } else {
        curStreak = 0;
      }
    }
    els.statWeeks.textContent = `${completedWeeks} / 52`;
    els.statDays.textContent = `${totalDays} / 364`;
    els.statStreak.textContent = `${maxStreak} hafta`;
    postToParent({ type: 'murekkep:zincir-stats', completedWeeks, totalDays });
  }

  function renderAllWeeks() {
    for (let w = 1; w <= 52; w++) renderWeek(w);
    renderStats();
    renderDaybar();
    if (openPopoverWeek) renderWeekPopoverBody(openPopoverWeek);
  }

  function renderDaybar() {
    if (!selectedDay) {
      els.daybarWeek.textContent = '2027';
      els.daybarDate.textContent = 'Bir çizgiye tıkla';
      els.daybarSub.textContent = 'Sol tık: tamamla · Sağ tık: hızlı günlük';
      els.daybarActions.hidden = true;
      return;
    }
    const { week, dayIdx, date } = selectedDay;
    const done = isDayDone(date);
    const st = weekStats(week);
    const jPath = journalMap[date] || `${journalFolder}/${date}.md`;
    const hasJ = Boolean(journalMap[date]);

    els.daybarWeek.textContent = `H${String(week).padStart(2, '0')}`;
    els.daybarDate.textContent = formatDateTR(date, dayIdx);
    const toneName = st.level === 0
      ? `${st.total}/4`
      : st.level === 1 ? '4/7 · En koyu sarı'
      : st.level === 2 ? '5/7 · +1 ışın'
      : st.level === 3 ? '6/7 · +2 ışın'
      : '7/7 · +3 ışın (En açık)';
    els.daybarSub.textContent = `${strokeRoleLabel(dayIdx)} · ${toneName} · Günlük: ${hasJ ? 'Var ✓' : 'Yok'}`;
    els.daybarActions.hidden = false;

    els.daybarToggleBtn.textContent = done ? 'Tamamlandı ✓' : 'Tamamla';
    els.daybarToggleBtn.classList.toggle('is-done', done);
    els.daybarJournalBtn.textContent = hasJ ? 'Günlüğü Aç' : 'Günlük Oluştur';
    els.daybarMurekkepLink.href = `/#/not/${encodeURIComponent(jPath)}`;
  }

  function selectDay(week, dayIdx, date) {
    const prevWeek = selectedDay?.week;
    selectedDay = { week, dayIdx, date };
    if (prevWeek && prevWeek !== week) renderWeek(prevWeek);
    renderWeek(week);
    renderDaybar();
  }

  function toggleDay(week, dayIdx, date) {
    if (!state.days) state.days = {};
    if (isDayDone(date)) delete state.days[date];
    else state.days[date] = { done: true, updatedAt: new Date().toISOString() };
    selectDay(week, dayIdx, date);
    renderWeek(week);
    renderStats();
    if (openPopoverWeek === week) renderWeekPopoverBody(week);
    if (drawerDay && drawerDay.date === date) {
      els.drawerDoneCheck.checked = isDayDone(date);
      els.drawerDoneLabel.textContent = isDayDone(date) ? 'Bu gün tamamlandı ✓' : 'Bu gün tamamlanmadı';
    }
    scheduleSave(80);
  }

  function showTooltip(e, week, dayIdx, date) {
    const done = isDayDone(date);
    const hasJ = Boolean(journalMap[date]);
    const st = weekStats(week);
    const toneInfo = st.level > 0 ? ` · Sarı Ton ${st.level}/4` : ` · Hafta ${st.total}/7`;
    els.tooltip.innerHTML = `
      <div class="zk-tt-top">H${String(week).padStart(2, '0')} · ${formatDateTR(date, dayIdx)}</div>
      <div class="zk-tt-meta">${strokeRoleLabel(dayIdx)}</div>
      <div class="zk-tt-meta">Durum: <strong>${done ? 'Tamamlandı ✓' : 'Bekliyor'}</strong>${toneInfo}</div>
      <div class="zk-tt-meta">Günlük: <strong>${hasJ ? 'Mevcut ✓' : 'Henüz yok'}</strong> (${journalFolder}/${date}.md)</div>
      <div class="zk-tt-hint">Sol tık: İşaretle · Sağ tık: Hızlı günlük</div>
    `;
    els.tooltip.hidden = false;
    moveTooltip(e);
  }

  function moveTooltip(e) {
    if (els.tooltip.hidden) return;
    const pad = 14;
    const tw = els.tooltip.offsetWidth || 240;
    const th = els.tooltip.offsetHeight || 95;
    let x = e.clientX + pad;
    let y = e.clientY + pad;
    if (x + tw > window.innerWidth - 10) x = e.clientX - tw - pad;
    if (y + th > window.innerHeight - 10) y = e.clientY - th - pad;
    els.tooltip.style.left = `${Math.max(8, x)}px`;
    els.tooltip.style.top = `${Math.max(8, y)}px`;
  }

  function hideTooltip() {
    els.tooltip.hidden = true;
  }

  function bindSvgEvents() {
    const gInp = els.svgHost.querySelector('#input-goal');
    const yInp = els.svgHost.querySelector('#input-year-name');
    if (gInp) {
      gInp.addEventListener('input', () => {
        state.goalText = gInp.value;
        clearTimeout(textSaveTimer);
        setSavePill('Kaydediliyor…', 'is-saving');
        textSaveTimer = setTimeout(() => { void persistStateNow(); }, 350);
      });
    }
    if (yInp) {
      yInp.addEventListener('input', () => {
        state.yearName = yInp.value;
        clearTimeout(textSaveTimer);
        setSavePill('Kaydediliyor…', 'is-saving');
        textSaveTimer = setTimeout(() => { void persistStateNow(); }, 350);
      });
    }

    els.svgHost.querySelectorAll('.zk-hit').forEach((hit) => {
      const week = Number(hit.dataset.week);
      const dayIdx = Number(hit.dataset.day);
      const date = hit.dataset.date;
      const stroke = els.svgHost.querySelector(`#zk-s-${week}-${dayIdx}`);

      hit.addEventListener('mouseenter', (e) => {
        if (stroke) stroke.classList.add('is-hover');
        showTooltip(e, week, dayIdx, date);
      });
      hit.addEventListener('mousemove', moveTooltip);
      hit.addEventListener('mouseleave', () => {
        if (stroke) stroke.classList.remove('is-hover');
        hideTooltip();
      });
      hit.addEventListener('click', (e) => {
        e.stopPropagation();
        closeWeekPopover();
        closeThemePopover();
        if (e.altKey || e.ctrlKey || e.metaKey) {
          selectDay(week, dayIdx, date);
          void openJournalDrawer({ week, dayIdx, date });
        } else {
          toggleDay(week, dayIdx, date);
        }
      });
      hit.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        hideTooltip();
        closeWeekPopover();
        closeThemePopover();
        selectDay(week, dayIdx, date);
        void openJournalDrawer({ week, dayIdx, date });
      });
    });

    els.svgHost.querySelectorAll('.zk-week-center').forEach((c) => {
      const week = Number(c.dataset.week);
      c.addEventListener('click', (e) => {
        e.stopPropagation();
        hideTooltip();
        closeThemePopover();
        openWeekPopover(week, e.clientX, e.clientY);
      });
    });
  }

  /* WEEK 7-DAY POPOVER */
  function openWeekPopover(weekNum, clickX, clickY) {
    openPopoverWeek = weekNum;
    renderWeekPopoverBody(weekNum);
    els.popover.hidden = false;
    const pw = els.popover.offsetWidth || 300;
    const ph = els.popover.offsetHeight || 310;
    let x = clickX + 12;
    let y = clickY - 20;
    if (x + pw > window.innerWidth - 12) x = clickX - pw - 12;
    if (y + ph > window.innerHeight - 12) y = window.innerHeight - ph - 12;
    els.popover.style.left = `${Math.max(10, x)}px`;
    els.popover.style.top = `${Math.max(54, y)}px`;
  }

  function renderWeekPopoverBody(weekNum) {
    const startKey = dateKeyFor(weekNum, 0);
    const endKey = dateKeyFor(weekNum, 6);
    const st = weekStats(weekNum);
    els.popTitle.textContent = `${weekNum}. Hafta`;
    els.popRange.textContent = `${formatShortTR(startKey)} – ${formatShortTR(endKey)} 2027`;
    els.popCount.textContent = st.level > 0 ? `${st.total}/7 · Ton ${st.level}` : `${st.total}/7`;
    els.popDays.innerHTML = '';

    for (let i = 0; i < 7; i++) {
      const dKey = dateKeyFor(weekNum, i);
      const done = isDayDone(dKey);
      const hasJ = Boolean(journalMap[dKey]);
      const row = document.createElement('div');
      row.className = `zk-pop-row${done ? ' is-done' : ''}`;

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'zk-pop-day-btn';
      toggleBtn.innerHTML = `
        <span class="zk-pop-check">${done ? '✓' : ''}</span>
        <span>
          <strong>${TR_DAYS_SHORT[i]} ${formatShortTR(dKey)}</strong>
          <span class="zk-pop-kind"> · ${i < 4 ? `Yay ${i + 1}` : `Işın ${i - 3}`}</span>
        </span>
      `;
      toggleBtn.addEventListener('click', () => { toggleDay(weekNum, i, dKey); });

      const jBtn = document.createElement('button');
      jBtn.type = 'button';
      jBtn.className = `zk-pop-journal-btn${hasJ ? ' has-note' : ''}`;
      jBtn.textContent = hasJ ? 'Günlük ✓' : 'Günlük +';
      jBtn.addEventListener('click', () => {
        closeWeekPopover();
        selectDay(weekNum, i, dKey);
        if (isEmbed) postToParent({ type: 'murekkep:open-journal', date: dKey });
        else void openJournalDrawer({ week: weekNum, dayIdx: i, date: dKey });
      });

      row.appendChild(toggleBtn);
      row.appendChild(jBtn);
      els.popDays.appendChild(row);
    }
  }

  function closeWeekPopover() {
    openPopoverWeek = null;
    els.popover.hidden = true;
  }

  function closeThemePopover() {
    els.themePop.hidden = true;
  }

  /* LIVE MÜREKKEP DAILY JOURNAL DRAWER */
  async function openJournalDrawer(dayObj) {
    drawerDay = dayObj;
    drawerDirty = false;
    const { week, dayIdx, date } = dayObj;
    const expectedPath = journalMap[date] || `${journalFolder}/${date}.md`;
    drawerNotePath = expectedPath;

    els.drawerKicker.textContent = `H${String(week).padStart(2, '0')} · ${strokeRoleLabel(dayIdx)}`;
    els.drawerTitle.textContent = formatDateTR(date, dayIdx);
    els.drawerDoneCheck.checked = isDayDone(date);
    els.drawerDoneLabel.textContent = isDayDone(date) ? 'Bu gün tamamlandı ✓' : 'Bu gün tamamlanmadı';
    els.drawerSaveStatus.textContent = '';
    els.drawerOpenFull.href = `/#/not/${encodeURIComponent(expectedPath)}`;

    els.drawerBackdrop.hidden = false;
    els.drawer.hidden = false;

    if (journalMap[date]) {
      await loadJournalNoteIntoDrawer(journalMap[date]);
    } else {
      try {
        const check = await fetch(`/api/note?path=${encodeURIComponent(expectedPath)}`, { cache: 'no-store' });
        if (check.ok) {
          const data = await check.json();
          journalMap[date] = data.note.path;
          renderWeek(week);
          showDrawerEditor(data.note.path, data.note.content || '');
          return;
        }
      } catch { /* ignore */ }
      els.drawerEmptyPath.textContent = expectedPath;
      els.drawerEmpty.hidden = false;
      els.drawerEditorWrap.hidden = true;
    }
  }

  async function loadJournalNoteIntoDrawer(notePath) {
    els.drawerEmpty.hidden = true;
    els.drawerEditorWrap.hidden = false;
    els.drawerNotePath.textContent = notePath;
    els.drawerTextarea.value = 'Yükleniyor…';
    els.drawerTextarea.disabled = true;
    try {
      const res = await fetch(`/api/note?path=${encodeURIComponent(notePath)}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      showDrawerEditor(data.note.path, data.note.content || '');
    } catch {
      els.drawerTextarea.disabled = false;
      els.drawerTextarea.value = '';
      els.drawerSaveStatus.textContent = 'Okunamadı';
    }
  }

  function showDrawerEditor(notePath, content) {
    drawerNotePath = notePath;
    els.drawerEmpty.hidden = true;
    els.drawerEditorWrap.hidden = false;
    els.drawerNotePath.textContent = notePath;
    els.drawerOpenFull.href = `/#/not/${encodeURIComponent(notePath)}`;
    els.drawerTextarea.disabled = false;
    els.drawerTextarea.value = content;
    drawerDirty = false;
  }

  async function createJournalForDrawerDay() {
    if (!drawerDay) return;
    els.drawerCreateBtn.disabled = true;
    els.drawerCreateBtn.textContent = 'Oluşturuluyor…';
    try {
      const res = await fetch('/api/journal/today', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Murekkep-Client': clientId },
        body: JSON.stringify({ date: drawerDay.date, folder: journalFolder }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data.note?.path) {
        journalMap[drawerDay.date] = data.note.path;
        renderWeek(drawerDay.week);
        renderDaybar();
        showDrawerEditor(data.note.path, data.note.content || '');
        els.drawerTextarea.focus();
      }
    } catch {
      els.drawerSaveStatus.textContent = 'Oluşturulamadı';
    } finally {
      els.drawerCreateBtn.disabled = false;
      els.drawerCreateBtn.textContent = 'Günlüğü Oluştur ve Yaz';
    }
  }

  async function saveDrawerJournal() {
    if (!drawerNotePath || !drawerDay) return;
    els.drawerSaveStatus.textContent = 'Kaydediliyor…';
    try {
      const res = await fetch('/api/note', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Murekkep-Client': clientId },
        body: JSON.stringify({ path: drawerNotePath, content: els.drawerTextarea.value }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      drawerDirty = false;
      els.drawerSaveStatus.textContent = 'Kaydedildi ✓';
    } catch {
      els.drawerSaveStatus.textContent = 'Kaydedilemedi!';
    }
  }

  function closeJournalDrawer() {
    if (drawerDirty) void saveDrawerJournal();
    drawerDay = null;
    drawerNotePath = null;
    els.drawerBackdrop.hidden = true;
    els.drawer.hidden = true;
  }

  function focusToday() {
    const info = findWeekDayForDate(serverToday) || { week: 1, dayIdx: 0 };
    selectDay(info.week, info.dayIdx, dateKeyFor(info.week, info.dayIdx));
  }

  /* APPEARANCE CONTROLS */
  els.btnAppearance.addEventListener('click', (e) => {
    e.stopPropagation();
    closeWeekPopover();
    els.themePop.hidden = !els.themePop.hidden;
  });
  els.themePopClose.addEventListener('click', closeThemePopover);

  els.presetGrid.querySelectorAll('.zk-preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.appearance.preset = btn.dataset.preset;
      applyAppearance();
      scheduleSave(80);
    });
  });

  els.inputCustomColor.addEventListener('input', () => {
    state.appearance.preset = 'custom';
    state.appearance.customColor = els.inputCustomColor.value;
    applyAppearance();
    scheduleSave(200);
  });

  els.inputShowLegend.addEventListener('change', () => {
    state.appearance.showLegend = els.inputShowLegend.checked;
    applyAppearance();
    scheduleSave(80);
  });

  els.inputBgDim.addEventListener('input', () => {
    state.appearance.bgDim = Number(els.inputBgDim.value);
    applyAppearance();
    scheduleSave(200);
  });

  els.btnBgUpload.addEventListener('click', () => { els.inputBgFile.click(); });
  els.btnBgUse?.addEventListener('click', () => {
    if (!hasBgImage) return;
    state.appearance.preset = 'image';
    applyAppearance();
    scheduleSave(80);
  });
  els.inputBgFile.addEventListener('change', () => {
    const file = els.inputBgFile.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      setSavePill('Görsel yükleniyor…', 'is-saving');
      try {
        const res = await fetch('/api/zincir/bg', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Murekkep-Client': clientId },
          body: JSON.stringify({ dataUrl: reader.result }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        hasBgImage = Boolean(data.hasBgImage);
        bgVersion = data.bgVersion || Date.now();
        state.appearance.preset = 'image';
        applyAppearance();
        scheduleSave(80);
        setSavePill('Kaydedildi ✓');
      } catch {
        setSavePill('Görsel yüklenemedi!', 'is-error');
      } finally {
        els.inputBgFile.value = '';
      }
    };
    reader.readAsDataURL(file);
  });

  els.btnBgClear.addEventListener('click', async () => {
    setSavePill('Kaldırılıyor…', 'is-saving');
    try {
      await fetch('/api/zincir/bg', { method: 'DELETE', headers: { 'X-Murekkep-Client': clientId } });
      hasBgImage = false;
      bgVersion = 0;
      if (state.appearance.preset === 'image') state.appearance.preset = 'murekkep';
      applyAppearance();
      scheduleSave(80);
      setSavePill('Kaydedildi ✓');
    } catch {
      setSavePill('Hata!', 'is-error');
    }
  });

  /* GLOBAL UI EVENTS */
  els.btnToday.addEventListener('click', focusToday);

  els.daybarToggleBtn.addEventListener('click', () => {
    if (!selectedDay) return;
    toggleDay(selectedDay.week, selectedDay.dayIdx, selectedDay.date);
  });

  els.daybarJournalBtn.addEventListener('click', () => {
    if (!selectedDay) return;
    if (isEmbed) {
      postToParent({ type: 'murekkep:open-journal', date: selectedDay.date });
      return;
    }
    void openJournalDrawer(selectedDay);
  });

  els.daybarMurekkepLink.addEventListener('click', (e) => {
    if (!isEmbed || !selectedDay) return;
    e.preventDefault();
    postToParent({ type: 'murekkep:open-journal', date: selectedDay.date });
  });

  els.drawerOpenFull.addEventListener('click', (e) => {
    if (!isEmbed || !drawerDay) return;
    e.preventDefault();
    const d = drawerDay.date;
    closeJournalDrawer();
    postToParent({ type: 'murekkep:open-journal', date: d });
  });

  els.popClose.addEventListener('click', closeWeekPopover);
  els.drawerClose.addEventListener('click', closeJournalDrawer);
  els.drawerBackdrop.addEventListener('click', closeJournalDrawer);
  els.drawerCreateBtn.addEventListener('click', () => { void createJournalForDrawerDay(); });
  els.drawerSaveBtn.addEventListener('click', () => { void saveDrawerJournal(); });

  els.drawerDoneCheck.addEventListener('change', () => {
    if (!drawerDay) return;
    if (els.drawerDoneCheck.checked !== isDayDone(drawerDay.date)) {
      toggleDay(drawerDay.week, drawerDay.dayIdx, drawerDay.date);
    }
  });

  els.drawerTextarea.addEventListener('input', () => {
    drawerDirty = true;
    els.drawerSaveStatus.textContent = 'Değişiklik var…';
    clearTimeout(journalSaveTimer);
    journalSaveTimer = setTimeout(() => { void saveDrawerJournal(); }, 800);
  });

  document.addEventListener('click', (e) => {
    if (!els.popover.hidden && !els.popover.contains(e.target)) closeWeekPopover();
    if (!els.themePop.hidden && !els.themePop.contains(e.target) && !els.btnAppearance.contains(e.target)) closeThemePopover();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeWeekPopover();
      closeThemePopover();
      if (!els.drawer.hidden) closeJournalDrawer();
    }
  });

  function connectEvents() {
    try {
      const es = new EventSource('/api/events');
      es.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.clientId === clientId) return;
          if (msg.type === 'zincir' || msg.type === 'tree') {
            void fetchState().then(() => { applyAppearance(); renderAllWeeks(); });
          }
        } catch { /* ignore */ }
      };
    } catch { /* ignore */ }
  }

  (async function init() {
    try {
      await fetchState();
      if (!isEmbed) {
        try {
          const pr = await fetch('/api/prefs', { cache: 'no-store' });
          if (pr.ok) {
            const pd = await pr.json();
            if (pd?.prefs?.bg) murekkepBgInfo = pd.prefs.bg;
          }
        } catch { /* ignore */ }
      }
      await loadLayout(state.layout || 'sonsuzluk', { save: false });
      const info = findWeekDayForDate(serverToday) || { week: 1, dayIdx: 0 };
      selectDay(info.week, info.dayIdx, dateKeyFor(info.week, info.dayIdx));
      if (!new URLSearchParams(window.location.search).has('nosse')) {
        setTimeout(connectEvents, 300);
      }
      postToParent({ type: 'murekkep:zincir-ready' });
    } catch (err) {
      console.error('[zincir] init error:', err);
      setSavePill('Yüklenemedi!', 'is-error');
    }
  })();
})();
