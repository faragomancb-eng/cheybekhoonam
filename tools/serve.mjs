// Local preview server (mirrors GitHub Pages clean URLs): `npm start` → http://localhost:8080
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distRoot = path.join(repoRoot, 'dist');
let root = repoRoot;
try { await fs.access(path.join(distRoot, 'index.html')); root = distRoot; } catch { /* serve source root if dist not built */ }

const port = Number(process.env.PORT) || 8080;
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.csv': 'text/csv; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };

async function resolveFile(pathname) {
  const target = path.join(root, decodeURIComponent(pathname));
  if (!target.startsWith(root)) return null;
  const candidates = [target, `${target}.html`, path.join(target, 'index.html')];
  for (const c of candidates) {
    try {
      const st = await fs.stat(c);
      if (st.isFile()) return c;
    } catch { /* try next */ }
  }
  return null;
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const file = await resolveFile(url.pathname);
  if (file) {
    const body = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' }).end(body);
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' }).end(await fs.readFile(path.join(root, '404.html')));
}).listen(port, () => console.log(`http://localhost:${port} (${path.relative(repoRoot, root) || '.'})`));
