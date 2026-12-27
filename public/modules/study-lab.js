// modules/study-lab.js — Mürekkep ↔ Kartlar (FSRS-6 + Kokoro-82M) arayüzü,
// Chorusing ses laboratuvarı (A–B döngü, dalga formu, gölgeleme kıyaslama),
// dikte kısayolları, kelime farkı (diff) ve çalışma kâğıdı araçları.
// Sıfır bağımlılık, saf ES Module, XSS-güvenli (yalnızca createElement / textContent).

import { pickRecordingFormat } from "../audio.js";

// ---------------------------------------------------------------- sabitler

export const DEFAULT_KOKORO_VOICES = Object.freeze([
  { id: "af_heart", label: "Heart (Kadın · US)" },
  { id: "af_bella", label: "Bella (Kadın · US)" },
  { id: "af_sarah", label: "Sarah (Kadın · US)" },
  { id: "am_michael", label: "Michael (Erkek · US)" },
  { id: "am_adam", label: "Adam (Erkek · US)" },
  { id: "bf_emma", label: "Emma (Kadın · UK)" },
  { id: "bm_george", label: "George (Erkek · UK)" },
]);

export const KOKORO_SPEEDS = Object.freeze([0.75, 0.85, 0.95, 1.0, 1.15]);

const DECK_SUGGESTIONS = Object.freeze([
  "30 Günlük Kalıplar",
  "7 Darboğaz",
  "Genel",
  "Dikte",
  "Okuma",
]);

const CARD_TYPE_META = Object.freeze({
  cloze_production: { label: "Cloze Üretim", short: "Cloze" },
  chunk_context: { label: "Kalıp / Bağlam", short: "Kalıp" },
  image_vocab: { label: "Görsel Kelime", short: "Görsel" },
});

const QUEUE_KIND_LABELS = Object.freeze({
  learning: "Öğrenme",
  learning_ahead: "Yaklaşan Öğrenme",
  review: "Tekrar",
  new: "Yeni",
});

const ARTICLES = new Set(["a", "an", "the"]);
const PREPOSITIONS = new Set([
  "for", "up", "in", "on", "at", "to", "of", "by", "with", "from",
  "into", "onto", "out", "off", "over", "under", "down", "about",
  "around", "through", "after", "before", "between", "during",
  "without", "within", "across", "along", "behind", "near",
  "toward", "towards", "upon",
]);

const CLOZE_TOKEN_RE = /\{\{(?:c\d+::)?([^}]*)\}\}/g;
const ARROW_SPLIT_RE = /\s*(?:→|->)\s*/;
const DAY_NUM_RE = /G[uü]n[-_ ]?(\d{1,3})/i;
const HEADING_MIN_RE = /\(\s*(\d{1,3})\s*(?:dk\.?|dakika|min\.?|m)\s*\)/i;

// ---------------------------------------------------------------- küçük yardımcılar

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = String(text);
  return node;
}

function makeButton(cls, text, { type = "button", title = "", ariaLabel = "" } = {}) {
  const btn = el("button", cls, text);
  btn.type = type;
  if (title) btn.title = title;
  if (ariaLabel) btn.setAttribute("aria-label", ariaLabel);
  return btn;
}

function isSafeMediaUrl(raw) {
  if (typeof raw !== "string") return false;
  const s = raw.trim();
  if (!s) return false;
  if (s.startsWith("/") && !s.startsWith("//")) return true;
  if (s.startsWith("blob:")) return true;
  try {
    const parsed = new URL(s, typeof window !== "undefined" ? window.location.origin : "http://127.0.0.1");
    return parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "blob:";
  } catch {
    return false;
  }
}

function formatClockTime(seconds, { withTenths = false } = {}) {
  const s = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(s / 60);
  const rem = s - mins * 60;
  if (withTenths) {
    const whole = Math.floor(rem);
    const tenths = Math.floor((rem - whole) * 10);
    return `${String(mins).padStart(2, "0")}:${String(whole).padStart(2, "0")}.${tenths}`;
  }
  const whole = Math.floor(rem);
  return `${String(mins).padStart(2, "0")}:${String(whole).padStart(2, "0")}`;
}

function normalizeVoices(rawVoices) {
  if (!Array.isArray(rawVoices) || !rawVoices.length) return [...DEFAULT_KOKORO_VOICES];
  const seen = new Set();
  const out = [];
  for (const item of rawVoices) {
    let id = "";
    let label = "";
    if (typeof item === "string") {
      id = item.trim();
      label = id;
    } else if (item && typeof item === "object") {
      id = String(item.id || item.voice || item.name || "").trim();
      label = String(item.label || item.name || id).trim();
    }
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, label: label || id });
  }
  return out.length ? out : [...DEFAULT_KOKORO_VOICES];
}

function truncateText(text, maxLen = 84) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

function isTypingTarget(target) {
  if (!target || typeof target !== "object") return false;
  const tag = String(target.tagName || "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  return false;
}

function stripLeadingListMarker(text) {
  return String(text || "")
    .replace(/^\s*(?:[-*+•]\s+|\d+[.)]\s+|>\s+)+/, "")
    .replace(/^\s*\[[ xX]\]\s+/, "")
    .trim();
}

function stripWrappingQuotes(text) {
  let s = String(text || "").trim();
  if (s.length >= 2) {
    const first = s[0];
    const last = s[s.length - 1];
    if ((first === "`" && last === "`") || (first === '"' && last === '"') || (first === "'" && last === "'") || (first === "“" && last === "”")) {
      s = s.slice(1, -1).trim();
    }
  }
  return s;
}

function appendClozeFragment(container, clozeSentence, { blankClass = "fc-cloze-blank" } = {}) {
  const text = String(clozeSentence || "");
  CLOZE_TOKEN_RE.lastIndex = 0;
  let lastIndex = 0;
  let match;
  let found = false;
  while ((match = CLOZE_TOKEN_RE.exec(text)) !== null) {
    found = true;
    if (match.index > lastIndex) {
      container.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
    }
    const blank = el("span", blankClass, "[ ___ ]");
    blank.setAttribute("aria-label", "Boşluk");
    container.appendChild(blank);
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    container.appendChild(document.createTextNode(text.slice(lastIndex)));
  }
  if (!found && !text.trim()) {
    container.appendChild(el("span", blankClass, "[ ___ ]"));
  }
}

function appendHighlightedTarget(container, sentence, target, cls = "fc-target-mark") {
  const text = String(sentence || "");
  const needle = String(target || "").trim();
  if (!needle || needle.toLowerCase() === text.toLowerCase()) {
    container.appendChild(document.createTextNode(text));
    return;
  }
  const idx = text.toLowerCase().indexOf(needle.toLowerCase());
  if (idx < 0) {
    container.appendChild(document.createTextNode(text));
    return;
  }
  if (idx > 0) container.appendChild(document.createTextNode(text.slice(0, idx)));
  container.appendChild(el("mark", cls, text.slice(idx, idx + needle.length)));
  if (idx + needle.length < text.length) {
    container.appendChild(document.createTextNode(text.slice(idx + needle.length)));
  }
}

function readTokenColor(node, varName, fallback) {
  if (typeof window === "undefined" || typeof window.getComputedStyle !== "function") return fallback;
  try {
    const v = window.getComputedStyle(node).getPropertyValue(varName).trim();
    return v || fallback;
  } catch {
    return fallback;
  }
}

function parseTagsInput(raw) {
  const seen = new Set();
  const out = [];
  for (const part of String(raw || "").split(",")) {
    const clean = part.trim().toLowerCase().replace(/\s+/g, "-");
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

function formatPreviewInterval(previewVal) {
  if (previewVal == null) return "";
  if (typeof previewVal === "string") return previewVal.trim();
  if (typeof previewVal === "number" && Number.isFinite(previewVal)) return `${previewVal}`;
  if (typeof previewVal === "object") {
    return String(previewVal.label || previewVal.interval_label || previewVal.interval || "").trim();
  }
  return "";
}

function safeNotify(toast, msg, kind = "action") {
  if (typeof toast === "function") toast(msg, kind);
  else if (toast && typeof toast.show === "function") toast.show(msg, kind);
}

// ---------------------------------------------------------------- saf yardımcılar (Node-test edilebilir)

export function extractMinutesFromHeading(text) {
  const match = String(text || "").match(HEADING_MIN_RE);
  if (!match) return null;
  const n = Number(match[1]);
  if (!Number.isFinite(n) || n < 1 || n > 240) return null;
  return Math.round(n);
}

export function formatTimer(sec) {
  const total = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const rem = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

export function parseErrorCorrection(selectedText = "", fullLine = "") {
  const candidates = [String(selectedText || ""), String(fullLine || "")];
  for (const raw of candidates) {
    const cleaned = stripLeadingListMarker(raw);
    if (!cleaned || !ARROW_SPLIT_RE.test(cleaned)) continue;
    const parts = cleaned.split(ARROW_SPLIT_RE);
    if (parts.length < 2) continue;
    const left = stripWrappingQuotes(parts[0]);
    const right = stripWrappingQuotes(parts.slice(1).join(" → "));
    if (left && right) {
      return { hasArrow: true, originError: left, corrected: right };
    }
  }
  return {
    hasArrow: false,
    originError: "",
    corrected: stripLeadingListMarker(selectedText || fullLine || ""),
  };
}

export function inferCardDefaults({ selectedText = "", fullLine = "", notePath = "", noteTitle = "" } = {}) {
  const rawSel = String(selectedText || "").trim();
  const rawLine = stripLeadingListMarker(fullLine || "");
  const errInfo = parseErrorCorrection(rawSel, rawLine);

  const dayMatch = `${notePath || ""} ${noteTitle || ""}`.match(DAY_NUM_RE);
  const dayTag = dayMatch ? `#gun-${String(Number(dayMatch[1])).padStart(2, "0")}` : "";

  let deck = "Genel";
  if (errInfo.hasArrow) deck = "7 Darboğaz";
  else if (dayTag) deck = "30 Günlük Kalıplar";

  const tags = dayTag ? [dayTag] : [];

  const english = errInfo.hasArrow
    ? errInfo.corrected
    : (rawLine || rawSel);

  let target = "";
  let clozeSentence = "";

  if (errInfo.hasArrow) {
    // Seçili parça doğru kısımdaysa hedef olarak onu al, değilse tüm doğru cümleyi sar
    const cleanSel = stripWrappingQuotes(rawSel);
    if (cleanSel && !ARROW_SPLIT_RE.test(cleanSel) && english.toLowerCase().includes(cleanSel.toLowerCase())) {
      target = cleanSel;
      const idx = english.toLowerCase().indexOf(cleanSel.toLowerCase());
      const exact = english.slice(idx, idx + cleanSel.length);
      clozeSentence = `${english.slice(0, idx)}{{${exact}}}${english.slice(idx + exact.length)}`;
    } else {
      target = english;
      clozeSentence = english ? `{{${english}}}` : "";
    }
  } else if (rawSel && rawLine && rawSel.toLowerCase() !== rawLine.toLowerCase()) {
    const idx = rawLine.toLowerCase().indexOf(rawSel.toLowerCase());
    if (idx >= 0) {
      const exact = rawLine.slice(idx, idx + rawSel.length);
      target = exact;
      clozeSentence = `${rawLine.slice(0, idx)}{{${exact}}}${rawLine.slice(idx + exact.length)}`;
    } else {
      target = rawSel;
      clozeSentence = `${rawLine} {{${rawSel}}}`;
    }
  } else {
    target = english;
    clozeSentence = english ? `{{${english}}}` : "";
  }

  return {
    cardType: "cloze_production",
    hasArrow: errInfo.hasArrow,
    originError: errInfo.originError,
    english,
    target,
    clozeSentence,
    deck,
    tags,
    dayTag,
  };
}

// ---------------------------------------------------------------- kelime farkı (diff)

function tokenizeWords(text) {
  const rawParts = String(text || "").split(/\s+/).filter(Boolean);
  const tokens = [];
  for (const part of rawParts) {
    // Baş ve sondaki noktalama işaretlerini temizle; kelime içi kesme/tire korunur.
    const cleaned = part
      .replace(/^[^\p{L}\p{N}]+/gu, "")
      .replace(/[^\p{L}\p{N}]+$/gu, "");
    if (!cleaned) continue;
    const norm = cleaned.replace(/[’‘]/g, "'").toLowerCase();
    if (!/[\p{L}\p{N}]/u.test(norm)) continue;
    tokens.push({ display: cleaned, norm });
  }
  return tokens;
}

function classifyWord(norm) {
  if (ARTICLES.has(norm)) return "article";
  if (PREPOSITIONS.has(norm)) return "preposition";
  return "word";
}

function detectSuffixMismatch(expectedNorm, actualNorm) {
  if (!expectedNorm || !actualNorm || expectedNorm === actualNorm) return "";
  if (expectedNorm.length <= actualNorm.length) return "";
  if (expectedNorm === `${actualNorm}ed` || expectedNorm === `${actualNorm}d`) return "-ed";
  // stop -> stopped gibi çift ünsüzlü -ed
  if (
    actualNorm.length >= 3 &&
    expectedNorm === `${actualNorm}${actualNorm[actualNorm.length - 1]}ed`
  ) {
    return "-ed";
  }
  if (expectedNorm.endsWith("ied") && actualNorm.endsWith("y") && expectedNorm.slice(0, -3) === actualNorm.slice(0, -1)) {
    return "-ed";
  }
  if (expectedNorm === `${actualNorm}s` || expectedNorm === `${actualNorm}es`) return "-s";
  if (expectedNorm.endsWith("ies") && actualNorm.endsWith("y") && expectedNorm.slice(0, -3) === actualNorm.slice(0, -1)) {
    return "-s";
  }
  if (expectedNorm === `${actualNorm}ing`) return "-ing";
  if (actualNorm.endsWith("e") && expectedNorm === `${actualNorm.slice(0, -1)}ing`) return "-ing";
  if (
    actualNorm.length >= 3 &&
    expectedNorm === `${actualNorm}${actualNorm[actualNorm.length - 1]}ing`
  ) {
    return "-ing";
  }
  return "";
}

function alignMiddleTokens(userMid, refMid) {
  const m = userMid.length;
  const n = refMid.length;
  if (m === 0 && n === 0) return [];
  if (m === 0) {
    return refMid.map((r) => ({ type: "missing", value: r.display, expected: r.display, norm: r.norm }));
  }
  if (n === 0) {
    return userMid.map((u) => ({ type: "extra", value: u.display, actual: u.display, norm: u.norm }));
  }

  // Bellek ve CPU sınırı: 250.000 hücreye kadar tam LCS DP, daha büyüğünde pencere bazlı açgözlü hizalama.
  if (m * n <= 250_000) {
    const cols = n + 1;
    const dp = new Int32Array((m + 1) * cols);
    for (let i = m - 1; i >= 0; i -= 1) {
      const rowOffset = i * cols;
      const nextRowOffset = (i + 1) * cols;
      const uNorm = userMid[i].norm;
      for (let j = n - 1; j >= 0; j -= 1) {
        if (uNorm === refMid[j].norm) {
          dp[rowOffset + j] = dp[nextRowOffset + j + 1] + 1;
        } else {
          const down = dp[nextRowOffset + j];
          const right = dp[rowOffset + j + 1];
          dp[rowOffset + j] = down >= right ? down : right;
        }
      }
    }
    const out = [];
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (userMid[i].norm === refMid[j].norm) {
        out.push({
          type: "equal",
          value: refMid[j].display,
          expected: refMid[j].display,
          actual: userMid[i].display,
          norm: refMid[j].norm,
        });
        i += 1;
        j += 1;
      } else if (dp[i * cols + j + 1] >= dp[(i + 1) * cols + j]) {
        // Eksik kelimeyi (missing) fazladan (extra) önce koymak edat/ek okunurluğunu artırır.
        out.push({
          type: "missing",
          value: refMid[j].display,
          expected: refMid[j].display,
          norm: refMid[j].norm,
        });
        j += 1;
      } else {
        out.push({
          type: "extra",
          value: userMid[i].display,
          actual: userMid[i].display,
          norm: userMid[i].norm,
        });
        i += 1;
      }
    }
    while (j < n) {
      out.push({ type: "missing", value: refMid[j].display, expected: refMid[j].display, norm: refMid[j].norm });
      j += 1;
    }
    while (i < m) {
      out.push({ type: "extra", value: userMid[i].display, actual: userMid[i].display, norm: userMid[i].norm });
      i += 1;
    }
    return out;
  }

  // Büyük metinler için sınırlı ileri-bakışlı hizalama
  const out = [];
  let i = 0;
  let j = 0;
  const LOOKAHEAD = 16;
  while (i < m && j < n) {
    if (userMid[i].norm === refMid[j].norm) {
      out.push({ type: "equal", value: refMid[j].display, expected: refMid[j].display, actual: userMid[i].display, norm: refMid[j].norm });
      i += 1;
      j += 1;
      continue;
    }
    let foundRef = -1;
    for (let k = 1; k <= LOOKAHEAD && j + k < n; k += 1) {
      if (userMid[i].norm === refMid[j + k].norm) { foundRef = k; break; }
    }
    let foundUser = -1;
    for (let k = 1; k <= LOOKAHEAD && i + k < m; k += 1) {
      if (userMid[i + k].norm === refMid[j].norm) { foundUser = k; break; }
    }
    if (foundRef > 0 && (foundUser < 0 || foundRef <= foundUser)) {
      for (let k = 0; k < foundRef; k += 1) {
        out.push({ type: "missing", value: refMid[j + k].display, expected: refMid[j + k].display, norm: refMid[j + k].norm });
      }
      j += foundRef;
    } else if (foundUser > 0) {
      for (let k = 0; k < foundUser; k += 1) {
        out.push({ type: "extra", value: userMid[i + k].display, actual: userMid[i + k].display, norm: userMid[i + k].norm });
      }
      i += foundUser;
    } else {
      out.push({ type: "missing", value: refMid[j].display, expected: refMid[j].display, norm: refMid[j].norm });
      out.push({ type: "extra", value: userMid[i].display, actual: userMid[i].display, norm: userMid[i].norm });
      i += 1;
      j += 1;
    }
  }
  while (j < n) {
    out.push({ type: "missing", value: refMid[j].display, expected: refMid[j].display, norm: refMid[j].norm });
    j += 1;
  }
  while (i < m) {
    out.push({ type: "extra", value: userMid[i].display, actual: userMid[i].display, norm: userMid[i].norm });
    i += 1;
  }
  return out;
}

export function computeWordDiff(userText = "", refText = "") {
  const userTokens = tokenizeWords(userText);
  const refTokens = tokenizeWords(refText);

  // Ortak ön ek ve son ek kırpma (hız & bellek optimizasyonu)
  let prefix = 0;
  const minLen = Math.min(userTokens.length, refTokens.length);
  while (prefix < minLen && userTokens[prefix].norm === refTokens[prefix].norm) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    userTokens[userTokens.length - 1 - suffix].norm === refTokens[refTokens.length - 1 - suffix].norm
  ) {
    suffix += 1;
  }

  const tokens = [];
  for (let i = 0; i < prefix; i += 1) {
    tokens.push({
      type: "equal",
      value: refTokens[i].display,
      expected: refTokens[i].display,
      actual: userTokens[i].display,
      norm: refTokens[i].norm,
    });
  }

  const middle = alignMiddleTokens(
    userTokens.slice(prefix, userTokens.length - suffix),
    refTokens.slice(prefix, refTokens.length - suffix),
  );
  for (const t of middle) tokens.push(t);

  for (let i = suffix; i > 0; i -= 1) {
    const u = userTokens[userTokens.length - i];
    const r = refTokens[refTokens.length - i];
    tokens.push({
      type: "equal",
      value: r.display,
      expected: r.display,
      actual: u.display,
      norm: r.norm,
    });
  }

  // Dilbilgisi etiketleri: eksik artikel, edat ve -s / -ed / -ing ekleri
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok.type === "missing") {
      const cls = classifyWord(tok.norm);
      tok.category = cls;
      if (cls === "article") tok.hint = "artikel";
      else if (cls === "preposition") tok.hint = "edat";
      // Bitişik extra belirteciyle ek (-s / -ed / -ing) kontrolü
      const next = tokens[i + 1];
      const prev = tokens[i - 1];
      const neighbor = next?.type === "extra" ? next : (prev?.type === "extra" ? prev : null);
      if (neighbor) {
        const suffixHint = detectSuffixMismatch(tok.norm, neighbor.norm);
        if (suffixHint) {
          tok.category = "suffix";
          tok.hint = `ek: ${suffixHint}`;
          tok.suffix = suffixHint;
          neighbor.category = "suffix";
          neighbor.hint = `eksik ek (${suffixHint})`;
        }
      }
    }
  }

  let equalCount = 0;
  let missingCount = 0;
  let extraCount = 0;
  const missingWords = [];
  const extraWords = [];
  const missingGroups = [];
  let currentGroup = [];

  for (const tok of tokens) {
    if (tok.type === "equal") {
      equalCount += 1;
      if (currentGroup.length) {
        missingGroups.push(currentGroup.join(" "));
        currentGroup = [];
      }
    } else if (tok.type === "missing") {
      missingCount += 1;
      missingWords.push(tok.value);
      currentGroup.push(tok.value);
    } else {
      extraCount += 1;
      extraWords.push(tok.value);
      if (currentGroup.length) {
        missingGroups.push(currentGroup.join(" "));
        currentGroup = [];
      }
    }
    delete tok.norm;
  }
  if (currentGroup.length) missingGroups.push(currentGroup.join(" "));

  const denom = Math.max(refTokens.length, userTokens.length);
  const accuracy = denom === 0 ? 100 : Math.max(0, Math.min(100, Math.round((equalCount / denom) * 100)));

  return {
    tokens,
    accuracy,
    equalCount,
    missingCount,
    extraCount,
    missingWords,
    extraWords,
    missingGroups,
    stats: {
      refCount: refTokens.length,
      userCount: userTokens.length,
      equalCount,
      missingCount,
      extraCount,
      accuracy,
    },
  };
}

