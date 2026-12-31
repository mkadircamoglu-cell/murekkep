'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const md = require('./markdown');
const indexCache = require('./index-cache');
const { isImageName, isAudioName } = require('./mime');

class HttpError extends Error {
  constructor(status, code, message, extra) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra || null;
  }
}

function badRequest(code, message) {
  return new HttpError(400, code, message);
}

function notFound(code, message) {
  return new HttpError(404, code, message);
}

function toPosix(rel) {
  return rel.split(path.sep).join('/');
}

function resolveVaultDir(input) {
  const raw = input || process.env.VAULT_DIR || path.join(__dirname, '..', 'vault');
  return path.resolve(String(raw));
}

function isInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

// --- Yol doğrulama -------------------------------------------------------

// Segment bazlı sıkı kontrol: traversal, mutlak yol, null byte,
// gizli klasör/dosya, kökte assets/ ve .trash/ reddedilir.
function splitAndCheckSegments(raw, what) {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw badRequest('invalid_path', `${what} boş olamaz`);
  }
  if (raw.includes('\0')) throw badRequest('invalid_path', 'Geçersiz yol');
  if (raw.startsWith('/') || raw.startsWith('\\')) {
    throw badRequest('invalid_path', 'Mutlak yol kullanılamaz');
  }
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(raw)) {
    throw badRequest('invalid_path', 'Mutlak yol kullanılamaz');
  }
  const segments = raw.replace(/\\/g, '/').split('/');
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..') {
      throw badRequest('invalid_path', 'Geçersiz yol');
    }
    if (seg.startsWith('.')) {
      throw badRequest('invalid_path', 'Gizli dosya ve klasörlere erişilemez');
    }
  }
  return segments;
}

function validateNotePath(vaultDir, raw) {
  const segments = splitAndCheckSegments(raw, 'Not yolu');
  if (segments[0].toLocaleLowerCase('tr-TR') === 'assets') {
    throw badRequest('invalid_path', 'assets klasöründen not okunamaz');
  }
  const last = segments[segments.length - 1];
  if (!/\.md$/i.test(last) || last.length <= 3) {
    throw badRequest('invalid_path', 'Yalnızca .md dosyaları kullanılabilir');
  }
  const abs = path.resolve(vaultDir, ...segments);
  if (!isInside(vaultDir, abs) || abs === vaultDir) {
    throw badRequest('invalid_path', 'Geçersiz yol');
  }
  return { segments, absPath: abs, relPath: segments.join('/') };
}

function validateCanvasPath(vaultDir, raw) {
  const segments = splitAndCheckSegments(raw, 'Harita yolu');
  if (segments[0].toLocaleLowerCase('tr-TR') === 'assets') {
    throw badRequest('invalid_path', 'assets klasöründen harita okunamaz');
  }
  const last = segments[segments.length - 1];
  if (!/\.canvas$/i.test(last) || last.length <= 7) {
    throw badRequest('invalid_path', 'Yalnızca .canvas dosyaları kullanılabilir');
  }
  const abs = path.resolve(vaultDir, ...segments);
  if (!isInside(vaultDir, abs) || abs === vaultDir) {
    throw badRequest('invalid_path', 'Geçersiz yol');
  }
  return { segments, absPath: abs, relPath: segments.join('/') };
}

function validateFolder(vaultDir, raw) {
  if (raw === undefined || raw === null || (typeof raw === 'string' && !raw.trim())) {
    return { segments: [], absPath: vaultDir, relPath: '' };
  }
  if (typeof raw !== 'string') throw badRequest('invalid_folder', 'Klasör metin olmalıdır');
  const rawSegments = splitAndCheckSegments(raw, 'Klasör yolu');
  if (rawSegments[0].toLocaleLowerCase('tr-TR') === 'assets') {
    throw badRequest('invalid_folder', 'assets kök klasör adı olarak kullanılamaz');
  }
  const segments = [];
  for (const seg of rawSegments) {
    const cleaned = md.cleanFilenameChars(seg).replace(/\s+/g, ' ').replace(/^[\s.]+/, '').replace(/[\s.]+$/, '');
    if (!cleaned) throw badRequest('invalid_folder', 'Geçersiz klasör adı');
    segments.push([...cleaned].slice(0, 80).join('').replace(/[\s.]+$/, '') || cleaned);
  }
  // Temizleme sonrası ad "assets" olabilir (örn. "assets." veya "ass<>ets");
  // bu durumda notlar uygulamanın gizlediği ek klasörüne yazılmasın.
  if (segments[0].toLocaleLowerCase('tr-TR') === 'assets') {
    throw badRequest('invalid_folder', 'assets kök klasör adı olarak kullanılamaz');
  }
  const abs = path.resolve(vaultDir, ...segments);
  if (!isInside(vaultDir, abs)) throw badRequest('invalid_folder', 'Geçersiz klasör yolu');
  return { segments, absPath: abs, relPath: segments.join('/') };
}

