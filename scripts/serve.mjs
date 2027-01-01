#!/usr/bin/env node
// Zero-dependency local server. Bound to 127.0.0.1 only (localhost counts as a secure
// context, which Web Bluetooth requires). Nothing is sent anywhere.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleBridge } from './bridge.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const port = Number(process.env.PORT || 4173);
if (!existsSync(join(dist, 'index.html'))) {
  console.log('Building the app once…');
  execSync('npm run build', { cwd: root, stdio: 'inherit' });
}
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };

createServer(async (req, res) => {
  if (await handleBridge(req, res, port)) return;
  let p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  let file = join(dist, p);
  if (!file.startsWith(dist)) { res.writeHead(403).end(); return; }
  try { if ((await stat(file)).isDirectory()) file = join(file, 'index.html'); } catch { file = join(dist, 'index.html'); }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream', 'cache-control': file.endsWith('sw.js') || file.endsWith('.html') ? 'no-cache' : 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' });
    res.end(body);
  } catch { res.writeHead(404).end('Not found'); }
}).listen(port, '127.0.0.1', () => {
  const url = `http://localhost:${port}`;
  console.log(`\nScooter BMS Monitor is running at ${url}\nOpen it in Google Chrome or Microsoft Edge. Press Ctrl+C to stop.\n`);
  if (process.platform === 'darwin' && !process.env.NO_OPEN) {
    try { execSync(`open -a "Google Chrome" ${url} || open ${url}`, { stdio: 'ignore' }); } catch {}
  }
});
