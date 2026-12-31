# Mürekkep — Mimari ve Entegrasyon Sözleşmesi

Mürekkep, notları doğrudan `./vault/` içinde standart Markdown dosyaları olarak tutan,
Obsidian ile uyumlu, **sıfır npm bağımlılıklı ve sıfır build adımlı** yerel not çalışma
alanıdır.

- **Çalışma zamanı:** Node.js >= 18 (Node 20 ile geliştirildi ve test edildi).
- **Bağımlılık & Build:** Yok. Frontend saf ES Modules (`<script type="module">`) + yerel `WOFF2` fontlardır.
- **Varsayılan kasa dizini:** `./vault/` (`VAULT_DIR` ortam değişkeniyle değişir; çoklu kasa kaydı `~/.config/murekkep/vaults.json` içinde tutulur).
- **Varsayılan sunucu:** `http://127.0.0.1:3000` (`PORT`, `HOST`).
- **API yanıt zarfı:** `{ "ok": true, ... }` veya `{ "ok": false, "error": "...", "code": "..." }`.
- **HTTP hata kodları:** `400` doğrulama/güvenlik, `403` CSRF/origin, `404` bulunamadı, `405` yöntem yok, `409` iyimser eşzamanlılık çakışması (`mtime_conflict`), `413` boyut sınırı, `416` geçersiz `Range`, `500` sunucu, `502` dış servis.

## Dizin ve Modül Mimarisi

| Katman | Dosyalar | Sorumluluk |
|---|---|---|
| HTTP Sunucusu | `server.js` | API yönlendirme, CSRF/Host/CSP/RFC 5987, streaming upload, `ETag`/`304`, HTTP `Range` (`206`), SSE (`/api/events`), statik servis |
| Kasa & İçgörü Motoru | `lib/vault.js`, `lib/vaults.js`, `lib/index-cache.js`, `lib/vault-insights.js`, `lib/activity.js` | Atomik CRUD, `baseMtime` çakışma kontrolü, artımlı `VaultIndex` + `fs.watch`, çoklu kasa, günlük/yarına bırak, aktivite ısı haritası, açık görevler, denetçi, sürüm geçmişi (20 snapshot), SHA-256 tekilleştirme, `trash-meta.json` + `ink-trash` |
| Köprüler & Ayrıştırıcılar | `lib/markdown.js`, `lib/flashcard-bridge.js`, `lib/flashcard-local.js`, `lib/link-preview.js`, `lib/youtube.js`, `lib/mime.js` | Türkçe arama/wikilink yeniden yazımı, hibrit 3 katmanlı `FSRS-6` + `Kokoro-82M` köprüsü (harici FastAPI HTTP → Python/CLI → yerleşik `.murekkep/cards.json` + `mockTransport`), SSRF korumalı Open Graph önizleme, YouTube oEmbed |
| Ortak Çekirdek | `public/markdown-shared.js` | Backend ve frontend ortak `foldTr` (NFD `\u0307` temizliği), `foldWikiTr` (`I`/`İ` ayrımı), `stripCR`, `locateFrontmatter`, `isFenceLine`/`isFenceClosingLine` |
| Ana Kabuk & Editörler | `public/index.html`, `public/theme-boot.js`, `public/style.css`, `public/app.js`, `public/editor.js`, `public/markdown.js`, `public/database.js`, `public/canvas.js`, `public/drawing.js`, `public/audio.js`, `public/pets.js` | 9 tema + özel arka plan, yerel `WOFF2` fontlar (`public/fonts/`), blok editörü, `murekkep-db`, JSON Canvas v1.0 & Graph View, Excalidraw & not üstü mürekkep, ses kayıt, piksel dostlar |
| ES Modül Alt Sistemleri | `public/modules/{api,features,toast,a11y,study-lab,math-highlight,youtube-player,workspace-panels}.js` | API/çakışma yönetimi, modül aç/kapat & hazır profiller (`Ctrl+,`), bildirimler, Focus Trap/ARIA, Kokoro/FSRS-6/Chorusing/Dikte/Çalışma şeridi, MathML & kod vurgulama, mini YouTube oynatıcı, Aktivite/Görevler/Denetçi/Geçmiş/Split-Pane/Hover önizleme |
| Araçlar & Testler | `scripts/{backup.mjs,launch-murekkep.sh,stop-murekkep.sh,run-server.sh}`, `test-api.mjs`, `public/markdown.test.mjs`, `test-modules.mjs` | Çift repolu GitHub yedekleme (private kasa + test kapılı public kod), güvenli başlatma/durdurma, `npm test` (API + Markdown + Modules) |

