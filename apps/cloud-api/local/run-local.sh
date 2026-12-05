#!/usr/bin/env bash
# Runs the Jantt cloud API on this machine with wrangler dev in local mode (workerd: no CPU limit),
# bound to 127.0.0.1 only. Used by the emulator end-to-end tests and by run-production.sh.
#
#   JANTT_LOCAL_PORT       port (default 8787)
#   JANTT_DATABASE_URL     Realtime Database URL (default: the production URL in wrangler.jsonc)
#   JANTT_ENV_FILE         an env file for secrets (FIREBASE_SERVICE_ACCOUNT_JSON); never needed
#                          for the emulator (its admin token is used for a 127.0.0.1/localhost URL)
#   JANTT_STATE_DIR        wrangler's local state (default $XDG_RUNTIME_DIR/jantt-local/state)
#   ROOM_DATA_CACHE_BYTES  the server's room cache (default in the code: 32 MiB; 0 = off)
#   ENGINE_API_KEY_IDS     the engine's API key ids (comma-separated): only they may change an
#                          engine-owned room; unset, no key may
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/tools.sh"
port="${JANTT_LOCAL_PORT:-8787}"
state="${JANTT_STATE_DIR:-${XDG_RUNTIME_DIR:-/tmp}/jantt-local/state-$port}"
mkdir -p "$state"
args=(dev --local --ip 127.0.0.1 --port "$port" --persist-to "$state" --show-interactive-dev-session=false
      --inspector-ip 127.0.0.1)
[ -n "${JANTT_DATABASE_URL:-}" ] && args+=(--var "FIREBASE_DATABASE_URL:$JANTT_DATABASE_URL")
[ -n "${ROOM_DATA_CACHE_BYTES:-}" ] && args+=(--var "ROOM_DATA_CACHE_BYTES:$ROOM_DATA_CACHE_BYTES")
[ -n "${ENGINE_API_KEY_IDS:-}" ] && args+=(--var "ENGINE_API_KEY_IDS:$ENGINE_API_KEY_IDS")
[ -n "${JANTT_ENV_FILE:-}" ] && args+=(--env-file "$JANTT_ENV_FILE")
cd "$CLOUD_API_DIR"
run_wrangler "${args[@]}"
