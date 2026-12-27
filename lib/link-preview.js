'use strict';

const dns = require('node:dns').promises;
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');

const MAX_HTML_BYTES = 1024 * 1024;
const MAX_REDIRECTS = 4;
const TIMEOUT_MS = 6500;

class LinkPreviewError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function ipv4Number(address) {
  return address.split('.').reduce((n, part) => ((n << 8) | Number(part)) >>> 0, 0);
}

function inV4Range(ip, base, bits) {
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (ipv4Number(ip) & mask) === (ipv4Number(base) & mask);
}

function isBlockedV4(ip) {
  return [
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10],
    ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
    ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24],
    ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
    ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
  ].some(([base, bits]) => inV4Range(ip, base, bits));
}

function ipv6Number(address) {
  let s = address.toLowerCase().split('%')[0];
  const mapped = s.match(/(?:^|:)ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mapped) return { mappedV4: mapped[1] };
  if (s.includes('.')) {
    const i = s.lastIndexOf(':');
    const v4 = ipv4Number(s.slice(i + 1));
    s = `${s.slice(0, i)}:${(v4 >>> 16).toString(16)}:${(v4 & 0xffff).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const zeros = halves.length === 2 ? 8 - left.length - right.length : 0;
  const groups = [...left, ...Array(Math.max(0, zeros)).fill('0'), ...right];
  if (groups.length !== 8 || groups.some((x) => !/^[0-9a-f]{1,4}$/.test(x))) return null;
  return groups.reduce((n, group) => (n << 16n) | BigInt(`0x${group}`), 0n);
}

function isBlockedIp(address) {
  const family = net.isIP(address);
  if (family === 4) return isBlockedV4(address);
  if (family !== 6) return true;
  const parsed = ipv6Number(address);
  if (parsed?.mappedV4) return isBlockedV4(parsed.mappedV4);
  if (parsed === null) return true;
  // Only global-unicast 2000::/3 is eligible. Exclude transition and
  // documentation ranges that can tunnel or misrepresent private targets.
  const globalUnicast = (parsed >> 125n) === 1n;
  const documentation = (parsed >> 96n) === 0x20010db8n;
  const teredo = (parsed >> 96n) === 0x20010000n;
  const sixToFour = (parsed >> 112n) === 0x2002n;
  return !globalUnicast || documentation || teredo || sixToFour;
}

async function resolvePublicHost(hostname) {
  const clean = String(hostname || '').replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!clean || clean.toLowerCase() === 'localhost' || clean.toLowerCase().endsWith('.localhost') || clean.toLowerCase().endsWith('.local')) {
    throw new LinkPreviewError('blocked_host', 'Yerel adresler için önizleme alınamaz');
  }
  const family = net.isIP(clean);
  const records = family
    ? [{ address: clean, family }]
    : await dns.lookup(clean, { all: true, verbatim: true });
  if (!records.length || records.some((record) => isBlockedIp(record.address))) {
    throw new LinkPreviewError('blocked_host', 'Yerel veya özel ağ adresleri için önizleme alınamaz');
  }
  return records[0];
}

function parseTarget(raw) {
  let url;
  try { url = new URL(String(raw || '')); } catch { throw new LinkPreviewError('invalid_url', 'Geçerli bir URL girin'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new LinkPreviewError('invalid_url', 'Yalnızca kullanıcı bilgisi içermeyen HTTP(S) bağlantıları desteklenir');
  }
  if ((url.protocol === 'http:' && url.port && url.port !== '80') || (url.protocol === 'https:' && url.port && url.port !== '443')) {
    throw new LinkPreviewError('invalid_url', 'Standart HTTP ve HTTPS portları desteklenir');
  }
  url.hash = '';
  return url;
}

function withDeadline(promise, remainingMs) {
  if (remainingMs <= 0) return Promise.reject(new Error('request timeout'));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('request timeout')), Math.max(1, remainingMs));
    timer.unref?.();
    Promise.resolve(promise).then(
      (val) => { clearTimeout(timer); resolve(val); },
      (err) => { clearTimeout(timer); reject(err); },
    );
  });
}

function requestOnce(url, pinnedAddress, timeoutMs = TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const req = transport.request(url, {
      method: 'GET',
      agent: false,
      headers: {
        'User-Agent': 'Murekkep-LinkPreview/1.0',
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
        'Accept-Encoding': 'identity',
      },
      lookup(_hostname, options, callback) {
        if (options && options.all) callback(null, [pinnedAddress]);
        else callback(null, pinnedAddress.address, pinnedAddress.family);
      },
    }, (res) => {
      const chunks = [];
      let total = 0;
      res.on('data', (chunk) => {
        total += chunk.length;
        if (total > MAX_HTML_BYTES) {
          req.destroy(new Error('HTML response too large'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => finish(resolve, {
        status: res.statusCode || 0,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }));
      res.on('error', (err) => finish(reject, err));
    });
    const timer = setTimeout(() => req.destroy(new Error('request timeout')), Math.max(1, timeoutMs));
    req.on('error', (err) => finish(reject, err));
    req.end();
  });
}

async function fetchHtml(startUrl) {
  const deadline = Date.now() + TIMEOUT_MS;
  let url = startUrl;
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    const remainingBeforeDns = deadline - Date.now();
    if (remainingBeforeDns <= 0) throw new Error('request timeout');
    const pinned = await withDeadline(resolvePublicHost(url.hostname), remainingBeforeDns);
    const remainingBeforeReq = deadline - Date.now();
    if (remainingBeforeReq <= 0) throw new Error('request timeout');
    const response = await requestOnce(url, pinned, remainingBeforeReq);
    if ([301, 302, 303, 307, 308].includes(response.status) && response.headers.location) {
      if (redirects === MAX_REDIRECTS) throw new LinkPreviewError('too_many_redirects', 'Bağlantı çok fazla yönlendirme içeriyor');
      url = parseTarget(new URL(response.headers.location, url).href);
      continue;
    }
    const contentType = String(response.headers['content-type'] || '').toLowerCase();
    if (response.status < 200 || response.status >= 300 || !/(text\/html|application\/xhtml\+xml)/.test(contentType)) {
      return { html: '', finalUrl: url };
    }
    return { html: response.body, finalUrl: url };
  }
  throw new LinkPreviewError('too_many_redirects', 'Bağlantı çok fazla yönlendirme içeriyor');
}

function decodeEntities(value) {
  const named = { amp: '&', apos: "'", gt: '>', lt: '<', nbsp: ' ', quot: '"', '#39': "'" };
  return String(value || '').replace(/&(#x[\da-f]+|#\d+|amp|apos|gt|lt|nbsp|quot|#39);/gi, (match, entity) => {
    if (entity[0] === '#') {
      const hex = entity[1]?.toLowerCase() === 'x';
      const code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return named[entity.toLowerCase()] ?? match;
  });
}

function attrsFromTag(tag) {
  const attrs = {};
  const re = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let match;
  while ((match = re.exec(tag))) {
    const key = match[1].toLowerCase();
    if (key === 'meta' || key === 'link') continue;
    attrs[key] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attrs;
}

function metadataFromHtml(html, finalUrl) {
  const meta = new Map();
  let favicon = '';
  for (const match of String(html || '').matchAll(/<(meta|link)\b[^>]*>/gi)) {
    const tagName = match[1].toLowerCase();
    const attrs = attrsFromTag(match[0]);
    if (tagName === 'meta') {
      const key = (attrs.property || attrs.name || attrs.itemprop || '').toLowerCase();
      if (key && attrs.content && !meta.has(key)) meta.set(key, attrs.content.trim());
    } else if (!favicon && /(?:^|\s)(?:icon|shortcut icon|apple-touch-icon)(?:\s|$)/i.test(attrs.rel || '') && attrs.href) {
      favicon = attrs.href;
    }
  }
  const titleTag = html.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1]
    ?.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const get = (...names) => names.map((name) => meta.get(name)).find((v) => v && v.trim()) || '';
  const hostname = finalUrl.hostname.replace(/^www\./i, '');
  const channelFallback = youtubeChannelFallback(finalUrl);
  const safeMediaUrl = (raw) => {
    if (!raw) return '';
    try {
      const u = new URL(raw, finalUrl);
      if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return '';
      const bareHost = u.hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
      if (!bareHost || bareHost === 'localhost' || bareHost.endsWith('.localhost') || bareHost.endsWith('.local')) {
        return '';
      }
      if (net.isIP(bareHost) && isBlockedIp(bareHost)) return '';
      return u.href;
    } catch { return ''; }
  };
  return {
    url: finalUrl.href,
    title: String(get('og:title', 'twitter:title') || channelFallback?.title || decodeEntities(titleTag) || hostname).trim().slice(0, 300),
    description: String(get('og:description', 'twitter:description', 'description') || channelFallback?.description || '').replace(/\s+/g, ' ').trim().slice(0, 700),
    siteName: String(get('og:site_name') || channelFallback?.siteName || hostname).trim().slice(0, 160),
    image: safeMediaUrl(get('og:image', 'og:image:url', 'twitter:image')),
    icon: safeMediaUrl(favicon) || `${finalUrl.origin}/favicon.ico`,
  };
}

function youtubeChannelFallback(url) {
  const host = url.hostname.toLowerCase().replace(/^www\./, '').replace(/^(m|music)\./, '');
  if (host !== 'youtube.com') return null;
  const parts = url.pathname.split('/').filter(Boolean);
  let label = '';
  if (parts[0]?.startsWith('@')) label = parts[0];
  else if (['channel', 'c', 'user'].includes(parts[0]) && parts[1]) label = parts[1];
  if (!label) return null;
  return {
    title: label,
    description: `YouTube kanal sayfası · ${label}`,
    siteName: 'YouTube',
  };
}

async function fetchLinkPreview(rawUrl) {
  const url = parseTarget(rawUrl);
  if (url.href.length > 2048) throw new LinkPreviewError('invalid_url', 'URL çok uzun');
  const { html, finalUrl } = await fetchHtml(url);
  return metadataFromHtml(html, finalUrl);
}

function fallbackPreview(rawUrl) {
  const url = parseTarget(rawUrl);
  const host = url.hostname.replace(/^www\./i, '');
  const channel = youtubeChannelFallback(url);
  return {
    url: url.href,
    title: channel?.title || host,
    description: channel?.description || '',
    siteName: channel?.siteName || host,
    image: '',
    icon: `${url.origin}/favicon.ico`,
  };
}

module.exports = { fetchLinkPreview, fallbackPreview, LinkPreviewError };
