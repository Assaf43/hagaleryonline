/**
 * The ids of a matching state file are trusted only while their row still carries a demo marker (decision 114, final
 * review I1). The fingerprint survives `npm run db:seed` (TRUNCATE … RESTART IDENTITY keeps `_prisma_migrations`), so
 * after a reseed the same ids can belong to the owner's rows; those are dropped from the state and reported.
 */
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { ATTRIBUTES, CATEGORIES, ROOMS, SYNONYMS, type CategorySeed } from '../seed/seed-data.js';
import { SAMPLE_DEFAULT_RATE } from '../seed/seed-catalog.js';
import { DEMO_PROMO_PREFIX, DEMO_SKU_PREFIX } from './data/index.js';
import type { DemoCreatedIds, DemoData, DemoState } from './demo-types.js';

type Db = Prisma.TransactionClient | PrismaClient;
type IdKind = Exclude<keyof DemoCreatedIds, 'storageKeys'>;

const seedCategorySlugs = (list: readonly CategorySeed[]): string[] =>
  list.flatMap((c) => [c.slug, ...seedCategorySlugs(c.children ?? [])]);

const synonymKey = (terms: readonly string[]) => JSON.stringify(terms);

type Row = { id: number; demo: boolean };

/** The rows of `kind` among `ids` that still exist, each with whether it still carries a demo marker. */
async function rowsOf(db: Db, kind: IdKind, ids: number[], data: DemoData): Promise<Row[]> {
  if (ids.length === 0) return [];
  const where = { id: { in: ids } };
  const by = <T extends { id: number }>(rows: T[], demo: (r: T) => boolean): Row[] =>
    rows.map((r) => ({ id: r.id, demo: demo(r) }));
  switch (kind) {
    case 'products': {
      const slugs = new Set(data.products.map((p) => p.slug));
      const rows = await db.product.findMany({
        where,
        select: {
          id: true,
          slug: true,
          variants: { where: { sku: { startsWith: DEMO_SKU_PREFIX } }, select: { id: true } },
        },
      });
      return by(rows, (r) => r.variants.length > 0 || slugs.has(r.slug));
    }
    case 'promotions':
      return by(await db.promotion.findMany({ where, select: { id: true, name: true } }), (r) =>
        r.name.startsWith(DEMO_PROMO_PREFIX),
      );
    case 'banners':
      return by(await db.banner.findMany({ where, select: { id: true, nameHe: true } }), (r) =>
        r.nameHe.startsWith(DEMO_PROMO_PREFIX),
      );
    case 'landingPages':
      return by(
        await db.landingPage.findMany({ where, select: { id: true, slug: true } }),
        (r) => r.slug === data.landing.slug,
      );
    case 'contentImages':
      return by(await db.contentImage.findMany({ where, select: { id: true, storageKey: true } }), (r) =>
        r.storageKey.startsWith('demo/'),
      );
    case 'rooms': {
      const slugs = new Set([...ROOMS.map((r) => r.slug), ...data.rooms.map((r) => r.slug)]);
      return by(await db.room.findMany({ where, select: { id: true, slug: true } }), (r) => slugs.has(r.slug));
    }
    case 'categories': {
      const slugs = new Set([...seedCategorySlugs(CATEGORIES), ...data.categories.map((c) => c.slug)]);
      return by(await db.category.findMany({ where, select: { id: true, slug: true } }), (r) => slugs.has(r.slug));
    }
    case 'attributes': {
      const codes = new Set(ATTRIBUTES.map((a) => a.code));
      return by(await db.attribute.findMany({ where, select: { id: true, code: true } }), (r) => codes.has(r.code));
    }
    case 'attributeValues': {
      const pairs = new Set([
        ...ATTRIBUTES.flatMap((a) => a.values.map(([code]) => `${a.code}:${code}`)),
        ...data.newAttributeValues.map((v) => `${v.attribute}:${v.code}`),
      ]);
      const rows = await db.attributeValue.findMany({
        where,
        select: { id: true, code: true, attribute: { select: { code: true } } },
      });
      return by(rows, (r) => pairs.has(`${r.attribute.code}:${r.code}`));
    }
    case 'searchSynonyms': {
      const known = new Set(SYNONYMS.map(synonymKey));
      return by(await db.searchSynonym.findMany({ where, select: { id: true, terms: true } }), (r) =>
        known.has(synonymKey(r.terms)),
      );
    }
    case 'shippingRates': {
      const [deliveryPrice, assemblyPrice] = SAMPLE_DEFAULT_RATE;
      const rows = await db.shippingRate.findMany({
        where,
        select: { id: true, categoryId: true, deliveryPrice: true, assemblyPrice: true },
      });
      return by(
        rows,
        (r) => r.categoryId === null && r.deliveryPrice === deliveryPrice && r.assemblyPrice === assemblyPrice,
      );
    }
  }
}

const ID_KINDS: Record<IdKind, string> = {
  attributes: 'attribute',
  searchSynonyms: 'search synonym',
  shippingRates: 'shipping rate',
  rooms: 'room',
  categories: 'category',
  attributeValues: 'attribute value',
  products: 'product',
  contentImages: 'content image',
  banners: 'banner',
  promotions: 'promotion',
  landingPages: 'landing page',
};

/**
 * The state with every `created` id left out whose row is gone or no longer a demo row, and one line per row that
 * exists but lost its marker: `state product id 12 no longer a demo row, skipped`. Storage keys are filtered by their
 * `demo/` prefix where they are used.
 */
export async function verifiedState(
  db: Db,
  state: DemoState,
  data: DemoData,
): Promise<{ state: DemoState; skipped: string[] }> {
  const created = { ...state.created };
  const skipped: string[] = [];
  for (const kind of Object.keys(ID_KINDS) as IdKind[]) {
    const ids = state.created[kind] ?? [];
    const rows = await rowsOf(db, kind, ids, data);
    const keep = new Set(rows.filter((r) => r.demo).map((r) => r.id));
    created[kind] = ids.filter((id) => keep.has(id));
    for (const r of rows) if (!r.demo) skipped.push(`state ${ID_KINDS[kind]} id ${r.id} no longer a demo row, skipped`);
  }
  return { state: { ...state, created }, skipped };
}
