import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

// The NESTO favicon (design round D5): the committed files are the source of truth; scripts/favicon/make-favicon.mjs
// made them once and is never run by a build or CI.
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const APPS = ['storefront', 'admin'];
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const file = (app, name) => readFileSync(join(root, 'apps', app, 'public', name));

/** The entries of an ICO file: size in pixels and the embedded image bytes. */
function icoEntries(buf) {
  expect(buf.readUInt16LE(0)).toBe(0);
  expect(buf.readUInt16LE(2)).toBe(1);
  const count = buf.readUInt16LE(4);
  return Array.from({ length: count }, (_, i) => {
    const at = 6 + i * 16;
    const size = buf[at] || 256;
    const bytes = buf.readUInt32LE(at + 8);
    const offset = buf.readUInt32LE(at + 12);
    return { size, height: buf[at + 1] || 256, data: buf.subarray(offset, offset + bytes) };
  });
}

describe('favicon', () => {
  it('ships the same SVG in both apps: a white square and one ink path', () => {
    const svg = file('storefront', 'favicon.svg').toString('utf8');
    expect(file('admin', 'favicon.svg').toString('utf8')).toBe(svg);
    expect(svg).toMatch(/viewBox="0 0 (\d+) \1"/);
    const size = svg.match(/viewBox="0 0 (\d+)/)[1];
    expect(svg).toContain(`<rect width="${size}" height="${size}" fill="#ffffff"/>`);
    expect(svg.match(/<path /g)).toHaveLength(1);
    expect(svg).toMatch(/<path fill="#111111" d="M[^"]+"/);
    expect(svg).not.toContain('<text');
    expect(svg).not.toContain('prefers-color-scheme');
  });

  for (const app of APPS) {
    it(`${app}: favicon.ico holds PNG entries of 16, 32 and 48 px`, async () => {
      const entries = icoEntries(file(app, 'favicon.ico'));
      expect(entries.map((e) => e.size)).toEqual([16, 32, 48]);
      for (const e of entries) {
        expect(e.height).toBe(e.size);
        expect(e.data.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
        const meta = await sharp(e.data).metadata();
        expect([meta.width, meta.height]).toEqual([e.size, e.size]);
      }
    });

    it(`${app}: the 16 px icon has pure white corners (no frame on a dark tab)`, async () => {
      const [smallest] = icoEntries(file(app, 'favicon.ico'));
      const { data, info } = await sharp(smallest.data).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      const px = (x, y) => [...data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)];
      for (const [x, y] of [
        [0, 0],
        [15, 0],
        [0, 15],
        [15, 15],
      ]) {
        expect(px(x, y)).toEqual([255, 255, 255, 255]);
      }
    });

    it(`${app}: apple-touch-icon.png is 180 × 180`, async () => {
      const meta = await sharp(file(app, 'apple-touch-icon.png')).metadata();
      expect([meta.format, meta.width, meta.height]).toEqual(['png', 180, 180]);
    });

    it(`${app}: index.html links the ICO, then the SVG, then the touch icon`, () => {
      const html = readFileSync(join(root, 'apps', app, 'src', 'index.html'), 'utf8');
      const links = [...html.matchAll(/<link rel="(icon|apple-touch-icon)"[^>]*>/g)].map((m) => m[0]);
      expect(links).toEqual([
        '<link rel="icon" href="favicon.ico" sizes="48x48" />',
        '<link rel="icon" type="image/svg+xml" href="favicon.svg" />',
        '<link rel="apple-touch-icon" href="apple-touch-icon.png" />',
      ]);
    });
  }
});
