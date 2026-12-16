/**
 * `demo-catalog load` (decision 114, spec §4, §4.5, §6): rooms, categories, closed-list values, products with variants
 * and photos, room links, real photos for the dev seed's living-room products, and (`load-content.ts`) promotions,
 * member prices, banners, the home page and the landing page. Photos (product and content) are processed and stored
 * before the transaction; the database part runs in one transaction; the state file is written after it commits. Any
 * failure deletes the photos this run stored, so no demo row and no demo file remain.
 */
import { ImageKind, type Prisma, type PrismaClient } from '../generated/prisma/client.js';
import { SearchIndexer } from '../catalog/search/search-indexer.js';
import type { StorageProvider } from '../media/storage.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ATTRIBUTES, CATEGORIES, PRODUCTS, ROOMS, SYNONYMS } from '../seed/seed-data.js';
import {
  createSeedAttribute,
  createSeedCategoryTree,
  createSeedProduct,
  SAMPLE_DEFAULT_RATE,
  type ProductBuildContext,
  type SeedCategory,
} from '../seed/seed-catalog.js';
import {
  DEMO,
  DEMO_PROMO_PREFIX,
  DEMO_SKU_PREFIX,
  DEMO_TRAILING_SEED_CATEGORIES,
  demoVariantSkus,
} from './data/index.js';
import {
  locateDemoPhotos,
  locateDemoVideos,
  removeDemoImages,
  removeDemoVideos,
  storeDemoImages,
  storeDemoVideos,
  type StoredDemoVideo,
  demoImageFiles,
  type StoredDemoImage,
} from './demo-images.js';
import type { DemoCreatedIds, DemoData, DemoFlags, DemoMovedCategory, DemoPhoto, DemoState } from './demo-types.js';
import { checkContentManifest, contentPhotoIds, contentVideoIds, loadContent } from './load-content.js';
import { refusalMessage, removeDemo, removeSummary } from './remove.js';
import { DEMO_LOCK, databaseFingerprint, statePath, writeState } from './state.js';

type Tx = Prisma.TransactionClient;

/** Everything `load` works with, passed in so the e2e can use a fixture manifest and fixture photos. */
export interface DemoLoadContext {
  prisma: PrismaClient;
  storage: StorageProvider;
  manifest: readonly DemoPhoto[];
  /** `DEMO_SOURCE_DIR`: photos in `<dir>/photos/`, the state file in `<dir>/state.json`. */
  sourceDir: string;
  now: Date;
  /** Default `DEMO`. */
  data?: DemoData;
}

/** What `loadCatalog` created; `loadDemo` adds the storage keys and the content part. */
export interface CatalogLoadResult {
  created: Omit<DemoCreatedIds, 'storageKeys' | 'contentImages' | 'banners' | 'promotions' | 'landingPages'>;
  replacedPlaceholderSlugs: string[];
  /** Dev-seed products marked bestseller by this load. */
  markedBestsellerSlugs: string[];
  /** Products created or changed (for the summary). */
  productIds: number[];
  /** Top-level categories whose `sortOrder` changed (the seed accessories behind the demo categories). */
  movedCategories: DemoMovedCategory[];
}

/** `load` refused because demo data is already there; nothing was written. */
export class DemoAlreadyLoaded extends Error {}

/** A large catalog in one transaction: well above Prisma's 5-second default. */
const TX_OPTIONS = { timeout: 10 * 60_000, maxWait: 30_000 };
/** New demo products sort after the dev seed's 27 living-room products ("recommended" order). */
const PRODUCT_SORT_BASE = 100;
/**
 * Demo products in a demo category lead their room's "recommended" listing: negative numbers, in data order, below
 * every seed product (0..26) and every other demo product.
 */
const ROOM_FIRST_SORT_BASE = -1000;
const PLACEHOLDER_URL_PREFIX = '/images/placeholder/';

/** Photo ids the catalog part needs, in a stable order: the new products', then the living-room products'. */
export function catalogPhotoIds(data: DemoData = DEMO): string[] {
  return [...new Set([...data.products.flatMap((p) => p.photos), ...Object.values(data.seedPhotos).flat()])];
}

/**
 * True when any demo marker is in the database (spec §6: `load` refuses then): a `DEMO-` SKU, a demo room, a product
 * or content photo under `demo/`, a promotion or banner named `הדגמה:…`, or the demo landing page. Sequential queries: `db` may be
 * a transaction client.
 */
