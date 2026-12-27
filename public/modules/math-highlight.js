// modules/math-highlight.js — Saf ES Module: LaTeX -> MathML dönüştürücü,
// para birimi duyarlı satır içi matematik ayrıştırıcı ve hafif kod vurgulayıcı.
// Sıfır bağımlılık, sıfır innerHTML (%100 XSS-güvenli DOM/string üretimi).

const MATHML_NS = "http://www.w3.org/1998/Math/MathML";
const MAX_LATEX_LENGTH = 20000;
const MAX_PARSE_DEPTH = 40;

// --- Sembol & Komut Tabloları -----------------------------------------------

const GREEK_LOWER = Object.freeze({
  alpha: "α",
  beta: "β",
  gamma: "γ",
  delta: "δ",
  epsilon: "ϵ",
  varepsilon: "ε",
  zeta: "ζ",
  eta: "η",
  theta: "θ",
  vartheta: "ϑ",
  iota: "ι",
  kappa: "κ",
  varkappa: "ϰ",
  lambda: "λ",
  mu: "μ",
  nu: "ν",
  xi: "ξ",
  omicron: "ο",
  pi: "π",
  varpi: "ϖ",
  rho: "ρ",
  varrho: "ϱ",
  sigma: "σ",
  varsigma: "ς",
  tau: "τ",
  upsilon: "υ",
  phi: "ϕ",
  varphi: "φ",
  chi: "χ",
  psi: "ψ",
  omega: "ω",
});

const GREEK_UPPER = Object.freeze({
  Gamma: "Γ",
  Delta: "Δ",
  Theta: "Θ",
  Lambda: "Λ",
  Xi: "Ξ",
  Pi: "Π",
  Sigma: "Σ",
  Upsilon: "Υ",
  Phi: "Φ",
  Psi: "Ψ",
  Omega: "Ω",
});

const BIG_OPS = Object.freeze({
  sum: "∑",
  int: "∫",
  iint: "∬",
  iiint: "∭",
  oint: "∮",
  prod: "∏",
  coprod: "∐",
  bigcup: "⋃",
  bigcap: "⋂",
  bigoplus: "⨁",
  bigotimes: "⨂",
});

// Display modda alt/üst limitleri alta/üste yerleşen operatörler
const UNDEROVER_OPS = new Set([
  "sum", "prod", "coprod", "bigcup", "bigcap", "bigoplus", "bigotimes",
  "lim", "limsup", "liminf", "sup", "inf", "min", "max",
]);

const NAMED_FUNCS = new Set([
  "lim", "limsup", "liminf", "log", "ln", "lg", "exp",
  "sin", "cos", "tan", "cot", "sec", "csc",
  "sinh", "cosh", "tanh", "coth",
  "arcsin", "arccos", "arctan",
  "min", "max", "sup", "inf", "det", "dim", "ker", "deg", "gcd", "lcm", "mod",
  "arg", "hom", "Pr",
]);

const SYMBOLS = Object.freeze({
  infty: "∞",
  pm: "±",
  mp: "∓",
  times: "×",
  div: "÷",
  cdot: "·",
  ast: "∗",
  star: "★",
  circ: "∘",
  bullet: "•",
  le: "≤",
  leq: "≤",
  ge: "≥",
  geq: "≥",
  ne: "≠",
  neq: "≠",
  approx: "≈",
  equiv: "≡",
  sim: "∼",
  simeq: "≃",
  cong: "≅",
  propto: "∝",
  ll: "≪",
  gg: "≫",
  rightarrow: "→",
  to: "→",
  leftarrow: "←",
  gets: "←",
  leftrightarrow: "↔",
  Rightarrow: "⇒",
  implies: "⇒",
  Leftarrow: "⇐",
  Leftrightarrow: "⇔",
  iff: "⇔",
  uparrow: "↑",
  downarrow: "↓",
  mapsto: "↦",
  in: "∈",
  notin: "∉",
  ni: "∋",
  subset: "⊂",
  subseteq: "⊆",
  supset: "⊃",
  supseteq: "⊇",
  nsubseteq: "⊈",
  cup: "∪",
  cap: "∩",
  setminus: "∖",
  emptyset: "∅",
  varnothing: "∅",
  forall: "∀",
  exists: "∃",
  nexists: "∄",
  neg: "¬",
  lnot: "¬",
  land: "∧",
  wedge: "∧",
  lor: "∨",
  vee: "∨",
  oplus: "⊕",
  otimes: "⊗",
  partial: "∂",
  nabla: "∇",
  aleph: "ℵ",
  hbar: "ℏ",
  ell: "ℓ",
  therefore: "∴",
  because: "∵",
  angle: "∠",
  perp: "⊥",
  parallel: "∥",
  degree: "°",
  prime: "′",
  dots: "…",
  ldots: "…",
  cdots: "⋯",
  vdots: "⋮",
  ddots: "⋱",
  langle: "⟨",
  rangle: "⟩",
  lfloor: "⌊",
  rfloor: "⌋",
  lceil: "⌈",
  rceil: "⌉",
  mid: "|",
  Vert: "‖",
  backslash: "\\",
  quad: "\u2003",
  qquad: "\u2003\u2003",
  checkmark: "✓",
});

const ACCENT_MAP = Object.freeze({
  hat: "^",
  widehat: "^",
  bar: "¯",
  overline: "¯",
  vec: "→",
  tilde: "~",
  widetilde: "~",
  dot: "˙",
  ddot: "¨",
});