function sanitizeAssetName(raw) {
  let s = String(raw || '');
  s = s.split(/[\\/]/).pop() || '';
  s = s.replace(/[\u0000-\u001F\u007F]/g, '');
  s = s.replace(/[<>:"/\\|?*#^[\]]/g, '').replace(/\s+/g, ' ');
  const onlyExt = s.match(/^\.([A-Za-z0-9]+)$/);
  s = s.replace(/^[\s.]+/, '').replace(/[\s.]+$/, '');
  if (!s) return onlyExt ? `dosya.${onlyExt[1]}` : 'dosya';
  if (s === '..' || s === '.' || !s.trim()) return 'dosya';
  // 120 karakter sınırını uzantıyı koruyarak uygula.
  if ([...s].length > 120) {
    const dot = s.lastIndexOf('.');
    if (dot > 0) {
      const ext = s.slice(dot);
      const stem = [...s.slice(0, dot)].slice(0, Math.max(1, 120 - [...ext].length)).join('');
      s = stem.replace(/[\s.]+$/, '') + ext;
      if (!s) s = 'dosya';
    } else {
      s = [...s].slice(0, 120).join('').replace(/[\s.]+$/, '') || 'dosya';
    }
  }
  return s;
}

function uniqueFilePath(absPath) {
  if (!fs.existsSync(absPath)) return absPath;
  const dir = path.dirname(absPath);
  const ext = path.extname(absPath);
  const stem = path.basename(absPath, ext);
  for (let i = 2; i < 10000; i += 1) {
    const candidate = path.join(dir, `${stem} (${i})${ext}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
  return path.join(dir, `${stem} (${Date.now()})${ext}`);
}

function atomicWrite(absPath, data) {
  const dir = path.dirname(absPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpName = `.murekkep-tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
  const tmpPath = path.join(dir, tmpName);
  try {
    fs.writeFileSync(tmpPath, data);
    fs.renameSync(tmpPath, absPath);
  } catch (err) {
    try { fs.unlinkSync(tmpPath); } catch { /* yoksay */ }
    throw err;
  }
}

function statOrNull(absPath) {
  try {
    return fs.statSync(absPath);
  } catch {
    return null;
  }
}

// --- Symlink containment --------------------------------------------------
// Sözlüksel kontroller yetmez: vault içi bir symlink dışarıdaki bir
// dosyaya işaret edebilir. Var olan her hedefte gerçek yolun gerçek
// vault kökü içinde olduğu doğrulanır.

function realVaultRoot(vaultDir) {
  try {
    return fs.realpathSync(vaultDir);
  } catch {
    return path.resolve(vaultDir);
  }
}

// Var olmayan (henüz oluşturulacak) yol için en yakın var olan atanın
// gerçek yolu + kalan sözlüksel kısım üzerinden containment denetimi.
function assertCreatableRealInside(vaultDir, absPath) {
  const rootReal = realVaultRoot(vaultDir);
  let current = absPath;
  const rest = [];
  let realTarget = null;
  for (;;) {
    try {
      const realAncestor = fs.realpathSync(current);
      realTarget = rest.length ? path.join(realAncestor, ...rest.reverse()) : realAncestor;
      break;
    } catch {
      const parent = path.dirname(current);
      if (parent === current) { realTarget = absPath; break; }
      rest.push(path.basename(current));
      current = parent;
    }
  }
  if (!isInside(rootReal, realTarget)) {
    throw badRequest('invalid_path', 'Geçersiz yol');
  }
  return realTarget;
}

// Var olan dosya için: realpath başarısızsa 404, vault dışındaysa 400.
function assertExistingRealInside(vaultDir, absPath) {
  const rootReal = realVaultRoot(vaultDir);
  let real;
  try {
    real = fs.realpathSync(absPath);
  } catch {
    throw new HttpError(404, 'not_found', 'Bulunamadı');
  }
  if (!isInside(rootReal, real) || real === rootReal) {
    throw badRequest('invalid_path', 'Geçersiz yol');
  }
  return real;
}

function isSymlinkEntry(entry) {
  return typeof entry.isSymbolicLink === 'function' && entry.isSymbolicLink();
}

// --- Taramalar -----------------------------------------------------------

function isSkippedEntry(name, isRoot) {
  if (!name || name.startsWith('.')) return true;
  if (isRoot && name.toLocaleLowerCase('tr-TR') === 'assets') return true;
  return false;
}

function walkNotes(vaultDir) {
  const results = [];
  function walk(dirAbs, relSegments, isRoot) {
    let entries;
    try {
      entries = fs.readdirSync(dirAbs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (isSkippedEntry(entry.name, isRoot)) continue;
      // Symlink'ler ağaca/listeye hiç girmez (dış hedef sızıntısı ve
      // döngü riski yok); doğrudan yol erişimi ayrıca denetlenir.
      if (isSymlinkEntry(entry)) continue;
      const childAbs = path.join(dirAbs, entry.name);
      const childSegs = [...relSegments, entry.name];
      if (entry.isDirectory()) {
        walk(childAbs, childSegs, false);
      } else if (entry.isFile() && /\.md$/i.test(entry.name)) {
        results.push({ absPath: childAbs, relPath: childSegs.join('/'), name: entry.name });
      }
    }
  }
  walk(vaultDir, [], true);
  results.sort((a, b) => a.relPath.localeCompare(b.relPath, 'tr'));
  return results;
}

function walkCanvasFiles(vaultDir) {
  const results = [];
  function walk(dirAbs, relSegments, isRoot) {
    let entries;
    try {
      entries = fs.readdirSync(dirAbs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (isSkippedEntry(entry.name, isRoot)) continue;
      if (isSymlinkEntry(entry)) continue;
      const childAbs = path.join(dirAbs, entry.name);
      const childSegs = [...relSegments, entry.name];
      if (entry.isDirectory()) {
        walk(childAbs, childSegs, false);
      } else if (entry.isFile() && /\.canvas$/i.test(entry.name)) {
        results.push({ absPath: childAbs, relPath: childSegs.join('/'), name: entry.name });
      }
    }
  }
  walk(vaultDir, [], true);
  results.sort((a, b) => a.relPath.localeCompare(b.relPath, 'tr'));
  return results;
}

function collectSubtreeFiles(dirAbs, relPrefix) {
  const mdPaths = [];
  const canvasPaths = [];
  function walk(curAbs, curPrefix) {
    let entries;
    try {
      entries = fs.readdirSync(curAbs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.name || entry.name.startsWith('.') || isSymlinkEntry(entry)) continue;
      const childAbs = path.join(curAbs, entry.name);
      const childRel = `${curPrefix}/${entry.name}`;
      if (entry.isDirectory()) walk(childAbs, childRel);
      else if (entry.isFile() && /\.md$/i.test(entry.name)) mdPaths.push(childRel);
      else if (entry.isFile() && /\.canvas$/i.test(entry.name)) canvasPaths.push(childRel);
    }
  }
  walk(dirAbs, relPrefix);
  return { mdPaths, canvasPaths };
}

function updateCanvasFileRefs(vaultDir, mapPathFn) {
  let updated = 0;
  for (const c of walkCanvasFiles(vaultDir)) {
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(c.absPath, 'utf8'));
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.nodes)) continue;
    let changed = false;
    for (const node of parsed.nodes) {
      if (node && node.type === 'file' && typeof node.file === 'string') {
        const mapped = mapPathFn(node.file);
        if (typeof mapped === 'string' && mapped !== node.file) {
          node.file = mapped;
          changed = true;
          updated += 1;
        }
      }
    }
    if (changed) {
      try {
        assertExistingRealInside(vaultDir, c.absPath);
        atomicWrite(c.absPath, JSON.stringify(parsed, null, 2) + '\n');
      } catch { /* yoksay */ }
    }
  }
  return updated;
}

function updatePrefsPathRefs(vaultDir, mapPathFn) {
  const file = path.join(prefsDirPath(vaultDir), 'prefs.json');
  const stat = statOrNull(file);
  if (!stat || !stat.isFile()) return false;
  let parsed;
  try {
    assertExistingRealInside(vaultDir, file);
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;

  let changed = false;
  if (Array.isArray(parsed.pinned)) {
    const nextPinned = [];
    const seen = new Set();
    let pinnedChanged = false;
    for (const p of parsed.pinned) {
      const mapped = typeof p === 'string' ? mapPathFn(p) : p;
      if (mapped !== p) pinnedChanged = true;
      if (typeof mapped === 'string' && !seen.has(mapped)) {
        seen.add(mapped);
        nextPinned.push(mapped);
      }
    }
    if (pinnedChanged) {
      parsed.pinned = nextPinned;
      changed = true;
    }
  }
  if (parsed.orderMap && typeof parsed.orderMap === 'object' && !Array.isArray(parsed.orderMap)) {
    const nextOrderMap = {};
    let orderChanged = false;
    for (const [k, arr] of Object.entries(parsed.orderMap)) {
      const nextKey = k ? mapPathFn(k) : k;
      if (nextKey !== k) orderChanged = true;
      if (Array.isArray(arr)) {
        const nextArr = arr.map((item) => {
          if (typeof item !== 'string') return item;
          const mapped = mapPathFn(item);
          if (mapped !== item) orderChanged = true;
          return mapped;
        });
        nextOrderMap[nextKey] = nextArr;
      } else {
        nextOrderMap[nextKey] = arr;
      }
    }
    if (orderChanged) {
      parsed.orderMap = nextOrderMap;
      changed = true;
    }
  }
  if (changed) {
    assertCreatableRealInside(vaultDir, file);
    atomicWrite(file, JSON.stringify(parsed, null, 2) + '\n');
  }
  return changed;
}

function noteMeta(vaultDir, absPath, relPath, contentOverride) {
  const stat = statOrNull(absPath);
  const content = contentOverride !== undefined ? contentOverride : fs.readFileSync(absPath, 'utf8');
  return {
    path: relPath,
    title: md.resolveTitle(content, relPath),
    content,
    mtime: stat ? Math.round(stat.mtimeMs) : Date.now(),
    size: stat ? stat.size : Buffer.byteLength(content, 'utf8'),
  };
}

function buildTree(vaultDir) {
  const cache = indexCache.refresh(vaultDir);
  function build(dirAbs, relSegments, isRoot) {
    let entries = [];
    try {
      entries = fs.readdirSync(dirAbs, { withFileTypes: true });
    } catch {
      return [];
    }
    const folders = [];
    const notes = [];
    for (const entry of entries) {
      if (isSkippedEntry(entry.name, isRoot)) continue;
      if (isSymlinkEntry(entry)) continue;
      const childAbs = path.join(dirAbs, entry.name);
      const childSegs = [...relSegments, entry.name];
      const rel = childSegs.join('/');
      if (entry.isDirectory()) {
        folders.push({
          type: 'folder',
          name: entry.name,
          path: rel,
          children: build(childAbs, childSegs, false),
        });
      } else if (entry.isFile() && /\.md$/i.test(entry.name)) {
        const cached = cache.entries.get(rel);
        let title;
        let mtime;
        if (cached) {
          title = cached.title;
          mtime = Math.round(cached.mtimeMs);
        } else {
          const stat = statOrNull(childAbs);
          let content = '';
          try { content = fs.readFileSync(childAbs, 'utf8'); } catch { content = ''; }
          title = md.resolveTitle(content, rel);
          mtime = stat ? Math.round(stat.mtimeMs) : 0;
        }
        notes.push({
          type: 'note',
          name: entry.name,
          title,
          path: rel,
          mtime,
          updatedAt: new Date(mtime).toISOString(),
        });
      } else if (entry.isFile() && /\.canvas$/i.test(entry.name)) {
        const stat = statOrNull(childAbs);
        const mtime = stat ? Math.round(stat.mtimeMs) : 0;
        notes.push({
          type: 'canvas',
          name: entry.name,
          title: entry.name.replace(/\.canvas$/i, ''),
          path: rel,
          mtime,
          updatedAt: new Date(mtime).toISOString(),
        });
      }
    }
    const byName = (a, b) => a.name.localeCompare(b.name, 'tr');
    folders.sort(byName);
    notes.sort(byName);
    return [...folders, ...notes];
  }
  return build(vaultDir, [], true);
}

function listNotes(vaultDir) {
  const cache = indexCache.refresh(vaultDir);
  const items = [...cache.entries.values()];
  items.sort((a, b) => a.relPath.localeCompare(b.relPath, 'tr'));
  return items.map((entry) => {
    const mtime = Math.round(entry.mtimeMs);
    return {
      path: entry.relPath,
      title: entry.title,
      mtime,
      updatedAt: new Date(mtime).toISOString(),
      size: entry.size,
    };
  });
}

function countNotes(vaultDir) {
  return indexCache.refresh(vaultDir).entries.size;
}

function buildIndex(vaultDir, query) {
  const q = typeof query === 'string' ? query : '';
  const hasQuery = q.trim().length > 0;
  const cache = indexCache.refresh(vaultDir);
  const entries = [...cache.entries.values()];
  entries.sort((a, b) => a.relPath.localeCompare(b.relPath, 'tr'));
  const allTags = new Set();
  const notes = [];
  for (const entry of entries) {
    for (const t of entry.tags) allTags.add(t);
    let matches = true;
    if (hasQuery) {
      const haystacks = [entry.title, entry.relPath, ...entry.headings.map((h) => h.text)];
      matches = haystacks.some((h) => md.turkishIncludes(h, q));
    }
    if (matches) notes.push({ path: entry.relPath, title: entry.title, headings: entry.headings });
  }
  const tags = [...allTags].sort((a, b) => a.localeCompare(b, 'tr'));
  return { notes, tags };
}

// --- Not işlemleri -------------------------------------------------------

function publicNote(meta) {
  return {
    path: meta.path,
    title: meta.title,
    content: meta.content,
    mtime: meta.mtime,
    size: meta.size,
  };
}

function readNote(vaultDir, rawPath) {
  const v = validateNotePath(vaultDir, rawPath);
  const stat = statOrNull(v.absPath);
  if (!stat || !stat.isFile()) throw new HttpError(404, 'not_found', 'Not bulunamadı');
  assertExistingRealInside(vaultDir, v.absPath);
  const content = fs.readFileSync(v.absPath, 'utf8');
  return publicNote({
    path: v.relPath,
    title: md.resolveTitle(content, v.relPath),
    content,
    mtime: Math.round(stat.mtimeMs),
    size: stat.size,
  });
}

function createNote(vaultDir, input) {
  const body = input && typeof input === 'object' ? input : {};
  if (body.title !== undefined && body.title !== null && typeof body.title !== 'string') {
    throw badRequest('invalid_title', 'Başlık metin olmalıdır');
  }
  if (body.content !== undefined && body.content !== null && typeof body.content !== 'string') {
    throw badRequest('invalid_content', 'İçerik metin olmalıdır');
  }
  const titleInput = typeof body.title === 'string' && body.title.trim()
    ? body.title.replace(/[\u0000-\u001F\u007F]/g, ' ').trim()
    : 'Adsız not';
  const folder = validateFolder(vaultDir, body.folder);
  const stem = md.sanitizeNoteStem(titleInput);
  const targetAbs = uniqueFilePath(path.join(folder.absPath, `${stem}.md`));
  // Klasör yolu vault dışına symlink'leniyorsa yazmadan reddet.
  assertCreatableRealInside(vaultDir, targetAbs);
  fs.mkdirSync(path.dirname(targetAbs), { recursive: true });

  let content;
  if (typeof body.content === 'string' && body.content.trim()) {
    content = md.ensureFrontmatter(body.content, titleInput);
  } else if (typeof body.content === 'string') {
    content = md.makeSkeleton(titleInput);
  } else {
    content = md.makeSkeleton(titleInput);
  }
  if (Buffer.byteLength(content, 'utf8') > 5 * 1024 * 1024) {
    throw new HttpError(413, 'too_large', 'Not çok büyük (en fazla 5 MB)');
  }
  atomicWrite(targetAbs, content);
  const rel = toPosix(path.relative(vaultDir, targetAbs));
  const stat = statOrNull(targetAbs);
  if (stat) indexCache.upsert(vaultDir, rel, content, stat);
  else indexCache.invalidate(vaultDir, rel);
  return publicNote({
    path: rel,
    title: md.resolveTitle(content, rel),
    content,
    mtime: stat ? Math.round(stat.mtimeMs) : Date.now(),
    size: stat ? stat.size : Buffer.byteLength(content, 'utf8'),
  });
}

const MAX_NOTE_BYTES = 5 * 1024 * 1024;

function updateNote(vaultDir, rawPath, content, opts = {}) {
  if (typeof content !== 'string') throw badRequest('invalid_content', 'İçerik metin olmalıdır');
  if (Buffer.byteLength(content, 'utf8') > MAX_NOTE_BYTES) {
    throw new HttpError(413, 'too_large', 'Not çok büyük (en fazla 5 MB)');
  }
  const v = validateNotePath(vaultDir, rawPath);
  const stat = statOrNull(v.absPath);
  if (!stat || !stat.isFile()) throw new HttpError(404, 'not_found', 'Not bulunamadı');
  assertExistingRealInside(vaultDir, v.absPath);
  const baseMtime = opts && typeof opts === 'object' ? opts.baseMtime : undefined;
  const currentMtime = Math.round(stat.mtimeMs);
  if (typeof baseMtime === 'number' && Number.isFinite(baseMtime) && baseMtime > 0 && currentMtime !== Math.round(baseMtime)) {
    const diskContent = fs.readFileSync(v.absPath, 'utf8');
    if (diskContent !== content) {
      const currentNote = publicNote({
        path: v.relPath,
        title: md.resolveTitle(diskContent, v.relPath),
        content: diskContent,
        mtime: currentMtime,
        size: stat.size,
      });
      throw new HttpError(409, 'mtime_conflict', 'Dosya diskte başka bir uygulama tarafından değiştirildi', {
        currentMtime,
        currentNote,
      });
    }
  }
  atomicWrite(v.absPath, content);
  const after = statOrNull(v.absPath);
  if (after) indexCache.upsert(vaultDir, v.relPath, content, after);
  else indexCache.invalidate(vaultDir, v.relPath);
  return publicNote({
    path: v.relPath,
    title: md.resolveTitle(content, v.relPath),
    content,
    mtime: after ? Math.round(after.mtimeMs) : Date.now(),
    size: after ? after.size : Buffer.byteLength(content, 'utf8'),
  });
}

function trashTimestamp(date) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

function deleteNote(vaultDir, rawPath) {
  const v = validateNotePath(vaultDir, rawPath);
  const stat = statOrNull(v.absPath);
  if (!stat || !stat.isFile()) throw new HttpError(404, 'not_found', 'Not bulunamadı');
  assertExistingRealInside(vaultDir, v.absPath);
  const trashDir = path.join(vaultDir, '.trash');
  assertCreatableRealInside(vaultDir, path.join(trashDir, 'x.md'));
  fs.mkdirSync(trashDir, { recursive: true });
  const trashName = `${trashTimestamp(new Date())}-${path.basename(v.absPath)}`;
  const trashAbs = uniqueFilePath(path.join(trashDir, trashName));
  fs.renameSync(v.absPath, trashAbs);
  indexCache.invalidate(vaultDir, v.relPath);
  const finalTrashName = path.basename(trashAbs);
  recordTrashMeta(vaultDir, finalTrashName, v.relPath, 'note');
  stashNoteInkToTrash(vaultDir, v.relPath, finalTrashName);
  return {
    trashed: true,
    path: v.relPath,
    trashPath: toPosix(path.relative(vaultDir, trashAbs)),
  };
}

function renameNote(vaultDir, rawPath, rawTitle) {
  if (typeof rawTitle !== 'string' || !rawTitle.trim()) {
    throw badRequest('invalid_title', 'Yeni başlık boş olamaz');
  }
  const newTitle = rawTitle.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!newTitle) throw badRequest('invalid_title', 'Yeni başlık boş olamaz');

  const v = validateNotePath(vaultDir, rawPath);
  const stat = statOrNull(v.absPath);
  if (!stat || !stat.isFile()) throw new HttpError(404, 'not_found', 'Not bulunamadı');
  assertExistingRealInside(vaultDir, v.absPath);

  const oldContent = fs.readFileSync(v.absPath, 'utf8');
  const oldFm = md.parseFrontmatter(oldContent);
  const oldFmTitle = oldFm.has && typeof oldFm.data.title === 'string' ? oldFm.data.title.trim() : '';
  const oldStem = md.basenameWithoutExt(v.relPath);
  const oldFolder = path.posix.dirname(v.relPath) === '.' ? '' : path.posix.dirname(v.relPath);

  const newStemBase = md.sanitizeNoteStem(newTitle);
  const dirAbs = path.dirname(v.absPath);
  let targetAbs = path.join(dirAbs, `${newStemBase}.md`);
  const samePath = targetAbs === v.absPath;
  if (!samePath && fs.existsSync(targetAbs)) {
    targetAbs = uniqueFilePath(targetAbs);
  }
  assertCreatableRealInside(vaultDir, targetAbs);
  const newStem = md.basenameWithoutExt(path.basename(targetAbs));

  const updatedOwnContent = md.updateFrontmatterTitle(oldContent, newTitle);
  if (samePath) {
    atomicWrite(v.absPath, updatedOwnContent);
  } else {
    atomicWrite(targetAbs, updatedOwnContent);
    try { fs.unlinkSync(v.absPath); } catch { /* yoksay */ }
  }

  const newRel = toPosix(path.relative(vaultDir, targetAbs));
  if (!samePath) {
    moveNoteInkIfExists(vaultDir, v.relPath, newRel);
    updateCanvasFileRefs(vaultDir, (p) => (p === v.relPath ? newRel : p));
    updatePrefsPathRefs(vaultDir, (p) => (p === v.relPath ? newRel : p));
  }
  const oldNames = new Set([oldStem]);
  if (oldFmTitle) oldNames.add(oldFmTitle);

  let updatedLinks = 0;
  for (const n of walkNotes(vaultDir)) {
    let content;
    try { content = fs.readFileSync(n.absPath, 'utf8'); } catch { continue; }
    const { content: rewritten, count } = md.rewriteWikilinks(content, oldNames, newStem, { oldFolder });
    if (count > 0 && rewritten !== content) {
      updatedLinks += count;
      atomicWrite(n.absPath, rewritten);
      const st = statOrNull(n.absPath);
      if (st) indexCache.upsert(vaultDir, n.relPath, rewritten, st);
      else indexCache.invalidate(vaultDir, n.relPath);
    }
  }

  const afterStat = statOrNull(targetAbs);
  let finalContent = updatedOwnContent;
  try { finalContent = fs.readFileSync(targetAbs, 'utf8'); } catch { /* yoksay */ }
  if (!samePath) indexCache.invalidate(vaultDir, v.relPath);
  if (afterStat) indexCache.upsert(vaultDir, newRel, finalContent, afterStat);
  else indexCache.invalidate(vaultDir, newRel);
  return {
    oldPath: v.relPath,
    note: publicNote({
      path: newRel,
      title: md.resolveTitle(finalContent, newRel),
      content: finalContent,
      mtime: afterStat ? Math.round(afterStat.mtimeMs) : Date.now(),
      size: afterStat ? afterStat.size : Buffer.byteLength(finalContent, 'utf8'),
    }),
    updatedLinks,
  };
}

// --- Klasör, taşıma, çöp kutusu, tam metin arama, geri bağlantılar --------

function createFolder(vaultDir, rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    throw badRequest('invalid_folder', 'Klasör adı boş olamaz');
  }
  const folder = validateFolder(vaultDir, rawPath);
  if (!folder.segments.length) {
    throw badRequest('invalid_folder', 'Klasör adı boş olamaz');
  }
  assertCreatableRealInside(vaultDir, folder.absPath);
  const existing = statOrNull(folder.absPath);
  if (existing && !existing.isDirectory()) {
    throw new HttpError(409, 'already_exists', 'Bu adda bir dosya zaten var');
  }
  fs.mkdirSync(folder.absPath, { recursive: true });
  return {
    path: folder.relPath,
    name: folder.segments[folder.segments.length - 1],
    created: !existing,
  };
}

function deleteFolder(vaultDir, rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    throw badRequest('invalid_folder', 'Klasör yolu gerekli');
  }
  const folder = validateFolder(vaultDir, rawPath);
  if (!folder.segments.length) {
    throw badRequest('invalid_folder', 'Kök klasör silinemez');
  }
  const stat = statOrNull(folder.absPath);
  if (!stat || !stat.isDirectory()) {
    throw new HttpError(404, 'not_found', 'Klasör bulunamadı');
  }
  assertExistingRealInside(vaultDir, folder.absPath);
  const trashDir = path.join(vaultDir, '.trash');
  assertCreatableRealInside(vaultDir, path.join(trashDir, 'x'));
  fs.mkdirSync(trashDir, { recursive: true });
  const trashName = `${trashTimestamp(new Date())}-${path.basename(folder.absPath)}`;
  const trashAbs = uniqueFilePath(path.join(trashDir, trashName));
  fs.renameSync(folder.absPath, trashAbs);
  indexCache.invalidatePrefix(vaultDir, folder.relPath);
  const finalTrashName = path.basename(trashAbs);
  recordTrashMeta(vaultDir, finalTrashName, folder.relPath, 'folder');
  return {
    trashed: true,
    path: folder.relPath,
    trashPath: toPosix(path.relative(vaultDir, trashAbs)),
  };
}

function renameFolder(vaultDir, rawPath, rawNewName) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    throw badRequest('invalid_folder', 'Klasör yolu gerekli');
  }
  if (typeof rawNewName !== 'string' || !rawNewName.trim()) {
    throw badRequest('invalid_folder', 'Yeni klasör adı boş olamaz');
  }
  if (rawNewName.includes('/') || rawNewName.includes('\\')) {
    throw badRequest('invalid_folder', 'Yeni ad tek bir klasör adı olmalıdır');
  }
  const folder = validateFolder(vaultDir, rawPath);
  if (!folder.segments.length) throw badRequest('invalid_folder', 'Kök klasör yeniden adlandırılamaz');
  const stat = statOrNull(folder.absPath);
  if (!stat || !stat.isDirectory()) throw new HttpError(404, 'not_found', 'Klasör bulunamadı');
  assertExistingRealInside(vaultDir, folder.absPath);

  const parentSegs = folder.segments.slice(0, -1);
  const nextRaw = [...parentSegs, rawNewName.trim()].join('/');
  const target = validateFolder(vaultDir, nextRaw);
  assertCreatableRealInside(vaultDir, target.absPath);
  if (target.absPath === folder.absPath) {
    return {
      oldPath: folder.relPath,
      newPath: target.relPath,
      name: target.segments[target.segments.length - 1],
    };
  }
  if (fs.existsSync(target.absPath)) {
    throw new HttpError(409, 'already_exists', 'Bu adda bir klasör zaten var');
  }

  const subtree = collectSubtreeFiles(folder.absPath, folder.relPath);
  fs.renameSync(folder.absPath, target.absPath);

  const oldPrefix = folder.relPath;
  const newPrefix = target.relPath;
  const remapUnderFolder = (p) => {
    if (typeof p !== 'string') return p;
    if (p === oldPrefix) return newPrefix;
    if (p.startsWith(`${oldPrefix}/`)) return `${newPrefix}${p.slice(oldPrefix.length)}`;
    return p;
  };
  indexCache.invalidatePrefix(vaultDir, oldPrefix);
  for (const oldRel of subtree.mdPaths) {
    const newRel = remapUnderFolder(oldRel);
    moveNoteInkIfExists(vaultDir, oldRel, newRel);
    const newAbs = path.join(vaultDir, ...newRel.split('/'));
    const st = statOrNull(newAbs);
    if (st) {
      try { indexCache.upsert(vaultDir, newRel, fs.readFileSync(newAbs, 'utf8'), st); } catch { indexCache.invalidate(vaultDir, newRel); }
    }
  }
  let updatedLinks = 0;
  for (const n of walkNotes(vaultDir)) {
    let content;
    try { content = fs.readFileSync(n.absPath, 'utf8'); } catch { continue; }
    const { content: rewritten, count } = md.rewriteFolderPrefixInWikilinks(content, oldPrefix, newPrefix);
    if (count > 0 && rewritten !== content) {
      updatedLinks += count;
      atomicWrite(n.absPath, rewritten);
      const st = statOrNull(n.absPath);
      if (st) indexCache.upsert(vaultDir, n.relPath, rewritten, st);
      else indexCache.invalidate(vaultDir, n.relPath);
    }
  }
  updateCanvasFileRefs(vaultDir, remapUnderFolder);
  updatePrefsPathRefs(vaultDir, remapUnderFolder);

  return {
    oldPath: folder.relPath,
    newPath: target.relPath,
    name: target.segments[target.segments.length - 1],
    updatedLinks,
  };
}

