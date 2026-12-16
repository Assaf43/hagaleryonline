import { readFileSync } from 'node:fs';
import { Test } from '@nestjs/testing';
import { HomeSectionKind } from '../src/generated/prisma/client.js';
import { AppModule } from './../src/app.module.js';
import { CacheStore } from './../src/cache/cache-store.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { defaultHomeSections } from './../src/demo/default-home.js';

// Design round D3 (decision 120, B5): the data migration swaps in the new default home page only where the five
// default rows of 8b are still untouched. The e2e database persists, so the rows are saved and put back.
const sql = readFileSync(
  new URL('../prisma/migrations/20261217100100_home_d3_default/migration.sql', import.meta.url),
  'utf8',
);
const OLD_DEFAULT = [
  { id: 1, sortOrder: 0, kind: HomeSectionKind.HERO, titleHe: null, config: { bannerIds: [] } },
  { id: 2, sortOrder: 1, kind: HomeSectionKind.TRUST, titleHe: null, config: {} },
  { id: 3, sortOrder: 2, kind: HomeSectionKind.ROOMS, titleHe: null, config: {} },
  {
    id: 4,
    sortOrder: 3,
    kind: HomeSectionKind.PRODUCTS,
    titleHe: 'הנמכרים ביותר',
    config: { source: { kind: 'bestsellers' }, count: 4 },
  },
  {
    id: 5,
    sortOrder: 4,
    kind: HomeSectionKind.PRODUCTS,
    titleHe: 'חדש באתר',
    config: { source: { kind: 'newest' }, count: 4 },
  },
];

describe('D3 default home migration (e2e, B5)', () => {
  let prisma: PrismaService;
  let close: () => Promise<void>;
  let saved: Awaited<ReturnType<PrismaService['homeSection']['findMany']>>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    saved = await prisma.homeSection.findMany();
    close = async () => {
      await prisma.homeSection.deleteMany();
      await prisma.homeSection.createMany({ data: saved.map((r) => ({ ...r, config: r.config ?? {} })) });
      await app.get(CacheStore).invalidate('content:');
      await app.close();
    };
  });
  afterAll(() => close());

  const setRows = async (
    rows: { id: number; sortOrder: number; kind: HomeSectionKind; titleHe: string | null; config: object }[],
  ) => {
    await prisma.homeSection.deleteMany();
    await prisma.homeSection.createMany({ data: rows.map((r) => ({ ...r, visible: true })) });
  };
  const read = async () =>
    (await prisma.homeSection.findMany({ orderBy: { sortOrder: 'asc' } })).map((r) => ({
      id: r.id,
      kind: r.kind,
      titleHe: r.titleHe,
      config: r.config,
    }));

  it('replaces the untouched 8b default rows with the new default (the rows defaultHomeSections reads)', async () => {
    await setRows(OLD_DEFAULT);
    await prisma.$executeRawUnsafe(sql);
    const rows = await read();
    expect(rows.map((r) => r.id)).toEqual([6, 7, 8, 9, 10, 11, 12]);
    expect(rows.map((r) => ({ kind: r.kind.toLowerCase(), titleHe: r.titleHe, config: r.config }))).toEqual(
      defaultHomeSections().map((d) => ({ kind: d.kind, titleHe: d.titleHe, config: d.config })),
    );
    // A new section after the migration gets a fresh id.
    const next = await prisma.homeSection.create({ data: { sortOrder: 7, kind: HomeSectionKind.TRUST } });
    expect(next.id).toBeGreaterThan(12);
  });

  it('leaves an edited home page alone', async () => {
    const edited = OLD_DEFAULT.map((r) => (r.id === 4 ? { ...r, titleHe: 'רבי מכר' } : r));
    await setRows(edited);
    await prisma.$executeRawUnsafe(sql);
    expect((await read()).map((r) => r.titleHe)).toEqual(edited.map((r) => r.titleHe));

    await setRows(OLD_DEFAULT.slice(0, 4));
    await prisma.$executeRawUnsafe(sql);
    expect((await read()).map((r) => r.id)).toEqual([1, 2, 3, 4]);
  });
});
