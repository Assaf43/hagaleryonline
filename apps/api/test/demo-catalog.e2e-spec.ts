import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import sharp from 'sharp';
import request from 'supertest';
import type {
  CartView,
  CheckoutRequest,
  CheckoutResponse,
  ShippingQuote,
  HomeView,
  LandingResponse,
  ProductDetail,
  ProductListResponse,
  RoomMenuItem,
} from '@hg/models';
import { App } from 'supertest/types.js';
import { hashPassword } from './../src/auth/passwords.js';
import { AppModule } from './../src/app.module.js';
import { CacheStore } from './../src/cache/cache-store.js';
import { configureApp } from './../src/configure-app.js';
import {
  BEDROOM_SALE_NAME,
  BEDROOM_SALE_SLUGS,
  DEMO,
  DEMO_PROMO_PREFIX,
  DEMO_SKU_PREFIX,
  DEMO_TRAILING_SEED_CATEGORIES,
} from './../src/demo/data/index.js';
import { testMp4 } from './../src/content/mp4-fixture.js';
import { contentPhotoIds, contentVideoIds } from './../src/demo/load-content.js';
import { DB_KIND } from './../src/content/home/home-config.js';
import { defaultHomeSections } from './../src/demo/default-home.js';
import { runRemove, type DemoRemoveContext } from './../src/demo/remove.js';
import { demoStatus } from './../src/demo/status.js';
import { deleteOrders, TEST_ORDERS } from './test-orders.js';
import { InvoicingService } from './../src/invoicing/invoicing.service.js';
import { OutboxService } from './../src/outbox/outbox.service.js';
import { sign } from './../src/payments/webhook-signature.js';
import {
  DiscountType,
  FulfillmentMode,
  InvoiceType,
  OrderShippingMethod,
  PromotionKind,
  PromotionTarget,
  RefundStatus,
  type HomeSection,
} from './../src/generated/prisma/client.js';
import type { DemoPhoto, DemoState } from './../src/demo/demo-types.js';
import { catalogPhotoIds, runLoad, type DemoLoadContext } from './../src/demo/load-catalog.js';
import { readState, statePath, writeState } from './../src/demo/state.js';
import { StorageProvider } from './../src/media/storage.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { ATTRIBUTES, CATEGORIES, PRODUCTS, SYNONYMS } from './../src/seed/seed-data.js';

const ORIGIN = 'http://localhost:4200';
const PASSWORD = 'correct horse 18';
const CUSTOMER_EMAIL = 'member@demo-catalog.e2e.test';
/** תל אביב - יפו: in no shipping zone. */
const LOCALITY = 5000;

/**
 * `demo-catalog load` (decision 114, spec §4, §4.3–§4.5, §6). Fixture photos (small generated JPEGs) and a fixture
 * manifest in a temp DEMO_SOURCE_DIR, never the real photos or `data/photos.json`; files go to the e2e MEDIA_DIR.
 * Every test leaves the `_test` database as the global setup made it (the dev seed is run again, the demo content rows
 * are deleted and the home sections put back exactly) and deletes its demo files.
 */
