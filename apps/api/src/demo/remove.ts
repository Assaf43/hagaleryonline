/**
 * `demo-catalog remove` (decision 114, spec §6): deletes everything `load` added and puts back what it replaced. Demo
 * rows are found by their markers (`DEMO-` SKUs, `הדגמה:` names, `demo/` storage keys, the landing slug, the demo room /
 * category / value codes) and by the ids in the state file when it belongs to this database. The database part runs
 * in one transaction under the `load` lock; the files are deleted after it commits, then the state file.
 *
 * Kept on purpose (and reported): rows the owner had before `load` (only a matching state file tells them apart: with
 * it, rooms, categories and values come from its ids; without it, from the demo codes), and demo-created base rows a
 * non-demo product still uses. A demo product the owner edited is still removed (it is demo data).
 */
import { rm } from 'node:fs/promises';
import { OrderStatus, type Prisma, type PrismaClient } from '../generated/prisma/client.js';
import { DB_KIND } from '../content/home/home-config.js';
import { imageFiles } from '../media/image-urls.js';
import type { StorageProvider } from '../media/storage.js';
import { CATEGORIES, PRODUCTS } from '../seed/seed-data.js';
import { placeholderImages } from '../seed/seed-catalog.js';
import { DEMO, DEMO_PROMO_PREFIX, DEMO_SKU_PREFIX, DEMO_TRAILING_SEED_CATEGORIES } from './data/index.js';
import { defaultHomeSections } from './default-home.js';
import type { DemoData, DemoFlags, DemoMovedCategory, DemoPreviousHomeSection, DemoState } from './demo-types.js';
import { removeHeaders } from './headers.js';
import { verifiedState } from './state-ids.js';
import { DEMO_LOCK, databaseFingerprint, readState, statePath } from './state.js';

type Tx = Prisma.TransactionClient;
type Db = Tx | PrismaClient;
type StoredFile = { key: string; visibility: 'public' | 'private' };

/** What `remove` and `status` work with. */
export interface DemoRemoveContext {
  prisma: PrismaClient;
  storage: StorageProvider;
  /** `DEMO_SOURCE_DIR`: the state file and the downloaded photos. */
  sourceDir: string;
  /** Default `DEMO`. */
  data?: DemoData;
}

export interface DemoRemoveResult {
  /** Rows (and files) removed or restored, by kind. Empty when refused. */
  removed: Record<string, number>;
  /** Rows left in place on purpose, with the reason (spec §6). */
  kept: string[];
  /** Orders that used a demo promotion: `#<number> <status> <created, ISO>`. */
  blockingOrders: string[];
  /** True when blocking orders stopped the removal (nothing was changed). */
  refused: boolean;
  /** Orders deleted with `--delete-demo-orders`. */
  deletedOrders: string[];
  /** Where the home page came from: the state file, the default rows, or untouched (nothing demo was found). */
  home: 'state' | 'default' | 'untouched';
  state: StateMatch;
  /** Ids of a matching state file whose rows are no longer demo rows (e.g. after `db:seed`): left alone. */
  skipped: string[];
  /** File deletion failed: the database part is done, the state file is kept so a second run retries the files. */
  fileError?: string;
}

export type StateMatch = 'match' | 'missing' | 'mismatch';

/**
 * The state file, and whether it belongs to this database (a copied folder or another database's file does not). A
 * matching state comes back with only the ids whose rows still carry a demo marker (`state-ids.ts`); the others are
 * listed in `skipped`.
 */
export async function matchingState(
  db: Db,
  sourceDir: string,
  data: DemoData = DEMO,
): Promise<{ state: DemoState | null; match: StateMatch; skipped: string[] }> {
  const state = await readState(sourceDir);
  if (!state) return { state: null, match: 'missing', skipped: [] };
  const id = await databaseFingerprint(db as Tx);
  if (state.databaseId !== id) return { state: null, match: 'mismatch', skipped: [] };
  const verified = await verifiedState(db, state, data);
  return { state: verified.state, match: 'match', skipped: verified.skipped };
}