## Veri Yapısı ve Obsidian Uyumluluğu

- **Notlar:** `vault/<Klasör>/<Not Adı>.md`. Alt klasörler desteklenir; `.trash/`, `.obsidian/` ve gizli (`.`) dizinler ağaçta gizlenir.
- **Ekler:** `vault/assets/<dosya>`. Yükleme adları sanitize edilir; çakışmada ` (2)` soneki alır. `?dedupe=1` verildiğinde SHA-256 eşleşmesinde mevcut dosya döndürülür (`200 { deduped: true }`).
- **Bağlantı biçimleri:** Görseller `![[dosya.png]]`; diğer ekler kök notlarda `[dosya.pdf](./assets/dosya.pdf)`, alt klasörlerde `[dosya.pdf](../assets/dosya.pdf)` (yüzde-kodlu). Not bağlantıları `[[Not]]`, `[[Not#Başlık]]`, `[[Not|Görünen]]`, `[[#Başlık]]`.
- **Frontmatter:** İsteğe bağlı YAML; BOM, boş frontmatter ve `...` kapanışı korunur. Başlık çözümleme sırası: `title` → ilk `# ` başlığı → dosya adı.
- **Günlük & Çizim & Geçmiş:** Günlükler ve yarına bırakılanlar markdown içinde; not üstü çizimler `/api/ink` ile; çöpe taşınan notlar `trash-meta.json` ve `ink-trash/` ile orijinal alt klasör/çizim bağlamını korur.
- **Sürüm geçmişi:** Not başına en fazla `20` snapshot (`MAX_SNAPSHOTS_PER_NOTE = 20`). `#özel` etiketli notlar snapshot geçmişi dışında tutulur.
- **Yeniden adlandırma/taşıma bütünlüğü:** `renameNote`, `moveNote` ve `renameFolder` işlemleri wikilink'leri (kod/inline code hariç, Türkçe `I`/`İ` kimliği korunarak), `ink` kayıtlarını, `.canvas` `file` düğümlerini ve `prefs.json` referanslarını birlikte günceller.
- **Çöp kutusu:** Silinen notlar, klasörler, ekler ve ses kayıtları doğrudan yok edilmez; `vault/.trash/` altına taşınır.

## Performans ve Çevrimdışı Optimizasyonlar

