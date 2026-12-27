// markdown.test.mjs — node:test ile kayıpsız roundtrip regresyon testleri.
// Çalıştır: node --test public/markdown.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseBlocks, serializeBlocks, parseInline, serializeInlineTokens,
  analyzeRichSafety, wikilinkFor, noteBasename, parseYouTubeId,
  parseFrontmatter, assetNameFromHref, assetHref, rewriteWikiTargets,
  foldTr, foldWikiTr, fenceInfoWithLang, stripInline, countWordsInBlocks,
  stripDatabaseRowsFromMarkdown,
} from "./markdown.js";

const roundtrip = (md) => serializeBlocks(parseBlocks(md));

test("nested list indent korunur", () => {
  const md = "- dış\n  - iç\n    - daha iç\n- dış iki";
  const blocks = parseBlocks(md);
  assert.equal(blocks[1].indent, 2);
  assert.equal(blocks[2].indent, 4);
  assert.equal(roundtrip(md), md);
});

test("numbered start korunur, yeni grup kendi numarasıyla başlar", () => {
  const md = "3. a\n4. b";
  assert.equal(roundtrip(md), md);
  const md2 = "3. a\n\n5. c\n6. d";
  assert.equal(roundtrip(md2), md2);
  const blocks = parseBlocks(md);
  assert.equal(blocks[0].number, 3);
});

test("tilde fence ve uzun fence", () => {
  const md = "~~~\nconst x = 1;\n~~~";
  assert.equal(roundtrip(md), md);
  const md2 = "````\n```\niçeride fence\n```\n````";
  const blocks = parseBlocks(md2);
  assert.equal(blocks[0].type, "code");
  assert.equal(blocks[0].fence, "````");
  assert.equal(roundtrip(md2), md2);
  const md3 = "~~~python\nprint(1)\n~~~";
  assert.equal(roundtrip(md3), md3);
});

test("image boyut/alias embedRaw olarak korunur", () => {
  const md = "![[resim.png|300]]";
  const blocks = parseBlocks(md);
  assert.equal(blocks[0].type, "image");
  assert.equal(blocks[0].name, "resim.png");
  assert.equal(blocks[0].embedRaw, "resim.png|300");
  assert.equal(roundtrip(md), md);
});

test("non-image embed standart linke çevrilmez", () => {
  const md = "![[rapor.pdf]]";
  const blocks = parseBlocks(md);
  assert.equal(blocks[0].type, "file");
  assert.equal(roundtrip(md), md);
  const std = "[rapor.pdf](./assets/rapor.pdf)";
  assert.equal(roundtrip(std), std);
});

test("H4-H6 parse/render/serialize", () => {
  const md = "#### Dört\n\n##### Beş\n\n###### Altı";
  const blocks = parseBlocks(md);
  assert.deepEqual(blocks.map((b) => b.level), [4, 5, 6]);
  assert.equal(roundtrip(md), md);
});

test("strong trailing space dışarı taşınır, boş strong kaybolur", () => {
  assert.equal(
    serializeInlineTokens(parseInline("Merhaba **dünya **")),
    "Merhaba **dünya** ",
  );
  assert.equal(
    serializeInlineTokens(parseInline("a **** b")),
    "a **** b",
  );
  const emptyStrong = serializeInlineTokens([
    { type: "text", text: "x " },
    { type: "strong", children: [{ type: "text", text: "  " }] },
    { type: "text", text: " y" },
  ]);
  assert.equal(emptyStrong, "x    y");
  const leadTrail = serializeInlineTokens(parseInline("** dünya **"));
  assert.equal(leadTrail, " **dünya** ");
});

test("backslash escape safety detection", () => {
  assert.equal(analyzeRichSafety("normal metin **kalın**"), true);
  assert.equal(analyzeRichSafety("kaçış \\*yıldız\\*"), false);
  assert.equal(analyzeRichSafety("\\[köşeli\\]"), false);
  assert.equal(analyzeRichSafety("```\n\\* kod içinde güvenli\n```"), true);
  assert.equal(analyzeRichSafety("satır içi `\\*` kod güvenli"), true);
});

test("wikilink unchanged roundtrip", () => {
  const md = "Bağlantı [[Diğer Not#Başlık|görünen]] ve [[Sade]] burada.";
  assert.equal(roundtrip(md), md);
});

