import { readFileSync } from 'node:fs';
import { Test } from '@nestjs/testing';
import { ImageKind } from '../src/generated/prisma/client.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

// Design round D1b (decision 116): a product is shown only with a clean product photo. The migration that brings the
// rule makes the first photo of a product without a clean one its clean photo, so nothing shown today disappears.
const migrationSql = readFileSync(
  new URL('../prisma/migrations/20261216100000_product_bestseller_clean_photo/migration.sql', import.meta.url),
  'utf8',
);
const updateSql = migrationSql.slice(migrationSql.indexOf('UPDATE "images"'));

describe('Clean photo migration (e2e, decision 116)', () => {
  let prisma: PrismaService;
  let close: () => Promise<void>;
  const prefix = `CPM${Date.now() % 100_000}`;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    close = () => app.close();
  });
  afterAll(async () => {
    await prisma.product.deleteMany({ where: { modelName: { startsWith: prefix } } });
    await close();
  });

  async function product(name: string, images: { kind: ImageKind; sortOrder: number }[]) {
    const category = await prisma.category.findFirstOrThrow({ where: { parentId: null }, orderBy: { id: 'asc' } });
    return prisma.product.create({
      data: {
        slug: `${prefix}-${name}`.toLowerCase(),
        modelName: `${prefix}${name}`.toUpperCase(),
        nameHe: name,
        categoryId: category.id,
        images: { create: images.map((i) => ({ ...i, url: '/x.svg', altHe: 'x' })) },
      },
      include: { images: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] } },
    });
  }

  const kinds = async (productId: number) =>
    (await prisma.image.findMany({ where: { productId }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] })).map(
      (i) => i.kind,
    );

  it('makes the first photo of a product without a clean photo its clean photo, once', async () => {
    const a = await product('a', [
      { kind: ImageKind.LIFESTYLE, sortOrder: 1 },
      { kind: ImageKind.LIFESTYLE, sortOrder: 0 },
    ]);
    const b = await product('b', [
      { kind: ImageKind.LIFESTYLE, sortOrder: 1 },
      { kind: ImageKind.CUTOUT, sortOrder: 2 },
    ]);
    const c = await product('c', []);

    await prisma.$executeRawUnsafe(updateSql);
    expect(await kinds(a.id)).toEqual([ImageKind.CUTOUT, ImageKind.LIFESTYLE]);
    expect(await kinds(b.id)).toEqual([ImageKind.LIFESTYLE, ImageKind.CUTOUT]);
    expect(await kinds(c.id)).toEqual([]);

    await prisma.$executeRawUnsafe(updateSql);
    expect(await kinds(a.id)).toEqual([ImageKind.CUTOUT, ImageKind.LIFESTYLE]);
  });
});
