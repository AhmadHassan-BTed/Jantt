#!/usr/bin/env bash
# The production run of the local Jantt server: the same local server against the real database
# (jantt-cloud-default-rtdb), with the service account the owner saved. Started by the systemd user
# unit jantt-local-api.service, never by hand in a shell that logs.
#
# The key never enters git, a log or the terminal: the env file wrangler needs is written at start
# into a private runtime folder (700, tmpfs), mode 600, and removed when the server stops.
#   JANTT_SA_FILE   the service-account JSON (default /home/leech/coldimail-work/.secrets/jantt-firebase-sa.json)
#   JANTT_LOCAL_PORT, ROOM_DATA_CACHE_BYTES as in run-local.sh
#   ENGINE_API_KEY_IDS  required: the keyId of the Coldimail engine's API key (not the key). Only it may
#                   change engine-owned rooms; the server does not start without it.
set -euo pipefail
umask 077
sa="${JANTT_SA_FILE:-/home/leech/coldimail-work/.secrets/jantt-firebase-sa.json}"
die() { echo "jantt-local: $*" >&2; exit 78; }  # 78 = EX_CONFIG: systemd will not spin on it fast

[ -f "$sa" ] || die "service-account file missing: $sa"
dir_mode="$(stat -c %a "$(dirname "$sa")")"
file_mode="$(stat -c %a "$sa")"
[ "$dir_mode" = 700 ] || die "the secrets folder must be mode 700 (is $dir_mode)"
case "$file_mode" in 600|400) ;; *) die "the service-account file must be mode 600 or 400 (is $file_mode)" ;; esac
[ -n "$(printf %s "${ENGINE_API_KEY_IDS:-}" | tr -d ', ')" ] || die "ENGINE_API_KEY_IDS is not set (the engine API key's keyId; see jantt-local-api.service)"

node="$(source "$(dirname "${BASH_SOURCE[0]}")/tools.sh"; find_node)"
runtime="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/jantt-local"
mkdir -p "$runtime"; chmod 700 "$runtime"
env_file="$runtime/production.env"
rm -f "$env_file"
"$node" "$(dirname "${BASH_SOURCE[0]}")/make-env-file.cjs" "$sa" "$env_file"
chmod 600 "$env_file"
trap 'rm -f "$env_file"' EXIT INT TERM

export JANTT_ENV_FILE="$env_file"
export JANTT_DATABASE_URL="https://jantt-cloud-default-rtdb.firebaseio.com"
export JANTT_STATE_DIR="$runtime/state"
# not exec: the trap must remove the env file when wrangler stops
"$(dirname "${BASH_SOURCE[0]}")/run-local.sh" &
child=$!
trap 'kill -TERM "$child" 2>/dev/null; wait "$child"; rm -f "$env_file"' INT TERM
wait "$child"
