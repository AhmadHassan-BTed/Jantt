#!/usr/bin/env bash
# Database download per case, on the Realtime Database emulator (never the real database):
# starts the emulator on 127.0.0.1, runs src/traffic/*.emu.tsx (traffic cases through a byte-counting
# proxy, and the engine-owned rules on the emulator's rules engine), stops the emulator.
# A case over its limit (LIMITS in src/traffic/traffic.emu.tsx) fails the run.
#
#   TRAFFIC_EMULATOR_PORT  emulator port (default 9710; the next two ports are taken too)
#   TRAFFIC_IDLE_MS        idle time of cases (a) and (b) (default 60000; 600000 = 10 minutes)
#   TRAFFIC_OUT            write the measured rows to this JSON file
#   TRAFFIC_ASSERT=0       measure only
#   extra arguments go to vitest (for example -t "page load")
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$here/../../cloud-api/local/tools.sh"
port="${TRAFFIC_EMULATOR_PORT:-9710}"
dir="$(mktemp -d "${TMPDIR:-/tmp}/jantt-traffic-emu.XXXXXX")"
cat > "$dir/firebase.json" <<JSON
{
  "database": { "rules": "database.rules.json" },
  "emulators": {
    "database": { "host": "127.0.0.1", "port": $port },
    "hub": { "host": "127.0.0.1", "port": $((port + 1)) },
    "logging": { "host": "127.0.0.1", "port": $((port + 2)) },
    "ui": { "enabled": false }
  }
}
JSON
# The traffic cases measure bytes, not rules: they connect with the emulator's admin token. The
# rules cases load database.rules.json into their own namespace.
echo '{"rules": {".read": false, ".write": false}}' > "$dir/database.rules.json"
# Never measure (and wipe) another process's emulator: the ports must be free.
for p in "$port" $((port + 1)) $((port + 2)); do
  if (exec 3<>"/dev/tcp/127.0.0.1/$p") 2>/dev/null; then echo "port $p is in use; set TRAFFIC_EMULATOR_PORT to a free port" >&2; exit 1; fi
done
node="$(find_node)"; fb="$(find_firebase_bin)"
export PATH="$(dirname "$node"):$PATH"
emu_pid=""
cleanup() {
  if [ -n "$emu_pid" ]; then kill -TERM -- "-$emu_pid" 2>/dev/null || true; wait "$emu_pid" 2>/dev/null || true; fi
  rm -rf "$dir"
}
trap cleanup EXIT
(
  cd "$dir"
  export JAVA_TOOL_OPTIONS="${JAVA_TOOL_OPTIONS:--Xmx768m}"
  if [ -n "$fb" ]; then exec setsid nice -n 15 "$node" "$fb" emulators:start --only database --project demo-traffic
  else exec setsid nice -n 15 npx --yes "firebase-tools@$FIREBASE_TOOLS_VERSION" emulators:start --only database --project demo-traffic; fi
) > "$dir/emulator.log" 2>&1 &
emu_pid=$!
ready=""
for _ in $(seq 1 120); do
  kill -0 "$emu_pid" 2>/dev/null || { cat "$dir/emulator.log" >&2; exit 1; }
  if grep -q "All emulators ready" "$dir/emulator.log" && (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then ready=1; break; fi
  sleep 1
done
[ -n "$ready" ] || { echo "the emulator did not start in 120 s" >&2; cat "$dir/emulator.log" >&2; exit 1; }
cd "$here/.."
TRAFFIC_EMULATOR_PORT="$port" nice -n 15 npx vitest run --config vitest.traffic.config.ts "$@"