const orderLine = (o: { number: number; status: OrderStatus; createdAt: Date }) =>
  `#${o.number} ${o.status.toLowerCase()} ${o.createdAt.toISOString()}`;

/** Ids of the demo promotions: `הדגמה:` names and the state's ids (already checked by `matchingState`). */
export async function demoPromotionIds(db: Db, state: DemoState | null): Promise<number[]> {
  const rows = await db.promotion.findMany({
    where: {
      OR: [{ name: { startsWith: DEMO_PROMO_PREFIX } }, { id: { in: state?.created.promotions ?? [] } }],
    },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/**
 * Orders that hold a demo promotion (RESTRICT), or a line bought at a demo sale price (`salePromotionId`, no foreign key,
 * D2): they stop `remove` unless `--delete-demo-orders` is given.
 */
export async function blockingOrders(db: Db, promotionIds: number[]) {
  return db.order.findMany({
    where: { OR: usesDemoPromotion(promotionIds) },
    select: { id: true, number: true, status: true, createdAt: true },
    orderBy: { number: 'asc' },
  });
}

/** Products the demo made: any `DEMO-` SKU, plus the state's ids (already checked by `matchingState`). */
export async function demoProductIds(db: Db, state: DemoState | null): Promise<number[]> {
  const rows = await db.product.findMany({
    where: {
      OR: [
        { variants: { some: { sku: { startsWith: DEMO_SKU_PREFIX } } } },
        { id: { in: state?.created.products ?? [] } },
      ],
    },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  return rows.map((r) => r.id);
}

/** An order that used a demo promotion: as its order discount or as a line's sale price. */
const usesDemoPromotion = (promotionIds: number[]) => [
  { promotionId: { in: promotionIds } },
  { items: { some: { salePromotionId: { in: promotionIds } } } },
];

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** One `remove` (see the file comment). Throws on a database error (nothing is changed then). */
export async function removeDemo(
  ctx: DemoRemoveContext,
  flags: Pick<DemoFlags, 'deleteDemoOrders'>,
  log: (line: string) => void = console.log,
): Promise<DemoRemoveResult> {
  const data = ctx.data ?? DEMO;
  const files: StoredFile[] = [];
  const outcome = await ctx.prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${DEMO_LOCK[0]}::int, ${DEMO_LOCK[1]}::int)`;
      const { state, match, skipped } = await matchingState(tx, ctx.sourceDir, data);
      const result: DemoRemoveResult = {
        removed: {},
        kept: [],
        blockingOrders: [],
        refused: false,
        deletedOrders: [],
        home: 'untouched',
        state: match,
        skipped,
      };
      const count = (kind: string, n: number) => {
        if (n > 0) result.removed[kind] = (result.removed[kind] ?? 0) + n;
      };

      // ---- Orders (spec §6): a demo promotion in an order blocks its deletion (RESTRICT) ----
      const promotionIds = await demoPromotionIds(tx, state);
      const blocking = await blockingOrders(tx, promotionIds);
      result.blockingOrders = blocking.map(orderLine);
      if (blocking.length > 0 && !flags.deleteDemoOrders) {
        result.refused = true;
        return result;
      }
      if (flags.deleteDemoOrders) {
        const orders = await tx.order.findMany({
          where: {
            OR: [
              ...usesDemoPromotion(promotionIds),
              { items: { some: {}, every: { sku: { startsWith: DEMO_SKU_PREFIX } } } },
            ],
          },
          select: { id: true, number: true, status: true, createdAt: true },
          orderBy: { number: 'asc' },
        });
        if (orders.length > 0) {
          result.deletedOrders = orders.map(orderLine);
          log(`demo-catalog remove: deleting ${plural(orders.length, 'demo order')}:`);
          for (const line of result.deletedOrders) log(`  ${line}`);
          count(
            'orders',
            await deleteOrders(
              tx,
              orders.map((o) => o.id),
              files,
            ),
          );
        }
      }

      // ---- Landing page, banners, content photos (image RESTRICT: pages and banners first) ----
      count(
        'landing pages',
        (
          await tx.landingPage.deleteMany({
            where: { OR: [{ slug: data.landing.slug }, { id: { in: state?.created.landingPages ?? [] } }] },
          })
        ).count,
      );
      count(
        'banners',
        (
          await tx.banner.deleteMany({
            where: {
              OR: [{ nameHe: { startsWith: DEMO_PROMO_PREFIX } }, { id: { in: state?.created.banners ?? [] } }],
            },
          })
        ).count,
      );
      // ---- Category / room headers (D4), before their photos go ----
      count('page headers', await removeHeaders(tx, data, state, result.kept));

      const contentImages = await tx.contentImage.findMany({
        where: {
          OR: [{ storageKey: { startsWith: 'demo/' } }, { id: { in: state?.created.contentImages ?? [] } }],
        },
        include: {
          _count: {
            select: {
              banners: true,
              mobileBanners: true,
              landingPages: true,
              mobileLandingPages: true,
              categoryHeaders: true,
              roomHeaders: true,
            },
          },
        },
      });
      const freeImages = contentImages.filter((c) => Object.values(c._count).every((n) => n === 0));
      for (const c of contentImages.filter((x) => !freeImages.includes(x)))
        result.kept.push(`content image ${c.storageKey} (used by a non-demo banner, landing page or page header)`);
      await tx.contentImage.deleteMany({ where: { id: { in: freeImages.map((c) => c.id) } } });
      count('content images', freeImages.length);
      for (const c of freeImages) files.push(...imageFiles(c));

      // Banner videos (D3 follow-up): the demo's own, by their `demo/` key, unless a non-demo banner uses one.
      const contentVideos = await tx.contentVideo.findMany({
        where: { storageKey: { startsWith: 'demo/' } },
        include: { _count: { select: { banners: true } } },
      });
      const freeVideos = contentVideos.filter((v) => v._count.banners === 0);
      for (const v of contentVideos.filter((x) => !freeVideos.includes(x)))
        result.kept.push(`content video ${v.storageKey} (used by a non-demo banner)`);
      await tx.contentVideo.deleteMany({ where: { id: { in: freeVideos.map((v) => v.id) } } });
      count('content videos', freeVideos.length);
      for (const v of freeVideos) files.push({ key: v.storageKey, visibility: 'public' });

      // ---- Promotions ----
      count('promotions', (await tx.promotion.deleteMany({ where: { id: { in: promotionIds } } })).count);

      // ---- Products: demo photos on the dev-seed products give way to the placeholders again ----
      const productIds = await demoProductIds(tx, state);
      const productImages = await tx.image.findMany({
        where: { OR: [{ productId: { in: productIds } }, { storageKey: { startsWith: 'demo/' } }] },
        select: { id: true, productId: true, storageKey: true, widths: true },
      });
      for (const image of productImages) files.push(...imageFiles(image));
      const onOthers = productImages.filter((i) => !productIds.includes(i.productId));
      await tx.image.deleteMany({ where: { id: { in: onOthers.map((i) => i.id) } } });
      count('demo photos on other products', onOthers.length);

      const restore = new Set(state?.replacedPlaceholderSlugs ?? []);
      for (const p of await tx.product.findMany({
        where: { id: { in: onOthers.map((i) => i.productId) } },
        select: { slug: true },
      }))
        restore.add(p.slug);
      for (const seed of PRODUCTS.filter((p) => restore.has(p.slug))) {
        const product = await tx.product.findUnique({
          where: { slug: seed.slug },
          select: {
            id: true,
            images: { select: { id: true } },
          },
        });
        // Like `load`: a product with photos of its own (the owner's) keeps them and gets no drawings back.
        if (!product || productIds.includes(product.id) || product.images.length > 0) continue;
        await tx.image.createMany({ data: placeholderImages(seed).map((i) => ({ ...i, productId: product.id })) });
        count('placeholder photos restored', 2);
      }

      // Dev-seed bestsellers `load` marked (D2): cleared only from the state, and only while still marked (plain SQL
      // keeps `updated_at`, as `load` did). Without the state there is no telling them from the owner's own marks.
      const marked = state?.markedBestsellerSlugs ?? [];
      if (marked.length > 0)
        count(
          'bestseller marks cleared',
          await tx.$executeRaw`UPDATE products SET bestseller = false WHERE slug = ANY(${marked}::text[]) AND bestseller = true`,
        );
      if (!state)
        for (const p of await tx.product.findMany({
          where: { slug: { in: data.seedBestsellers }, bestseller: true, id: { notIn: productIds } },
          select: { slug: true },
        }))
          result.kept.push(`bestseller mark on ${p.slug} (no state file: it may be the owner's own)`);

      // Rooms to remove: from the state when it matches (exact), else the demo codes.
      const rooms = await tx.room.findMany({
        where: state ? { id: { in: state.created.rooms } } : { slug: { in: data.rooms.map((r) => r.slug) } },
        select: { id: true, slug: true },
      });
      // Dev-seed products shown in the demo rooms: demo links.
      for (const [slug, roomSlugs] of Object.entries(data.crossLinks))
        count(
          'room links',
          (
            await tx.productRoom.deleteMany({
              where: {
                product: { slug },
                room: { slug: { in: roomSlugs } },
                roomId: { in: rooms.map((r) => r.id) },
              },
            })
          ).count,
        );

      count('products', (await tx.product.deleteMany({ where: { id: { in: productIds } } })).count);

      // ---- Base rows: only when no product is left using them (every product left is a non-demo one) ----
      for (const room of rooms) {
        const used = await tx.productRoom.count({ where: { roomId: room.id } });
        if (used > 0) result.kept.push(`room ${room.slug} (${plural(used, 'non-demo product')})`);
        else count('rooms', (await tx.room.deleteMany({ where: { id: room.id } })).count);
      }
      await removeCategories(tx, state, data, result, count);
      await restoreCategoryOrder(tx, state, result, count);
      await removeValues(tx, state, data, result, count);
      if (state) {
        const products = await tx.product.count();
        const synonyms = state.created.searchSynonyms;
        const rates = state.created.shippingRates;
        if (products > 0 && synonyms.length + rates.length > 0)
          result.kept.push(
            `search synonyms and the default shipping rate made on a fresh database (${plural(products, 'non-demo product')} left)`,
          );
        else {
          count('search synonyms', (await tx.searchSynonym.deleteMany({ where: { id: { in: synonyms } } })).count);
          count('shipping rates', (await tx.shippingRate.deleteMany({ where: { id: { in: rates } } })).count);
        }
      }

      // ---- Home page: the rows from before `load`, or the default rows ----
      const found = Object.keys(result.removed).length > 0 || result.kept.length > 0;
      if (state || found) {
        // Like the admin save: one writer of the home rows at a time.
        await tx.$executeRaw`LOCK TABLE home_sections IN EXCLUSIVE MODE`;
        const rows: DemoPreviousHomeSection[] = state ? state.previousHome : defaultHomeSections();
        await tx.homeSection.deleteMany({});
        await tx.homeSection.createMany({
          data: rows.map((s) => ({
            sortOrder: s.sortOrder,
            kind: DB_KIND[s.kind],
            titleHe: s.titleHe,
            visible: s.visible,
            config: s.config as Prisma.InputJsonValue,
          })),
        });
        result.home = state ? 'state' : 'default';
        count('home sections written', rows.length);
      }
      if (state)
        for (const key of state.created.storageKeys)
          if (key.startsWith('demo/')) files.push({ key, visibility: 'public' });
          else if (key.startsWith('originals/demo/')) files.push({ key, visibility: 'private' });
      return result;
    },
    { timeout: 10 * 60_000, maxWait: 30_000 },
  );
  if (outcome.refused) return outcome;

  // ---- After the commit: the files, then the state file ----
  const unique = [...new Map(files.map((f) => [`${f.visibility}:${f.key}`, f])).values()];
  try {
    await ctx.storage.remove(unique);
    if (unique.length > 0) outcome.removed['files (incl. missing)'] = unique.length;
  } catch (e) {
    outcome.fileError = e instanceof Error ? e.message : String(e);
    return outcome;
  }
  if (outcome.state === 'match') await rm(statePath(ctx.sourceDir), { force: true });
  return outcome;
}

/** Orders and what hangs on them: tax documents and refunds (RESTRICT) first, messages and tickets too. */
async function deleteOrders(tx: Tx, ids: string[], files: StoredFile[]): Promise<number> {
  const where = { orderId: { in: ids } };
  for (const invoice of await tx.invoice.findMany({ where, select: { fileKey: true } }))
    if (invoice.fileKey) files.push({ key: invoice.fileKey, visibility: 'private' });
  await tx.invoice.deleteMany({ where });
  await tx.refund.deleteMany({ where });
  await tx.notificationLog.deleteMany({ where });
  for (const ticket of await tx.supportTicket.findMany({ where, select: { attachments: true } }))
    for (const a of ticket.attachments) files.push({ key: a.storageKey, visibility: 'private' });
  await tx.supportTicket.deleteMany({ where });
  // Payments, items, status events, delivery slots and outbox jobs cascade.
  return (await tx.order.deleteMany({ where: { id: { in: ids } } })).count;
}

/** Categories, children first; one with a product or a sub-category left stays. */
async function removeCategories(
  tx: Tx,
  state: DemoState | null,
  data: DemoData,
  result: DemoRemoveResult,
  count: (kind: string, n: number) => void,
): Promise<void> {
  let pending = await tx.category.findMany({
    where: state ? { id: { in: state.created.categories } } : { slug: { in: data.categories.map((c) => c.slug) } },
    select: { id: true, slug: true },
  });
  for (let progress = true; progress && pending.length > 0;) {
    progress = false;
    // `pending` is replaced, never changed in place, so the loop walks this round's list.
    for (const c of pending) {
      const [products, children] = [
        await tx.product.count({ where: { categoryId: c.id } }),
        await tx.category.count({ where: { parentId: c.id } }),
      ];
      if (products > 0 || children > 0) continue;
      await tx.category.delete({ where: { id: c.id } });
      count('categories', 1);
      pending = pending.filter((x) => x.id !== c.id);
      progress = true;
    }
  }
  for (const c of pending) {
    const products = await tx.product.count({ where: { categoryId: c.id } });
    result.kept.push(
      `category ${c.slug} (${products > 0 ? plural(products, 'non-demo product') : 'has non-demo sub-categories'})`,
    );
  }
}

/**
 * Puts the seed categories `load` moved back where they were. With the state file: each row only while it still has the
 * number `load` wrote (a row changed since is left and reported). Without it: the moved categories are the known
 * `DEMO_TRAILING_SEED_CATEGORIES`, put back at their place in the seed list, and only when this run removed demo
 * categories (nothing demo found = nothing to undo).
 */
async function restoreCategoryOrder(
  tx: Tx,
  state: DemoState | null,
  result: DemoRemoveResult,
  count: (kind: string, n: number) => void,
): Promise<void> {
  let moved: (DemoMovedCategory | { slug: string; from: number; to: null })[];
  if (state) moved = state.movedCategories ?? [];
  else if ((result.removed.categories ?? 0) > 0)
    moved = DEMO_TRAILING_SEED_CATEGORIES.map((slug) => ({
      slug,
      from: CATEGORIES.findIndex((c) => c.slug === slug),
      to: null,
    }));
  else moved = [];
  for (const m of moved) {
    const row = await tx.category.findFirst({
      where: { slug: m.slug, parentId: null },
      select: { id: true, sortOrder: true },
    });
    if (!row || row.sortOrder === m.from) continue;
    if (m.to !== null && row.sortOrder !== m.to) {
      result.kept.push(`category ${m.slug} position (${row.sortOrder}; changed after load, was ${m.from})`);
      continue;
    }
    await tx.category.update({ where: { id: row.id }, data: { sortOrder: m.from } });
    count('category positions restored', 1);
  }
}

/** Closed-list values (and, on a fresh database, whole attributes) no product, variant or photo uses any more. */
async function removeValues(
  tx: Tx,
  state: DemoState | null,
  data: DemoData,
  result: DemoRemoveResult,
  count: (kind: string, n: number) => void,
): Promise<void> {
  const used = async (valueId: number) =>
    (await tx.productAttributeValue.count({ where: { attributeValueId: valueId } })) +
    (await tx.variantAttributeValue.count({ where: { attributeValueId: valueId } })) +
    (await tx.image.count({ where: { colorValueId: valueId } }));
  const values = await tx.attributeValue.findMany({
    where: state
      ? { id: { in: state.created.attributeValues } }
      : { OR: data.newAttributeValues.map((v) => ({ code: v.code, attribute: { code: v.attribute } })) },
    select: { id: true, code: true, attribute: { select: { code: true } } },
  });
  for (const v of values) {
    if ((await used(v.id)) > 0) result.kept.push(`value ${v.attribute.code}:${v.code} (used by a non-demo product)`);
    else count('attribute values', (await tx.attributeValue.deleteMany({ where: { id: v.id } })).count);
  }
  if (!state) return;
  for (const a of await tx.attribute.findMany({
    where: { id: { in: state.created.attributes } },
    select: { id: true, code: true, values: { select: { id: true } } },
  })) {
    let inUse = (await tx.categoryAttribute.count({ where: { attributeId: a.id } })) > 0;
    for (const v of a.values) if (!inUse && (await used(v.id)) > 0) inUse = true;
    if (inUse) result.kept.push(`attribute ${a.code} (used by a non-demo category or product)`);
    else count('attributes', (await tx.attribute.deleteMany({ where: { id: a.id } })).count);
  }
}

/** The refusal text (also used by `load --replace`). */
export function refusalMessage(command: string, orders: string[]): string {
  return [
    `${command}: refused, ${plural(orders.length, 'order')} used a demo promotion:`,
    ...orders.map((o) => `  ${o}`),
    `Nothing was removed. Run \`${command} --delete-demo-orders\` to delete these orders (and orders made only of ` +
      'DEMO- items) together with the demo.',
  ].join('\n');
}

/** The summary `remove` (and `load --replace`) prints. */
export function removeSummary(r: DemoRemoveResult): string {
  const removed = Object.entries(r.removed)
    .map(([kind, n]) => `${n} ${kind}`)
    .join(', ');
  const home =
    r.home === 'state'
      ? 'home page restored from the state file'
      : r.home === 'default'
        ? `default home page restored (state file ${r.state === 'missing' ? 'missing' : 'from another database'})`
        : 'home page untouched (no demo data found)';
  const stateFile =
    r.state === 'match'
      ? r.fileError
        ? 'state file kept'
        : 'state file deleted'
      : r.state === 'mismatch'
        ? 'state file of another database left in place'
        : 'no state file';
  return [
    `demo-catalog remove: ${removed || 'nothing to remove'}; ${home}; ${stateFile}.`,
    ...r.kept.map((k) => `  kept: ${k}`),
    ...r.skipped.map((k) => `  ${k}`),
    'A running API shows the change within a minute.',
  ].join('\n');
}

/** `demo-catalog remove`: prints the summary or the refusal. Returns the exit code. */
export async function runRemove(ctx: DemoRemoveContext, flags: Pick<DemoFlags, 'deleteDemoOrders'>): Promise<number> {
  try {
    const r = await removeDemo(ctx, flags);
    if (r.refused) {
      console.error(refusalMessage('demo-catalog remove', r.blockingOrders));
      return 1;
    }
    console.log(removeSummary(r));
    if (r.fileError) {
      console.error(
        `demo-catalog remove: the database part is done, but deleting the demo files failed (${r.fileError}). ` +
          'Run `demo-catalog remove` again to retry them.',
      );
      return 1;
    }
    return 0;
  } catch (e) {
    console.error(`demo-catalog remove: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}
