/**
 * Builders of the dev catalog rows, shared by the dev seed (`prisma/seed.ts`) and the demo catalog CLI (decision 114),
 * so the demo creates the base structure, the living-room products and their placeholder photos exactly as the seed
 * does. Every function writes through the client it is given (the seed's client or a transaction).
 */
import { AttributeScope, FulfillmentMode, ImageKind, type Prisma } from '../generated/prisma/client.js';
import { buildProductSearchText } from '../catalog/search/search-text.js';
import { CARE_HE, type AttributeSeed, type CategorySeed, type Delivery, type ProductSeed } from './seed-data.js';

export type SeedDb = Prisma.TransactionClient;

export const DAY_MS = 24 * 60 * 60 * 1000;

/** Default shipping row (agorot: delivery, assembly) for top-level categories without a rate. Sample data, dev only. */
export const SAMPLE_DEFAULT_RATE: [number, number] = [15_000, 0];

const FULFILLMENT: Record<Delivery['mode'], FulfillmentMode> = {
  in_stock: FulfillmentMode.IN_STOCK,
  pre_order: FulfillmentMode.PRE_ORDER,
  made_to_order: FulfillmentMode.MADE_TO_ORDER,
  out_of_stock: FulfillmentMode.OUT_OF_STOCK,
};
/** Fabric surcharge over the base price. */
const FABRIC_PREMIUM: Record<string, number> = {
  boucle: 0.1,
  velvet: 0.08,
  chenille: 0.06,
  corduroy: 0.06,
  leather: 0.4,
};
const SKU_CODE: Record<string, string> = {
  'off-white': 'OW',
  cream: 'CR',
  beige: 'BG',
  sand: 'SD',
  'light-gray': 'LG',
  gray: 'GR',
  'dark-gray': 'DG',
  olive: 'OL',
  navy: 'NV',
  terracotta: 'TC',
  brown: 'BR',
  'natural-oak': 'OK',
  walnut: 'WN',
  black: 'BK',
  white: 'WH',
  woven: 'WV',
  boucle: 'BC',
  velvet: 'VL',
  chenille: 'CH',
  corduroy: 'CD',
  'faux-leather': 'FL',
  leather: 'LT',
  right: 'R',
  left: 'L',
  reversible: 'RV',
};

/** One attribute with its closed value list (ADM-03), as the seed creates it. */
export function createSeedAttribute(db: SeedDb, a: AttributeSeed, sortOrder: number) {
  return db.attribute.create({
    data: {
      code: a.code,
      nameHe: a.nameHe,
      scope: a.scope === 'product' ? AttributeScope.PRODUCT : AttributeScope.VARIANT,
      filterable: a.filterable ?? true,
      sortOrder,
      values: {
        create: a.values.map(([code, labelHe, hex], i) => ({ code, labelHe, swatchHex: hex ?? null, sortOrder: i })),
      },
    },
    include: { values: true },
  });
}

export interface SeedCategory {
  id: number;
  nameHe: string;
  parentSlug: string | null;
}

/**
 * One category and its children (decision 44: children inherit their parent's attributes), filling `out` by slug.
 * `existing` (the demo) returns a category that is already there instead of creating it; its children are still visited.
 */
export async function createSeedCategoryTree(
  db: SeedDb,
  seed: CategorySeed,
  sortOrder: number,
  attributeIds: Map<string, number>,
  out: Map<string, SeedCategory>,
  parent?: { slug: string; id: number },
  existing?: (slug: string) => Promise<{ id: number } | null>,
  onCreate?: (id: number) => void,
): Promise<void> {
  const found = existing ? await existing(seed.slug) : null;
  let id: number;
  if (found) {
    id = found.id;
  } else {
    const category = await db.category.create({
      data: {
        slug: seed.slug,
        nameHe: seed.nameHe,
        sortOrder,
        parentId: parent?.id,
        attributes: {
          create: (seed.attributes ?? []).map((code, i) => ({ attributeId: attributeIds.get(code)!, sortOrder: i })),
        },
      },
    });
    id = category.id;
    onCreate?.(id);
  }
  out.set(seed.slug, { id, nameHe: seed.nameHe, parentSlug: parent?.slug ?? null });
  for (const [i, child] of (seed.children ?? []).entries())
    await createSeedCategoryTree(db, child, i, attributeIds, out, { slug: seed.slug, id }, existing, onCreate);
}

/** A product as the builder takes it: the seed's shape without the placeholder drawing, plus an optional care text. */
export type ProductBuild = Omit<ProductSeed, 'image'> & { careHe?: string };

export interface ProductBuildContext {
  /** Id of a closed-list value (`code`, `value`); throws for an unknown one. */
  valueId: (code: string, value: string) => number;
  valueLabel: (id: number) => string;
  categories: Map<string, SeedCategory>;
  /** Milliseconds; `createdAt` and pre-order dates count from it. */
  now: number;
}

export interface ProductBuildOptions {
  sortOrder: number;
  roomIds: number[];
  images: Prisma.ImageUncheckedCreateWithoutProductInput[];
  /** SKUs in variant order (size → colour → fabric → side); default the seed's `<MODEL>-<width>-<codes>`. */
  skus?: string[];
}

