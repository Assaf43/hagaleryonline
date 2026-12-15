import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { authFor, foreignOrigins, median, summarize, toMarkdown } from '../e2e/perf/summary.mjs';

const lhr = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));

describe('median', () => {
  it('takes the middle value, the mean of the two middle ones for an even count', () => {
    expect(median([3, 1, 2, 5, 4])).toBe(3);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([7])).toBe(7);
  });
});

describe('summarize', () => {
  const s = summarize([lhr('lhr-a.json'), lhr('lhr-b.json')]);
  it('gives the medians', () => {
    expect(s.lcp).toBe(2500);
    expect(s.cls).toBeCloseTo(0.2);
    expect(s.tbt).toBe(200);
    expect(s.fcp).toBe(1200);
    expect(s.ttfb).toBe(300);
    expect(s.transferBytes).toBe(600000);
    expect(s.jsBytes).toBe(225000);
    expect(s.fontRequests).toBe(1);
  });
  it('names the LCP element of the run nearest the median', () => {
    expect(s.lcpElement).toBe('main > img.hero');
  });
});

describe('toMarkdown', () => {
  it('has the header row and one line per page', () => {
    const md = toMarkdown({ home: summarize([lhr('lhr-a.json')]) });
    expect(md).toContain('| Page | LCP | CLS | TBT | FCP | TTFB | JS KB | Transfer KB |');
    expect(md).toContain('| home |');
  });
});

describe('median with nothing to measure', () => {
  it('is null for an empty list and ignores null values', () => {
    expect(median([])).toBeNull();
    expect(median([null, 4, null, 2])).toBe(3);
    expect(median([null])).toBeNull();
  });
});

describe('missing audits', () => {
  it('summarize gives null for a metric no run has and toMarkdown shows n/a', () => {
    const bare = { audits: { 'largest-contentful-paint': { numericValue: 1000 } } };
    const s = summarize([bare]);
    expect(s.lcp).toBe(1000);
    expect(s.cls).toBeNull();
    expect(s.ttfb).toBeNull();
    expect(toMarkdown({ x: s })).toContain('| x | 1000 ms | n/a | n/a | n/a | n/a |');
  });
  it('summarize of no runs is a clear error', () => {
    expect(() => summarize([])).toThrow('no Lighthouse runs');
  });
});

describe('authFor', () => {
  const base = 'https://staging.example.com';
  const headers = { Authorization: 'Basic x' };
  it('sends the credentials to the same origin only', () => {
    expect(authFor('https://staging.example.com/a.js', base, headers)).toEqual(headers);
    expect(authFor('/a.js', base, headers)).toEqual(headers);
    expect(authFor('https://cdn.example.net/a.js', base, headers)).toEqual({});
    expect(authFor('//cdn.example.net/a.js', base, headers)).toEqual({});
    expect(authFor('http://staging.example.com/a.js', base, headers)).toEqual({});
    expect(authFor('https://staging.example.com.evil.net/a.js', base, headers)).toEqual({});
  });
});

describe('foreignOrigins', () => {
  const base = 'https://staging.example.com';
  const item = (url, statusCode = 200) => ({ url, statusCode });
  const lhr = (...items) => ({ audits: { 'network-requests': { details: { items } } } });
  it('lists every other origin that got a request, once', () => {
    const run = lhr(
      item('https://staging.example.com/a.js'),
      item('https://static.cloudflareinsights.com/beacon.min.js'),
      item('https://static.cloudflareinsights.com/other.js'),
      item('http://staging.example.com/insecure'),
      item('data:image/png;base64,AAAA'),
    );
    expect(foreignOrigins(run, base)).toEqual(['https://static.cloudflareinsights.com', 'http://staging.example.com']);
  });
  it('is empty when everything is on the base origin', () => {
    expect(foreignOrigins(lhr(item('https://staging.example.com/')), base)).toEqual([]);
    expect(foreignOrigins({ audits: {} }, base)).toEqual([]);
  });
  // 9d-1 minor: a failed request (-1) may still have carried the header (reset after sending); only a request that
  // matches a block pattern is known never to have left the browser.
  it('counts failed (-1) requests unless they match a block pattern', () => {
    const blocked = ['*cloudflareinsights.com*'];
    expect(foreignOrigins(lhr(item('https://static.cloudflareinsights.com/b.js', -1)), base, blocked)).toEqual([]);
    expect(foreignOrigins(lhr(item('https://cdn.example.net/x.js', -1)), base, blocked)).toEqual([
      'https://cdn.example.net',
    ]);
    expect(foreignOrigins(lhr(item('https://static.cloudflareinsights.com/b.js', -1)), base)).toEqual([
      'https://static.cloudflareinsights.com',
    ]);
  });
});