function moveNote(vaultDir, rawPath, rawDestFolder) {
  const src = validateNotePath(vaultDir, rawPath);
  const stat = statOrNull(src.absPath);
  if (!stat || !stat.isFile()) throw new HttpError(404, 'not_found', 'Not bulunamadı');
  assertExistingRealInside(vaultDir, src.absPath);

  const dest = validateFolder(vaultDir, rawDestFolder || '');
  const baseName = path.basename(src.absPath);
  let targetAbs = path.join(dest.absPath, baseName);
  const samePath = targetAbs === src.absPath;
  if (samePath) {
    const content = fs.readFileSync(src.absPath, 'utf8');
    return {
      oldPath: src.relPath,
      note: publicNote({
        path: src.relPath,
        title: md.resolveTitle(content, src.relPath),
        content,
        mtime: Math.round(stat.mtimeMs),
        size: stat.size,
      }),
    };
  }
  if (fs.existsSync(targetAbs)) {
    targetAbs = uniqueFilePath(targetAbs);
  }
  assertCreatableRealInside(vaultDir, targetAbs);
  fs.mkdirSync(path.dirname(targetAbs), { recursive: true });

  const oldContent = fs.readFileSync(src.absPath, 'utf8');
  const oldDepth = Math.max(0, src.segments.length - 1);
  const newRel = toPosix(path.relative(vaultDir, targetAbs));
  const newDepth = Math.max(0, newRel.split('/').length - 1);
  const nextContent = md.rewriteAssetDepth(oldContent, oldDepth, newDepth);

  atomicWrite(targetAbs, nextContent);
  try { fs.unlinkSync(src.absPath); } catch { /* yoksay */ }
  moveNoteInkIfExists(vaultDir, src.relPath, newRel);

  const oldNoExt = src.relPath.replace(/\.md$/i, '');
  const newNoExt = newRel.replace(/\.md$/i, '');
  let updatedLinks = 0;
  if (oldNoExt.includes('/')) {
    for (const n of walkNotes(vaultDir)) {
      let content;
      try { content = fs.readFileSync(n.absPath, 'utf8'); } catch { continue; }
      const { content: rewritten, count } = md.rewritePathInWikilinks(content, oldNoExt, newNoExt);
      if (count > 0 && rewritten !== content) {
        updatedLinks += count;
        atomicWrite(n.absPath, rewritten);
        const st = statOrNull(n.absPath);
        if (st) indexCache.upsert(vaultDir, n.relPath, rewritten, st);
        else indexCache.invalidate(vaultDir, n.relPath);
      }
    }
  }
  updateCanvasFileRefs(vaultDir, (p) => (p === src.relPath ? newRel : p));
  updatePrefsPathRefs(vaultDir, (p) => (p === src.relPath ? newRel : p));

  const afterStat = statOrNull(targetAbs);
  let finalContent = nextContent;
  try { finalContent = fs.readFileSync(targetAbs, 'utf8'); } catch { /* yoksay */ }
  indexCache.invalidate(vaultDir, src.relPath);
  if (afterStat) indexCache.upsert(vaultDir, newRel, finalContent, afterStat);
  else indexCache.invalidate(vaultDir, newRel);
  return {
    oldPath: src.relPath,
    note: publicNote({
      path: newRel,
      title: md.resolveTitle(finalContent, newRel),
      content: finalContent,
      mtime: afterStat ? Math.round(afterStat.mtimeMs) : Date.now(),
      size: afterStat ? afterStat.size : Buffer.byteLength(finalContent, 'utf8'),
    }),
    updatedLinks,
  };
}

function trashMetaFilePath(vaultDir) {
  return path.join(prefsDirPath(vaultDir), 'trash-meta.json');
}

function inkTrashFilePath(vaultDir, trashName) {
  return path.join(prefsDirPath(vaultDir), 'ink-trash', `${trashName}.json`);
}

function readTrashMeta(vaultDir) {
  const file = trashMetaFilePath(vaultDir);
  try {
    const stat = statOrNull(file);
    if (!stat || !stat.isFile()) return {};
    assertExistingRealInside(vaultDir, file);
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
  } catch {
    return {};
  }
}

function writeTrashMeta(vaultDir, meta) {
  const file = trashMetaFilePath(vaultDir);
  assertCreatableRealInside(vaultDir, file);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  atomicWrite(file, JSON.stringify(meta, null, 2) + '\n');
}

function recordTrashMeta(vaultDir, trashName, originalPath, kind) {
  const meta = readTrashMeta(vaultDir);
  meta[trashName] = {
    originalPath,
    kind,
    deletedAt: new Date().toISOString(),
  };
  writeTrashMeta(vaultDir, meta);
}

function deleteTrashMetaKeys(vaultDir, names) {
  const file = trashMetaFilePath(vaultDir);
  if (!fs.existsSync(file)) return;
  const meta = readTrashMeta(vaultDir);
  let changed = false;
  for (const name of names) {
    if (Object.prototype.hasOwnProperty.call(meta, name)) {
      delete meta[name];
      changed = true;
    }
  }
  if (changed) writeTrashMeta(vaultDir, meta);
}

function stashNoteInkToTrash(vaultDir, relPath, trashName) {
  try {
    const src = inkFilePath(vaultDir, relPath);
    if (!fs.existsSync(src)) return;
    assertExistingRealInside(vaultDir, src);
    const dst = inkTrashFilePath(vaultDir, trashName);
    assertCreatableRealInside(vaultDir, dst);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.renameSync(src, dst);
  } catch { /* yoksay */ }
}

function restoreNoteInkFromTrash(vaultDir, trashName, newRelPath) {
  try {
    const src = inkTrashFilePath(vaultDir, trashName);
    if (!fs.existsSync(src)) return;
    assertExistingRealInside(vaultDir, src);
    const parsed = JSON.parse(fs.readFileSync(src, 'utf8'));
    parsed.path = newRelPath;
    const dst = inkFilePath(vaultDir, newRelPath);
    assertCreatableRealInside(vaultDir, dst);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    atomicWrite(dst, JSON.stringify(parsed));
    try { fs.unlinkSync(src); } catch { /* yoksay */ }
  } catch { /* yoksay */ }
}

function removeNoteInkTrash(vaultDir, trashName) {
  try {
    const src = inkTrashFilePath(vaultDir, trashName);
    if (!fs.existsSync(src)) return;
    assertExistingRealInside(vaultDir, src);
    fs.unlinkSync(src);
  } catch { /* yoksay */ }
}

function resolveTrashItem(vaultDir, rawName) {
  if (typeof rawName !== 'string' || !rawName.trim()) {
    throw badRequest('invalid_path', 'Çöp kutusu öğe adı gerekli');
  }
  if (
    rawName.includes('\0') || rawName.includes('/') || rawName.includes('\\') ||
    rawName === '.' || rawName === '..' || rawName.startsWith('.')
  ) {
    throw badRequest('invalid_path', 'Geçersiz çöp kutusu öğe adı');
  }
  const trashDir = path.join(vaultDir, '.trash');
  const abs = path.resolve(trashDir, rawName);
  if (!isInside(trashDir, abs) || abs === trashDir) {
    throw badRequest('invalid_path', 'Geçersiz yol');
  }
  let realTrash;
  try {
    realTrash = fs.realpathSync(trashDir);
  } catch {
    throw new HttpError(404, 'not_found', 'Çöp kutusu öğesi bulunamadı');
  }
  let real;
  try {
    real = fs.realpathSync(abs);
  } catch {
    throw new HttpError(404, 'not_found', 'Çöp kutusu öğesi bulunamadı');
  }
  if (!isInside(realTrash, real) || real === realTrash) {
    throw badRequest('invalid_path', 'Geçersiz yol');
  }
  return { trashDir, abs, real, name: rawName };
}

function parseTrashEntryName(name) {
  const m = String(name || '').match(/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-(.+)$/);
  if (!m) return { originalName: name, trashedAt: null };
  const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`;
  return { originalName: m[7], trashedAt: iso };
}

function listTrash(vaultDir) {
  const trashDir = path.join(vaultDir, '.trash');
  let entries = [];
  try {
    entries = fs.readdirSync(trashDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const meta = readTrashMeta(vaultDir);
  const items = [];
  for (const e of entries) {
    if (!e.name || e.name.startsWith('.') || isSymlinkEntry(e)) continue;
    const abs = path.join(trashDir, e.name);
    const stat = statOrNull(abs);
    if (!stat) continue;
    const entryMeta = meta[e.name] && typeof meta[e.name] === 'object' ? meta[e.name] : null;
    let kind = null;
    if (e.isDirectory()) kind = 'folder';
    else if (e.isFile() && /\.md$/i.test(e.name)) kind = 'note';
    else if (e.isFile() && /\.canvas$/i.test(e.name)) kind = 'canvas';
    else if (e.isFile() && entryMeta && (entryMeta.kind === 'audio' || entryMeta.kind === 'asset')) kind = entryMeta.kind;
    else if (e.isFile() && isAudioName(e.name)) kind = 'audio';
    if (!kind) continue;
    const parsed = parseTrashEntryName(e.name);
    items.push({
      name: e.name,
      kind,
      originalName: parsed.originalName,
      originalPath: typeof entryMeta?.originalPath === 'string' ? entryMeta.originalPath : null,
      displayName: kind === 'note'
        ? parsed.originalName.replace(/\.md$/i, '')
        : (kind === 'canvas' ? parsed.originalName.replace(/\.canvas$/i, '') : parsed.originalName),
      trashedAt: parsed.trashedAt || new Date(Math.round(stat.mtimeMs)).toISOString(),
      mtime: Math.round(stat.mtimeMs),
      size: stat.size,
    });
  }
  items.sort((a, b) => b.mtime - a.mtime);
  return items;
}

function restoreTrash(vaultDir, rawName) {
  const item = resolveTrashItem(vaultDir, rawName);
  const stat = statOrNull(item.abs);
  if (!stat) throw new HttpError(404, 'not_found', 'Öğe bulunamadı');
  const meta = readTrashMeta(vaultDir);
  const entryMeta = meta[item.name] && typeof meta[item.name] === 'object' ? meta[item.name] : null;
  let kind;
  if (stat.isDirectory()) kind = 'folder';
  else if (/\.canvas$/i.test(item.name)) kind = 'canvas';
  else if (/\.md$/i.test(item.name)) kind = 'note';
  else if (entryMeta && (entryMeta.kind === 'audio' || entryMeta.kind === 'asset')) kind = entryMeta.kind;
  else if (isAudioName(item.name)) kind = 'audio';
  else kind = 'note';

  const parsed = parseTrashEntryName(item.name);
  let targetAbs = null;
  let oldDepth = 0;

  if (entryMeta && typeof entryMeta.originalPath === 'string' && entryMeta.originalPath.trim()) {
    const orig = entryMeta.originalPath.replace(/\\/g, '/').trim();
    if ((kind === 'asset' || kind === 'audio') && orig.toLocaleLowerCase('tr-TR').startsWith('assets/')) {
      try {
        const origSegs = splitAndCheckSegments(orig, 'Yol');
        const parentSegs = origSegs.slice(0, -1);
        const safeLast = sanitizeAssetName(origSegs[origSegs.length - 1]);
        targetAbs = uniqueFilePath(path.join(vaultDir, ...parentSegs, safeLast));
      } catch {
        targetAbs = null;
      }
    } else {
      try {
        const origSegs = splitAndCheckSegments(orig, 'Yol');
        if (origSegs[0].toLocaleLowerCase('tr-TR') !== 'assets') {
          const parentSegs = origSegs.slice(0, -1);
          const lastRaw = origSegs[origSegs.length - 1];
          let safeLast = lastRaw;
          if (kind === 'note') {
            safeLast = `${md.sanitizeNoteStem(lastRaw.replace(/\.md$/i, ''))}.md`;
          } else if (kind === 'canvas') {
            safeLast = `${md.sanitizeNoteStem(lastRaw.replace(/\.canvas$/i, ''))}.canvas`;
          } else if (kind === 'audio') {
            safeLast = sanitizeAssetName(lastRaw);
          } else {
            const clean = md.cleanFilenameChars(lastRaw).replace(/\s+/g, ' ').replace(/^[\s.]+|[\s.]+$/g, '');
            safeLast = (!clean || clean.toLocaleLowerCase('tr-TR') === 'assets') ? 'Geri yüklenen klasör' : clean;
          }
          oldDepth = parentSegs.length;
          targetAbs = uniqueFilePath(path.join(vaultDir, ...parentSegs, safeLast));
        }
      } catch {
        targetAbs = null;
      }
    }
  }

  if (!targetAbs) {
    let base = parsed.originalName || item.name;
    if (kind === 'note') {
      const stem = md.sanitizeNoteStem(base.replace(/\.md$/i, ''));
      base = `${stem}.md`;
    } else if (kind === 'canvas') {
      const stem = md.sanitizeNoteStem(base.replace(/\.canvas$/i, ''));
      base = `${stem}.canvas`;
    } else if (kind === 'audio' || kind === 'asset') {
      base = sanitizeAssetName(base);
    } else {
      const clean = md.cleanFilenameChars(base).replace(/\s+/g, ' ').replace(/^[\s.]+|[\s.]+$/g, '');
      base = (!clean || clean.toLocaleLowerCase('tr-TR') === 'assets') ? 'Geri yüklenen klasör' : clean;
    }
    targetAbs = uniqueFilePath(path.join(vaultDir, base));
  }

  assertCreatableRealInside(vaultDir, targetAbs);
  fs.mkdirSync(path.dirname(targetAbs), { recursive: true });
  fs.renameSync(item.abs, targetAbs);

  const targetRel = toPosix(path.relative(vaultDir, targetAbs));
  if (kind === 'note') {
    const newDepth = Math.max(0, targetRel.split('/').length - 1);
    if (entryMeta && oldDepth !== newDepth) {
      try {
        const raw = fs.readFileSync(targetAbs, 'utf8');
        const updated = md.rewriteAssetDepth(raw, oldDepth, newDepth);
        if (updated !== raw) atomicWrite(targetAbs, updated);
      } catch { /* yoksay */ }
    }
    restoreNoteInkFromTrash(vaultDir, item.name, targetRel);
    const st = statOrNull(targetAbs);
    if (st) {
      try { indexCache.upsert(vaultDir, targetRel, fs.readFileSync(targetAbs, 'utf8'), st); } catch { indexCache.invalidate(vaultDir, targetRel); }
    }
  } else if (kind === 'folder') {
    indexCache.invalidate(vaultDir);
  }
  deleteTrashMetaKeys(vaultDir, [item.name]);
  return {
    restored: true,
    kind,
    name: item.name,
    targetPath: targetRel,
  };
}

function purgeTrash(vaultDir, rawName) {
  if (rawName) {
    const item = resolveTrashItem(vaultDir, rawName);
    fs.rmSync(item.real, { recursive: true, force: true });
    deleteTrashMetaKeys(vaultDir, [item.name]);
    removeNoteInkTrash(vaultDir, item.name);
    return { purged: 1, name: item.name };
  }
  const items = listTrash(vaultDir);
  const purgedNames = [];
  for (const it of items) {
    try {
      const resolved = resolveTrashItem(vaultDir, it.name);
      fs.rmSync(resolved.real, { recursive: true, force: true });
      removeNoteInkTrash(vaultDir, it.name);
      purgedNames.push(it.name);
    } catch { /* yoksay */ }
  }
  const meta = readTrashMeta(vaultDir);
  const keysToDelete = new Set(purgedNames);
  const trashDir = path.join(vaultDir, '.trash');
  for (const k of Object.keys(meta)) {
    if (!fs.existsSync(path.join(trashDir, k))) {
      keysToDelete.add(k);
      removeNoteInkTrash(vaultDir, k);
    }
  }
  if (keysToDelete.size) deleteTrashMetaKeys(vaultDir, [...keysToDelete]);
  return { purged: purgedNames.length };
}

function searchNotes(vaultDir, query) {
  const q = typeof query === 'string' ? query.trim() : '';
  const normQ = q ? md.normalizeTurkish(q) : '';
  const cache = indexCache.refresh(vaultDir);
  const scored = [];
  for (const entry of cache.entries.values()) {
    const mtime = Math.round(entry.mtimeMs);
    if (!q) {
      scored.push({
        score: 0,
        path: entry.relPath,
        title: entry.title,
        snippet: entry.snippet,
        matchType: 'recent',
        tags: entry.tags,
        mtime,
      });
      continue;
    }
    const titleHit = md.turkishIncludes(entry.title, q) || md.turkishIncludes(entry.relPath, q);
    const headingHit = entry.headings.find((h) => md.turkishIncludes(h.text, q));
    const tagHit = entry.tags.find((t) => md.turkishIncludes(`#${t}`, q) || md.turkishIncludes(t, q));

    // Önce önbellek üstverisinden kontrol et; gövde eşleşmesi/snippet için dosyayı tek geçişte tara.
    let bodyHit = false;
    let bodySnippet = '';
    const absPath = path.join(vaultDir, ...entry.relPath.split('/'));
    let content;
    try {
      content = fs.readFileSync(absPath, 'utf8');
    } catch {
      continue;
    }
    const body = entry.hasFrontmatter ? md.bodyWithoutFrontmatter(content) : content;
    const clean = body.replace(/\r\n/g, '\n');
    const normBody = md.normalizeTurkish(clean);
    const idx = normBody.indexOf(normQ);
    if (idx !== -1) {
      bodyHit = true;
      const start = Math.max(0, idx - 36);
      const end = Math.min(clean.length, idx + normQ.length + 74);
      const slice = clean.slice(start, end).replace(/\s+/g, ' ').trim();
      bodySnippet = `${start > 0 ? '…' : ''}${slice}${end < clean.length ? '…' : ''}`;
    }

    if (!titleHit && !headingHit && !tagHit && !bodyHit) continue;
    const score = (titleHit ? 100 : 0) + (headingHit ? 40 : 0) + (tagHit ? 30 : 0) + (bodyHit ? 10 : 0);
    const matchType = titleHit ? 'title' : headingHit ? 'heading' : tagHit ? 'tag' : 'content';
    const snippet = bodyHit
      ? bodySnippet
      : headingHit
        ? `§ ${headingHit.text}`
        : entry.snippet;
    scored.push({ score, path: entry.relPath, title: entry.title, snippet, matchType, tags: entry.tags, mtime });
  }
  scored.sort((a, b) => (b.score - a.score) || (b.mtime - a.mtime));
  return scored.slice(0, 30).map(({ score, ...rest }) => { void score; return rest; });
}

