// Tumbleworks — tiny static file server for local testing (Node stdlib only).
// Serves the files under game/ on port 8080. Run from the repo root with:
//   node serve.ts
// then open http://localhost:8080/ in a desktop browser.

import { createServer } from 'node:http';
import { readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const gameDir = resolve(join(fileURLToPath(new URL('.', import.meta.url)), 'game'));
const port = 8080;

const contentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
};

const server = createServer((req, res) => {
  const rawPath = decodeURIComponent(new URL(req.url || '/', 'http://localhost').pathname);
  const requestPath = rawPath === '/' ? '/index.html' : rawPath;
  const filePath = resolve(join(gameDir, normalize(requestPath)));

  // Block any path that escapes game/.
  if (filePath !== gameDir && !filePath.startsWith(gameDir + sep)) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  let stat;
  try {
    stat = statSync(filePath);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  if (!stat.isFile()) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  const type = contentTypes[extname(filePath).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, { 'content-type': type, 'content-length': stat.size });
  res.end(readFileSync(filePath));
});

server.listen(port, () => {
  console.log(`Tumbleworks dev server: http://localhost:${port}/`);
});
