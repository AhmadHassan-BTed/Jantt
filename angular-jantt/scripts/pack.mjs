import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist', 'ngx-jantt');
const artifactsDir = path.join(rootDir, 'artifacts');

if (!fs.existsSync(distDir)) {
  console.error('dist/ngx-jantt fehlt. Bitte zuerst "npm run build:lib" ausführen.');
  process.exit(1);
}

const npmEnv = {
  ...process.env,
  npm_config_cache: path.join(os.tmpdir(), 'ngx-jantt-npm-cache')
};

function runNpm(args) {
  if (process.env.npm_execpath && fs.existsSync(process.env.npm_execpath)) {
    return execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
      cwd: rootDir,
      encoding: 'utf8',
      env: npmEnv
    });
  }
  const nodeDir = path.dirname(process.execPath);
  const candidates = [
    path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')
  ];
  const npmCli = candidates.find((c) => fs.existsSync(c));
  if (npmCli) {
    return execFileSync(process.execPath, [npmCli, ...args], {
      cwd: rootDir,
      encoding: 'utf8',
      env: npmEnv
    });
  }
  if (process.platform === 'win32') {
    return execFileSync('cmd.exe', ['/d', '/s', '/c', 'npm', ...args], {
      cwd: rootDir,
      encoding: 'utf8',
      env: npmEnv
    });
  }
  return execFileSync('npm', args, {
    cwd: rootDir,
    encoding: 'utf8',
    env: npmEnv
  });
}

// 1. Inspect dry-run JSON file list
const dryRunRaw = runNpm(['pack', './dist/ngx-jantt', '--dry-run', '--json']);
const dryRunEntries = JSON.parse(dryRunRaw);
const pkgInfo = dryRunEntries[0];
const filePaths = pkgInfo.files.map((f) => f.path);

const requiredFiles = [
  'package.json',
  'README.md',
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
  'fesm2022/ngx-jantt.mjs',
  'fesm2022/ngx-jantt-rules.mjs',
  'types/ngx-jantt.d.ts',
  'types/ngx-jantt-rules.d.ts'
];
for (const required of requiredFiles) {
  if (!filePaths.includes(required)) {
    console.error(`Pflichtdatei fehlt im npm-Archiv: ${required}`);
    process.exit(1);
  }
}

const forbiddenPatterns = [
  /^node_modules\//,
  /^src\//,
  /\.spec\./,
  /^e2e\//,
  /^demo\//
];
for (const filePath of filePaths) {
  if (forbiddenPatterns.some((re) => re.test(filePath))) {
    console.error(`Unzulässige Datei im npm-Archiv erkannt: ${filePath}`);
    process.exit(1);
  }
}

// Verify compiled FESM2022 chunks do not require tslib and main entry embeds Jantt styles
const fesmDir = path.join(distDir, 'fesm2022');
const fesmFiles = fs.readdirSync(fesmDir).filter((f) => f.endsWith('.mjs'));
for (const file of fesmFiles) {
  const content = fs.readFileSync(path.join(fesmDir, file), 'utf8');
  if (content.includes('from "tslib"') || content.includes("from 'tslib'")) {
    console.error(`Unerwartete tslib-Abhängigkeit in fesm2022/${file} gefunden.`);
    process.exit(1);
  }
}
const esmContent = fs.readFileSync(path.join(fesmDir, 'ngx-jantt.mjs'), 'utf8');
if (!esmContent.includes('.jantt-task-bar')) {
  console.error('Gekapselte Jantt-Styles fehlen im FESM2022-Bundle.');
  process.exit(1);
}

// Recursively verify Angular-free sub-entrypoint ngx-jantt/rules and all its imported chunks
const visitedChunks = new Set();
const chunkQueue = [path.join(fesmDir, 'ngx-jantt-rules.mjs')];
const relImportRe = /(?:from|import)\s*["'](\.[^"']+\.mjs)["']/g;
while (chunkQueue.length > 0) {
  const chunkPath = chunkQueue.shift();
  if (visitedChunks.has(chunkPath)) continue;
  visitedChunks.add(chunkPath);
  const content = fs.readFileSync(chunkPath, 'utf8');
  if (content.includes('@angular/')) {
    console.error(
      `Unerwartete @angular/*-Abhängigkeit in ${path.relative(distDir, chunkPath)} (erreichbar über ngx-jantt/rules) gefunden.`
    );
    process.exit(1);
  }
  relImportRe.lastIndex = 0;
  let match;
  while ((match = relImportRe.exec(content)) !== null) {
    const resolved = path.resolve(path.dirname(chunkPath), match[1]);
    if (fs.existsSync(resolved) && !visitedChunks.has(resolved)) {
      chunkQueue.push(resolved);
    }
  }
}

// 2. Pack into artifacts/
fs.mkdirSync(artifactsDir, { recursive: true });
for (const existing of fs.readdirSync(artifactsDir)) {
  if (existing.endsWith('.tgz') || existing.endsWith('.sha256')) {
    fs.unlinkSync(path.join(artifactsDir, existing));
  }
}

const packRaw = runNpm(['pack', './dist/ngx-jantt', '--pack-destination', './artifacts', '--json']);
const packedInfo = JSON.parse(packRaw)[0];
const tgzPath = path.join(artifactsDir, packedInfo.filename);
const buffer = fs.readFileSync(tgzPath);
const sha256 = createHash('sha256').update(buffer).digest('hex');
const shaPath = `${tgzPath}.sha256`;
fs.writeFileSync(shaPath, `${sha256}  ${packedInfo.filename}\n`, 'utf8');

console.log('=== ngx-jantt Archiv erzeugt ===');
console.log(`Datei:   ${tgzPath}`);
console.log(`Größe:   ${packedInfo.size} Bytes (entpackt: ${packedInfo.unpackedSize} Bytes)`);
console.log(`Dateien: ${filePaths.join(', ')}`);
console.log(`SHA-256: ${sha256}`);
