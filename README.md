# Mürekkep

Mürekkep, notlarını doğrudan diskte **standart Markdown** olarak tutan, Obsidian
uyumlu ve sıfır bağımlılıklı yerel not çalışma alanıdır. Notlarınız `vault/`
klasöründe düz `.md` dosyalarıdır; aynı klasörü Obsidian ile açtığınızda
bağlantılar, görseller, çizimler ve `.canvas` haritaları çalışmaya devam eder.

- **Sıfır npm bağımlılığı, sıfır build adımı:** Node.js >= 18 + saf ES Modules (`<script type="module">`).
- **Tam çevrimdışı çalışma:** Yerel `WOFF2` font paketi (`public/fonts/`: `Fraunces`, `Public Sans`, `IBM Plex Mono`, `Caveat` — `latin` ve `latin-ext`).
- **9 tema + özel arka plan:** `light`, `sepia` (açık) ve `dark`, `midnight`, `oled`, `forest`, `crimson`, `nord`, `amber` (koyu); sistem `prefers-color-scheme: dark` algılaması ve eksiksiz `@media print` desteği.
- **Obsidian uyumluluğu:** `[[Not]]`, `[[Not#Başlık]]`, `[[Not|Görünen]]`, `![[gorsel.png]]`, JSON Canvas v1.0 (`.canvas`), frontmatter ve klasör derinliğine göre göreceli ek bağlantıları.
- **Zengin blok editörü & kaynak modu:** Paragraf, H1–H6, madde/numaralı/yapılacak listeler, alıntı, callout, açılır bölüm (`<details>`), GFM tablo, kod bloğu (hafif söz dizimi vurgulama), MathML matematik (`$...$` / `$$...$$`, para birimi duyarlı), görsel/dosya, ses kaydı, YouTube ve web bağlantı kartları, gömülü veritabanı (`murekkep-db`).
- **Çalışma ve üretkenlik araçları:** Çoklu kasa değiştirici, **Özellikler ve Modüller (`Ctrl+,`)** kontrol merkezi (Sade Markdown / Genel Üretkenlik / Tam Donanım profilleri), Günlük & Yarına Not Bırak, Aktivite Günlüğü & Isı Haritası, Kasa Geneli Açık Görev Merkezi, Kasa Sağlık Denetçisi & SHA-256 tekilleştirme, Yerel Sürüm Geçmişi (20 snapshot), Çöp Kutusu orijinal konum & çizim koruma, Excalidraw benzeri vektör çizim tahtası ve not üstü mürekkep katmanı, Ses/Dikte/Chorusing laboratuvarı, Split-Pane referans okuyucu, Wikilink hover önizleme, yüzen mini YouTube oynatıcı ve Mürekkep ↔ Kartlar (`FSRS-6` + yerel `Kokoro-82M` TTS) köprüsü.
- **Tek kullanıcılık ve yerel:** Kimlik doğrulama katmanı yoktur; CSRF, DNS Rebinding, symlink hapsi ve SSRF korumaları yerleşiktir.

## Gereksinimler

- **Node.js 18 veya üzeri** (Node 20 ile geliştirildi ve test edildi).
- npm bağımlılığı yoktur; `npm install` gerekmez. Harici uygulama olmadan yerleşik `FSRS-6` kart motoru ve tarayıcı `Web Speech API` telaffuzu ile doğrudan çalışır.
- İsteğe bağlı: Harici Flashcard veritabanı (`flashcard.db`) ve yerel `Kokoro-82M` TTS ile ortak kullanım için `FLASHCARD_DIR` veya `FLASHCARD_URL`.

## Çalıştırma

```bash
cd murekkep
npm start
```

Tarayıcıda **http://127.0.0.1:3000** adresini açın. İlk açılışta `vault/`
klasörü ve örnek karşılama notu oluşturulur.

Masaüstü başlatma/durdurma betikleri (sağlık kontrolü, `xdg-open`, 5 MB log rotasyonu):

