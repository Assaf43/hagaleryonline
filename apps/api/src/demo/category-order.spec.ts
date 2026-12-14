import { describe, expect, it } from 'vitest';
import { CATEGORIES } from '../seed/seed-data.js';
import { DEMO, DEMO_TRAILING_SEED_CATEGORIES } from './data/index.js';
import { orderedTopCategories } from './load-catalog.js';

const rows = (slugs: readonly string[]) => slugs.map((slug) => ({ slug }));
const slugs = (list: { slug: string }[]) => list.map((c) => c.slug);
const trailing = DEMO_TRAILING_SEED_CATEGORIES as readonly string[];
const seed = CATEGORIES.map((c) => c.slug);
const demo = DEMO.categories.map((c) => c.slug);
const furniture = seed.filter((s) => !trailing.includes(s));

describe('orderedTopCategories (decision 114)', () => {
  it('dev seed or fresh database (same rows either way): the accessories move behind the demo categories, everything else keeps its place', () => {
    expect(slugs(orderedTopCategories(rows([...seed, ...demo]), trailing))).toEqual([
      ...furniture,
      ...demo,
      ...trailing,
    ]);
  });

  it('owner categories keep their place; only the trailing slugs move, in their current relative order', () => {
    const tops = ['sofas', 'cushions', 'zz-owner', 'ottomans', 'armchairs', 'zz-after', ...demo];
    expect(slugs(orderedTopCategories(rows(tops), trailing))).toEqual([
      'sofas',
      'zz-owner',
      'armchairs',
      'zz-after',
      ...demo,
      'cushions',
      'ottomans',
    ]);
  });

  it('missing trailing slugs are skipped, never a failure; none at all leaves the list as it is', () => {
    const tops = [...furniture, 'rugs', ...demo];
    expect(slugs(orderedTopCategories(rows(tops), trailing))).toEqual([...furniture, ...demo, 'rugs']);
    expect(slugs(orderedTopCategories(rows([...furniture, ...demo]), trailing))).toEqual([...furniture, ...demo]);
    expect(orderedTopCategories([], trailing)).toEqual([]);
  });
});
