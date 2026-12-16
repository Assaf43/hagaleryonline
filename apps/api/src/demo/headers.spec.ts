import { describe, expect, it } from 'vitest';
import { LISTING_INTRO_MAX } from '@hg/models';
import { CATEGORIES, ROOMS } from '../seed/seed-data.js';
import { DEMO } from './data/index.js';
import { contentPhotoIds } from './load-content.js';

describe('demo page headers (D4)', () => {
  it('uses only content photos the load stores', () => {
    const stored = new Set(contentPhotoIds(DEMO));
    for (const h of DEMO.headers) if (h.photo !== undefined) expect(stored.has(h.photo), h.slug).toBe(true);
  });

  it('keeps every intro within the admin limit, on one line', () => {
    for (const h of DEMO.headers) {
      expect(h.introHe.length, h.slug).toBeLessThanOrEqual(LISTING_INTRO_MAX);
      expect(h.introHe).not.toMatch(/[\r\n]/);
      expect(h.introHe.trim()).toBe(h.introHe);
    }
  });

  it('names rows that exist after a load, each once', () => {
    const rooms = new Set([...ROOMS.map((r) => r.slug), ...DEMO.rooms.map((r) => r.slug)]);
    const categories = new Set([...flatSlugs(CATEGORIES), ...DEMO.categories.map((c) => c.slug)]);
    for (const h of DEMO.headers) expect((h.table === 'room' ? rooms : categories).has(h.slug), h.slug).toBe(true);
    const keys = DEMO.headers.map((h) => `${h.table}:${h.slug}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('covers every demo room and both layouts', () => {
    for (const r of [...ROOMS, ...DEMO.rooms])
      expect(
        DEMO.headers.some((h) => h.table === 'room' && h.slug === r.slug),
        r.slug,
      ).toBe(true);
    expect(DEMO.headers.some((h) => h.photo === undefined)).toBe(true);
  });
});

function flatSlugs(list: readonly { slug: string; children?: readonly { slug: string }[] }[]): string[] {
  return list.flatMap((c) => [c.slug, ...(c.children ?? []).map((k) => k.slug)]);
}