describe('Demo catalog load (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let sourceDir: string;
  let manifest: DemoPhoto[];
  /** The home sections as the test database had them before this file (put back after every test). */
  let homeBefore: HomeSection[];
  const media = process.env.MEDIA_DIR!;
  const demoDirs = [join(media, 'public', 'demo'), join(media, 'private', 'originals', 'demo')];
  const ROOM_ORDER = ['living-room', 'bedroom', 'dining', 'home-office', 'kids'];

  const site = (url: string) => request(app.getHttpServer()).get(url);
  const ctx = (): DemoLoadContext => ({
    prisma,
    storage: app.get(StorageProvider),
    manifest,
    sourceDir,
    now: new Date(),
  });
  const load = async () => {
    const code = await runLoad(ctx(), { replace: false });
    await app.get(CacheStore).invalidate('catalog:');
    await app.get(CacheStore).invalidate('content:');
    // Sale rules (60 s): the home sale row and the landing page follow the demo sale since D3.
    await app.get(CacheStore).invalidate('promotions:');
    return code;
  };
  const invalidate = async () => {
    await app.get(CacheStore).invalidate('catalog:');
    await app.get(CacheStore).invalidate('content:');
    // Sale rules (60 s): the home sale row and the landing page follow the demo sale since D3.
    await app.get(CacheStore).invalidate('promotions:');
  };
  const removeCtx = (): DemoRemoveContext => ({ prisma, storage: app.get(StorageProvider), sourceDir });
  const remove = async (deleteDemoOrders = false) => {
    const code = await runRemove(removeCtx(), { deleteDemoOrders });
    await invalidate();
    return code;
  };
  /** Runs `fn` with console.log / console.error captured; returns its result and everything printed. */
  const captured = async <T>(fn: () => Promise<T>) => {
    const out: string[] = [];
    const log = vi.spyOn(console, 'log').mockImplementation((m: unknown) => void out.push(String(m)));
    const err = vi.spyOn(console, 'error').mockImplementation((m: unknown) => void out.push(String(m)));
    try {
      return { result: await fn(), out: out.join('\n') };
    } finally {
      log.mockRestore();
      err.mockRestore();
    }
  };
  const omit = (rows: object[], keys: string[]) =>
    rows.map((row) => Object.fromEntries(Object.entries(row).filter(([k]) => !keys.includes(k))));
  /** Every file under the e2e MEDIA_DIR, relative, sorted. */
  const mediaFiles = async () => {
    const files: string[] = [];
    if (existsSync(media))
      for (const entry of await readdir(media, { recursive: true, withFileTypes: true }))
        if (entry.isFile()) files.push(relative(media, join(entry.parentPath, entry.name)).replaceAll('\\', '/'));
    return files.sort();
  };
  const homeRows = async () =>
    omit(await prisma.homeSection.findMany({ orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] }), ['id', 'updatedAt']);
  /**
   * What `load` touches and `remove` must put back (spec §6). Recreated rows (placeholder photos, home sections) are
   * compared without their ids and timestamps.
   */
  const snapshot = async () => ({
    products: await prisma.product.findMany({
      orderBy: { id: 'asc' },
      include: {
        rooms: { orderBy: { roomId: 'asc' } },
        attributeValues: { orderBy: { attributeValueId: 'asc' } },
      },
    }),
    variants: await prisma.variant.findMany({
      orderBy: { id: 'asc' },
      include: { attributeValues: { orderBy: { attributeValueId: 'asc' } } },
    }),
    images: omit(
      await prisma.image.findMany({ orderBy: [{ productId: 'asc' }, { sortOrder: 'asc' }, { url: 'asc' }] }),
      ['id', 'createdAt'],
    ),
    rooms: await prisma.room.findMany({ orderBy: { id: 'asc' } }),
    categories: await prisma.category.findMany({
      orderBy: { id: 'asc' },
      include: { attributes: { orderBy: { attributeId: 'asc' } } },
    }),
    attributes: await prisma.attribute.findMany({ orderBy: { id: 'asc' } }),
    attributeValues: await prisma.attributeValue.findMany({ orderBy: { id: 'asc' } }),
    home: await homeRows(),
    promotions: await prisma.promotion.findMany({ orderBy: { id: 'asc' } }),
    banners: await prisma.banner.findMany({ orderBy: { id: 'asc' } }),
    landingPages: await prisma.landingPage.findMany({ orderBy: { id: 'asc' } }),
    contentImages: await prisma.contentImage.findMany({ orderBy: { id: 'asc' } }),
    contentVideos: await prisma.contentVideo.findMany({ orderBy: { id: 'asc' } }),
    synonyms: await prisma.searchSynonym.findMany({ orderBy: { id: 'asc' } }),
    shippingRates: await prisma.shippingRate.findMany({ orderBy: { id: 'asc' } }),
    files: await mediaFiles(),
  });
  /** The default home rows (the home_sections migration) as `homeRows` shows them. */
  const defaultHomeRows = () =>
    defaultHomeSections().map((h) => ({
      sortOrder: h.sortOrder,
      kind: DB_KIND[h.kind],
      titleHe: h.titleHe,
      visible: h.visible,
      config: h.config,
    }));
  const demoSkuCount = () => prisma.variant.count({ where: { sku: { startsWith: DEMO_SKU_PREFIX } } });
  /** Files (not folders: an emptied folder may stay) under the demo storage prefixes. */
  const demoFiles = async () => {
    const found: string[] = [];
    for (const dir of demoDirs)
      if (existsSync(dir))
        for (const entry of await readdir(dir, { recursive: true, withFileTypes: true }))
          if (entry.isFile()) found.push(join(entry.parentPath, entry.name));
    return found;
  };
  const fixture = (width: number, height: number) =>
    sharp({ create: { width, height, channels: 3, background: { r: 200, g: 185, b: 160 } } })
      .jpeg()
      .toBuffer();
  const writePhoto = async (id: string, data: Buffer) => writeFile(join(sourceDir, 'photos', `${id}.jpg`), data);

  /** Refuses to TRUNCATE or restore anything but the e2e database. */
  const assertTestDatabase = async () => {
    const [{ db }] = await prisma.$queryRaw<{ db: string }[]>`SELECT current_database() AS db`;
    if (!db.endsWith('_test')) throw new Error(`Refusing to change a non-test database: ${db}`);
  };

  /**
   * The dev seed again (what the e2e global setup runs; it also empties promotions), the demo content rows deleted and
   * the home sections put back as they were, then no demo files, no state file and a fresh cache.
   */
  const restoreSeed = async () => {
    await assertTestDatabase();
    await prisma.landingPage.deleteMany({ where: { slug: DEMO.landing.slug } });
    await prisma.banner.deleteMany({ where: { nameHe: { startsWith: DEMO_PROMO_PREFIX } } });
    await prisma.contentImage.deleteMany({ where: { storageKey: { startsWith: 'demo/' } } });
    await prisma.contentVideo.deleteMany({ where: { storageKey: { startsWith: 'demo/' } } });
    await prisma.homeSection.deleteMany({});
    await prisma.homeSection.createMany({
      data: homeBefore.map((h) => ({ ...h, config: h.config as object })),
    });
    execSync('npx tsx prisma/seed.ts', { env: process.env, stdio: 'pipe' });
    for (const dir of demoDirs) await rm(dir, { recursive: true, force: true });
    await rm(statePath(sourceDir), { recursive: true, force: true });
    await app.get(CacheStore).invalidate('catalog:');
    await app.get(CacheStore).invalidate('content:');
    // Sale rules (60 s): the home sale row and the landing page follow the demo sale since D3.
    await app.get(CacheStore).invalidate('promotions:');
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>({ rawBody: true }));
    await app.init();
    prisma = app.get(PrismaService);
    await assertTestDatabase();
    homeBefore = await prisma.homeSection.findMany({ orderBy: { id: 'asc' } });

    sourceDir = await mkdtemp(join(tmpdir(), 'hagalery-demo-source-'));
    await mkdir(join(sourceDir, 'photos'));
    // Product photos need a 600 px long side (the catalog minimum); 640 × 480 gives the 480 and 640 copies.
    const photo = await fixture(640, 480);
    const ids = catalogPhotoIds();
    for (const id of ids) await writePhoto(id, photo);
    // Content photos need a 1200 px long side (CONTENT_IMAGE).
    const wide = await fixture(1600, 1200);
    for (const id of contentPhotoIds()) await writePhoto(id, wide);
    // Banner videos (D3 follow-up): a 16:9 MP4 header is enough (the loader checks the header and the size).
    await mkdir(join(sourceDir, 'videos'));
    for (const id of contentVideoIds()) await writeFile(join(sourceDir, 'videos', `${id}.mp4`), testMp4(1920, 1080));

    const target = new Map<string, DemoPhoto['target']>();
    for (const p of DEMO.products)
      for (const id of p.photos) {
        const color = p.colors.find((c) => id === `${p.slug}-${c}`);
        target.set(id, { kind: 'product', slug: p.slug, ...(color ? { color } : {}) });
      }
    for (const [slug, photoIds] of Object.entries(DEMO.seedPhotos))
      for (const id of photoIds) target.set(id, { kind: 'product', slug });
    for (const b of DEMO.banners) {
      target.set(b.photo, { kind: 'banner', key: b.key, variant: 'desktop' });
      if (b.mobilePhoto) target.set(b.mobilePhoto, { kind: 'banner', key: b.key, variant: 'mobile' });
    }
    target.set(DEMO.landing.photo, { kind: 'landing', key: DEMO.landing.slug, variant: 'desktop' });
    manifest = [...ids, ...contentPhotoIds()].map((id) => ({
      id,
      target: target.get(id)!,
      ...(target.get(id)!.kind === 'product' ? { role: id.endsWith('-clean') ? 'clean' : 'room' } : {}),
      pageUrl: `https://unsplash.com/photos/${id}`,
      author: 'Fixture Author',
      authorUrl: 'https://unsplash.com/@fixture',
      source: 'unsplash',
      licenseName: 'Unsplash License',
      licenseUrl: 'https://unsplash.com/license',
      downloadUrl: `https://images.unsplash.com/${id}`,
      width: 640,
      height: 480,
    }));
  }, 60_000);

  afterAll(async () => {
    await rm(sourceDir, { recursive: true, force: true });
    await app?.close();
  });

  it('loads five rooms, the new products with photos and real photos for the living room; a second load refuses', async () => {
    try {
      expect(await load()).toBe(0);

      const rooms = (await site('/api/rooms').expect(200)).body as RoomMenuItem[];
      expect(rooms.map((r) => r.slug)).toEqual(ROOM_ORDER);
      expect(rooms.find((r) => r.slug === 'bedroom')!.categories.map((c) => c.slug)).toEqual(
        expect.arrayContaining(['beds', 'nightstands', 'dressers', 'wardrobes', 'mirrors']),
      );

      // Bedroom: every demo bedroom product, each with a served photo.
      const bedroom = (await site('/api/products?room=bedroom&pageSize=60').expect(200)).body as ProductListResponse;
      const bedroomSlugs = DEMO.products.filter((p) => p.rooms.includes('bedroom')).map((p) => p.slug);
      expect(bedroom.items.map((i) => i.slug)).toEqual(expect.arrayContaining(bedroomSlugs));
      expect(bedroom.items.map((i) => i.slug)).toEqual(expect.arrayContaining(['shir-floor-lamp'])); // cross-link
      for (const item of bedroom.items.filter((i) => bedroomSlugs.includes(i.slug))) {
        expect(item.image!.url).toMatch(/^\/media\/demo\/products\/.+-640\.webp$/);
        await site(item.image!.url)
          .expect(200)
          .expect('Content-Type', /image\/webp/);
      }

      // A colour variant shows the photo of its colour.
      const solven = (await site('/api/products/solven-upholstered-bed').expect(200)).body as ProductDetail;
      for (const color of ['gray', 'beige']) {
        const variant = solven.variants.find((v) => v.options.color === color)!;
        expect(variant.sku.startsWith(DEMO_SKU_PREFIX)).toBe(true);
        expect(variant.images.map((i) => i.url)).toEqual([
          `/media/demo/products/solven-upholstered-bed-${color}-640.webp`,
        ]);
      }
      const gray = await prisma.image.findFirst({
        where: { product: { slug: 'solven-upholstered-bed' }, storageKey: 'demo/products/solven-upholstered-bed-gray' },
        include: { colorValue: true },
      });
      expect(gray!.colorValue!.code).toBe('gray');

      // A dev-seed living-room product: demo photos, no placeholder drawing, its own SKUs untouched.
      const alba = (await site('/api/products/alba-corner-sofa').expect(200)).body as ProductDetail;
      const albaUrls = [...alba.images, ...alba.variants.flatMap((v) => v.images)].map((i) => i.url);
      expect(albaUrls.some((u) => u.includes('/images/placeholder/'))).toBe(false);
      expect(alba.images.map((i) => i.url)).toEqual([
        '/media/demo/products/alba-corner-sofa-clean-640.webp',
        '/media/demo/products/alba-corner-sofa-1-640.webp',
        '/media/demo/products/alba-corner-sofa-2-640.webp',
      ]);
      expect(alba.variants.every((v) => !v.sku.startsWith(DEMO_SKU_PREFIX))).toBe(true);
      expect(await prisma.image.count({ where: { url: { startsWith: '/images/placeholder/' } } })).toBe(0);

      // Search finds a demo model name.
      const found = (await site('/api/products?q=SOLVEN').expect(200)).body as ProductListResponse;
      expect(found.items.map((i) => i.slug)).toContain('solven-upholstered-bed');

      // The state file belongs to this database and lists what was created.
      const state = (await readState(sourceDir)) as DemoState;
      expect(state.databaseId).toMatch(/^\w+_test:\d{4}-\d\d-\d\dT/);
      expect(state.created.rooms).toHaveLength(4);
      expect(state.created.products).toHaveLength(DEMO.products.length);
      expect(state.created.attributes).toEqual([]);
      expect(state.replacedPlaceholderSlugs).toHaveLength(PRODUCTS.length);
      expect(state.created.storageKeys.every((k) => k.startsWith('demo/') || k.startsWith('originals/demo/'))).toBe(
        true,
      );

      // Twice → refused, nothing added.
      const skus = await demoSkuCount();
      expect(await load()).toBe(1);
      expect(await demoSkuCount()).toBe(skus);
    } finally {
      await restoreSeed();
    }
    expect(await demoSkuCount()).toBe(0);
  }, 180_000);

  it('a corrupt photo fails the load with no demo row and no demo file left; the next load works', async () => {
    const bad = DEMO.products[7]!.photos[0]!;
    try {
      await writePhoto(bad, Buffer.from('this is not a photo'));
      expect(await load()).toBe(1);
      expect(await demoSkuCount()).toBe(0);
      expect(await prisma.room.count({ where: { slug: { in: DEMO.rooms.map((r) => r.slug) } } })).toBe(0);
      expect(await demoFiles()).toEqual([]);
      expect(existsSync(statePath(sourceDir))).toBe(false);
      expect(await prisma.image.count({ where: { url: { startsWith: '/images/placeholder/' } } })).toBe(
        PRODUCTS.length * 2,
      );

      await writePhoto(bad, await fixture(640, 480));
      expect(await load()).toBe(0);
      expect(await demoSkuCount()).toBeGreaterThan(0);
    } finally {
      await writePhoto(bad, await fixture(640, 480));
      await restoreSeed();
    }
  }, 180_000);

  it('a database error rolls back every row and deletes the photos stored by that run', async () => {
    const clash = DEMO.products[3]!;
    try {
      const category = (await prisma.category.findUnique({ where: { slug: 'decor' } }))!;
      await prisma.product.create({
        data: { slug: 'zz-demo-clash', modelName: clash.modelName, nameHe: 'התנגשות', categoryId: category.id },
      });
      expect(await load()).toBe(1);
      expect(await demoSkuCount()).toBe(0);
      expect(await prisma.room.count({ where: { slug: { in: DEMO.rooms.map((r) => r.slug) } } })).toBe(0);
      expect(await prisma.category.count({ where: { slug: 'beds' } })).toBe(0);
      expect(await demoFiles()).toEqual([]);
      expect(existsSync(statePath(sourceDir))).toBe(false);
    } finally {
      await restoreSeed();
    }
  }, 180_000);

  it('missing photo files: refuses, names the ids, writes nothing', async () => {
    const missing = DEMO.products[0]!.photos[0]!;
    await rm(join(sourceDir, 'photos', `${missing}.jpg`));
    const errors: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((m: string) => void errors.push(m));
    try {
      expect(await load()).toBe(1);
      expect(errors.join('\n')).toContain(missing);
      expect(errors.join('\n')).toContain('demo-catalog fetch');
      expect(await demoSkuCount()).toBe(0);
      expect(await demoFiles()).toEqual([]);
    } finally {
      spy.mockRestore();
      await writePhoto(missing, await fixture(640, 480));
    }
  });

  it('on a database without the dev seed: creates the base structure and the 27 living-room products as demo products; remove leaves nothing', async () => {
    try {
      await assertTestDatabase();
      await prisma.$executeRawUnsafe(
        'TRUNCATE orders, promotions, products, categories, rooms, attributes, search_synonyms, shipping_rates RESTART IDENTITY CASCADE',
      );
      const homeBeforeLoad = await homeRows();
      expect(await load()).toBe(0);

      expect(await prisma.attribute.count()).toBe(ATTRIBUTES.length);
      expect(await prisma.searchSynonym.count()).toBe(SYNONYMS.length);
      expect(await prisma.shippingRate.count({ where: { categoryId: null } })).toBe(1);
      const living = await prisma.product.findMany({
        where: { slug: { in: PRODUCTS.map((p) => p.slug) } },
        include: { variants: true, images: true, rooms: { include: { room: true } } },
      });
      expect(living).toHaveLength(PRODUCTS.length);
      for (const p of living) {
        expect(p.variants.every((v) => v.sku.startsWith(DEMO_SKU_PREFIX))).toBe(true);
        expect(p.images.every((i) => i.storageKey?.startsWith('demo/products/'))).toBe(true);
        expect(p.rooms.map((r) => r.room.slug)).toContain('living-room');
      }

      const rooms = (await site('/api/rooms').expect(200)).body as RoomMenuItem[];
      expect(rooms.map((r) => r.slug)).toEqual(ROOM_ORDER);
      const sofas = (await site('/api/products?category=sofas&pageSize=60').expect(200)).body as ProductListResponse;
      expect(sofas.items.length).toBeGreaterThan(0);

      const state = (await readState(sourceDir)) as DemoState;
      expect(state.created.attributes).toHaveLength(ATTRIBUTES.length);
      expect(state.created.searchSynonyms).toHaveLength(SYNONYMS.length);
      expect(state.created.shippingRates).toHaveLength(1);
      expect(state.created.rooms).toHaveLength(5);
      expect(state.created.products).toHaveLength(PRODUCTS.length + DEMO.products.length);
      expect(state.replacedPlaceholderSlugs).toEqual([]);

      // The new rooms list their own furniture before the shared accessories here too; every row is new, none moved.
      expect((await topCategories()).map(([slug]) => slug)).toEqual([
        ...CATEGORIES.map((c) => c.slug).filter((slug) => !isTrailing(slug)),
        ...DEMO.categories.map((c) => c.slug),
        ...DEMO_TRAILING_SEED_CATEGORIES,
      ]);
      expect(state.movedCategories).toEqual([]);

      // Remove takes the base rows it made too: nothing demo is left, no file, no state file.
      const { result, out } = await captured(() => remove());
      expect(result, out).toBe(0);
      expect(out).not.toContain('kept:');
      expect(out).not.toContain('no longer a demo row');
      expect({
        products: await prisma.product.count(),
        variants: await prisma.variant.count(),
        images: await prisma.image.count(),
        categories: await prisma.category.count(),
        rooms: await prisma.room.count(),
        attributes: await prisma.attribute.count(),
        attributeValues: await prisma.attributeValue.count(),
        synonyms: await prisma.searchSynonym.count(),
        shippingRates: await prisma.shippingRate.count(),
        promotions: await prisma.promotion.count(),
        banners: await prisma.banner.count({ where: { nameHe: { startsWith: DEMO_PROMO_PREFIX } } }),
        landingPages: await prisma.landingPage.count({ where: { slug: DEMO.landing.slug } }),
        contentImages: await prisma.contentImage.count({ where: { storageKey: { startsWith: 'demo/' } } }),
        contentVideos: await prisma.contentVideo.count({ where: { storageKey: { startsWith: 'demo/' } } }),
      }).toEqual({
        products: 0,
        variants: 0,
        images: 0,
        categories: 0,
        rooms: 0,
        attributes: 0,
        attributeValues: 0,
        synonyms: 0,
        shippingRates: 0,
        promotions: 0,
        banners: 0,
        landingPages: 0,
        contentImages: 0,
        contentVideos: 0,
      });
      expect(await homeRows()).toEqual(homeBeforeLoad);
      expect(await demoFiles()).toEqual([]);
      expect(existsSync(statePath(sourceDir))).toBe(false);
    } finally {
      await restoreSeed();
    }
    // The standard e2e seed is back.
    expect(await prisma.product.count({ where: { slug: { in: PRODUCTS.map((p) => p.slug) } } })).toBe(PRODUCTS.length);
    expect(await prisma.variant.count({ where: { sku: { startsWith: DEMO_SKU_PREFIX } } })).toBe(0);
  }, 180_000);

  it('adds the promotions, member prices, banners, home page and landing page; an owner promotion stays as it was', async () => {
    const cartsBefore = (await prisma.cart.findMany({ select: { id: true } })).map((c) => c.id);
    const owner = await prisma.promotion.create({
      data: {
        name: 'ZZ מבצע של הבעלים',
        kind: PromotionKind.AUTOMATIC,
        discountType: DiscountType.PERCENT,
        value: 5,
        target: PromotionTarget.PRODUCTS,
        targetIds: [(await prisma.product.findUniqueOrThrow({ where: { slug: 'alba-corner-sofa' } })).id],
      },
    });
    try {
      const loadedAt = Date.now();
      expect(await load()).toBe(0);
      expect(await prisma.promotion.findUnique({ where: { id: owner.id } })).toEqual(owner);

      // Promotions: the bedroom sale (a sale price, D2) on the bedroom categories and NESTO10 on top of sale prices,
      // both for 60 days from the load.
      const sale = await prisma.promotion.findFirstOrThrow({ where: { name: BEDROOM_SALE_NAME } });
      expect(sale).toMatchObject({
        kind: PromotionKind.SALE_PRICE,
        value: 15,
        target: PromotionTarget.CATEGORIES,
        appliesToSalePrices: true,
      });
      const bedroomCategories = await prisma.category.findMany({
        where: { slug: { in: ['beds', 'nightstands', 'dressers', 'wardrobes', 'mirrors'] } },
      });
      expect([...sale.targetIds].sort((a, b) => a - b)).toEqual(
        bedroomCategories.map((c) => c.id).sort((a, b) => a - b),
      );
      expect(Math.abs(sale.startsAt!.getTime() - loadedAt)).toBeLessThan(60_000);
      expect(sale.endsAt!.getTime() - sale.startsAt!.getTime()).toBe(60 * 24 * 60 * 60 * 1000);
      const coupon = await prisma.promotion.findUniqueOrThrow({ where: { code: 'NESTO10' } });
      expect(coupon).toMatchObject({
        kind: PromotionKind.COUPON,
        value: 10,
        target: PromotionTarget.ORDER,
        minSubtotal: 200_000,
        membersOnly: false,
        appliesToSalePrices: true,
      });
      expect(coupon.name.startsWith(DEMO_PROMO_PREFIX)).toBe(true);

      // Cards (E4): the bed at 85% (half up to whole shekels) with the regular price struck; a compare-at product
      // outside the sale struck at its compare-at price.
      const cards = async (category: string) =>
        ((await site(`/api/products?category=${category}&pageSize=48`).expect(200)).body as ProductListResponse).items;
      const solven = (await cards('beds')).find((c) => c.slug === 'solven-upholstered-bed')!;
      expect(solven).toMatchObject({ priceFrom: 339_100, struckFrom: 399_000, discountPercent: 15 });
      const levka = (await cards('dining-tables')).find((c) => c.slug === 'levka-farmhouse-dining-table')!;
      expect(levka.struckFrom).toBeGreaterThan(levka.priceFrom);
      // Bestsellers: two in each new room plus two dev-seed products.
      expect(
        (await prisma.product.findMany({ where: { bestseller: true }, select: { slug: true } }))
          .map((p) => p.slug)
          .sort(),
      ).toEqual([...DEMO.products.filter((p) => p.bestseller).map((p) => p.slug), ...DEMO.seedBestsellers].sort());

      // A guest cart: the bed at its sale price, and NESTO10 on top of it (decision 122).
      const variantId = async (sku: string) => (await prisma.variant.findUniqueOrThrow({ where: { sku } })).id;
      const guest = request.agent(app.getHttpServer() as App);
      const cart = async () => (await guest.get('/api/cart').expect(200)).body as CartView;
      const add = async (sku: string) =>
        guest
          .post('/api/cart/items')
          .set('Origin', ORIGIN)
          .send({ variantId: await variantId(sku), quantity: 1 })
          .expect(200);
      await add('DEMO-SOLVEN-140-GRAY'); // 3,990 ₪ → 3,391 ₪ on sale
      expect((await cart()).lines[0]).toMatchObject({
        unitPrice: 339_100,
        struckUnitPrice: 399_000,
        atSalePrice: true,
      });
      expect((await cart()).discount).toBeNull();
      await guest.post('/api/cart/coupon').set('Origin', ORIGIN).send({ code: 'nesto10' }).expect(200);
      // 10% of the sale price 3,391 ₪ (≥ the 2,000 ₪ minimum).
      expect((await cart()).discount).toMatchObject({ source: 'coupon', code: 'NESTO10', amount: 33_900 });
      await add('DEMO-CORVA-180-NATURAL-OAK'); // 4,490 ₪, not in the sale: 10% of 7,881 ₪
      expect((await cart()).discount).toMatchObject({ source: 'coupon', code: 'NESTO10', amount: 78_800 });

      // Member prices: on the listed variants (agorot), and a signed-in member's cart is charged at them.
      const memberPriced = DEMO.products.reduce(
        (n, p) =>
          n +
          p.sizes.filter((size) => size.memberPrice !== undefined).length *
            p.colors.length *
            (p.fabrics?.length ?? 1) *
            (p.sides?.length ?? 1),
        0,
      );
      expect(
        await prisma.variant.count({ where: { sku: { startsWith: DEMO_SKU_PREFIX }, memberPrice: { not: null } } }),
      ).toBe(memberPriced);
      const leka = (await site('/api/products/leka-kids-table-set').expect(200)).body as ProductDetail;
      expect(leka.variants[0]!.memberPrice).toBe(89_000);
      const customer = await prisma.customer.create({
        data: {
          fullName: 'ZZ חבר מועדון',
          phone: '0529990114',
          email: CUSTOMER_EMAIL,
          passwordHash: await hashPassword(PASSWORD),
          phoneVerifiedAt: new Date(),
          emailVerifiedAt: new Date(),
        },
      });
      const member = request.agent(app.getHttpServer() as App);
      await member
        .post('/api/account/sign-in')
        .set('Origin', ORIGIN)
        .send({ email: customer.email, password: PASSWORD })
        .expect(200);
      await member
        .post('/api/cart/items')
        .set('Origin', ORIGIN)
        .send({ variantId: await variantId('DEMO-LEKA-70-WHITE'), quantity: 1 })
        .expect(200);
      const memberCart = (await member.get('/api/cart').expect(200)).body as CartView;
      expect(memberCart).toMatchObject({ pricing: 'member', subtotal: 89_000 });

      // A bedroom item for a member: the sale price (4,490 ₪ − 15% = 3,816 ₪) is below the member price (4,190 ₪), so
      // the member pays the sale price (decision 123), and still less than a guest for the whole cart.
      const bed = await variantId('DEMO-SOLVEN-160-GRAY');
      const lekaId = await variantId('DEMO-LEKA-70-WHITE');
      await member.post('/api/cart/items').set('Origin', ORIGIN).send({ variantId: bed, quantity: 1 }).expect(200);
      const withBed = (await member.get('/api/cart').expect(200)).body as CartView;
      expect(withBed).toMatchObject({ pricing: 'member', subtotal: 89_000 + 381_600, discount: null });
      expect(withBed.lines.find((l) => l.variantId === bed)).toMatchObject({ unitPrice: 381_600, atSalePrice: true });
      const other = request.agent(app.getHttpServer() as App);
      for (const id of [lekaId, bed])
        await other.post('/api/cart/items').set('Origin', ORIGIN).send({ variantId: id, quantity: 1 }).expect(200);
      const guestCart = (await other.get('/api/cart').expect(200)).body as CartView;
      expect(guestCart.pricing).toBe('regular');
      const total = (c: CartView) => c.subtotal - (c.discount?.amount ?? 0);
      expect(total(withBed)).toBeLessThan(total(guestCart));

      // Home page: the D3 order with the demo banners.
      const home = (await site('/api/content/home').expect(200)).body as HomeView;
      expect(home.sections.map((s) => s.kind)).toEqual([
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
      const [strip, hero, saleRow, pair1, , roomCards, pair2, , categories] = home.sections;
      if (hero!.kind !== 'hero' || pair1!.kind !== 'banner_pair' || pair2!.kind !== 'banner_pair') throw new Error();
      // D3 follow-up: one sale hero, a video over its own frame, the whole banner a link to the sale area, no button.
      expect(hero.banners).toHaveLength(1);
      expect(hero.banners[0]).toMatchObject({
        headlineHe: 'המבצעים החמים',
        linkUrl: '/sale',
        overlay: 'light',
        ctaLabelHe: null,
      });
      expect(hero.banners[0]!.image.url).toMatch(/^\/media\/demo\/content\/banner-sale-\d+\.webp$/);
      expect(hero.banners[0]!.video!.url).toBe('/media/demo/videos/sale-living-room.mp4');
      await site(hero.banners[0]!.image.url).expect(200);
      await site(hero.banners[0]!.video!.url)
        .expect(200)
        .expect('Content-Type', /video\/mp4/);
      expect(pair1.banners.map((b) => [b.linkUrl, b.overlay])).toEqual([
        ['/collection/bedroom-sale', 'light'],
        ['/room/dining', 'light'],
      ]);
      expect(pair2.banners.map((b) => b.linkUrl)).toEqual(['/room/home-office', '/room/kids']);
      if (
        strip!.kind !== 'category_strip' ||
        roomCards!.kind !== 'room_cards' ||
        saleRow!.kind !== 'products' ||
        categories!.kind !== 'categories'
      )
        throw new Error();
      expect(strip.tiles.slice(0, 2).map((t) => t.link)).toEqual(['/sale', '/new']);
      expect(roomCards.rooms.map((r) => r.slug)).toEqual(ROOM_ORDER);
      expect(saleRow).toMatchObject({ titleHe: 'המבצעים החמים', layout: 'row', link: '/sale' });
      expect(saleRow.items.length).toBe(12);
      expect(categories.categories.length).toBe(8);

      // The previous home rows are kept in the state, exactly.
      const state = (await readState(sourceDir)) as DemoState;
      expect(state.previousHome).toEqual(
        [...homeBefore]
          .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
          .map((h) => ({
            sortOrder: h.sortOrder,
            kind: h.kind.toLowerCase(),
            titleHe: h.titleHe,
            visible: h.visible,
            config: h.config,
          })),
      );
      expect(state.created.promotions).toHaveLength(2);
      expect(state.created.banners).toHaveLength(DEMO.banners.length);
      expect(state.created.contentImages).toHaveLength(contentPhotoIds().length);
      expect(state.created.landingPages).toHaveLength(1);
      expect(state.created.storageKeys).toEqual(
        expect.arrayContaining(['demo/content/banner-hero-480.webp', 'demo/videos/sale-living-room.mp4']),
      );

      // Landing page: published, the sale's products and dates, noindex, the ended link.
      const response = (await site('/api/content/landing/bedroom-sale').expect(200)).body as LandingResponse;
      expect(response.state).toBe('live');
      const landing = response.page;
      expect(landing.noindex).toBe(true);
      const saleSlugs = DEMO.products
        .filter((p) => ['beds', 'nightstands', 'dressers', 'wardrobes', 'mirrors'].includes(p.category))
        .map((p) => p.slug);
      expect(landing.items.length).toBeGreaterThan(0);
      expect(landing.items.every((i) => saleSlugs.includes(i.slug))).toBe(true);
      const page = await prisma.landingPage.findUniqueOrThrow({ where: { slug: 'bedroom-sale' } });
      expect(page).toMatchObject({ endedLinkUrl: '/room/bedroom', startsAt: sale.startsAt, endsAt: sale.endsAt });
      // The sale promotion is the source since D3 (decision 118), so the page follows the sale.
      expect(page.source).toEqual({ kind: 'promotion', id: sale.id });
      expect(landing.items).toHaveLength(BEDROOM_SALE_SLUGS.length);
    } finally {
      await prisma.cart.deleteMany({ where: { id: { notIn: cartsBefore } } });
      await prisma.customer.deleteMany({ where: { email: CUSTOMER_EMAIL } });
      await restoreSeed();
    }
    expect(await prisma.homeSection.findMany({ orderBy: { id: 'asc' } })).toEqual(homeBefore);
    expect(await prisma.banner.count({ where: { nameHe: { startsWith: DEMO_PROMO_PREFIX } } })).toBe(0);
  }, 180_000);

  it('refuses when any demo marker is left: a "הדגמה:" promotion, a demo photo key, a demo content photo', async () => {
    const leftovers: (() => Promise<{ id: number }>)[] = [
      () =>
        prisma.promotion.create({
          data: {
            name: `${DEMO_PROMO_PREFIX} שארית`,
            kind: PromotionKind.AUTOMATIC,
            discountType: DiscountType.PERCENT,
            value: 5,
            target: PromotionTarget.ORDER,
          },
        }),
      async () =>
        prisma.image.create({
          data: {
            productId: (await prisma.product.findUniqueOrThrow({ where: { slug: 'alba-corner-sofa' } })).id,
            url: '/media/demo/products/leftover-640.webp',
            storageKey: 'demo/products/leftover',
            widths: [480, 640],
            altHe: 'שארית',
          },
        }),
      () =>
        prisma.contentImage.create({
          data: { storageKey: 'demo/content/leftover', widths: [480], width: 1600, height: 1200, originalExt: 'jpg' },
        }),
    ];
    for (const create of leftovers) {
      const row = await create();
      try {
        expect(await load()).toBe(1);
        expect(await demoSkuCount()).toBe(0);
        expect(await demoFiles()).toEqual([]);
      } finally {
        await prisma.promotion.deleteMany({ where: { id: row.id, name: { startsWith: DEMO_PROMO_PREFIX } } });
        await prisma.image.deleteMany({ where: { id: row.id, storageKey: 'demo/products/leftover' } });
        await prisma.contentImage.deleteMany({ where: { id: row.id, storageKey: 'demo/content/leftover' } });
      }
    }
  }, 180_000);

  it('a state file that cannot be written: says the demo IS loaded and that remove will use the markers', async () => {
    // A folder where the state file goes: the rename onto it fails.
    await mkdir(join(statePath(sourceDir), 'blocked'), { recursive: true });
    const errors: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((m: string) => void errors.push(m));
    try {
      expect(await load()).toBe(1);
      expect(errors.join('\n')).toContain('The demo IS loaded');
      expect(errors.join('\n')).toContain('demo-catalog remove');
      expect(await demoSkuCount()).toBeGreaterThan(0);
    } finally {
      spy.mockRestore();
      await rm(`${statePath(sourceDir)}.part`, { force: true });
      await restoreSeed();
    }
  }, 180_000);

  it('remove puts back exactly what was there before load; status reports what is loaded', async () => {
    // E3: a dev-seed bestseller the owner marked stays one after remove; the one load marked is cleared again.
    const [ownerPick, loadPick] = DEMO.seedBestsellers as [string, string];
    await prisma.product.update({ where: { slug: ownerPick }, data: { bestseller: true } });
    // The second remove below has no state file and finds the owner's bestseller mark, so it writes the default home
    // rows: start from them, as a fresh database does (restoreSeed puts this database's own rows back).
    await prisma.homeSection.deleteMany({});
    await prisma.homeSection.createMany({
      data: defaultHomeRows().map((h) => ({ ...h, config: h.config as object })),
    });
    const before = await snapshot();
    try {
      expect(await load()).toBe(0);
      expect(JSON.parse(await readFile(statePath(sourceDir), 'utf8'))).toMatchObject({
        markedBestsellerSlugs: [loadPick],
      });

      const status = await demoStatus(removeCtx());
      for (const slug of ROOM_ORDER)
        expect(status).toMatch(new RegExp(`^  ${slug}: \\d+ products \\(\\d+ demo\\)$`, 'm'));
      expect(status).toContain('state file: present, matches this database');
      expect(status).toContain('edited after load: none');
      expect(status).toContain('promotions: 2');
      expect(status).toContain(`banners: ${DEMO.banners.length}`);
      expect(status).toContain('landing page: bedroom-sale (published)');
      expect(status).toContain(`content images: ${contentPhotoIds().length}`);
      expect(status).toContain(`photo files on disk: ${catalogPhotoIds().length + contentPhotoIds().length}`);
      expect(status).toContain('blocking orders: none');

      const { result, out } = await captured(() => remove());
      expect(result, out).toBe(0);
      expect(out).toContain('demo-catalog remove:');
      expect(await snapshot()).toEqual(before);
      expect(existsSync(statePath(sourceDir))).toBe(false);
      expect(await demoFiles()).toEqual([]);

      const after = await demoStatus(removeCtx());
      expect(after).toContain('state file: missing');
      expect(after).toContain('demo products: 0');
      // Nothing left: a second remove changes nothing and succeeds.
      expect(await remove()).toBe(0);
      expect(await snapshot()).toEqual(before);
    } finally {
      await prisma.product.update({ where: { slug: ownerPick }, data: { bestseller: false } });
      await restoreSeed();
    }
  }, 240_000);

  it('orders that used a demo promotion block remove; --delete-demo-orders deletes only the demo orders', async () => {
    const cartsBefore = (await prisma.cart.findMany({ select: { id: true } })).map((c) => c.id);
    const checkoutBody = (): Omit<CheckoutRequest, 'expectedTotal'> => ({
      contact: { fullName: 'ZZ הדגמה', phone: '050-1234567', email: 'demo-orders@example.test' },
      address: {
        localityId: LOCALITY,
        street: 'הרצל',
        houseNumber: '12',
        apartment: null,
        floor: 0,
        hasElevator: true,
        notes: null,
      },
      method: 'curbside',
      acceptTerms: true,
    });
    /** A pending order through the real cart and checkout (sandbox provider); returns its number. */
    const order = async (variantId: number, coupon?: string) => {
      const agent = request.agent(app.getHttpServer() as App);
      await agent.post('/api/cart/items').set('Origin', ORIGIN).send({ variantId, quantity: 1 }).expect(200);
      if (coupon) await agent.post('/api/cart/coupon').set('Origin', ORIGIN).send({ code: coupon }).expect(200);
      const view = (await agent.get('/api/cart').expect(200)).body as CartView;
      const quote = (
        await agent
          .post('/api/shipping/quote')
          .set('Origin', ORIGIN)
          .send({ localityId: LOCALITY, floor: 0, hasElevator: true })
          .expect(200)
      ).body as ShippingQuote;
      const expectedTotal =
        view.subtotal - (view.discount?.amount ?? 0) + quote.methods.find((m) => m.method === 'curbside')!.total;
      const res = await agent
        .post('/api/checkout')
        .set('Origin', ORIGIN)
        .send({ ...checkoutBody(), expectedTotal });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const tx = /\/pay\/sandbox\/([\w-]+)$/.exec((res.body as CheckoutResponse).redirectUrl)![1];
      const payment = await prisma.payment.findUniqueOrThrow({
        where: { transactionId: tx },
        include: { order: true },
      });
      return payment.order;
    };
    /** Paid through the signed sandbox webhook (as the checkout e2e does), then its outbox jobs run (tax invoice). */
    const pay = async (o: { id: string; total: number }) => {
      const { transactionId } = await prisma.payment.findFirstOrThrow({ where: { orderId: o.id } });
      const body = JSON.stringify({ transactionId, status: 'succeeded', amount: o.total, installments: 1 });
      await request(app.getHttpServer() as App)
        .post('/api/payments/webhook')
        .set('Content-Type', 'application/json')
        .set('x-sandbox-signature', sign(body, process.env.PAYMENT_SANDBOX_SECRET ?? ''))
        .send(body)
        .expect(200);
      await app.get(OutboxService).runDue(100);
      return prisma.order.findUniqueOrThrow({ where: { id: o.id } });
    };
    const privateFile = (key: string) => join(media, 'private', key);
    const jobsBefore = (await prisma.outboxJob.findMany({ select: { id: true } })).map((j) => j.id);
    const inStock = (where: object) =>
      prisma.variant.findFirstOrThrow({
        where: { stock: { gt: 2 }, fulfillment: FulfillmentMode.IN_STOCK, active: true, ...where },
        orderBy: { id: 'asc' },
      });
    try {
      expect(await load()).toBe(0);
      // NESTO10 on a dining table (≥ 2,000 ₪, not in the bedroom sale): the order holds the demo coupon.
      const table = await inStock({
        sku: { startsWith: DEMO_SKU_PREFIX },
        price: { gte: 300_000 },
        product: { category: { slug: 'dining-tables' } },
      });
      const couponOrder = await order(table.id, 'nesto10');
      expect(couponOrder.promotionId).not.toBeNull();
      // Only demo items, no promotion (a kids item, not in a sale): deleted with the flag, never blocking.
      const kids = await inStock({
        sku: { startsWith: DEMO_SKU_PREFIX },
        product: { category: { slug: 'kids-storage' } },
      });
      const demoOnly = await order(kids.id);
      expect(demoOnly.promotionId).toBeNull();
      // A nightstand at the bedroom sale price, no coupon (E5): no order promotion, but its line holds the demo sale.
      const nightstand = await inStock({
        sku: { startsWith: DEMO_SKU_PREFIX },
        product: { category: { slug: 'nightstands' } },
      });
      const saleOrder = await order(nightstand.id);
      expect(saleOrder.promotionId).toBeNull();
      expect(
        (await prisma.orderItem.findFirstOrThrow({ where: { orderId: saleOrder.id } })).salePromotionId,
      ).not.toBeNull();
      // A dev-seed sofa: not a demo order, never touched.
      const sofa = await inStock({ sku: { not: { startsWith: DEMO_SKU_PREFIX } } });
      const other = await pay(await order(sofa.id));
      const otherItems = await prisma.orderItem.findMany({ where: { orderId: other.id } });
      const otherInvoice = await prisma.invoice.findFirstOrThrow({ where: { orderId: other.id } });
      expect(existsSync(privateFile(otherInvoice.fileKey!))).toBe(true);
      // A PAID NESTO10 order with its tax invoice, a succeeded refund and its credit note (tax documents and refunds
      // RESTRICT deleting the order and the payment): `--delete-demo-orders` must clear them in the right order.
      const paidCoupon = await pay(await order(table.id, 'nesto10'));
      expect(paidCoupon.status).toBe('PAID');
      const payment = await prisma.payment.findFirstOrThrow({ where: { orderId: paidCoupon.id } });
      const refund = await prisma.refund.create({
        data: {
          orderId: paidCoupon.id,
          paymentId: payment.id,
          amount: 10_000,
          reason: 'בדיקה',
          provider: 'sandbox',
          status: RefundStatus.SUCCEEDED,
          idempotencyKey: `zz-demo-refund-${paidCoupon.id}`,
        },
      });
      await app
        .get(InvoicingService)
        .issueCreditNote(
          { orderId: paidCoupon.id, refundId: refund.id },
          { dedupeKey: `invoice.credit_note:${refund.id}`, createdAt: new Date() },
        );
      const paidDocs = await prisma.invoice.findMany({ where: { orderId: paidCoupon.id } });
      expect(paidDocs.map((d) => d.type).sort()).toEqual(
        [InvoiceType.CREDIT_NOTE, InvoiceType.TAX_INVOICE_RECEIPT].sort(),
      );
      for (const d of paidDocs) expect(existsSync(privateFile(d.fileKey!))).toBe(true);
      expect(await prisma.notificationLog.count({ where: { orderId: paidCoupon.id } })).toBeGreaterThan(0);

      // Refused: nothing removed, the blocking order listed with its status and date.
      const refused = await captured(() => remove());
      expect(refused.result).toBe(1);
      expect(refused.out).toContain(`#${couponOrder.number} pending_payment ${couponOrder.createdAt.toISOString()}`);
      expect(refused.out).toContain('--delete-demo-orders');
      expect(refused.out).toContain(`#${paidCoupon.number} paid ${paidCoupon.createdAt.toISOString()}`);
      expect(refused.out).toContain(`#${saleOrder.number} pending_payment`);
      expect(refused.out).not.toContain(`#${other.number}`);
      expect(await demoSkuCount()).toBeGreaterThan(0);
      expect(existsSync(statePath(sourceDir))).toBe(true);
      expect(await demoStatus(removeCtx())).toContain(`#${couponOrder.number} pending_payment`);
      // load --replace is refused the same way.
      const replaced = await captured(() => runLoad(ctx(), { replace: true, deleteDemoOrders: false }));
      expect(replaced.result).toBe(1);
      expect(replaced.out).toContain(`#${couponOrder.number}`);
      expect(await prisma.order.count({ where: { id: couponOrder.id } })).toBe(1);

      // With the flag: the list is printed, exactly the demo orders go, the rest of the removal finishes.
      const forced = await captured(() => remove(true));
      expect(forced.result, forced.out).toBe(0);
      expect(forced.out).toContain(`#${couponOrder.number}`);
      expect(forced.out).toContain(`#${demoOnly.number}`);
      expect(forced.out).toContain(`#${paidCoupon.number}`);
      expect(forced.out).toContain(`#${saleOrder.number}`);
      expect(forced.out).not.toContain(`#${other.number}`);
      const gone = [couponOrder.id, demoOnly.id, paidCoupon.id, saleOrder.id];
      expect(await prisma.order.count({ where: { id: { in: gone } } })).toBe(0);
      expect(await prisma.invoice.count({ where: { orderId: { in: gone } } })).toBe(0);
      expect(await prisma.refund.count({ where: { id: refund.id } })).toBe(0);
      expect(await prisma.notificationLog.count({ where: { orderId: { in: gone } } })).toBe(0);
      for (const d of paidDocs) expect(existsSync(privateFile(d.fileKey!))).toBe(false);
      // The non-demo paid order keeps its tax invoice and its file.
      expect(await prisma.invoice.findUniqueOrThrow({ where: { id: otherInvoice.id } })).toEqual(otherInvoice);
      expect(existsSync(privateFile(otherInvoice.fileKey!))).toBe(true);
      expect(await prisma.order.count({ where: { id: { in: [couponOrder.id, demoOnly.id] } } })).toBe(0);
      expect(await prisma.payment.count({ where: { orderId: { in: [couponOrder.id, demoOnly.id] } } })).toBe(0);
      expect(await prisma.orderItem.findMany({ where: { orderId: other.id } })).toEqual(otherItems);
      expect(await prisma.order.findUniqueOrThrow({ where: { id: other.id } })).toMatchObject({ status: other.status });
      expect(await demoSkuCount()).toBe(0);
      expect(await prisma.promotion.count({ where: { name: { startsWith: DEMO_PROMO_PREFIX } } })).toBe(0);
      expect(await demoFiles()).toEqual([]);
    } finally {
      for (const inv of await prisma.invoice.findMany({ where: { order: TEST_ORDERS } }))
        if (inv.fileKey) await rm(privateFile(inv.fileKey), { force: true });
      await prisma.notificationLog.deleteMany({ where: { order: TEST_ORDERS } });
      await deleteOrders(prisma, TEST_ORDERS);
      await prisma.outboxJob.deleteMany({ where: { id: { notIn: jobsBefore } } });
      await prisma.cart.deleteMany({ where: { id: { notIn: cartsBefore } } });
      await restoreSeed();
    }
  }, 240_000);

  it('a non-demo product in a demo category keeps that category, room and value; an edited demo product goes', async () => {
    try {
      expect(await load()).toBe(0);
      const beds = await prisma.category.findUniqueOrThrow({ where: { slug: 'beds' } });
      const bedroom = await prisma.room.findUniqueOrThrow({ where: { slug: 'bedroom' } });
      const rattan = await prisma.attributeValue.findFirstOrThrow({
        where: { code: 'rattan', attribute: { code: 'material' } },
      });
      const own = await prisma.product.create({
        data: {
          slug: 'zz-owner-bed',
          modelName: 'ZZOWNERBED',
          nameHe: 'מיטה של הבעלים',
          categoryId: beds.id,
          rooms: { create: [{ roomId: bedroom.id }] },
          attributeValues: { create: [{ attributeValueId: rattan.id }] },
          variants: {
            create: [
              { sku: 'ZZ-OWNER-BED-160', price: 300_000, leadTimeDays: 14, widthCm: 160, depthCm: 200, heightCm: 100 },
            ],
          },
        },
      });
      // The owner's own photo on a dev-seed product while the demo is loaded: no drawings come back for it.
      const alba = await prisma.product.findUniqueOrThrow({ where: { slug: 'alba-corner-sofa' } });
      const ownerPhoto = await prisma.image.create({
        data: {
          productId: alba.id,
          url: '/media/products/owner-640.webp',
          storageKey: `products/${alba.id}/owner`,
          widths: [480, 640],
          altHe: 'צילום של הבעלים',
        },
      });
      // Later than the state's loadedAt (the commit time).
      await new Promise((r) => setTimeout(r, 20));
      await prisma.product.update({ where: { slug: 'solven-upholstered-bed' }, data: { nameHe: 'מיטה שנערכה' } });
      expect(await demoStatus(removeCtx())).toMatch(/edited after load: 1\n {2}product solven-upholstered-bed/);

      const { result, out } = await captured(() => remove());
      expect(result, out).toBe(0);
      expect(out).toMatch(/kept: category beds \(1 non-demo product\)/);
      expect(out).toMatch(/kept: room bedroom \(1 non-demo product\)/);
      expect(out).toMatch(/kept: value material:rattan/);
      expect(await prisma.product.findUnique({ where: { id: own.id } })).not.toBeNull();
      expect(await prisma.category.findUnique({ where: { id: beds.id } })).not.toBeNull();
      expect(await prisma.room.findUnique({ where: { id: bedroom.id } })).not.toBeNull();
      expect(await prisma.attributeValue.findUnique({ where: { id: rattan.id } })).not.toBeNull();
      expect(await prisma.product.findUnique({ where: { slug: 'solven-upholstered-bed' } })).toBeNull();
      expect(await demoSkuCount()).toBe(0);
      expect(
        await prisma.category.count({ where: { slug: { in: ['nightstands', 'dining-tables', 'kids-beds'] } } }),
      ).toBe(0);
      expect(await prisma.room.findMany({ where: { slug: { in: ['dining', 'home-office', 'kids'] } } })).toEqual([]);
      // The cross-links to the kept room are demo links: gone.
      const lamp = await prisma.product.findUniqueOrThrow({
        where: { slug: 'shir-floor-lamp' },
        include: { rooms: { include: { room: true } } },
      });
      expect(lamp.rooms.map((r) => r.room.slug)).toEqual(['living-room']);
      // The owner's photo stays alone; every other living-room product has its two drawings again.
      expect(await prisma.image.findMany({ where: { productId: alba.id } })).toEqual([ownerPhoto]);
      expect(await prisma.image.count({ where: { url: { startsWith: '/images/placeholder/' } } })).toBe(
        (PRODUCTS.length - 1) * 2,
      );
      expect(await demoFiles()).toEqual([]);
    } finally {
      await restoreSeed();
    }
  }, 240_000);

  it('without the state file, or with one from another database: removes by markers and restores the default home', async () => {
    const before = await snapshot();
    try {
      for (const variant of ['missing', 'other database'] as const) {
        expect(await load()).toBe(0);
        if (variant === 'missing') await rm(statePath(sourceDir));
        else
          await writeState(sourceDir, {
            ...(await readState(sourceDir))!,
            databaseId: 'another_db:2026-01-01T00:00:00.000Z',
          });
        const status = await demoStatus(removeCtx());
        expect(status).toContain(
          variant === 'missing' ? 'state file: missing' : 'state file: present, does NOT match this database',
        );
        expect(status).toContain('edited after load: unknown');

        const { result, out } = await captured(() => remove());
        expect(result, out).toBe(0);
        expect(out).toContain('default home page');
        // Without the state, the bestseller marks of the dev-seed products stay (they may be the owner's) and are named.
        expect(out).toContain('bestseller mark on alba-corner-sofa');
        await prisma.$executeRaw`UPDATE products SET bestseller = false WHERE slug = ANY(${DEMO.seedBestsellers}::text[])`;
        const after = await snapshot();
        expect({ ...after, home: null }).toEqual({ ...before, home: null });
        expect(after.home).toEqual(defaultHomeRows());
        // A state file of another database is left alone (it may belong to that database).
        expect(existsSync(statePath(sourceDir))).toBe(variant !== 'missing');
        await rm(statePath(sourceDir), { force: true });
      }
    } finally {
      await restoreSeed();
    }
  }, 300_000);

  it('state ids that now belong to non-demo rows (as after db:seed) are skipped: those rows and their orders stay', async () => {
    try {
      expect(await load()).toBe(0);
      // What a reseed leaves behind: the state's ids reused by the owner's rows (the fingerprint still matches).
      const alba = await prisma.product.findUniqueOrThrow({
        where: { slug: 'alba-corner-sofa' },
        include: { variants: { orderBy: { id: 'asc' } } },
      });
      const ownerPromotion = await prisma.promotion.create({
        data: {
          name: 'ZZ מבצע של הבעלים',
          kind: PromotionKind.AUTOMATIC,
          discountType: DiscountType.PERCENT,
          value: 5,
          target: PromotionTarget.PRODUCTS,
          targetIds: [alba.id],
        },
      });
      const ownerCategory = await prisma.category.create({
        data: { slug: 'zz-owner-empty', nameHe: 'קטגוריה של הבעלים', sortOrder: 900 },
      });
      const variant = alba.variants[0]!;
      const ownerOrder = await prisma.order.create({
        data: {
          publicToken: 'zz-demo-owner-order',
          contact: { fullName: 'ZZ בעלים', phone: '0501234567', email: 'owner-order@example.test' },
          address: { localityId: LOCALITY, localityNameHe: 'תל אביב - יפו', street: 'הרצל', houseNumber: '1' },
          method: OrderShippingMethod.CURBSIDE,
          shippingTotal: 0,
          shippingLines: [],
          subtotal: variant.price,
          promotionId: ownerPromotion.id,
          total: variant.price,
          deliveryEstimate: { fulfillment: 'in_stock', leadTimeDays: 3 },
          paymentProvider: 'sandbox',
          shippingProvider: 'manual',
          reservedUntil: new Date(Date.now() + 20 * 60_000),
          items: {
            create: [
              {
                variantId: variant.id,
                sku: variant.sku,
                modelName: alba.modelName,
                nameHe: alba.nameHe,
                optionLabels: [],
                unitPrice: variant.price,
                quantity: 1,
                lineTotal: variant.price,
              },
            ],
          },
        },
      });
      const state = (await readState(sourceDir))!;
      await writeState(sourceDir, {
        ...state,
        created: {
          ...state.created,
          products: [...state.created.products, alba.id],
          promotions: [...state.created.promotions, ownerPromotion.id],
          categories: [...state.created.categories, ownerCategory.id],
        },
      });

      const status = await demoStatus(removeCtx());
      expect(status).toContain(`state product id ${alba.id} no longer a demo row, skipped`);
      expect(status).toContain('blocking orders: none');

      const { result, out } = await captured(() => remove(true));
      expect(result, out).toBe(0);
      expect(out).toContain(`state product id ${alba.id} no longer a demo row, skipped`);
      expect(out).toContain(`state promotion id ${ownerPromotion.id} no longer a demo row, skipped`);
      expect(out).toContain(`state category id ${ownerCategory.id} no longer a demo row, skipped`);
      expect(out).not.toContain(`#${ownerOrder.number}`);
      expect(await demoSkuCount()).toBe(0);
      // The owner's rows and their order are exactly as they were.
      expect(
        await prisma.product.findUnique({ where: { id: alba.id }, include: { variants: { orderBy: { id: 'asc' } } } }),
      ).toMatchObject({ slug: alba.slug, variants: alba.variants.map((v) => ({ id: v.id, sku: v.sku })) });
      expect(await prisma.promotion.findUnique({ where: { id: ownerPromotion.id } })).toEqual(ownerPromotion);
      expect(await prisma.category.findUnique({ where: { id: ownerCategory.id } })).toEqual(ownerCategory);
      const orderAfter = await prisma.order.findUniqueOrThrow({
        where: { id: ownerOrder.id },
        include: { items: true },
      });
      expect(orderAfter.promotionId).toBe(ownerPromotion.id);
      expect(orderAfter.items.map((i) => i.variantId)).toEqual([variant.id]);
    } finally {
      await deleteOrders(prisma, TEST_ORDERS);
      await restoreSeed();
    }
  }, 240_000);

  /** Top-level categories as `[slug, sortOrder]`, in menu order. */
  const topCategories = async () =>
    (
      await prisma.category.findMany({
        where: { parentId: null },
        select: { slug: true, sortOrder: true },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      })
    ).map((c) => [c.slug, c.sortOrder] as const);
  const isTrailing = (slug: string) => (DEMO_TRAILING_SEED_CATEGORIES as readonly string[]).includes(slug);

  it("lists each new room's own furniture before the shared accessories; remove puts the seed order back", async () => {
    const seedValues = await topCategories();
    const seedOrder = seedValues.map(([slug]) => slug);
    try {
      expect(await load()).toBe(0);

      expect((await topCategories()).map(([slug]) => slug)).toEqual([
        ...seedOrder.filter((slug) => !isTrailing(slug)),
        ...DEMO.categories.map((c) => c.slug),
        ...DEMO_TRAILING_SEED_CATEGORIES,
      ]);

      // The state records what moved, with the old numbers; the demo rows themselves are not in it.
      const state = (await readState(sourceDir)) as DemoState;
      expect(state.movedCategories!.map((m) => m.slug)).toEqual([...DEMO_TRAILING_SEED_CATEGORIES]);
      expect(state.movedCategories!.map((m) => m.from)).toEqual(
        seedValues.filter(([slug]) => isTrailing(slug)).map(([, n]) => n),
      );
      expect(await demoStatus(removeCtx())).toContain(
        `seed categories moved behind the demo ones: ${DEMO_TRAILING_SEED_CATEGORIES.length}`,
      );

      // The living-room menu keeps its order; each new room starts with its own types.
      const rooms = (await site('/api/rooms').expect(200)).body as RoomMenuItem[];
      const types = (slug: string) => rooms.find((r) => r.slug === slug)!.categories.map((c) => c.slug);
      const livingFurniture = ['sofas', 'armchairs', 'recliners', 'coffee-tables', 'side-tables', 'sideboards'];
      expect(types('living-room').filter((slug) => livingFurniture.includes(slug))).toEqual(
        seedOrder.filter((slug) => livingFurniture.includes(slug)),
      );
      expect(types('living-room').slice(0, livingFurniture.length)).toEqual(
        types('living-room').filter((slug) => livingFurniture.includes(slug)),
      );
      for (const room of ['bedroom', 'dining', 'home-office', 'kids']) {
        const own = DEMO.categories.filter((c) => c.rooms.includes(room)).map((c) => c.slug);
        const all = types(room);
        expect(
          all.filter((slug) => own.includes(slug)),
          room,
        ).toEqual(own);
        // Only a seed furniture type (e.g. the dining sideboard) may come before them, never a shared accessory.
        expect(all.slice(0, all.indexOf(own[0]!)).filter(isTrailing), room).toEqual([]);
        expect(all.findIndex(isTrailing) === -1 || all.findIndex(isTrailing) > all.indexOf(own.at(-1)!), room).toBe(
          true,
        );
      }

      // The default listing of a new room leads with its own furniture, not a shared cushion.
      for (const room of ['bedroom', 'dining', 'home-office', 'kids']) {
        const list = (await site(`/api/products?room=${room}&pageSize=60`).expect(200)).body as ProductListResponse;
        const ownSlugs = new Set(
          DEMO.products
            .filter((p) => DEMO.categories.some((c) => c.slug === p.category && c.rooms.includes(room)))
            .map((p) => p.slug),
        );
        const flags = list.items.map((i) => ownSlugs.has(i.slug));
        expect(flags[0], room).toBe(true);
        expect(flags.indexOf(false) === -1 || flags.indexOf(false) > flags.lastIndexOf(true), room).toBe(true);
      }

      // Product numbers: demo categories go negative in data order; seed categories keep the 100+ numbering.
      const numbers = new Map(
        (await prisma.product.findMany({ select: { slug: true, sortOrder: true } })).map((p) => [p.slug, p.sortOrder]),
      );
      for (const [index, p] of DEMO.products.entries()) {
        const inDemoCategory = DEMO.categories.some((c) => c.slug === p.category);
        expect(numbers.get(p.slug), p.slug).toBe(inDemoCategory ? -1000 + index : 100 + index);
      }
      expect(DEMO.products.some((p) => !DEMO.categories.some((c) => c.slug === p.category))).toBe(true);

      expect(await remove()).toBe(0);
      expect(await topCategories()).toEqual(seedValues);
    } finally {
      await restoreSeed();
    }
  }, 240_000);

  it('remove leaves a seed category alone that was moved again after load, and says so', async () => {
    try {
      expect(await load()).toBe(0);
      const state = (await readState(sourceDir)) as DemoState;
      const edited = state.movedCategories![0]!;
      await prisma.category.update({ where: { slug: edited.slug }, data: { sortOrder: 500 } });
      const { result, out } = await captured(() => remove());
      expect(result, out).toBe(0);
      expect(out).toContain(`kept: category ${edited.slug} position`);
      const after = new Map(await topCategories());
      expect(after.get(edited.slug)).toBe(500);
      for (const m of state.movedCategories!.slice(1)) expect(after.get(m.slug)).toBe(m.from);
    } finally {
      await restoreSeed();
    }
  }, 240_000);

  it('a seed accessory category that is no longer top-level is skipped: the others move, it stays where it is', async () => {
    try {
      // Load makes a missing seed category itself; one the owner moved under another category is left alone.
      const sofas = await prisma.category.findUniqueOrThrow({ where: { slug: 'sofas' } });
      const lighting = await prisma.category.update({ where: { slug: 'lighting' }, data: { parentId: sofas.id } });
      const seedValues = await topCategories();
      const { result, out } = await captured(() => load());
      expect(result, out).toBe(0);
      expect((await topCategories()).map(([slug]) => slug)).toEqual([
        ...seedValues.map(([slug]) => slug).filter((slug) => !isTrailing(slug)),
        ...DEMO.categories.map((c) => c.slug),
        ...DEMO_TRAILING_SEED_CATEGORIES.filter((slug) => slug !== 'lighting'),
      ]);
      expect((await readState(sourceDir))!.movedCategories!.map((m) => m.slug)).not.toContain('lighting');
      expect(await prisma.category.findUniqueOrThrow({ where: { slug: 'lighting' } })).toEqual(lighting);

      expect(await remove()).toBe(0);
      expect(await topCategories()).toEqual(seedValues);
    } finally {
      await restoreSeed();
    }
  }, 240_000);

  it('page headers (D4): load shows them, remove puts back the owner values and keeps one edited after load', async () => {
    try {
      // An owner intro on the living room before the load comes back after remove.
      await prisma.room.update({ where: { slug: 'living-room' }, data: { introHe: 'טקסט של הבעלים' } });
      expect(await load()).toBe(0);
      const state = (await readState(sourceDir)) as DemoState;
      expect(state.headers!.map((h) => `${h.table}:${h.slug}`)).toEqual(
        DEMO.headers.map((h) => `${h.table}:${h.slug}`),
      );

      const bedroom = await site('/api/products?room=bedroom').expect(200);
      expect(bedroom.body.header.introHe).toBe(DEMO.headers.find((h) => h.slug === 'bedroom')!.introHe);
      expect(bedroom.body.header.image.url).toMatch(/\/media\/demo\//);
      const sofas = await site('/api/products?category=sofas').expect(200);
      expect(sofas.body.header).toEqual({
        introHe: DEMO.headers.find((h) => h.slug === 'sofas')!.introHe,
        image: null,
      });
      const menu = await site('/api/rooms').expect(200);
      expect(menu.body.find((r: { slug: string }) => r.slug === 'dining').image).not.toBeNull();
      expect(await demoStatus(removeCtx())).toContain(`page headers with the demo text: ${DEMO.headers.length}`);

      // The owner changes the sofas intro after the load: remove keeps it and says so.
      await prisma.category.update({ where: { slug: 'sofas' }, data: { introHe: 'הבעלים שינו' } });
      const { result, out } = await captured(() => remove());
      expect(result, out).toBe(0);
      expect(out).toContain('kept: category sofas header (changed after load)');
      expect(await prisma.room.findUniqueOrThrow({ where: { slug: 'living-room' } })).toMatchObject({
        introHe: 'טקסט של הבעלים',
        headerImageId: null,
      });
      expect((await prisma.category.findUniqueOrThrow({ where: { slug: 'sofas' } })).introHe).toBe('הבעלים שינו');
      expect(await prisma.contentImage.count({ where: { storageKey: { startsWith: 'demo/' } } })).toBe(0);
    } finally {
      await prisma.room.update({ where: { slug: 'living-room' }, data: { introHe: null, headerImageId: null } });
      await prisma.category.update({ where: { slug: 'sofas' }, data: { introHe: null, headerImageId: null } });
      await restoreSeed();
    }
  }, 240_000);

  it('load --replace removes the demo and loads it again', async () => {
    const before = await snapshot();
    try {
      expect(await load()).toBe(0);
      const first = (await readState(sourceDir))!;
      const skus = await demoSkuCount();

      // A missing photo file: refused before the remove, so the loaded demo is untouched.
      const missing = DEMO.products[2]!.photos[0]!;
      await rm(join(sourceDir, 'photos', `${missing}.jpg`));
      const refused = await captured(() => runLoad(ctx(), { replace: true, deleteDemoOrders: false }));
      await writePhoto(missing, await fixture(640, 480));
      expect(refused.result).toBe(1);
      expect(refused.out).toContain(missing);
      expect(refused.out).not.toContain('demo-catalog remove:');
      expect(await readState(sourceDir)).toEqual(first);
      expect(await demoSkuCount()).toBe(skus);
      expect(await prisma.banner.count({ where: { nameHe: { startsWith: DEMO_PROMO_PREFIX } } })).toBe(
        DEMO.banners.length,
      );
      const { result, out } = await captured(() => runLoad(ctx(), { replace: true, deleteDemoOrders: false }));
      await invalidate();
      expect(result, out).toBe(0);
      expect(out).toContain('demo-catalog remove:');
      const second = (await readState(sourceDir))!;
      expect(second.created.products).toHaveLength(first.created.products.length);
      expect(second.created.products).not.toEqual(first.created.products);
      expect(second.previousHome).toEqual(first.previousHome);
      expect(second.movedCategories).toEqual(first.movedCategories);
      expect(await demoSkuCount()).toBe(skus);
      expect(await prisma.banner.count({ where: { nameHe: { startsWith: DEMO_PROMO_PREFIX } } })).toBe(
        DEMO.banners.length,
      );
      const rooms = (await site('/api/rooms').expect(200)).body as RoomMenuItem[];
      expect(rooms.map((r) => r.slug)).toEqual(ROOM_ORDER);

      expect(await remove()).toBe(0);
      expect(await snapshot()).toEqual(before);
    } finally {
      await restoreSeed();
    }
  }, 300_000);
});