```bash
./scripts/launch-murekkep.sh            # başlatır ve tarayıcıda açar
NO_BROWSER=1 ./scripts/launch-murekkep.sh
./scripts/stop-murekkep.sh              # nazikçe durdurur (systemd / PID)
```

Ortam değişkenleri:

```bash
PORT=4000 npm start                       # farklı port (varsayılan: 3000)
HOST=0.0.0.0 PORT=4000 npm start          # yerel ağa aç (dikkatli kullanın)
VAULT_DIR=/yol/not-kasasi npm start       # farklı varsayılan kasa dizini
FLASHCARD_DIR=/yol/flashcard npm start    # yerel FSRS-6/Kokoro köprü dizini
FLASHCARD_URL=http://127.0.0.1:8765 npm start
```

> `HOST=0.0.0.0` uygulamayı yerel ağa açar. Kimlik doğrulama olmadığı için
> yalnızca güvendiğiniz ağlarda kullanın.

## Testler

```bash
npm test                  # test:api && test:markdown && test:modules
npm run test:api          # Backend entegrasyon & güvenlik testleri (test-api.mjs — 53 test)
npm run test:markdown     # Markdown roundtrip testleri (public/markdown.test.mjs — 42 test)
npm run test:modules      # Modül/birim testleri (test-modules.mjs — 25 test)
```

Testler geçici bir kasa dizini, izole rastgele port ve Flashcard köprüsü için
`mockTransport` kancası kullanır; gerçek `vault/`, `~/.config/murekkep/vaults.json`
ve yerel `flashcard` dizininizdeki dosyalarınıza dokunmaz.

## Çift Repolu GitHub Yedekleme (`scripts/backup.mjs`)

Uygulama kodu (`public`) ve kişisel kasa (`vault/`, kendi bağımsız `.git` deposuyla `private`) ayrı GitHub repolarında yedeklenir; `scripts/backup.mjs` çapraz repo koruması, sır/`#ozel` taraması ve public push öncesi otomatik `npm test` kapısı uygular:

```bash
npm run backup -- "kısa güncelleme açıklaması"   # kasa (private) + kod (public)
npm run backup:vault -- "günlük yedek"           # yalnızca kişisel kasa (private)
npm run backup:code -- "özellik açıklaması"      # test kapılı yalnızca kod (public)
npm run backup:status                            # iki reponun canlı durumu
```

## Klasör Yapısı