- **Artımlı `VaultIndex` (`lib/index-cache.js`):** Tek geçişli not ayrıştırma + `fs.watch` (`.unref()` ve `server.on('close')` temizliği). `buildTree`, `listNotes`, `countNotes`, `buildIndex`, `searchNotes`, `findBacklinks` ve `buildGraph` önbellekten hizmet verir.
- **Streaming & Koşullu Servis:** Büyük yüklemeler belleğe alınmadan doğrudan geçici dosyaya (`streamToTempFile`, 25 MB limit) yazılır. Statik dosyalar, ekler, sesler, arka plan görseli ve Flashcard medyası birleşik `ETag`/`304` ve HTTP `Range` (`206`, geçersizde `416`) ile sunulur.
- **Yerel `WOFF2` Font Paketi (`public/fonts/`):** `Fraunces` (normal 500–700, italic 500), `Public Sans` (400–700), `IBM Plex Mono` (400–500) ve `Caveat` (500–700) `latin` ve `latin-ext` alt kümeleriyle yerel olarak sunulur; harici font CDN isteği yoktur.
- **Frontend Çizim & DOM:** `editor.js` üzerinde `blockDomMap`, `dirtyBlockIds`, `DocumentFragment`, blok bazlı kelime/görev önbelleği ve tembel kapalı `<details>`; `drawing.js` üzerinde `activeG` `O(1)` çizim katmanı + RDP nokta sadeleştirme; `canvas.js` üzerinde `edgeDomMap`; `pets.js` üzerinde dirty-frame/idle uyutma; `style.css` üzerinde `content-visibility: auto`.
- **9 Tema & Yazdırma:** `public/theme-boot.js` ilk boyamadan önce tema, kenar çubuğu genişliği ve özel arka planı uygular; tema seçilmemişse `prefers-color-scheme: dark` kullanılır. Temalar: `light`, `sepia`, `dark`, `midnight`, `oled`, `forest`, `crimson`, `nord`, `amber`. Tüm yeni modül stilleri (`kokoro-bar*`, `fc-*`, `ab-*`, `ws-*`, `math-*`, `code-preview`, `tok-*`, `split-pane-host`) CSS değişkenleriyle yüksek kontrastlıdır ve `@media print` ile gereksiz krom gizlenerek temiz çıktı üretilir.

## Güvenlik Modeli

- **CSRF koruması:** Tüm mutasyonlarda (`!isRead`) merkezi `assertSameOrigin(req)` çalışır. `Origin` varsa `Host` ile şema/ad/port (`effectiveHostPort`) birebir eşleşmelidir; `Sec-Fetch-Site` çapraz kaynak istekleri reddeder (`403`).
- **DNS Rebinding koruması:** `Host` başlığı yerel sunumda yerel adlarla (`127.0.0.1`, `localhost`, `::1`) doğrulanır.
- **Symlink hapsi ve yol güvenliği:** `..`, mutlak yol, null byte ve gizli segmentler reddedilir; mevcut dosya/klasör/asset/çöp/statik yollarda `fs.realpathSync` ile hedef kök dışına çıkış engellenir. Temizleme sonrası `assets` olan klasör adlarına not yazılamaz.
- **Aktif içerik & indirme başlıkları:** Tüm dosyalarda `X-Content-Type-Options: nosniff`. SVG/HTML/JS gibi aktif içeriklerde `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'` ve Türkçe dosya adlarında `ERR_INVALID_CHAR` engelleyen **RFC 5987** `Content-Disposition` (`filename*=UTF-8''...`). HTML statik yanıtlarda `X-Frame-Options: DENY` ve `Referrer-Policy: no-referrer`.
- **SSRF & Dış İstekler (`lib/link-preview.js`):** Yalnızca standart HTTP/HTTPS portları; kimlik bilgisi, `localhost`, `.local`, özel/yerel IPv4/IPv6 aralıkları ve bunlara yönlendirmeler engellenir. DNS istek öncesi çözülüp bağlantıya sabitlenir (`agent: false`), en fazla `4` yönlendirme, toplam deadline ve `1 MB` HTML sınırı uygulanır.
- **İyimser eşzamanlılık (`baseMtime`):** `PUT /api/note`, `PUT /api/canvas` ve `PUT /api/ink` uçlarında `baseMtime` diskteki `mtime` ile uyuşmazsa `409 mtime_conflict` döner; istemci kullanıcı verisini ezmeden çakışma çözümü sunar.
- **XSS önleme:** Tüm frontend modülleri (`study-lab.js`, `math-highlight.js`, `youtube-player.js`, `workspace-panels.js`, `database.js`, `canvas.js`) `createElement`/`textContent`/`createElementNS` kullanır; `javascript:` URL'leri, `bg.url` geçersiz şemaları ve güvensiz medya yolları reddedilir.
- **Boyut limitleri:** `MAX_JSON_SMALL = 1 MB`, `MAX_JSON_NOTE = 8 MB`, `MAX_NOTE_BYTES = 5 MB`, `MAX_UPLOAD = 25 MB`.

