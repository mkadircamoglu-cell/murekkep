# Mürekkep — Mimari ve Entegrasyon Sözleşmesi

Mürekkep, notları doğrudan `./vault/` içinde standart Markdown dosyaları olarak tutan,
Obsidian ile aynı klasörü açınca bağlantıları ve ekleri çalışan, Notion benzeri hafif bir
not uygulamasıdır. Build aracı yoktur: saf HTML/CSS/JS + bağımlılıksız Node.js sunucusu.

- Node.js >= 18 (fetch/AbortSignal.timeout kullanılabilir). Mevcut ortam: Node 20.
- npm bağımlılığı YOK. `npm install` gerekmez.
- Veri dizini varsayılan: `./vault/` (env `VAULT_DIR` ile değiştirilebilir).
- Sunucu varsayılan: `http://127.0.0.1:3000` (env `PORT`, `HOST`).
- Tüm API JSON yanıtları `{ "ok": true, ... }` veya `{ "ok": false, "error": "...", "code": "..." }`.
- Hata HTTP kodları: 400 doğrulama, 404 bulunamadı, 409 çakışma, 413 çok büyük, 500 sunucu, 502 dış servis.

## Dosya sahipliği (paralel çalışma sınırları)

| Alan | Sahip | Dosyalar |
|---|---|---|
| Backend & vault motoru | Backend ajanı | `server.js`, `lib/**`, `package.json`, `test-api.mjs`, `vault/**` |
| Frontend | Frontend ajanı | `public/**` |
| Mimari / denetim / Entegrasyon | Ana ajan | `ARCHITECTURE.md`, `README.md` |

Hiçbir ajan diğerinin dosyalarını değiştirmez. `public/**` dışında frontend dosyası yoktur.

## Veri yapısı ve Obsidian uyumluluğu

- Notlar: `vault/<Klasör>/<Not Adı>.md`. Alt klasörler desteklenir.
- Ekler: `vault/assets/<dosya>`. Yükleme adları güvenli hale getirilir, çakışmada ` (2)` soneki alır.
- Görseller not içine Obsidian uyumlu `![[dosya.png]]` olarak gömülür.
- Görsel olmayan ekler kök notlarda `[dosya.pdf](./assets/dosya.pdf)`, alt klasördeki notlarda
  `[dosya.pdf](../assets/dosya.pdf)` olarak bağlanır. Boşluk ve parantezler yüzde-kodlanır;
  böylece bağlantı her klasör derinliğinde ve standart Markdown ayrıştırıcılarında çalışır.
- Not bağlantıları `[[Not Adı]]`, `[[Not Adı#Başlık]]`, `[[Not Adı|Görünen]]` biçiminde
  **ham Markdown kaynağında** korunur. Frontend bunları chip olarak gösterebilir ama
  kaydederken biçimi bozmaz. `[[#Başlık]]` aynı notun başlığına gider.
- YAML frontmatter opsiyoneldir; uygulama oluşturduğu notlara şu biçimi yazar:
  ```
  ---
  title: "Not Başlığı"
  created: 2026-12-13T12:00:00.000Z
  updated: 2026-12-13T12:00:00.000Z
  ---
  ```
  Frontmatter kullanıcıya ait veridir: okuma/yazmada korunur, editörde gövde olarak gösterilmez.
- YouTube videoları `.md` içine `[Video Başlığı](https://www.youtube.com/watch?v=...)` olarak
  yazılır. Obsidian'da normal, temiz bir bağlantı görünür. Uygulamada link kartı olarak render edilir.
- Başlık çözümleme sırası: frontmatter `title` → ilk `# ` başlığı → dosya adı (`.md` olmadan).
- `.trash/` (silinen notlar), `.obsidian/` ve gizli (`.`) klasör/dosyalar ağaçta gösterilmez.
- Silme işlemi dosyayı yok etmez; `vault/.trash/<zaman>-<ad>.md` konumuna taşır.

## Backend API sözleşmesi

