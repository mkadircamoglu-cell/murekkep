'use strict';

const fs = require('node:fs');
const path = require('node:path');
const md = require('./markdown');

const MAX_TODO_TEXT_LEN = 300;
const PRIVATE_TAGS = new Set(['ozel', 'private']);
const PRIVATE_VISIBILITY = new Set(['private', 'ozel']);
const PRIVATE_TRUTHY = new Set(['true', '1', 'yes', 'evet']);
const TODO_LINE_RE = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s+)(.*)$/;
const TAG_RE = /(?:^|\s)#([\p{L}\p{N}_][\p{L}\p{N}_-]*(?:\/[\p{L}\p{N}_][\p{L}\p{N}_-]*)*)/gu;
const WIKILINK_RE = /\[\[([^\]\n]+)\]\]/g;
const WATCH_DEBOUNCE_MS = 200;
const BODY_EXCERPT_MAX = 240;

const caches = new Map(); // resolvedVaultDir -> { entries: Map, backlinks: Map }
const watchers = new Map(); // resolvedVaultDir -> { watcher, timer, onExternalChange, close }

function stripCR(line) {
  return line.endsWith('\r') ? line.slice(0, -1) : line;
}

function unquoteYamlValue(raw) {
  let v = String(raw || '').trim();
  if (v.startsWith('"') && v.length >= 2) {
    try {
      const parsed = JSON.parse(v);
      if (typeof parsed === 'string') return parsed;
    } catch { /* fall through */ }
    return v.replace(/^"+/, '').replace(/"+$/, '');
  }
  if (v.startsWith("'") && v.endsWith("'") && v.length >= 2) {
    return v.slice(1, -1).replace(/''/g, "'");
  }
  const hash = v.indexOf(' #');
  if (hash !== -1) v = v.slice(0, hash).trim();
  return v;
}

