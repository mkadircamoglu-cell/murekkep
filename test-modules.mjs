// test-modules.mjs — node:test ile modül düzeyi birim ve güvenlik testleri.
// Çalıştır: node --test test-modules.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import {
  foldTr,
  foldWikiTr,
  stripCR,
  locateFrontmatter,
  isFenceLine,
  isFenceClosingLine,
} from "./public/markdown-shared.js";
import {
  parseNum,
  databaseToCsv,
  parseCsvRows,
  computePerformanceMetrics,
  normalizeDbData,
} from "./public/database.js";
import { simplifyPointsRDP } from "./public/drawing.js";
import { canvasToMarkdown } from "./public/canvas.js";
import {
  computeWordDiff,
  extractMinutesFromHeading,
  formatTimer,
  parseErrorCorrection,
  inferCardDefaults,
} from "./public/modules/study-lab.js";
import {
  splitInlineMath,
  hasInlineMath,
  latexToMathMLString,
  tokenizeCode,
} from "./public/modules/math-highlight.js";
import {
  parseYouTubeTime,
  formatTimestamp,
} from "./public/modules/youtube-player.js";
import { computeLineDiff } from "./public/modules/workspace-panels.js";
import {
  FEATURE_CATALOG,
  FEATURE_PRESETS,
  DEFAULT_FEATURES,
  normalizeFeatures,
  detectActivePreset,
  countEnabledFeatures,
  featureAttrName,
} from "./public/modules/features.js";
import { createAudioRecorder } from "./public/audio.js";

const require = createRequire(import.meta.url);
const {
  fetchLinkPreview,
  fallbackPreview,
  LinkPreviewError,
} = require("./lib/link-preview.js");
const {
  extractHeadings,
  normalizeTurkish,
  turkishIncludes,
  rewriteWikilinks,
  foldWikiTr: backendFoldWikiTr,
} = require("./lib/markdown.js");

// ---------------------------------------------------------------- lib/link-preview.js SSRF & Meta

test("link-preview: özel/yerel IP ve localhost adresleri SSRF korumasıyla reddedilir", async () => {
  const blockedUrls = [
    "http://127.0.0.1/",
    "http://localhost/",
    "http://sub.localhost/",
    "http://printer.local/",
    "http://10.0.0.1/",
    "http://169.254.169.254/latest/meta-data/",
    "http://172.16.0.1/",
    "http://192.168.1.1/",
    "http://100.64.0.1/",
    "http://0.0.0.0/",
    "http://[::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://[fe80::1]/",
    "http://[2001:db8::1]/",
  ];
  for (const url of blockedUrls) {
    await assert.rejects(
      () => fetchLinkPreview(url),
      (err) => err instanceof LinkPreviewError && err.code === "blocked_host",
      `Reddedilmeliydi: ${url}`,
    );
  }
});

test("link-preview: kimlik bilgisi, standart dışı port ve geçersiz şemalar reddedilir", async () => {
  const invalidUrls = [
    "https://user:pass@example.com",
    "http://user@example.com/",
    "http://example.com:8080",
    "https://example.com:8443/path",
    "ftp://example.com/file",
    "file:///etc/passwd",
    "not-a-url",
    `https://example.com/${"a".repeat(2050)}`,
  ];
  for (const url of invalidUrls) {
    await assert.rejects(
      () => fetchLinkPreview(url),
      (err) => err instanceof LinkPreviewError && err.code === "invalid_url",
      `Geçersiz sayılmalıydı: ${url}`,
    );
  }
});

test("link-preview: fallbackPreview alan adını, YouTube kanalını ve URL doğrulamasını uygular", () => {
  const site = fallbackPreview("https://www.example.com/makale#bolum");
  assert.equal(site.url, "https://www.example.com/makale");
  assert.equal(site.title, "example.com");
  assert.equal(site.siteName, "example.com");
  assert.equal(site.image, "");
  assert.equal(site.icon, "https://www.example.com/favicon.ico");

  const yt = fallbackPreview("https://www.youtube.com/@murekkep");
  assert.equal(yt.title, "@murekkep");
  assert.equal(yt.siteName, "YouTube");

  assert.throws(
    () => fallbackPreview("https://user:pass@example.com"),
    (err) => err instanceof LinkPreviewError && err.code === "invalid_url",
  );
  assert.throws(
    () => fallbackPreview("http://example.com:8080"),
    (err) => err instanceof LinkPreviewError && err.code === "invalid_url",
  );
});

// ---------------------------------------------------------------- public/markdown-shared.js

test("markdown-shared: foldTr NFD birleşik üst noktayı siler ve I/ı/i/İ eşleştirir", () => {
  assert.equal(foldTr("i\u0307"), "i");
  assert.notEqual(foldTr("i\u0307"), "ii");
  assert.equal(foldTr("I\u0307"), "i");
  assert.equal(foldTr("İstanbul"), "istanbul");
  assert.equal(foldTr("I\u0307stanbul"), "istanbul");
  assert.equal(foldTr("İstanbul"), foldTr("istanbul"));
  assert.equal(foldTr("TOPLANTI"), foldTr("Toplantı"));
  assert.equal(foldTr("Ilık"), foldTr("ılık"));
  assert.equal(foldTr("Ilık"), foldTr("ilik"));
  assert.equal(foldTr("  FİKİR  "), "fikir");
});

test("markdown-shared: foldWikiTr Türkçe I/İ ayrımını korur", () => {
  assert.notEqual(foldWikiTr("Ilık"), foldWikiTr("ilik"));
  assert.equal(foldWikiTr("Ilık"), foldWikiTr("ILIK"));
  assert.equal(foldWikiTr("İstanbul"), foldWikiTr("istanbul"));
  assert.equal(foldWikiTr("I\u0307stanbul"), foldWikiTr("İstanbul"));
  assert.equal(foldWikiTr("i\u0307"), "i");
});

test("markdown-shared: stripCR, locateFrontmatter (BOM, CRLF, ...) ve fence yardımcıları", () => {
  assert.equal(stripCR("satır\r"), "satır");
  assert.equal(stripCR("satır"), "satır");

  const bom = locateFrontmatter("\uFEFF---\ntitle: Deneme\n---\nGövde");
  assert.equal(bom.has, true);
  assert.equal(bom.hasBom, true);
  assert.equal(bom.openIndex, 0);
  assert.equal(bom.closeIndex, 2);

  const crlf = locateFrontmatter("---\r\ntitle: Deneme\r\n---\r\nGövde");
  assert.equal(crlf.has, true);
  assert.equal(crlf.hasBom, false);
  assert.equal(crlf.openIndex, 0);
  assert.equal(crlf.closeIndex, 2);

  const dots = locateFrontmatter("---\ntitle: Deneme\n...\nGövde");
  assert.equal(dots.has, true);
  assert.equal(dots.openIndex, 0);
  assert.equal(dots.closeIndex, 2);

  const empty = locateFrontmatter("---\n---\nGövde");
  assert.equal(empty.has, true);
  assert.equal(empty.closeIndex, 1);

  assert.equal(locateFrontmatter("---\ntitle: Kapanmadı\nGövde").has, false);
  assert.equal(locateFrontmatter("Sadece gövde").has, false);

  const fence = isFenceLine("  ```js title=\"x\"");
  assert.deepEqual(fence, { marker: "`", length: 3 });
  assert.equal(isFenceLine("```inline```"), null);
  assert.deepEqual(isFenceLine("~~~~python"), { marker: "~", length: 4 });
  assert.equal(isFenceClosingLine("```js", fence), false);
  assert.equal(isFenceClosingLine("``", fence), false);
  assert.equal(isFenceClosingLine("  ```", fence), true);
  assert.equal(isFenceClosingLine("````", fence), true);
  assert.equal(isFenceClosingLine("~~~", fence), false);
});

// ---------------------------------------------------------------- lib/markdown.js hizalama