### `GET /api/health`
`200 { ok:true, name:"murekkep", vault:"<mutlak yol>", notes:<sayı>, time:<ISO> }`

### `GET /api/tree`
Tüm not ağacı (tam ağaç, lazy load yok).
```json
{ "ok": true, "tree": [
  { "type":"folder", "name":"Projeler", "path":"Projeler", "children":[
    { "type":"note", "name":"Fikirler.md", "title":"Fikirler", "path":"Projeler/Fikirler.md", "mtime":1730000000000, "updatedAt":"..." }
  ]},
  { "type":"note", "name":"Hoş geldin.md", "title":"Hoş geldin", "path":"Hoş geldin.md", "mtime":1730000000000, "updatedAt":"..." }
]}
```
Sıralama: klasörler önce, sonra notlar; her ikisi de `localeCompare('tr')` ile alfabetik.
`assets` klasörü ağaçta yoktur. Boş klasörler de listelenebilir.

### `GET /api/notes`
`200 { ok:true, notes:[{ path, title, mtime, updatedAt, size }] }` — tüm `.md` dosyaları düz liste.

### `GET /api/index?q=<opsiyonel>`
`[[` otomatik tamamlama indeksi. `q` verilirse başlık ve başlık metinlerinde
Türkçe-duyarsız (örn. `i` ↔ `İ`, `ı` ↔ `I`) arama yapar.
```json
{ "ok":true, "notes":[
  { "path":"Projeler/Fikirler.md", "title":"Fikirler",
    "headings":[{"text":"Toplantı Notları","level":1},{"text":"Kararlar","level":2}] }
], "tags":["proje","fikir"] }
```
Başlıklar code fence içinden çıkarılmaz. `#etiket` biçimli etiketler `tags` içinde benzersiz döner.

### `GET /api/note?path=<urlencoded path>`
`200 { ok:true, note:{ path, title, content, mtime, size } }`
`content` **frontmatter dahil tam ham Markdown**'dır (kayıpsız roundtrip için).
Yol `assets/` veya `.trash/` olamaz; `..`, mutlak yol, null byte reddedilir. Sadece `.md`.

### `POST /api/note`
Body: `{ "title"?: string, "folder"?: string, "content"?: string }`
- `title` yoksa `"Adsız not"`.
- Dosya adı başlıktan üretilir: Türkçe karakterler korunur; `<>:"/\\|?*#^[]` ve kontrol
  karakterleri temizlenir; baş/son boşluk ve nokta kırpılır; en fazla 80 karakter.
  Boş kalırsa `Adsız not`. Aynı adda dosya varsa ` (2)`, ` (3)`… soneki.
- `folder` güvenli bir göreli klasör yoludur (alt klasörler oluşturulur). Yoksa kök.
- `content` verilmezse frontmatter'lı iskelet oluşturulur. Verilirse frontmatter yoksa
  başlık/tarih frontmatter'ı eklenir; varsa korunur.
- `201 { ok:true, note:{ path, title, content, mtime, size } }`

### `PUT /api/note`
Body: `{ "path": string, "content": string }`
- Dosya **birebir** bu içerikle atomik yazılır (önce `.tmp`, sonra rename).
- `content` frontmatter + gövde tam metindir. Sunucu içeriği yeniden biçimlendirmez.
- `200 { ok:true, note:{ path, title, content, mtime, size } }`
- Yoksa 404. 5 MB üzeri 413.

### `DELETE /api/note?path=<urlencoded path>`
Dosyayı `vault/.trash/YYYYMMDD-HHmmss-<ad>.md` konumuna taşır.
`200 { ok:true, trashed:true, path, trashPath }`

