import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { median, summarize, toMarkdown } from '../e2e/perf/summary.mjs';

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
