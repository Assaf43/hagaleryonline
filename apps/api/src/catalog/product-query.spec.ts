import type { CatalogSnapshot, SnapshotCategory, SnapshotProduct, SnapshotVariant } from './catalog-snapshot.js';
import type { SaleRule } from '../promotions/sale-price.js';
import { queryProducts } from './product-query.js';

const NOW = new Date('2026-10-26T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

function category(id: number, slug: string, parentId: number | null, attributeCodes: string[] = []): SnapshotCategory {
  return { id, slug, nameHe: slug, parentId, sortOrder: id, descendantIds: new Set([id]), pathIds: [], attributeCodes };
}

let variantId = 0;
function variant(price: number, width: number, options: Record<string, string>, extra: Partial<SnapshotVariant> = {}) {
  return {
    id: ++variantId,
    sku: `SKU-${variantId}`,
    price,
    compareAtPrice: null,
    memberPrice: null,
    fulfillment: 'in_stock' as const,
    leadTimeDays: 14,
    sortOrder: 0,
    widthCm: width,
    depthCm: 90,
    options: new Map(Object.entries(options)),
    ...extra,
  };
}

function product(
  id: number,
  categoryId: number,
  variants: SnapshotVariant[],
  extra: Partial<SnapshotProduct> = {},
): SnapshotProduct {
  return {
    id,
    slug: `p-${id}`,
    modelName: `P${id}`,
    nameHe: `מוצר ${id}`,
    categoryId,
    roomSlugs: new Set(['living-room']),
    sortOrder: id,
    popularity: 0,
    createdAt: daysAgo(100),
    updatedAt: daysAgo(100),
    goesWithAutofill: true,
    similarAutofill: true,
    picks: { goesWith: [], similar: [] },
    attributes: new Map(),
    variants,
    image: { url: `/p/${id}.webp`, altHe: `מוצר ${id}` } as SnapshotProduct['image'],
    colorImages: new Map(),
    bestseller: false,
    imageColor: null,
    roomImage: null,
    colorRoomImages: new Map(),
    anyRoomImage: null,
    ...extra,
  };
}

/** sofas(1) → corner(2); armchairs(3). Colors per variant, style per product. */
function buildSnapshot(products: SnapshotProduct[]): CatalogSnapshot {
  const sofas = category(1, 'sofas', null, ['color', 'style']);
  const corner = category(2, 'corner-sofas', 1);
  const armchairs = category(3, 'armchairs', null, ['color']);
  sofas.descendantIds.add(2);
  sofas.pathIds = [1];
  corner.pathIds = [1, 2];
  armchairs.pathIds = [3];
  const categoriesById = new Map([sofas, corner, armchairs].map((c) => [c.id, c]));
  const values = (entries: [string, string, number][]) =>
    new Map(entries.map(([code, labelHe, sortOrder]) => [code, { code, labelHe, hex: null, sortOrder }]));
  return {
    products,
    categoriesById,
    categories: new Map([...categoriesById.values()].map((c) => [c.slug, c])),
    rooms: new Map([['living-room', { id: 1, slug: 'living-room', nameHe: 'סלון', sortOrder: 0 }]]),
    attributes: new Map([
      [
        'color',
        {
          code: 'color',
          nameHe: 'צבע',
          scope: 'variant',
          filterable: true,
          sortOrder: 0,
          values: values([
            ['beige', 'בז׳', 0],
            ['gray', 'אפור', 1],
            ['olive', 'זית', 2],
          ]),
        },
      ],
      [
        'style',
        {
          code: 'style',
          nameHe: 'סגנון',
          scope: 'product',
          filterable: true,
          sortOrder: 1,
          values: values([
            ['modern', 'מודרני', 0],
            ['nordic', 'נורדי', 1],
          ]),
        },
      ],
    ]),
  };
}

const run = (
  snapshot: CatalogSnapshot,
  query: Parameters<typeof queryProducts>[1],
  searchScores?: Map<number, number>,
  saleRules: SaleRule[] = [],
) => queryProducts(snapshot, query, { now: NOW, searchScores, saleRules });

let ruleId = 100;
const saleOn = (target: SaleRule['target'], targetIds: number[], percent: number): SaleRule => ({
  id: ++ruleId,
  percent,
  target,
  targetIds,
  startsAt: null,
  endsAt: null,
});

describe('queryProducts', () => {
  const alba = product(1, 2, [variant(500_000, 300, { color: 'beige' }), variant(450_000, 260, { color: 'gray' })], {
    attributes: new Map([['style', new Set(['modern'])]]),
    popularity: 10,
  });
  const nora = product(2, 1, [variant(380_000, 220, { color: 'olive' })], {
    attributes: new Map([['style', new Set(['nordic'])]]),
    popularity: 50,
    createdAt: daysAgo(3),
  });
  const luna = product(3, 3, [variant(150_000, 78, { color: 'olive' })]);
  const snapshot = buildSnapshot([alba, nora, luna]);

  it('includes sub-categories when listing a parent category', () => {
    expect(run(snapshot, { category: 'sofas' }).items.map((i) => i.modelName)).toEqual(['P1', 'P2']);
    expect(run(snapshot, { category: 'corner-sofas' }).items.map((i) => i.modelName)).toEqual(['P1']);
  });

  it('returns nothing for an unknown category or room', () => {
    expect(run(snapshot, { category: 'nope' }).total).toBe(0);
    expect(run(snapshot, { room: 'kitchen' }).total).toBe(0);
  });

  it('needs one variant that passes every variant filter at once', () => {
    // ALBA has a beige 300 cm and a gray 260 cm — no beige 260 cm.
    expect(run(snapshot, { attributes: { color: ['beige'] }, maxWidth: 270 }).total).toBe(0);
    expect(run(snapshot, { attributes: { color: ['gray'] }, maxWidth: 270 }).items[0].modelName).toBe('P1');
  });

  it('prices the card by the cheapest variant that matches the filters', () => {
    const [card] = run(snapshot, { category: 'corner-sofas', attributes: { color: ['beige'] } }).items;
    expect(card.priceFrom).toBe(500_000);
    expect(card.hasPriceRange).toBe(true);
    expect(card.swatches.map((s) => s.code)).toEqual(['beige', 'gray']);
  });

  it('counts each facet as if its own selection were cleared (disjunctive)', () => {
    const result = run(snapshot, { category: 'sofas', attributes: { color: ['olive'] } });
    expect(result.total).toBe(1);
    const color = result.facets.find((f) => f.code === 'color')!;
    expect(color.values.map((v) => [v.code, v.count, v.selected])).toEqual([
      ['beige', 1, false],
      ['gray', 1, false],
      ['olive', 1, true],
    ]);
    const style = result.facets.find((f) => f.code === 'style')!;
    expect(style.values.map((v) => [v.code, v.count])).toEqual([['nordic', 1]]);
  });

  it('only shows facets of the categories in scope, and hides empty values', () => {
    const result = run(snapshot, { category: 'armchairs' });
    expect(result.facets.map((f) => f.code)).toEqual(['color']);
    expect(result.facets[0].values.map((v) => v.code)).toEqual(['olive']);
  });

  it('reports range bounds that ignore their own filter', () => {
    const result = run(snapshot, { category: 'sofas', minWidth: 250 });
    expect(result.total).toBe(1);
    expect(result.ranges.width).toEqual({ min: 220, max: 300 });
    expect(result.ranges.price).toEqual({ min: 450_000, max: 500_000 });
  });

  it('sorts by price, popularity and date', () => {
    const names = (sort: 'price_asc' | 'price_desc' | 'bestsellers' | 'newest') =>
      run(snapshot, { sort }).items.map((i) => i.modelName);
    expect(names('price_asc')).toEqual(['P3', 'P2', 'P1']);
    expect(names('price_desc')).toEqual(['P1', 'P2', 'P3']);
    expect(names('bestsellers')).toEqual(['P2', 'P1', 'P3']);
    expect(names('newest')[0]).toBe('P2');
  });

  it('orders search results by relevance unless a sort is chosen', () => {
    const scores = new Map([
      [3, 2],
      [1, 1],
    ]);
    expect(run(snapshot, {}, scores).items.map((i) => i.modelName)).toEqual(['P3', 'P1']);
    expect(run(snapshot, { sort: 'price_desc' }, scores).items.map((i) => i.modelName)).toEqual(['P1', 'P3']);
  });

  describe('page header and width chips (D4)', () => {
    const header = { introHe: 'ספות לכל סלון', image: null };
    const widths = [150, 190, 230, 270].map((w, i) =>
      product(10 + i, 1, [variant(200_000, w, { color: i % 2 ? 'gray' : 'beige' })]),
    );
    const withHeaders = () => {
      const snap = buildSnapshot([...widths, luna]);
      snap.categories.get('sofas')!.header = header;
      snap.rooms.get('living-room')!.header = { introHe: null, image: { url: '/m/room.webp', altHe: '' } };
      return snap;
    };

    it("gives the category or room header, never a parent's, and none for search or sale", () => {
      const snap = withHeaders();
      expect(run(snap, { category: 'sofas' }).header).toEqual(header);
      expect(run(snap, { category: 'corner-sofas' }).header).toBeNull();
      expect(run(snap, { room: 'living-room' }).header?.image?.url).toBe('/m/room.webp');
      expect(run(snap, { q: 'x' }, new Map([[10, 1]])).header).toBeNull();
      expect(run(snap, { onSale: true }).header).toBeNull();
      expect(run(snap, {}).header).toBeNull();
    });

    it('gives width chips on category and room pages only', () => {
      const snap = withHeaders();
      expect(run(snap, { category: 'sofas' }).widthBuckets).toEqual([
        { minWidth: null, maxWidth: 189, count: 1 },
        { minWidth: 190, maxWidth: 229, count: 1 },
        { minWidth: 230, maxWidth: null, count: 2 },
      ]);
      expect(run(snap, { room: 'living-room' }).widthBuckets.length).toBeGreaterThan(1);
      expect(run(snap, {}).widthBuckets).toEqual([]);
      expect(run(snap, { q: 'x' }, new Map(widths.map((p) => [p.id, 1]))).widthBuckets).toEqual([]);
    });

    it('keeps the chip edges while other filters change the counts, and ignores its own width filter', () => {
      const snap = withHeaders();
      expect(run(snap, { category: 'sofas', attributes: { color: ['gray'] } }).widthBuckets).toEqual([
        { minWidth: 190, maxWidth: 229, count: 1 },
        { minWidth: 230, maxWidth: null, count: 1 },
      ]);
      expect(run(snap, { category: 'sofas', minWidth: 190, maxWidth: 229 }).widthBuckets).toHaveLength(3);
    });
  });

  it('pages the results', () => {
    const result = run(snapshot, { sort: 'price_asc', page: 2, pageSize: 2 });
    expect(result.items.map((i) => i.modelName)).toEqual(['P1']);
    expect([result.total, result.page, result.pageSize]).toEqual([3, 2, 2]);
  });

  it('marks discounts, new products and the fastest delivery', () => {
    const sale = product(4, 3, [
      variant(
        80_000,
        60,
        { color: 'gray' },
        { compareAtPrice: 100_000, fulfillment: 'made_to_order', leadTimeDays: 40 },
      ),
      variant(90_000, 60, { color: 'beige' }, { leadTimeDays: 7 }),
    ]);
    const [card] = run(buildSnapshot([sale, nora]), { category: 'armchairs' }).items;
    expect(card.discountPercent).toBe(20);
    expect(card.struckFrom).toBe(100_000);
    expect([card.fulfillment, card.leadTimeDays]).toEqual(['in_stock', 7]);
    expect(run(buildSnapshot([nora]), {}).items[0].isNew).toBe(true);
  });

  it('filters and counts delivery modes', () => {
    const preOrder = product(5, 3, [variant(100_000, 60, { color: 'gray' }, { fulfillment: 'pre_order' })]);
    const result = run(buildSnapshot([luna, preOrder]), { fulfillment: ['pre_order'] });
    expect(result.items.map((i) => i.modelName)).toEqual(['P5']);
    expect(result.fulfillment).toEqual([
      { mode: 'in_stock', count: 1, selected: false },
      { mode: 'pre_order', count: 1, selected: true },
    ]);
  });

  describe('memberPriceFrom', () => {
    const item = (p: SnapshotProduct, query: Parameters<typeof run>[1] = {}) => run(buildSnapshot([p]), query).items[0];

    it('is null without member prices', () => {
      expect(item(alba).memberPriceFrom).toBeNull();
      expect(item(alba).memberPriceFromRegular).toBeNull();
    });

    it('is the lowest memberPrice ?? price over the variants, when one has a member price', () => {
      const p = product(
        7,
        2,
        [
          variant(500_000, 300, { color: 'beige' }, { memberPrice: 470_000 }),
          variant(450_000, 260, { color: 'gray' }),
          variant(520_000, 280, { color: 'olive' }, { memberPrice: 400_000 }),
        ],
        { attributes: new Map([['style', new Set(['modern'])]]) },
      );
      const card = item(p);
      expect(card.memberPriceFrom).toBe(400_000);
      expect(card.priceFrom).toBe(450_000);
      // The member strikes the regular price of the variant that gives 400 (B 520), not the cheapest one (A 450).
      expect(card.memberPriceFromRegular).toBe(520_000);
    });

    it('memberPriceFromRegular on a tie is the lowest regular price (nothing to strike when no variant saves)', () => {
      const p = product(9, 2, [
        variant(450_000, 260, { color: 'gray' }),
        variant(520_000, 280, { color: 'olive' }, { memberPrice: 450_000 }),
      ]);
      expect(item(p)).toMatchObject({ memberPriceFrom: 450_000, memberPriceFromRegular: 450_000 });
    });

    it('looks only at the variants the filters leave on the card', () => {
      const p = product(8, 2, [
        variant(500_000, 300, { color: 'beige' }, { memberPrice: 470_000 }),
        variant(450_000, 260, { color: 'gray' }),
      ]);
      expect(item(p, { attributes: { color: ['gray'] } }).memberPriceFrom).toBeNull();
      expect(item(p, { attributes: { color: ['gray'] } }).memberPriceFromRegular).toBeNull();
      expect(item(p, { attributes: { color: ['beige'] } }).memberPriceFrom).toBe(470_000);
      expect(item(p, { attributes: { color: ['beige'] } }).memberPriceFromRegular).toBe(500_000);
    });
  });

  describe('card photo', () => {
    const ref = (url: string) => ({ url, altHe: '' });
    const A = ref('a.webp');
    const G = ref('olive.webp');
    const B = ref('beige.webp');
    const photoProduct = product(
      7,
      3,
      [
        variant(100_000, 60, { color: 'beige' }),
        variant(100_000, 60, { color: 'olive' }),
        variant(100_000, 60, { color: 'gray' }),
      ],
      {
        image: A,
        colorImages: new Map([
          ['olive', G],
          ['beige', B],
        ]),
      },
    );
    const imageOf = (attributes?: Record<string, string[]>) =>
      run(buildSnapshot([photoProduct]), { attributes }).items[0].image;

    it('uses the photo of the filtered color', () => {
      expect(imageOf({ color: ['olive'] })).toBe(G);
    });
    it('follows the order of the selected colors', () => {
      expect(imageOf({ color: ['olive', 'beige'] })).toBe(G);
      expect(imageOf({ color: ['beige', 'olive'] })).toBe(B);
    });
    it('falls back to the general photo when no selected color has one', () => {
      expect(imageOf({ color: ['gray'] })).toBe(A);
    });
    it('unfiltered listing keeps the general photo', () => {
      expect(imageOf()).toBe(A);
    });
    it('carries the room photo for mouse-over and the merchandising tags (decision 115, spec §6.4)', () => {
      const room = { ...A, url: '/room.webp' };
      const tagged = product(8, 3, [variant(100_000, 60, { color: 'gray' })], { bestseller: true, roomImage: room });
      const [card] = run(buildSnapshot([tagged]), {}).items;
      expect(card.hoverImage).toBe(room);
      expect(card.badges).toEqual(['bestseller']);
    });
  });
  // D1a (decisions 118-119, 123, spec §6.1): the card shows the price the cart charges.
  describe('sale prices', () => {
    const sales = (query: Parameters<typeof run>[1], rules: SaleRule[], products = [alba, nora, luna]) =>
      run(buildSnapshot(products), query, undefined, rules);

    it('a 15% category sale: priceFrom is the sale price, the regular price is struck', () => {
      const [card] = sales({ category: 'armchairs' }, [saleOn('categories', [3], 15)]).items;
      // 1,500 ₪ − 225 ₪.
      expect(card).toMatchObject({
        priceFrom: 127_500,
        struckFrom: 150_000,
        savingsFrom: 22_500,
        discountPercent: 15,
      });
    });

    it('without a sale nothing is struck', () => {
      const [card] = sales({ category: 'armchairs' }, []).items;
      expect(card).toMatchObject({ priceFrom: 150_000, struckFrom: null, savingsFrom: null, discountPercent: null });
    });

    it('a sale on a parent category reaches products of its sub-categories', () => {
      const [card] = sales({ category: 'corner-sofas' }, [saleOn('categories', [1], 10)]).items;
      expect(card).toMatchObject({ priceFrom: 405_000, struckFrom: 450_000, discountPercent: 10 });
    });

    it('two overlapping sales (category 20% + product 30%): the card takes 30% (Review Focus 2)', () => {
      const rules = [saleOn('categories', [1], 20), saleOn('products', [1], 30)];
      const [card] = sales({ category: 'corner-sofas' }, rules).items;
      expect(card).toMatchObject({
        priceFrom: 315_000,
        struckFrom: 450_000,
        savingsFrom: 135_000,
        discountPercent: 30,
      });
    });

    it('a compare-at price above the sale price stays the struck price', () => {
      const p = product(4, 3, [variant(80_000, 60, { color: 'gray' }, { compareAtPrice: 100_000 })]);
      const [card] = sales({}, [saleOn('categories', [3], 10)], [p]).items;
      expect(card).toMatchObject({ priceFrom: 72_000, struckFrom: 100_000, savingsFrom: 28_000, discountPercent: 28 });
    });

    it('the price filter uses the sale price: a regular price above maxPrice, a sale price inside it (Review Focus 5)', () => {
      expect(sales({ maxPrice: 350_000, category: 'sofas' }, []).total).toBe(0);
      const result = sales({ maxPrice: 350_000, category: 'sofas' }, [saleOn('products', [2], 20)]);
      expect(result.items.map((i) => [i.modelName, i.priceFrom])).toEqual([['P2', 304_000]]);
      // A regular price inside minPrice but a sale price below it is left out.
      expect(
        sales({ minPrice: 350_000, category: 'sofas' }, [saleOn('products', [2], 20)]).items.map((i) => i.modelName),
      ).toEqual(['P1']);
    });

    it('onSale keeps only variants with a displayed discount; the card is priced from them (B4)', () => {
      // A compare-at variant 2,000 → 1,500 ₪ and a regular one at 1,200 ₪ of the same product.
      const p = product(4, 3, [
        variant(150_000, 60, { color: 'gray' }, { compareAtPrice: 200_000 }),
        variant(120_000, 60, { color: 'beige' }),
      ]);
      const all = sales({}, [], [alba, nora, luna, p]);
      expect(all.items.find((i) => i.modelName === 'P4')).toMatchObject({ priceFrom: 120_000 });
      const onSale = sales({ onSale: true }, [], [alba, nora, luna, p]);
      expect(onSale.items.map((i) => i.modelName)).toEqual(['P4']);
      expect(onSale.items[0]).toMatchObject({ priceFrom: 150_000, struckFrom: 200_000, discountPercent: 25 });
      // With a live sale the sale products join; combined with a price filter.
      expect(
        sales({ onSale: true }, [saleOn('products', [2], 20)], [alba, nora, luna, p]).items.map((i) => i.modelName),
      ).toEqual(['P2', 'P4']);
      expect(
        sales({ onSale: true, maxPrice: 200_000 }, [saleOn('products', [2], 20)], [alba, nora, luna, p]).total,
      ).toBe(1);
    });

    it('the price range bounds are sale prices', () => {
      const result = sales({ category: 'sofas' }, [saleOn('categories', [1], 20)]);
      expect(result.ranges.price).toEqual({ min: 304_000, max: 400_000 });
    });

    it('sorts by the sale price (Review Focus 5)', () => {
      const rules = [saleOn('products', [1], 70)];
      const names = (sort: 'price_asc' | 'price_desc') => sales({ sort }, rules).items.map((i) => i.modelName);
      // ALBA 4,500 ₪ − 70% = 1,350 ₪ < LUNA 1,500 ₪ < NORA 3,800 ₪.
      expect(names('price_asc')).toEqual(['P1', 'P3', 'P2']);
      expect(names('price_desc')).toEqual(['P2', 'P3', 'P1']);
    });

    describe('member prices (decision 123)', () => {
      const member = (memberPrice: number) => product(7, 3, [variant(500_000, 60, { color: 'gray' }, { memberPrice })]);

      it('a member price above the sale price is not shown: members pay the sale price', () => {
        const [card] = sales({}, [saleOn('categories', [3], 20)], [member(470_000)]).items;
        expect(card).toMatchObject({ priceFrom: 400_000, memberPriceFrom: null, memberPriceFromRegular: null });
      });

      it('a member price below the sale price is shown, striking the sale price', () => {
        const [card] = sales({}, [saleOn('categories', [3], 20)], [member(380_000)]).items;
        expect(card).toMatchObject({ priceFrom: 400_000, memberPriceFrom: 380_000, memberPriceFromRegular: 400_000 });
      });
    });
  });
});
