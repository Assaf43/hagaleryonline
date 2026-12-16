/**
 * `demo-catalog status` (decision 114, spec §6): what is loaded, whether the state file belongs to this database, demo
 * rows edited after the load (listed first: `remove` deletes them anyway) and the orders that would block `remove`.
 * Read-only.
 */
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { ROOMS } from '../seed/seed-data.js';
import { DEMO, DEMO_PROMO_PREFIX, DEMO_SKU_PREFIX } from './data/index.js';
import { blockingOrders, demoProductIds, demoPromotionIds, matchingState, type DemoRemoveContext } from './remove.js';

export async function demoStatus(ctx: DemoRemoveContext): Promise<string> {
  const data = ctx.data ?? DEMO;
  const db = ctx.prisma;
  const { state, match, skipped } = await matchingState(db, ctx.sourceDir, data);
  const lines: string[] = ['demo-catalog status'];

  lines.push(
    match === 'match'
      ? `state file: present, matches this database (loaded ${state!.loadedAt})`
      : match === 'missing'
        ? 'state file: missing (remove will use the demo markers and restore the default home page)'
        : 'state file: present, does NOT match this database (remove will use the demo markers and restore the default home page)',
  );
  for (const line of skipped) lines.push(`  ${line}`);

  const productIds = await demoProductIds(db, state);
  const promotionIds = await demoPromotionIds(db, state);
  const bannerWhere = {
    OR: [{ nameHe: { startsWith: DEMO_PROMO_PREFIX } }, { id: { in: state?.created.banners ?? [] } }],
  };
  const landingWhere = { OR: [{ slug: data.landing.slug }, { id: { in: state?.created.landingPages ?? [] } }] };

  // Edited after the load: only a matching state knows when that was.
  if (state) {
    const after = { gt: new Date(state.loadedAt) };
    const edited = [
      ...(
        await db.product.findMany({ where: { id: { in: productIds }, updatedAt: after }, select: { slug: true } })
      ).map((p) => `product ${p.slug}`),
      ...(
        await db.promotion.findMany({ where: { id: { in: promotionIds }, updatedAt: after }, select: { name: true } })
      ).map((p) => `promotion ${p.name}`),
      ...(await db.banner.findMany({ where: { ...bannerWhere, updatedAt: after }, select: { nameHe: true } })).map(
        (b) => `banner ${b.nameHe}`,
      ),
      ...(await db.landingPage.findMany({ where: { ...landingWhere, updatedAt: after }, select: { slug: true } })).map(
        (l) => `landing page ${l.slug}`,
      ),
    ];
    lines.push(edited.length === 0 ? 'edited after load: none' : `edited after load: ${edited.length}`);
    for (const e of edited) lines.push(`  ${e}`);
  } else lines.push('edited after load: unknown (no matching state file)');

  lines.push('rooms (products / demo products):');
  for (const slug of [...ROOMS.map((r) => r.slug), ...data.rooms.map((r) => r.slug)]) {
    const room = await db.room.findUnique({ where: { slug }, select: { id: true } });
    if (!room) {
      lines.push(`  ${slug}: not in the database`);
      continue;
    }
    const all = await db.productRoom.count({ where: { roomId: room.id } });
    const demo = await db.productRoom.count({ where: { roomId: room.id, productId: { in: productIds } } });
    lines.push(`  ${slug}: ${all} products (${demo} demo)`);
  }
  lines.push(
    `demo products: ${productIds.length}, demo variants: ${await db.variant.count({ where: { sku: { startsWith: DEMO_SKU_PREFIX } } })}`,
  );
  const promotions = await db.promotion.findMany({ where: { id: { in: promotionIds } }, select: { name: true } });
  lines.push(
    `promotions: ${promotions.length}${promotions.length ? ` (${promotions.map((p) => p.name).join(', ')})` : ''}`,
  );
  lines.push(`banners: ${await db.banner.count({ where: bannerWhere })}`);
  const landing = await db.landingPage.findMany({ where: landingWhere, select: { slug: true, status: true } });
  lines.push(
    `landing page: ${landing.length ? landing.map((l) => `${l.slug} (${l.status.toLowerCase()})`).join(', ') : 'none'}`,
  );
  if (state) {
    const moved = state.movedCategories ?? [];
    lines.push(
      `seed categories moved behind the demo ones: ${moved.length}${moved.length ? ` (${moved.map((m) => m.slug).join(', ')}; remove puts them back)` : ''}`,
    );
  }
  const headerRows = [
    ...(
      await db.room.findMany({
        where: { slug: { in: data.headers.filter((h) => h.table === 'room').map((h) => h.slug) } },
        select: { slug: true, introHe: true },
      })
    ).map((r) => ({ table: 'room', ...r })),
    ...(
      await db.category.findMany({
        where: { slug: { in: data.headers.filter((h) => h.table === 'category').map((h) => h.slug) } },
        select: { slug: true, introHe: true },
      })
    ).map((r) => ({ table: 'category', ...r })),
  ];
  const demoHeaders = headerRows.filter((r) =>
    data.headers.some((h) => h.table === r.table && h.slug === r.slug && h.introHe === r.introHe),
  );
  lines.push(
    `page headers with the demo text: ${demoHeaders.length}${demoHeaders.length ? ` (${demoHeaders.map((r) => `${r.table} ${r.slug}`).join(', ')})` : ''}`,
  );
  lines.push(`product photos: ${await db.image.count({ where: { storageKey: { startsWith: 'demo/' } } })}`);
  lines.push(`content images: ${await db.contentImage.count({ where: { storageKey: { startsWith: 'demo/' } } })}`);
  const photosDir = join(ctx.sourceDir, 'photos');
  let onDisk = 0;
  try {
    onDisk = (await readdir(photosDir, { withFileTypes: true })).filter((e) => e.isFile()).length;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  lines.push(`photo files on disk: ${onDisk} in ${photosDir}`);

  const blocking = await blockingOrders(db, promotionIds);
  lines.push(blocking.length === 0 ? 'blocking orders: none' : `blocking orders: ${blocking.length}`);
  for (const o of blocking) lines.push(`  #${o.number} ${o.status.toLowerCase()} ${o.createdAt.toISOString()}`);
  return lines.join('\n');
}

/** `demo-catalog status`: prints the report. Returns the exit code. */
export async function runStatus(ctx: DemoRemoveContext): Promise<number> {
  try {
    console.log(await demoStatus(ctx));
    return 0;
  } catch (e) {
    console.error(`demo-catalog status: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}