```text
.
├── server.js                      # HTTP sunucusu, tüm API rotaları, ETag/Range, güvenlik
├── lib/
│   ├── vault.js                   # Kasa CRUD, streaming upload, SHA-256 dedupe, çöp, rename, ink, günlük, canvas
│   ├── vaults.js                  # Çoklu kasa kaydı ve dizin gezgini (~/.config/murekkep/vaults.json)
│   ├── index-cache.js             # Artımlı bellek içi VaultIndex + fs.watch
│   ├── vault-insights.js          # Aktivite ısı haritası, açık görev merkezi, sağlık denetçisi, sürüm geçmişi
│   ├── activity.js                # Günlük yazma etkinliği ve seri (streak) kaydı
│   ├── flashcard-bridge.js        # Hibrit Kartlar köprüsü (harici HTTP/CLI + yerleşik FSRS-6 yedeği)
│   ├── flashcard-local.js         # Sıfır bağımlılıklı yerleşik FSRS-6 kart deposu (.murekkep/cards.json)
│   ├── markdown.js                # Frontmatter, başlık/etiket, Türkçe arama ve wikilink yeniden yazımı
│   ├── youtube.js                 # YouTube URL ayrıştırma + oEmbed istemcisi
│   ├── link-preview.js            # IP pinning, SSRF korumalı ve toplam süreli Open Graph önizleme
│   └── mime.js                    # İçerik türü ve güvenli servis yardımcıları
├── public/
│   ├── index.html                 # Uygulama kabuğu ve tek inline SVG ikon seti
│   ├── theme-boot.js              # İlk boyama öncesi tema, genişlik ve özel arka plan yükleyici
│   ├── style.css                  # 9 tema + duyarlı tasarım + @media print stil sistemi
│   ├── fonts/                     # Yerel çevrimdışı WOFF2 fontlar (Fraunces, Public Sans, IBM Plex Mono, Caveat)
│   ├── app.js                     # Ağaç, çoklu kasa, yönlendirme, kayıt kuyruğu, SSE, çakışma yönetimi
│   ├── editor.js                  # Blok editörü, slash/wiki menüleri, tablo, callout, details, kartlar
│   ├── markdown-shared.js         # Frontend ve backend ortak Türkçe katlama, frontmatter ve fence çekirdeği
│   ├── markdown.js                # Tarayıcı Markdown ayrıştırma/serileştirme
│   ├── database.js                # Gömülü murekkep-db (Tablo/Galeri/Kanban/Takvim, filtre/sıralama, CSV, Trading metrikleri)
│   ├── canvas.js                  # JSON Canvas v1.0 editörü, link kartları, Markdown önizleme, .md dışa aktarım, Graph View
│   ├── drawing.js                 # Excalidraw vektör çizim tahtası + not üstü mürekkep katmanı (RDP sadeleştirme)
│   ├── audio.js                   # Ses kaydı, mini kayıt hapı ve kayıtlı ses yönetimi
│   ├── pets.js                    # İsteğe bağlı piksel dostlar (dirty-frame + idle uyutma)
│   └── modules/
│       ├── api.js                 # API istemcisi, baseMtime, 409 çakışma ve keepalive yardımcıları
│       ├── features.js            # Özellikler ve Modüller (aç/kapat) kataloğu, hazır profiller ve modal (Ctrl+,)
│       ├── toast.js               # Bildirim yöneticisi
│       ├── a11y.js                # Focus Trap, ARIA sekme ok tuşları ve klavyeyle kenar çubuğu boyutlandırma
│       ├── study-lab.js           # Kokoro-82M, Fiş Yap, FSRS-6 ısınma, A–B chorusing, gölgeleme, dikte diff, çalışma şeridi
│       ├── math-highlight.js      # Sıfır bağımlılıklı LaTeX → MathML ve hafif kod vurgulama
│       ├── youtube-player.js      # Yüzen mini YouTube oynatıcı ve zaman damgası ekleme
│       └── workspace-panels.js    # Aktivite, Görevler, Denetçi, Sürüm Geçmişi/Diff, Split-Pane, Hover Önizleme
├── scripts/
│   ├── backup.mjs                 # Çift repolu GitHub yedekleme (private kasa + test kapılı public kod)
│   ├── launch-murekkep.sh         # Başlatıcı (sağlık kontrolü, xdg-open, log rotasyonu)
│   ├── stop-murekkep.sh           # Durdurucu
│   └── run-server.sh              # Sunucu sarmalayıcısı
├── test-api.mjs                   # Backend entegrasyon ve güvenlik testleri (53 test)
├── public/markdown.test.mjs       # Markdown roundtrip testleri (42 test)
├── test-modules.mjs               # Birim ve güvenlik testleri (25 test)
├── vault/                         # Varsayılan not kasası
├── ARCHITECTURE.md                # Mimari, güvenlik ve tam API sözleşmesi
└── README.md
```

## Öne Çıkan Özellikler