// ---------------------------------------------------------------- 1. Kokoro-82M Mini Oynatıcı

export function createKokoroPlayer({ api, toast } = {}) {
  let voices = [...DEFAULT_KOKORO_VOICES];
  let voicesLoaded = false;
  let voice = voices[0].id;
  let speed = 0.95;
  let currentText = "";
  let currentUrl = "";
  let loading = false;
  let reqSeq = 0;
  let destroyed = false;
  let audioEl = null;

  const urlCache = new Map();
  const MAX_CACHE = 30;

  let barEl = null;
  let textEl = null;
  let statusEl = null;
  let playBtn = null;
  let replayBtn = null;
  let voiceSel = null;
  let speedSel = null;
  let closeBtn = null;

  function cacheSet(key, val) {
    if (urlCache.has(key)) urlCache.delete(key);
    urlCache.set(key, val);
    while (urlCache.size > MAX_CACHE) {
      const oldest = urlCache.keys().next().value;
      if (oldest === undefined) break;
      urlCache.delete(oldest);
    }
  }

  function ensureAudio() {
    if (audioEl || typeof Audio === "undefined") return audioEl;
    audioEl = new Audio();
    audioEl.preload = "auto";
    audioEl.addEventListener("play", () => updateControls());
    audioEl.addEventListener("pause", () => updateControls());
    audioEl.addEventListener("ended", () => {
      setStatus("Bitti");
      updateControls();
    });
    audioEl.addEventListener("error", () => {
      setStatus("Ses yüklenemedi");
      updateControls();
    });
    return audioEl;
  }

  function setStatus(msg, isError = false) {
    if (!statusEl) return;
    statusEl.textContent = msg || "";
    statusEl.classList.toggle("is-error", Boolean(isError));
  }

  function updateControls() {
    if (!barEl) return;
    const playing = Boolean(audioEl && !audioEl.paused && !audioEl.ended);
    if (playBtn) {
      playBtn.textContent = playing ? "Duraklat" : "Oynat";
      playBtn.disabled = loading || !currentUrl;
      playBtn.setAttribute("aria-pressed", playing ? "true" : "false");
    }
    if (replayBtn) {
      replayBtn.disabled = loading || (!currentUrl && !currentText);
    }
    barEl.dataset.state = loading ? "loading" : (playing ? "playing" : (currentUrl ? "paused" : "idle"));
  }

  function renderVoiceOptions() {
    if (!voiceSel) return;
    const prev = voice;
    voiceSel.textContent = "";
    for (const v of voices) {
      const opt = el("option", "", v.label);
      opt.value = v.id;
      voiceSel.appendChild(opt);
    }
    if (voices.some((v) => v.id === prev)) voiceSel.value = prev;
    else {
      voice = voices[0].id;
      voiceSel.value = voice;
    }
  }

  function ensureDom() {
    if (barEl || destroyed || typeof document === "undefined") return barEl;
    barEl = el("div", "kokoro-bar");
    barEl.hidden = true;
    barEl.setAttribute("role", "region");
    barEl.setAttribute("aria-label", "Kokoro ses oynatıcı");

    const top = el("div", "kokoro-top");
    const badge = el("span", "kokoro-badge", "Kokoro");
    textEl = el("span", "kokoro-text", "Hazır");
    statusEl = el("span", "kokoro-status mono", "");
    closeBtn = makeButton("icon-btn kokoro-close-btn", "×", {
      title: "Kapat",
      ariaLabel: "Kokoro oynatıcıyı kapat",
    });
    top.append(badge, textEl, statusEl, closeBtn);

    const controls = el("div", "kokoro-controls");
    playBtn = makeButton("mini-btn kokoro-play-btn", "Oynat", {
      title: "Oynat / Duraklat",
    });
    replayBtn = makeButton("mini-btn kokoro-replay-btn", "Tekrar Çal", {
      title: "Tekrar çal",
    });

    voiceSel = el("select", "kokoro-voice-select");
    voiceSel.setAttribute("aria-label", "Kokoro sesi seç");
    renderVoiceOptions();

    speedSel = el("select", "kokoro-speed-select mono");
    speedSel.setAttribute("aria-label", "Konuşma hızı");
    for (const sp of KOKORO_SPEEDS) {
      const opt = el("option", "", `${sp.toFixed(sp === 1 ? 1 : 2)}×`);
      opt.value = String(sp);
      speedSel.appendChild(opt);
    }
    speedSel.value = String(speed);

    controls.append(playBtn, replayBtn, voiceSel, speedSel);
    barEl.append(top, controls);
    document.body.appendChild(barEl);

    playBtn.addEventListener("click", () => togglePlay());
    replayBtn.addEventListener("click", () => { void replay(); });
    closeBtn.addEventListener("click", () => close());
    voiceSel.addEventListener("change", () => {
      voice = voiceSel.value || voices[0].id;
      if (currentText && !barEl.hidden) {
        void speak(currentText, { voice, speed });
      }
    });
    speedSel.addEventListener("change", () => {
      const n = Number(speedSel.value);
      if (Number.isFinite(n) && n >= 0.65 && n <= 1.35) speed = n;
      if (currentText && !barEl.hidden) {
        void speak(currentText, { voice, speed });
      }
    });

    updateControls();
    return barEl;
  }

  async function loadVoices() {
    if (voicesLoaded || !api || typeof api.flashcardStatus !== "function") return voices;
    voicesLoaded = true;
    try {
      const res = await api.flashcardStatus();
      const raw = res?.voices;
      if (Array.isArray(raw) && raw.length) {
        voices = normalizeVoices(raw);
        renderVoiceOptions();
      }
    } catch {
      /* varsayılan ses listesiyle devam et */
    }
    return voices;
  }

  async function playAudioUrl(url, label = "") {
    if (!isSafeMediaUrl(url)) {
      setStatus("Geçersiz ses bağlantısı", true);
      safeNotify(toast, "Geçersiz ses bağlantısı.", "error");
      return false;
    }
    const bar = ensureDom();
    if (bar) bar.hidden = false;
    currentUrl = url;
    if (label && textEl) {
      textEl.textContent = truncateText(label);
      textEl.title = String(label);
    }
    const audio = ensureAudio();
    if (!audio) return false;
    try {
      if (audio.src !== new URL(url, window.location.origin).href) {
        audio.src = url;
      } else {
        audio.currentTime = 0;
      }
      await audio.play();
      setStatus("Çalıyor");
      updateControls();
      return true;
    } catch (err) {
      setStatus("Oynatılamadı", true);
      updateControls();
      if (err?.name !== "AbortError") {
        safeNotify(toast, "Ses oynatılamadı — tarayıcı iznini veya ses dosyasını kontrol edin.", "warn");
      }
      return false;
    }
  }

  function speakWithBrowserTts(clean, targetSpeed) {
    if (typeof window === "undefined" || !("speechSynthesis" in window) || typeof SpeechSynthesisUtterance !== "function") {
      return false;
    }
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(clean.slice(0, 800));
      const looksTurkish = /[çğıöşüÇĞİÖŞÜ]/.test(clean);
      utter.lang = looksTurkish ? "tr-TR" : "en-US";
      utter.rate = Math.max(0.65, Math.min(1.5, Number(targetSpeed) || 0.95));
      utter.onstart = () => setStatus("Tarayıcı Sesi");
      utter.onend = () => setStatus("Tamamlandı");
      utter.onerror = () => setStatus("Hazır");
      window.speechSynthesis.speak(utter);
      setStatus("Tarayıcı Sesi");
      return true;
    } catch {
      return false;
    }
  }

  async function speak(text, opts = {}) {
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    if (!clean) {
      safeNotify(toast, "Seslendirilecek metin boş.", "warn");
      return null;
    }
    if (!api || typeof api.flashcardTts !== "function") {
      if (speakWithBrowserTts(clean, opts.speed ?? speed)) return { browserTts: true };
      safeNotify(toast, "Seslendirme bağlantısı hazır değil.", "error");
      return null;
    }

    ensureDom();
    if (barEl) barEl.hidden = false;
    if (!voicesLoaded) void loadVoices();

    const targetVoice = opts.voice ? String(opts.voice).trim() : voice;
    const rawSpeed = opts.speed != null ? Number(opts.speed) : speed;
    const targetSpeed = Number.isFinite(rawSpeed) ? Math.max(0.65, Math.min(1.35, Number(rawSpeed.toFixed(2)))) : speed;
    voice = targetVoice;
    speed = targetSpeed;
    if (voiceSel && voices.some((v) => v.id === voice)) voiceSel.value = voice;
    if (speedSel) speedSel.value = String(speed);

    currentText = clean;
    if (textEl) {
      textEl.textContent = truncateText(clean);
      textEl.title = clean;
    }

    const cacheKey = `${voice}::${speed}::${clean}`;
    const cachedUrl = urlCache.get(cacheKey);
    if (cachedUrl && !opts.force) {
      await playAudioUrl(cachedUrl, clean);
      return { audio_url: cachedUrl, voice, speed, cached: true };
    }

    const mySeq = ++reqSeq;
    loading = true;
    if (audioEl) {
      try { audioEl.pause(); } catch { /* yoksay */ }
    }
    setStatus("Sentezleniyor…");
    updateControls();

    try {
      const res = await api.flashcardTts({ text: clean.slice(0, 800), voice, speed });
      if (mySeq !== reqSeq || destroyed) return null;
      const audioUrl = res?.audio_url || res?.proxyAudioUrl || "";
      if (!audioUrl || !isSafeMediaUrl(audioUrl)) {
        throw new Error("Kokoro geçerli bir ses dosyası döndürmedi.");
      }
      cacheSet(cacheKey, audioUrl);
      loading = false;
      await playAudioUrl(audioUrl, clean);
      return res;
    } catch (err) {
      if (mySeq !== reqSeq || destroyed) return null;
      loading = false;
      const canFallback = err?.code === "kokoro_unavailable" || err?.code === "flashcard_unavailable" || err?.status === 503 || err?.status === 501;
      if (canFallback && speakWithBrowserTts(clean, targetSpeed)) {
        updateControls();
        return { browserTts: true };
      }
      const msg = err?.message || "Kokoro ses sentezi başarısız.";
      setStatus("Hata", true);
      updateControls();
      safeNotify(toast, msg, "error");
      return null;
    }
  }

  function togglePlay() {
    if (!audioEl || !currentUrl) return;
    if (audioEl.paused || audioEl.ended) {
      if (audioEl.ended) audioEl.currentTime = 0;
      audioEl.play().then(() => {
        setStatus("Çalıyor");
        updateControls();
      }).catch(() => {
        setStatus("Oynatılamadı", true);
        updateControls();
      });
    } else {
      audioEl.pause();
      setStatus("Duraklatıldı");
      updateControls();
    }
  }

  async function replay() {
    if (currentText) {
      const cacheKey = `${voice}::${speed}::${currentText}`;
      const cached = urlCache.get(cacheKey);
      if (cached) {
        await playAudioUrl(cached, currentText);
        return;
      }
      await speak(currentText, { voice, speed });
      return;
    }
    if (currentUrl) {
      await playAudioUrl(currentUrl, textEl?.title || textEl?.textContent || "");
    }
  }

  function stop() {
    reqSeq += 1;
    loading = false;
    if (audioEl) {
      try {
        audioEl.pause();
        audioEl.currentTime = 0;
      } catch { /* yoksay */ }
    }
    if (typeof window !== "undefined" && window.speechSynthesis) {
      try { window.speechSynthesis.cancel(); } catch { /* yoksay */ }
    }
    setStatus("");
    updateControls();
  }

  function close() {
    stop();
    currentUrl = "";
    currentText = "";
    if (audioEl) {
      audioEl.removeAttribute("src");
      try { audioEl.load(); } catch { /* yoksay */ }
    }
    if (barEl) barEl.hidden = true;
  }

  function destroy() {
    destroyed = true;
    close();
    barEl?.remove();
    barEl = null;
    audioEl = null;
  }

  return {
    speak,
    playUrl: playAudioUrl,
    togglePlay,
    replay,
    stop,
    close,
    loadVoices,
    setVoice(v) {
      if (typeof v === "string" && v.trim()) {
        voice = v.trim();
        if (voiceSel && voices.some((x) => x.id === voice)) voiceSel.value = voice;
      }
    },
    setSpeed(s) {
      const n = Number(s);
      if (Number.isFinite(n) && n >= 0.65 && n <= 1.35) {
        speed = Number(n.toFixed(2));
        if (speedSel) speedSel.value = String(speed);
      }
    },
    getState() {
      return {
        open: Boolean(barEl && !barEl.hidden),
        loading,
        voice,
        speed,
        text: currentText,
        audioUrl: currentUrl,
        playing: Boolean(audioEl && !audioEl.paused && !audioEl.ended),
      };
    },
    get el() { return barEl; },
    destroy,
  };
}

