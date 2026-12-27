'use strict';

// Saf Markdown/frontmatter yardımcıları. Hiçbir fonksiyon içeriği
// yeniden biçimlendirmez; yalnızca başlık/etiket çıkarır veya
// frontmatter'ın title satırını cerrahi olarak değiştirir.
// Ortak kurallar (stripCR, locateFrontmatter, isFenceLine, isFenceClosingLine,
// Türkçe katlama) public/markdown-shared.js (ESM) ile birebir hizalı tutulur.

function splitLines(content) {
  return String(content).split('\n');
}

function stripCR(line) {
  return line.endsWith('\r') ? line.slice(0, -1) : line;
}

// Frontmatter'ı satır bazında bulur. lines üzerinden splice yapmak
// gövdenin geri kalanını bayt bayt korur (\r\n dahil).
function locateFrontmatter(content) {
  const text = String(content);
  const lines = splitLines(text);
  const hasBom = lines.length > 0 && lines[0].startsWith('\uFEFF');
  const firstIdx = 0;
  if (lines.length === 0) return { has: false, lines };
  if (stripCR(lines[firstIdx].replace(/^\uFEFF/, '')).trim() !== '---') {
    return { has: false, lines, hasBom };
  }
  for (let i = 1; i < lines.length; i += 1) {
    const t = stripCR(lines[i]).trim();
    if (t === '---' || t === '...') {
      return { has: true, lines, hasBom, openIndex: 0, closeIndex: i };
    }
  }
  return { has: false, lines, hasBom };
}

function unquoteYamlValue(raw) {
  let v = String(raw || '').trim();
  if (v.startsWith('"') && v.length >= 2) {
    try {
      const parsed = JSON.parse(v);
      if (typeof parsed === 'string') return parsed;
    } catch { /* fall through */ }
    // JSON.parse tek tırnak kaçışlarını vb. reddedebilir; basit soy.
    v = v.replace(/^"+/, '').replace(/"+$/, '');
    return v;
  }
  if (v.startsWith("'") && v.endsWith("'") && v.length >= 2) {
    return v.slice(1, -1).replace(/''/g, "'");
  }
  // Yorum kısmını at (tırnaksız değerlerde).
  const hash = v.indexOf(' #');
  if (hash !== -1) v = v.slice(0, hash).trim();
  return v;
}

function parseFrontmatter(content) {
  const loc = locateFrontmatter(content);
  if (!loc.has) return { has: false, data: {}, body: String(content), lines: loc.lines };
  const fmLines = loc.lines.slice(loc.openIndex + 1, loc.closeIndex);
  const data = {};
  for (const rawLine of fmLines) {
    const line = stripCR(rawLine);
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    // Yalnız kök seviye (girintisiz) anahtarlar.
    if (/^\s/.test(line)) continue;
    const m = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (m) data[m[1]] = unquoteYamlValue(m[2]);
  }
  const body = loc.lines.slice(loc.closeIndex + 1).join('\n');
  return { has: true, data, body, lines: loc.lines, fmLines, loc };
}

function bodyWithoutFrontmatter(content) {
  const parsed = parseFrontmatter(content);
  return parsed.has ? parsed.body : String(content);
}

function isFenceLine(line) {
  const m = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
  if (!m) return null;
  // Backtick fence info string'i backtick içeremez; böyle bir satır
  // satır içi kod örneğidir, fence değildir.
  if (m[1][0] === '`' && m[2].includes('`')) return null;
  return { marker: m[1][0], length: m[1].length };
}

