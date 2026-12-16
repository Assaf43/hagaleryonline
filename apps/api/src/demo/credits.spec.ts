import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRODUCTS } from '../seed/seed-data.js';
import {
  cleanSourceCounts,
  photosSharedAcrossProducts,
  renderCredits,
  renderPreview,
  singlePhotoProducts,
} from './credits.js';
import { DEMO } from './data/index.js';
import { loadManifest } from './manifest.js';

const manifest = loadManifest();
const HOSTS = new Set(['unsplash.com', 'images.unsplash.com', 'pexels.com', 'images.pexels.com']);
const host = (url: string) => new URL(url).hostname.replace(/^www\./, '');

describe('demo photo manifest (decision 114)', () => {
  it('has every spec field on every entry', () => {
    expect(manifest.length).toBeGreaterThan(0);
    for (const p of manifest) {
      for (const field of ['id', 'pageUrl', 'author', 'authorUrl', 'licenseName', 'licenseUrl', 'downloadUrl'] as const)
        expect(String(p[field]).trim(), `${p.id}.${field}`).not.toBe('');
      expect(['unsplash', 'pexels'], p.id).toContain(p.source);
      expect(Number.isInteger(p.width) && p.width > 0, p.id).toBe(true);
      expect(Number.isInteger(p.height) && p.height > 0, p.id).toBe(true);
      expect(p.target, p.id).toBeDefined();
    }
  });

  it('uses only allowed hosts, never Unsplash+', () => {
    for (const p of manifest)
      for (const url of [p.pageUrl, p.downloadUrl, p.authorUrl, p.licenseUrl]) {
        expect(new URL(url).protocol, p.id).toBe('https:');
        expect(host(url), `${p.id}: ${url}`).not.toBe('plus.unsplash.com');
        if (url !== p.licenseUrl) expect(HOSTS.has(host(url)), `${p.id}: ${url}`).toBe(true);
      }
  });

  it('has unique ids and download URLs', () => {
    expect(new Set(manifest.map((p) => p.id)).size).toBe(manifest.length);
    expect(new Set(manifest.map((p) => p.downloadUrl)).size).toBe(manifest.length);
  });

  it('gives every product at least one photo, and at least two except the listed ones', () => {
    const counts = new Map<string, number>();
    for (const p of manifest)
      if (p.target.kind === 'product') counts.set(p.target.slug, (counts.get(p.target.slug) ?? 0) + 1);
    const slugs = [...PRODUCTS.map((p) => p.slug), ...DEMO.products.map((p) => p.slug)];
    expect([...counts.keys()].filter((s) => !slugs.includes(s))).toEqual([]);
    for (const slug of slugs) expect(counts.get(slug) ?? 0, slug).toBeGreaterThanOrEqual(1);
    expect(singlePhotoProducts(manifest)).toEqual([]);
  });

  it('gives every product photo a role, and every product exactly one clean, product-level photo (E1)', () => {
    const clean = new Map<string, number>();
    for (const p of manifest) {
      if (p.target.kind !== 'product') {
        expect(p.role, p.id).toBeUndefined();
        continue;
      }
      expect(['clean', 'room'], p.id).toContain(p.role);
      if (p.role === 'clean') {
        clean.set(p.target.slug, (clean.get(p.target.slug) ?? 0) + 1);
        expect(p.id, p.id).toBe(`${p.target.slug}-clean`);
        expect(p.target.color, p.id).toBeUndefined();
        expect(['packshot', 'plain-background', 'tight-crop'], p.id).toContain(p.cleanSource);
        expect(Math.max(p.width, p.height), p.id).toBeGreaterThanOrEqual(1600);
        // Square: either padded by `fetch`, or the download address crops it to a square.
        if (p.squareFit !== 'pad') {
          const url = new URL(p.downloadUrl);
          expect(url.searchParams.get('fit'), p.id).toBe('crop');
          expect(url.searchParams.get('w'), p.id).toBe(url.searchParams.get('h'));
        }
      } else {
        expect(p.cleanSource, p.id).toBeUndefined();
        expect(p.squareFit, p.id).toBeUndefined();
      }
    }
    for (const slug of [...PRODUCTS.map((p) => p.slug), ...DEMO.products.map((p) => p.slug)])
      expect(clean.get(slug), slug).toBe(1);
    const counts = cleanSourceCounts(manifest);
    expect(counts.packshot + counts['plain-background'] + counts['tight-crop']).toBe(clean.size);
  });

  it('never uses one source photo for two products (E2)', () => {
    expect(photosSharedAcrossProducts(manifest)).toEqual([]);
    const [a, b] = manifest.filter((p) => p.role === 'clean');
    const copy = { ...b!, pageUrl: a!.pageUrl, downloadUrl: `${a!.downloadUrl}&w=10` };
    expect(photosSharedAcrossProducts([a!, copy])).toHaveLength(2);
  });

  it('keeps CREDITS.md equal to the rendered credits', () => {
    const file = readFileSync(join(import.meta.dirname, 'CREDITS.md'), 'utf8');
    expect(file).toBe(renderCredits(manifest));
  });

  it('renders a preview with the count, the size estimate and no downloads', () => {
    const html = renderPreview(manifest);
    expect(html).toContain(`<b>${manifest.length}</b>`);
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('storage/demo-source/');
    expect(html).toContain('w=400');
    expect(html).toContain('fenna-metal-chair');
    expect(html).toContain('MB');
    expect(html).toContain('משבצת 1');
    expect(html).toContain('משבצת 2');
  });
});
