// Cache headers, font requests and TTFB through the tunnel, as markdown appended to the baseline summary.
import { PERF_USER_AGENT, authFor, median } from './summary.mjs';

const CACHE_KEYS = ['cache-control', 'cf-cache-status', 'age', 'etag', 'content-type', 'content-encoding'];

const absolute = (base, ref) => new URL(ref, base).toString();

async function headersOf(get, url) {
  const res = await get(url);
  await res.arrayBuffer();
  return { status: res.status, headers: Object.fromEntries(CACHE_KEYS.map((k) => [k, res.headers.get(k) ?? '-'])) };
}

const row = (label, url, r) =>
  `| ${label} | \`${new URL(url).pathname}\` | ${r.status} | ${CACHE_KEYS.map((k) => r.headers[k]).join(' | ')} |`;

/** @returns {Promise<string>} */
export async function runExtras(base, headers, pages) {
  // the staging credentials go to the staging origin only; page content may point to any other address
  const get = (ref) =>
    fetch(absolute(base, ref), { headers: { ...authFor(ref, base, headers), 'User-Agent': PERF_USER_AGENT } });
  const html = await (await get('/')).text();
  const script = /<script[^>]+src="([^"]+\.js)"/.exec(html)?.[1];
  const stylesheet = /<link[^>]+href="([^"]+\.css)"/.exec(html)?.[1];
  let font = /["'(]([^"'()\s]*\/static-media\/[^"'()\s]+\.woff2)/.exec(html)?.[1];
  if (!font && stylesheet) {
    const css = await (await get(stylesheet)).text();
    font = /url\(["']?([^"')]*\/static-media\/[^"')]+\.woff2)/.exec(css)?.[1];
  }
  let photo;
  const slug = pages.product?.split('/').pop();
  if (slug) {
    const product = await (await get(`/api/products/${slug}`)).json();
    // a real /media photo; the dev seed still points at /images/placeholder SVGs, which are listed as such
    photo = product.images?.[0]?.url;
  }

  const lines = [
    '## Cache headers',
    '',
    `| Asset | Path | Status | ${CACHE_KEYS.join(' | ')} |`,
    `|---|---|---|${CACHE_KEYS.map(() => '---').join('|')}|`,
  ];
  for (const [label, ref] of [
    ['hashed JS', script],
    ['font', font],
    [photo?.startsWith('/media/') ? 'photo' : 'photo (seed placeholder, not /media)', photo],
  ]) {
    if (!ref) {
      lines.push(`| ${label} | not found | - |${CACHE_KEYS.map(() => ' -').join(' |')} |`);
      continue;
    }
    const url = absolute(base, ref);
    lines.push(row(label, url, await headersOf(get, url)));
  }

  const timings = [];
  for (let i = 0; i < 5; i++) {
    const start = performance.now();
    const res = await get('/api/health');
    timings.push(performance.now() - start);
    await res.arrayBuffer();
  }
  lines.push(
    '',
    '## TTFB through the tunnel (`/api/health`, 5 sequential requests)',
    '',
    `Median ${Math.round(median(timings))} ms (min ${Math.round(Math.min(...timings))}, max ${Math.round(Math.max(...timings))}).`,
    '',
  );
  return lines.join('\n');
}
