'use strict';

const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'www.music.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{3,32}$/;

function parseYouTubeUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const host = url.hostname.toLowerCase();
  let videoId = null;

  if (host === 'youtu.be' || host === 'www.youtu.be') {
    const seg = url.pathname.split('/').filter(Boolean)[0] || '';
    videoId = seg;
  } else if (YOUTUBE_HOSTS.has(host)) {
    const segments = url.pathname.split('/').filter(Boolean);
    if (segments[0] === 'watch') {
      videoId = url.searchParams.get('v') || '';
    } else if (
      segments[0] === 'shorts' || segments[0] === 'embed' ||
      segments[0] === 'live' || segments[0] === 'v'
    ) {
      videoId = segments[1] || '';
    } else {
      return null;
    }
  } else {
    return null;
  }

  videoId = String(videoId || '').trim();
  if (!VIDEO_ID_RE.test(videoId)) return null;
  return {
    videoId,
    url: `https://www.youtube.com/watch?v=${videoId}`,
  };
}

class YouTubeError extends Error {
  constructor(code, message, fallbackVideo) {
    super(message);
    this.code = code;
    this.fallbackVideo = fallbackVideo || null;
  }
}

function fallbackFor(parsed) {
  return {
    url: parsed.url,
    videoId: parsed.videoId,
    title: null,
    authorName: null,
    authorUrl: null,
    thumbnail: `https://i.ytimg.com/vi/${parsed.videoId}/hqdefault.jpg`,
  };
}

// İmza: fetchYouTubeInfo(url, { fetchImpl, timeoutMs } = {})
// Geriye dönük uyum için ikinci bağımsız argüman olarak bir fetch
// fonksiyonu da kabul edilir: fetchYouTubeInfo(url, fetchFn).
async function fetchYouTubeInfo(rawUrl, options) {
  const opts = typeof options === 'function'
    ? { fetchImpl: options }
    : (options && typeof options === 'object' ? options : {});
  const parsed = parseYouTubeUrl(rawUrl);
  if (!parsed) {
    throw new YouTubeError('invalid_url', 'Geçersiz YouTube URL\'si');
  }
  const doFetch = opts.fetchImpl || globalThis.fetch;
  if (typeof doFetch !== 'function') {
    throw new YouTubeError('oembed_failed', 'YouTube bilgisi alınamadı', fallbackFor(parsed));
  }
  const timeoutMs = Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
    ? opts.timeoutMs
    : 6000;
  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(parsed.url)}&format=json`;
  // Her ortamda çalışan timeout: AbortController + timer
  // (AbortSignal.timeout yoksa da 6 sn sınırı uygulanır).
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try { controller.abort(); } catch { /* yoksay */ }
  }, timeoutMs);
  if (timer && typeof timer.unref === 'function') timer.unref();

  try {
    const res = await doFetch(oembedUrl, {
      headers: {
        'User-Agent': 'Murekkep/1.0 (note-app; +https://www.youtube.com/oembed)',
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!res || !res.ok) {
      throw new Error(`oEmbed yanıtı başarısız (${res ? res.status : '?'})`);
    }
    const data = await res.json();
    if (!data || typeof data.title !== 'string' || !data.title) {
      throw new Error('oEmbed yanıtında başlık yok');
    }
    const thumbnail = (typeof data.thumbnail_url === 'string' && data.thumbnail_url)
      ? data.thumbnail_url
      : `https://i.ytimg.com/vi/${parsed.videoId}/hqdefault.jpg`;
    return {
      url: parsed.url,
      videoId: parsed.videoId,
      title: typeof data.title === 'string' && data.title ? data.title : null,
      authorName: typeof data.author_name === 'string' && data.author_name ? data.author_name : null,
      authorUrl: typeof data.author_url === 'string' && data.author_url ? data.author_url : null,
      thumbnail,
    };
  } catch (err) {
    // Ağ yoksa sunucu çökmez; fallback kartı için 502 dönülür.
    const isTimeout = timedOut ||
      (err && (err.name === 'TimeoutError' || err.name === 'AbortError'));
    const msg = isTimeout
      ? 'YouTube bilgisi alınamadı (zaman aşımı)'
      : 'YouTube bilgisi alınamadı';
    throw new YouTubeError('oembed_failed', msg, fallbackFor(parsed));
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { parseYouTubeUrl, fetchYouTubeInfo, YouTubeError };
