// drawing.js — Excalidraw benzeri sonsuz tuval, el çizimi (rough/eskiz) motoru,
// şekiller (dikdörtgen, baklava, elips, ok, çizgi), serbest kalem, metin,
// seç/taşı/boyutlandır/çoğalt, katman, PNG/SVG dışa aktarım ve Obsidian uyumlu SVG kaydı.

const SVG_NS = "http://www.w3.org/2000/svg";

const STROKE_COLORS = [
  { id: "ink", value: "#1e1e1e", label: "Siyah / Mürekkep" },
  { id: "white", value: "#f8fafc", label: "Beyaz" },
  { id: "red", value: "#e03131", label: "Kırmızı" },
  { id: "green", value: "#2f9e44", label: "Yeşil" },
  { id: "blue", value: "#1971c2", label: "Mavi" },
  { id: "orange", value: "#f08c00", label: "Turuncu" },
  { id: "violet", value: "#6741d9", label: "Mor" },
  { id: "accent", value: "#c2593f", label: "Kiremit" },
];

const FILL_COLORS = [
  { id: "none", value: "transparent", label: "Dolgusuz" },
  { id: "red", value: "#ffc9c9", label: "Açık Kırmızı" },
  { id: "green", value: "#b2f2bb", label: "Açık Yeşil" },
  { id: "blue", value: "#a5d8ff", label: "Açık Mavi" },
  { id: "yellow", value: "#ffec99", label: "Açık Sarı" },
  { id: "violet", value: "#d0bfff", label: "Açık Mor" },
  { id: "slate", value: "#e9ecef", label: "Açık Gri" },
  { id: "dark-blue", value: "#1e3a5f", label: "Koyu Mavi" },
];

const BACKGROUNDS = [
  { id: "custom", label: "Özel", fill: "transparent", grid: "dots", dark: true, custom: true },
  { id: "paper", label: "Kağıt", fill: "#ffffff", grid: "none", dark: false },
  { id: "dots", label: "Noktalı", fill: "#fcfbf8", grid: "dots", dark: false },
  { id: "grid", label: "Kareli", fill: "#fcfbf8", grid: "grid", dark: false },
  { id: "dark", label: "Koyu", fill: "#121318", grid: "none", dark: true },
  { id: "dark-grid", label: "Koyu Kareli", fill: "#121318", grid: "grid", dark: true },
];

const FONT_FAMILIES = {
  hand: "'Caveat', 'Segoe Print', 'Comic Sans MS', cursive",
  sans: "'Public Sans', system-ui, -apple-system, sans-serif",
  mono: "'IBM Plex Mono', ui-monospace, monospace",
};