// ---------------------------------------------------------------- 2. Fiş Yap (Kart Gönderme) Modalı

export function createFlashcardSenderModal({ api, toast, onSent } = {}) {
  let backdrop = null;
  let dialog = null;
  let form = null;
  let titleEl = null;
  let typeBtns = [];
  let cardType = "cloze_production";
  let editingCardId = null;
  let saving = false;
  let lastFocus = null;
  let escHandler = null;
  let refs = {};

  function setError(msg) {
    if (!refs.errorBox) return;
    if (!msg) {
      refs.errorBox.hidden = true;
      refs.errorBox.textContent = "";
    } else {
      refs.errorBox.hidden = false;
      refs.errorBox.textContent = msg;
    }
  }

  function syncTypeUI() {
    for (const btn of typeBtns) {
      const active = btn.dataset.cardType === cardType;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    }
    const isCloze = cardType === "cloze_production";
    if (refs.clozeWrap) refs.clozeWrap.hidden = !isCloze;
    if (refs.englishWrap) refs.englishWrap.hidden = isCloze;
    if (refs.clozePreviewWrap) refs.clozePreviewWrap.hidden = !isCloze;

    if (isCloze && refs.clozeInput && refs.englishInput) {
      if (!refs.clozeInput.value.trim() && refs.englishInput.value.trim()) {
        const eng = refs.englishInput.value.trim();
        const tgt = refs.targetInput?.value.trim() || "";
        if (tgt && eng.toLowerCase().includes(tgt.toLowerCase())) {
          const i = eng.toLowerCase().indexOf(tgt.toLowerCase());
          const exact = eng.slice(i, i + tgt.length);
          refs.clozeInput.value = `${eng.slice(0, i)}{{${exact}}}${eng.slice(i + exact.length)}`;
        } else {
          refs.clozeInput.value = `{{${eng}}}`;
        }
      }
      updateClozePreview();
    } else if (!isCloze && refs.englishInput && refs.clozeInput && !refs.englishInput.value.trim()) {
      refs.englishInput.value = refs.clozeInput.value.replace(CLOZE_TOKEN_RE, "$1").trim();
    }
  }

  function updateClozePreview() {
    if (!refs.clozePreview || !refs.clozeInput) return;
    refs.clozePreview.textContent = "";
    const val = refs.clozeInput.value.trim();
    if (!val) {
      refs.clozePreview.textContent = "Önizleme burada görünür.";
      return;
    }
    appendClozeFragment(refs.clozePreview, val, { blankClass: "fc-cloze-blank" });
  }

  function wrapSelectionInCloze() {
    const input = refs.clozeInput;
    if (!input) return;
    const start = input.selectionStart;
    const end = input.selectionEnd;
    if (typeof start !== "number" || typeof end !== "number" || end <= start) {
      const val = input.value.trim();
      if (val && !val.includes("{{")) {
        input.value = `{{${val}}}`;
        if (refs.targetInput && !refs.targetInput.value.trim()) refs.targetInput.value = val;
        updateClozePreview();
      }
      return;
    }
    const selected = input.value.slice(start, end);
    if (!selected.trim()) return;
    input.value = `${input.value.slice(0, start)}{{${selected}}}${input.value.slice(end)}`;
    if (refs.targetInput) refs.targetInput.value = selected.trim();
    updateClozePreview();
    input.focus();
  }

  function ensureDom() {
    if (backdrop || typeof document === "undefined") return backdrop;

    backdrop = el("div", "modal-backdrop fc-modal-backdrop");
    backdrop.hidden = true;

    dialog = el("div", "modal fc-modal");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", "fc-sender-title");

    const head = el("div", "fc-modal-head");
    titleEl = el("h2", "fc-modal-title", "Fiş Yap (FSRS-6 Kartı)");
    titleEl.id = "fc-sender-title";
    const closeBtn = makeButton("icon-btn fc-modal-close", "×", { ariaLabel: "Kapat" });
    head.append(titleEl, closeBtn);

    form = el("form", "fc-form");
    form.noValidate = true;

    // 3 Kart tipi seçimi
    const typeRow = el("div", "fc-type-row");
    typeRow.setAttribute("role", "group");
    typeRow.setAttribute("aria-label", "Kart tipi");
    typeBtns = [];
    for (const key of ["cloze_production", "chunk_context", "image_vocab"]) {
      const btn = makeButton("mini-btn fc-type-btn", CARD_TYPE_META[key].label);
      btn.dataset.cardType = key;
      btn.addEventListener("click", () => {
        cardType = key;
        syncTypeUI();
      });
      typeBtns.push(btn);
      typeRow.appendChild(btn);
    }

    // prompt_tr
    const promptWrap = el("label", "fc-field");
    promptWrap.appendChild(el("span", "fc-label", "Türkçe İpucu / Anlam (prompt_tr)"));
    const promptInput = el("input", "fc-input");
    promptInput.type = "text";
    promptInput.placeholder = "Örn: Sana bağlı.";
    promptWrap.appendChild(promptInput);

    // cloze_sentence
    const clozeWrap = el("div", "fc-field");
    const clozeLabelRow = el("div", "fc-label-row");
    clozeLabelRow.appendChild(el("span", "fc-label", "Boşluklu Cümle (cloze_sentence)"));
    const wrapBtn = makeButton("mini-btn fc-wrap-btn", "Seçimi {{…}} sar", {
      title: "Metin kutusunda seçili parçayı cloze boşluğuna çevir",
    });
    wrapBtn.addEventListener("click", wrapSelectionInCloze);
    clozeLabelRow.appendChild(wrapBtn);
    const clozeInput = el("textarea", "fc-textarea");
    clozeInput.rows = 2;
    clozeInput.placeholder = "It {{depends on}} you.";
    clozeInput.addEventListener("input", () => {
      updateClozePreview();
      CLOZE_TOKEN_RE.lastIndex = 0;
      const m = CLOZE_TOKEN_RE.exec(clozeInput.value);
      if (m && m[1].trim() && refs.targetInput && !refs.targetInput.dataset.touched) {
        refs.targetInput.value = m[1].trim();
      }
    });
    clozeWrap.append(clozeLabelRow, clozeInput);

    const clozePreviewWrap = el("div", "fc-cloze-preview-wrap");
    clozePreviewWrap.appendChild(el("span", "fc-preview-label", "Ön yüz önizlemesi:"));
    const clozePreview = el("div", "fc-cloze-preview");
    clozePreviewWrap.appendChild(clozePreview);

    // english (chunk_context / image_vocab)
    const englishWrap = el("label", "fc-field");
    englishWrap.appendChild(el("span", "fc-label", "İngilizce İfade / Cümle (english)"));
    const englishInput = el("textarea", "fc-textarea");
    englishInput.rows = 2;
    englishInput.placeholder = "It depends on you.";
    englishWrap.appendChild(englishInput);

    // target & hint
    const pairRow1 = el("div", "fc-grid-2");
    const targetWrap = el("label", "fc-field");
    targetWrap.appendChild(el("span", "fc-label", "Hedef Parça (target)"));
    const targetInput = el("input", "fc-input");
    targetInput.type = "text";
    targetInput.placeholder = "depends on";
    targetInput.addEventListener("input", () => { targetInput.dataset.touched = "1"; });
    targetWrap.appendChild(targetInput);

    const hintWrap = el("label", "fc-field");
    hintWrap.appendChild(el("span", "fc-label", "İpucu (hint)"));
    const hintInput = el("input", "fc-input");
    hintInput.type = "text";
    hintInput.placeholder = "İsteğe bağlı kısa ipucu";
    hintWrap.appendChild(hintInput);
    pairRow1.append(targetWrap, hintWrap);

    // note
    const noteWrap = el("label", "fc-field");
    noteWrap.appendChild(el("span", "fc-label", "Not (note)"));
    const noteInput = el("textarea", "fc-textarea");
    noteInput.rows = 2;
    noteInput.placeholder = "Kullanım bağlamı veya gramer notu";
    noteWrap.appendChild(noteInput);

    // origin_error
    const originWrap = el("label", "fc-field fc-origin-field");
    originWrap.appendChild(el("span", "fc-label", "Kaynak Hata (origin_error)"));
    const originInput = el("input", "fc-input mono");
    originInput.type = "text";
    originInput.placeholder = "Hatalı özgün ifade (varsa)";
    const originWarn = el("small", "fc-origin-warn", "Ön yüzde gösterilmez — yalnızca arka yüzde ve analizde saklanır.");
    originWrap.append(originInput, originWarn);

    // deck, tags, status
    const deckList = el("datalist");
    deckList.id = "fc-deck-suggestions";
    for (const d of DECK_SUGGESTIONS) {
      const opt = document.createElement("option");
      opt.value = d;
      deckList.appendChild(opt);
    }

    const metaRow = el("div", "fc-grid-3");
    const deckWrap = el("label", "fc-field");
    deckWrap.appendChild(el("span", "fc-label", "Deste (deck)"));
    const deckInput = el("input", "fc-input");
    deckInput.type = "text";
    deckInput.setAttribute("list", "fc-deck-suggestions");
    deckInput.value = "Genel";
    deckWrap.append(deckInput, deckList);

    const tagsWrap = el("label", "fc-field");
    tagsWrap.appendChild(el("span", "fc-label", "Etiketler (virgülle)"));
    const tagsInput = el("input", "fc-input");
    tagsInput.type = "text";
    tagsInput.placeholder = "#gun-01, #kalip";
    tagsWrap.appendChild(tagsInput);

    const statusWrap = el("label", "fc-field");
    statusWrap.appendChild(el("span", "fc-label", "Durum"));
    const statusSel = el("select", "fc-select");
    const optActive = el("option", "", "active — hemen çalış");
    optActive.value = "active";
    const optInbox = el("option", "", "inbox — incelemeye al");
    optInbox.value = "inbox";
    const optSuspended = el("option", "", "suspended — askıya al");
    optSuspended.value = "suspended";
    const optArchived = el("option", "", "archived — arşivle");
    optArchived.value = "archived";
    statusSel.append(optActive, optInbox, optSuspended, optArchived);
    statusWrap.appendChild(statusSel);
    metaRow.append(deckWrap, tagsWrap, statusWrap);

    // Kokoro auto-synth
    const ttsCheckWrap = el("label", "fc-check-row");
    const ttsCheck = document.createElement("input");
    ttsCheck.type = "checkbox";
    ttsCheck.checked = true;
    ttsCheckWrap.append(ttsCheck, el("span", "", "Kokoro-82M sesini otomatik oluştur"));

    const errorBox = el("div", "fc-error");
    errorBox.setAttribute("role", "alert");
    errorBox.hidden = true;

    const actions = el("div", "fc-modal-actions");
    const cancelBtn = makeButton("mini-btn", "Vazgeç");
    const submitBtn = makeButton("mini-btn primary fc-submit-btn", "Karta Dönüştür", { type: "submit" });
    actions.append(cancelBtn, submitBtn);

    form.append(
      typeRow,
      promptWrap,
      clozeWrap,
      clozePreviewWrap,
      englishWrap,
      pairRow1,
      noteWrap,
      originWrap,
      metaRow,
      ttsCheckWrap,
      errorBox,
      actions,
    );
    dialog.append(head, form);
    backdrop.appendChild(dialog);
    document.body.appendChild(backdrop);

    refs = {
      promptInput,
      clozeWrap,
      clozeInput,
      clozePreviewWrap,
      clozePreview,
      englishWrap,
      englishInput,
      targetInput,
      hintInput,
      noteInput,
      originInput,
      deckInput,
      tagsInput,
      statusSel,
      ttsCheck,
      ttsCheckWrap,
      errorBox,
      submitBtn,
      cancelBtn,
    };

    closeBtn.addEventListener("click", close);
    cancelBtn.addEventListener("click", close);
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) close();
    });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      void handleSubmit();
    });

    escHandler = (e) => {
      if (e.key === "Escape" && !backdrop.hidden) {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    };
    document.addEventListener("keydown", escHandler);

    return backdrop;
  }

  async function handleSubmit() {
    if (saving) return;
    setError("");

    const promptTr = refs.promptInput.value.trim();
    const clozeRaw = refs.clozeInput.value.trim();
    const englishRaw = refs.englishInput.value.trim();
    const targetRaw = refs.targetInput.value.trim();
    const hint = refs.hintInput.value.trim();
    const note = refs.noteInput.value.trim();
    const originError = refs.originInput.value.trim();
    const deck = refs.deckInput.value.trim() || "Genel";
    const tags = parseTagsInput(refs.tagsInput.value);
    const allowedStatuses = new Set(["active", "inbox", "suspended", "archived"]);
    const status = allowedStatuses.has(refs.statusSel.value) ? refs.statusSel.value : "active";
    const synthesizeAudio = Boolean(refs.ttsCheck.checked);

    let english = englishRaw;
    let clozeSentence = "";
    let target = targetRaw;

    if (cardType === "cloze_production") {
      clozeSentence = clozeRaw;
      if (!clozeSentence && !english) {
        setError("Boşluklu cümle (cloze_sentence) gerekli.");
        refs.clozeInput.focus();
        return;
      }
      if (!clozeSentence && english) {
        clozeSentence = target && english.toLowerCase().includes(target.toLowerCase())
          ? english.replace(target, `{{${target}}}`)
          : `{{${english}}}`;
      }
      english = clozeSentence.replace(CLOZE_TOKEN_RE, "$1").trim();
      if (!target) {
        CLOZE_TOKEN_RE.lastIndex = 0;
        const m = CLOZE_TOKEN_RE.exec(clozeSentence);
        target = m && m[1].trim() ? m[1].trim() : english;
      }
    } else {
      if (!english && !target) {
        setError("İngilizce metin (english) veya hedef ifade gerekli.");
        refs.englishInput.focus();
        return;
      }
      if (!english) english = target;
      if (!target) target = english;
    }

    const isEditing = Boolean(editingCardId);
    if (isEditing && (!api || typeof api.flashcardUpdateCard !== "function")) {
      setError("Kart güncelleme API bağlantısı hazır değil.");
      return;
    }
    if (!isEditing && (!api || typeof api.flashcardCreateCard !== "function")) {
      setError("Kart oluşturma API bağlantısı hazır değil.");
      return;
    }

    const payload = {
      card_type: cardType,
      content: {
        english,
        target,
        prompt_tr: promptTr,
        cloze_sentence: clozeSentence,
        hint,
        note,
        origin_error: originError,
      },
      deck,
      tags,
      status,
      ...(isEditing ? {} : { origin: "human", synthesize_audio: synthesizeAudio }),
    };

    saving = true;
    refs.submitBtn.disabled = true;
    refs.submitBtn.textContent = "Kaydediliyor…";
    try {
      const res = isEditing
        ? await api.flashcardUpdateCard(editingCardId, payload)
        : await api.flashcardCreateCard(payload);
      const card = res?.card || res;
      safeNotify(
        toast,
        isEditing ? "Kart güncellendi." : `Kart "${deck}" destesine eklendi.`,
        "action",
      );
      onSent?.(card, payload, { mode: isEditing ? "edit" : "create" });
      close();
    } catch (err) {
      setError(err?.message || (isEditing ? "Kart güncellenemedi." : "Kart oluşturulamadı."));
    } finally {
      saving = false;
      if (refs.submitBtn) {
        refs.submitBtn.disabled = false;
        refs.submitBtn.textContent = editingCardId ? "Değişiklikleri Kaydet" : "Karta Dönüştür";
      }
    }
  }

  function open({ selectedText = "", fullLine = "", notePath = "", noteTitle = "" } = {}) {
    ensureDom();
    if (!backdrop) return;
    lastFocus = typeof document !== "undefined" && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;

    editingCardId = null;
    if (titleEl) titleEl.textContent = "Fiş Yap (FSRS-6 Kartı)";
    if (refs.submitBtn) refs.submitBtn.textContent = "Karta Dönüştür";
    if (refs.ttsCheckWrap) refs.ttsCheckWrap.hidden = false;

    const defaults = inferCardDefaults({ selectedText, fullLine, notePath, noteTitle });
    cardType = defaults.cardType || "cloze_production";
    setError("");

    refs.promptInput.value = "";
    refs.clozeInput.value = defaults.clozeSentence || "";
    refs.englishInput.value = defaults.english || "";
    refs.targetInput.value = defaults.target || "";
    delete refs.targetInput.dataset.touched;
    refs.hintInput.value = "";
    refs.noteInput.value = noteTitle ? `Kaynak: ${noteTitle}` : "";
    refs.originInput.value = defaults.originError || "";
    refs.deckInput.value = defaults.deck || "Genel";
    refs.tagsInput.value = defaults.tags.join(", ");
    refs.statusSel.value = "active";
    refs.ttsCheck.checked = true;

    syncTypeUI();
    updateClozePreview();
    backdrop.hidden = false;
    refs.promptInput.focus();
  }

  function openEdit(card) {
    if (!card || !card.id) return;
    ensureDom();
    if (!backdrop) return;
    lastFocus = typeof document !== "undefined" && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;

    editingCardId = String(card.id);
    const c = card.content && typeof card.content === "object" ? card.content : {};
    cardType = CARD_TYPE_META[card.card_type] ? card.card_type : "chunk_context";
    setError("");

    if (titleEl) titleEl.textContent = "Kartı Düzenle";
    if (refs.submitBtn) refs.submitBtn.textContent = "Değişiklikleri Kaydet";
    if (refs.ttsCheckWrap) refs.ttsCheckWrap.hidden = true;

    refs.promptInput.value = c.prompt_tr || "";
    refs.clozeInput.value = c.cloze_sentence || "";
    refs.englishInput.value = c.english || "";
    refs.targetInput.value = c.target || "";
    refs.targetInput.dataset.touched = "1";
    refs.hintInput.value = c.hint || "";
    refs.noteInput.value = c.note || "";
    refs.originInput.value = c.origin_error || "";
    refs.deckInput.value = card.deck || "Genel";
    refs.tagsInput.value = Array.isArray(card.tags) ? card.tags.join(", ") : "";
    refs.statusSel.value = card.status || "active";

    syncTypeUI();
    updateClozePreview();
    backdrop.hidden = false;
    refs.promptInput.focus();
  }

  function close() {
    if (!backdrop || backdrop.hidden) return;
    backdrop.hidden = true;
    setError("");
    if (lastFocus && typeof lastFocus.focus === "function") {
      try { lastFocus.focus({ preventScroll: true }); } catch { /* yoksay */ }
    }
    lastFocus = null;
  }

  function destroy() {
    close();
    if (escHandler && typeof document !== "undefined") {
      document.removeEventListener("keydown", escHandler);
      escHandler = null;
    }
    backdrop?.remove();
    backdrop = null;
    dialog = null;
    form = null;
    refs = {};
  }

  return {
    open,
    openEdit,
    close,
    isOpen: () => Boolean(backdrop && !backdrop.hidden),
    destroy,
  };
}

