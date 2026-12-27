'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vaultLib = require('./vault');
const indexCache = require('./index-cache');
const md = require('./markdown');
const activity = require('./activity');
const { isImageName, isAudioName } = require('./mime');

const MAX_TODO_TEXT_LEN = 300;
const TODO_LINE_RE = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s+)(.*)$/;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ACTIVITY_FILE_RE = /^\d{4}-\d{2}\.jsonl$/;
const SNAPSHOT_FILE_RE = /^(\d{10,16})-([a-f0-9]{4})\.md$/;
const SNAPSHOT_ID_RE = /^(\d{10,16})-([a-f0-9]{4})$/;
const MAX_SNAPSHOTS_PER_NOTE = 20;
const DEFAULT_SNAPSHOT_MIN_INTERVAL_MS = 5 * 60 * 1000;
const SNAPSHOT_LARGE_DELTA = 300;
const MAX_RECENT_TODOS = 25;

function stripCR(line) {
  return line.endsWith('\r') ? line.slice(0, -1) : line;
}

function isInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

function realVaultRoot(vaultDir) {
  try {
    return fs.realpathSync(vaultDir);
  } catch {
    return path.resolve(vaultDir);
  }
}

function isSymlinkEntry(entry) {
  return typeof entry.isSymbolicLink === 'function' && entry.isSymbolicLink();
}

function statOrNull(absPath) {
  try {
    return fs.statSync(absPath);
  } catch {
    return null;
  }
}

function isFenceLine(line) {
  const m = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
  if (!m) return null;
  if (m[1][0] === '`' && m[2].includes('`')) return null;
  return { marker: m[1][0], length: m[1].length };
}