function findBacklinks(vaultDir, rawPath) {
  const target = validateNotePath(vaultDir, rawPath);
  const stat = statOrNull(target.absPath);
  if (!stat || !stat.isFile()) throw new HttpError(404, 'not_found', 'Not bulunamadı');
  assertExistingRealInside(vaultDir, target.absPath);

  const cache = indexCache.refresh(vaultDir);
  const targetEntry = cache.entries.get(target.relPath);
  let targetTitle;
  if (targetEntry) {
    targetTitle = targetEntry.title;
  } else {
    let targetContent = '';
    try { targetContent = fs.readFileSync(target.absPath, 'utf8'); } catch { targetContent = ''; }
    targetTitle = md.resolveTitle(targetContent, target.relPath);
  }
  const targetBase = md.basenameWithoutExt(target.relPath);
  const targetNoExt = target.relPath.replace(/\.md$/i, '');

  const wanted = new Set([
    md.foldWikiTr(targetBase),
    md.foldWikiTr(targetNoExt),
    md.foldWikiTr(targetTitle),
  ].filter(Boolean));

  const candidatePaths = new Set();
  for (const w of wanted) {
    const set = cache.backlinks.get(w);
    if (!set) continue;
    for (const relPath of set) {
      if (relPath !== target.relPath) candidatePaths.add(relPath);
    }
  }

  const sortedCandidates = [...candidatePaths].sort((a, b) => a.localeCompare(b, 'tr'));
  const backlinks = [];
  for (const relPath of sortedCandidates) {
    const entry = cache.entries.get(relPath);
    if (!entry) continue;
    const hit = entry.wikilinks.find((l) => wanted.has(l.normTarget));
    if (hit) {
      backlinks.push({
        path: entry.relPath,
        title: entry.title,
        excerpt: hit.excerpt,
      });
    }
  }
  return backlinks;
}

// --- Tercihler ve özel arka plan (vault/.murekkep) -----------------------

const PREFS_DIR_NAME = '.murekkep';
const ALLOWED_BG_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.bmp', '.svg']);

function prefsDirPath(vaultDir) {
  return path.join(vaultDir, PREFS_DIR_NAME);
}

function findBgFile(vaultDir) {
  const dir = prefsDirPath(vaultDir);
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const e of entries) {
    if (isSymlinkEntry(e) || !e.isFile()) continue;
    if (/^bg\.[a-z0-9]+$/i.test(e.name)) {
      const abs = path.join(dir, e.name);
      try {
        const real = assertExistingRealInside(vaultDir, abs);
        return { absPath: real, fileName: e.name };
      } catch {
        continue;
      }
    }
  }
  return null;
}

function defaultPrefs() {
  return {
    theme: 'light',
    pinned: [],
    orderMap: {},
    sidebarWidth: 280,
    focusMode: false,
    pets: { enabled: true, active: ['cat-orange'], scale: 3 },
    bg: { kind: 'none', url: '', opacity: 35, blur: 4, version: 0 },
    journal: {
      enabled: true,
      folder: 'Günlük',
      autoOpenOnStart: false,
      autoRollover: true,
      template: '## Bugün\n\n- \n\n## Notlar\n\n',
    },
  };
}

function sanitizeJournalFolder(raw, fallback = 'Günlük') {
  if (typeof raw !== 'string') return fallback;
  const cleaned = md.cleanFilenameChars(raw)
    .replace(/[\\/]+/g, '/')
    .split('/')
    .map((s) => s.replace(/\s+/g, ' ').replace(/^[\s.]+|[\s.]+$/g, ''))
    .filter((s) => s && s !== '.' && s !== '..' && !s.startsWith('.'))
    .slice(0, 3)
    .join('/');
  if (!cleaned) return fallback;
  if (cleaned.split('/')[0].toLocaleLowerCase('tr-TR') === 'assets') return fallback;
  return cleaned;
}

function sanitizeBgUrl(raw, fallback = '') {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.length >= 2048 || !/^https?:\/\//i.test(trimmed)) return '';
  return trimmed;
}

function sanitizePrefs(raw, prev) {
  const base = prev ? { ...defaultPrefs(), ...prev } : defaultPrefs();
  const input = raw && typeof raw === 'object' ? raw : {};
  const out = {
    theme: typeof input.theme === 'string' && /^[a-z0-9_-]{1,24}$/i.test(input.theme)
      ? input.theme : base.theme,
    pinned: Array.isArray(input.pinned)
      ? [...new Set(input.pinned.filter((p) => typeof p === 'string' && p.length > 0 && p.length < 300))].slice(0, 200)
      : base.pinned,
    orderMap: base.orderMap,
    sidebarWidth: Number.isFinite(input.sidebarWidth)
      ? Math.max(220, Math.min(440, Math.round(input.sidebarWidth)))
      : base.sidebarWidth,
    focusMode: typeof input.focusMode === 'boolean' ? input.focusMode : base.focusMode,
    pets: base.pets,
    bg: { ...defaultPrefs().bg, ...(base.bg || {}), url: sanitizeBgUrl(base.bg?.url, '') },
    journal: { ...defaultPrefs().journal, ...(base.journal || {}) },
  };
  if (input.orderMap && typeof input.orderMap === 'object' && !Array.isArray(input.orderMap)) {
    const cleanMap = {};
    const keys = Object.keys(input.orderMap).slice(0, 200);
    for (const k of keys) {
      if (typeof k !== 'string' || k.length > 300) continue;
      const arr = input.orderMap[k];
      if (Array.isArray(arr)) {
        cleanMap[k] = arr.filter((x) => typeof x === 'string' && x.length > 0 && x.length < 300).slice(0, 500);
      }
    }
    out.orderMap = cleanMap;
  }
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
  if (input.journal && typeof input.journal === 'object' && !Array.isArray(input.journal)) {
    out.journal = {
      enabled: typeof input.journal.enabled === 'boolean' ? input.journal.enabled : out.journal.enabled,
      folder: typeof input.journal.folder === 'string'
        ? sanitizeJournalFolder(input.journal.folder, out.journal.folder)
        : out.journal.folder,
      autoOpenOnStart: typeof input.journal.autoOpenOnStart === 'boolean'
        ? input.journal.autoOpenOnStart
        : out.journal.autoOpenOnStart,
      autoRollover: typeof input.journal.autoRollover === 'boolean'
        ? input.journal.autoRollover
        : out.journal.autoRollover,
      template: typeof input.journal.template === 'string'
        ? input.journal.template.slice(0, 4000)
        : out.journal.template,
    };
  }
  return out;
}

function readPrefs(vaultDir) {
  const file = path.join(prefsDirPath(vaultDir), 'prefs.json');
  let exists = false;
  let parsed = null;
  try {
    const stat = statOrNull(file);
    if (stat && stat.isFile()) {
      assertExistingRealInside(vaultDir, file);
      parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      exists = true;
    }
  } catch {
    parsed = null;
  }
  const prefs = sanitizePrefs(parsed, null);
  const bgFile = findBgFile(vaultDir);
  if (prefs.bg.kind === 'file' && !bgFile) {
    prefs.bg.kind = 'none';
  }
  return { prefs, exists, hasBgFile: !!bgFile };
}

function writePrefs(vaultDir, patch) {
  const dir = prefsDirPath(vaultDir);
  const file = path.join(dir, 'prefs.json');
  assertCreatableRealInside(vaultDir, file);
  const current = readPrefs(vaultDir).prefs;
  const next = sanitizePrefs(patch, current);
  if (next.bg.kind === 'file' && !findBgFile(vaultDir)) {
    next.bg.kind = 'none';
  }
  fs.mkdirSync(dir, { recursive: true });
  atomicWrite(file, JSON.stringify(next, null, 2) + '\n');
  return next;
}

function saveBgImage(vaultDir, rawName, buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) {
    throw badRequest('invalid_file', 'Boş görsel dosyası');
  }
  const ext = path.extname(sanitizeAssetName(rawName || 'bg.png')).toLowerCase();
  const safeExt = ALLOWED_BG_EXTS.has(ext) ? ext : '.png';
  const dir = prefsDirPath(vaultDir);
  const target = path.join(dir, `bg${safeExt}`);
  assertCreatableRealInside(vaultDir, target);
  fs.mkdirSync(dir, { recursive: true });
  // Önceki farklı uzantılı arka plan dosyasını temizle
  const prev = findBgFile(vaultDir);
  atomicWrite(target, buffer);
  if (prev && prev.absPath !== path.resolve(target)) {
    try { fs.unlinkSync(prev.absPath); } catch { /* yoksay */ }
  }
  const version = Date.now();
  const prefs = writePrefs(vaultDir, { bg: { kind: 'file', url: '', version } });
  return { prefs, fileName: `bg${safeExt}`, version };
}

function clearBgImage(vaultDir) {
  const prev = findBgFile(vaultDir);
  if (prev) {
    try { fs.unlinkSync(prev.absPath); } catch { /* yoksay */ }
  }
  const prefs = writePrefs(vaultDir, { bg: { kind: 'none', url: '', version: 0 } });
  return { prefs };
}

function resolveBgImagePath(vaultDir) {
  return findBgFile(vaultDir);
}

// --- Ekler ---------------------------------------------------------------

