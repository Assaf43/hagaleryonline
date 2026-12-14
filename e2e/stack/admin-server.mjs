// The admin for the local a11y stack: the production build (apps/admin/dist/admin/browser) as static files with an
// SPA fallback to index.html, and /api and /media proxied to the API. Started by start-stack.mjs.
import { createReadStream, statSync } from 'node:fs';
import http from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { isApiPath, proxyTo } from './proxy.mjs';

const port = Number(process.env.PORT);
const api = process.env.API_URL;
if (!port || !api) throw new Error('admin-server: PORT and API_URL are required');

const root = join(import.meta.dirname, '../../apps/admin/dist/admin/browser');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};
const toApi = proxyTo(api);

/** The file under root for a URL path, or null (missing, a folder, or outside root). */
function fileOf(urlPath) {
  let path;
  try {
    path = normalize(join(root, decodeURIComponent(urlPath)));
  } catch {
    return null;
  }
  if (path !== root && !path.startsWith(root + sep)) return null;
  try {
    return statSync(path).isFile() ? path : null;
  } catch {
    return null;
  }
}

http
  .createServer((req, res) => {
    if (isApiPath(req.url)) return toApi(req, res);
    const urlPath = new URL(req.url ?? '/', 'http://admin').pathname;
    const file = fileOf(urlPath) ?? join(root, 'index.html');
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
  })
  .listen(port, () => console.log(`a11y admin on port ${port}`));