test("wikilink hedefi dosya adı gövdesidir (frontmatter title değil)", () => {
  assert.equal(noteBasename("Toplantı 2026.md"), "Toplantı 2026");
  assert.equal(noteBasename("Projeler/Toplantı 2026.md"), "Toplantı 2026");
  const noteFromIndex = { path: "Projeler/Toplantı 2026.md", title: "Toplantı: 2026" };
  assert.equal(wikilinkFor(noteFromIndex), "[[Toplantı 2026]]");
  assert.equal(wikilinkFor(noteFromIndex, "Kararlar"), "[[Toplantı 2026#Kararlar]]");
});

test("YouTube köşeli parantezli başlık bağlantıyı bozmaz", () => {
  const out = serializeBlocks([{
    id: "t1", type: "youtube",
    url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    videoId: "dQw4w9WgXcQ",
    title: "Video [kesit] başlığı",
    authorName: "", thumbnail: "", status: "ready", warning: "",
  }]);
  assert.equal(out, "[Video kesit başlığı](https://www.youtube.com/watch?v=dQw4w9WgXcQ)");
});

test("YouTube parser backend ile hizalı", () => {
  assert.equal(parseYouTubeId("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(parseYouTubeId("https://youtube.com/v/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(parseYouTubeId("https://www.youtube.com/live/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(parseYouTubeId("https://m.youtube.com/watch?v=dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(parseYouTubeId("https://music.youtube.com/watch?v=dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(parseYouTubeId("https://youtu.be/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
});

test("temel bloklar birebir roundtrip", () => {
  const md = "# Başlık\n\nPara **kalın** *italik* `kod`.\n\n- [ ] iş\n- [x] bitti\n\n> alıntı\n\n---\n\nSon.";
  assert.equal(roundtrip(md), md);
});

test("# ile biten başlık metni korunur", () => {
  assert.equal(roundtrip("# C#"), "# C#");
  assert.equal(roundtrip("## F# ve notlar"), "## F# ve notlar");
  assert.equal(roundtrip("## Kapanış ###"), "## Kapanış");
});

test("fence info string'i (dil + nitelik) birebir korunur", () => {
  const md = '```js title="örnek"\nconst x = 1;\n```';
  assert.equal(roundtrip(md), md);
  assert.equal(roundtrip("~~~python {#id .cls}\nprint(1)\n~~~"), "~~~python {#id .cls}\nprint(1)\n~~~");
  assert.equal(roundtrip("``` js\nx\n```"), "``` js\nx\n```");
});

test("satır içi görsel ve boyutlu embed ham biçimini korur", () => {
  const inline = "Metin ![açıklama](./assets/resim.png) son";
  assert.equal(roundtrip(inline), inline);
  const embed = "Metin ![[resim.png|300]] son";
  assert.equal(roundtrip(embed), embed);
  const im = serializeInlineTokens(parseInline("![açıklama](https://example.com/x.png)"));
  assert.equal(im, "![açıklama](https://example.com/x.png)");
});

test("standart görsel ve dosya bağlantısının etiketi korunur", () => {
  assert.equal(roundtrip("![Açıklama](./assets/resim.png)"), "![Açıklama](./assets/resim.png)");
  assert.equal(roundtrip("[Yıllık rapor](./assets/rapor.pdf)"), "[Yıllık rapor](./assets/rapor.pdf)");
});

test("asset yolları alt klasör ve özel karakterlerde doğru üretilir", () => {
  assert.equal(assetNameFromHref("./assets/a b.pdf"), "a b.pdf");
  assert.equal(assetNameFromHref("../assets/a%20b.pdf"), "a b.pdf");
  assert.equal(assetNameFromHref("/assets/a%20b.pdf"), "a b.pdf");
  assert.equal(assetNameFromHref("/api/assets/a%20b.pdf"), "a b.pdf");
  assert.equal(assetNameFromHref("../assets/../gizli.pdf"), null);
  assert.equal(assetHref("a b (1).pdf", "Not.md"), "./assets/a%20b%20%281%29.pdf");
  assert.equal(assetHref("a b.pdf", "Projeler/Not.md"), "../assets/a%20b.pdf");
  assert.equal(assetHref("a b.pdf", "Projeler/2026/Not.md"), "../../assets/a%20b.pdf");
  const serialized = serializeBlocks([{ id: "f", type: "file", name: "a b.pdf" }], { notePath: "Projeler/Not.md" });
  assert.equal(serialized, "[a b.pdf](../assets/a%20b.pdf)");
});

test("frontmatter: boş, BOM ve ... kapanışı", () => {
  assert.deepEqual(parseFrontmatter("---\n---\nGövde"), { frontmatter: "---\n---\n", body: "Gövde" });
  const bom = parseFrontmatter("\uFEFF---\ntitle: X\n...\nGövde");
  assert.equal(bom.frontmatter, "\uFEFF---\ntitle: X\n...\n");
  assert.equal(bom.body, "Gövde");
  const plain = parseFrontmatter("Gövde");
  assert.equal(plain.frontmatter, "");
  assert.equal(plain.body, "Gövde");
});

test("karışık listelerde gereksiz boş satır eklenmez", () => {
  const md = "3. üç\n4. dört\n   - iç madde\n     - daha iç";
  assert.equal(roundtrip(md), md);
  const loose = "- bir\n\n- iki";
  assert.equal(roundtrip(loose), loose);
});

test("wikilink adı değişimi yalnızca tam hedefi günceller", () => {
  const src = "[[Not]] [[Not#Bölüm]] [[Not|Etiket]] [[Notlar]] [[Klasör/Not]]";
  assert.equal(
    rewriteWikiTargets(src, ["Not"], "Yeni"),
    "[[Yeni]] [[Yeni#Bölüm]] [[Yeni|Etiket]] [[Notlar]] [[Klasör/Yeni]]",
  );
  assert.equal(rewriteWikiTargets("[[Not.md]]", ["Not"], "Yeni"), "[[Yeni]]");
});

test("wikilink adı değişimi fenced ve satır içi kodu atlar", () => {
  const src = [
    "[[Not]] ve `[[Not]]`",
    "```md",
    "[[Not]]",
    "```",
    "~~~",
    "[[Not]]",
    "~~~",
    "Son [[Not#Bölüm]]",
  ].join("\n");
  assert.equal(rewriteWikiTargets(src, ["Not"], "Yeni"), [
    "[[Yeni]] ve `[[Not]]`",
    "```md",
    "[[Not]]",
    "```",
    "~~~",
    "[[Not]]",
    "~~~",
    "Son [[Yeni#Bölüm]]",
  ].join("\n"));
});

test("çoklu backtick kodu ve kod içeren wikilink alias'ı doğru işlenir", () => {
  assert.equal(
    rewriteWikiTargets("``[[Not]]`` ve [[Not]]", ["Not"], "Yeni"),
    "``[[Not]]`` ve [[Yeni]]",
  );
  assert.equal(
    rewriteWikiTargets("[[Not|`x` etiket]]", ["Not"], "Yeni"),
    "[[Yeni|`x` etiket]]",
  );
  assert.equal(
    rewriteWikiTargets("[[Not#`x` başlık]]", ["Not"], "Yeni"),
    "[[Yeni#`x` başlık]]",
  );
});

test("info string'li satır fenced kod bloğunu kapatmaz", () => {
  const src = [
    "```markdown",
    "[[Not]]",
    "```js",
    "[[Not]]",
    "```",
    "[[Not]]",
  ].join("\n");
  assert.equal(rewriteWikiTargets(src, ["Not"], "Yeni"), [
    "```markdown",
    "[[Not]]",
    "```js",
    "[[Not]]",
    "```",
    "[[Yeni]]",
  ].join("\n"));
});

test("backtick içeren info string'i fence sayılmaz", () => {
  const src = "```[[Not]]``` [[Not]]\n[[Not]]";
  assert.equal(rewriteWikiTargets(src, ["Not"], "Yeni"),
    "```[[Not]]``` [[Yeni]]\n[[Yeni]]");
});

test("çok satırlı kod aralığı ve kaçışlı backtick doğru atlanır", () => {
  const src = "`[[Not]]\n[[Not]]`\n[[Not]]";
  assert.equal(rewriteWikiTargets(src, ["Not"], "Yeni"),
    "`[[Not]]\n[[Not]]`\n[[Yeni]]");
  assert.equal(rewriteWikiTargets("` [[Not]]", ["Not"], "Yeni"), "` [[Yeni]]");
  assert.equal(rewriteWikiTargets("\\`[[Not]]\\`", ["Not"], "Yeni"), "\\`[[Yeni]]\\`");

  // Ardışık alıntı satırları tek bloktur; kod aralığı satırlar arasında sürer.
  assert.equal(
    rewriteWikiTargets("> `[[Not]]\n> [[Not]]`\n> [[Not]]", ["Not"], "Yeni"),
    "> `[[Not]]\n> [[Not]]`\n> [[Yeni]]",
  );
  // Blok sınırları (gömme, boş madde) kod aralığını keser; aradaki tick düzdür.
  assert.equal(
    rewriteWikiTargets("`[[Not]]\n![[resim.png]]\n[[Not]]`\n[[Not]]", ["Not"], "Yeni"),
    "`[[Yeni]]\n![[resim.png]]\n[[Yeni]]`\n[[Yeni]]",
  );
  assert.equal(
    rewriteWikiTargets("`[[Not]]\n-\n[[Not]]`\n[[Not]]", ["Not"], "Yeni"),
    "`[[Yeni]]\n-\n[[Yeni]]`\n[[Yeni]]",
  );
  // İki boşluklu ## parseBlocks'ta başlık değil, paragraf devamıdır.
  assert.equal(
    rewriteWikiTargets("`[[Not]]\n  ## Başlık ` [[Not]]\n[[Not]]", ["Not"], "Yeni"),
    "`[[Not]]\n  ## Başlık ` [[Yeni]]\n[[Yeni]]",
  );
});

test("alias içindeki biçim başlık metninden arındırılır", () => {
  assert.equal(stripInline("[[Diğer|**Kararlar**]]"), "Kararlar");
  assert.equal(stripInline("[[Diğer|`Kararlar`]]"), "Kararlar");
  assert.equal(stripInline("[[#**Kararlar**]]"), "Kararlar");
  assert.equal(stripInline("***Kararlar***"), "Kararlar");
});

test("wikilink kimliği Türkçe I/İ ayrımını korur", () => {
  assert.notEqual(foldWikiTr("Ilık"), foldWikiTr("ilik"));
  assert.equal(rewriteWikiTargets("[[Ilık]] [[ilik]] [[ILIK]]", ["Ilık"], "Yeni"), "[[Yeni]] [[ilik]] [[Yeni]]");
});

test("fence dili değişirken diğer info nitelikleri korunur", () => {
  assert.equal(fenceInfoWithLang('js title="x"', "py"), 'py title="x"');
  assert.equal(fenceInfoWithLang(" js", "py"), " py");
  assert.equal(fenceInfoWithLang("js", ""), "");
  assert.equal(fenceInfoWithLang('js title="x"', ""), ' title="x"');
  const blocks = parseBlocks('```js title="x"\nconst x = 1;\n```');
  blocks[0].lang = "py";
  assert.equal(serializeBlocks(blocks), '```py title="x"\nconst x = 1;\n```');
});

test("zengin editörün temsil edemediği yapılar güvenli sayılmaz", () => {
  assert.equal(analyzeRichSafety("> alıntı\ndevam"), false);
  assert.equal(analyzeRichSafety("> alıntı\n\nYeni paragraf"), true);
  assert.equal(analyzeRichSafety("    girintili kod"), false);
  assert.equal(analyzeRichSafety("  ```js\n  x\n  ```"), false);
  assert.equal(analyzeRichSafety("- madde\n  - iç"), true);
});

test("üstü çizili ~~metin~~ ayrıştırılır ve serileştirilir", () => {
  const toks = parseInline("eski ~~silindi~~ yeni");
  assert.equal(toks.some((t) => t.type === "del"), true);
  assert.equal(serializeInlineTokens(toks), "eski ~~silindi~~ yeni");
  assert.equal(stripInline("eski ~~silindi~~ yeni"), "eski silindi yeni");
});

test("Obsidian callout bloğu kayıpsız roundtrip yapar", () => {
  const src = "> [!warning] Dikkat\n> İlk satır\n> İkinci satır";
  const blocks = parseBlocks(src);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, "callout");
  assert.equal(blocks[0].calloutType, "warning");
  assert.equal(blocks[0].title, "Dikkat");
  assert.equal(blocks[0].text, "İlk satır\nİkinci satır");
  assert.equal(serializeBlocks(blocks), src);
});

test("HTML details/summary açılır bloğu kayıpsız roundtrip yapar", () => {
  const src = [
    "<details>",
    "<summary>Bölüm 2 Okuma Cevap Anahtarı ve Kısa Türkçe Özeti</summary>",
    "",
    "- **Doğal Özet:** Kadir düzenli çalışır.",
    "- **Cevaplar:** `1-B` · `2-C`",
    "",
    "</details>",
  ].join("\n");
  const blocks = parseBlocks(src);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, "details");
  assert.equal(blocks[0].defaultOpen, false);
  assert.equal(blocks[0].isOpen, false);
  assert.equal(blocks[0].summary, "Bölüm 2 Okuma Cevap Anahtarı ve Kısa Türkçe Özeti");
  assert.equal(blocks[0].text, "- **Doğal Özet:** Kadir düzenli çalışır.\n- **Cevaplar:** `1-B` · `2-C`");
  assert.equal(serializeBlocks(blocks), src);
  assert.ok(countWordsInBlocks(blocks) >= 14);
});

