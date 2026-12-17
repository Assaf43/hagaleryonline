/**
 * Pure helpers for the Lighthouse baseline: medians over several runs and the markdown table. Covered by
 * scripts/perf-summary.spec.mjs.
 */

/** The user-agent of the perf scripts' own requests (never Node's default, which the local stack rejects). */
export const PERF_USER_AGENT = 'nesto-perf';

/**
 * @param {(number | null)[]} values nulls are ignored
 * @returns {number | null} null when there is nothing to take the median of
 */
export function median(values) {
  const sorted = values.filter((v) => v !== null && v !== undefined).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * The headers to send to `url`: the credentials only when it is on the same origin as `base` (a script, font or photo
 * address read from a page may point anywhere, or be protocol-relative).
 * @param {string} url absolute, protocol-relative or a path
 * @param {string} base
 * @param {Record<string, string>} headers
 */
export function authFor(url, base, headers) {
  try {
    return new URL(url, base).origin === new URL(base).origin ? headers : {};
  } catch {
    return {};
  }
}

const num = (lhr, id) => lhr.audits?.[id]?.numericValue ?? null;
const requests = (lhr) => lhr.audits?.['network-requests']?.details?.items ?? [];
const sumType = (lhr, type) =>
  requests(lhr)
    .filter((r) => r.resourceType === type)
    .reduce((total, r) => total + (r.transferSize ?? 0), 0);
// Lighthouse 13 lists the LCP element as a node item of the LCP breakdown insight
const lcpSelector = (lhr) => {
  const items = lhr.audits?.['lcp-breakdown-insight']?.details?.items ?? [];
  return items.find((item) => item.type === 'node')?.selector ?? '';
};

/**
 * @param {object[]} runs Lighthouse result objects (LHR) of one page
 * @returns {{ lcp: number; cls: number; tbt: number; fcp: number; ttfb: number; transferBytes: number;
 *   jsBytes: number; lcpElement: string; fontRequests: number }}
 */
export function summarize(runs) {
  if (!runs.length) throw new Error('no Lighthouse runs to summarize');
  const med = (pick) => median(runs.map(pick));
  const lcp = med((r) => num(r, 'largest-contentful-paint'));
  // the element comes from the run whose LCP is nearest the median (the first on a tie)
  const dist = (r) => Math.abs((num(r, 'largest-contentful-paint') ?? Infinity) - (lcp ?? 0));
  const nearest = runs.reduce((best, r) => (dist(r) < dist(best) ? r : best));
  return {
    lcp,
    cls: med((r) => num(r, 'cumulative-layout-shift')),
    tbt: med((r) => num(r, 'total-blocking-time')),
    fcp: med((r) => num(r, 'first-contentful-paint')),
    ttfb: med((r) => num(r, 'server-response-time')),
    transferBytes: med((r) => num(r, 'total-byte-weight')),
    jsBytes: med((r) => (requests(r).length ? sumType(r, 'Script') : null)),
    lcpElement: lcpSelector(nearest),
    fontRequests: med((r) => (requests(r).length ? requests(r).filter((q) => q.resourceType === 'Font').length : null)),
  };
}

const ms = (v) => (v === null ? 'n/a' : `${Math.round(v)} ms`);
const kb = (v) => (v === null ? 'n/a' : (v / 1024).toFixed(0));
const cls = (v) => (v === null ? 'n/a' : v.toFixed(3));

/** @param {Record<string, ReturnType<typeof summarize>>} summaries by page name */
export function toMarkdown(summaries) {
  const lines = ['| Page | LCP | CLS | TBT | FCP | TTFB | JS KB | Transfer KB |', '|---|---|---|---|---|---|---|---|'];
  for (const [page, s] of Object.entries(summaries)) {
    lines.push(
      `| ${page} | ${ms(s.lcp)} | ${cls(s.cls)} | ${ms(s.tbt)} | ${ms(s.fcp)} | ${ms(s.ttfb)} | ${kb(s.jsBytes)} | ${kb(s.transferBytes)} |`,
    );
  }
  lines.push('', '| Page | LCP element | Font requests |', '|---|---|---|');
  for (const [page, s] of Object.entries(summaries)) {
    lines.push(`| ${page} | \`${s.lcpElement || 'n/a'}\` | ${s.fontRequests ?? 'n/a'} |`);
  }
  return lines.join('\n') + '\n';
}

/**
 * Origins other than `base` that a run requested (data: / blob: ignored). Lighthouse's extra headers can travel to such
 * origins. A failed request (status -1) counts too, since it may have failed after the header was sent, unless its URL
 * matches one of `blocked` (Chrome's --blocked-url-patterns globs: those never leave the browser).
 * @param {object} lhr
 * @param {string} base
 * @param {string[]} [blocked]
 * @returns {string[]}
 */
export function foreignOrigins(lhr, base, blocked = []) {
  const own = new URL(base).origin;
  const found = new Set();
  const isBlocked = (href) =>
    blocked.some((glob) =>
      new RegExp(
        `^${glob
          .split('*')
          .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
          .join('.*')}$`,
      ).test(href),
    );
  for (const item of lhr.audits?.['network-requests']?.details?.items ?? []) {
    let url;
    try {
      url = new URL(item.url);
    } catch {
      continue;
    }
    if (url.protocol === 'data:' || url.protocol === 'blob:' || url.protocol === 'about:') continue;
    if ((item.statusCode ?? 0) <= 0 && isBlocked(url.href)) continue;
    if (url.origin !== own) found.add(url.origin);
  }
  return [...found];
}