## Backend API Sözleşmesi (`server.js`)

### Kasa Yönetimi, Olaylar ve Tercihler
- `GET|HEAD /api/health` — `{ ok, name:"murekkep", vault, notes, time }`
- `GET|HEAD /api/vaults` · `POST /api/vaults` · `DELETE /api/vaults` — kayıtlı kasaları listele, ekle/oluştur, kayıttan kaldır
- `POST /api/vaults/switch` — aktif kasayı değiştir
- `POST /api/vaults/rename` — kasa görünen adını güncelle
- `GET|HEAD /api/vaults/browse` — yerel dizin gezgini (Obsidian kasalarını işaretler)
- `GET /api/events` — SSE canlı değişiklik akışı (`clientId` destekli)
- `GET|HEAD /api/prefs` · `PUT /api/prefs` — tema/arka plan/düzen ve global `features` (16 modül aç/kapat bayrağı) tercihleri
- `GET|HEAD /api/prefs/bg` · `POST /api/prefs/bg` · `DELETE /api/prefs/bg` — özel arka plan görseli (streaming, `ETag`/`Range`, aktif içerik CSP)

### Notlar, Klasörler, Arama ve Bağlantılar
- `GET|HEAD /api/tree` — tüm kasa ağacı (`localeCompare('tr')`, `assets` gizli)
- `GET|HEAD /api/notes` — tüm `.md` notları düz liste
- `GET|HEAD /api/index?q=<opsiyonel>` — `[[` otomatik tamamlama indeksi (başlıklar + etiketler; Türkçe duyarsız)
- `GET|HEAD /api/search` — kasa geneli tam metin arama (`I↔ı↔i↔İ`)
- `GET|HEAD /api/backlinks` — nota gelen geri bağlantılar
- `GET|HEAD /api/note?path=...` — ham frontmatter dahil not içeriği (GET `activity.onNoteOpened` kaydeder)
- `POST /api/note` — yeni not oluştur (`201`)
- `PUT /api/note` — atomik kayıt (`baseMtime` → `409 mtime_conflict`)
- `DELETE /api/note?path=...` — `.trash/` içine taşı (`trash-meta.json` + çizim koruma)
- `POST /api/rename` — not yeniden adlandırma + wikilink/canvas/ink/prefs güncelleme
- `POST /api/folder` · `DELETE /api/folder` · `POST /api/folder/rename` — klasör oluşturma, çöpe taşıma, yeniden adlandırma
- `POST /api/move` — not/klasör taşıma + referans güncelleme
- `GET|HEAD /api/trash` · `DELETE /api/trash` · `POST /api/trash/restore` — çöp listeleme, boşaltma ve orijinal konuma/çizimlerle geri yükleme

### Ekler ve Ses Laboratuvarı
- `POST /api/upload?name=...(&dedupe=1)` — streaming ham bayt yükleme (`25 MB` sınır; `dedupe=1` SHA-256 eşleşmesinde `200`)
- `GET|HEAD /api/assets` — `vault/assets/` listesi
- `GET|HEAD /api/assets/<name>` · `PUT /api/assets/<name>` · `DELETE /api/assets/<name>` — `ETag`/`304`/`Range`, CSP + RFC 5987, çöpe taşıma
- `GET|HEAD /api/audio` · `POST /api/audio` · `DELETE /api/audio?path=...` — ses kayıt listesi, streaming yükleme ve çöpe taşıma
- `GET|HEAD /api/audio/file` — `Range` (`206`) destekli ses servisi