function listAssets(vaultDir) {
  const assetsDir = path.join(vaultDir, 'assets');
  let entries = [];
  try {
    entries = fs.readdirSync(assetsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out = [];
  for (const e of entries) {
    if (isSymlinkEntry(e)) continue;
    if (!e.isFile()) continue;
    const abs = path.join(assetsDir, e.name);
    const stat = statOrNull(abs);
    if (!stat) continue;
    out.push({
      name: e.name,
      path: `assets/${e.name}`,
      url: `/api/assets/${encodeURIComponent(e.name)}`,
      isImage: isImageName(e.name),
      size: stat.size,
      mtime: Math.round(stat.mtimeMs),
    });
  }
  out.sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  return out;
}

function encodeAssetUrlName(name) {
  return encodeURIComponent(String(name || '')).replace(
    /[()'!*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function makeTempFilePath(dir) {
  return path.join(dir, `.murekkep-tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`);
}

function prepareUploadTempPath(vaultDir, rawName) {
  const safeName = sanitizeAssetName(rawName);
  const assetsDir = path.join(vaultDir, 'assets');
  const provisional = path.join(assetsDir, safeName);
  assertCreatableRealInside(vaultDir, provisional);
  fs.mkdirSync(assetsDir, { recursive: true });
  return { tmpPath: makeTempFilePath(assetsDir), safeName };
}

function sha256Buffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function sha256File(absPath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(absPath, 'r');
  const buf = Buffer.allocUnsafe(64 * 1024);
  try {
    let bytesRead;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function findDuplicateAsset(assetsDir, targetSize, getTargetHash) {
  let entries = [];
  try {
    entries = fs.readdirSync(assetsDir, { withFileTypes: true });
  } catch {
    return null;
  }
  const candidates = [];
  for (const e of entries) {
    if (isSymlinkEntry(e) || !e.isFile() || !e.name || e.name.startsWith('.')) continue;
    const abs = path.join(assetsDir, e.name);
    const st = statOrNull(abs);
    if (!st || !st.isFile() || st.size !== targetSize) continue;
    candidates.push({ name: e.name, abs, stat: st });
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  const targetHash = getTargetHash();
  for (const c of candidates) {
    try {
      if (sha256File(c.abs) === targetHash) {
        return { name: c.name, stat: c.stat };
      }
    } catch { /* yoksay */ }
  }
  return null;
}

function formatAssetResult(finalName, stat, fallbackSize, extra) {
  const isImage = isImageName(finalName);
  const result = {
    name: finalName,
    path: `assets/${finalName}`,
    url: `/api/assets/${encodeURIComponent(finalName)}`,
    isImage,
    size: stat ? stat.size : fallbackSize,
    mtime: stat ? Math.round(stat.mtimeMs) : Date.now(),
    markdown: isImage
      ? `![[${finalName}]]`
      : `[${finalName}](./assets/${encodeAssetUrlName(finalName)})`,
    wikilink: `![[${finalName}]]`,
  };
  if (extra && typeof extra === 'object') Object.assign(result, extra);
  return result;
}

function saveUploadFromFile(vaultDir, rawName, tmpPath, size, opts = {}) {
  const name = sanitizeAssetName(rawName);
  const assetsDir = path.join(vaultDir, 'assets');
  const provisional = path.join(assetsDir, name);
  const dedupe = !!(opts && typeof opts === 'object' && opts.dedupe === true);
  try {
    assertCreatableRealInside(vaultDir, provisional);
    fs.mkdirSync(assetsDir, { recursive: true });
    const tmpStat = statOrNull(tmpPath);
    const actualSize = tmpStat ? tmpStat.size : (Number.isFinite(size) ? size : 0);
    if (dedupe) {
      const dup = findDuplicateAsset(assetsDir, actualSize, () => sha256File(tmpPath));
      if (dup) {
        try { fs.unlinkSync(tmpPath); } catch { /* yoksay */ }
        return formatAssetResult(dup.name, dup.stat, actualSize, { deduped: true });
      }
    }
    const targetAbs = uniqueFilePath(provisional);
    assertCreatableRealInside(vaultDir, targetAbs);
    fs.renameSync(tmpPath, targetAbs);
    const finalName = path.basename(targetAbs);
    const stat = statOrNull(targetAbs);
    return formatAssetResult(finalName, stat, actualSize);
  } catch (err) {
    try { fs.unlinkSync(tmpPath); } catch { /* yoksay */ }
    throw err;
  }
}

function saveUpload(vaultDir, rawName, buffer, opts = {}) {
  const name = sanitizeAssetName(rawName);
  const assetsDir = path.join(vaultDir, 'assets');
  const provisional = path.join(assetsDir, name);
  const dedupe = !!(opts && typeof opts === 'object' && opts.dedupe === true);
  assertCreatableRealInside(vaultDir, provisional);
  fs.mkdirSync(assetsDir, { recursive: true });
  if (dedupe) {
    const dup = findDuplicateAsset(assetsDir, buffer.length, () => sha256Buffer(buffer));
    if (dup) {
      return formatAssetResult(dup.name, dup.stat, buffer.length, { deduped: true });
    }
  }
  const targetAbs = uniqueFilePath(provisional);
  assertCreatableRealInside(vaultDir, targetAbs);
  atomicWrite(targetAbs, buffer);
  const finalName = path.basename(targetAbs);
  const stat = statOrNull(targetAbs);
  return formatAssetResult(finalName, stat, buffer.length);
}

function resolveAssetPath(vaultDir, decodedName) {
  if (!decodedName || decodedName.includes('\0')) {
    throw badRequest('invalid_path', 'Geçersiz ek adı');
  }
  if (
    decodedName.includes('/') || decodedName.includes('\\') ||
    decodedName === '.' || decodedName === '..' || decodedName.startsWith('.')
  ) {
    throw badRequest('invalid_path', 'Geçersiz ek adı');
  }
  const assetsDir = path.join(vaultDir, 'assets');
  const abs = path.resolve(assetsDir, decodedName);
  if (!isInside(assetsDir, abs) || abs === assetsDir) {
    throw badRequest('invalid_path', 'Geçersiz ek adı');
  }
  // Symlink containment: gerçek hedef, gerçek assets kökü içinde olmalı.
  let realAssets;
  try {
    realAssets = fs.realpathSync(assetsDir);
  } catch {
    realAssets = path.join(realVaultRoot(vaultDir), 'assets');
  }
  let real;
  try {
    real = fs.realpathSync(abs);
  } catch {
    throw new HttpError(404, 'not_found', 'Ek bulunamadı');
  }
  if (!isInside(realAssets, real) || real === realAssets) {
    throw badRequest('invalid_path', 'Geçersiz ek adı');
  }
  return real;
}

// --- Ses kayıtları (aktif klasör veya kasa içi) --------------------------

function prepareAudioTempPath(vaultDir, { name: rawName, folder }) {
  const { absPath: dirAbs, relPath: folderRel } = validateFolder(vaultDir, folder || '');
  const safeName = sanitizeAssetName(rawName);
  if (!isAudioName(safeName)) {
    throw badRequest('invalid_audio_name', 'Geçerli bir ses dosyası uzantısı gerekli');
  }
  const provisional = path.join(dirAbs, safeName);
  assertCreatableRealInside(vaultDir, provisional);
  fs.mkdirSync(dirAbs, { recursive: true });
  return { tmpPath: makeTempFilePath(dirAbs), safeName, dirAbs, folderRel };
}

function saveAudioFromFile(vaultDir, { name: rawName, folder, tmpPath, size, replacePath = '' }) {
  let replaced = null;
  try {
    if (!Number.isFinite(size) || size <= 0) {
      throw badRequest('invalid_file', 'Boş ses dosyası');
    }
    const { absPath: dirAbs, relPath: folderRel } = validateFolder(vaultDir, folder || '');
    const safeName = sanitizeAssetName(rawName);
    if (!isAudioName(safeName)) {
      throw badRequest('invalid_audio_name', 'Geçerli bir ses dosyası uzantısı gerekli');
    }
    const provisional = path.join(dirAbs, safeName);
    assertCreatableRealInside(vaultDir, provisional);
    fs.mkdirSync(dirAbs, { recursive: true });

    const cleanReplace = String(replacePath || '').trim();
    if (cleanReplace) {
      let resolvedOld = null;
      try {
        resolvedOld = resolveAudioPath(vaultDir, cleanReplace);
      } catch (err) {
        if (err?.status !== 404 && err?.code !== 'not_found') throw err;
      }
      if (resolvedOld) {
        const rootReal = realVaultRoot(vaultDir);
        if (!isInside(rootReal, resolvedOld.absPath) || resolvedOld.absPath === rootReal) {
          throw badRequest('invalid_path', 'Geçersiz ses yolu');
        }
        const oldStat = statOrNull(resolvedOld.absPath);
        if (oldStat && oldStat.isFile()) {
          const trashed = deleteAudioFile(vaultDir, cleanReplace);
          replaced = {
            path: trashed.path,
            trashPath: trashed.trashPath,
            absPath: resolvedOld.absPath,
            trashAbs: path.join(vaultDir, trashed.trashPath),
          };
        }
      }
    }

    const targetAbs = uniqueFilePath(provisional);
    assertCreatableRealInside(vaultDir, targetAbs);
    fs.renameSync(tmpPath, targetAbs);
    const finalName = path.basename(targetAbs);
    const relPath = folderRel ? `${folderRel}/${finalName}` : finalName;
    const stat = statOrNull(targetAbs);
    return {
      name: finalName,
      path: relPath,
      folder: folderRel,
      url: `/api/audio/file?path=${encodeURIComponent(relPath)}`,
      size: stat ? stat.size : size,
      mtime: stat ? Math.round(stat.mtimeMs) : Date.now(),
      markdown: `![[${finalName}]]`,
      wikilink: `![[${finalName}]]`,
      ...(replaced ? { replacedPath: replaced.path, replacedTrashPath: replaced.trashPath } : {}),
    };
  } catch (err) {
    if (replaced && statOrNull(replaced.trashAbs) && !statOrNull(replaced.absPath)) {
      try { fs.renameSync(replaced.trashAbs, replaced.absPath); } catch { /* yoksay */ }
    }
    try { fs.unlinkSync(tmpPath); } catch { /* yoksay */ }
    throw err;
  }
}

function saveAudio(vaultDir, { name: rawName, folder, buffer }) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) {
    throw badRequest('invalid_file', 'Boş ses dosyası');
  }
  const { absPath: dirAbs, relPath: folderRel } = validateFolder(vaultDir, folder || '');
  const safeName = sanitizeAssetName(rawName);
  if (!isAudioName(safeName)) {
    throw badRequest('invalid_audio_name', 'Geçerli bir ses dosyası uzantısı gerekli');
  }
  const provisional = path.join(dirAbs, safeName);
  assertCreatableRealInside(vaultDir, provisional);
  fs.mkdirSync(dirAbs, { recursive: true });
  const targetAbs = uniqueFilePath(provisional);
  assertCreatableRealInside(vaultDir, targetAbs);
  atomicWrite(targetAbs, buffer);
  const finalName = path.basename(targetAbs);
  const relPath = folderRel ? `${folderRel}/${finalName}` : finalName;
  const stat = statOrNull(targetAbs);
  return {
    name: finalName,
    path: relPath,
    folder: folderRel,
    url: `/api/audio/file?path=${encodeURIComponent(relPath)}`,
    size: stat ? stat.size : buffer.length,
    mtime: stat ? Math.round(stat.mtimeMs) : Date.now(),
    markdown: `![[${finalName}]]`,
    wikilink: `![[${finalName}]]`,
  };
}

function listAudioFiles(vaultDir) {
  const results = [];
  function walk(dirAbs, relSegments) {
    let entries;
    try {
      entries = fs.readdirSync(dirAbs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.name || entry.name.startsWith('.')) continue;
      if (isSymlinkEntry(entry)) continue;
      const childAbs = path.join(dirAbs, entry.name);
      const childSegs = [...relSegments, entry.name];
      if (entry.isDirectory()) {
        walk(childAbs, childSegs);
      } else if (entry.isFile() && isAudioName(entry.name)) {
        const stat = statOrNull(childAbs);
        if (!stat) continue;
        const relPath = childSegs.join('/');
        const folder = relSegments.join('/');
        results.push({
          name: entry.name,
          path: relPath,
          folder,
          url: `/api/audio/file?path=${encodeURIComponent(relPath)}`,
          size: stat.size,
          mtime: Math.round(stat.mtimeMs),
        });
      }
    }
  }
  walk(vaultDir, []);
  results.sort((a, b) => (b.mtime - a.mtime) || a.path.localeCompare(b.path, 'tr'));
  return results;
}

function resolveAudioPath(vaultDir, rawTarget, fromNotePath) {
  if (typeof rawTarget !== 'string' || !rawTarget.trim()) {
    throw badRequest('invalid_path', 'Ses yolu boş olamaz');
  }
  const cleaned = rawTarget.replace(/\\/g, '/').trim();
  if (cleaned.includes('\0') || cleaned.startsWith('/') || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(cleaned)) {
    throw badRequest('invalid_path', 'Geçersiz ses yolu');
  }

  const rootReal = realVaultRoot(vaultDir);
  let noteDirAbs = vaultDir;
  if (fromNotePath && typeof fromNotePath === 'string' && fromNotePath.trim()) {
    try {
      const noteSegs = splitAndCheckSegments(fromNotePath, 'Not yolu');
      const noteAbs = path.resolve(vaultDir, ...noteSegs);
      if (isInside(vaultDir, noteAbs)) noteDirAbs = path.dirname(noteAbs);
    } catch { /* geçersiz from parametresi varsa kasa köküne düş */ }
  }

  const hasHiddenRelSegment = (abs) => {
    const rel = toPosix(path.relative(vaultDir, abs));
    if (!rel || rel.startsWith('..')) return true;
    return rel.split('/').some((seg) => !seg || seg === '.' || seg === '..' || seg.startsWith('.'));
  };

  const tryCandidate = (abs) => {
    if (!isInside(vaultDir, abs) || abs === vaultDir) return { outside: true, real: null };
    if (hasHiddenRelSegment(abs)) return { outside: true, real: null };
    if (!isAudioName(abs)) return { outside: false, real: null };
    let real;
    try {
      real = fs.realpathSync(abs);
    } catch {
      return { outside: false, real: null };
    }
    if (!isInside(rootReal, real) || real === rootReal) return { outside: true, real: null };
    const stat = statOrNull(real);
    if (!stat || !stat.isFile()) return { outside: false, real: null };
    return { outside: false, real };
  };

  if (cleaned.startsWith('./') || cleaned.startsWith('../')) {
    const abs = path.resolve(noteDirAbs, cleaned);
    const r = tryCandidate(abs);
    if (r.outside) throw badRequest('invalid_path', 'Geçersiz ses yolu');
    if (r.real) return { absPath: r.real, name: path.basename(r.real) };
    throw new HttpError(404, 'not_found', 'Ses dosyası bulunamadı');
  }

  if (cleaned.includes('/')) {
    const segs = cleaned.split('/');
    if (segs.some((s) => !s || s === '.' || s === '..' || s.startsWith('.'))) {
      throw badRequest('invalid_path', 'Geçersiz ses yolu');
    }
    for (const base of [noteDirAbs, vaultDir]) {
      const r = tryCandidate(path.resolve(base, cleaned));
      if (r.outside) throw badRequest('invalid_path', 'Geçersiz ses yolu');
      if (r.real) return { absPath: r.real, name: path.basename(r.real) };
    }
    throw new HttpError(404, 'not_found', 'Ses dosyası bulunamadı');
  }

  if (cleaned === '.' || cleaned === '..' || cleaned.startsWith('.')) {
    throw badRequest('invalid_path', 'Geçersiz ses yolu');
  }

  // Yalın dosya adı: önce açık notun dizini, sonra kasa kökü, assets/, ardından kasa içi arama.
  for (const abs of [
    path.resolve(noteDirAbs, cleaned),
    path.resolve(vaultDir, cleaned),
    path.resolve(vaultDir, 'assets', cleaned),
  ]) {
    const r = tryCandidate(abs);
    if (r.real) return { absPath: r.real, name: path.basename(r.real) };
  }

  const all = listAudioFiles(vaultDir);
  const lower = cleaned.toLocaleLowerCase('tr-TR');
  const exact = all.find((f) => f.name === cleaned)
    || all.find((f) => f.name.toLocaleLowerCase('tr-TR') === lower);
  if (exact) {
    const r = tryCandidate(path.resolve(vaultDir, ...exact.path.split('/')));
    if (r.real) return { absPath: r.real, name: path.basename(r.real) };
  }

  throw new HttpError(404, 'not_found', 'Ses dosyası bulunamadı');
}

function prepareAssetUpdateTempPath(vaultDir, decodedName) {
  if (!/\.svg$/i.test(String(decodedName || ''))) {
    throw badRequest('invalid_path', 'Yalnızca mevcut .svg çizimleri güncellenebilir');
  }
  const real = resolveAssetPath(vaultDir, decodedName);
  const stat = statOrNull(real);
  if (!stat || !stat.isFile()) {
    throw new HttpError(404, 'not_found', 'Ek bulunamadı');
  }
  return { tmpPath: makeTempFilePath(path.dirname(real)), realPath: real };
}

function updateAssetFromFile(vaultDir, decodedName, tmpPath, size) {
  try {
    if (!Number.isFinite(size) || size <= 0) {
      throw badRequest('invalid_file', 'Boş dosya');
    }
    if (!/\.svg$/i.test(String(decodedName || ''))) {
      throw badRequest('invalid_path', 'Yalnızca mevcut .svg çizimleri güncellenebilir');
    }
    const real = resolveAssetPath(vaultDir, decodedName);
    const stat = statOrNull(real);
    if (!stat || !stat.isFile()) {
      throw new HttpError(404, 'not_found', 'Ek bulunamadı');
    }
    fs.renameSync(tmpPath, real);
    const after = statOrNull(real);
    return {
      name: decodedName,
      path: `assets/${decodedName}`,
      url: `/api/assets/${encodeURIComponent(decodedName)}`,
      isImage: true,
      size: after ? after.size : size,
      mtime: after ? Math.round(after.mtimeMs) : Date.now(),
      markdown: `![[${decodedName}]]`,
      wikilink: `![[${decodedName}]]`,
    };
  } catch (err) {
    try { fs.unlinkSync(tmpPath); } catch { /* yoksay */ }
    throw err;
  }
}

function updateAsset(vaultDir, decodedName, buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) {
    throw badRequest('invalid_file', 'Boş dosya');
  }
  if (!/\.svg$/i.test(String(decodedName || ''))) {
    throw badRequest('invalid_path', 'Yalnızca mevcut .svg çizimleri güncellenebilir');
  }
  const real = resolveAssetPath(vaultDir, decodedName);
  const stat = statOrNull(real);
  if (!stat || !stat.isFile()) {
    throw new HttpError(404, 'not_found', 'Ek bulunamadı');
  }
  atomicWrite(real, buffer);
  const after = statOrNull(real);
  return {
    name: decodedName,
    path: `assets/${decodedName}`,
    url: `/api/assets/${encodeURIComponent(decodedName)}`,
    isImage: true,
    size: after ? after.size : buffer.length,
    mtime: after ? Math.round(after.mtimeMs) : Date.now(),
    markdown: `![[${decodedName}]]`,
    wikilink: `![[${decodedName}]]`,
  };
}

function deleteAsset(vaultDir, decodedName) {
  const real = resolveAssetPath(vaultDir, decodedName);
  const stat = statOrNull(real);
  if (!stat || !stat.isFile()) {
    throw new HttpError(404, 'not_found', 'Ek bulunamadı');
  }
  const trashDir = path.join(vaultDir, '.trash');
  assertCreatableRealInside(vaultDir, path.join(trashDir, 'x'));
  fs.mkdirSync(trashDir, { recursive: true });
  const trashName = `${trashTimestamp(new Date())}-${path.basename(real)}`;
  const trashAbs = uniqueFilePath(path.join(trashDir, trashName));
  fs.renameSync(real, trashAbs);
  const finalTrashName = path.basename(trashAbs);
  const relPath = `assets/${decodedName}`;
  recordTrashMeta(vaultDir, finalTrashName, relPath, 'asset');
  return {
    trashed: true,
    name: decodedName,
    path: relPath,
    trashPath: toPosix(path.relative(vaultDir, trashAbs)),
  };
}

function deleteAudioFile(vaultDir, rawPath) {
  const resolved = resolveAudioPath(vaultDir, rawPath);
  const rootReal = realVaultRoot(vaultDir);
  if (!isInside(rootReal, resolved.absPath) || resolved.absPath === rootReal) {
    throw badRequest('invalid_path', 'Geçersiz ses yolu');
  }
  const stat = statOrNull(resolved.absPath);
  if (!stat || !stat.isFile()) {
    throw new HttpError(404, 'not_found', 'Ses dosyası bulunamadı');
  }
  const relPath = toPosix(path.relative(rootReal, resolved.absPath));
  const trashDir = path.join(vaultDir, '.trash');
  assertCreatableRealInside(vaultDir, path.join(trashDir, 'x'));
  fs.mkdirSync(trashDir, { recursive: true });
  const trashName = `${trashTimestamp(new Date())}-${path.basename(resolved.absPath)}`;
  const trashAbs = uniqueFilePath(path.join(trashDir, trashName));
  fs.renameSync(resolved.absPath, trashAbs);
  const finalTrashName = path.basename(trashAbs);
  recordTrashMeta(vaultDir, finalTrashName, relPath, 'audio');
  return {
    trashed: true,
    path: relPath,
    trashPath: toPosix(path.relative(vaultDir, trashAbs)),
  };
}

// --- Görsel Harita / JSON Canvas (.canvas) --------------------------------

function sanitizeCanvasColor(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (/^[1-6]$/.test(trimmed)) return trimmed;
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(trimmed)) return trimmed;
  return null;
}

function sanitizeCanvasData(raw) {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const bgStyles = new Set(['cover', 'ratio', 'repeat']);
  const nodes = Array.isArray(input.nodes) ? input.nodes.slice(0, 1000).map((n) => {
    if (!n || typeof n !== 'object') return null;
    const type = (n.type === 'file' || n.type === 'link' || n.type === 'group') ? n.type : 'text';
    const clean = {
      id: typeof n.id === 'string' && n.id.trim() ? n.id.slice(0, 64) : crypto.randomBytes(6).toString('hex'),
      type,
      x: Number.isFinite(n.x) ? Math.round(n.x) : 0,
      y: Number.isFinite(n.y) ? Math.round(n.y) : 0,
      width: Number.isFinite(n.width) ? Math.max(120, Math.min(2400, Math.round(n.width))) : 260,
      height: Number.isFinite(n.height) ? Math.max(60, Math.min(2400, Math.round(n.height))) : 140,
    };
    const color = sanitizeCanvasColor(n.color);
    if (color) clean.color = color;
    if (type === 'text') clean.text = typeof n.text === 'string' ? n.text.slice(0, 50000) : '';
    else if (type === 'file') {
      clean.file = typeof n.file === 'string' ? n.file.slice(0, 500) : '';
      if (typeof n.subpath === 'string' && n.subpath.length <= 500) clean.subpath = n.subpath;
    } else if (type === 'link') {
      clean.url = typeof n.url === 'string' ? n.url.slice(0, 2048) : '';
    } else if (type === 'group') {
      clean.label = typeof n.label === 'string' ? n.label.slice(0, 200) : '';
      if (typeof n.background === 'string' && n.background.length <= 500) clean.background = n.background;
      if (bgStyles.has(n.backgroundStyle)) clean.backgroundStyle = n.backgroundStyle;
    }
    return clean;
  }).filter(Boolean) : [];

  const nodeIds = new Set(nodes.map((n) => n.id));
  const sides = new Set(['top', 'right', 'bottom', 'left']);
  const ends = new Set(['none', 'arrow']);
  const edges = Array.isArray(input.edges) ? input.edges.slice(0, 2000).map((e) => {
    if (!e || typeof e !== 'object') return null;
    if (typeof e.fromNode !== 'string' || typeof e.toNode !== 'string') return null;
    if (!nodeIds.has(e.fromNode) || !nodeIds.has(e.toNode)) return null;
    const clean = {
      id: typeof e.id === 'string' && e.id.trim() ? e.id.slice(0, 64) : crypto.randomBytes(6).toString('hex'),
      fromNode: e.fromNode,
      toNode: e.toNode,
    };
    if (sides.has(e.fromSide)) clean.fromSide = e.fromSide;
    if (ends.has(e.fromEnd)) clean.fromEnd = e.fromEnd;
    if (sides.has(e.toSide)) clean.toSide = e.toSide;
    if (ends.has(e.toEnd)) clean.toEnd = e.toEnd;
    const color = sanitizeCanvasColor(e.color);
    if (color) clean.color = color;
    if (typeof e.label === 'string' && e.label.trim()) clean.label = e.label.slice(0, 200);
    return clean;
  }).filter(Boolean) : [];

  return { nodes, edges };
}

function readCanvas(vaultDir, rawPath) {
  const v = validateCanvasPath(vaultDir, rawPath);
  const stat = statOrNull(v.absPath);
  if (!stat || !stat.isFile()) throw new HttpError(404, 'not_found', 'Harita bulunamadı');
  assertExistingRealInside(vaultDir, v.absPath);
  const raw = fs.readFileSync(v.absPath, 'utf8');
  let parsed = { nodes: [], edges: [] };
  try {
    parsed = sanitizeCanvasData(JSON.parse(raw || '{}'));
  } catch {
    parsed = { nodes: [], edges: [] };
  }
  return {
    path: v.relPath,
    title: path.basename(v.relPath).replace(/\.canvas$/i, ''),
    data: parsed,
    mtime: Math.round(stat.mtimeMs),
    size: stat.size,
  };
}

function createCanvas(vaultDir, input) {
  const body = input && typeof input === 'object' ? input : {};
  const titleInput = typeof body.title === 'string' && body.title.trim()
    ? body.title.replace(/[\u0000-\u001F\u007F]/g, ' ').trim()
    : 'Yeni Harita';
  const folder = validateFolder(vaultDir, body.folder);
  const stem = md.sanitizeNoteStem(titleInput);
  const targetAbs = uniqueFilePath(path.join(folder.absPath, `${stem}.canvas`));
  assertCreatableRealInside(vaultDir, targetAbs);
  fs.mkdirSync(path.dirname(targetAbs), { recursive: true });
  const data = sanitizeCanvasData(body.data || { nodes: [], edges: [] });
  const serialized = JSON.stringify(data, null, 2) + '\n';
  if (Buffer.byteLength(serialized, 'utf8') > MAX_NOTE_BYTES) {
    throw new HttpError(413, 'too_large', 'Harita çok büyük');
  }
  atomicWrite(targetAbs, serialized);
  const rel = toPosix(path.relative(vaultDir, targetAbs));
  const stat = statOrNull(targetAbs);
  return {
    path: rel,
    title: path.basename(rel).replace(/\.canvas$/i, ''),
    data,
    mtime: stat ? Math.round(stat.mtimeMs) : Date.now(),
    size: stat ? stat.size : Buffer.byteLength(serialized, 'utf8'),
  };
}

function updateCanvas(vaultDir, rawPath, rawData, opts = {}) {
  const v = validateCanvasPath(vaultDir, rawPath);
  const stat = statOrNull(v.absPath);
  if (!stat || !stat.isFile()) throw new HttpError(404, 'not_found', 'Harita bulunamadı');
  assertExistingRealInside(vaultDir, v.absPath);
  const baseMtime = opts && typeof opts === 'object' ? opts.baseMtime : undefined;
  const currentMtime = Math.round(stat.mtimeMs);
  if (typeof baseMtime === 'number' && Number.isFinite(baseMtime) && baseMtime > 0 && currentMtime !== Math.round(baseMtime)) {
    throw new HttpError(409, 'mtime_conflict', 'Dosya diskte başka bir uygulama tarafından değiştirildi', {
      currentMtime,
    });
  }
  const data = sanitizeCanvasData(rawData);
  const serialized = JSON.stringify(data, null, 2) + '\n';
  if (Buffer.byteLength(serialized, 'utf8') > MAX_NOTE_BYTES) {
    throw new HttpError(413, 'too_large', 'Harita çok büyük');
  }
  atomicWrite(v.absPath, serialized);
  const after = statOrNull(v.absPath);
  return {
    path: v.relPath,
    title: path.basename(v.relPath).replace(/\.canvas$/i, ''),
    data,
    mtime: after ? Math.round(after.mtimeMs) : Date.now(),
    size: after ? after.size : Buffer.byteLength(serialized, 'utf8'),
  };
}

function renameCanvas(vaultDir, rawPath, rawTitle) {
  if (typeof rawTitle !== 'string' || !rawTitle.trim()) {
    throw badRequest('invalid_title', 'Yeni harita adı boş olamaz');
  }
  const newTitle = rawTitle.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!newTitle) throw badRequest('invalid_title', 'Yeni harita adı boş olamaz');
  const v = validateCanvasPath(vaultDir, rawPath);
  const stat = statOrNull(v.absPath);
  if (!stat || !stat.isFile()) throw new HttpError(404, 'not_found', 'Harita bulunamadı');
  assertExistingRealInside(vaultDir, v.absPath);
  const dir = path.dirname(v.absPath);
  const stem = md.sanitizeNoteStem(newTitle);
  let targetAbs = path.join(dir, `${stem}.canvas`);
  if (path.resolve(targetAbs) !== path.resolve(v.absPath)) {
    if (fs.existsSync(targetAbs)) targetAbs = uniqueFilePath(targetAbs);
    assertCreatableRealInside(vaultDir, targetAbs);
    fs.renameSync(v.absPath, targetAbs);
  }
  const newRel = toPosix(path.relative(vaultDir, targetAbs));
  return { oldPath: v.relPath, canvas: readCanvas(vaultDir, newRel) };
}

function deleteCanvas(vaultDir, rawPath) {
  const v = validateCanvasPath(vaultDir, rawPath);
  const stat = statOrNull(v.absPath);
  if (!stat || !stat.isFile()) throw new HttpError(404, 'not_found', 'Harita bulunamadı');
  assertExistingRealInside(vaultDir, v.absPath);
  const trashDir = path.join(vaultDir, '.trash');
  assertCreatableRealInside(vaultDir, path.join(trashDir, 'x.canvas'));
  fs.mkdirSync(trashDir, { recursive: true });
  const trashName = `${trashTimestamp(new Date())}-${path.basename(v.absPath)}`;
  const trashAbs = uniqueFilePath(path.join(trashDir, trashName));
  fs.renameSync(v.absPath, trashAbs);
  const finalTrashName = path.basename(trashAbs);
  recordTrashMeta(vaultDir, finalTrashName, v.relPath, 'canvas');
  return {
    trashed: true,
    path: v.relPath,
    trashPath: toPosix(path.relative(vaultDir, trashAbs)),
  };
}

function buildGraph(vaultDir) {
  const cache = indexCache.refresh(vaultDir);
  const entries = [...cache.entries.values()];
  entries.sort((a, b) => a.relPath.localeCompare(b.relPath, 'tr'));

  const byNormBase = new Map();
  const byNormPath = new Map();
  const byNormTitle = new Map();
  const items = [];

  for (const entry of entries) {
    const base = md.basenameWithoutExt(entry.relPath);
    const noExt = entry.relPath.replace(/\.md$/i, '');
    const folder = path.posix.dirname(entry.relPath) === '.' ? '' : path.posix.dirname(entry.relPath);
    const item = {
      path: entry.relPath,
      title: entry.title,
      folder,
      wikilinks: entry.wikilinks,
      linksOut: 0,
      linksIn: 0,
    };
    items.push(item);
    byNormPath.set(md.foldWikiTr(noExt), item);
    const nb = md.foldWikiTr(base);
    if (!byNormBase.has(nb)) byNormBase.set(nb, item);
    const nt = md.foldWikiTr(entry.title);
    if (!byNormTitle.has(nt)) byNormTitle.set(nt, item);
  }

  const edgeSet = new Set();
  const edges = [];
  for (const item of items) {
    for (const l of item.wikilinks) {
      const norm = l.normTarget;
      if (!norm) continue;
      const target = byNormPath.get(norm) || byNormBase.get(norm) || byNormTitle.get(norm);
      if (!target || target.path === item.path) continue;
      const key = `${item.path}=>${target.path}`;
      if (edgeSet.has(key)) continue;
      edgeSet.add(key);
      item.linksOut += 1;
      target.linksIn += 1;
      edges.push({ source: item.path, target: target.path });
    }
  }

  return {
    nodes: items.map(({ path: p, title, folder, linksOut, linksIn }) => ({
      id: p,
      path: p,
      title,
      folder,
      linksOut,
      linksIn,
    })),
    edges,
  };
}

// --- Günlük (Journal) ----------------------------------------------------

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

function localDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDaysToDateKey(dateKey, deltaDays = 1) {
  const valid = validateDateKey(dateKey);
  const [y, m, d] = valid.split('-').map(Number);
  const dt = new Date(y, m - 1, d + deltaDays, 12, 0, 0);
  return localDateKey(dt);
}

function validateDateKey(raw) {
  if (!raw) return localDateKey(new Date());
  const s = String(raw).trim();
  if (!DATE_KEY_RE.test(s)) {
    throw badRequest('invalid_date', 'Geçerli bir tarih gerekli (YYYY-AA-GG)');
  }
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) {
    throw badRequest('invalid_date', 'Geçersiz takvim tarihi');
  }
  return s;
}

function formatJournalTitle(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d, 12, 0, 0);
  try {
    return new Intl.DateTimeFormat('tr-TR', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      weekday: 'long',
    }).format(dt);
  } catch {
    return dateKey;
  }
}