const BLACKBOARD_MAP = Object.freeze({
  R: "ℝ",
  N: "ℕ",
  Z: "ℤ",
  Q: "ℚ",
  C: "ℂ",
  F: "𝔽",
  P: "ℙ",
  E: "𝔼",
  H: "ℍ",
});

const ESCAPED_CHARS = Object.freeze({
  "{": "{",
  "}": "}",
  "$": "$",
  "%": "%",
  "_": "_",
  "&": "&",
  "#": "#",
  "|": "‖",
});

const SPACING_CMDS = Object.freeze({
  ",": "0.167em",
  ";": "0.278em",
  ":": "0.222em",
  "!": "-0.167em",
  " ": "0.25em",
  quad: "1em",
  qquad: "2em",
});

const DELIM_OPERATORS = new Set(["+", "-", "=", "<", ">", "/", "*", "!", ",", ";", ":", "|", "±", "∓", "×", "÷", "·", "≤", "≥", "≠", "≈", "→", "←", "⇒", "⇔", "∈", "∉", "⊂", "⊆", "⊃", "⊇", "∪", "∩", "∧", "∨"]);

// --- Para Birimi & Satır İçi Matematik Sınır Algılayıcı ---------------------

const CURRENCY_CONTENT_RE = /^\d+(?:[.,]\d+)*(?:\s*[-–—]\s*\$?\d+(?:[.,]\d+)*)?(?:\s*(?:USD|EUR|TRY|TL|GBP|JPY|CHF|CAD|AUD|₺|€|£|¥|¢|%|k|K|M|B|bn|mn|m|cm|mm|km|kg|g|mg|lb|oz|s|ms|dk|sa|saat|px|pt|em|rem|GB|MB|KB|TB))?$/;

function isCurrencyLike(inner) {
  const s = String(inner || "").trim();
  if (!s) return true;
  return CURRENCY_CONTENT_RE.test(s);
}

function isEscapedAt(str, index) {
  let bs = 0;
  for (let i = index - 1; i >= 0 && str[i] === "\\"; i -= 1) {
    bs += 1;
  }
  return bs % 2 === 1;
}

function isAsciiDigit(ch) {
  return ch >= "0" && ch <= "9";
}

function isWhitespace(ch) {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f" || ch === "\v";
}

/**
 * Metni düz metin ve matematik parçalarına böler.
 * Para birimi ifadelerini ($100, $12.50, $100-$200, "$50 ve $70") yanlışlıkla matematik saymaz.
 * @returns {Array<{ type: "text" | "math", value: string, display?: boolean }>}
 */
export function splitInlineMath(text) {
  const src = String(text ?? "");
  if (!src) return [];
  if (!src.includes("$")) return [{ type: "text", value: src }];

  const segments = [];
  let buf = "";

  const flushText = () => {
    if (buf) {
      segments.push({ type: "text", value: buf });
      buf = "";
    }
  };

  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];

    // Eşleşmiş inline backtick (`...`) içeriğini atla (kod parçalarındaki $'lara dokunma)
    if (ch === "`" && !isEscapedAt(src, i)) {
      let ticks = 1;
      while (i + ticks < n && src[i + ticks] === "`") ticks += 1;
      const closeIdx = src.indexOf("`".repeat(ticks), i + ticks);
      if (closeIdx !== -1) {
        buf += src.slice(i, closeIdx + ticks);
        i = closeIdx + ticks;
        continue;
      }
      buf += src.slice(i, i + ticks);
      i += ticks;
      continue;
    }

    if (ch !== "$" || isEscapedAt(src, i)) {
      buf += ch;
      i += 1;
      continue;
    }

    // Display math: $$...$$
    if (src[i + 1] === "$") {
      let j = i + 2;
      let close = -1;
      while (j + 1 < n) {
        if (src[j] === "$" && src[j + 1] === "$" && !isEscapedAt(src, j)) {
          close = j;
          break;
        }
        j += 1;
      }
      if (close !== -1) {
        const inner = src.slice(i + 2, close);
        if (inner.trim()) {
          flushText();
          segments.push({ type: "math", value: inner.trim(), display: true });
          i = close + 2;
          continue;
        }
      }
      buf += "$$";
      i += 2;
      continue;
    }

    // Inline math: $...$
    // Açılış $ sonrası boşluk olmamalı
    const nextCh = src[i + 1];
    if (!nextCh || isWhitespace(nextCh)) {
      buf += ch;
      i += 1;
      continue;
    }

    let matched = false;
    let j = i + 1;
    while (j < n) {
      const c = src[j];
      // Satır içi matematik paragraf/satır sonuna taşmasın
      if (c === "\n" || c === "\r") break;
      if (c === "$" && !isEscapedAt(src, j)) {
        const prevC = src[j - 1];
        const afterC = src[j + 1];
        // İçeride yeni bir açılış "$" gibi duruyorsa (ör. "$50 ve $70 ... $x=1$")
        // bu adayı iptal edip ilerideki "$" ile yeniden başla.
        if (isWhitespace(prevC) && afterC && !isWhitespace(afterC)) {
          break;
        }
        // Çift $$ kapanış olarak kullanma
        if (afterC === "$") {
          break;
        }
        // Kapanış $ öncesi boşluk olmamalı ve sonrasında rakam gelmemeli ($50 ve $70 / $100-$200)
        if (!isWhitespace(prevC) && !(afterC && isAsciiDigit(afterC))) {
          const inner = src.slice(i + 1, j);
          if (inner && !isCurrencyLike(inner)) {
            flushText();
            segments.push({ type: "math", value: inner, display: false });
            i = j + 1;
            matched = true;
            break;
          }
          // $100$ veya $12.50$ gibi sayı/para birimi eşleşmesi: reddet
          break;
        }
        // Rakam takip eden ara "$" (ör. "$100-$200" veya "$50 ile $70") bu açılışı geçersiz kılar
        if (afterC && isAsciiDigit(afterC)) {
          // Eğer hemen "$100-$200$" gibi tam aralıkysa bütünü reddetmek için sonraki $'a bakmayı bırakma;
          // burada kırıp düz metin olarak bırakmak tüm para birimi örneklerinde güvenlidir.
          break;
        }
      }
      j += 1;
    }

    if (!matched) {
      buf += ch;
      i += 1;
    }
  }

  flushText();
  return segments;
}

