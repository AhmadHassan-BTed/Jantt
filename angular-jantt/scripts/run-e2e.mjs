import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function startStaticServer(staticDir, port) {
  const resolvedRoot = path.resolve(staticDir);
  const rootPrefix = resolvedRoot.endsWith(path.sep) ? resolvedRoot : resolvedRoot + path.sep;

  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const rawPath = (req.url || '/').split('?')[0];
      let decodedPath;
      try {
        decodedPath = decodeURIComponent(rawPath);
      } catch {
        res.writeHead(400);
        res.end('Bad Request');
        return;
      }

      const relPath = decodedPath.replace(/^\/+/, '');
      let candidate = path.resolve(resolvedRoot, relPath || 'index.html');
      if (candidate !== resolvedRoot && !candidate.startsWith(rootPrefix)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      if (!fs.existsSync(candidate) || fs.statSync(candidate).isDirectory()) {
        candidate = path.join(resolvedRoot, 'index.html');
      }
      const ext = path.extname(candidate).toLowerCase();
      const stream = fs.createReadStream(candidate);
      stream.on('error', () => {
        if (!res.headersSent) {
          res.writeHead(404);
        }
        res.end('Not Found');
      });
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      stream.pipe(res);
    });
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

const metaPath = path.join(rootDir, 'artifacts', 'consumer-meta.json');
if (!fs.existsSync(metaPath)) {
  console.error('artifacts/consumer-meta.json fehlt. Bitte zuerst "npm run test:consumer" ausführen.');
  process.exit(1);
}
const consumerDir = JSON.parse(fs.readFileSync(metaPath, 'utf8')).distBrowserDir;
const demoDir = path.join(rootDir, 'dist', 'angular-jantt', 'browser');

if (!consumerDir || !fs.existsSync(path.join(consumerDir, 'index.html'))) {
  console.error(`Consumer-Build fehlt (${consumerDir}). Bitte zuerst "npm run test:consumer" ausführen.`);
  process.exit(1);
}
if (!fs.existsSync(path.join(demoDir, 'index.html'))) {
  console.error(`Demo-Build fehlt (${demoDir}). Bitte zuerst "npm run build:demo" ausführen.`);
  process.exit(1);
}

const consumerServer = await startStaticServer(consumerDir, 4301);
const demoServer = await startStaticServer(demoDir, 4302);

const pwCli = path.join(rootDir, 'node_modules', '@playwright', 'test', 'cli.js');
const extraArgs = process.argv.slice(2);
const child = spawn(process.execPath, [pwCli, 'test', ...extraArgs], {
  cwd: rootDir,
  stdio: 'inherit'
});

const exitCode = await new Promise((resolve) => {
  child.on('exit', (code) => resolve(code ?? 1));
});

consumerServer.close();
demoServer.close();
process.exit(exitCode);
