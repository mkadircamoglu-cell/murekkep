'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const vaultLib = require('./vault');
const md = require('./markdown');

function expandHome(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s === '~') return os.homedir();
  if (s.startsWith('~/') || s.startsWith('~\\')) {
    return path.join(os.homedir(), s.slice(2));
  }
  return s;
}

function cleanVaultLabel(raw, fallback = 'Yeni Kasa') {
  const s = String(raw || '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return fallback;
  return [...s].slice(0, 80).join('').trim() || fallback;
}

function atomicWriteJson(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.murekkep-vaults-tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch { /* yoksay */ }
    throw err;
  }
}

function uniqueDirPath(absDir) {
  if (!fs.existsSync(absDir)) return absDir;
  const parent = path.dirname(absDir);
  const base = path.basename(absDir);
  for (let i = 2; i < 1000; i += 1) {
    const candidate = path.join(parent, `${base} (${i})`);
    if (!fs.existsSync(candidate)) return candidate;
  }
  return path.join(parent, `${base} (${Date.now()})`);
}

function defaultRegistryPath(resolvedInitial, explicitVaultDir) {
  if (explicitVaultDir) {
    return path.join(path.dirname(resolvedInitial), '.murekkep-vaults.json');
  }
  const configBase = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  const preferred = path.join(configBase, 'murekkep', 'vaults.json');
  try {
    fs.mkdirSync(path.dirname(preferred), { recursive: true });
    return preferred;
  } catch {
    return path.join(path.dirname(resolvedInitial), '.murekkep-vaults.json');
  }
}

function isDisallowedRoot(abs) {
  const parsed = path.parse(abs);
  return abs === parsed.root;
}

function sanitizeBgUrl(raw, fallback = '') {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.length >= 2048 || !/^https?:\/\//i.test(trimmed)) return '';
  return trimmed;
}

const DEFAULT_FEATURES = Object.freeze({
  flashcardBridge: true,
  studyLab: true,
  tradingPack: true,
  journal: true,
  todosCenter: true,
  activityHeatmap: true,
  vaultAudit: true,
  versionHistory: true,
  splitAndHover: true,
  database: true,
  canvasAndGraph: true,
  drawingAndInk: true,
  audioRecorder: true,
  youtubeMini: true,
  mathAndCodeHighlight: true,
  pets: true,
});