export function hasInlineMath(text) {
  return splitInlineMath(text).some((seg) => seg.type === "math");
}

// --- LaTeX -> MathML AST Ayrıştırıcı ----------------------------------------

function elNode(tag, children = [], attrs = null) {
  return attrs ? { tag, attrs, children } : { tag, children };
}

function textNode(tag, text, attrs = null) {
  return attrs ? { tag, attrs, text: String(text) } : { tag, text: String(text) };
}

function wrapRow(nodes) {
  if (!nodes || nodes.length === 0) return elNode("mrow", []);
  if (nodes.length === 1) return nodes[0];
  return elNode("mrow", nodes);
}

function applyVariantToNode(node, variant) {
  if (!node || !variant) return node;
  if (node.tag === "mi" || node.tag === "mn") {
    const attrs = { ...(node.attrs || {}), mathvariant: variant };
    return { ...node, attrs };
  }
  if (node.children) {
    return {
      ...node,
      children: node.children.map((ch) => applyVariantToNode(ch, variant)),
    };
  }
  return node;
}

class LatexParser {
  constructor(input, { display = false } = {}) {
    this.input = String(input ?? "").slice(0, MAX_LATEX_LENGTH);
    this.pos = 0;
    this.display = Boolean(display);
  }

  eof() {
    return this.pos >= this.input.length;
  }

  peek() {
    return this.input[this.pos] || "";
  }

  skipSpaces() {
    while (!this.eof() && isWhitespace(this.input[this.pos])) {
      this.pos += 1;
    }
  }

  readRawBracedText() {
    this.skipSpaces();
    if (this.peek() !== "{") {
      if (this.eof()) return "";
      const ch = this.input[this.pos];
      this.pos += 1;
      return ch;
    }
    this.pos += 1;
    let out = "";
    let depth = 1;
    while (!this.eof() && depth > 0) {
      const ch = this.input[this.pos];
      this.pos += 1;
      if (ch === "\\" && !this.eof()) {
        const next = this.input[this.pos];
        if (next === "{" || next === "}" || next === "$" || next === "%" || next === "_" || next === "&" || next === "#") {
          out += next;
          this.pos += 1;
          continue;
        }
        out += ch;
        continue;
      }
      if (ch === "{") depth += 1;
      else if (ch === "}") {
        depth -= 1;
        if (depth === 0) break;
      }
      out += ch;
    }
    return out;
  }

  readOptionalBracket(depth) {
    this.skipSpaces();
    if (this.peek() !== "[") return null;
    this.pos += 1;
    const nodes = this.parseSequence(depth + 1, "]");
    if (this.peek() === "]") this.pos += 1;
    return wrapRow(nodes);
  }

  readCommandName() {
    if (this.peek() !== "\\") return "";
    this.pos += 1;
    if (this.eof()) return "";
    const first = this.input[this.pos];
    if (/[A-Za-z]/.test(first)) {
      let name = "";
      while (!this.eof() && /[A-Za-z]/.test(this.input[this.pos])) {
        name += this.input[this.pos];
        this.pos += 1;
      }
      return name;
    }
    this.pos += 1;
    return first;
  }

  readDelimiter() {
    this.skipSpaces();
    if (this.eof()) return "";
    const ch = this.input[this.pos];
    if (ch === ".") {
      this.pos += 1;
      return "";
    }
    if (ch === "\\") {
      const cmd = this.readCommandName();
      if (ESCAPED_CHARS[cmd]) return ESCAPED_CHARS[cmd];
      if (SYMBOLS[cmd]) return SYMBOLS[cmd];
      return cmd;
    }
    this.pos += 1;
    return ch;
  }

  readGroupOrAtom(depth) {
    this.skipSpaces();
    if (depth > MAX_PARSE_DEPTH || this.eof()) return elNode("mrow", []);
    if (this.peek() === "{") {
      this.pos += 1;
      const nodes = this.parseSequence(depth + 1, "}");
      if (this.peek() === "}") this.pos += 1;
      return wrapRow(nodes);
    }
    const atom = this.parseAtom(depth + 1);
    return atom || elNode("mrow", []);
  }

  parseSequence(depth, stopChar = null) {
    if (depth > MAX_PARSE_DEPTH) return [];
    const items = [];
    while (!this.eof()) {
      this.skipSpaces();
      if (this.eof()) break;
      const ch = this.peek();
      if (stopChar && ch === stopChar) break;
      if (ch === "}") break;

      // \right kapanışı (sadece \left bağlamında dur)
      if (stopChar === "\\right" && this.input.startsWith("\\right", this.pos)) {
        const after = this.input[this.pos + 6] || "";
        if (!/[A-Za-z]/.test(after)) break;
      }

      const item = this.parseWithScripts(depth);
      if (item) items.push(item);
    }
    return items;
  }