function uid() {
  return `el_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function randSeed() {
  return Math.floor(Math.random() * 2147483640) + 1;
}

function mulberry32(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function r1(n) {
  return Math.round(n * 10) / 10;
}

// Ramer-Douglas-Peucker nokta sadeleştirme (serbest çizim performansı ve SVG boyutu için)
export function simplifyPointsRDP(points, epsilon = 0.75) {
  if (!Array.isArray(points)) return [];
  const len = points.length;
  if (len <= 2 || !(epsilon > 0)) return points.map((p) => [p[0], p[1]]);

  const epsSq = epsilon * epsilon;
  const keep = new Uint8Array(len);
  keep[0] = 1;
  keep[len - 1] = 1;

  const stack = [[0, len - 1]];
  while (stack.length) {
    const [start, end] = stack.pop();
    if (end - start <= 1) continue;
    const ax = points[start][0];
    const ay = points[start][1];
    const bx = points[end][0];
    const by = points[end][1];
    const dx = bx - ax;
    const dy = by - ay;
    const segLenSq = dx * dx + dy * dy;

    let maxDistSq = -1;
    let index = -1;
    for (let i = start + 1; i < end; i += 1) {
      const px = points[i][0];
      const py = points[i][1];
      let dSq;
      if (segLenSq === 0) {
        const ex = px - ax;
        const ey = py - ay;
        dSq = ex * ex + ey * ey;
      } else {
        let t = ((px - ax) * dx + (py - ay) * dy) / segLenSq;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
        const cx = ax + t * dx;
        const cy = ay + t * dy;
        const ex = px - cx;
        const ey = py - cy;
        dSq = ex * ex + ey * ey;
      }
      if (dSq > maxDistSq) {
        maxDistSq = dSq;
        index = i;
      }
    }

    if (maxDistSq > epsSq && index !== -1) {
      keep[index] = 1;
      stack.push([start, index], [index, end]);
    }
  }

  const out = [];
  for (let i = 0; i < len; i += 1) {
    if (keep[i]) out.push([points[i][0], points[i][1]]);
  }
  return out;
}

function escapeXml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function dashArrayFor(style, width) {
  if (style === "dashed") return `${r1(width * 3.5)} ${r1(width * 2.5)}`;
  if (style === "dotted") return `${r1(width * 0.6)} ${r1(width * 2.4)}`;
  return "";
}

// ---------------------------------------------------------------- El Çizimi (Rough / Sketchy) Motoru

function jitter(rng, amount) {
  return (rng() - 0.5) * 2 * amount;
}

function roughSegmentD(x1, y1, x2, y2, roughness, rng) {
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (roughness <= 0 || len < 2) {
    return `M ${r1(x1)} ${r1(y1)} L ${r1(x2)} ${r1(y2)}`;
  }
  const maxOff = Math.min(len * 0.04, roughness * 2.1);
  const bow = Math.min(len * 0.035, roughness * 1.8);
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const nx = -(y2 - y1) / len;
  const ny = (x2 - x1) / len;

  const pass = (scale) => {
    const sx = x1 + jitter(rng, maxOff * scale);
    const sy = y1 + jitter(rng, maxOff * scale);
    const ex = x2 + jitter(rng, maxOff * scale);
    const ey = y2 + jitter(rng, maxOff * scale);
    const bend = jitter(rng, bow * scale);
    const cx = mx + nx * bend + jitter(rng, maxOff * 0.5);
    const cy = my + ny * bend + jitter(rng, maxOff * 0.5);
    return `M ${r1(sx)} ${r1(sy)} Q ${r1(cx)} ${r1(cy)} ${r1(ex)} ${r1(ey)}`;
  };
  return `${pass(1)} ${pass(0.75)}`;
}

function roughRectD(x, y, w, h, roughness, rng) {
  if (roughness <= 0) {
    const rx = Math.min(10, Math.abs(w) * 0.12, Math.abs(h) * 0.12);
    return `M ${r1(x + rx)} ${r1(y)} H ${r1(x + w - rx)} Q ${r1(x + w)} ${r1(y)} ${r1(x + w)} ${r1(y + rx)} V ${r1(y + h - rx)} Q ${r1(x + w)} ${r1(y + h)} ${r1(x + w - rx)} ${r1(y + h)} H ${r1(x + rx)} Q ${r1(x)} ${r1(y + h)} ${r1(x)} ${r1(y + h - rx)} V ${r1(y + rx)} Q ${r1(x)} ${r1(y)} ${r1(x + rx)} ${r1(y)} Z`;
  }
  const x2 = x + w;
  const y2 = y + h;
  return [
    roughSegmentD(x, y, x2, y, roughness, rng),
    roughSegmentD(x2, y, x2, y2, roughness, rng),
    roughSegmentD(x2, y2, x, y2, roughness, rng),
    roughSegmentD(x, y2, x, y, roughness, rng),
  ].join(" ");
}

function roughDiamondD(x, y, w, h, roughness, rng) {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const pts = [
    [cx, y],
    [x + w, cy],
    [cx, y + h],
    [x, cy],
  ];
  if (roughness <= 0) {
    return `M ${r1(pts[0][0])} ${r1(pts[0][1])} L ${r1(pts[1][0])} ${r1(pts[1][1])} L ${r1(pts[2][0])} ${r1(pts[2][1])} L ${r1(pts[3][0])} ${r1(pts[3][1])} Z`;
  }
  return [
    roughSegmentD(pts[0][0], pts[0][1], pts[1][0], pts[1][1], roughness, rng),
    roughSegmentD(pts[1][0], pts[1][1], pts[2][0], pts[2][1], roughness, rng),
    roughSegmentD(pts[2][0], pts[2][1], pts[3][0], pts[3][1], roughness, rng),
    roughSegmentD(pts[3][0], pts[3][1], pts[0][0], pts[0][1], roughness, rng),
  ].join(" ");
}

function roughEllipseD(x, y, w, h, roughness, rng) {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const rx = Math.max(1, Math.abs(w) / 2);
  const ry = Math.max(1, Math.abs(h) / 2);
  const steps = 20;

  const loop = (scale) => {
    const pts = [];
    const startAngle = rng() * Math.PI * 2;
    const rxJ = rx + jitter(rng, roughness * 1.4 * scale);
    const ryJ = ry + jitter(rng, roughness * 1.4 * scale);
    for (let i = 0; i <= steps + 1; i += 1) {
      const a = startAngle + (i / steps) * Math.PI * 2;
      const off = roughness > 0 ? roughness * 1.3 * scale : 0;
      pts.push([
        cx + Math.cos(a) * rxJ + jitter(rng, off),
        cy + Math.sin(a) * ryJ + jitter(rng, off),
      ]);
    }
    return pointsToSmoothD(pts);
  };
  if (roughness <= 0) {
    return `M ${r1(cx - rx)} ${r1(cy)} A ${r1(rx)} ${r1(ry)} 0 1 0 ${r1(cx + rx)} ${r1(cy)} A ${r1(rx)} ${r1(ry)} 0 1 0 ${r1(cx - rx)} ${r1(cy)} Z`;
  }
  return `${loop(1)} ${loop(0.75)}`;
}

function pointsToSmoothD(pts) {
  if (!pts || !pts.length) return "";
  if (pts.length === 1) {
    return `M ${r1(pts[0][0])} ${r1(pts[0][1])} L ${r1(pts[0][0] + 0.2)} ${r1(pts[0][1] + 0.2)}`;
  }
  let d = `M ${r1(pts[0][0])} ${r1(pts[0][1])}`;
  for (let i = 1; i < pts.length - 1; i += 1) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2;
    const my = (pts[i][1] + pts[i + 1][1]) / 2;
    d += ` Q ${r1(pts[i][0])} ${r1(pts[i][1])} ${r1(mx)} ${r1(my)}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${r1(last[0])} ${r1(last[1])}`;
  return d;
}

// Analitik tarama (hachure / cross-hatch) çizgileri — clipPath gerektirmeden saf SVG!
function clipLineToRect(x0, y0, x1, y1, rx, ry, rw, rh) {
  let t0 = 0, t1 = 1;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const checks = [
    [-dx, x0 - rx],
    [dx, rx + rw - x0],
    [-dy, y0 - ry],
    [dy, ry + rh - y0],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-8) {
      if (q < 0) return null;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
  }
  if (t1 <= t0) return null;
  return [x0 + t0 * dx, y0 + t0 * dy, x0 + t1 * dx, y0 + t1 * dy];
}

function clipLineToDiamond(x0, y0, x1, y1, rx, ry, rw, rh) {
  const cx = rx + rw / 2;
  const cy = ry + rh / 2;
  const hx = Math.max(1, rw / 2);
  const hy = Math.max(1, rh / 2);
  let t0 = 0, t1 = 1;
  const u0 = (x0 - cx) / hx;
  const v0 = (y0 - cy) / hy;
  const du = (x1 - x0) / hx;
  const dv = (y1 - y0) / hy;
  // 4 yarı-düzlem: ±u ±v <= 1
  const planes = [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ];
  for (const [su, sv] of planes) {
    const p = su * du + sv * dv;
    const q = 1 - (su * u0 + sv * v0);
    if (Math.abs(p) < 1e-8) {
      if (q < 0) return null;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
  }
  if (t1 <= t0) return null;
  return [x0 + t0 * (x1 - x0), y0 + t0 * (y1 - y0), x0 + t1 * (x1 - x0), y0 + t1 * (y1 - y0)];
}

function clipLineToEllipse(x0, y0, x1, y1, rx, ry, rw, rh) {
  const cx = rx + rw / 2;
  const cy = ry + rh / 2;
  const a = Math.max(1, rw / 2);
  const b = Math.max(1, rh / 2);
  const u0 = (x0 - cx) / a;
  const v0 = (y0 - cy) / b;
  const du = (x1 - x0) / a;
  const dv = (y1 - y0) / b;
  const A = du * du + dv * dv;
  const B = 2 * (u0 * du + v0 * dv);
  const C = u0 * u0 + v0 * v0 - 1;
  const disc = B * B - 4 * A * C;
  if (disc <= 0 || A < 1e-8) return null;
  const sq = Math.sqrt(disc);
  const t0 = Math.max(0, (-B - sq) / (2 * A));
  const t1 = Math.min(1, (-B + sq) / (2 * A));
  if (t1 <= t0) return null;
  return [x0 + t0 * (x1 - x0), y0 + t0 * (y1 - y0), x0 + t1 * (x1 - x0), y0 + t1 * (y1 - y0)];
}

function buildHatchD(el, rng) {
  const x = el.x + 3;
  const y = el.y + 3;
  const w = Math.max(2, el.w - 6);
  const h = Math.max(2, el.h - 6);
  const gap = Math.max(8, (el.strokeWidth || 2) * 4.2);
  const clip = el.type === "ellipse"
    ? clipLineToEllipse
    : (el.type === "diamond" ? clipLineToDiamond : clipLineToRect);

  const segs = [];
  const diag = w + h;
  const addPass = (dir) => {
    for (let offset = -diag; offset <= diag; offset += gap) {
      const x0 = dir > 0 ? x + offset : x + w - offset;
      const y0 = y;
      const x1 = dir > 0 ? x0 - h : x0 + h;
      const y1 = y + h;
      const clipped = clip(x0, y0, x1, y1, x, y, w, h);
      if (!clipped) continue;
      const [ax, ay, bx, by] = clipped;
      if (Math.hypot(bx - ax, by - ay) < 3) continue;
      const j = (el.roughness ?? 1) * 1.1;
      segs.push(`M ${r1(ax + jitter(rng, j))} ${r1(ay + jitter(rng, j))} L ${r1(bx + jitter(rng, j))} ${r1(by + jitter(rng, j))}`);
    }
  };
  addPass(1);
  if (el.fillStyle === "cross-hatch") addPass(-1);
  return segs.join(" ");
}

function buildArrowD(x1, y1, x2, y2, roughness, width, rng) {
  const shaft = roughSegmentD(x1, y1, x2, y2, roughness, rng);
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const headLen = Math.max(14, Math.min(28, width * 5.2));
  const spread = Math.PI / 6.2;
  const ax = x2 - headLen * Math.cos(angle - spread);
  const ay = y2 - headLen * Math.sin(angle - spread);
  const bx = x2 - headLen * Math.cos(angle + spread);
  const by = y2 - headLen * Math.sin(angle + spread);
  const h1 = roughSegmentD(x2, y2, ax, ay, roughness * 0.7, rng);
  const h2 = roughSegmentD(x2, y2, bx, by, roughness * 0.7, rng);
  return `${shaft} ${h1} ${h2}`;
}

function measureTextBox(text, fontSize = 22, fontFamily = "hand") {
  const lines = String(text || "").split("\n");
  const factor = fontFamily === "hand" ? 0.56 : fontFamily === "mono" ? 0.62 : 0.58;
  let maxChars = 1;
  for (const l of lines) maxChars = Math.max(maxChars, [...l].length);
  const w = Math.max(40, Math.round(maxChars * fontSize * factor + 16));
  const h = Math.max(Math.round(fontSize * 1.35), Math.round(lines.length * fontSize * 1.32 + 8));
  return { w, h, lines };
}

function getBounds(el) {
  if (el.type === "line" || el.type === "arrow") {
    const minX = Math.min(el.x1, el.x2);
    const minY = Math.min(el.y1, el.y2);
    const maxX = Math.max(el.x1, el.x2);
    const maxY = Math.max(el.y1, el.y2);
    return { x: minX, y: minY, w: Math.max(6, maxX - minX), h: Math.max(6, maxY - minY) };
  }
  if (el.type === "freedraw") {
    const pts = el.points || [];
    if (!pts.length) return { x: 0, y: 0, w: 0, h: 0 };
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [px, py] of pts) {
      if (px < minX) minX = px;
      if (py < minY) minY = py;
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
    }
    return { x: minX, y: minY, w: Math.max(6, maxX - minX), h: Math.max(6, maxY - minY) };
  }
  if (el.type === "text") {
    const m = measureTextBox(el.text, el.fontSize || 24, el.fontFamily || "hand");
    return { x: el.x, y: el.y, w: m.w, h: m.h };
  }
  return {
    x: el.w >= 0 ? el.x : el.x + el.w,
    y: el.h >= 0 ? el.y : el.y + el.h,
    w: Math.abs(el.w || 0),
    h: Math.abs(el.h || 0),
  };
}

function normalizeElement(el) {
  if (el.type === "rect" || el.type === "diamond" || el.type === "ellipse") {
    if (el.w < 0) { el.x += el.w; el.w = -el.w; }
    if (el.h < 0) { el.y += el.h; el.h = -el.h; }
  }
  return el;
}

function renderElementSvgNode(el, doc = document) {
  const rng = mulberry32(el.seed || 1);
  const g = doc.createElementNS(SVG_NS, "g");
  g.dataset.elId = el.id;
  const opacity = Math.max(0.1, Math.min(1, (el.opacity ?? 100) / 100));
  if (opacity < 1) g.setAttribute("opacity", String(r1(opacity)));

  const sw = el.strokeWidth || 2.5;
  const rough = el.roughness ?? 1;
  const dash = dashArrayFor(el.strokeStyle, sw);
  const stroke = el.stroke || "#1e1e1e";
  const fill = el.fill && el.fill !== "transparent" ? el.fill : "none";

  if (el.type === "rect" || el.type === "diamond" || el.type === "ellipse") {
    const b = getBounds(el);
    const norm = { ...el, x: b.x, y: b.y, w: b.w, h: b.h };
    // Dolgu katmanı
    if (fill !== "none") {
      if (el.fillStyle === "solid") {
        let shape;
        if (el.type === "rect") {
          shape = doc.createElementNS(SVG_NS, "rect");
          shape.setAttribute("x", String(r1(b.x)));
          shape.setAttribute("y", String(r1(b.y)));
          shape.setAttribute("width", String(r1(b.w)));
          shape.setAttribute("height", String(r1(b.h)));
          shape.setAttribute("rx", rough > 0 ? "4" : "8");
        } else if (el.type === "ellipse") {
          shape = doc.createElementNS(SVG_NS, "ellipse");
          shape.setAttribute("cx", String(r1(b.x + b.w / 2)));
          shape.setAttribute("cy", String(r1(b.y + b.h / 2)));
          shape.setAttribute("rx", String(r1(b.w / 2)));
          shape.setAttribute("ry", String(r1(b.h / 2)));
        } else {
          shape = doc.createElementNS(SVG_NS, "polygon");
          shape.setAttribute("points", `${r1(b.x + b.w / 2)},${r1(b.y)} ${r1(b.x + b.w)},${r1(b.y + b.h / 2)} ${r1(b.x + b.w / 2)},${r1(b.y + b.h)} ${r1(b.x)},${r1(b.y + b.h / 2)}`);
        }
        shape.setAttribute("fill", fill);
        shape.setAttribute("stroke", "none");
        g.appendChild(shape);
      } else {
        const hatchD = buildHatchD(norm, rng);
        if (hatchD) {
          const hp = doc.createElementNS(SVG_NS, "path");
          hp.setAttribute("d", hatchD);
          hp.setAttribute("fill", "none");
          hp.setAttribute("stroke", fill);
          hp.setAttribute("stroke-width", String(r1(Math.max(1.6, sw * 0.75))));
          hp.setAttribute("stroke-linecap", "round");
          g.appendChild(hp);
        }
      }
    }

    // Dış çizgi katmanı
    const d = el.type === "rect"
      ? roughRectD(b.x, b.y, b.w, b.h, rough, rng)
      : (el.type === "diamond"
        ? roughDiamondD(b.x, b.y, b.w, b.h, rough, rng)
        : roughEllipseD(b.x, b.y, b.w, b.h, rough, rng));
    const p = doc.createElementNS(SVG_NS, "path");
    p.setAttribute("d", d);
    p.setAttribute("fill", "none");
    p.setAttribute("stroke", stroke);
    p.setAttribute("stroke-width", String(r1(sw)));
    p.setAttribute("stroke-linecap", "round");
    p.setAttribute("stroke-linejoin", "round");
    if (dash) p.setAttribute("stroke-dasharray", dash);
    g.appendChild(p);

    // Şekil içi ortalanmış etiket metni (Excalidraw gibi çift tıklamayla)
    if (el.text && el.text.trim()) {
      const fSize = el.fontSize || 20;
      const lines = el.text.split("\n");
      const lineH = fSize * 1.28;
      const startY = b.y + b.h / 2 - ((lines.length - 1) * lineH) / 2;
      const txt = doc.createElementNS(SVG_NS, "text");
      txt.setAttribute("x", String(r1(b.x + b.w / 2)));
      txt.setAttribute("y", String(r1(startY)));
      txt.setAttribute("text-anchor", "middle");
      txt.setAttribute("dominant-baseline", "central");
      txt.setAttribute("fill", stroke);
      txt.setAttribute("font-family", FONT_FAMILIES[el.fontFamily || "hand"]);
      txt.setAttribute("font-size", String(fSize));
      lines.forEach((line, idx) => {
        const ts = doc.createElementNS(SVG_NS, "tspan");
        ts.setAttribute("x", String(r1(b.x + b.w / 2)));
        if (idx > 0) ts.setAttribute("dy", String(r1(lineH)));
        ts.textContent = line || " ";
        txt.appendChild(ts);
      });
      g.appendChild(txt);
    }
    return g;
  }

  if (el.type === "line" || el.type === "arrow") {
    const d = el.type === "arrow"
      ? buildArrowD(el.x1, el.y1, el.x2, el.y2, rough, sw, rng)
      : roughSegmentD(el.x1, el.y1, el.x2, el.y2, rough, rng);
    const p = doc.createElementNS(SVG_NS, "path");
    p.setAttribute("d", d);
    p.setAttribute("fill", "none");
    p.setAttribute("stroke", stroke);
    p.setAttribute("stroke-width", String(r1(sw)));
    p.setAttribute("stroke-linecap", "round");
    p.setAttribute("stroke-linejoin", "round");
    if (dash) p.setAttribute("stroke-dasharray", dash);
    g.appendChild(p);
    return g;
  }

  if (el.type === "freedraw") {
    const d = pointsToSmoothD(el.points || []);
    const p = doc.createElementNS(SVG_NS, "path");
    p.setAttribute("d", d);
    p.setAttribute("fill", "none");
    p.setAttribute("stroke", stroke);
    p.setAttribute("stroke-width", String(r1(sw)));
    p.setAttribute("stroke-linecap", "round");
    p.setAttribute("stroke-linejoin", "round");
    if (dash) p.setAttribute("stroke-dasharray", dash);
    g.appendChild(p);
    return g;
  }

  if (el.type === "text") {
    const fSize = el.fontSize || 24;
    const lineH = fSize * 1.3;
    const lines = String(el.text || "").split("\n");
    const txt = doc.createElementNS(SVG_NS, "text");
    txt.setAttribute("x", String(r1(el.x + 4)));
    txt.setAttribute("y", String(r1(el.y + fSize * 0.95)));
    txt.setAttribute("fill", stroke);
    txt.setAttribute("font-family", FONT_FAMILIES[el.fontFamily || "hand"]);
    txt.setAttribute("font-size", String(fSize));
    lines.forEach((line, idx) => {
      const ts = doc.createElementNS(SVG_NS, "tspan");
      ts.setAttribute("x", String(r1(el.x + 4)));
      if (idx > 0) ts.setAttribute("dy", String(r1(lineH)));
      ts.textContent = line || " ";
      txt.appendChild(ts);
    });
    g.appendChild(txt);
    return g;
  }

  return g;
}

function elementToSvgString(el) {
  const rng = mulberry32(el.seed || 1);
  const op = Math.max(0.1, Math.min(1, (el.opacity ?? 100) / 100));
  const opAttr = op < 1 ? ` opacity="${r1(op)}"` : "";
  const sw = r1(el.strokeWidth || 2.5);
  const rough = el.roughness ?? 1;
  const dash = dashArrayFor(el.strokeStyle, sw);
  const dashAttr = dash ? ` stroke-dasharray="${dash}"` : "";
  const stroke = escapeXml(el.stroke || "#1e1e1e");
  const fill = el.fill && el.fill !== "transparent" ? escapeXml(el.fill) : "none";
  const parts = [];

  if (el.type === "rect" || el.type === "diamond" || el.type === "ellipse") {
    const b = getBounds(el);
    const norm = { ...el, x: b.x, y: b.y, w: b.w, h: b.h };
    if (fill !== "none") {
      if (el.fillStyle === "solid") {
        if (el.type === "rect") {
          parts.push(`<rect x="${r1(b.x)}" y="${r1(b.y)}" width="${r1(b.w)}" height="${r1(b.h)}" rx="${rough > 0 ? 4 : 8}" fill="${fill}"/>`);
        } else if (el.type === "ellipse") {
          parts.push(`<ellipse cx="${r1(b.x + b.w / 2)}" cy="${r1(b.y + b.h / 2)}" rx="${r1(b.w / 2)}" ry="${r1(b.h / 2)}" fill="${fill}"/>`);
        } else {
          parts.push(`<polygon points="${r1(b.x + b.w / 2)},${r1(b.y)} ${r1(b.x + b.w)},${r1(b.y + b.h / 2)} ${r1(b.x + b.w / 2)},${r1(b.y + b.h)} ${r1(b.x)},${r1(b.y + b.h / 2)}" fill="${fill}"/>`);
        }
      } else {
        const hd = buildHatchD(norm, rng);
        if (hd) {
          parts.push(`<path d="${hd}" fill="none" stroke="${fill}" stroke-width="${r1(Math.max(1.6, sw * 0.75))}" stroke-linecap="round"/>`);
        }
      }
    }
    const d = el.type === "rect"
      ? roughRectD(b.x, b.y, b.w, b.h, rough, rng)
      : (el.type === "diamond"
        ? roughDiamondD(b.x, b.y, b.w, b.h, rough, rng)
        : roughEllipseD(b.x, b.y, b.w, b.h, rough, rng));
    parts.push(`<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"${dashAttr}/>`);
    if (el.text && el.text.trim()) {
      const fSize = el.fontSize || 20;
      const lineH = r1(fSize * 1.28);
      const lines = el.text.split("\n");
      const startY = r1(b.y + b.h / 2 - ((lines.length - 1) * lineH) / 2);
      const cx = r1(b.x + b.w / 2);
      const fam = escapeXml(FONT_FAMILIES[el.fontFamily || "hand"]);
      const tspans = lines.map((l, i) => `<tspan x="${cx}"${i > 0 ? ` dy="${lineH}"` : ""}>${escapeXml(l || " ")}</tspan>`).join("");
      parts.push(`<text x="${cx}" y="${startY}" text-anchor="middle" dominant-baseline="central" fill="${stroke}" font-family="${fam}" font-size="${fSize}">${tspans}</text>`);
    }
  } else if (el.type === "line" || el.type === "arrow") {
    const d = el.type === "arrow"
      ? buildArrowD(el.x1, el.y1, el.x2, el.y2, rough, sw, rng)
      : roughSegmentD(el.x1, el.y1, el.x2, el.y2, rough, rng);
    parts.push(`<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"${dashAttr}/>`);
  } else if (el.type === "freedraw") {
    const d = pointsToSmoothD(el.points || []);
    if (d) parts.push(`<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"${dashAttr}/>`);
  } else if (el.type === "text") {
    const fSize = el.fontSize || 24;
    const lineH = r1(fSize * 1.3);
    const lines = String(el.text || "").split("\n");
    const tx = r1(el.x + 4);
    const ty = r1(el.y + fSize * 0.95);
    const fam = escapeXml(FONT_FAMILIES[el.fontFamily || "hand"]);
    const tspans = lines.map((l, i) => `<tspan x="${tx}"${i > 0 ? ` dy="${lineH}"` : ""}>${escapeXml(l || " ")}</tspan>`).join("");
    parts.push(`<text x="${tx}" y="${ty}" fill="${stroke}" font-family="${fam}" font-size="${fSize}">${tspans}</text>`);
  }

  return `  <g${opAttr}>${parts.join("")}</g>`;
}