function isFenceClosingLine(line, fence) {
  if (!fence) return false;
  const m = line.match(/^\s{0,3}(`{3,}|~{3,})\s*$/);
  return !!(m && m[1][0] === fence.marker && m[1].length >= fence.length);
}

function findBodyStartLine(lines) {
  if (lines.length > 0 && stripCR(lines[0].replace(/^\uFEFF/, '')).trim() === '---') {
    for (let i = 1; i < lines.length; i += 1) {
      const t = stripCR(lines[i]).trim();
      if (t === '---' || t === '...') return i + 1;
    }
  }
  return 0;
}

function atomicWritePrivate(absPath, data) {
  const dir = path.dirname(absPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpName = `.murekkep-tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
  const tmpPath = path.join(dir, tmpName);
  try {
    fs.writeFileSync(tmpPath, data, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, absPath);
  } catch (err) {
    try { fs.unlinkSync(tmpPath); } catch { /* yoksay */ }
    throw err;
  }
}

function assertCreatableInsideVault(vaultDir, absPath) {
  const rootReal = realVaultRoot(vaultDir);
  let current = absPath;
  const rest = [];
  let realTarget = absPath;
  for (;;) {
    try {
      const realAncestor = fs.realpathSync(current);
      realTarget = rest.length ? path.join(realAncestor, ...rest.reverse()) : realAncestor;
      break;
    } catch {
      const parent = path.dirname(current);
      if (parent === current) {
        realTarget = absPath;
        break;
      }
      rest.push(path.basename(current));
      current = parent;
    }
  }
  if (!isInside(rootReal, realTarget)) {
    throw new vaultLib.HttpError(400, 'invalid_path', 'Geçersiz yol');
  }
  return realTarget;
}

function assertExistingInsideDir(rootDir, absPath) {
  const realRoot = fs.realpathSync(rootDir);
  const real = fs.realpathSync(absPath);
  if (!isInside(realRoot, real) || real === realRoot) {
    throw new vaultLib.HttpError(400, 'invalid_path', 'Geçersiz yol');
  }
  return real;
}

// --- 4.2 Aktivite Isı Haritası & Yazma Serisi ------------------------------

function clampDays(raw) {
  if (raw === undefined || raw === null || raw === '') return 90;
  const n = Number(raw);
  if (!Number.isFinite(n)) return 90;
  return Math.max(7, Math.min(365, Math.round(n)));
}

function dateKeyToEpochDay(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

function computeActivityScore(bucket) {
  const rawScore =
    Math.abs(bucket.wordsDelta) +
    bucket.todosChecked * 25 +
    bucket.todosAdded * 10 +
    bucket.inkEdits * 20 +
    bucket.noteSet.size * 15;
  if (rawScore <= 0 && !bucket.hasActivity) return 0;
  if (rawScore >= 300) return 4;
  if (rawScore >= 120) return 3;
  if (rawScore >= 40) return 2;
  return 1;
}

function createEmptyDayBucket(dateKey) {
  return {
    date: dateKey,
    wordsDelta: 0,
    noteSet: new Set(),
    todosChecked: 0,
    todosAdded: 0,
    inkEdits: 0,
    hasActivity: false,
  };
}

function getActivitySummary(vaultDir, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const rangeDays = clampDays(options.days);
  const nowDate = options.now instanceof Date ? options.now : new Date(options.now ?? Date.now());
  const todayKey = vaultLib.localDateKey(nowDate);
  const startKey = vaultLib.addDaysToDateKey(todayKey, -(rangeDays - 1));
  const yesterdayKey = vaultLib.addDaysToDateKey(todayKey, -1);

  const dayBuckets = new Map();
  for (let i = 0; i < rangeDays; i += 1) {
    const dk = vaultLib.addDaysToDateKey(startKey, i);
    dayBuckets.set(dk, createEmptyDayBucket(dk));
  }

  const allActiveDates = new Set();
  const totalNotesSet = new Set();
  const recentTodoCandidates = [];

  const activityDir = path.join(path.resolve(vaultDir), '.murekkep', 'activity');
  let fileEntries = [];
  let safeActivityDir = null;
  try {
    const st = statOrNull(activityDir);
    if (st && st.isDirectory()) {
      safeActivityDir = assertExistingInsideDir(vaultDir, activityDir);
      fileEntries = fs.readdirSync(safeActivityDir, { withFileTypes: true });
    }
  } catch {
    fileEntries = [];
    safeActivityDir = null;
  }

  if (safeActivityDir) {
    const jsonlFiles = fileEntries
      .filter((e) => !isSymlinkEntry(e) && e.isFile() && ACTIVITY_FILE_RE.test(e.name))
      .map((e) => e.name)
      .sort();

    for (const fileName of jsonlFiles) {
      const fileAbs = path.join(safeActivityDir, fileName);
      let raw;
      try {
        const realFile = assertExistingInsideDir(safeActivityDir, fileAbs);
        raw = fs.readFileSync(realFile, 'utf8');
      } catch {
        continue;
      }
      const lines = raw.split('\n');
      for (const rawLine of lines) {
        const line = stripCR(rawLine).trim();
        if (!line) continue;
        let ev;
        try {
          ev = JSON.parse(line);
        } catch {
          continue;
        }
        if (!ev || typeof ev !== 'object' || Array.isArray(ev)) continue;
        const tsStr = typeof ev.ts === 'string' ? ev.ts : '';
        const dateKey = tsStr.slice(0, 10);
        if (!DATE_KEY_RE.test(dateKey)) continue;
        if (dateKey > todayKey) continue;

        const bucket = dayBuckets.get(dateKey) || null;
        const type = ev.type;
        const notePath = typeof ev.note === 'string' ? ev.note : '';

        if (type === 'note.edited') {
          const delta = Number.isFinite(Number(ev.wordDelta)) ? Math.round(Number(ev.wordDelta)) : 0;
          allActiveDates.add(dateKey);
          if (bucket) {
            bucket.wordsDelta += delta;
            bucket.hasActivity = true;
            if (notePath) {
              bucket.noteSet.add(notePath);
              totalNotesSet.add(notePath);
            }
          }
        } else if (type === 'note.created' || type === 'note.restored') {
          allActiveDates.add(dateKey);
          if (bucket) {
            bucket.hasActivity = true;
            if (notePath) {
              bucket.noteSet.add(notePath);
              totalNotesSet.add(notePath);
            }
          }
        } else if (type === 'todo.checked') {
          allActiveDates.add(dateKey);
          if (bucket) {
            bucket.todosChecked += 1;
            bucket.hasActivity = true;
          }
          recentTodoCandidates.push({
            ts: tsStr,
            tsMs: Date.parse(tsStr) || 0,
            date: dateKey,
            type: 'checked',
            note: notePath,
            text: typeof ev.text === 'string' ? ev.text : '',
            checked: true,
          });
        } else if (type === 'todo.added') {
          allActiveDates.add(dateKey);
          if (bucket) {
            bucket.todosAdded += 1;
            bucket.hasActivity = true;
          }
          recentTodoCandidates.push({
            ts: tsStr,
            tsMs: Date.parse(tsStr) || 0,
            date: dateKey,
            type: 'added',
            note: notePath,
            text: typeof ev.text === 'string' ? ev.text : '',
            checked: !!ev.checked,
          });
        } else if (type === 'ink.updated') {
          allActiveDates.add(dateKey);
          if (bucket) {
            bucket.inkEdits += 1;
            bucket.hasActivity = true;
          }
        }
      }
    }
  }

  let activeDays = 0;
  let wordsDelta = 0;
  let todosChecked = 0;
  let todosAdded = 0;
  let inkEdits = 0;

  const days = [];
  for (const bucket of dayBuckets.values()) {
    const notesEdited = bucket.noteSet.size;
    const score = computeActivityScore(bucket);
    if (bucket.hasActivity || score > 0) activeDays += 1;
    wordsDelta += bucket.wordsDelta;
    todosChecked += bucket.todosChecked;
    todosAdded += bucket.todosAdded;
    inkEdits += bucket.inkEdits;
    days.push({
      date: bucket.date,
      wordsDelta: bucket.wordsDelta,
      notesEdited,
      todosChecked: bucket.todosChecked,
      todosAdded: bucket.todosAdded,
      inkEdits: bucket.inkEdits,
      score,
    });
  }

  // Yazma serileri (tüm geçerli JSONL tarihleri üzerinden, DST'ye dayanıklı UTC gün hesabı)
  const sortedActiveEpochDays = [...allActiveDates]
    .map((dk) => dateKeyToEpochDay(dk))
    .sort((a, b) => a - b);

  let longestStreak = 0;
  let run = 0;
  let prevDay = null;
  for (const ed of sortedActiveEpochDays) {
    if (prevDay !== null && ed === prevDay + 1) run += 1;
    else run = 1;
    if (run > longestStreak) longestStreak = run;
    prevDay = ed;
  }

  let currentStreak = 0;
  const activeEpochSet = new Set(sortedActiveEpochDays);
  const todayEpoch = dateKeyToEpochDay(todayKey);
  const yesterdayEpoch = dateKeyToEpochDay(yesterdayKey);
  let cursor = activeEpochSet.has(todayEpoch)
    ? todayEpoch
    : (activeEpochSet.has(yesterdayEpoch) ? yesterdayEpoch : null);
  while (cursor !== null && activeEpochSet.has(cursor)) {
    currentStreak += 1;
    cursor -= 1;
  }

  recentTodoCandidates.sort((a, b) => (b.tsMs - a.tsMs) || b.ts.localeCompare(a.ts));
  const recentTodos = recentTodoCandidates.slice(0, MAX_RECENT_TODOS).map(({ tsMs, ...item }) => {
    void tsMs;
    return item;
  });

  return {
    rangeDays,
    days,
    currentStreak,
    longestStreak,
    totals: {
      activeDays,
      wordsDelta,
      todosChecked,
      todosAdded,
      notesEdited: totalNotesSet.size,
      inkEdits,
    },
    recentTodos,
  };
}

// --- 4.3 Kasa Geneli Açık Görevler Merkezi ---------------------------------

function normalizeTodoText(raw) {
  return String(raw || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TODO_TEXT_LEN);
}

function listVaultTodos(vaultDir, { includePrivate = false, includeDone = false } = {}) {
  const cache = indexCache.refresh(vaultDir);
  const todos = [];
  const entries = [...cache.entries.values()].sort((a, b) => a.relPath.localeCompare(b.relPath, 'tr'));
  for (const entry of entries) {
    if (entry.isPrivate && !includePrivate) continue;
    const folder = path.posix.dirname(entry.relPath) === '.' ? '' : path.posix.dirname(entry.relPath);
    for (const todo of entry.todos || []) {
      if (!includeDone && todo.checked) continue;
      todos.push({
        path: entry.relPath,
        title: entry.title,
        folder,
        lineIndex: todo.lineIndex,
        text: todo.text,
        checked: !!todo.checked,
        tags: Array.isArray(entry.tags) ? [...entry.tags] : [],
      });
    }
  }
  return todos;
}

function parseTodoLine(rawLine) {
  const hasCR = rawLine.endsWith('\r');
  const line = hasCR ? rawLine.slice(0, -1) : rawLine;
  const m = line.match(TODO_LINE_RE);
  if (!m) return null;
  return {
    hasCR,
    prefix: m[1],
    mark: m[2],
    middle: m[3],
    rest: m[4],
    checked: m[2] === 'x' || m[2] === 'X',
    text: normalizeTodoText(m[4]),
  };
}

function collectBodyTodoLines(lines) {
  const bodyStart = findBodyStartLine(lines);
  const found = [];
  let fence = null;
  for (let i = bodyStart; i < lines.length; i += 1) {
    const line = stripCR(lines[i]);
    if (fence) {
      if (isFenceClosingLine(line, fence)) fence = null;
      continue;
    }
    const fenceInfo = isFenceLine(line);
    if (fenceInfo) {
      fence = fenceInfo;
      continue;
    }
    const parsed = parseTodoLine(lines[i]);
    if (parsed && parsed.text) {
      found.push({ index: i, parsed });
    }
  }
  return found;
}

function toggleVaultTodo(vaultDir, input = {}) {
  const opts = input && typeof input === 'object' ? input : {};
  const note = vaultLib.readNote(vaultDir, opts.path);
  const prevContent = note.content;
  const lines = prevContent.split('\n');
  const bodyTodos = collectBodyTodoLines(lines);
  const byIndex = new Map(bodyTodos.map((item) => [item.index, item]));

  const hasLineIndex = Number.isInteger(opts.lineIndex) && opts.lineIndex >= 0;
  const expectedText = typeof opts.text === 'string' ? normalizeTodoText(opts.text) : '';

  let target = null;
  if (hasLineIndex && byIndex.has(opts.lineIndex)) {
    const candidate = byIndex.get(opts.lineIndex);
    if (!expectedText || candidate.parsed.text === expectedText) {
      target = candidate;
    }
  }

  if (!target && expectedText) {
    const matches = bodyTodos.filter((item) => item.parsed.text === expectedText);
    if (matches.length === 1) {
      target = matches[0];
    } else if (matches.length > 1) {
      throw new vaultLib.HttpError(409, 'todo_ambiguous', 'Satır kaymış ve aynı metne sahip birden fazla görev bulundu');
    }
  }

  if (!target) {
    throw new vaultLib.HttpError(404, 'todo_not_found', 'Eşleşen görev satırı bulunamadı');
  }

  const nextChecked = typeof opts.checked === 'boolean' ? opts.checked : !target.parsed.checked;
  const nextMark = nextChecked ? 'x' : ' ';
  const nextLine = `${target.parsed.prefix}${nextMark}${target.parsed.middle}${target.parsed.rest}${target.parsed.hasCR ? '\r' : ''}`;
  const changed = nextLine !== lines[target.index];
  lines[target.index] = nextLine;
  const nextContent = lines.join('\n');

  const updatedNote = changed
    ? vaultLib.updateNote(vaultDir, note.path, nextContent)
    : note;

  return {
    note: updatedNote,
    previousContent: prevContent,
    lineIndex: target.index,
    text: target.parsed.text,
    checked: nextChecked,
    changed,
  };
}

// --- 4.4 Kasa Sağlık Denetçisi ---------------------------------------------

function safeDecode(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function walkCanvasRelPaths(vaultDir) {
  const results = [];
  function walk(dirAbs, relSegments, isRoot) {
    let entries;
    try {
      entries = fs.readdirSync(dirAbs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.name || entry.name.startsWith('.')) continue;
      if (isRoot && entry.name.toLocaleLowerCase('tr-TR') === 'assets') continue;
      if (isSymlinkEntry(entry)) continue;
      const childAbs = path.join(dirAbs, entry.name);
      const childSegs = [...relSegments, entry.name];
      if (entry.isDirectory()) {
        walk(childAbs, childSegs, false);
      } else if (entry.isFile() && /\.canvas$/i.test(entry.name)) {
        results.push({ absPath: childAbs, relPath: childSegs.join('/') });
      }
    }
  }
  walk(vaultDir, [], true);
  results.sort((a, b) => a.relPath.localeCompare(b.relPath, 'tr'));
  return results;
}

function stripMarkdownCode(content) {
  const lines = String(content || '').split('\n');
  const kept = [];
  let fence = null;
  for (const rawLine of lines) {
    const line = stripCR(rawLine);
    if (fence) {
      if (isFenceClosingLine(line, fence)) fence = null;
      continue;
    }
    const fenceInfo = isFenceLine(line);
    if (fenceInfo) {
      fence = fenceInfo;
      continue;
    }
    kept.push(line.includes('`') ? line.replace(/`[^`]*`/g, ' ') : line);
  }
  return kept.join('\n');
}

function createRefRecorder({ assets, audioFiles }) {
  const assetByFoldName = new Map();
  const audioByFoldPath = new Map();
  const audioByFoldName = new Map();
  const referencedAssets = new Set();
  const referencedAudio = new Set();

  for (const asset of assets) {
    const key = md.foldWikiTr(asset.name);
    if (key && !assetByFoldName.has(key)) assetByFoldName.set(key, asset.name);
  }
  for (const audio of audioFiles) {
    const pKey = md.foldWikiTr(audio.path);
    const nKey = md.foldWikiTr(audio.name);
    if (pKey && !audioByFoldPath.has(pKey)) audioByFoldPath.set(pKey, audio.path);
    if (nKey) {
      let list = audioByFoldName.get(nKey);
      if (!list) {
        list = [];
        audioByFoldName.set(nKey, list);
      }
      list.push(audio.path);
    }
  }

  function markAssetByName(rawName) {
    const decoded = safeDecode(String(rawName || '')).replace(/\\/g, '/').trim();
    const base = path.posix.basename(decoded);
    const key = md.foldWikiTr(base);
    if (key && assetByFoldName.has(key)) {
      referencedAssets.add(key);
      const assetAudioKey = md.foldWikiTr(`assets/${assetByFoldName.get(key)}`);
      if (audioByFoldPath.has(assetAudioKey)) referencedAudio.add(assetAudioKey);
      return true;
    }
    return false;
  }

  function markAudioCandidates(rawTarget, noteFolder) {
    const cleaned = safeDecode(String(rawTarget || '')).replace(/\\/g, '/').trim();
    if (!cleaned) return false;
    let matched = false;
    const candidates = [];
    if (noteFolder) {
      candidates.push(path.posix.normalize(path.posix.join(noteFolder, cleaned)));
    }
    candidates.push(path.posix.normalize(cleaned).replace(/^\.\//, '').replace(/^\/+/, ''));

    for (const c of candidates) {
      const pKey = md.foldWikiTr(c);
      if (pKey && audioByFoldPath.has(pKey)) {
        referencedAudio.add(pKey);
        if (pKey.startsWith('assets/')) {
          const baseKey = md.foldWikiTr(path.posix.basename(c));
          if (assetByFoldName.has(baseKey)) referencedAssets.add(baseKey);
        }
        matched = true;
      }
    }
    if (!cleaned.includes('/')) {
      const nKey = md.foldWikiTr(cleaned);
      if (nKey && audioByFoldName.has(nKey)) {
        // Yalın ad birden fazla yerde varsa en azından eşleşenleri referanslı say (false-positive önle).
        for (const p of audioByFoldName.get(nKey)) {
          const pKey = md.foldWikiTr(p);
          referencedAudio.add(pKey);
          if (pKey.startsWith('assets/')) {
            const baseKey = md.foldWikiTr(path.posix.basename(p));
            if (assetByFoldName.has(baseKey)) referencedAssets.add(baseKey);
          }
        }
        matched = true;
      }
    }
    return matched;
  }

  function recordUrlRef(rawUrl, noteFolder) {
    let u = String(rawUrl || '').trim();
    if (!u) return false;
    if (u.startsWith('<') && u.endsWith('>')) u = u.slice(1, -1).trim();
    if (!u || u.startsWith('#')) return false;
    if (/^(?:https?|mailto|data|blob|javascript|tel):/i.test(u)) return false;

    // /api/assets/<filename>
    if (u.startsWith('/api/assets/')) {
      const rest = u.slice('/api/assets/'.length).split(/[?#]/)[0];
      return markAssetByName(rest);
    }
    // /api/audio/file?path=...
    if (u.startsWith('/api/audio/file')) {
      try {
        const parsed = new URL(u, 'http://127.0.0.1');
        const target = parsed.searchParams.get('path') || '';
        const from = parsed.searchParams.get('from') || '';
        const fromFolder = from ? (path.posix.dirname(from) === '.' ? '' : path.posix.dirname(from)) : noteFolder;
        return markAudioCandidates(target, fromFolder);
      } catch {
        return false;
      }
    }

    const stripped = safeDecode(u.split(/[?#]/)[0]).replace(/\\/g, '/').trim();
    if (!stripped) return false;

    let hit = false;
    const assetsMatch = stripped.match(/(?:^|\/)assets\/([^/]+)$/i);
    if (assetsMatch) {
      if (markAssetByName(assetsMatch[1])) hit = true;
    }
    if (markAudioCandidates(stripped, noteFolder)) hit = true;
    if (!hit && !stripped.includes('/')) {
      if (markAssetByName(stripped)) hit = true;
    }
    return hit;
  }

  function recordEmbedTarget(rawInner, noteFolder) {
    const cutIdx = rawInner.search(/[#|]/);
    const target = safeDecode((cutIdx === -1 ? rawInner : rawInner.slice(0, cutIdx)).trim()).replace(/\\/g, '/');
    if (!target) return false;
    let hit = false;
    const assetsMatch = target.match(/(?:^|\/)assets\/([^/]+)$/i);
    if (assetsMatch) {
      if (markAssetByName(assetsMatch[1])) hit = true;
    } else if (!target.includes('/')) {
      if (markAssetByName(target)) hit = true;
    }
    if (markAudioCandidates(target, noteFolder)) hit = true;
    return hit;
  }

  function scanMarkdownText(text, noteFolder) {
    const cleaned = stripMarkdownCode(text);
    const embedRe = /!\[\[([^\]\n]+)\]\]/g;
    let m;
    // eslint-disable-next-line no-cond-assign
    while ((m = embedRe.exec(cleaned)) !== null) {
      recordEmbedTarget(m[1], noteFolder);
    }

    const mdLinkRe = /!?\[[^\]]*\]\((<[^>]+>|[^)\s]+)(?:\s+["'][^"']*["'])?\)/g;
    // eslint-disable-next-line no-cond-assign
    while ((m = mdLinkRe.exec(cleaned)) !== null) {
      recordUrlRef(m[1], noteFolder);
    }

    const htmlAttrRe = /\b(?:src|href)\s*=\s*(?:"([^"]+)"|'([^']+)')/gi;
    // eslint-disable-next-line no-cond-assign
    while ((m = htmlAttrRe.exec(cleaned)) !== null) {
      recordUrlRef(m[1] || m[2], noteFolder);
    }
  }

  return {
    assetByFoldName,
    audioByFoldName,
    referencedAssets,
    referencedAudio,
    recordUrlRef,
    recordEmbedTarget,
    scanMarkdownText,
  };
}

function auditVault(vaultDir) {
  const cache = indexCache.refresh(vaultDir);
  const assets = vaultLib.listAssets(vaultDir).filter((a) => !a.name.startsWith('.'));
  const audioFiles = vaultLib.listAudioFiles(vaultDir).filter((a) => !a.name.startsWith('.'));
  const canvasFiles = walkCanvasRelPaths(vaultDir);

  const refs = createRefRecorder({ assets, audioFiles });

  const notePaths = new Set();
  const noteBases = new Set();
  const noteTitles = new Set();
  for (const entry of cache.entries.values()) {
    const noExt = entry.relPath.replace(/\.md$/i, '');
    notePaths.add(md.foldWikiTr(noExt));
    notePaths.add(md.foldWikiTr(entry.relPath));
    noteBases.add(md.foldWikiTr(md.basenameWithoutExt(entry.relPath)));
    const tKey = md.foldWikiTr(entry.title);
    if (tKey) noteTitles.add(tKey);
  }

  const canvasPaths = new Set();
  const canvasBases = new Set();
  for (const c of canvasFiles) {
    const noExt = c.relPath.replace(/\.canvas$/i, '');
    canvasPaths.add(md.foldWikiTr(c.relPath));
    canvasPaths.add(md.foldWikiTr(noExt));
    canvasBases.add(md.foldWikiTr(path.posix.basename(c.relPath)));
    canvasBases.add(md.foldWikiTr(path.posix.basename(noExt)));
  }

  const brokenWikilinks = [];
  const entries = [...cache.entries.values()].sort((a, b) => a.relPath.localeCompare(b.relPath, 'tr'));
  for (const entry of entries) {
    const noteFolder = path.posix.dirname(entry.relPath) === '.' ? '' : path.posix.dirname(entry.relPath);
    const absPath = path.join(vaultDir, ...entry.relPath.split('/'));
    let content = '';
    try {
      content = fs.readFileSync(absPath, 'utf8');
    } catch {
      continue;
    }
    const body = entry.hasFrontmatter ? md.bodyWithoutFrontmatter(content) : content;
    refs.scanMarkdownText(body, noteFolder);

    for (const link of entry.wikilinks || []) {
      const cleanTarget = String(link.target || '').replace(/\\/g, '/').trim().replace(/^\/+|\/+$/g, '');
      if (!cleanTarget) continue;
      // Ek veya ses bağlantısıysa referans olarak işaretle ve kırık wikilink sayma.
      const matchedAttachment = refs.recordEmbedTarget(cleanTarget, noteFolder);
      const baseName = path.posix.basename(cleanTarget);
      const baseFold = md.foldWikiTr(baseName);
      if (
        matchedAttachment ||
        /^assets\//i.test(cleanTarget) ||
        isAudioName(cleanTarget) ||
        isImageName(cleanTarget) ||
        refs.assetByFoldName.has(baseFold) ||
        refs.audioByFoldName.has(baseFold)
      ) {
        continue;
      }
      const normTarget = md.foldWikiTr(cleanTarget.replace(/\.md$/i, ''));
      if (
        notePaths.has(normTarget) ||
        noteBases.has(normTarget) ||
        noteTitles.has(normTarget) ||
        canvasPaths.has(normTarget) ||
        canvasBases.has(normTarget)
      ) {
        continue;
      }
      brokenWikilinks.push({
        source: entry.relPath,
        sourceTitle: entry.title,
        target: link.target,
        excerpt: link.excerpt,
      });
    }
  }

  for (const c of canvasFiles) {
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(c.absPath, 'utf8'));
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.nodes)) continue;
    const canvasFolder = path.posix.dirname(c.relPath) === '.' ? '' : path.posix.dirname(c.relPath);
    for (const node of parsed.nodes) {
      if (!node || typeof node !== 'object') continue;
      if (node.type === 'file' && typeof node.file === 'string') {
        refs.recordUrlRef(node.file, canvasFolder);
      } else if (node.type === 'group' && typeof node.background === 'string') {
        refs.recordUrlRef(node.background, canvasFolder);
      } else if (node.type === 'text' && typeof node.text === 'string') {
        refs.scanMarkdownText(node.text, canvasFolder);
      }
    }
  }

  const orphanAssets = assets
    .filter((a) => !refs.referencedAssets.has(md.foldWikiTr(a.name)))
    .map(({ name, path: p, url, size, mtime, isImage }) => ({ name, path: p, url, size, mtime, isImage }));

  const orphanAudio = audioFiles
    .filter((a) => !refs.referencedAudio.has(md.foldWikiTr(a.path)))
    .map(({ name, path: p, folder, url, size, mtime }) => ({ name, path: p, folder, url, size, mtime }));

  // SHA-256 mükerrer asset grupları (yalnızca aynı boyuttaki dosyalar hash'lenir).
  const bySize = new Map();
  const assetsDir = path.join(vaultDir, 'assets');
  for (const asset of assets) {
    let list = bySize.get(asset.size);
    if (!list) {
      list = [];
      bySize.set(asset.size, list);
    }
    list.push(asset);
  }
  const duplicateAssetGroups = [];
  for (const [size, group] of bySize.entries()) {
    if (group.length < 2) continue;
    const byHash = new Map();
    for (const asset of group) {
      const abs = path.join(assetsDir, asset.name);
      let hash;
      try {
        hash = vaultLib.sha256File(abs);
      } catch {
        continue;
      }
      let hList = byHash.get(hash);
      if (!hList) {
        hList = [];
        byHash.set(hash, hList);
      }
      hList.push({
        name: asset.name,
        path: asset.path,
        url: asset.url,
        size: asset.size,
        mtime: asset.mtime,
        isImage: asset.isImage,
      });
    }
    for (const [hash, files] of byHash.entries()) {
      if (files.length < 2) continue;
      files.sort((a, b) => a.name.localeCompare(b.name, 'tr'));
      duplicateAssetGroups.push({
        hash,
        size,
        count: files.length,
        wastedBytes: size * (files.length - 1),
        files,
      });
    }
  }
  duplicateAssetGroups.sort((a, b) => (b.wastedBytes - a.wastedBytes) || a.hash.localeCompare(b.hash));

  const stats = {
    notes: cache.entries.size,
    canvases: canvasFiles.length,
    assets: assets.length,
    audio: audioFiles.length,
    orphanAssets: orphanAssets.length,
    orphanAssetsBytes: orphanAssets.reduce((sum, a) => sum + (a.size || 0), 0),
    orphanAudio: orphanAudio.length,
    orphanAudioBytes: orphanAudio.reduce((sum, a) => sum + (a.size || 0), 0),
    brokenWikilinks: brokenWikilinks.length,
    duplicateGroups: duplicateAssetGroups.length,
    duplicateFiles: duplicateAssetGroups.reduce((sum, g) => sum + Math.max(0, g.count - 1), 0),
    duplicateWastedBytes: duplicateAssetGroups.reduce((sum, g) => sum + g.wastedBytes, 0),
  };

  return {
    orphanAssets,
    orphanAudio,
    brokenWikilinks,
    duplicateAssetGroups,
    stats,
  };
}

// --- 4.5 Yerel Sürüm Geçmişi / Snapshots -----------------------------------

function snapshotDirForNote(vaultDir, relPath) {
  const hash = crypto.createHash('sha256').update(String(relPath || ''), 'utf8').digest('hex').slice(0, 24);
  return path.join(path.resolve(vaultDir), '.murekkep', 'snapshots', hash);
}

function listSnapshotFiles(dirAbs, vaultDir) {
  const st = statOrNull(dirAbs);
  if (!st || !st.isDirectory()) return [];
  let safeDir;
  let entries;
  try {
    safeDir = assertExistingInsideDir(vaultDir, dirAbs);
    entries = fs.readdirSync(safeDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const items = [];
  for (const e of entries) {
    if (isSymlinkEntry(e) || !e.isFile()) continue;
    const m = e.name.match(SNAPSHOT_FILE_RE);
    if (!m) continue;
    const abs = path.join(safeDir, e.name);
    const fStat = statOrNull(abs);
    if (!fStat || !fStat.isFile()) continue;
    items.push({
      id: `${m[1]}-${m[2]}`,
      fileName: e.name,
      absPath: abs,
      time: Number(m[1]),
      mtimeMs: fStat.mtimeMs,
      size: fStat.size,
    });
  }
  items.sort((a, b) => (b.time - a.time) || (b.mtimeMs - a.mtimeMs) || b.id.localeCompare(a.id));
  return items;
}

function makeSnapshotPreview(content) {
  const body = md.bodyWithoutFrontmatter(String(content || ''));
  return body.replace(/\r?\n+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
}

function maybeCreateSnapshot(vaultDir, relPath, previousContent, nextContent, opts = {}) {
  if (typeof previousContent !== 'string' || typeof nextContent !== 'string') return null;
  if (previousContent === nextContent) return null;
  if (!previousContent.trim()) return null;
  if (activity.isPrivateContent(previousContent) || activity.isPrivateContent(nextContent)) return null;

  const v = vaultLib.validateNotePath(vaultDir, relPath);
  const options = opts && typeof opts === 'object' ? opts : {};
  const minIntervalMs = Number.isFinite(options.minIntervalMs) && options.minIntervalMs >= 0
    ? options.minIntervalMs
    : DEFAULT_SNAPSHOT_MIN_INTERVAL_MS;
  const force = options.force === true;

  const dirAbs = snapshotDirForNote(vaultDir, v.relPath);
  assertCreatableInsideVault(vaultDir, path.join(dirAbs, 'x.md'));

  const existing = listSnapshotFiles(dirAbs, vaultDir);
  const nowMs = Date.now();
  const latestMs = existing.length ? existing[0].time : 0;
  const elapsed = latestMs > 0 ? nowMs - latestMs : Infinity;
  const largeDelta = Math.abs(nextContent.length - previousContent.length) >= SNAPSHOT_LARGE_DELTA;

  if (!force && elapsed < minIntervalMs && !largeDelta) {
    return null;
  }

  let fileName = '';
  let id = '';
  let targetAbs = '';
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const rand4 = crypto.randomBytes(2).toString('hex');
    id = `${nowMs}-${rand4}`;
    fileName = `${id}.md`;
    targetAbs = path.join(dirAbs, fileName);
    if (!fs.existsSync(targetAbs)) break;
  }
  assertCreatableInsideVault(vaultDir, targetAbs);
  atomicWritePrivate(targetAbs, previousContent);

  // En son 20 snapshot tut, fazlasını sil.
  const after = listSnapshotFiles(dirAbs, vaultDir);
  for (let i = MAX_SNAPSHOTS_PER_NOTE; i < after.length; i += 1) {
    try { fs.unlinkSync(after[i].absPath); } catch { /* yoksay */ }
  }

  const stat = statOrNull(targetAbs);
  return {
    id,
    path: v.relPath,
    time: nowMs,
    size: stat ? stat.size : Buffer.byteLength(previousContent, 'utf8'),
  };
}

function listSnapshots(vaultDir, rawPath) {
  const v = vaultLib.validateNotePath(vaultDir, rawPath);
  const dirAbs = snapshotDirForNote(vaultDir, v.relPath);
  const files = listSnapshotFiles(dirAbs, vaultDir);
  return files.map((item) => {
    let preview = '';
    try {
      const content = fs.readFileSync(item.absPath, 'utf8');
      preview = makeSnapshotPreview(content);
    } catch {
      preview = '';
    }
    return {
      id: item.id,
      time: item.time,
      size: item.size,
      preview,
    };
  });
}

function readSnapshot(vaultDir, rawPath, rawId) {
  const v = vaultLib.validateNotePath(vaultDir, rawPath);
  const id = typeof rawId === 'string' ? rawId.trim() : '';
  const m = id.match(SNAPSHOT_ID_RE);
  if (!m) {
    throw new vaultLib.HttpError(400, 'invalid_snapshot_id', 'Geçersiz sürüm kimliği');
  }
  const dirAbs = snapshotDirForNote(vaultDir, v.relPath);
  const st = statOrNull(dirAbs);
  if (!st || !st.isDirectory()) {
    throw new vaultLib.HttpError(404, 'not_found', 'Sürüm bulunamadı');
  }
  const safeDir = assertExistingInsideDir(vaultDir, dirAbs);
  const fileAbs = path.join(safeDir, `${id}.md`);
  const fStat = statOrNull(fileAbs);
  if (!fStat || !fStat.isFile()) {
    throw new vaultLib.HttpError(404, 'not_found', 'Sürüm bulunamadı');
  }
  const realFile = assertExistingInsideDir(safeDir, fileAbs);
  const content = fs.readFileSync(realFile, 'utf8');
  return {
    id,
    time: Number(m[1]),
    size: fStat.size,
    content,
  };
}

function restoreSnapshot(vaultDir, rawPath, rawId) {
  const note = vaultLib.readNote(vaultDir, rawPath);
  const snapshot = readSnapshot(vaultDir, note.path, rawId);
  if (note.content !== snapshot.content) {
    try {
      maybeCreateSnapshot(vaultDir, note.path, note.content, snapshot.content, { force: true });
    } catch (err) {
      console.error('[murekkep:snapshot] geri yükleme öncesi yedek hatası:', err?.message || err);
    }
  }
  const updated = note.content === snapshot.content
    ? note
    : vaultLib.updateNote(vaultDir, note.path, snapshot.content);
  return {
    note: updated,
    previousContent: note.content,
    restoredId: snapshot.id,
    changed: note.content !== snapshot.content,
  };
}

module.exports = {
  MAX_SNAPSHOTS_PER_NOTE,
  DEFAULT_SNAPSHOT_MIN_INTERVAL_MS,
  SNAPSHOT_LARGE_DELTA,
  getActivitySummary,
  listVaultTodos,
  toggleVaultTodo,
  auditVault,
  maybeCreateSnapshot,
  listSnapshots,
  readSnapshot,
  restoreSnapshot,
};
