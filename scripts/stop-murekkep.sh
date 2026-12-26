#!/usr/bin/env bash
set -u

STATE_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/murekkep"
PID_FILE="$STATE_DIR/server.pid"
APP_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
SERVICE_NAME="murekkep.service"

stopped=0

# Systemd kullanıcı servisi çalışıyorsa durdur.
if command -v systemctl >/dev/null 2>&1 && systemctl --user is-active --quiet "$SERVICE_NAME" 2>/dev/null; then
  if systemctl --user stop "$SERVICE_NAME" >/dev/null 2>&1; then
    stopped=1
  fi
fi

# PID dosyasıyla başlatılmış ek süreç varsa onu da temizle.
if [[ -f "$PID_FILE" ]]; then
  server_pid="$(cat "$PID_FILE" 2>/dev/null || true)"
  if [[ "$server_pid" =~ ^[0-9]+$ ]]; then
    command_line="$(ps -p "$server_pid" -o args= 2>/dev/null || true)"
    if [[ "$command_line" == *"$APP_DIR/server.js"* ]]; then
      kill "$server_pid" 2>/dev/null || true
      for _ in {1..20}; do
        if ! kill -0 "$server_pid" 2>/dev/null; then break; fi
        sleep 0.25
      done
      stopped=1
    fi
  fi
  rm -f "$PID_FILE"
fi

if [[ "$stopped" -eq 1 ]]; then
  notify-send "Mürekkep kapatıldı" "Sunucu durduruldu." 2>/dev/null || true
else
  notify-send "Mürekkep" "Çalışan sunucu bulunamadı." 2>/dev/null || true
fi