// ---------------------------------------------------------------- 3. Blok 1A — FSRS-6 Isınma Çekmecesi

const CARD_STATUS_LABELS = Object.freeze({
  active: "Aktif",
  suspended: "Askıda",
  inbox: "Gelen",
  archived: "Arşiv",
});

export function createFsrsWarmupDrawer({
  api,
  toast,
  kokoro,
  onEditCard,
  onCreateCard,
  onConfirm,
  onCardsMutated,
} = {}) {
  let hostRef = null;
  let drawerEl = null;
  let statsEl = null;
  let modePillEl = null;
  let studyTabBtn = null;
  let manageTabBtn = null;
  let bodyEl = null;
  let footEl = null;
  let cardAudioEl = null;

  let opened = false;
  let activeTab = "study"; // "study" | "manage"
  let loading = false;
  let submitting = false;
  let flipped = false;
  let cardStartedAt = 0;
  let currentCard = null;
  let currentQueueKind = null;
  let currentPreviews = {};
  let summary = null;
  let modeInfo = null;
  let destroyed = false;

  // Kartlarım (yönetim) sekmesi durumu
  let manageMounted = false;
  let manageLoading = false;
  let manageError = "";
  let manageSeq = 0;
  let cardsList = [];
  let decksList = [];
  const manageFilters = { q: "", deck: "", status: "active" };
  let searchTimer = null;
  let manageSearchInput = null;
  let manageDeckSel = null;
  let manageStatusSel = null;
  let manageCountEl = null;
  let manageListEl = null;

  function ensureCardAudio() {
    if (cardAudioEl || typeof Audio === "undefined") return cardAudioEl;
    cardAudioEl = new Audio();
    cardAudioEl.preload = "auto";
    return cardAudioEl;
  }

  function stopCardAudio() {
    if (cardAudioEl) {
      try {
        cardAudioEl.pause();
        cardAudioEl.currentTime = 0;
      } catch { /* yoksay */ }
    }
  }

  function playAudioSource(url, fallbackText = "") {
    if (url && isSafeMediaUrl(url)) {
      if (kokoro && typeof kokoro.playUrl === "function") {
        void kokoro.playUrl(url, fallbackText);
        return;
      }
      const audio = ensureCardAudio();
      if (!audio) return;
      audio.src = url;
      audio.currentTime = 0;
      audio.play().catch(() => {
        safeNotify(toast, "Kart sesi oynatılamadı.", "warn");
      });
      return;
    }
    if (fallbackText && kokoro && typeof kokoro.speak === "function") {
      void kokoro.speak(fallbackText);
    }
  }

  async function askConfirm({ title, message, confirmLabel = "Sil", danger = true }) {
    if (typeof onConfirm === "function") {
      return Boolean(await onConfirm({ title, message, confirmLabel, cancelLabel: "Vazgeç", danger }));
    }
    if (typeof window !== "undefined" && typeof window.confirm === "function") {
      return window.confirm(message || title);
    }
    return true;
  }

  function renderModePill() {
    if (!modePillEl) return;
    if (!modeInfo) {
      modePillEl.hidden = true;
      return;
    }
    modePillEl.hidden = false;
    if (modeInfo.mode === "local") {
      modePillEl.textContent = "Yerleşik Kasa";
      modePillEl.title = "Kartlar bu kasanın .murekkep/cards.json dosyasında saklanır (FSRS-6 yerleşik).";
      modePillEl.dataset.mode = "local";
    } else if (modeInfo.mode === "http" || modeInfo.mode === "cli") {
      modePillEl.textContent = "flashcard.db";
      modePillEl.title = modeInfo.mode === "http"
        ? "Harici Flashcard uygulamasıyla canlı senkronize (HTTP)."
        : "Harici Flashcard veritabanıyla doğrudan senkronize (CLI).";
      modePillEl.dataset.mode = "external";
    } else {
      modePillEl.hidden = true;
    }
  }

  async function refreshStatus() {
    if (!api || typeof api.flashcardStatus !== "function") return null;
    try {
      const res = await api.flashcardStatus();
      if (destroyed) return null;
      modeInfo = res || null;
      renderModePill();
      return modeInfo;
    } catch {
      return modeInfo;
    }
  }

  function renderStats() {
    if (!statsEl) return;
    statsEl.textContent = "";
    const rem = Number(summary?.remaining_today ?? 0);
    const due = Number(summary?.due_reviews ?? 0);
    const nw = Number(summary?.new_allowed_today ?? 0);
    statsEl.append(
      el("span", "fc-stat-pill mono", `Kalan: ${rem}`),
      el("span", "fc-stat-pill mono", `Tekrar: ${due}`),
      el("span", "fc-stat-pill mono", `Yeni: ${nw}`),
    );
  }

  function syncTabsUI() {
    const isStudy = activeTab === "study";
    if (studyTabBtn) {
      studyTabBtn.classList.toggle("is-active", isStudy);
      studyTabBtn.setAttribute("aria-selected", isStudy ? "true" : "false");
    }
    if (manageTabBtn) {
      manageTabBtn.classList.toggle("is-active", !isStudy);
      manageTabBtn.setAttribute("aria-selected", !isStudy ? "true" : "false");
    }
    if (footEl) {
      footEl.textContent = isStudy
        ? "Kısayollar: Space çevir · R dinle · 1 Tekrar · 2 Bildim · Esc kapat"
        : "Kartları arayabilir, düzenleyebilir, askıya alabilir veya silebilirsiniz · Esc kapat";
    }
  }

  function setTab(nextTab) {
    const normalized = nextTab === "manage" ? "manage" : "study";
    if (activeTab === normalized && ((normalized === "study" && !manageMounted) || (normalized === "manage" && manageMounted))) {
      return;
    }
    activeTab = normalized;
    syncTabsUI();
    if (activeTab === "study") {
      manageMounted = false;
      void loadNext();
    } else {
      stopCardAudio();
      mountManageView();
      void loadManageData();
    }
  }

  async function toggleCardStatus(card, targetStatus) {
    if (!card?.id || !api || typeof api.flashcardSetStatus !== "function") return;
    try {
      await api.flashcardSetStatus(card.id, targetStatus);
      const label = targetStatus === "suspended" ? "askıya alındı" : "aktifleştirildi";
      safeNotify(toast, `Kart ${label}.`, "action");
      onCardsMutated?.();
      if (activeTab === "manage") {
        await Promise.all([loadManageData(), refreshBadge()]);
      } else {
        await loadNext();
      }
    } catch (err) {
      safeNotify(toast, err?.message || "Kart durumu güncellenemedi.", "error");
    }
  }

  async function removeCard(card) {
    if (!card?.id || !api || typeof api.flashcardDeleteCard !== "function") return;
    const c = card.content && typeof card.content === "object" ? card.content : {};
    const preview = truncateText(c.english || c.cloze_sentence || c.target || c.prompt_tr || card.id, 64);
    const ok = await askConfirm({
      title: "Kartı kalıcı olarak sil",
      message: `"${preview}" kartı ve tekrar geçmişi kalıcı olarak silinsin mi?`,
      confirmLabel: "Sil",
      danger: true,
    });
    if (!ok) return;
    try {
      await api.flashcardDeleteCard(card.id);
      safeNotify(toast, "Kart silindi.", "action");
      onCardsMutated?.();
      if (activeTab === "manage") {
        await Promise.all([loadManageData(), refreshBadge()]);
      } else {
        await loadNext();
      }
    } catch (err) {
      safeNotify(toast, err?.message || "Kart silinemedi.", "error");
    }
  }

  function buildRatingButton(keyNum, label, ratingVal, cls) {
    const previewTxt = formatPreviewInterval(currentPreviews?.[String(ratingVal)] ?? currentPreviews?.[ratingVal]);
    const btn = makeButton(`mini-btn fc-rate-btn ${cls}`, "");
    btn.disabled = submitting;
    btn.append(
      el("kbd", "fc-kbd", String(keyNum)),
      el("span", "fc-rate-label", label),
    );
    if (previewTxt) btn.appendChild(el("small", "fc-rate-interval mono", previewTxt));
    btn.addEventListener("click", () => { void submitRating(ratingVal); });
    return btn;
  }

  function renderCard() {
    if (!bodyEl || activeTab !== "study") return;
    manageMounted = false;
    bodyEl.textContent = "";

    if (loading) {
      bodyEl.appendChild(el("p", "fc-warmup-state", "Kartlar yükleniyor…"));
      return;
    }

    if (!currentCard) {
      const done = el("div", "fc-warmup-done");
      const totalKnown = Number(summary?.reviewed_today ?? 0) + Number(summary?.new_available ?? 0) + Number(summary?.due_reviews ?? 0);
      const isEmptyDeck = totalKnown === 0 && Number(summary?.remaining_today ?? 0) === 0;
      done.appendChild(
        el("h3", "fc-done-title", isEmptyDeck ? "Henüz bekleyen kart yok" : "Bugünkü FSRS ısınması tamam"),
      );
      const revCount = Number(summary?.reviewed_today ?? 0);
      const streak = Number(summary?.streak_days ?? 0);
      const meta = [];
      if (revCount > 0) meta.push(`Bugün: ${revCount} tekrar`);
      if (streak > 0) meta.push(`Seri: ${streak} gün`);
      if (isEmptyDeck) meta.push("Yeni kart ekleyebilir veya notlardan seçili metni fiş yapabilirsiniz.");
      if (meta.length) done.appendChild(el("p", "fc-done-meta mono", meta.join(" · ")));
      const doneActions = el("div", "fc-done-actions");
      if (Number(summary?.new_available ?? 0) > 0) {
        const extraBtn = makeButton("mini-btn", "Ekstra Yeni Kart");
        extraBtn.addEventListener("click", () => { void loadNext({ allowExtraNew: true }); });
        doneActions.appendChild(extraBtn);
      }
      if (typeof onCreateCard === "function") {
        const addBtn = makeButton("mini-btn primary", "+ Yeni Kart");
        addBtn.addEventListener("click", () => { onCreateCard(); });
        doneActions.appendChild(addBtn);
      }
      const manageBtn = makeButton("mini-btn", "Kartlarım");
      manageBtn.addEventListener("click", () => { setTab("manage"); });
      doneActions.appendChild(manageBtn);
      const closeBtn = makeButton("mini-btn", "Kapat");
      closeBtn.addEventListener("click", close);
      doneActions.appendChild(closeBtn);
      done.appendChild(doneActions);
      bodyEl.appendChild(done);
      return;
    }

    const card = currentCard;
    const content = card.content && typeof card.content === "object" ? card.content : {};
    const typeMeta = CARD_TYPE_META[card.card_type] || { label: card.card_type || "Kart", short: "Kart" };
    const queueLabel = QUEUE_KIND_LABELS[currentQueueKind] || "";

    const wrap = el("div", "fc-warmup-card");
    wrap.dataset.cardType = card.card_type || "";
    wrap.dataset.flipped = flipped ? "1" : "0";

    const metaRow = el("div", "fc-card-meta");
    if (card.deck) metaRow.appendChild(el("span", "fc-deck-badge", card.deck));
    metaRow.appendChild(el("span", "fc-type-badge", typeMeta.short));
    if (queueLabel) metaRow.appendChild(el("span", "fc-queue-badge", queueLabel));

    const inlineActs = el("div", "fc-card-inline-acts");
    if (typeof onEditCard === "function") {
      const editBtn = makeButton("mini-btn fc-inline-btn", "Düzenle", { title: "Bu kartı düzenle" });
      editBtn.addEventListener("click", () => { onEditCard(card); });
      inlineActs.appendChild(editBtn);
    }
    if (api && typeof api.flashcardSetStatus === "function") {
      const suspBtn = makeButton("mini-btn fc-inline-btn", "Askıya Al", { title: "Kartı tekrar kuyruğundan geçici olarak çıkar" });
      suspBtn.addEventListener("click", () => { void toggleCardStatus(card, "suspended"); });
      inlineActs.appendChild(suspBtn);
    }
    if (api && typeof api.flashcardDeleteCard === "function") {
      const delBtn = makeButton("mini-btn fc-inline-btn is-danger", "Sil", { title: "Kartı kalıcı olarak sil" });
      delBtn.addEventListener("click", () => { void removeCard(card); });
      inlineActs.appendChild(delBtn);
    }
    if (inlineActs.childNodes.length) metaRow.appendChild(inlineActs);
    wrap.appendChild(metaRow);

    // ÖN YÜZ — origin_error asla gösterilmez; image_vocab için Türkçe çeviri ASLA gösterilmez!
    const front = el("div", "fc-card-front");
    if (card.card_type === "image_vocab") {
      if (card.image_url && isSafeMediaUrl(card.image_url)) {
        const img = document.createElement("img");
        img.className = "fc-card-image";
        img.src = card.image_url;
        img.alt = "Kelime görseli";
        img.loading = "eager";
        front.appendChild(img);
      } else {
        front.appendChild(el("p", "fc-front-prompt", "Sesi dinle ve İngilizce kelimeyi hatırla."));
      }
    } else if (card.card_type === "cloze_production") {
      if (content.prompt_tr) {
        front.appendChild(el("p", "fc-front-prompt", content.prompt_tr));
      }
      const sentenceEl = el("div", "fc-front-cloze");
      appendClozeFragment(sentenceEl, content.cloze_sentence || content.english || "");
      front.appendChild(sentenceEl);
      if (content.hint) front.appendChild(el("p", "fc-front-hint", `İpucu: ${content.hint}`));
    } else {
      // chunk_context
      if (content.prompt_tr) {
        front.appendChild(el("p", "fc-front-prompt", content.prompt_tr));
      } else if (content.english) {
        front.appendChild(el("p", "fc-front-english", content.english));
      } else {
        front.appendChild(el("p", "fc-front-prompt", "Sesi dinle ve kalıbı hatırla."));
      }
      if (content.hint) front.appendChild(el("p", "fc-front-hint", `İpucu: ${content.hint}`));
    }

    const frontActions = el("div", "fc-card-actions");
    const hasAudio = Boolean(card.audio_url) || Boolean(kokoro);
    if (hasAudio) {
      const listenBtn = makeButton("mini-btn fc-listen-btn", "Dinle (R)");
      listenBtn.addEventListener("click", () => {
        playAudioSource(card.audio_url, content.audio_text || content.english || "");
      });
      frontActions.appendChild(listenBtn);
    }
    if (!flipped) {
      const flipBtn = makeButton("mini-btn primary fc-flip-btn", "Cevabı Göster (Space)");
      flipBtn.addEventListener("click", flip);
      frontActions.appendChild(flipBtn);
    }
    front.appendChild(frontActions);
    wrap.appendChild(front);

    // ARKA YÜZ
    if (flipped) {
      const back = el("div", "fc-card-back");
      const engText = content.english || content.target || "";
      if (engText) {
        const engEl = el("div", "fc-back-english");
        appendHighlightedTarget(engEl, engText, content.target || "");
        back.appendChild(engEl);
      }
      if (content.prompt_tr) {
        back.appendChild(el("p", "fc-back-tr", content.prompt_tr));
      }
      if (content.example_sentence) {
        const exRow = el("div", "fc-back-example");
        exRow.appendChild(el("span", "", content.example_sentence));
        if (card.example_audio_url && isSafeMediaUrl(card.example_audio_url)) {
          const exBtn = makeButton("mini-btn fc-ex-audio-btn", "Örneği Dinle");
          exBtn.addEventListener("click", () => playAudioSource(card.example_audio_url, content.example_sentence));
          exRow.appendChild(exBtn);
        }
        back.appendChild(exRow);
      }
      if (content.note) {
        back.appendChild(el("p", "fc-back-note", content.note));
      }
      if (content.origin_error) {
        const errNote = el("p", "fc-back-origin mono", `Önceki hata: ${content.origin_error}`);
        back.appendChild(errNote);
      }

      const rateRow = el("div", "fc-rate-row");
      rateRow.append(
        buildRatingButton(1, "Tekrar", 1, "fc-rate-again"),
        buildRatingButton(2, "Bildim", 3, "fc-rate-good"),
      );
      back.appendChild(rateRow);
      wrap.appendChild(back);
    }

    bodyEl.appendChild(wrap);
  }

  function renderError(msg) {
    if (!bodyEl || activeTab !== "study") return;
    manageMounted = false;
    bodyEl.textContent = "";
    const box = el("div", "fc-warmup-error");
    box.appendChild(el("p", "", msg || "FSRS kuyruğu yüklenemedi."));
    const retry = makeButton("mini-btn", "Tekrar Dene");
    retry.addEventListener("click", () => { void loadNext(); });
    box.appendChild(retry);
    bodyEl.appendChild(box);
  }

  // ---- Kartlarım (Yönetim) Sekmesi ----

  function syncDeckSelect() {
    if (!manageDeckSel) return;
    const prev = manageFilters.deck;
    manageDeckSel.textContent = "";
    const allOpt = document.createElement("option");
    allOpt.value = "";
    allOpt.textContent = "Tüm desteler";
    manageDeckSel.appendChild(allOpt);
    const seen = new Set();
    for (const d of decksList) {
      const name = typeof d === "string" ? d : (d?.deck || d?.name || "");
      if (!name || seen.has(name)) continue;
      seen.add(name);
      const opt = document.createElement("option");
      opt.value = name;
      const count = typeof d === "object" && d?.total != null ? ` (${d.total})` : "";
      opt.textContent = `${name}${count}`;
      manageDeckSel.appendChild(opt);
    }
    if (prev && !seen.has(prev)) {
      const opt = document.createElement("option");
      opt.value = prev;
      opt.textContent = prev;
      manageDeckSel.appendChild(opt);
    }
    manageDeckSel.value = prev;
  }

  function mountManageView() {
    if (!bodyEl) return;
    if (manageMounted && manageListEl && manageListEl.isConnected) return;
    bodyEl.textContent = "";

    const wrap = el("div", "fc-manage-wrap");

    const bar = el("div", "fc-manage-bar");
    manageSearchInput = document.createElement("input");
    manageSearchInput.type = "search";
    manageSearchInput.className = "fc-manage-search";
    manageSearchInput.placeholder = "Kartlarda ara (İngilizce, Türkçe, not, etiket)…";
    manageSearchInput.value = manageFilters.q;
    manageSearchInput.setAttribute("aria-label", "Kartlarda ara");
    manageSearchInput.addEventListener("input", () => {
      manageFilters.q = manageSearchInput.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { void loadManageCards(); }, 180);
    });

    manageDeckSel = document.createElement("select");
    manageDeckSel.className = "fc-manage-select";
    manageDeckSel.setAttribute("aria-label", "Deste filtresi");
    manageDeckSel.addEventListener("change", () => {
      manageFilters.deck = manageDeckSel.value;
      void loadManageCards();
    });

    manageStatusSel = document.createElement("select");
    manageStatusSel.className = "fc-manage-select";
    manageStatusSel.setAttribute("aria-label", "Durum filtresi");
    for (const [val, lbl] of [
      ["active", "Aktif"],
      ["suspended", "Askıda"],
      ["inbox", "Gelen Kutusu"],
      ["archived", "Arşiv"],
      ["all", "Tümü"],
    ]) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = lbl;
      manageStatusSel.appendChild(opt);
    }
    manageStatusSel.value = manageFilters.status;
    manageStatusSel.addEventListener("change", () => {
      manageFilters.status = manageStatusSel.value;
      void loadManageCards();
    });

    bar.append(manageSearchInput, manageDeckSel, manageStatusSel);
    manageCountEl = el("div", "fc-manage-meta mono", "");
    manageListEl = el("div", "fc-manage-list");
    manageListEl.setAttribute("role", "list");

    wrap.append(bar, manageCountEl, manageListEl);
    bodyEl.appendChild(wrap);
    manageMounted = true;
    syncDeckSelect();
    renderManageList();
  }

  function renderManageList() {
    if (!manageListEl || !manageCountEl) return;
    const modeNote = modeInfo?.mode === "local"
      ? " · Yerleşik kasa deposu"
      : (modeInfo?.mode === "http" || modeInfo?.mode === "cli" ? " · flashcard.db ile ortak" : "");

    manageListEl.textContent = "";

    if (manageLoading) {
      manageCountEl.textContent = `Kartlar yükleniyor…${modeNote}`;
      manageListEl.appendChild(el("p", "fc-warmup-state", "Kart listesi alınıyor…"));
      return;
    }

    if (manageError) {
      manageCountEl.textContent = `Liste alınamadı${modeNote}`;
      const errBox = el("div", "fc-warmup-error");
      errBox.appendChild(el("p", "", manageError));
      const retry = makeButton("mini-btn", "Tekrar Dene");
      retry.addEventListener("click", () => { void loadManageData(); });
      errBox.appendChild(retry);
      manageListEl.appendChild(errBox);
      return;
    }

    manageCountEl.textContent = `${cardsList.length} kart${modeNote}`;

    if (!cardsList.length) {
      const empty = el("div", "fc-manage-empty");
      const hasFilter = Boolean(manageFilters.q.trim() || manageFilters.deck || manageFilters.status !== "active");
      empty.appendChild(el("p", "fc-warmup-state", hasFilter ? "Bu filtreye uyan kart bulunamadı." : "Henüz kart eklenmemiş."));
      if (typeof onCreateCard === "function") {
        const addBtn = makeButton("mini-btn primary", "+ Yeni Kart Ekle");
        addBtn.addEventListener("click", () => { onCreateCard(); });
        empty.appendChild(addBtn);
      }
      manageListEl.appendChild(empty);
      return;
    }

    for (const card of cardsList) {
      const c = card.content && typeof card.content === "object" ? card.content : {};
      const typeMeta = CARD_TYPE_META[card.card_type] || { short: card.card_type || "Kart" };
      const primaryText = c.english || c.cloze_sentence || c.target || c.prompt_tr || "(İçeriksiz kart)";
      const secondaryText = c.prompt_tr && c.prompt_tr !== primaryText ? c.prompt_tr : (c.note || "");

      const row = el("div", "fc-manage-row");
      row.setAttribute("role", "listitem");
      if (card.status && card.status !== "active") row.dataset.status = card.status;

      const main = el("div", "fc-manage-main");
      main.appendChild(el("div", "fc-manage-front", primaryText));
      if (secondaryText) {
        main.appendChild(el("div", "fc-manage-tr", secondaryText));
      }

      const badges = el("div", "fc-manage-badges");
      if (card.deck) badges.appendChild(el("span", "fc-deck-badge", card.deck));
      badges.appendChild(el("span", "fc-type-badge", typeMeta.short));
      if (card.status && card.status !== "active") {
        badges.appendChild(el("span", `fc-status-pill is-${card.status}`, CARD_STATUS_LABELS[card.status] || card.status));
      }
      const reps = Number(card.fsrs?.reps ?? card.reps ?? 0);
      if (reps > 0) {
        badges.appendChild(el("span", "fc-queue-badge mono", `${reps} tekrar`));
      }
      if (Array.isArray(card.tags) && card.tags.length) {
        for (const tag of card.tags.slice(0, 3)) {
          badges.appendChild(el("span", "fc-tag-pill mono", `#${tag}`));
        }
      }
      main.appendChild(badges);

      const acts = el("div", "fc-manage-actions");
      const speakText = c.audio_text || c.english || c.target || "";
      if (card.audio_url || (kokoro && speakText)) {
        const listenBtn = makeButton("mini-btn fc-inline-btn", "Dinle", { title: "Seslendir" });
        listenBtn.addEventListener("click", () => { playAudioSource(card.audio_url, speakText); });
        acts.appendChild(listenBtn);
      }
      if (typeof onEditCard === "function") {
        const editBtn = makeButton("mini-btn fc-inline-btn", "Düzenle", { title: "Kartı düzenle" });
        editBtn.addEventListener("click", () => { onEditCard(card); });
        acts.appendChild(editBtn);
      }
      if (api && typeof api.flashcardSetStatus === "function") {
        const isSuspended = card.status === "suspended" || card.status === "archived";
        const toggleBtn = makeButton(
          "mini-btn fc-inline-btn",
          isSuspended ? "Aktifleştir" : "Askıya Al",
          { title: isSuspended ? "Tekrar kuyruğuna geri al" : "Geçici olarak askıya al" },
        );
        toggleBtn.addEventListener("click", () => {
          void toggleCardStatus(card, isSuspended ? "active" : "suspended");
        });
        acts.appendChild(toggleBtn);
      }
      if (api && typeof api.flashcardDeleteCard === "function") {
        const delBtn = makeButton("mini-btn fc-inline-btn is-danger", "Sil", { title: "Kalıcı olarak sil" });
        delBtn.addEventListener("click", () => { void removeCard(card); });
        acts.appendChild(delBtn);
      }

      row.append(main, acts);
      manageListEl.appendChild(row);
    }
  }

  async function loadManageCards() {
    if (!api || typeof api.flashcardListCards !== "function") {
      manageError = "Kart listeleme API bağlantısı hazır değil.";
      renderManageList();
      return;
    }
    const seq = ++manageSeq;
    manageLoading = true;
    manageError = "";
    renderManageList();
    try {
      const statusParam = manageFilters.status === "all" ? "" : manageFilters.status;
      const res = await api.flashcardListCards({
        status: statusParam,
        deck: manageFilters.deck,
        q: manageFilters.q.trim(),
        limit: 200,
      });
      if (destroyed || seq !== manageSeq) return;
      cardsList = Array.isArray(res?.cards) ? res.cards : [];
      manageLoading = false;
      renderManageList();
    } catch (err) {
      if (destroyed || seq !== manageSeq) return;
      manageLoading = false;
      manageError = err?.message || "Kartlar yüklenemedi.";
      renderManageList();
    }
  }

  async function loadManageData() {
    const tasks = [loadManageCards()];
    if (api && typeof api.flashcardDecks === "function") {
      tasks.push(
        api.flashcardDecks()
          .then((res) => {
            if (destroyed) return;
            decksList = Array.isArray(res?.decks) ? res.decks : [];
            syncDeckSelect();
          })
          .catch(() => { /* deste listesi isteğe bağlı */ }),
      );
    }
    await Promise.all(tasks);
  }

  function flip() {
    if (!currentCard || flipped) return;
    flipped = true;
    renderCard();
    drawerEl?.focus({ preventScroll: true });
  }

  async function refreshBadge() {
    if (!api || typeof api.flashcardSummary !== "function") return null;
    try {
      const res = await api.flashcardSummary();
      summary = res?.summary || res || null;
      renderStats();
      return summary;
    } catch {
      return summary;
    }
  }

  async function loadNext({ allowExtraNew = false } = {}) {
    if (!api || typeof api.flashcardNext !== "function") {
      renderError("Flashcard API bağlantısı hazır değil.");
      return null;
    }
    loading = true;
    flipped = false;
    stopCardAudio();
    renderCard();
    try {
      const res = await api.flashcardNext({ allowExtraNew });
      if (destroyed) return null;
      if (res?.summary) summary = res.summary;
      currentCard = res?.card || null;
      currentQueueKind = res?.queue_kind || null;
      currentPreviews = res?.previews && typeof res.previews === "object" ? res.previews : {};
      cardStartedAt = Date.now();
      loading = false;
      renderStats();
      renderCard();
      return currentCard;
    } catch (err) {
      if (destroyed) return null;
      loading = false;
      renderError(err?.message || "Sıradaki kart alınamadı.");
      return null;
    }
  }

  async function submitRating(rating) {
    if (!currentCard || submitting || !api || typeof api.flashcardReview !== "function") return;
    submitting = true;
    const durationMs = Math.max(0, Math.min(60000, Date.now() - cardStartedAt));
    try {
      await api.flashcardReview({ cardId: currentCard.id, rating, durationMs });
      submitting = false;
      onCardsMutated?.();
      await loadNext();
      drawerEl?.focus({ preventScroll: true });
    } catch (err) {
      submitting = false;
      safeNotify(toast, err?.message || "Değerlendirme kaydedilemedi.", "error");
      renderCard();
    }
  }

  function onKeyDown(e) {
    if (!opened || isTypingTarget(e.target)) return;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (activeTab !== "study") return;
    if (e.code === "Space" || e.key === " ") {
      if (currentCard) {
        e.preventDefault();
        if (!flipped) flip();
      }
      return;
    }
    const low = String(e.key || "").toLowerCase();
    if (low === "r") {
      if (currentCard) {
        e.preventDefault();
        const content = currentCard.content || {};
        playAudioSource(currentCard.audio_url, content.audio_text || content.english || "");
      }
      return;
    }
    if (e.key === "1" && flipped && currentCard) {
      e.preventDefault();
      void submitRating(1);
    } else if (e.key === "2" && flipped && currentCard) {
      e.preventDefault();
      void submitRating(3);
    }
  }

  function ensureDom() {
    if (drawerEl || destroyed || typeof document === "undefined") return drawerEl;
    drawerEl = el("section", "study-drawer fc-warmup-drawer");
    drawerEl.hidden = true;
    drawerEl.tabIndex = -1;
    drawerEl.setAttribute("role", "region");
    drawerEl.setAttribute("aria-label", "FSRS-6 Kartlar ve Isınma Çekmecesi");

    const head = el("div", "fc-warmup-head");
    const titleWrap = el("div", "fc-warmup-title-wrap");
    titleWrap.appendChild(el("strong", "fc-warmup-title", "Kartlar"));

    const tabs = el("div", "fc-drawer-tabs");
    tabs.setAttribute("role", "tablist");
    studyTabBtn = makeButton("fc-drawer-tab is-active", "Isınma");
    studyTabBtn.setAttribute("role", "tab");
    studyTabBtn.setAttribute("aria-selected", "true");
    studyTabBtn.addEventListener("click", () => { setTab("study"); });

    manageTabBtn = makeButton("fc-drawer-tab", "Kartlarım");
    manageTabBtn.setAttribute("role", "tab");
    manageTabBtn.setAttribute("aria-selected", "false");
    manageTabBtn.addEventListener("click", () => { setTab("manage"); });
    tabs.append(studyTabBtn, manageTabBtn);
    titleWrap.appendChild(tabs);

    statsEl = el("div", "fc-warmup-stats");
    titleWrap.appendChild(statsEl);

    modePillEl = el("span", "fc-mode-pill mono", "");
    modePillEl.hidden = true;
    titleWrap.appendChild(modePillEl);

    const headActions = el("div", "fc-warmup-head-actions");
    if (typeof onCreateCard === "function") {
      const addBtn = makeButton("mini-btn primary fc-new-card-btn", "+ Yeni Kart", { title: "Yeni FSRS-6 kartı oluştur" });
      addBtn.addEventListener("click", () => { onCreateCard(); });
      headActions.appendChild(addBtn);
    }
    const refreshBtn = makeButton("mini-btn fc-refresh-btn", "Yenile", { title: "Görünümü yenile" });
    refreshBtn.addEventListener("click", () => {
      void refreshStatus();
      if (activeTab === "manage") void Promise.all([loadManageData(), refreshBadge()]);
      else void loadNext();
    });
    const closeBtn = makeButton("icon-btn fc-warmup-close", "×", { ariaLabel: "Kartlar çekmecesini kapat" });
    closeBtn.addEventListener("click", close);
    headActions.append(refreshBtn, closeBtn);
    head.append(titleWrap, headActions);

    bodyEl = el("div", "fc-warmup-body");
    footEl = el("div", "fc-warmup-foot mono", "");

    drawerEl.append(head, bodyEl, footEl);
    drawerEl.addEventListener("keydown", onKeyDown);
    syncTabsUI();
    renderStats();
    renderModePill();
    return drawerEl;
  }

  function mount(hostEl) {
    if (!hostEl) return null;
    hostRef = hostEl;
    const node = ensureDom();
    if (node && node.parentNode !== hostEl) {
      hostEl.appendChild(node);
    }
    return node;
  }

  function open(tab = "study") {
    const node = ensureDom();
    if (!node) return;
    if (!node.parentNode && hostRef) hostRef.appendChild(node);
    opened = true;
    activeTab = tab === "manage" ? "manage" : "study";
    node.hidden = false;
    syncTabsUI();
    node.focus({ preventScroll: true });
    void refreshStatus();
    if (activeTab === "manage") {
      mountManageView();
      void Promise.all([loadManageData(), refreshBadge()]);
    } else {
      manageMounted = false;
      void loadNext();
    }
  }

  function openManage() {
    open("manage");
  }

  async function refreshIfOpen() {
    if (!opened) return;
    if (activeTab === "manage") {
      await Promise.all([loadManageData(), refreshBadge()]);
    } else {
      await loadNext();
    }
  }

  function close() {
    opened = false;
    stopCardAudio();
    if (drawerEl) drawerEl.hidden = true;
  }

  function toggle() {
    if (opened) close();
    else open("study");
  }

  function destroy() {
    destroyed = true;
    clearTimeout(searchTimer);
    close();
    drawerEl?.removeEventListener("keydown", onKeyDown);
    drawerEl?.remove();
    drawerEl = null;
    cardAudioEl = null;
  }

  return {
    mount,
    open,
    openManage,
    close,
    toggle,
    isOpen: () => opened,
    refreshBadge,
    refreshIfOpen,
    loadNext,
    destroy,
  };
}