  parseWithScripts(depth) {
    let base = this.parseAtom(depth);
    if (!base) return null;

    let sub = null;
    let sup = null;
    const isUnderOver = Boolean(base._underOver && this.display);

    for (let k = 0; k < 2; k += 1) {
      this.skipSpaces();
      const ch = this.peek();
      if (ch === "_" && sub === null) {
        this.pos += 1;
        sub = this.readGroupOrAtom(depth + 1);
      } else if (ch === "^" && sup === null) {
        this.pos += 1;
        sup = this.readGroupOrAtom(depth + 1);
      } else {
        break;
      }
    }

    // Dahili bayrağı temizle
    if (base._underOver) {
      const { _underOver, ...clean } = base;
      void _underOver;
      base = clean;
    }

    if (sub && sup) {
      return elNode(isUnderOver ? "munderover" : "msubsup", [base, sub, sup]);
    }
    if (sub) {
      return elNode(isUnderOver ? "munder" : "msub", [base, sub]);
    }
    if (sup) {
      return elNode(isUnderOver ? "mover" : "msup", [base, sup]);
    }
    return base;
  }

  parseAtom(depth) {
    this.skipSpaces();
    if (depth > MAX_PARSE_DEPTH || this.eof()) return null;
    const ch = this.peek();

    if (ch === "{") {
      this.pos += 1;
      const nodes = this.parseSequence(depth + 1, "}");
      if (this.peek() === "}") this.pos += 1;
      return wrapRow(nodes);
    }

    if (ch === "\\") {
      return this.parseCommand(depth);
    }

    // Üs/alt indis tabansız gelirse boş taban kullan
    if (ch === "^" || ch === "_") {
      return elNode("mrow", []);
    }

    // Sayılar
    if (isAsciiDigit(ch) || (ch === "." && isAsciiDigit(this.input[this.pos + 1] || ""))) {
      let num = "";
      while (!this.eof() && (isAsciiDigit(this.input[this.pos]) || this.input[this.pos] === ".")) {
        num += this.input[this.pos];
        this.pos += 1;
      }
      return textNode("mn", num);
    }

    // Harfler (tekil <mi>)
    if (/[A-Za-z]/.test(ch)) {
      this.pos += 1;
      return textNode("mi", ch);
    }

    // Parantezler & operatörler
    this.pos += 1;
    if (ch === "-") return textNode("mo", "−");
    if (ch === "'") return textNode("mo", "′");
    if (ch === "(" || ch === ")" || ch === "[" || ch === "]") {
      return textNode("mo", ch, { stretchy: "false" });
    }
    if (DELIM_OPERATORS.has(ch)) {
      return textNode("mo", ch);
    }
    // Unicode harf veya diğer karakterler
    if (/\p{L}/u.test(ch)) {
      return textNode("mi", ch);
    }
    return textNode("mo", ch);
  }

  parseCommand(depth) {
    const cmd = this.readCommandName();
    if (!cmd) return textNode("mo", "\\");

    if (Object.prototype.hasOwnProperty.call(ESCAPED_CHARS, cmd)) {
      return textNode("mo", ESCAPED_CHARS[cmd]);
    }
    if (Object.prototype.hasOwnProperty.call(SPACING_CMDS, cmd)) {
      return elNode("mspace", [], { width: SPACING_CMDS[cmd] });
    }
    if (cmd === "frac" || cmd === "dfrac" || cmd === "tfrac") {
      const num = this.readGroupOrAtom(depth + 1);
      const den = this.readGroupOrAtom(depth + 1);
      return elNode("mfrac", [num, den]);
    }
    if (cmd === "sqrt") {
      const idx = this.readOptionalBracket(depth + 1);
      const body = this.readGroupOrAtom(depth + 1);
      if (idx) return elNode("mroot", [body, idx]);
      return elNode("msqrt", [body]);
    }
    if (cmd === "left") {
      const openDelim = this.readDelimiter();
      const bodyNodes = this.parseSequence(depth + 1, "\\right");
      let closeDelim = "";
      if (this.input.startsWith("\\right", this.pos)) {
        this.pos += 6;
        closeDelim = this.readDelimiter();
      }
      const children = [];
      if (openDelim) children.push(textNode("mo", openDelim, { stretchy: "true", fence: "true" }));
      children.push(...bodyNodes);
      if (closeDelim) children.push(textNode("mo", closeDelim, { stretchy: "true", fence: "true" }));
      return elNode("mrow", children);
    }
    if (cmd === "right") {
      const d = this.readDelimiter();
      return d ? textNode("mo", d, { stretchy: "true", fence: "true" }) : elNode("mrow", []);
    }
    if (cmd === "text" || cmd === "textrm" || cmd === "operatorname") {
      const txt = this.readRawBracedText();
      return textNode(cmd === "operatorname" ? "mi" : "mtext", txt, cmd === "operatorname" ? { mathvariant: "normal" } : null);
    }
    if (cmd === "mathrm" || cmd === "mathbf" || cmd === "mathit" || cmd === "mathsf" || cmd === "mathtt") {
      const variant = cmd === "mathrm" ? "normal"
        : cmd === "mathbf" ? "bold"
          : cmd === "mathit" ? "italic"
            : cmd === "mathsf" ? "sans-serif"
              : "monospace";
      const inner = this.readGroupOrAtom(depth + 1);
      return applyVariantToNode(inner, variant);
    }
    if (cmd === "mathbb") {
      const raw = this.readRawBracedText();
      const mapped = [...raw].map((c) => BLACKBOARD_MAP[c] || c).join("");
      return textNode("mi", mapped, { mathvariant: "double-struck" });
    }
    if (Object.prototype.hasOwnProperty.call(ACCENT_MAP, cmd)) {
      const base = this.readGroupOrAtom(depth + 1);
      const over = textNode("mo", ACCENT_MAP[cmd], { stretchy: "true" });
      return elNode("mover", [base, over], { accent: "true" });
    }
    if (Object.prototype.hasOwnProperty.call(GREEK_LOWER, cmd)) {
      return textNode("mi", GREEK_LOWER[cmd]);
    }
    if (Object.prototype.hasOwnProperty.call(GREEK_UPPER, cmd)) {
      return textNode("mi", GREEK_UPPER[cmd], { mathvariant: "normal" });
    }
    if (Object.prototype.hasOwnProperty.call(BIG_OPS, cmd)) {
      const node = textNode("mo", BIG_OPS[cmd], { largeop: "true", movablelimits: UNDEROVER_OPS.has(cmd) ? "true" : "false" });
      if (UNDEROVER_OPS.has(cmd)) node._underOver = true;
      return node;
    }
    if (NAMED_FUNCS.has(cmd)) {
      const node = textNode("mi", cmd, { mathvariant: "normal" });
      if (UNDEROVER_OPS.has(cmd)) node._underOver = true;
      return node;
    }
    if (Object.prototype.hasOwnProperty.call(SYMBOLS, cmd)) {
      const sym = SYMBOLS[cmd];
      const tag = (cmd === "aleph" || cmd === "hbar" || cmd === "ell") ? "mi" : "mo";
      return textNode(tag, sym);
    }
    // Bilinmeyen komut: güvenli biçimde düz <mi> olarak göster
    return textNode("mi", `\\${cmd}`);
  }

