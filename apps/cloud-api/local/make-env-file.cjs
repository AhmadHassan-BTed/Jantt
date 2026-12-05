// Writes the env file the production run needs from the service-account JSON:
//   node make-env-file.cjs <service-account.json> <out-file>
// The out file is created new with mode 600 (it must not exist). Nothing of the key is ever printed:
// every error names only what is wrong, never the content.
const fs = require("fs");
const [saPath, outPath] = process.argv.slice(2);
function fail(message) {
  console.error(`jantt-local: ${message}`);
  process.exit(78);
}
if (!saPath || !outPath) fail("usage: make-env-file.cjs <service-account.json> <out-file>");
let sa;
try {
  sa = JSON.parse(fs.readFileSync(saPath, "utf8"));
} catch {
  fail("the service-account file is unreadable or not JSON");
}
if (!sa || typeof sa.client_email !== "string" || typeof sa.private_key !== "string") {
  fail("the service-account file has no client_email or private_key");
}
if (sa.project_id !== undefined && sa.project_id !== "jantt-cloud") {
  fail("the service account is not for project jantt-cloud");
}
// Single quotes: wrangler's env parser keeps the value as written, so the \n escapes stay JSON escapes.
const json = JSON.stringify(sa);
if (json.includes("'") || json.includes("$")) fail("the service-account JSON has a quote or $ the env file cannot carry");
try {
  fs.writeFileSync(outPath, `FIREBASE_SERVICE_ACCOUNT_JSON='${json}'\n`, { mode: 0o600, flag: "wx" });
} catch {
  fail("could not create the env file (it must not exist yet)");
}
