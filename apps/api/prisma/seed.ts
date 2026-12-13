/**
 * Development seed: `npm run db:seed` (wipes and refills the catalog). Never runs in production.
 */
import { config } from 'dotenv';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { seedLocalities } from './seed-localities.js';
import { ATTRIBUTES, CATEGORIES, PRODUCTS, ROOMS, SYNONYMS } from './seed-data.js';
import {
  createSeedAttribute,
  createSeedCategoryTree,
  createSeedProduct,
  placeholderImages,
  SAMPLE_DEFAULT_RATE,
  type SeedCategory,
} from '../src/seed/seed-catalog.js';

config({ path: '../../.env', quiet: true });

if (process.env.NODE_ENV === 'production') {
  throw new Error('The seed wipes the catalog and must not run in production.');
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });

async function main() {
  // Localities are reference data: never truncated, only upserted.
  await seedLocalities(prisma);

  await prisma.$executeRawUnsafe(
    'TRUNCATE orders, promotions, products, categories, rooms, attributes, search_synonyms, shipping_rates, shipping_settings, shipping_zones RESTART IDENTITY CASCADE',
  );

  // Attributes and their closed value lists (ADM-03).
  const valueIds = new Map<string, number>(); // "code:value" → id
  const valueLabels = new Map<number, string>();
  for (const [index, a] of ATTRIBUTES.entries()) {
    const attribute = await createSeedAttribute(prisma, a, index);
    for (const v of attribute.values) {
      valueIds.set(`${a.code}:${v.code}`, v.id);
      valueLabels.set(v.id, v.labelHe);
    }
  }
  const attributeIds = new Map((await prisma.attribute.findMany()).map((a) => [a.code, a.id]));
  const valueId = (code: string, value: string) => {
    const id = valueIds.get(`${code}:${value}`);
    if (!id) throw new Error(`Unknown attribute value ${code}:${value}`);
    return id;
  };

  // Category tree.
  const categories = new Map<string, SeedCategory>();
  for (const [i, seed] of CATEGORIES.entries()) await createSeedCategoryTree(prisma, seed, i, attributeIds, categories);

  await seedShipping(new Map([...categories].map(([slug, c]) => [slug, c.id])));

  const rooms = await Promise.all(
    ROOMS.map((r, i) => prisma.room.create({ data: { slug: r.slug, nameHe: r.nameHe, sortOrder: i } })),
  );
  await prisma.searchSynonym.createMany({ data: SYNONYMS.map((terms) => ({ terms })) });

  // Products: one variant per size × color × fabric × chaise side.
  let variantCount = 0;
  const now = Date.now();
  for (const [index, p] of PRODUCTS.entries()) {
    const { variantCount: count } = await createSeedProduct(
      prisma,
      p,
      { valueId, valueLabel: (id) => valueLabels.get(id)!, categories, now },
      { sortOrder: index, roomIds: rooms.map((r) => r.id), images: placeholderImages(p) },
    );
    variantCount += count;
  }

  console.log(
    `Seeded ${categories.size} categories, ${ATTRIBUTES.length} attributes, ${PRODUCTS.length} products, ${variantCount} variants.`,
  );
}

/**
 * Shipping price list (Phase 4b, spec §4.1). SAMPLE DATA, DEV ONLY (like the placeholder images): the real
 * rates, settings and zones are entered by staff in the admin "משלוחים" screen. Agorot.
 */
const SAMPLE_SHIPPING_RATES: Record<string, [delivery: number, assembly: number]> = {
  sofas: [35_000, 25_000],
  armchairs: [20_000, 10_000],
  recliners: [20_000, 10_000],
  'coffee-tables': [15_000, 5_000],
  'side-tables': [10_000, 0],
  sideboards: [25_000, 15_000],
  ottomans: [10_000, 0],
  cushions: [3_500, 0],
  throws: [3_500, 0],
  rugs: [6_000, 0],
  decor: [3_500, 0],
  lighting: [6_000, 5_000],
};
/** One sample remote zone: Eilat (2600) and Arava localities by CBS code. Sample data, dev only. */
const SAMPLE_ZONE = {
  name: 'אילת והערבה',
  surcharge: 25_000,
  localityIds: [2600, 866, 806, 13, 1176, 1150, 1151],
};

async function seedShipping(categoryIds: Map<string, number>) {
  const rates = Object.entries(SAMPLE_SHIPPING_RATES).map(([slug, [deliveryPrice, assemblyPrice]]) => {
    const categoryId = categoryIds.get(slug);
    if (!categoryId) throw new Error(`Unknown category ${slug}`);
    return { categoryId, deliveryPrice, assemblyPrice };
  });
  const [deliveryPrice, assemblyPrice] = SAMPLE_DEFAULT_RATE;
  await prisma.shippingRate.createMany({ data: [{ categoryId: null, deliveryPrice, assemblyPrice }, ...rates] });
  await prisma.shippingSettings.create({
    data: { id: 1, additionalItemPercent: 50, floorSurcharge: 5_000, floorSurchargeFrom: 2 },
  });
  await prisma.shippingZone.create({
    data: {
      name: SAMPLE_ZONE.name,
      surcharge: SAMPLE_ZONE.surcharge,
      localities: { create: SAMPLE_ZONE.localityIds.map((localityId) => ({ localityId })) },
    },
  });
}

try {
  await main();
} finally {
  await prisma.$disconnect();
}
