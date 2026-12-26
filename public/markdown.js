// markdown.js — Kayıpsız Markdown okuma/yazma + güvenli yardımcılar.
// Bu modül DOM'a dokunmaz; yalnızca ham metin <-> blok modeli dönüşümü yapar.

let _uid = 0;
export function uid() {
  _uid += 1;
  return `b${Date.now().toString(36)}${_uid.toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i;
export function isImageName(name) {
  return IMAGE_EXT.test(String(name || ""));
}

const AUDIO_EXT = /\.(mp3|m4a|wav|ogg|oga|opus|webm|weba|flac|aac)$/i;
export function isAudioName(name) {
  return AUDIO_EXT.test(String(name || "").split(/[?#]/)[0]);
}

function decodeLocalAudioHref(href) {
  if (!href || typeof href !== "string") return null;
  let h = href.trim();
  if (!h || h.startsWith("/") || /^[a-z][a-z0-9+.-]*:/i.test(h)) return null;
  try { h = decodeURIComponent(h); } catch (_) { /* olduğu gibi kullan */ }
  if (!isAudioName(h)) return null;
  return h;
}

/** Türkçe-duyarsız arama için katlama: i/İ/ı/I hepsi "i" olur. */
export function foldTr(str) {
  return String(str || "")
    .toLocaleLowerCase("tr-TR")
    .replace(/[ı]/g, "i")
    .replace(/[̇]/g, "i")
    .trim();
}

/**
 * Wikilink kimliği için Türkçe-duyarlı katlama. Aramadaki geniş "i"
 * eşleşmesinden farklı olarak I→ı, İ→i yapar; böylece "Ilık" ile "ilik"
 * aynı hedef sanılmaz. Harf büyüklüğü farkı yine eşleşir.
 */
export function foldWikiTr(str) {
  return String(str || "")
    .replace(/İ/g, "i")
    .replace(/I/g, "ı")
    .toLocaleLowerCase("tr-TR")
    .trim();
}

export function isSafeUrl(url) {
  if (typeof url !== "string") return false;
  const u = url.trim();
  if (!u || /[\u0000-\u0020\u007f]/.test(u)) return false;
  if (u.startsWith("//")) return false;
  const m = u.match(/^([a-z][a-z0-9+.-]*):/i);
  if (!m) return true; // göreli yol ("./assets/x", "/api/...", "#bölüm")
  const scheme = m[1].toLowerCase();
  return scheme === "http" || scheme === "https" || scheme === "mailto" || scheme === "tel";
}

/**
 * "./assets/dosya", "../assets/dosya", "assets/dosya", "/assets/dosya"
 * veya "/api/assets/dosya" -> "dosya".
 */
export function assetNameFromHref(href) {
  if (!href || typeof href !== "string") return null;
  let h = href.trim();
  try { h = decodeURIComponent(h); } catch (_) { /* olduğu gibi kullan */ }
  let name = null;
  if (h.startsWith("/api/assets/")) name = h.slice("/api/assets/".length);
  else {
    const rel = h.match(/^(?:\.{1,2}\/)*assets\/(.+)$/);
    if (rel) name = rel[1];
    else if (h.startsWith("/assets/")) name = h.slice("/assets/".length);
  }
  if (!name || name.includes("/") || name.includes("\\") || name === "." || name === "..") return null;
  return name;
}

/** Asset adını Markdown bağlantısında güvenle kullanılacak biçime çevirir. */
export function encodeAssetName(name) {
  return encodeURIComponent(String(name || "")).replace(/[()'!*]/g, (c) =>
    `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/**
 * Notun klasör derinliğine göre vault/assets dosyasına göreli Markdown yolu.
 * Kökte "./assets/...", alt klasörde "../assets/..." üretir.
 */
export function assetHref(name, notePath) {
  const depth = String(notePath || "").split("/").filter(Boolean).length - 1;
  const up = depth > 0 ? "../".repeat(depth) : "./";
  return `${up}assets/${encodeAssetName(name)}`;
}

/** Fotoğraf/görsel URL'si için izinli kaynaklar:alnız /api/assets/ veya http(s). */
export function isSafeImageSrc(url) {
  if (!url || typeof url !== "string") return false;
  const u = url.trim();
  if (u.startsWith("/api/assets/")) return true;
  if (assetNameFromHref(u)) return true;
  return /^https?:\/\//i.test(u);
}

// ---------------------------------------------------------------- YouTube

const YT_ID = /^[A-Za-z0-9_-]{6,}$/;

export function parseYouTubeId(url) {
  if (!url || typeof url !== "string") return null;
  let u;
  try { u = new URL(url.trim()); } catch (_) { return null; }
  const host = u.hostname.toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
  if (host === "youtu.be") {
    const id = u.pathname.split("/").filter(Boolean)[0];
    return id && YT_ID.test(id) ? id : null;
  }
  if (host === "youtube.com" || host === "music.youtube.com" || host === "youtube-nocookie.com") {
    const v = u.searchParams.get("v");
    if (v && YT_ID.test(v)) return v;
    const parts = u.pathname.split("/").filter(Boolean);
    if ((parts[0] === "shorts" || parts[0] === "embed" || parts[0] === "live" || parts[0] === "v") && parts[1] && YT_ID.test(parts[1])) {
      return parts[1];
    }
  }
  return null;
}

export function isYouTubeUrl(url) {
  return parseYouTubeId(url) !== null;
}

export function youtubeThumb(videoId, quality = "hqdefault") {
  return `https://i.ytimg.com/vi/${videoId}/${quality}.jpg`;
}

// ---------------------------------------------------------------- Frontmatter

/**
 * Başlangıçtaki YAML frontmatter'ı ham olarak söker. Backend ile aynı
 * satır tabanlı kuralları kullanır: BOM, boş frontmatter ve "..." kapanışı.
 * Döndürür: { frontmatter: "---\n...\n---\n" (ya da ""), body }
 */
export function parseFrontmatter(content) {
  const text = String(content || "");
  if (!text) return { frontmatter: "", body: text };
  const lines = text.split("\n");
  const opens = lines[0].replace(/^\uFEFF/, "").replace(/\r$/, "").trim() === "---";
  if (!opens) return { frontmatter: "", body: text };
  let close = -1;
  for (let i = 1; i < lines.length; i += 1) {
    const t = lines[i].replace(/\r$/, "").trim();
    if (t === "---" || t === "...") { close = i; break; }
  }
  if (close === -1) return { frontmatter: "", body: text };
  let fm = lines.slice(0, close + 1).join("\n");
  fm += close + 1 < lines.length ? "\n" : "";
  if (!fm.endsWith("\n")) fm += "\n";
  const body = lines.slice(close + 1).join("\n");
  // Kapanış satırından sonra kalan ilk \n zaten fm'e eklendi; body ondan sonrası.
  return { frontmatter: fm, body };
}

// ---------------------------------------------------------------- Inline

/**
 * Inline Markdown'ı token listesine çevirir. Token türleri:
 * text | strong | em | code | link | wikilink | embedImage
 * strong/em tokenları `children` taşır (iç içe ayrıştırma).
 */
export function parseInline(raw) {
  const s = String(raw || "");
  const tokens = [];
  let buf = "";
  const flush = () => {
    if (buf) { tokens.push({ type: "text", text: buf }); buf = ""; }
  };
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    // Kaçış: \* \` \[ vb. harfi olduğu gibi yazar.
    if (ch === "\\" && i + 1 < s.length && /[*`[\]!#>|\\-]/.test(s[i + 1])) {
      buf += s[i + 1]; i += 2; continue;
    }
    // Görsel gömme ![[dosya.png]]
    if (s.startsWith("![[", i)) {
      const end = s.indexOf("]]", i + 3);
      if (end !== -1) {
        flush();
        const inner = s.slice(i + 3, end);
        tokens.push({ type: "embedImage", name: inner.split("|")[0].trim(), raw: inner });
        i = end + 2; continue;
      }
    }
    // Satır içi standart görsel ![alt](url): biçimi birebir koru.
    if (s.startsWith("![", i)) {
      const labelEnd = s.indexOf("](", i + 2);
      if (labelEnd !== -1) {
        const urlEnd = s.indexOf(")", labelEnd + 2);
        if (urlEnd !== -1) {
          flush();
          const raw = s.slice(i, urlEnd + 1);
          tokens.push({
            type: "inlineImage",
            alt: s.slice(i + 2, labelEnd),
            url: s.slice(labelEnd + 2, urlEnd).trim(),
            raw,
          });
          i = urlEnd + 1; continue;
        }
      }
    }
    // Wikilink [[Not#Başlık|Etiket]]
    if (s.startsWith("[[", i)) {
      const end = s.indexOf("]]", i + 2);
      if (end !== -1) {
        flush();
        const inner = s.slice(i + 2, end);
        const [beforeAlias, ...aliasParts] = inner.split("|");
        const alias = aliasParts.join("|").trim();
        const hashIdx = beforeAlias.indexOf("#");
        const title = (hashIdx === -1 ? beforeAlias : beforeAlias.slice(0, hashIdx)).trim();
        const heading = hashIdx === -1 ? "" : beforeAlias.slice(hashIdx + 1).trim();
        tokens.push({ type: "wikilink", title, heading, alias, raw: inner });
        i = end + 2; continue;
      }
    }
    // Kod `...`
    if (ch === "`") {
      const end = s.indexOf("`", i + 1);
      if (end !== -1 && end > i + 1) {
        flush();
        tokens.push({ type: "code", text: s.slice(i + 1, end) });
        i = end + 1; continue;
      }
    }
    // Kalın **...**
    if (s.startsWith("**", i)) {
      const end = s.indexOf("**", i + 2);
      if (end !== -1 && end > i + 2) {
        flush();
        tokens.push({ type: "strong", children: parseInline(s.slice(i + 2, end)) });
        i = end + 2; continue;
      }
    }
    // Üstü çizili ~~...~~
    if (s.startsWith("~~", i)) {
      const end = s.indexOf("~~", i + 2);
      if (end !== -1 && end > i + 2) {
        flush();
        tokens.push({ type: "del", children: parseInline(s.slice(i + 2, end)) });
        i = end + 2; continue;
      }
    }
    // İtalik *...*
    if (ch === "*") {
      const end = s.indexOf("*", i + 1);
      if (end !== -1 && end > i + 1 && s[i + 1] !== " " && s[end - 1] !== " ") {
        flush();
        tokens.push({ type: "em", children: parseInline(s.slice(i + 1, end)) });
        i = end + 1; continue;
      }
    }
    // Bağlantı [metin](url)
    if (ch === "[") {
      const labelEnd = s.indexOf("](", i + 1);
      if (labelEnd !== -1) {
        const urlEnd = s.indexOf(")", labelEnd + 2);
        if (urlEnd !== -1) {
          const url = s.slice(labelEnd + 2, urlEnd).trim();
          if (url && !/\s/.test(url)) {
            flush();
            tokens.push({
              type: "link",
              url,
              safe: isSafeUrl(url),
              children: parseInline(s.slice(i + 1, labelEnd)),
              raw: s.slice(i, urlEnd + 1),
            });
            i = urlEnd + 1; continue;
          }
        }
      }
    }
    buf += ch; i += 1;
  }
  flush();
  return tokens;
}

/** Ham inline metnin düz (işaretlerden arınmış) görünümü. */
export function stripInline(raw) {
  const walk = (toks) => toks.map((t) => {
    if (t.type === "text" || t.type === "code") return t.text;
    if (t.type === "strong" || t.type === "em" || t.type === "del" || t.type === "link") return walk(t.children || []);
    // Alias da biçim içerebilir ([[Not|**Kararlar**]]); başlık hedefi için
    // görünen düz metni çıkar. Başlık-only linkte (#Başlık) heading görünür.
    if (t.type === "wikilink") return walk(parseInline(t.alias || t.title || t.heading));
    if (t.type === "embedImage") return t.name || "";
    return "";
  }).join("");
  // ***...*** gibi iç içe biçimler tek geçişte tam arınmayabilir.
  let text = String(raw || "");
  for (let pass = 0; pass < 8; pass += 1) {
    const next = walk(parseInline(text));
    if (next === text) return next;
    text = next;
  }
  return text;
}

// ---------------------------------------------------------------- Blok ayrıştırma

function youtubeBlockFromLink(title, url) {
  const videoId = parseYouTubeId(url);
  return {
    id: uid(), type: "youtube",
    url, videoId,
    title: title && title.trim() ? title.trim() : "YouTube videosu",
    authorName: "", thumbnail: videoId ? youtubeThumb(videoId) : "",
    status: "ready", warning: "",
  };
}

function linkPreviewBlock(title, url, rawMarkdown) {
  return {
    id: uid(), type: "linkPreview", url,
    title: title && title.trim() ? title.trim() : url,
    rawMarkdown, status: "idle", preview: null,
  };
}

function indentLen(s) {
  return String(s || "").replace(/\t/g, "  ").length;
}

function classifyLine(line) {
  const trimmed = line.trimEnd();
  const fence = trimmed.match(/^(`{3,}|~{3,})(.*)$/);
  if (fence) {
    const info = fence[2].replace(/\s+$/, "");
    // Backtick fence info string'i backtick içeremez.
    if (fence[1][0] !== "`" || !info.includes("`")) {
      return { kind: "fence", fence: fence[1], info, lang: info.trim().split(/\s+/)[0] || "" };
    }
  }
  if (/^\s*<details(?:\s[^>]*)?>/i.test(trimmed)) return { kind: "details" };
  if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(trimmed)) return { kind: "hr" };
  const h = trimmed.match(/^(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/);
  if (h) return { kind: "heading", level: h[1].length, text: h[2] };
  const todo = trimmed.match(/^(\s*)-\s+\[( |x|X)\]\s*(.*)$/);
  if (todo) return { kind: "todo", checked: todo[2].toLowerCase() === "x", text: todo[3], indent: indentLen(todo[1]) };
  const bullet = trimmed.match(/^(\s*)[-*+]\s+(.*)$/) || trimmed.match(/^(\s*)[-*+]\s*$/);
  if (bullet) return { kind: "bullet", text: bullet[2] || "", indent: indentLen(bullet[1]) };
  const num = trimmed.match(/^(\s*)(\d+)[.)]\s+(.*)$/) || trimmed.match(/^(\s*)(\d+)[.)]\s*$/);
  if (num) return { kind: "numbered", text: num[3] || "", indent: indentLen(num[1]), number: parseInt(num[2], 10) };
  const quote = trimmed.match(/^\s*>\s?(.*)$/);
  if (quote) return { kind: "quote", text: quote[1] };
  // Tek satırlık medya / bağlantı blokları
  const embed = trimmed.match(/^!\[\[([^\]]+)\]\]\s*$/);
  if (embed) {
    const inner = embed[1];
    const [rawTarget, ...aliasParts] = inner.split("|");
    const target = rawTarget.trim();
    const alias = aliasParts.join("|").trim();
    if (isImageName(target)) return { kind: "image", name: target, url: "", alt: target, embedRaw: inner };
    if (isAudioName(target)) {
      const base = target.split("/").pop() || target;
      return { kind: "audio", name: base, path: target, title: alias || base, embedRaw: inner };
    }
    return { kind: "file", name: target, embedRaw: inner };
  }
  const mdImage = trimmed.match(/^!\[([^\]]*)\]\(([^)\s]+)\)\s*$/);
  if (mdImage) {
    const href = mdImage[2].trim();
    const localAudio = decodeLocalAudioHref(href);
    if (localAudio) {
      const base = localAudio.split("/").pop() || localAudio;
      return { kind: "audio", name: base, path: localAudio, title: mdImage[1] || base, mdRaw: trimmed };
    }
    const asset = assetNameFromHref(href);
    if (asset) return { kind: "image", name: asset, url: "", alt: mdImage[1] || asset, mdRaw: trimmed };
    if (/^https?:\/\//i.test(href)) return { kind: "image", name: "", url: href, alt: mdImage[1], mdRaw: trimmed };
    return { kind: "paragraph", text: trimmed };
  }
  const mdLink = trimmed.match(/^\[([^\]]+)\]\(([^)\s]+)\)\s*$/);
  if (mdLink) {
    const href = mdLink[2].trim();
    const localAudio = decodeLocalAudioHref(href);
    if (localAudio) {
      const base = localAudio.split("/").pop() || localAudio;
      return { kind: "audio", name: base, path: localAudio, title: mdLink[1] || base, mdRaw: trimmed };
    }
    const asset = assetNameFromHref(href);
    if (asset && !isImageName(asset)) return { kind: "file", name: asset, mdRaw: trimmed };
    if (isYouTubeUrl(href)) return { kind: "youtube", title: mdLink[1], url: href };
    try {
      const u = new URL(href);
      if ((u.protocol === "http:" || u.protocol === "https:") && !u.username && !u.password) {
        return { kind: "linkPreview", title: mdLink[1], url: href, rawMarkdown: trimmed };
      }
    } catch (_) { /* paragraf olarak koru */ }
  }
  if (isYouTubeUrl(trimmed) && /^\S+$/.test(trimmed)) {
    return { kind: "youtube", title: "YouTube videosu", url: trimmed };
  }
  if (/^https?:\/\/\S+$/i.test(trimmed)) {
    try {
      const u = new URL(trimmed);
      if (!u.username && !u.password) return { kind: "linkPreview", title: trimmed, url: trimmed, rawMarkdown: trimmed };
    } catch (_) { /* düz paragraf olarak koru */ }
  }
  return null;
}

function splitTableRow(line) {
  let s = String(line || "").trim();
  if (!s.includes("|")) return null;
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells = [];
  let buf = "";
  let inCode = false;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (ch === "\\" && i + 1 < s.length && s[i + 1] === "|") {
      buf += "\\|";
      i += 1;
      continue;
    }
    if (ch === "`") {
      inCode = !inCode;
      buf += ch;
      continue;
    }
    if (ch === "|" && !inCode) {
      cells.push(buf.trim());
      buf = "";
      continue;
    }
    buf += ch;
  }
  cells.push(buf.trim());
  return cells;
}

function parseTableAlignRow(line, colCount) {
  const cells = splitTableRow(line);
  if (!cells || cells.length !== colCount || colCount < 1) return null;
  const aligns = [];
  for (const raw of cells) {
    const c = raw.trim();
    if (!/^:?-{1,}:?$/.test(c)) return null;
    const left = c.startsWith(":");
    const right = c.endsWith(":");
    aligns.push(left && right ? "center" : right ? "right" : left ? "left" : "");
  }
  return aligns;
}

function isTableStart(lines, idx) {
  if (idx + 1 >= lines.length) return false;
  const headerLine = lines[idx];
  const sepLine = lines[idx + 1];
  if (!headerLine || !sepLine || !headerLine.includes("|") || !sepLine.includes("|")) return false;
  if (classifyLine(headerLine)) return false;
  const headers = splitTableRow(headerLine);
  if (!headers || headers.length < 1) return false;
  return parseTableAlignRow(sepLine, headers.length) !== null;
}

function parseTableBlock(lines, startIdx) {
  if (!isTableStart(lines, startIdx)) return null;
  const headers = splitTableRow(lines[startIdx]);
  const aligns = parseTableAlignRow(lines[startIdx + 1], headers.length);
  const rows = [];
  let j = startIdx + 2;
  while (j < lines.length) {
    const line = lines[j];
    if (!line.trim() || !line.includes("|") || classifyLine(line)) break;
    const cells = splitTableRow(line);
    if (!cells) break;
    const normalized = Array.from({ length: headers.length }, (_, k) => cells[k] ?? "");
    rows.push(normalized);
    j += 1;
  }
  return {
    block: { id: uid(), type: "table", headers, aligns, rows },
    nextIndex: j,
  };
}

function countDetailsDelta(line) {
  const opens = (String(line || "").match(/<details(?:\s[^>]*)?>/gi) || []).length;
  const closes = (String(line || "").match(/<\/details>/gi) || []).length;
  return opens - closes;
}

function parseDetailsBlock(lines, startIdx) {
  const firstLine = lines[startIdx];
  const openMatch = firstLine.match(/^\s*(<details(?:\s[^>]*)?>)(.*)$/i);
  if (!openMatch) return null;
  const openTag = openMatch[1];
  const afterOpen = openMatch[2] || "";
  const defaultOpen = /\sopen(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?(?=\s|>)/i.test(openTag);

  let depth = 1 + countDetailsDelta(afterOpen);
  if (depth <= 0) {
    const closePos = afterOpen.toLowerCase().lastIndexOf("</details>");
    if (closePos === -1) return null;
    const trailing = afterOpen.slice(closePos + "</details>".length);
    if (trailing.trim()) return null;
    const innerRaw = afterOpen.slice(0, closePos);
    const sm = innerRaw.match(/^\s*<summary(?:\s[^>]*)?>([\s\S]*?)<\/summary>([\s\S]*)$/i);
    return {
      block: {
        id: uid(),
        type: "details",
        openTag,
        defaultOpen,
        isOpen: defaultOpen,
        summary: sm ? sm[1].trim() : "",
        text: sm ? sm[2].trim() : innerRaw.trim(),
        hasSummary: !!sm,
        sameLineSummary: true,
        singleLine: true,
        blankAfterSummary: false,
        blankBeforeClose: false,
      },
      nextIndex: startIdx + 1,
    };
  }

  let fence = null;
  const collected = [];
  let closeLineIdx = -1;
  for (let j = startIdx + 1; j < lines.length; j += 1) {
    const raw = lines[j];
    const t = raw.trimEnd();
    if (fence) {
      const closeFence = t.match(/^\s{0,3}(`{3,}|~{3,})\s*$/);
      if (closeFence && closeFence[1][0] === fence.char && closeFence[1].length >= fence.length) {
        fence = null;
      }
      collected.push(raw);
      continue;
    }
    const openFence = t.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
    if (openFence && (openFence[1][0] !== "`" || !openFence[2].includes("`"))) {
      fence = { char: openFence[1][0], length: openFence[1].length };
      collected.push(raw);
      continue;
    }
    depth += countDetailsDelta(raw);
    if (depth <= 0) {
      const closePos = raw.toLowerCase().lastIndexOf("</details>");
      const beforeClose = closePos === -1 ? "" : raw.slice(0, closePos);
      if (beforeClose.trim()) collected.push(beforeClose);
      closeLineIdx = j;
      break;
    }
    collected.push(raw);
  }
  if (closeLineIdx === -1) return null;

  let summary = "";
  let hasSummary = false;
  let sameLineSummary = false;
  let bodyLines = collected.slice();

  if (afterOpen.trim()) {
    const sm = afterOpen.match(/^\s*<summary(?:\s[^>]*)?>([\s\S]*?)<\/summary>\s*(.*)$/i);
    if (sm) {
      summary = sm[1].trim();
      hasSummary = true;
      sameLineSummary = true;
      if (sm[2] && sm[2].trim()) bodyLines.unshift(sm[2]);
    } else {
      bodyLines.unshift(afterOpen.trim());
    }
  } else {
    const firstNonBlank = bodyLines.findIndex((l) => l.trim() !== "");
    if (firstNonBlank !== -1) {
      const sm = bodyLines[firstNonBlank].match(/^\s*<summary(?:\s[^>]*)?>([\s\S]*?)<\/summary>\s*(.*)$/i);
      if (sm) {
        summary = sm[1].trim();
        hasSummary = true;
        const rest = sm[2];
        bodyLines = bodyLines.slice(firstNonBlank + 1);
        if (rest && rest.trim()) bodyLines.unshift(rest);
      } else {
        const smOpen = bodyLines[firstNonBlank].match(/^\s*<summary(?:\s[^>]*)?>(.*)$/i);
        if (smOpen) {
          const sumParts = [smOpen[1]];
          let sumCloseIdx = -1;
          let sumTrailing = "";
          for (let k = firstNonBlank + 1; k < bodyLines.length; k += 1) {
            const endPos = bodyLines[k].toLowerCase().indexOf("</summary>");
            if (endPos !== -1) {
              sumParts.push(bodyLines[k].slice(0, endPos));
              sumTrailing = bodyLines[k].slice(endPos + "</summary>".length);
              sumCloseIdx = k;
              break;
            }
            sumParts.push(bodyLines[k]);
          }
          if (sumCloseIdx !== -1) {
            summary = sumParts.map((s) => s.trim()).filter(Boolean).join(" ");
            hasSummary = true;
            bodyLines = bodyLines.slice(sumCloseIdx + 1);
            if (sumTrailing.trim()) bodyLines.unshift(sumTrailing.trim());
          }
        }
      }
    }
  }

  let blankAfterSummary = false;
  let blankBeforeClose = false;
  while (bodyLines.length && /^\s*$/.test(bodyLines[0])) {
    blankAfterSummary = true;
    bodyLines.shift();
  }
  while (bodyLines.length && /^\s*$/.test(bodyLines[bodyLines.length - 1])) {
    blankBeforeClose = true;
    bodyLines.pop();
  }
  const text = bodyLines.join("\n");
  if (!text) blankBeforeClose = false;

  return {
    block: {
      id: uid(),
      type: "details",
      openTag,
      defaultOpen,
      isOpen: defaultOpen,
      summary,
      text,
      hasSummary,
      sameLineSummary,
      singleLine: false,
      blankAfterSummary,
      blankBeforeClose,
    },
    nextIndex: closeLineIdx + 1,
  };
}

/** Gövde Markdown'ını blok listesine çevirir. */
export function parseBlocks(body) {
  const lines = String(body || "").replace(/\r\n/g, "\n").split("\n");
  const blocks = [];
  let i = 0;
  let blankPending = false;
  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*$/.test(line)) { blankPending = true; i += 1; continue; }
    const c = classifyLine(line);
    const hadBlankBefore = blankPending;
    blankPending = false;

    if (c && c.kind === "details") {
      const parsedDetails = parseDetailsBlock(lines, i);
      if (parsedDetails) {
        blocks.push(parsedDetails.block);
        i = parsedDetails.nextIndex;
        continue;
      }
    }

    if (c && c.kind === "fence") {
      const markerChar = c.fence[0];
      const closeRe = new RegExp(`^${markerChar}{${c.fence.length},}\\s*$`);
      const codeLines = [];
      i += 1;
      while (i < lines.length && !closeRe.test(lines[i].trimEnd())) {
        codeLines.push(lines[i]); i += 1;
      }
      i += 1; // kapanış fence'i atla (varsa)
      const rawCode = codeLines.join("\n");
      if (c.lang.toLowerCase() === "murekkep-db") {
        try {
          const parsed = JSON.parse(rawCode);
          if (parsed && typeof parsed === "object" && Array.isArray(parsed.columns) && Array.isArray(parsed.rows)) {
            blocks.push({ id: uid(), type: "database", fence: c.fence, info: c.info, data: parsed });
            continue;
          }
        } catch (_) { /* bozuk JSON ham kod bloğu olarak güvenle korunur */ }
      }
      blocks.push({ id: uid(), type: "code", lang: c.lang, info: c.info, fence: c.fence, code: rawCode, text: "" });
      continue;
    }
    if (c && c.kind === "hr") {
      blocks.push({ id: uid(), type: "hr" }); i += 1; continue;
    }
    if (c && c.kind === "heading") {
      blocks.push({ id: uid(), type: "heading", level: c.level, text: c.text }); i += 1; continue;
    }
    if (c && (c.kind === "todo" || c.kind === "bullet" || c.kind === "numbered")) {
      const blk = { id: uid(), type: c.kind, text: c.text, checked: !!c.checked, indent: c.indent || 0, number: c.number, blankBefore: hadBlankBefore };
      if (blk.type === "numbered" && hadBlankBefore && blocks.length && blocks[blocks.length - 1].type === "numbered") {
        blk.newGroup = true;
      }
      blocks.push(blk);
      i += 1; continue;
    }
    if (c && c.kind === "quote") {
      const parts = [c.text];
      i += 1;
      while (i < lines.length) {
        const q = classifyLine(lines[i]);
        if (q && q.kind === "quote") { parts.push(q.text); i += 1; } else break;
      }
      const cm = parts[0].trim().match(/^\[!([a-zA-Z]+)\](?:\s+(.*))?$/);
      if (cm) {
        blocks.push({
          id: uid(),
          type: "callout",
          calloutType: cm[1].toLowerCase(),
          title: (cm[2] || "").trim(),
          text: parts.slice(1).join("\n"),
        });
      } else {
        blocks.push({ id: uid(), type: "quote", text: parts.join("\n") });
      }
      continue;
    }
    if (c && c.kind === "image") {
      blocks.push({ id: uid(), type: "image", name: c.name || "", url: c.url || "", alt: c.alt || c.name || "", embedRaw: c.embedRaw, mdRaw: c.mdRaw });
      i += 1; continue;
    }
    if (c && c.kind === "audio") {
      blocks.push({
        id: uid(), type: "audio",
        name: c.name || "", path: c.path || c.name || "", title: c.title || c.name || "",
        embedRaw: c.embedRaw, mdRaw: c.mdRaw,
      });
      i += 1; continue;
    }
    if (c && c.kind === "file") {
      blocks.push({ id: uid(), type: "file", name: c.name, embedRaw: c.embedRaw, mdRaw: c.mdRaw });
      i += 1; continue;
    }
    if (c && c.kind === "youtube") {
      blocks.push(youtubeBlockFromLink(c.title, c.url));
      i += 1; continue;
    }
    if (c && c.kind === "linkPreview") {
      blocks.push(linkPreviewBlock(c.title, c.url, c.rawMarkdown));
      i += 1; continue;
    }

    if (!c && isTableStart(lines, i)) {
      const parsedTable = parseTableBlock(lines, i);
      if (parsedTable) {
        blocks.push(parsedTable.block);
        i = parsedTable.nextIndex;
        continue;
      }
    }

    // Paragraf: ardışık düz satırları korur (satır sonları \n olarak saklanır)
    // + Setext başlık desteği (satır + === / ---)
    const parts = [line];
    i += 1;
    while (i < lines.length) {
      const next = lines[i];
      if (/^\s*$/.test(next)) break;
      if (/^\s*=+\s*$/.test(next)) {
        blocks.push({ id: uid(), type: "heading", level: 1, text: parts.join("\n").trim() });
        parts.length = 0; i += 1; break;
      }
      if (/^\s*-+\s*$/.test(next) && next.trim().length >= 3) {
        blocks.push({ id: uid(), type: "heading", level: 2, text: parts.join("\n").trim() });
        parts.length = 0; i += 1; break;
      }
      if (isTableStart(lines, i)) break;
      const nc = classifyLine(next);
      if (nc) break;
      parts.push(next); i += 1;
    }
    if (parts.length) blocks.push({ id: uid(), type: "paragraph", text: parts.join("\n") });
  }
  if (!blocks.length) blocks.push({ id: uid(), type: "paragraph", text: "" });
  return blocks;
}

// ---------------------------------------------------------------- Blok yazma

const LIST_TYPES = new Set(["bullet", "todo", "numbered"]);

function escapeLinkText(title) {
  return String(title || "").replace(/[\[\]\n]/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Fence info string'indeki dil belirtecini değiştirir, kalan nitelikleri
 * (örn. title="x") korur. Editörde dil alanı düzenlendiğinde kullanılır.
 */
export function fenceInfoWithLang(info, lang) {
  const raw = String(info ?? "");
  const lead = raw.match(/^\s*/)[0];
  const body = raw.slice(lead.length);
  const rest = body.replace(/^\S*/, "");
  const nextLang = String(lang ?? "").trim();
  if (!nextLang) {
    const tail = rest.replace(/\s+$/, "");
    return tail.trim() ? `${lead}${tail}` : "";
  }
  return `${lead}${nextLang}${rest}`;
}

function blockToMarkdown(block, numberedIndex, ctx = {}) {
  const text = String(block.text || "").replace(/\n+$/, "");
  const indent = " ".repeat(Math.max(0, block.indent || 0));
  switch (block.type) {
    case "heading": return `${"#".repeat(Math.min(6, Math.max(1, block.level || 1)))} ${text}`.trimEnd();
    case "paragraph": return text.replace(/[ \t]+$/, "");
    case "todo": return `${indent}- [${block.checked ? "x" : " "}] ${text}`.trimEnd();
    case "bullet": return `${indent}- ${text}`.trimEnd();
    case "numbered": return `${indent}${numberedIndex}. ${text}`.trimEnd();
    case "quote":
      return text.split("\n").map((l) => (l ? `> ${l}` : ">")).join("\n");
    case "callout": {
      const kind = String(block.calloutType || "info").toLowerCase();
      const titlePart = String(block.title || "").trim();
      const head = titlePart ? `> [!${kind}] ${titlePart}` : `> [!${kind}]`;
      if (!text) return head;
      const bodyLines = text.split("\n").map((l) => (l ? `> ${l}` : ">")).join("\n");
      return `${head}\n${bodyLines}`;
    }
    case "code": {
      const fence = block.fence && /^[`~]{3,}$/.test(block.fence) ? block.fence : "```";
      const info = block.info != null
        ? fenceInfoWithLang(block.info, block.lang)
        : (block.lang ? ` ${block.lang}` : "");
      return fence + info + "\n" + String(block.code || "") + "\n" + fence;
    }
    case "hr": return "---";
    case "image": {
      if (block.embedRaw) return `![[${block.embedRaw}]]`;
      if (block.mdRaw) return block.mdRaw;
      if (block.name) return `![[${block.name}]]`;
      if (block.url) return `![${escapeLinkText(block.alt || "")}](${block.url})`;
      return "";
    }
    case "file": {
      if (block.embedRaw) return `![[${block.embedRaw}]]`;
      if (block.mdRaw) return block.mdRaw;
      return block.name ? `[${escapeLinkText(block.name)}](${assetHref(block.name, ctx.notePath)})` : "";
    }
    case "audio": {
      if (block.embedRaw) return `![[${block.embedRaw}]]`;
      if (block.mdRaw) return block.mdRaw;
      const target = block.path || block.name;
      return target ? `![[${target}]]` : "";
    }
    case "youtube": {
      if (!block.url) return "";
      const title = escapeLinkText(block.title) || "YouTube videosu";
      return `[${title}](${block.url})`;
    }
    case "linkPreview": {
      if (block.rawMarkdown) return block.rawMarkdown;
      if (!block.url) return "";
      const title = escapeLinkText(block.title) || block.url;
      return `[${title}](${block.url})`;
    }
    case "details": {
      const openTag = block.openTag || (block.defaultOpen ? "<details open>" : "<details>");
      const summaryText = String(block.summary || "").trim();
      const hasSummary = block.hasSummary !== false && (block.hasSummary === true || summaryText !== "");
      const body = String(block.text || "").replace(/^\n+|\n+$/g, "");
      if (block.singleLine && !body.includes("\n")) {
        const sumPart = hasSummary ? `<summary>${summaryText}</summary>` : "";
        return `${openTag}${sumPart}${body}</details>`;
      }
      const out = [];
      if (block.sameLineSummary && hasSummary) {
        out.push(`${openTag}<summary>${summaryText}</summary>`);
      } else {
        out.push(openTag);
        if (hasSummary) out.push(`<summary>${summaryText}</summary>`);
      }
      if (body) {
        if (block.blankAfterSummary !== false) out.push("");
        out.push(body);
        if (block.blankBeforeClose !== false) out.push("");
      }
      out.push("</details>");
      return out.join("\n");
    }
    case "table": {
      const cols = Math.max(1, (block.headers || []).length);
      const cellStr = (v) => String(v ?? "").replace(/\r?\n/g, " ").trim();
      const headers = Array.from({ length: cols }, (_, idx) => cellStr(block.headers?.[idx] ?? ""));
      const aligns = Array.from({ length: cols }, (_, idx) => {
        const a = block.aligns?.[idx] || "";
        if (a === "center") return ":---:";
        if (a === "right") return "---:";
        if (a === "left") return ":---";
        return "---";
      });
      const out = [
        `| ${headers.join(" | ")} |`,
        `| ${aligns.join(" | ")} |`,
      ];
      for (const r of block.rows || []) {
        const cells = Array.from({ length: cols }, (_, idx) => cellStr(r?.[idx] ?? ""));
        out.push(`| ${cells.join(" | ")} |`);
      }
      return out.join("\n");
    }
    case "database": {
      const fence = block.fence && /^[`~]{3,}$/.test(block.fence) ? block.fence : "```";
      const info = block.info != null ? block.info : "murekkep-db";
      const json = JSON.stringify(
        block.data || { version: 1, title: "Veritabanı", columns: [], rows: [] },
        null,
        2,
      );
      return `${fence}${info}\n${json}\n${fence}`;
    }
    default: return text;
  }
}

/** Blok listesini Obsidian-uyumlu Markdown gövdesine çevirir. */
export function serializeBlocks(blocks, options = {}) {
  const parts = [];
  let numbered = 0;
  let prevType = null;
  for (const block of blocks || []) {
    // Yükleme sürerken / hata durumunda olan medya blokları henüz yazılmaz.
    if ((block.type === "image" || block.type === "file" || block.type === "audio") && block.uploadState) continue;
    if (block.type === "youtube" && block.status === "editing") continue;
    if (block.type === "numbered") {
      numbered = (prevType === "numbered" && !block.newGroup) ? numbered + 1 : (block.number || 1);
    } else numbered = 0;
    const md = blockToMarkdown(block, Math.max(1, numbered), options);
    if (!md.trim() && block.type !== "code") {
      if (!LIST_TYPES.has(block.type)) { prevType = block.type; }
      continue;
    }
    const bothLists = LIST_TYPES.has(block.type) && LIST_TYPES.has(prevType);
    const joinWithBlank = parts.length > 0 && (block.newGroup === true || block.blankBefore === true || !bothLists);
    if (joinWithBlank) parts.push("");
    parts.push(md);
    prevType = block.type;
  }
  return parts.join("\n");
}

/** Vault yolundan dosya adı gövdesi ("Klasör/Not.md" -> "Not"). Wikilink hedefi budur. */
export function noteBasename(noteOrPath) {
  const p = typeof noteOrPath === "string" ? noteOrPath : (noteOrPath?.path || "");
  const seg = String(p).split("/").filter(Boolean).pop() || "";
  return seg.replace(/\.md$/i, "");
}

/** Obsidian'da çalışacak wikilink: [[Dosya Adı]] veya [[Dosya Adı#Başlık]]. */
export function wikilinkFor(noteOrPath, heading) {
  const base = noteBasename(noteOrPath);
  return heading ? `[[${base}#${heading}]]` : `[[${base}]]`;
}

/**
 * Metindeki [[Eski Ad]], [[Eski Ad#Başlık]] ve [[Eski Ad|Etiket]]
 * hedeflerini yeni ada çevirir. Hedefin tamamı eşleşmeli; [[Eski Adlar]]
 * gibi başka bir not yanlışlıkla değiştirilmez.
 */
export function rewriteWikiTargets(text, oldNames, newName) {
  const wanted = new Set(
    (oldNames || []).map((n) => foldWikiTr(String(n || "").trim().replace(/\.md$/i, ""))).filter(Boolean),
  );
  if (!wanted.size || !newName) return String(text || "");

  function rewriteSegment(segment) {
    return segment.replace(/\[\[([^\]\n]+)\]\]/g, (whole, inner) => {
      const cut = inner.search(/[#|]/);
      const targetRaw = cut === -1 ? inner : inner.slice(0, cut);
      const suffix = cut === -1 ? "" : inner.slice(cut);
      const target = targetRaw.trim();
      if (!target) return whole;
      const slash = target.lastIndexOf("/");
      const stem = (slash === -1 ? target : target.slice(slash + 1)).replace(/\.md$/i, "");
      if (!wanted.has(foldWikiTr(stem))) return whole;
      const prefix = slash === -1 ? "" : target.slice(0, slash + 1);
      return `[[${prefix}${String(newName).replace(/\.md$/i, "")}${suffix}]]`;
    });
  }

  function isEscapedAt(s, idx) {
    let n = 0;
    for (let j = idx - 1; j >= 0 && s[j] === "\\"; j -= 1) n += 1;
    return n % 2 === 1;
  }

  function nextUnescapedTick(s, from) {
    let at = s.indexOf("`", from);
    while (at !== -1 && isEscapedAt(s, at)) at = s.indexOf("`", at + 1);
    return at;
  }

  function tickRunLength(s, at) {
    let run = 1;
    while (s[at + run] === "`") run += 1;
    return run;
  }

  function findTickClose(s, from, run) {
    const marker = "`".repeat(run);
    let search = from;
    while (search < s.length) {
      const found = s.indexOf(marker, search);
      if (found === -1) return -1;
      // Daha uzun bir backtick dizisinin parçası kapanış sayılmaz.
      if (s[found - 1] !== "`" && s[found + run] !== "`") return found;
      search = found + run;
    }
    return -1;
  }

  // Backtick fence info string'i backtick içeremez; aksi halde satır fence
  // değil, satır içi kod örneğidir (parseBlocks ile aynı kural).
  function fenceOpening(line) {
    const m = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
    if (!m) return null;
    if (m[1][0] === "`" && m[2].includes("`")) return null;
    return { char: m[1][0], length: m[1].length };
  }

  function fenceClosing(line) {
    return line.match(/^\s{0,3}(`{3,}|~{3,})\s*$/);
  }

  const lines = String(text || "").split("\n");

  function isQuoteLine(line) {
    return /^\s*>\s?/.test(line);
  }

  // Kod aralığı bir sonraki satırda kapanıyor mu? Yalnız aynı paragraf/blok
  // içinde ara; boş satır veya yeni blok sınırı kod aralığını bitirir.
  // Ardışık > satırları parseBlocks'ta tek alıntı bloğudur.
  function closesOnLaterLine(fromLine, run) {
    const openingQuote = isQuoteLine(lines[fromLine].endsWith("\r")
      ? lines[fromLine].slice(0, -1) : lines[fromLine]);
    for (let j = fromLine + 1; j < lines.length; j += 1) {
      const l = lines[j].endsWith("\r") ? lines[j].slice(0, -1) : lines[j];
      if (!l.trim()) return false;
      const quoted = isQuoteLine(l);
      if (quoted !== openingQuote) return false;
      if (!quoted && (fenceOpening(l) || fenceClosing(l) || classifyLine(l))) return false;
      if (findTickClose(l, 0, run) !== -1) return true;
    }
    return false;
  }

  // Satır içi kodu ve tam bir wikilink'i birlikte tarar. Wikilink atomiktir:
  // [[Not|`x` etiket]] içindeki backtick linki bölmez; kod aralığı içindeki
  // [[...]] ise değiştirilmez. Çok satırlı ve değişken uzunluklu kod
  // aralıkları desteklenir; kaçışlı backtick sınırlayıcı değildir.
  function rewriteLine(line, openRun, hasCloseAhead) {
    let out = "";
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
      const linkStart = line.indexOf("[[", i);
      if (linkStart !== -1 && (tick === -1 || linkStart < tick)) {
        const linkEnd = line.indexOf("]]", linkStart + 2);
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
        // Eşleşmeyen backtick düz metindir; kalan linkler yazılabilir.
        out += line.slice(tick, tick + run);
        i = tick + run;
        continue;
      }
      out += line.slice(tick, close + run);
      i = close + run;
    }
    return { out, state };
  }

  // Fenced kod bloklarını olduğu gibi bırak; yalnızca gövde metnini yaz.
  // Kapanış yalnızca info string'siz (yalnız işaret) satırdır; içerideki
  // ```js gibi bir örnek satırı fence'i kapatmaz.
  let fence = null;
  let inlineRun = 0;
  const out = [];
  for (let li = 0; li < lines.length; li += 1) {
    const rawLine = lines[li];
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (fence) {
      const close = fenceClosing(line);
      if (close && close[1][0] === fence.char && close[1].length >= fence.length) fence = null;
      out.push(rawLine);
      inlineRun = 0;
      continue;
    }
    const open = fenceOpening(line);
    if (open) {
      fence = open;
      out.push(rawLine);
      inlineRun = 0;
      continue;
    }
    const result = rewriteLine(rawLine, inlineRun, (run) => closesOnLaterLine(li, run));
    inlineRun = result.state;
    out.push(result.out);
  }
  return out.join("\n");
}

/**
 * Zengin editörün kayıpsız temsil edemediği sözdizimi var mı?
 * Kod fence ve kod span dışındaki ters eğik çizgi kaçışları (örn. \*, \[)
 * DOM serileştirmede işaret olarak yorumlanıp anlam değiştirebildiğinden
 * bu notlar kaynak modunda açılmalıdır. true = zengin mod güvenli.
 */
export function analyzeRichSafety(body) {
  const lines = String(body || "").replace(/\r\n/g, "\n").split("\n");
  const kept = [];
  let fenceChar = null;
  let inQuote = false;
  for (const line of lines) {
    const t = line.trimEnd();
    if (fenceChar) {
      if (t.startsWith(fenceChar.repeat(3)) && new RegExp(`^${fenceChar}{3,}\\s*$`).test(t)) fenceChar = null;
      continue;
    }
    // Girintili açılış fence'i zengin blok modelinde birebir temsil edilmiyor.
    if (/^[ \t]+(`{3,}|~{3,})/.test(t)) return false;
    const opened = t.match(/^\s*(`{3,}|~{3,})(.*)$/);
    if (opened && (opened[1][0] !== "`" || !opened[2].includes("`"))) {
      fenceChar = opened[1][0]; continue;
    }
    // Dört boşluk/tab ile başlayan kod blokları (list/quote devamı hariç).
    if (/^(?: {4}|\t)/.test(line) && line.trim() &&
        !/^\s*(?:[-*+]\s|\d+[.)]\s|>)/.test(line)) {
      return false;
    }
    // CommonMark tembel alıntı devamı: alıntıdan sonra boş satır olmadan
    // gelen düz metin, alıntının parçasıdır; blok modeli bunu ayıramaz.
    const isQuote = /^\s*>\s?/.test(line);
    if (inQuote && t.trim() && !isQuote && !classifyLine(line)) return false;
    inQuote = isQuote;
    kept.push(line);
  }
  const withoutCodeSpans = kept.join("\n").replace(/`+[^`]*`+/g, " ");
  return !/\\([\\`*_{}\[\]()#+\-.!|>])/.test(withoutCodeSpans);
}

/**
 * Token listesinden Markdown üretir; strong/em'de kenar boşluklarını dışarı
 * taşır ve boş vurgu üretmez. (Editördeki DOM serileştirici aynı kuralları uygular;
 * bu saf sürüm testlerde kullanılır.)
 */
export function serializeInlineTokens(tokens) {
  const wrap = (inner, mark) => {
    if (!inner.trim()) return inner;
    const lead = inner.match(/^\s*/)[0];
    const trail = inner.match(/\s*$/)[0];
    return lead + mark + inner.trim() + mark + trail;
  };
  const walk = (toks) => toks.map((t) => {
    switch (t.type) {
      case "text": return t.text;
      case "code": return "`" + t.text + "`";
      case "strong": return wrap(walk(t.children || []), "**");
      case "em": return wrap(walk(t.children || []), "*");
      case "del": return wrap(walk(t.children || []), "~~");
      case "link": return t.safe === false ? t.raw : `[${walk(t.children || [])}](${t.url})`;
      case "wikilink": return `[[${t.raw}]]`;
      case "embedImage": return `![[${t.raw || t.name}]]`;
      case "inlineImage": return t.raw || `![${t.alt || ""}](${t.url || ""})`;
      default: return "";
    }
  }).join("");
  return walk(tokens || []);
}

export function countWordsInBlocks(blocks) {
  let n = 0;
  for (const b of blocks || []) {
    if (b.type === "table") {
      const all = [...(b.headers || []), ...(b.rows || []).flat()].join(" ");
      const words = stripInline(all).match(/\S+/g);
      if (words) n += words.length;
      continue;
    }
    if (b.type === "database") {
      const d = b.data || {};
      const parts = [d.title || ""];
      for (const row of d.rows || []) {
        if (row.notes) parts.push(row.notes);
        for (const val of Object.values(row.values || {})) {
          if (typeof val === "string") parts.push(val);
        }
      }
      const words = stripInline(parts.join(" ")).match(/\S+/g);
      if (words) n += words.length;
      continue;
    }
    const t = b.type === "code"
      ? String(b.code || "")
      : [b.summary, b.text, b.alt, b.title].filter(Boolean).join(" ");
    const words = stripInline(t).match(/\S+/g);
    if (words) n += words.length;
  }
  return n;
}

/**
 * Şablon olarak not çoğaltırken not içindeki murekkep-db bloklarının
 * şemasını (sütunlar, etiketler, hesaplamalar, galeri) koruyup satırlarını temizler.
 */
export function stripDatabaseRowsFromMarkdown(content) {
  const { frontmatter, body } = parseFrontmatter(content);
  const blocks = parseBlocks(body);
  let changed = false;
  for (const b of blocks) {
    if (b.type === "database" && b.data && Array.isArray(b.data.rows) && b.data.rows.length) {
      b.data = { ...b.data, rows: [] };
      changed = true;
    }
  }
  if (!changed) return content;
  return frontmatter + serializeBlocks(blocks) + (String(content).endsWith("\n") ? "\n" : "");
}

export function countWordsInMarkdown(body) {
  const { body: b } = parseFrontmatter(body);
  const words = b.replace(/```[\s\S]*?```/g, " ").match(/\S+/g);
  return words ? words.length : 0;
}