### Notlar, Günlük ve Çalışma Alanı
- **Çoklu Kasa (`/api/vaults*`):** Birden fazla yerel klasörü veya mevcut Obsidian kasasını kaydedip tek tıkla geçiş yapabilirsiniz.
- **Günlük & Yarına Not Bırak (`/api/journal*`):** Bugünün günlüğü, geçmiş günleri otomatik arşivleme (yalnızca yazma uçlarında), yarının sayfasına görev/not bırakma ve eksik görevleri aktarma.
- **Aktivite Günlüğü & Isı Haritası (`/api/activity`):** 30/90/180/365 günlük yazma yoğunluğu ısı haritası ve günlük seri (streak).
- **Tüm Açık Görevler (`/api/todos*`):** Kasa genelindeki `- [ ]` görevlerini tek çekmecede filtreleyip satır içi işaretleyebilirsiniz (`#özel` notlar isteğe bağlı).
- **Kasa Sağlık Denetçisi (`/api/audit`):** Kırık wikilink'ler, yetim notlar, kullanılmayan ekler ve birebir kopya dosyalar (SHA-256). Yüklemelerde `?dedupe=1` ile otomatik tekilleştirme.
- **Yerel Sürüm Geçmişi (`/api/history*`):** Not başına son 20 anlık görüntü (`#özel` notlar hariç), satır bazlı diff ve tek tıkla geri yükleme.
- **Çöp Kutusu (`/api/trash*`):** Silinen notlar, klasörler, ekler ve ses kayıtları `.trash/` altında `trash-meta.json` ve `ink-trash/` ile birlikte saklanır; orijinal alt klasöre ve çizimleriyle geri yüklenir.
- **Split-Pane & Hover Önizleme:** `Alt+Click` ile wikilink notunu yan yana referans okuyucuda açın; bağlantı üzerine gelince özet kartını görün.

### Veritabanı, Tuval ve Çizim
- **Gömülü Veritabanı (`murekkep-db`):** Tablo, Galeri, Kanban ve Takvim görünümleri; kalıcı `data.views`, çoklu `AND`/`OR` filtreler, sıralama, alt hesaplamalar (`COUNT`/`SUM`/`AVG`/`MIN`/`MAX`/onay oranları), UTF-8 BOM ve Türkçe Excel `;` ayırıcılı CSV içe/dışa aktarma, Trading özet şeridi ve mini SVG kümülatif performans (`equity`) eğrisi.
- **JSON Canvas v1.0 & Graph View (`.canvas`):** Kart, bağlı not (`file`), web bağlantısı (`link`) ve grup düğümleri; ok rengi, `fromEnd`/`toEnd` uçları, özel `#RRGGBB` renkler, marquee çoklu seçim, `Ctrl+D` çoğaltma, kartlarda Markdown önizleme, tuvalden sıralı `.md` taslak aktarımı ve kuvvet tabanlı bağlantı grafiği.
- **Çizim Tahtası & Not Üstü Mürekkep:** Excalidraw benzeri tam ekran vektör stüdyosu (`O(1)` aktif çizim katmanı + RDP nokta sadeleştirme) ve doğrudan not sayfası üzerinde çizim (`/api/ink`).

### Dil Öğrenme, Medya ve Teknik Notlar
- **Hibrit Kartlar (`FSRS-6` + `Kokoro-82M` / Web Speech):** Mürekkep içinden doğrudan kart ekleyin, listeleyin, deste/duruma göre filtreleyin, düzenleyin, askıya alın, silin ve Blok 1A ısınma çekmecesinde çalışın. Harici Flashcard uygulaması kuruluysa (`~/flashcard`) aynı `flashcard.db` ve yerel `Kokoro-82M` ile ortak çalışır (harici uygulama ayrı olarak da kullanılabilir); kurulu değilse kasa içindeki `.murekkep/cards.json` yerleşik `FSRS-6` deposu ve tarayıcı `Web Speech API` otomatik devreye girer. Seçili metni `Alt+R` ile seslendirin veya `Fiş Yap` modalıyla karta dönüştürün (`→`/`->` hata satırları otomatik `7 Darboğaz` destesine ve `origin_error` alanına ayrılır).
- **Ses, Dikte & Chorusing Laboratuvarı:** A–B döngü, 4/8/12 hedef tur sayacı, turlar arası nefes süresi, lazy dalga formu, diske yazılmayan geçici gölgeleme A/B kıyaslama, dikte klavye kısayolları, kelime bazlı dikte diff (`-s`/`-ed`/`-ing`, artikel ve edat ipuçları), çalışma kâğıdı şeridi ve başlıklardaki `(15 dk)` ifadelerinden otomatik blok zamanlayıcılar.
- **MathML & Kod Vurgulama:** Saf tarayıcı MathML (`$x^2 + 1$`, `$$\frac{a}{b}$$` — `$100`, `$12.50`, `$50 ve $70`, `$100-$200` para birimleri matematik sayılmaz) ve JS/Python/Bash/JSON/CSS/HTML/SQL/Markdown için hafif token vurgulama.
- **Mini YouTube Oynatıcı:** Sayfa içi `youtube-nocookie.com` yüzen mini oynatıcı ve `Alt+T` ile `[▶ 04:32](...)` zaman damgalı not ekleme.

