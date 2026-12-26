# Mürekkep

Mürekkep, notlarını doğrudan diskte **standart Markdown** olarak tutan, Notion
rahatlığında hafif bir not uygulamasıdır. Notlarınız `vault/` klasöründe sıradan
`.md` dosyalarıdır; aynı klasörü Obsidian ile açtığınızda bağlantılar, görseller
ve ekler çalışmaya devam eder.

- Build aracı yok: saf HTML/CSS/JS + bağımlılıksız Node.js sunucusu.
- `[[Not]]`, `[[Not#Başlık]]`, `[[Not|Görünen]]` ve `![[gorsel.png]]` desteği.
- Notion benzeri blok editörü: `/` blok menüsü, `[[` otomatik tamamlama,
  yapılacak listesi, kod bloğu, alıntı, görsel/dosya, YouTube ve web bağlantı kartları.
- Web adresi yapıştırıldığında sayfanın metaverisinden başlık, açıklama ve varsa görsel
  önizlemesi oluşturulur; Markdown dosyasında bağlantı olarak kalır.
- Her not için ham **Markdown kaynağı** görünümü ve otomatik kayıt.
- Silinen notlar yok edilmez, `vault/.trash/` klasörüne taşınır.
- Tek kullanıcılık, yerel kullanım için tasarlandı; kimlik doğrulama katmanı yoktur.

## Gereksinimler

- Node.js 18 veya üzeri (Node 20 ile geliştirildi ve test edildi).
- npm bağımlılığı yoktur; `npm install` gerekmez.

## Çalıştırma

```bash
cd murekkep
npm start
```

Tarayıcıda **http://127.0.0.1:3000** adresini açın. Uygulama ilk açılışta
`vault/` klasörünü ve örnek bir karşılama notunu oluşturur.

İsteğe bağlı ortam değişkenleri:

```bash
PORT=4000 npm start                       # farklı port
HOST=0.0.0.0 PORT=4000 npm start          # ağdaki başka cihazlardan erişim
VAULT_DIR=/yol/not-kasasi npm start       # farklı kasa klasörü
```

> `HOST=0.0.0.0` uygulamayı yerel ağa açar. Uygulamada oturum/kimlik doğrulama
> olmadığı için yalnızca güvendiğiniz ağlarda kullanın.

## Test

```bash
npm test                  # 30 API/entegrasyon + 30 Markdown roundtrip testi
npm run test:api          # yalnızca backend entegrasyon testleri
npm run test:markdown     # yalnızca editör Markdown roundtrip testleri
```

Testler geçici bir kasa dizini ve rastgele port kullanır; gerçek `vault/`
klasörünüze dokunmaz. YouTube canlı oEmbed testi ağ yoksa atlanır.

## Klasör yapısı

```text
.
├── server.js              # HTTP sunucusu, API rotaları, güvenlik başlıkları
├── lib/
│   ├── vault.js           # kasa taraması, CRUD, upload, çöp kutusu, rename
│   ├── markdown.js        # frontmatter, başlık/etiket, wikilink yardımcıları
│   ├── youtube.js         # YouTube URL ayrıştırma + oEmbed istemcisi
│   ├── link-preview.js    # güvenli web sayfası metaverisi önizlemesi
│   └── mime.js            # içerik türü ve güvenli servis yardımcıları
├── public/
│   ├── index.html         # uygulama kabuğu ve SVG ikon seti
│   ├── style.css          # editoryal arşiv tasarım sistemi
│   ├── app.js             # ağaç, yönlendirme, kayıt kuyruğu, rename/silme
│   ├── editor.js          # blok editörü, slash/wiki menüleri, kartlar
│   └── markdown.js        # Markdown ayrıştırma/serileştirme (tarayıcı)
├── test-api.mjs           # backend entegrasyon testleri
├── vault/                 # notlarınız (varsayılan)
│   ├── Hoş geldin.md
│   ├── assets/            # yüklenen görsel ve dosyalar
│   └── .trash/            # silinen notlar
├── ARCHITECTURE.md        # API ve davranış sözleşmesi
└── README.md
```

## Kasa ve Obsidian

Notlar `vault/` altında klasörlenebilir. Uygulama şu biçimleri kullanır:

```md
---
title: "Toplantı notları"
created: 2026-12-13T12:00:00.000Z
updated: 2026-12-13T12:00:00.000Z
---

# Gündem

Bkz. [[Bütçe#2027|gelecek yıl bütçesi]] ve ![[grafik.png]].

[rapor.pdf](./assets/rapor.pdf)

[Video başlığı](https://www.youtube.com/watch?v=...)
```

- Frontmatter isteğe bağlıdır; uygulama var olan alanları korur (boş frontmatter,
  BOM ve `...` kapanışı dahil).
- Yüklenen görseller `vault/assets/` içinde saklanır. Görsel olmayan dosya
  bağlantıları notun klasör derinliğine göre `./assets/...` veya `../assets/...`
  biçiminde ve boşluk/parantezler yüzde-kodlu üretilir.
- Yeni not oluştururken frontmatter eklenir; gövde boş bırakılır.
- Not başlığı değiştirildiğinde dosya adı ve vault içindeki `[[eski ad]]`
  bağlantıları güncellenir; kendine giden bağlantılar da yeni ada taşınır.
  Fenced/satır içi kod içindeki örnek bağlantılar değiştirilmez.
- Aynı dosya adı birden fazla klasörde varsa otomatik tamamlama
  `[[Klasör/Not]]` gibi tam yol üretir; niteliksiz bağlantı yalnızca tam ada gider.
- Silme işlemi dosyayı `vault/.trash/` altına taşır; geri almak için dosyayı
  `vault/` içine geri taşımanız yeterlidir.

## Kısayollar

| Kısayol | İşlev |
|---|---|
| `Ctrl/Cmd + S` | Hemen kaydet |
| `Ctrl/Cmd + K` | Not aramasına odaklan |
| `/` | Blok türü menüsü |
| `[[` | Not / başlık otomatik tamamlama |
| `Tab` / `Shift+Tab` | Liste maddesini girintile / azalt |
| `Enter` | Yeni blok; boş madde/başlıkta paragrafa dön |
| `Escape` | Açık menü veya modalı kapat |

## Markdown desteği ve sınırlar

Zengin editör şu blokları ve satır içi biçimleri destekler: paragraf, H1–H6,
madde/numaralı/yapılacak listeler, alıntı, kod bloğu, ayırıcı, görsel, dosya ve
YouTube kartı; **kalın**, *italik*, `kod`, bağlantı, wikilink ve gömme görsel.

Ayrıştırıcının birebir koruyamayacağı yapılar (kaçışlı Markdown, dört boşluklu
girintili kod, tembel alıntı devamı gibi) açılışta otomatik olarak **Markdown
kaynağı** görünümünde açılır. Her not için üst çubuktaki görünüm anahtarıyla
ham kaynak ile zengin editör arasında geçiş yapabilirsiniz; kaynak görünümü her
zaman tam Markdown metnini gösterir.

Bilinen sınırlar: tablolar zengin editörde özel bir tablo bloğu olarak değil,
düz metin paragrafı olarak görünür (kaynak korunur); çok karmaşık iç içe
Markdown yapıları için kaynak görünümü önerilir. Uygulama tek kullanıcılık ve
yereldir; eşzamanlı düzenleme/çok kullanıcı desteği yoktur.
