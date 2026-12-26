'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const vaultLib = require('./lib/vault');
const { createVaultRegistry } = require('./lib/vaults');
const { mimeTypeFor, isActiveContent, extensionOf } = require('./lib/mime');
const { fetchYouTubeInfo, YouTubeError } = require('./lib/youtube');
const { fetchLinkPreview, fallbackPreview, LinkPreviewError } = require('./lib/link-preview');
const { createActivityLogger } = require('./lib/activity');

const MAX_JSON_SMALL = 1024 * 1024;
const MAX_JSON_NOTE = 8 * 1024 * 1024;
const MAX_UPLOAD = 25 * 1024 * 1024;

function sendJson(req, res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  if (req.method === 'HEAD') res.end();
  else res.end(body);
}

function sendError(req, res, status, code, message, extra) {
  sendJson(req, res, status, Object.assign({ ok: false, error: message, code }, extra || {}));
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let overflow = false;
    let settled = false;
    const finish = (fn, val) => {
      if (settled) return;
      settled = true;
      fn(val);
    };
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > limit) {
        overflow = true;
        // Belleği şişirme; gövde sonuna kadar boşaltmaya devam et.
        chunks.length = 0;
        return;
      }
      if (!overflow) chunks.push(chunk);
    });
    req.on('end', () => {
      if (overflow) {
        finish(reject, new vaultLib.HttpError(413, 'too_large', 'İstek gövdesi çok büyük'));
      } else {
        finish(resolve, Buffer.concat(chunks));
      }
    });
    req.on('aborted', () => finish(reject, new vaultLib.HttpError(400, 'aborted', 'İstek kesildi')));
    req.on('close', () => {
      if (!req.complete) finish(reject, new vaultLib.HttpError(400, 'aborted', 'Bağlantı kapandı'));
    });
    req.on('error', (err) => finish(reject, err));
  });
}

function assertJsonContentType(req) {
  const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (ct !== 'application/json') {
    throw new vaultLib.HttpError(415, 'unsupported_media_type', 'Content-Type: application/json gerekli');
  }
}

