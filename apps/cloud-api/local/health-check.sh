#!/usr/bin/env bash
# Health check of the local Jantt server (run by jantt-local-api-health.timer every minute).
# GET /health must answer {"status":"ok"} within 10 s. After JANTT_HEALTH_FAILS (default 3) failures
# in a row it restarts jantt-local-api.service and writes one line to the ops alert log (the existing
# ALERTS.log path, format "<date> <time> !!! JANTT ALERT <text>") when JANTT_ALERTS_FILE is set.
set -u
port="${JANTT_LOCAL_PORT:-8787}"
limit="${JANTT_HEALTH_FAILS:-3}"
state="${XDG_RUNTIME_DIR:-/tmp}/jantt-local/health.fails"
mkdir -p "$(dirname "$state")"
alert() {
  [ -n "${JANTT_ALERTS_FILE:-}" ] && echo "$(date '+%F %T') !!! JANTT ALERT $*" >> "$JANTT_ALERTS_FILE"
  echo "jantt-local health: $*" >&2
}
if curl -fsS -m 10 "http://127.0.0.1:$port/health" 2>/dev/null | grep -q '"status":"ok"'; then
  [ -s "$state" ] && [ "$(cat "$state")" -ge "$limit" ] && alert "local Jantt server healthy again"
  echo 0 > "$state"; exit 0
fi
fails=$(( $(cat "$state" 2>/dev/null || echo 0) + 1 ))
echo "$fails" > "$state"
if [ "$fails" -eq "$limit" ]; then
  alert "local Jantt server on 127.0.0.1:$port failed $fails health checks in a row; restarting jantt-local-api.service"
  systemctl --user restart jantt-local-api.service
elif [ "$fails" -gt "$limit" ] && [ $(( fails % 10 )) -eq 0 ]; then
  alert "local Jantt server still unhealthy after $fails checks; restarting again"
  systemctl --user restart jantt-local-api.service
fi
exit 1
