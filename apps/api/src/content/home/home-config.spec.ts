import { HomeSectionKind as DbKind } from '../../generated/prisma/client.js';
import { parseHomeInput } from '../content-admin-input.js';
import { configJson, homeAudit, storedConfig } from './home-config.js';

const row = (kind: DbKind, config: unknown) => storedConfig({ kind, config });

describe('home sections of design round D3 (decision 120)', () => {
  it('a products row saved before D3 reads as a grid (B2); a row keeps its layout', () => {
    expect(row(DbKind.PRODUCTS, { source: { kind: 'bestsellers' }, count: 8 })).toEqual({
      kind: 'products',
      source: { kind: 'bestsellers' },
      count: 8,
      layout: 'grid',
    });
    expect(row(DbKind.PRODUCTS, { source: { kind: 'sale' }, count: 4, layout: 'row' })).toMatchObject({
      source: { kind: 'sale' },
      layout: 'row',
    });
    expect(row(DbKind.PRODUCTS, { source: { kind: 'sale' }, count: 4, layout: 'carousel' })).toMatchObject({
      layout: 'grid',
    });
  });

  it('a category strip reads leniently: missing flags are on, ids deduplicated and capped at 12', () => {
    expect(row(DbKind.CATEGORY_STRIP, {})).toEqual({
      kind: 'category_strip',
      categoryIds: [],
      newTile: true,
      saleTile: true,
    });
    const many = Array.from({ length: 15 }, (_, i) => i + 1);
    expect(row(DbKind.CATEGORY_STRIP, { categoryIds: [3, 3, ...many, -1], newTile: false })).toMatchObject({
      categoryIds: [3, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12],
      newTile: false,
      saleTile: true,
    });
  });

  it('room cards and the newsletter have no settings', () => {
    expect(row(DbKind.ROOM_CARDS, { junk: 1 })).toEqual({ kind: 'room_cards' });
    expect(row(DbKind.NEWSLETTER, null)).toEqual({ kind: 'newsletter' });
    expect(configJson({ kind: 'newsletter' })).toEqual({});
  });

  it('configJson keeps the strip flags and the row layout', () => {
    expect(configJson({ kind: 'category_strip', categoryIds: [2], newTile: true, saleTile: false })).toEqual({
      categoryIds: [2],
      newTile: true,
      saleTile: false,
    });
    expect(configJson({ kind: 'products', source: { kind: 'sale' }, count: 8, layout: 'row' })).toEqual({
      source: { kind: 'sale' },
      count: 8,
      layout: 'row',
    });
  });

  it('the audit line names the new settings', () => {
    const view = homeAudit([
      {
        titleHe: null,
        visible: true,
        config: { kind: 'category_strip', categoryIds: [], newTile: true, saleTile: false },
      },
      {
        titleHe: 'מבצעים',
        visible: true,
        config: { kind: 'products', source: { kind: 'sale' }, count: 8, layout: 'row' },
      },
    ]);
    expect(view['מקום 1']).toBe('פס קטגוריות · מוצג · קטגוריות: כל סוגי הרהיטים · אריח "חדש": כן · אריח "מבצעים": לא');
    expect(view['מקום 2']).toBe('שורת מוצרים · "מבצעים" · מוצג · מקור: כל המוצרים במבצע · 8 מוצרים · שורה נגללת');
  });
});

describe('parseHomeInput (D3)', () => {
  const one = (section: Record<string, unknown>) =>
    parseHomeInput({ sections: [{ titleHe: null, visible: true, ...section }] })[0];
  const field = (section: Record<string, unknown>) => {
    try {
      one(section);
    } catch (e) {
      return (e as { getResponse(): { field?: string } }).getResponse().field;
    }
    return 'no error';
  };

  it('a products row without a layout is a grid; an unknown layout is refused', () => {
    expect(one({ kind: 'products', source: { kind: 'sale' }, count: 8 })).toMatchObject({ layout: 'grid' });
    expect(field({ kind: 'products', source: { kind: 'sale' }, count: 8, layout: 'wall' })).toBe('sections.0.layout');
  });

  it('a category strip takes 0 to 12 distinct ids and both flags (B2)', () => {
    expect(one({ kind: 'category_strip', categoryIds: [], newTile: true, saleTile: false })).toEqual({
      kind: 'category_strip',
      categoryIds: [],
      newTile: true,
      saleTile: false,
      titleHe: null,
      visible: true,
    });
    const thirteen = Array.from({ length: 13 }, (_, i) => i + 1);
    expect(field({ kind: 'category_strip', categoryIds: thirteen, newTile: true, saleTile: true })).toBe(
      'sections.0.categoryIds',
    );
    expect(field({ kind: 'category_strip', categoryIds: [2, 2], newTile: true, saleTile: true })).toBe(
      'sections.0.categoryIds',
    );
    expect(field({ kind: 'category_strip', categoryIds: [], saleTile: true })).toBe('sections.0.newTile');
  });

  it('room cards and newsletter need nothing', () => {
    expect(one({ kind: 'room_cards' })).toMatchObject({ kind: 'room_cards' });
    expect(one({ kind: 'newsletter' })).toMatchObject({ kind: 'newsletter' });
  });
});
