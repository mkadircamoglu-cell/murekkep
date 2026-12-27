#!/usr/bin/env bash
set -u

STATE_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/murekkep"
PID_FILE="$STATE_DIR/server.pid"
APP_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
SERVICE_NAME="murekkep.service"

stopped=0
service_was_active=0
pid_file_had_process=0

matches_server_process() {
  local pid="$1"
  local target="$APP_DIR/server.js"
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  [[ "$pid" -ne "$$" ]] || return 1

  local -a argv=()
  if [[ -r "/proc/$pid/cmdline" ]]; then
    mapfile -d '' -t argv <"/proc/$pid/cmdline" 2>/dev/null || return 1
  else
    local cmdline
    cmdline="$(ps -p "$pid" -o args= 2>/dev/null || true)"
    [[ -n "$cmdline" ]] || return 1
    read -r -a argv <<<"$cmdline"
  fi
  (( ${#argv[@]} >= 2 )) || return 1

  local exe="${argv[0]##*/}"
  [[ "$exe" == "node" || "$exe" == "nodejs" ]] || return 1

  local i
  for (( i = 1; i < ${#argv[@]}; i++ )); do
    case "${argv[i]}" in
      -e|--eval|-p|--print|-c|--check)
        return 1
        ;;
      --)
        (( i + 1 < ${#argv[@]} )) && [[ "${argv[i + 1]}" == "$target" ]]
        return $?
        ;;
      -*)
        continue
        ;;
      *)
        [[ "${argv[i]}" == "$target" ]]
        return $?
        ;;
    esac
  done
  return 1
}

stop_pid_gracefully() {
  local pid="$1"
  if ! kill -0 "$pid" 2>/dev/null; then
    return 2
  fi
  kill -TERM "$pid" 2>/dev/null || true
  for _ in {1..20}; do
    if ! kill -0 "$pid" 2>/dev/null; then
      return 0
    fi
    sleep 0.25
  done
  return 1
}

warn_not_stopped() {
  local pid="$1"
  local msg="Mürekkep kapanmadı (PID: $pid)"
  notify-send "Mürekkep kapanmadı" "$msg" 2>/dev/null || true
  echo "$msg" >&2
  exit 1
}

# Systemd kullanıcı servisi çalışıyorsa durdur.
if command -v systemctl >/dev/null 2>&1 && systemctl --user is-active --quiet "$SERVICE_NAME" 2>/dev/null; then
  service_was_active=1
  if systemctl --user stop "$SERVICE_NAME" >/dev/null 2>&1; then
    stopped=1
  fi
fi

# PID dosyasıyla başlatılmış ek süreç varsa onu da temizle.
if [[ -f "$PID_FILE" ]]; then
  server_pid="$(cat "$PID_FILE" 2>/dev/null || true)"
  if [[ "$server_pid" =~ ^[0-9]+$ ]] && kill -0 "$server_pid" 2>/dev/null; then
    if matches_server_process "$server_pid"; then
      pid_file_had_process=1
      stop_pid_gracefully "$server_pid"
      stop_rc=$?
      if [[ "$stop_rc" -eq 1 ]]; then
        warn_not_stopped "$server_pid"
      elif [[ "$stop_rc" -eq 0 ]]; then
        stopped=1
      fi
    fi
  fi
  rm -f "$PID_FILE"
fi

# Ne systemd servisi aktif ne de PID dosyasında çalışan süreç bulunduysa kullanıcıya ait tam eşleşen server.js sürecini bul.
if [[ "$service_was_active" -eq 0 && "$pid_file_had_process" -eq 0 ]]; then
  fallback_pids=()
  while IFS= read -r candidate_pid; do
    [[ -n "$candidate_pid" ]] || continue
    if matches_server_process "$candidate_pid" && kill -0 "$candidate_pid" 2>/dev/null; then
      fallback_pids+=("$candidate_pid")
    fi
  done < <(ps -u "$(id -u)" -o pid=,args= 2>/dev/null | awk '/server\.js/ { print $1 }')

  if (( ${#fallback_pids[@]} > 0 )); then
    for server_pid in "${fallback_pids[@]}"; do
      kill -TERM "$server_pid" 2>/dev/null || true
    done
    remaining_pid=""
    for _ in {1..20}; do
      remaining_pid=""
      for server_pid in "${fallback_pids[@]}"; do
        if kill -0 "$server_pid" 2>/dev/null; then
          remaining_pid="$server_pid"
          break
        fi
      done
      [[ -z "$remaining_pid" ]] && break
      sleep 0.25
    done
    if [[ -n "$remaining_pid" ]]; then
      warn_not_stopped "$remaining_pid"
    fi
    stopped=1
  fi
fi

if [[ "$stopped" -eq 1 ]]; then
  notify-send "Mürekkep kapatıldı" "Sunucu durduruldu." 2>/dev/null || true
else
  notify-send "Mürekkep" "Çalışan sunucu bulunamadı." 2>/dev/null || true
fi
