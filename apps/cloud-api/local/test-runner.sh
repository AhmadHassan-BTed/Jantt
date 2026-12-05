#!/usr/bin/env bash
# Offline tests of the production runner's key handling (no server is started, nothing leaves this
# machine). Every case that would pass the checks stops before run-local.sh: only refusals of
# run-production.sh are run. Usage: bash test-runner.sh
set -u
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$here/tools.sh"
node="$(find_node)"
dotenv="$(dirname "$(find_wrangler_js)")/../../dotenv"
work="$(mktemp -d)"; chmod 700 "$work"
trap 'rm -rf "$work"' EXIT
fails=0
check() { if eval "$2"; then echo "ok   $1"; else echo "FAIL $1"; fails=$((fails + 1)); fi; }

"$node" -e '
  const { generateKeyPairSync } = require("crypto");
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  const sa = { type: "service_account", project_id: "jantt-cloud", private_key_id: "abc", private_key: pem,
               client_email: "local-test@jantt-cloud.iam.gserviceaccount.com", client_id: "1" };
  require("fs").writeFileSync(process.argv[1], JSON.stringify(sa, null, 2), { mode: 0o600 });
' "$work/sa.json"
marker="$(grep -o 'MII[A-Za-z0-9+/]\{20\}' "$work/sa.json" | head -1)"

# 1. a good file gives a mode-600 env file whose value parses back to the same JSON; nothing printed
out="$("$node" "$here/make-env-file.cjs" "$work/sa.json" "$work/good.env" 2>&1)"; code=$?
check "good key: exit 0" "[ $code -eq 0 ]"
check "good key: nothing printed" "[ -z \"\$out\" ]"
check "good key: env file mode 600" "[ \"\$(stat -c %a \"$work/good.env\")\" = 600 ]"
check "good key: wrangler's parser reads it back unchanged" "\"$node\" -e '
  const env = require(process.argv[1]).parse(require(\"fs\").readFileSync(process.argv[2], \"utf8\"));
  const back = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
  const orig = JSON.parse(require(\"fs\").readFileSync(process.argv[3], \"utf8\"));
  process.exit(back.private_key === orig.private_key && back.client_email === orig.client_email ? 0 : 1);
' \"$dotenv\" \"$work/good.env\" \"$work/sa.json\""

# 2. an existing env file is never overwritten
out="$("$node" "$here/make-env-file.cjs" "$work/sa.json" "$work/good.env" 2>&1)"; code=$?
check "existing env file: refused (78)" "[ $code -eq 78 ]"

# 3. bad inputs are refused and the key never appears in the output
"$node" -e 'const fs=require("fs"); const sa=JSON.parse(fs.readFileSync(process.argv[1])); sa.project_id="other"; fs.writeFileSync(process.argv[2], JSON.stringify(sa));' "$work/sa.json" "$work/other.json"
"$node" -e 'const fs=require("fs"); const sa=JSON.parse(fs.readFileSync(process.argv[1])); delete sa.client_email; fs.writeFileSync(process.argv[2], JSON.stringify(sa));' "$work/sa.json" "$work/noemail.json"
head -c 300 "$work/sa.json" > "$work/broken.json"
for bad in other noemail broken; do
  out="$("$node" "$here/make-env-file.cjs" "$work/$bad.json" "$work/$bad.env" 2>&1)"; code=$?
  check "$bad: refused (78)" "[ $code -eq 78 ]"
  check "$bad: no env file" "[ ! -e \"$work/$bad.env\" ]"
  check "$bad: no key text in the output" "! printf %s \"\$out\" | grep -q -e PRIVATE -e \"$marker\""
done

# 4. run-production.sh refuses loose permissions before starting anything
mkdir -p "$work/open"; chmod 755 "$work/open"; cp "$work/sa.json" "$work/open/sa.json"; chmod 600 "$work/open/sa.json"
out="$(JANTT_SA_FILE="$work/open/sa.json" bash "$here/run-production.sh" 2>&1)"; code=$?
check "secrets folder not 700: refused (78)" "[ $code -eq 78 ] && printf %s \"\$out\" | grep -q 'mode 700'"
mkdir -p "$work/closed"; chmod 700 "$work/closed"; cp "$work/sa.json" "$work/closed/sa.json"; chmod 644 "$work/closed/sa.json"
out="$(JANTT_SA_FILE="$work/closed/sa.json" bash "$here/run-production.sh" 2>&1)"; code=$?
check "key file 644: refused (78)" "[ $code -eq 78 ] && printf %s \"\$out\" | grep -q 'mode 600'"
out="$(JANTT_SA_FILE="$work/closed/missing.json" bash "$here/run-production.sh" 2>&1)"; code=$?
check "key file missing: refused (78)" "[ $code -eq 78 ]"
check "no output names key material" "! printf %s \"\$out\" | grep -q PRIVATE"
chmod 600 "$work/closed/sa.json"
out="$(env -u ENGINE_API_KEY_IDS JANTT_SA_FILE="$work/closed/sa.json" bash "$here/run-production.sh" 2>&1)"; code=$?
check "engine key id missing: refused (78) before anything starts" "[ $code -eq 78 ] && printf %s \"\$out\" | grep -q ENGINE_API_KEY_IDS"
out="$(ENGINE_API_KEY_IDS=" , " JANTT_SA_FILE="$work/closed/sa.json" bash "$here/run-production.sh" 2>&1)"; code=$?
check "engine key ids empty after parsing: refused (78)" "[ $code -eq 78 ] && printf %s \"\$out\" | grep -q ENGINE_API_KEY_IDS"

echo "$fails failed"
exit $(( fails > 0 ))
