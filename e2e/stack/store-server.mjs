// The storefront for the local a11y stack: the production SSR build (apps/storefront/dist) served in this process,
// with /api and /media proxied to the API like Caddy does on staging. One port (PORT); the SSR render itself calls
// the API at API_URL. Started by start-stack.mjs.
import http from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isApiPath, proxyTo } from './proxy.mjs';

const port = Number(process.env.PORT);
const api = process.env.API_URL;
if (!port || !api) throw new Error('store-server: PORT and API_URL are required');

const root = join(import.meta.dirname, '../../apps/storefront/dist/storefront/server/server.mjs');
// Imported, not run: the build's own listen() only runs when server.mjs is the main module.
const { reqHandler } = await import(pathToFileURL(root).href);
const toApi = proxyTo(api);

http
  .createServer((req, res) => (isApiPath(req.url) ? toApi(req, res) : reqHandler(req, res)))
  .listen(port, () => console.log(`a11y store on port ${port}`));
