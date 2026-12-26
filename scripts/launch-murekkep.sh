#!/usr/bin/env bash
set -u

APP_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
STATE_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/murekkep"
PORT="${PORT:-3000}"
BASE_URL="http://127.0.0.1:${PORT}"
PID_FILE="$STATE_DIR/server.pid"
LOG_FILE="$STATE_DIR/server.log"
SERVICE_NAME="murekkep.service"

mkdir -p "$STATE_DIR"

# Sunucu zaten çalışıyorsa yeni kopya başlatma ve tarayıcı açma.
if curl --connect-timeout 1 --max-time 2 -fsS "$BASE_URL/api/health" >/dev/null 2>&1; then
  notify-send "Mürekkep" "Sunucu zaten çalışıyor: $BASE_URL" 2>/dev/null || true
  exit 0
fi

# Varsayılan portta systemd kullanıcı servisi kuruluysa onu başlat.
if [[ "$PORT" == "3000" ]] && command -v systemctl >/dev/null 2>&1 \
  && systemctl --user cat "$SERVICE_NAME" >/dev/null 2>&1; then
  if systemctl --user start "$SERVICE_NAME" >/dev/null 2>&1; then
    for _ in {1..30}; do
      if curl --connect-timeout 1 --max-time 2 -fsS "$BASE_URL/api/health" >/dev/null 2>&1; then
        notify-send "Mürekkep başlatıldı" "Sunucu çalışıyor: $BASE_URL" 2>/dev/null || true
        exit 0
      fi
      sleep 0.5
    done
  fi
  notify-send "Mürekkep açılamadı" "Başlangıç günlüğü: $LOG_FILE" 2>/dev/null || true
  exit 1
fi

# Grafik oturumlarında NVM her zaman PATH'e eklenmeyebilir.
if ! command -v node >/dev/null 2>&1; then
  NVM_INIT="${NVM_DIR:-$HOME/.nvm}/nvm.sh"
  if [[ -s "$NVM_INIT" ]]; then . "$NVM_INIT"; fi
fi
if ! command -v node >/dev/null 2>&1; then
  notify-send "Mürekkep açılamadı" "Node.js 18 veya üzeri bulunamadı." 2>/dev/null || true
  exit 1
fi

# Başlatıcı daha önce kullanıldıysa ve süreç hâlâ ayaktaysa onu bekle.
if [[ -f "$PID_FILE" ]]; then
  old_pid="$(cat "$PID_FILE" 2>/dev/null || true)"
  if [[ "$old_pid" =~ ^[0-9]+$ ]] && kill -0 "$old_pid" 2>/dev/null; then
    old_command="$(ps -p "$old_pid" -o args= 2>/dev/null || true)"
    if [[ "$old_command" == *"$APP_DIR/server.js"* ]]; then
      for _ in {1..20}; do
        if curl --connect-timeout 1 --max-time 2 -fsS "$BASE_URL/api/health" >/dev/null 2>&1; then
          notify-send "Mürekkep" "Sunucu zaten çalışıyor: $BASE_URL" 2>/dev/null || true
          exit 0
        fi
        if ! kill -0 "$old_pid" 2>/dev/null; then break; fi
        sleep 0.5
      done
      if kill -0 "$old_pid" 2>/dev/null; then
        notify-send "Mürekkep başlatılıyor" "Sunucu hazır olmadı. Günlük: $LOG_FILE" 2>/dev/null || true
        exit 1
      fi
    fi
  fi
  rm -f "$PID_FILE"
fi

nohup env PORT="$PORT" HOST=127.0.0.1 node "$APP_DIR/server.js" >>"$LOG_FILE" 2>&1 </dev/null &
server_pid=$!
printf '%s\n' "$server_pid" >"$PID_FILE"

for _ in {1..30}; do
  if curl --connect-timeout 1 --max-time 2 -fsS "$BASE_URL/api/health" >/dev/null 2>&1; then
    notify-send "Mürekkep başlatıldı" "Sunucu çalışıyor: $BASE_URL" 2>/dev/null || true
    exit 0
  fi
  if ! kill -0 "$server_pid" 2>/dev/null; then break; fi
  sleep 0.5
done

rm -f "$PID_FILE"
notify-send "Mürekkep açılamadı" "Başlangıç günlüğü: $LOG_FILE" 2>/dev/null || true
exit 1