export function serializeDrawingSvg({ elements = [], strokes = null, bgId = "dots", transparent = false, darkFallback = false }) {
  // v1 uyumluluğu: strokes ile çağrılırsa elements'e çevir
  const list = Array.isArray(elements) && elements.length
    ? elements
    : convertLegacyStrokes(strokes || []);
  const bg = BACKGROUNDS.find((b) => b.id === bgId) || BACKGROUNDS[1];
  const isTransparent = !!transparent;
  const effectiveFill = isTransparent
    ? "transparent"
    : (bg.fill && bg.fill !== "transparent" ? bg.fill : (darkFallback ? "#121318" : "#fcfbf8"));
  const effectiveDark = bg.custom ? !!darkFallback : bg.dark;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const el of list) {
    const b = getBounds(el);
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.w);
    maxY = Math.max(maxY, b.y + b.h);
  }
  const pad = 36;
  if (!Number.isFinite(minX)) {
    minX = 0; minY = 0; maxX = 800; maxY = 450;
  } else {
    minX = Math.floor(minX - pad);
    minY = Math.floor(minY - pad);
    maxX = Math.ceil(maxX + pad);
    maxY = Math.ceil(maxY + pad);
  }
  const vw = Math.max(320, maxX - minX);
  const vh = Math.max(200, maxY - minY);

  const metaJson = escapeXml(JSON.stringify({ v: 2, bgId: bg.id, transparent: isTransparent, elements: list }));
  const gridColor = effectiveDark ? "rgba(255,255,255,0.08)" : "rgba(30,30,30,0.08)";
  let defStr = "";
  let gridRect = "";
  if (!isTransparent && bg.grid === "grid") {
    defStr = `  <defs><pattern id="mgrid" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M 24 0 L 0 0 0 24" fill="none" stroke="${gridColor}" stroke-width="1"/></pattern></defs>`;
    gridRect = `  <rect x="${minX}" y="${minY}" width="${vw}" height="${vh}" fill="url(#mgrid)"/>`;
  } else if (!isTransparent && bg.grid === "dots") {
    defStr = `  <defs><pattern id="mdots" width="20" height="20" patternUnits="userSpaceOnUse"><circle cx="10" cy="10" r="1.1" fill="${gridColor}"/></pattern></defs>`;
    gridRect = `  <rect x="${minX}" y="${minY}" width="${vw}" height="${vh}" fill="url(#mdots)"/>`;
  }
  const bgRect = !isTransparent
    ? `  <rect x="${minX}" y="${minY}" width="${vw}" height="${vh}" rx="8" fill="${effectiveFill}"/>`
    : null;
  const body = list.map(elementToSvgString).filter(Boolean).join("\n");
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX} ${minY} ${vw} ${vh}" width="${vw}" height="${vh}" data-murekkep-drawing="2">`,
    `  <metadata id="murekkep-drawing-data">${metaJson}</metadata>`,
    defStr || null,
    bgRect,
    gridRect || null,
    body,
    `</svg>\n`,
  ].filter(Boolean).join("\n");
}

function convertLegacyStrokes(strokes) {
  return (strokes || []).map((st) => {
    const base = {
      id: uid(),
      seed: randSeed(),
      stroke: st.color || "#1e1e1e",
      fill: "transparent",
      fillStyle: "hachure",
      strokeWidth: st.tool === "highlighter" ? Math.max(10, (st.width || 4) * 2.5) : (st.width || 3),
      strokeStyle: "solid",
      roughness: 1,
      opacity: st.tool === "highlighter" ? 36 : 100,
    };
    if (st.tool === "pen" || st.tool === "highlighter") {
      return { ...base, type: "freedraw", points: st.points || [] };
    }
    if (st.tool === "line" || st.tool === "arrow") {
      return { ...base, type: st.tool, x1: st.x1, y1: st.y1, x2: st.x2, y2: st.y2 };
    }
    if (st.tool === "rect" || st.tool === "ellipse") {
      return {
        ...base,
        type: st.tool,
        x: Math.min(st.x1, st.x2),
        y: Math.min(st.y1, st.y2),
        w: Math.abs(st.x2 - st.x1),
        h: Math.abs(st.y2 - st.y1),
      };
    }
    return null;
  }).filter(Boolean);
}

export function parseDrawingSvg(svgText) {
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(String(svgText || ""), "image/svg+xml");
    const meta = doc.querySelector("metadata#murekkep-drawing-data");
    if (!meta || !meta.textContent) return null;
    const data = JSON.parse(meta.textContent);
    if (!data || typeof data !== "object") return null;
    if (Array.isArray(data.elements)) {
      return { bgId: data.bgId || "dots", transparent: !!data.transparent, elements: data.elements };
    }
    if (Array.isArray(data.strokes)) {
      return { bgId: data.bgId || "grid", elements: convertLegacyStrokes(data.strokes) };
    }
    return null;
  } catch (_) {
    return null;
  }
}

// ---------------------------------------------------------------- Hit Test yardımcıları

function distToSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function hitTestElement(el, wx, wy, tol = 10) {
  if (el.type === "freedraw") {
    const pts = el.points || [];
    if (!pts.length) return false;
    if (pts.length === 1) return Math.hypot(wx - pts[0][0], wy - pts[0][1]) <= tol + (el.strokeWidth || 2);
    for (let i = 1; i < pts.length; i += 1) {
      if (distToSeg(wx, wy, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]) <= tol + (el.strokeWidth || 2)) {
        return true;
      }
    }
    return false;
  }
  if (el.type === "line" || el.type === "arrow") {
    return distToSeg(wx, wy, el.x1, el.y1, el.x2, el.y2) <= tol + (el.strokeWidth || 2);
  }
  const b = getBounds(el);
  if (el.type === "text") {
    return wx >= b.x - 6 && wx <= b.x + b.w + 6 && wy >= b.y - 6 && wy <= b.y + b.h + 6;
  }
  const hasFill = el.fill && el.fill !== "transparent";
  const hasText = !!(el.text && el.text.trim());
  if (hasFill || hasText) {
    if (el.type === "ellipse") {
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      const rx = Math.max(1, b.w / 2 + tol), ry = Math.max(1, b.h / 2 + tol);
      return ((wx - cx) / rx) ** 2 + ((wy - cy) / ry) ** 2 <= 1;
    }
    if (el.type === "diamond") {
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      const rx = Math.max(1, b.w / 2 + tol), ry = Math.max(1, b.h / 2 + tol);
      return Math.abs(wx - cx) / rx + Math.abs(wy - cy) / ry <= 1;
    }
    return wx >= b.x - tol && wx <= b.x + b.w + tol && wy >= b.y - tol && wy <= b.y + b.h + tol;
  }
  // Dolgusuz şekil: kenarlara veya hafif iç bölgeye tıklama
  if (el.type === "rect") {
    return (
      distToSeg(wx, wy, b.x, b.y, b.x + b.w, b.y) <= tol ||
      distToSeg(wx, wy, b.x + b.w, b.y, b.x + b.w, b.y + b.h) <= tol ||
      distToSeg(wx, wy, b.x + b.w, b.y + b.h, b.x, b.y + b.h) <= tol ||
      distToSeg(wx, wy, b.x, b.y + b.h, b.x, b.y) <= tol
    );
  }
  if (el.type === "diamond") {
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    return (
      distToSeg(wx, wy, cx, b.y, b.x + b.w, cy) <= tol ||
      distToSeg(wx, wy, b.x + b.w, cy, cx, b.y + b.h) <= tol ||
      distToSeg(wx, wy, cx, b.y + b.h, b.x, cy) <= tol ||
      distToSeg(wx, wy, b.x, cy, cx, b.y) <= tol
    );
  }
  if (el.type === "ellipse") {
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    const rx = Math.max(1, b.w / 2), ry = Math.max(1, b.h / 2);
    const norm = Math.hypot((wx - cx) / rx, (wy - cy) / ry);
    return Math.abs(norm - 1) * Math.min(rx, ry) <= tol;
  }
  return false;
}

function rectsIntersect(a, b) {
  return a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;
}