  parse() {
    const children = this.parseSequence(0, null);
    const attrs = { xmlns: MATHML_NS };
    if (this.display) attrs.display = "block";
    return elNode("math", children, attrs);
  }
}

function escapeXml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function astToMathMLString(node) {
  const attrs = node.attrs
    ? Object.entries(node.attrs)
      .filter(([, v]) => v !== null && v !== undefined)
      .map(([k, v]) => ` ${k}="${escapeXml(v)}"`)
      .join("")
    : "";
  if (typeof node.text === "string") {
    return `<${node.tag}${attrs}>${escapeXml(node.text)}</${node.tag}>`;
  }
  const inner = (node.children || []).map(astToMathMLString).join("");
  return `<${node.tag}${attrs}>${inner}</${node.tag}>`;
}

function astToMathMLNode(node) {
  const el = document.createElementNS(MATHML_NS, node.tag);
  if (node.attrs) {
    for (const [k, v] of Object.entries(node.attrs)) {
      if (v !== null && v !== undefined) el.setAttribute(k, String(v));
    }
  }
  if (typeof node.text === "string") {
    el.textContent = node.text;
  } else if (node.children) {
    for (const ch of node.children) {
      el.appendChild(astToMathMLNode(ch));
    }
  }
  return el;
}

/**
 * LaTeX ifadesini saf MathML dizgesine çevirir (Node ve tarayıcı uyumlu).
 */
export function latexToMathMLString(latex, { display = false } = {}) {
  const ast = new LatexParser(latex, { display }).parse();
  return astToMathMLString(ast);
}

/**
 * LaTeX ifadesini güvenli MathML DOM (<math>) düğümüne çevirir (innerHTML yok).
 */
export function renderLatexToMathML(latex, { display = false } = {}) {
  if (typeof document === "undefined" || typeof document.createElementNS !== "function") {
    throw new Error("renderLatexToMathML yalnızca DOM ortamında kullanılabilir; Node için latexToMathMLString kullanın.");
  }
  const ast = new LatexParser(latex, { display }).parse();
  return astToMathMLNode(ast);
}

// --- Hafif Kod Vurgulayıcı ---------------------------------------------------

const JS_KEYWORDS = new Set([
  "async", "await", "break", "case", "catch", "class", "const", "continue",
  "debugger", "default", "delete", "do", "else", "enum", "export", "extends",
  "false", "finally", "for", "from", "function", "get", "if", "implements",
  "import", "in", "instanceof", "interface", "let", "new", "null", "of",
  "package", "private", "protected", "public", "readonly", "return", "set",
  "static", "super", "switch", "this", "throw", "true", "try", "type",
  "typeof", "undefined", "var", "void", "while", "with", "yield", "as",
  "declare", "keyof", "namespace", "satisfies", "unknown", "never",
]);

const PY_KEYWORDS = new Set([
  "False", "None", "True", "and", "as", "assert", "async", "await", "break",
  "class", "continue", "def", "del", "elif", "else", "except", "finally",
  "for", "from", "global", "if", "import", "in", "is", "lambda", "match",
  "case", "nonlocal", "not", "or", "pass", "raise", "return", "try", "while",
  "with", "yield", "self",
]);

const SH_KEYWORDS = new Set([
  "if", "then", "else", "elif", "fi", "for", "while", "until", "do", "done",
  "case", "esac", "in", "function", "select", "return", "exit", "export",
  "local", "readonly", "unset", "source", "echo", "cd", "pwd", "ls", "cat",
  "grep", "sed", "awk", "find", "chmod", "chown", "mkdir", "rm", "cp", "mv",
  "true", "false", "npm", "node", "git", "curl", "sudo",
]);