test("details open, tek satır, özetli aynı satır ve özetsiz biçimler korunur", () => {
  const opened = "<details open>\n<summary>Açık</summary>\n\n1. `saves`\n2. `works`\n\n</details>";
  const bOpen = parseBlocks(opened);
  assert.equal(bOpen[0].type, "details");
  assert.equal(bOpen[0].defaultOpen, true);
  assert.equal(bOpen[0].isOpen, true);
  assert.equal(roundtrip(opened), opened);

  const oneLine = "<details><summary>Kısa</summary>Cevap burada</details>";
  const bOne = parseBlocks(oneLine);
  assert.equal(bOne[0].type, "details");
  assert.equal(bOne[0].summary, "Kısa");
  assert.equal(bOne[0].text, "Cevap burada");
  assert.equal(roundtrip(oneLine), oneLine);

  const noSum = "<details>\n\nSadece gövde\n\n</details>";
  const bNoSum = parseBlocks(noSum);
  assert.equal(bNoSum[0].type, "details");
  assert.equal(bNoSum[0].hasSummary, false);
  assert.equal(roundtrip(noSum), noSum);

  const sameLineSum = "<details><summary>Başlık</summary>\n\nİçerik\n\n</details>";
  assert.equal(roundtrip(sameLineSum), sameLineSum);
});

