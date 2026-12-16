/**
 * `demo-catalog load` (decision 114, spec §4.3, §4.4), content part: member prices on the listed variants, the bedroom
 * sale and the `NESTO10` coupon, the content photos, the banners, the home page (the previous rows are kept in the
 * state for `remove`) and the `bedroom-sale` landing page. Runs inside the `load` transaction after `loadCatalog`. Every
 * row goes through the admin's own input parsers first, so the demo can never write what the admin would refuse.
 * Existing promotions, the announcement bar, info pages, FAQ and site details are not touched.
 */
import { HttpException } from '@nestjs/common';
import type { HomeSectionKind } from '@hg/models';
import {
  DiscountType,
  LandingStatus,
  PromotionKind,
  PromotionTarget,
  type Prisma,
} from '../generated/prisma/client.js';
import { parseBannerInput, parseHomeInput, parseLandingInput } from '../content/content-admin-input.js';
import { DB_OVERLAY } from '../content/content-image-ref.js';
import { checkProductSource } from '../content/product-source-check.js';
import { configJson, DB_KIND, KIND } from '../content/home/home-config.js';
import { parsePromotionInput } from '../promotions/promotions-admin-input.js';
import { DEMO, demoVariantSkus } from './data/index.js';
import type { StoredDemoImage, StoredDemoVideo } from './demo-images.js';
import type {
  DemoCreatedIds,
  DemoData,
  DemoPhoto,
  DemoPreviousHomeSection,
  DemoProductSource,
  DemoHeaderChange,
  DemoPromotion,
  DemoWindow,
} from './demo-types.js';
import { loadHeaders } from './headers.js';
import type { DemoLoadContext } from './load-catalog.js';

type Tx = Prisma.TransactionClient;

const DAY_MS = 24 * 60 * 60 * 1000;
const AGOROT = 100;

/** What `loadContent` created, for the state file and the summary. */
export interface ContentLoadResult {
  created: Pick<DemoCreatedIds, 'contentImages' | 'banners' | 'promotions' | 'landingPages'>;
  previousHome: DemoPreviousHomeSection[];
  /** Category / room headers written (D4). */
  headers: DemoHeaderChange[];
  /** Variants that got a member price. */
  memberPriceVariants: number;
}

/** Photo ids of the banners and the landing page (desktop, then mobile), in a stable order. */
export function contentPhotoIds(data: DemoData = DEMO): string[] {
  return [
    ...new Set(
      [...data.banners.flatMap((b) => [b.photo, b.mobilePhoto]), data.landing.photo, data.landing.mobilePhoto].filter(
        (id): id is string => !!id,
      ),
    ),
  ];
}

/** Video ids the banners use (D3 follow-up), each once; every one must be in `data.videos`. */
export function contentVideoIds(data: DemoData = DEMO): string[] {
  const ids = [...new Set(data.banners.flatMap((b) => (b.video ? [b.video] : [])))];
  for (const id of ids)
    if (!data.videos.some((v) => v.id === id)) throw new Error(`Demo banner video ${id} is not in the video list`);
  return ids;
}

/** Every content photo must be in the manifest, for the banner / landing page and the screen size that uses it. */
export function checkContentManifest(manifest: readonly DemoPhoto[], data: DemoData = DEMO): void {
  const byId = new Map(manifest.map((p) => [p.id, p]));
  const expect = (id: string, kind: 'banner' | 'landing', key: string, variant: 'desktop' | 'mobile') => {
    const entry = byId.get(id);
    if (!entry) throw new Error(`Demo photo ${id} is not in the photo manifest`);
    const t = entry.target;
    if (t.kind !== kind || t.key !== key || t.variant !== variant)
      throw new Error(`Demo photo ${id}: the manifest gives it to another target, not the ${variant} ${kind} ${key}`);
  };
  for (const b of data.banners) {
    expect(b.photo, 'banner', b.key, 'desktop');
    if (b.mobilePhoto) expect(b.mobilePhoto, 'banner', b.key, 'mobile');
  }
  expect(data.landing.photo, 'landing', data.landing.slug, 'desktop');
  if (data.landing.mobilePhoto) expect(data.landing.mobilePhoto, 'landing', data.landing.slug, 'mobile');
}