const SQL_KEYWORDS = new Set([
  "SELECT", "FROM", "WHERE", "INSERT", "INTO", "VALUES", "UPDATE", "SET",
  "DELETE", "CREATE", "TABLE", "ALTER", "DROP", "INDEX", "VIEW", "JOIN",
  "INNER", "LEFT", "RIGHT", "FULL", "OUTER", "CROSS", "ON", "AS", "AND",
  "OR", "NOT", "NULL", "IS", "IN", "BETWEEN", "LIKE", "ILIKE", "EXISTS",
  "ORDER", "BY", "ASC", "DESC", "GROUP", "HAVING", "LIMIT", "OFFSET",
  "DISTINCT", "UNION", "ALL", "CASE", "WHEN", "THEN", "ELSE", "END",
  "PRIMARY", "KEY", "FOREIGN", "REFERENCES", "UNIQUE", "DEFAULT", "BEGIN",
  "COMMIT", "ROLLBACK", "TRUE", "FALSE", "COUNT", "SUM", "AVG", "MIN", "MAX",
]);

const CSS_AT_KEYWORDS = new Set([
  "media", "keyframes", "supports", "import", "charset", "layer", "container",
  "font-face", "property", "scope",
]);

function normalizeLang(lang) {
  const raw = String(lang || "").trim().toLowerCase();
  if (raw === "js" || raw === "javascript" || raw === "mjs" || raw === "cjs" || raw === "ts" || raw === "typescript" || raw === "jsx" || raw === "tsx") return "js";
  if (raw === "python" || raw === "py") return "python";
  if (raw === "bash" || raw === "sh" || raw === "shell" || raw === "zsh") return "bash";
  if (raw === "json" || raw === "jsonc") return "json";
  if (raw === "css" || raw === "scss") return "css";
  if (raw === "html" || raw === "htm" || raw === "xml" || raw === "svg") return "html";
  if (raw === "sql") return "sql";
  if (raw === "markdown" || raw === "md") return "markdown";
  return "";
}

function pushToken(tokens, type, value) {
  if (!value) return;
  const last = tokens[tokens.length - 1];
  if (last && last.type === type) {
    last.value += value;
  } else {
    tokens.push({ type, value });
  }
}

function readQuoted(code, start, quote, allowMultiline = false) {
  let i = start + 1;
  const n = code.length;
  while (i < n) {
    const ch = code[i];
    if (ch === "\\" && i + 1 < n) {
      i += 2;
      continue;
    }
    if (ch === quote) {
      return i + 1;
    }
    if (!allowMultiline && ch === "\n") {
      return i;
    }
    i += 1;
  }
  return n;
}

function readNumberEnd(code, start) {
  let i = start;
  const n = code.length;
  if (code[i] === "0" && i + 1 < n && /[xXbBoO]/.test(code[i + 1])) {
    i += 2;
    while (i < n && /[0-9a-fA-F_]/.test(code[i])) i += 1;
    return i;
  }
  while (i < n && /[0-9_]/.test(code[i])) i += 1;
  if (i < n && code[i] === "." && i + 1 < n && /[0-9]/.test(code[i + 1])) {
    i += 1;
    while (i < n && /[0-9_]/.test(code[i])) i += 1;
  }
  if (i < n && (code[i] === "e" || code[i] === "E")) {
    let j = i + 1;
    if (j < n && (code[j] === "+" || code[j] === "-")) j += 1;
    if (j < n && /[0-9]/.test(code[j])) {
      i = j;
      while (i < n && /[0-9_]/.test(code[i])) i += 1;
    }
  }
  if (i < n && code[i] === "n") i += 1;
  return i;
}

function isIdentStart(ch) {
  return /[A-Za-z_$]/.test(ch);
}

function isIdentPart(ch) {
  return /[A-Za-z0-9_$-]/.test(ch);
}

function isFollowedByParen(code, pos) {
  let i = pos;
  while (i < code.length && (code[i] === " " || code[i] === "\t")) i += 1;
  return code[i] === "(";
}

