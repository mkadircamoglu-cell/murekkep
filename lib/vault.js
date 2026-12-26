'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const md = require('./markdown');
const { isImageName, isAudioName } = require('./mime');

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function badRequest(code, message) {
  return new HttpError(400, code, message);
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
        const stat = statOrNull(childAbs);
        let content = '';
        try { content = fs.readFileSync(childAbs, 'utf8'); } catch { content = ''; }
        const mtime = stat ? Math.round(stat.mtimeMs) : 0;
        notes.push({
          type: 'note',
          name: entry.name,
          title: md.resolveTitle(content, rel),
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
  return walkNotes(vaultDir).map((n) => {
    const stat = statOrNull(n.absPath);
    let content = '';
    try { content = fs.readFileSync(n.absPath, 'utf8'); } catch { content = ''; }
    const mtime = stat ? Math.round(stat.mtimeMs) : 0;
    return {
      path: n.relPath,
      title: md.resolveTitle(content, n.relPath),
      mtime,
      updatedAt: new Date(mtime).toISOString(),
      size: stat ? stat.size : 0,
    };
  });
}

function countNotes(vaultDir) {
  return walkNotes(vaultDir).length;
}

function buildIndex(vaultDir, query) {
  const q = typeof query === 'string' ? query : '';
  const allTags = new Set();
  const notes = [];
  for (const n of walkNotes(vaultDir)) {
    let content = '';
    try { content = fs.readFileSync(n.absPath, 'utf8'); } catch { continue; }
    const title = md.resolveTitle(content, n.relPath);
    const headings = md.extractHeadings(content);
    for (const t of md.extractTags(content)) allTags.add(t);
    let matches = true;
    if (q.trim()) {
      const haystacks = [title, n.relPath, ...headings.map((h) => h.text)];
      matches = haystacks.some((h) => md.turkishIncludes(h, q));
    }
    if (matches) notes.push({ path: n.relPath, title, headings });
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
  return publicNote({
    path: rel,
    title: md.resolveTitle(content, rel),
    content,
    mtime: stat ? Math.round(stat.mtimeMs) : Date.now(),
    size: stat ? stat.size : Buffer.byteLength(content, 'utf8'),
  });
}

const MAX_NOTE_BYTES = 5 * 1024 * 1024;

function updateNote(vaultDir, rawPath, content) {
  if (typeof content !== 'string') throw badRequest('invalid_content', 'İçerik metin olmalıdır');
  if (Buffer.byteLength(content, 'utf8') > MAX_NOTE_BYTES) {
    throw new HttpError(413, 'too_large', 'Not çok büyük (en fazla 5 MB)');
  }
  const v = validateNotePath(vaultDir, rawPath);
  const stat = statOrNull(v.absPath);
  if (!stat || !stat.isFile()) throw new HttpError(404, 'not_found', 'Not bulunamadı');
  assertExistingRealInside(vaultDir, v.absPath);
  atomicWrite(v.absPath, content);
  const after = statOrNull(v.absPath);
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
  if (!samePath) moveNoteInkIfExists(vaultDir, v.relPath, newRel);
  const oldNames = new Set([oldStem]);
  if (oldFmTitle) oldNames.add(oldFmTitle);

  let updatedLinks = 0;
  for (const n of walkNotes(vaultDir)) {
    let content;
    try { content = fs.readFileSync(n.absPath, 'utf8'); } catch { continue; }
    const { content: rewritten, count } = md.rewriteWikilinks(content, oldNames, newStem);
    if (count > 0 && rewritten !== content) {
      updatedLinks += count;
      atomicWrite(n.absPath, rewritten);
    }
  }

  const afterStat = statOrNull(targetAbs);
  let finalContent = updatedOwnContent;
  try { finalContent = fs.readFileSync(targetAbs, 'utf8'); } catch { /* yoksay */ }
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
  fs.renameSync(folder.absPath, target.absPath);
  return {
    oldPath: folder.relPath,
    newPath: target.relPath,
    name: target.segments[target.segments.length - 1],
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

  const afterStat = statOrNull(targetAbs);
  return {
    oldPath: src.relPath,
    note: publicNote({
      path: newRel,
      title: md.resolveTitle(nextContent, newRel),
      content: nextContent,
      mtime: afterStat ? Math.round(afterStat.mtimeMs) : Date.now(),
      size: afterStat ? afterStat.size : Buffer.byteLength(nextContent, 'utf8'),
    }),
  };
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
  const items = [];
  for (const e of entries) {
    if (!e.name || e.name.startsWith('.') || isSymlinkEntry(e)) continue;
    const abs = path.join(trashDir, e.name);
    const stat = statOrNull(abs);
    if (!stat) continue;
    const kind = e.isDirectory()
      ? 'folder'
      : (e.isFile() && /\.md$/i.test(e.name)
        ? 'note'
        : (e.isFile() && /\.canvas$/i.test(e.name) ? 'canvas' : null));
    if (!kind) continue;
    const parsed = parseTrashEntryName(e.name);
    items.push({
      name: e.name,
      kind,
      originalName: parsed.originalName,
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
  const kind = stat.isDirectory()
    ? 'folder'
    : (/\.canvas$/i.test(item.name) ? 'canvas' : 'note');
  const parsed = parseTrashEntryName(item.name);
  let base = parsed.originalName || item.name;
  if (kind === 'note') {
    const stem = md.sanitizeNoteStem(base.replace(/\.md$/i, ''));
    base = `${stem}.md`;
  } else if (kind === 'canvas') {
    const stem = md.sanitizeNoteStem(base.replace(/\.canvas$/i, ''));
    base = `${stem}.canvas`;
  } else {
    const clean = md.cleanFilenameChars(base).replace(/\s+/g, ' ').replace(/^[\s.]+|[\s.]+$/g, '');
    base = (!clean || clean.toLocaleLowerCase('tr-TR') === 'assets') ? 'Geri yüklenen klasör' : clean;
  }
  const targetAbs = uniqueFilePath(path.join(vaultDir, base));
  assertCreatableRealInside(vaultDir, targetAbs);
  fs.renameSync(item.abs, targetAbs);
  return {
    restored: true,
    kind,
    name: item.name,
    targetPath: toPosix(path.relative(vaultDir, targetAbs)),
  };
}

function purgeTrash(vaultDir, rawName) {
  if (rawName) {
    const item = resolveTrashItem(vaultDir, rawName);
    fs.rmSync(item.real, { recursive: true, force: true });
    return { purged: 1, name: item.name };
  }
  const items = listTrash(vaultDir);
  let count = 0;
  for (const it of items) {
    try {
      const resolved = resolveTrashItem(vaultDir, it.name);
      fs.rmSync(resolved.real, { recursive: true, force: true });
      count += 1;
    } catch { /* yoksay */ }
  }
  return { purged: count };
}

function makeSnippet(body, query) {
  const clean = String(body || '').replace(/\r\n/g, '\n');
  const normBody = md.normalizeTurkish(clean);
  const normQ = md.normalizeTurkish(query).trim();
  const idx = normQ ? normBody.indexOf(normQ) : -1;
  if (idx === -1) {
    const first = clean.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#')) || '';
    return first.slice(0, 120);
  }
  const start = Math.max(0, idx - 36);
  const end = Math.min(clean.length, idx + normQ.length + 74);
  const slice = clean.slice(start, end).replace(/\s+/g, ' ').trim();
  return `${start > 0 ? '…' : ''}${slice}${end < clean.length ? '…' : ''}`;
}

function searchNotes(vaultDir, query) {
  const q = typeof query === 'string' ? query.trim() : '';
  const all = walkNotes(vaultDir);
  const scored = [];
  for (const n of all) {
    let content = '';
    try { content = fs.readFileSync(n.absPath, 'utf8'); } catch { continue; }
    const stat = statOrNull(n.absPath);
    const mtime = stat ? Math.round(stat.mtimeMs) : 0;
    const title = md.resolveTitle(content, n.relPath);
    const headings = md.extractHeadings(content);
    const tags = md.extractTags(content);
    const body = md.bodyWithoutFrontmatter(content);
    if (!q) {
      scored.push({
        score: 0,
        path: n.relPath,
        title,
        snippet: makeSnippet(body, ''),
        matchType: 'recent',
        tags,
        mtime,
      });
      continue;
    }
    const titleHit = md.turkishIncludes(title, q) || md.turkishIncludes(n.relPath, q);
    const headingHit = headings.find((h) => md.turkishIncludes(h.text, q));
    const tagHit = tags.find((t) => md.turkishIncludes(`#${t}`, q) || md.turkishIncludes(t, q));
    const bodyHit = md.turkishIncludes(body, q);
    if (!titleHit && !headingHit && !tagHit && !bodyHit) continue;
    const score = (titleHit ? 100 : 0) + (headingHit ? 40 : 0) + (tagHit ? 30 : 0) + (bodyHit ? 10 : 0);
    const matchType = titleHit ? 'title' : headingHit ? 'heading' : tagHit ? 'tag' : 'content';
    const snippet = bodyHit
      ? makeSnippet(body, q)
      : headingHit
        ? `§ ${headingHit.text}`
        : makeSnippet(body, '');
    scored.push({ score, path: n.relPath, title, snippet, matchType, tags, mtime });
  }
  scored.sort((a, b) => (b.score - a.score) || (b.mtime - a.mtime));
  return scored.slice(0, 30).map(({ score, ...rest }) => { void score; return rest; });
}

function findBacklinks(vaultDir, rawPath) {
  const target = validateNotePath(vaultDir, rawPath);
  const stat = statOrNull(target.absPath);
  if (!stat || !stat.isFile()) throw new HttpError(404, 'not_found', 'Not bulunamadı');
  assertExistingRealInside(vaultDir, target.absPath);

  let targetContent = '';
  try { targetContent = fs.readFileSync(target.absPath, 'utf8'); } catch { targetContent = ''; }
  const targetTitle = md.resolveTitle(targetContent, target.relPath);
  const targetBase = md.basenameWithoutExt(target.relPath);
  const targetNoExt = target.relPath.replace(/\.md$/i, '');

  const wanted = new Set([
    md.normalizeTurkish(targetBase),
    md.normalizeTurkish(targetNoExt),
    md.normalizeTurkish(targetTitle),
  ].filter(Boolean));

  const backlinks = [];
  for (const n of walkNotes(vaultDir)) {
    if (n.relPath === target.relPath) continue;
    let content = '';
    try { content = fs.readFileSync(n.absPath, 'utf8'); } catch { continue; }
    const links = md.extractWikilinks(content);
    const hit = links.find((l) => {
      const norm = md.normalizeTurkish(l.target);
      if (wanted.has(norm)) return true;
      const slash = norm.lastIndexOf('/');
      if (slash !== -1 && norm.endsWith(`/${md.normalizeTurkish(targetBase)}`) && norm === md.normalizeTurkish(targetNoExt)) {
        return true;
      }
      return false;
    });
    if (hit) {
      backlinks.push({
        path: n.relPath,
        title: md.resolveTitle(content, n.relPath),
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
    bg: { ...defaultPrefs().bg, ...(base.bg || {}) },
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
      url: typeof input.bg.url === 'string' && input.bg.url.length < 2048 ? input.bg.url : out.bg.url,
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

function saveUpload(vaultDir, rawName, buffer) {
  const name = sanitizeAssetName(rawName);
  const assetsDir = path.join(vaultDir, 'assets');
  const provisional = path.join(assetsDir, name);
  assertCreatableRealInside(vaultDir, provisional);
  fs.mkdirSync(assetsDir, { recursive: true });
  const targetAbs = uniqueFilePath(provisional);
  assertCreatableRealInside(vaultDir, targetAbs);
  atomicWrite(targetAbs, buffer);
  const finalName = path.basename(targetAbs);
  const stat = statOrNull(targetAbs);
  const isImage = isImageName(finalName);
  return {
    name: finalName,
    path: `assets/${finalName}`,
    url: `/api/assets/${encodeURIComponent(finalName)}`,
    isImage,
    size: stat ? stat.size : buffer.length,
    mtime: stat ? Math.round(stat.mtimeMs) : Date.now(),
    markdown: isImage
      ? `![[${finalName}]]`
      : `[${finalName}](./assets/${encodeAssetUrlName(finalName)})`,
    wikilink: `![[${finalName}]]`,
  };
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

// --- Görsel Harita / JSON Canvas (.canvas) --------------------------------

function sanitizeCanvasData(raw) {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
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
    if (typeof n.color === 'string' && n.color.length <= 24) clean.color = n.color;
    if (type === 'text') clean.text = typeof n.text === 'string' ? n.text.slice(0, 50000) : '';
    else if (type === 'file') {
      clean.file = typeof n.file === 'string' ? n.file.slice(0, 500) : '';
      if (typeof n.subpath === 'string' && n.subpath.length <= 200) clean.subpath = n.subpath;
    } else if (type === 'link') {
      clean.url = typeof n.url === 'string' ? n.url.slice(0, 2048) : '';
    } else if (type === 'group') {
      clean.label = typeof n.label === 'string' ? n.label.slice(0, 200) : '';
    }
    return clean;
  }).filter(Boolean) : [];

  const nodeIds = new Set(nodes.map((n) => n.id));
  const sides = new Set(['top', 'right', 'bottom', 'left']);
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
    if (sides.has(e.toSide)) clean.toSide = e.toSide;
    if (typeof e.color === 'string' && e.color.length <= 24) clean.color = e.color;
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

function updateCanvas(vaultDir, rawPath, rawData) {
  const v = validateCanvasPath(vaultDir, rawPath);
  const stat = statOrNull(v.absPath);
  if (!stat || !stat.isFile()) throw new HttpError(404, 'not_found', 'Harita bulunamadı');
  assertExistingRealInside(vaultDir, v.absPath);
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
  return {
    trashed: true,
    path: v.relPath,
    trashPath: toPosix(path.relative(vaultDir, trashAbs)),
  };
}

function buildGraph(vaultDir) {
  const notes = walkNotes(vaultDir);
  const byNormBase = new Map();
  const byNormPath = new Map();
  const byNormTitle = new Map();
  const items = [];

  for (const n of notes) {
    let content = '';
    try { content = fs.readFileSync(n.absPath, 'utf8'); } catch { continue; }
    const title = md.resolveTitle(content, n.relPath);
    const base = md.basenameWithoutExt(n.relPath);
    const noExt = n.relPath.replace(/\.md$/i, '');
    const folder = path.posix.dirname(n.relPath) === '.' ? '' : path.posix.dirname(n.relPath);
    const item = { path: n.relPath, title, folder, content, linksOut: 0, linksIn: 0 };
    items.push(item);
    byNormPath.set(md.normalizeTurkish(noExt), item);
    const nb = md.normalizeTurkish(base);
    if (!byNormBase.has(nb)) byNormBase.set(nb, item);
    const nt = md.normalizeTurkish(title);
    if (!byNormTitle.has(nt)) byNormTitle.set(nt, item);
  }

  const edgeSet = new Set();
  const edges = [];
  for (const item of items) {
    const links = md.extractWikilinks(item.content);
    for (const l of links) {
      const norm = md.normalizeTurkish(l.target);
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

  // Geçmiş günleri otomatik olarak <Klasör>/Arşiv/ altına taşı
  archivePastJournals(vaultDir, todayKey, folderName);

  const activeEntries = scanJournalDir(folderInfo.absPath, folderInfo.relPath, false);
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
    const note = readNote(vaultDir, loc.relPath);
    const tomorrow = readJournalTomorrow(vaultDir, { date: loc.dateKey, folder: loc.folderName });
    return { created: true, addedCount: normalized.length, note, tomorrow, folder: loc.folderInfo.relPath };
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
      return { created: false, addedCount: 0, note, tomorrow, folder: loc.folderInfo.relPath };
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
  const note = readNote(vaultDir, loc.relPath);
  const tomorrow = readJournalTomorrow(vaultDir, { date: loc.dateKey, folder: loc.folderName });
  return { created: false, addedCount: toInsert.length, note, tomorrow, folder: loc.folderInfo.relPath };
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

function writeNoteInk(vaultDir, rawPath, input) {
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
  saveUpload,
  resolveAssetPath,
  updateAsset,
  saveAudio,
  listAudioFiles,
  resolveAudioPath,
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