/** Runs an admin input parser; its 400 becomes a plain error naming the demo row and the field. */
function parsed<T>(what: string, parse: () => T): T {
  try {
    return parse();
  } catch (e) {
    if (e instanceof HttpException) throw new Error(`Demo ${what} is invalid: ${JSON.stringify(e.getResponse())}`);
    throw e;
  }
}

/** The content part of `load`, inside its transaction. `images` are the stored content photos by id. */
export async function loadContent(
  ctx: DemoLoadContext,
  tx: Tx,
  images: Map<string, StoredDemoImage>,
  videos: Map<string, StoredDemoVideo> = new Map(),
): Promise<ContentLoadResult> {
  const data = ctx.data ?? DEMO;
  const now = ctx.now.getTime();
  const window = (w: DemoWindow) => ({
    startsAt: new Date(now + w.startsInDays * DAY_MS).toISOString(),
    endsAt: new Date(now + w.endsInDays * DAY_MS).toISOString(),
  });
  const created: ContentLoadResult['created'] = { contentImages: [], banners: [], promotions: [], landingPages: [] };

  // ---- Member prices (spec §4.3): below the price, per the DB CHECK ----
  let memberPriceVariants = 0;
  for (const p of data.products)
    for (const size of p.sizes) {
      if (size.memberPrice === undefined) continue;
      const skus = demoVariantSkus({ ...p, sizes: [size] });
      const { count } = await tx.variant.updateMany({
        where: { sku: { in: skus } },
        data: { memberPrice: size.memberPrice * AGOROT },
      });
      if (count !== skus.length) throw new Error(`${p.slug}: member price set on ${count} of ${skus.length} variants`);
      memberPriceVariants += count;
    }

  // ---- Promotions (spec §4.3) ----
  const promotionIds = new Map<string, number>();
  for (const promo of data.promotions) {
    if (promo.code && (await tx.promotion.findUnique({ where: { code: promo.code }, select: { id: true } })))
      throw new Error(`A promotion with the code ${promo.code} already exists; rename or delete it before loading.`);
    const targetIds = await targetIdsOf(tx, promo.target, promo.targetSlugs);
    const input = parsed(`promotion ${promo.nameHe}`, () =>
      parsePromotionInput({
        name: promo.nameHe,
        kind: promo.kind,
        code: promo.code ?? null,
        discountType: promo.discountType,
        value: promo.discountType === 'fixed' ? promo.value * AGOROT : promo.value,
        target: promo.target,
        targetIds,
        minSubtotal: promo.minSubtotal * AGOROT,
        ...window(promo),
        usageLimit: promo.usageLimit ?? null,
        active: true,
        membersOnly: false,
        appliesToMemberPrices: promo.appliesToMemberPrices,
        appliesToSalePrices: promo.appliesToSalePrices ?? false,
      }),
    );
    const row = await tx.promotion.create({
      data: {
        name: input.name,
        kind: PROMOTION_KIND[input.kind as DemoPromotion['kind']],
        code: input.code,
        discountType: input.discountType === 'fixed' ? DiscountType.FIXED : DiscountType.PERCENT,
        value: input.value,
        target: TARGET[input.target],
        targetIds: input.targetIds,
        minSubtotal: input.minSubtotal,
        startsAt: new Date(input.startsAt!),
        endsAt: new Date(input.endsAt!),
        usageLimit: input.usageLimit,
        active: true,
        membersOnly: false,
        appliesToMemberPrices: input.appliesToMemberPrices ?? false,
        appliesToSalePrices: input.appliesToSalePrices ?? false,
      },
    });
    created.promotions.push(row.id);
    promotionIds.set(promo.nameHe, row.id);
  }

  // ---- Content photos (rows for the files stored before the transaction) ----
  const imageIds = new Map<string, number>();
  for (const id of contentPhotoIds(data)) {
    const image = images.get(id);
    if (!image) throw new Error(`Demo photo ${id} was not stored`);
    const row = await tx.contentImage.create({
      data: {
        storageKey: image.storageKey,
        widths: image.widths,
        width: image.width,
        height: image.height,
        originalExt: image.originalExt,
      },
    });
    created.contentImages.push(row.id);
    imageIds.set(id, row.id);
  }
  const imageId = (id: string | undefined) => (id === undefined ? null : imageIds.get(id)!);

  // ---- Category / room page headers (D4): the banner and landing photos stored above ----
  const headers = await loadHeaders(tx, data, imageIds);

  // ---- Banner videos (files stored before the transaction; found again by their `demo/` key on remove) ----
  const videoIds = new Map<string, number>();
  for (const id of contentVideoIds(data)) {
    const video = videos.get(id);
    if (!video) throw new Error(`Demo video ${id} was not stored`);
    const row = await tx.contentVideo.create({ data: { storageKey: video.storageKey, bytes: video.bytes } });
    videoIds.set(id, row.id);
  }

  // ---- Banners (spec §4.4): always live while the demo is loaded ----
  const bannerIds = new Map<string, number>();
  for (const b of data.banners) {
    const input = parsed(`banner ${b.nameHe}`, () =>
      parseBannerInput({
        nameHe: b.nameHe,
        headlineHe: b.headlineHe,
        sublineHe: b.sublineHe ?? null,
        ctaLabelHe: b.ctaLabelHe ?? null,
        linkUrl: b.linkUrl,
        imageId: imageId(b.photo),
        mobileImageId: imageId(b.mobilePhoto),
        videoId: b.video === undefined ? null : videoIds.get(b.video)!,
        altHe: b.altHe,
        overlay: b.overlay ?? 'none',
        active: true,
        startsAt: null,
        endsAt: null,
      }),
    );
    const row = await tx.banner.create({
      data: {
        nameHe: input.nameHe,
        headlineHe: input.headlineHe,
        sublineHe: input.sublineHe,
        ctaLabelHe: input.ctaLabelHe,
        linkUrl: input.linkUrl,
        imageId: input.imageId,
        mobileImageId: input.mobileImageId,
        videoId: input.videoId ?? null,
        altHe: input.altHe,
        overlay: DB_OVERLAY[input.overlay ?? 'none'],
        active: true,
      },
    });
    created.banners.push(row.id);
    bannerIds.set(b.key, row.id);
  }

  const source = async (s: DemoProductSource) => {
    switch (s.kind) {
      case 'bestsellers':
      case 'newest':
      case 'sale':
        return { kind: s.kind };
      case 'category':
        return { kind: s.kind, id: (await idBySlug(tx, 'category', [s.slug]))[0] };
      case 'room':
        return { kind: s.kind, id: (await idBySlug(tx, 'room', [s.slug]))[0] };
      case 'promotion': {
        const id = promotionIds.get(s.promotionName);
        if (id === undefined) throw new Error(`Demo source: no demo promotion named ${s.promotionName}`);
        return { kind: s.kind, id };
      }
      case 'manual':
        return { kind: s.kind, productIds: await idBySlug(tx, 'product', s.productSlugs) };
    }
  };

  // ---- Home page (spec §4.4): the previous rows go into the state, the demo order replaces them ----
  // Like the admin save (`HomeService.saveHome`): one writer of the home rows at a time; readers are not blocked.
  await tx.$executeRaw`LOCK TABLE home_sections IN EXCLUSIVE MODE`;
  const previous = await tx.homeSection.findMany({ orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] });
  const previousHome: DemoPreviousHomeSection[] = previous.map((row) => ({
    sortOrder: row.sortOrder,
    kind: KIND[row.kind] as HomeSectionKind,
    titleHe: row.titleHe,
    visible: row.visible,
    config: row.config,
  }));
  const raw: Record<string, unknown>[] = [];
  for (const s of data.home.sections) {
    const base = { kind: s.kind, titleHe: s.titleHe ?? null, visible: true };
    switch (s.kind) {
      case 'hero':
      case 'banner_pair':
        raw.push({
          ...base,
          bannerIds: s.bannerKeys.map((key) => {
            const id = bannerIds.get(key);
            if (id === undefined) throw new Error(`Demo home: no demo banner ${key}`);
            return id;
          }),
        });
        break;
      case 'trust':
      case 'rooms':
      case 'room_cards':
      case 'newsletter':
        raw.push(base);
        break;
      case 'category_strip':
        raw.push({
          ...base,
          categoryIds: await idBySlug(tx, 'category', s.categorySlugs),
          newTile: s.newTile,
          saleTile: s.saleTile,
        });
        break;
      case 'categories':
        raw.push({ ...base, categoryIds: await idBySlug(tx, 'category', s.categorySlugs) });
        break;
      case 'products':
        raw.push({ ...base, count: s.count, layout: s.layout ?? 'grid', source: await source(s.source) });
        break;
    }
  }
  const sections = parsed('home page', () => parseHomeInput({ sections: raw }));
  for (const [i, s] of sections.entries())
    if (s.kind === 'products')
      await parsedAsync('home page', () => checkProductSource(tx, s.source, undefined, `sections.${i}.source`));
  await tx.homeSection.deleteMany({});
  for (const [sortOrder, s] of sections.entries())
    await tx.homeSection.create({
      data: { sortOrder, kind: DB_KIND[s.kind], titleHe: s.titleHe, visible: s.visible, config: configJson(s) },
    });

  // ---- Landing page (spec §4.4): the bedroom sale's dates, noindex ----
  const l = data.landing;
  const landingSource = await source(l.source);
  const landing = parsed(`landing page ${l.slug}`, () =>
    parseLandingInput({
      slug: l.slug,
      titleHe: l.titleHe,
      sublineHe: l.sublineHe ?? null,
      introHtml: l.introHtml,
      outroHtml: l.outroHtml ?? null,
      imageId: imageId(l.photo),
      mobileImageId: imageId(l.mobilePhoto),
      altHe: l.altHe,
      source: landingSource,
      status: l.status,
      ...window(l),
      endedLinkUrl: l.endedLinkUrl,
      metaDescriptionHe: l.metaDescriptionHe ?? null,
      noindex: l.noindex,
    }),
  );
  await parsedAsync('landing page', () => checkProductSource(tx, landing.source, undefined, 'source'));
  const page = await tx.landingPage.create({
    data: {
      slug: landing.slug,
      titleHe: landing.titleHe,
      sublineHe: landing.sublineHe,
      introHtml: landing.introHtml,
      outroHtml: landing.outroHtml,
      imageId: landing.imageId,
      mobileImageId: landing.mobileImageId,
      altHe: landing.altHe,
      source: landing.source as Prisma.InputJsonObject,
      status: landing.status === 'published' ? LandingStatus.PUBLISHED : LandingStatus.DRAFT,
      startsAt: landing.startsAt ? new Date(landing.startsAt) : null,
      endsAt: landing.endsAt ? new Date(landing.endsAt) : null,
      endedLinkUrl: landing.endedLinkUrl ?? '/',
      metaDescriptionHe: landing.metaDescriptionHe,
      noindex: landing.noindex,
    },
  });
  created.landingPages.push(page.id);

  return { created, previousHome, headers, memberPriceVariants };
}

