'use strict';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.pdf': 'application/pdf',
  '.xml': 'application/xml; charset=utf-8',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/opus',
  '.weba': 'audio/webm',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
  '.mp4': 'video/mp4',
  '.webm': 'audio/webm',
  '.zip': 'application/zip',
};

const IMAGE_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg', '.bmp', '.ico',
]);

const AUDIO_EXTENSIONS = new Set([
  '.mp3', '.m4a', '.wav', '.ogg', '.oga', '.opus', '.webm', '.weba', '.flac', '.aac',
]);

function extensionOf(name) {
  const str = String(name || '');
  const idx = str.lastIndexOf('.');
  return idx > 0 ? str.slice(idx).toLowerCase() : '';
}

function mimeTypeFor(name) {
  return MIME_TYPES[extensionOf(name)] || 'application/octet-stream';
}

function isImageName(name) {
  return IMAGE_EXTENSIONS.has(extensionOf(name));
}

function isAudioName(name) {
  return AUDIO_EXTENSIONS.has(extensionOf(name));
}

function isActiveContent(name) {
  const ext = extensionOf(name);
  return ext === '.html' || ext === '.htm' || ext === '.xhtml' ||
    ext === '.js' || ext === '.mjs' || ext === '.xml' || ext === '.xsl';
}

module.exports = { MIME_TYPES, extensionOf, mimeTypeFor, isImageName, isAudioName, isActiveContent };
