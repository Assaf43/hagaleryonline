import { CONTENT_LIMITS, HOME_PRODUCT_COUNTS } from '@hg/models';
import { ATTRIBUTES, CATEGORIES, PRODUCTS, ROOMS, type CategorySeed } from '../../seed/seed-data.js';
import { loadManifest } from '../manifest.js';
import { BEDROOM_SALE_CATEGORIES, BEDROOM_SALE_SLUGS, DEMO, DEMO_PROMO_PREFIX, demoVariantSkus } from './index.js';

/** Spec §4.2 base-price ranges per category, in agorot (₪ × 100). */
const PRICE_RANGES: Record<string, [number, number]> = {
  beds: [290_000, 690_000],
  nightstands: [59_000, 149_000],
  dressers: [199_000, 449_000],
  wardrobes: [349_000, 799_000],
  mirrors: [39_000, 129_000],
  'dining-tables': [249_000, 790_000],
  'dining-chairs': [39_000, 129_000],
  'bar-stools': [45_000, 99_000],
  'display-cabinets': [299_000, 599_000],
  sideboards: [299_000, 599_000],
  desks: [129_000, 399_000],
  'office-chairs': [69_000, 249_000],
  bookcases: [89_000, 349_000],
  'kids-beds': [149_000, 399_000],
  'kids-tables-chairs': [49_000, 149_000],
  'kids-storage': [39_000, 189_000],
  lighting: [19_000, 249_000],
  rugs: [19_000, 249_000],
  decor: [19_000, 249_000],
};

/** Spec §4.1 target counts (sideboards + display cabinets share a row, accessories are one group). */
const COUNTS: Record<string, number> = {
  beds: 5,
  nightstands: 4,
  dressers: 3,
  wardrobes: 3,
  mirrors: 3,
  'dining-tables': 5,
  'dining-chairs': 5,
  'bar-stools': 3,
  'sideboards+display-cabinets': 3,
  desks: 4,
  'office-chairs': 4,
  bookcases: 4,
  'kids-beds': 4,
  'kids-tables-chairs': 3,
  'kids-storage': 3,
  accessories: 4,
};
const ACCESSORY = new Set(['lighting', 'rugs', 'decor', 'cushions', 'throws']);
const countKey = (category: string) =>
  ACCESSORY.has(category)
    ? 'accessories'
    : category === 'sideboards' || category === 'display-cabinets'
      ? 'sideboards+display-cabinets'
      : category;

/** Products where only one good photo was found (listed in the PR). */
/** One room photo only. */
const SINGLE_PHOTO_PRODUCTS = ['fenna-metal-chair', 'glasen-display-cabinet', 'sitta-kids-chair'];
/** The clean photo is a crop of the first room photo, so only the second room photo is listed. */
const CLEAN_FROM_FIRST_ROOM_PHOTO = ['molni-house-bed', 'koja-storage-kids-bed', 'garda-kids-wardrobe'];
const NEW_ROOMS = ['bedroom', 'dining', 'home-office', 'kids'];
const SIZED = new Set(['beds', 'dining-tables', 'desks', 'wardrobes']);
const agorot = (shekels: number) => Math.round(shekels * 100);
const flatten = (list: CategorySeed[]): CategorySeed[] => list.flatMap((c) => [c, ...flatten(c.children ?? [])]);
const seedCategorySlugs = new Set(flatten(CATEGORIES).map((c) => c.slug));
const categorySlugs = new Set([...seedCategorySlugs, ...DEMO.categories.map((c) => c.slug)]);
const roomSlugs = new Set([...ROOMS.map((r) => r.slug), ...DEMO.rooms.map((r) => r.slug)]);
const valueCodes = (attribute: string) =>
  new Set([
    ...(ATTRIBUTES.find((a) => a.code === attribute)?.values.map(([code]) => code) ?? []),
    ...DEMO.newAttributeValues.filter((v) => v.attribute === attribute).map((v) => v.code),
  ]);
const dupes = (values: string[]) => values.filter((v, i) => values.indexOf(v) !== i);