function normalizePrivacyToken(raw) {
  return String(raw || '')
    .trim()
    .replace(/^#/, '')
    .replace(/İ/g, 'i')
    .replace(/I/g, 'i')
    .toLowerCase()
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o');
}

function isPrivateTagName(raw) {
  const norm = normalizePrivacyToken(raw);
  if (!norm) return false;
  if (PRIVATE_TAGS.has(norm)) return true;
  const slash = norm.indexOf('/');
  return slash > 0 && PRIVATE_TAGS.has(norm.slice(0, slash));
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

// Frontmatter, title, headings, tags, wikilinks, todos, isPrivate ve gövde özetini
// tek satır geçişinde çıkarır.
function parseNoteMetaSinglePass(content, relPath) {
  const text = typeof content === 'string' ? content : String(content ?? '');
  const lines = text.split('\n');
  let hasFrontmatter = false;
  let bodyStartLine = 0;
  let fmTitle = '';
  let isPrivate = false;

  if (lines.length > 0 && stripCR(lines[0].replace(/^\uFEFF/, '')).trim() === '---') {
    let closeIndex = -1;
    for (let i = 1; i < lines.length; i += 1) {
      const t = stripCR(lines[i]).trim();
      if (t === '---' || t === '...') {
        closeIndex = i;
        break;
      }
    }
    if (closeIndex !== -1) {
      hasFrontmatter = true;
      bodyStartLine = closeIndex + 1;
      let inTagsList = false;
      for (let i = 1; i < closeIndex; i += 1) {
        const line = stripCR(lines[i]);
        if (!line.trim() || line.trimStart().startsWith('#')) continue;
        if (/^\s/.test(line)) {
          if (inTagsList && !isPrivate) {
            const item = line.match(/^\s*-\s*(.+?)\s*$/);
            if (item) {
              const val = item[1].replace(/^["']|["']$/g, '').trim();
              if (val && isPrivateTagName(val)) isPrivate = true;
            }
          }
          continue;
        }
        inTagsList = false;
        const m = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
        if (!m) continue;
        const keyLower = m[1].toLowerCase();
        const rawRest = m[2].trim();
        if (keyLower === 'title') {
          fmTitle = unquoteYamlValue(m[2]).trim();
        } else if (keyLower === 'visibility') {
          if (PRIVATE_VISIBILITY.has(normalizePrivacyToken(unquoteYamlValue(m[2])))) {
            isPrivate = true;
          }
        } else if (keyLower === 'private') {
          if (PRIVATE_TRUTHY.has(normalizePrivacyToken(unquoteYamlValue(m[2])))) {
            isPrivate = true;
          }
        } else if (keyLower === 'tag' || keyLower === 'tags') {
          if (!rawRest) {
            inTagsList = true;
          } else if (!isPrivate) {
            const cleaned = rawRest.replace(/^\[/, '').replace(/\]$/, '');
            for (const part of cleaned.split(/[,\s]+/)) {
              const val = part.replace(/^["']|["']$/g, '').trim();
              if (val && isPrivateTagName(val)) {
                isPrivate = true;
                break;
              }
            }
          }
        }
      }
    }
  }

  const headings = [];
  const tags = [];
  const tagSet = new Set();
  const wikilinks = [];
  const todos = [];
  let fence = null;
  let prevText = null;
  let prevIndex = -1;
  let firstH1 = '';
  let snippet = '';
  let hasSnippet = false;
  let bodyExcerpt = '';

  for (let i = bodyStartLine; i < lines.length; i += 1) {
    const line = stripCR(lines[i]);
    const trimmed = line.trim();

    // Boş arama snippet'i vault.js'deki makeSnippet(body, '') kuralıyla birebir eşleşir.
    if (!hasSnippet && trimmed && !trimmed.startsWith('#')) {
      snippet = trimmed.slice(0, 120);
      hasSnippet = true;
    }

    if (fence) {
      if (isFenceClosingLine(line, fence)) fence = null;
      prevText = null;
      continue;
    }
    const fenceInfo = isFenceLine(line);
    if (fenceInfo) {
      fence = fenceInfo;
      prevText = null;
      continue;
    }

    let isHeading = false;
    const atx = line.match(/^(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/);
    if (atx) {
      const hText = atx[2].trim();
      if (hText) {
        const level = atx[1].length;
        headings.push({ text: hText, level });
        if (!firstH1 && level === 1) firstH1 = hText;
      }
      prevText = null;
      isHeading = true;
    } else if ((/^=+\s*$/.test(line) || /^-{3,}\s*$/.test(line)) && prevText !== null && prevIndex === i - 1) {
      const hText = prevText.trim();
      const level = line.trim().startsWith('=') ? 1 : 2;
      headings.push({ text: hText, level });
      if (!firstH1 && level === 1) firstH1 = hText;
      prevText = null;
      isHeading = true;
    } else if (trimmed) {
      prevText = line;
      prevIndex = i;
    } else {
      prevText = null;
    }

    if (!isHeading && trimmed && bodyExcerpt.length < BODY_EXCERPT_MAX) {
      const chunk = trimmed.replace(/\s+/g, ' ');
      const sep = bodyExcerpt ? ' ' : '';
      const remain = BODY_EXCERPT_MAX - bodyExcerpt.length - sep.length;
      if (remain > 0) {
        bodyExcerpt += sep + chunk.slice(0, remain);
      }
    }

    const todoMatch = line.match(TODO_LINE_RE);
    if (todoMatch) {
      const todoText = todoMatch[4].replace(/\s+/g, ' ').trim().slice(0, MAX_TODO_TEXT_LEN);
      if (todoText) {
        todos.push({
          lineIndex: i,
          text: todoText,
          checked: todoMatch[2] === 'x' || todoMatch[2] === 'X',
        });
      }
    }

    if (line.includes('#') || line.includes('[[')) {
      const cleaned = line.includes('`') ? line.replace(/`[^`]*`/g, ' ') : line;

      if (cleaned.includes('#')) {
        TAG_RE.lastIndex = 0;
        let tm;
        // eslint-disable-next-line no-cond-assign
        while ((tm = TAG_RE.exec(cleaned)) !== null) {
          const tag = tm[1].replace(/[-_/]+$/, '').toLocaleLowerCase('tr-TR');
          if (tag && /[\p{L}_]/u.test(tag)) {
            if (!tagSet.has(tag)) {
              tagSet.add(tag);
              tags.push(tag);
            }
            if (!isPrivate && isPrivateTagName(tag)) {
              isPrivate = true;
            }
          }
        }
      }

      if (cleaned.includes('[[')) {
        WIKILINK_RE.lastIndex = 0;
        let wm;
        // eslint-disable-next-line no-cond-assign
        while ((wm = WIKILINK_RE.exec(cleaned)) !== null) {
          if (wm.index > 0 && cleaned[wm.index - 1] === '!') continue;
          const inner = wm[1];
          const cutIdx = inner.search(/[#|]/);
          const target = (cutIdx === -1 ? inner : inner.slice(0, cutIdx)).trim().replace(/\.md$/i, '');
          if (target) {
            wikilinks.push({
              target,
              normTarget: md.foldWikiTr(target),
              excerpt: trimmed.slice(0, 140),
            });
          }
        }
      }
    }
  }

  const title = fmTitle || firstH1 || md.basenameWithoutExt(relPath);
  if (!bodyExcerpt && snippet) {
    bodyExcerpt = snippet;
  }

  return {
    title,
    headings,
    tags,
    wikilinks,
    todos,
    isPrivate,
    bodyExcerpt,
    snippet,
    hasFrontmatter,
  };
}

function getOrCreateState(resolved) {
  let state = caches.get(resolved);
  if (!state) {
    state = {
      entries: new Map(),
      backlinks: new Map(),
    };
    caches.set(resolved, state);
  }
  return state;
}

function removeEntryFromBacklinks(state, relPath, entry) {
  if (!entry || !Array.isArray(entry.wikilinks)) return;
  for (const link of entry.wikilinks) {
    const key = link.normTarget;
    if (!key) continue;
    const set = state.backlinks.get(key);
    if (set) {
      set.delete(relPath);
      if (set.size === 0) state.backlinks.delete(key);
    }
  }
}

function addEntryToBacklinks(state, entry) {
  if (!entry || !Array.isArray(entry.wikilinks)) return;
  for (const link of entry.wikilinks) {
    const key = link.normTarget;
    if (!key) continue;
    let set = state.backlinks.get(key);
    if (!set) {
      set = new Set();
      state.backlinks.set(key, set);
    }
    set.add(entry.relPath);
  }
}

function isSkippedEntry(name, isRoot) {
  if (!name || name.startsWith('.')) return true;
  if (isRoot && name.toLocaleLowerCase('tr-TR') === 'assets') return true;
  return false;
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

function refresh(vaultDir) {
  const resolved = path.resolve(vaultDir);
  const state = getOrCreateState(resolved);
  const seen = new Set();
  const added = [];
  const updated = [];
  const removed = [];

  function walk(dirAbs, relSegments, isRoot) {
    let items;
    try {
      items = fs.readdirSync(dirAbs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const item of items) {
      if (isSkippedEntry(item.name, isRoot)) continue;
      if (isSymlinkEntry(item)) continue;
      const childAbs = path.join(dirAbs, item.name);
      const childSegs = relSegments.length ? [...relSegments, item.name] : [item.name];
      if (item.isDirectory()) {
        walk(childAbs, childSegs, false);
      } else if (item.isFile() && /\.md$/i.test(item.name)) {
        const relPath = childSegs.join('/');
        seen.add(relPath);
        const stat = statOrNull(childAbs);
        if (!stat) continue;
        const prev = state.entries.get(relPath);
        if (prev && prev.mtimeMs === stat.mtimeMs && prev.size === stat.size) {
          continue;
        }
        let content;
        try {
          content = fs.readFileSync(childAbs, 'utf8');
        } catch {
          continue;
        }
        const meta = parseNoteMetaSinglePass(content, relPath);
        const entry = {
          relPath,
          mtimeMs: stat.mtimeMs,
          size: stat.size,
          ...meta,
        };
        if (prev) {
          removeEntryFromBacklinks(state, relPath, prev);
          updated.push(relPath);
        } else {
          added.push(relPath);
        }
        state.entries.set(relPath, entry);
        addEntryToBacklinks(state, entry);
      }
    }
  }

  walk(resolved, [], true);

  for (const [relPath, entry] of state.entries) {
    if (!seen.has(relPath)) {
      removeEntryFromBacklinks(state, relPath, entry);
      state.entries.delete(relPath);
      removed.push(relPath);
    }
  }

  return {
    entries: state.entries,
    backlinks: state.backlinks,
    added,
    updated,
    removed,
    changed: added.length > 0 || updated.length > 0 || removed.length > 0,
  };
}

function upsert(vaultDir, relPath, content, stat) {
  const resolved = path.resolve(vaultDir);
  const state = caches.get(resolved);
  if (!state || !relPath || !stat) return;
  const prev = state.entries.get(relPath);
  if (prev) removeEntryFromBacklinks(state, relPath, prev);
  const meta = parseNoteMetaSinglePass(content, relPath);
  const entry = {
    relPath,
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    ...meta,
  };
  state.entries.set(relPath, entry);
  addEntryToBacklinks(state, entry);
}

function invalidate(vaultDir, relPath) {
  const resolved = path.resolve(vaultDir);
  const state = caches.get(resolved);
  if (!state) return;
  if (typeof relPath === 'string' && relPath) {
    const prev = state.entries.get(relPath);
    if (prev) {
      removeEntryFromBacklinks(state, relPath, prev);
      state.entries.delete(relPath);
    }
    return;
  }
  state.entries.clear();
  state.backlinks.clear();
}

function invalidatePrefix(vaultDir, prefix) {
  const resolved = path.resolve(vaultDir);
  const state = caches.get(resolved);
  if (!state || !prefix) return;
  const slashPrefix = `${prefix}/`;
  for (const [relPath, entry] of [...state.entries]) {
    if (relPath === prefix || relPath.startsWith(slashPrefix)) {
      removeEntryFromBacklinks(state, relPath, entry);
      state.entries.delete(relPath);
    }
  }
}

function clear(vaultDir) {
  if (vaultDir) {
    caches.delete(path.resolve(vaultDir));
  } else {
    caches.clear();
  }
}

function isIgnoredWatchPath(rel) {
  if (!rel) return false;
  const segments = rel.replace(/\\/g, '/').split('/');
  for (const seg of segments) {
    if (!seg) continue;
    if (seg.startsWith('.')) return true;
  }
  if (segments[0] && segments[0].toLocaleLowerCase('tr-TR') === 'assets') return true;
  return false;
}

function closeWatcher(vaultDir) {
  const resolved = path.resolve(vaultDir);
  const rec = watchers.get(resolved);
  if (!rec) return;
  watchers.delete(resolved);
  if (rec.timer) {
    clearTimeout(rec.timer);
    rec.timer = null;
  }
  try { rec.watcher.close(); } catch { /* yoksay */ }
}

function closeAllWatchers() {
  for (const resolved of [...watchers.keys()]) {
    closeWatcher(resolved);
  }
}

function watchVault(vaultDir, onExternalChange) {
  const resolved = path.resolve(vaultDir);
  const existing = watchers.get(resolved);
  if (existing) {
    if (typeof onExternalChange === 'function') {
      existing.onExternalChange = onExternalChange;
    }
    return existing.watcher;
  }

  let fsWatcher;
  try {
    fsWatcher = fs.watch(resolved, { recursive: true }, (_eventType, filename) => {
      const rec = watchers.get(resolved);
      if (!rec) return;
      const rel = filename ? String(filename).replace(/\\/g, '/') : '';
      if (rel && isIgnoredWatchPath(rel)) return;

      if (rel && !/\.md$/i.test(rel)) {
        rec.nonMdPaths.add(rel);
      } else if (!rel) {
        rec.unknownChange = true;
      }

      if (rec.timer) clearTimeout(rec.timer);
      rec.timer = setTimeout(() => {
        rec.timer = null;
        const nonMdPaths = [...rec.nonMdPaths];
        const unknownChange = rec.unknownChange;
        rec.nonMdPaths.clear();
        rec.unknownChange = false;

        let result;
        try {
          result = refresh(resolved);
        } catch {
          return;
        }
        const cb = rec.onExternalChange;
        if (typeof cb !== 'function') return;

        const treePaths = [...result.added, ...result.removed];
        if (treePaths.length || nonMdPaths.length || unknownChange) {
          cb({
            type: 'tree',
            path: treePaths.length === 1 && !nonMdPaths.length && !unknownChange ? treePaths[0] : undefined,
            paths: [...treePaths, ...nonMdPaths],
            unknown: unknownChange,
            external: true,
          });
        }
        for (const p of result.updated) {
          cb({
            type: 'note',
            path: p,
            external: true,
          });
        }
      }, WATCH_DEBOUNCE_MS);
      rec.timer.unref?.();
    });
  } catch {
    return null;
  }

  fsWatcher.unref?.();
  const record = {
    watcher: fsWatcher,
    timer: null,
    nonMdPaths: new Set(),
    unknownChange: false,
    onExternalChange,
  };
  watchers.set(resolved, record);

  fsWatcher.on('error', () => {
    closeWatcher(resolved);
  });

  return fsWatcher;
}

module.exports = {
  parseNoteMetaSinglePass,
  refresh,
  upsert,
  invalidate,
  invalidatePrefix,
  clear,
  watchVault,
  closeWatcher,
  closeAllWatchers,
};