test("lib/markdown: Türkçe arama I↔ı↔i↔İ hizalı, wikilink yeniden yazımı I/İ ayrımını korur", () => {
  assert.equal(turkishIncludes("Toplantı Notları", "TOPLANTI"), true);
  assert.equal(turkishIncludes("Toplantı Notları", "toplanti"), true);
  assert.equal(turkishIncludes("Fikirler", "FİKİR"), true);
  assert.equal(turkishIncludes("İstanbul", "i\u0307stanbul"), true);
  assert.equal(turkishIncludes("İstanbul", "ıstanbul"), true);
  assert.equal(normalizeTurkish("i\u0307"), "i");
  assert.equal(normalizeTurkish("I\u0307stanbul"), normalizeTurkish("istanbul"));
  assert.equal(normalizeTurkish("Toplantı"), normalizeTurkish("toplanti"));

  assert.notEqual(backendFoldWikiTr("Ilık"), backendFoldWikiTr("ilik"));
  const rw = rewriteWikilinks("[[Ilık]] [[ilik]] [[ILIK]]", new Set(["Ilık"]), "Yeni");
  assert.equal(rw.content, "[[Yeni]] [[ilik]] [[Yeni]]");
  assert.equal(rw.count, 2);
});

test("lib/markdown: extractHeadings tek tireyi Setext H2 saymaz ve girintili ATX'i atlar", () => {
  const md = [
    "Paragraf satırı",
    "-",
    "İki tire deneme",
    "--",
    "Gerçek H2",
    "---",
    "Gerçek H1",
    "===",
    "  ## Girintili başlık değil",
    "# C#",
    "## Kapanış ###",
  ].join("\n");
  assert.deepEqual(extractHeadings(md), [
    { text: "Gerçek H2", level: 2 },
    { text: "Gerçek H1", level: 1 },
    { text: "C#", level: 1 },
    { text: "Kapanış", level: 2 },
  ]);
});

// ---------------------------------------------------------------- public/database.js parseNum

test("database: parseNum sayı, para birimi, yüzde ve geçersiz girdileri doğru ayrıştırır", () => {
  assert.equal(parseNum("1,250.50"), 1250.5);
  assert.equal(parseNum("1.250,50"), 1250.5);
  assert.equal(parseNum("₺-450"), -450);
  assert.equal(parseNum("-₺450"), -450);
  assert.equal(parseNum("$1,250.75"), 1250.75);
  assert.equal(parseNum("₺1.250,75"), 1250.75);
  assert.equal(parseNum("%12.5"), 12.5);
  assert.equal(parseNum("%12,5"), 12.5);
  assert.equal(parseNum("1.250.000"), 1250000);
  assert.equal(parseNum("1,250,000"), 1250000);
  assert.equal(parseNum("+42"), 42);
  assert.equal(parseNum(""), null);
  assert.equal(parseNum(null), null);
  assert.equal(parseNum(undefined), null);
  assert.equal(parseNum(true), null);
  assert.equal(parseNum(Number.NaN), null);
  assert.equal(parseNum("₺"), null);
  assert.equal(parseNum("1-2"), null);
});

// ---------------------------------------------------------------- public/drawing.js simplifyPointsRDP

test("drawing: simplifyPointsRDP doğrusal noktaları sadeleştirir, keskin köşeyi ve sınır durumlarını korur", () => {
  assert.deepEqual(
    simplifyPointsRDP([[0, 0], [2, 0], [4, 0], [6, 0], [10, 0]], 0.75),
    [[0, 0], [10, 0]],
  );
  assert.deepEqual(
    simplifyPointsRDP([[0, 0], [1, 1], [2, 2], [3, 3]], 0.5),
    [[0, 0], [3, 3]],
  );
  // Keskin köşeler (L / basamak şekli) korunmalı
  assert.deepEqual(
    simplifyPointsRDP([[0, 0], [5, 0], [5, 10], [10, 10]], 0.75),
    [[0, 0], [5, 0], [5, 10], [10, 10]],
  );
  // Eşit başlangıç/bitiş noktalarında en uzak nokta korunmalı
  assert.deepEqual(
    simplifyPointsRDP([[0, 0], [5, 5], [0, 0]], 0.75),
    [[0, 0], [5, 5], [0, 0]],
  );
  // Sınır durumları
  assert.deepEqual(simplifyPointsRDP([]), []);
  assert.deepEqual(simplifyPointsRDP(null), []);
  assert.deepEqual(simplifyPointsRDP([[1, 2]]), [[1, 2]]);
  assert.deepEqual(simplifyPointsRDP([[1, 2], [3, 4]]), [[1, 2], [3, 4]]);
  assert.deepEqual(
    simplifyPointsRDP([[0, 0], [2, 0], [4, 0]], 0),
    [[0, 0], [2, 0], [4, 0]],
  );
});

// ---------------------------------------------------------------- public/modules/study-lab.js

test("study-lab: computeWordDiff eksik -s/-ed eklerini, çoklu eksik grupları, ekstra kelime ve boş girdiyi yakalar", () => {
  const sDiff = computeWordDiff("it go well", "it goes well");
  assert.equal(sDiff.equalCount, 2);
  assert.equal(sDiff.missingCount, 1);
  assert.equal(sDiff.extraCount, 1);
  assert.equal(sDiff.accuracy, 67);
  const missingS = sDiff.tokens.find((t) => t.type === "missing");
  assert.equal(missingS?.category, "suffix");
  assert.equal(missingS?.suffix, "-s");

  const edDiff = computeWordDiff("he walk home", "he walked home");
  const missingEd = edDiff.tokens.find((t) => t.type === "missing");
  assert.equal(missingEd?.category, "suffix");
  assert.equal(missingEd?.suffix, "-ed");

  const forA = computeWordDiff("I waited bus", "I waited for a bus");
  assert.deepEqual(forA.missingGroups, ["for a"]);
  assert.equal(forA.accuracy, 60);
  assert.equal(forA.tokens.find((t) => t.value === "for")?.category, "preposition");
  assert.equal(forA.tokens.find((t) => t.value === "a")?.category, "article");

  const upThe = computeWordDiff("Pick book", "Pick up the book");
  assert.deepEqual(upThe.missingGroups, ["up the"]);
  assert.equal(upThe.missingCount, 2);
  assert.equal(upThe.extraCount, 0);

  const extra = computeWordDiff("she is really fine", "she is fine");
  assert.deepEqual(extra.extraWords, ["really"]);
  assert.equal(extra.accuracy, 75);

  const empty = computeWordDiff("", "");
  assert.equal(empty.accuracy, 100);
  assert.equal(empty.tokens.length, 0);
  assert.deepEqual(empty.missingGroups, []);

  const userEmpty = computeWordDiff("", "two words");
  assert.equal(userEmpty.accuracy, 0);
  assert.equal(userEmpty.missingCount, 2);
});

test("study-lab: extractMinutesFromHeading ve formatTimer sınır değerleri", () => {
  assert.equal(extractMinutesFromHeading("Blok 1: Isınma (15 dk)"), 15);
  assert.equal(extractMinutesFromHeading("Dikte (20 dakika)"), 20);
  assert.equal(extractMinutesFromHeading("Reading (10 min.)"), 10);
  assert.equal(extractMinutesFromHeading("Sprint (45m)"), 45);
  assert.equal(extractMinutesFromHeading("Süresiz başlık"), null);
  assert.equal(extractMinutesFromHeading("Aşırı (999 dk)"), null);
  assert.equal(extractMinutesFromHeading("Sıfır (0 dk)"), null);

  assert.equal(formatTimer(0), "00:00");
  assert.equal(formatTimer(65), "01:05");
  assert.equal(formatTimer(3661), "1:01:01");
  assert.equal(formatTimer(-10), "00:00");
});