export async function demoPresent(db: Tx | PrismaClient, data: DemoData = DEMO): Promise<boolean> {
  const id = { select: { id: true } } as const;
  return (
    !!(await db.variant.findFirst({ where: { sku: { startsWith: DEMO_SKU_PREFIX } }, ...id })) ||
    !!(await db.room.findFirst({ where: { slug: { in: data.rooms.map((r) => r.slug) } }, ...id })) ||
    !!(await db.image.findFirst({ where: { storageKey: { startsWith: 'demo/' } }, ...id })) ||
    !!(await db.promotion.findFirst({ where: { name: { startsWith: DEMO_PROMO_PREFIX } }, ...id })) ||
    !!(await db.contentImage.findFirst({ where: { storageKey: { startsWith: 'demo/' } }, ...id })) ||
    !!(await db.contentVideo.findFirst({ where: { storageKey: { startsWith: 'demo/' } }, ...id })) ||
    !!(await db.banner.findFirst({ where: { nameHe: { startsWith: DEMO_PROMO_PREFIX } }, ...id })) ||
    !!(await db.landingPage.findFirst({ where: { slug: data.landing.slug }, ...id }))
  );
}

const ALREADY_LOADED =
  'Demo data is already loaded (a DEMO- SKU, a demo room, a demo photo, a "הדגמה:" promotion or banner, or the demo ' +
  'landing page exists). Run `demo-catalog remove` first, or `load --replace`.';

/**
 * The colour a product photo is linked to (decision 62): `<slug>-<colour>` for one of the product's colours, otherwise
 * product-level (null). The manifest must list the photo for that product and, when it names a colour, the same one.
 */
function photoColor(manifest: Map<string, DemoPhoto>, photoId: string, slug: string, colors: readonly string[]) {
  const entry = manifest.get(photoId);
  if (!entry) throw new Error(`Demo photo ${photoId} is not in the photo manifest`);
  if (entry.target.kind !== 'product' || entry.target.slug !== slug)
    throw new Error(`Demo photo ${photoId}: the manifest gives it to another target, not ${slug}`);
  const color = colors.find((c) => photoId === `${slug}-${c}`) ?? null;
  if ((entry.target.color ?? null) !== color)
    throw new Error(`Demo photo ${photoId}: the manifest colour does not match the photo id`);
  if (entry.role !== 'clean' && entry.role !== 'room')
    throw new Error(`Demo photo ${photoId}: the manifest gives it no role (clean or room)`);
  return color;
}

/** The image kind of a product photo (decision 116): the clean photo is the CUTOUT, room photos are LIFESTYLE. */
const photoKind = (manifest: Map<string, DemoPhoto>, photoId: string) =>
  manifest.get(photoId)?.role === 'clean' ? ImageKind.CUTOUT : ImageKind.LIFESTYLE;

/** One product's photo list: every id checked, and the first one (only) is the clean product photo. */
function checkPhotoList(manifest: Map<string, DemoPhoto>, slug: string, colors: readonly string[], ids: string[]) {
  ids.forEach((id, index) => {
    photoColor(manifest, id, slug, colors);
    if ((index === 0) !== (manifest.get(id)!.role === 'clean'))
      throw new Error(`Demo product ${slug}: the clean photo must come first, and only once (${id})`);
  });
}

/** Checks every catalog photo against the manifest before anything is processed. */
function checkManifest(ctx: DemoLoadContext, data: DemoData): void {
  const manifest = new Map(ctx.manifest.map((p) => [p.id, p]));
  for (const p of data.products) checkPhotoList(manifest, p.slug, p.colors, p.photos);
  for (const [slug, ids] of Object.entries(data.seedPhotos)) checkPhotoList(manifest, slug, [], ids);
}

/**
 * The whole `load`: refuse when demo data is present, find and store the photos, write the catalog in one
 * transaction, then the state file. Returns the state that was written.
 */
