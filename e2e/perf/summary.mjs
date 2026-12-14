/**
 * Pure helpers for the Lighthouse baseline: medians over several runs and the markdown table. Covered by
 * scripts/perf-summary.spec.mjs.
 */

/** @param {number[]} values */
export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const num = (lhr, id) => lhr.audits?.[id]?.numericValue ?? 0;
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
  const med = (pick) => median(runs.map(pick));
  const lcp = med((r) => num(r, 'largest-contentful-paint'));
  // the element comes from the run whose LCP is nearest the median (the first on a tie)
  const nearest = runs.reduce((best, r) =>
    Math.abs(num(r, 'largest-contentful-paint') - lcp) < Math.abs(num(best, 'largest-contentful-paint') - lcp)
      ? r
      : best,
  );
  return {
    lcp,
    cls: med((r) => num(r, 'cumulative-layout-shift')),
    tbt: med((r) => num(r, 'total-blocking-time')),
    fcp: med((r) => num(r, 'first-contentful-paint')),
    ttfb: med((r) => num(r, 'server-response-time')),
    transferBytes: med((r) => num(r, 'total-byte-weight')),
    jsBytes: med((r) => sumType(r, 'Script')),
    lcpElement: lcpSelector(nearest),
    fontRequests: med((r) => requests(r).filter((q) => q.resourceType === 'Font').length),
  };
}

const ms = (v) => `${Math.round(v)} ms`;
const kb = (v) => (v / 1024).toFixed(0);

/** @param {Record<string, ReturnType<typeof summarize>>} summaries by page name */
export function toMarkdown(summaries) {
  const lines = ['| Page | LCP | CLS | TBT | FCP | TTFB | JS KB | Transfer KB |', '|---|---|---|---|---|---|---|---|'];
  for (const [page, s] of Object.entries(summaries)) {
    lines.push(
      `| ${page} | ${ms(s.lcp)} | ${s.cls.toFixed(3)} | ${ms(s.tbt)} | ${ms(s.fcp)} | ${ms(s.ttfb)} | ${kb(s.jsBytes)} | ${kb(s.transferBytes)} |`,
    );
  }
  lines.push('', '| Page | LCP element | Font requests |', '|---|---|---|');
  for (const [page, s] of Object.entries(summaries)) {
    lines.push(`| ${page} | \`${s.lcpElement || 'n/a'}\` | ${s.fontRequests} |`);
  }
  return lines.join('\n') + '\n';
}
