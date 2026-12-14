import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import sharp from 'sharp';
import request from 'supertest';
import type { CartView, HomeView, LandingResponse, ProductDetail, ProductListResponse, RoomMenuItem } from '@hg/models';
import { App } from 'supertest/types.js';
import { hashPassword } from './../src/auth/passwords.js';
import { AppModule } from './../src/app.module.js';
import { CacheStore } from './../src/cache/cache-store.js';
import { configureApp } from './../src/configure-app.js';
import { BEDROOM_SALE_NAME, DEMO, DEMO_PROMO_PREFIX, DEMO_SKU_PREFIX } from './../src/demo/data/index.js';
import { contentPhotoIds } from './../src/demo/load-content.js';
import { DiscountType, PromotionKind, PromotionTarget, type HomeSection } from './../src/generated/prisma/client.js';
import type { DemoPhoto, DemoState } from './../src/demo/demo-types.js';
import { catalogPhotoIds, runLoad, type DemoLoadContext } from './../src/demo/load-catalog.js';
import { readState, statePath } from './../src/demo/state.js';
import { StorageProvider } from './../src/media/storage.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { ATTRIBUTES, PRODUCTS, SYNONYMS } from './../src/seed/seed-data.js';

const ORIGIN = 'http://localhost:4200';
const PASSWORD = 'correct horse 18';
const CUSTOMER_EMAIL = 'member@demo-catalog.e2e.test';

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
    return code;
  };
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
    await prisma.homeSection.deleteMany({});
    await prisma.homeSection.createMany({
      data: homeBefore.map((h) => ({ ...h, config: h.config as object })),
    });
    execSync('npx tsx prisma/seed.ts', { env: process.env, stdio: 'pipe' });
    for (const dir of demoDirs) await rm(dir, { recursive: true, force: true });
    await rm(statePath(sourceDir), { recursive: true, force: true });
    await app.get(CacheStore).invalidate('catalog:');
    await app.get(CacheStore).invalidate('content:');
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>());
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

  it('on a database without the dev seed, creates the base structure and the 27 living-room products as demo products', async () => {
    try {
      await assertTestDatabase();
      await prisma.$executeRawUnsafe(
        'TRUNCATE orders, promotions, products, categories, rooms, attributes, search_synonyms, shipping_rates RESTART IDENTITY CASCADE',
      );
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

      // Promotions: the bedroom sale on the bedroom categories and NESTO10, both for 60 days from the load.
      const sale = await prisma.promotion.findFirstOrThrow({ where: { name: BEDROOM_SALE_NAME } });
      expect(sale).toMatchObject({ kind: PromotionKind.AUTOMATIC, value: 15, target: PromotionTarget.CATEGORIES });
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
      });
      expect(coupon.name.startsWith(DEMO_PROMO_PREFIX)).toBe(true);

      // A guest cart: the bedroom sale on a bed; with NESTO10 the better of the two discounts wins (one per order).
      const variantId = async (sku: string) => (await prisma.variant.findUniqueOrThrow({ where: { sku } })).id;
      const guest = request.agent(app.getHttpServer() as App);
      const cart = async () => (await guest.get('/api/cart').expect(200)).body as CartView;
      const add = async (sku: string) =>
        guest
          .post('/api/cart/items')
          .set('Origin', ORIGIN)
          .send({ variantId: await variantId(sku), quantity: 1 })
          .expect(200);
      await add('DEMO-SOLVEN-140-GRAY'); // 3,990 ₪
      expect((await cart()).discount).toMatchObject({ source: 'automatic', amount: 59_900 });
      await guest.post('/api/cart/coupon').set('Origin', ORIGIN).send({ code: 'nesto10' }).expect(200);
      // 10% of 3,990 < 15% of it: the sale still wins, the coupon waits with a notice.
      expect((await cart()).discount).toMatchObject({ source: 'automatic', amount: 59_900 });
      expect((await cart()).couponCode).toBe('NESTO10');
      await add('DEMO-CORVA-180-NATURAL-OAK'); // 4,490 ₪, not in the sale: 10% of 8,480 > 15% of 3,990
      expect((await cart()).discount).toMatchObject({ source: 'coupon', code: 'NESTO10', amount: 84_800 });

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

      // A bedroom item for a member: the sale applies to member prices too, so the 15% comes off the member price
      // (SOLVEN 160: 4,190 ₪ instead of 4,490 ₪) and the member pays less than a guest with the same cart.
      const bed = await variantId('DEMO-SOLVEN-160-GRAY');
      const lekaId = await variantId('DEMO-LEKA-70-WHITE');
      await member.post('/api/cart/items').set('Origin', ORIGIN).send({ variantId: bed, quantity: 1 }).expect(200);
      const withBed = (await member.get('/api/cart').expect(200)).body as CartView;
      expect(withBed).toMatchObject({ pricing: 'member', subtotal: 89_000 + 419_000 });
      expect(withBed.discount!.source).toBe('automatic');
      expect(Math.abs(withBed.discount!.amount - 0.15 * 419_000)).toBeLessThanOrEqual(100);
      const other = request.agent(app.getHttpServer() as App);
      for (const id of [lekaId, bed])
        await other.post('/api/cart/items').set('Origin', ORIGIN).send({ variantId: id, quantity: 1 }).expect(200);
      const guestCart = (await other.get('/api/cart').expect(200)).body as CartView;
      expect(guestCart.pricing).toBe('regular');
      const total = (c: CartView) => c.subtotal - (c.discount?.amount ?? 0);
      expect(total(withBed)).toBeLessThan(total(guestCart));

      // Home page: the spec §4.4 order with the demo banners.
      const home = (await site('/api/content/home').expect(200)).body as HomeView;
      expect(home.sections.map((s) => s.kind)).toEqual([
        'hero',
        'trust',
        'rooms',
        'products',
        'banner_pair',
        'products',
        'categories',
        'banner_pair',
        'products',
      ]);
      const [hero, , rooms, , pair1, saleRow, categories, pair2] = home.sections;
      if (hero!.kind !== 'hero' || pair1!.kind !== 'banner_pair' || pair2!.kind !== 'banner_pair') throw new Error();
      expect(hero.banner!.headlineHe).toBe(DEMO.banners[0]!.headlineHe);
      expect(hero.banner!.image.url).toMatch(/^\/media\/demo\/content\/banner-hero-\d+\.webp$/);
      expect(hero.banner!.mobileImage!.url).toMatch(/^\/media\/demo\/content\/banner-hero-mobile-\d+\.webp$/);
      await site(hero.banner!.image.url).expect(200);
      expect(pair1.banners.map((b) => b.linkUrl)).toEqual(['/room/bedroom', '/room/dining']);
      expect(pair2.banners.map((b) => b.linkUrl)).toEqual(['/room/home-office', '/room/kids']);
      if (rooms!.kind !== 'rooms' || saleRow!.kind !== 'products' || categories!.kind !== 'categories')
        throw new Error();
      expect(rooms.rooms.map((r) => r.slug)).toEqual(ROOM_ORDER);
      expect(saleRow.titleHe).toBe('מבצע חדר שינה');
      expect(saleRow.items.length).toBeGreaterThan(0);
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
      expect(state.created.storageKeys).toEqual(expect.arrayContaining(['demo/content/banner-hero-480.webp']));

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
      expect(page.source).toEqual({ kind: 'promotion', id: sale.id });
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
});
