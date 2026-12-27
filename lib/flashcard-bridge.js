'use strict';

const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DEFAULT_FLASHCARD_DIR = path.join(os.homedir(), 'flashcard');
const DEFAULT_API_URL = 'http://127.0.0.1:4173';
const DEFAULT_TIMEOUT_MS = 15000;
const HEALTH_TIMEOUT_MS = 1200;
const CLI_TIMEOUT_MS = 45000;
const CLI_TTS_TIMEOUT_MS = 60000;
const CLI_MAX_BUFFER = 4 * 1024 * 1024;
const MEDIA_PROXY_PREFIX = '/api/flashcard/media';

const CARD_TYPES = new Set(['image_vocab', 'cloze_production', 'chunk_context']);
const CARD_STATUSES = new Set(['inbox', 'active', 'suspended', 'archived']);
const VOICE_NAME_RE = /^[A-Za-z0-9_]{2,40}$/;

const MEDIA_SPECS = {
  audio: {
    subdir: 'audio',
    filenameRe: /^[A-Za-z0-9._-]+\.(?:wav|mp3|ogg|webm|m4a)$/,
    mimeTypes: {
      '.wav': 'audio/wav',
      '.mp3': 'audio/mpeg',
      '.ogg': 'audio/ogg',
      '.webm': 'audio/webm',
      '.m4a': 'audio/mp4',
    },
  },
  images: {
    subdir: 'images',
    filenameRe: /^[A-Za-z0-9._-]+\.(?:webp|png|jpg|jpeg|gif)$/,
    mimeTypes: {
      '.webp': 'image/webp',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
    },
  },
};