// Kapanış fence'i info string içeremez; içerideki "```js" örneği kapatmaz.
function isFenceClosingLine(line, fence) {
  if (!fence) return false;
  const m = line.match(/^\s{0,3}(`{3,}|~{3,})\s*$/);
  return !!(m && m[1][0] === fence.marker && m[1].length >= fence.length);
}

// Kod fence'lerini atlayarak satırları işler. callback(line, index)
// false döndürürse o satır atlanır (setext başlık mantığı için).
function extractHeadings(content) {
  const body = bodyWithoutFrontmatter(content);
  const lines = splitLines(body);
  const headings = [];
  let fence = null;
  let prevText = null; // setext için önceki anlamlı satır
  let prevIndex = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const line = stripCR(lines[i]);
    const fenceInfo = isFenceLine(line);
    if (fence) {
      if (isFenceClosingLine(line, fence)) fence = null;
      prevText = null;
      continue;
    }
    if (fenceInfo) {
      fence = fenceInfo;
      prevText = null;
      continue;
    }
    const atx = line.match(/^(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/);
    if (atx) {
      const text = atx[2].trim();
      if (text) headings.push({ text, level: atx[1].length });
      prevText = null;
      continue;
    }
    // Setext H1/H2 (en az 3 tire; tek "-" boş liste maddesi olabilir)
    if ((/^=+\s*$/.test(line) || /^-{3,}\s*$/.test(line)) && prevText !== null && prevIndex === i - 1) {
      headings.push({ text: prevText.trim(), level: line.trim().startsWith('=') ? 1 : 2 });
      prevText = null;
      continue;
    }
    if (line.trim()) {
      prevText = line;
      prevIndex = i;
    } else {
      prevText = null;
    }
  }
  return headings;
}

function extractTags(content) {
  const body = bodyWithoutFrontmatter(content);
  const lines = splitLines(body);
  const tags = [];
  const seen = new Set();
  let fence = null;
  const tagRe = /(?:^|\s)#([\p{L}\p{N}_][\p{L}\p{N}_-]*(?:\/[\p{L}\p{N}_][\p{L}\p{N}_-]*)*)/gu;
  for (const rawLine of lines) {
    let line = stripCR(rawLine);
    const fenceInfo = isFenceLine(line);
    if (fence) {
      if (isFenceClosingLine(line, fence)) fence = null;
      continue;
    }
    if (fenceInfo) { fence = fenceInfo; continue; }
    // Satır içi kod aralıklarındaki # işaretleri etiket değildir.
    line = line.replace(/`[^`]*`/g, ' ');
    tagRe.lastIndex = 0;
    let m;
    // eslint-disable-next-line no-cond-assign
    while ((m = tagRe.exec(line)) !== null) {
      const tag = m[1].replace(/[-_/]+$/, '').toLocaleLowerCase('tr-TR');
      if (tag && /[\p{L}_]/u.test(tag) && !seen.has(tag)) {
        seen.add(tag);
        tags.push(tag);
      }
    }
  }
  return tags;
}

function basenameWithoutExt(relPath) {
  const base = String(relPath).split('/').pop() || '';
  return base.replace(/\.md$/i, '');
}

function resolveTitle(content, relPath) {
  const parsed = parseFrontmatter(content);
  const fmTitle = typeof parsed.data.title === 'string' ? parsed.data.title.trim() : '';
  if (fmTitle) return fmTitle;
  const headings = extractHeadings(content);
  const h1 = headings.find((h) => h.level === 1);
  if (h1 && h1.text) return h1.text;
  return basenameWithoutExt(relPath);
}

const FORBIDDEN_FILENAME_RE = /[<>:"/\\|?*#^[\]]/g;

function cleanFilenameChars(str) {
  return String(str || '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(FORBIDDEN_FILENAME_RE, '');
}

// Not dosya adı gövdesi: sözleşmedeki kurallar.
function sanitizeNoteStem(title) {
  let s = cleanFilenameChars(title).replace(/\s+/g, ' ');
  s = s.replace(/^[\s.]+/, '').replace(/[\s.]+$/, '');
  s = [...s].slice(0, 80).join('');
  s = s.replace(/^[\s.]+/, '').replace(/[\s.]+$/, '');
  return s || 'Adsız not';
}

function yamlQuote(str) {
  return JSON.stringify(String(str));
}

function makeFrontmatter(title, nowIso) {
  const now = nowIso || new Date().toISOString();
  return `---\ntitle: ${yamlQuote(title)}\ncreated: ${now}\nupdated: ${now}\n---\n`;
}

function makeSkeleton(title) {
  const cleanTitle = String(title || '').trim() || 'Adsız not';
  // Gövde bilinçli olarak boş: başlık editörde ayrı input'tan gelir,
  // kaynakta tekrar eden bir H1 oluşmaz.
  return `${makeFrontmatter(cleanTitle)}\n`;
}

// POST /api/note için: frontmatter yoksa ekler, varsa aynen korur.
function ensureFrontmatter(content, title) {
  const text = String(content ?? '');
  if (!text.trim()) return makeSkeleton(title);
  if (parseFrontmatter(text).has) return text;
  const cleanTitle = String(title || '').trim() || 'Adsız not';
  const sep = text.startsWith('\n') ? '' : '\n';
  return `${makeFrontmatter(cleanTitle)}${sep}${text}`;
}

// Rename için: title satırını değiştirir/ekler, diğer satırlara dokunmaz.
function updateFrontmatterTitle(content, newTitle) {
  const loc = locateFrontmatter(content);
  const titleLine = `title: ${yamlQuote(newTitle)}`;
  if (!loc.has) {
    const body = String(content);
    return `${makeFrontmatter(newTitle)}${body.startsWith('\n') ? '' : '\n'}${body}`;
  }
  const lines = loc.lines.slice();
  let titleIdx = -1;
  for (let i = loc.openIndex + 1; i < loc.closeIndex; i += 1) {
    if (/^title\s*:/.test(stripCR(lines[i]))) { titleIdx = i; break; }
  }
  if (titleIdx !== -1) {
    const cr = lines[titleIdx].endsWith('\r') ? '\r' : '';
    lines[titleIdx] = titleLine + cr;
  } else {
    lines.splice(loc.openIndex + 1, 0, titleLine);
  }
  return lines.join('\n');
}

// Türkçe-duyarsız arama normalizasyonu: I↔ı↔i↔İ (hepsi "i"), NFD \u0307 silinir.
// Kırpma (trim) yapılmaz; gövde snippet indeksleri korunur.
function normalizeTurkish(str) {
  return String(str ?? '')
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i')
    .replace(/\u0307/g, '');
}

// Wikilink kimliği için Türkçe-duyarlı katlama: İ/I\u0307→i, I→ı ("Ilık" ≠ "ilik").
function foldWikiTr(str) {
  return String(str ?? '')
    .replace(/I\u0307/g, 'i')
    .replace(/İ/g, 'i')
    .replace(/I/g, 'ı')
    .toLocaleLowerCase('tr-TR')
    .replace(/\u0307/g, '')
    .trim();
}

function turkishIncludes(haystack, query) {
  const q = normalizeTurkish(query).trim();
  if (!q) return true;
  return normalizeTurkish(haystack).includes(q);
}

// Kod fence'leri ve satır içi backtick aralıkları dışındaki metin parçalarını
// rewriteSegment(segment) ile dönüştürür. Wikilink atomik taranır: bağlantı
// içindeki `kod` parçası linki bölmez, kod aralığı içindeki [[...]] ise değişmez.
function scanOutsideCode(content, rewriteSegment) {
  function isEscapedAt(s, idx) {
    let n = 0;
    for (let j = idx - 1; j >= 0 && s[j] === '\\'; j -= 1) n += 1;
    return n % 2 === 1;
  }

  function nextUnescapedTick(s, from) {
    let at = s.indexOf('`', from);
    while (at !== -1 && isEscapedAt(s, at)) at = s.indexOf('`', at + 1);
    return at;
  }

  function tickRunLength(s, at) {
    let run = 1;
    while (s[at + run] === '`') run += 1;
    return run;
  }

  function findTickClose(s, from, run) {
    const marker = '`'.repeat(run);
    let search = from;
    while (search < s.length) {
      const found = s.indexOf(marker, search);
      if (found === -1) return -1;
      if (s[found - 1] !== '`' && s[found + run] !== '`') return found;
      search = found + run;
    }
    return -1;
  }

  const lines = splitLines(content);

  function isQuoteLine(line) {
    return /^\s*>\s?/.test(line);
  }

  // parseBlocks'ın blok sınırlarıyla hizalı kaba sınır testi; çok satırlı
  // kod aralığı yeni bir blok başlıyorsa devam etmez.
  function isBlockBoundaryLine(line) {
    if (/^#{1,6}\s+/.test(line)) return true;
    if (/^\s*(?:[-*+](?:\s|$)|\d+[.)]\s)/.test(line)) return true;
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) return true;
    if (/^\s*!\[\[[^\]]+\]\]\s*$/.test(line)) return true;
    if (/^\s*!\[[^\]]*\]\([^)\s]+\)\s*$/.test(line)) return true;
    return false;
  }

  // Kod aralığı bir sonraki satırda kapanıyor mu? Aynı blok içinde ara;
  // boş satır, fence veya yeni blok sınırı kod aralığını bitirir.
  // Ardışık > satırları parseBlocks'ta tek alıntı bloğudur.
  function closesOnLaterLine(fromLine, run) {
    const openingQuote = isQuoteLine(stripCR(lines[fromLine]));
    for (let j = fromLine + 1; j < lines.length; j += 1) {
      const l = stripCR(lines[j]);
      if (!l.trim()) return false;
      const quoted = isQuoteLine(l);
      if (quoted !== openingQuote) return false;
      if (!quoted && (isFenceLine(l) || isBlockBoundaryLine(l))) return false;
      if (findTickClose(l, 0, run) !== -1) return true;
    }
    return false;
  }

  function rewriteLine(line, openRun, hasCloseAhead) {
    let out = '';
    let i = 0;
    let state = openRun || 0;
    if (state) {
      const close = findTickClose(line, 0, state);
      if (close === -1) return { out: out + line, state };
      out += line.slice(0, close + state);
      i = close + state;
      state = 0;
    }
    while (i < line.length) {
      const tick = nextUnescapedTick(line, i);
      const linkStart = line.indexOf('[[', i);
      if (linkStart !== -1 && (tick === -1 || linkStart < tick)) {
        const linkEnd = line.indexOf(']]', linkStart + 2);
        if (linkEnd !== -1) {
          out += rewriteSegment(line.slice(i, linkStart));
          out += rewriteSegment(line.slice(linkStart, linkEnd + 2));
          i = linkEnd + 2;
          continue;
        }
      }
      if (tick === -1) {
        out += rewriteSegment(line.slice(i));
        return { out, state: 0 };
      }
      out += rewriteSegment(line.slice(i, tick));
      const run = tickRunLength(line, tick);
      const close = findTickClose(line, tick + run, run);
      if (close === -1) {
        if (hasCloseAhead(run)) {
          out += line.slice(tick);
          return { out, state: run };
        }
        out += line.slice(tick, tick + run);
        i = tick + run;
        continue;
      }
      out += line.slice(tick, close + run);
      i = close + run;
    }
    return { out, state };
  }

  let fence = null;
  let inlineRun = 0;
  const out = [];
  for (let li = 0; li < lines.length; li += 1) {
    const rawLine = lines[li];
    const line = stripCR(rawLine);
    if (fence) {
      out.push(rawLine);
      if (isFenceClosingLine(line, fence)) fence = null;
      inlineRun = 0;
      continue;
    }
    const fenceInfo = isFenceLine(line);
    if (fenceInfo) {
      fence = fenceInfo;
      out.push(rawLine);
      inlineRun = 0;
      continue;
    }
    const result = rewriteLine(rawLine, inlineRun, (run) => closesOnLaterLine(li, run));
    inlineRun = result.state;
    out.push(result.out);
  }
  return out.join('\n');
}

