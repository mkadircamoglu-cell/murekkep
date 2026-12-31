import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { createApp, startServer } = require('./server.js');
const { formatLocalIso, isPrivateContent } = require('./lib/activity.js');
const { parseYouTubeUrl, fetchYouTubeInfo } = require('./lib/youtube.js');

let passed = 0;
let failed = 0;
let skipped = 0;
const failures = [];

function assert(cond, message) {
  if (!cond) throw new Error(message || 'doğrulama başarısız');
}

async function test(name, fn) {
  try {
    const result = await fn();
    if (result === 'skip') {
      skipped += 1;
      console.log(`SKIP ${name}`);
    } else {
      passed += 1;
      console.log(`ok   ${name}`);
    }
  } catch (err) {
    failed += 1;
    failures.push(`${name}: ${err.message}`);
    console.log(`FAIL ${name} — ${err.message}`);
  }
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'murekkep-test-'));
const vaultDir = path.join(tmpRoot, 'vault');
let server = null;
let base = '';

async function api(method, route, options = {}) {
  const res = await fetch(`${base}${route}`, {
    method,
    headers: options.headers,
    body: options.body,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* ignore */ }
  return { status: res.status, json, text, headers: res.headers, res };
}

function jsonPost(method, route, payload) {
  return api(method, route, {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

try {
  server = startServer({ port: 0, host: '127.0.0.1', vaultDir });
  await new Promise((resolve, reject) => {
    if (server.listening) return resolve();
    server.once('listening', resolve);
    server.once('error', reject);
  });
  const { port } = server.address();
  base = `http://127.0.0.1:${port}`;
  console.log(`test sunucusu: ${base} (vault: ${vaultDir})`);

  // 1x1 saydam PNG
  const pngBytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=',
    'base64',
  );

  let createdPath = '';
  let renamedPath = '';

  await test('seed: Hoş geldin notu ve assets oluşturuldu', async () => {
    assert(fs.existsSync(path.join(vaultDir, 'Hoş geldin.md')), 'Hoş geldin.md yok');
    assert(fs.existsSync(path.join(vaultDir, 'assets')), 'assets/ yok');
    const seed = fs.readFileSync(path.join(vaultDir, 'Hoş geldin.md'), 'utf8');
    assert(seed.includes('[[Hoş geldin#Bağlantılar]]'), 'seed wikilink içermiyor');
    assert(seed.includes('- [ ]'), 'seed todo içermiyor');
    assert(seed.includes('youtube.com/watch'), 'seed YouTube linki içermiyor');
  });

  await test('health', async () => {
    const r = await api('GET', '/api/health');
    assert(r.status === 200, `status ${r.status}`);
    assert(r.json.ok === true && r.json.name === 'murekkep', 'health şekli yanlış');
    assert(r.json.vault === vaultDir, `vault ${r.json.vault}`);
    assert(Number.isInteger(r.json.notes) && r.json.notes >= 1, 'notes sayısı');
    assert(typeof r.json.time === 'string', 'time yok');
  });

  await test('tree', async () => {
    const r = await api('GET', '/api/tree');
    assert(r.status === 200 && r.json.ok, 'tree ok değil');
    const flat = JSON.stringify(r.json.tree);
    assert(flat.includes('Hoş geldin.md'), 'ağaçta Hoş geldin yok');
    assert(!r.json.tree.some((n) => n.name === 'assets'), 'assets ağaçta olmamalı');
  });

  await test('not oluşturma (POST /api/note)', async () => {
    const r = await jsonPost('POST', '/api/note', {
      title: 'Deneme Notu',
      folder: 'Projeler',
    });
    assert(r.status === 201, `status ${r.status} ${r.text}`);
    assert(r.json.ok && r.json.note, 'note yok');
    createdPath = r.json.note.path;
    assert(createdPath === 'Projeler/Deneme Notu.md', `path ${createdPath}`);
    assert(r.json.note.content.startsWith('---'), 'frontmatter yok');
    assert(r.json.note.content.includes('title: "Deneme Notu"'), 'fm title yok');
    // İskelet boş gövdeli olmalı: frontmatter + boş satır, H1 yok.
    assert(r.json.note.content.endsWith('---\n\n'), `iskelet kuyruğu: ${JSON.stringify(r.json.note.content.slice(-20))}`);
    assert(!r.json.note.content.includes('\n# Deneme Notu'), 'iskelette H1 başlık olmamalı');
    assert(fs.existsSync(path.join(vaultDir, createdPath)), 'dosya yazılmadı');
  });

  await test('not okuma (GET /api/note)', async () => {
    const r = await api('GET', `/api/note?path=${encodeURIComponent(createdPath)}`);
    assert(r.status === 200, `status ${r.status}`);
    assert(r.json.note.path === createdPath, 'path uyuşmuyor');
    assert(r.json.note.title === 'Deneme Notu', `title ${r.json.note.title}`);
    // Boş gövde iskeleti: başlık yalnızca frontmatter'da.
    assert(r.json.note.content.endsWith('---\n\n'), 'iskelet gövdesi boş değil');
    assert(!r.json.note.content.includes('# Deneme Notu'), 'iskelette çift başlık (H1) var');
  });

  await test('güncelleme frontmatter + wikilink korunuyor (PUT)', async () => {
    const content = [
      '---',
      'title: "Özel Başlık"',
      'created: 2026-01-01T00:00:00.000Z',
      'custom: 42',
      '---',
      '',
      '# Toplantı Notları',
      '',
      '## Fikirler',
      '',
      '[[Hoş geldin#Hızlı başlangıç|karşılama]] ve [[Fikirler]] bağlantıları.',
      '',
      '#proje #fikir',
      '',
      '```markdown',
      '[[Dokunulma]] kod içinde kalır',
      '```',
      '',
    ].join('\n');
    const r = await jsonPost('PUT', '/api/note', { path: createdPath, content });
    assert(r.status === 200, `status ${r.status} ${r.text}`);
    const back = await api('GET', `/api/note?path=${encodeURIComponent(createdPath)}`);
    assert(back.json.note.content === content, 'içerik birebir korunmadı');
    assert(back.json.note.title === 'Özel Başlık', `fm title ${back.json.note.title}`);
  });

  await test('index: başlık/tag + Türkçe arama', async () => {
    // Kaynak not: rename link testinde kullanılacak.
    const src = await jsonPost('POST', '/api/note', {
      title: 'Bağlantı Kaynağı',
      content: '# Kaynak\n\n[[Deneme Notu]] ve [[Deneme Notu#Toplantı Notları|toplantı]] ve [[Özel Başlık]] ve [[Deneme Notu.md]] ve [[Deneme Notu.md#Toplantı Notları|toplantı]] ve [[Özel Başlık.md]]\n\n`[[Deneme Notu.md]]` ve ``[[Deneme Notu.md]]`` ve [[Deneme Notu|`x` etiket]] ve [[Deneme Notu#Toplantı Notları|`x`]]\n\n```markdown\n[[Deneme Notu.md]]\n```js\n[[Deneme Notu.md]]\n```\n[[Deneme Notu.md]]\n\n## Fence Sonrası\n',
    });
    assert(src.status === 201, `kaynak not ${src.status}`);
    const fenceHeading = await api('GET', `/api/index?q=${encodeURIComponent('Fence Sonrası')}`);
    assert(
      fenceHeading.json.notes.some((n) => n.path === 'Bağlantı Kaynağı.md'
        && n.headings.some((h) => h.text === 'Fence Sonrası')),
      'info string\'li örnek satır fence\'i kapatmadı; sonraki başlık indexlendi',
    );

    const byHeading = await api('GET', `/api/index?q=${encodeURIComponent('TOPLANTI')}`);
    assert(byHeading.status === 200, 'index status');
    assert(
      byHeading.json.notes.some((n) => n.path === createdPath),
      'TOPLANTI (I→ı) eşleşmedi',
    );
    const found = byHeading.json.notes.find((n) => n.path === createdPath);
    assert(found.headings.some((h) => h.text === 'Toplantı Notları' && h.level === 1), 'heading yok');
    assert(found.title === 'Özel Başlık', 'index title fm başlığı değil');

    const byI = await api('GET', `/api/index?q=${encodeURIComponent('FİKİR')}`);
    assert(
      byI.json.notes.some((n) => n.path === createdPath),
      'FİKİR (İ→i) eşleşmedi',
    );
    const byFold = await api('GET', `/api/index?q=${encodeURIComponent('toplanti')}`);
    assert(
      byFold.json.notes.some((n) => n.path === createdPath),
      'toplanti (i↔ı) eşleşmedi',
    );
    assert(byHeading.json.tags.includes('proje'), `tags: ${byHeading.json.tags}`);
    assert(byHeading.json.tags.includes('fikir'), 'fikir tag yok');
  });

  await test('rename + wikilink güncelleme', async () => {
    const r = await jsonPost('POST', '/api/rename', { path: createdPath, title: 'Güncel İsim' });
    assert(r.status === 200, `status ${r.status} ${r.text}`);
    assert(r.json.oldPath === createdPath, 'oldPath yanlış');
    renamedPath = r.json.note.path;
    assert(renamedPath === 'Projeler/Güncel İsim.md', `yeni path ${renamedPath}`);
    assert(r.json.note.title === 'Güncel İsim', `yeni title ${r.json.note.title}`);
    assert(r.json.note.content.includes('custom: 42'), 'diğer frontmatter bozuldu');
    assert(r.json.updatedLinks >= 6, `updatedLinks ${r.json.updatedLinks}`);

    const oldGet = await api('GET', `/api/note?path=${encodeURIComponent(createdPath)}`);
    assert(oldGet.status === 404, 'eski yol hâlâ açılıyor');

    const src = await api(
      'GET',
      `/api/note?path=${encodeURIComponent('Bağlantı Kaynağı.md')}`,
    );
    const srcContent = src.json.note.content;
    const countOcc = (s, sub) => s.split(sub).length - 1;
    assert(srcContent.includes('[[Güncel İsim]]'), 'basit link güncellenmedi');
    assert(
      countOcc(srcContent, '[[Güncel İsim#Toplantı Notları|toplantı]]') === 2,
      'başlıklı linkler (uzantılı + uzantısız) güncellenmedi',
    );
    assert(!srcContent.includes('[[Özel Başlık]]'), 'fm başlığına giden link kaldı');
    assert(!srcContent.includes('[[Özel Başlık.md]]'), 'fm başlığına giden uzantılı link kaldı');
    assert(!srcContent.includes('[[Deneme Notu]]'), 'eski ada giden linksiz link kaldı');
    // Fence ve satır içi kod örnekleri aynen korunmalı (4 adet).
    assert(countOcc(srcContent, '[[Deneme Notu.md]]') === 4, 'kod bloğu/satır içi kod örneği değişti');
    assert(srcContent.includes('```markdown\n[[Deneme Notu.md]]'), 'fence içeriği bozuldu');
    assert(srcContent.includes('`[[Deneme Notu.md]]`'), 'tek backtick kod örneği bozuldu');
    assert(srcContent.includes('``[[Deneme Notu.md]]``'), 'çift backtick kod örneği bozuldu');
    assert(srcContent.includes('[[Güncel İsim|`x` etiket]]'), 'kod içeren alias\'lı link güncellenmedi');
    assert(srcContent.includes('[[Güncel İsim#Toplantı Notları|`x`]]'), 'kod içeren başlık linki güncellenmedi');
    assert(srcContent.includes('```\n[[Güncel İsim]]\n\n## Fence Sonrası'), 'fence sonrası link güncellenmedi veya başlık kaydı');
  });

  await test('rename: çok satırlı kod, kaçışlı backtick ve geçersiz fence', async () => {
    const old = await jsonPost('POST', '/api/note', {
      title: 'Kod Eski',
      content: 'Eski hedef.\n',
    });
    assert(old.status === 201, `eski not ${old.status}`);
    const content = [
      '# Kod Kaynağı',
      '',
      '```[[Kod Eski]]``` [[Kod Eski]]',
      '',
      '\\`[[Kod Eski]]\\`',
      '',
      '`[[Kod Eski]]',
      '[[Kod Eski]]`',
      '[[Kod Eski]]',
      '',
      '```markdown',
      '[[Kod Eski]]',
      '```js',
      '[[Kod Eski]]',
      '```',
      '[[Kod Eski]]',
      '',
      '> `[[Kod Eski]]',
      '> [[Kod Eski]]`',
      '> [[Kod Eski]]',
      '',
      '`[[Kod Eski]]',
      '![[yok.png]]',
      '[[Kod Eski]]`',
      '[[Kod Eski]]',
      '',
      '`[[Kod Eski]]',
      '  ## Başlık ` [[Kod Eski]]',
      '[[Kod Eski]]',
      '',
      '`[[Kod Eski]]',
      '-',
      '[[Kod Eski]]`',
      '[[Kod Eski]]',
      '',
      '## Son Başlık',
      '',
    ].join('\n');
    const src = await jsonPost('POST', '/api/note', {
      title: 'Kod Kaynak',
      content,
    });
    assert(src.status === 201, `kaynak not ${src.status}`);

    const heading = await api('GET', `/api/index?q=${encodeURIComponent('Son Başlık')}`);
    assert(
      heading.json.notes.some((n) => n.path === 'Kod Kaynak.md'
        && n.headings.some((h) => h.text === 'Son Başlık')),
      'geçersiz backtick fence sonrası başlık indexlenmedi',
    );

    const r = await jsonPost('POST', '/api/rename', { path: 'Kod Eski.md', title: 'Yeni Kod' });
    assert(r.status === 200, `rename ${r.status} ${r.text}`);
    assert(r.json.updatedLinks >= 4, `updatedLinks ${r.json.updatedLinks}`);
    const got = await api('GET', '/api/note?path=Kod%20Kaynak.md');
    const md = got.json.note.content;
    const countOcc = (s, sub) => s.split(sub).length - 1;
    assert(countOcc(md, '[[Kod Eski]]') === 8, 'kod içindeki örnekler değişti veya dıştaki kaldı');
    assert(md.includes('```[[Kod Eski]]``` [[Yeni Kod]]'), 'geçersiz fence satırı yanlış işlendi');
    assert(md.includes('\\`[[Yeni Kod]]\\`'), 'kaçışlı backtick sonrası link güncellenmedi');
    assert(md.includes('`[[Kod Eski]]\n[[Kod Eski]]`\n[[Yeni Kod]]'), 'çok satırlı kod aralığı bozuldu');
    assert(md.includes('```markdown\n[[Kod Eski]]\n```js\n[[Kod Eski]]\n```\n[[Yeni Kod]]'),
      'fence içi örnek değişti veya fence sonrası link kaldı');
    assert(md.includes('> `[[Kod Eski]]\n> [[Kod Eski]]`\n> [[Yeni Kod]]'), 'alıntı içindeki kod aralığı bozuldu');
    assert(md.includes('`[[Yeni Kod]]\n![[yok.png]]\n[[Yeni Kod]]`\n[[Yeni Kod]]'), 'gömme satırı kod aralığını kesmedi');
    assert(md.includes('`[[Kod Eski]]\n  ## Başlık ` [[Yeni Kod]]\n[[Yeni Kod]]'), 'girintili başlık kod aralığını kesti');
    assert(md.includes('`[[Yeni Kod]]\n-\n[[Yeni Kod]]`\n[[Yeni Kod]]'), 'boş madde kod aralığını kesmedi');
  });

  await test('upload + asset fetch', async () => {
    const up = await api('POST', `/api/upload?name=${encodeURIComponent('piksel.png')}`, {
      headers: { 'Content-Type': 'image/png' },
      body: pngBytes,
    });
    assert(up.status === 201, `status ${up.status} ${up.text}`);
    const a = up.json.asset;
    assert(a.name === 'piksel.png' && a.isImage === true, 'asset şekli');
    assert(a.url === '/api/assets/piksel.png', `url ${a.url}`);
    assert(a.wikilink === '![[piksel.png]]', `wikilink ${a.wikilink}`);
    // Görsellerde markdown alanı da Obsidian wikilink biçiminde olmalı.
    assert(a.markdown === '![[piksel.png]]', `markdown ${a.markdown}`);

    const got = await fetch(`${base}${a.url}`);
    assert(got.status === 200, `asset fetch ${got.status}`);
    assert((got.headers.get('content-type') || '').includes('image/png'), 'mime yanlış');
    assert(got.headers.get('x-content-type-options') === 'nosniff', 'nosniff yok');
    const bytes = Buffer.from(await got.arrayBuffer());
    assert(bytes.equals(pngBytes), 'baytlar uyuşmuyor');

    const list = await api('GET', '/api/assets');
    assert(list.json.assets.some((x) => x.name === 'piksel.png'), 'assets listesinde yok');

    // Aynı adla ikinci yükleme " (2)" soneki almalı.
    const up2 = await api('POST', `/api/upload?name=${encodeURIComponent('piksel.png')}`, {
      headers: { 'Content-Type': 'image/png' },
      body: pngBytes,
    });
    assert(up2.status === 201, `çakışma upload ${up2.status}`);
    assert(up2.json.asset.name === 'piksel (2).png', `çakışma adı ${up2.json.asset.name}`);
    assert(up2.json.asset.markdown === '![[piksel (2).png]]', `çakışma markdown ${up2.json.asset.markdown}`);
    assert(up2.json.asset.url === `/api/assets/${encodeURIComponent('piksel (2).png')}`, 'çakışma url');
  });

  await test('boşluklu/Türkçe adlı upload + markdown/wikilink', async () => {
    const imgName = 'görsel dosyası.png';
    const up = await api('POST', `/api/upload?name=${encodeURIComponent(imgName)}`, {
      headers: { 'Content-Type': 'image/png' },
      body: pngBytes,
    });
    assert(up.status === 201, `status ${up.status} ${up.text}`);
    const a = up.json.asset;
    assert(a.name === imgName, `ad ${a.name}`);
    assert(a.url === `/api/assets/${encodeURIComponent(imgName)}`, `url ${a.url}`);
    assert(a.markdown === `![[${imgName}]]`, `markdown ${a.markdown}`);
    assert(a.wikilink === `![[${imgName}]]`, `wikilink ${a.wikilink}`);
    const got = await fetch(`${base}${a.url}`);
    assert(got.status === 200, `Türkçe asset fetch ${got.status}`);
    assert(Buffer.from(await got.arrayBuffer()).equals(pngBytes), 'baytlar uyuşmuyor');

    const pdfName = 'rapor dosyası.pdf';
    const upPdf = await api('POST', `/api/upload?name=${encodeURIComponent(pdfName)}`, {
      headers: { 'Content-Type': 'application/pdf' },
      body: Buffer.from('%PDF-1.4 sahte'),
    });
    assert(upPdf.status === 201, `pdf status ${upPdf.status}`);
    assert(upPdf.json.asset.isImage === false, 'pdf görsel sayıldı');
    assert(
      upPdf.json.asset.markdown === `[${pdfName}](./assets/rapor%20dosyas%C4%B1.pdf)`,
      `pdf markdown ${upPdf.json.asset.markdown}`,
    );
    assert(upPdf.json.asset.wikilink === `![[${pdfName}]]`, `pdf wikilink ${upPdf.json.asset.wikilink}`);
  });

  await test('SVG/HTML güvenlik başlıkları', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
    const upSvg = await api('POST', `/api/upload?name=${encodeURIComponent('icon.svg')}`, {
      headers: { 'Content-Type': 'image/svg+xml' },
      body: svg,
    });
    assert(upSvg.status === 201 && upSvg.json.asset.isImage === true, 'svg upload');
    const gotSvg = await fetch(`${base}/api/assets/icon.svg`);
    assert(gotSvg.status === 200, 'svg fetch');
    assert((gotSvg.headers.get('content-type') || '').includes('svg'), 'svg mime');
    assert((gotSvg.headers.get('content-security-policy') || '').includes("default-src 'none'"), 'svg CSP yok');

    const html = '<html><body><script>alert(1)</script></body></html>';
    const upHtml = await api('POST', `/api/upload?name=${encodeURIComponent('sayfa.html')}`, {
      headers: { 'Content-Type': 'text/html' },
      body: html,
    });
    assert(upHtml.status === 201 && upHtml.json.asset.isImage === false, 'html upload');
    const gotHtml = await fetch(`${base}/api/assets/sayfa.html`);
    assert((gotHtml.headers.get('content-disposition') || '').includes('attachment'), 'html attachment yok');
    assert((gotHtml.headers.get('content-security-policy') || '').includes("default-src 'none'"), 'html CSP yok');
    assert(gotHtml.headers.get('x-content-type-options') === 'nosniff', 'html nosniff yok');
  });

  await test('upload traversal adı assets içine hapsedilir', async () => {
    const up = await api('POST', `/api/upload?name=${encodeURIComponent('../evil.png')}`, {
      body: pngBytes,
    });
    assert(up.status === 201, `status ${up.status}`);
    assert(up.json.asset.name === 'evil.png', `ad ${up.json.asset.name}`);
    assert(fs.existsSync(path.join(vaultDir, 'assets', 'evil.png')), 'asset yazılmadı');
    assert(!fs.existsSync(path.join(tmpRoot, 'evil.png')), 'vault dışına yazıldı!');
  });

  await test('traversal reddi', async () => {
    const cases = [
      '..%2F..%2Fetc%2Fpasswd.md',
      '%2e%2e%5csecret.md',
      encodeURIComponent('/etc/passwd.md'),
      encodeURIComponent('assets/piksel.png.md'),
      encodeURIComponent('.trash/x.md'),
      encodeURIComponent('.obsidian/x.md'),
    ];
    for (const c of cases) {
      const r = await api('GET', `/api/note?path=${c}`);
      assert(r.status === 400, `${c} → ${r.status}`);
      assert(r.json && r.json.ok === false, 'hata JSON değil');
    }
    const st = await api('GET', '/..%2Fserver.js');
    assert(st.status >= 400, 'statik traversal geçti');
    const assetTrav = await api('GET', '/api/assets/..%2Fserver.js');
    assert(assetTrav.status >= 400, 'asset traversal geçti');
  });

  await test('CSRF: yabancı Origin 403, aynı origin serbest', async () => {
    const foreign = await api('POST', '/api/note', {
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example.com' },
      body: JSON.stringify({ title: 'CSRF Notu' }),
    });
    assert(foreign.status === 403, `yabancı origin status ${foreign.status}`);
    assert(foreign.json && foreign.json.code === 'forbidden_origin', `code ${foreign.json && foreign.json.code}`);
    assert(!fs.existsSync(path.join(vaultDir, 'CSRF Notu.md')), 'yabancı origin not oluşturdu');

    const delForeign = await api('DELETE', `/api/note?path=${encodeURIComponent(renamedPath)}`, {
      headers: { Origin: 'http://evil.example.com:3000' },
    });
    assert(delForeign.status === 403, `yabancı origin DELETE ${delForeign.status}`);
    const stillThere = await api('GET', `/api/note?path=${encodeURIComponent(renamedPath)}`);
    assert(stillThere.status === 200, 'yabancı origin DELETE notu sildi');

    // Aynı origin (localhost <--> 127.0.0.1 eşdeğerliği) kabul edilmeli.
    const same = await api('POST', '/api/note', {
      headers: { 'Content-Type': 'application/json', Origin: `http://localhost:${port}` },
      body: JSON.stringify({ title: 'Aynı Origin Notu' }),
    });
    assert(same.status === 201, `aynı origin status ${same.status} ${same.text}`);
    const cleanup = await api('DELETE', `/api/note?path=${encodeURIComponent(same.json.note.path)}`);
    assert(cleanup.status === 200, 'temizlik silme başarısız');
  });

  await test('JSON Content-Type zorunluluğu (415) + charset serbest', async () => {
    const bad = await api('POST', '/api/note', {
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ title: 'CT Notu' }),
    });
    assert(bad.status === 415, `text/plain status ${bad.status}`);
    assert(bad.json.code === 'unsupported_media_type', `code ${bad.json.code}`);
    assert(!fs.existsSync(path.join(vaultDir, 'CT Notu.md')), '415 isteği not oluşturdu');

    const badPut = await api('PUT', '/api/note', {
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({ path: renamedPath, content: 'x' }),
    });
    assert(badPut.status === 415, `PUT text/plain ${badPut.status}`);

    const ok = await api('POST', '/api/note', {
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ title: 'CT Charset Notu' }),
    });
    assert(ok.status === 201, `charset'li JSON ${ok.status} ${ok.text}`);
    await api('DELETE', `/api/note?path=${encodeURIComponent(ok.json.note.path)}`);
  });

  await test('geçersiz JSON gövdesi 400', async () => {
    const r = await api('POST', '/api/note', {
      headers: { 'Content-Type': 'application/json' },
      body: '{bozuk json',
    });
    assert(r.status === 400, `status ${r.status}`);
    assert(r.json.code === 'invalid_json', `code ${r.json.code}`);
  });

  await test('upload Content-Type sınırları', async () => {
    const boundary = '----murekkep-test-boundary';
    const multipart = await api('POST', `/api/upload?name=${encodeURIComponent('x.png')}`, {
      headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
      body: `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="x.png"\r\n\r\nabc\r\n--${boundary}--\r\n`,
    });
    assert(multipart.status === 415, `multipart status ${multipart.status}`);
    assert(multipart.json.code === 'unsupported_media_type', 'multipart code yanlış');

    const urlenc = await api('POST', `/api/upload?name=${encodeURIComponent('y.txt')}`, {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'name=y.txt',
    });
    assert(urlenc.status === 415, `urlencoded status ${urlenc.status}`);

    const ok = await api('POST', `/api/upload?name=${encodeURIComponent('ct-ok.txt')}`, {
      headers: { 'Content-Type': 'application/octet-stream' },
      body: Buffer.from('icerik'),
    });
    assert(ok.status === 201, `octet-stream status ${ok.status} ${ok.text}`);
    assert(ok.json.asset.name === 'ct-ok.txt', 'octet-stream asset adı');
  });

  await test('PUT olmayan not 404', async () => {
    const r = await jsonPost('PUT', '/api/note', { path: 'Olmayan Not.md', content: '# yok\n' });
    assert(r.status === 404, `status ${r.status}`);
    assert(r.json.code === 'not_found', `code ${r.json.code}`);
  });

  await test('folder traversal reddi', async () => {
    for (const folder of ['../disari', 'a/../../disari', '/mutlak', 'assets', 'Projeler/.gizli', 'assets.', 'ass<>ets']) {
      const r = await jsonPost('POST', '/api/note', { title: 'Traversal Notu', folder });
      assert(r.status === 400, `${folder} → ${r.status} ${r.text}`);
    }
    assert(!fs.existsSync(path.join(tmpRoot, 'disari')), 'vault dışına klasör oluşturuldu');
    const assetFiles = fs.existsSync(path.join(vaultDir, 'assets')) ? fs.readdirSync(path.join(vaultDir, 'assets')) : [];
    assert(!assetFiles.some((f) => f.endsWith('.md')), 'not assets klasörüne yazıldı');
  });

  await test('büyük PUT gövdesi 413', async () => {
    const big = 'a'.repeat(5 * 1024 * 1024 + 1);
    const r = await jsonPost('PUT', '/api/note', { path: renamedPath, content: big });
    assert(r.status === 413, `status ${r.status}`);
    assert(r.json.code === 'too_large', `code ${r.json.code}`);
    const back = await api('GET', `/api/note?path=${encodeURIComponent(renamedPath)}`);
    assert(back.status === 200 && back.json.note.title === 'Güncel İsim', 'büyük istek mevcut notu bozdu');
  });

  await test('symlink containment reddi', async () => {
    const outsideMd = path.join(tmpRoot, 'disari-not.md');
    const outsidePng = path.join(tmpRoot, 'disari.png');
    const outsideDir = path.join(tmpRoot, 'disari-klasor');
    fs.writeFileSync(outsideMd, '# Gizli dış not\n');
    fs.writeFileSync(outsidePng, pngBytes);
    fs.mkdirSync(outsideDir, { recursive: true });
    fs.writeFileSync(path.join(outsideDir, 'Gizli.md'), '# Gizli klasör notu\n');
    const links = [
      path.join(vaultDir, 'Dış Bağlantı.md'),
      path.join(vaultDir, 'assets', 'dış-görsel.png'),
      path.join(vaultDir, 'dışklasör'),
    ];
    try {
      fs.symlinkSync(outsideMd, links[0]);
      fs.symlinkSync(outsidePng, links[1]);
      fs.symlinkSync(outsideDir, links[2], 'dir');
    } catch {
      return 'skip';
    }
    try {
      const got = await api('GET', `/api/note?path=${encodeURIComponent('Dış Bağlantı.md')}`);
      assert(got.status === 400, `symlink not okuma → ${got.status}`);
      assert(!got.text.includes('Gizli dış not'), 'dış içerik sızdı');

      const put = await jsonPost('PUT', '/api/note', { path: 'Dış Bağlantı.md', content: 'degisti' });
      assert(put.status === 400, `symlink PUT → ${put.status}`);
      assert(fs.readFileSync(outsideMd, 'utf8').includes('Gizli dış not'), 'dış dosya yazıldı');

      const viaDir = await api('GET', `/api/note?path=${encodeURIComponent('dışklasör/Gizli.md')}`);
      assert(viaDir.status === 400, `symlink klasör okuma → ${viaDir.status}`);

      const del = await api('DELETE', `/api/note?path=${encodeURIComponent('Dış Bağlantı.md')}`);
      assert(del.status === 400, `symlink silme → ${del.status}`);

      const asset = await api('GET', `/api/assets/${encodeURIComponent('dış-görsel.png')}`);
      assert(asset.status === 400, `symlink asset → ${asset.status}`);

      const tree = await api('GET', '/api/tree');
      assert(!tree.text.includes('Dış Bağlantı'), 'symlink not ağaca girdi');
    } finally {
      for (const l of links) {
        try { fs.unlinkSync(l); } catch { /* yoksay */ }
      }
    }
  });

  await test('YouTube URL parser biçimleri', async () => {
    const id = 'aqz-KE-bpKQ';
    const valid = [
      `https://www.youtube.com/watch?v=${id}`,
      `https://youtube.com/watch?v=${id}&list=PLx`,
      `https://youtu.be/${id}?si=abc`,
      `https://www.youtube.com/shorts/${id}`,
      `https://www.youtube.com/embed/${id}`,
      `https://www.youtube.com/live/${id}`,
      `https://m.youtube.com/watch?v=${id}`,
      `https://music.youtube.com/watch?v=${id}`,
      `https://www.youtube-nocookie.com/embed/${id}`,
      `https://www.youtube.com/v/${id}`,
    ];
    for (const u of valid) {
      const p = parseYouTubeUrl(u);
      assert(p && p.videoId === id, `geçerli sanılmadı: ${u}`);
      assert(p.url === `https://www.youtube.com/watch?v=${id}`, `kanonik url: ${u}`);
    }
    const invalid = [
      'https://example.com/watch?v=aqz-KE-bpKQ',
      'https://www.youtube.com/watch',
      'https://www.youtube.com/@Blender',
      'https://youtu.be/',
      'https://www.youtube.com/shorts/',
      'not-a-url',
      `ftp://youtube.com/watch?v=${id}`,
    ];
    for (const u of invalid) {
      assert(parseYouTubeUrl(u) === null, `geçersiz kabul edildi: ${u}`);
    }
  });

  await test('YouTube stub oEmbed fallback (ağsız)', async () => {
    const id = 'aqz-KE-bpKQ';
    const watch = `https://youtu.be/${id}`;
    const checkFallback = (err) => {
      assert(err && err.code === 'oembed_failed', `code ${err && err.code}`);
      assert(err.fallbackVideo, 'fallbackVideo yok');
      assert(err.fallbackVideo.videoId === id, 'fallback videoId');
      assert(err.fallbackVideo.title === null, 'fallback title null olmalı');
      assert(err.fallbackVideo.authorName === null, 'fallback authorName null olmalı');
      assert(err.fallbackVideo.thumbnail === `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, 'fallback thumbnail');
      assert(err.fallbackVideo.url === `https://www.youtube.com/watch?v=${id}`, 'fallback url');
    };
    // Ağ hatası taklidi
    try {
      await fetchYouTubeInfo(watch, { fetchImpl: async () => { throw new Error('network down'); } });
      assert(false, 'reddedilmeliydi');
    } catch (e) { checkFallback(e); }
    // 500 yanıtı taklidi (eski fonksiyon imzası da çalışmalı)
    try {
      await fetchYouTubeInfo(watch, async () => ({ ok: false, status: 500, json: async () => ({}) }));
      assert(false, 'reddedilmeliydi');
    } catch (e) { checkFallback(e); }
    // Timeout taklidi: sinyal abort edilince reddeden stub
    try {
      await fetchYouTubeInfo(watch, {
        timeoutMs: 50,
        fetchImpl: (_url, opts) => new Promise((_res, rej) => {
          opts.signal.addEventListener('abort', () => {
            const e = new Error('aborted');
            e.name = 'AbortError';
            rej(e);
          });
        }),
      });
      assert(false, 'timeout reddedilmeliydi');
    } catch (e) {
      checkFallback(e);
      assert(/zaman aşımı/.test(e.message), `timeout mesajı: ${e.message}`);
    }
    // Başarı stub'ı alan eşlemesini doğrular.
    const ok = await fetchYouTubeInfo(watch, {
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ title: 'Video', author_name: 'Kanal', author_url: 'https://x', thumbnail_url: 'https://img' }),
      }),
    });
    assert(ok.title === 'Video' && ok.authorName === 'Kanal' && ok.authorUrl === 'https://x' && ok.thumbnail === 'https://img', 'oEmbed alan eşlemesi');
  });

  await test('static / 200 + MIME', async () => {
    const repoRoot = path.dirname(fileURLToPath(import.meta.url));
    if (!fs.existsSync(path.join(repoRoot, 'public', 'index.html'))) return 'skip';
    const res = await fetch(`${base}/`);
    assert(res.status === 200, `status ${res.status}`);
    assert((res.headers.get('content-type') || '').includes('text/html'), `mime ${res.headers.get('content-type')}`);
    const html = await res.text();
    assert(html.length > 0, 'boş HTML');
    if (fs.existsSync(path.join(repoRoot, 'public', 'style.css'))) {
      const css = await fetch(`${base}/style.css`);
      assert(css.status === 200, 'style.css status');
      assert((css.headers.get('content-type') || '').includes('text/css'), 'css mime yanlış');
    }
  });

  await test('silme + .trash', async () => {
    const r = await api('DELETE', `/api/note?path=${encodeURIComponent('Bağlantı Kaynağı.md')}`);
    assert(r.status === 200 && r.json.trashed === true, `status ${r.status} ${r.text}`);
    assert(r.json.trashPath.startsWith('.trash/'), `trashPath ${r.json.trashPath}`);
    assert(
      fs.existsSync(path.join(vaultDir, r.json.trashPath)),
      'çöp dosyası yok',
    );
    const gone = await api('GET', `/api/note?path=${encodeURIComponent('Bağlantı Kaynağı.md')}`);
    assert(gone.status === 404, 'silinen not hâlâ açılıyor');
  });

  await test('geçersiz YouTube URL 400', async () => {
    const r = await api('GET', `/api/youtube?url=${encodeURIComponent('https://example.com/watch?v=abc123')}`);
    assert(r.status === 400, `status ${r.status}`);
    assert(r.json.code === 'invalid_url', `code ${r.json.code}`);
    const garbage = await api('GET', `/api/youtube?url=${encodeURIComponent('not-a-url')}`);
    assert(garbage.status === 400, 'çöp URL 400 değil');
  });

  await test('YouTube canlı oEmbed (ağ varsa)', async () => {
    const url = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';
    const r = await api('GET', `/api/youtube?url=${encodeURIComponent(url)}`);
    if (r.status === 200) {
      assert(r.json.ok === true, 'ok değil');
      assert(r.json.video.videoId === 'aqz-KE-bpKQ', 'videoId yanlış');
      assert(typeof r.json.video.title === 'string' && r.json.video.title.length > 0, 'title yok');
      assert(r.json.video.thumbnail.includes('ytimg.com'), 'thumbnail yanlış');
      return undefined;
    }
    if (r.status === 502 && r.json.code === 'oembed_failed' && r.json.fallback === true) {
      assert(r.json.video.videoId === 'aqz-KE-bpKQ', 'fallback videoId yanlış');
      assert(r.json.video.thumbnail.includes('aqz-KE-bpKQ'), 'fallback thumbnail yanlış');
      console.log('     (oEmbed erişilemedi, fallback doğru — SKIP)');
      return 'skip';
    }
    throw new Error(`beklenmedik YouTube yanıtı ${r.status}: ${r.text}`);
  });

  await test('bilinmeyen API 404 JSON', async () => {
    const r = await api('GET', '/api/boyle-bir-sey-yok');
    assert(r.status === 404 && r.json.ok === false, `status ${r.status}`);
  });

  await test('notes listesi', async () => {
    const r = await api('GET', '/api/notes');
    assert(r.status === 200, 'status');
    assert(r.json.notes.some((n) => n.path === renamedPath), 'güncel not listede yok');
    assert(r.json.notes.every((n) => typeof n.size === 'number' && n.mtime > 0), 'meta eksik');
  });

  await test('klasör oluşturma, yeniden adlandırma ve silme (.trash)', async () => {
    const c = await jsonPost('POST', '/api/folder', { path: 'Projeler/Web' });
    assert(c.status === 201 && c.json.folder.path === 'Projeler/Web', `oluşturma başarısız: ${c.text}`);
    const rn = await jsonPost('POST', '/api/folder/rename', { path: 'Projeler/Web', name: 'Uygulamalar' });
    assert(rn.status === 200 && rn.json.newPath === 'Projeler/Uygulamalar', `rename başarısız: ${rn.text}`);
    const del = await api('DELETE', '/api/folder?path=' + encodeURIComponent('Projeler/Uygulamalar'));
    assert(del.status === 200 && del.json.trashed === true, `silme başarısız: ${del.text}`);
    const tr = await api('GET', '/api/trash');
    assert(tr.status === 200 && tr.json.items.some((it) => it.kind === 'folder' && it.originalName === 'Uygulamalar'), 'çöp kutusunda klasör yok');
  });

  await test('not taşıma (POST /api/move) + göreli asset yolu güncelleme', async () => {
    const mk = await jsonPost('POST', '/api/note', {
      title: 'Taşınacak Not',
      content: 'Ek: [belge](./assets/ornek.pdf)\n',
    });
    assert(mk.status === 201, `oluşturma ${mk.status}`);
    const mv = await jsonPost('POST', '/api/move', { path: mk.json.note.path, folder: 'Projeler' });
    assert(mv.status === 200 && mv.json.note.path === 'Projeler/Taşınacak Not.md', `taşıma ${mv.text}`);
    assert(mv.json.note.content.includes('../assets/ornek.pdf'), `asset yolu güncellenmedi: ${mv.json.note.content}`);
    const back = await jsonPost('POST', '/api/move', { path: mv.json.note.path, folder: '' });
    assert(back.status === 200 && back.json.note.path === 'Taşınacak Not.md', `köke taşıma ${back.text}`);
    assert(back.json.note.content.includes('./assets/ornek.pdf'), 'köke taşınınca asset yolu güncellenmedi');
  });

  await test('çöp kutusu geri yükleme ve kalıcı silme', async () => {
    const mk = await jsonPost('POST', '/api/note', { title: 'Geri Yüklenecek' });
    assert(mk.status === 201, 'oluşturma');
    const del = await api('DELETE', '/api/note?path=' + encodeURIComponent(mk.json.note.path));
    assert(del.status === 200, 'silme');
    const list1 = await api('GET', '/api/trash');
    const entry = list1.json.items.find((it) => it.displayName === 'Geri Yüklenecek');
    assert(entry, 'çöp kutusunda bulunamadı');
    const rest = await jsonPost('POST', '/api/trash/restore', { name: entry.name });
    assert(rest.status === 200 && rest.json.restored === true, `geri yükleme ${rest.text}`);
    const read = await api('GET', '/api/note?path=' + encodeURIComponent(rest.json.targetPath));
    assert(read.status === 200, 'geri yüklenen not okunamadı');
    // Kalıcı silme
    const list2 = await api('GET', '/api/trash');
    if (list2.json.items.length) {
      const p1 = await api('DELETE', '/api/trash?name=' + encodeURIComponent(list2.json.items[0].name));
      assert(p1.status === 200 && p1.json.purged === 1, 'tekli kalıcı silme');
    }
    const pAll = await api('DELETE', '/api/trash?all=1');
    assert(pAll.status === 200, 'tümünü boşalt');
    const list3 = await api('GET', '/api/trash');
    assert(list3.json.items.length === 0, 'çöp kutusu boşalmadı');
  });

  await test('tam metin arama (/api/search) ve geri bağlantılar (/api/backlinks)', async () => {
    const target = await jsonPost('POST', '/api/note', { title: 'Hedef Sayfa', content: 'Burada özel bir kelime: kuzeyyildizi\n' });
    const linker = await jsonPost('POST', '/api/note', { title: 'Bağlayan Sayfa', content: 'Detay için [[Hedef Sayfa]] notuna bakın.\n' });
    assert(target.status === 201 && linker.status === 201, 'notlar oluşturulamadı');
    const sr = await api('GET', '/api/search?q=' + encodeURIComponent('kuzeyyildizi'));
    assert(sr.status === 200 && sr.json.results.some((r) => r.path === target.json.note.path), `tam metin araması bulamadı: ${sr.text}`);
    const bl = await api('GET', '/api/backlinks?path=' + encodeURIComponent(target.json.note.path));
    assert(bl.status === 200 && bl.json.backlinks.some((b) => b.path === linker.json.note.path), `backlink bulunamadı: ${bl.text}`);
  });

  await test('tercih ve özel arka plan senkronizasyonu (/api/prefs + /api/prefs/bg)', async () => {
    const g1 = await api('GET', '/api/prefs');
    assert(g1.status === 200 && g1.json.exists === false, `ilk prefs ${g1.text}`);
    const p1 = await jsonPost('PUT', '/api/prefs', {
      theme: 'oled',
      pinned: ['Hedef Sayfa.md'],
      sidebarWidth: 310,
      focusMode: true,
      pets: { enabled: true, active: ['cat-orange', 'fox'], scale: 4 },
      bg: { opacity: 50, blur: 6 },
    });
    assert(p1.status === 200 && p1.json.prefs.theme === 'oled', `prefs PUT ${p1.text}`);
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
    const up = await api('POST', '/api/prefs/bg?name=duvar.png', {
      headers: { 'Content-Type': 'image/png' },
      body: pngBytes,
    });
    assert(up.status === 201 && up.json.prefs.bg.kind === 'file', `bg upload ${up.text}`);
    const bgRes = await api('GET', '/api/prefs/bg');
    assert(bgRes.status === 200 && bgRes.headers.get('content-type').includes('image/png'), `bg GET ${bgRes.status}`);
    // .murekkep klasörü not ağacında görünmemeli
    const tree = await api('GET', '/api/tree');
    assert(!tree.json.tree.some((n) => n.name === '.murekkep'), '.murekkep ağaçta sızdı');
    const delBg = await api('DELETE', '/api/prefs/bg');
    assert(delBg.status === 200 && delBg.json.prefs.bg.kind === 'none', `bg DELETE ${delBg.text}`);
    const bgAfter = await api('GET', '/api/prefs/bg');
    assert(bgAfter.status === 404, 'silinen bg 404 dönmeli');
  });

  await test('canlı SSE senkronizasyonu (/api/events + PUT /api/note)', async () => {
    const mk = await jsonPost('POST', '/api/note', { title: 'SSE Test', content: 'ilk\n' });
    assert(mk.status === 201, 'sse not oluşturma');
    const ac = new AbortController();
    const evRes = await fetch(`${base}/api/events`, { signal: ac.signal });
    assert(evRes.status === 200, `sse status ${evRes.status}`);
    const reader = evRes.body.getReader();
    const decoder = new TextDecoder();
    // İlk ": connected" mesajını oku
    const first = await reader.read();
    assert(!first.done && decoder.decode(first.value).includes('connected'), 'sse connected yok');
    // Şimdi başka bir istemciden PUT /api/note yap
    const put = await api('PUT', '/api/note', {
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'client-A' },
      body: JSON.stringify({ path: mk.json.note.path, content: 'güncel içerik 123\n' }),
    });
    assert(put.status === 200, 'sse put');
    const second = await reader.read();
    const text = decoder.decode(second.value || new Uint8Array());
    ac.abort();
    assert(text.includes('"type":"note"') && text.includes('güncel içerik 123'), `sse yayın alınamadı: ${text}`);
  });

  await test('çizim SVG yerinde güncelleme (PUT /api/assets/<ad>) ve güvenlik', async () => {
    const svg1 = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M0 0 L10 10"/></svg>';
    const svg2 = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M0 0 L90 90"/></svg>';
    const up = await api('POST', '/api/upload?name=cizim-test.svg', {
      headers: { 'Content-Type': 'image/svg+xml' },
      body: svg1,
    });
    assert(up.status === 201 && up.json.asset.name === 'cizim-test.svg', `svg upload ${up.text}`);

    const upd = await api('PUT', '/api/assets/cizim-test.svg', {
      headers: { 'Content-Type': 'image/svg+xml' },
      body: svg2,
    });
    assert(upd.status === 200 && upd.json.asset.name === 'cizim-test.svg', `svg put ${upd.text}`);

    const fetched = await api('GET', '/api/assets/cizim-test.svg');
    assert(fetched.status === 200 && fetched.text.includes('L90 90'), 'güncellenen svg okunamadı');

    // Yabancı origin CSRF engeli
    const csrf = await api('PUT', '/api/assets/cizim-test.svg', {
      headers: { 'Content-Type': 'image/svg+xml', Origin: 'https://kotu.example' },
      body: svg1,
    });
    assert(csrf.status === 403, `svg put csrf ${csrf.status}`);

    // SVG dışı asset PUT reddedilmeli
    const badExt = await api('PUT', '/api/assets/test.png', {
      headers: { 'Content-Type': 'image/png' },
      body: Buffer.from([1, 2, 3]),
    });
    assert(badExt.status === 400, `non-svg put ${badExt.status}`);
  });

  await test('günlük modu: ayarlar, tarihli oluşturma, arşiv listesi ve tekrar açma', async () => {
    const p = await jsonPost('PUT', '/api/prefs', {
      journal: {
        enabled: true,
        folder: 'Günlükler',
        autoOpenOnStart: true,
        autoRollover: true,
        template: '## Günlük Akış\n\n- İlk madde\n',
      },
    });
    assert(p.status === 200 && p.json.prefs.journal.folder === 'Günlükler', `journal prefs ${p.text}`);

    const now = new Date();
    const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const pastKey = '2020-01-10';

    const dToday = await jsonPost('POST', '/api/journal/today', { date: todayKey });
    assert(dToday.status === 201 && dToday.json.created === true && dToday.json.note.path === `Günlükler/${todayKey}.md`, `dToday ${dToday.text}`);
    assert(dToday.json.note.content.includes('## Günlük Akış'), 'şablon uygulanmadı');

    // Aynı gün değiştirilince ikinci POST üzerine yazmamalı
    const edited = `${dToday.json.note.content}\nBugün güzel geçti.\n`;
    const put = await jsonPost('PUT', '/api/note', { path: dToday.json.note.path, content: edited });
    assert(put.status === 200, 'günlük güncelleme');

    const dTodayAgain = await jsonPost('POST', '/api/journal/today', { date: todayKey });
    assert(dTodayAgain.status === 200 && dTodayAgain.json.created === false, `dTodayAgain ${dTodayAgain.text}`);
    assert(dTodayAgain.json.note.content.includes('Bugün güzel geçti.'), 'mevcut günlük üzerine yazıldı!');

    // Geçmiş gün doğrudan Arşiv klasöründe tutulmalı
    const dPast = await jsonPost('POST', '/api/journal/today', { date: pastKey });
    assert(dPast.status === 201 && dPast.json.note.path === `Günlükler/Arşiv/${pastKey}.md`, `dPast ${dPast.text}`);

    const list = await api('GET', '/api/journal');
    assert(list.status === 200 && list.json.todayEntry?.date === todayKey, `todayEntry yok: ${list.text}`);
    assert(list.json.archive.length === 1 && list.json.archive[0].date === pastKey && list.json.archive[0].archived === true, `archive hatalı: ${list.text}`);
    assert(list.json.entries.length === 2, `journal list ${list.text}`);

    const badDate = await jsonPost('POST', '/api/journal/today', { date: '2026-99-99' });
    assert(badDate.status === 400, `geçersiz tarih ${badDate.status}`);
  });

  await test('günlük yarına not ve görev bırakma (/api/journal/tomorrow)', async () => {
    const now = new Date();
    const tomorrowDt = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 12, 0, 0);
    const tomorrowKey = `${tomorrowDt.getFullYear()}-${String(tomorrowDt.getMonth() + 1).padStart(2, '0')}-${String(tomorrowDt.getDate()).padStart(2, '0')}`;

    const initial = await api('GET', '/api/journal/tomorrow');
    assert(initial.status === 200 && initial.json.tomorrow.date === tomorrowKey && initial.json.tomorrow.exists === false && initial.json.tomorrow.items.length === 0, `initial tomorrow ${initial.text}`);

    // İlk görev bırakıldığında yarının dosyası şablonla oluşmalı
    const add1 = await jsonPost('POST', '/api/journal/tomorrow', { text: 'Sabah piyasa analizi yap', kind: 'todo' });
    assert(add1.status === 201 && add1.json.created === true && add1.json.addedCount === 1, `add1 ${add1.text}`);
    assert(add1.json.note.path === `Günlükler/${tomorrowKey}.md`, `tomorrow path ${add1.text}`);
    assert(add1.json.note.content.includes('## Dünden Bırakılanlar'), 'bölüm başlığı yok');
    assert(add1.json.note.content.includes('- [ ] Sabah piyasa analizi yap'), 'görev satırı yok');
    assert(add1.json.note.content.includes('## Günlük Akış'), 'günlük şablonu korunmadı');

    // Not türünde ikinci madde ekle
    const add2 = await jsonPost('POST', '/api/journal/tomorrow', { text: 'Kitap okumayı unutma', kind: 'note' });
    assert(add2.status === 200 && add2.json.created === false && add2.json.tomorrow.items.length === 2, `add2 ${add2.text}`);
    assert(add2.json.tomorrow.items[0].kind === 'todo' && add2.json.tomorrow.items[0].checked === false, 'todo item hatalı');
    assert(add2.json.tomorrow.items[1].kind === 'note' && add2.json.tomorrow.items[1].text === 'Kitap okumayı unutma', 'note item hatalı');

    // GET /api/journal yarını arşive koymamalı ve tomorrow alanını dönmeli
    const list = await api('GET', '/api/journal');
    assert(list.status === 200 && list.json.tomorrow?.items?.length === 2, `journal tomorrow eksik ${list.text}`);
    assert(list.json.archive.every((e) => e.date !== tomorrowKey), `yarın arşive girdi: ${list.text}`);

    // Toplu ekleme + dedupe
    const batch = await jsonPost('POST', '/api/journal/tomorrow', {
      dedupe: true,
      items: [
        { text: 'sabah piyasa analizi yap', kind: 'todo' },
        { text: 'İngilizce çalış', kind: 'todo' },
      ],
    });
    assert(batch.status === 200 && batch.json.addedCount === 1 && batch.json.tomorrow.items.length === 3, `batch dedupe ${batch.text}`);

    // Madde güncelleme (tamamlandı işaretle, metin değiştir, tür dönüştür)
    const upd1 = await jsonPost('PATCH', '/api/journal/tomorrow', { index: 0, checked: true, text: 'Sabah BTC analizi yap' });
    assert(upd1.status === 200 && upd1.json.tomorrow.items[0].checked === true && upd1.json.tomorrow.items[0].text === 'Sabah BTC analizi yap', `upd1 ${upd1.text}`);
    assert(upd1.json.note.content.includes('- [x] Sabah BTC analizi yap'), 'markdown checkbox güncellenmedi');

    const upd2 = await jsonPost('PATCH', '/api/journal/tomorrow', { index: 1, kind: 'todo' });
    assert(upd2.status === 200 && upd2.json.tomorrow.items[1].kind === 'todo' && upd2.json.note.content.includes('- [ ] Kitap okumayı unutma'), `upd2 ${upd2.text}`);

    // Madde silme
    const del1 = await api('DELETE', '/api/journal/tomorrow?index=1');
    assert(del1.status === 200 && del1.json.tomorrow.items.length === 2, `del1 ${del1.text}`);
    const del2 = await api('DELETE', '/api/journal/tomorrow?index=0');
    assert(del2.status === 200 && del2.json.tomorrow.items.length === 1, `del2 ${del2.text}`);
    const delLast = await api('DELETE', '/api/journal/tomorrow?index=0');
    assert(delLast.status === 200 && delLast.json.tomorrow.items.length === 0, `delLast ${delLast.text}`);
    assert(!delLast.json.note.content.includes('## Dünden Bırakılanlar'), 'boş kalan başlık temizlenmedi');
    assert(delLast.json.note.content.includes('## Günlük Akış'), 'şablon silindi');

    // Doğrulama ve CSRF
    const emptyErr = await jsonPost('POST', '/api/journal/tomorrow', { text: '   ', kind: 'todo' });
    assert(emptyErr.status === 400, `boş metin ${emptyErr.status}`);
    const badIdx = await api('DELETE', '/api/journal/tomorrow?index=99');
    assert(badIdx.status === 400, `geçersiz indeks ${badIdx.status}`);
    const badDate = await api('GET', '/api/journal/tomorrow?date=2026-99-99');
    assert(badDate.status === 400, `geçersiz tarih ${badDate.status}`);
    const csrf = await api('POST', '/api/journal/tomorrow', {
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ text: 'saldırı', kind: 'todo' }),
    });
    assert(csrf.status === 403, `csrf ${csrf.status}`);
  });

  await test('görsel harita (.canvas) CRUD, çöp kutusu geri yükleme ve bağlantı grafiği (/api/graph)', async () => {
    const mk = await jsonPost('POST', '/api/canvas', {
      title: 'Fikir Haritası',
      data: {
        nodes: [
          { id: 'n1', type: 'text', x: 10, y: 20, width: 260, height: 140, text: 'Merkez' },
          { id: 'n2', type: 'text', x: 340, y: 20, width: 260, height: 140, text: 'Dal' },
        ],
        edges: [
          { id: 'e1', fromNode: 'n1', fromSide: 'right', toNode: 'n2', toSide: 'left', label: 'bağlı' },
          { id: 'bad', fromNode: 'n1', toNode: 'yok' },
        ],
      },
    });
    assert(mk.status === 201 && mk.json.canvas.path === 'Fikir Haritası.canvas', `canvas create ${mk.text}`);
    assert(mk.json.canvas.data.edges.length === 1, 'geçersiz edge temizlenmedi');

    const tree = await api('GET', '/api/tree');
    const flat = [];
    const walk = (arr) => { for (const x of arr) { flat.push(x); if (x.children) walk(x.children); } };
    walk(tree.json.tree);
    assert(flat.some((x) => x.type === 'canvas' && x.path === 'Fikir Haritası.canvas'), 'canvas ağaçta görünmüyor');

    const rd = await api('GET', `/api/canvas?path=${encodeURIComponent('Fikir Haritası.canvas')}`);
    assert(rd.status === 200 && rd.json.canvas.data.nodes.length === 2, `canvas read ${rd.text}`);

    const upd = await jsonPost('PUT', '/api/canvas', {
      path: 'Fikir Haritası.canvas',
      data: {
        nodes: [...rd.json.canvas.data.nodes, { id: 'n3', type: 'file', file: 'Hoş geldin.md', x: 100, y: 240, width: 240, height: 110 }],
        edges: rd.json.canvas.data.edges,
      },
    });
    assert(upd.status === 200 && upd.json.canvas.data.nodes.length === 3, `canvas put ${upd.text}`);

    const ren = await jsonPost('POST', '/api/canvas/rename', {
      path: 'Fikir Haritası.canvas',
      title: 'Proje Haritası',
    });
    assert(ren.status === 200 && ren.json.canvas.path === 'Proje Haritası.canvas', `canvas rename ${ren.text}`);

    const del = await api('DELETE', `/api/canvas?path=${encodeURIComponent('Proje Haritası.canvas')}`);
    assert(del.status === 200 && del.json.trashed === true, `canvas delete ${del.text}`);

    const tr = await api('GET', '/api/trash');
    const trashedCanvas = tr.json.items.find((it) => it.kind === 'canvas');
    assert(!!trashedCanvas, 'silinen canvas çöp kutusunda görünmüyor');

    const rest = await jsonPost('POST', '/api/trash/restore', { name: trashedCanvas.name });
    assert(rest.status === 200 && rest.json.kind === 'canvas', `canvas restore ${rest.text}`);

    const trav = await api('GET', '/api/canvas?path=../secret.canvas');
    assert(trav.status === 400, `canvas traversal ${trav.status}`);

    // Bağlantı grafiği (wikilink ağı)
    const ga = await jsonPost('POST', '/api/note', { title: 'Graf A', content: 'Bağlantı: [[Graf B]]\n' });
    const gb = await jsonPost('POST', '/api/note', { title: 'Graf B', content: 'Hedef not.\n' });
    assert(ga.status === 201 && gb.status === 201, 'graf notları');
    const gr = await api('GET', '/api/graph');
    assert(gr.status === 200 && Array.isArray(gr.json.graph.nodes) && Array.isArray(gr.json.graph.edges), `graph ${gr.text}`);
    assert(gr.json.graph.edges.some((e) => e.source === 'Graf A.md' && e.target === 'Graf B.md'), 'wikilink graf kenarı bulunamadı');
  });

  await test('not üstü doğrudan çizim katmanı (/api/ink): kaydet, oku, rename ile taşı ve sil', async () => {
    const mk = await jsonPost('POST', '/api/note', { title: 'Eskizli Not', content: 'Not gövdesi\n' });
    assert(mk.status === 201, 'eskizli not');
    const p = mk.json.note.path;

    const empty = await api('GET', `/api/ink?path=${encodeURIComponent(p)}`);
    assert(empty.status === 200 && empty.json.ink.strokes.length === 0, `empty ink ${empty.text}`);

    const saved = await jsonPost('PUT', '/api/ink', {
      path: p,
      refWidth: 720,
      strokes: [
        { id: 's1', seed: 7, tool: 'pen', color: '#e03131', width: 3, roughness: 1, opacity: 100, points: [[10, 20], [80, 50]] },
        { id: 's2', seed: 9, tool: 'arrow', color: '#f59e0b', width: 3, roughness: 1, opacity: 100, x1: 20, y1: 60, x2: 140, y2: 90 },
      ],
    });
    assert(saved.status === 200 && saved.json.ink.strokes.length === 2, `save ink ${saved.text}`);

    // Rename yapınca çizim yeni yola taşınmalı
    const ren = await jsonPost('POST', '/api/rename', { path: p, title: 'Eskizli Not Yeni' });
    assert(ren.status === 200, 'rename eskizli not');
    const afterRen = await api('GET', `/api/ink?path=${encodeURIComponent(ren.json.note.path)}`);
    assert(afterRen.status === 200 && afterRen.json.ink.strokes.length === 2, `ink after rename ${afterRen.text}`);

    // CSRF koruması
    const csrf = await api('PUT', '/api/ink', {
      headers: { 'Content-Type': 'application/json', Origin: 'https://kotu.example' },
      body: JSON.stringify({ path: ren.json.note.path, strokes: [] }),
    });
    assert(csrf.status === 403, `ink csrf ${csrf.status}`);

    const del = await api('DELETE', `/api/ink?path=${encodeURIComponent(ren.json.note.path)}`);
    assert(del.status === 200 && del.json.cleared === true, `ink delete ${del.text}`);
    const afterDel = await api('GET', `/api/ink?path=${encodeURIComponent(ren.json.note.path)}`);
    assert(afterDel.status === 200 && afterDel.json.ink.strokes.length === 0, 'ink silinmedi');
  });

  await test('çoklu kasa (Obsidian tarzı Kasa Değiştirici): oluştur, mevcut ekle, geçiş yap, yeniden adlandır ve listeden çıkar', async () => {
    const v0 = await api('GET', '/api/vaults');
    assert(v0.status === 200 && v0.json.vaults.length === 1, `initial vaults ${v0.text}`);
    const defaultId = v0.json.activeId;

    // Yeni kasa oluştur — önceki tema ve arka plan kasalar arası sabit kalmalı
    const setThemeBefore = await jsonPost('PUT', '/api/prefs', { theme: 'midnight' });
    assert(setThemeBefore.status === 200 && setThemeBefore.json.prefs.theme === 'midnight', 'tema ayarı');
    const bgBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x02]);
    const upBgBefore = await api('POST', '/api/prefs/bg?name=global.png', {
      headers: { 'Content-Type': 'image/png' },
      body: bgBytes,
    });
    assert(upBgBefore.status === 201, 'global bg upload');

    const extraRoot = path.join(tmpRoot, 'extra-vaults');
    const cr = await jsonPost('POST', '/api/vaults', { mode: 'create', name: 'İkinci Proje', parentDir: extraRoot });
    assert(cr.status === 201 && cr.json.vaults.length === 2, `create vault ${cr.text}`);
    const secondId = cr.json.activeId;
    assert(secondId !== defaultId, 'yeni kasa aktif olmalı');

    // Yeni kasada tema ve arka plan sıfırlanmamış olmalı!
    const prefsInSecond = await api('GET', '/api/prefs');
    assert(prefsInSecond.status === 200 && prefsInSecond.json.prefs.theme === 'midnight' && prefsInSecond.json.prefs.bg.kind === 'file', `global prefs korunmadı: ${prefsInSecond.text}`);
    const bgInSecond = await api('GET', '/api/prefs/bg');
    assert(bgInSecond.status === 200, 'global bg yeni kasada 200 dönmeli');

    // İkinci kasada not oluştur (ilk kasaya sızmamalı)
    const n2 = await jsonPost('POST', '/api/note', { title: 'Sadece İkinci Kasada', content: 'İzole içerik\n' });
    assert(n2.status === 201, 'ikinci kasa notu');

    // Mevcut klasörü kasa olarak ekle (içindeki mevcut not korunmalı)
    const existingDir = path.join(tmpRoot, 'obs-mevcut');
    fs.mkdirSync(existingDir, { recursive: true });
    fs.writeFileSync(path.join(existingDir, 'Mevcut.md'), '# Eski Obsidian Notu\n', 'utf8');
    const op = await jsonPost('POST', '/api/vaults', { mode: 'open', name: 'Obsidian Kasam', path: existingDir });
    assert(op.status === 201 && op.json.vaults.length === 3, `open vault ${op.text}`);
    const existingNotes = await api('GET', '/api/notes');
    assert(existingNotes.json.notes.some((n) => n.path === 'Mevcut.md'), 'mevcut klasör notu görünmedi');
    const thirdId = op.json.activeId;

    // Klasör gözatıcı
    const br = await api('GET', `/api/vaults/browse?dir=${encodeURIComponent(tmpRoot)}`);
    assert(br.status === 200 && br.json.dirs.some((d) => d.name === 'obs-mevcut'), `browse ${br.text}`);

    // Kasa adını değiştir
    const rn = await jsonPost('POST', '/api/vaults/rename', { id: thirdId, name: 'Arşiv Kasam' });
    assert(rn.status === 200 && rn.json.activeVault.name === 'Arşiv Kasam', `rename vault ${rn.text}`);

    // İlk kasaya geri dön ve izolasyonu doğrula
    const sw = await jsonPost('POST', '/api/vaults/switch', { id: defaultId });
    assert(sw.status === 200 && sw.json.activeId === defaultId, `switch vault ${sw.text}`);
    const backNotes = await api('GET', '/api/notes');
    assert(!backNotes.json.notes.some((n) => n.path === 'Sadece İkinci Kasada.md'), 'kasalar karıştı!');

    // Listeden çıkar (diskteki dosya silinmemeli!)
    const rm = await api('DELETE', `/api/vaults?id=${encodeURIComponent(thirdId)}`);
    assert(rm.status === 200 && rm.json.vaults.length === 2, `remove vault ${rm.text}`);
    assert(fs.existsSync(path.join(existingDir, 'Mevcut.md')), 'listeden çıkarılan kasa diskten silinmemeli!');

    // CSRF koruması
    const csrf = await api('POST', '/api/vaults', {
      headers: { 'Content-Type': 'application/json', Origin: 'https://kotu.example' },
      body: JSON.stringify({ mode: 'create', name: 'Kötü' }),
    });
    assert(csrf.status === 403, `vault csrf ${csrf.status}`);
  });

  await test('ses kaydı (/api/audio): aktif dizine kaydet, listele, Range ile çal ve güvenlik', async () => {
    const fakeAudio = Buffer.from('OggS-test-speaking-audio-payload-1234567890');

    // 1) Kök dizine kaydet (özel isimle)
    const upRoot = await api('POST', '/api/audio?name=G01_baseline.webm', {
      headers: { 'Content-Type': 'audio/webm' },
      body: fakeAudio,
    });
    assert(upRoot.status === 201 && upRoot.json.audio.name === 'G01_baseline.webm', `root audio ${upRoot.text}`);
    assert(upRoot.json.audio.path === 'G01_baseline.webm', `root audio path ${upRoot.json.audio.path}`);
    assert(fs.existsSync(path.join(vaultDir, 'G01_baseline.webm')), 'kök dizinde dosya oluşmalı');

    // 2) Aynı isimde ikinci kayıt çakışmadan benzersiz isim almalı
    const upDup = await api('POST', '/api/audio?name=G01_baseline.webm', {
      headers: { 'Content-Type': 'audio/webm' },
      body: fakeAudio,
    });
    assert(upDup.status === 201 && upDup.json.audio.name === 'G01_baseline (2).webm', `dup audio ${upDup.text}`);

    // 3) Alt klasöre (bulunulan dizine) kaydet
    const upSub = await api('POST', `/api/audio?name=${encodeURIComponent('G02_speaking.ogg')}&folder=${encodeURIComponent('Ingilizce/Hafta1')}`, {
      headers: { 'Content-Type': 'audio/ogg' },
      body: fakeAudio,
    });
    assert(upSub.status === 201 && upSub.json.audio.path === 'Ingilizce/Hafta1/G02_speaking.ogg', `sub audio ${upSub.text}`);
    assert(fs.existsSync(path.join(vaultDir, 'Ingilizce', 'Hafta1', 'G02_speaking.ogg')), 'alt klasörde dosya oluşmalı');

    // 4) Liste endpoint'i tüm kayıtları döndürmeli
    const list = await api('GET', '/api/audio');
    assert(list.status === 200 && list.json.audio.some((a) => a.path === 'Ingilizce/Hafta1/G02_speaking.ogg'), `audio list ${list.text}`);

    // 5) Aynı dizindeki ve başka dizindeki nottan yalın dosya adıyla çalma + HTTP Range (206)
    const playSame = await api('GET', `/api/audio/file?path=G02_speaking.ogg&from=${encodeURIComponent('Ingilizce/Hafta1/Gun-02.md')}`);
    assert(playSame.status === 200 && playSame.text === fakeAudio.toString(), `play same dir ${playSame.status}`);
    const playCross = await api('GET', '/api/audio/file?path=G02_speaking.ogg&from=Gun-15.md');
    assert(playCross.status === 200 && playCross.text === fakeAudio.toString(), `play cross dir ${playCross.status}`);
    const rangeRes = await api('GET', '/api/audio/file?path=G01_baseline.webm', {
      headers: { Range: 'bytes=0-3' },
    });
    assert(rangeRes.status === 206 && rangeRes.text === 'OggS', `range 206 ${rangeRes.status}`);

    // 6) Güvenlik: ses dışı uzantı, traversal ve CSRF reddedilmeli
    const badExt = await api('POST', '/api/audio?name=script.js', {
      headers: { 'Content-Type': 'audio/webm' },
      body: fakeAudio,
    });
    assert(badExt.status === 400, `bad ext ${badExt.status}`);
    const trav = await api('GET', '/api/audio/file?path=../disari.mp3');
    assert(trav.status === 400, `audio traversal ${trav.status}`);
    const csrfAud = await api('POST', '/api/audio?name=kotu.webm', {
      headers: { 'Content-Type': 'audio/webm', Origin: 'https://kotu.example' },
      body: fakeAudio,
    });
    assert(csrfAud.status === 403, `audio csrf ${csrfAud.status}`);

    // 7) Yeniden kaydetme (atomik replace): yeni kayıt gelince eskiyi .trash'a taşır, başarısız yüklemede eskiyi korur
    const firstPayload = Buffer.from('OggS-take-1-original-voice');
    const secondPayload = Buffer.from('OggS-take-2-better-voice');
    const firstSave = await api('POST', '/api/audio?name=yeniden-test.webm', {
      headers: { 'Content-Type': 'audio/webm' },
      body: firstPayload,
    });
    assert(firstSave.status === 201 && firstSave.json.audio.path === 'yeniden-test.webm', `first save ${firstSave.text}`);

    // Boş yükleme (hata durumu): eski kayıt kesinlikle korunmalı
    const emptyReplace = await api('POST', '/api/audio?name=yeniden-test.webm&replace=yeniden-test.webm', {
      headers: { 'Content-Type': 'audio/webm' },
      body: Buffer.alloc(0),
    });
    assert(emptyReplace.status === 400, `empty replace must fail ${emptyReplace.status}`);
    assert(fs.readFileSync(path.join(vaultDir, 'yeniden-test.webm')).equals(firstPayload), 'boş yüklemede eski kayıt korunmalı');

    // replace parametresinde path traversal reddedilmeli
    const badReplace = await api('POST', '/api/audio?name=yeniden-test.webm&replace=../disari.webm', {
      headers: { 'Content-Type': 'audio/webm' },
      body: secondPayload,
    });
    assert(badReplace.status === 400, `traversal replace must fail ${badReplace.status}`);
    assert(fs.readFileSync(path.join(vaultDir, 'yeniden-test.webm')).equals(firstPayload), 'hatalı replace eski kaydı bozmamalı');

    // Başarılı yeniden kayıt: eski dosya .trash'a taşınmalı, yeni dosya temiz adı almalı
    const replacedSave = await api('POST', '/api/audio?name=yeniden-test.webm&replace=yeniden-test.webm', {
      headers: { 'Content-Type': 'audio/webm' },
      body: secondPayload,
    });
    assert(replacedSave.status === 201, `replaced save ${replacedSave.text}`);
    assert(replacedSave.json.audio.name === 'yeniden-test.webm', `same clean name ${replacedSave.json.audio.name}`);
    assert(replacedSave.json.audio.replacedPath === 'yeniden-test.webm', `replacedPath ${replacedSave.text}`);
    assert(replacedSave.json.audio.replacedTrashPath && replacedSave.json.audio.replacedTrashPath.startsWith('.trash/'), `trashPath ${replacedSave.text}`);
    assert(fs.readFileSync(path.join(vaultDir, 'yeniden-test.webm')).equals(secondPayload), 'yeni kayıt içeriği yazılmalı');
    assert(fs.readFileSync(path.join(vaultDir, replacedSave.json.audio.replacedTrashPath)).equals(firstPayload), 'eski kayıt çöp kutusunda saklanmalı');

    // Önceki kayıt zaten dışarıdan silindiyse replace yine de yeni kaydı başarıyla kaydetmeli
    const missingReplace = await api('POST', '/api/audio?name=yeni-temiz.webm&replace=olmayan-eski.webm', {
      headers: { 'Content-Type': 'audio/webm' },
      body: secondPayload,
    });
    assert(missingReplace.status === 201 && missingReplace.json.audio.name === 'yeni-temiz.webm', `missing replace ${missingReplace.text}`);
  });

  await test('aktivite günlüğü: yerel saat, autosave birleştirme, anlık tik, kod bloğu filtresi, lastEditAt ve gizlilik', async () => {
    const actRoot = path.join(tmpRoot, 'activity-isolated');
    const actVault = path.join(actRoot, 'vault');
    const actReg = path.join(actRoot, 'vaults.json');
    fs.mkdirSync(actRoot, { recursive: true });

    let fakeNow = new Date(2026, 11, 25, 23, 59, 30); // 2026-12-25 23:59:30 yerel
    const actServer = createApp({
      vaultDir: actVault,
      registryPath: actReg,
      defaultParentDir: path.join(actRoot, 'vaults'),
      activityIdleMs: 120,
      activityNow: () => new Date(fakeNow.getTime()),
    });
    await new Promise((resolve) => actServer.listen(0, '127.0.0.1', resolve));
    const actBase = `http://127.0.0.1:${actServer.address().port}`;
    const actApi = async (method, route, payload, headers = {}) => {
      const res = await fetch(`${actBase}${route}`, {
        method,
        headers: payload !== undefined ? { 'Content-Type': 'application/json', ...headers } : headers,
        body: payload !== undefined ? JSON.stringify(payload) : undefined,
      });
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch { /* yoksay */ }
      return { status: res.status, json, text };
    };
    const readEvents = (dir) => {
      const actDir = path.join(dir, '.murekkep', 'activity');
      if (!fs.existsSync(actDir)) return [];
      const files = fs.readdirSync(actDir).filter((f) => f.endsWith('.jsonl')).sort();
      const out = [];
      for (const f of files) {
        const raw = fs.readFileSync(path.join(actDir, f), 'utf8').trim();
        if (!raw) continue;
        for (const line of raw.split('\n')) out.push(JSON.parse(line));
      }
      return out;
    };

    try {
      // 0) Privacy tespit birim kontrolleri
      assert(isPrivateContent('---\nvisibility: private\n---\nSelam'), 'visibility: private yakalanmalı');
      assert(isPrivateContent('---\nprivate: true\n---\nSelam'), 'private: true yakalanmalı');
      assert(isPrivateContent('---\ntags:\n  - ozel\n---\nSelam'), 'fm tags ozel yakalanmalı');
      assert(isPrivateContent('Bugün #ÖZEL not'), '#ÖZEL yakalanmalı');
      assert(isPrivateContent('Bugün #PRIVATE not'), '#PRIVATE yakalanmalı');
      assert(!isPrivateContent('```md\n#ozel kod içinde\n```'), 'kod bloğu içindeki #ozel sayılmamalı');

      // 1) Not oluştur + autosave serisi (yarım yazılan todo spam olmamalı, ts = lastEditAt olmalı)
      const c1 = await actApi('POST', '/api/note', { title: 'Günlük Plan' });
      assert(c1.status === 201, `create plan ${c1.text}`);
      const planPath = c1.json.note.path;
      const baseContent = c1.json.note.content;

      const cOther = await actApi('POST', '/api/note', { title: 'Başka Not' });
      assert(cOther.status === 201, 'diğer not');
      const otherPath = cOther.json.note.path;

      // 23:59:30'da yazmaya başla, 23:59:40'ta bitir; flush sırasında saat ertesi gün 00:00:40 olsun
      await actApi('PUT', '/api/note', { path: planPath, content: `${baseContent}- [ ] K\n` });
      fakeNow = new Date(2026, 11, 25, 23, 59, 35);
      await actApi('PUT', '/api/note', { path: planPath, content: `${baseContent}- [ ] Kitap ok\n` });
      fakeNow = new Date(2026, 11, 25, 23, 59, 40);
      await actApi('PUT', '/api/note', {
        path: planPath,
        content: `${baseContent}- [ ] Kitap oku\nGizli olmayan paragraf metni burada\n\`\`\`md\n- [ ] Kod içindeki sahte görev\n\`\`\`\n`,
      });
      // Aynı nota GET (800ms poll simülasyonu) tamponu erken boşaltmamalı!
      await actApi('GET', `/api/note?path=${encodeURIComponent(planPath)}`);
      const beforeFlush = readEvents(actVault);
      assert(!beforeFlush.some((e) => e.type === 'todo.added'), 'aynı not GET tamponu erken boşaltmamalı');

      // Saat ertesi güne geçsin, sonra bekleme süresiyle flush olsun
      fakeNow = new Date(2026, 11, 26, 0, 0, 40);
      await new Promise((r) => setTimeout(r, 200));

      const afterFirstFlush = readEvents(actVault);
      const todoAdds = afterFirstFlush.filter((e) => e.type === 'todo.added');
      assert(todoAdds.length === 1 && todoAdds[0].text === 'Kitap oku', `todo.added spam olmamalı: ${JSON.stringify(todoAdds)}`);
      assert(todoAdds[0].ts.startsWith('2026-12-25T23:59:40'), `ts lastEditAt olmalı, flush anı değil: ${todoAdds[0].ts}`);
      assert(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/.test(todoAdds[0].ts), `yerel ISO offset: ${todoAdds[0].ts}`);
      assert(!afterFirstFlush.some((e) => e.text === 'Kod içindeki sahte görev'), 'kod bloğundaki todo yoksayılmalı');

      const edits = afterFirstFlush.filter((e) => e.type === 'note.edited');
      assert(edits.length === 1, `tek note.edited beklenir: ${JSON.stringify(edits)}`);
      assert(!('text' in edits[0]) && !JSON.stringify(edits[0]).includes('paragraf metni'), 'note.edited ham metin kopyalamamalı');
      assert(edits[0].addedLines >= 4 && edits[0].wordDelta > 0, `edit stats hatalı: ${JSON.stringify(edits[0])}`);

      // 2) Anlık checkbox tikleme -> anında düşmeli ve note.edited üretmemeli
      fakeNow = new Date(2026, 11, 26, 9, 10, 0);
      const curPlan = (await actApi('GET', `/api/note?path=${encodeURIComponent(planPath)}`)).json.note.content;
      const checkedContent = curPlan.replace('- [ ] Kitap oku', '- [x] Kitap oku');
      await actApi('PUT', '/api/note', { path: planPath, content: checkedContent });
      const rightAfterCheck = readEvents(actVault);
      assert(rightAfterCheck.some((e) => e.type === 'todo.checked' && e.text === 'Kitap oku'), 'todo.checked anında yazılmalı');
      await new Promise((r) => setTimeout(r, 180));
      const afterCheckIdle = readEvents(actVault);
      assert(afterCheckIdle.filter((e) => e.type === 'note.edited').length === 1, 'salt checkbox tiki note.edited üretmemeli');

      // Tik geri alma -> todo.unchecked anında, yine note.edited üretmemeli
      fakeNow = new Date(2026, 11, 26, 9, 11, 0);
      await actApi('PUT', '/api/note', { path: planPath, content: curPlan });
      const rightAfterUncheck = readEvents(actVault);
      assert(rightAfterUncheck.some((e) => e.type === 'todo.unchecked' && e.text === 'Kitap oku'), 'todo.unchecked anında yazılmalı');
      await new Promise((r) => setTimeout(r, 180));
      assert(readEvents(actVault).filter((e) => e.type === 'note.edited').length === 1, 'unchecked note.edited üretmemeli');

      // 3) Açık tampon varken yeni görevi hemen tikleme -> kronolojik sıra (todo.added t1 -> todo.checked t2), duplikasyon yok
      fakeNow = new Date(2026, 11, 26, 10, 0, 0);
      const withFastTodo = `${curPlan}- [ ] Hızlı görev\n`;
      await actApi('PUT', '/api/note', { path: planPath, content: withFastTodo });
      fakeNow = new Date(2026, 11, 26, 10, 0, 5);
      const withFastTodoChecked = withFastTodo.replace('- [ ] Hızlı görev', '- [x] Hızlı görev');
      await actApi('PUT', '/api/note', { path: planPath, content: withFastTodoChecked });
      await new Promise((r) => setTimeout(r, 180));
      const fastEvents = readEvents(actVault).filter((e) => e.text === 'Hızlı görev');
      assert(
        fastEvents.length === 2 &&
        fastEvents[0].type === 'todo.added' &&
        fastEvents[0].ts.startsWith('2026-12-26T10:00:00') &&
        fastEvents[1].type === 'todo.checked' &&
        fastEvents[1].ts.startsWith('2026-12-26T10:00:05'),
        `açık tampon+tik sırası bozuk: ${JSON.stringify(fastEvents)}`,
      );

      // 4) Farklı nota GET geçişi önceki notun tamponunu hemen boşaltmalı + ink birleştirme
      fakeNow = new Date(2026, 11, 26, 11, 0, 0);
      await actApi('PUT', '/api/note', { path: planPath, content: `${withFastTodoChecked}Yeni not satırı\n` });
      await actApi('PUT', '/api/ink', {
        path: planPath,
        refWidth: 720,
        strokes: [{ tool: 'pen', color: '#000', width: 2, opacity: 1, points: [[0, 0], [10, 10]] }],
      });
      await actApi('PUT', '/api/ink', {
        path: planPath,
        refWidth: 720,
        strokes: [
          { tool: 'pen', color: '#000', width: 2, opacity: 1, points: [[0, 0], [10, 10]] },
          { tool: 'pen', color: '#000', width: 2, opacity: 1, points: [[5, 5], [15, 15]] },
          { tool: 'pen', color: '#000', width: 2, opacity: 1, points: [[8, 8], [18, 18]] },
        ],
      });
      // Başka nota geç -> planPath metin + ink anında flush olmalı
      await actApi('GET', `/api/note?path=${encodeURIComponent(otherPath)}`);
      const afterSwitch = readEvents(actVault);
      const inkEvs = afterSwitch.filter((e) => e.type === 'ink.updated' && e.note === planPath);
      assert(inkEvs.length === 1 && inkEvs[0].strokeDelta === 3, `ink birleşik delta 3 olmalı: ${JSON.stringify(inkEvs)}`);

      // 5) Rename, move, delete, restore yaşam döngüsü
      fakeNow = new Date(2026, 11, 26, 12, 0, 0);
      const rn = await actApi('POST', '/api/rename', { path: otherPath, title: 'Taşınacak Not' });
      assert(rn.status === 200, 'rename');
      const mv = await actApi('POST', '/api/move', { path: rn.json.note.path, folder: 'Projeler' });
      assert(mv.status === 200, 'move');
      const dl = await actApi('DELETE', `/api/note?path=${encodeURIComponent(mv.json.note.path)}`);
      assert(dl.status === 200, 'delete');
      const tr = await actApi('GET', '/api/trash');
      const trashItem = tr.json.items.find((it) => it.originalName === 'Taşınacak Not.md');
      assert(trashItem, 'çöp öğesi bulunmalı');
      const rs = await actApi('POST', '/api/trash/restore', { name: trashItem.name });
      assert(rs.status === 200, 'restore');

      const lifecycle = readEvents(actVault);
      assert(lifecycle.some((e) => e.type === 'note.renamed' && e.from === otherPath && e.to === rn.json.note.path), 'note.renamed yok');
      assert(lifecycle.some((e) => e.type === 'note.moved' && e.from === rn.json.note.path && e.to === mv.json.note.path), 'note.moved yok');
      assert(lifecycle.some((e) => e.type === 'note.deleted' && e.note === mv.json.note.path), 'note.deleted yok');
      assert(lifecycle.some((e) => e.type === 'note.restored' && e.note === rs.json.targetPath), 'note.restored yok');

      // 6) Yarınki günlük uçları (/api/journal/tomorrow)
      fakeNow = new Date(2026, 11, 26, 13, 0, 0);
      const jtPost = await actApi('POST', '/api/journal/tomorrow', { date: '2026-12-27', text: 'İngilizce çalış', kind: 'todo' });
      assert(jtPost.status === 201, `jtPost ${jtPost.text}`);
      const jtPatch = await actApi('PATCH', '/api/journal/tomorrow', { date: '2026-12-27', index: 0, checked: true });
      assert(jtPatch.status === 200, `jtPatch ${jtPatch.text}`);
      const jtDel = await actApi('DELETE', '/api/journal/tomorrow?date=2026-12-27&index=0');
      assert(jtDel.status === 200, `jtDel ${jtDel.text}`);
      const jtEvents = readEvents(actVault).filter((e) => e.note === jtPost.json.note.path);
      assert(jtEvents.some((e) => e.type === 'note.created'), 'journal tomorrow created');
      assert(jtEvents.some((e) => e.type === 'todo.added' && e.text === 'İngilizce çalış'), 'journal tomorrow todo.added');
      assert(jtEvents.some((e) => e.type === 'todo.checked' && e.text === 'İngilizce çalış'), 'journal tomorrow todo.checked');
      assert(jtEvents.some((e) => e.type === 'todo.removed' && e.text === 'İngilizce çalış'), 'journal tomorrow todo.removed');

      // 7) MAHREMİYET KİLİDİ: #ozel, visibility: private, sonradan #ozel olma ve ses yükleme -> SIFIR sızıntı!
      const priv1 = await actApi('POST', '/api/note', {
        title: 'Kişisel Günlük',
        content: '---\ntitle: "Kişisel Günlük"\nvisibility: private\n---\n\n- [ ] Gizli görev\n',
      });
      assert(priv1.status === 201, 'priv1');
      await actApi('PUT', '/api/note', {
        path: priv1.json.note.path,
        content: priv1.json.note.content.replace('- [ ] Gizli görev', '- [x] Gizli görev'),
      });
      await actApi('PUT', '/api/ink', {
        path: priv1.json.note.path,
        refWidth: 720,
        strokes: [{ tool: 'pen', color: '#000', width: 2, opacity: 1, points: [[0, 0], [5, 5]] }],
      });
      const priv1Rn = await actApi('POST', '/api/rename', { path: priv1.json.note.path, title: 'Çok Özel' });
      const priv1Mv = await actApi('POST', '/api/move', { path: priv1Rn.json.note.path, folder: 'ÖzelKlasör' });
      await actApi('DELETE', `/api/note?path=${encodeURIComponent(priv1Mv.json.note.path)}`);
      const privTrash = (await actApi('GET', '/api/trash')).json.items.find((it) => it.originalName === 'Çok Özel.md');
      await actApi('POST', '/api/trash/restore', { name: privTrash.name });

      // Açık tampon varken sonradan #ozel eklenirse tampon imha edilmeli (sızmamalı)
      const turnedPriv = await actApi('POST', '/api/note', { title: 'Sonradan Gizlenen' });
      await actApi('PUT', '/api/note', {
        path: turnedPriv.json.note.path,
        content: `${turnedPriv.json.note.content}- [ ] Asla sızmamalı\nHassas satır\n`,
      });
      await actApi('PUT', '/api/ink', {
        path: turnedPriv.json.note.path,
        refWidth: 720,
        strokes: [{ tool: 'pen', color: '#000', width: 2, opacity: 1, points: [[0, 0], [9, 9]] }],
      });
      await actApi('PUT', '/api/note', {
        path: turnedPriv.json.note.path,
        content: `${turnedPriv.json.note.content}- [ ] Asla sızmamalı\nHassas satır\n#ozel\n`,
      });

      // Ses dosyası yükle -> aktivite loguna hiç düşmemeli
      const audRes = await fetch(`${actBase}/api/audio?name=gizli_ses.webm`, {
        method: 'POST',
        headers: { 'Content-Type': 'audio/webm' },
        body: Buffer.from('OggS-no-log-audio'),
      });
      assert(audRes.status === 201, 'audio upload');

      await new Promise((r) => setTimeout(r, 200));
      const allRaw = JSON.stringify(readEvents(actVault));
      assert(!allRaw.includes('Kişisel Günlük'), 'visibility: private not adı sızdı!');
      assert(!allRaw.includes('Çok Özel'), 'özel rename adı sızdı!');
      assert(!allRaw.includes('Gizli görev'), 'özel todo metni sızdı!');
      assert(!allRaw.includes('Asla sızmamalı'), 'sonradan #ozel yapılan notun tamponu sızdı!');
      assert(!allRaw.includes('gizli_ses'), 'ses dosyası aktiviteye sızmamalı!');
      assert(
        !readEvents(actVault).some((e) => e.note === turnedPriv.json.note.path && (e.type === 'note.edited' || e.type === 'ink.updated')),
        'sonradan #ozel yapılan notun metin/ink tamponu boşaltılmış olmalı!',
      );

      // 8) Kasa değişiminde eski kasanın bekleyen tamponu eski kasaya boşalmalı (çapraz kasa karışmamalı)
      const secondVaultParent = path.join(actRoot, 'vaults2');
      await actApi('PUT', '/api/note', { path: planPath, content: `${withFastTodoChecked}Kasa öncesi satır\n` });
      const createdV2 = await actApi('POST', '/api/vaults', { mode: 'create', name: 'Kasa İki', parentDir: secondVaultParent });
      assert(createdV2.status === 201, `v2 create ${createdV2.text}`);
      const secondVaultDir = createdV2.json.activeVault.path;
      const oldVaultFinal = readEvents(actVault);
      assert(oldVaultFinal.filter((e) => e.note === planPath && e.type === 'note.edited').length >= 3, 'kasa değişimi eski tamponu boşaltmalı');
      assert(readEvents(secondVaultDir).length === 0, 'eski kasa tamponu yeni kasaya sızmamalı');

      // 9) .md dosyalarına gizli yorum/etiket eklenmemiş olmalı
      const planOnDisk = fs.readFileSync(path.join(actVault, planPath), 'utf8');
      assert(!planOnDisk.includes('<!--'), '.md dosyasına gizli yorum yazılmamalı');
    } finally {
      await new Promise((resolve) => {
        actServer.close(() => resolve());
        if (typeof actServer.closeIdleConnections === 'function') actServer.closeIdleConnections();
        setTimeout(resolve, 1000).unref?.();
      });
    }
  });

  await test('aktivite günlüğü: gerçek sunucu sürecinde SIGTERM ile bekleyen tampon diske boşalır', async () => {
    const sigRoot = path.join(tmpRoot, 'sigterm-root');
    const sigVault = path.join(sigRoot, 'vault');
    fs.mkdirSync(sigRoot, { recursive: true });
    const child = spawn(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), 'server.js')], {
      env: { ...process.env, PORT: '0', HOST: '127.0.0.1', VAULT_DIR: sigVault },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const childUrl = await new Promise((resolve, reject) => {
      let buf = '';
      const timer = setTimeout(() => reject(new Error('sunucu başlama zaman aşımı')), 5000);
      child.stdout.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        const m = buf.match(/http:\/\/127\.0\.0\.1:(\d+)/);
        if (m) {
          clearTimeout(timer);
          resolve(m[0]);
        }
      });
      child.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`sunucu erken kapandı: ${code}`));
      });
    });

    const c = await fetch(`${childUrl}/api/note`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Kapanış Testi' }),
    }).then((r) => r.json());
    assert(c.ok, 'sigterm not oluşturma');

    // 60sn tamponda bekleyecek düzenleme yap, beklemeden SIGTERM gönder
    const u = await fetch(`${childUrl}/api/note`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: c.note.path, content: `${c.note.content}- [ ] Kapanış görevi\n` }),
    }).then((r) => r.json());
    assert(u.ok, 'sigterm not güncelleme');

    const exitCode = await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('SIGTERM kapanış zaman aşımı')), 4000);
      child.once('exit', (code) => { clearTimeout(t); resolve(code); });
      child.kill('SIGTERM');
    });
    assert(exitCode === 0, `SIGTERM çıkış kodu 0 olmalı, gelen: ${exitCode}`);

    const actDir = path.join(sigVault, '.murekkep', 'activity');
    const ym = formatLocalIso(new Date()).slice(0, 7);
    const jsonlPath = path.join(actDir, `${ym}.jsonl`);
    assert(fs.existsSync(jsonlPath), 'SIGTERM sonrası JSONL dosyası oluşmalı');
    const events = fs.readFileSync(jsonlPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert(events.some((e) => e.type === 'todo.added' && e.text === 'Kapanış görevi'), `SIGTERM todo.added boşaltmadı: ${JSON.stringify(events)}`);
    assert(events.some((e) => e.type === 'note.edited' && e.note === c.note.path), `SIGTERM note.edited boşaltmadı: ${JSON.stringify(events)}`);
  });

  await test('Faz 1: notFound (404), Türkçe Content-Disposition, CSRF port ve Host (DNS Rebinding) koruması', async () => {
    // 1.1: Yarının günlük dosyası yokken PATCH/DELETE 500 değil 404 dönmeli
    const futureDate = '2099-05-01';
    const pMissing = await jsonPost('PATCH', '/api/journal/tomorrow', { date: futureDate, index: 0, text: 'x' });
    assert(pMissing.status === 404 && pMissing.json.code === 'note_not_found', `PATCH missing tomorrow ${pMissing.status} ${pMissing.text}`);
    const dMissing = await api('DELETE', `/api/journal/tomorrow?date=${futureDate}&index=0`);
    assert(dMissing.status === 404 && dMissing.json.code === 'note_not_found', `DELETE missing tomorrow ${dMissing.status} ${dMissing.text}`);

    // 1.2: Türkçe adlı aktif dosya indirme (Content-Disposition RFC 5987, ERR_INVALID_CHAR olmamalı)
    const trHtmlName = 'şablon özeti.html';
    const up = await api('POST', `/api/upload?name=${encodeURIComponent(trHtmlName)}`, {
      headers: { 'Content-Type': 'text/html' },
      body: Buffer.from('<h1>Merhaba</h1>', 'utf8'),
    });
    assert(up.status === 201, `tr html upload ${up.status}`);
    const dl = await api('GET', `/api/assets/${encodeURIComponent(up.json.asset.name)}`);
    assert(dl.status === 200, `tr html fetch ${dl.status}`);
    const cd = dl.headers.get('content-disposition') || '';
    assert(cd.includes('attachment') && cd.includes("filename*=UTF-8''"), `RFC 5987 eksik: ${cd}`);

    // 1.3: CSRF port uyumsuzluğu & Sec-Fetch-Site: cross-site & DNS Rebinding Host reddi
    const http = await import('node:http');
    const rawReq = (headers, method = 'POST', reqPath = '/api/note', bodyStr = '{"title":"x"}') => new Promise((resolve, reject) => {
      const r = http.request({
        host: '127.0.0.1',
        port,
        method,
        path: reqPath,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(bodyStr),
          ...headers,
        },
      }, (res) => {
        let data = '';
        res.on('data', (c) => { data += c; });
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: data }));
      });
      r.on('error', reject);
      r.end(bodyStr);
    });

    const badPort = await rawReq({ Host: '127.0.0.1', Origin: `http://127.0.0.1:${port}` });
    assert(badPort.status === 403, `port mismatch CSRF 403 olmalı: ${badPort.status}`);

    const badHost = await rawReq({ Host: `evil.example:${port}`, Origin: `http://evil.example:${port}` }, 'GET', '/api/notes', '');
    assert(badHost.status === 403, `DNS rebinding Host 403 olmalı: ${badHost.status}`);

    const crossSite = await rawReq({ Host: `127.0.0.1:${port}`, 'Sec-Fetch-Site': 'cross-site' });
    assert(crossSite.status === 403, `Sec-Fetch-Site cross-site 403 olmalı: ${crossSite.status}`);

    const rootRes = await api('GET', '/');
    assert(rootRes.headers.get('x-frame-options') === 'DENY', 'X-Frame-Options: DENY eksik');
    assert(rootRes.headers.get('referrer-policy') === 'no-referrer', 'Referrer-Policy: no-referrer eksik');

    // bg.url javascript: reddi
    const badBg = await jsonPost('PUT', '/api/prefs', { bg: { kind: 'url', url: 'javascript:alert(1)' } });
    assert(badBg.status === 200 && badBg.json.prefs.bg.url === '', `javascript bg.url filtrelenmedi: ${badBg.text}`);
  });

  await test('Faz 1: baseMtime 409 çakışma, referans bütünlüğü, JSON Canvas v1.0, trash geri yükleme ve DELETE audio/asset', async () => {
    // 1.5: baseMtime 409 Conflict
    const n = await jsonPost('POST', '/api/note', { title: 'Çakışma Notu', content: 'v1\n' });
    assert(n.status === 201, 'çakışma notu');
    const p = n.json.note.path;
    const staleMtime = n.json.note.mtime;
    const putOk = await jsonPost('PUT', '/api/note', { path: p, content: 'v2 disk\n', baseMtime: staleMtime });
    assert(putOk.status === 200, `putOk ${putOk.status}`);
    // mtime farkını garanti et (bazı FS'lerde 1-4ms granülarite)
    const fakeOld = staleMtime - 5000;
    const putConflict = await jsonPost('PUT', '/api/note', { path: p, content: 'v2 tarayici\n', baseMtime: fakeOld });
    assert(putConflict.status === 409 && putConflict.json.code === 'mtime_conflict', `409 bekleniyordu: ${putConflict.status} ${putConflict.text}`);
    assert(putConflict.json.currentNote && putConflict.json.currentNote.content.includes('v2 disk'), 'currentNote eksik');

    // 1.6: ProjeA/Plan rename ProjeB/Plan bağlantısını bozmamalı
    await jsonPost('POST', '/api/folder', { path: 'ProjeA' });
    await jsonPost('POST', '/api/folder', { path: 'ProjeB' });
    const pa = await jsonPost('POST', '/api/note', { title: 'Plan', folder: 'ProjeA', content: 'A planı\n' });
    const pb = await jsonPost('POST', '/api/note', { title: 'Plan', folder: 'ProjeB', content: 'B planı\n' });
    const refNote = await jsonPost('POST', '/api/note', {
      title: 'Referans',
      content: 'A: [[ProjeA/Plan]] ve B: [[ProjeB/Plan]]\n',
    });
    assert(pa.status === 201 && pb.status === 201 && refNote.status === 201, 'referans notları');

    // ProjeA/Plan notuna ink çizimi ekle
    const inkSave = await jsonPost('PUT', '/api/ink', {
      path: pa.json.note.path,
      refWidth: 720,
      strokes: [{ id: 'f1', tool: 'pen', color: '#111111', width: 2, points: [[1, 1], [10, 10]] }],
    });
    assert(inkSave.status === 200, 'ink save');

    const renA = await jsonPost('POST', '/api/rename', { path: pa.json.note.path, title: 'PlanYeni' });
    assert(renA.status === 200, `renA ${renA.text}`);
    const refAfter = await api('GET', `/api/note?path=${encodeURIComponent(refNote.json.note.path)}`);
    assert(refAfter.json.note.content.includes('[[ProjeA/PlanYeni]]'), `ProjeA güncellenmedi: ${refAfter.json.note.content}`);
    assert(refAfter.json.note.content.includes('[[ProjeB/Plan]]'), `ProjeB yanlışlıkla bozuldu: ${refAfter.json.note.content}`);

    // Klasör rename sonrası ink + wikilink taşınmalı
    const rnFolder = await jsonPost('POST', '/api/folder/rename', { path: 'ProjeA', name: 'ProjeAlfa' });
    assert(rnFolder.status === 200 && rnFolder.json.newPath === 'ProjeAlfa', `rnFolder ${rnFolder.text}`);
    const refAfterFolder = await api('GET', `/api/note?path=${encodeURIComponent(refNote.json.note.path)}`);
    assert(refAfterFolder.json.note.content.includes('[[ProjeAlfa/PlanYeni]]'), `klasör wikilink güncellenmedi: ${refAfterFolder.json.note.content}`);
    const inkAfterFolder = await api('GET', `/api/ink?path=${encodeURIComponent('ProjeAlfa/PlanYeni.md')}`);
    assert(inkAfterFolder.status === 200 && inkAfterFolder.json.ink.strokes.length === 1, `klasör rename sonrası ink kayboldu: ${inkAfterFolder.text}`);

    // Alt klasör notu silinip restore edildiğinde orijinal alt klasörüne ve ink çizimine dönmeli
    const delSub = await api('DELETE', `/api/note?path=${encodeURIComponent('ProjeAlfa/PlanYeni.md')}`);
    assert(delSub.status === 200, 'delSub');
    const trash1 = await api('GET', '/api/trash');
    const trashedSub = trash1.json.items.find((it) => it.originalPath === 'ProjeAlfa/PlanYeni.md');
    assert(!!trashedSub, `trash originalPath eksik: ${trash1.text}`);
    const restSub = await jsonPost('POST', '/api/trash/restore', { name: trashedSub.name });
    assert(restSub.status === 200 && restSub.json.targetPath === 'ProjeAlfa/PlanYeni.md', `restore orijinal klasöre dönmedi: ${restSub.text}`);
    const inkAfterRestore = await api('GET', `/api/ink?path=${encodeURIComponent('ProjeAlfa/PlanYeni.md')}`);
    assert(inkAfterRestore.status === 200 && inkAfterRestore.json.ink.strokes.length === 1, `restore sonrası ink kayboldu: ${inkAfterRestore.text}`);

    // JSON Canvas v1.0 alanları korunmalı
    const cv = await jsonPost('POST', '/api/canvas', {
      title: 'Standart Tuval',
      data: {
        nodes: [
          { id: 'u1', type: 'link', url: 'https://example.com', x: 0, y: 0, width: 220, height: 120, color: '#ff5500' },
          { id: 'g1', type: 'group', label: 'Grup', background: 'assets/bg.png', backgroundStyle: 'cover', x: 250, y: 0, width: 300, height: 200 },
        ],
        edges: [
          { id: 'e1', fromNode: 'u1', toNode: 'g1', color: '#00aaff', fromEnd: 'arrow', toEnd: 'none' },
        ],
      },
    });
    assert(cv.status === 201, `cv create ${cv.text}`);
    const cn = cv.json.canvas.data;
    assert(cn.nodes[0].color === '#ff5500', 'hex node color korunmadı');
    assert(cn.nodes[1].background === 'assets/bg.png' && cn.nodes[1].backgroundStyle === 'cover', 'group background korunmadı');
    assert(cn.edges[0].color === '#00aaff' && cn.edges[0].fromEnd === 'arrow' && cn.edges[0].toEnd === 'none', 'edge v1.0 alanları korunmadı');

    // 1.7: DELETE /api/audio ve DELETE /api/assets
    const audUp = await api('POST', '/api/audio?name=silinecek-ses.webm', {
      headers: { 'Content-Type': 'audio/webm' },
      body: Buffer.from('OggS-delete-test'),
    });
    assert(audUp.status === 201, `audUp ${audUp.text}`);
    const audDel = await api('DELETE', `/api/audio?path=${encodeURIComponent(audUp.json.audio.path)}`);
    assert(audDel.status === 200 && audDel.json.trashed === true, `audDel ${audDel.text}`);

    const astUp = await api('POST', '/api/upload?name=silinecek-ek.png', {
      headers: { 'Content-Type': 'image/png' },
      body: pngBytes,
    });
    assert(astUp.status === 201, `astUp ${astUp.text}`);
    const astDel = await api('DELETE', `/api/assets/${encodeURIComponent(astUp.json.asset.name)}`);
    assert(astDel.status === 200 && astDel.json.trashed === true, `astDel ${astDel.text}`);
  });

  await test('Faz 2: ETag/304, /api/assets HTTP Range (206/416) ve yerel WOFF2 fontlar', async () => {
    // Statik ETag / 304
    const s1 = await api('GET', '/style.css');
    assert(s1.status === 200, `style.css ${s1.status}`);
    const etag = s1.headers.get('etag');
    assert(etag && etag.startsWith('W/"'), `ETag eksik: ${etag}`);
    const s2 = await api('GET', '/style.css', { headers: { 'If-None-Match': etag } });
    assert(s2.status === 304, `If-None-Match 304 olmalı: ${s2.status}`);

    // /api/assets Range 206 ve 416
    const payload = Buffer.from('0123456789abcdefghijklmnopqrstuvwxyz');
    const up = await api('POST', '/api/upload?name=range-test.webm', {
      headers: { 'Content-Type': 'audio/webm' },
      body: payload,
    });
    assert(up.status === 201, `range upload ${up.status}`);
    const r206 = await api('GET', up.json.asset.url, { headers: { Range: 'bytes=10-19' } });
    assert(r206.status === 206, `asset Range 206 olmalı: ${r206.status}`);
    assert(r206.text === 'abcdefghij', `Range gövde yanlış: ${r206.text}`);
    assert((r206.headers.get('content-range') || '') === `bytes 10-19/${payload.length}`, 'Content-Range yanlış');
    const r416 = await api('GET', up.json.asset.url, { headers: { Range: 'bytes=999-1000' } });
    assert(r416.status === 416, `Range 416 olmalı: ${r416.status}`);

    // Yerel WOFF2 font dosyası servisi
    const fc = await api('GET', '/fonts/fonts.css');
    assert(fc.status === 200 && fc.text.includes('font-family') && !fc.text.includes('fonts.googleapis.com'), 'fonts.css geçersiz');
    const idx = await api('GET', '/');
    assert(!idx.text.includes('fonts.googleapis.com'), 'index.html hâlâ harici Google Fonts içeriyor');
    assert(idx.text.includes('/fonts/fonts.css') && idx.text.includes('/theme-boot.js'), 'yerel font/theme-boot bağlantıları eksik');
  });

  await test('Faz 2: VaultIndex harici dosya değişikliği tutarlılığı', async () => {
    const extPath = path.join(vaultDir, 'Harici Obsidian.md');
    fs.writeFileSync(extPath, '# Harici İlk\n\n[[Hoş geldin]]\n', 'utf8');
    const list1 = await api('GET', '/api/notes');
    assert(list1.json.notes.some((n) => n.path === 'Harici Obsidian.md' && n.title === 'Harici İlk'), 'harici yeni not indekste yok');
    const bl1 = await api('GET', '/api/backlinks?path=' + encodeURIComponent('Hoş geldin.md'));
    assert(bl1.json.backlinks.some((b) => b.path === 'Harici Obsidian.md'), 'harici backlink yok');
    fs.writeFileSync(extPath, '# Harici İkinci\n\nBağlantısız.\n', 'utf8');
    const futureTime = new Date(Date.now() + 2000);
    fs.utimesSync(extPath, futureTime, futureTime);
    const list2 = await api('GET', '/api/notes');
    assert(list2.json.notes.some((n) => n.path === 'Harici Obsidian.md' && n.title === 'Harici İkinci'), 'harici güncelleme indekse yansımadı');
    const bl2 = await api('GET', '/api/backlinks?path=' + encodeURIComponent('Hoş geldin.md'));
    assert(!bl2.json.backlinks.some((b) => b.path === 'Harici Obsidian.md'), 'eski backlink temizlenmedi');
  });

  await test('Faz 4A: /api/activity, /api/todos + toggle, /api/audit + ?dedupe=1, /api/history + restore', async () => {
    // Todos & toggle
    const todoNote = await jsonPost('POST', '/api/note', {
      title: 'Görev Merkezi Testi',
      content: '# Görevler\n\n- [ ] İlk görev\n- [x] Biten görev\n',
    });
    assert(todoNote.status === 201, `todoNote ${todoNote.text}`);
    const privNote = await jsonPost('POST', '/api/note', {
      title: 'Gizli Görevler',
      content: '#ozel\n\n- [ ] Gizli görev\n',
    });
    assert(privNote.status === 201, 'privNote');

    const todosRes = await api('GET', '/api/todos');
    assert(todosRes.status === 200, `todos ${todosRes.text}`);
    const item = todosRes.json.todos.find((t) => t.path === todoNote.json.note.path && t.text === 'İlk görev');
    assert(!!item, `açık görev bulunamadı: ${todosRes.text}`);
    assert(!todosRes.json.todos.some((t) => t.text === 'Gizli görev'), 'gizli not görevi sızdı');
    assert(!todosRes.json.todos.some((t) => t.text === 'Biten görev'), 'tamamlanan görev açık listede geldi');

    const tog = await jsonPost('POST', '/api/todos/toggle', {
      path: item.path,
      lineIndex: item.lineIndex,
      text: item.text,
      checked: true,
    });
    assert(tog.status === 200 && tog.json.note.content.includes('- [x] İlk görev'), `toggle başarısız: ${tog.text}`);

    // Activity summary (en azından boş/sağlam JSON dönmeli, bozuk jsonl'e dayanıklı)
    const actRes = await api('GET', '/api/activity?days=30');
    assert(actRes.status === 200 && actRes.json.days.length === 30 && typeof actRes.json.currentStreak === 'number', `activity ${actRes.text}`);

    // Upload dedupe=1
    const dupBytes = Buffer.from('ayni-icerik-sha256-dedupe-1234567890');
    const u1 = await api('POST', '/api/upload?name=dup-ilk.png&dedupe=1', {
      headers: { 'Content-Type': 'image/png' },
      body: dupBytes,
    });
    const u2 = await api('POST', '/api/upload?name=dup-kopya.png&dedupe=1', {
      headers: { 'Content-Type': 'image/png' },
      body: dupBytes,
    });
    assert(u1.status === 201 && u2.status === 200 && u2.json.asset.deduped === true, `dedupe hatalı: ${u1.status}/${u2.status} ${u2.text}`);
    assert(u2.json.asset.name === u1.json.asset.name, 'dedupe mevcut asset adını döndürmedi');

    // Audit (kırık wikilink + yetim asset)
    await jsonPost('POST', '/api/note', {
      title: 'Kırık Bağlantılı',
      content: 'Bu [[Hiç Var Olmayan Hedef]] kırık.\n',
    });
    const audRes = await api('GET', '/api/audit');
    assert(audRes.status === 200, `audit ${audRes.text}`);
    assert(audRes.json.orphanAssets.some((a) => a.name === u1.json.asset.name), 'yetim asset tespit edilmedi');
    assert(audRes.json.brokenWikilinks.some((b) => b.target === 'Hiç Var Olmayan Hedef'), 'kırık wikilink tespit edilmedi');

    // History snapshot & restore (>= 300 karakter farkla anında snapshot oluşmalı)
    const hNote = await jsonPost('POST', '/api/note', { title: 'Geçmiş Testi', content: 'Sürüm 1 kısa.\n' });
    const hPath = hNote.json.note.path;
    const bigContent = 'Sürüm 2 uzun.\n' + 'A'.repeat(400) + '\n';
    const hPut = await jsonPost('PUT', '/api/note', { path: hPath, content: bigContent });
    assert(hPut.status === 200, 'hPut');
    const hList = await api('GET', `/api/history?path=${encodeURIComponent(hPath)}`);
    assert(hList.status === 200 && hList.json.snapshots.length >= 1, `snapshot oluşmadı: ${hList.text}`);
    const snapId = hList.json.snapshots[0].id;
    const hOne = await api('GET', `/api/history?path=${encodeURIComponent(hPath)}&id=${encodeURIComponent(snapId)}`);
    assert(hOne.status === 200 && hOne.json.snapshot.content.includes('Sürüm 1 kısa.'), `snapshot içeriği hatalı: ${hOne.text}`);
    const hRest = await jsonPost('POST', '/api/history/restore', { path: hPath, id: snapId });
    assert(hRest.status === 200 && hRest.json.note.content.includes('Sürüm 1 kısa.'), `history restore hatalı: ${hRest.text}`);
  });

  await test('Faz 4A: /api/flashcard/* mockTransport entegrasyonu ve medya traversal koruması', async () => {
    const fcTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'murekkep-fc-'));
    const fcAudio = path.join(fcTmp, 'tts_0123456789abcdef0123.wav');
    fs.writeFileSync(fcAudio, Buffer.from('RIFF-fake-wav-data'));
    const { createFlashcardBridge, FlashcardBridgeError } = require('./lib/flashcard-bridge.js');
    const bridge = createFlashcardBridge({
      mockTransport: {
        getStatus: async () => ({ available: true, mode: 'mock', httpRunning: false, kokoroReady: true, flashcardDir: fcTmp, apiUrl: 'http://127.0.0.1:4173', voices: [{ id: 'af_heart', label: 'Heart' }] }),
        getSummary: async () => ({ total_active: 12, remaining_today: 5, kokoro_ready: true }),
        getNextCard: async () => ({ card: { id: 'fc_1', card_type: 'cloze_production', content: { english: 'Make sense.', cloze_sentence: '{{Make sense}}.' }, audio_url: '/media/audio/tts_0123456789abcdef0123.wav' }, previews: { 1: { label: '10 dk' }, 3: { label: '4 gün' } } }),
        submitReview: async ({ cardId, rating }) => ({ card: { id: cardId }, rating, ok: true }),
        createCard: async (payload) => ({ id: 'fc_new', ...payload }),
        synthesizeTts: async ({ text }) => ({ audio_path: 'tts_0123456789abcdef0123.wav', audio_url: '/media/audio/tts_0123456789abcdef0123.wav', text }),
        getDigest: async () => ({ reviews_count: 10 }),
        resolveMediaFile: async (kind, filename) => {
          if (filename.includes('..') || !filename.endsWith('.wav')) throw new FlashcardBridgeError(400, 'invalid_path', 'Geçersiz');
          return { absPath: fcAudio, contentType: 'audio/wav' };
        },
      },
    });
    const fcVault = path.join(fcTmp, 'vault');
    const fcSrv = startServer({ port: 0, host: '127.0.0.1', vaultDir: fcVault, flashcardBridge: bridge });
    await new Promise((r) => (fcSrv.listening ? r() : fcSrv.once('listening', r)));
    const fcBase = `http://127.0.0.1:${fcSrv.address().port}`;
    try {
      const st = await fetch(`${fcBase}/api/flashcard/status`).then((r) => r.json());
      assert(st.ok && st.mode === 'mock' && st.kokoroReady === true, `fc status ${JSON.stringify(st)}`);
      const sum = await fetch(`${fcBase}/api/flashcard/summary`).then((r) => r.json());
      assert(sum.ok && sum.summary.remaining_today === 5, 'fc summary');
      const nxt = await fetch(`${fcBase}/api/flashcard/next`).then((r) => r.json());
      assert(nxt.ok && nxt.card.audio_url === '/api/flashcard/media/audio/tts_0123456789abcdef0123.wav', `fc proxy audio_url: ${JSON.stringify(nxt)}`);
      const rev = await fetch(`${fcBase}/api/flashcard/review`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cardId: 'fc_1', rating: 3, durationMs: 2500 }) }).then((r) => r.json());
      assert(rev.ok && rev.rating === 3, 'fc review');
      const cr = await fetch(`${fcBase}/api/flashcard/card`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ card_type: 'cloze_production', content: { cloze_sentence: 'It {{depends on}} you.', image_caption: 'test' } }) }).then((r) => r.json());
      assert(cr.ok && cr.card.content.image_caption_tr === 'test', `fc create caption mirror: ${JSON.stringify(cr)}`);
      const tts = await fetch(`${fcBase}/api/flashcard/tts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Hello world.' }) }).then((r) => r.json());
      assert(tts.ok && tts.audio_url === '/api/flashcard/media/audio/tts_0123456789abcdef0123.wav', `fc tts: ${JSON.stringify(tts)}`);
      const media = await fetch(`${fcBase}/api/flashcard/media/audio/tts_0123456789abcdef0123.wav`);
      assert(media.status === 200 && (await media.text()).includes('RIFF'), 'fc media fetch');
      const badMedia = await fetch(`${fcBase}/api/flashcard/media/audio/..%2Fsecret.wav`);
      assert(badMedia.status === 400, `fc media traversal ${badMedia.status}`);
      const csrf = await fetch(`${fcBase}/api/flashcard/card`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: JSON.stringify({ card_type: 'chunk_context', content: { english: 'x' } }) });
      assert(csrf.status === 403, `fc csrf ${csrf.status}`);
    } finally {
      await new Promise((r) => { fcSrv.close(r); fcSrv.closeIdleConnections?.(); });
      fs.rmSync(fcTmp, { recursive: true, force: true });
    }
  });

  await test('global özellik anahtarları (/api/prefs features) ve kasa geçişinde korunma', async () => {
    const featTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'murekkep-feat-'));
    const v1 = path.join(featTmp, 'v1');
    const v2Parent = path.join(featTmp, 'vaults');
    const regPath = path.join(featTmp, 'config', 'vaults.json');
    fs.mkdirSync(v1, { recursive: true });
    fs.mkdirSync(v2Parent, { recursive: true });
    const fSrv = startServer({ port: 0, host: '127.0.0.1', vaultDir: v1, registryPath: regPath, defaultParentDir: v2Parent });
    await new Promise((r) => (fSrv.listening ? r() : fSrv.once('listening', r)));
    const fBase = `http://127.0.0.1:${fSrv.address().port}`;
    try {
      const initial = await fetch(`${fBase}/api/prefs`).then((r) => r.json());
      assert(initial.ok && initial.exists === false, `temiz kasa exists=false beklenirdi: ${JSON.stringify(initial)}`);
      assert(initial.prefs.features && initial.prefs.features.flashcardBridge === true && initial.prefs.features.tradingPack === true, 'varsayılan özellikler true olmalı');

      const put = await fetch(`${fBase}/api/prefs`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          features: {
            flashcardBridge: false,
            tradingPack: false,
            studyLab: 'invalid',
            unknownFlag: false,
          },
        }),
      }).then((r) => r.json());
      assert(put.ok && put.prefs.features.flashcardBridge === false && put.prefs.features.tradingPack === false, `features PUT ${JSON.stringify(put)}`);
      assert(put.prefs.features.studyLab === true, 'geçersiz tip yoksayılmalı');
      assert(!Object.prototype.hasOwnProperty.call(put.prefs.features, 'unknownFlag'), 'bilinmeyen anahtar elenmeli');

      const createV2 = await fetch(`${fBase}/api/vaults`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Ikinci Kasa', parentDir: v2Parent }),
      }).then((r) => r.json());
      assert(createV2.ok, `ikinci kasa oluşturma ${JSON.stringify(createV2)}`);

      const afterSwitch = await fetch(`${fBase}/api/prefs`).then((r) => r.json());
      assert(afterSwitch.ok && afterSwitch.prefs.features.flashcardBridge === false && afterSwitch.prefs.features.tradingPack === false, `kasa geçişi sonrası global features korunmalı: ${afterSwitch}`);
    } finally {
      await new Promise((r) => { fSrv.close(r); fSrv.closeIdleConnections?.(); });
      fs.rmSync(featTmp, { recursive: true, force: true });
    }
  });

  await test('Hibrit Kartlar: yerleşik FSRS-6 deposu tam CRUD, tekrar, durum ve CSRF koruması', async () => {
    const locTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'murekkep-fclocal-'));
    const locVault = path.join(locTmp, 'vault');
    const locReg = path.join(locTmp, 'config', 'vaults.json');
    fs.mkdirSync(locVault, { recursive: true });
    const locSrv = startServer({
      port: 0,
      host: '127.0.0.1',
      vaultDir: locVault,
      registryPath: locReg,
      flashcardOptions: { forceLocal: true },
    });
    await new Promise((r) => (locSrv.listening ? r() : locSrv.once('listening', r)));
    const locBase = `http://127.0.0.1:${locSrv.address().port}`;
    try {
      const st = await fetch(`${locBase}/api/flashcard/status`).then((r) => r.json());
      assert(st.ok && st.available === true && st.mode === 'local' && st.browserTtsFallback === true, `local status: ${JSON.stringify(st)}`);

      const cr = await fetch(`${locBase}/api/flashcard/card`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          card_type: 'cloze_production',
          deck: 'İngilizce',
          tags: ['speaking', 'b2'],
          content: {
            prompt_tr: 'Şuna bağlı olmak',
            cloze_sentence: 'It {{depends on}} the weather.',
            english: 'It depends on the weather.',
            target: 'depends on',
          },
        }),
      });
      assert(cr.status === 201, `local create status ${cr.status}`);
      const crJson = await cr.json();
      assert(crJson.ok && crJson.card.id, `local create body ${JSON.stringify(crJson)}`);
      const cardId = crJson.card.id;

      const decks = await fetch(`${locBase}/api/flashcard/decks`).then((r) => r.json());
      assert(decks.ok && decks.decks.some((d) => d.deck === 'İngilizce' && d.total === 1), `local decks ${JSON.stringify(decks)}`);

      const list = await fetch(`${locBase}/api/flashcard/cards?status=active&q=${encodeURIComponent('depends')}`).then((r) => r.json());
      assert(list.ok && list.cards.length === 1 && list.cards[0].id === cardId, `local list ${JSON.stringify(list)}`);

      const one = await fetch(`${locBase}/api/flashcard/card/${encodeURIComponent(cardId)}`).then((r) => r.json());
      assert(one.ok && one.card.id === cardId, `local get one ${JSON.stringify(one)}`);

      const upd = await fetch(`${locBase}/api/flashcard/card/${encodeURIComponent(cardId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deck: 'İş İngilizcesi', content: { note: 'Güncel not' } }),
      }).then((r) => r.json());
      assert(upd.ok && upd.card.deck === 'İş İngilizcesi' && upd.card.content.note === 'Güncel not', `local patch ${JSON.stringify(upd)}`);

      const nxt = await fetch(`${locBase}/api/flashcard/next`).then((r) => r.json());
      assert(nxt.ok && nxt.card?.id === cardId && nxt.previews?.['3']?.label, `local next ${JSON.stringify(nxt)}`);

      const rev = await fetch(`${locBase}/api/flashcard/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cardId, rating: 3, durationMs: 2100 }),
      }).then((r) => r.json());
      assert(rev.ok && rev.card.fsrs.reps === 1, `local review ${JSON.stringify(rev)}`);

      const susp = await fetch(`${locBase}/api/flashcard/card/${encodeURIComponent(cardId)}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'suspended' }),
      }).then((r) => r.json());
      assert(susp.ok && susp.card.status === 'suspended', `local status change ${JSON.stringify(susp)}`);

      // Yerleşik modda Kokoro 503 kokoro_unavailable dönmeli (istemci Web Speech API'ye düşer)
      const tts = await fetch(`${locBase}/api/flashcard/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'Hello' }),
      });
      const ttsJson = await tts.json();
      assert(tts.status === 503 && ttsJson.code === 'kokoro_unavailable', `local tts fallback ${tts.status} ${JSON.stringify(ttsJson)}`);

      // Geçersiz kart kimliği ve CSRF engeli
      const badId = await fetch(`${locBase}/api/flashcard/card/..%2Fevil`);
      assert(badId.status === 400, `invalid cardId ${badId.status}`);
      const csrfDel = await fetch(`${locBase}/api/flashcard/card/${encodeURIComponent(cardId)}`, {
        method: 'DELETE',
        headers: { Origin: 'https://evil.example' },
      });
      assert(csrfDel.status === 403, `local delete csrf ${csrfDel.status}`);

      // Kalıcı silme
      const del = await fetch(`${locBase}/api/flashcard/card/${encodeURIComponent(cardId)}`, {
        method: 'DELETE',
      }).then((r) => r.json());
      assert(del.ok && del.deleted === true, `local delete ${JSON.stringify(del)}`);

      const afterDel = await fetch(`${locBase}/api/flashcard/card/${encodeURIComponent(cardId)}`);
      assert(afterDel.status === 404, `deleted card 404 beklenirdi: ${afterDel.status}`);
    } finally {
      await new Promise((r) => { locSrv.close(r); locSrv.closeIdleConnections?.(); });
      fs.rmSync(locTmp, { recursive: true, force: true });
    }
  });
} catch (err) {
  failed += 1;
  failures.push(`kök hata: ${err.message}`);
  console.error('Kök hata:', err);
} finally {
  if (server) {
    await new Promise((resolve) => {
      server.close(() => resolve());
      if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
      setTimeout(resolve, 2000).unref?.();
    });
  }
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* yoksay */ }
}

console.log(`\n${passed} pass, ${failed} fail, ${skipped} skip`);
if (failed > 0) {
  console.log('Başarısızlar:');
  for (const f of failures) console.log(`  - ${f}`);
}
process.exit(failed > 0 ? 1 : 0);
