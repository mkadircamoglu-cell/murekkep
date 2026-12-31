'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const vaultLib = require('./lib/vault');
const indexCache = require('./lib/index-cache');
const { createVaultRegistry } = require('./lib/vaults');
const { mimeTypeFor, isActiveContent, extensionOf } = require('./lib/mime');
const { fetchYouTubeInfo, YouTubeError } = require('./lib/youtube');
const { fetchLinkPreview, fallbackPreview, LinkPreviewError } = require('./lib/link-preview');
const { createActivityLogger } = require('./lib/activity');
const insights = require('./lib/vault-insights');
const { createFlashcardBridge, FlashcardBridgeError } = require('./lib/flashcard-bridge');

const MAX_JSON_SMALL = 1024 * 1024;
const MAX_JSON_NOTE = 8 * 1024 * 1024;
const MAX_UPLOAD = 25 * 1024 * 1024;
const INTERNAL_WRITE_SUPPRESS_MS = 600;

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

function streamToTempFile(req, tmpPath, limit) {
  return new Promise((resolve, reject) => {
    const clRaw = req.headers['content-length'];
    if (clRaw !== undefined && clRaw !== '') {
      const cl = Number(clRaw);
      if (Number.isFinite(cl) && cl > limit) {
        req.pause();
        reject(new vaultLib.HttpError(413, 'too_large', 'İstek gövdesi çok büyük'));
        return;
      }
    }

    fs.mkdirSync(path.dirname(tmpPath), { recursive: true });
    const ws = fs.createWriteStream(tmpPath, { flags: 'wx' });
    let total = 0;
    let settled = false;
    let cleaned = false;

    const cleanupFile = () => {
      if (cleaned) return;
      cleaned = true;
      try { fs.unlinkSync(tmpPath); } catch { /* yoksay */ }
    };

    const detach = () => {
      req.removeListener('data', onData);
      req.removeListener('end', onEnd);
      req.removeListener('aborted', onAborted);
      req.removeListener('close', onClose);
      req.removeListener('error', onReqError);
      ws.removeListener('drain', onDrain);
      ws.removeListener('error', onWsError);
      ws.removeListener('finish', onWsFinish);
    };

    const fail = (err, destroySocket = false) => {
      if (settled) return;
      settled = true;
      detach();
      // Async fs.WriteStream hatalarının (ERR_STREAM_DESTROYED vb.) süreci düşürmesini engelle.
      ws.on('error', () => {});
      req.pause();
      ws.destroy();
      cleanupFile();
      if (destroySocket && !(err && err.status === 413)) {
        try { req.destroy(); } catch { /* yoksay */ }
      }
      reject(err);
    };

    const onDrain = () => {
      if (!settled) req.resume();
    };

    const onData = (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > limit) {
        fail(new vaultLib.HttpError(413, 'too_large', 'İstek gövdesi çok büyük'), true);
        return;
      }
      if (!ws.write(chunk)) {
        req.pause();
      }
    };

    const onEnd = () => {
      if (settled) return;
      ws.end();
    };

    const onWsFinish = () => {
      if (settled) return;
      settled = true;
      detach();
      resolve({ size: total });
    };

    const onAborted = () => fail(new vaultLib.HttpError(400, 'aborted', 'İstek kesildi'));
    const onClose = () => {
      if (!settled && !req.complete) {
        fail(new vaultLib.HttpError(400, 'aborted', 'Bağlantı kapandı'));
      }
    };
    const onReqError = (err) => fail(err);
    const onWsError = (err) => fail(err);

    ws.on('drain', onDrain);
    ws.on('error', onWsError);
    ws.on('finish', onWsFinish);
    req.on('data', onData);
    req.on('end', onEnd);
    req.on('aborted', onAborted);
    req.on('close', onClose);
    req.on('error', onReqError);
  });
}

function sendFileWithRangeAndEtag(req, res, absPath, options = {}) {
  const method = req.method || 'GET';
  let stat;
  try {
    stat = fs.statSync(absPath);
  } catch {
    return false;
  }
  if (!stat.isFile()) return false;

  const total = stat.size;
  const etag = `W/"${total}-${Math.round(stat.mtimeMs)}"`;
  const headers = {
    'Content-Type': options.contentType || mimeTypeFor(absPath),
    'ETag': etag,
    'Accept-Ranges': 'bytes',
    'Cache-Control': options.cacheControl || 'no-store',
    ...(options.extraHeaders || {}),
  };

  const rangeHeader = req.headers.range;
  const hasRange = rangeHeader !== undefined && rangeHeader !== '';

  if (!hasRange && req.headers['if-none-match'] === etag) {
    res.writeHead(304, headers);
    res.end();
    return true;
  }

  if (hasRange) {
    const raw = String(rangeHeader).trim();
    const m = raw.match(/^bytes=(\d*)-(\d*)$/i);
    if (!m || (m[1] === '' && m[2] === '')) {
      res.writeHead(416, { ...headers, 'Content-Range': `bytes */${total}` });
      res.end();
      return true;
    }
    let start;
    let end;
    if (m[1] === '') {
      const suffix = Number(m[2]);
      if (!Number.isFinite(suffix) || suffix <= 0 || total === 0) {
        res.writeHead(416, { ...headers, 'Content-Range': `bytes */${total}` });
        res.end();
        return true;
      }
      start = Math.max(0, total - suffix);
      end = total - 1;
    } else {
      start = Number(m[1]);
      end = m[2] === '' ? total - 1 : Math.min(total - 1, Number(m[2]));
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= total) {
      res.writeHead(416, { ...headers, 'Content-Range': `bytes */${total}` });
      res.end();
      return true;
    }
    res.writeHead(206, {
      ...headers,
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Content-Length': end - start + 1,
    });
    if (method === 'HEAD') {
      res.end();
      return true;
    }
    const stream = fs.createReadStream(absPath, { start, end });
    stream.on('error', () => { try { res.destroy(); } catch { /* yoksay */ } });
    stream.pipe(res);
    return true;
  }

  res.writeHead(200, { ...headers, 'Content-Length': total });
  if (method === 'HEAD') {
    res.end();
    return true;
  }
  const stream = fs.createReadStream(absPath);
  stream.on('error', () => { try { res.destroy(); } catch { /* yoksay */ } });
  stream.pipe(res);
  return true;
}