// ---------------------------------------------------------------- 4. Chorusing A–B Döngüsü, Dalga Formu ve Gölgeleme

export function enhanceAudioCard(cardEl, audioEl, { src = "", toast } = {}) {
  if (!cardEl || !audioEl || typeof document === "undefined") return null;
  if (cardEl.dataset.chorusEnhanced === "1") return null;
  cardEl.dataset.chorusEnhanced = "1";

  const effectiveSrc = src || audioEl.currentSrc || audioEl.getAttribute("src") || "";

  let panelOpen = false;
  let destroyed = false;
  let loopA = null;
  let loopB = null;
  let targetRounds = 8;
  let currentRound = 0;
  let breathSec = 0;
  let breathTimer = null;
  let loopRaf = 0;

  let waveformPeaks = null;
  let waveformLoading = false;
  let waveformFailed = false;
  let resizeObserver = null;

  // Gölgeleme (ephemeral shadowing — diske yazılmaz!)
  const recFormat = pickRecordingFormat();
  let shadowStream = null;
  let shadowRecorder = null;
  let shadowChunks = [];
  let shadowBlobUrl = "";
  let shadowAudioEl = null;
  let shadowRecording = false;
  let comparing = false;
  let compareTimer = null;

  const bar = el("div", "ab-bar");
  const toggleBtn = makeButton("mini-btn ab-toggle-btn", "Chorusing");
  toggleBtn.setAttribute("aria-expanded", "false");
  bar.appendChild(toggleBtn);

  const panel = el("div", "ab-panel");
  panel.hidden = true;

  // Dalga formu canvas
  const waveWrap = el("div", "ab-wave-wrap");
  const canvas = document.createElement("canvas");
  canvas.className = "ab-waveform";
  canvas.width = 480;
  canvas.height = 56;
  canvas.setAttribute("role", "slider");
  canvas.setAttribute("aria-label", "Ses dalga formu — atlamak için tıklayın");
  const waveStatus = el("span", "ab-wave-status mono", "");
  waveWrap.append(canvas, waveStatus);

  // A–B Kontrolleri
  const abRow = el("div", "ab-controls-row");
  const setABtn = makeButton("mini-btn ab-set-a", "[A]");
  const setBBtn = makeButton("mini-btn ab-set-b", "[B]");
  const clearBtn = makeButton("mini-btn ab-clear", "Döngüyü Temizle");

  const roundSel = el("select", "ab-rounds-select mono");
  roundSel.setAttribute("aria-label", "Hedef tur sayısı");
  for (const n of [4, 8, 12]) {
    const opt = el("option", "", `Hedef: ${n}`);
    opt.value = String(n);
    roundSel.appendChild(opt);
  }
  roundSel.value = String(targetRounds);

  const breathSel = el("select", "ab-breath-select mono");
  breathSel.setAttribute("aria-label", "Turlar arası nefes süresi");
  for (const sec of [0, 1.5, 2.5]) {
    const opt = el("option", "", `Nefes: ${sec}s`);
    opt.value = String(sec);
    breathSel.appendChild(opt);
  }
  breathSel.value = String(breathSec);

  const counterEl = el("span", "ab-counter mono", `Tur: 0 / ${targetRounds}`);
  const rangeLabel = el("span", "ab-range mono", "A: — · B: —");
  abRow.append(setABtn, setBBtn, clearBtn, roundSel, breathSel, counterEl, rangeLabel);

  // Gölgeleme (Shadowing A/B) Kıyaslama
  const shadowRow = el("div", "ab-shadow-row");
  const recBtn = makeButton("mini-btn ab-shadow-rec", "Gölgeleme Kaydet");
  const compareBtn = makeButton("mini-btn ab-shadow-compare", "Kıyasla (Ref → Ben)");
  compareBtn.disabled = true;
  const dropRecBtn = makeButton("mini-btn ab-shadow-clear", "Kaydı Sil");
  dropRecBtn.disabled = true;
  const shadowStatus = el("span", "ab-shadow-status mono", "Geçici mikrofon kaydı (diske yazılmaz)");
  shadowRow.append(recBtn, compareBtn, dropRecBtn, shadowStatus);

  panel.append(waveWrap, abRow, shadowRow);
  bar.appendChild(panel);
  cardEl.appendChild(bar);

  function cancelBreath() {
    if (breathTimer) {
      clearTimeout(breathTimer);
      breathTimer = null;
    }
  }

  function stopLoopRaf() {
    if (loopRaf) {
      cancelAnimationFrame(loopRaf);
      loopRaf = 0;
    }
  }

  function stopCompare() {
    comparing = false;
    if (compareTimer) {
      clearTimeout(compareTimer);
      compareTimer = null;
    }
    if (shadowAudioEl) {
      try { shadowAudioEl.pause(); } catch { /* yoksay */ }
    }
    compareBtn.textContent = "Kıyasla (Ref → Ben)";
  }

  function revokeShadowUrl() {
    stopCompare();
    if (shadowBlobUrl) {
      try { URL.revokeObjectURL(shadowBlobUrl); } catch { /* yoksay */ }
      shadowBlobUrl = "";
    }
    if (shadowAudioEl) {
      shadowAudioEl.removeAttribute("src");
      shadowAudioEl = null;
    }
    compareBtn.disabled = true;
    dropRecBtn.disabled = true;
  }

  function stopShadowStream() {
    if (shadowStream) {
      shadowStream.getTracks().forEach((t) => {
        try { t.stop(); } catch { /* yoksay */ }
      });
      shadowStream = null;
    }
  }

  function updateLabels() {
    const aTxt = loopA !== null ? formatClockTime(loopA, { withTenths: true }) : "—";
    const bTxt = loopB !== null ? formatClockTime(loopB, { withTenths: true }) : "—";
    rangeLabel.textContent = `A: ${aTxt} · B: ${bTxt}`;
    counterEl.textContent = currentRound >= targetRounds && loopA !== null && loopB !== null
      ? `Tamamlandı (${targetRounds}/${targetRounds})`
      : `Tur: ${currentRound} / ${targetRounds}`;
  }

  function drawWaveform() {
    if (!panelOpen || destroyed) return;
    const ctx = canvas.getContext?.("2d");
    if (!ctx) return;

    const dpr = (typeof window !== "undefined" && window.devicePixelRatio) || 1;
    const cssW = Math.max(180, Math.round(canvas.clientWidth || 480));
    const cssH = 56;
    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const accent = readTokenColor(cardEl, "--accent", "#4f46e5");
    const accentSoft = readTokenColor(cardEl, "--accent-soft", "rgba(79,70,229,0.16)");
    const barIdle = readTokenColor(cardEl, "--line-2", "#cbd5e1");
    const inkColor = readTokenColor(cardEl, "--ink", "#18181b");

    const dur = Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : 0;
    const cur = Number.isFinite(audioEl.currentTime) ? audioEl.currentTime : 0;
    const progressRatio = dur > 0 ? Math.max(0, Math.min(1, cur / dur)) : 0;

    // A–B aralığını boya
    if (dur > 0 && (loopA !== null || loopB !== null)) {
      const startRatio = loopA !== null ? Math.max(0, Math.min(1, loopA / dur)) : 0;
      const endRatio = loopB !== null ? Math.max(0, Math.min(1, loopB / dur)) : 1;
      const x1 = Math.min(startRatio, endRatio) * cssW;
      const x2 = Math.max(startRatio, endRatio) * cssW;
      ctx.fillStyle = accentSoft;
      ctx.fillRect(x1, 0, Math.max(2, x2 - x1), cssH);
    }

    // Peak çubukları
    const midY = cssH / 2;
    if (waveformPeaks && waveformPeaks.length) {
      const count = waveformPeaks.length;
      const step = cssW / count;
      const barW = Math.max(1.5, step * 0.62);
      for (let i = 0; i < count; i += 1) {
        const amp = Math.max(0.08, Math.min(1, waveformPeaks[i]));
        const h = amp * (cssH - 10);
        const x = i * step;
        const ratio = i / count;
        ctx.fillStyle = ratio <= progressRatio ? accent : barIdle;
        ctx.fillRect(x, midY - h / 2, barW, h);
      }
    } else {
      ctx.fillStyle = barIdle;
      ctx.fillRect(0, midY - 1, cssW, 2);
    }

    // A ve B çizgileri
    if (dur > 0 && loopA !== null) {
      const ax = Math.max(0, Math.min(cssW - 1, (loopA / dur) * cssW));
      ctx.fillStyle = accent;
      ctx.fillRect(ax, 0, 2, cssH);
    }
    if (dur > 0 && loopB !== null) {
      const bx = Math.max(0, Math.min(cssW - 1, (loopB / dur) * cssW));
      ctx.fillStyle = accent;
      ctx.fillRect(bx, 0, 2, cssH);
    }

    // Playhead
    if (dur > 0) {
      const px = Math.max(0, Math.min(cssW - 1, progressRatio * cssW));
      ctx.fillStyle = inkColor;
      ctx.fillRect(px, 0, 1.5, cssH);
    }
  }

  async function decodeWaveformLazy() {
    if (waveformPeaks || waveformLoading || waveformFailed || !effectiveSrc) return;
    if (!isSafeMediaUrl(effectiveSrc)) return;
    const AudioCtx = typeof window !== "undefined" ? (window.AudioContext || window.webkitAudioContext) : null;
    if (!AudioCtx || typeof fetch !== "function") {
      waveStatus.textContent = "Dalga formu bu tarayıcıda kullanılamıyor.";
      waveformFailed = true;
      return;
    }

    waveformLoading = true;
    waveStatus.textContent = "Dalga formu hazırlanıyor…";
    let decodeCtx = null;
    try {
      const res = await fetch(effectiveSrc);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = await res.arrayBuffer();
      if (destroyed) return;
      decodeCtx = new AudioCtx();
      const decoded = await decodeCtx.decodeAudioData(buf.slice(0));
      const ch0 = decoded.getChannelData(0);
      const buckets = 120;
      const blockSize = Math.max(1, Math.floor(ch0.length / buckets));
      const peaks = new Float32Array(buckets);
      let maxPeak = 0.001;
      for (let b = 0; b < buckets; b += 1) {
        const start = b * blockSize;
        const end = Math.min(ch0.length, start + blockSize);
        let peak = 0;
        const stride = Math.max(1, Math.floor((end - start) / 256));
        for (let s = start; s < end; s += stride) {
          const v = Math.abs(ch0[s]);
          if (v > peak) peak = v;
        }
        peaks[b] = peak;
        if (peak > maxPeak) maxPeak = peak;
      }
      for (let b = 0; b < buckets; b += 1) peaks[b] /= maxPeak;
      waveformPeaks = peaks;
      waveStatus.textContent = "";
      drawWaveform();
    } catch {
      waveformFailed = true;
      waveStatus.textContent = "Dalga formu çözülemedi.";
    } finally {
      waveformLoading = false;
      if (decodeCtx) {
        try { await decodeCtx.close(); } catch { /* yoksay */ }
      }
    }
  }

  function handleLoopBoundary() {
    if (comparing) {
      // Kıyaslama modunda referans segmenti bitti → kullanıcının gölgeleme kaydını çal!
      if (loopB !== null && audioEl.currentTime >= loopB - 0.03) {
        audioEl.pause();
        triggerShadowPlayback();
      }
      return;
    }
    if (loopA === null || loopB === null || breathTimer) return;
    if (audioEl.currentTime >= loopB - 0.03) {
      currentRound += 1;
      if (currentRound >= targetRounds) {
        audioEl.pause();
        audioEl.currentTime = loopA;
        updateLabels();
        drawWaveform();
        safeNotify(toast, `Chorusing tamamlandı (${targetRounds}/${targetRounds}).`, "action");
        return;
      }
      updateLabels();
      if (breathSec > 0) {
        audioEl.pause();
        waveStatus.textContent = `Nefes… (${breathSec}s)`;
        breathTimer = setTimeout(() => {
          breathTimer = null;
          waveStatus.textContent = "";
          if (destroyed || !cardEl.isConnected) return;
          audioEl.currentTime = loopA;
          audioEl.play().catch(() => {});
        }, Math.round(breathSec * 1000));
      } else {
        audioEl.currentTime = loopA;
        audioEl.play().catch(() => {});
      }
    }
  }

  function startLoopRaf() {
    stopLoopRaf();
    const tick = () => {
      if (destroyed || !cardEl.isConnected) {
        destroy();
        return;
      }
      if (!audioEl.paused && !audioEl.ended) {
        handleLoopBoundary();
        if (panelOpen) drawWaveform();
        loopRaf = requestAnimationFrame(tick);
      } else {
        loopRaf = 0;
      }
    };
    loopRaf = requestAnimationFrame(tick);
  }

  function triggerShadowPlayback() {
    if (!comparing || !shadowBlobUrl) {
      stopCompare();
      return;
    }
    shadowStatus.textContent = "Kendi sesin çalınıyor…";
    compareTimer = setTimeout(() => {
      compareTimer = null;
      if (!comparing || destroyed) return;
      if (!shadowAudioEl) {
        shadowAudioEl = new Audio(shadowBlobUrl);
        shadowAudioEl.addEventListener("ended", () => {
          comparing = false;
          compareBtn.textContent = "Kıyasla (Ref → Ben)";
          shadowStatus.textContent = "Kıyaslama tamamlandı.";
        });
        shadowAudioEl.addEventListener("error", () => {
          comparing = false;
          compareBtn.textContent = "Kıyasla (Ref → Ben)";
          shadowStatus.textContent = "Gölgeleme kaydı oynatılamadı.";
        });
      }
      shadowAudioEl.currentTime = 0;
      shadowAudioEl.play().catch(() => {
        stopCompare();
        shadowStatus.textContent = "Oynatma izni verilmedi.";
      });
    }, 250);
  }

  async function toggleShadowRecord() {
    if (shadowRecording && shadowRecorder) {
      try { shadowRecorder.stop(); } catch { /* yoksay */ }
      return;
    }
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      shadowStatus.textContent = "Mikrofon / MediaRecorder desteklenmiyor.";
      return;
    }
    revokeShadowUrl();
    shadowChunks = [];
    try {
      shadowStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
    } catch {
      shadowStatus.textContent = "Mikrofon izni alınamadı.";
      return;
    }
    try {
      const opts = recFormat.mime ? { mimeType: recFormat.mime } : {};
      shadowRecorder = new MediaRecorder(shadowStream, opts);
    } catch {
      stopShadowStream();
      shadowStatus.textContent = "Kayıt başlatılamadı.";
      return;
    }
    shadowRecorder.addEventListener("dataavailable", (e) => {
      if (e.data && e.data.size > 0) shadowChunks.push(e.data);
    });
    shadowRecorder.addEventListener("stop", () => {
      shadowRecording = false;
      stopShadowStream();
      recBtn.textContent = "Gölgeleme Kaydet";
      recBtn.classList.remove("is-recording");
      const mimeType = shadowRecorder?.mimeType || recFormat.contentType || "audio/webm";
      const blob = new Blob(shadowChunks, { type: mimeType });
      shadowChunks = [];
      if (!blob.size || destroyed) {
        shadowStatus.textContent = "Kayıt boş.";
        return;
      }
      shadowBlobUrl = URL.createObjectURL(blob);
      compareBtn.disabled = false;
      dropRecBtn.disabled = false;
      shadowStatus.textContent = "Kayıt hazır (geçici).";
    });
    shadowRecording = true;
    recBtn.textContent = "Kaydı Durdur";
    recBtn.classList.add("is-recording");
    shadowStatus.textContent = "Kaydediliyor…";
    shadowRecorder.start(200);
  }

  function toggleCompare() {
    if (comparing) {
      stopCompare();
      try { audioEl.pause(); } catch { /* yoksay */ }
      shadowStatus.textContent = "Durduruldu.";
      return;
    }
    if (!shadowBlobUrl) return;
    cancelBreath();
    comparing = true;
    compareBtn.textContent = "Kıyaslamayı Durdur";
    shadowStatus.textContent = "Referans çalınıyor…";
    if (loopA !== null) audioEl.currentTime = loopA;
    else audioEl.currentTime = 0;
    audioEl.play().catch(() => {
      stopCompare();
      shadowStatus.textContent = "Referans ses oynatılamadı.";
    });
  }

  // Olaylar
  toggleBtn.addEventListener("click", () => {
    panelOpen = !panelOpen;
    panel.hidden = !panelOpen;
    toggleBtn.setAttribute("aria-expanded", panelOpen ? "true" : "false");
    toggleBtn.classList.toggle("is-active", panelOpen);
    if (panelOpen) {
      void decodeWaveformLazy();
      drawWaveform();
      if (!audioEl.paused && !audioEl.ended) startLoopRaf();
    } else {
      cancelBreath();
      stopLoopRaf();
    }
  });

  canvas.addEventListener("pointerdown", (e) => {
    const dur = Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : 0;
    if (!dur) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    audioEl.currentTime = ratio * dur;
    drawWaveform();
  });

  setABtn.addEventListener("click", () => {
    const t = Number.isFinite(audioEl.currentTime) ? audioEl.currentTime : 0;
    loopA = t;
    if (loopB !== null && loopB <= loopA) loopB = null;
    currentRound = 0;
    cancelBreath();
    updateLabels();
    drawWaveform();
  });

  setBBtn.addEventListener("click", () => {
    const t = Number.isFinite(audioEl.currentTime) ? audioEl.currentTime : 0;
    if (loopA === null) loopA = 0;
    if (t <= loopA) {
      safeNotify(toast, "B noktası A noktasından sonra olmalıdır.", "warn");
      return;
    }
    loopB = t;
    currentRound = 0;
    cancelBreath();
    updateLabels();
    drawWaveform();
  });

  clearBtn.addEventListener("click", () => {
    loopA = null;
    loopB = null;
    currentRound = 0;
    cancelBreath();
    waveStatus.textContent = "";
    updateLabels();
    drawWaveform();
  });

  roundSel.addEventListener("change", () => {
    const n = Number(roundSel.value);
    if (n === 4 || n === 8 || n === 12) targetRounds = n;
    currentRound = 0;
    updateLabels();
  });

  breathSel.addEventListener("change", () => {
    const n = Number(breathSel.value);
    breathSec = Number.isFinite(n) && n >= 0 ? n : 0;
    cancelBreath();
  });

  recBtn.addEventListener("click", () => { void toggleShadowRecord(); });
  compareBtn.addEventListener("click", toggleCompare);
  dropRecBtn.addEventListener("click", () => {
    revokeShadowUrl();
    shadowStatus.textContent = "Geçici kayıt silindi.";
  });

  const onPlay = () => {
    if (panelOpen || (loopA !== null && loopB !== null) || comparing) startLoopRaf();
  };
  const onPause = () => {
    stopLoopRaf();
    if (panelOpen) drawWaveform();
  };
  const onEnded = () => {
    stopLoopRaf();
    if (comparing) {
      triggerShadowPlayback();
      return;
    }
    if (panelOpen) drawWaveform();
  };
  const onTimeUpdate = () => {
    handleLoopBoundary();
    if (panelOpen) drawWaveform();
  };
  const onLoadedMeta = () => {
    if (panelOpen) drawWaveform();
  };
  const onPageHide = () => destroy();

  audioEl.addEventListener("play", onPlay);
  audioEl.addEventListener("pause", onPause);
  audioEl.addEventListener("ended", onEnded);
  audioEl.addEventListener("timeupdate", onTimeUpdate);
  audioEl.addEventListener("loadedmetadata", onLoadedMeta);
  if (typeof window !== "undefined") window.addEventListener("pagehide", onPageHide);

  if (typeof ResizeObserver === "function") {
    resizeObserver = new ResizeObserver(() => {
      if (panelOpen) drawWaveform();
    });
    resizeObserver.observe(canvas);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    cancelBreath();
    stopLoopRaf();
    stopCompare();
    if (shadowRecorder && shadowRecorder.state !== "inactive") {
      try { shadowRecorder.stop(); } catch { /* yoksay */ }
    }
    stopShadowStream();
    revokeShadowUrl();
    resizeObserver?.disconnect();
    resizeObserver = null;
    audioEl.removeEventListener("play", onPlay);
    audioEl.removeEventListener("pause", onPause);
    audioEl.removeEventListener("ended", onEnded);
    audioEl.removeEventListener("timeupdate", onTimeUpdate);
    audioEl.removeEventListener("loadedmetadata", onLoadedMeta);
    if (typeof window !== "undefined") window.removeEventListener("pagehide", onPageHide);
    delete cardEl.dataset.chorusEnhanced;
    bar.remove();
  }

  updateLabels();
  return { destroy, bar };
}