function sanitizeFeatures(raw, prev) {
  const base = { ...DEFAULT_FEATURES };
  if (prev && typeof prev === 'object' && !Array.isArray(prev)) {
    for (const k of Object.keys(DEFAULT_FEATURES)) {
      if (typeof prev[k] === 'boolean') base[k] = prev[k];
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return base;
  }
  for (const k of Object.keys(DEFAULT_FEATURES)) {
    if (typeof raw[k] === 'boolean') base[k] = raw[k];
  }
  return base;
}

function createVaultRegistry(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const explicitVaultDir = !!opts.vaultDir;
  const resolvedInitial = vaultLib.resolveVaultDir(opts.vaultDir);
  vaultLib.ensureVault(resolvedInitial);

  const registryFile = opts.registryPath
    ? path.resolve(String(opts.registryPath))
    : defaultRegistryPath(resolvedInitial, explicitVaultDir);
  const globalConfigDir = path.dirname(registryFile);
  const appearanceFile = path.join(globalConfigDir, 'appearance.json');
  const ALLOWED_BG_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.bmp', '.svg']);
  const defaultParentDir = opts.defaultParentDir
    ? path.resolve(String(opts.defaultParentDir))
    : path.join(path.dirname(resolvedInitial), 'vaults');

  function findGlobalBgFile() {
    let entries = [];
    try { entries = fs.readdirSync(globalConfigDir, { withFileTypes: true }); } catch { return null; }
    for (const e of entries) {
      if (!e.isFile()) continue;
      if (/^bg\.[a-z0-9]+$/i.test(e.name)) {
        const abs = path.join(globalConfigDir, e.name);
        return { absPath: abs, fileName: e.name };
      }
    }
    return null;
  }

  function sanitizeGlobalAppearance(raw, prev) {
    const def = {
      theme: 'light',
      sidebarWidth: 280,
      focusMode: false,
      pets: { enabled: true, active: ['cat-orange'], scale: 3 },
      bg: { kind: 'none', url: '', opacity: 35, blur: 4, version: 0 },
      features: { ...DEFAULT_FEATURES },
    };
    const base = prev ? { ...def, ...prev } : def;
    const input = raw && typeof raw === 'object' ? raw : {};
    const out = {
      theme: typeof input.theme === 'string' && /^[a-z0-9_-]{1,24}$/i.test(input.theme)
        ? input.theme : base.theme,
      sidebarWidth: Number.isFinite(input.sidebarWidth)
        ? Math.max(220, Math.min(440, Math.round(input.sidebarWidth)))
        : base.sidebarWidth,
      focusMode: typeof input.focusMode === 'boolean' ? input.focusMode : base.focusMode,
      pets: base.pets,
      bg: { ...def.bg, ...(base.bg || {}), url: sanitizeBgUrl(base.bg?.url, '') },
      features: sanitizeFeatures(input.features, base.features),
    };
    if (input.pets && typeof input.pets === 'object' && !Array.isArray(input.pets)) {
      out.pets = {
        enabled: typeof input.pets.enabled === 'boolean' ? input.pets.enabled : base.pets.enabled,
        active: Array.isArray(input.pets.active)
          ? [...new Set(input.pets.active.filter((x) => typeof x === 'string' && x.length < 40))].slice(0, 20)
          : base.pets.active,
        scale: input.pets.scale === 4 ? 4 : 3,
      };
    }
    if (input.bg && typeof input.bg === 'object' && !Array.isArray(input.bg)) {
      const k = input.bg.kind;
      out.bg = {
        kind: (k === 'file' || k === 'url' || k === 'none') ? k : out.bg.kind,
        url: Object.prototype.hasOwnProperty.call(input.bg, 'url')
          ? sanitizeBgUrl(input.bg.url, out.bg.url)
          : out.bg.url,
        opacity: Number.isFinite(input.bg.opacity) ? Math.max(8, Math.min(85, Math.round(input.bg.opacity))) : out.bg.opacity,
        blur: Number.isFinite(input.bg.blur) ? Math.max(0, Math.min(20, Math.round(input.bg.blur))) : out.bg.blur,
        version: Number.isFinite(input.bg.version) ? input.bg.version : out.bg.version,
      };
    }
    return out;
  }

  let legacyMigrated = false;
  function migrateLegacyAppearanceIfNeeded() {
    if (legacyMigrated) return;
    legacyMigrated = true;
    if (fs.existsSync(appearanceFile)) return;
    try {
      const legacy = vaultLib.readPrefs(resolvedInitial);
      const legacyBg = vaultLib.resolveBgImagePath(resolvedInitial);
      if (!legacy.exists && !legacyBg) return;
      fs.mkdirSync(globalConfigDir, { recursive: true });
      if (legacyBg && !findGlobalBgFile()) {
        const dest = path.join(globalConfigDir, legacyBg.fileName);
        fs.copyFileSync(legacyBg.absPath, dest);
      }
      const globalData = sanitizeGlobalAppearance(legacy.prefs, null);
      if (globalData.bg.kind === 'file' && !findGlobalBgFile()) {
        globalData.bg.kind = 'none';
      }
      atomicWriteJson(appearanceFile, globalData);
    } catch { /* yoksay */ }
  }

  function readGlobalAppearance() {
    migrateLegacyAppearanceIfNeeded();
    let exists = false;
    let parsed = null;
    try {
      if (fs.existsSync(appearanceFile)) {
        parsed = JSON.parse(fs.readFileSync(appearanceFile, 'utf8'));
        exists = true;
      }
    } catch { parsed = null; }
    const data = sanitizeGlobalAppearance(parsed, null);
    const bgFile = findGlobalBgFile();
    if (data.bg.kind === 'file' && !bgFile) {
      data.bg.kind = 'none';
    }
    return { data, exists, hasBgFile: !!bgFile };
  }

  function writeGlobalAppearance(patch) {
    const cur = readGlobalAppearance().data;
    const next = sanitizeGlobalAppearance(patch, cur);
    if (next.bg.kind === 'file' && !findGlobalBgFile()) {
      next.bg.kind = 'none';
    }
    atomicWriteJson(appearanceFile, next);
    return next;
  }

  function readMergedPrefs(vaultDir) {
    const g = readGlobalAppearance();
    const v = vaultLib.readPrefs(vaultDir);
    return {
      prefs: {
        ...v.prefs,
        theme: g.data.theme,
        sidebarWidth: g.data.sidebarWidth,
        focusMode: g.data.focusMode,
        pets: g.data.pets,
        bg: g.data.bg,
        features: g.data.features,
      },
      exists: g.exists || v.exists,
      hasBgFile: g.hasBgFile,
    };
  }

  function writeMergedPrefs(vaultDir, patch) {
    const input = patch && typeof patch === 'object' ? patch : {};
    const globalPatch = {};
    const vaultPatch = {};
    let hasGlobal = false;
    let hasVault = false;
    for (const k of ['theme', 'sidebarWidth', 'focusMode', 'pets', 'bg', 'features']) {
      if (Object.prototype.hasOwnProperty.call(input, k)) {
        globalPatch[k] = input[k];
        hasGlobal = true;
      }
    }
    for (const k of ['pinned', 'orderMap', 'journal']) {
      if (Object.prototype.hasOwnProperty.call(input, k)) {
        vaultPatch[k] = input[k];
        hasVault = true;
      }
    }
    if (hasGlobal) writeGlobalAppearance(globalPatch);
    if (hasVault) vaultLib.writePrefs(vaultDir, vaultPatch);
    return readMergedPrefs(vaultDir).prefs;
  }

  function prepareBgTempPath() {
    migrateLegacyAppearanceIfNeeded();
    fs.mkdirSync(globalConfigDir, { recursive: true });
    return path.join(globalConfigDir, `.murekkep-bg-tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`);
  }

  function saveGlobalBgImageFromFile(rawName, tmpPath, size) {
    try {
      if (!Number.isFinite(size) || size <= 0) {
        throw new vaultLib.HttpError(400, 'invalid_file', 'Boş görsel dosyası');
      }
      migrateLegacyAppearanceIfNeeded();
      const ext = path.extname(vaultLib.sanitizeAssetName(rawName || 'bg.png')).toLowerCase();
      const safeExt = ALLOWED_BG_EXTS.has(ext) ? ext : '.png';
      fs.mkdirSync(globalConfigDir, { recursive: true });
      const prev = findGlobalBgFile();
      const target = path.join(globalConfigDir, `bg${safeExt}`);
      fs.renameSync(tmpPath, target);
      if (prev && path.resolve(prev.absPath) !== path.resolve(target)) {
        try { fs.unlinkSync(prev.absPath); } catch { /* yoksay */ }
      }
      const version = Date.now();
      writeGlobalAppearance({ bg: { kind: 'file', url: '', version } });
      return {
        prefs: readMergedPrefs(getActiveVaultDir()).prefs,
        fileName: `bg${safeExt}`,
        version,
      };
    } catch (err) {
      try { fs.unlinkSync(tmpPath); } catch { /* yoksay */ }
      throw err;
    }
  }

  function saveGlobalBgImage(rawName, buffer) {
    if (!Buffer.isBuffer(buffer) || !buffer.length) {
      throw new vaultLib.HttpError(400, 'invalid_file', 'Boş görsel dosyası');
    }
    migrateLegacyAppearanceIfNeeded();
    const ext = path.extname(vaultLib.sanitizeAssetName(rawName || 'bg.png')).toLowerCase();
    const safeExt = ALLOWED_BG_EXTS.has(ext) ? ext : '.png';
    fs.mkdirSync(globalConfigDir, { recursive: true });
    const prev = findGlobalBgFile();
    const target = path.join(globalConfigDir, `bg${safeExt}`);
    const tmp = path.join(globalConfigDir, `.murekkep-bg-tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
    try {
      fs.writeFileSync(tmp, buffer);
      fs.renameSync(tmp, target);
    } catch (err) {
      try { fs.unlinkSync(tmp); } catch { /* yoksay */ }
      throw err;
    }
    if (prev && path.resolve(prev.absPath) !== path.resolve(target)) {
      try { fs.unlinkSync(prev.absPath); } catch { /* yoksay */ }
    }
    const version = Date.now();
    writeGlobalAppearance({ bg: { kind: 'file', url: '', version } });
    return {
      prefs: readMergedPrefs(getActiveVaultDir()).prefs,
      fileName: `bg${safeExt}`,
      version,
    };
  }

  function clearGlobalBgImage() {
    migrateLegacyAppearanceIfNeeded();
    const prev = findGlobalBgFile();
    if (prev) {
      try { fs.unlinkSync(prev.absPath); } catch { /* yoksay */ }
    }
    writeGlobalAppearance({ bg: { kind: 'none', url: '', version: 0 } });
    return { prefs: readMergedPrefs(getActiveVaultDir()).prefs };
  }

  function resolveGlobalBgImagePath() {
    migrateLegacyAppearanceIfNeeded();
    return findGlobalBgFile();
  }

  let state = { activeId: '', vaults: [] };

  function save() {
    atomicWriteJson(registryFile, state);
  }

  function load() {
    const existed = fs.existsSync(registryFile);
    let parsed = null;
    try {
      if (existed) {
        parsed = JSON.parse(fs.readFileSync(registryFile, 'utf8'));
      }
    } catch {
      parsed = null;
    }

    let dirty = !existed || !parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Array.isArray(parsed.vaults);
    const list = Array.isArray(parsed?.vaults) ? parsed.vaults : [];
    const seenPaths = new Set();
    const clean = [];
    for (const v of list) {
      if (!v || typeof v !== 'object' || typeof v.path !== 'string' || !v.path.trim()) {
        dirty = true;
        continue;
      }
      const abs = path.resolve(v.path);
      if (seenPaths.has(abs)) {
        dirty = true;
        continue;
      }
      seenPaths.add(abs);
      const id = typeof v.id === 'string' && v.id.trim() ? v.id.slice(0, 48) : `v_${crypto.randomBytes(5).toString('hex')}`;
      const name = cleanVaultLabel(v.name, path.basename(abs) || 'Kasa');
      const createdAt = typeof v.createdAt === 'string' ? v.createdAt : new Date().toISOString();
      if (v.id !== id || v.name !== name || v.path !== abs || v.createdAt !== createdAt) {
        dirty = true;
      }
      clean.push({ id, name, path: abs, createdAt });
    }

    if (!seenPaths.has(resolvedInitial)) {
      const baseName = path.basename(resolvedInitial);
      const label = baseName.toLowerCase() === 'vault' ? 'Ana Kasa' : cleanVaultLabel(baseName, 'Ana Kasa');
      clean.unshift({
        id: clean.some((x) => x.id === 'default') ? `v_${crypto.randomBytes(5).toString('hex')}` : 'default',
        name: label,
        path: resolvedInitial,
        createdAt: new Date().toISOString(),
      });
      dirty = true;
    }

    let activeId = typeof parsed?.activeId === 'string' ? parsed.activeId : '';
    const activeEntry = clean.find((v) => v.id === activeId && fs.existsSync(v.path));
    if (!activeEntry) {
      const initialEntry = clean.find((v) => v.path === resolvedInitial) || clean[0];
      activeId = initialEntry.id;
    }
    if (parsed?.activeId !== activeId) {
      dirty = true;
    }

    state = { activeId, vaults: clean };
    if (dirty) {
      try { save(); } catch { /* salt-okunur konumda bellekte devam */ }
    }
  }

  load();

  function decorateVault(v) {
    let exists = false;
    let noteCount = 0;
    try {
      const st = fs.statSync(v.path);
      exists = st.isDirectory();
      if (exists) noteCount = vaultLib.countNotes(v.path);
    } catch {
      exists = false;
    }
    return {
      id: v.id,
      name: v.name,
      path: v.path,
      exists,
      noteCount,
      createdAt: v.createdAt,
      active: v.id === state.activeId,
    };
  }

  function getActiveVault() {
    const found = state.vaults.find((v) => v.id === state.activeId) || state.vaults[0];
    return found;
  }

  function getActiveVaultDir() {
    const active = getActiveVault();
    return active ? active.path : resolvedInitial;
  }

  function getState() {
    const active = getActiveVault();
    return {
      activeId: active ? active.id : '',
      activeVault: active ? decorateVault(active) : null,
      vaults: state.vaults.map(decorateVault),
      defaultParentDir,
      homeDir: os.homedir(),
    };
  }

  function createVault({ name, parentDir } = {}) {
    const label = cleanVaultLabel(name, '');
    if (!label) {
      throw new vaultLib.HttpError(400, 'invalid_name', 'Kasa / proje adı boş olamaz');
    }
    const stem = md.sanitizeNoteStem(label);
    const rawParent = expandHome(parentDir);
    if (rawParent.includes('\0')) {
      throw new vaultLib.HttpError(400, 'invalid_path', 'Geçersiz klasör yolu');
    }
    const parentAbs = rawParent ? path.resolve(rawParent) : defaultParentDir;
    if (isDisallowedRoot(parentAbs)) {
      throw new vaultLib.HttpError(400, 'invalid_path', 'Kök dizinde doğrudan kasa oluşturulamaz');
    }
    fs.mkdirSync(parentAbs, { recursive: true });
    const targetAbs = uniqueDirPath(path.join(parentAbs, stem));
    vaultLib.ensureVault(targetAbs);

    const entry = {
      id: `v_${crypto.randomBytes(5).toString('hex')}`,
      name: label,
      path: path.resolve(targetAbs),
      createdAt: new Date().toISOString(),
    };
    state.vaults.push(entry);
    state.activeId = entry.id;
    save();
    return getState();
  }

  function addExistingVault({ name, dirPath } = {}) {
    const raw = expandHome(dirPath);
    if (!raw || raw.includes('\0')) {
      throw new vaultLib.HttpError(400, 'invalid_path', 'Geçerli bir klasör yolu girin');
    }
    const abs = path.resolve(raw);
    if (isDisallowedRoot(abs)) {
      throw new vaultLib.HttpError(400, 'invalid_path', 'Sistem kök dizini kasa olarak eklenemez');
    }
    let stat;
    try {
      stat = fs.statSync(abs);
    } catch {
      throw new vaultLib.HttpError(404, 'not_found', 'Belirtilen klasör bulunamadı');
    }
    if (!stat.isDirectory()) {
      throw new vaultLib.HttpError(400, 'invalid_path', 'Seçilen yol bir klasör olmalıdır');
    }
    let real = abs;
    try { real = fs.realpathSync(abs); } catch { /* abs ile devam */ }

    const existing = state.vaults.find((v) => {
      try { return fs.realpathSync(v.path) === real; } catch { return v.path === abs; }
    });
    if (existing) {
      if (name && String(name).trim()) {
        existing.name = cleanVaultLabel(name, existing.name);
      }
      state.activeId = existing.id;
      save();
      return getState();
    }

    // Mevcut Obsidian/proje klasöründeki notlara dokunmadan yalnızca assets/ hazırla
    fs.mkdirSync(path.join(real, 'assets'), { recursive: true });
    const label = cleanVaultLabel(name, path.basename(real) || 'Kasa');
    const entry = {
      id: `v_${crypto.randomBytes(5).toString('hex')}`,
      name: label,
      path: real,
      createdAt: new Date().toISOString(),
    };
    state.vaults.push(entry);
    state.activeId = entry.id;
    save();
    return getState();
  }

  function switchVault(id) {
    const found = state.vaults.find((v) => v.id === id);
    if (!found) {
      throw new vaultLib.HttpError(404, 'not_found', 'Kasa bulunamadı');
    }
    let stat;
    try { stat = fs.statSync(found.path); } catch { stat = null; }
    if (!stat || !stat.isDirectory()) {
      throw new vaultLib.HttpError(404, 'not_found', 'Kasa klasörü diskte bulunamadı');
    }
    fs.mkdirSync(path.join(found.path, 'assets'), { recursive: true });
    state.activeId = found.id;
    save();
    return getState();
  }

  function renameVault(id, rawName) {
    const found = state.vaults.find((v) => v.id === id);
    if (!found) {
      throw new vaultLib.HttpError(404, 'not_found', 'Kasa bulunamadı');
    }
    const label = cleanVaultLabel(rawName, '');
    if (!label) {
      throw new vaultLib.HttpError(400, 'invalid_name', 'Kasa adı boş olamaz');
    }
    found.name = label;
    save();
    return getState();
  }

  function removeVault(id) {
    const idx = state.vaults.findIndex((v) => v.id === id);
    if (idx === -1) {
      throw new vaultLib.HttpError(404, 'not_found', 'Kasa bulunamadı');
    }
    if (state.vaults.length <= 1) {
      throw new vaultLib.HttpError(400, 'last_vault', 'En az bir kasa kayıtlı kalmalıdır');
    }
    state.vaults.splice(idx, 1);
    if (state.activeId === id) {
      state.activeId = state.vaults[0].id;
    }
    save();
    return getState();
  }

  function browseDirectory(rawDir) {
    const expanded = expandHome(rawDir);
    const target = expanded ? path.resolve(expanded) : os.homedir();
    if (target.includes('\0')) {
      throw new vaultLib.HttpError(400, 'invalid_path', 'Geçersiz yol');
    }
    let stat;
    try { stat = fs.statSync(target); } catch { stat = null; }
    if (!stat || !stat.isDirectory()) {
      throw new vaultLib.HttpError(404, 'not_found', 'Klasör bulunamadı');
    }
    let entries = [];
    try {
      entries = fs.readdirSync(target, { withFileTypes: true });
    } catch {
      throw new vaultLib.HttpError(403, 'forbidden', 'Bu klasör okunamıyor');
    }
    const dirs = [];
    for (const e of entries) {
      if (!e.name || e.name.startsWith('.')) continue;
      if (!e.isDirectory()) continue;
      const full = path.join(target, e.name);
      let isObsidian = false;
      try { isObsidian = fs.existsSync(path.join(full, '.obsidian')); } catch { /* yoksay */ }
      dirs.push({ name: e.name, path: full, isObsidian });
    }
    dirs.sort((a, b) => a.name.localeCompare(b.name, 'tr'));
    const parent = path.dirname(target);
    return {
      current: target,
      parent: parent !== target ? parent : null,
      dirs: dirs.slice(0, 200),
    };
  }

  return {
    getActiveVault,
    getActiveVaultDir,
    getState,
    createVault,
    addExistingVault,
    switchVault,
    renameVault,
    removeVault,
    browseDirectory,
    readMergedPrefs,
    writeMergedPrefs,
    prepareBgTempPath,
    saveGlobalBgImageFromFile,
    saveGlobalBgImage,
    clearGlobalBgImage,
    resolveGlobalBgImagePath,
  };
}

module.exports = { createVaultRegistry, DEFAULT_FEATURES, sanitizeFeatures };