### `POST /api/rename`
Body: `{ "path": string, "title": string }`
- Aynı klasörde dosyayı yeni başlığa göre yeniden adlandırır (çakışmada sonek).
- Frontmatter'daki `title` alanını günceller (yoksa ekler), diğer frontmatter'ı korur.
- Vault'taki tüm `.md` dosyalarında eski dosya adına/frontmatter başlığına giden
  `[[Eski Ad]]`, `[[Eski Ad#Başlık]]`, `[[Eski Ad|Etiket]]` bağlantılarını yeni adla değiştirir.
  Kendine giden bağlantılar da yeniden yüklenen içerikte güncellenir. Kod blokları ve
  satır içi kod aralıkları atlanır; hedef eşleşmesi tam addır (`[[Notlar]]` etkilenmez).
- `200 { ok:true, oldPath, note:{...}, updatedLinks:<sayı> }`

### `POST /api/upload?name=<urlencoded dosya adı>`
Gövde **ham dosya baytları**dır (`Content-Type: application/octet-stream` veya dosyanın türü).
Multipart parse edilmez. Frontend `fetch(url, { method:'POST', body:file })` kullanır.
- Ad sanitize edilir, `vault/assets/` içine yazılır, çakışmada sonek.
- 25 MB sınırı; 413 döner.
- `201 { ok:true, asset:{ name, path:"assets/x.png", url:"/api/assets/x.png", isImage:true,
  size, mtime, markdown:"![[x.png]]", wikilink:"![[x.png]]" } }`
  Görsel olmayan dosyada `markdown` alanı kök nota göre
  `[dosya.pdf](./assets/dosya%20adi.pdf)` biçimindedir; frontend alt klasörlerde
  `../assets/...` üretir.
- Görsel türleri: png, jpg/jpeg, gif, webp, avif, svg, bmp, ico. (SVG güvenli servis edilmeli.)
- HTML/JS gibi aktif içerikler yüklenebilir ama indirme olarak servis edilir.

### `GET /api/assets`
`200 { ok:true, assets:[{ name, path, url, isImage, size, mtime }] }`

### `GET /api/assets/<urlencoded name>`
Baytları döner. `Content-Type` uzantıdan; `X-Content-Type-Options: nosniff`.
HTML/SVG gibi aktif türlerde `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'`
ve mümkünse `Content-Disposition: attachment` kullan (görsel gösterimi bozmadan güvenlik).
Yol traversal reddedilir. Sadece `vault/assets` kökü.

### `GET /api/youtube?url=<urlencoded YouTube URL>`
Desteklenen: `youtube.com/watch?v=`, `youtu.be/<id>`, `youtube.com/shorts/<id>`,
`youtube.com/embed/<id>`, `m.youtube.com`, `music.youtube.com`.
- Geçersiz URL: `400 { ok:false, code:"invalid_url", error:"..." }`
- Başarılı: `200 { ok:true, video:{ url, videoId, title, authorName, authorUrl, thumbnail } }`
  - `https://www.youtube.com/oembed?url=<encoded>&format=json` çağrılır.
  - 6 saniye timeout, açıklayıcı `User-Agent`.
  - `thumbnail` oEmbed'deki `thumbnail_url`; yoksa `https://i.ytimg.com/vi/<id>/hqdefault.jpg`.
- oEmbed başarısız/ağ hatası: `502 { ok:false, code:"oembed_failed", fallback:true, error:"...",
  video:{ url, videoId, title:null, authorName:null, authorUrl:null,
  thumbnail:"https://i.ytimg.com/vi/<id>/hqdefault.jpg" } }`
  Frontend bu durumda bile videoId/thumbnail ile çalışan kart göstermeli, kart başlığına
  "YouTube videosu" yazmalı ve kullanıcıya sessiz/zarif bir uyarı vermelidir.

### `GET /api/link-preview?url=<urlencoded HTTP(S) URL>`
Genel web bağlantıları için Open Graph, Twitter Card ve HTML başlık/açıklama metaverisini
getirir. Yanıt: `{ "ok":true, "preview":{ "url", "title", "description", "siteName", "image", "icon" } }`.
- Yalnızca standart HTTP/HTTPS portları kabul edilir; kimlik bilgisi içeren URL'ler,
  localhost, özel/yerel IP'ler ve bunlara yönlendiren sayfalar reddedilir.
