import type { AdminVariant } from '@hg/models';
import { descriptionText, sanitizeDescription } from '../catalog/description-html.js';
import {
  changedFields,
  parseAttributeValueInput,
  parseCategoryInput,
  parseProductInput,
  parseRoomInput,
  parseSynonymTerms,
} from './catalog-input.js';
import { activationProblems } from './products-admin.service.js';

const variant = (extra: Partial<AdminVariant> = {}) => ({
  sku: 'alba-300-bg',
  price: 499_000,
  compareAtPrice: null,
  memberPrice: null,
  stock: 2,
  fulfillment: 'in_stock',
  leadTimeDays: 14,
  productionDays: null,
  expectedAt: null,
  active: true,
  widthCm: 300,
  depthCm: 95.04,
  heightCm: 85,
  weightKg: null,
  seatHeightCm: 45,
  seatDepthCm: null,
  chaiseWidthCm: null,
  chaiseDepthCm: null,
  options: { color: 'beige' },
  ...extra,
});

const product = (extra: Record<string, unknown> = {}) => ({
  slug: 'alba-corner-sofa',
  modelName: ' alba ',
  nameHe: 'ספה פינתית אלבה',
  descriptionHe: '<p>ספה <b>רכה</b></p>',
  categoryId: 3,
  roomIds: [1, 1],
  attributes: { style: ['modern'] },
  countryOfOrigin: null,
  warrantyMonths: 12,
  careHe: null,
  requiresAssembly: false,
  active: false,
  sortOrder: 0,
  variants: [variant()],
  ...extra,
});

const fieldOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as { getResponse(): { field: string } }).getResponse().field;
  }
  return null;
};

describe('parseProductInput', () => {
  it('normalizes the model name, SKUs, rooms and dimensions', () => {
    const p = parseProductInput(product());
    expect(p.modelName).toBe('ALBA');
    expect(p.roomIds).toEqual([1]);
    expect(p.variants[0].sku).toBe('ALBA-300-BG');
    expect(p.variants[0].depthCm).toBe(95);
    expect(p.descriptionHe).toBe('<p>ספה <strong>רכה</strong></p>');
  });

  it('points at the field that is wrong', () => {
    expect(fieldOf(() => parseProductInput(product({ slug: 'Alba Sofa' })))).toBe('slug');
    expect(fieldOf(() => parseProductInput(product({ modelName: 'אלבה' })))).toBe('modelName');
    expect(fieldOf(() => parseProductInput(product({ variants: [variant(), variant({ price: 0 })] })))).toBe(
      'variants.1.price',
    );
    expect(fieldOf(() => parseProductInput(product({ variants: [variant({ widthCm: -1 })] })))).toBe(
      'variants.0.widthCm',
    );
    expect(fieldOf(() => parseProductInput(product({ variants: [variant(), variant()] })))).toBe('variants.1.sku');
  });

  it('refuses a member price that is not lower than the price, with its own code', () => {
    const codeAndField = (memberPrice: number) => {
      try {
        parseProductInput(product({ variants: [variant({ memberPrice })] }));
      } catch (e) {
        return (e as { getResponse(): { code: string; field: string } }).getResponse();
      }
      return null;
    };
    expect(codeAndField(499_000)).toMatchObject({ code: 'member_price_not_lower', field: 'variants.0.memberPrice' });
    expect(codeAndField(600_000)).toMatchObject({ code: 'member_price_not_lower' });
    expect(codeAndField(0)).toMatchObject({ code: 'invalid', field: 'variants.0.memberPrice' });
    expect(parseProductInput(product({ variants: [variant({ memberPrice: 450_000 })] })).variants[0]).toMatchObject({
      memberPrice: 450_000,
    });
    expect(
      parseProductInput(product({ variants: [variant({ memberPrice: null })] })).variants[0].memberPrice,
    ).toBeNull();
  });

  it('refuses a "before" price that is not higher than the price (no fake discounts)', () => {
    expect(fieldOf(() => parseProductInput(product({ variants: [variant({ compareAtPrice: 499_000 })] })))).toBe(
      'variants.0.compareAtPrice',
    );
    expect(parseProductInput(product({ variants: [variant({ compareAtPrice: 599_000 })] })).variants[0]).toMatchObject({
      compareAtPrice: 599_000,
    });
  });

  it('takes related picks and auto-fill flags only when sent (decision 67)', () => {
    const none = parseProductInput(product());
    expect('relations' in none || 'goesWithAutofill' in none || 'similarAutofill' in none).toBe(false);

    const p = parseProductInput(
      product({ relations: { goesWith: [7, 3], similar: [] }, goesWithAutofill: false, similarAutofill: true }),
    );
    expect(p).toMatchObject({
      relations: { goesWith: [7, 3], similar: [] },
      goesWithAutofill: false,
      similarAutofill: true,
    });
  });

  it('refuses malformed, duplicate or too many picks, and non-boolean flags', () => {
    const relations = (r: unknown) => fieldOf(() => parseProductInput(product({ relations: r })));
    expect(relations({ goesWith: [1, 1], similar: [] })).toBe('relations.goesWith');
    expect(relations({ goesWith: [], similar: [0] })).toBe('relations.similar');
    expect(relations({ goesWith: ['2'], similar: [] })).toBe('relations.goesWith');
    expect(relations({ goesWith: [] })).toBe('relations.similar');
    expect(relations({ goesWith: Array.from({ length: 51 }, (_, i) => i + 1), similar: [] })).toBe(
      'relations.goesWith',
    );
    expect(relations({ goesWith: Array.from({ length: 50 }, (_, i) => i + 1), similar: [] })).toBeNull();
    expect(relations([])).toBe('relations');
    expect(fieldOf(() => parseProductInput(product({ similarAutofill: 'yes' })))).toBe('similarAutofill');
  });
});

