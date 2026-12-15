import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import { AppModule } from './../src/app.module.js';
import { sanitizeContentHtml } from './../src/catalog/description-html.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

// 9d-2 audit B-01: the statement text migration updates the accessibility page only while it is still interim, so
// the owner's own edit is never overwritten. The e2e database is kept between runs and other content tests edit this
// row, so the test sets the row up itself, runs the migration file as is, and puts the row back afterwards.
const MIGRATION = readFileSync(
  join(import.meta.dirname, '../prisma/migrations/20261215090000_accessibility_statement_text/migration.sql'),
  'utf8',
);

describe('Accessibility statement text migration (e2e, 9d-2 B-01)', () => {
  let prisma: PrismaService;
  let close: () => Promise<void>;
  let original: { bodyHtml: string; metaDescriptionHe: string | null; interim: boolean; noindex: boolean };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    close = () => app.close();
    original = await prisma.infoPage.findUniqueOrThrow({
      where: { slug: 'accessibility' },
      select: { bodyHtml: true, metaDescriptionHe: true, interim: true, noindex: true },
    });
  });
  afterAll(async () => {
    await prisma.infoPage.update({ where: { slug: 'accessibility' }, data: original });
    await close();
  });

  const row = () =>
    prisma.infoPage.findUniqueOrThrow({
      where: { slug: 'accessibility' },
      select: { bodyHtml: true, interim: true, noindex: true, published: true },
    });

  it('rewrites the interim page: measured result, gaps and the check date, still interim and noindex', async () => {
    await prisma.infoPage.update({
      where: { slug: 'accessibility' },
      data: { bodyHtml: '<p>נוסח זמני</p>', interim: true, noindex: true },
    });
    expect(await prisma.$executeRawUnsafe(MIGRATION)).toBe(1);
    const page = await row();
    expect(page.interim).toBe(true);
    expect(page.noindex).toBe(true);
    expect(page.published).toBe(true);
    expect(page.bodyHtml).toContain('<h2>פערים ידועים</h2>');
    expect(page.bodyHtml).toContain('15 בדצמבר 2026');
    // no conformance claim (the 9d-1 interim text said the site "מותאם לדרישות")
    expect(page.bodyHtml).not.toContain('מותאם לדרישות');
    // the text survives the admin's sanitizer unchanged, so the owner's first save keeps it
    expect(sanitizeContentHtml(page.bodyHtml, 'page')).toBe(page.bodyHtml);
  });

  it('leaves a page the owner has already edited alone', async () => {
    await prisma.infoPage.update({
      where: { slug: 'accessibility' },
      data: { bodyHtml: '<p>הנוסח של הבעלים</p>', interim: false },
    });
    expect(await prisma.$executeRawUnsafe(MIGRATION)).toBe(0);
    expect((await row()).bodyHtml).toBe('<p>הנוסח של הבעלים</p>');
  });
});