### Tuval, Grafik, Çizim ve Günlük
- `GET|HEAD /api/canvas` · `POST /api/canvas` · `PUT /api/canvas` (`baseMtime`) · `DELETE /api/canvas` · `POST /api/canvas/rename` — JSON Canvas v1.0 CRUD
- `GET|HEAD /api/graph` — vault wikilink bağlantı grafiği
- `GET|HEAD /api/ink` · `PUT /api/ink` (`baseMtime`) · `DELETE /api/ink` — not üstü vektör çizim katmanı
- `GET|HEAD /api/journal` — salt-okunur günlük bilgisi (`archivePastJournals` çalışmaz)
- `POST /api/journal/today` — bugünün günlüğünü aç/oluştur (yazma ucu arşivlemeyi tetikler)
- `GET|HEAD /api/journal/tomorrow` · `POST /api/journal/tomorrow` · `PATCH /api/journal/tomorrow` · `DELETE /api/journal/tomorrow` — yarına bırakılan görev/notlar (yoksa `404`)

### İçgörü, Görevler, Denetçi ve Sürüm Geçmişi (`lib/vault-insights.js`)
- `GET|HEAD /api/activity?days=90` — aktivite ısı haritası ve yazma serisi özeti
- `GET|HEAD /api/todos?includePrivate=0&includeDone=0` — kasa geneli görev listesi
- `POST /api/todos/toggle` — belirtilen nottaki görev satırını işaretleyip SSE yayınlar
- `GET|HEAD /api/audit` — kırık wikilink, yetim not, kullanılmayan ek ve SHA-256 kopya raporu
- `GET|HEAD /api/history?path=...(&id=...)` — not sürüm listesi veya tek snapshot okuma
- `POST /api/history/restore` — seçili snapshot'ı geri yükler

### Hibrit Kartlar (`FSRS-6` + `Kokoro-82M` / Yerleşik Depo) (`lib/flashcard-bridge.js`, `lib/flashcard-local.js`)
- `GET|HEAD /api/flashcard/status` — etkin motor modu (`http` / `cli` / `local`), sağlık, ses listesi ve `browserTtsFallback`
- `GET|HEAD /api/flashcard/summary` — günlük tekrar/yeni/kalan özeti
- `GET|HEAD /api/flashcard/next` — sıradaki kart + FSRS aralık önizlemeleri (`allowExtraNew`)
- `POST /api/flashcard/review` — kart değerlendirme (`cardId`, `rating`, `durationMs`)
- `GET|HEAD /api/flashcard/decks` — deste listesi ve kart sayıları
- `GET|HEAD /api/flashcard/cards` — kart listeleme & Türkçe arama (`status`, `cardType`, `deck`, `q`, `limit`)
- `POST /api/flashcard/card` — yeni kart oluşturma (`201`, harici modda isteğe bağlı Kokoro sentezi)
- `GET|HEAD|PATCH|PUT|DELETE /api/flashcard/card/:id` — tekil kart okuma, düzenleme ve kalıcı silme
- `POST /api/flashcard/card/:id/status` — kart durum geçişi (`active` / `suspended` / `inbox` / `archived`)
- `POST /api/flashcard/tts` — yerel `Kokoro-82M` ses sentezi (yerleşik modda `503 kokoro_unavailable`, istemci `Web Speech API` yedeğine düşer)
- `GET|HEAD /api/flashcard/digest?days=7` — haftalık özet
- `GET|HEAD /api/flashcard/media/<audio|images>/<file>` — `Range`/`ETag` destekli medya servisi (`private, max-age=3600`)

### Dış Meta Önizleme
- `GET|HEAD /api/youtube?url=...` — YouTube oEmbed (`400 invalid_url`, ağ hatasında `502 oembed_failed` + thumbnail fallback)
- `GET|HEAD /api/link-preview?url=...` — Open Graph / Twitter Card / HTML meta (erişim hatasında güvenli alan adı fallback)

### Statik & Fallback
- Bilinmeyen `/api/*` → `404` JSON.
- `GET|HEAD /` ve diğer statik yollar → `public/` (`realpathSync` hapsi, `ETag`/`304`/`Range`, `Cache-Control: no-store`).

## Frontend Modül Sözleşmesi ve Yeni Yetenekler