const JOURNAL_ARCHIVE_SUB = 'Arşiv';

function archivePastJournals(vaultDir, todayKey, folderOverride) {
  const prefs = readPrefs(vaultDir).prefs;
  const folderName = sanitizeJournalFolder(folderOverride || prefs.journal.folder, 'Günlük');
  const folderInfo = validateFolder(vaultDir, folderName);
  if (!fs.existsSync(folderInfo.absPath)) return 0;

  let items = [];
  try {
    items = fs.readdirSync(folderInfo.absPath, { withFileTypes: true });
  } catch {
    return 0;
  }

  const archiveDirAbs = path.join(folderInfo.absPath, JOURNAL_ARCHIVE_SUB);
  const oldDepth = folderInfo.segments.length;
  const newDepth = folderInfo.segments.length + 1;
  let moved = 0;

  for (const e of items) {
    if (isSymlinkEntry(e) || !e.isFile()) continue;
    const m = e.name.match(/^(\d{4}-\d{2}-\d{2})\.md$/i);
    if (!m) continue;
    const fileDate = m[1];
    if (fileDate >= todayKey) continue;

    const srcAbs = path.join(folderInfo.absPath, e.name);
    const dstAbs = path.join(archiveDirAbs, e.name);
    try {
      assertExistingRealInside(vaultDir, srcAbs);
      assertCreatableRealInside(vaultDir, dstAbs);
      fs.mkdirSync(archiveDirAbs, { recursive: true });
      const finalDst = fs.existsSync(dstAbs) ? uniqueFilePath(dstAbs) : dstAbs;
      const raw = fs.readFileSync(srcAbs, 'utf8');
      const nextContent = md.rewriteAssetDepth(raw, oldDepth, newDepth);
      atomicWrite(finalDst, nextContent);
      try { fs.unlinkSync(srcAbs); } catch { /* yoksay */ }
      const oldRel = `${folderInfo.relPath}/${e.name}`;
      const newRel = toPosix(path.relative(vaultDir, finalDst));
      indexCache.invalidate(vaultDir, oldRel);
      const st = statOrNull(finalDst);
      if (st) indexCache.upsert(vaultDir, newRel, nextContent, st);
      else indexCache.invalidate(vaultDir, newRel);
      moveNoteInkIfExists(vaultDir, oldRel, newRel);
      moved += 1;
    } catch { /* yoksay */ }
  }
  return moved;
}