// ---------------------------------------------------------------- 5. Dikte Klavye Kısayolları Yöneticisi

export function attachDictationShortcuts({ getActiveAudio, isEnabled = null } = {}) {
  if (typeof document === "undefined" || typeof getActiveAudio !== "function") {
    return { detach() {}, isAttached: () => false };
  }
  let attached = true;

  function onKeyDown(e) {
    if (!attached || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (typeof isEnabled === "function" && !isEnabled()) return;
    const isSpace = e.code === "Space" || e.key === " ";
    const isLeft = e.key === "ArrowLeft";
    const isRight = e.key === "ArrowRight";
    const isDown = e.key === "ArrowDown";
    if (!isSpace && !isLeft && !isRight && !isDown) return;

    const audio = getActiveAudio();
    if (!audio) return;

    e.preventDefault();
    e.stopPropagation();

    if (isSpace) {
      if (audio.paused || audio.ended) {
        if (audio.ended) audio.currentTime = 0;
        audio.play?.().catch?.(() => {});
      } else {
        audio.pause?.();
      }
    } else if (isLeft) {
      const cur = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
      audio.currentTime = Math.max(0, cur - 3);
      audio.play?.().catch?.(() => {});
    } else if (isRight) {
      const cur = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : Infinity;
      audio.currentTime = Math.min(dur, cur + 3);
    } else if (isDown) {
      const rate = Number.isFinite(audio.playbackRate) ? audio.playbackRate : 1.0;
      audio.playbackRate = Math.abs(rate - 0.8) < 0.05 ? 1.0 : 0.8;
    }
  }

  document.addEventListener("keydown", onKeyDown, true);

  return {
    detach() {
      if (!attached) return;
      attached = false;
      document.removeEventListener("keydown", onKeyDown, true);
    },
    isAttached: () => attached,
  };
}

// ---------------------------------------------------------------- 6. Blok Sayacı, Çalışma Kâğıdı Şeridi ve Dikte Diff Modalı

export function createBlockTimer({ minutes = 15, label = "", onComplete } = {}) {
  let totalSec = Math.max(60, Math.round((Number(minutes) || 15) * 60));
  let remainingSec = totalSec;
  let running = false;
  let intervalId = null;

  const wrap = typeof document !== "undefined" ? el("div", "ws-timer") : null;
  let labelEl = null;
  let readoutEl = null;
  let toggleBtn = null;
  let resetBtn = null;

  function render() {
    if (!wrap) return;
    wrap.dataset.running = running ? "1" : "0";
    wrap.classList.toggle("is-done", remainingSec === 0);
    if (labelEl) {
      labelEl.textContent = label || "";
      labelEl.hidden = !label;
    }
    if (readoutEl) {
      readoutEl.textContent = remainingSec === 0 ? "00:00 · Bitti" : formatTimer(remainingSec);
    }
    if (toggleBtn) {
      toggleBtn.textContent = running ? "Duraklat" : (remainingSec === 0 ? "Baştan" : "Başlat");
    }
  }

  function stopInterval() {
    if (intervalId) {
      clearInterval(intervalId);
      intervalId = null;
    }
  }

  function pause() {
    running = false;
    stopInterval();
    render();
  }

  function start() {
    if (remainingSec <= 0) remainingSec = totalSec;
    if (running) return;
    running = true;
    stopInterval();
    intervalId = setInterval(() => {
      if (remainingSec > 1) {
        remainingSec -= 1;
        render();
      } else {
        remainingSec = 0;
        running = false;
        stopInterval();
        render();
        onComplete?.();
      }
    }, 1000);
    if (intervalId && typeof intervalId.unref === "function") intervalId.unref();
    render();
  }

  function reset() {
    pause();
    remainingSec = totalSec;
    render();
  }

  function toggle() {
    if (running) pause();
    else start();
  }

  function setMinutes(nextMin, nextLabel = "") {
    const m = Math.max(1, Math.min(240, Math.round(Number(nextMin) || 15)));
    pause();
    totalSec = m * 60;
    remainingSec = totalSec;
    label = String(nextLabel || "").trim();
    render();
  }

  if (wrap) {
    labelEl = el("span", "ws-timer-label", label);
    labelEl.hidden = !label;
    readoutEl = el("span", "ws-timer-readout mono", formatTimer(remainingSec));
    readoutEl.setAttribute("aria-live", "polite");
    toggleBtn = makeButton("mini-btn ws-timer-toggle", "Başlat");
    resetBtn = makeButton("mini-btn ws-timer-reset", "Sıfırla");
    toggleBtn.addEventListener("click", toggle);
    resetBtn.addEventListener("click", reset);
    wrap.append(labelEl, readoutEl, toggleBtn, resetBtn);
    render();
  }

  return {
    el: wrap,
    start,
    pause,
    toggle,
    reset,
    setMinutes,
    getState: () => ({ totalSec, remainingSec, running, label }),
    destroy() {
      stopInterval();
      wrap?.remove();
    },
  };
}

export function createWorksheetBar({
  containerEl = null,
  onToggleAllDetails,
  onOpenDictationDiff,
  onOpenWarmup,
} = {}) {
  if (typeof document === "undefined") {
    return {
      el: null,
      scanHeadings: () => [],
      setDetailsExpanded() {},
      setWarmupCount() {},
      destroy() {},
    };
  }

  let detailsExpanded = false;
  const bar = el("div", "ws-bar");
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", "Çalışma kâğıdı araçları");

  const left = el("div", "ws-bar-group");
  const toggleDetailsBtn = makeButton("mini-btn ws-toggle-details-btn", "Tümünü Aç / Kapat");
  toggleDetailsBtn.addEventListener("click", () => {
    detailsExpanded = !detailsExpanded;
    toggleDetailsBtn.textContent = detailsExpanded ? "Tümünü Kapat" : "Tümünü Aç";
    toggleDetailsBtn.setAttribute("aria-pressed", detailsExpanded ? "true" : "false");
    onToggleAllDetails?.(detailsExpanded);
  });
  left.appendChild(toggleDetailsBtn);

  const diffBtn = makeButton("mini-btn ws-diff-btn", "Dikte Kıyasla");
  diffBtn.addEventListener("click", () => onOpenDictationDiff?.());
  left.appendChild(diffBtn);

  let warmupBtn = null;
  if (typeof onOpenWarmup === "function") {
    warmupBtn = makeButton("mini-btn ws-warmup-btn", "Blok 1A (FSRS)");
    warmupBtn.addEventListener("click", () => onOpenWarmup());
    left.appendChild(warmupBtn);
  }

  const timersWrap = el("div", "ws-timers");
  const chipsWrap = el("div", "ws-timer-chips");
  const activeTimer = createBlockTimer({ minutes: 15 });
  if (activeTimer.el) activeTimer.el.hidden = true;
  timersWrap.append(chipsWrap);
  if (activeTimer.el) timersWrap.appendChild(activeTimer.el);

  bar.append(left, timersWrap);
  if (containerEl) containerEl.appendChild(bar);

  function scanHeadings(rootEl) {
    chipsWrap.textContent = "";
    const found = [];
    if (rootEl && typeof rootEl.querySelectorAll === "function") {
      const headings = rootEl.querySelectorAll("h1, h2, h3, h4, .block-heading, [data-type^='h']");
      for (const h of headings) {
        const text = String(h.textContent || h.value || "").trim();
        const mins = extractMinutesFromHeading(text);
        if (!mins) continue;
        const shortLabel = text.replace(HEADING_MIN_RE, "").replace(/\s+/g, " ").trim().slice(0, 22);
        found.push({ minutes: mins, label: shortLabel || `${mins} dk` });
      }
    }
    const list = found.slice(0, 6);
    for (const item of list) {
      const chip = makeButton("mini-btn ws-timer-chip mono", `${item.minutes} dk`, {
        title: `${item.label} — ${item.minutes} dakikalık sessiz sayaç başlat`,
      });
      chip.addEventListener("click", () => {
        activeTimer.setMinutes(item.minutes, item.label);
        if (activeTimer.el) activeTimer.el.hidden = false;
        activeTimer.start();
      });
      chipsWrap.appendChild(chip);
    }
    return list;
  }

  function setDetailsExpanded(expanded) {
    detailsExpanded = Boolean(expanded);
    toggleDetailsBtn.textContent = detailsExpanded ? "Tümünü Kapat" : "Tümünü Aç";
    toggleDetailsBtn.setAttribute("aria-pressed", detailsExpanded ? "true" : "false");
  }

  function setWarmupCount(count) {
    if (!warmupBtn) return;
    const n = Number(count);
    warmupBtn.textContent = Number.isFinite(n) && n >= 0 ? `Blok 1A (${n})` : "Blok 1A (FSRS)";
  }

  function destroy() {
    activeTimer.destroy();
    bar.remove();
  }

  return {
    el: bar,
    scanHeadings,
    setDetailsExpanded,
    setWarmupCount,
    timer: activeTimer,
    destroy,
  };
}

export function createDictationDiffModal() {
  let backdrop = null;
  let userArea = null;
  let refArea = null;
  let resultEl = null;
  let lastFocus = null;
  let escHandler = null;

  function renderDiff(diff) {
    if (!resultEl) return;
    resultEl.textContent = "";

    const summaryBar = el("div", "ws-diff-summary");
    summaryBar.append(
      el("span", "ws-diff-accuracy mono", `Doğruluk: %${diff.accuracy}`),
      el("span", "ws-diff-stat mono", `Doğru: ${diff.equalCount}`),
      el("span", "ws-diff-stat ws-stat-missing mono", `Eksik: ${diff.missingCount}`),
      el("span", "ws-diff-stat ws-stat-extra mono", `Fazla: ${diff.extraCount}`),
    );
    resultEl.appendChild(summaryBar);

    if (diff.missingGroups.length) {
      const grpLine = el("p", "ws-diff-missing-note");
      grpLine.append(
        el("strong", "", "Eksik yapılar: "),
        document.createTextNode(diff.missingGroups.join(" · ")),
      );
      resultEl.appendChild(grpLine);
    }

    const tokenWrap = el("div", "ws-diff-tokens");
    if (!diff.tokens.length) {
      tokenWrap.appendChild(el("span", "ws-diff-empty", "Kıyaslamak için iki alanı da doldurup “Kıyasla”ya basın."));
    } else {
      for (let i = 0; i < diff.tokens.length; i += 1) {
        const tok = diff.tokens[i];
        if (i > 0) tokenWrap.appendChild(document.createTextNode(" "));
        const cls = ["ws-tok", `ws-tok-${tok.type}`];
        if (tok.category === "article" || tok.category === "preposition" || tok.category === "suffix") {
          cls.push("ws-tok-grammar");
        }
        const span = el("span", cls.join(" "), tok.value);
        if (tok.type === "missing") {
          span.title = tok.hint ? `Eksik (${tok.hint})` : "Eksik kelime";
          span.setAttribute("aria-label", `${tok.value} — ${span.title}`);
        } else if (tok.type === "extra") {
          span.title = tok.hint ? `Fazla / farklı (${tok.hint})` : "Fazla kelime";
          span.setAttribute("aria-label", `${tok.value} — ${span.title}`);
        }
        tokenWrap.appendChild(span);
      }
    }
    resultEl.appendChild(tokenWrap);
  }

  function compare() {
    if (!userArea || !refArea) return null;
    const diff = computeWordDiff(userArea.value, refArea.value);
    renderDiff(diff);
    return diff;
  }

  function ensureDom() {
    if (backdrop || typeof document === "undefined") return backdrop;
    backdrop = el("div", "modal-backdrop ws-diff-backdrop");
    backdrop.hidden = true;

    const dialog = el("div", "modal ws-diff-modal");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", "ws-diff-title");

    const head = el("div", "ws-diff-head");
    const title = el("h2", "ws-diff-title", "Dikte Kıyasla");
    title.id = "ws-diff-title";
    const closeBtn = makeButton("icon-btn ws-diff-close", "×", { ariaLabel: "Kapat" });
    head.append(title, closeBtn);

    const grid = el("div", "ws-diff-grid");
    const userWrap = el("label", "ws-diff-field");
    userWrap.appendChild(el("span", "fc-label", "Yazdığım Dikte"));
    userArea = el("textarea", "ws-diff-user");
    userArea.rows = 5;
    userArea.placeholder = "Duyduğunuz İngilizce cümleyi buraya yazın…";
    userWrap.appendChild(userArea);

    const refWrap = el("label", "ws-diff-field");
    refWrap.appendChild(el("span", "fc-label", "Doğru Transkript"));
    refArea = el("textarea", "ws-diff-ref");
    refArea.rows = 5;
    refArea.placeholder = "Özgün transkripti buraya yapıştırın…";
    refWrap.appendChild(refArea);
    grid.append(userWrap, refWrap);

    const actions = el("div", "ws-diff-actions");
    const clearBtn = makeButton("mini-btn ws-diff-clear-btn", "Temizle");
    const runBtn = makeButton("mini-btn primary ws-diff-run-btn", "Kıyasla");
    actions.append(clearBtn, runBtn);

    resultEl = el("div", "ws-diff-result");
    resultEl.setAttribute("aria-live", "polite");

    dialog.append(head, grid, actions, resultEl);
    backdrop.appendChild(dialog);
    document.body.appendChild(backdrop);

    closeBtn.addEventListener("click", close);
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) close();
    });
    runBtn.addEventListener("click", compare);
    clearBtn.addEventListener("click", () => {
      userArea.value = "";
      refArea.value = "";
      resultEl.textContent = "";
      userArea.focus();
    });

    escHandler = (e) => {
      if (e.key === "Escape" && !backdrop.hidden) {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    };
    document.addEventListener("keydown", escHandler);

    return backdrop;
  }

  function open({ userText, refText } = {}) {
    ensureDom();
    if (!backdrop) return;
    lastFocus = typeof document !== "undefined" && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    if (userText !== undefined) userArea.value = String(userText);
    if (refText !== undefined) refArea.value = String(refText);
    backdrop.hidden = false;
    if (userArea.value.trim() && refArea.value.trim()) compare();
    userArea.focus();
  }

  function close() {
    if (!backdrop || backdrop.hidden) return;
    backdrop.hidden = true;
    if (lastFocus && typeof lastFocus.focus === "function") {
      try { lastFocus.focus({ preventScroll: true }); } catch { /* yoksay */ }
    }
    lastFocus = null;
  }

  function destroy() {
    close();
    if (escHandler && typeof document !== "undefined") {
      document.removeEventListener("keydown", escHandler);
      escHandler = null;
    }
    backdrop?.remove();
    backdrop = null;
    userArea = null;
    refArea = null;
    resultEl = null;
  }

  return {
    open,
    close,
    compare,
    isOpen: () => Boolean(backdrop && !backdrop.hidden),
    destroy,
  };
}