/** The seed's two placeholder drawings of a product (dev data until real photos exist, decision 23). */
export function placeholderImages(p: ProductSeed): Prisma.ImageUncheckedCreateWithoutProductInput[] {
  return [
    { url: `/images/placeholder/${p.image}.svg`, altHe: p.nameHe, kind: ImageKind.CUTOUT, sortOrder: 0 },
    {
      url: `/images/placeholder/${p.image}-room.svg`,
      altHe: `${p.nameHe} בסלון`,
      kind: ImageKind.LIFESTYLE,
      sortOrder: 1,
    },
  ];
}

/** One product with one variant per size × colour × fabric × chaise side, as the seed builds it. */
export async function createSeedProduct(
  db: SeedDb,
  p: ProductBuild,
  ctx: ProductBuildContext,
  options: ProductBuildOptions,
): Promise<{ id: number; variantCount: number }> {
  const category = ctx.categories.get(p.category);
  if (!category) throw new Error(`Unknown category ${p.category}`);
  const rootSlug = category.parentSlug ?? p.category;
  const createdAt = new Date(ctx.now - p.createdDaysAgo * DAY_MS);

  const productValueIds = Object.entries(p.attributes).flatMap(([code, values]) =>
    values.map((v) => ctx.valueId(code, v)),
  );
  const variants = [];
  let order = 0;
  for (const size of p.sizes) {
    for (const color of p.colors) {
      for (const fabric of p.fabrics ?? [null]) {
        for (const side of p.sides ?? [null]) {
          const premium = 1 + (fabric ? (FABRIC_PREMIUM[fabric] ?? 0) : 0);
          const price = roundTo10(size.price * premium) * 100;
          const compareAt = size.compareAt ? roundTo10(size.compareAt * premium) * 100 : null;
          const sku =
            options.skus?.[order] ??
            [p.modelName, size.width, SKU_CODE[color], fabric && SKU_CODE[fabric], side && SKU_CODE[side]]
              .filter(Boolean)
              .join('-');
          variants.push({
            sku,
            price,
            compareAtPrice: compareAt,
            ...delivery(p.delivery, ctx.now),
            sortOrder: order++,
            widthCm: size.width,
            depthCm: size.depth,
            heightCm: size.height,
            weightKg: size.weight ?? null,
            seatHeightCm: size.seatHeight ?? null,
            seatDepthCm: size.seatDepth ?? null,
            chaiseWidthCm: size.chaiseWidth ?? null,
            chaiseDepthCm: size.chaiseDepth ?? null,
            valueIds: [
              ctx.valueId('color', color),
              ...(fabric ? [ctx.valueId('fabric', fabric)] : []),
              ...(side ? [ctx.valueId('chaise-side', side)] : []),
            ],
          });
        }
      }
    }
  }
  if (options.skus && options.skus.length !== variants.length)
    throw new Error(`${p.slug}: ${options.skus.length} SKUs for ${variants.length} variants`);

  const categoryNames = [
    category.parentSlug && ctx.categories.get(category.parentSlug)!.nameHe,
    category.nameHe,
  ].filter((n): n is string => !!n);
  const labels = [...productValueIds, ...variants.flatMap((v) => v.valueIds)].map((id) => ctx.valueLabel(id));

  const product = await db.product.create({
    data: {
      slug: p.slug,
      modelName: p.modelName,
      nameHe: p.nameHe,
      descriptionHe: p.descriptionHe,
      categoryId: category.id,
      countryOfOrigin: p.countryOfOrigin ?? null,
      warrantyMonths: p.warrantyMonths ?? null,
      careHe: p.careHe ?? CARE_HE[rootSlug] ?? null,
      requiresAssembly: p.requiresAssembly ?? false,
      sortOrder: options.sortOrder,
      popularity: p.popularity,
      createdAt,
      searchText: buildProductSearchText({
        modelName: p.modelName,
        nameHe: p.nameHe,
        descriptionHe: p.descriptionHe,
        categoryNamesHe: categoryNames,
        attributeLabelsHe: labels,
        skus: variants.map((v) => v.sku),
      }),
      rooms: { create: options.roomIds.map((roomId) => ({ roomId })) },
      attributeValues: { create: productValueIds.map((attributeValueId) => ({ attributeValueId })) },
      images: { create: options.images },
      variants: {
        create: variants.map(({ valueIds: ids, ...v }) => ({
          ...v,
          attributeValues: { create: ids.map((attributeValueId) => ({ attributeValueId })) },
        })),
      },
    },
    select: { id: true },
  });
  return { id: product.id, variantCount: variants.length };
}

function delivery(d: Delivery, now: number) {
  return {
    fulfillment: FULFILLMENT[d.mode],
    leadTimeDays: d.leadDays,
    stock: d.mode === 'in_stock' ? d.stock : 0,
    productionDays: d.mode === 'made_to_order' ? d.productionDays : null,
    expectedAt: d.mode === 'pre_order' ? new Date(now + d.expectedInDays * DAY_MS) : null,
  };
}

function roundTo10(shekels: number): number {
  return Math.round(shekels / 10) * 10;
}