- DNS adresi istek öncesi doğrulanır ve bağlantıda sabitlenir. En fazla dört yönlendirme,
  6,5 saniye ve 1 MB HTML sınırı vardır. HTML olmayan veya erişilemeyen sayfalarda
  alan adıyla basit bir kart yanıtı döner.
- Önizleme görseli site tarafından uzaktan sunulur; Markdown satırı standart bağlantı
  olarak korunur. YouTube video URL'leri özel `/api/youtube` akışını kullanır.

### Diğer
- Bilinmeyen `/api/*`: 404 JSON.
- Mutasyonlarda (`POST/PUT/DELETE /api/note`, `/api/rename`, `/api/upload`) `Origin` varsa
  istek Host'u ile aynı origin olmalı; yabancı origin 403. JSON gövdelerde
  `application/json` zorunlu, upload'ta multipart reddedilir.
- Not/klasör/asset yollarında `..`, mutlak yol, null byte ve gizli segment reddedilir.
  Var olan dosyalarda `realpath` vault kökü içinde olmalı; symlink ile dışarı çıkılamaz.
  Temizleme sonrası `assets` olan klasör adları da reddedilir (ek klasörüne not yazılamaz).
- Statik: `GET /` → `public/index.html`; `/style.css`, `/app.js` vb. `public/` içinden.
- Statik yollarda traversal koruması, doğru MIME, `Cache-Control: no-store` (geliştirme).
- Aynı sunucu, `GET /favicon.ico` 204 veya `public/favicon.svg` dönebilir.
- İlk açılışta vault boşsa `vault/Hoş geldin.md` ve `vault/assets/` oluşturulur. Hoş geldin
  notu gerçek özellikleri anlatan, Obsidian'da saf Markdown kalan örnek içerik taşır.
- `server.js`, `require.main === module` ise dinler; ayrıca test için
  `createApp({ vaultDir })` / `startServer({ port, host, vaultDir })` export eder.
- `package.json`: `{ "name":"murekkep", "private":true, "version":"1.0.0",
  "scripts":{ "start":"node server.js", "test":"npm run test:api && npm run test:markdown",
  "test:api":"node test-api.mjs", "test:markdown":"node --test public/markdown.test.mjs" } }`,
  dependencies yok. `public/package.json` yalnızca Node'a ESM türünü bildirir.
- `npm test` gerçek `vault/` dizinine dokunmamalı; geçici dizin + rastgele port kullanmalı.
  Kapsam: 30 backend entegrasyonu + 30 Markdown roundtrip testi.

## Frontend sözleşmesi

Dosyalar: `public/index.html`, `public/style.css`, `public/app.js` (gerekirse `public/editor.js`,
`public/markdown.js`; build yok, `<script type="module">` serbest). Harici JS kütüphanesi yok.

### Zorunlu fetch çağrıları (backend ile birebir)
- `GET /api/tree`
- `GET /api/note?path=<encodeURIComponent(path)>`
- `POST /api/note` — JSON `{ title }` (gerekirse `{ title, folder }`)
- `PUT /api/note` — JSON `{ path, content }`
- `DELETE /api/note?path=<encodeURIComponent(path)>`
- `POST /api/rename` — JSON `{ path, title }`
- `GET /api/index?q=<encodeURIComponent(q)>`
- `POST /api/upload?name=<encodeURIComponent(file.name)>` — ham `file` gövdesi
- `GET /api/assets`
- `GET /api/youtube?url=<encodeURIComponent(url)>`
- `GET /api/link-preview?url=<encodeURIComponent(url)>`
- Görsel/ek gösterimi: `GET /api/assets/<encodeURIComponent(name)>`
Başka endpoint uydurulmaz.

### Ekran yapısı
- Sol kenar çubuğu (≈280px): marka, arama, `+ Yeni Not`, klasör/dosya ağacı, alt bilgi
  (vault yerel). Ağaçta klasörler açılır/kapanır; aktif not kiremit iz ile işaretli.