// Wikilinkleri fenced code ve satır içi kod dışında yeniden yazar.
// oldNames: Set<string> (dosya gövdesi ve/veya eski frontmatter başlığı)
// newName: yeni dosya gövdesi (uzantısız)
// opts.oldFolder: tanımlıysa klasör önekli wikilinkler yalnızca klasör eşleşince güncellenir.
// preserve: hedefteki klasör öneki (varsa) ve #başlık/|alias korunur.
function rewriteWikilinks(content, oldNames, newName, opts = {}) {
  const wanted = new Set();
  for (const n of oldNames || []) {
    const t = String(n || '').trim();
    if (t) wanted.add(t);
  }
  if (!wanted.size || !newName) return { content: String(content), count: 0 };
  // Adaylar uzantılı da gelebilir ([[Not.md]] biçimi); karşılaştırmada
  // .md uzantısını at, çıktıda kanonik uzantısız biçimi kullan.
  const wantedNorm = new Set(
    [...wanted].map((s) => foldWikiTr(s.replace(/\.md$/i, ''))),
  );
  const hasOldFolder = !!(opts && typeof opts === 'object' && typeof opts.oldFolder === 'string');
  const oldFolderNorm = hasOldFolder
    ? foldWikiTr(opts.oldFolder.replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''))
    : null;

  let count = 0;
  const rewritten = scanOutsideCode(content, (segment) => segment.replace(/\[\[([^\]\n]+)\]\]/g, (whole, inner) => {
    // Hedefi ayır: ilk # veya | öncesi.
    const cutIdx = inner.search(/[#|]/);
    const targetRaw = cutIdx === -1 ? inner : inner.slice(0, cutIdx);
    const suffix = cutIdx === -1 ? '' : inner.slice(cutIdx);
    const target = targetRaw.trim();
    if (!target) return whole;
    const slashIdx = target.lastIndexOf('/');
    const stemPart = slashIdx === -1 ? target : target.slice(slashIdx + 1);
    const prefix = slashIdx === -1 ? '' : target.slice(0, slashIdx + 1);
    const stemNorm = foldWikiTr(stemPart.replace(/\.md$/i, ''));
    if (!wantedNorm.has(stemNorm)) return whole;
    if (prefix && hasOldFolder) {
      const prefixFolder = target.slice(0, slashIdx).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
      if (foldWikiTr(prefixFolder) !== oldFolderNorm) return whole;
    }
    count += 1;
    // Baş/son boşlukları koru (nadiren olur).
    const lead = targetRaw.match(/^\s*/)[0];
    const trail = targetRaw.match(/\s*$/)[0];
    void lead; void trail;
    return `[[${prefix}${newName}${suffix}]]`;
  }));
  return { content: rewritten, count };
}

