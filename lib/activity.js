'use strict';

const fs = require('node:fs');
const path = require('node:path');
const md = require('./markdown');

const DEFAULT_IDLE_MS = 60 * 1000;
const MAX_TODO_TEXT_LEN = 300;
const PRIVATE_TAGS = new Set(['ozel', 'private']);
const PRIVATE_VISIBILITY = new Set(['private', 'ozel']);
const PRIVATE_TRUTHY = new Set(['true', '1', 'yes', 'evet']);
const TODO_LINE_RE = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s+)(.*)$/;

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatLocalIso(input) {
  const d = input instanceof Date ? input : new Date(input ?? Date.now());
  const offsetMin = -d.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMin);
  const offH = pad2(Math.floor(abs / 60));
  const offM = pad2(abs % 60);
  return (
    `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}` +
    `T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}${sign}${offH}:${offM}`
  );
}

// Türkçe/ASCII katlama: #ÖZEL, #OZEL, #PRIVATE, #özel, #private hepsini yakalar.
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

function extractFrontmatterTags(fmLines) {
  if (!Array.isArray(fmLines) || !fmLines.length) return [];
  const out = [];
  let inTagsList = false;
  for (const rawLine of fmLines) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    if (/^\s/.test(line)) {
      if (inTagsList) {
        const item = line.match(/^\s*-\s*(.+?)\s*$/);
        if (item) {
          const val = item[1].replace(/^["']|["']$/g, '').trim();
          if (val) out.push(val);
        }
      }
      continue;
    }
    inTagsList = false;
    const m = line.match(/^tags?\s*:\s*(.*)$/i);
    if (!m) continue;
    const rest = m[1].trim();
    if (!rest) {
      inTagsList = true;
      continue;
    }
    const cleaned = rest.replace(/^\[/, '').replace(/\]$/, '');
    for (const part of cleaned.split(/[,\s]+/)) {
      const val = part.replace(/^["']|["']$/g, '').trim();
      if (val) out.push(val);
    }
  }
  return out;
}

function isPrivateContent(content) {
  if (typeof content !== 'string' || !content) return false;
  const fm = md.parseFrontmatter(content);
  if (fm.has) {
    for (const [k, v] of Object.entries(fm.data)) {
      const key = k.toLowerCase();
      if (key === 'visibility' && PRIVATE_VISIBILITY.has(normalizePrivacyToken(v))) {
        return true;
      }
      if (key === 'private' && PRIVATE_TRUTHY.has(normalizePrivacyToken(v))) {
        return true;
      }
    }
    for (const tag of extractFrontmatterTags(fm.fmLines)) {
      if (isPrivateTagName(tag)) return true;
    }
  }
  for (const tag of md.extractTags(content)) {
    if (isPrivateTagName(tag)) return true;
  }
  return false;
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

// Kod blokları hariç yapılacak satırlarını multiset (metin → { unchecked, checked }) olarak çıkarır.
function extractTodos(content) {
  const body = md.bodyWithoutFrontmatter(String(content || ''));
  const lines = body.split('\n');
  const map = new Map();
  let fence = null;
  for (const rawLine of lines) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (fence) {
      if (isFenceClosingLine(line, fence)) fence = null;
      continue;
    }
    const fenceInfo = isFenceLine(line);
    if (fenceInfo) {
      fence = fenceInfo;
      continue;
    }
    const m = line.match(TODO_LINE_RE);
    if (!m) continue;
    const text = m[4].replace(/\s+/g, ' ').trim().slice(0, MAX_TODO_TEXT_LEN);
    if (!text) continue;
    const checked = m[2] === 'x' || m[2] === 'X';
    let slot = map.get(text);
    if (!slot) {
      slot = { text, unchecked: 0, checked: 0 };
      map.set(text, slot);
    }
    if (checked) slot.checked += 1;
    else slot.unchecked += 1;
  }
  return map;
}

// Checkbox durumunu ([x]/[X] -> [ ]) eşitleyerek yalnızca metin/satır istatistiklerini hesaplar.
function normalizeBodyForStats(content) {
  const body = md.bodyWithoutFrontmatter(String(content || ''));
  const lines = body.split('\n');
  const normLines = [];
  let fence = null;
  for (const rawLine of lines) {
    let line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (fence) {
      if (isFenceClosingLine(line, fence)) fence = null;
      const trimmed = line.trim();
      if (trimmed) normLines.push(trimmed);
      continue;
    }
    const fenceInfo = isFenceLine(line);
    if (fenceInfo) {
      fence = fenceInfo;
      normLines.push(line.trim());
      continue;
    }
    const todoMatch = line.match(TODO_LINE_RE);
    if (todoMatch) {
      line = `${todoMatch[1]} ${todoMatch[3]}${todoMatch[4]}`;
    }
    const trimmed = line.trim();
    if (trimmed) normLines.push(trimmed);
  }
  return normLines;
}

function countWordsInLines(lines) {
  let count = 0;
  for (const line of lines) {
    const matches = line.match(/[\p{L}\p{N}]+/gu);
    if (matches) count += matches.length;
  }
  return count;
}

function computeBodyStats(prevContent, nextContent) {
  const prevLines = normalizeBodyForStats(prevContent);
  const nextLines = normalizeBodyForStats(nextContent);
  const prevCounts = new Map();
  const nextCounts = new Map();
  for (const l of prevLines) prevCounts.set(l, (prevCounts.get(l) || 0) + 1);
  for (const l of nextLines) nextCounts.set(l, (nextCounts.get(l) || 0) + 1);

  let addedLines = 0;
  let removedLines = 0;
  const allKeys = new Set([...prevCounts.keys(), ...nextCounts.keys()]);
  for (const k of allKeys) {
    const a = prevCounts.get(k) || 0;
    const b = nextCounts.get(k) || 0;
    if (b > a) addedLines += b - a;
    else if (a > b) removedLines += a - b;
  }
  const wordDelta = countWordsInLines(nextLines) - countWordsInLines(prevLines);
  return { addedLines, removedLines, wordDelta };
}

function diffTodoToggles(prevTodos, nextTodos) {
  const checked = [];
  const unchecked = [];
  for (const [key, prev] of prevTodos.entries()) {
    const next = nextTodos.get(key);
    if (!next) continue;
    const toChecked = Math.min(Math.max(0, prev.unchecked - next.unchecked), Math.max(0, next.checked - prev.checked));
    for (let i = 0; i < toChecked; i += 1) checked.push(next.text);
    const toUnchecked = Math.min(Math.max(0, prev.checked - next.checked), Math.max(0, next.unchecked - prev.unchecked));
    for (let i = 0; i < toUnchecked; i += 1) unchecked.push(next.text);
  }
  return { checked, unchecked };
}

function diffTodoTotals(baseTodos, latestTodos) {
  const added = [];
  const removed = [];
  const keys = new Set([...baseTodos.keys(), ...latestTodos.keys()]);
  for (const key of keys) {
    const base = baseTodos.get(key) || { text: key, unchecked: 0, checked: 0 };
    const latest = latestTodos.get(key) || { text: key, unchecked: 0, checked: 0 };
    const baseTotal = base.unchecked + base.checked;
    const latestTotal = latest.unchecked + latest.checked;
    if (latestTotal > baseTotal) {
      const diff = latestTotal - baseTotal;
      const extraChecked = Math.max(0, latest.checked - base.checked);
      const addedUnchecked = Math.max(0, diff - extraChecked);
      for (let i = 0; i < addedUnchecked; i += 1) added.push({ text: latest.text, checked: false });
      for (let i = 0; i < diff - addedUnchecked; i += 1) added.push({ text: latest.text, checked: true });
    } else if (latestTotal < baseTotal) {
      const diff = baseTotal - latestTotal;
      for (let i = 0; i < diff; i += 1) removed.push({ text: base.text });
    }
  }
  return { added, removed };
}

function isInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

function appendEventsSync(vaultDir, events) {
  if (!vaultDir || !events.length) return;
  try {
    const resolvedVault = path.resolve(vaultDir);
    if (!fs.existsSync(resolvedVault)) return;
    const activityDir = path.join(resolvedVault, '.murekkep', 'activity');
    if (!isInside(resolvedVault, activityDir)) return;
    fs.mkdirSync(activityDir, { recursive: true, mode: 0o700 });

    const byMonth = new Map();
    for (const ev of events) {
      const ym = typeof ev.ts === 'string' && /^\d{4}-\d{2}/.test(ev.ts)
        ? ev.ts.slice(0, 7)
        : formatLocalIso(new Date()).slice(0, 7);
      let list = byMonth.get(ym);
      if (!list) {
        list = [];
        byMonth.set(ym, list);
      }
      list.push(JSON.stringify(ev));
    }

    for (const [ym, lines] of byMonth.entries()) {
      const filePath = path.join(activityDir, `${ym}.jsonl`);
      fs.appendFileSync(filePath, `${lines.join('\n')}\n`, { encoding: 'utf8', mode: 0o600 });
    }
  } catch (err) {
    // Aktivite günlüğü hiçbir zaman kullanıcı kaydını bozmamalı.
    console.error('[murekkep:activity] yazma hatası:', err?.message || err);
  }
}

function createActivityLogger(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const idleMs = Number.isFinite(opts.idleMs) && opts.idleMs >= 0 ? opts.idleMs : DEFAULT_IDLE_MS;
  const nowFn = typeof opts.now === 'function' ? opts.now : () => new Date();
  const readNoteContent = typeof opts.readNoteContent === 'function' ? opts.readNoteContent : null;

  const pendingNotes = new Map();
  const pendingInk = new Map();

  function keyOf(vaultDir, notePath) {
    return `${path.resolve(vaultDir)}\0${notePath}`;
  }

  function clearTimer(entry) {
    if (entry && entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
  }

  function discardNote(vaultDir, notePath) {
    const k = keyOf(vaultDir, notePath);
    const n = pendingNotes.get(k);
    if (n) {
      clearTimer(n);
      pendingNotes.delete(k);
    }
    const ink = pendingInk.get(k);
    if (ink) {
      clearTimer(ink);
      pendingInk.delete(k);
    }
  }

  function flushNoteBuffer(key) {
    const entry = pendingNotes.get(key);
    if (!entry) return;
    clearTimer(entry);
    pendingNotes.delete(key);

    if (entry.privateTainted || isPrivateContent(entry.baselineContent) || isPrivateContent(entry.latestContent)) {
      return;
    }

    const ts = formatLocalIso(entry.lastEditAt);
    const events = [];

    const baseTodos = extractTodos(entry.baselineContent);
    const latestTodos = extractTodos(entry.latestContent);
    const { added, removed } = diffTodoTotals(baseTodos, latestTodos);
    for (const item of added) {
      const ev = { ts, type: 'todo.added', note: entry.notePath, text: item.text };
      if (item.checked) ev.checked = true;
      events.push(ev);
    }
    for (const item of removed) {
      events.push({ ts, type: 'todo.removed', note: entry.notePath, text: item.text });
    }

    const stats = computeBodyStats(entry.baselineContent, entry.latestContent);
    if (stats.addedLines > 0 || stats.removedLines > 0 || stats.wordDelta !== 0) {
      events.push({
        ts,
        type: 'note.edited',
        note: entry.notePath,
        addedLines: stats.addedLines,
        removedLines: stats.removedLines,
        wordDelta: stats.wordDelta,
      });
    }

    appendEventsSync(entry.vaultDir, events);
  }

  function flushInkBuffer(key) {
    const entry = pendingInk.get(key);
    if (!entry) return;
    clearTimer(entry);
    pendingInk.delete(key);

    if (readNoteContent) {
      const latestNoteContent = readNoteContent(entry.vaultDir, entry.notePath);
      if (typeof latestNoteContent === 'string' && isPrivateContent(latestNoteContent)) {
        return;
      }
    }

    const strokeDelta = entry.latestStrokes - entry.baselineStrokes;
    if (strokeDelta === 0) return;

    appendEventsSync(entry.vaultDir, [{
      ts: formatLocalIso(entry.lastEditAt),
      type: 'ink.updated',
      note: entry.notePath,
      strokeDelta,
    }]);
  }

  function scheduleFlush(map, key, fn) {
    const entry = map.get(key);
    if (!entry) return;
    clearTimer(entry);
    if (idleMs === 0) {
      fn(key);
      return;
    }
    entry.timer = setTimeout(() => fn(key), idleMs);
    entry.timer.unref?.();
  }

  function recordNoteCreated(vaultDir, notePath, content) {
    if (!notePath || isPrivateContent(content)) return;
    const ts = formatLocalIso(nowFn());
    const events = [{ ts, type: 'note.created', note: notePath }];
    const todos = extractTodos(content);
    for (const slot of todos.values()) {
      for (let i = 0; i < slot.unchecked; i += 1) {
        events.push({ ts, type: 'todo.added', note: notePath, text: slot.text });
      }
      for (let i = 0; i < slot.checked; i += 1) {
        events.push({ ts, type: 'todo.added', note: notePath, text: slot.text, checked: true });
      }
    }
    appendEventsSync(vaultDir, events);
  }

  function recordNoteEdit(vaultDir, notePath, prevContent, nextContent, { immediateFlush = false } = {}) {
    if (!notePath || typeof nextContent !== 'string') return;
    const prevStr = typeof prevContent === 'string' ? prevContent : '';
    const k = keyOf(vaultDir, notePath);

    // Eski veya yeni içerik özelse: açık tamponu (metin + çizim) sessizce imha et ve hiçbir şey yazma.
    if (isPrivateContent(prevStr) || isPrivateContent(nextContent)) {
      discardNote(vaultDir, notePath);
      return;
    }
    if (prevStr === nextContent) return;

    const tsDate = nowFn();
    const prevTodos = extractTodos(prevStr);
    const nextTodos = extractTodos(nextContent);
    const { checked, unchecked } = diffTodoToggles(prevTodos, nextTodos);

    if (checked.length || unchecked.length) {
      // Sıralamayı korumak ve baseline çakışmasını önlemek için önce açık metin tamponunu boşalt.
      if (pendingNotes.has(k)) {
        flushNoteBuffer(k);
      }
      const ts = formatLocalIso(tsDate);
      const toggleEvents = [];
      for (const text of checked) {
        toggleEvents.push({ ts, type: 'todo.checked', note: notePath, text });
      }
      for (const text of unchecked) {
        toggleEvents.push({ ts, type: 'todo.unchecked', note: notePath, text });
      }
      appendEventsSync(vaultDir, toggleEvents);

      // Yalnızca tik değişikliği yapıldıysa (ek metin/görev ekleme-silme yoksa) boş tampon açma.
      const stats = computeBodyStats(prevStr, nextContent);
      const totals = diffTodoTotals(prevTodos, nextTodos);
      if (
        stats.addedLines === 0 &&
        stats.removedLines === 0 &&
        stats.wordDelta === 0 &&
        totals.added.length === 0 &&
        totals.removed.length === 0
      ) {
        return;
      }
    }

    let entry = pendingNotes.get(k);
    if (!entry) {
      entry = {
        vaultDir: path.resolve(vaultDir),
        notePath,
        startedAt: tsDate,
        lastEditAt: tsDate,
        baselineContent: prevStr,
        latestContent: nextContent,
        privateTainted: false,
        timer: null,
      };
      pendingNotes.set(k, entry);
    } else {
      entry.latestContent = nextContent;
      entry.lastEditAt = tsDate;
    }

    if (immediateFlush) {
      flushNoteBuffer(k);
    } else {
      scheduleFlush(pendingNotes, k, flushNoteBuffer);
    }
  }

  function recordNoteRenamed(vaultDir, oldPath, newPath, prevContent, nextContent) {
    if (!oldPath || !newPath) return;
    if (isPrivateContent(prevContent) || isPrivateContent(nextContent)) {
      discardNote(vaultDir, oldPath);
      discardNote(vaultDir, newPath);
      return;
    }
    flushNote(vaultDir, oldPath);
    if (oldPath === newPath) return;
    appendEventsSync(vaultDir, [{
      ts: formatLocalIso(nowFn()),
      type: 'note.renamed',
      from: oldPath,
      to: newPath,
    }]);
  }

  function recordNoteMoved(vaultDir, oldPath, newPath, prevContent, nextContent) {
    if (!oldPath || !newPath) return;
    if (isPrivateContent(prevContent) || isPrivateContent(nextContent)) {
      discardNote(vaultDir, oldPath);
      discardNote(vaultDir, newPath);
      return;
    }
    flushNote(vaultDir, oldPath);
    if (oldPath === newPath) return;
    appendEventsSync(vaultDir, [{
      ts: formatLocalIso(nowFn()),
      type: 'note.moved',
      from: oldPath,
      to: newPath,
    }]);
  }

  function recordNoteDeleted(vaultDir, notePath, prevContent) {
    if (!notePath) return;
    if (isPrivateContent(prevContent)) {
      discardNote(vaultDir, notePath);
      return;
    }
    flushNote(vaultDir, notePath);
    appendEventsSync(vaultDir, [{
      ts: formatLocalIso(nowFn()),
      type: 'note.deleted',
      note: notePath,
    }]);
  }

  function recordNoteRestored(vaultDir, notePath, content) {
    if (!notePath || isPrivateContent(content)) return;
    appendEventsSync(vaultDir, [{
      ts: formatLocalIso(nowFn()),
      type: 'note.restored',
      note: notePath,
    }]);
  }

  function recordInkEdit(vaultDir, notePath, prevStrokeCount, nextStrokeCount, noteContent) {
    if (!notePath) return;
    if (typeof noteContent === 'string' && isPrivateContent(noteContent)) {
      discardNote(vaultDir, notePath);
      return;
    }
    const prev = Number.isFinite(prevStrokeCount) ? prevStrokeCount : 0;
    const next = Number.isFinite(nextStrokeCount) ? nextStrokeCount : 0;
    if (prev === next) return;

    const k = keyOf(vaultDir, notePath);
    const tsDate = nowFn();
    let entry = pendingInk.get(k);
    if (!entry) {
      entry = {
        vaultDir: path.resolve(vaultDir),
        notePath,
        startedAt: tsDate,
        lastEditAt: tsDate,
        baselineStrokes: prev,
        latestStrokes: next,
        timer: null,
      };
      pendingInk.set(k, entry);
    } else {
      entry.latestStrokes = next;
      entry.lastEditAt = tsDate;
    }
    scheduleFlush(pendingInk, k, flushInkBuffer);
  }

  function flushNote(vaultDir, notePath) {
    const k = keyOf(vaultDir, notePath);
    flushNoteBuffer(k);
    flushInkBuffer(k);
  }

  function onNoteOpened(vaultDir, notePath) {
    const resolved = path.resolve(vaultDir);
    for (const [k, entry] of [...pendingNotes.entries()]) {
      if (entry.vaultDir === resolved && entry.notePath !== notePath) {
        flushNoteBuffer(k);
      }
    }
    for (const [k, entry] of [...pendingInk.entries()]) {
      if (entry.vaultDir === resolved && entry.notePath !== notePath) {
        flushInkBuffer(k);
      }
    }
  }

  function flushVault(vaultDir) {
    if (!vaultDir) return;
    const resolved = path.resolve(vaultDir);
    for (const [k, entry] of [...pendingNotes.entries()]) {
      if (entry.vaultDir === resolved) flushNoteBuffer(k);
    }
    for (const [k, entry] of [...pendingInk.entries()]) {
      if (entry.vaultDir === resolved) flushInkBuffer(k);
    }
  }

  function flushAll() {
    for (const k of [...pendingNotes.keys()]) flushNoteBuffer(k);
    for (const k of [...pendingInk.keys()]) flushInkBuffer(k);
  }

  return {
    recordNoteCreated,
    recordNoteEdit,
    recordNoteRenamed,
    recordNoteMoved,
    recordNoteDeleted,
    recordNoteRestored,
    recordInkEdit,
    onNoteOpened,
    flushNote,
    flushVault,
    flushAll,
    discardNote,
  };
}

module.exports = {
  DEFAULT_IDLE_MS,
  formatLocalIso,
  isPrivateContent,
  extractTodos,
  computeBodyStats,
  createActivityLogger,
};
