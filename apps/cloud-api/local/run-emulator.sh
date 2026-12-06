#!/usr/bin/env bash
# Runs the Firebase Realtime Database emulator on 127.0.0.1 (no production project, no key).
#   JANTT_EMULATOR_PORT  database port (default 9400; hub and logging take the next two ports)
#   JANTT_EMULATOR_DIR   a work folder for its config (default $XDG_RUNTIME_DIR/jantt-emulator-<port>)
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/tools.sh"
port="${JANTT_EMULATOR_PORT:-9400}"
dir="${JANTT_EMULATOR_DIR:-${XDG_RUNTIME_DIR:-/tmp}/jantt-emulator-$port}"
mkdir -p "$dir"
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
# Only the server's admin token may read or write (as on the real database for the API's paths).
echo '{"rules": {".read": false, ".write": false}}' > "$dir/database.rules.json"
node="$(find_node)"; fb="$(find_firebase_bin)"
export PATH="$(dirname "$node"):$PATH"
cd "$dir"
if [ -n "$fb" ]; then exec "$node" "$fb" emulators:start --only database --project demo-jantt-local; fi
exec npx --yes "firebase-tools@$FIREBASE_TOOLS_VERSION" emulators:start --only database --project demo-jantt-local
