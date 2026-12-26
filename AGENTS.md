# Mürekkep Proje Kuralları

## Güncelleme Öncesi Zorunlu Arşiv Kuralı

- Bu projede herhangi bir kod, yapılandırma veya dosya güncellemesi yapmadan **hemen önce** (her güncelleme turunun başında, dosyalarda değişiklik yapmadan önce) proje dosyalarını ve `vault/` içeriklerini tek bir güncel arşivde kaydet:
  ```bash
  npm run archive -- "<kısa güncelleme açıklaması>"
  ```
- Arşiv `.archive/murekkep-latest.tar.gz` dosyasında tutulur ve her güncellemede atomik olarak üzerine yazılarak güncellenir.
- Güncelleme dışında (örneğin yalnızca soru yanıtlama veya okuma işlemlerinde) arşiv çalıştırma; bu yalnızca güncelleme dosyaları bozarsa geri dönmek için önlemdir.
- Geri yükleme gerekirse: `npm run archive:restore -- --yes` (bilgi için `npm run archive:info`).