- **`public/modules/study-lab.js`:** `createKokoroPlayer`, `createFlashcardSenderModal`, `createFsrsWarmupDrawer` (`origin_error` ve `image_vocab` ön yüz kuralları korunur), `enhanceAudioCard` (A–B döngü, 4/8/12 tur, nefes süresi, lazy waveform, geçici gölgeleme A/B), `attachDictationShortcuts` (`Alt+Space/←/→/↓`), `createBlockTimer`, `createWorksheetBar`, `createDictationDiffModal`, saf yardımcılar (`computeWordDiff`, `extractMinutesFromHeading`, `formatTimer`, `parseErrorCorrection`, `inferCardDefaults`).
- **`public/database.js`:** `normalizeDbData` (`views.activeView`, `filters`, `filterMode`, `sort`, eski tekil `views.filter` göçü), `databaseToCsv`/`parseCsvRows` (UTF-8 BOM, `;` ayırıcı, tırnaklı çok satırlı hücreler), `parseNum` (Türkçe/ABD binlik & para birimi), `computePerformanceMetrics` (net PnL, winRate, profitFactor, avgWin/avgLoss, maxDrawdown, equity SVG).
- **`public/canvas.js`:** `canvasToMarkdown` (topolojik sıralama, döngü koruması, grup bölümü, `file`/`link` düğümleri, `javascript:` engeli), `createCanvasEditor` (link kartı, `edge.color`, `fromEnd`/`toEnd`, özel hex, marquee çoklu seçim, `Ctrl+D`, Markdown kart önizleme), `createGraphModal`.
- **`public/modules/math-highlight.js`:** `splitInlineMath`/`hasInlineMath` (para birimi duyarlı `$...$` / `$$...$$`), `latexToMathMLString`/`renderLatexToMathML` (XSS-güvenli saf MathML), `tokenizeCode`/`renderHighlightedCode` (`tokens.map(t => t.value).join("") === code` roundtrip değişmezi).
- **`public/modules/youtube-player.js`:** `parseYouTubeTime` (`?t=`, `&start=`, `#t=`, `1h2m3s`), `formatTimestamp`, `createMiniYouTubePlayer` (`youtube-nocookie.com` iframe, `Alt+T` zaman damgalı ekleme).
- **`public/modules/workspace-panels.js`:** `computeLineDiff`, `createActivityModal`, `createTodosDrawer`, `createAuditModal`, `createHistoryModal`, `createSplitPane`, `createWikiHoverPreview`.

## Test ve Doğrulama Sözleşmesi

```bash
npm test                  # test:api && test:markdown && test:modules
```

- `test-api.mjs` (`53` entegrasyon testi): CRUD, `baseMtime` `409`, CSRF/Host/RFC 5987, `ETag`/`304`, `Range` `206`, streaming `413`, `VaultIndex`, günlük/yarına bırak, aktivite, görevler, denetçi & SHA-256 `dedupe=1`, sürüm geçmişi, `trash-meta.json`/`ink-trash`, global `features` modül tercihleri, mock ve yerleşik yerel (`forceLocal`) hibrit Flashcard köprüsü.
- `public/markdown.test.mjs` (`42` test): blok/satır içi/tablo/callout/details/frontmatter/code fence roundtrip.
- `test-modules.mjs` (`25` test): `link-preview` SSRF/fallback, `markdown-shared`/`lib/markdown` Türkçe hizalama & Setext H2, `database` (`parseNum`, CSV roundtrip, performans metrikleri, `normalizeDbData`), `drawing` (`simplifyPointsRDP`), `study-lab` (`computeWordDiff`, zamanlayıcı, hata/kart çıkarımı), `canvas` (`canvasToMarkdown`), `math-highlight` (para birimi ayrımı, MathML XSS kaçışı, `tokenizeCode` roundtrip), `youtube-player` (`parseYouTubeTime`, `formatTimestamp`), `workspace-panels` (`computeLineDiff`), `features` (16 modül kataloğu, `normalizeFeatures`, hazır profiller ve `detectActivePreset`), `flashcard-local` (`scheduleFsrs`, `buildRatingPreviews`, yerel kasa CRUD/Türkçe arama/tekrar/digest).
