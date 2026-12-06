# Shared by the local runners: finds node 22, wrangler and firebase-tools without installing anything
# when they are already on this machine. Sourced, not run.
JANTT_REPO="${JANTT_REPO:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)}"
CLOUD_API_DIR="$JANTT_REPO/apps/cloud-api"
WRANGLER_VERSION="${WRANGLER_VERSION:-4.169.0}"
FIREBASE_TOOLS_VERSION="${FIREBASE_TOOLS_VERSION:-15.37.0}"

find_node() {
  if [ -n "${NODE_BIN:-}" ] && [ -x "$NODE_BIN" ]; then echo "$NODE_BIN"; return; fi
  local candidate
  for candidate in "$HOME"/.nvm/versions/node/v22.*/bin/node; do
    [ -x "$candidate" ] && { echo "$candidate"; return; }
  done
  command -v node
}

# The wrangler CLI script: WRANGLER_JS, the repo's node_modules, an npx cache copy, else empty.
find_wrangler_js() {
  if [ -n "${WRANGLER_JS:-}" ] && [ -f "$WRANGLER_JS" ]; then echo "$WRANGLER_JS"; return; fi
  local candidate
  for candidate in "$JANTT_REPO/node_modules/wrangler/bin/wrangler.js" "$HOME"/.npm/_npx/*/node_modules/wrangler/bin/wrangler.js; do
    if [ -f "$candidate" ] && grep -q "\"version\": \"$WRANGLER_VERSION\"" "$(dirname "$candidate")/../package.json" 2>/dev/null; then
      echo "$candidate"; return
    fi
  done
}

find_firebase_bin() {
  if [ -n "${FIREBASE_BIN:-}" ] && [ -x "$FIREBASE_BIN" ]; then echo "$FIREBASE_BIN"; return; fi
  local candidate
  for candidate in "$HOME"/.npm/_npx/*/node_modules/firebase-tools/lib/bin/firebase.js; do
    if [ -f "$candidate" ] && grep -q "\"version\": \"$FIREBASE_TOOLS_VERSION\"" "$(dirname "$candidate")/../../package.json" 2>/dev/null; then
      echo "$candidate"; return
    fi
  done
}

# Runs wrangler: the found copy, else npx (downloads it once).
run_wrangler() {
  local node js
  node="$(find_node)"; js="$(find_wrangler_js)"
  export PATH="$(dirname "$node"):$PATH" WRANGLER_SEND_METRICS=false
  if [ -n "$js" ]; then exec "$node" "$js" "$@"; fi
  exec npx --yes "wrangler@$WRANGLER_VERSION" "$@"
}