- Üst çubuk: breadcrumb + kayıt durumu + görünüm anahtarı (Zengin / Markdown kaynağı).
- Orta: krem kâğıt sayfa, maks ≈720px okuma genişliği. Büyük Fraunces başlık input'u,
  tarih/kelime sayısı/yol metadata satırı, blok editör. Sağda ince "İçindekiler" rayı
  geniş ekranlarda opsiyonel.
- Boş durum: gerçek, sıcak bir karşılama; sahte istatistik yok. Örnek not CTA'sı.
- Mobil: sidebar drawer, tek sütun, yatay scroll yok (375/768/1024/1440 test).
  Kapalı drawer `visibility:hidden` ile odak/erişilebilirlik ağacından çıkar.

### Editör (Notion benzeri, Markdown kaynaklı)
- Blok tipleri: paragraf, H1/H2/H3/H4–H6, yapılacak, madde, numaralı liste, alıntı,
  kod bloğu, ayırıcı, görsel, dosya, YouTube kartı.
- Her blok için ham Markdown saklanır; kaydetme **Obsidian uyumlu** üretir:
  `#`…`######`, `- [ ]`, `- [x]`, `-`, `1.`, `>`, ``` fenced code ``` (info string dahil), `---`,
  `![[x.png]]`, `![[x.png|300]]`, `[x.pdf](../assets/x.pdf)`, `[[Not]]`, `[[Not#Başlık]]`,
  `[Başlık](https://...)`. Satır içi `![alt](...)` ve standart dosya bağlantıları etiketiyle korunur.
- Frontmatter editörde gizlenir ama `content` içinde korunur; boş frontmatter, BOM ve `...`
  kapanışı backend ile aynı kurallarla tanınır.
- Liste bloklarında orijinal boş satır/grup bilgisi korunur; farklı liste türleri arasına
  gereksiz boş satır eklenmez. `Enter` girintiyi kopyalar; `Tab`/`Shift+Tab` girintiler.
- Zengin editörün birebir temsil edemediği kaçışlı Markdown, girintili kod blokları ve
  tembel alıntı devamları otomatik olarak kaynak modunda açılır; kullanıcı açıkça
  "Zengin" görünümüne geçebilir.
- `/` yazınca caret yanında hızlı blok menüsü: Başlık 1/2/3, Yapılacaklar, Madde,
  Numara, Alıntı, Kod, Görsel/Dosya, YouTube, Ayırıcı. Ok tuşları + Enter + Escape.
- `[[` yazınca caret yanında otomatik tamamlama: tam `/api/index` bir kez alınır,
  notlar ve başlıklar yerelde Türkçe-duyarsız filtrelenir; ok tuşları + Enter + Escape.
  Seçim `[[Not]]` veya `[[Not#Başlık]]` ekler; not adı eşleşmese de başlık eşleşmesi
  önerilir. `#` içeren sorgu yalnızca nitelenen notun başlıklarını gösterir;
  başlıktaki ek `#` karakterleri sorguyu kesmez. Başlık hedefi `**`/`` ` `` gibi
  satır içi işaretlerden (alias içindekiler dahil) arındırılır. Aynı dosya adı birden
  fazlaysa veya sorguda klasör varsa hedef tam yoldur; görünümde chip olur, kaynakta ham kalır.
- Yazma kısayolları: `# ` → H1 vb., `- ` → madde, `[] ` / `- [ ] ` → todo, ``` ``` ``` → kod.
- Inline: `**kalın**`, `*italik*`, `` `kod` ``, `[metin](url)`, wikilink chip.
  Desteklenmeyen Markdown asla sessizce silinmez; "Markdown kaynağı" görünümünde
  birebir düzenlenebilir (kaçış yolu).
- Otomatik kayıt: 700 ms debounce + Ctrl/Cmd+S. Durum: Kaydediliyor… / Kaydedildi / Hata.
  Kayıt sırasında içerik değişirse son hali tekrar kaydedilir (kuyruk).