// ---------------------------------------------------------------- Excalidraw Stüdyo Modalı

export function createDrawingModal({ modalEl, onSave, onToast }) {
  if (!modalEl) return null;

  const stageWrap = modalEl.querySelector("#draw-stage-wrap");
  const svgStage = modalEl.querySelector("#draw-svg");
  const worldG = modalEl.querySelector("#draw-world");
  const elementsG = modalEl.querySelector("#draw-elements");
  let activeG = modalEl.querySelector("#draw-active");
  if (!activeG && worldG && elementsG) {
    activeG = document.createElementNS(SVG_NS, "g");
    activeG.id = "draw-active";
    activeG.setAttribute("class", "ex-active-layer");
    worldG.insertBefore(activeG, elementsG.nextSibling);
  }
  const overlayG = modalEl.querySelector("#draw-overlay");
  const textEditor = modalEl.querySelector("#draw-text-input");
  const titleEl = modalEl.querySelector("#draw-modal-title");

  const toolBtns = [...modalEl.querySelectorAll("[data-draw-tool]")];
  const propPanel = modalEl.querySelector("#draw-props");
  const strokeWrap = modalEl.querySelector("#draw-stroke-colors");
  const fillWrap = modalEl.querySelector("#draw-fill-colors");
  const fillStyleBtns = [...modalEl.querySelectorAll("[data-fill-style]")];
  const widthBtns = [...modalEl.querySelectorAll("[data-stroke-width]")];
  const dashBtns = [...modalEl.querySelectorAll("[data-stroke-style]")];
  const roughBtns = [...modalEl.querySelectorAll("[data-roughness]")];
  const fontBtns = [...modalEl.querySelectorAll("[data-font-family]")];
  const opacityInput = modalEl.querySelector("#draw-opacity");
  const opacityVal = modalEl.querySelector("#draw-opacity-val");
  const layerFrontBtn = modalEl.querySelector("#draw-layer-front");
  const layerBackBtn = modalEl.querySelector("#draw-layer-back");
  const dupBtn = modalEl.querySelector("#draw-dup-btn");
  const delBtn = modalEl.querySelector("#draw-del-btn");

  const bgBtn = modalEl.querySelector("#draw-bg-btn");
  const undoBtn = modalEl.querySelector("#draw-undo-btn");
  const redoBtn = modalEl.querySelector("#draw-redo-btn");
  const clearBtn = modalEl.querySelector("#draw-clear-btn");
  const zoomOutBtn = modalEl.querySelector("#draw-zoom-out");
  const zoomInBtn = modalEl.querySelector("#draw-zoom-in");
  const zoomLabel = modalEl.querySelector("#draw-zoom-label");
  const fitBtn = modalEl.querySelector("#draw-fit-btn");
  const transparentBtn = modalEl.querySelector("#draw-transparent-btn");
  const exportPngBtn = modalEl.querySelector("#draw-export-png");
  const exportSvgBtn = modalEl.querySelector("#draw-export-svg");
  const cancelBtn = modalEl.querySelector("#draw-cancel-btn");
  const saveBtn = modalEl.querySelector("#draw-save-btn");

  let elements = [];
  let selectedIds = new Set();
  let eraseMarkedIds = new Set();
  let undoStack = [];
  let redoStack = [];

  let tool = "freedraw"; // select | hand | rect | diamond | ellipse | arrow | line | freedraw | text | eraser
  let bgId = "dots";
  let transparentExport = false;
  let style = {
    stroke: "#1e1e1e",
    fill: "transparent",
    fillStyle: "hachure",
    strokeWidth: 2.5,
    strokeStyle: "solid",
    roughness: 1,
    fontFamily: "hand",
    fontSize: 24,
    opacity: 100,
  };

  let tx = 0;
  let ty = 0;
  let scale = 1;
  let spaceDown = false;
  let action = null; // { kind: 'pan'|'draw'|'move'|'resize'|'marquee'|'erase', ... }
  let editingTextEl = null; // element currently being text-edited
  let context = null; // { mode: 'new'|'edit', assetName, afterBlockId, blockId }
  let saving = false;

  const clone = (x) => JSON.parse(JSON.stringify(x));

  function pushUndo() {
    undoStack.push(clone(elements));
    if (undoStack.length > 80) undoStack.shift();
    redoStack = [];
    syncButtons();
  }

  function screenToWorld(clientX, clientY) {
    const rect = svgStage.getBoundingClientRect();
    return {
      x: (clientX - rect.left - tx) / scale,
      y: (clientY - rect.top - ty) / scale,
    };
  }

  function worldToScreen(wx, wy) {
    const rect = svgStage.getBoundingClientRect();
    return {
      x: rect.left + tx + wx * scale,
      y: rect.top + ty + wy * scale,
    };
  }

  function isThemeDark() {
    return !["light", "sepia"].includes(document.documentElement.dataset.theme || "light");
  }

  function applyTransform() {
    if (!worldG || !stageWrap) return;
    worldG.setAttribute("transform", `translate(${r1(tx)}, ${r1(ty)}) scale(${r1(scale * 100) / 100})`);
    const bg = BACKGROUNDS.find((b) => b.id === bgId) || BACKGROUNDS[1];
    const hasCustom = document.documentElement.classList.contains("has-custom-bg");
    const useCustom = !!(bg.custom && hasCustom);
    const dark = bg.custom ? isThemeDark() : bg.dark;
    stageWrap.dataset.bgCustom = useCustom ? "1" : "0";
    stageWrap.style.backgroundColor = useCustom ? "" : (bg.custom ? (dark ? "#121318" : "#fcfbf8") : bg.fill);
    stageWrap.dataset.bgGrid = bg.grid;
    stageWrap.dataset.bgDark = dark ? "1" : "0";
    const step = Math.max(10, 24 * scale);
    stageWrap.style.backgroundSize = `${step}px ${step}px`;
    stageWrap.style.backgroundPosition = `${tx % step}px ${ty % step}px`;
    if (zoomLabel) zoomLabel.textContent = `${Math.round(scale * 100)}%`;
    if (bgBtn) bgBtn.textContent = `Zemin: ${bg.label}`;
    if (transparentBtn) {
      transparentBtn.classList.toggle("is-active", transparentExport);
      transparentBtn.setAttribute("aria-pressed", transparentExport ? "true" : "false");
      transparentBtn.textContent = transparentExport ? "Arka plansız: Açık" : "Arka plansız";
    }
  }

  function getActiveStyleSource() {
    if (selectedIds.size > 0) {
      const first = elements.find((e) => selectedIds.has(e.id));
      if (first) return first;
    }
    return style;
  }

  function applyStyleToSelection(patch) {
    Object.assign(style, patch);
    if (selectedIds.size > 0) {
      pushUndo();
      for (const el of elements) {
        if (selectedIds.has(el.id)) Object.assign(el, patch);
      }
      render();
    }
    syncInspector();
  }

  const strokeSwatches = [];
  const fillSwatches = [];

  function buildColorPalettes() {
    if (strokeWrap) {
      strokeWrap.textContent = "";
      strokeSwatches.length = 0;
      for (const c of STROKE_COLORS) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "ex-swatch";
        b.style.background = c.value;
        b.title = c.label;
        b.setAttribute("aria-label", c.label);
        b.addEventListener("click", () => applyStyleToSelection({ stroke: c.value }));
        strokeWrap.appendChild(b);
        strokeSwatches.push({ btn: b, value: c.value });
      }
    }
    if (fillWrap) {
      fillWrap.textContent = "";
      fillSwatches.length = 0;
      for (const c of FILL_COLORS) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = `ex-swatch${c.value === "transparent" ? " is-transparent" : ""}`;
        if (c.value !== "transparent") b.style.background = c.value;
        b.title = c.label;
        b.setAttribute("aria-label", c.label);
        b.addEventListener("click", () => applyStyleToSelection({ fill: c.value }));
        fillWrap.appendChild(b);
        fillSwatches.push({ btn: b, value: c.value });
      }
    }
  }

  function syncInspector() {
    const src = getActiveStyleSource();
    for (const item of strokeSwatches) {
      item.btn.classList.toggle("is-active", src.stroke === item.value);
    }
    const fillVal = src.fill || "transparent";
    for (const item of fillSwatches) {
      item.btn.classList.toggle("is-active", fillVal === item.value);
    }
    for (const b of fillStyleBtns) b.classList.toggle("is-active", (src.fillStyle || "hachure") === b.dataset.fillStyle);
    for (const b of widthBtns) b.classList.toggle("is-active", Number(b.dataset.strokeWidth) === Number(src.strokeWidth || 2.5));
    for (const b of dashBtns) b.classList.toggle("is-active", (src.strokeStyle || "solid") === b.dataset.strokeStyle);
    for (const b of roughBtns) b.classList.toggle("is-active", Number(b.dataset.roughness) === Number(src.roughness ?? 1));
    for (const b of fontBtns) b.classList.toggle("is-active", (src.fontFamily || "hand") === b.dataset.fontFamily);
    if (opacityInput) opacityInput.value = String(src.opacity ?? 100);
    if (opacityVal) opacityVal.textContent = `${src.opacity ?? 100}%`;

    const hasSel = selectedIds.size > 0;
    const selActions = propPanel?.querySelector("#draw-sel-actions");
    if (selActions) selActions.hidden = !hasSel;
  }

  buildColorPalettes();

  function syncButtons() {
    if (undoBtn) undoBtn.disabled = undoStack.length === 0;
    if (redoBtn) redoBtn.disabled = redoStack.length === 0;
    for (const b of toolBtns) {
      const active = b.dataset.drawTool === tool;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-pressed", active ? "true" : "false");
    }
    if (svgStage) svgStage.dataset.tool = spaceDown ? "hand" : tool;
    if (propPanel) {
      propPanel.hidden = (tool === "hand" || tool === "eraser") && selectedIds.size === 0;
    }
    syncInspector();
  }

  function renderOverlay() {
    if (!overlayG) return;
    overlayG.textContent = "";

    // Marquee seçim dikdörtgeni
    if (action?.kind === "marquee") {
      const x = Math.min(action.x0, action.x1);
      const y = Math.min(action.y0, action.y1);
      const w = Math.abs(action.x1 - action.x0);
      const h = Math.abs(action.y1 - action.y0);
      const r = document.createElementNS(SVG_NS, "rect");
      r.setAttribute("x", String(r1(x)));
      r.setAttribute("y", String(r1(y)));
      r.setAttribute("width", String(r1(w)));
      r.setAttribute("height", String(r1(h)));
      r.classList.add("ex-marquee");
      overlayG.appendChild(r);
    }

    if (!selectedIds.size) return;

    const selEls = elements.filter((e) => selectedIds.has(e.id));
    if (!selEls.length) return;

    if (selEls.length === 1 && (selEls[0].type === "line" || selEls[0].type === "arrow")) {
      const el = selEls[0];
      for (const [handle, hx, hy] of [["p1", el.x1, el.y1], ["p2", el.x2, el.y2]]) {
        const c = document.createElementNS(SVG_NS, "circle");
        c.setAttribute("cx", String(r1(hx)));
        c.setAttribute("cy", String(r1(hy)));
        c.setAttribute("r", String(r1(6 / scale)));
        c.classList.add("ex-handle");
        c.dataset.handle = handle;
        overlayG.appendChild(c);
      }
      return;
    }

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const el of selEls) {
      const b = getBounds(el);
      minX = Math.min(minX, b.x);
      minY = Math.min(minY, b.y);
      maxX = Math.max(maxX, b.x + b.w);
      maxY = Math.max(maxY, b.y + b.h);
    }
    const pad = 6 / scale;
    const bx = minX - pad;
    const by = minY - pad;
    const bw = maxX - minX + pad * 2;
    const bh = maxY - minY + pad * 2;

    const box = document.createElementNS(SVG_NS, "rect");
    box.setAttribute("x", String(r1(bx)));
    box.setAttribute("y", String(r1(by)));
    box.setAttribute("width", String(r1(bw)));
    box.setAttribute("height", String(r1(bh)));
    box.setAttribute("stroke-width", String(r1(1.4 / scale)));
    box.classList.add("ex-sel-box");
    overlayG.appendChild(box);

    if (selEls.length === 1 && ["rect", "diamond", "ellipse"].includes(selEls[0].type)) {
      const hs = 8 / scale;
      const handles = [
        ["nw", bx, by],
        ["ne", bx + bw, by],
        ["se", bx + bw, by + bh],
        ["sw", bx, by + bh],
      ];
      for (const [name, hx, hy] of handles) {
        const h = document.createElementNS(SVG_NS, "rect");
        h.setAttribute("x", String(r1(hx - hs / 2)));
        h.setAttribute("y", String(r1(hy - hs / 2)));
        h.setAttribute("width", String(r1(hs)));
        h.setAttribute("height", String(r1(hs)));
        h.setAttribute("rx", String(r1(2 / scale)));
        h.setAttribute("stroke-width", String(r1(1.4 / scale)));
        h.classList.add("ex-handle", `ex-handle-${name}`);
        h.dataset.handle = name;
        overlayG.appendChild(h);
      }
    }
  }

  function clearActiveLayer() {
    if (activeG) activeG.textContent = "";
  }

  function render({ excludeIds = null } = {}) {
    if (!elementsG) return;
    elementsG.textContent = "";
    for (const el of elements) {
      if (editingTextEl && editingTextEl.id === el.id && el.type === "text") continue;
      if (excludeIds && excludeIds.has(el.id)) continue;
      const node = renderElementSvgNode(el);
      if (eraseMarkedIds.has(el.id)) node.classList.add("is-erase-marked");
      elementsG.appendChild(node);
    }
    if (!excludeIds) clearActiveLayer();
    renderOverlay();
    applyTransform();
    syncButtons();
  }

  function updateActiveDrawNode(el) {
    if (!activeG) {
      render();
      return;
    }
    if (el.type === "freedraw" && activeG.firstChild && activeG.firstChild.dataset?.elId === el.id) {
      const path = activeG.firstChild.querySelector("path");
      if (path) {
        path.setAttribute("d", pointsToSmoothD(el.points || []));
        return;
      }
    }
    activeG.textContent = "";
    activeG.appendChild(renderElementSvgNode(el));
  }

  function elementGeometryChanged(a, b) {
    return (
      a.x !== b.x || a.y !== b.y || a.w !== b.w || a.h !== b.h ||
      a.x1 !== b.x1 || a.y1 !== b.y1 || a.x2 !== b.x2 || a.y2 !== b.y2
    );
  }

  // ---------------------------------------------------------------- Metin Düzenleme (Doğrudan Tuval Üzerinde)

  function openInlineTextEditor(el, { isNew = false } = {}) {
    if (!textEditor) return;
    commitInlineTextEditor();
    editingTextEl = el;
    editingTextEl._isNew = isNew;
    const isShape = el.type !== "text";
    const b = getBounds(el);
    const wrapRect = stageWrap.getBoundingClientRect();
    const pos = worldToScreen(isShape ? b.x + 8 : el.x, isShape ? b.y + 8 : el.y);

    textEditor.hidden = false;
    textEditor.value = el.text || "";
    textEditor.style.left = `${Math.round(pos.x - wrapRect.left)}px`;
    textEditor.style.top = `${Math.round(pos.y - wrapRect.top)}px`;
    textEditor.style.width = isShape ? `${Math.max(80, Math.round((b.w - 16) * scale))}px` : "240px";
    textEditor.style.height = isShape ? `${Math.max(40, Math.round((b.h - 16) * scale))}px` : "auto";
    textEditor.style.textAlign = isShape ? "center" : "left";
    textEditor.style.fontFamily = FONT_FAMILIES[el.fontFamily || style.fontFamily || "hand"];
    textEditor.style.fontSize = `${Math.round((el.fontSize || (isShape ? 20 : 24)) * scale)}px`;
    textEditor.style.color = el.stroke || style.stroke;

    render();
    requestAnimationFrame(() => {
      textEditor.focus();
      textEditor.select();
    });
  }

  function commitInlineTextEditor() {
    if (!editingTextEl || !textEditor || textEditor.hidden) return;
    const el = editingTextEl;
    const val = textEditor.value;
    const isNew = el._isNew;
    delete el._isNew;
    editingTextEl = null;
    textEditor.hidden = true;

    if (el.type === "text") {
      if (!val.trim()) {
        elements = elements.filter((x) => x.id !== el.id);
        selectedIds.delete(el.id);
      } else {
        if (!isNew) pushUndo();
        el.text = val;
        selectedIds = new Set([el.id]);
      }
    } else {
      if (val !== (el.text || "")) {
        pushUndo();
        el.text = val;
      }
    }
    render();
  }

  textEditor?.addEventListener("blur", commitInlineTextEditor);
  textEditor?.addEventListener("keydown", (e) => {
    if (e.key === "Escape" || ((e.ctrlKey || e.metaKey) && e.key === "Enter")) {
      e.preventDefault();
      e.stopPropagation();
      commitInlineTextEditor();
    }
  });

  // ---------------------------------------------------------------- Pointer Etkileşimleri

  function hitTopElement(wx, wy) {
    const tol = 10 / scale;
    for (let i = elements.length - 1; i >= 0; i -= 1) {
      if (hitTestElement(elements[i], wx, wy, tol)) return elements[i];
    }
    return null;
  }

  function moveElement(el, dx, dy) {
    if (el.type === "line" || el.type === "arrow") {
      el.x1 += dx; el.y1 += dy; el.x2 += dx; el.y2 += dy;
    } else if (el.type === "freedraw") {
      el.points = (el.points || []).map(([px, py]) => [r1(px + dx), r1(py + dy)]);
    } else {
      el.x += dx; el.y += dy;
    }
  }

  svgStage?.addEventListener("pointerdown", (e) => {
    if (e.button === 1 || (e.button === 0 && (tool === "hand" || spaceDown))) {
      e.preventDefault();
      commitInlineTextEditor();
      svgStage.setPointerCapture(e.pointerId);
      action = { kind: "pan", pointerId: e.pointerId, sx: e.clientX, sy: e.clientY, origTx: tx, origTy: ty };
      return;
    }
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();
    commitInlineTextEditor();

    const handleName = e.target?.dataset?.handle;
    const pt = screenToWorld(e.clientX, e.clientY);

    // Boyutlandırma / uç nokta tutamacı
    if (handleName && selectedIds.size === 1) {
      const target = elements.find((x) => selectedIds.has(x.id));
      if (target) {
        svgStage.setPointerCapture(e.pointerId);
        const orig = clone(target);
        action = {
          kind: "resize",
          pointerId: e.pointerId,
          handle: handleName,
          el: target,
          orig,
          start: pt,
          undoSnapshot: clone(elements),
          undoPushed: false,
          activeIds: new Set([target.id]),
        };
        if (activeG) {
          render({ excludeIds: action.activeIds });
          updateActiveDrawNode(target);
        }
        return;
      }
    }

    if (tool === "select") {
      const hit = hitTopElement(pt.x, pt.y);
      if (hit) {
        if (e.shiftKey) {
          if (selectedIds.has(hit.id)) selectedIds.delete(hit.id);
          else selectedIds.add(hit.id);
          render();
          return;
        }
        if (!selectedIds.has(hit.id)) selectedIds = new Set([hit.id]);
        svgStage.setPointerCapture(e.pointerId);
        const originals = new Map();
        for (const el of elements) {
          if (selectedIds.has(el.id)) originals.set(el.id, clone(el));
        }
        action = { kind: "move", pointerId: e.pointerId, start: pt, originals, moved: false };
        render();
      } else {
        selectedIds.clear();
        svgStage.setPointerCapture(e.pointerId);
        action = { kind: "marquee", pointerId: e.pointerId, x0: pt.x, y0: pt.y, x1: pt.x, y1: pt.y };
        render();
      }
      return;
    }

    if (tool === "eraser") {
      svgStage.setPointerCapture(e.pointerId);
      eraseMarkedIds.clear();
      const hit = hitTopElement(pt.x, pt.y);
      if (hit) eraseMarkedIds.add(hit.id);
      action = { kind: "erase", pointerId: e.pointerId };
      render();
      return;
    }

    if (tool === "text") {
      pushUndo();
      const newEl = {
        id: uid(),
        seed: randSeed(),
        type: "text",
        x: r1(pt.x),
        y: r1(pt.y - 12),
        text: "",
        stroke: style.stroke,
        fontFamily: style.fontFamily,
        fontSize: style.fontSize || 24,
        opacity: style.opacity,
      };
      elements.push(newEl);
      selectedIds = new Set([newEl.id]);
      tool = "select";
      openInlineTextEditor(newEl, { isNew: true });
      return;
    }

    // Yeni şekil / ok / çizgi / serbest çizim oluştur
    svgStage.setPointerCapture(e.pointerId);
    pushUndo();
    const pressure = e.pointerType === "pen" && e.pressure > 0 ? (0.65 + e.pressure * 0.7) : 1;
    const base = {
      id: uid(),
      seed: randSeed(),
      stroke: style.stroke,
      fill: style.fill,
      fillStyle: style.fillStyle,
      strokeWidth: tool === "freedraw" ? r1(Math.max(1.2, style.strokeWidth * pressure)) : style.strokeWidth,
      strokeStyle: style.strokeStyle,
      roughness: style.roughness,
      fontFamily: style.fontFamily,
      fontSize: 20,
      opacity: style.opacity,
    };
    let el;
    if (tool === "freedraw") {
      el = { ...base, type: "freedraw", points: [[r1(pt.x), r1(pt.y)]] };
    } else if (tool === "line" || tool === "arrow") {
      el = { ...base, type: tool, x1: r1(pt.x), y1: r1(pt.y), x2: r1(pt.x), y2: r1(pt.y) };
    } else {
      el = { ...base, type: tool, x: r1(pt.x), y: r1(pt.y), w: 2, h: 2, text: "" };
    }
    elements.push(el);
    selectedIds = new Set([el.id]);
    action = { kind: "draw", pointerId: e.pointerId, el, start: pt, activeIds: new Set([el.id]) };
    if (activeG) {
      render({ excludeIds: action.activeIds });
      updateActiveDrawNode(el);
    } else {
      render();
    }
  });

  svgStage?.addEventListener("pointermove", (e) => {
    if (!action || action.pointerId !== e.pointerId) return;
    e.preventDefault();
    if (action.kind === "pan") {
      tx = action.origTx + (e.clientX - action.sx);
      ty = action.origTy + (e.clientY - action.sy);
      applyTransform();
      return;
    }
    const pt = screenToWorld(e.clientX, e.clientY);

    if (action.kind === "move") {
      const dx = pt.x - action.start.x;
      const dy = pt.y - action.start.y;
      if (!action.moved && Math.hypot(dx, dy) > 2 / scale) {
        pushUndo();
        action.moved = true;
        if (activeG) {
          const activeIds = new Set(action.originals.keys());
          render({ excludeIds: activeIds });
          const wrap = document.createElementNS(SVG_NS, "g");
          for (const el of elements) {
            const orig = action.originals.get(el.id);
            if (!orig) continue;
            wrap.appendChild(renderElementSvgNode(orig));
          }
          activeG.textContent = "";
          activeG.appendChild(wrap);
          action.activeWrap = wrap;
        }
      }
      if (action.moved) {
        for (const el of elements) {
          const orig = action.originals.get(el.id);
          if (!orig) continue;
          if (el.type === "line" || el.type === "arrow") {
            el.x1 = orig.x1 + dx; el.y1 = orig.y1 + dy;
            el.x2 = orig.x2 + dx; el.y2 = orig.y2 + dy;
          } else if (el.type === "freedraw") {
            el.points = (orig.points || []).map(([px, py]) => [r1(px + dx), r1(py + dy)]);
          } else {
            el.x = orig.x + dx; el.y = orig.y + dy;
          }
        }
        if (action.activeWrap) {
          action.activeWrap.setAttribute("transform", `translate(${r1(dx)}, ${r1(dy)})`);
          renderOverlay();
        } else {
          render();
        }
      }
      return;
    }

    if (action.kind === "resize") {
      const { el, orig, handle } = action;
      if (handle === "p1") {
        el.x1 = r1(pt.x); el.y1 = r1(pt.y);
      } else if (handle === "p2") {
        el.x2 = r1(pt.x); el.y2 = r1(pt.y);
      } else {
        let x1 = orig.x, y1 = orig.y, x2 = orig.x + orig.w, y2 = orig.y + orig.h;
        if (handle.includes("w")) x1 = pt.x;
        if (handle.includes("e")) x2 = pt.x;
        if (handle.includes("n")) y1 = pt.y;
        if (handle.includes("s")) y2 = pt.y;
        el.x = r1(Math.min(x1, x2));
        el.y = r1(Math.min(y1, y2));
        el.w = r1(Math.max(12, Math.abs(x2 - x1)));
        el.h = r1(Math.max(12, Math.abs(y2 - y1)));
      }
      if (!action.undoPushed && elementGeometryChanged(el, orig)) {
        undoStack.push(action.undoSnapshot);
        if (undoStack.length > 80) undoStack.shift();
        redoStack = [];
        action.undoPushed = true;
      }
      if (activeG) {
        updateActiveDrawNode(el);
        renderOverlay();
      } else {
        render();
      }
      return;
    }

    if (action.kind === "marquee") {
      action.x1 = pt.x;
      action.y1 = pt.y;
      const box = {
        x: Math.min(action.x0, action.x1),
        y: Math.min(action.y0, action.y1),
        w: Math.abs(action.x1 - action.x0),
        h: Math.abs(action.y1 - action.y0),
      };
      selectedIds.clear();
      for (const el of elements) {
        if (rectsIntersect(box, getBounds(el))) selectedIds.add(el.id);
      }
      renderOverlay();
      syncButtons();
      return;
    }

    if (action.kind === "erase") {
      const hit = hitTopElement(pt.x, pt.y);
      if (hit && !eraseMarkedIds.has(hit.id)) {
        eraseMarkedIds.add(hit.id);
        render();
      }
      return;
    }

    if (action.kind === "draw") {
      const el = action.el;
      if (el.type === "freedraw") {
        const last = el.points[el.points.length - 1];
        if (Math.hypot(pt.x - last[0], pt.y - last[1]) < 1.5 / scale) return;
        el.points.push([r1(pt.x), r1(pt.y)]);
      } else if (el.type === "line" || el.type === "arrow") {
        let tx2 = pt.x, ty2 = pt.y;
        if (e.shiftKey) {
          const dx = tx2 - el.x1, dy = ty2 - el.y1;
          const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
          const d = Math.hypot(dx, dy);
          tx2 = el.x1 + Math.cos(ang) * d;
          ty2 = el.y1 + Math.sin(ang) * d;
        }
        el.x2 = r1(tx2);
        el.y2 = r1(ty2);
      } else {
        let w = pt.x - action.start.x;
        let h = pt.y - action.start.y;
        if (e.shiftKey) {
          const m = Math.max(Math.abs(w), Math.abs(h));
          w = Math.sign(w || 1) * m;
          h = Math.sign(h || 1) * m;
        }
        el.x = r1(w >= 0 ? action.start.x : action.start.x + w);
        el.y = r1(h >= 0 ? action.start.y : action.start.y + h);
        el.w = r1(Math.max(4, Math.abs(w)));
        el.h = r1(Math.max(4, Math.abs(h)));
      }
      if (activeG) {
        updateActiveDrawNode(el);
        if (el.type !== "freedraw") renderOverlay();
      } else {
        render();
      }
    }
  });

  function finishPointer(e) {
    if (!action || action.pointerId !== e.pointerId) return;
    try { svgStage.releasePointerCapture(e.pointerId); } catch (_) { /* yoksay */ }
    const done = action;
    action = null;
    clearActiveLayer();

    if (done.kind === "erase") {
      if (eraseMarkedIds.size > 0) {
        pushUndo();
        elements = elements.filter((el) => !eraseMarkedIds.has(el.id));
        for (const id of eraseMarkedIds) selectedIds.delete(id);
        eraseMarkedIds.clear();
      }
      render();
      return;
    }
    if (done.kind === "move") {
      render();
      return;
    }
    if (done.kind === "resize") {
      if (done.undoPushed && !elementGeometryChanged(done.el, done.orig)) {
        undoStack.pop();
      }
      render();
      return;
    }
    if (done.kind === "draw") {
      const el = normalizeElement(done.el);
      if (el.type === "freedraw" && Array.isArray(el.points) && el.points.length > 2) {
        el.points = simplifyPointsRDP(el.points, 0.75).map(([px, py]) => [r1(px), r1(py)]);
      }
      const b = getBounds(el);
      if (el.type !== "freedraw" && b.w < 4 && b.h < 4) {
        elements = elements.filter((x) => x.id !== el.id);
        selectedIds.clear();
        undoStack.pop();
      } else if (el.type !== "freedraw") {
        // Şekil çizimi bitince Excalidraw gibi Seç aracına geç (serbest kalemde çizmeye devam et)
        tool = "select";
      }
      render();
      return;
    }
    if (done.kind === "marquee") {
      renderOverlay();
      syncButtons();
    }
  }

  svgStage?.addEventListener("pointerup", finishPointer);
  svgStage?.addEventListener("pointercancel", finishPointer);

  // Çift tıklama: metin veya şekil içi etiket yaz!
  svgStage?.addEventListener("dblclick", (e) => {
    const pt = screenToWorld(e.clientX, e.clientY);
    const hit = hitTopElement(pt.x, pt.y);
    if (hit && (hit.type === "text" || hit.type === "rect" || hit.type === "diamond" || hit.type === "ellipse")) {
      selectedIds = new Set([hit.id]);
      openInlineTextEditor(hit, { isNew: false });
    } else if (!hit) {
      pushUndo();
      const newEl = {
        id: uid(),
        seed: randSeed(),
        type: "text",
        x: r1(pt.x),
        y: r1(pt.y - 12),
        text: "",
        stroke: style.stroke,
        fontFamily: style.fontFamily,
        fontSize: style.fontSize || 24,
        opacity: style.opacity,
      };
      elements.push(newEl);
      selectedIds = new Set([newEl.id]);
      openInlineTextEditor(newEl, { isNew: true });
    }
  });

  // Tekerlek ile imlece doğru yakınlaştır/uzaklaştır
  stageWrap?.addEventListener("wheel", (e) => {
    e.preventDefault();
    const rect = svgStage.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    const next = Math.max(0.2, Math.min(4, scale * factor));
    const ratio = next / scale;
    tx = mx - (mx - tx) * ratio;
    ty = my - (my - ty) * ratio;
    scale = next;
    applyTransform();
    renderOverlay();
  }, { passive: false });

  // ---------------------------------------------------------------- Araçlar & Aksiyonlar

  for (const b of toolBtns) {
    b.addEventListener("click", () => {
      commitInlineTextEditor();
      tool = b.dataset.drawTool || "select";
      if (tool !== "select") selectedIds.clear();
      render();
    });
  }

  for (const b of fillStyleBtns) b.addEventListener("click", () => applyStyleToSelection({ fillStyle: b.dataset.fillStyle }));
  for (const b of widthBtns) b.addEventListener("click", () => applyStyleToSelection({ strokeWidth: Number(b.dataset.strokeWidth) }));
  for (const b of dashBtns) b.addEventListener("click", () => applyStyleToSelection({ strokeStyle: b.dataset.strokeStyle }));
  for (const b of roughBtns) b.addEventListener("click", () => applyStyleToSelection({ roughness: Number(b.dataset.roughness) }));
  for (const b of fontBtns) b.addEventListener("click", () => applyStyleToSelection({ fontFamily: b.dataset.fontFamily }));

  let opacityDrag = null; // { snapshot, startValue, pushed }
  function startOpacityDrag() {
    if (selectedIds.size > 0 && !opacityDrag) {
      opacityDrag = {
        snapshot: clone(elements),
        startValue: Number(opacityInput.value),
        pushed: false,
      };
    }
  }
  function finishOpacityDrag() {
    if (!opacityDrag) return;
    const endValue = Number(opacityInput.value);
    if (opacityDrag.pushed && endValue === opacityDrag.startValue) {
      undoStack.pop();
      syncButtons();
    }
    opacityDrag = null;
  }
  opacityInput?.addEventListener("pointerdown", startOpacityDrag);
  opacityInput?.addEventListener("focus", startOpacityDrag);
  opacityInput?.addEventListener("input", () => {
    const v = Number(opacityInput.value);
    if (opacityVal) opacityVal.textContent = `${v}%`;
    style.opacity = v;
    if (selectedIds.size > 0) {
      if (opacityDrag && !opacityDrag.pushed && v !== opacityDrag.startValue) {
        undoStack.push(opacityDrag.snapshot);
        if (undoStack.length > 80) undoStack.shift();
        redoStack = [];
        opacityDrag.pushed = true;
        if (undoBtn) undoBtn.disabled = undoStack.length === 0;
        if (redoBtn) redoBtn.disabled = redoStack.length === 0;
      }
      for (const el of elements) if (selectedIds.has(el.id)) el.opacity = v;
      render();
    }
  });
  opacityInput?.addEventListener("change", finishOpacityDrag);
  opacityInput?.addEventListener("pointerup", finishOpacityDrag);
  opacityInput?.addEventListener("pointercancel", finishOpacityDrag);
  opacityInput?.addEventListener("blur", finishOpacityDrag);

  layerFrontBtn?.addEventListener("click", () => {
    if (!selectedIds.size) return;
    pushUndo();
    const stay = elements.filter((e) => !selectedIds.has(e.id));
    const move = elements.filter((e) => selectedIds.has(e.id));
    elements = [...stay, ...move];
    render();
  });

  layerBackBtn?.addEventListener("click", () => {
    if (!selectedIds.size) return;
    pushUndo();
    const stay = elements.filter((e) => !selectedIds.has(e.id));
    const move = elements.filter((e) => selectedIds.has(e.id));
    elements = [...move, ...stay];
    render();
  });

  function duplicateSelection() {
    if (!selectedIds.size) return;
    pushUndo();
    const nextSel = new Set();
    const copies = [];
    for (const el of elements) {
      if (!selectedIds.has(el.id)) continue;
      const copy = clone(el);
      copy.id = uid();
      copy.seed = randSeed();
      moveElement(copy, 24, 24);
      copies.push(copy);
      nextSel.add(copy.id);
    }
    elements.push(...copies);
    selectedIds = nextSel;
    render();
  }

  function deleteSelection() {
    if (!selectedIds.size) return false;
    pushUndo();
    elements = elements.filter((e) => !selectedIds.has(e.id));
    selectedIds.clear();
    render();
    return true;
  }

  dupBtn?.addEventListener("click", duplicateSelection);
  delBtn?.addEventListener("click", deleteSelection);

  bgBtn?.addEventListener("click", () => {
    const hasCustom = document.documentElement.classList.contains("has-custom-bg");
    const pool = hasCustom ? BACKGROUNDS : BACKGROUNDS.filter((b) => !b.custom);
    const idx = pool.findIndex((b) => b.id === bgId);
    const next = pool[(idx + 1) % pool.length];
    bgId = next.id;
    const dark = next.custom ? isThemeDark() : next.dark;
    if (dark && style.stroke === "#1e1e1e") style.stroke = "#f8fafc";
    else if (!dark && style.stroke === "#f8fafc") style.stroke = "#1e1e1e";
    applyTransform();
    syncInspector();
  });

  function undo() {
    if (!undoStack.length) return;
    redoStack.push(clone(elements));
    elements = undoStack.pop();
    selectedIds.clear();
    render();
  }

  function redo() {
    if (!redoStack.length) return;
    undoStack.push(clone(elements));
    elements = redoStack.pop();
    selectedIds.clear();
    render();
  }

  undoBtn?.addEventListener("click", undo);
  redoBtn?.addEventListener("click", redo);

  clearBtn?.addEventListener("click", () => {
    if (!elements.length) return;
    pushUndo();
    elements = [];
    selectedIds.clear();
    render();
  });

  function fitView() {
    if (!svgStage) return;
    const rect = svgStage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    if (!elements.length) {
      scale = 1;
      tx = Math.round(rect.width / 2);
      ty = Math.round(rect.height / 2);
      applyTransform();
      renderOverlay();
      return;
    }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const el of elements) {
      const b = getBounds(el);
      minX = Math.min(minX, b.x);
      minY = Math.min(minY, b.y);
      maxX = Math.max(maxX, b.x + b.w);
      maxY = Math.max(maxY, b.y + b.h);
    }
    const pad = 70;
    const bw = Math.max(120, maxX - minX);
    const bh = Math.max(80, maxY - minY);
    scale = Math.min(1.4, Math.max(0.25, Math.min((rect.width - pad * 2) / bw, (rect.height - pad * 2) / bh)));
    tx = Math.round((rect.width - bw * scale) / 2 - minX * scale);
    ty = Math.round((rect.height - bh * scale) / 2 - minY * scale);
    applyTransform();
    renderOverlay();
  }

  fitBtn?.addEventListener("click", fitView);
  zoomInBtn?.addEventListener("click", () => {
    scale = Math.min(4, r1(scale * 1.15 * 10) / 10);
    applyTransform();
    renderOverlay();
  });
  zoomOutBtn?.addEventListener("click", () => {
    scale = Math.max(0.2, r1((scale / 1.15) * 10) / 10);
    applyTransform();
    renderOverlay();
  });

  transparentBtn?.addEventListener("click", () => {
    transparentExport = !transparentExport;
    applyTransform();
  });

  // Dışa aktarma (SVG / PNG)
  exportSvgBtn?.addEventListener("click", () => {
    commitInlineTextEditor();
    if (!elements.length) { onToast?.("Dışa aktarılacak çizim yok.", "error"); return; }
    const svgText = serializeDrawingSvg({ elements, bgId, transparent: transparentExport, darkFallback: isThemeDark() });
    const blob = new Blob([svgText], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `murekkep-cizim-${Date.now()}.svg`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  const propsToggleBtn = modalEl.querySelector("#draw-props-toggle");
  propsToggleBtn?.addEventListener("click", () => {
    if (!propPanel) return;
    const isOpen = propPanel.classList.toggle("is-mobile-open");
    propsToggleBtn.setAttribute("aria-expanded", isOpen ? "true" : "false");
    propsToggleBtn.classList.toggle("is-active", isOpen);
  });

  exportPngBtn?.addEventListener("click", async () => {
    commitInlineTextEditor();
    if (!elements.length) { onToast?.("Dışa aktarılacak çizim yok.", "error"); return; }
    try {
      if (typeof document.fonts?.load === "function") {
        await document.fonts.load("600 24px Caveat");
      }
    } catch (_) { /* font yüklenemezse mevcut yedek fontla devam et */ }
    const svgText = serializeDrawingSvg({ elements, bgId, transparent: transparentExport, darkFallback: isThemeDark() });
    const blob = new Blob([svgText], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      const ratio = 2;
      c.width = Math.max(200, img.width * ratio);
      c.height = Math.max(150, img.height * ratio);
      const ctx = c.getContext("2d");
      ctx.scale(ratio, ratio);
      ctx.drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      c.toBlob((png) => {
        if (!png) return;
        const pu = URL.createObjectURL(png);
        const a = document.createElement("a");
        a.href = pu;
        a.download = `murekkep-cizim-${Date.now()}.png`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(pu), 1000);
      }, "image/png");
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      onToast?.("PNG oluşturulamadı.", "error");
    };
    img.src = url;
  });

  function close() {
    commitInlineTextEditor();
    modalEl.hidden = true;
    context = null;
    action = null;
    spaceDown = false;
  }

  async function saveDrawing() {
    commitInlineTextEditor();
    if (saving || !context) return;
    if (!elements.length) {
      onToast?.("Kaydetmeden önce tuvale bir şeyler çizin.", "error");
      return;
    }
    saving = true;
    saveBtn.disabled = true;
    const prevText = saveBtn.textContent;
    saveBtn.textContent = "Kaydediliyor…";
    try {
      const svgText = serializeDrawingSvg({ elements, bgId, transparent: transparentExport, darkFallback: isThemeDark() });
      await onSave?.({ svgText, context });
      close();
    } catch (err) {
      onToast?.(`Çizim kaydedilemedi: ${err.message}`, "error");
    } finally {
      saving = false;
      saveBtn.disabled = false;
      saveBtn.textContent = prevText;
    }
  }

  cancelBtn?.addEventListener("click", close);
  saveBtn?.addEventListener("click", saveDrawing);

  // Klavye kısayolları (Excalidraw birebir: 1-9/0, V/H/R/D/O/A/L/P/T/E, Space pan, Ctrl+D, Ctrl+Z, Ctrl+S)
  const KEY_TOOLS = {
    "1": "select", v: "select",
    "2": "hand", h: "hand",
    "3": "rect", r: "rect",
    "4": "diamond", d: "diamond",
    "5": "ellipse", o: "ellipse",
    "6": "arrow", a: "arrow",
    "7": "line", l: "line",
    "8": "freedraw", p: "freedraw",
    "9": "text", t: "text",
    "0": "eraser", e: "eraser",
  };

  window.addEventListener("keydown", (e) => {
    if (modalEl.hidden) return;
    if (document.activeElement === textEditor || e.target?.tagName === "INPUT" || e.target?.tagName === "TEXTAREA") {
      return;
    }
    if (e.code === "Space" && !e.repeat) {
      e.preventDefault();
      spaceDown = true;
      syncButtons();
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === "s") {
      e.preventDefault();
      e.stopPropagation();
      void saveDrawing();
      return;
    }
    if (mod && k === "z" && !e.shiftKey) {
      e.preventDefault(); e.stopPropagation(); undo(); return;
    }
    if (mod && (k === "y" || (k === "z" && e.shiftKey))) {
      e.preventDefault(); e.stopPropagation(); redo(); return;
    }
    if (mod && k === "d") {
      e.preventDefault(); e.stopPropagation(); duplicateSelection(); return;
    }
    if (mod && k === "a") {
      e.preventDefault(); e.stopPropagation();
      selectedIds = new Set(elements.map((x) => x.id));
      tool = "select";
      render();
      return;
    }
    if (e.key === "Delete" || e.key === "Backspace") {
      if (deleteSelection()) { e.preventDefault(); e.stopPropagation(); }
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (selectedIds.size > 0) {
        selectedIds.clear();
        render();
      } else {
        close();
      }
      return;
    }
    if (!mod && !e.altKey && KEY_TOOLS[k]) {
      e.preventDefault();
      tool = KEY_TOOLS[k];
      if (tool !== "select") selectedIds.clear();
      render();
    }
  });

  window.addEventListener("keyup", (e) => {
    if (e.code === "Space" && spaceDown) {
      spaceDown = false;
      syncButtons();
    }
  });

  function openNew({ afterBlockId = null } = {}) {
    context = { mode: "new", assetName: null, afterBlockId, blockId: null };
    elements = [];
    selectedIds.clear();
    eraseMarkedIds.clear();
    undoStack = [];
    redoStack = [];
    tool = "freedraw";
    const dark = isThemeDark();
    const hasCustom = document.documentElement.classList.contains("has-custom-bg");
    bgId = hasCustom ? "custom" : (dark ? "dark-grid" : "dots");
    transparentExport = hasCustom;
    style.stroke = dark ? "#f8fafc" : "#1e1e1e";
    style.fill = "transparent";
    style.strokeWidth = 2.5;
    style.roughness = 1;
    style.opacity = 100;
    if (titleEl) titleEl.textContent = "Çizim Tahtası";
    modalEl.hidden = false;
    render();
    requestAnimationFrame(fitView);
  }

  async function openEdit({ assetName, blockId = null } = {}) {
    if (!assetName) return;
    try {
      const res = await fetch(`/api/assets/${encodeURIComponent(assetName)}?v=${Date.now()}`, { cache: "no-store" });
      if (!res.ok) throw new Error("Çizim dosyası okunamadı");
      const text = await res.text();
      const parsed = parseDrawingSvg(text);
      if (!parsed) {
        onToast?.("Bu SVG dosyası düzenlenebilir Mürekkep çizim verisi içermiyor.", "error");
        return;
      }
      context = { mode: "edit", assetName, afterBlockId: null, blockId };
      elements = parsed.elements;
      bgId = parsed.bgId || "dots";
      transparentExport = typeof parsed.transparent === "boolean" ? parsed.transparent : bgId === "custom";
      const bg = BACKGROUNDS.find((b) => b.id === bgId) || BACKGROUNDS[1];
      const dark = bg.custom ? isThemeDark() : bg.dark;
      style.stroke = dark ? "#f8fafc" : "#1e1e1e";
      selectedIds.clear();
      eraseMarkedIds.clear();
      undoStack = [];
      redoStack = [];
      tool = "select";
      if (titleEl) titleEl.textContent = `Çizim Tahtası · ${assetName}`;
      modalEl.hidden = false;
      render();
      requestAnimationFrame(fitView);
    } catch (err) {
      onToast?.(`Çizim açılamadı: ${err.message}`, "error");
    }
  }

  return {
    openNew,
    openEdit,
    close,
    isOpen: () => !modalEl.hidden,
  };
}

// ---------------------------------------------------------------- Not Üstü Doğrudan Çizim Katmanı

const INK_COLORS = [
  { id: "red", value: "#e03131", label: "Kırmızı" },
  { id: "amber", value: "#f59e0b", label: "Sarı / Fosforlu" },
  { id: "sky", value: "#38bdf8", label: "Mavi" },
  { id: "emerald", value: "#10b981", label: "Yeşil" },
  { id: "violet", value: "#a78bfa", label: "Mor" },
  { id: "white", value: "#f8fafc", label: "Beyaz" },
  { id: "ink", value: "#1e1e1e", label: "Siyah" },
];

function renderInkStrokeNode(st, scaleX = 1) {
  const rng = mulberry32(st.seed || 1);
  const g = document.createElementNS(SVG_NS, "g");
  g.dataset.inkId = st.id;
  const op = Math.max(0.1, Math.min(1, (st.opacity ?? (st.tool === "highlighter" ? 36 : 100)) / 100));
  if (op < 1) g.setAttribute("opacity", String(r1(op)));

  const sw = st.tool === "highlighter" ? Math.max(14, (st.width || 3) * 4.2) : (st.width || 3);
  const rough = st.roughness ?? 1;
  const p = document.createElementNS(SVG_NS, "path");
  let d = "";

  if (st.tool === "pen" || st.tool === "highlighter") {
    const pts = (st.points || []).map(([x, y]) => [x * scaleX, y]);
    d = pointsToSmoothD(pts);
  } else if (st.tool === "line") {
    d = roughSegmentD(st.x1 * scaleX, st.y1, st.x2 * scaleX, st.y2, rough, rng);
  } else if (st.tool === "arrow") {
    d = buildArrowD(st.x1 * scaleX, st.y1, st.x2 * scaleX, st.y2, rough, sw, rng);
  } else if (st.tool === "rect") {
    const x = Math.min(st.x1, st.x2) * scaleX;
    const y = Math.min(st.y1, st.y2);
    const w = Math.abs(st.x2 - st.x1) * scaleX;
    const h = Math.abs(st.y2 - st.y1);
    d = roughRectD(x, y, w, h, rough, rng);
  } else if (st.tool === "ellipse") {
    const x = Math.min(st.x1, st.x2) * scaleX;
    const y = Math.min(st.y1, st.y2);
    const w = Math.abs(st.x2 - st.x1) * scaleX;
    const h = Math.abs(st.y2 - st.y1);
    d = roughEllipseD(x, y, w, h, rough, rng);
  }
  p.setAttribute("d", d);
  p.setAttribute("fill", "none");
  p.setAttribute("stroke", st.color || "#e03131");
  p.setAttribute("stroke-width", String(r1(sw)));
  p.setAttribute("stroke-linecap", "round");
  p.setAttribute("stroke-linejoin", "round");
  g.appendChild(p);
  return g;
}

function hitTestInkStroke(st, x, y, tol = 14) {
  const r = tol + (st.width || 3);
  if (st.tool === "pen" || st.tool === "highlighter") {
    const pts = st.points || [];
    if (!pts.length) return false;
    if (pts.length === 1) return Math.hypot(x - pts[0][0], y - pts[0][1]) <= r;
    for (let i = 1; i < pts.length; i += 1) {
      if (distToSeg(x, y, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]) <= r) return true;
    }
    return false;
  }
  if (st.tool === "line" || st.tool === "arrow") {
    return distToSeg(x, y, st.x1, st.y1, st.x2, st.y2) <= r;
  }
  const minX = Math.min(st.x1, st.x2);
  const maxX = Math.max(st.x1, st.x2);
  const minY = Math.min(st.y1, st.y2);
  const maxY = Math.max(st.y1, st.y2);
  if (st.tool === "rect") {
    return (
      distToSeg(x, y, minX, minY, maxX, minY) <= r ||
      distToSeg(x, y, maxX, minY, maxX, maxY) <= r ||
      distToSeg(x, y, maxX, maxY, minX, maxY) <= r ||
      distToSeg(x, y, minX, maxY, minX, minY) <= r
    );
  }
  if (st.tool === "ellipse") {
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    const rx = Math.max(1, (maxX - minX) / 2), ry = Math.max(1, (maxY - minY) / 2);
    return Math.abs(Math.hypot((x - cx) / rx, (y - cy) / ry) - 1) * Math.min(rx, ry) <= r;
  }
  return false;
}