function scanJournalDir(dirAbs, relPrefix, archived) {
  const out = [];
  if (!fs.existsSync(dirAbs)) return out;
  let items = [];
  try {
    items = fs.readdirSync(dirAbs, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of items) {
    if (isSymlinkEntry(e) || !e.isFile()) continue;
    const m = e.name.match(/^(\d{4}-\d{2}-\d{2})(?:\s*\(\d+\))?\.md$/i);
    if (!m) continue;
    const dateKey = m[1];
    const abs = path.join(dirAbs, e.name);
    const stat = statOrNull(abs);
    if (!stat) continue;
    let content = '';
    try { content = fs.readFileSync(abs, 'utf8'); } catch { content = ''; }
    const relPath = `${relPrefix}/${e.name}`;
    const body = md.bodyWithoutFrontmatter(content);
    const excerpt = body
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#') && l !== '-' && l !== '- [ ]') || '';
    out.push({
      date: dateKey,
      path: relPath,
      title: md.resolveTitle(content, relPath),
      mtime: Math.round(stat.mtimeMs),
      size: stat.size,
      excerpt: excerpt.slice(0, 110),
      archived: !!archived,
    });
  }
  return out;
}

function listJournalEntries(vaultDir, folderOverride, todayKeyOverride) {
  const todayKey = validateDateKey(todayKeyOverride || localDateKey(new Date()));
  const prefs = readPrefs(vaultDir).prefs;
  const folderName = sanitizeJournalFolder(folderOverride || prefs.journal.folder, 'Günlük');
  const folderInfo = validateFolder(vaultDir, folderName);

  // Salt-okunur GET sırasında diskte fiziksel taşıma yapma; geçmiş günleri
  // okuma çıktısında sanal olarak arşivlenmiş işaretle.
  const activeEntries = scanJournalDir(folderInfo.absPath, folderInfo.relPath, false)
    .map((entry) => (entry.date < todayKey ? { ...entry, archived: true } : entry));
  const archiveDirAbs = path.join(folderInfo.absPath, JOURNAL_ARCHIVE_SUB);
  const archiveRel = `${folderInfo.relPath}/${JOURNAL_ARCHIVE_SUB}`;
  const archivedEntries = scanJournalDir(archiveDirAbs, archiveRel, true);

  const entries = [...activeEntries, ...archivedEntries];
  entries.sort((a, b) => b.date.localeCompare(a.date) || b.mtime - a.mtime);
  return entries;
}

function openOrCreateJournal(vaultDir, input) {
  const body = input && typeof input === 'object' ? input : {};
  const todayKey = localDateKey(new Date());
  const dateKey = validateDateKey(body.date || todayKey);
  const prefs = readPrefs(vaultDir).prefs;
  const folderName = sanitizeJournalFolder(body.folder || prefs.journal.folder, 'Günlük');
  const folderInfo = validateFolder(vaultDir, folderName);

  // Geçmiş günleri otomatik arşive al (istenen tarih bugünden eskiyse arşiv klasöründe açılır)
  const archivedCount = archivePastJournals(vaultDir, todayKey, folderName);
  const isPast = dateKey < todayKey;
  const targetDirAbs = isPast ? path.join(folderInfo.absPath, JOURNAL_ARCHIVE_SUB) : folderInfo.absPath;
  const targetRelPrefix = isPast ? `${folderInfo.relPath}/${JOURNAL_ARCHIVE_SUB}` : folderInfo.relPath;
  const relPath = `${targetRelPrefix}/${dateKey}.md`;
  const targetAbs = path.join(targetDirAbs, `${dateKey}.md`);

  if (fs.existsSync(targetAbs)) {
    assertExistingRealInside(vaultDir, targetAbs);
    const note = readNote(vaultDir, relPath);
    return { note, created: false, archivedCount, archived: isPast, date: dateKey, folder: folderInfo.relPath };
  }

  assertCreatableRealInside(vaultDir, targetAbs);
  fs.mkdirSync(targetDirAbs, { recursive: true });
  const nowIso = new Date().toISOString();
  const title = formatJournalTitle(dateKey);
  const tpl = typeof body.template === 'string' ? body.template : (prefs.journal.template || '');
  const escapedTitle = title.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const content = [
    '---',
    `title: "${escapedTitle}"`,
    `date: ${dateKey}`,
    'type: journal',
    `created: ${nowIso}`,
    `updated: ${nowIso}`,
    '---',
    '',
    tpl.replace(/\r\n/g, '\n'),
  ].join('\n');
  atomicWrite(targetAbs, content);
  const st = statOrNull(targetAbs);
  if (st) indexCache.upsert(vaultDir, relPath, content, st);
  else indexCache.invalidate(vaultDir, relPath);
  const note = readNote(vaultDir, relPath);
  return { note, created: true, archivedCount, archived: isPast, date: dateKey, folder: folderInfo.relPath };
}

const JOURNAL_TOMORROW_HEADING = '## Dünden Bırakılanlar';
const JOURNAL_TOMORROW_HEADING_RE = /^\s{0,3}##\s+Dünden\s+Bırakılanlar\s*$/i;

function splitFrontmatterAndBody(content) {
  const parsed = md.parseFrontmatter(String(content || ''));
  if (!parsed.has) {
    return { fmBlock: '', body: String(content || ''), hasFm: false };
  }
  const fmBlock = parsed.lines.slice(0, parsed.loc.closeIndex + 1).join('\n');
  return { fmBlock, body: parsed.body, hasFm: true };
}

function touchFrontmatterUpdated(fmBlock, nowIso) {
  if (!fmBlock) return fmBlock;
  if (/^updated\s*:/m.test(fmBlock)) {
    return fmBlock.replace(/^updated\s*:.*$/m, `updated: ${nowIso}`);
  }
  return fmBlock;
}

function parseJournalCarryoverSection(content) {
  const { fmBlock, body, hasFm } = splitFrontmatterAndBody(content);
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  let fence = null;
  let headingIdx = -1;
  let sectionEnd = lines.length;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      const closeMatch = line.match(/^\s{0,3}(`{3,}|~{3,})\s*$/);
      if (closeMatch && closeMatch[1][0] === fence.marker && closeMatch[1].length >= fence.length) {
        fence = null;
      }
      continue;
    }
    if (fenceMatch && !(fenceMatch[1][0] === '`' && fenceMatch[2].includes('`'))) {
      fence = { marker: fenceMatch[1][0], length: fenceMatch[1].length };
      continue;
    }
    if (headingIdx === -1) {
      if (JOURNAL_TOMORROW_HEADING_RE.test(line)) {
        headingIdx = i;
      }
    } else if (/^\s{0,3}#{1,6}\s/.test(line)) {
      sectionEnd = i;
      break;
    }
  }

  const items = [];
  if (headingIdx !== -1) {
    for (let i = headingIdx + 1; i < sectionEnd; i += 1) {
      const raw = lines[i];
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const todoM = raw.match(/^\s*[-*+]\s+\[([ xX])\]\s*(.*)$/);
      if (todoM) {
        const text = todoM[2].trim();
        if (text) {
          items.push({
            index: items.length,
            kind: 'todo',
            checked: todoM[1].toLowerCase() === 'x',
            text,
            lineIndex: i,
          });
        }
        continue;
      }
      const bulletM = raw.match(/^\s*[-*+]\s+(.*)$/);
      if (bulletM) {
        const text = bulletM[1].trim();
        if (text) {
          items.push({
            index: items.length,
            kind: 'note',
            checked: false,
            text,
            lineIndex: i,
          });
        }
        continue;
      }
      items.push({
        index: items.length,
        kind: 'note',
        checked: false,
        text: trimmed,
        lineIndex: i,
      });
    }
  }

  return { fmBlock, hasFm, body, lines, headingIdx, sectionEnd, items };
}

function formatCarryoverLine(kind, text, checked = false) {
  if (kind === 'todo') {
    return `- [${checked ? 'x' : ' '}] ${text}`;
  }
  return `- ${text}`;
}

function resolveJournalDateLocation(vaultDir, dateOverride, folderOverride, defaultOffsetDays = 1) {
  const todayKey = localDateKey(new Date());
  const dateKey = dateOverride
    ? validateDateKey(dateOverride)
    : addDaysToDateKey(todayKey, defaultOffsetDays);
  const prefs = readPrefs(vaultDir).prefs;
  const folderName = sanitizeJournalFolder(folderOverride || prefs.journal.folder, 'Günlük');
  const folderInfo = validateFolder(vaultDir, folderName);
  const isPast = dateKey < todayKey;
  const targetDirAbs = isPast ? path.join(folderInfo.absPath, JOURNAL_ARCHIVE_SUB) : folderInfo.absPath;
  const targetRelPrefix = isPast ? `${folderInfo.relPath}/${JOURNAL_ARCHIVE_SUB}` : folderInfo.relPath;
  const relPath = `${targetRelPrefix}/${dateKey}.md`;
  const targetAbs = path.join(targetDirAbs, `${dateKey}.md`);
  return { todayKey, dateKey, prefs, folderName, folderInfo, isPast, targetDirAbs, relPath, targetAbs };
}

function readJournalTomorrow(vaultDir, opts = {}) {
  const input = opts && typeof opts === 'object' ? opts : {};
  const loc = resolveJournalDateLocation(vaultDir, input.date, input.folder, 1);
  const title = formatJournalTitle(loc.dateKey);
  if (!fs.existsSync(loc.targetAbs)) {
    return {
      date: loc.dateKey,
      title,
      path: loc.relPath,
      exists: false,
      items: [],
    };
  }
  assertExistingRealInside(vaultDir, loc.targetAbs);
  const content = fs.readFileSync(loc.targetAbs, 'utf8');
  const parsed = parseJournalCarryoverSection(content);
  return {
    date: loc.dateKey,
    title: md.resolveTitle(content, loc.relPath) || title,
    path: loc.relPath,
    exists: true,
    items: parsed.items.map(({ index, kind, checked, text }) => ({ index, kind, checked, text })),
  };
}

function sanitizeCarryoverText(raw) {
  return String(raw || '').replace(/\r?\n+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1000);
}

function addJournalTomorrowItems(vaultDir, input = {}) {
  const body = input && typeof input === 'object' ? input : {};
  const loc = resolveJournalDateLocation(vaultDir, body.date, body.folder, 1);
  const rawList = Array.isArray(body.items)
    ? body.items.slice(0, 50)
    : [{ text: body.text, kind: body.kind }];

  const normalized = [];
  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object') continue;
    const text = sanitizeCarryoverText(entry.text);
    if (!text) continue;
    const kind = entry.kind === 'note' ? 'note' : 'todo';
    normalized.push({ kind, text, checked: false });
  }
  if (!normalized.length) {
    throw badRequest('empty_text', 'Yarına bırakılacak metin boş olamaz');
  }

  // Fiziksel geçmiş gün arşivleme yalnızca yazma işlemlerinde çalışır.
  const archivedCount = archivePastJournals(vaultDir, loc.todayKey, loc.folderName);

  const nowIso = new Date().toISOString();
  const existed = fs.existsSync(loc.targetAbs);

  if (!existed) {
    assertCreatableRealInside(vaultDir, loc.targetAbs);
    fs.mkdirSync(loc.targetDirAbs, { recursive: true });
    const title = formatJournalTitle(loc.dateKey);
    const escapedTitle = title.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const tpl = (loc.prefs.journal.template || '').replace(/\r\n/g, '\n').replace(/^\n+/, '');
    const itemLines = normalized.map((it) => formatCarryoverLine(it.kind, it.text, false));
    const parts = [
      '---',
      `title: "${escapedTitle}"`,
      `date: ${loc.dateKey}`,
      'type: journal',
      `created: ${nowIso}`,
      `updated: ${nowIso}`,
      '---',
      '',
      JOURNAL_TOMORROW_HEADING,
      '',
      ...itemLines,
    ];
    if (tpl.trim()) {
      parts.push('', tpl);
    } else {
      parts.push('');
    }
    const content = parts.join('\n').replace(/\n*$/, '\n');
    atomicWrite(loc.targetAbs, content);
    const st = statOrNull(loc.targetAbs);
    if (st) indexCache.upsert(vaultDir, loc.relPath, content, st);
    else indexCache.invalidate(vaultDir, loc.relPath);
    const note = readNote(vaultDir, loc.relPath);
    const tomorrow = readJournalTomorrow(vaultDir, { date: loc.dateKey, folder: loc.folderName });
    return { created: true, addedCount: normalized.length, archivedCount, note, tomorrow, folder: loc.folderInfo.relPath };
  }

  assertExistingRealInside(vaultDir, loc.targetAbs);
  const existing = fs.readFileSync(loc.targetAbs, 'utf8');
  const parsed = parseJournalCarryoverSection(existing);

  let toInsert = normalized;
  if (body.dedupe) {
    const existingSet = new Set(parsed.items.map((it) => md.normalizeTurkish(it.text)));
    toInsert = normalized.filter((it) => {
      const key = md.normalizeTurkish(it.text);
      if (existingSet.has(key)) return false;
      existingSet.add(key);
      return true;
    });
    if (!toInsert.length) {
      const note = readNote(vaultDir, loc.relPath);
      const tomorrow = readJournalTomorrow(vaultDir, { date: loc.dateKey, folder: loc.folderName });
      return { created: false, addedCount: 0, archivedCount, note, tomorrow, folder: loc.folderInfo.relPath };
    }
  }

  const formattedLines = toInsert.map((it) => formatCarryoverLine(it.kind, it.text, false));
  const lines = [...parsed.lines];

  if (parsed.headingIdx !== -1) {
    let lastContentIdx = parsed.headingIdx;
    for (let i = parsed.headingIdx + 1; i < parsed.sectionEnd; i += 1) {
      if (lines[i].trim()) lastContentIdx = i;
    }
    if (lastContentIdx === parsed.headingIdx) {
      // Bölüm başlığı var ama içi boş
      const insertLines = ['', ...formattedLines];
      if (parsed.sectionEnd < lines.length && lines[parsed.headingIdx + 1]?.trim() !== '') {
        insertLines.push('');
      }
      lines.splice(parsed.headingIdx + 1, 0, ...insertLines);
    } else {
      lines.splice(lastContentIdx + 1, 0, ...formattedLines);
      const afterInsert = lastContentIdx + 1 + formattedLines.length;
      if (afterInsert < lines.length && lines[afterInsert].trim() !== '' && /^\s{0,3}#{1,6}\s/.test(lines[afterInsert])) {
        lines.splice(afterInsert, 0, '');
      }
    }
  } else {
    while (lines.length && lines[0].trim() === '') lines.shift();
    const block = [JOURNAL_TOMORROW_HEADING, '', ...formattedLines];
    if (lines.length) block.push('');
    lines.unshift(...block);
  }

  const nextBody = lines.join('\n').replace(/^\n*/, '').replace(/\n*$/, '\n');
  const nextFm = touchFrontmatterUpdated(parsed.fmBlock, nowIso);
  const nextContent = parsed.hasFm ? `${nextFm}\n\n${nextBody}` : nextBody;
  atomicWrite(loc.targetAbs, nextContent);
  const st = statOrNull(loc.targetAbs);
  if (st) indexCache.upsert(vaultDir, loc.relPath, nextContent, st);
  else indexCache.invalidate(vaultDir, loc.relPath);
  const note = readNote(vaultDir, loc.relPath);
  const tomorrow = readJournalTomorrow(vaultDir, { date: loc.dateKey, folder: loc.folderName });
  return { created: false, addedCount: toInsert.length, archivedCount, note, tomorrow, folder: loc.folderInfo.relPath };
}

function updateJournalTomorrowItem(vaultDir, input = {}) {
  const body = input && typeof input === 'object' ? input : {};
  const index = Number(body.index);
  if (!Number.isInteger(index) || index < 0) {
    throw badRequest('invalid_index', 'Geçersiz madde indeksi');
  }
  const loc = resolveJournalDateLocation(vaultDir, body.date, body.folder, 1);
  if (!fs.existsSync(loc.targetAbs)) {
    throw notFound('note_not_found', 'Yarının günlük sayfası henüz oluşturulmamış');
  }
  assertExistingRealInside(vaultDir, loc.targetAbs);
  const existing = fs.readFileSync(loc.targetAbs, 'utf8');
  const parsed = parseJournalCarryoverSection(existing);
  const target = parsed.items[index];
  if (!target) {
    throw badRequest('invalid_index', 'Belirtilen madde bulunamadı');
  }

  const nextKind = (body.kind === 'todo' || body.kind === 'note') ? body.kind : target.kind;
  const nextChecked = nextKind === 'todo'
    ? (typeof body.checked === 'boolean' ? body.checked : target.checked)
    : false;
  const nextText = typeof body.text === 'string' ? sanitizeCarryoverText(body.text) : target.text;
  if (!nextText) {
    throw badRequest('empty_text', 'Metin boş olamaz');
  }

  const lines = [...parsed.lines];
  lines[target.lineIndex] = formatCarryoverLine(nextKind, nextText, nextChecked);
  const nextBody = lines.join('\n').replace(/^\n*/, '').replace(/\n*$/, '\n');
  const nextFm = touchFrontmatterUpdated(parsed.fmBlock, new Date().toISOString());
  const nextContent = parsed.hasFm ? `${nextFm}\n\n${nextBody}` : nextBody;
  atomicWrite(loc.targetAbs, nextContent);
  const st = statOrNull(loc.targetAbs);
  if (st) indexCache.upsert(vaultDir, loc.relPath, nextContent, st);
  else indexCache.invalidate(vaultDir, loc.relPath);
  const note = readNote(vaultDir, loc.relPath);
  const tomorrow = readJournalTomorrow(vaultDir, { date: loc.dateKey, folder: loc.folderName });
  return { note, tomorrow, folder: loc.folderInfo.relPath };
}

function deleteJournalTomorrowItem(vaultDir, input = {}) {
  const body = input && typeof input === 'object' ? input : {};
  const index = Number(body.index);
  if (!Number.isInteger(index) || index < 0) {
    throw badRequest('invalid_index', 'Geçersiz madde indeksi');
  }
  const loc = resolveJournalDateLocation(vaultDir, body.date, body.folder, 1);
  if (!fs.existsSync(loc.targetAbs)) {
    throw notFound('note_not_found', 'Yarının günlük sayfası bulunamadı');
  }
  assertExistingRealInside(vaultDir, loc.targetAbs);
  const existing = fs.readFileSync(loc.targetAbs, 'utf8');
  const parsed = parseJournalCarryoverSection(existing);
  const target = parsed.items[index];
  if (!target) {
    throw badRequest('invalid_index', 'Silinecek madde bulunamadı');
  }

  const lines = [...parsed.lines];
  if (parsed.items.length === 1 && parsed.headingIdx !== -1) {
    // Bölüm tamamen boşaldıysa başlığı da temizle
    lines.splice(parsed.headingIdx, parsed.sectionEnd - parsed.headingIdx);
    while (lines.length && lines[0].trim() === '') lines.shift();
  } else {
    lines.splice(target.lineIndex, 1);
  }

  const nextBody = lines.join('\n').replace(/^\n*/, '').replace(/\n*$/, '\n');
  const nextFm = touchFrontmatterUpdated(parsed.fmBlock, new Date().toISOString());
  const nextContent = parsed.hasFm ? (nextBody.trim() ? `${nextFm}\n\n${nextBody}` : `${nextFm}\n`) : nextBody;
  atomicWrite(loc.targetAbs, nextContent);
  const st = statOrNull(loc.targetAbs);
  if (st) indexCache.upsert(vaultDir, loc.relPath, nextContent, st);
  else indexCache.invalidate(vaultDir, loc.relPath);
  const note = readNote(vaultDir, loc.relPath);
  const tomorrow = readJournalTomorrow(vaultDir, { date: loc.dateKey, folder: loc.folderName });
  return { note, tomorrow, folder: loc.folderInfo.relPath };
}

// --- Not Üstü Doğrudan Çizim Katmanı (vault/.murekkep/ink) ----------------

function inkFilePath(vaultDir, relPath) {
  const hash = crypto.createHash('sha256').update(String(relPath || ''), 'utf8').digest('hex').slice(0, 24);
  return path.join(prefsDirPath(vaultDir), 'ink', `${hash}.json`);
}

function sanitizeInkStrokes(raw) {
  if (!Array.isArray(raw)) return [];
  const allowedTools = new Set(['pen', 'highlighter', 'line', 'arrow', 'rect', 'ellipse']);
  return raw.slice(0, 3000).map((s) => {
    if (!s || typeof s !== 'object') return null;
    const tool = allowedTools.has(s.tool) ? s.tool : 'pen';
    const clean = {
      id: typeof s.id === 'string' && s.id.trim() ? s.id.slice(0, 64) : crypto.randomBytes(5).toString('hex'),
      seed: Number.isFinite(s.seed) ? Math.round(s.seed) : 1,
      tool,
      color: typeof s.color === 'string' && s.color.length <= 32 ? s.color : '#e03131',
      width: Number.isFinite(s.width) ? Math.max(1, Math.min(36, Math.round(s.width * 10) / 10)) : 3,
      roughness: Number.isFinite(s.roughness) ? Math.max(0, Math.min(3, Math.round(s.roughness))) : 1,
      opacity: Number.isFinite(s.opacity) ? Math.max(10, Math.min(100, Math.round(s.opacity))) : (tool === 'highlighter' ? 35 : 100),
    };
    if (tool === 'pen' || tool === 'highlighter') {
      if (!Array.isArray(s.points) || !s.points.length) return null;
      clean.points = s.points.slice(0, 2000)
        .filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
        .map((p) => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]);
      if (!clean.points.length) return null;
    } else {
      if (!Number.isFinite(s.x1) || !Number.isFinite(s.y1) || !Number.isFinite(s.x2) || !Number.isFinite(s.y2)) {
        return null;
      }
      clean.x1 = Math.round(s.x1 * 10) / 10;
      clean.y1 = Math.round(s.y1 * 10) / 10;
      clean.x2 = Math.round(s.x2 * 10) / 10;
      clean.y2 = Math.round(s.y2 * 10) / 10;
    }
    return clean;
  }).filter(Boolean);
}

function readNoteInk(vaultDir, rawPath) {
  const v = validateNotePath(vaultDir, rawPath);
  const file = inkFilePath(vaultDir, v.relPath);
  const stat = statOrNull(file);
  if (!stat || !stat.isFile()) {
    return { path: v.relPath, refWidth: 720, strokes: [], mtime: 0 };
  }
  assertExistingRealInside(vaultDir, file);
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      path: v.relPath,
      refWidth: Number.isFinite(parsed.refWidth) ? Math.max(200, Math.min(2000, Math.round(parsed.refWidth))) : 720,
      strokes: sanitizeInkStrokes(parsed.strokes),
      mtime: Math.round(stat.mtimeMs),
    };
  } catch {
    return { path: v.relPath, refWidth: 720, strokes: [], mtime: 0 };
  }
}

function writeNoteInk(vaultDir, rawPath, input, opts = {}) {
  const v = validateNotePath(vaultDir, rawPath);
  const noteStat = statOrNull(v.absPath);
  if (!noteStat || !noteStat.isFile()) {
    throw new HttpError(404, 'not_found', 'Not bulunamadı');
  }
  assertExistingRealInside(vaultDir, v.absPath);
  const body = input && typeof input === 'object' ? input : {};
  const strokes = sanitizeInkStrokes(body.strokes);
  const refWidth = Number.isFinite(body.refWidth) ? Math.max(200, Math.min(2000, Math.round(body.refWidth))) : 720;
  const file = inkFilePath(vaultDir, v.relPath);
  const existingInkStat = statOrNull(file);
  const baseMtime = opts && typeof opts === 'object' ? opts.baseMtime : undefined;
  if (typeof baseMtime === 'number' && Number.isFinite(baseMtime) && baseMtime > 0 && existingInkStat && existingInkStat.isFile()) {
    const currentMtime = Math.round(existingInkStat.mtimeMs);
    if (currentMtime !== Math.round(baseMtime)) {
      throw new HttpError(409, 'mtime_conflict', 'Dosya diskte başka bir uygulama tarafından değiştirildi', {
        currentMtime,
      });
    }
  }
  if (!strokes.length) {
    if (fs.existsSync(file)) {
      try {
        assertExistingRealInside(vaultDir, file);
        fs.unlinkSync(file);
      } catch { /* yoksay */ }
    }
    return { path: v.relPath, refWidth, strokes: [], mtime: Date.now() };
  }
  assertCreatableRealInside(vaultDir, file);
  const payload = { path: v.relPath, refWidth, strokes };
  const serialized = JSON.stringify(payload);
  if (Buffer.byteLength(serialized, 'utf8') > MAX_NOTE_BYTES) {
    throw new HttpError(413, 'too_large', 'Çizim verisi çok büyük');
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  atomicWrite(file, serialized);
  const stat = statOrNull(file);
  return { path: v.relPath, refWidth, strokes, mtime: stat ? Math.round(stat.mtimeMs) : Date.now() };
}

function deleteNoteInk(vaultDir, rawPath) {
  const v = validateNotePath(vaultDir, rawPath);
  const file = inkFilePath(vaultDir, v.relPath);
  if (fs.existsSync(file)) {
    assertExistingRealInside(vaultDir, file);
    try { fs.unlinkSync(file); } catch { /* yoksay */ }
  }
  return { cleared: true, path: v.relPath };
}

function moveNoteInkIfExists(vaultDir, oldRelPath, newRelPath) {
  if (!oldRelPath || !newRelPath || oldRelPath === newRelPath) return;
  try {
    const oldFile = inkFilePath(vaultDir, oldRelPath);
    if (!fs.existsSync(oldFile)) return;
    assertExistingRealInside(vaultDir, oldFile);
    const parsed = JSON.parse(fs.readFileSync(oldFile, 'utf8'));
    parsed.path = newRelPath;
    const newFile = inkFilePath(vaultDir, newRelPath);
    assertCreatableRealInside(vaultDir, newFile);
    fs.mkdirSync(path.dirname(newFile), { recursive: true });
    atomicWrite(newFile, JSON.stringify(parsed));
    try { fs.unlinkSync(oldFile); } catch { /* yoksay */ }
  } catch { /* yoksay */ }
}

// --- Seed ---------------------------------------------------------------

const WELCOME_STEM = 'Hoş geldin';

function welcomeContent(nowIso) {
  return `---
title: "Hoş geldin"
created: ${nowIso}
updated: ${nowIso}
---

# Hoş geldin

Mürekkep'e hoş geldiniz. Notlarınız \`vault/\` klasöründe sıradan Markdown
dosyaları olarak durur; aynı klasörü Obsidian'da açarsanız bağlantılar ve
ekler aynen çalışmaya devam eder.

## Hızlı başlangıç

- [ ] Sol üstten **Yeni Not** ile ilk notunuzu oluşturun
- [x] Bu karşılama notunu okuyun
- [ ] Bir not içinde \`[[\` yazıp bağlantı önerilerini deneyin
- [ ] \`/\` yazıp blok menüsünden bir yapılacak listesi ekleyin

## Bağlantılar

Notlar arasında bağlantı kurmak için dosya adını iki köşeli parantez içine
alın: [[Hoş geldin#Bağlantılar]]. Başlık ve görünen metin de ekleyebilirsiniz:
[[Hoş geldin#Hızlı başlangıç|hızlı başlangıç bölümü]].

Tarayıcıda bu bağlantılar tıklanabilir çiplere dönüşür ama kaynakta ham
Markdown olarak kalır; Obsidian da aynı biçimi okur.

## Dosya ve görsel ekleme

Bir dosyayı pencereye sürükleyin ya da ekle düğmesini kullanın. Ekler
\`vault/assets/\` klasörüne kaydedilir. Bir görseli not içine gömmek için
Obsidian uyumlu biçim şudur:

\`\`\`markdown
![[ornek-gorsel.png]]
\`\`\`

Görsel olmayan ekler için standart Markdown bağlantısı kullanılır:

\`\`\`markdown
[rapor.pdf](./assets/rapor.pdf)
\`\`\`

## YouTube

Bir YouTube bağlantısı yapıştırdığınızda kart oluşur; başlık ve küçük resim
otomatik gelir. Kaynağa yine de temiz bir bağlantı yazılır:

[Big Buck Bunny — YouTube](https://www.youtube.com/watch?v=aqz-KE-bpKQ)

## Kod örneği

\`\`\`js
const selam = "merhaba";
console.log(selam);
\`\`\`

## Arama ve kısayollar

- \`Ctrl/Cmd+K\` ile hızlı arama
- \`Ctrl/Cmd+S\` ile kaydetme (otomatik kayıt da açıktır)
- \`[[\` ile not ve başlık tamamlama, \`/\` ile blok menüsü

İyi yazmalar.
`;
}

function ensureVault(vaultDir) {
  const existed = fs.existsSync(vaultDir);
  let wasEmpty = false;
  if (existed) {
    let entries = [];
    try { entries = fs.readdirSync(vaultDir); } catch { entries = []; }
    // vault/ ve vault/assets/ dışında içerik yoksa boş sayılır.
    const meaningful = entries.filter((e) => {
      if (e === 'assets') {
        try {
          return fs.readdirSync(path.join(vaultDir, 'assets')).length > 0;
        } catch {
          return false;
        }
      }
      return true;
    });
    wasEmpty = meaningful.length === 0;
  }
  fs.mkdirSync(path.join(vaultDir, 'assets'), { recursive: true });
  if (!existed || wasEmpty) {
    const welcomeAbs = path.join(vaultDir, `${WELCOME_STEM}.md`);
    if (!fs.existsSync(welcomeAbs)) {
      atomicWrite(welcomeAbs, welcomeContent(new Date().toISOString()));
    }
  }
  return vaultDir;
}

module.exports = {
  HttpError,
  resolveVaultDir,
  ensureVault,
  validateNotePath,
  validateCanvasPath,
  validateFolder,
  sanitizeAssetName,
  buildTree,
  listNotes,
  countNotes,
  buildIndex,
  readNote,
  createNote,
  updateNote,
  deleteNote,
  renameNote,
  createFolder,
  deleteFolder,
  renameFolder,
  moveNote,
  listTrash,
  restoreTrash,
  purgeTrash,
  searchNotes,
  findBacklinks,
  readPrefs,
  writePrefs,
  saveBgImage,
  clearBgImage,
  resolveBgImagePath,
  listAssets,
  prepareUploadTempPath,
  saveUploadFromFile,
  saveUpload,
  sha256File,
  resolveAssetPath,
  prepareAssetUpdateTempPath,
  updateAssetFromFile,
  updateAsset,
  deleteAsset,
  prepareAudioTempPath,
  saveAudioFromFile,
  saveAudio,
  listAudioFiles,
  resolveAudioPath,
  deleteAudioFile,
  readCanvas,
  createCanvas,
  updateCanvas,
  renameCanvas,
  deleteCanvas,
  buildGraph,
  localDateKey,
  addDaysToDateKey,
  listJournalEntries,
  openOrCreateJournal,
  readJournalTomorrow,
  addJournalTomorrowItems,
  updateJournalTomorrowItem,
  deleteJournalTomorrowItem,
  readNoteInk,
  writeNoteInk,
  deleteNoteInk,
  MAX_NOTE_BYTES,
};
