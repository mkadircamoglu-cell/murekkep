#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
export PORT="${PORT:-3000}"
export HOST="${HOST:-127.0.0.1}"

# Grafik/systemd oturumlarında NVM PATH'te olmayabilir; varsa aktif sürümü yükle.
if [[ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ]]; then
  # shellcheck source=/dev/null
  . "${NVM_DIR:-$HOME/.nvm}/nvm.sh"
fi

NODE_BIN="$(command -v node || true)"
if [[ -z "$NODE_BIN" ]]; then
  echo "Mürekkep: Node.js 18 veya üzeri bulunamadı." >&2
  exit 1
fi

cd "$APP_DIR"
exec "$NODE_BIN" "$APP_DIR/server.js"