## Klavye Kısayolları

| Kısayol | İşlev |
|---|---|
| `Ctrl/Cmd + S` | Aktif notu veya haritayı hemen kaydet |
| `Ctrl/Cmd + K` | Hızlı arama ve komut paletini aç / kapat |
| `Ctrl/Cmd + ,` | Özellikler ve Modüller (aç / kapat) panelini aç / kapat |
| `Ctrl/Cmd + \` | Odak modu (kenar çubuğunu gizle / göster) |
| `Ctrl/Cmd + B / I / E` | Kalın / italik / satır içi kod |
| `Ctrl/Cmd + Shift + X` | Üstü çizili |
| `Ctrl/Cmd + Shift + K` | Bağlantı ekle |
| `Ctrl/Cmd + D` | Bloğu veya tuvalde seçili kartı çoğalt |
| `Ctrl/Cmd + A` | İki aşamalı seçim (önce aktif blok, sonra tüm bloklar) |
| `Ctrl/Cmd + Enter` | Kod/details/kaynak görünümünden çık veya yeni bloğa geç |
| `Alt + Shift + ↑ / ↓` | Bloğu yukarı / aşağı taşı |
| `Alt + R` | Seçili metni yerel `Kokoro-82M` ile seslendir |
| `Alt + T` | Açık mini YouTube oynatıcıdan zaman damgası ekle |
| `Alt + Space` | Dikte: aktif sesi oynat / duraklat |
| `Alt + ← / →` | Dikte: aktif sesi 3 saniye geri / ileri sar |
| `Alt + ↓` | Dikte: oynatma hızını `0.8×` ↔ `1.0×` değiştir |
| `Alt + Click` | Wikilink notunu yan yana Split-Pane okuyucuda aç |
| `Tab` / `Shift + Tab` | Listede girinti artır/azalt; GFM tablosunda hücreler arası ileri/geri gez |
| `Enter` | Yeni blok / boş maddede paragrafa dön; GFM tablosunda sonraki satıra geç |
| `/` | Blok türü menüsü |
| `[[` | Not ve başlık otomatik tamamlama |
| `Space` / `R` / `1` / `2` | FSRS-6 ısınma çekmecesinde: çevir / dinle / Tekrar / Bildim |
| `Escape` | Açık menü, çekmece veya modalı kapat |

## Markdown Desteği ve Sınırlar

Zengin editör paragraf, H1–H6, madde/numaralı/yapılacak listeler, alıntı, callout,
`<details>` açılır bölüm, GFM tablo, fenced kod bloğu, ayırıcı, görsel, dosya, ses
kaydı, YouTube/web link kartı ve `murekkep-db` veritabanı bloklarını destekler.
Ayrıştırıcının birebir temsil edemediği yapılar (kaçışlı Markdown, dört boşluklu
girintili kod, tembel alıntı devamı vb.) otomatik olarak **Markdown kaynağı**
görünümünde açılır; veri asla sessizce silinmez.