// Klasör yeniden adlandırıldığında [[EskiKlasör/...]] wikilinklerini günceller.
function rewriteFolderPrefixInWikilinks(content, oldPrefix, newPrefix) {
  const oldClean = String(oldPrefix || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const newClean = String(newPrefix || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!oldClean || !newClean || oldClean === newClean) {
    return { content: String(content), count: 0 };
  }
  const oldSegs = oldClean.split('/');
  const oldSegsNorm = oldSegs.map((s) => foldWikiTr(s));

  let count = 0;
  const rewritten = scanOutsideCode(content, (segment) => segment.replace(/\[\[([^\]\n]+)\]\]/g, (whole, inner) => {
    const cutIdx = inner.search(/[#|]/);
    const targetRaw = cutIdx === -1 ? inner : inner.slice(0, cutIdx);
    const suffix = cutIdx === -1 ? '' : inner.slice(cutIdx);
    const target = targetRaw.trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (!target) return whole;
    const targetSegs = target.split('/');
    if (targetSegs.length <= oldSegs.length) return whole;
    const matches = oldSegsNorm.every((segNorm, idx) => foldWikiTr(targetSegs[idx]) === segNorm);
    if (!matches) return whole;
    const rest = targetSegs.slice(oldSegs.length).join('/');
    count += 1;
    return `[[${newClean}/${rest}${suffix}]]`;
  }));
  return { content: rewritten, count };
}

// Not taşındığında tam yol nitelikli [[EskiKlasör/Not]] wikilinklerini günceller.
function rewritePathInWikilinks(content, oldRelNoExt, newRelNoExt) {
  const oldClean = String(oldRelNoExt || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\.md$/i, '');
  const newClean = String(newRelNoExt || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\.md$/i, '');
  if (!oldClean || !newClean || oldClean === newClean) {
    return { content: String(content), count: 0 };
  }
  const oldNorm = foldWikiTr(oldClean);

  let count = 0;
  const rewritten = scanOutsideCode(content, (segment) => segment.replace(/\[\[([^\]\n]+)\]\]/g, (whole, inner) => {
    const cutIdx = inner.search(/[#|]/);
    const targetRaw = cutIdx === -1 ? inner : inner.slice(0, cutIdx);
    const suffix = cutIdx === -1 ? '' : inner.slice(cutIdx);
    const target = targetRaw.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\.md$/i, '');
    if (!target || foldWikiTr(target) !== oldNorm) return whole;
    count += 1;
    return `[[${newClean}${suffix}]]`;
  }));
  return { content: rewritten, count };
}

// Bir nottaki tüm [[...]] hedeflerini (kod blokları dışında) satır bağlamıyla döndürür.
function extractWikilinks(content) {
  const body = bodyWithoutFrontmatter(content);
  const lines = splitLines(body);
  const results = [];
  let fence = null;
  for (const rawLine of lines) {
    const line = stripCR(rawLine);
    if (fence) {
      if (isFenceClosingLine(line, fence)) fence = null;
      continue;
    }
    const fenceInfo = isFenceLine(line);
    if (fenceInfo) { fence = fenceInfo; continue; }
    const cleaned = line.replace(/`[^`]*`/g, ' ');
    const re = /\[\[([^\]\n]+)\]\]/g;
    let m;
    // eslint-disable-next-line no-cond-assign
    while ((m = re.exec(cleaned)) !== null) {
      // ![[...]] gömülü ekleri hariç tut
      if (m.index > 0 && cleaned[m.index - 1] === '!') continue;
      const inner = m[1];
      const cutIdx = inner.search(/[#|]/);
      const target = (cutIdx === -1 ? inner : inner.slice(0, cutIdx)).trim().replace(/\.md$/i, '');
      if (target) {
        results.push({ target, excerpt: line.trim().slice(0, 140) });
      }
    }
  }
  return results;
}

// Not başka derinlikte bir klasöre taşındığında göreli assets/ linklerini günceller.
function rewriteAssetDepth(content, oldDepth, newDepth) {
  if (oldDepth === newDepth) return String(content);
  const nextPrefix = newDepth > 0 ? '../'.repeat(newDepth) : './';
  return String(content).replace(
    /(\[[^\]]*\]\()(?:\.\.?\/)+assets\/([^)\s]+)(\))/g,
    `$1${nextPrefix}assets/$2$3`,
  );
}

module.exports = {
  parseFrontmatter,
  bodyWithoutFrontmatter,
  extractHeadings,
  extractTags,
  extractWikilinks,
  rewriteAssetDepth,
  resolveTitle,
  basenameWithoutExt,
  sanitizeNoteStem,
  cleanFilenameChars,
  makeFrontmatter,
  makeSkeleton,
  ensureFrontmatter,
  updateFrontmatterTitle,
  normalizeTurkish,
  foldWikiTr,
  turkishIncludes,
  rewriteWikilinks,
  rewriteFolderPrefixInWikilinks,
  rewritePathInWikilinks,
};