test("iç içe details ve kod bloğu içindeki </details> doğru ayrıştırılır", () => {
  const nested = [
    "<details>",
    "<summary>Dış</summary>",
    "",
    "```html",
    "</details>",
    "```",
    "",
    "<details>",
    "<summary>İç</summary>",
    "",
    "İç cevap",
    "",
    "</details>",
    "",
    "</details>",
  ].join("\n");
  const blocks = parseBlocks(nested);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, "details");
  assert.equal(blocks[0].summary, "Dış");
  assert.equal(serializeBlocks(blocks), nested);

  const inner = parseBlocks(blocks[0].text);
  assert.equal(inner.length, 2);
  assert.equal(inner[0].type, "code");
  assert.equal(inner[1].type, "details");
  assert.equal(inner[1].summary, "İç");
});

test("kapanmamış details belgeyi yutmaz, paragraf olarak kalır", () => {
  const unclosed = "<details>\n<summary>Eksik</summary>\n\nSonraki paragraf";
  const blocks = parseBlocks(unclosed);
  assert.equal(blocks.some((b) => b.type === "details"), false);
  assert.equal(blocks.length, 2);
});

test("ses kaydı blokları (![[...]] ve göreli link) kayıpsız roundtrip yapar", () => {
  const w1 = "![[G01_baseline.webm]]";
  const b1 = parseBlocks(w1);
  assert.equal(b1[0].type, "audio");
  assert.equal(b1[0].name, "G01_baseline.webm");
  assert.equal(roundtrip(w1), w1);

  const w2 = "![[Hafta-1/G02_speaking.m4a|Gün 02 Konuşma]]";
  const b2 = parseBlocks(w2);
  assert.equal(b2[0].type, "audio");
  assert.equal(b2[0].path, "Hafta-1/G02_speaking.m4a");
  assert.equal(b2[0].title, "Gün 02 Konuşma");
  assert.equal(roundtrip(w2), w2);

  const std = "[Ses kaydım](./G01_baseline.ogg)";
  const b3 = parseBlocks(std);
  assert.equal(b3[0].type, "audio");
  assert.equal(b3[0].path, "./G01_baseline.ogg");
  assert.equal(roundtrip(std), std);

  const imgAudio = "![Kayıt](./assets/kayit.mp3)";
  const b4 = parseBlocks(imgAudio);
  assert.equal(b4[0].type, "audio");
  assert.equal(roundtrip(imgAudio), imgAudio);
});

