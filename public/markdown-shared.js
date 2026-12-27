// markdown-shared.js — Tarayıcı (<script type="module">) ve Node.js ESM
// ortamlarında ortak kullanılan saf Markdown çekirdek yardımcıları.
// DOM bağımlılığı yoktur; lib/markdown.js (CJS) aynı sözleşmeyle hizalı tutulur.

/** Türkçe-duyarsız arama için katlama: i/İ/ı/I hepsi "i" olur; NFD \u0307 silinir. */
export function foldTr(str) {
  return String(str || "")
    .toLocaleLowerCase("tr-TR")
    .replace(/ı/g, "i")
    .replace(/\u0307/g, "")
    .trim();
}

/**
 * Wikilink kimliği için Türkçe-duyarlı katlama. Aramadaki geniş "i"
 * eşleşmesinden farklı olarak I→ı, İ→i yapar; böylece "Ilık" ile "ilik"
 * aynı hedef sanılmaz. Harf büyüklüğü farkı yine eşleşir.
 */
export function foldWikiTr(str) {
  return String(str || "")
    .replace(/I\u0307/g, "i")
    .replace(/İ/g, "i")
    .replace(/I/g, "ı")
    .toLocaleLowerCase("tr-TR")
    .replace(/\u0307/g, "")
    .trim();
}

/** Satır sonundaki tekil CR (\r) karakterini kaldırır. */
export function stripCR(line) {
  const s = String(line ?? "");
  return s.endsWith("\r") ? s.slice(0, -1) : s;
}

/**
 * Frontmatter'ı satır bazında bulur. BOM, \r\n, boş frontmatter ve "..."
 * kapanışını destekler; satır dizisi üzerinden çalışmak gövdeyi bayt bayt korur.
 */
export function locateFrontmatter(content) {
  const text = String(content ?? "");
  const lines = text.split("\n");
  const hasBom = lines.length > 0 && lines[0].startsWith("\uFEFF");
  if (lines.length === 0) return { has: false, lines, hasBom };
  if (stripCR(lines[0].replace(/^\uFEFF/, "")).trim() !== "---") {
    return { has: false, lines, hasBom };
  }
  for (let i = 1; i < lines.length; i += 1) {
    const t = stripCR(lines[i]).trim();
    if (t === "---" || t === "...") {
      return { has: true, lines, hasBom, openIndex: 0, closeIndex: i };
    }
  }
  return { has: false, lines, hasBom };
}

/**
 * Fenced kod bloğu açılış satırını tanır. Backtick fence info string'i
 * backtick içeremez; böyle bir satır satır içi kod örneğidir, fence değildir.
 */
export function isFenceLine(line) {
  const m = String(line ?? "").match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
  if (!m) return null;
  if (m[1][0] === "`" && m[2].includes("`")) return null;
  return { marker: m[1][0], length: m[1].length };
}

/**
 * Kapanış fence satırını tanır. Kapanış info string içeremez;
 * aynı işaretçiden en az açılış uzunluğu kadar olmalıdır.
 */
export function isFenceClosingLine(line, fence) {
  if (!fence) return false;
  const marker = fence.marker || fence.char;
  const m = String(line ?? "").match(/^\s{0,3}(`{3,}|~{3,})\s*$/);
  return !!(m && m[1][0] === marker && m[1].length >= fence.length);
}