function tokenizeGeneric(code, lang) {
  const tokens = [];
  const n = code.length;
  let i = 0;

  const keywords = lang === "js" ? JS_KEYWORDS
    : lang === "python" ? PY_KEYWORDS
      : lang === "bash" ? SH_KEYWORDS
        : lang === "sql" ? SQL_KEYWORDS
          : null;

  const hasSlashComments = lang === "js" || lang === "json";
  const hasBlockComments = lang === "js" || lang === "css" || lang === "sql" || lang === "json";
  const hasHashComments = lang === "python" || lang === "bash";
  const hasDashComments = lang === "sql";

  while (i < n) {
    const ch = code[i];
    const next = code[i + 1] || "";

    // Boşluk
    if (isWhitespace(ch)) {
      let j = i + 1;
      while (j < n && isWhitespace(code[j])) j += 1;
      pushToken(tokens, "plain", code.slice(i, j));
      i = j;
      continue;
    }

    // Yorumlar
    if (hasSlashComments && ch === "/" && next === "/") {
      const nl = code.indexOf("\n", i + 2);
      const end = nl === -1 ? n : nl;
      pushToken(tokens, "comment", code.slice(i, end));
      i = end;
      continue;
    }
    if (hasBlockComments && ch === "/" && next === "*") {
      const close = code.indexOf("*/", i + 2);
      const end = close === -1 ? n : close + 2;
      pushToken(tokens, "comment", code.slice(i, end));
      i = end;
      continue;
    }
    if (hasHashComments && ch === "#") {
      // bash'te ${#var} veya $# yorum değil
      if (lang === "bash" && i > 0 && (code[i - 1] === "$" || code[i - 1] === "{")) {
        pushToken(tokens, "punct", ch);
        i += 1;
        continue;
      }
      const nl = code.indexOf("\n", i + 1);
      const end = nl === -1 ? n : nl;
      pushToken(tokens, "comment", code.slice(i, end));
      i = end;
      continue;
    }
    if (hasDashComments && ch === "-" && next === "-") {
      const nl = code.indexOf("\n", i + 2);
      const end = nl === -1 ? n : nl;
      pushToken(tokens, "comment", code.slice(i, end));
      i = end;
      continue;
    }

    // Python üçlü tırnaklı string
    if (lang === "python" && (ch === '"' || ch === "'") && code.startsWith(ch.repeat(3), i)) {
      const delim = ch.repeat(3);
      let j = i + 3;
      while (j < n) {
        if (code[j] === "\\" && j + 1 < n) { j += 2; continue; }
        if (code.startsWith(delim, j)) { j += 3; break; }
        j += 1;
      }
      pushToken(tokens, "string", code.slice(i, j));
      i = j;
      continue;
    }

    // Dizgeler
    if (ch === '"' || ch === "'" || (ch === "`" && (lang === "js" || lang === "bash"))) {
      const end = readQuoted(code, i, ch, ch === "`" || lang === "css");
      if (lang === "json" && ch === '"') {
        let k = end;
        while (k < n && (code[k] === " " || code[k] === "\t")) k += 1;
        pushToken(tokens, code[k] === ":" ? "keyword" : "string", code.slice(i, end));
      } else {
        pushToken(tokens, "string", code.slice(i, end));
      }
      i = end;
      continue;
    }

    // CSS @kuralları ve hex renkler
    if (lang === "css" && ch === "@") {
      let j = i + 1;
      while (j < n && /[A-Za-z-]/.test(code[j])) j += 1;
      const name = code.slice(i + 1, j);
      pushToken(tokens, CSS_AT_KEYWORDS.has(name) ? "keyword" : "fn", code.slice(i, j));
      i = j;
      continue;
    }
    if (lang === "css" && ch === "#" && /[0-9a-fA-F]/.test(next)) {
      let j = i + 1;
      while (j < n && /[0-9a-fA-F]/.test(code[j])) j += 1;
      pushToken(tokens, "number", code.slice(i, j));
      i = j;
      continue;
    }

    // Sayılar
    if (isAsciiDigit(ch) || (lang === "css" && ch === "." && isAsciiDigit(next))) {
      let end = readNumberEnd(code, i);
      if (lang === "css") {
        while (end < n && /[a-zA-Z%]/.test(code[end])) end += 1;
      }
      pushToken(tokens, "number", code.slice(i, end));
      i = end;
      continue;
    }

    // Bash değişkenleri ($VAR / ${VAR})
    if (lang === "bash" && ch === "$") {
      if (next === "{") {
        const close = code.indexOf("}", i + 2);
        const end = close === -1 ? i + 2 : close + 1;
        pushToken(tokens, "fn", code.slice(i, end));
        i = end;
        continue;
      }
      if (/[A-Za-z_0-9@*#?$!-]/.test(next)) {
        let j = i + 2;
        if (/[A-Za-z_]/.test(next)) {
          while (j < n && /[A-Za-z0-9_]/.test(code[j])) j += 1;
        }
        pushToken(tokens, "fn", code.slice(i, j));
        i = j;
        continue;
      }
    }

    // Tanımlayıcılar
    if (isIdentStart(ch) || (lang === "css" && ch === "-" && /[A-Za-z-]/.test(next))) {
      let j = i + 1;
      while (j < n && (lang === "css" || lang === "bash" ? isIdentPart(code[j]) : /[A-Za-z0-9_$]/.test(code[j]))) {
        j += 1;
      }
      const word = code.slice(i, j);
      if (lang === "json") {
        pushToken(tokens, (word === "true" || word === "false" || word === "null") ? "keyword" : "plain", word);
      } else if (lang === "css") {
        let k = j;
        while (k < n && (code[k] === " " || code[k] === "\t")) k += 1;
        if (code[k] === "(") pushToken(tokens, "fn", word);
        else if (code[k] === ":") pushToken(tokens, "keyword", word);
        else pushToken(tokens, "plain", word);
      } else if (lang === "sql") {
        if (keywords.has(word.toUpperCase())) pushToken(tokens, "keyword", word);
        else if (isFollowedByParen(code, j)) pushToken(tokens, "fn", word);
        else pushToken(tokens, "plain", word);
      } else if (keywords && keywords.has(word)) {
        pushToken(tokens, "keyword", word);
      } else if (isFollowedByParen(code, j)) {
        pushToken(tokens, "fn", word);
      } else {
        pushToken(tokens, "plain", word);
      }
      i = j;
      continue;
    }

    // Noktalama / operatörler
    if (/[{}[\]().,;:+\-*/%=!<>&|^~?@\\]/.test(ch)) {
      pushToken(tokens, "punct", ch);
      i += 1;
      continue;
    }

    pushToken(tokens, "plain", ch);
    i += 1;
  }

  return tokens;
}

function tokenizeHtml(code) {
  const tokens = [];
  const n = code.length;
  let i = 0;

  while (i < n) {
    if (code.startsWith("<!--", i)) {
      const close = code.indexOf("-->", i + 4);
      const end = close === -1 ? n : close + 3;
      pushToken(tokens, "comment", code.slice(i, end));
      i = end;
      continue;
    }
    if (code[i] === "<") {
      // Etiket başlangıcı
      let j = i + 1;
      if (j < n && (code[j] === "/" || code[j] === "!")) j += 1;
      pushToken(tokens, "punct", code.slice(i, j));
      // Etiket adı
      let nameEnd = j;
      while (nameEnd < n && /[A-Za-z0-9:_-]/.test(code[nameEnd])) nameEnd += 1;
      if (nameEnd > j) {
        pushToken(tokens, "keyword", code.slice(j, nameEnd));
        j = nameEnd;
      }
      // Öznitelikler
      while (j < n && code[j] !== ">") {
        const c = code[j];
        if (isWhitespace(c)) {
          let w = j + 1;
          while (w < n && isWhitespace(code[w])) w += 1;
          pushToken(tokens, "plain", code.slice(j, w));
          j = w;
        } else if (c === '"' || c === "'") {
          const end = readQuoted(code, j, c, true);
          pushToken(tokens, "string", code.slice(j, end));
          j = end;
        } else if (c === "=" || c === "/") {
          pushToken(tokens, "punct", c);
          j += 1;
        } else if (/[A-Za-z0-9:_@-]/.test(c)) {
          let a = j + 1;
          while (a < n && /[A-Za-z0-9:_@-]/.test(code[a])) a += 1;
          pushToken(tokens, "fn", code.slice(j, a));
          j = a;
        } else {
          pushToken(tokens, "plain", c);
          j += 1;
        }
      }
      if (j < n && code[j] === ">") {
        pushToken(tokens, "punct", ">");
        j += 1;
      }
      i = j;
      continue;
    }
    // HTML entity (&amp; vb.)
    if (code[i] === "&") {
      let j = i + 1;
      while (j < n && j - i < 12 && /[A-Za-z0-9#]/.test(code[j])) j += 1;
      if (j > i + 1 && code[j] === ";") {
        pushToken(tokens, "number", code.slice(i, j + 1));
        i = j + 1;
        continue;
      }
    }
    pushToken(tokens, "plain", code[i]);
    i += 1;
  }

  return tokens;
}

function tokenizeMarkdown(code) {
  const tokens = [];
  const lines = code.split(/(\n)/);
  let inFence = false;

  for (const part of lines) {
    if (part === "\n") {
      pushToken(tokens, "plain", part);
      continue;
    }
    if (/^\s*(?:`{3,}|~{3,})/.test(part)) {
      pushToken(tokens, "punct", part);
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      pushToken(tokens, "string", part);
      continue;
    }
    if (/^\s{0,3}#{1,6}\s/.test(part)) {
      pushToken(tokens, "keyword", part);
      continue;
    }
    if (/^\s*>\s?/.test(part)) {
      const m = part.match(/^(\s*>\s?)(.*)$/);
      pushToken(tokens, "punct", m[1]);
      tokenizeMarkdownInline(m[2], tokens);
      continue;
    }
    const listMatch = part.match(/^(\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)(.*)$/);
    if (listMatch) {
      pushToken(tokens, "punct", listMatch[1]);
      tokenizeMarkdownInline(listMatch[2], tokens);
      continue;
    }
    tokenizeMarkdownInline(part, tokens);
  }

  return tokens;
}

function tokenizeMarkdownInline(line, tokens) {
  let i = 0;
  const n = line.length;
  while (i < n) {
    if (line.startsWith("<!--", i)) {
      const close = line.indexOf("-->", i + 4);
      const end = close === -1 ? n : close + 3;
      pushToken(tokens, "comment", line.slice(i, end));
      i = end;
      continue;
    }
    if (line[i] === "`") {
      const close = line.indexOf("`", i + 1);
      if (close !== -1) {
        pushToken(tokens, "string", line.slice(i, close + 1));
        i = close + 1;
        continue;
      }
    }
    if (line[i] === "[") {
      const closeB = line.indexOf("]", i + 1);
      if (closeB !== -1 && line[closeB + 1] === "(") {
        const closeP = line.indexOf(")", closeB + 2);
        if (closeP !== -1) {
          pushToken(tokens, "punct", "[");
          pushToken(tokens, "fn", line.slice(i + 1, closeB));
          pushToken(tokens, "punct", "](");
          pushToken(tokens, "string", line.slice(closeB + 2, closeP));
          pushToken(tokens, "punct", ")");
          i = closeP + 1;
          continue;
        }
      }
    }
    if (line[i] === "*" || line[i] === "_" || line[i] === "~") {
      pushToken(tokens, "punct", line[i]);
      i += 1;
      continue;
    }
    pushToken(tokens, "plain", line[i]);
    i += 1;
  }
}

/**
 * Kod metnini vurgulanmış token dizisine böler.
 * Değişmez: `tokens.map(t => t.value).join("") === String(code ?? "")`.
 * @returns {Array<{ type: "comment"|"string"|"number"|"keyword"|"fn"|"punct"|"plain", value: string }>}
 */
export function tokenizeCode(code, lang = "") {
  const src = String(code ?? "");
  if (!src) return [];
  const norm = normalizeLang(lang);
  if (!norm) return [{ type: "plain", value: src }];
  if (norm === "html") return tokenizeHtml(src);
  if (norm === "markdown") return tokenizeMarkdown(src);
  return tokenizeGeneric(src, norm);
}

/**
 * Kod metnini güvenli DocumentFragment olarak vurgular (`<span class="tok-...">`).
 */
export function renderHighlightedCode(code, lang = "") {
  if (typeof document === "undefined" || typeof document.createDocumentFragment !== "function") {
    throw new Error("renderHighlightedCode yalnızca DOM ortamında kullanılabilir; Node için tokenizeCode kullanın.");
  }
  const frag = document.createDocumentFragment();
  const tokens = tokenizeCode(code, lang);
  for (const tok of tokens) {
    if (tok.type === "plain") {
      frag.appendChild(document.createTextNode(tok.value));
    } else {
      const span = document.createElement("span");
      span.className = `tok-${tok.type}`;
      span.textContent = tok.value;
      frag.appendChild(span);
    }
  }
  return frag;
}