test("standart GFM Markdown tablosu hizalamalarıyla ayrıştırılır ve roundtrip yapar", () => {
  const md = [
    "| Asset | Direction | PnL |",
    "| :--- | :---: | ---: |",
    "| **E/U** | `Long` | $110.00 |",
    "| G/U | Short | -$80.00 |",
  ].join("\n");
  const blocks = parseBlocks(md);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, "table");
  assert.deepEqual(blocks[0].headers, ["Asset", "Direction", "PnL"]);
  assert.deepEqual(blocks[0].aligns, ["left", "center", "right"]);
  assert.equal(blocks[0].rows.length, 2);
  assert.equal(serializeBlocks(blocks), md);
  assert.ok(countWordsInBlocks(blocks) >= 9);
});

test("murekkep-db veritabanı bloğu kayıpsız roundtrip yapar ve şablon sıfırlama çalışır", () => {
  const dbObj = {
    version: 1,
    title: "Trades",
    views: { table: true, gallery: true, galleryTitle: "Trades Gallery", galleryCols: 5, galleryProps: ["winLoss"] },
    columns: [
      { id: "asset", name: "Asset", type: "title", calc: "count" },
      { id: "winLoss", name: "Win/Loss", type: "checkbox", calc: "percentChecked" },
      { id: "pnl", name: "PnL", type: "currency", currency: "$", calc: "sum" },
    ],
    rows: [
      { id: "r1", values: { asset: "E/U", winLoss: true, pnl: 110 }, notes: "10.20 : Güzel setup", images: ["chart1.png"] },
    ],
  };
  const src = `---\ntitle: "Kasım 2026"\n---\n\n\`\`\`murekkep-db\n${JSON.stringify(dbObj, null, 2)}\n\`\`\`\n`;
  const { body } = parseFrontmatter(src);
  const blocks = parseBlocks(body);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, "database");
  assert.equal(blocks[0].data.title, "Trades");
  assert.equal(blocks[0].data.rows[0].values.pnl, 110);
  assert.equal(blocks[0].data.rows[0].images[0], "chart1.png");
  assert.ok(countWordsInBlocks(blocks) >= 4);

  const reserialized = serializeBlocks(blocks);
  const reparsed = parseBlocks(reserialized);
  assert.deepEqual(reparsed[0].data, dbObj);

  const stripped = stripDatabaseRowsFromMarkdown(src);
  const strippedBlocks = parseBlocks(parseFrontmatter(stripped).body);
  assert.equal(strippedBlocks[0].type, "database");
  assert.equal(strippedBlocks[0].data.columns.length, 3);
  assert.equal(strippedBlocks[0].data.rows.length, 0);
});