describe('sanitizeDescription', () => {
  it('keeps the basic formatting and drops everything else', () => {
    expect(
      sanitizeDescription(
        '<h1>כותרת</h1><p style="color:red" onclick="x()">טקסט <i>נטוי</i></p><script>alert(1)</script><img src=x>',
      ),
    ).toBe('<h3>כותרת</h3><p>טקסט <em>נטוי</em></p>');
  });

  it('allows only safe links and marks them nofollow', () => {
    expect(sanitizeDescription('<p><a href="https://example.com" rel="x">קישור</a></p>')).toBe(
      '<p><a href="https://example.com" rel="nofollow noopener">קישור</a></p>',
    );
    expect(sanitizeDescription('<p><a href="javascript:alert(1)">רע</a></p>')).toBe('<p>רע</p>');
  });

  it('treats an empty editor as no description', () => {
    expect(sanitizeDescription('<p></p>')).toBe('');
  });

  it('gives search the words without tags', () => {
    expect(descriptionText('<h3>מידות</h3><ul><li>רוחב&nbsp;300</li><li>A &amp; B</li></ul>')).toBe(
      'מידות רוחב 300 A & B',
    );
  });
});

describe('structure inputs', () => {
  it('accepts a color swatch only as #rrggbb', () => {
    expect(parseAttributeValueInput({ code: 'Sand', labelHe: 'חול', swatchHex: '#D8C3A5', sortOrder: 0 })).toEqual({
      code: 'sand',
      labelHe: 'חול',
      swatchHex: '#d8c3a5',
      sortOrder: 0,
    });
    expect(fieldOf(() => parseAttributeValueInput({ code: 'x', labelHe: 'x', swatchHex: 'red', sortOrder: 0 }))).toBe(
      'swatchHex',
    );
  });

  it('needs at least two different words in a synonym group', () => {
    expect(parseSynonymTerms({ terms: [' ספה ', 'sofa', 'ספה'] })).toEqual(['ספה', 'sofa']);
    expect(fieldOf(() => parseSynonymTerms({ terms: ['ספה', 'ספה'] }))).toBe('terms');
  });
});

describe('activationProblems', () => {
  it('needs an active variant, a photo and a visible category', () => {
    const variants = [{ ...variant(), active: false }] as AdminVariant[];
    expect(activationProblems({ variants }, false, 0, 0)).toEqual(['no_variants', 'no_images', 'category_hidden']);
    expect(activationProblems({ variants: [variant() as AdminVariant] }, true, 1, 1)).toEqual([]);
  });

  it('needs a clean product photo among the photos (decision 116)', () => {
    expect(activationProblems({ variants: [variant() as AdminVariant] }, true, 2, 0)).toEqual(['no_clean_photo']);
  });
});

describe('changedFields', () => {
  it('keeps only what changed', () => {
    expect(changedFields({ price: 1, stock: 2, sku: 'A' }, { price: 3, stock: 2, sku: 'A' })).toEqual({
      before: { price: 1 },
      after: { price: 3 },
    });
    expect(changedFields({ a: [1] }, { a: [1] })).toBeNull();
  });
});

describe('category and room header (D4)', () => {
  const category = (extra: Record<string, unknown> = {}) => ({
    slug: 'sofas',
    nameHe: 'ספות',
    parentId: null,
    sortOrder: 1,
    active: true,
    attributeCodes: [],
    ...extra,
  });
  const room = (extra: Record<string, unknown> = {}) => ({
    slug: 'bedroom',
    nameHe: 'חדר שינה',
    sortOrder: 1,
    active: true,
    ...extra,
  });
  const fieldOf = (run: () => unknown) => {
    try {
      run();
    } catch (e) {
      return (e as { getResponse(): { field: string } }).getResponse().field;
    }
    return null;
  };

  it('trims the intro, turns empty into null and collapses line breaks', () => {
    expect(parseCategoryInput(category({ introHe: '  ספות נוחות\nלכל סלון  ' })).introHe).toBe('ספות נוחות לכל סלון');
    expect(parseCategoryInput(category({ introHe: '   ' })).introHe).toBeNull();
    expect(parseCategoryInput(category()).introHe).toBeNull();
    expect(parseRoomInput(room({ introHe: 'שקט\r\n\r\nונעים' })).introHe).toBe('שקט ונעים');
  });

  it('refuses an intro over 300 characters', () => {
    expect(parseCategoryInput(category({ introHe: 'א'.repeat(300) })).introHe).toHaveLength(300);
    expect(fieldOf(() => parseCategoryInput(category({ introHe: 'א'.repeat(301) })))).toBe('introHe');
    expect(fieldOf(() => parseRoomInput(room({ introHe: 5 })))).toBe('introHe');
  });

  it('takes a positive header image id or null', () => {
    expect(parseCategoryInput(category({ headerImageId: 7 })).headerImageId).toBe(7);
    expect(parseRoomInput(room({ headerImageId: null })).headerImageId).toBeNull();
    expect(parseRoomInput(room()).headerImageId).toBeNull();
    expect(fieldOf(() => parseCategoryInput(category({ headerImageId: 0 })))).toBe('headerImageId');
    expect(fieldOf(() => parseRoomInput(room({ headerImageId: '3' })))).toBe('headerImageId');
  });
});