test("study-lab: parseErrorCorrection ve inferCardDefaults okları, etiketleri ve desteyi çıkarır", () => {
  const unicodeArrow = parseErrorCorrection("it don't work → it doesn't work");
  assert.equal(unicodeArrow.hasArrow, true);
  assert.equal(unicodeArrow.originError, "it don't work");
  assert.equal(unicodeArrow.corrected, "it doesn't work");

  const asciiArrow = parseErrorCorrection("", "- it don't work -> it doesn't work");
  assert.equal(asciiArrow.hasArrow, true);
  assert.equal(asciiArrow.originError, "it don't work");
  assert.equal(asciiArrow.corrected, "it doesn't work");

  const plain = parseErrorCorrection("depends on", "It depends on you.");
  assert.equal(plain.hasArrow, false);
  assert.equal(plain.originError, "");

  const errCard = inferCardDefaults({
    selectedText: "it don't work → it doesn't work",
    fullLine: "- it don't work → it doesn't work",
    notePath: "Ingilizce/Gun-03.md",
    noteTitle: "Gün 03",
  });
  assert.equal(errCard.deck, "7 Darboğaz");
  assert.equal(errCard.dayTag, "#gun-03");
  assert.deepEqual(errCard.tags, ["#gun-03"]);
  assert.equal(errCard.originError, "it don't work");
  assert.equal(errCard.english, "it doesn't work");

  const patternCard = inferCardDefaults({
    selectedText: "depends on",
    fullLine: "It depends on you.",
    notePath: "Gun-03.md",
    noteTitle: "Gün 3",
  });
  assert.equal(patternCard.deck, "30 Günlük Kalıplar");
  assert.equal(patternCard.dayTag, "#gun-03");
  assert.equal(patternCard.clozeSentence, "It {{depends on}} you.");
  assert.equal(patternCard.target, "depends on");
});

// ---------------------------------------------------------------- public/database.js CSV, metrikler, normalize

test("database: databaseToCsv ve parseCsvRows roundtrip (UTF-8 BOM, ; ayırıcı, tırnaklı virgül ve satır sonu)", () => {
  const sample = {
    columns: [
      { id: "asset", name: "Varlık" },
      { id: "note", name: "Not" },
      { id: "win", name: "Kazanç" },
    ],
    rows: [
      { values: { asset: "E/U", note: "İlk, \"özel\"\nsatır", win: true } },
      { values: { asset: "XAUUSD", note: "Temiz", win: false } },
    ],
  };

  const csv = databaseToCsv(sample);
  const parsed = parseCsvRows(`\uFEFF${csv}`);
  assert.deepEqual(parsed, [
    ["Varlık", "Not", "Kazanç"],
    ["E/U", "İlk, \"özel\"\nsatır", "true"],
    ["XAUUSD", "Temiz", "false"],
  ]);

  const trExcelCsv = "\uFEFFVarlık;Not;Tutar\r\n\"Altın; Spot\";\"Satır 1\nSatır 2\";1.250,50\r\n";
  const trParsed = parseCsvRows(trExcelCsv);
  assert.deepEqual(trParsed, [
    ["Varlık", "Not", "Tutar"],
    ["Altın; Spot", "Satır 1\nSatır 2", "1.250,50"],
  ]);
  assert.deepEqual(parseCsvRows(""), []);
});

test("database: computePerformanceMetrics net PnL, winRate, profitFactor, avgWin/avgLoss, equity ve zararsız durum", () => {
  const metrics = computePerformanceMetrics([
    { values: { pnl: 200 } },
    { values: { pnl: -50 } },
    { values: { pnl: 100 } },
    { values: { pnl: -50 } },
    { values: { pnl: "" } },
  ], "pnl");

  assert.equal(metrics.count, 4);
  assert.equal(metrics.total, 200);
  assert.equal(metrics.wins, 2);
  assert.equal(metrics.losses, 2);
  assert.equal(metrics.winRate, 50);
  assert.equal(metrics.profitFactor, 3);
  assert.equal(metrics.avgWin, 150);
  assert.equal(metrics.avgLoss, -50);
  assert.equal(metrics.maxDrawdown, 50);
  assert.deepEqual(metrics.equity, [200, 150, 250, 200]);

  const noLoss = computePerformanceMetrics([
    { values: { pnl: 100 } },
    { values: { pnl: 50 } },
  ], "pnl");
  assert.equal(noLoss.profitFactor, Infinity);
  assert.equal(noLoss.avgLoss, 0);
  assert.equal(noLoss.winRate, 100);
  assert.deepEqual(noLoss.equity, [100, 150]);

  const empty = computePerformanceMetrics([], "pnl");
  assert.equal(empty.total, 0);
  assert.equal(empty.profitFactor, 0);
  assert.deepEqual(empty.equity, []);
});

test("database: normalizeDbData activeView/filters/filterMode/sort kalıcılığını ve eski filter göçünü korur", () => {
  const normalized = normalizeDbData({
    title: "İşlemler",
    views: {
      table: true,
      gallery: true,
      activeView: "kanban",
      filterMode: "or",
      filters: [{ colId: "status", op: "eq", value: "Açık" }],
      sort: { colId: "pnl", dir: "desc" },
    },
    columns: [
      { id: "title", name: "Ad", type: "title" },
      { id: "status", name: "Durum", type: "select", options: [{ label: "Açık", color: "green" }] },
      { id: "pnl", name: "PnL", type: "currency" },
    ],
    rows: [],
  });
  assert.equal(normalized.views.activeView, "kanban");
  assert.equal(normalized.views.filterMode, "or");
  assert.deepEqual(normalized.views.filters, [{ colId: "status", op: "eq", value: "Açık" }]);
  assert.deepEqual(normalized.views.sort, { colId: "pnl", dir: "desc" });

  const migrated = normalizeDbData({
    title: "Eski DB",
    views: {
      table: true,
      filter: { colId: "done", value: "true" },
    },
    columns: [
      { id: "title", name: "Ad", type: "title" },
      { id: "done", name: "Tamam", type: "checkbox" },
    ],
    rows: [],
  });
  assert.equal(migrated.views.filterMode, "and");
  assert.deepEqual(migrated.views.filters, [{ colId: "done", op: "checked", value: "true" }]);
});

// ---------------------------------------------------------------- public/canvas.js canvasToMarkdown

test("canvas: canvasToMarkdown topolojik sıralama, döngü koruması, grup bölümü, file/link ve javascript: engeli", () => {
  const md = canvasToMarkdown({
    nodes: [
      { id: "b", type: "text", x: 10, y: 10, width: 200, height: 100, text: "İkinci adım" },
      { id: "a", type: "text", x: 300, y: 200, width: 200, height: 100, text: "İlk adım" },
      { id: "c1", type: "text", x: 600, y: 0, width: 200, height: 100, text: "Döngü 1" },
      { id: "c2", type: "text", x: 600, y: 150, width: 200, height: 100, text: "Döngü 2" },
      { id: "g", type: "group", x: 0, y: 400, width: 600, height: 300, label: "Kaynaklar" },
      { id: "f", type: "file", x: 40, y: 450, width: 200, height: 80, file: "Notlar/Özet.md" },
      { id: "l", type: "link", x: 280, y: 450, width: 200, height: 80, url: "https://example.com/rehber" },
      { id: "bad", type: "link", x: 40, y: 560, width: 200, height: 80, url: "javascript:alert(1)" },
    ],
    edges: [
      { id: "e1", fromNode: "a", toNode: "b", label: "sonra" },
      { id: "e2", fromNode: "c1", toNode: "c2" },
      { id: "e3", fromNode: "c2", toNode: "c1" },
    ],
  }, "Plan");

  assert.ok(md.startsWith("# Plan\n"));
  assert.ok(md.indexOf("İlk adım") < md.indexOf("İkinci adım"), "Topolojik sıra a -> b olmalı");
  assert.ok(md.includes("> → **İkinci adım** *(sonra)*"));
  assert.ok(md.includes("Döngü 1") && md.includes("Döngü 2"), "Döngüdeki düğümler düşmemeli");
  assert.ok(md.includes("## Kaynaklar"));
  assert.ok(md.includes("- [[Özet]]"));
  assert.ok(md.includes("- [example.com](https://example.com/rehber)"));
  assert.equal(md.includes("javascript:"), false, "javascript: URL engellenmeli");
});