// Yerel CSRF koruması: Origin varsa istek Host'u ile aynı origin
// olmalı (127.0.0.1 / localhost eşdeğer sayılır). Origin yoksa
// CLI/curl kabul edilir; yerel tek kullanıcılı uygulama için yeterli.
function assertSameOrigin(req) {
  const origin = req.headers.origin;
  if (origin === undefined) return;
  const forbidden = () => new vaultLib.HttpError(403, 'forbidden_origin', 'Yabancı origin isteği reddedildi');
  let u;
  try {
    u = new URL(String(origin));
  } catch {
    throw forbidden();
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw forbidden();
  const hostHeader = String(req.headers.host || '');
  if (u.host && u.host === hostHeader) return;
  const localNames = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
  let hostName = '';
  let hostPort = '';
  try {
    const h = new URL(`http://${hostHeader}`);
    hostName = h.hostname.toLowerCase();
    hostPort = h.port;
  } catch { /* host başlığı bozuksa aşağıdaki denetim reddeder */ }
  const originPort = u.port || (u.protocol === 'https:' ? '443' : '80');
  if (
    localNames.has(u.hostname.toLowerCase()) &&
    localNames.has(hostName) &&
    originPort === (hostPort || originPort)
  ) {
    return;
  }
  throw forbidden();
}

const UPLOAD_EXACT_TYPES = new Set([
  'application/octet-stream',
  'application/pdf',
  'application/zip',
  'application/x-zip-compressed',
  'application/json',
  'application/xml',
  'application/msword',
  'application/vnd.ms-excel',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
]);

function assertUploadContentType(req) {
  const raw = req.headers['content-type'];
  if (raw === undefined || raw === '') return; // başlıksız ham gövde (curl/CLI)
  const ct = String(raw).split(';')[0].trim().toLowerCase();
  if (!ct) return;
  // Aktif/simple-request türleri ham upload sözleşmesinde yok.
  if (ct === 'multipart/form-data' || ct === 'application/x-www-form-urlencoded') {
    throw new vaultLib.HttpError(415, 'unsupported_media_type', 'Ham dosya gövdesi gerekli (multipart desteklenmez)');
  }
  if (
    UPLOAD_EXACT_TYPES.has(ct) ||
    ct.startsWith('image/') || ct.startsWith('text/') ||
    ct.startsWith('audio/') || ct.startsWith('video/') ||
    ct.startsWith('font/') || ct.startsWith('application/vnd.') ||
    ct.startsWith('application/font-') || ct.startsWith('application/x-font') ||
    ct === 'application/x-icon' || ct === 'image/x-icon'
  ) {
    return;
  }
  throw new vaultLib.HttpError(415, 'unsupported_media_type', 'Desteklenmeyen dosya içerik türü');
}

async function readJsonBody(req, limit) {
  assertJsonContentType(req);
  const buf = await readBody(req, limit);
  if (!buf.length) return {};
  let parsed;
  try {
    parsed = JSON.parse(buf.toString('utf8'));
  } catch {
    throw new vaultLib.HttpError(400, 'invalid_json', 'Geçersiz JSON gövdesi');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new vaultLib.HttpError(400, 'invalid_json', 'JSON gövdesi bir nesne olmalıdır');
  }
  return parsed;
}

function isInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

function createApp(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const registry = createVaultRegistry({
    vaultDir: opts.vaultDir,
    registryPath: opts.registryPath,
    defaultParentDir: opts.defaultParentDir,
  });
  const publicDir = path.resolve(opts.publicDir || path.join(__dirname, 'public'));

  function safeReadNoteContent(dir, rawPath) {
    try {
      return vaultLib.readNote(dir, rawPath).content;
    } catch {
      return null;
    }
  }

  function safeReadInkCount(dir, rawPath) {
    try {
      return vaultLib.readNoteInk(dir, rawPath).strokes.length;
    } catch {
      return 0;
    }
  }

  function safeReadJournalTomorrowContent(dir, date, folder) {
    try {
      const info = vaultLib.readJournalTomorrow(dir, { date, folder });
      if (!info || !info.exists || !info.path) return null;
      return safeReadNoteContent(dir, info.path);
    } catch {
      return null;
    }
  }

  const activity = createActivityLogger({
    idleMs: opts.activityIdleMs,
    now: opts.activityNow,
    readNoteContent: safeReadNoteContent,
  });

  // Canlı tarayıcılar arası senkronizasyon (SSE)
  const sseClients = new Set();
  function broadcast(event) {
    if (!sseClients.size) return;
    const payload = `data: ${JSON.stringify(event)}\n\n`;
    for (const client of sseClients) {
      try { client.write(payload); } catch { sseClients.delete(client); }
    }
  }
  const sseHeartbeat = setInterval(() => {
    for (const client of sseClients) {
      try { client.write(': ping\n\n'); } catch { sseClients.delete(client); }
    }
  }, 25000);
  sseHeartbeat.unref?.();

  async function handleApi(req, res, url, pathname) {
    const vaultDir = registry.getActiveVaultDir();
    const method = req.method || 'GET';
    const isRead = method === 'GET' || method === 'HEAD';
    const clientId = String(req.headers['x-client-id'] || '').slice(0, 64);

    // Mutasyonlarda yerel CSRF denetimi (Origin yoksa CLI/curl serbest).
    if (!isRead && (
      pathname === '/api/note' ||
      pathname === '/api/rename' ||
      pathname === '/api/upload' ||
      pathname === '/api/audio' ||
      pathname === '/api/folder' ||
      pathname === '/api/folder/rename' ||
      pathname === '/api/move' ||
      pathname === '/api/trash' ||
      pathname === '/api/trash/restore' ||
      pathname === '/api/prefs' ||
      pathname === '/api/prefs/bg' ||
      pathname === '/api/canvas' ||
      pathname === '/api/canvas/rename' ||
      pathname === '/api/journal/today' ||
      pathname === '/api/journal/tomorrow' ||
      pathname === '/api/ink' ||
      pathname === '/api/vaults' ||
      pathname === '/api/vaults/switch' ||
      pathname === '/api/vaults/rename' ||
      pathname.startsWith('/api/assets/')
    )) {
      assertSameOrigin(req);
    }

    if (pathname === '/api/vaults') {
      if (isRead) {
        return sendJson(req, res, 200, { ok: true, ...registry.getState() });
      }
      if (method === 'POST') {
        const body = await readJsonBody(req, MAX_JSON_SMALL);
        const mode = body.mode === 'open' ? 'open' : 'create';
        activity.flushVault(vaultDir);
        const next = mode === 'open'
          ? registry.addExistingVault({ name: body.name, dirPath: body.path })
          : registry.createVault({ name: body.name, parentDir: body.parentDir });
        broadcast({ type: 'vault', activeId: next.activeId, clientId, time: Date.now() });
        return sendJson(req, res, 201, { ok: true, ...next });
      }
      if (method === 'DELETE') {
        const id = url.searchParams.get('id');
        if (!id) return sendError(req, res, 400, 'invalid_id', 'id parametresi gerekli');
        activity.flushVault(vaultDir);
        const next = registry.removeVault(id);
        broadcast({ type: 'vault', activeId: next.activeId, clientId, time: Date.now() });
        return sendJson(req, res, 200, { ok: true, ...next });
      }
      return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
    }

    if (pathname === '/api/vaults/switch') {
      if (method !== 'POST') return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const body = await readJsonBody(req, MAX_JSON_SMALL);
      if (typeof body.id !== 'string' || !body.id.trim()) {
        return sendError(req, res, 400, 'invalid_id', 'id gerekli');
      }
      activity.flushVault(vaultDir);
      const next = registry.switchVault(body.id.trim());
      broadcast({ type: 'vault', activeId: next.activeId, clientId, time: Date.now() });
      return sendJson(req, res, 200, { ok: true, ...next });
    }

    if (pathname === '/api/vaults/rename') {
      if (method !== 'POST') return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const body = await readJsonBody(req, MAX_JSON_SMALL);
      if (typeof body.id !== 'string' || !body.id.trim()) {
        return sendError(req, res, 400, 'invalid_id', 'id gerekli');
      }
      const next = registry.renameVault(body.id.trim(), body.name);
      broadcast({ type: 'vault', activeId: next.activeId, clientId, time: Date.now() });
      return sendJson(req, res, 200, { ok: true, ...next });
    }

    if (pathname === '/api/vaults/browse') {
      if (!isRead) return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const dir = url.searchParams.get('dir') || '';
      const result = registry.browseDirectory(dir);
      return sendJson(req, res, 200, { ok: true, ...result });
    }

    if (pathname === '/api/events') {
      if (method !== 'GET') return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      req.socket?.setNoDelay?.(true);
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.flushHeaders?.();
      res.write(': connected\n\n');
      sseClients.add(res);
      req.on('close', () => { sseClients.delete(res); });
      return undefined;
    }

    if (pathname === '/api/prefs') {
      if (isRead) {
        const data = registry.readMergedPrefs(vaultDir);
        return sendJson(req, res, 200, { ok: true, ...data });
      }
      if (method === 'PUT') {
        const body = await readJsonBody(req, MAX_JSON_SMALL);
        const prefs = registry.writeMergedPrefs(vaultDir, body);
        broadcast({ type: 'prefs', clientId, time: Date.now() });
        return sendJson(req, res, 200, { ok: true, prefs });
      }
      return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
    }

    if (pathname === '/api/prefs/bg') {
      if (isRead) {
        const found = registry.resolveGlobalBgImagePath();
        if (!found) return sendError(req, res, 404, 'not_found', 'Özel arka plan yok');
        const stat = fs.statSync(found.absPath);
        const ext = extensionOf(found.fileName);
        const headers = {
          'Content-Type': mimeTypeFor(found.fileName),
          'Content-Length': stat.size,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store',
        };
        if (ext === '.svg') {
          headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'";
        }
        res.writeHead(200, headers);
        if (method === 'HEAD') return res.end();
        const stream = fs.createReadStream(found.absPath);
        stream.on('error', () => { try { res.destroy(); } catch { /* yoksay */ } });
        return stream.pipe(res);
      }
      if (method === 'POST') {
        assertUploadContentType(req);
        const name = url.searchParams.get('name') || 'bg.png';
        const buffer = await readBody(req, MAX_UPLOAD);
        const result = registry.saveGlobalBgImage(name, buffer);
        broadcast({ type: 'prefs', clientId, time: Date.now() });
        return sendJson(req, res, 201, { ok: true, ...result });
      }
      if (method === 'DELETE') {
        const result = registry.clearGlobalBgImage();
        broadcast({ type: 'prefs', clientId, time: Date.now() });
        return sendJson(req, res, 200, { ok: true, ...result });
      }
      return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
    }

    if (pathname === '/api/health') {
      if (!isRead) return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const activeVault = registry.getActiveVault();
      return sendJson(req, res, 200, {
        ok: true,
        name: 'murekkep',
        vault: vaultDir,
        vaultId: activeVault?.id || 'default',
        vaultName: activeVault?.name || path.basename(vaultDir) || 'vault',
        notes: vaultLib.countNotes(vaultDir),
        time: new Date().toISOString(),
      });
    }

    if (pathname === '/api/tree') {
      if (!isRead) return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      return sendJson(req, res, 200, { ok: true, tree: vaultLib.buildTree(vaultDir) });
    }

    if (pathname === '/api/notes') {
      if (!isRead) return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      return sendJson(req, res, 200, { ok: true, notes: vaultLib.listNotes(vaultDir) });
    }

    if (pathname === '/api/index') {
      if (!isRead) return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const q = url.searchParams.get('q') || '';
      const { notes, tags } = vaultLib.buildIndex(vaultDir, q);
      return sendJson(req, res, 200, { ok: true, notes, tags });
    }

    if (pathname === '/api/note') {
      if (isRead) {
        const p = url.searchParams.get('path');
        if (!p) return sendError(req, res, 400, 'invalid_path', 'path parametresi gerekli');
        const note = vaultLib.readNote(vaultDir, p);
        if (method === 'GET') activity.onNoteOpened(vaultDir, note.path);
        return sendJson(req, res, 200, { ok: true, note });
      }
      if (method === 'POST') {
        const body = await readJsonBody(req, MAX_JSON_NOTE);
        const note = vaultLib.createNote(vaultDir, {
          title: body.title,
          folder: body.folder,
          content: body.content,
        });
        activity.recordNoteCreated(vaultDir, note.path, note.content);
        broadcast({ type: 'tree', path: note.path, clientId, time: Date.now() });
        return sendJson(req, res, 201, { ok: true, note });
      }
      if (method === 'PUT') {
        const body = await readJsonBody(req, MAX_JSON_NOTE);
        if (typeof body.path !== 'string' || !body.path) {
          return sendError(req, res, 400, 'invalid_path', 'path gerekli');
        }
        if (typeof body.content !== 'string') {
          return sendError(req, res, 400, 'invalid_content', 'content gerekli');
        }
        const prevContent = safeReadNoteContent(vaultDir, body.path);
        const note = vaultLib.updateNote(vaultDir, body.path, body.content);
        activity.recordNoteEdit(vaultDir, note.path, prevContent, note.content);
        const inlineContent = note.content.length < 250000 ? note.content : undefined;
        broadcast({
          type: 'note',
          path: note.path,
          title: note.title,
          mtime: note.mtime,
          content: inlineContent,
          clientId,
          time: Date.now(),
        });
        return sendJson(req, res, 200, { ok: true, note });
      }
      if (method === 'DELETE') {
        const p = url.searchParams.get('path');
        if (!p) return sendError(req, res, 400, 'invalid_path', 'path parametresi gerekli');
        const prevContent = safeReadNoteContent(vaultDir, p);
        const result = vaultLib.deleteNote(vaultDir, p);
        activity.recordNoteDeleted(vaultDir, result.path, prevContent);
        broadcast({ type: 'tree', path: p, clientId, time: Date.now() });
        return sendJson(req, res, 200, { ok: true, ...result });
      }
      return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
    }

    if (pathname === '/api/rename') {
      if (method !== 'POST') return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const body = await readJsonBody(req, MAX_JSON_SMALL);
      if (typeof body.path !== 'string' || !body.path) {
        return sendError(req, res, 400, 'invalid_path', 'path gerekli');
      }
      if (typeof body.title !== 'string' || !body.title.trim()) {
        return sendError(req, res, 400, 'invalid_title', 'title gerekli');
      }
      const prevContent = safeReadNoteContent(vaultDir, body.path);
      const result = vaultLib.renameNote(vaultDir, body.path, body.title);
      activity.recordNoteRenamed(vaultDir, result.oldPath, result.note?.path, prevContent, result.note?.content);
      broadcast({ type: 'tree', path: result.note?.path, oldPath: result.oldPath, clientId, time: Date.now() });
      return sendJson(req, res, 200, { ok: true, ...result });
    }

    if (pathname === '/api/folder') {
      if (method === 'POST') {
        const body = await readJsonBody(req, MAX_JSON_SMALL);
        if (typeof body.path !== 'string' || !body.path.trim()) {
          return sendError(req, res, 400, 'invalid_folder', 'Klasör adı gerekli');
        }
        const folder = vaultLib.createFolder(vaultDir, body.path);
        broadcast({ type: 'tree', clientId, time: Date.now() });
        return sendJson(req, res, 201, { ok: true, folder });
      }
      if (method === 'DELETE') {
        const p = url.searchParams.get('path');
        if (!p) return sendError(req, res, 400, 'invalid_folder', 'path parametresi gerekli');
        activity.flushVault(vaultDir);
        const result = vaultLib.deleteFolder(vaultDir, p);
        broadcast({ type: 'tree', clientId, time: Date.now() });
        return sendJson(req, res, 200, { ok: true, ...result });
      }
      return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
    }

    if (pathname === '/api/folder/rename') {
      if (method !== 'POST') return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const body = await readJsonBody(req, MAX_JSON_SMALL);
      if (typeof body.path !== 'string' || !body.path.trim()) {
        return sendError(req, res, 400, 'invalid_folder', 'path gerekli');
      }
      if (typeof body.name !== 'string' || !body.name.trim()) {
        return sendError(req, res, 400, 'invalid_folder', 'name gerekli');
      }
      activity.flushVault(vaultDir);
      const result = vaultLib.renameFolder(vaultDir, body.path, body.name);
      broadcast({ type: 'tree', clientId, time: Date.now() });
      return sendJson(req, res, 200, { ok: true, ...result });
    }

    if (pathname === '/api/move') {
      if (method !== 'POST') return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const body = await readJsonBody(req, MAX_JSON_SMALL);
      if (typeof body.path !== 'string' || !body.path.trim()) {
        return sendError(req, res, 400, 'invalid_path', 'path gerekli');
      }
      const destFolder = typeof body.folder === 'string' ? body.folder : '';
      const prevContent = safeReadNoteContent(vaultDir, body.path);
      const result = vaultLib.moveNote(vaultDir, body.path, destFolder);
      activity.recordNoteMoved(vaultDir, result.oldPath, result.note?.path, prevContent, result.note?.content);
      broadcast({ type: 'tree', path: result.note?.path, oldPath: result.oldPath, clientId, time: Date.now() });
      return sendJson(req, res, 200, { ok: true, ...result });
    }

    if (pathname === '/api/trash') {
      if (isRead) {
        return sendJson(req, res, 200, { ok: true, items: vaultLib.listTrash(vaultDir) });
      }
      if (method === 'DELETE') {
        const name = url.searchParams.get('name');
        const all = url.searchParams.get('all');
        if (!name && all !== '1') {
          return sendError(req, res, 400, 'invalid_path', 'name veya all=1 parametresi gerekli');
        }
        const result = vaultLib.purgeTrash(vaultDir, name || null);
        broadcast({ type: 'tree', clientId, time: Date.now() });
        return sendJson(req, res, 200, { ok: true, ...result });
      }
      return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
    }

    if (pathname === '/api/trash/restore') {
      if (method !== 'POST') return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const body = await readJsonBody(req, MAX_JSON_SMALL);
      if (typeof body.name !== 'string' || !body.name.trim()) {
        return sendError(req, res, 400, 'invalid_path', 'name gerekli');
      }
      const result = vaultLib.restoreTrash(vaultDir, body.name);
      if (result.kind === 'note' && result.targetPath) {
        const restoredContent = safeReadNoteContent(vaultDir, result.targetPath);
        activity.recordNoteRestored(vaultDir, result.targetPath, restoredContent);
      }
      broadcast({ type: 'tree', clientId, time: Date.now() });
      return sendJson(req, res, 200, { ok: true, ...result });
    }

    if (pathname === '/api/search') {
      if (!isRead) return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const q = url.searchParams.get('q') || '';
      return sendJson(req, res, 200, { ok: true, results: vaultLib.searchNotes(vaultDir, q) });
    }

    if (pathname === '/api/backlinks') {
      if (!isRead) return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const p = url.searchParams.get('path');
      if (!p) return sendError(req, res, 400, 'invalid_path', 'path parametresi gerekli');
      return sendJson(req, res, 200, { ok: true, backlinks: vaultLib.findBacklinks(vaultDir, p) });
    }

    if (pathname === '/api/upload') {
      if (method !== 'POST') return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const name = url.searchParams.get('name');
      if (!name) return sendError(req, res, 400, 'invalid_name', 'name parametresi gerekli');
      assertUploadContentType(req);
      const buffer = await readBody(req, MAX_UPLOAD);
      const asset = vaultLib.saveUpload(vaultDir, name, buffer);
      return sendJson(req, res, 201, { ok: true, asset });
    }

    if (pathname === '/api/assets') {
      if (!isRead) return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      return sendJson(req, res, 200, { ok: true, assets: vaultLib.listAssets(vaultDir) });
    }

    if (pathname.startsWith('/api/assets/')) {
      const encoded = pathname.slice('/api/assets/'.length);
      let decoded;
      try {
        decoded = decodeURIComponent(encoded);
      } catch {
        return sendError(req, res, 400, 'invalid_path', 'Geçersiz ek adı');
      }
      if (method === 'PUT') {
        assertUploadContentType(req);
        const buffer = await readBody(req, MAX_UPLOAD);
        const asset = vaultLib.updateAsset(vaultDir, decoded, buffer);
        broadcast({ type: 'asset', name: asset.name, mtime: asset.mtime, clientId, time: Date.now() });
        return sendJson(req, res, 200, { ok: true, asset });
      }
      if (!isRead) return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const abs = vaultLib.resolveAssetPath(vaultDir, decoded);
      let stat;
      try {
        stat = fs.statSync(abs);
      } catch {
        return sendError(req, res, 404, 'not_found', 'Ek bulunamadı');
      }
      if (!stat.isFile()) return sendError(req, res, 404, 'not_found', 'Ek bulunamadı');

      const ext = extensionOf(decoded);
      const headers = {
        'Content-Type': mimeTypeFor(decoded),
        'Content-Length': stat.size,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      };
      const isSvg = ext === '.svg';
      if (isSvg || isActiveContent(decoded)) {
        headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'";
      }
      if (isActiveContent(decoded)) {
        headers['Content-Disposition'] = `attachment; filename="${decoded.replace(/"/g, '')}"`;
      }
      // SVG görsel olarak da yükleneceği için attachment verilmez;
      // CSP + nosniff onu gezinme bağlamında güvenli tutar.
      res.writeHead(200, headers);
      if (method === 'HEAD') return res.end();
      const stream = fs.createReadStream(abs);
      stream.on('error', () => {
        try { res.destroy(); } catch { /* yoksay */ }
      });
      return stream.pipe(res);
    }

    if (pathname === '/api/audio') {
      if (isRead) {
        return sendJson(req, res, 200, { ok: true, audio: vaultLib.listAudioFiles(vaultDir) });
      }
      if (method !== 'POST') return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const name = url.searchParams.get('name');
      const folder = url.searchParams.get('folder') || '';
      if (!name) return sendError(req, res, 400, 'invalid_name', 'name parametresi gerekli');
      assertUploadContentType(req);
      const buffer = await readBody(req, MAX_UPLOAD);
      const audio = vaultLib.saveAudio(vaultDir, { name, folder, buffer });
      broadcast({ type: 'audio', path: audio.path, clientId, time: Date.now() });
      return sendJson(req, res, 201, { ok: true, audio });
    }

    if (pathname === '/api/audio/file') {
      if (!isRead) return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const target = url.searchParams.get('path') || '';
      const from = url.searchParams.get('from') || '';
      const resolved = vaultLib.resolveAudioPath(vaultDir, target, from);
      let stat;
      try {
        stat = fs.statSync(resolved.absPath);
      } catch {
        return sendError(req, res, 404, 'not_found', 'Ses dosyası bulunamadı');
      }
      if (!stat.isFile()) return sendError(req, res, 404, 'not_found', 'Ses dosyası bulunamadı');

      const total = stat.size;
      const baseHeaders = {
        'Content-Type': mimeTypeFor(resolved.name),
        'Accept-Ranges': 'bytes',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      };
      const rangeHeader = req.headers.range;
      if (rangeHeader && /^bytes=/i.test(String(rangeHeader))) {
        const m = String(rangeHeader).match(/^bytes=(\d*)-(\d*)$/i);
        if (m && (m[1] !== '' || m[2] !== '')) {
          let start = m[1] === '' ? Math.max(0, total - Number(m[2])) : Number(m[1]);
          let end = m[2] === '' ? total - 1 : Math.min(total - 1, Number(m[2]));
          if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
            res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${total}` });
            return res.end();
          }
          res.writeHead(206, {
            ...baseHeaders,
            'Content-Range': `bytes ${start}-${end}/${total}`,
            'Content-Length': end - start + 1,
          });
          if (method === 'HEAD') return res.end();
          const stream = fs.createReadStream(resolved.absPath, { start, end });
          stream.on('error', () => { try { res.destroy(); } catch { /* yoksay */ } });
          return stream.pipe(res);
        }
      }
      res.writeHead(200, { ...baseHeaders, 'Content-Length': total });
      if (method === 'HEAD') return res.end();
      const stream = fs.createReadStream(resolved.absPath);
      stream.on('error', () => { try { res.destroy(); } catch { /* yoksay */ } });
      return stream.pipe(res);
    }

    if (pathname === '/api/canvas') {
      if (isRead) {
        const p = url.searchParams.get('path');
        if (!p) return sendError(req, res, 400, 'invalid_path', 'path parametresi gerekli');
        const canvas = vaultLib.readCanvas(vaultDir, p);
        return sendJson(req, res, 200, { ok: true, canvas });
      }
      if (method === 'POST') {
        const body = await readJsonBody(req, MAX_JSON_NOTE);
        const canvas = vaultLib.createCanvas(vaultDir, {
          title: body.title,
          folder: body.folder,
          data: body.data,
        });
        broadcast({ type: 'tree', path: canvas.path, clientId, time: Date.now() });
        return sendJson(req, res, 201, { ok: true, canvas });
      }
      if (method === 'PUT') {
        const body = await readJsonBody(req, MAX_JSON_NOTE);
        if (typeof body.path !== 'string' || !body.path) {
          return sendError(req, res, 400, 'invalid_path', 'path gerekli');
        }
        const canvas = vaultLib.updateCanvas(vaultDir, body.path, body.data);
        broadcast({ type: 'canvas', path: canvas.path, mtime: canvas.mtime, clientId, time: Date.now() });
        return sendJson(req, res, 200, { ok: true, canvas });
      }
      if (method === 'DELETE') {
        const p = url.searchParams.get('path');
        if (!p) return sendError(req, res, 400, 'invalid_path', 'path parametresi gerekli');
        const result = vaultLib.deleteCanvas(vaultDir, p);
        broadcast({ type: 'tree', path: p, clientId, time: Date.now() });
        return sendJson(req, res, 200, { ok: true, ...result });
      }
      return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
    }

    if (pathname === '/api/canvas/rename') {
      if (method !== 'POST') return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const body = await readJsonBody(req, MAX_JSON_SMALL);
      if (typeof body.path !== 'string' || !body.path) {
        return sendError(req, res, 400, 'invalid_path', 'path gerekli');
      }
      if (typeof body.title !== 'string' || !body.title.trim()) {
        return sendError(req, res, 400, 'invalid_title', 'title gerekli');
      }
      const result = vaultLib.renameCanvas(vaultDir, body.path, body.title);
      broadcast({ type: 'tree', path: result.canvas?.path, oldPath: result.oldPath, clientId, time: Date.now() });
      return sendJson(req, res, 200, { ok: true, ...result });
    }

    if (pathname === '/api/graph') {
      if (!isRead) return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      return sendJson(req, res, 200, { ok: true, graph: vaultLib.buildGraph(vaultDir) });
    }

    if (pathname === '/api/journal') {
      if (!isRead) return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const { prefs } = registry.readMergedPrefs(vaultDir);
      const today = url.searchParams.get('today') || vaultLib.localDateKey(new Date());
      const entries = vaultLib.listJournalEntries(vaultDir, prefs.journal.folder, today);
      const todayEntry = entries.find((e) => !e.archived && e.date === today) || null;
      const tomorrowDate = vaultLib.addDaysToDateKey(today, 1);
      const tomorrowEntry = entries.find((e) => !e.archived && e.date === tomorrowDate) || null;
      const tomorrow = vaultLib.readJournalTomorrow(vaultDir, { date: tomorrowDate, folder: prefs.journal.folder });
      const archive = entries.filter((e) => e.archived || e.date < today);
      return sendJson(req, res, 200, {
        ok: true,
        today,
        config: prefs.journal,
        todayEntry,
        tomorrowEntry,
        tomorrow,
        archive,
        entries,
      });
    }

    if (pathname === '/api/journal/today') {
      if (method !== 'POST') return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const body = await readJsonBody(req, MAX_JSON_SMALL);
      const result = vaultLib.openOrCreateJournal(vaultDir, {
        date: body.date,
        folder: body.folder,
        template: body.template,
      });
      if (result.created && result.note?.path) {
        activity.recordNoteCreated(vaultDir, result.note.path, result.note.content);
      }
      if (result.created || result.archivedCount > 0) {
        broadcast({ type: 'tree', path: result.note.path, clientId, time: Date.now() });
      }
      const today = vaultLib.localDateKey(new Date());
      const entries = vaultLib.listJournalEntries(vaultDir, result.folder, today);
      const todayEntry = entries.find((e) => !e.archived && e.date === today) || null;
      const tomorrowDate = vaultLib.addDaysToDateKey(today, 1);
      const tomorrowEntry = entries.find((e) => !e.archived && e.date === tomorrowDate) || null;
      const tomorrow = vaultLib.readJournalTomorrow(vaultDir, { date: tomorrowDate, folder: result.folder });
      const archive = entries.filter((e) => e.archived || e.date < today);
      return sendJson(req, res, result.created ? 201 : 200, {
        ok: true,
        ...result,
        todayEntry,
        tomorrowEntry,
        tomorrow,
        archive,
        entries,
      });
    }

    if (pathname === '/api/journal/tomorrow') {
      const { prefs } = registry.readMergedPrefs(vaultDir);
      if (isRead) {
        const dateParam = url.searchParams.get('date') || undefined;
        const tomorrow = vaultLib.readJournalTomorrow(vaultDir, { date: dateParam, folder: prefs.journal.folder });
        return sendJson(req, res, 200, { ok: true, tomorrow });
      }
      if (method === 'POST') {
        const body = await readJsonBody(req, MAX_JSON_SMALL);
        const folderName = body.folder || prefs.journal.folder;
        const prevContent = safeReadJournalTomorrowContent(vaultDir, body.date, folderName);
        const result = vaultLib.addJournalTomorrowItems(vaultDir, {
          date: body.date,
          folder: folderName,
          text: body.text,
          kind: body.kind,
          items: body.items,
          dedupe: body.dedupe,
        });
        if (result.created) {
          activity.recordNoteCreated(vaultDir, result.note.path, result.note.content);
          broadcast({ type: 'tree', path: result.note.path, clientId, time: Date.now() });
        } else if (result.addedCount > 0) {
          activity.recordNoteEdit(vaultDir, result.note.path, prevContent, result.note.content, { immediateFlush: true });
        }
        broadcast({
          type: 'note',
          path: result.note.path,
          content: result.note.content,
          title: result.note.title,
          mtime: result.note.mtime,
          clientId,
          time: Date.now(),
        });
        return sendJson(req, res, result.created ? 201 : 200, {
          ok: true,
          created: result.created,
          addedCount: result.addedCount,
          note: result.note,
          tomorrow: result.tomorrow,
        });
      }
      if (method === 'PATCH') {
        const body = await readJsonBody(req, MAX_JSON_SMALL);
        const folderName = body.folder || prefs.journal.folder;
        const prevContent = safeReadJournalTomorrowContent(vaultDir, body.date, folderName);
        const result = vaultLib.updateJournalTomorrowItem(vaultDir, {
          date: body.date,
          folder: folderName,
          index: body.index,
          checked: body.checked,
          text: body.text,
          kind: body.kind,
        });
        activity.recordNoteEdit(vaultDir, result.note.path, prevContent, result.note.content, { immediateFlush: true });
        broadcast({
          type: 'note',
          path: result.note.path,
          content: result.note.content,
          title: result.note.title,
          mtime: result.note.mtime,
          clientId,
          time: Date.now(),
        });
        return sendJson(req, res, 200, {
          ok: true,
          note: result.note,
          tomorrow: result.tomorrow,
        });
      }
      if (method === 'DELETE') {
        const idxRaw = url.searchParams.get('index');
        const index = idxRaw !== null && idxRaw !== '' ? Number(idxRaw) : NaN;
        const dateParam = url.searchParams.get('date') || undefined;
        const prevContent = safeReadJournalTomorrowContent(vaultDir, dateParam, prefs.journal.folder);
        const result = vaultLib.deleteJournalTomorrowItem(vaultDir, {
          date: dateParam,
          folder: prefs.journal.folder,
          index,
        });
        activity.recordNoteEdit(vaultDir, result.note.path, prevContent, result.note.content, { immediateFlush: true });
        broadcast({
          type: 'note',
          path: result.note.path,
          content: result.note.content,
          title: result.note.title,
          mtime: result.note.mtime,
          clientId,
          time: Date.now(),
        });
        return sendJson(req, res, 200, {
          ok: true,
          note: result.note,
          tomorrow: result.tomorrow,
        });
      }
      return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
    }

    if (pathname === '/api/ink') {
      if (isRead) {
        const p = url.searchParams.get('path');
        if (!p) return sendError(req, res, 400, 'invalid_path', 'path parametresi gerekli');
        const ink = vaultLib.readNoteInk(vaultDir, p);
        return sendJson(req, res, 200, { ok: true, ink });
      }
      if (method === 'PUT') {
        const body = await readJsonBody(req, MAX_JSON_NOTE);
        if (typeof body.path !== 'string' || !body.path) {
          return sendError(req, res, 400, 'invalid_path', 'path gerekli');
        }
        const prevInkCount = safeReadInkCount(vaultDir, body.path);
        const noteContent = safeReadNoteContent(vaultDir, body.path);
        const ink = vaultLib.writeNoteInk(vaultDir, body.path, body);
        activity.recordInkEdit(vaultDir, ink.path, prevInkCount, ink.strokes.length, noteContent);
        broadcast({ type: 'ink', path: ink.path, mtime: ink.mtime, clientId, time: Date.now() });
        return sendJson(req, res, 200, { ok: true, ink });
      }
      if (method === 'DELETE') {
        const p = url.searchParams.get('path');
        if (!p) return sendError(req, res, 400, 'invalid_path', 'path parametresi gerekli');
        const prevInkCount = safeReadInkCount(vaultDir, p);
        const noteContent = safeReadNoteContent(vaultDir, p);
        const result = vaultLib.deleteNoteInk(vaultDir, p);
        activity.recordInkEdit(vaultDir, result.path, prevInkCount, 0, noteContent);
        broadcast({ type: 'ink', path: result.path, mtime: Date.now(), clientId, time: Date.now() });
        return sendJson(req, res, 200, { ok: true, ...result });
      }
      return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
    }

    if (pathname === '/api/youtube') {
      if (!isRead) return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const target = url.searchParams.get('url');
      if (!target) {
        return sendError(req, res, 400, 'invalid_url', 'url parametresi gerekli');
      }
      try {
        const video = await fetchYouTubeInfo(target);
        return sendJson(req, res, 200, { ok: true, video });
      } catch (err) {
        if (err instanceof YouTubeError && err.code === 'invalid_url') {
          return sendError(req, res, 400, 'invalid_url', err.message);
        }
        if (err instanceof YouTubeError && err.code === 'oembed_failed') {
          return sendJson(req, res, 502, {
            ok: false,
            code: 'oembed_failed',
            fallback: true,
            error: err.message,
            video: err.fallbackVideo,
          });
        }
        throw err;
      }
    }

    if (pathname === '/api/link-preview') {
      if (!isRead) return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const target = url.searchParams.get('url');
      if (!target) return sendError(req, res, 400, 'invalid_url', 'url parametresi gerekli');
      try {
        const preview = await fetchLinkPreview(target);
        return sendJson(req, res, 200, { ok: true, preview });
      } catch (err) {
        if (err instanceof LinkPreviewError && ['invalid_url', 'blocked_host'].includes(err.code)) {
          return sendError(req, res, 400, err.code, err.message);
        }
        try {
          return sendJson(req, res, 200, { ok: true, fallback: true, preview: fallbackPreview(target) });
        } catch {
          return sendError(req, res, 400, 'invalid_url', 'Geçerli bir URL girin');
        }
      }
    }

    return sendError(req, res, 404, 'not_found', 'Bulunamadı');
  }

  function serveStatic(req, res, pathname) {
    const method = req.method || 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      return sendError(req, res, 404, 'not_found', 'Bulunamadı');
    }
    let decoded;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      return sendError(req, res, 400, 'invalid_path', 'Geçersiz yol');
    }
    if (decoded.includes('\0')) {
      return sendError(req, res, 400, 'invalid_path', 'Geçersiz yol');
    }
    const rel = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
    const segments = rel.replace(/\\/g, '/').split('/').filter((s) => s !== '');
    for (const seg of segments) {
      if (seg === '.' || seg === '..' || seg.startsWith('.')) {
        return sendError(req, res, 400, 'invalid_path', 'Geçersiz yol');
      }
    }
    const abs = path.resolve(publicDir, ...segments);
    if (!isInside(publicDir, abs)) {
      return sendError(req, res, 400, 'invalid_path', 'Geçersiz yol');
    }
    let stat;
    try {
      stat = fs.statSync(abs);
    } catch {
      if (pathname === '/') {
        res.writeHead(404, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        return res.end(method === 'HEAD' ? '' : 'Mürekkep çalışıyor. Arayüz (public/index.html) henüz yok.');
      }
      return sendError(req, res, 404, 'not_found', 'Bulunamadı');
    }
    if (!stat.isFile()) return sendError(req, res, 404, 'not_found', 'Bulunamadı');
    res.writeHead(200, {
      'Content-Type': mimeTypeFor(abs),
      'Content-Length': stat.size,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    if (method === 'HEAD') return res.end();
    const stream = fs.createReadStream(abs);
    stream.on('error', () => {
      try { res.destroy(); } catch { /* yoksay */ }
    });
    return stream.pipe(res);
  }

  const server = http.createServer((req, res) => {
    (async () => {
      let url;
      try {
        url = new URL(req.url || '/', 'http://127.0.0.1');
      } catch {
        return sendError(req, res, 400, 'invalid_path', 'Geçersiz yol');
      }
      const pathname = url.pathname;

      if (pathname === '/favicon.ico' && (req.method === 'GET' || req.method === 'HEAD')) {
        const ico = path.join(publicDir, 'favicon.ico');
        const svg = path.join(publicDir, 'favicon.svg');
        if (fs.existsSync(ico)) {
          req.url = '/favicon.ico';
          return serveStatic(req, res, '/favicon.ico');
        }
        if (fs.existsSync(svg)) return serveStatic(req, res, '/favicon.svg');
        res.writeHead(204, { 'Cache-Control': 'no-store' });
        return res.end();
      }

      if (pathname === '/api' || pathname.startsWith('/api/')) {
        return handleApi(req, res, url, pathname);
      }
      return serveStatic(req, res, pathname);
    })().catch((err) => {
      if (err instanceof vaultLib.HttpError) {
        if (!res.headersSent) sendError(req, res, err.status, err.code, err.message);
        else { try { res.end(); } catch { /* yoksay */ } }
        return;
      }
      console.error('[murekkep] beklenmeyen hata:', err);
      if (!res.headersSent) sendError(req, res, 500, 'internal_error', 'Sunucu hatası');
      else { try { res.end(); } catch { /* yoksay */ } }
    });
  });

  // Chrome'un HTTP/1.1 keep-alive havuzuyla 5sn Node.js zaman aşımı yarışını önle
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;

  server.flushActivity = () => activity.flushAll();

  server.on('close', () => {
    activity.flushAll();
    clearInterval(sseHeartbeat);
    for (const client of sseClients) {
      try { client.end(); } catch { /* yoksay */ }
    }
    sseClients.clear();
  });

  return server;
}

function parsePort(value, fallback) {
  const n = Number.parseInt(String(value ?? ''), 10);
  if (Number.isInteger(n) && n >= 0 && n <= 65535) return n;
  return fallback;
}

function startServer(options) {
  let opts = options;
  if (typeof options === 'number') opts = { port: options };
  if (!opts || typeof opts !== 'object') opts = {};
  const port = opts.port !== undefined ? parsePort(opts.port, 3000) : parsePort(process.env.PORT, 3000);
  const host = opts.host || process.env.HOST || '127.0.0.1';
  const vaultDir = opts.vaultDir || process.env.VAULT_DIR;
  const server = createApp({
    vaultDir,
    publicDir: opts.publicDir,
    activityIdleMs: opts.activityIdleMs,
    activityNow: opts.activityNow,
  });
  server.listen(port, host, () => {
    const addr = server.address();
    if (addr && typeof addr === 'object') {
      console.log(`Mürekkep çalışıyor: http://${host}:${addr.port}`);
    }
  });
  return server;
}

if (require.main === module) {
  const server = startServer();
  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    try { server.flushActivity?.(); } catch { /* yoksay */ }
    server.close(() => process.exit(0));
    if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
    setTimeout(() => process.exit(0), 1500).unref?.();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

module.exports = { createApp, startServer };