describe('demo catalog data (decision 114)', () => {
  it('has the four new rooms in menu order after the living room', () => {
    expect(DEMO.rooms.map((r) => r.slug)).toEqual(NEW_ROOMS);
    expect(DEMO.rooms.map((r) => r.sortOrder)).toEqual([1, 2, 3, 4]);
    for (const room of DEMO.rooms) expect(ROOMS.map((r) => r.slug)).not.toContain(room.slug);
  });

  it('has the 15 new flat categories with existing attributes, none clashing with the seed', () => {
    expect(DEMO.categories).toHaveLength(15);
    expect(DEMO.categories.map((c) => c.slug)).toContain('display-cabinets');
    expect(dupes(DEMO.categories.map((c) => c.slug))).toEqual([]);
    for (const category of DEMO.categories) {
      expect(seedCategorySlugs.has(category.slug), category.slug).toBe(false);
      for (const code of category.attributes)
        expect(
          ATTRIBUTES.map((a) => a.code),
          category.slug,
        ).toContain(code);
      for (const room of category.rooms) expect(NEW_ROOMS, category.slug).toContain(room);
    }
  });

  it('creates only new attribute values of existing attributes', () => {
    for (const value of DEMO.newAttributeValues) {
      const attribute = ATTRIBUTES.find((a) => a.code === value.attribute);
      expect(attribute, value.attribute).toBeDefined();
      expect(attribute!.values.map(([code]) => code)).not.toContain(value.code);
      expect(value.code).toMatch(/^[a-z][a-z0-9-]*$/);
      expect(value.labelHe.trim()).not.toBe('');
    }
    expect(dupes(DEMO.newAttributeValues.map((v) => `${v.attribute}:${v.code}`))).toEqual([]);
  });

  it('has model names, slugs and SKUs unique across the demo and the dev seed', () => {
    const models = [...PRODUCTS.map((p) => p.modelName), ...DEMO.products.map((p) => p.modelName)];
    const slugs = [...PRODUCTS.map((p) => p.slug), ...DEMO.products.map((p) => p.slug)];
    expect(dupes(models)).toEqual([]);
    expect(dupes(slugs)).toEqual([]);
    const skus = DEMO.products.flatMap((p) => demoVariantSkus(p));
    expect(dupes(skus)).toEqual([]);
    for (const sku of skus) expect(sku).toMatch(/^DEMO-[A-Z0-9-]+$/);
    // The dev-seed products recreated on a fresh database (staging) get DEMO- SKUs too, distinct from the new ones.
    const seedSkus = PRODUCTS.flatMap((p) => demoVariantSkus(p));
    expect(dupes([...skus, ...seedSkus])).toEqual([]);
  });

  it('names every product in English and Hebrew with a 2–3 sentence description', () => {
    for (const p of DEMO.products) {
      expect(p.modelName, p.slug).toMatch(/^[A-Z]{3,10}$/);
      expect(p.slug).toMatch(new RegExp(`^${p.modelName.toLowerCase()}-[a-z-]+$`));
      expect(p.nameHe, p.slug).toMatch(/[א-ת]/);
      const sentences = p.descriptionHe.split(/[.!?](?:\s|$)/).filter((s) => s.trim());
      expect(sentences.length, p.slug).toBeGreaterThanOrEqual(2);
      expect(sentences.length, p.slug).toBeLessThanOrEqual(3);
      expect(p.careHe, p.slug).toMatch(/[א-ת]/);
      expect(p.countryOfOrigin, p.slug).toMatch(/[א-ת]/);
    }
  });

  it('has about 60 products with the spec counts per category', () => {
    expect(DEMO.products.length).toBeGreaterThanOrEqual(55);
    expect(DEMO.products.length).toBeLessThanOrEqual(65);
    const counts: Record<string, number> = {};
    for (const p of DEMO.products) counts[countKey(p.category)] = (counts[countKey(p.category)] ?? 0) + 1;
    expect(counts).toEqual(COUNTS);
  });

  it('uses known categories, rooms and closed-list values', () => {
    for (const p of DEMO.products) {
      expect(categorySlugs.has(p.category), `${p.slug}: ${p.category}`).toBe(true);
      expect(
        p.rooms.some((r) => NEW_ROOMS.includes(r)),
        p.slug,
      ).toBe(true);
      for (const room of p.rooms) expect(roomSlugs.has(room), `${p.slug}: ${room}`).toBe(true);
      for (const [attribute, values] of Object.entries(p.attributes))
        for (const value of values)
          expect(valueCodes(attribute).has(value), `${p.slug}: ${attribute}.${value}`).toBe(true);
      expect(p.colors.length, p.slug).toBeGreaterThan(0);
      for (const color of p.colors) expect(valueCodes('color').has(color), `${p.slug}: ${color}`).toBe(true);
      for (const fabric of p.fabrics ?? []) expect(valueCodes('fabric').has(fabric), `${p.slug}: ${fabric}`).toBe(true);
      expect(dupes(p.colors), p.slug).toEqual([]);
    }
  });

  it('gives every size positive whole-cm dimensions, distinct widths and a rising price', () => {
    for (const p of DEMO.products) {
      expect(p.sizes.length, p.slug).toBeGreaterThan(0);
      for (const size of p.sizes)
        for (const cm of [size.width, size.depth, size.height]) {
          expect(Number.isInteger(cm), p.slug).toBe(true);
          expect(cm, p.slug).toBeGreaterThan(0);
        }
      expect(dupes(p.sizes.map((s) => String(s.width))), p.slug).toEqual([]);
      for (let i = 1; i < p.sizes.length; i++) expect(p.sizes[i].price, p.slug).toBeGreaterThan(p.sizes[i - 1].price);
      if (SIZED.has(p.category)) expect(p.sizes.length, `${p.slug} has sizes`).toBeGreaterThanOrEqual(2);
    }
  });

  it('keeps base prices in the spec ranges and member prices below the price', () => {
    for (const p of DEMO.products) {
      const [min, max] = PRICE_RANGES[p.category];
      expect(agorot(p.sizes[0].price), p.slug).toBeGreaterThanOrEqual(min);
      expect(agorot(p.sizes[0].price), p.slug).toBeLessThanOrEqual(max);
      for (const size of p.sizes) {
        expect(agorot(size.price), p.slug).toBeLessThanOrEqual(max);
        expect(Number.isInteger(size.price), p.slug).toBe(true);
        if (size.compareAt !== undefined) expect(size.compareAt, p.slug).toBeGreaterThan(size.price);
        if (size.memberPrice !== undefined) {
          expect(size.memberPrice, p.slug).toBeGreaterThan(0);
          expect(size.memberPrice, p.slug).toBeLessThan(size.price);
        }
      }
    }
  });

  it('has about 12 member-price variants spread over the four new rooms', () => {
    const variants = DEMO.products.flatMap((p) =>
      p.sizes.flatMap((s) => (s.memberPrice !== undefined ? p.colors.map(() => p.rooms) : [])),
    );
    expect(variants.length).toBeGreaterThanOrEqual(10);
    expect(variants.length).toBeLessThanOrEqual(14);
    for (const room of NEW_ROOMS)
      expect(
        variants.some((rooms) => rooms.includes(room)),
        room,
      ).toBe(true);
  });

  it('sizes adult beds by the mattress, 140 / 160 / 180 × 200, with the frame size in the description', () => {
    for (const p of DEMO.products.filter((p) => p.category === 'beds')) {
      for (const size of p.sizes) {
        expect([140, 160, 180], p.slug).toContain(size.width);
        expect(size.depth, p.slug).toBe(200);
      }
      expect(p.descriptionHe, p.slug).toContain('מידות המסגרת:');
    }
  });

  it('gives 12–15 products two or three colours', () => {
    const multi = DEMO.products.filter((p) => p.colors.length > 1);
    expect(multi.length).toBeGreaterThanOrEqual(12);
    expect(multi.length).toBeLessThanOrEqual(15);
    for (const p of DEMO.products) expect(p.colors.length, p.slug).toBeLessThanOrEqual(3);
  });

  it('names photos by the convention: the clean photo first, then one per colour or two product-level photos', () => {
    const all: string[] = [];
    for (const p of DEMO.products) {
      expect(p.photos[0], p.slug).toBe(`${p.slug}-clean`);
      const room = p.photos.slice(1);
      if (p.colors.length > 1) expect(room, p.slug).toEqual(p.colors.map((color) => `${p.slug}-${color}`));
      else if (SINGLE_PHOTO_PRODUCTS.includes(p.slug)) expect(room, p.slug).toEqual([`${p.slug}-1`]);
      else if (CLEAN_FROM_FIRST_ROOM_PHOTO.includes(p.slug)) expect(room, p.slug).toEqual([`${p.slug}-2`]);
      else expect(room, p.slug).toEqual([`${p.slug}-1`, `${p.slug}-2`]);
      all.push(...p.photos);
    }
    for (const [slug, ids] of Object.entries(DEMO.seedPhotos)) {
      expect(ids, slug).toEqual([`${slug}-clean`, `${slug}-1`, `${slug}-2`]);
      all.push(...ids);
    }
    for (const banner of DEMO.banners) all.push(banner.photo, ...(banner.mobilePhoto ? [banner.mobilePhoto] : []));
    all.push(DEMO.landing.photo);
    expect(dupes(all)).toEqual([]);
  });

  it('links every photo id to the manifest and every manifest photo to a use', () => {
    const manifest = new Map(loadManifest().map((p) => [p.id, p]));
    const used = new Set<string>();
    const use = (id: string) => {
      expect(manifest.has(id), id).toBe(true);
      used.add(id);
    };
    for (const p of DEMO.products) {
      for (const id of p.photos) {
        use(id);
        const photo = manifest.get(id)!;
        expect(photo.target.kind, id).toBe('product');
        if (photo.target.kind === 'product') expect(photo.target.slug, id).toBe(p.slug);
      }
      // A multi-colour product has a photo for every colour, linked to that colour.
      if (p.colors.length > 1)
        for (const color of p.colors) {
          const target = manifest.get(`${p.slug}-${color}`)!.target;
          expect(target, p.slug).toMatchObject({ kind: 'product', slug: p.slug, color });
        }
    }
    for (const ids of Object.values(DEMO.seedPhotos)) ids.forEach(use);
    for (const banner of DEMO.banners) {
      use(banner.photo);
      if (banner.mobilePhoto) use(banner.mobilePhoto);
    }
    use(DEMO.landing.photo);
    expect([...manifest.keys()].filter((id) => !used.has(id))).toEqual([]);
  });

  it('has a photo of 2000 px or more on the long side for every banner and the landing page', () => {
    const manifest = new Map(loadManifest().map((p) => [p.id, p]));
    const ids = [
      ...DEMO.banners.flatMap((b) => [b.photo, ...(b.mobilePhoto ? [b.mobilePhoto] : [])]),
      DEMO.landing.photo,
    ];
    expect(ids).toHaveLength(8);
    for (const id of ids) {
      const photo = manifest.get(id)!;
      expect(Math.max(photo.width, photo.height), id).toBeGreaterThanOrEqual(2000);
    }
  });

  it('cross-links existing seed products to the new rooms only', () => {
    const seedSlugs = new Set(PRODUCTS.map((p) => p.slug));
    expect(Object.keys(DEMO.crossLinks).length).toBeGreaterThan(0);
    for (const [slug, rooms] of Object.entries(DEMO.crossLinks)) {
      expect(seedSlugs.has(slug), slug).toBe(true);
      expect(rooms.length, slug).toBeGreaterThan(0);
      for (const room of rooms) expect(NEW_ROOMS, slug).toContain(room);
    }
    const accessoryCategories = new Set(PRODUCTS.filter((p) => DEMO.crossLinks[p.slug]).map((p) => p.category));
    for (const category of ['lighting', 'rugs', 'cushions', 'throws', 'decor'])
      expect(accessoryCategories.has(category), category).toBe(true);
  });

  it('has the bedroom sale and the NESTO10 coupon, marked and with relative dates', () => {
    expect(DEMO.promotions).toHaveLength(2);
    for (const promotion of DEMO.promotions) {
      expect(promotion.nameHe.startsWith(DEMO_PROMO_PREFIX), promotion.nameHe).toBe(true);
      expect(promotion.startsInDays).toBe(0);
      expect(promotion.endsInDays).toBe(60);
    }
    // D2: a sale price (decision 118), and the coupon works on top of it (decision 122).
    const sale = DEMO.promotions.find((p) => p.kind === 'sale_price')!;
    expect(sale).toMatchObject({ discountType: 'percent', value: 15, target: 'categories', minSubtotal: 0 });
    expect([...sale.targetSlugs].sort()).toEqual(['beds', 'dressers', 'mirrors', 'nightstands', 'wardrobes']);
    const coupon = DEMO.promotions.find((p) => p.kind === 'coupon')!;
    expect(coupon).toMatchObject({
      code: 'NESTO10',
      discountType: 'percent',
      value: 10,
      target: 'order',
      targetSlugs: [],
      minSubtotal: 2000,
      appliesToSalePrices: true,
    });
  });

  it('marks about ten bestsellers across the rooms, and some compare-at prices outside the bedroom sale', () => {
    const best = DEMO.products.filter((p) => p.bestseller);
    for (const room of NEW_ROOMS) expect(best.filter((p) => p.rooms.includes(room)).length, room).toBe(2);
    expect(DEMO.seedBestsellers.length).toBe(2);
    for (const slug of DEMO.seedBestsellers)
      expect(
        PRODUCTS.some((p) => p.slug === slug),
        slug,
      ).toBe(true);
    const struck = DEMO.products.filter((p) => p.sizes.some((s) => s.compareAt));
    expect(struck.length).toBeGreaterThanOrEqual(8);
    expect(struck.length).toBeLessThanOrEqual(10);
    for (const p of struck) {
      expect(BEDROOM_SALE_CATEGORIES, p.slug).not.toContain(p.category);
      for (const s of p.sizes) expect(s.compareAt ?? 0, p.slug).toBeGreaterThan(s.price);
    }
  });

  it('has six marked banners within the content limits, linking to site paths, none with a button', () => {
    expect(DEMO.banners.map((b) => b.key)).toEqual(['sale', 'hero', 'bedroom', 'dining', 'office', 'kids']);
    for (const banner of DEMO.banners) {
      expect(banner.nameHe.startsWith(DEMO_PROMO_PREFIX), banner.key).toBe(true);
      expect(banner.nameHe.length).toBeLessThanOrEqual(CONTENT_LIMITS.bannerName);
      expect(banner.headlineHe.length).toBeLessThanOrEqual(CONTENT_LIMITS.bannerHeadline);
      expect((banner.sublineHe ?? '').length).toBeLessThanOrEqual(CONTENT_LIMITS.bannerSubline);
      // D3 follow-up: no buttons on banners, the whole banner is the link.
      expect(banner.ctaLabelHe, banner.key).toBeUndefined();
      expect(banner.altHe.length).toBeLessThanOrEqual(CONTENT_LIMITS.bannerAlt);
      expect(banner.linkUrl).toMatch(/^\/[a-z0-9/-]+$/);
      expect(banner.photo).toBe(`banner-${banner.key}`);
    }
    // The sale hero: a video over its own frame, text on the photo, to the sale area.
    expect(DEMO.banners[0]).toMatchObject({ linkUrl: '/sale', overlay: 'light', video: DEMO.videos[0]!.id });
    expect(DEMO.banners[1]!.mobilePhoto).toBe('banner-hero-mobile');
    for (const banner of DEMO.banners.slice(2)) {
      expect(banner.mobilePhoto).toBeUndefined();
      expect(banner.linkUrl).toBe(
        banner.key === 'bedroom'
          ? '/collection/bedroom-sale'
          : `/room/${banner.key === 'office' ? 'home-office' : banner.key}`,
      );
    }
  });

  it('lays out the home page in the spec order with valid references', () => {
    const sections = DEMO.home.sections;
    expect(sections.map((s) => s.kind)).toEqual([
      'category_strip',
      'hero',
      'products',
      'banner_pair',
      'products',
      'room_cards',
      'banner_pair',
      'products',
      'categories',
      'newsletter',
    ]);
    expect(sections.length).toBeLessThanOrEqual(CONTENT_LIMITS.homeSections);
    const bannerKeys = new Set(DEMO.banners.map((b) => b.key));
    const sources: string[] = [];
    for (const section of sections) {
      if (section.kind === 'hero') expect(section.bannerKeys).toEqual(['sale']);
      if (section.kind === 'banner_pair')
        for (const key of section.bannerKeys) expect(bannerKeys.has(key), key).toBe(true);
      if (section.kind === 'category_strip') expect(section).toMatchObject({ newTile: true, saleTile: true });
      if (section.kind === 'categories') {
        expect(section.categorySlugs.length).toBeGreaterThanOrEqual(CONTENT_LIMITS.categoryTilesMin);
        expect(section.categorySlugs.length).toBeLessThanOrEqual(CONTENT_LIMITS.categoryTilesMax);
        for (const slug of section.categorySlugs) expect(categorySlugs.has(slug), slug).toBe(true);
      }
      if (section.kind === 'products') {
        expect(HOME_PRODUCT_COUNTS).toContain(section.count);
        expect(section.titleHe).toMatch(/[א-ת]/);
        sources.push(section.source.kind);
        if (section.source.kind === 'promotion')
          expect(DEMO.promotions.map((p) => p.nameHe)).toContain(section.source.promotionName);
        expect(section.layout).toBe('row');
      }
    }
    expect(sources).toEqual(['sale', 'bestsellers', 'newest']);
    const titles = sections.filter((s) => s.kind === 'products').map((s) => s.titleHe);
    expect(titles).toEqual(['המבצעים החמים', 'הנמכרים ביותר', 'חדש באתר']);
    expect(sections.flatMap((s) => (s.kind === 'banner_pair' ? [s.bannerKeys] : []))).toEqual([
      ['bedroom', 'dining'],
      ['office', 'kids'],
    ]);
    const bedroom = DEMO.banners.find((b) => b.key === 'bedroom')!;
    expect(bedroom.linkUrl).toBe('/collection/bedroom-sale');
    expect(DEMO.banners.find((b) => b.key === 'dining')!.overlay).toBe('light');
  });

  it('has the bedroom-sale landing page on the sale, published, noindex', () => {
    const sale = DEMO.promotions.find((p) => p.kind === 'sale_price')!;
    expect(BEDROOM_SALE_SLUGS).toHaveLength(18);
    expect(DEMO.landing).toMatchObject({
      slug: 'bedroom-sale',
      titleHe: 'מבצע חדר שינה',
      status: 'published',
      noindex: true,
      endedLinkUrl: '/room/bedroom',
      photo: 'landing-bedroom-sale',
      startsInDays: sale.startsInDays,
      endsInDays: sale.endsInDays,
      source: { kind: 'promotion', promotionName: sale.nameHe },
    });
    expect((DEMO.landing.sublineHe ?? '').length).toBeLessThanOrEqual(CONTENT_LIMITS.landingSubline);
    expect(DEMO.landing.altHe.length).toBeLessThanOrEqual(CONTENT_LIMITS.landingAlt);
    expect((DEMO.landing.metaDescriptionHe ?? '').length).toBeLessThanOrEqual(CONTENT_LIMITS.metaDescription);
  });

  it('holds no absolute dates', () => {
    const json = JSON.stringify(DEMO);
    expect(json).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    const hasDate = (value: unknown): boolean =>
      value instanceof Date ||
      (typeof value === 'object' && value !== null && Object.values(value).some((v) => hasDate(v)));
    expect(hasDate(DEMO)).toBe(false);
  });
});