export function createNoteInkOverlay({ scrollEl, pageEl, svgEl, barEl, toggleBtn, onChange }) {
  if (!pageEl || !svgEl || !barEl) return null;
  const hostEl = scrollEl || pageEl;

  const toolBtns = [...barEl.querySelectorAll("[data-ink-tool]")];
  const colorWrap = barEl.querySelector("#ink-colors");
  const widthBtns = [...barEl.querySelectorAll("[data-ink-width]")];
  const roughBtn = barEl.querySelector("#ink-rough-btn");
  const undoBtn = barEl.querySelector("#ink-undo-btn");
  const redoBtn = barEl.querySelector("#ink-redo-btn");
  const visBtn = barEl.querySelector("#ink-vis-btn");
  const clearBtn = barEl.querySelector("#ink-clear-btn");
  const doneBtn = barEl.querySelector("#ink-done-btn");

  let active = false;
  let visible = true;
  let strokes = [];
  let refWidth = 720;
  let undoStack = [];
  let redoStack = [];
  let tool = "pen"; // pen | highlighter | arrow | rect | ellipse | line | eraser
  let color = "#e03131";
  let width = 3;
  let roughness = 1;
  let drawing = null; // { pointerId, stroke, el }
  let erasing = false;
  let erasePushed = false;

  const clone = (x) => JSON.parse(JSON.stringify(x));

  function currentScaleX() {
    const w = pageEl.clientWidth || refWidth || 720;
    return w / (refWidth || 720);
  }

  function getOrigin() {
    if (!scrollEl) return { ox: 0, oy: 0 };
    const sr = scrollEl.getBoundingClientRect();
    const pr = pageEl.getBoundingClientRect();
    return {
      ox: Math.round(pr.left - sr.left + scrollEl.scrollLeft),
      oy: Math.round(pr.top - sr.top + scrollEl.scrollTop),
    };
  }

  function syncSize() {
    const w = Math.max(hostEl.clientWidth || 720, hostEl.scrollWidth || 720);
    const h = Math.max(hostEl.clientHeight || 600, hostEl.scrollHeight || 600);
    svgEl.setAttribute("width", String(w));
    svgEl.setAttribute("height", String(h));
    svgEl.setAttribute("viewBox", `0 0 ${w} ${h}`);
  }

  function render() {
    syncSize();
    svgEl.textContent = "";
    svgEl.hidden = !visible && !active;
    svgEl.classList.toggle("is-dimmed", !visible && active);
    if (visible) {
      const sx = currentScaleX();
      const { ox, oy } = getOrigin();
      const layer = document.createElementNS(SVG_NS, "g");
      layer.setAttribute("transform", `translate(${ox}, ${oy})`);
      for (const st of strokes) {
        layer.appendChild(renderInkStrokeNode(st, sx));
      }
      if (drawing?.stroke) {
        drawing.sx = sx;
        drawing.layer = layer;
        drawing.el = renderInkStrokeNode(drawing.stroke, sx);
        layer.appendChild(drawing.el);
      }
      svgEl.appendChild(layer);
    }
    syncUi();
  }

  function updateActiveInkNode() {
    if (!drawing?.stroke || !drawing.layer) return;
    const st = drawing.stroke;
    const sx = drawing.sx || currentScaleX();
    if ((st.tool === "pen" || st.tool === "highlighter") && drawing.el) {
      const path = drawing.el.querySelector("path");
      if (path) {
        const pts = (st.points || []).map(([x, y]) => [x * sx, y]);
        path.setAttribute("d", pointsToSmoothD(pts));
        return;
      }
    }
    const nextNode = renderInkStrokeNode(st, sx);
    if (drawing.el && drawing.el.parentNode === drawing.layer) {
      drawing.layer.replaceChild(nextNode, drawing.el);
    } else {
      drawing.layer.appendChild(nextNode);
    }
    drawing.el = nextNode;
  }

  function pushUndo() {
    undoStack.push(clone(strokes));
    if (undoStack.length > 60) undoStack.shift();
    redoStack = [];
  }

  function notify() {
    onChange?.({ refWidth, strokes: clone(strokes) });
  }

  function syncUi() {
    hostEl.classList.toggle("is-inking", active);
    pageEl.classList.toggle("is-inking", active);
    svgEl.classList.toggle("is-active", active);
    svgEl.dataset.tool = tool;
    barEl.hidden = !active;
    if (toggleBtn) {
      toggleBtn.classList.toggle("is-active", active);
      toggleBtn.setAttribute("aria-pressed", active ? "true" : "false");
      toggleBtn.classList.toggle("has-ink", strokes.length > 0);
    }
    for (const b of toolBtns) b.classList.toggle("is-active", b.dataset.inkTool === tool);
    for (const b of widthBtns) b.classList.toggle("is-active", Number(b.dataset.inkWidth) === width);
    if (roughBtn) {
      roughBtn.classList.toggle("is-active", roughness > 0);
      roughBtn.textContent = roughness > 0 ? "Eskiz" : "Düz";
    }
    if (undoBtn) undoBtn.disabled = undoStack.length === 0;
    if (redoBtn) redoBtn.disabled = redoStack.length === 0;
    if (visBtn) visBtn.textContent = visible ? "Gizle" : "Göster";
  }

  const colorSwatches = [];
  function syncInkColorSwatches() {
    for (const item of colorSwatches) {
      item.btn.classList.toggle("is-active", color === item.value);
    }
  }

  function buildColors() {
    if (!colorWrap) return;
    colorWrap.textContent = "";
    colorSwatches.length = 0;
    for (const c of INK_COLORS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `ink-swatch${color === c.value ? " is-active" : ""}`;
      b.style.background = c.value;
      b.title = c.label;
      b.setAttribute("aria-label", c.label);
      b.addEventListener("click", () => {
        color = c.value;
        if (tool === "eraser") tool = "pen";
        syncInkColorSwatches();
        syncUi();
      });
      colorWrap.appendChild(b);
      colorSwatches.push({ btn: b, value: c.value });
    }
  }

  function localPoint(e) {
    const rect = pageEl.getBoundingClientRect();
    const sx = currentScaleX() || 1;
    const x = (e.clientX - rect.left) / sx;
    const y = e.clientY - rect.top;
    return [r1(x), r1(y)];
  }

  function eraseAt(x, y) {
    let hit = false;
    for (let i = strokes.length - 1; i >= 0; i -= 1) {
      if (hitTestInkStroke(strokes[i], x, y, 14)) {
        if (!erasePushed) {
          pushUndo();
          erasePushed = true;
        }
        strokes.splice(i, 1);
        hit = true;
      }
    }
    if (hit) {
      render();
      notify();
    }
  }

  svgEl.addEventListener("pointerdown", (e) => {
    if (!active) return;
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();
    e.stopPropagation();
    if (!visible) visible = true;
    if (!strokes.length) {
      refWidth = Math.max(240, Math.round(pageEl.clientWidth || 720));
    }
    svgEl.setPointerCapture(e.pointerId);
    syncSize();
    const [x, y] = localPoint(e);

    if (tool === "eraser") {
      erasing = true;
      erasePushed = false;
      eraseAt(x, y);
      return;
    }

    pushUndo();
    const pressure = e.pointerType === "pen" && e.pressure > 0 ? (0.65 + e.pressure * 0.7) : 1;
    const base = {
      id: uid(),
      seed: randSeed(),
      tool,
      color,
      width: tool === "pen" ? r1(Math.max(1.4, width * pressure)) : width,
      roughness,
      opacity: tool === "highlighter" ? 36 : 100,
    };
    const stroke = (tool === "pen" || tool === "highlighter")
      ? { ...base, points: [[x, y]] }
      : { ...base, x1: x, y1: y, x2: x, y2: y };
    drawing = { pointerId: e.pointerId, stroke, el: null };
    render();
  });

  svgEl.addEventListener("pointermove", (e) => {
    if (!active) return;
    if (erasing) {
      e.preventDefault();
      const [x, y] = localPoint(e);
      eraseAt(x, y);
      return;
    }
    if (!drawing || drawing.pointerId !== e.pointerId) return;
    e.preventDefault();
    const [x, y] = localPoint(e);
    const st = drawing.stroke;
    if (st.tool === "pen" || st.tool === "highlighter") {
      const last = st.points[st.points.length - 1];
      if (Math.hypot(x - last[0], y - last[1]) < 1.8) return;
      st.points.push([x, y]);
    } else {
      st.x2 = x;
      st.y2 = y;
    }
    updateActiveInkNode();
  });

  function endPointer(e) {
    if (erasing) {
      erasing = false;
      erasePushed = false;
      try { svgEl.releasePointerCapture(e.pointerId); } catch (_) { /* yoksay */ }
      return;
    }
    if (!drawing || drawing.pointerId !== e.pointerId) return;
    try { svgEl.releasePointerCapture(e.pointerId); } catch (_) { /* yoksay */ }
    const finished = drawing.stroke;
    if ((finished.tool === "pen" || finished.tool === "highlighter") && Array.isArray(finished.points) && finished.points.length > 2) {
      finished.points = simplifyPointsRDP(finished.points, 0.75).map(([px, py]) => [r1(px), r1(py)]);
    }
    drawing = null;
    strokes.push(finished);
    render();
    notify();
  }

  svgEl.addEventListener("pointerup", endPointer);
  svgEl.addEventListener("pointercancel", endPointer);

  for (const b of toolBtns) {
    b.addEventListener("click", () => {
      tool = b.dataset.inkTool || "pen";
      if (tool === "highlighter" && (color === "#1e1e1e" || color === "#f8fafc")) {
        color = "#f59e0b";
        syncInkColorSwatches();
      }
      syncUi();
    });
  }
  for (const b of widthBtns) {
    b.addEventListener("click", () => {
      width = Number(b.dataset.inkWidth) || 3;
      syncUi();
    });
  }
  roughBtn?.addEventListener("click", () => {
    roughness = roughness > 0 ? 0 : 1;
    syncUi();
  });
  undoBtn?.addEventListener("click", () => {
    if (!undoStack.length) return;
    redoStack.push(clone(strokes));
    strokes = undoStack.pop();
    render();
    notify();
  });
  redoBtn?.addEventListener("click", () => {
    if (!redoStack.length) return;
    undoStack.push(clone(strokes));
    strokes = redoStack.pop();
    render();
    notify();
  });
  visBtn?.addEventListener("click", () => {
    visible = !visible;
    render();
  });
  clearBtn?.addEventListener("click", () => {
    if (!strokes.length) return;
    pushUndo();
    strokes = [];
    render();
    notify();
  });
  doneBtn?.addEventListener("click", () => {
    active = false;
    render();
  });

  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => render()) : null;
  ro?.observe(pageEl);
  if (scrollEl) ro?.observe(scrollEl);
  window.addEventListener("resize", () => { if (!svgEl.hidden) render(); });

  buildColors();
  syncUi();

  return {
    setActive(on) {
      active = !!on;
      if (active) visible = true;
      render();
    },
    isActive: () => active,
    setInk(data) {
      strokes = Array.isArray(data?.strokes) ? clone(data.strokes) : [];
      refWidth = Number.isFinite(data?.refWidth) ? data.refWidth : Math.max(240, Math.round(pageEl.clientWidth || 720));
      undoStack = [];
      redoStack = [];
      visible = true;
      render();
    },
    clearLocal() {
      active = false;
      strokes = [];
      undoStack = [];
      redoStack = [];
      render();
    },
    refreshSize: render,
  };
}