const AUDIO_MEDIA_URL_RE = /^(?:\/api\/flashcard)?\/media\/audio\/([^/?#]+)$/;
const IMAGE_MEDIA_URL_RE = /^(?:\/api\/flashcard)?\/media\/images\/([^/?#]+)$/;

const PY_RUNNER = `
import json
import sys

op = sys.argv[1] if len(sys.argv) > 1 else ""
raw = sys.stdin.read()
payload = json.loads(raw) if raw.strip() else {}

try:
    if op == "voices":
        from app.service import get_voice_catalog
        from app.tts import tts_engine
        result = {
            "recommended": get_voice_catalog(),
            "kokoro_ready": bool(tts_engine and tts_engine.is_available()),
        }
    else:
        from app.service import FlashcardService
        svc = FlashcardService()
        if op == "summary":
            result = svc.get_study_summary(
                deck=payload.get("deck") or None,
                card_type=payload.get("card_type") or None,
            )
        elif op == "next":
            result = svc.get_next_study_card(
                deck=payload.get("deck") or None,
                card_type=payload.get("card_type") or None,
                allow_extra_new=bool(payload.get("allow_extra_new")),
            )
        elif op == "review":
            result = svc.submit_review(
                str(payload["card_id"]),
                int(payload["rating"]),
                duration_ms=int(payload.get("duration_ms") or 0),
            )
        elif op == "create":
            result = svc.create_card(
                str(payload["card_type"]),
                dict(payload.get("content") or {}),
                deck=str(payload.get("deck") or "Genel"),
                tags=payload.get("tags") or [],
                status=payload.get("status") or None,
                origin=str(payload.get("origin") or "human"),
                image_path=payload.get("image_path") or None,
                synthesize_audio=payload.get("synthesize_audio", True) is not False,
            )
        elif op == "tts":
            if not svc.tts or not svc.tts.is_available():
                raise RuntimeError("Kokoro-82M model dosyaları bulunamadı.")
            settings = svc.get_settings()
            voice = str(payload.get("voice") or settings.get("tts_voice") or "af_heart")
            speed = float(
                payload["speed"]
                if payload.get("speed") is not None
                else settings.get("tts_speed", 0.95)
            )
            filename = svc.tts.synthesize(
                str(payload.get("text") or ""),
                voice=voice,
                speed=speed,
            )
            if not filename:
                raise ValueError("Okunacak metin boş.")
            result = {
                "audio_path": filename,
                "audio_url": f"/media/audio/{filename}",
                "voice": voice,
                "speed": speed,
            }
        elif op == "digest":
            days = max(1, min(90, int(payload.get("days") or 7)))
            result = svc.get_weekly_digest(days=days)
        else:
            raise ValueError(f"Bilinmeyen işlem: {op}")

    sys.stdout.write(json.dumps({"ok": True, "data": result}, ensure_ascii=False))
except KeyError as exc:
    sys.stdout.write(json.dumps({"ok": False, "status": 404, "code": "not_found", "error": str(exc)}, ensure_ascii=False))
    sys.exit(2)
except ValueError as exc:
    sys.stdout.write(json.dumps({"ok": False, "status": 400, "code": "validation_error", "error": str(exc)}, ensure_ascii=False))
    sys.exit(2)
except RuntimeError as exc:
    sys.stdout.write(json.dumps({"ok": False, "status": 503, "code": "kokoro_unavailable", "error": str(exc)}, ensure_ascii=False))
    sys.exit(2)
except Exception as exc:
    sys.stdout.write(json.dumps({"ok": False, "status": 500, "code": "cli_error", "error": str(exc)}, ensure_ascii=False))
    sys.exit(1)
`.trim();

class FlashcardBridgeError extends Error {
  constructor(statusCode, code, message, details = null) {
    super(message);
    this.name = 'FlashcardBridgeError';
    this.statusCode = Number.isInteger(statusCode) ? statusCode : 500;
    this.code = code || 'flashcard_error';
    this.details = details;
  }
}

function isValidMediaFilename(kind, filename) {
  const spec = MEDIA_SPECS[kind];
  if (!spec || typeof filename !== 'string' || !filename) return false;
  if (filename.includes('\0') || filename.includes('/') || filename.includes('\\')) return false;
  if (filename.startsWith('.') || filename.includes('..')) return false;
  if (path.basename(filename) !== filename) return false;
  return spec.filenameRe.test(filename);
}

function toProxyMediaUrl(rawUrl, kind) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  const trimmed = rawUrl.trim();
  const re = kind === 'audio' ? AUDIO_MEDIA_URL_RE : IMAGE_MEDIA_URL_RE;
  const match = trimmed.match(re);
  if (!match) return null;
  let filename;
  try {
    filename = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  if (!isValidMediaFilename(kind, filename)) return null;
  return `${MEDIA_PROXY_PREFIX}/${kind}/${filename}`;
}

function resolveMediaField(rawUrl, fallbackPath, kind) {
  const candidate = (typeof rawUrl === 'string' && rawUrl.trim())
    ? rawUrl.trim()
    : (typeof fallbackPath === 'string' && fallbackPath.trim()
      ? `/media/${kind}/${fallbackPath.trim()}`
      : null);
  if (!candidate) return { url: null, proxyUrl: null };
  const proxyUrl = toProxyMediaUrl(candidate, kind);
  if (proxyUrl) return { url: proxyUrl, proxyUrl };
  if (/^(?:\/api\/flashcard)?\/media\//.test(candidate)) {
    return { url: null, proxyUrl: null };
  }
  return { url: candidate, proxyUrl: null };
}

function rewriteCardMediaUrls(card) {
  if (!card || typeof card !== 'object') return card;
  const out = { ...card };
  const audio = resolveMediaField(card.audio_url, card.audio_path, 'audio');
  const exampleAudio = resolveMediaField(card.example_audio_url, card.example_audio_path, 'audio');
  const image = resolveMediaField(card.image_url, card.image_path, 'images');

  if ('audio_url' in out || 'audio_path' in out) {
    out.audio_url = audio.url;
    out.proxyAudioUrl = audio.proxyUrl;
  }
  if ('example_audio_url' in out || 'example_audio_path' in out) {
    out.example_audio_url = exampleAudio.url;
    out.proxyExampleAudioUrl = exampleAudio.proxyUrl;
  }
  if ('image_url' in out || 'image_path' in out) {
    out.image_url = image.url;
    out.proxyImageUrl = image.proxyUrl;
  }
  return out;
}

function rewriteTtsMediaUrls(result) {
  if (!result || typeof result !== 'object') return result;
  const out = { ...result };
  const audio = resolveMediaField(result.audio_url, result.audio_path, 'audio');
  out.audio_url = audio.url;
  out.proxyAudioUrl = audio.proxyUrl;
  return out;
}

function rewriteDigestMediaUrls(digest) {
  if (!digest || typeof digest !== 'object') return digest;
  const out = { ...digest };
  if (Array.isArray(digest.needs_ai_attention)) {
    out.needs_ai_attention = digest.needs_ai_attention.map(rewriteCardMediaUrls);
  }
  if (Array.isArray(digest.retirement_candidates)) {
    out.retirement_candidates = digest.retirement_candidates.map(rewriteCardMediaUrls);
  }
  return out;
}

function parseJsonOutput(stdout) {
  const text = String(stdout || '').trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    const lines = text.split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i].trim();
      if (!line.startsWith('{')) continue;
      try {
        return JSON.parse(line);
      } catch {
        // continue scanning backwards
      }
    }
    return null;
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeCreatePayload(payload = {}) {
  if (!isPlainObject(payload)) {
    throw new FlashcardBridgeError(400, 'invalid_payload', 'Geçersiz kart verisi.');
  }
  const cardType = typeof payload.card_type === 'string' ? payload.card_type.trim() : '';
  if (!CARD_TYPES.has(cardType)) {
    throw new FlashcardBridgeError(
      400,
      'invalid_card_type',
      `Geçersiz kart tipi: ${cardType || '(boş)'}. Seçenekler: image_vocab, cloze_production, chunk_context.`,
    );
  }
  if (!isPlainObject(payload.content)) {
    throw new FlashcardBridgeError(400, 'invalid_content', 'Kart content alanı nesne olmalıdır.');
  }

  const content = { ...payload.content };
  const rawCaption = typeof content.image_caption === 'string' && content.image_caption.trim()
    ? content.image_caption.trim()
    : (typeof content.image_caption_tr === 'string' && content.image_caption_tr.trim()
      ? content.image_caption_tr.trim()
      : '');
  // Flashcard servisindeki alan adı uyumsuzluğuna karşı her iki alanı da doldur.
  content.image_caption = rawCaption;
  content.image_caption_tr = rawCaption;

  const deck = typeof payload.deck === 'string' && payload.deck.trim()
    ? payload.deck.trim()
    : 'Genel';

  let tags = [];
  if (Array.isArray(payload.tags)) {
    tags = payload.tags
      .map((tag) => String(tag == null ? '' : tag).trim())
      .filter(Boolean);
  } else if (typeof payload.tags === 'string') {
    tags = payload.tags.trim();
  }

  let status = null;
  if (payload.status !== undefined && payload.status !== null && String(payload.status).trim() !== '') {
    status = String(payload.status).trim();
    if (!CARD_STATUSES.has(status)) {
      throw new FlashcardBridgeError(
        400,
        'invalid_status',
        `Geçersiz kart durumu: ${status}.`,
      );
    }
  }

  const origin = typeof payload.origin === 'string' && payload.origin.trim()
    ? payload.origin.trim()
    : 'human';

  const normalized = {
    card_type: cardType,
    content,
    deck,
    tags,
    origin,
    synthesize_audio: payload.synthesize_audio !== false,
  };
  if (status) normalized.status = status;
  if (typeof payload.image_path === 'string' && payload.image_path.trim()) {
    normalized.image_path = payload.image_path.trim();
  }
  return normalized;
}

function normalizeReviewPayload({ cardId, rating, durationMs } = {}) {
  const cleanCardId = typeof cardId === 'string' ? cardId.trim() : '';
  if (!cleanCardId) {
    throw new FlashcardBridgeError(400, 'invalid_card_id', 'Kart kimliği (cardId) gerekli.');
  }
  const ratingNum = (typeof rating === 'number' || (typeof rating === 'string' && rating.trim() !== ''))
    ? Number(rating)
    : NaN;
  if (!Number.isInteger(ratingNum) || ratingNum < 1 || ratingNum > 4) {
    throw new FlashcardBridgeError(
      400,
      'invalid_rating',
      'Puan 1 ile 4 arasında tam sayı olmalıdır.',
    );
  }
  const durNum = Number(durationMs);
  const cleanDurationMs = Number.isFinite(durNum) && durNum > 0 ? Math.round(durNum) : 0;
  return {
    card_id: cleanCardId,
    rating: ratingNum,
    duration_ms: cleanDurationMs,
  };
}

function normalizeTtsPayload({ text, voice, speed } = {}) {
  const cleanText = typeof text === 'string' ? text.trim() : '';
  if (!cleanText || cleanText.length > 800) {
    throw new FlashcardBridgeError(
      400,
      'invalid_text',
      'Seslendirilecek metin 1 ile 800 karakter arasında olmalıdır.',
    );
  }
  const out = { text: cleanText };
  if (voice !== undefined && voice !== null && String(voice).trim() !== '') {
    const cleanVoice = String(voice).trim();
    if (!VOICE_NAME_RE.test(cleanVoice)) {
      throw new FlashcardBridgeError(400, 'invalid_voice', `Geçersiz ses kimliği: ${cleanVoice}.`);
    }
    out.voice = cleanVoice;
  }
  if (speed !== undefined && speed !== null && String(speed).trim() !== '') {
    const speedNum = Number(speed);
    if (!Number.isFinite(speedNum) || speedNum < 0.65 || speedNum > 1.35) {
      throw new FlashcardBridgeError(
        400,
        'invalid_speed',
        'Konuşma hızı 0.65 ile 1.35 arasında olmalıdır.',
      );
    }
    out.speed = Number(speedNum.toFixed(2));
  }
  return out;
}

function normalizeDigestDays(days = 7) {
  const num = Number(days);
  if (!Number.isFinite(num)) return 7;
  return Math.max(1, Math.min(90, Math.round(num)));
}

function normalizeStatusPayload(raw, { mode, flashcardDir, apiUrl }) {
  const data = isPlainObject(raw) ? raw : {};
  const voices = Array.isArray(data.voices)
    ? data.voices
    : (Array.isArray(data.recommended) ? data.recommended : []);
  return {
    available: Boolean(data.available),
    mode: typeof data.mode === 'string' && data.mode ? data.mode : mode,
    httpRunning: Boolean(data.httpRunning),
    kokoroReady: Boolean(data.kokoroReady ?? data.kokoro_ready),
    flashcardDir: typeof data.flashcardDir === 'string' && data.flashcardDir ? data.flashcardDir : flashcardDir,
    apiUrl: typeof data.apiUrl === 'string' && data.apiUrl ? data.apiUrl : apiUrl,
    voices,
  };
}

function createFlashcardBridge(options = {}) {
  const flashcardDir = options.flashcardDir || process.env.FLASHCARD_DIR || DEFAULT_FLASHCARD_DIR;
  const apiUrl = String(options.apiUrl || process.env.FLASHCARD_URL || DEFAULT_API_URL).replace(/\/+$/, '');
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
    ? options.timeoutMs
    : DEFAULT_TIMEOUT_MS;
  const healthTimeoutMs = Number.isFinite(options.healthTimeoutMs) && options.healthTimeoutMs > 0
    ? options.healthTimeoutMs
    : HEALTH_TIMEOUT_MS;
  const mockTransport = options.mockTransport || null;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const pythonBin = path.join(flashcardDir, '.venv', 'bin', 'python');

  function hasMockMethod(methodName) {
    if (!mockTransport) return false;
    if (typeof mockTransport === 'function') return true;
    return typeof mockTransport === 'object' && typeof mockTransport[methodName] === 'function';
  }

  async function callMock(methodName, arg) {
    if (typeof mockTransport === 'function') {
      return mockTransport(methodName, arg);
    }
    if (mockTransport && typeof mockTransport === 'object' && typeof mockTransport[methodName] === 'function') {
      return mockTransport[methodName](arg);
    }
    throw new FlashcardBridgeError(
      501,
      'mock_method_missing',
      `mockTransport üzerinde '${methodName}' metodu tanımlı değil.`,
    );
  }

  function hasPythonCli() {
    try {
      return fs.existsSync(pythonBin);
    } catch {
      return false;
    }
  }

  async function httpRequest(method, pathname, { query, body, timeout } = {}) {
    if (typeof fetchImpl !== 'function') {
      const err = new FlashcardBridgeError(503, 'http_unavailable', 'fetch desteği mevcut değil.');
      err.isConnectionError = true;
      throw err;
    }
    const url = new URL(`${apiUrl}${pathname}`);
    if (query && typeof query === 'object') {
      for (const [key, value] of Object.entries(query)) {
        if (value === undefined || value === null || value === '') continue;
        url.searchParams.set(key, String(value));
      }
    }

    const controller = new AbortController();
    let timedOut = false;
    const effectiveTimeout = Number.isFinite(timeout) && timeout > 0 ? timeout : timeoutMs;
    const timer = setTimeout(() => {
      timedOut = true;
      try { controller.abort(); } catch { /* yoksay */ }
    }, effectiveTimeout);
    if (timer && typeof timer.unref === 'function') timer.unref();

    const headers = { Accept: 'application/json' };
    const fetchOptions = {
      method,
      headers,
      signal: controller.signal,
    };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      fetchOptions.body = JSON.stringify(body);
    }

    let res;
    try {
      res = await fetchImpl(url.toString(), fetchOptions);
    } catch (cause) {
      const err = new FlashcardBridgeError(
        timedOut ? 504 : 503,
        timedOut ? 'http_timeout' : 'http_unavailable',
        timedOut
          ? 'Flashcard HTTP isteği zaman aşımına uğradı.'
          : 'Flashcard HTTP sunucusuna bağlanılamadı.',
        cause ? { cause: cause.message } : null,
      );
      err.isConnectionError = true;
      throw err;
    } finally {
      clearTimeout(timer);
    }

    const text = await res.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }

    if (!res.ok) {
      const detail = data && (data.detail || data.error || data.message);
      const msg = typeof detail === 'string' && detail.trim()
        ? detail.trim()
        : `Flashcard HTTP hatası (${res.status}).`;
      const code = res.status === 404
        ? 'not_found'
        : (res.status === 503 ? 'service_unavailable' : 'http_error');
      throw new FlashcardBridgeError(res.status, code, msg);
    }

    return data;
  }

  async function probeHttpHealth() {
    try {
      const data = await httpRequest('GET', '/api/health', { timeout: healthTimeoutMs });
      if (data && data.ok) {
        return { running: true, health: data };
      }
      return { running: false, health: null };
    } catch {
      return { running: false, health: null };
    }
  }

  function runCli(opName, payload = {}) {
    if (!hasPythonCli()) {
      return Promise.reject(
        new FlashcardBridgeError(
          503,
          'flashcard_unavailable',
          'Flashcard HTTP sunucusu kapalı ve Python CLI ortamı (.venv) bulunamadı.',
        ),
      );
    }
    const opTimeout = opName === 'tts' ? CLI_TTS_TIMEOUT_MS : CLI_TIMEOUT_MS;
    const env = {
      ...process.env,
      PYTHONUTF8: '1',
      PYTHONDONTWRITEBYTECODE: '1',
    };

    return new Promise((resolve, reject) => {
      let child;
      try {
        child = execFile(
          pythonBin,
          ['-c', PY_RUNNER, opName],
          {
            cwd: flashcardDir,
            timeout: opTimeout,
            maxBuffer: CLI_MAX_BUFFER,
            encoding: 'utf8',
            env,
          },
          (err, stdout, stderr) => {
            const parsed = parseJsonOutput(stdout);
            if (parsed && parsed.ok === true) {
              resolve(parsed.data);
              return;
            }
            if (parsed && parsed.ok === false) {
              reject(
                new FlashcardBridgeError(
                  Number.isInteger(parsed.status) ? parsed.status : 500,
                  parsed.code || 'cli_error',
                  parsed.error || 'Flashcard CLI işlemi başarısız oldu.',
                ),
              );
              return;
            }
            if (err && (err.killed || err.signal === 'SIGTERM')) {
              reject(
                new FlashcardBridgeError(
                  504,
                  'cli_timeout',
                  `Flashcard CLI işlemi zaman aşımına uğradı (${opName}).`,
                ),
              );
              return;
            }
            const errDetail = String(stderr || (err && err.message) || '').trim();
            reject(
              new FlashcardBridgeError(
                500,
                'cli_error',
                errDetail
                  ? `Flashcard CLI hatası: ${errDetail.slice(0, 400)}`
                  : 'Flashcard CLI geçersiz yanıt döndürdü.',
              ),
            );
          },
        );
      } catch (spawnErr) {
        reject(
          new FlashcardBridgeError(
            500,
            'cli_spawn_error',
            `Flashcard CLI başlatılamadı: ${spawnErr.message}`,
          ),
        );
        return;
      }

      if (child && child.stdin) {
        child.stdin.on('error', () => { /* erken çıkışta EPIPE yoksay */ });
        child.stdin.end(JSON.stringify(payload || {}), 'utf8');
      }
    });
  }

  async function runDualMode(httpFn, cliOp, cliPayload) {
    const probe = await probeHttpHealth();
    if (probe.running) {
      return httpFn();
    }
    return runCli(cliOp, cliPayload);
  }

  async function getStatus() {
    if (mockTransport) {
      const raw = await callMock('getStatus', {});
      return normalizeStatusPayload(raw, { mode: 'mock', flashcardDir, apiUrl });
    }

    const probe = await probeHttpHealth();
    if (probe.running) {
      let voices = [];
      let kokoroReady = Boolean(probe.health && probe.health.kokoro_ready);
      try {
        const voicesData = await httpRequest('GET', '/api/tts/voices', { timeout: healthTimeoutMs });
        if (voicesData && Array.isArray(voicesData.recommended)) {
          voices = voicesData.recommended;
        }
        if (voicesData && typeof voicesData.kokoro_ready === 'boolean') {
          kokoroReady = voicesData.kokoro_ready;
        }
      } catch {
        // sağlık kontrolü başarılı; ses listesi alınamazsa varsayılanlarla devam et
      }
      return {
        available: true,
        mode: 'http',
        httpRunning: true,
        kokoroReady,
        flashcardDir,
        apiUrl,
        voices,
      };
    }

    if (hasPythonCli()) {
      try {
        const voicesData = await runCli('voices', {});
        return {
          available: true,
          mode: 'cli',
          httpRunning: false,
          kokoroReady: Boolean(voicesData && voicesData.kokoro_ready),
          flashcardDir,
          apiUrl,
          voices: voicesData && Array.isArray(voicesData.recommended) ? voicesData.recommended : [],
        };
      } catch {
        return {
          available: false,
          mode: 'unavailable',
          httpRunning: false,
          kokoroReady: false,
          flashcardDir,
          apiUrl,
          voices: [],
        };
      }
    }

    return {
      available: false,
      mode: 'unavailable',
      httpRunning: false,
      kokoroReady: false,
      flashcardDir,
      apiUrl,
      voices: [],
    };
  }

  async function getSummary({ deck, cardType } = {}) {
    const query = {
      deck: deck || undefined,
      card_type: cardType || undefined,
    };
    if (mockTransport) {
      return callMock('getSummary', { deck, cardType });
    }
    return runDualMode(
      () => httpRequest('GET', '/api/study/summary', { query }),
      'summary',
      query,
    );
  }

  async function getNextCard({ deck, cardType, allowExtraNew } = {}) {
    const params = {
      deck: deck || undefined,
      card_type: cardType || undefined,
      allow_extra_new: allowExtraNew ? true : undefined,
    };
    let res;
    if (mockTransport) {
      res = await callMock('getNextCard', {
        deck,
        cardType,
        allowExtraNew: Boolean(allowExtraNew),
      });
    } else {
      res = await runDualMode(
        () => httpRequest('GET', '/api/study/next', {
          query: {
            deck: params.deck,
            card_type: params.card_type,
            allow_extra_new: allowExtraNew ? 'true' : undefined,
          },
        }),
        'next',
        {
          deck: params.deck,
          card_type: params.card_type,
          allow_extra_new: Boolean(allowExtraNew),
        },
      );
    }
    if (res && typeof res === 'object' && res.card) {
      return { ...res, card: rewriteCardMediaUrls(res.card) };
    }
    return res;
  }

  async function submitReview(optionsArg = {}) {
    const body = normalizeReviewPayload(optionsArg);
    let res;
    if (mockTransport) {
      res = await callMock('submitReview', {
        cardId: body.card_id,
        rating: body.rating,
        durationMs: body.duration_ms,
      });
    } else {
      res = await runDualMode(
        () => httpRequest('POST', '/api/study/review', { body }),
        'review',
        body,
      );
    }
    if (res && typeof res === 'object' && res.card) {
      return { ...res, card: rewriteCardMediaUrls(res.card) };
    }
    return res;
  }

  async function createCard(payload = {}) {
    const normalized = normalizeCreatePayload(payload);
    let res;
    if (mockTransport) {
      res = await callMock('createCard', normalized);
    } else {
      res = await runDualMode(
        () => httpRequest('POST', '/api/cards', { body: normalized }),
        'create',
        normalized,
      );
    }
    return rewriteCardMediaUrls(res);
  }

  async function synthesizeTts(optionsArg = {}) {
    const body = normalizeTtsPayload(optionsArg);
    let res;
    if (mockTransport) {
      res = await callMock('synthesizeTts', body);
    } else {
      res = await runDualMode(
        () => httpRequest('POST', '/api/tts/preview', { body, timeout: CLI_TTS_TIMEOUT_MS }),
        'tts',
        body,
      );
    }
    return rewriteTtsMediaUrls(res);
  }

  async function getDigest({ days = 7 } = {}) {
    const cleanDays = normalizeDigestDays(days);
    let res;
    if (mockTransport) {
      res = await callMock('getDigest', { days: cleanDays });
    } else {
      res = await runDualMode(
        () => httpRequest('GET', '/api/ai/digest', { query: { days: cleanDays } }),
        'digest',
        { days: cleanDays },
      );
    }
    return rewriteDigestMediaUrls(res);
  }

  async function resolveMediaFile(kind, filename) {
    const spec = MEDIA_SPECS[kind];
    if (!spec) {
      throw new FlashcardBridgeError(400, 'invalid_path', 'Geçersiz medya türü.');
    }
    if (!isValidMediaFilename(kind, filename)) {
      throw new FlashcardBridgeError(400, 'invalid_path', 'Geçersiz medya dosya adı.');
    }

    if (mockTransport && hasMockMethod('resolveMediaFile')) {
      if (typeof mockTransport === 'function') {
        return mockTransport('resolveMediaFile', { kind, filename });
      }
      return mockTransport.resolveMediaFile(kind, filename);
    }

    const baseDir = path.join(flashcardDir, 'media', spec.subdir);
    let realBase;
    try {
      realBase = fs.realpathSync(baseDir);
    } catch {
      throw new FlashcardBridgeError(404, 'media_not_found', 'Medya dizini bulunamadı.');
    }

    const candidate = path.join(realBase, filename);
    let realCandidate;
    try {
      realCandidate = fs.realpathSync(candidate);
    } catch {
      throw new FlashcardBridgeError(404, 'media_not_found', 'Medya dosyası bulunamadı.');
    }

    if (!realCandidate.startsWith(realBase + path.sep)) {
      throw new FlashcardBridgeError(
        400,
        'invalid_path',
        'Medya yolu izin verilen dizin dışında.',
      );
    }

    let stat;
    try {
      stat = fs.statSync(realCandidate);
    } catch {
      throw new FlashcardBridgeError(404, 'media_not_found', 'Medya dosyası okunamadı.');
    }
    if (!stat.isFile()) {
      throw new FlashcardBridgeError(404, 'media_not_found', 'Medya yolu bir dosya değil.');
    }

    const ext = path.extname(filename).toLowerCase();
    return {
      absPath: realCandidate,
      contentType: spec.mimeTypes[ext] || 'application/octet-stream',
    };
  }

  return {
    getStatus,
    getSummary,
    getNextCard,
    submitReview,
    createCard,
    synthesizeTts,
    getDigest,
    resolveMediaFile,
  };
}

module.exports = { createFlashcardBridge, FlashcardBridgeError };