- Başlık değişince blur'da `POST /api/rename` çağrılır; dönen yeni yol ve ağaç güncellenir.
  Rename'den önce bekleyen kayıt zorunlu olarak flush edilir; kayıt başarısızsa rename
  yapılmaz ve editördeki içerik korunur. Rename sırasında yazılan içerik kaybolmaz;
  eski ada giden kendine linkler tam hedef eşleşmesiyle yeni ada taşınır. Fenced ve
  satır içi kod (tek/çok backtick, çok satırlı ve kaçışlı backtick örnekleri)
  içindeki linkler değiştirilmez; info string'li bir ` ```js ` satırı veya backtick
  içeren info string'i fence sayılmaz. Kod içeren alias/başlık taşıyan wikilinkler
  bütün olarak güncellenir; Türkçe `I/İ` kimliği korunur. Kod bloğunun dili değişirken
  info string'deki diğer nitelikler (örn. `title="x"`) korunur.
- URL biçimi `#/not/<urlencoded path>`; sayfa yenileme ve doğrudan bağlantı aynı notu açar.

### YouTube
- Editöre YouTube URL'si yapıştırılınca algılanır; hemen `[YouTube videosu](url)` linki ve
  loading kartı eklenir; `/api/youtube` yanıtı gelince başlık, kanal ve thumbnail güncellenir.
  Markdown satırı son haliyle `[Video Başlığı](url)` olur. Kart tıklanınca yeni sekmede açılır.
- API 502/fallback dönerse kart yine görünür: videoId'den thumbnail, "YouTube videosu"
  başlığı, nazik "Başlık alınamadı" uyarısı; URL kullanılabilir kalır.
- Ağ isteği sürerken kullanıcı editöre devam edebilir; geç gelen yanıt yanlış bloğa yazılmaz
  (blok kimliği ile eşleştir).
- Not yüklenirken mevcut YouTube linkleri oEmbed çağrısı yapmadan, videoId'den thumbnail ve
  link metninden başlıkla kart olarak render edilir.
- Genel HTTP(S) URL'si tek başına yapıştırılınca, veya tek satırlık standart Markdown
  bağlantısı açılınca web kartı gösterilir. Başlık/açıklama/görsel sunucu tarafında alınır;
  dosyada ham URL ya da `[etiket](url)` biçimi korunur. Önizleme isteği hata verse de
  bağlantı kartı tıklanabilir kalır.

### Dosya ekleme
- Drag & drop + dosya seçici. Her dosya `POST /api/upload?name=...` ile yüklenir.
- Görsel → `![[ad.png]]`, diğer → `[ad.pdf](./assets/ad.pdf)` bloğu eklenir.
- Görsel kartı `src="/api/assets/<encoded>"`, `alt`, yükleme durumu ve hata durumu içerir.
- Yükleme sırasında sürükleme overlay'i; çoklu dosyada sıralı/paralel yükleme, tek tek hata.

### Diğer UI davranışları
- Silme: onay modalı; başarıda ağaçtan kaldır, boş duruma dön.
- Notlar arası geçişte kaydedilmemiş değişiklik kaybolmaz (önce flush).
- Wikilink chip tıklaması hedef notu açar; `[[#Başlık]]` aynı notta kaydırır; hedef
  yoksa önce ağaç tazelenir, hâlâ yoksa oluşturma önerisi gösterilir. Niteliksiz
  hedef yalnızca tam dosya adıyla eşleşir (suffix değil); klasörlü hedefte `/`
  sınırı aranır ve aynı adlı notlarda (frontmatter başlığı dahil) en sığ yol tercih
  edilir. Biçimli başlıklar düz metinle karşılaştırılır.
- Arama alanı ağaçta başlık+yol filtreler; boşsa tüm ağaç.
- Slash komutu öncesindeki metin korunur; medya/YouTube/ayırıcı yeni blok olarak eklenir.
  Menü açıkken başka bloğa geçilirse menü kapanır; eski menü klavyeyi ele geçirmez.