function assertJsonContentType(req) {
  const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (ct !== 'application/json') {
    throw new vaultLib.HttpError(415, 'unsupported_media_type', 'Content-Type: application/json gerekli');
  }
}

const LOCAL_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function isLoopbackHost(host) {
  if (host === undefined || host === null || host === '') return true;
  return LOCAL_HOSTNAMES.has(String(host).trim().toLowerCase());
}

// DNS Rebinding koruması: sunucu loopback adresinde dinlerken yalnızca yerel
// Host başlıkları kabul edilir (0.0.0.0 gibi açık host verildiğinde kapatılır).
function assertAllowedHost(req) {
  const hostHeader = req.headers.host;
  if (hostHeader === undefined || hostHeader === '') return;
  let h;
  try {
    h = new URL(`http://${String(hostHeader).trim()}`);
  } catch {
    throw new vaultLib.HttpError(403, 'forbidden_host', 'Geçersiz Host başlığı');
  }
  if (h.username || h.password || h.pathname !== '/' || h.search || h.hash) {
    throw new vaultLib.HttpError(403, 'forbidden_host', 'Geçersiz Host başlığı');
  }
  if (!LOCAL_HOSTNAMES.has(h.hostname.toLowerCase())) {
    throw new vaultLib.HttpError(403, 'forbidden_host', 'Yabancı Host başlığı reddedildi');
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
  let hostName = '';
  let hostPort = '';
  try {
    const h = new URL(`http://${hostHeader}`);
    hostName = h.hostname.toLowerCase();
    hostPort = h.port;
  } catch { /* host başlığı bozuksa aşağıdaki denetim reddeder */ }
  const originPort = u.port || (u.protocol === 'https:' ? '443' : '80');
  const effectiveHostPort = hostPort || '80';
  if (
    LOCAL_HOSTNAMES.has(u.hostname.toLowerCase()) &&
    LOCAL_HOSTNAMES.has(hostName) &&
    originPort === effectiveHostPort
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
  const enforceLoopbackHost = isLoopbackHost(opts.host);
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
  const snapshotMinIntervalMs = Number.isFinite(opts.snapshotMinIntervalMs) && opts.snapshotMinIntervalMs >= 0
    ? opts.snapshotMinIntervalMs
    : insights.DEFAULT_SNAPSHOT_MIN_INTERVAL_MS;
  const flashcardBridge = opts.flashcardBridge || createFlashcardBridge({
    ...(opts.flashcardOptions && typeof opts.flashcardOptions === 'object' ? opts.flashcardOptions : {}),
    getVaultDir: () => registry.getActiveVaultDir(),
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

  // Kendi yazma mutasyonlarımızı 600 ms bastırarak sahte external:true olaylarını engelle.
  const internalWrites = new Map();
  const watchedVaults = new Set();

  function markInternalWrite(targetVaultDir, relPath) {
    if (!targetVaultDir || !relPath) return;
    const now = Date.now();
    if (internalWrites.size > 64) {
      for (const [k, ts] of internalWrites) {
        if (now - ts >= INTERNAL_WRITE_SUPPRESS_MS) internalWrites.delete(k);
      }
    }
    const resolved = path.resolve(targetVaultDir);
    const normRel = String(relPath).replace(/\\/g, '/');
    internalWrites.set(`${resolved}\0${normRel}`, now);
  }

  function isInternalWrite(targetVaultDir, relPath) {
    const resolved = path.resolve(targetVaultDir);
    const now = Date.now();
    const wildKey = `${resolved}\0*`;
    const wildTs = internalWrites.get(wildKey);
    if (wildTs !== undefined) {
      if (now - wildTs < INTERNAL_WRITE_SUPPRESS_MS) return true;
      internalWrites.delete(wildKey);
    }
    if (!relPath) return false;
    const normRel = String(relPath).replace(/\\/g, '/');
    const exactKey = `${resolved}\0${normRel}`;
    const exactTs = internalWrites.get(exactKey);
    if (exactTs !== undefined) {
      if (now - exactTs < INTERNAL_WRITE_SUPPRESS_MS) return true;
      internalWrites.delete(exactKey);
    }
    return false;
  }

  function ensureWatcher(targetVaultDir) {
    if (!targetVaultDir) return;
    const resolved = path.resolve(targetVaultDir);
    const isNew = !watchedVaults.has(resolved);
    if (isNew) {
      try { indexCache.refresh(resolved); } catch { /* yoksay */ }
    }
    const watcher = indexCache.watchVault(resolved, (event) => {
      if (resolved !== path.resolve(registry.getActiveVaultDir())) return;
      if (event.type === 'note') {
        if (isInternalWrite(resolved, event.path)) return;
        broadcast({ type: 'note', path: event.path, external: true, time: Date.now() });
        return;
      }
      if (event.type === 'tree') {
        if (event.unknown) {
          if (isInternalWrite(resolved, '*')) return;
          broadcast({ type: 'tree', external: true, time: Date.now() });
          return;
        }
        const paths = Array.isArray(event.paths) ? event.paths : (event.path ? [event.path] : []);
        const externalPaths = paths.filter((p) => !isInternalWrite(resolved, p));
        if (!externalPaths.length) return;
        const payload = { type: 'tree', external: true, time: Date.now() };
        if (externalPaths.length === 1) payload.path = externalPaths[0];
        broadcast(payload);
      }
    });
    if (watcher) {
      watchedVaults.add(resolved);
    }
  }

  function switchWatchedVault(prevVaultDir, nextVaultDir) {
    const prevResolved = prevVaultDir ? path.resolve(prevVaultDir) : '';
    const nextResolved = nextVaultDir ? path.resolve(nextVaultDir) : '';
    if (prevResolved && prevResolved !== nextResolved) {
      indexCache.closeWatcher(prevResolved);
      watchedVaults.delete(prevResolved);
    }
    if (nextResolved) {
      ensureWatcher(nextResolved);
    }
  }

  ensureWatcher(registry.getActiveVaultDir());

  async function handleApi(req, res, url, pathname) {
    const vaultDir = registry.getActiveVaultDir();
    ensureWatcher(vaultDir);
    const method = req.method || 'GET';
    const isRead = method === 'GET' || method === 'HEAD';
    const clientId = String(req.headers['x-client-id'] || '').slice(0, 64);

    // Mutasyonlarda merkezi yerel CSRF denetimi (Origin yoksa CLI/curl serbest).
    if (!isRead) {
      if (String(req.headers['sec-fetch-site'] || '').trim().toLowerCase() === 'cross-site') {
        throw new vaultLib.HttpError(403, 'forbidden_origin', 'Siteler arası istek reddedildi');
      }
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
        switchWatchedVault(vaultDir, registry.getActiveVaultDir());
        broadcast({ type: 'vault', activeId: next.activeId, clientId, time: Date.now() });
        return sendJson(req, res, 201, { ok: true, ...next });
      }
      if (method === 'DELETE') {
        const id = url.searchParams.get('id');
        if (!id) return sendError(req, res, 400, 'invalid_id', 'id parametresi gerekli');
        activity.flushVault(vaultDir);
        const next = registry.removeVault(id);
        switchWatchedVault(vaultDir, registry.getActiveVaultDir());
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
      switchWatchedVault(vaultDir, registry.getActiveVaultDir());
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
        const ext = extensionOf(found.fileName);
        const extraHeaders = { 'X-Content-Type-Options': 'nosniff' };
        if (ext === '.svg') {
          extraHeaders['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'";
        }
        const sent = sendFileWithRangeAndEtag(req, res, found.absPath, {
          contentType: mimeTypeFor(found.fileName),
          extraHeaders,
          cacheControl: 'no-cache',
        });
        if (!sent) return sendError(req, res, 404, 'not_found', 'Özel arka plan yok');
        return undefined;
      }
      if (method === 'POST') {
        assertUploadContentType(req);
        const name = url.searchParams.get('name') || 'bg.png';
        const tmpPath = registry.prepareBgTempPath();
        let size = 0;
        try {
          const streamed = await streamToTempFile(req, tmpPath, MAX_UPLOAD);
          size = streamed.size;
        } catch (err) {
          try { fs.unlinkSync(tmpPath); } catch { /* yoksay */ }
          throw err;
        }
        const result = registry.saveGlobalBgImageFromFile(name, tmpPath, size);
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
        markInternalWrite(vaultDir, note.path);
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
        markInternalWrite(vaultDir, body.path);
        const note = vaultLib.updateNote(vaultDir, body.path, body.content, { baseMtime: body.baseMtime });
        markInternalWrite(vaultDir, note.path);
        if (typeof prevContent === 'string' && prevContent !== note.content) {
          try {
            insights.maybeCreateSnapshot(vaultDir, note.path, prevContent, note.content, {
              minIntervalMs: snapshotMinIntervalMs,
            });
          } catch (err) {
            console.error('[murekkep:snapshot] yazma hatası:', err?.message || err);
          }
        }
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
        markInternalWrite(vaultDir, p);
        const result = vaultLib.deleteNote(vaultDir, p);
        markInternalWrite(vaultDir, result.path);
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
      markInternalWrite(vaultDir, body.path);
      const result = vaultLib.renameNote(vaultDir, body.path, body.title);
      markInternalWrite(vaultDir, result.note?.path);
      if (result.updatedLinks > 0) markInternalWrite(vaultDir, '*');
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
        markInternalWrite(vaultDir, folder.path);
        broadcast({ type: 'tree', clientId, time: Date.now() });
        return sendJson(req, res, 201, { ok: true, folder });
      }
      if (method === 'DELETE') {
        const p = url.searchParams.get('path');
        if (!p) return sendError(req, res, 400, 'invalid_folder', 'path parametresi gerekli');
        activity.flushVault(vaultDir);
        markInternalWrite(vaultDir, '*');
        const result = vaultLib.deleteFolder(vaultDir, p);
        markInternalWrite(vaultDir, '*');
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
      markInternalWrite(vaultDir, '*');
      const result = vaultLib.renameFolder(vaultDir, body.path, body.name);
      markInternalWrite(vaultDir, '*');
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
      markInternalWrite(vaultDir, body.path);
      const result = vaultLib.moveNote(vaultDir, body.path, destFolder);
      markInternalWrite(vaultDir, result.note?.path);
      if (result.updatedLinks > 0) markInternalWrite(vaultDir, '*');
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
      markInternalWrite(vaultDir, '*');
      const result = vaultLib.restoreTrash(vaultDir, body.name);
      markInternalWrite(vaultDir, result.kind === 'folder' ? '*' : result.targetPath);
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
      const { tmpPath } = vaultLib.prepareUploadTempPath(vaultDir, name);
      let size = 0;
      try {
        const streamed = await streamToTempFile(req, tmpPath, MAX_UPLOAD);
        size = streamed.size;
      } catch (err) {
        try { fs.unlinkSync(tmpPath); } catch { /* yoksay */ }
        throw err;
      }
      const dedupe = url.searchParams.get('dedupe') === '1';
      const asset = vaultLib.saveUploadFromFile(vaultDir, name, tmpPath, size, { dedupe });
      return sendJson(req, res, asset.deduped ? 200 : 201, { ok: true, asset });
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
        const { tmpPath } = vaultLib.prepareAssetUpdateTempPath(vaultDir, decoded);
        let size = 0;
        try {
          const streamed = await streamToTempFile(req, tmpPath, MAX_UPLOAD);
          size = streamed.size;
        } catch (err) {
          try { fs.unlinkSync(tmpPath); } catch { /* yoksay */ }
          throw err;
        }
        const asset = vaultLib.updateAssetFromFile(vaultDir, decoded, tmpPath, size);
        broadcast({ type: 'asset', name: asset.name, mtime: asset.mtime, clientId, time: Date.now() });
        return sendJson(req, res, 200, { ok: true, asset });
      }
      if (method === 'DELETE') {
        const result = vaultLib.deleteAsset(vaultDir, decoded);
        broadcast({ type: 'asset', deleted: true, name: result.name, clientId, time: Date.now() });
        return sendJson(req, res, 200, { ok: true, ...result });
      }
      if (!isRead) return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const abs = vaultLib.resolveAssetPath(vaultDir, decoded);
      const ext = extensionOf(decoded);
      const extraHeaders = { 'X-Content-Type-Options': 'nosniff' };
      const isSvg = ext === '.svg';
      if (isSvg || isActiveContent(decoded)) {
        extraHeaders['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'";
      }
      if (isActiveContent(decoded)) {
        const asciiFallback = decoded.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '') || 'download';
        extraHeaders['Content-Disposition'] = `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(decoded)}`;
      }
      // SVG görsel olarak da yükleneceği için attachment verilmez;
      // CSP + nosniff onu gezinme bağlamında güvenli tutar.
      const sent = sendFileWithRangeAndEtag(req, res, abs, {
        contentType: mimeTypeFor(decoded),
        extraHeaders,
        cacheControl: 'no-cache',
      });
      if (!sent) return sendError(req, res, 404, 'not_found', 'Ek bulunamadı');
      return undefined;
    }

    if (pathname === '/api/audio') {
      if (isRead) {
        return sendJson(req, res, 200, { ok: true, audio: vaultLib.listAudioFiles(vaultDir) });
      }
      if (method === 'DELETE') {
        const p = url.searchParams.get('path');
        if (!p) return sendError(req, res, 400, 'invalid_path', 'path parametresi gerekli');
        markInternalWrite(vaultDir, p);
        const result = vaultLib.deleteAudioFile(vaultDir, p);
        markInternalWrite(vaultDir, result.path);
        broadcast({ type: 'audio', deleted: true, path: result.path, clientId, time: Date.now() });
        return sendJson(req, res, 200, { ok: true, ...result });
      }
      if (method !== 'POST') return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const name = url.searchParams.get('name');
      const folder = url.searchParams.get('folder') || '';
      const replacePath = url.searchParams.get('replace') || '';
      if (!name) return sendError(req, res, 400, 'invalid_name', 'name parametresi gerekli');
      assertUploadContentType(req);
      const { tmpPath } = vaultLib.prepareAudioTempPath(vaultDir, { name, folder });
      let size = 0;
      try {
        const streamed = await streamToTempFile(req, tmpPath, MAX_UPLOAD);
        size = streamed.size;
      } catch (err) {
        try { fs.unlinkSync(tmpPath); } catch { /* yoksay */ }
        throw err;
      }
      if (replacePath) markInternalWrite(vaultDir, replacePath);
      const audio = vaultLib.saveAudioFromFile(vaultDir, { name, folder, tmpPath, size, replacePath });
      if (audio.replacedPath) markInternalWrite(vaultDir, audio.replacedPath);
      markInternalWrite(vaultDir, audio.path);
      broadcast({ type: 'audio', path: audio.path, clientId, time: Date.now() });
      return sendJson(req, res, 201, { ok: true, audio });
    }

    if (pathname === '/api/audio/file') {
      if (!isRead) return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const target = url.searchParams.get('path') || '';
      const from = url.searchParams.get('from') || '';
      const resolved = vaultLib.resolveAudioPath(vaultDir, target, from);
      const sent = sendFileWithRangeAndEtag(req, res, resolved.absPath, {
        contentType: mimeTypeFor(resolved.name),
        extraHeaders: { 'X-Content-Type-Options': 'nosniff' },
        cacheControl: 'no-cache',
      });
      if (!sent) return sendError(req, res, 404, 'not_found', 'Ses dosyası bulunamadı');
      return undefined;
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
        markInternalWrite(vaultDir, canvas.path);
        broadcast({ type: 'tree', path: canvas.path, clientId, time: Date.now() });
        return sendJson(req, res, 201, { ok: true, canvas });
      }
      if (method === 'PUT') {
        const body = await readJsonBody(req, MAX_JSON_NOTE);
        if (typeof body.path !== 'string' || !body.path) {
          return sendError(req, res, 400, 'invalid_path', 'path gerekli');
        }
        markInternalWrite(vaultDir, body.path);
        const canvas = vaultLib.updateCanvas(vaultDir, body.path, body.data, { baseMtime: body.baseMtime });
        markInternalWrite(vaultDir, canvas.path);
        broadcast({ type: 'canvas', path: canvas.path, mtime: canvas.mtime, clientId, time: Date.now() });
        return sendJson(req, res, 200, { ok: true, canvas });
      }
      if (method === 'DELETE') {
        const p = url.searchParams.get('path');
        if (!p) return sendError(req, res, 400, 'invalid_path', 'path parametresi gerekli');
        markInternalWrite(vaultDir, p);
        const result = vaultLib.deleteCanvas(vaultDir, p);
        markInternalWrite(vaultDir, result.path);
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
      markInternalWrite(vaultDir, body.path);
      const result = vaultLib.renameCanvas(vaultDir, body.path, body.title);
      markInternalWrite(vaultDir, result.canvas?.path);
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
      markInternalWrite(vaultDir, '*');
      const result = vaultLib.openOrCreateJournal(vaultDir, {
        date: body.date,
        folder: body.folder,
        template: body.template,
      });
      if (result.note?.path) markInternalWrite(vaultDir, result.note.path);
      if (result.archivedCount > 0) markInternalWrite(vaultDir, '*');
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
        markInternalWrite(vaultDir, '*');
        const result = vaultLib.addJournalTomorrowItems(vaultDir, {
          date: body.date,
          folder: folderName,
          text: body.text,
          kind: body.kind,
          items: body.items,
          dedupe: body.dedupe,
        });
        markInternalWrite(vaultDir, result.note.path);
        if (result.archivedCount > 0) markInternalWrite(vaultDir, '*');
        if (result.created) {
          activity.recordNoteCreated(vaultDir, result.note.path, result.note.content);
          broadcast({ type: 'tree', path: result.note.path, clientId, time: Date.now() });
        } else if (result.archivedCount > 0) {
          broadcast({ type: 'tree', path: result.note.path, clientId, time: Date.now() });
        }
        if (!result.created && result.addedCount > 0) {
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
        markInternalWrite(vaultDir, result.note.path);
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
        markInternalWrite(vaultDir, result.note.path);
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
        const ink = vaultLib.writeNoteInk(vaultDir, body.path, body, { baseMtime: body.baseMtime });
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

    if (pathname === '/api/zincir/bg') {
      const zincirDir = path.join(vaultDir, '.murekkep');
      const allowedExts = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/avif': '.avif' };
      const findBg = () => {
        try {
          if (!fs.existsSync(zincirDir)) return null;
          for (const ext of Object.values(allowedExts)) {
            const p = path.join(zincirDir, `zincir-bg${ext}`);
            if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
          }
        } catch { /* yoksay */ }
        return null;
      };
      const removeAllBgs = () => {
        for (const ext of Object.values(allowedExts)) {
          const p = path.join(zincirDir, `zincir-bg${ext}`);
          try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch { /* yoksay */ }
        }
      };

      if (isRead) {
        const bgPath = findBg();
        if (!bgPath) return sendError(req, res, 404, 'not_found', 'Arka plan görseli yok');
        const sent = sendFileWithRangeAndEtag(req, res, bgPath, {
          contentType: mimeTypeFor(bgPath),
          extraHeaders: { 'X-Content-Type-Options': 'nosniff' },
          cacheControl: 'no-cache',
        });
        if (!sent) return sendError(req, res, 404, 'not_found', 'Arka plan görseli yok');
        return undefined;
      }
      if (method === 'DELETE') {
        removeAllBgs();
        markInternalWrite(vaultDir, '*');
        broadcast({ type: 'zincir', clientId, time: Date.now() });
        return sendJson(req, res, 200, { ok: true, hasBgImage: false });
      }
      if (method === 'POST') {
        const body = await readJsonBody(req, 12 * 1024 * 1024);
        const dataUrl = typeof body?.dataUrl === 'string' ? body.dataUrl : '';
        const m = dataUrl.match(/^data:(image\/(?:png|jpeg|webp|avif));base64,([A-Za-z0-9+/=\s]+)$/);
        if (!m) return sendError(req, res, 400, 'invalid_image', 'Desteklenen görsel formatı: PNG, JPG, WEBP, AVIF');
        const ext = allowedExts[m[1]];
        const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
        if (!buf.length || buf.length > 8 * 1024 * 1024) {
          return sendError(req, res, 413, 'payload_too_large', 'Görsel en fazla 8 MB olabilir');
        }
        fs.mkdirSync(zincirDir, { recursive: true });
        removeAllBgs();
        const dst = path.join(zincirDir, `zincir-bg${ext}`);
        const tmp = `${dst}.${process.pid}.${Date.now()}.tmp`;
        fs.writeFileSync(tmp, buf);
        fs.renameSync(tmp, dst);
        markInternalWrite(vaultDir, '*');
        broadcast({ type: 'zincir', clientId, time: Date.now() });
        return sendJson(req, res, 200, { ok: true, hasBgImage: true, bgVersion: Date.now() });
      }
      return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
    }

    if (pathname === '/api/zincir') {
      const { prefs } = registry.readMergedPrefs(vaultDir);
      const zincirDir = path.join(vaultDir, '.murekkep');
      const zincirFile = path.join(zincirDir, 'zinciri-kirma-2027.json');
      const defaultAppearance = {
        preset: 'murekkep',
        customColor: '#0e1411',
        showLegend: false,
        bgDim: 45,
      };
      const defaultState = {
        version: 1,
        year: 2027,
        layout: 'sonsuzluk',
        goalText: '',
        yearName: '',
        appearance: { ...defaultAppearance },
        days: {},
        updatedAt: null,
      };
      const sanitizeAppearance = (raw, fallback) => {
        const base = fallback || defaultAppearance;
        const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
        const validPresets = ['murekkep', 'abanoz', 'kagit', 'krem', 'custom', 'image'];
        const preset = validPresets.includes(src.preset) ? src.preset : base.preset;
        const customColor = typeof src.customColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(src.customColor)
          ? src.customColor
          : base.customColor;
        const showLegend = typeof src.showLegend === 'boolean' ? src.showLegend : base.showLegend;
        const dimNum = Number(src.bgDim);
        const bgDim = Number.isFinite(dimNum) ? Math.max(0, Math.min(85, Math.round(dimNum))) : base.bgDim;
        return { preset, customColor, showLegend, bgDim };
      };
      const getBgMeta = () => {
        for (const ext of ['.png', '.jpg', '.webp', '.avif']) {
          const p = path.join(zincirDir, `zincir-bg${ext}`);
          try {
            if (fs.existsSync(p)) {
              const st = fs.statSync(p);
              if (st.isFile()) return { hasBgImage: true, bgVersion: Math.floor(st.mtimeMs) };
            }
          } catch { /* yoksay */ }
        }
        return { hasBgImage: false, bgVersion: 0 };
      };
      const readZincirState = () => {
        try {
          if (fs.existsSync(zincirFile)) {
            const parsed = JSON.parse(fs.readFileSync(zincirFile, 'utf8'));
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              const cleanDays = {};
              if (parsed.days && typeof parsed.days === 'object' && !Array.isArray(parsed.days)) {
                for (const [k, v] of Object.entries(parsed.days)) {
                  if (/^\d{4}-\d{2}-\d{2}$/.test(k) && v && (v === true || v.done === true)) {
                    cleanDays[k] = {
                      done: true,
                      updatedAt: typeof v === 'object' && typeof v.updatedAt === 'string' ? v.updatedAt : null,
                    };
                  }
                }
              }
              return {
                version: 1,
                year: 2027,
                layout: 'sonsuzluk',
                goalText: typeof parsed.goalText === 'string' ? parsed.goalText : defaultState.goalText,
                yearName: typeof parsed.yearName === 'string' ? parsed.yearName : defaultState.yearName,
                appearance: sanitizeAppearance(parsed.appearance, defaultAppearance),
                days: cleanDays,
                updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
              };
            }
          }
        } catch {
          /* bozuk veya okunamayan dosya -> varsayılan */
        }
        return { ...defaultState, appearance: { ...defaultAppearance }, days: {} };
      };

      const today = vaultLib.localDateKey(new Date());
      const entries = vaultLib.listJournalEntries(vaultDir, prefs.journal.folder, today);
      const journalMap = {};
      for (const e of entries) {
        if (e && e.date && e.path) journalMap[e.date] = e.path;
      }
      const bgMeta = getBgMeta();

      if (isRead) {
        return sendJson(req, res, 200, {
          ok: true,
          state: readZincirState(),
          today,
          journalFolder: prefs.journal.folder,
          journalMap,
          ...bgMeta,
        });
      }
      if (method === 'PUT' || method === 'POST') {
        const body = await readJsonBody(req, MAX_JSON_SMALL);
        const prev = readZincirState();
        const nextDays = {};
        const srcDays = body && typeof body.days === 'object' && body.days && !Array.isArray(body.days)
          ? body.days
          : prev.days;
        for (const [k, v] of Object.entries(srcDays)) {
          if (/^\d{4}-\d{2}-\d{2}$/.test(k) && v && (v === true || v.done === true)) {
            nextDays[k] = {
              done: true,
              updatedAt: typeof v === 'object' && typeof v.updatedAt === 'string' ? v.updatedAt : new Date().toISOString(),
            };
          }
        }
        const next = {
          version: 1,
          year: 2027,
          layout: 'sonsuzluk',
          goalText: typeof body?.goalText === 'string' ? body.goalText.slice(0, 200) : prev.goalText,
          yearName: typeof body?.yearName === 'string' ? body.yearName.slice(0, 80) : prev.yearName,
          appearance: sanitizeAppearance(body?.appearance, prev.appearance),
          days: nextDays,
          updatedAt: new Date().toISOString(),
        };
        fs.mkdirSync(zincirDir, { recursive: true });
        const tmpFile = `${zincirFile}.${process.pid}.${Date.now()}.tmp`;
        fs.writeFileSync(tmpFile, JSON.stringify(next, null, 2) + '\n', 'utf8');
        fs.renameSync(tmpFile, zincirFile);
        markInternalWrite(vaultDir, '*');
        broadcast({ type: 'zincir', clientId, time: Date.now() });
        return sendJson(req, res, 200, {
          ok: true,
          state: next,
          today,
          journalFolder: prefs.journal.folder,
          journalMap,
          ...bgMeta,
        });
      }
      return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
    }

    if (pathname === '/api/activity') {
      if (!isRead) return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const daysParam = url.searchParams.get('days');
      const summary = insights.getActivitySummary(vaultDir, {
        days: daysParam !== null ? daysParam : undefined,
        now: typeof opts.activityNow === 'function' ? opts.activityNow() : undefined,
      });
      return sendJson(req, res, 200, { ok: true, ...summary });
    }

    if (pathname === '/api/todos') {
      if (!isRead) return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const ip = url.searchParams.get('includePrivate');
      const idn = url.searchParams.get('includeDone');
      const todos = insights.listVaultTodos(vaultDir, {
        includePrivate: ip === '1' || ip === 'true',
        includeDone: idn === '1' || idn === 'true',
      });
      return sendJson(req, res, 200, { ok: true, todos, total: todos.length });
    }

    if (pathname === '/api/todos/toggle') {
      if (method !== 'POST') return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const body = await readJsonBody(req, MAX_JSON_SMALL);
      if (typeof body.path !== 'string' || !body.path) {
        return sendError(req, res, 400, 'invalid_path', 'path gerekli');
      }
      markInternalWrite(vaultDir, body.path);
      const result = insights.toggleVaultTodo(vaultDir, {
        path: body.path,
        lineIndex: body.lineIndex,
        text: body.text,
        checked: body.checked,
      });
      markInternalWrite(vaultDir, result.note.path);
      if (result.changed) {
        activity.recordNoteEdit(vaultDir, result.note.path, result.previousContent, result.note.content, { immediateFlush: true });
        const inlineContent = result.note.content.length < 250000 ? result.note.content : undefined;
        broadcast({
          type: 'note',
          path: result.note.path,
          title: result.note.title,
          mtime: result.note.mtime,
          content: inlineContent,
          clientId,
          time: Date.now(),
        });
      }
      return sendJson(req, res, 200, {
        ok: true,
        note: result.note,
        todo: {
          path: result.note.path,
          lineIndex: result.lineIndex,
          text: result.text,
          checked: result.checked,
        },
      });
    }

    if (pathname === '/api/audit') {
      if (!isRead) return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const report = insights.auditVault(vaultDir);
      return sendJson(req, res, 200, { ok: true, ...report });
    }

    if (pathname === '/api/history') {
      if (!isRead) return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const p = url.searchParams.get('path');
      if (!p) return sendError(req, res, 400, 'invalid_path', 'path parametresi gerekli');
      const id = url.searchParams.get('id');
      if (id !== null && id !== '') {
        const snapshot = insights.readSnapshot(vaultDir, p, id);
        return sendJson(req, res, 200, { ok: true, snapshot });
      }
      const snapshots = insights.listSnapshots(vaultDir, p);
      return sendJson(req, res, 200, { ok: true, snapshots });
    }

    if (pathname === '/api/history/restore') {
      if (method !== 'POST') return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const body = await readJsonBody(req, MAX_JSON_SMALL);
      if (typeof body.path !== 'string' || !body.path) {
        return sendError(req, res, 400, 'invalid_path', 'path gerekli');
      }
      if (typeof body.id !== 'string' || !body.id.trim()) {
        return sendError(req, res, 400, 'invalid_snapshot_id', 'id gerekli');
      }
      markInternalWrite(vaultDir, body.path);
      const result = insights.restoreSnapshot(vaultDir, body.path, body.id);
      markInternalWrite(vaultDir, result.note.path);
      if (result.changed) {
        activity.recordNoteEdit(vaultDir, result.note.path, result.previousContent, result.note.content, { immediateFlush: true });
        const inlineContent = result.note.content.length < 250000 ? result.note.content : undefined;
        broadcast({
          type: 'note',
          path: result.note.path,
          title: result.note.title,
          mtime: result.note.mtime,
          content: inlineContent,
          clientId,
          time: Date.now(),
        });
      }
      return sendJson(req, res, 200, { ok: true, note: result.note, restoredId: result.restoredId });
    }

    if (pathname === '/api/flashcard/status') {
      if (!isRead) return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const status = await flashcardBridge.getStatus();
      return sendJson(req, res, 200, { ok: true, ...status });
    }

    if (pathname === '/api/flashcard/summary') {
      if (!isRead) return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const deck = url.searchParams.get('deck') || undefined;
      const cardType = url.searchParams.get('cardType') || url.searchParams.get('card_type') || undefined;
      const summary = await flashcardBridge.getSummary({ deck, cardType });
      return sendJson(req, res, 200, { ok: true, summary });
    }

    if (pathname === '/api/flashcard/next') {
      if (!isRead) return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const deck = url.searchParams.get('deck') || undefined;
      const cardType = url.searchParams.get('cardType') || url.searchParams.get('card_type') || undefined;
      const extraRaw = url.searchParams.get('allowExtraNew') ?? url.searchParams.get('allow_extra_new');
      const allowExtraNew = extraRaw === '1' || extraRaw === 'true';
      const result = await flashcardBridge.getNextCard({ deck, cardType, allowExtraNew });
      const payload = result && typeof result === 'object' && !Array.isArray(result)
        ? { ...result, ok: true }
        : { ok: true, card: null };
      return sendJson(req, res, 200, payload);
    }

    if (pathname === '/api/flashcard/review') {
      if (method !== 'POST') return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const body = await readJsonBody(req, MAX_JSON_SMALL);
      const result = await flashcardBridge.submitReview({
        cardId: body.cardId ?? body.card_id,
        rating: body.rating,
        durationMs: body.durationMs ?? body.duration_ms,
      });
      const payload = result && typeof result === 'object' && !Array.isArray(result)
        ? { ...result, ok: true }
        : { ok: true, result };
      return sendJson(req, res, 200, payload);
    }

    if (pathname === '/api/flashcard/decks') {
      if (!isRead) return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const decks = await flashcardBridge.listDecks();
      return sendJson(req, res, 200, { ok: true, decks });
    }

    if (pathname === '/api/flashcard/cards') {
      if (!isRead) return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const status = url.searchParams.get('status') || 'all';
      const cardType = url.searchParams.get('cardType') || url.searchParams.get('card_type') || 'all';
      const deck = url.searchParams.get('deck') || 'all';
      const q = url.searchParams.get('q') || '';
      const limitRaw = url.searchParams.get('limit');
      const limit = limitRaw ? Number(limitRaw) : 200;
      const cards = await flashcardBridge.listCards({ status, cardType, deck, q, limit });
      return sendJson(req, res, 200, { ok: true, cards });
    }

    if (pathname === '/api/flashcard/card') {
      if (method !== 'POST') return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const body = await readJsonBody(req, MAX_JSON_SMALL);
      const card = await flashcardBridge.createCard(body);
      return sendJson(req, res, 201, { ok: true, card });
    }

    if (pathname.startsWith('/api/flashcard/card/')) {
      const rest = pathname.slice('/api/flashcard/card/'.length);
      const parts = rest.split('/').filter(Boolean);
      if (!parts.length || parts.length > 2) {
        return sendError(req, res, 400, 'invalid_card_id', 'Geçersiz kart yolu');
      }
      let cardId;
      try {
        cardId = decodeURIComponent(parts[0]);
      } catch {
        return sendError(req, res, 400, 'invalid_card_id', 'Geçersiz kart kimliği');
      }
      if (parts.length === 2 && parts[1] === 'status') {
        if (method !== 'POST') return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
        const body = await readJsonBody(req, MAX_JSON_SMALL);
        const card = await flashcardBridge.setCardStatus(cardId, body.status);
        return sendJson(req, res, 200, { ok: true, card });
      }
      if (parts.length === 1) {
        if (isRead) {
          const card = await flashcardBridge.getCard(cardId);
          return sendJson(req, res, 200, { ok: true, card });
        }
        if (method === 'PATCH' || method === 'PUT') {
          const body = await readJsonBody(req, MAX_JSON_SMALL);
          const card = await flashcardBridge.updateCard(cardId, body);
          return sendJson(req, res, 200, { ok: true, card });
        }
        if (method === 'DELETE') {
          const result = await flashcardBridge.deleteCard(cardId);
          return sendJson(req, res, 200, { ok: true, ...result });
        }
        return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      }
      return sendError(req, res, 404, 'not_found', 'API ucu bulunamadı');
    }

    if (pathname === '/api/flashcard/tts') {
      if (method !== 'POST') return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const body = await readJsonBody(req, MAX_JSON_SMALL);
      const result = await flashcardBridge.synthesizeTts({
        text: body.text,
        voice: body.voice,
        speed: body.speed,
      });
      const payload = result && typeof result === 'object' && !Array.isArray(result)
        ? { ...result, ok: true }
        : { ok: true, result };
      return sendJson(req, res, 200, payload);
    }

    if (pathname === '/api/flashcard/digest') {
      if (!isRead) return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const daysParam = url.searchParams.get('days');
      const digest = await flashcardBridge.getDigest({
        days: daysParam !== null && daysParam !== '' ? Number(daysParam) : 7,
      });
      return sendJson(req, res, 200, { ok: true, digest });
    }

    if (pathname.startsWith('/api/flashcard/media/')) {
      if (!isRead) return sendError(req, res, 405, 'method_not_allowed', 'Yöntem desteklenmiyor');
      const rest = pathname.slice('/api/flashcard/media/'.length);
      const parts = rest.split('/');
      if (parts.length !== 2 || !parts[0] || !parts[1]) {
        return sendError(req, res, 400, 'invalid_path', 'Geçersiz medya yolu');
      }
      const kind = parts[0];
      if (kind !== 'audio' && kind !== 'images') {
        return sendError(req, res, 400, 'invalid_path', 'Geçersiz medya türü');
      }
      let filename;
      try {
        filename = decodeURIComponent(parts[1]);
      } catch {
        return sendError(req, res, 400, 'invalid_path', 'Geçersiz medya dosya adı');
      }
      const media = await flashcardBridge.resolveMediaFile(kind, filename);
      const sent = sendFileWithRangeAndEtag(req, res, media.absPath, {
        contentType: media.contentType || mimeTypeFor(filename),
        extraHeaders: { 'X-Content-Type-Options': 'nosniff' },
        cacheControl: 'private, max-age=3600',
      });
      if (!sent) return sendError(req, res, 404, 'not_found', 'Medya dosyası bulunamadı');
      return undefined;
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
    let realPublic;
    let realAbs;
    try {
      realPublic = fs.realpathSync(publicDir);
      realAbs = fs.realpathSync(abs);
    } catch {
      return sendError(req, res, 404, 'not_found', 'Bulunamadı');
    }
    if (!isInside(realPublic, realAbs) || realAbs === realPublic) {
      return sendError(req, res, 400, 'invalid_path', 'Geçersiz yol');
    }
    const extraHeaders = { 'X-Content-Type-Options': 'nosniff' };
    const isIndex = rel.toLowerCase() === 'index.html' || path.basename(realAbs).toLowerCase() === 'index.html';
    const ext = extensionOf(realAbs);
    const isZincirAsset = path.basename(realAbs).toLowerCase().startsWith('zincir');
    let cacheControl = 'no-cache';
    if (isIndex) {
      extraHeaders['X-Frame-Options'] = 'DENY';
      extraHeaders['Referrer-Policy'] = 'no-referrer';
      cacheControl = 'no-cache';
    } else if (isZincirAsset) {
      cacheControl = 'no-cache';
    } else if (['.woff2', '.woff', '.ttf', '.otf'].includes(ext)) {
      cacheControl = 'public, max-age=86400';
    } else if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.svg', '.ico'].includes(ext)) {
      cacheControl = 'public, max-age=3600';
    }
    const sent = sendFileWithRangeAndEtag(req, res, realAbs, {
      contentType: mimeTypeFor(abs),
      extraHeaders,
      cacheControl,
    });
    if (!sent) return sendError(req, res, 404, 'not_found', 'Bulunamadı');
    return undefined;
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

      if (enforceLoopbackHost) {
        assertAllowedHost(req);
      }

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

      if (pathname === '/zincir' || pathname === '/zincir/') {
        return serveStatic(req, res, '/zincir.html');
      }

      if (pathname === '/api' || pathname.startsWith('/api/')) {
        return handleApi(req, res, url, pathname);
      }
      return serveStatic(req, res, pathname);
    })().catch((err) => {
      if (err instanceof vaultLib.HttpError) {
        if (!res.headersSent) {
          const closingFor413 = err.status === 413 && req.readable && !req.complete;
          if (closingFor413) res.setHeader('Connection', 'close');
          sendError(req, res, err.status, err.code, err.message, err.extra);
          if (closingFor413) {
            res.once('finish', () => { try { req.destroy(); } catch { /* yoksay */ } });
          }
        } else {
          try { res.end(); } catch { /* yoksay */ }
        }
        return;
      }
      if (err instanceof FlashcardBridgeError) {
        if (!res.headersSent) {
          sendError(req, res, err.statusCode || 500, err.code || 'flashcard_error', err.message);
        } else {
          try { res.end(); } catch { /* yoksay */ }
        }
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
    indexCache.closeAllWatchers();
    watchedVaults.clear();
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
    host,
    publicDir: opts.publicDir,
    activityIdleMs: opts.activityIdleMs,
    activityNow: opts.activityNow,
    snapshotMinIntervalMs: opts.snapshotMinIntervalMs,
    flashcardBridge: opts.flashcardBridge,
    flashcardOptions: opts.flashcardOptions,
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