export async function loadDemo(
  ctx: DemoLoadContext,
  flags: Pick<DemoFlags, 'replace'> & Partial<Pick<DemoFlags, 'deleteDemoOrders'>>,
): Promise<DemoState> {
  const data = ctx.data ?? DEMO;
  const present = await demoPresent(ctx.prisma, data);
  if (present && !flags.replace) throw new DemoAlreadyLoaded(ALREADY_LOADED);

  // The manifest and the photo files first: a missing photo refuses before anything (even `--replace`'s remove) runs.
  checkManifest(ctx, data);
  checkContentManifest(ctx.manifest, data);
  const files = await locateDemoPhotos(ctx.sourceDir, catalogPhotoIds(data));
  const contentFiles = await locateDemoPhotos(ctx.sourceDir, contentPhotoIds(data));
  const videoFiles = await locateDemoVideos(ctx.sourceDir, contentVideoIds(data));

  if (present) {
    // `--replace`: the same `remove` first, with the same refusal when orders used a demo promotion.
    const removed = await removeDemo(ctx, { deleteDemoOrders: flags.deleteDemoOrders === true });
    if (removed.refused) throw new Error(refusalMessage('demo-catalog load --replace', removed.blockingOrders));
    console.log(removeSummary(removed));
    if (removed.fileError) throw new Error(`deleting the old demo files failed (${removed.fileError})`);
  }

  const photos = await storeDemoImages(ctx.storage, files, 'product');
  let contentPhotos: Map<string, StoredDemoImage>;
  let videos: Map<string, StoredDemoVideo>;
  try {
    contentPhotos = await storeDemoImages(ctx.storage, contentFiles, 'content');
  } catch (e) {
    await removeDemoImages(ctx.storage, [...photos.values()]);
    throw e;
  }
  const stored = [...photos.values(), ...contentPhotos.values()];
  try {
    videos = await storeDemoVideos(ctx.storage, videoFiles);
  } catch (e) {
    await removeDemoImages(ctx.storage, stored);
    throw e;
  }

  let state: DemoState;
  try {
    state = await ctx.prisma.$transaction(async (tx) => {
      // One load at a time; a run that waited here sees the other's rows and refuses.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${DEMO_LOCK[0]}::int, ${DEMO_LOCK[1]}::int)`;
      if (await demoPresent(tx, data)) throw new DemoAlreadyLoaded(ALREADY_LOADED);
      const catalog = await loadCatalog(ctx, tx, photos);
      const content = await loadContent(ctx, tx, contentPhotos, videos);
      return {
        version: 1 as const,
        databaseId: await databaseFingerprint(tx),
        // Replaced by the commit time below.
        loadedAt: ctx.now.toISOString(),
        created: {
          ...catalog.created,
          ...content.created,
          storageKeys: [
            ...stored.flatMap(demoImageFiles).map((f) => f.key),
            ...[...videos.values()].map((v) => v.storageKey),
          ],
        },
        previousHome: content.previousHome,
        movedCategories: catalog.movedCategories,
        replacedPlaceholderSlugs: catalog.replacedPlaceholderSlugs,
        markedBestsellerSlugs: catalog.markedBestsellerSlugs,
        headers: content.headers,
      };
    }, TX_OPTIONS);
  } catch (e) {
    // Refused inside the lock: another run committed the same files (the keys come from the photo ids), so they stay.
    if (!(e instanceof DemoAlreadyLoaded)) {
      await removeDemoImages(ctx.storage, stored);
      await removeDemoVideos(ctx.storage, [...videos.values()]);
    }
    throw e;
  }
  // After the commit: a demo row with a later `updatedAt` was edited after the load (`status`).
  state.loadedAt = new Date().toISOString();
  try {
    await writeState(ctx.sourceDir, state);
  } catch (e) {
    throw new Error(
      `The demo IS loaded (the database part committed), but the state file ${statePath(ctx.sourceDir)} could not be ` +
        `written (${e instanceof Error ? e.message : String(e)}). \`demo-catalog remove\` will use the demo markers ` +
        'instead and restore the default home page.',
    );
  }
  return state;
}