- Klavye: Ctrl/Cmd+S, Ctrl/Cmd+K arama, Escape popover/modal kapatır.
- XSS: tüm kullanıcı içeriği `textContent`/güvenli DOM ile; `innerHTML`'e ham not basılmaz.
  `javascript:` URL'leri reddedilir. Görsel URL'leri yalnız `/api/assets/` veya http(s).
- `prefers-reduced-motion` desteklenir. Butonlar ≥ 44px hedef, görünür `:focus-visible`.
- Türkçe arayüz. Tarih `Intl.DateTimeFormat('tr-TR')`.

### Tasarım yönü (bağlayıcı)
- **Yön:** Sıcak editoryal arşiv + hassas yazılım kromu. Krem kâğıt, mürekkep, tek kiremit vurgu.
- **Referans:** Kinfolk/Monocle editoryal ızgarası, Notion'ın sakin çalışma alanı, MIT Press kitap içi.
- **Font:** Fraunces (display, `opsz`), Public Sans (gövde/UI), IBM Plex Mono (meta/yol/kısayol).
  Google Fonts linki + güçlü serif/sans fallback. Türkçe karakterler kontrol edilir.
- **Palet (OKLCH):** paper `oklch(96.5% .014 78)`, surface `oklch(99% .006 78)`,
  ink `oklch(22% .018 60)`, ink-2 `oklch(45% .018 60)`, line `oklch(87% .012 75)`,
  accent `oklch(56% .15 35)`, accent-soft `oklch(91% .035 40)`.
  Vurgu yalnızca: yeni not CTA, aktif not izi, `::selection`, odak alt çizgisi.
- **Grain:** canvas üzerinde çok hafif SVG film grain (`opacity ≈ .035`), tüm uygulamada değil.
- **Gölge:** popover/menü için 3-4 katmanlı, sıcak mürekkep tonlu gölge. Yuvarlaklık ölçülü
  (küçük radyus; kart yağmuru yok, ayırıcılar 1px hairline).
- **Hatırlanacak an (tek):** not açılırken başlığın maskeli yükselişi + kenar metadata rayı.
  Diğer hareketler 150–250 ms `cubic-bezier(.16,1,.3,1)`.
- **Kaçın:** mor-indigo, gradient text, cam kart, emoji ikon, üç eşit özellik kartı,
  her yerde `rounded-2xl`, `Inter`/`system-ui` tek başına, sahte içerik/testimonial.
- İkonlar tek inline SVG seti (Lucide benzeri, `stroke-width:1.5`, 24×24 viewBox), emoji yok.

## Denetim kontrol listesi

- [ ] Frontend'deki her `fetch` yolu yukarıdaki sözleşmeyle birebir; yanıt alanları doğru.
- [ ] `npm test` geçiyor; test geçici vault kullanıyor.
- [ ] Oluşturulan notta frontmatter geçerli YAML; Obsidian açınca başlık/bağlantı bozulmuyor.
- [ ] `[[Not]]` ve `[[Not#Başlık]]` kaynağa ham yazılıyor; render chip'i kaynağı bozmuyor.
- [ ] Upload görseli `![[dosya]]` olarak, PDF `[dosya](./assets/dosya.pdf)` olarak yazılıyor.
- [ ] YouTube oEmbed: geçersiz URL 400, ağ hatası 502 + fallback; frontend fallback kart gösteriyor.
- [ ] Path traversal, XSS ve `javascript:` URL korumaları var.
- [ ] 375/768/1024/1440 yatay scroll yok; mobil sidebar drawer çalışıyor.
- [ ] Türkçe karakterler fontlarda ve dosya adlarında doğru.
- [ ] Klavye erişimi: slash menü, wikilink menüsü, modal Escape, odak halkaları.
- [ ] Gerçek akış testi: not oluştur → yaz → kaydet → yeniden yükle → sil.
- [ ] YouTube canlı testi (ağ varsa) + kapalı ağ fallback testi.
