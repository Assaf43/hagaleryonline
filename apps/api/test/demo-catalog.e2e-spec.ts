import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import sharp from 'sharp';
import request from 'supertest';
import type { ProductDetail, ProductListResponse, RoomMenuItem } from '@hg/models';
import { AppModule } from './../src/app.module.js';
import { CacheStore } from './../src/cache/cache-store.js';
import { configureApp } from './../src/configure-app.js';
import { DEMO, DEMO_SKU_PREFIX } from './../src/demo/data/index.js';
import type { DemoPhoto, DemoState } from './../src/demo/demo-types.js';
import { catalogPhotoIds, runLoad, type DemoLoadContext } from './../src/demo/load-catalog.js';
import { readState, statePath } from './../src/demo/state.js';
import { StorageProvider } from './../src/media/storage.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { ATTRIBUTES, PRODUCTS, SYNONYMS } from './../src/seed/seed-data.js';

/**
 * `demo-catalog load`, catalog part (decision 114, spec §4, §4.5, §6). Fixture photos (small generated JPEGs) and a
 * fixture manifest in a temp DEMO_SOURCE_DIR, never the real photos or `data/photos.json`; files go to the e2e
 * MEDIA_DIR. Every test leaves the `_test` database as the global setup made it (the dev seed is run again) and
 * deletes its demo files.
 */
describe('Demo catalog load (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let sourceDir: string;
  let manifest: DemoPhoto[];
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

  /** The dev seed again (what the e2e global setup runs), then no demo files, no state file and a fresh cache. */
  const restoreSeed = async () => {
    execSync('npx tsx prisma/seed.ts', { env: process.env, stdio: 'pipe' });
    for (const dir of demoDirs) await rm(dir, { recursive: true, force: true });
    await rm(statePath(sourceDir), { force: true });
    await app.get(CacheStore).invalidate('catalog:');
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>());
    await app.init();
    prisma = app.get(PrismaService);

    sourceDir = await mkdtemp(join(tmpdir(), 'hagalery-demo-source-'));
    await mkdir(join(sourceDir, 'photos'));
    // Product photos need a 600 px long side (the catalog minimum); 640 × 480 gives the 480 and 640 copies.
    const photo = await fixture(640, 480);
    const ids = catalogPhotoIds();
    for (const id of ids) await writePhoto(id, photo);

    const target = new Map<string, DemoPhoto['target']>();
    for (const p of DEMO.products)
      for (const id of p.photos) {
        const color = p.colors.find((c) => id === `${p.slug}-${c}`);
        target.set(id, { kind: 'product', slug: p.slug, ...(color ? { color } : {}) });
      }
    for (const [slug, photoIds] of Object.entries(DEMO.seedPhotos))
      for (const id of photoIds) target.set(id, { kind: 'product', slug });
    manifest = ids.map((id) => ({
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
});