/** `demo-catalog load`: prints a summary, or the reason it refused / failed. Returns the exit code. */
export async function runLoad(
  ctx: DemoLoadContext,
  flags: Pick<DemoFlags, 'replace'> & Partial<Pick<DemoFlags, 'deleteDemoOrders'>>,
): Promise<number> {
  try {
    const state = await loadDemo(ctx, flags);
    const c = state.created;
    console.log(
      `demo-catalog load: ${c.rooms.length} rooms, ${c.categories.length} categories, ${c.attributeValues.length} values, ` +
        `${c.products.length} products created, ${state.replacedPlaceholderSlugs.length} living-room products got photos, ` +
        `${c.promotions.length} promotions, ${c.banners.length} banners, ${c.landingPages.length} landing page, ` +
        `home page replaced (${state.previousHome.length} previous sections kept), ` +
        `${c.storageKeys.length} files stored. State: ${statePath(ctx.sourceDir)}. ` +
        'A running API shows the change within a minute.',
    );
    return 0;
  } catch (e) {
    console.error(`demo-catalog load: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}

/** The catalog part, inside the `load` transaction. `photos` are the stored product photos by id. */
export async function loadCatalog(
  ctx: DemoLoadContext,
  tx: Tx,
  photos: Map<string, StoredDemoImage>,
): Promise<CatalogLoadResult> {
  const data = ctx.data ?? DEMO;
  const now = ctx.now.getTime();
  const created: CatalogLoadResult['created'] = {
    attributes: [],
    searchSynonyms: [],
    shippingRates: [],
    rooms: [],
    categories: [],
    attributeValues: [],
    products: [],
  };
  const touched = new Set<number>();
  const manifest = new Map(ctx.manifest.map((p) => [p.id, p]));

  // ---- Base structure of the dev seed, only what is missing (spec §6 "fresh database") ----
  for (const [index, a] of ATTRIBUTES.entries()) {
    const attribute = await tx.attribute.findUnique({ where: { code: a.code }, include: { values: true } });
    if (!attribute) {
      created.attributes.push((await createSeedAttribute(tx, a, index)).id);
      continue;
    }
    for (const [i, [code, labelHe, hex]] of a.values.entries())
      if (!attribute.values.some((v) => v.code === code))
        created.attributeValues.push(
          (
            await tx.attributeValue.create({
              data: { attributeId: attribute.id, code, labelHe, swatchHex: hex ?? null, sortOrder: i },
            })
          ).id,
        );
  }
  for (const v of data.newAttributeValues) {
    const attribute = await tx.attribute.findUnique({ where: { code: v.attribute }, include: { values: true } });
    if (!attribute) throw new Error(`Unknown attribute ${v.attribute}`);
    if (attribute.values.some((x) => x.code === v.code)) continue;
    const sortOrder = Math.max(-1, ...attribute.values.map((x) => x.sortOrder)) + 1;
    created.attributeValues.push(
      (
        await tx.attributeValue.create({
          data: { attributeId: attribute.id, code: v.code, labelHe: v.labelHe, sortOrder },
        })
      ).id,
    );
  }
  const attributes = await tx.attribute.findMany({ include: { values: true } });
  const attributeIds = new Map(attributes.map((a) => [a.code, a.id]));
  const values = new Map<string, { id: number; labelHe: string }>();
  const labels = new Map<number, string>();
  for (const a of attributes)
    for (const v of a.values) {
      values.set(`${a.code}:${v.code}`, { id: v.id, labelHe: v.labelHe });
      labels.set(v.id, v.labelHe);
    }

  const categories = new Map<string, SeedCategory>();
  const existingCategory = (slug: string) => tx.category.findUnique({ where: { slug }, select: { id: true } });
  for (const [i, seed] of CATEGORIES.entries())
    await createSeedCategoryTree(tx, seed, i, attributeIds, categories, undefined, existingCategory, (id) =>
      created.categories.push(id),
    );

  for (const [i, r] of ROOMS.entries())
    if (!(await tx.room.findUnique({ where: { slug: r.slug }, select: { id: true } })))
      created.rooms.push((await tx.room.create({ data: { slug: r.slug, nameHe: r.nameHe, sortOrder: i } })).id);

  if ((await tx.searchSynonym.count()) === 0)
    for (const terms of SYNONYMS) created.searchSynonyms.push((await tx.searchSynonym.create({ data: { terms } })).id);

  if (!(await tx.shippingRate.findFirst({ where: { categoryId: null }, select: { id: true } }))) {
    const [deliveryPrice, assemblyPrice] = SAMPLE_DEFAULT_RATE;
    created.shippingRates.push(
      (await tx.shippingRate.create({ data: { categoryId: null, deliveryPrice, assemblyPrice } })).id,
    );
  }

  // ---- Demo rooms and furniture types ----
  for (const r of data.rooms)
    created.rooms.push((await tx.room.create({ data: { slug: r.slug, nameHe: r.nameHe, sortOrder: r.sortOrder } })).id);

  const topOrder = await tx.category.aggregate({ where: { parentId: null }, _max: { sortOrder: true } });
  let nextTop = (topOrder._max.sortOrder ?? -1) + 1;
  for (const c of data.categories) {
    const found = await tx.category.findUnique({
      where: { slug: c.slug },
      select: { id: true, nameHe: true, parent: { select: { slug: true } } },
    });
    if (found) {
      categories.set(c.slug, { id: found.id, nameHe: found.nameHe, parentSlug: found.parent?.slug ?? null });
      continue;
    }
    const category = await tx.category.create({
      data: {
        slug: c.slug,
        nameHe: c.nameHe,
        sortOrder: nextTop++,
        attributes: {
          create: c.attributes.map((code, i) => {
            const attributeId = attributeIds.get(code);
            if (!attributeId) throw new Error(`Unknown attribute ${code} on category ${c.slug}`);
            return { attributeId, sortOrder: i };
          }),
        },
      },
    });
    created.categories.push(category.id);
    categories.set(c.slug, { id: category.id, nameHe: c.nameHe, parentSlug: null });
  }
  // Categories the demo products use that neither the seed nor the demo lists (e.g. ones the owner made).
  const needed = new Set(data.products.map((p) => p.category).filter((slug) => !categories.has(slug)));
  for (const c of await tx.category.findMany({
    where: { slug: { in: [...needed] } },
    select: { id: true, slug: true, nameHe: true, parent: { select: { slug: true } } },
  }))
    categories.set(c.slug, { id: c.id, nameHe: c.nameHe, parentSlug: c.parent?.slug ?? null });

  const movedCategories = await orderTopCategories(tx, created.categories);

  const roomIds = new Map((await tx.room.findMany({ select: { id: true, slug: true } })).map((r) => [r.slug, r.id]));
  const roomId = (slug: string) => {
    const id = roomIds.get(slug);
    if (!id) throw new Error(`Unknown room ${slug}`);
    return id;
  };

  const build: ProductBuildContext = {
    valueId: (code, value) => {
      const v = values.get(`${code}:${value}`);
      if (!v) throw new Error(`Unknown attribute value ${code}:${value}`);
      return v.id;
    },
    valueLabel: (id) => labels.get(id)!,
    categories,
    now,
  };
  const imageRows = (nameHe: string, slug: string, colors: readonly string[], ids: readonly string[]) =>
    ids.map((id, sortOrder) => {
      const photo = photos.get(id);
      if (!photo) throw new Error(`Demo photo ${id} was not stored`);
      const color = photoColor(manifest, id, slug, colors);
      const colorValue = color ? values.get(`color:${color}`) : undefined;
      if (color && !colorValue) throw new Error(`Unknown colour ${color} of photo ${id}`);
      return {
        colorValueId: colorValue?.id ?? null,
        url: photo.url,
        storageKey: photo.storageKey,
        widths: photo.widths,
        width: photo.width,
        height: photo.height,
        altHe: colorValue ? `${nameHe} – ${colorValue.labelHe}` : nameHe,
        kind: photoKind(manifest, id),
        sortOrder,
      };
    });

  // ---- The dev seed's living-room products: real photos in place of the drawings, or the products themselves ----
  const replacedPlaceholderSlugs: string[] = [];
  const livingRoomId = roomId(ROOMS[0]!.slug);
  for (const [index, p] of PRODUCTS.entries()) {
    const ids = data.seedPhotos[p.slug] ?? [];
    const existing = await tx.product.findUnique({
      where: { slug: p.slug },
      select: { id: true, images: { select: { id: true, url: true, storageKey: true } } },
    });
    if (existing) {
      const placeholders = existing.images.filter((i) => !i.storageKey && i.url.startsWith(PLACEHOLDER_URL_PREFIX));
      // A product whose drawings the owner already replaced keeps its photos.
      if (placeholders.length === 0 || ids.length === 0) continue;
      await tx.image.deleteMany({ where: { id: { in: placeholders.map((i) => i.id) } } });
      const last = await tx.image.aggregate({ where: { productId: existing.id }, _max: { sortOrder: true } });
      const base = (last._max.sortOrder ?? -1) + 1;
      await tx.image.createMany({
        data: imageRows(p.nameHe, p.slug, [], ids).map((row) => ({
          ...row,
          productId: existing.id,
          sortOrder: base + row.sortOrder,
        })),
      });
      replacedPlaceholderSlugs.push(p.slug);
      touched.add(existing.id);
      continue;
    }
    const { id } = await createSeedProduct(tx, p, build, {
      sortOrder: index,
      roomIds: [livingRoomId],
      images: imageRows(p.nameHe, p.slug, [], ids),
      skus: demoVariantSkus(p),
    });
    created.products.push(id);
    touched.add(id);
  }

  // ---- The new demo products ----
  const demoCategories = new Set(data.categories.map((c) => c.slug));
  for (const [index, p] of data.products.entries()) {
    const { id } = await createSeedProduct(tx, p, build, {
      sortOrder: (demoCategories.has(p.category) ? ROOM_FIRST_SORT_BASE : PRODUCT_SORT_BASE) + index,
      roomIds: p.rooms.map(roomId),
      images: imageRows(p.nameHe, p.slug, p.colors, p.photos),
      skus: demoVariantSkus(p),
    });
    if (p.bestseller) await tx.$executeRaw`UPDATE products SET bestseller = true WHERE id = ${id}`;
    created.products.push(id);
    touched.add(id);
  }

  // ---- Bestsellers among the dev-seed products: only those not marked yet, so `remove` clears exactly these. Plain
  // SQL keeps `updated_at` (an `updatedAt` after the load means "edited by the owner" to `status` / `remove`). ----
  const markedBestsellerSlugs = (
    await tx.$queryRaw<{ slug: string }[]>`
      UPDATE products SET bestseller = true
      WHERE slug = ANY(${data.seedBestsellers}::text[]) AND bestseller = false
      RETURNING slug`
  )
    .map((r) => r.slug)
    .sort();

  // ---- Dev-seed products shown in the new rooms too (a product has many rooms) ----
  for (const [slug, rooms] of Object.entries(data.crossLinks)) {
    const product = await tx.product.findUnique({ where: { slug }, select: { id: true } });
    if (!product) continue;
    await tx.productRoom.createMany({
      data: rooms.map((room) => ({ productId: product.id, roomId: roomId(room) })),
      skipDuplicates: true,
    });
  }

  // The indexer only uses the client it is given (`tx`); its own is never touched here.
  await new SearchIndexer(ctx.prisma as unknown as PrismaService).reindex([...touched], tx);
  return { created, replacedPlaceholderSlugs, markedBestsellerSlugs, productIds: [...touched], movedCategories };
}

/**
 * The top-category order after `load` (pure): every category keeps its place except the `trailing` slugs, which move
 * to the end in their current relative order, so each new room lists its own furniture (the demo categories, created
 * last) before the shared accessories. A trailing slug that is not in the list is skipped (a fresh database gets the
 * seed categories from `load` itself; an owner may have deleted one).
 */
export function orderedTopCategories<T extends { slug: string }>(tops: readonly T[], trailing: readonly string[]): T[] {
  const moving = new Set(trailing);
  return [...tops.filter((c) => !moving.has(c.slug)), ...tops.filter((c) => moving.has(c.slug))];
}

/**
 * Renumbers the top categories 0.. in `orderedTopCategories` order. A row whose number changes is returned (rows this
 * run created excluded, `remove` deletes them) so `remove` can put the old number back. Sub-categories are not touched.
 */
async function orderTopCategories(tx: Tx, createdIds: readonly number[]): Promise<DemoMovedCategory[]> {
  const tops = await tx.category.findMany({
    where: { parentId: null },
    select: { id: true, slug: true, sortOrder: true },
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
  });
  const moved: DemoMovedCategory[] = [];
  for (const [to, c] of orderedTopCategories(tops, DEMO_TRAILING_SEED_CATEGORIES).entries()) {
    if (c.sortOrder === to) continue;
    await tx.category.update({ where: { id: c.id }, data: { sortOrder: to } });
    if (!createdIds.includes(c.id)) moved.push({ slug: c.slug, from: c.sortOrder, to });
  }
  return moved;
}
