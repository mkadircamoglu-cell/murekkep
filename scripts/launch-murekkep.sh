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

is_murekkep_healthy() {
  local body
  local pattern='"name"[[:space:]]*:[[:space:]]*"murekkep"'
  body="$(curl --connect-timeout 1 --max-time 2 -fsS "$BASE_URL/api/health" 2>/dev/null)" || return 1
  [[ "$body" =~ $pattern ]]
}

is_port_responding() {
  curl --connect-timeout 1 --max-time 2 -sS -o /dev/null "$BASE_URL/api/health" 2>/dev/null
}

open_browser() {
  if [[ "${NO_BROWSER:-0}" != "1" ]] && command -v xdg-open >/dev/null 2>&1; then
    nohup xdg-open "$BASE_URL" >/dev/null 2>&1 </dev/null &
  fi
}

rotate_log_if_needed() {
  local max_bytes=5242880
  if [[ -f "$LOG_FILE" ]]; then
    local log_size
    log_size="$(stat -c%s "$LOG_FILE" 2>/dev/null || wc -c <"$LOG_FILE" 2>/dev/null || printf '0')"
    log_size="${log_size//[[:space:]]/}"
    if [[ "$log_size" =~ ^[0-9]+$ ]] && (( log_size > max_bytes )); then
      mv -f "$LOG_FILE" "$LOG_FILE.1" 2>/dev/null || true
    fi
  fi
}

# Sunucu zaten çalışıyorsa yeni kopya başlatma; NO_BROWSER=1 değilse tarayıcıyı aç.
if is_murekkep_healthy; then
  notify-send "Mürekkep" "Sunucu zaten çalışıyor: $BASE_URL" 2>/dev/null || true
  open_browser
  exit 0
fi

if is_port_responding; then
  notify-send "Mürekkep açılamadı" "Port $PORT başka bir uygulama tarafından kullanılıyor." 2>/dev/null || true
  echo "Port $PORT başka bir uygulama tarafından kullanılıyor." >&2
  exit 1
fi

# Varsayılan portta systemd kullanıcı servisi kuruluysa onu başlat.
if [[ "$PORT" == "3000" ]] && command -v systemctl >/dev/null 2>&1 \
  && systemctl --user cat "$SERVICE_NAME" >/dev/null 2>&1; then
  rotate_log_if_needed
  if systemctl --user start "$SERVICE_NAME" >/dev/null 2>&1; then
    for _ in {1..30}; do
      if is_murekkep_healthy; then
        notify-send "Mürekkep başlatıldı" "Sunucu çalışıyor: $BASE_URL" 2>/dev/null || true
        open_browser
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
        if is_murekkep_healthy; then
          notify-send "Mürekkep" "Sunucu zaten çalışıyor: $BASE_URL" 2>/dev/null || true
          open_browser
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

rotate_log_if_needed

nohup env PORT="$PORT" HOST=127.0.0.1 node "$APP_DIR/server.js" >>"$LOG_FILE" 2>&1 </dev/null &
server_pid=$!
printf '%s\n' "$server_pid" >"$PID_FILE"

for _ in {1..30}; do
  if is_murekkep_healthy; then
    notify-send "Mürekkep başlatıldı" "Sunucu çalışıyor: $BASE_URL" 2>/dev/null || true
    open_browser
    exit 0
  fi
  if ! kill -0 "$server_pid" 2>/dev/null; then break; fi
  sleep 0.5
done

rm -f "$PID_FILE"
notify-send "Mürekkep açılamadı" "Başlangıç günlüğü: $LOG_FILE" 2>/dev/null || true
exit 1