// ---------------------------------------------------------------- public/modules/math-highlight.js

test("math-highlight: splitInlineMath ve hasInlineMath para birimlerini ayırt eder", () => {
  for (const text of [
    "Fiyat $100 oldu.",
    "Toplam $12.50 tuttu.",
    "Seçenekler $50 ve $70 arasındadır.",
    "Bütçe $100-$200 aralığında.",
  ]) {
    assert.equal(hasInlineMath(text), false, `Matematik sayılmamalıydı: ${text}`);
  }

  const inlineSegs = splitInlineMath("Denklem $x^2 + 1$ burada.");
  assert.deepEqual(inlineSegs, [
    { type: "text", value: "Denklem " },
    { type: "math", value: "x^2 + 1", display: false },
    { type: "text", value: " burada." },
  ]);
  assert.equal(hasInlineMath("Denklem $x^2 + 1$ burada."), true);

  const displaySegs = splitInlineMath("Formül: $$\\frac{a}{b}$$");
  assert.deepEqual(displaySegs, [
    { type: "text", value: "Formül: " },
    { type: "math", value: "\\frac{a}{b}", display: true },
  ]);
});

test("math-highlight: latexToMathMLString mfrac, msqrt, msup, Yunan harfi ve XSS kaçışı üretir", () => {
  const mml = latexToMathMLString("\\frac{\\alpha + x^2}{\\sqrt{y}}", { display: true });
  assert.ok(mml.includes('display="block"'));
  assert.ok(mml.includes("<mfrac>"));
  assert.ok(mml.includes("<msqrt>"));
  assert.ok(mml.includes("<msup>"));
  assert.ok(mml.includes("<mi>α</mi>"));

  const xss = latexToMathMLString("\\text{<script>alert(1)</script>}");
  assert.equal(xss.includes("<script>"), false);
  assert.ok(xss.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
});

test("math-highlight: tokenizeCode JS/Python/SQL/Bash için roundtrip değişmezini korur", () => {
  const samples = [
    ["js", "const x = 42; // yorum\nfunction f(a) { return `hi ${a}`; }\n"],
    ["python", "def greet(name):\n    \"\"\"doc\"\"\"\n    return f'merhaba {name}' # not\n"],
    ["sql", "SELECT id, COUNT(*) FROM notes WHERE size > 10 -- yorum\nGROUP BY id;"],
    ["bash", "echo \"Merhaba ${USER}\" # yorum\nexport COUNT=$((1+2))\n"],
  ];
  for (const [lang, code] of samples) {
    const tokens = tokenizeCode(code, lang);
    assert.equal(tokens.map((t) => t.value).join(""), code, `Roundtrip bozuldu: ${lang}`);
    assert.ok(tokens.some((t) => t.type === "keyword"), `keyword bulunmalıydı: ${lang}`);
    assert.ok(tokens.some((t) => t.type === "comment"), `comment bulunmalıydı: ${lang}`);
  }
});

// ---------------------------------------------------------------- public/modules/youtube-player.js

test("youtube-player: parseYouTubeTime ve formatTimestamp tüm biçimleri çözer", () => {
  assert.equal(parseYouTubeTime("https://www.youtube.com/watch?v=abc123&t=2m30s"), 150);
  assert.equal(parseYouTubeTime("https://www.youtube.com/watch?v=abc123&start=45"), 45);
  assert.equal(parseYouTubeTime("https://youtu.be/abc123#t=1h2m3s"), 3723);
  assert.equal(parseYouTubeTime("not-a-valid-url"), 0);
  assert.equal(parseYouTubeTime(""), 0);

  assert.equal(formatTimestamp(272), "04:32");
  assert.equal(formatTimestamp(3725), "1:02:05");
  assert.equal(formatTimestamp(0), "00:00");
  assert.equal(formatTimestamp(-5), "00:00");
});

// ---------------------------------------------------------------- public/modules/workspace-panels.js

test("workspace-panels: computeLineDiff eklenen, silinen ve değişmeyen satırları doğru ayırt eder", () => {
  const diff = computeLineDiff(
    "satır 1\nsilinen satır\nsatır 3",
    "satır 1\nyeni satır\nsatır 3\nek satır",
  );
  assert.deepEqual(diff, [
    { type: "equal", text: "satır 1" },
    { type: "del", text: "silinen satır" },
    { type: "add", text: "yeni satır" },
    { type: "equal", text: "satır 3" },
    { type: "add", text: "ek satır" },
  ]);

  assert.deepEqual(computeLineDiff("aynı\nmetin", "aynı\nmetin"), [
    { type: "equal", text: "aynı" },
    { type: "equal", text: "metin" },
  ]);
});

// ---------------------------------------------------------------- public/modules/features.js

test("features: katalog, normalizeFeatures, profiller ve detectActivePreset tutarlı çalışır", () => {
  const ids = FEATURE_CATALOG.map((item) => item.id);
  assert.equal(ids.length, 16);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(featureAttrName("flashcardBridge"), "data-feat-flashcard-bridge");
  assert.equal(featureAttrName("mathAndCodeHighlight"), "data-feat-math-and-code-highlight");

  const def = normalizeFeatures(null);
  assert.deepEqual(def, DEFAULT_FEATURES);
  assert.equal(detectActivePreset(def), "full");
  assert.deepEqual(countEnabledFeatures(def), { enabled: 16, total: 16 });

  const sanitized = normalizeFeatures({
    flashcardBridge: false,
    tradingPack: false,
    studyLab: "yes",
    unknownModule: false,
  });
  assert.equal(sanitized.flashcardBridge, false);
  assert.equal(sanitized.tradingPack, false);
  assert.equal(sanitized.studyLab, true);
  assert.equal("unknownModule" in sanitized, false);
  assert.equal(detectActivePreset(sanitized), "custom");

  const general = FEATURE_PRESETS.find((p) => p.id === "general");
  const minimal = FEATURE_PRESETS.find((p) => p.id === "minimal");
  const full = FEATURE_PRESETS.find((p) => p.id === "full");
  assert.ok(general && minimal && full);
  assert.equal(detectActivePreset(general.features), "general");
  assert.equal(detectActivePreset(minimal.features), "minimal");
  assert.equal(detectActivePreset(full.features), "full");
  assert.equal(general.features.flashcardBridge, false);
  assert.equal(general.features.tradingPack, false);
  assert.equal(general.features.todosCenter, true);
  assert.deepEqual(countEnabledFeatures(general.features), { enabled: 12, total: 16 });
  assert.deepEqual(countEnabledFeatures(minimal.features), { enabled: 2, total: 16 });
  assert.equal(minimal.features.versionHistory, true);
  assert.equal(minimal.features.mathAndCodeHighlight, true);
});

// ---------------------------------------------------------------- lib/flashcard-local.js

test("flashcard-local: scheduleFsrs, buildRatingPreviews ve formatIntervalLabel tutarlı çalışır", () => {
  const {
    scheduleFsrs,
    buildRatingPreviews,
    formatIntervalLabel,
  } = require("./lib/flashcard-local.js");

  const nowMs = Date.parse("2026-12-27T12:00:00.000Z");
  const initial = { state: "new", stability: 0, difficulty: 5, reps: 0, lapses: 0, due_at: null, last_review_at: null };

  const again = scheduleFsrs(initial, 1, nowMs);
  assert.equal(again.fsrs.state, "learning");
  assert.equal(again.fsrs.reps, 1);
  assert.equal(again.fsrs.lapses, 1);
  assert.ok(again.interval_days > 0 && again.interval_days < 0.05);

  const good1 = scheduleFsrs(initial, 3, nowMs);
  assert.equal(good1.fsrs.state, "review");
  assert.equal(good1.fsrs.reps, 1);
  assert.equal(good1.fsrs.lapses, 0);
  assert.ok(good1.interval_days >= 1);

  const laterMs = nowMs + good1.interval_days * 86400 * 1000;
  const good2 = scheduleFsrs(good1.fsrs, 3, laterMs);
  assert.ok(good2.interval_days > good1.interval_days, "ikinci başarılı tekrarda aralık uzamalı");
  assert.equal(good2.fsrs.reps, 2);

  const easy = scheduleFsrs(initial, 4, nowMs);
  assert.ok(easy.interval_days >= good1.interval_days);

  const previews = buildRatingPreviews({ fsrs: initial }, nowMs);
  assert.ok(previews["1"].label && previews["3"].label);
  assert.equal(formatIntervalLabel(1), "1 gün");
  assert.equal(formatIntervalLabel(45), "1.5 ay");
  assert.equal(formatIntervalLabel(10 / (24 * 60)), "10 dk");
});

test("flashcard-local: yerel kasa deposunda CRUD, Türkçe arama, tekrar ve digest çalışır", () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const { createLocalFlashcardStore } = require("./lib/flashcard-local.js");

  const tmpVault = fs.mkdtempSync(path.join(os.tmpdir(), "murekkep-fc-local-"));
  try {
    const store = createLocalFlashcardStore({ getVaultDir: () => tmpVault });

    assert.equal(store.getSummary().total_active, 0);
    assert.equal(store.getNextCard().card, null);

    const c1 = store.createCard({
      card_type: "cloze_production",
      deck: "İngilizce",
      tags: ["B2", "phrasal"],
      content: {
        prompt_tr: "Şuna bağlı olmak",
        cloze_sentence: "It {{depends on}} the timing.",
        english: "It depends on the timing.",
        target: "depends on",
      },
    });
    assert.ok(typeof c1.id === "string" && c1.id.length >= 6);
    assert.equal(c1.deck, "İngilizce");

    const c2 = store.createCard({
      card_type: "chunk_context",
      deck: "Günlük",
      tags: ["speaking"],
      content: {
        prompt_tr: "Mantıklı gelmek",
        english: "That makes sense.",
        target: "makes sense",
      },
    });

    const decks = store.listDecks();
    assert.equal(decks.length, 2);

    const trSearch = store.listCards({ q: "İNGİLİZCE" });
    assert.equal(trSearch.length, 1);
    assert.equal(trSearch[0].id, c1.id);

    const updated = store.updateCard(c1.id, {
      deck: "İş İngilizcesi",
      content: { note: "Önemli kalıp" },
      tags: ["B2", "business"],
    });
    assert.equal(updated.deck, "İş İngilizcesi");
    assert.equal(updated.content.note, "Önemli kalıp");
    assert.equal(updated.content.target, "depends on", "kısmi içerik yaması diğer alanları korumalı");

    const next1 = store.getNextCard();
    assert.ok(next1.card && next1.previews["1"] && next1.previews["3"]);

    const rev = store.submitReview({ cardId: next1.card.id, rating: 3, durationMs: 1800 });
    assert.equal(rev.rating, 3);
    assert.equal(rev.card.fsrs.reps, 1);

    const digest = store.getDigest(7);
    assert.equal(digest.reviews_count, 1);

    const susp = store.setCardStatus(c2.id, "suspended");
    assert.equal(susp.status, "suspended");
    assert.equal(store.listCards({ status: "suspended" }).length, 1);

    const del = store.deleteCard(c2.id);
    assert.equal(del.deleted, true);
    assert.equal(store.getCard(c2.id), null);
    assert.ok(fs.existsSync(path.join(tmpVault, ".murekkep", "cards.json")));
  } finally {
    fs.rmSync(tmpVault, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- public/editor.js + public/database.js Ctrl+Z geri alma

test("editor: tablo ve veritabanı silme/düzenleme sonrası Ctrl+Z ve Ctrl+Y çalışır", async () => {
  class MiniClassList {
    constructor(el) { this._el = el; this._set = new Set(); }
    _sync(str) {
      this._set = new Set(String(str || "").split(/\s+/).filter(Boolean));
    }
    add(...names) { for (const n of names) if (n) this._set.add(n); }
    remove(...names) { for (const n of names) this._set.delete(n); }
    toggle(n, force) {
      if (force === undefined) return this._set.has(n) ? (this._set.delete(n), false) : (this._set.add(n), true);
      if (force) this._set.add(n); else this._set.delete(n);
      return !!force;
    }
    contains(n) { return this._set.has(n); }
    toString() { return [...this._set].join(" "); }
  }

  function matchSingleSelector(el, sel) {
    if (!el || el.nodeType !== 1) return false;
    const s = sel.trim();
    if (!s) return false;
    if (s === "[hidden]") return !!el.hidden;
    const attrMatch = s.match(/^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/);
    if (attrMatch) {
      const val = el.getAttribute(attrMatch[1]);
      return attrMatch[2] === undefined ? val !== null : val === attrMatch[2];
    }
    if (s.startsWith("#")) return el.id === s.slice(1);
    if (s.startsWith(".")) {
      const classes = s.slice(1).split(".");
      return classes.every((c) => el.classList.contains(c));
    }
    const attrParts = [...s.matchAll(/\[([a-zA-Z0-9_-]+)="([^"]*)"\]/g)];
    if (attrParts.length) {
      const base = s.replace(/\[[^\]]+\]/g, "");
      if (base && !matchSingleSelector(el, base)) return false;
      return attrParts.every(([, k, v]) => el.getAttribute(k) === v);
    }
    return el.tagName === s.toUpperCase();
  }

  function matchesSelector(el, selector) {
    return String(selector || "").split(",").some((part) => matchSingleSelector(el, part));
  }

  class MiniNode {
    constructor(tagName, ownerDocument, nodeType = 1) {
      this.nodeType = nodeType;
      this.tagName = String(tagName || "").toUpperCase();
      this.ownerDocument = ownerDocument;
      this.parentNode = null;
      this.children = [];
      this.attributes = new Map();
      this.dataset = new Proxy({}, {
        get: (_, prop) => this.attributes.get(`data-${String(prop).replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`),
        set: (_, prop, val) => {
          this.attributes.set(`data-${String(prop).replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`, String(val));
          return true;
        },
      });
      this.style = {};
      this.classList = new MiniClassList(this);
      this._listeners = new Map();
      this._hidden = false;
      this._text = "";
      this.value = "";
      this.id = "";
      this.type = "";
      this.title = "";
      this.contentEditable = "inherit";
    }
    get className() { return this.classList.toString(); }
    set className(v) { this.classList._sync(v); }
    get hidden() { return this._hidden; }
    set hidden(v) {
      this._hidden = !!v;
      if (this._hidden) this.attributes.set("hidden", "");
      else this.attributes.delete("hidden");
      if (this._hidden && this.ownerDocument && this.contains(this.ownerDocument.activeElement)) {
        this.ownerDocument.activeElement = this.ownerDocument.body;
      }
    }
    get isContentEditable() { return this.contentEditable === "true"; }
    get textContent() {
      if (this.nodeType === 3) return this._text;
      if (!this.children.length) return this._text;
      return this.children.map((c) => c.textContent).join("");
    }
    set textContent(v) {
      const hadFocus = this.ownerDocument && this.contains(this.ownerDocument.activeElement) && this.ownerDocument.activeElement !== this;
      for (const c of this.children) c.parentNode = null;
      this.children = [];
      this._text = String(v ?? "");
      if (hadFocus) this.ownerDocument.activeElement = this.ownerDocument.body;
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
      if (k === "id") this.id = String(v);
      if (k === "hidden") this._hidden = true;
    }
    getAttribute(k) {
      if (k === "id" && this.id) return this.id;
      return this.attributes.has(k) ? this.attributes.get(k) : null;
    }
    removeAttribute(k) {
      this.attributes.delete(k);
      if (k === "hidden") this._hidden = false;
    }
    appendChild(child) {
      if (!child) return child;
      if (child.nodeType === 11) {
        for (const c of [...child.children]) this.appendChild(c);
        return child;
      }
      if (child.parentNode) {
        const i = child.parentNode.children.indexOf(child);
        if (i !== -1) child.parentNode.children.splice(i, 1);
      }
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    prepend(child) {
      if (child.parentNode) {
        const i = child.parentNode.children.indexOf(child);
        if (i !== -1) child.parentNode.children.splice(i, 1);
      }
      child.parentNode = this;
      this.children.unshift(child);
    }
    remove() {
      if (!this.parentNode) return;
      const hadFocus = this.ownerDocument && this.contains(this.ownerDocument.activeElement);
      const i = this.parentNode.children.indexOf(this);
      if (i !== -1) this.parentNode.children.splice(i, 1);
      this.parentNode = null;
      if (hadFocus) this.ownerDocument.activeElement = this.ownerDocument.body;
    }
    replaceWith(next) {
      if (!this.parentNode) return;
      const hadFocus = this.ownerDocument && this.contains(this.ownerDocument.activeElement);
      const p = this.parentNode;
      const i = p.children.indexOf(this);
      if (next.parentNode) next.remove();
      next.parentNode = p;
      if (i !== -1) p.children.splice(i, 1, next);
      else p.children.push(next);
      this.parentNode = null;
      if (hadFocus) this.ownerDocument.activeElement = this.ownerDocument.body;
    }
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    matches(sel) { return matchesSelector(this, sel); }
    closest(sel) {
      let cur = this;
      while (cur && cur.nodeType === 1) {
        if (matchesSelector(cur, sel)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children) {
          if (c.nodeType === 1) {
            if (matchesSelector(c, sel)) out.push(c);
            walk(c);
          }
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
      const list = this._listeners.get(type);
      if (!list) return;
      const i = list.indexOf(fn);
      if (i !== -1) list.splice(i, 1);
    }
    dispatchEvent(ev) {
      ev.target = ev.target || this;
      let cur = this;
      while (cur) {
        const list = cur._listeners?.get(ev.type);
        if (list) {
          for (const fn of [...list]) {
            fn.call(cur, ev);
            if (ev._stopped) return !ev.defaultPrevented;
          }
        }
        cur = cur.parentNode || (cur === this.ownerDocument?.documentElement ? this.ownerDocument : null);
      }
      return !ev.defaultPrevented;
    }
    focus() {
      const prev = this.ownerDocument.activeElement;
      this.ownerDocument.activeElement = this;
      if (prev && prev !== this) prev.dispatchEvent(makeEvent("blur", prev));
    }
    blur() {
      if (this.ownerDocument.activeElement === this) {
        this.ownerDocument.activeElement = this.ownerDocument.body;
      }
      this.dispatchEvent(makeEvent("blur", this));
    }
    select() {}
    scrollIntoView() {}
    getBoundingClientRect() { return { left: 10, top: 10, right: 110, bottom: 30, width: 100, height: 20 }; }
    click() {
      this.focus();
      this.dispatchEvent(makeEvent("click", this));
    }
  }

  function makeEvent(type, target, extra = {}) {
    const ev = {
      type,
      target,
      defaultPrevented: false,
      _stopped: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this._stopped = true; },
      ...extra,
    };
    return ev;
  }

  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCaf = globalThis.cancelAnimationFrame;

  const docListeners = new Map();
  const doc = {
    nodeType: 9,
    _listeners: docListeners,
    documentElement: null,
    head: null,
    body: null,
    activeElement: null,
    createElement(tag) { return new MiniNode(tag, doc, 1); },
    createElementNS(_, tag) { return new MiniNode(tag, doc, 1); },
    createTextNode(txt) {
      const n = new MiniNode("#text", doc, 3);
      n._text = String(txt ?? "");
      return n;
    },
    createDocumentFragment() { return new MiniNode("#fragment", doc, 11); },
    contains(el) { return doc.documentElement.contains(el); },
    getElementById(id) { return doc.documentElement.querySelector(`#${id}`); },
    querySelectorAll(sel) { return doc.documentElement.querySelectorAll(sel); },
    querySelector(sel) { return doc.documentElement.querySelector(sel); },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type);
      if (!list) return;
      const i = list.indexOf(fn);
      if (i !== -1) list.splice(i, 1);
    },
    dispatchEvent(ev) {
      const list = docListeners.get(ev.type) || [];
      for (const fn of [...list]) {
        fn.call(doc, ev);
        if (ev._stopped) break;
      }
      return !ev.defaultPrevented;
    },
  };
  doc.documentElement = new MiniNode("html", doc, 1);
  doc.head = new MiniNode("head", doc, 1);
  doc.body = new MiniNode("body", doc, 1);
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);
  doc.activeElement = doc.body;

  globalThis.document = doc;
  globalThis.window = {
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener() {},
    removeEventListener() {},
    getSelection() { return { rangeCount: 0, removeAllRanges() {}, addRange() {} }; },
  };
  globalThis.requestAnimationFrame = (fn) => { fn(); return 1; };
  globalThis.cancelAnimationFrame = () => {};

  try {
    const { createEditor } = await import("./public/editor.js");

    const editorSection = doc.createElement("section");
    const container = doc.createElement("div");
    const titleInput = doc.createElement("input");
    titleInput.id = "title-input";
    const modal = doc.createElement("div");
    modal.setAttribute("aria-modal", "true");
    modal.hidden = true;
    editorSection.appendChild(titleInput);
    editorSection.appendChild(container);
    doc.body.appendChild(editorSection);
    doc.body.appendChild(modal);

    const ed = createEditor({
      root: editorSection,
      container,
      callbacks: {
        onChange() {},
        getNotes: () => [],
        getFeatures: () => ({}),
      },
    });

    const pressCtrlZ = (target = doc.activeElement || doc.body, extra = {}) => {
      const ev = makeEvent("keydown", target, { key: "z", ctrlKey: true, shiftKey: false, altKey: false, metaKey: false, ...extra });
      if (target && target !== doc && typeof target.dispatchEvent === "function") target.dispatchEvent(ev);
      else doc.dispatchEvent(ev);
      return ev;
    };
    const pressCtrlY = (target = doc.activeElement || doc.body) => {
      const ev = makeEvent("keydown", target, { key: "y", ctrlKey: true, shiftKey: false, altKey: false, metaKey: false });
      if (target && target !== doc && typeof target.dispatchEvent === "function") target.dispatchEvent(ev);
      else doc.dispatchEvent(ev);
      return ev;
    };

    // 1) Markdown tablosunda satır sil -> odak body'ye düşse bile Ctrl+Z satırı geri getirir, Ctrl+Y yineler
    ed.setBlocks([
      {
        id: "tbl-1",
        type: "table",
        headers: ["Ürün", "Fiyat"],
        aligns: ["", ""],
        rows: [["Elma", "10"], ["Armut", "20"]],
      },
    ]);
    const rmBtns = container.querySelectorAll(".md-table-row-del");
    assert.equal(rmBtns.length, 2);
    rmBtns[0].click();
    assert.equal(ed.getBlocks()[0].rows.length, 1);
    assert.equal(ed.getBlocks()[0].rows[0][0], "Armut");
    assert.equal(doc.activeElement, doc.body, "yeniden çizim sonrası odak gövdeye düşer");

    const ev1 = pressCtrlZ();
    assert.equal(ev1.defaultPrevented, true);
    assert.equal(ed.getBlocks()[0].rows.length, 2, "Ctrl+Z silinen tablo satırını geri getirmeli");
    assert.equal(ed.getBlocks()[0].rows[0][0], "Elma");

    const evRedo = pressCtrlY();
    assert.equal(evRedo.defaultPrevented, true);
    assert.equal(ed.getBlocks()[0].rows.length, 1, "Ctrl+Y silmeyi yinelemeli");

    pressCtrlZ();
    assert.equal(ed.getBlocks()[0].rows.length, 2, "ikinci Ctrl+Z de çalışmalı");

    // 2) Markdown tablosunda son sütunu sil -> Ctrl+Z geri getirir
    const delColBtn = container.querySelectorAll(".md-table-add-row").find((b) => b.textContent.includes("Son sütunu sil"));
    assert.ok(delColBtn);
    delColBtn.click();
    assert.deepEqual(ed.getBlocks()[0].headers, ["Ürün"]);
    assert.equal(doc.activeElement, doc.body);
    pressCtrlZ();
    assert.deepEqual(ed.getBlocks()[0].headers, ["Ürün", "Fiyat"]);
    assert.equal(ed.getBlocks()[0].rows[0][1], "10");

    // 3) Markdown tablo hücresinden metin sil + blur -> odak body'deyken Ctrl+Z geri getirir
    const firstCell = container.querySelector('[data-trow="0"][data-tcol="0"]');
    firstCell.click();
    const cellInp = firstCell.querySelector(".md-table-input");
    assert.ok(cellInp);
    cellInp.value = "";
    cellInp.dispatchEvent(makeEvent("input", cellInp));
    cellInp.blur();
    assert.equal(ed.getBlocks()[0].rows[0][0], "");
    assert.equal(doc.activeElement, doc.body);
    pressCtrlZ();
    assert.equal(ed.getBlocks()[0].rows[0][0], "Elma");

    // 4) Veritabanı tablosunda satır sil -> Ctrl+Z geri getirir
    ed.setBlocks([
      {
        id: "db-1",
        type: "database",
        data: {
          title: "İşlemler",
          columns: [
            { id: "title", name: "Parite", type: "title" },
            { id: "note", name: "Not", type: "text" },
            { id: "pnl", name: "PnL", type: "number" },
          ],
          rows: [
            { id: "r1", values: { title: "BTCUSDT", note: "Long", pnl: 150 }, notes: "", images: [] },
            { id: "r2", values: { title: "ETHUSDT", note: "Short", pnl: -50 }, notes: "", images: [] },
          ],
          views: { activeView: "table", table: true, gallery: false },
        },
      },
    ]);
    const dbRmBtns = container.querySelectorAll(".db-row-del");
    assert.equal(dbRmBtns.length, 2);
    dbRmBtns[0].click();
    assert.equal(ed.getBlocks()[0].data.rows.length, 1);
    assert.equal(doc.activeElement, doc.body);
    pressCtrlZ();
    assert.equal(ed.getBlocks()[0].data.rows.length, 2, "Ctrl+Z veritabanından silinen satırı geri getirmeli");
    assert.equal(ed.getBlocks()[0].data.rows[0].values.title, "BTCUSDT");

    // 5) Veritabanı metin hücresinde metin silip HÜCREDEN ÇIKMADAN Ctrl+Z basıldığında anında geri alınır
    const titleCellInp = container.querySelector(".db-cell-title-input");
    assert.ok(titleCellInp);
    titleCellInp.focus();
    titleCellInp.value = "";
    titleCellInp.dispatchEvent(makeEvent("input", titleCellInp));
    assert.equal(ed.getBlocks()[0].data.rows[0].values.title, "");
    pressCtrlZ(titleCellInp);
    assert.equal(ed.getBlocks()[0].data.rows[0].values.title, "BTCUSDT", "hücre odağındayken Ctrl+Z silinen metni geri getirmeli");

    // 6) Veritabanı sayı hücresinde sayıyı silip HÜCREDEN ÇIKMADAN Ctrl+Z basıldığında anında geri alınır
    const numBtn = container.querySelector(".db-num-cell");
    assert.ok(numBtn);
    numBtn.click();
    const numInp = container.querySelector(".db-cell-num-input");
    assert.ok(numInp);
    numInp.value = "";
    numInp.dispatchEvent(makeEvent("input", numInp));
    assert.equal(ed.getBlocks()[0].data.rows[0].values.pnl, "");
    pressCtrlZ(numInp);
    assert.equal(ed.getBlocks()[0].data.rows[0].values.pnl, 150, "sayı hücresindeyken Ctrl+Z silinen değeri geri getirmeli");

    // 7) Harici input (#title-input), açık modal veya gizli üst kapsayıcıda Ctrl+Z editörü tetiklemez
    container.querySelectorAll(".db-row-del")[0].click();
    assert.equal(ed.getBlocks()[0].data.rows.length, 1);

    titleInput.focus();
    const evExt = pressCtrlZ(titleInput);
    assert.equal(evExt.defaultPrevented, false);
    assert.equal(ed.getBlocks()[0].data.rows.length, 1, "başlık girdisindeyken editör undo tetiklenmemeli");

    doc.activeElement = doc.body;
    modal.hidden = false;
    const evModal = pressCtrlZ(doc.body);
    assert.equal(evModal.defaultPrevented, false);
    assert.equal(ed.getBlocks()[0].data.rows.length, 1, "açık modal varken editör undo tetiklenmemeli");
    modal.hidden = true;

    editorSection.hidden = true;
    const evHidden = pressCtrlZ(doc.body);
    assert.equal(evHidden.defaultPrevented, false);
    assert.equal(ed.getBlocks()[0].data.rows.length, 1, "editör bölümü gizliyken (Canvas vb.) undo tetiklenmemeli");
    editorSection.hidden = false;

    // Görünür ve modalsız duruma dönünce Ctrl+Z satırı geri getirir
    pressCtrlZ(doc.body);
    assert.equal(ed.getBlocks()[0].data.rows.length, 2);
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCaf;
  }
});

// ---------------------------------------------------------------- public/audio.js

test("audio.js: bitirince otomatik kaydet, yanlışlıkla yeniden kayıtta iptal ile koru, bitirince değiştir", async () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevNav = globalThis.navigator;
  const prevMR = globalThis.MediaRecorder;
  const prevCreateObj = URL.createObjectURL;
  const prevRevokeObj = URL.revokeObjectURL;

  function makeStubEl(tag = "div", id = "") {
    const listeners = new Map();
    const attrs = new Map();
    const classes = new Set();
    const node = {
      tagName: tag.toUpperCase(),
      id,
      className: "",
      textContent: "",
      value: "",
      hidden: false,
      disabled: false,
      dataset: {},
      style: {},
      children: [],
      classList: {
        add: (...c) => c.forEach((x) => classes.add(x)),
        remove: (...c) => c.forEach((x) => classes.delete(x)),
        toggle: (c, force) => (force === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (force ? classes.add(c) : classes.delete(c))),
        contains: (c) => classes.has(c),
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      removeAttribute: (k) => attrs.delete(k),
      getAttribute: (k) => attrs.get(k) ?? null,
      appendChild: (c) => { node.children.push(c); return c; },
      append: (...cs) => cs.forEach((c) => node.children.push(c)),
      addEventListener: (t, fn) => {
        if (!listeners.has(t)) listeners.set(t, []);
        listeners.get(t).push(fn);
      },
      dispatchEvent: (ev) => {
        for (const fn of listeners.get(ev.type) || []) fn(ev);
      },
      click: () => node.dispatchEvent({ type: "click", preventDefault() {} }),
      pause() {},
      load() {},
      focus() {},
      select() {},
      querySelector: (sel) => (sel.startsWith("#") ? byId.get(sel.slice(1)) || null : null),
    };
    if (id) byId.set(id, node);
    return node;
  }

  const byId = new Map();
  const panelEl = makeStubEl("aside", "audio-panel");
  panelEl.hidden = true;
  const triggerBtn = makeStubEl("button", "audio-btn");
  for (const [tag, id] of [
    ["button", "audio-panel-close"],
    ["button", "audio-tab-record"],
    ["button", "audio-tab-library"],
    ["div", "audio-pane-record"],
    ["div", "audio-pane-library"],
    ["span", "audio-folder-label"],
    ["input", "audio-name-input"],
    ["span", "audio-ext-badge"],
    ["span", "audio-status-dot"],
    ["span", "audio-status-text"],
    ["span", "audio-timer"],
    ["div", "audio-viz"],
    ["p", "audio-replace-hint"],
    ["p", "audio-error-box"],
    ["div", "audio-controls-idle"],
    ["div", "audio-controls-active"],
    ["div", "audio-controls-review"],
    ["button", "audio-start-btn"],
    ["button", "audio-pause-btn"],
    ["button", "audio-stop-btn"],
    ["button", "audio-cancel-btn"],
    ["audio", "audio-preview-player"],
    ["button", "audio-save-insert-btn"],
    ["button", "audio-save-only-btn"],
    ["button", "audio-new-btn"],
    ["button", "audio-retry-btn"],
    ["input", "audio-library-search"],
    ["div", "audio-library-list"],
    ["button", "audio-library-refresh"],
  ]) {
    makeStubEl(tag, id);
  }

  const winListeners = new Map();
  const fakeDoc = {
    body: makeStubEl("body"),
    createElement: (tag) => makeStubEl(tag),
    createElementNS: (_ns, tag) => makeStubEl(tag),
  };
  const fakeWin = {
    addEventListener: (t, fn) => {
      if (!winListeners.has(t)) winListeners.set(t, []);
      winListeners.get(t).push(fn);
    },
  };

  let createdRecorders = [];
  class FakeMediaRecorder {
    static isTypeSupported(mime) { return mime === "audio/webm;codecs=opus"; }
    constructor(_stream, opts) {
      this.mimeType = opts?.mimeType || "audio/webm";
      this.state = "inactive";
      this._listeners = new Map();
      createdRecorders.push(this);
    }
    addEventListener(t, fn) {
      if (!this._listeners.has(t)) this._listeners.set(t, []);
      this._listeners.get(t).push(fn);
    }
    _emit(t, ev = {}) {
      for (const fn of this._listeners.get(t) || []) fn(ev);
    }
    start() { this.state = "recording"; }
    pause() { this.state = "paused"; }
    resume() { this.state = "recording"; }
    stop() {
      if (this.state === "inactive") return;
      this.state = "inactive";
      const rec = this;
      queueMicrotask(() => {
        rec._emit("dataavailable", { data: new Blob(["ses-verisi"], { type: "audio/webm" }) });
        rec._emit("stop");
      });
    }
  }

  let blobCounter = 0;
  const revokedUrls = [];
  const savedCalls = [];
  const deletedPaths = [];
  const insertedAudios = [];
  const toasts = [];
  let confirmCalls = 0;

  globalThis.document = fakeDoc;
  globalThis.window = fakeWin;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }),
      },
    },
  });
  globalThis.MediaRecorder = FakeMediaRecorder;
  URL.createObjectURL = () => `blob:test-${++blobCounter}`;
  URL.revokeObjectURL = (u) => { revokedUrls.push(u); };

  const flush = async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  };

  try {
    const rec = createAudioRecorder({
      panelEl,
      triggerBtn,
      getContext: () => ({ notePath: "Gunluk/Not.md", folder: "Gunluk", noteBase: "Not" }),
      async onSaveAudio(payload) {
        savedCalls.push(payload);
        const name = payload.fileName;
        const path = payload.folder ? `${payload.folder}/${name}` : name;
        return {
          ok: true,
          audio: {
            name,
            path,
            folder: payload.folder,
            ...(payload.replacePath ? { replacedPath: payload.replacePath, replacedTrashPath: `.trash/old-${name}` } : {}),
          },
        };
      },
      async onDeleteAudio(p) {
        deletedPaths.push(p);
        return { ok: true, trashed: true };
      },
      async onConfirm() {
        confirmCalls += 1;
        return true;
      },
      onInsertAudio(audio) { insertedAudios.push(audio); },
      onToast(msg, kind) { toasts.push({ msg, kind }); },
    });

    rec.open();

    // 1) Kaydı başlat ve bitir -> otomatik kaydetmeli
    byId.get("audio-start-btn").click();
    await flush();
    assert.equal(panelEl.dataset.mode, "recording");

    byId.get("audio-stop-btn").click();
    await flush();
    assert.equal(panelEl.dataset.mode, "review");
    assert.equal(savedCalls.length, 1, "Kaydı bitirince otomatik kaydedilmeli");
    assert.equal(savedCalls[0].fileName, "Not-ses.webm");
    assert.equal(savedCalls[0].replacePath, undefined);
    assert.match(byId.get("audio-status-text").textContent, /Kaydedildi · Not-ses\.webm/);
    assert.equal(byId.get("audio-save-insert-btn").hidden, false);
    assert.equal(byId.get("audio-save-only-btn").hidden, true);

    // 2) Yanlışlıkla "Yeniden Kaydet"e bas -> eski kayıt SİLİNMEMELİ, yeni kayıt başlamalı
    byId.get("audio-retry-btn").click();
    await flush();
    assert.equal(panelEl.dataset.mode, "recording");
    assert.equal(deletedPaths.length, 0, "Yeniden Kaydet tıklanınca eski kayıt hemen silinmemeli");
    assert.equal(byId.get("audio-replace-hint").hidden, false);
    assert.match(byId.get("audio-replace-hint").textContent, /Not-ses\.webm/);

    // 3) Hemen (<3sn) "İptal"e bas -> onaysız anında iptal edip eski kayda dönmeli, eski kayıt korunmalı
    byId.get("audio-cancel-btn").click();
    await flush();
    assert.equal(confirmCalls, 0, "Yanlışlıkla tıklamada 3sn altı iptal onay istemeden geri dönmeli");
    assert.equal(panelEl.dataset.mode, "review");
    assert.equal(savedCalls.length, 1, "İptal edilen yeniden kayıt kaydedilmemeli");
    assert.equal(deletedPaths.length, 0, "İptal edilince eski kayıt silinmemeli");
    assert.match(byId.get("audio-status-text").textContent, /Kaydedildi · Not-ses\.webm/);
    assert.equal(byId.get("audio-replace-hint").hidden, true);

    // 4) Gerçekten yeniden kaydet ve "Kaydı Bitir"e bas -> replacePath ile eskiyi değiştirerek kaydetmeli
    byId.get("audio-retry-btn").click();
    await flush();
    assert.equal(panelEl.dataset.mode, "recording");
    byId.get("audio-stop-btn").click();
    await flush();
    assert.equal(panelEl.dataset.mode, "review");
    assert.equal(savedCalls.length, 2, "Yeni kayıt otomatik kaydedilmeli");
    assert.equal(savedCalls[1].replacePath, "Gunluk/Not-ses.webm", "Bitirince önceki kayıt replacePath ile çöpe taşınmalı");
    assert.equal(deletedPaths.length, 0, "Sunucu atomik değiştirdiği için ayrıca DELETE gerekmemeli");
    assert.ok(toasts.some((t) => /çöp kutusuna taşındı/.test(t.msg)), "Çöp kutusuna taşındığı bildirilmeli");

    // 5) "Nota Ekle" butonu kaydedilen sesi nota eklemeli
    byId.get("audio-save-insert-btn").click();
    assert.equal(insertedAudios.length, 1);
    assert.equal(insertedAudios[0].embedTarget, "Not-ses.webm");

    // 6) "Yeni Kayıt" eskiyi silmeden idle durumuna dönmeli
    byId.get("audio-new-btn").click();
    assert.equal(panelEl.dataset.mode, "idle");
    assert.equal(deletedPaths.length, 0);
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: prevNav });
    globalThis.MediaRecorder = prevMR;
    URL.createObjectURL = prevCreateObj;
    URL.revokeObjectURL = prevRevokeObj;
  }
});