test("bozuk JSON içeren murekkep-db bloğu kod bloğu olarak güvenle korunur", () => {
  const broken = "```murekkep-db\n{ bozuk json\n```";
  const blocks = parseBlocks(broken);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, "code");
  assert.equal(serializeBlocks(blocks), broken);
});

test("tablo hücresinde kaçışlı pipe (\\|) sütunu bölmeden roundtrip yapar", () => {
  const src = [
    "| İfade | Not |",
    "| --- | --- |",
    "| A \\| B | `x \\| y` ve normal |",
  ].join("\n");
  const blocks = parseBlocks(src);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, "table");
  assert.equal(blocks[0].rows[0][0], "A | B");
  assert.equal(blocks[0].rows[0][1], "`x | y` ve normal");
  const out = serializeBlocks(blocks);
  const reparsed = parseBlocks(out);
  assert.equal(reparsed[0].rows[0][0], "A | B");
  assert.equal(reparsed[0].rows[0][1], "`x | y` ve normal");
});

test("foldTr NFD birleşik üst noktayı siler ve Türkçe büyük/küçük harfi katlar", () => {
  assert.equal(foldTr("i\u0307"), "i");
  assert.equal(foldTr("I\u0307"), "i");
  assert.equal(foldTr("İstanbul"), foldTr("istanbul"));
  assert.equal(foldTr("İstanbul"), "istanbul");
});
