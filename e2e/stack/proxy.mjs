import http from 'node:http';

/** Paths the browser sends to the API (Caddy routes them the same way on staging and production). */
export const isApiPath = (url = '') => /^\/(api|media)(\/|\?|$)/.test(url);

/**
 * A minimal reverse proxy to the API for the local a11y stack (no package): keeps the method, path, headers (Origin
 * and cookies included) and body, and streams the answer back.
 * @param {string} target e.g. http://127.0.0.1:3100
 */
export function proxyTo(target) {
  const base = new URL(target);
  return (req, res) => {
    const upstream = http.request(
      {
        hostname: base.hostname,
        port: base.port,
        method: req.method,
        path: req.url,
        headers: req.headers,
      },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
      },
    );
    upstream.on('error', () => {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' });
      res.end('a11y stack: the API did not answer');
    });
    req.pipe(upstream);
  };
}