const PROMOTION_KIND = {
  automatic: PromotionKind.AUTOMATIC,
  coupon: PromotionKind.COUPON,
  sale_price: PromotionKind.SALE_PRICE,
} as const satisfies Record<DemoPromotion['kind'], PromotionKind>;

const TARGET = {
  order: PromotionTarget.ORDER,
  categories: PromotionTarget.CATEGORIES,
  products: PromotionTarget.PRODUCTS,
} as const;

async function parsedAsync(what: string, check: () => Promise<void>): Promise<void> {
  try {
    await check();
  } catch (e) {
    if (e instanceof HttpException) throw new Error(`Demo ${what} is invalid: ${JSON.stringify(e.getResponse())}`);
    throw e;
  }
}

/** Ids by slug, in the order given; an unknown slug is an error naming it. */
async function idBySlug(tx: Tx, table: 'category' | 'room' | 'product', slugs: string[]): Promise<number[]> {
  const where = { where: { slug: { in: slugs } }, select: { id: true, slug: true } };
  const rows =
    table === 'category'
      ? await tx.category.findMany(where)
      : table === 'room'
        ? await tx.room.findMany(where)
        : await tx.product.findMany(where);
  const ids = new Map(rows.map((r) => [r.slug, r.id]));
  return slugs.map((slug) => {
    const id = ids.get(slug);
    if (id === undefined) throw new Error(`Demo content: unknown ${table} ${slug}`);
    return id;
  });
}

function targetIdsOf(tx: Tx, target: 'order' | 'categories' | 'products', slugs: string[]): Promise<number[]> {
  if (target === 'order') return Promise.resolve([]);
  return idBySlug(tx, target === 'categories' ? 'category' : 'product', slugs);
}
