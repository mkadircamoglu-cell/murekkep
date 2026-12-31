# Mürekkep Proje Kuralları

## Çift Repolu GitHub Yedekleme Sistemi

Yerel `.archive/*.tar.gz` yedekleme sistemi kaldırıldı. Yedekleme Git + GitHub üzerinden iki ayrı repoda yürür:

1. **Uygulama Kodu (PUBLIC):** Proje kökü (`.` → açık kaynak `murekkep` reposu)
   - Yalnız Mürekkep kaynak kodu gider; `vault/`, `.env` ve kişisel dosyalar `.gitignore` + güvenlik taramasıyla kesin olarak engellenir.
   - Public koda kişisel varsayılan metin, sır veya şifre yazma.
2. **Kişisel Kasa (PRIVATE):** `vault/` klasörü (kendi bağımsız `.git` deposu → özel/private GitHub reposu)
   - Notlar, `Günlük/`, `assets/`, `*.canvas` ve `.murekkep/` ayar/ilerleme verileri (`zinciri-kirma-2027.json`, `ink/`, `activity/`, `prefs.json`, `bg.*`) bu private repoda tutulur.
   - `vault/` içindeki `.git/` klasörü Mürekkep dosya izleyici ve not ağacı tarafından otomatik gizlenir.

### Komutlar
- `npm run backup -- "<kısa açıklama>"` — Önce kasayı (`private`), ardından testlerden geçirerek kodu (`public`) GitHub'a gönderir.
- `npm run backup:vault -- "<kısa açıklama>"` — Yalnız kişisel kasayı private repoya gönderir.
- `npm run backup:code -- "<kısa açıklama>"` — `npm test` çalıştırıp yalnız uygulama kodunu public repoya gönderir.
- `npm run backup:status` — İki reponun son commit ve bekleyen dosya durumunu gösterir.

### Güncelleme Kuralı
- Anlamlı bir kod güncellemesi tamamlanıp testler (`npm test`) geçtikten sonra `npm run backup:code` (veya `npm run backup`) ile temiz commit + push alınır.
- Yeni repo açma, görünürlük değiştirme (`public` yapma) veya `force-push` işlemlerinde mutlaka kullanıcı onayı alınır.
