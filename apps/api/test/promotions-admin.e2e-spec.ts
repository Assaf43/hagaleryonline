import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { PERMISSION_TEMPLATES } from '@hg/models';
import type { AdminPromotion, AdminPromotionInput, AuditPage, PromotionCategoryOption } from '@hg/models';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/configure-app.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { PromotionsService } from './../src/promotions/promotions.service.js';
import { resetAdminData, signInOwnerAnd, type AdminBrowser } from './admin-session.js';

const STOREFRONT = 'http://localhost:4200';

// Runs against the e2e test database. Everything this file creates is named "ZZ…" and removed again.
describe('Promotions admin (e2e, ADM-05, spec §6)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let owner: AdminBrowser;
  let editor: AdminBrowser;
  let parentCategory: number;
  let subCategory: number;
  let productId: number;

  const cleanup = async () => {
    await prisma.personalCode.deleteMany({ where: { promotion: { name: { startsWith: 'ZZ' } } } });
    await prisma.customer.deleteMany({ where: { phone: '0509990001' } });
    await prisma.promotion.deleteMany({ where: { name: { startsWith: 'ZZ' } } });
    await prisma.product.deleteMany({ where: { modelName: { startsWith: 'ZZPADMIN' } } });
    await prisma.category.deleteMany({ where: { slug: 'zz-padmin-sub' } });
    await prisma.category.deleteMany({ where: { slug: 'zz-padmin' } });
  };

  const coupon = (over: Partial<AdminPromotionInput> = {}): AdminPromotionInput => ({
    name: 'ZZ קופון חורף',
    kind: 'coupon',
    code: 'ZZWINTER',
    discountType: 'percent',
    value: 10,
    target: 'order',
    targetIds: [],
    minSubtotal: 0,
    startsAt: null,
    endsAt: null,
    usageLimit: 50,
    active: true,
    ...over,
  });
  const automatic = (over: Partial<AdminPromotionInput> = {}): AdminPromotionInput =>
    coupon({ name: 'ZZ מבצע ספות', kind: 'automatic', code: null, usageLimit: null, ...over });
  const template = (over: Partial<AdminPromotionInput> = {}): AdminPromotionInput =>
    automatic({ name: 'ZZ תבנית', kind: 'personal_template', validityDays: 30, ...over });
  const create = async (input: AdminPromotionInput) =>
    (await owner.post('/promotions', input).expect(201)).body as AdminPromotion;
  const audit = async () => ((await owner.get('/audit?entityType=promotion').expect(200)).body as AuditPage).items;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>());
    await app.init();
    prisma = app.get(PrismaService);
    await resetAdminData(prisma);
    await cleanup();
    const parent = await prisma.category.create({ data: { slug: 'zz-padmin', nameHe: 'בדיקת מבצעים באדמין' } });
    const sub = await prisma.category.create({
      data: { slug: 'zz-padmin-sub', nameHe: 'תת בדיקה', parentId: parent.id },
    });
    parentCategory = parent.id;
    subCategory = sub.id;
    const product = await prisma.product.create({
      data: {
        slug: 'zz-padmin-sofa',
        modelName: 'ZZPADMIN',
        nameHe: 'ספת בדיקה',
        categoryId: sub.id,
        variants: {
          create: [
            { sku: 'ZZPADMIN-1', price: 100_000, stock: 5, widthCm: 200, depthCm: 90, heightCm: 80, leadTimeDays: 7 },
          ],
        },
      },
    });
    productId = product.id;
    ({ owner, other: editor } = await signInOwnerAnd(app, 'content_editor'));
  });

  afterAll(async () => {
    await cleanup();
    await resetAdminData(prisma);
    await app.close();
  });

  it('needs promotions.manage, which the manager template has', async () => {
    expect(PERMISSION_TEMPLATES.find((t) => t.code === 'manager')?.permissions).toContain('promotions.manage');
    await editor.get('/promotions').expect(403);
    await editor.get('/promotions/categories').expect(403);
    await editor.post('/promotions', coupon()).expect(403);
    await editor.put('/promotions/1', coupon()).expect(403);
    await editor.post('/promotions/1/deactivate').expect(403);
  });

  it('creates a coupon with a normalized code and audits it', async () => {
    const created = await create(coupon({ code: ' zzWinter‏ ' }));
    expect(created).toMatchObject({
      name: 'ZZ קופון חורף',
      kind: 'coupon',
      code: 'ZZWINTER',
      discountType: 'percent',
      value: 10,
      target: 'order',
      targets: [],
      usageLimit: 50,
      usedCount: 0,
      active: true,
    });
    const entry = (await audit()).find((e) => e.action === 'promotion.create' && e.entityId === String(created.id));
    expect(entry).toMatchObject({ before: null, entityLabel: 'ZZ קופון חורף' });
    expect(entry?.after).toMatchObject({ שם: 'ZZ קופון חורף', סוג: 'קופון', קוד: 'ZZWINTER', הנחה: '10%' });
  });

  it('creates an automatic promotion on categories and products, and lists everything with targets and uses', async () => {
    const start = '2026-12-01T22:00:00.000Z';
    const end = '2026-12-31T21:59:59.999Z';
    const onCategory = await create(
      automatic({
        target: 'categories',
        targetIds: [parentCategory],
        discountType: 'fixed',
        value: 15_000,
        minSubtotal: 200_000,
        startsAt: start,
        endsAt: end,
      }),
    );
    expect(onCategory).toMatchObject({
      code: null,
      usageLimit: null,
      value: 15_000,
      minSubtotal: 200_000,
      startsAt: start,
      endsAt: end,
      targets: [{ id: parentCategory, nameHe: 'בדיקת מבצעים באדמין', modelName: null }],
    });
    const onProduct = await create(automatic({ name: 'ZZ מבצע מוצר', target: 'products', targetIds: [productId] }));
    expect(onProduct.targets).toEqual([
      { id: productId, nameHe: 'ספת בדיקה', modelName: 'ZZPADMIN', active: true, thumbnailUrl: null },
    ]);

    await prisma.promotion.update({ where: { id: onProduct.id }, data: { usedCount: 3 } });
    const list = (await owner.get('/promotions').expect(200)).body as AdminPromotion[];
    const ids = list.map((p) => p.id);
    expect(ids).toEqual(expect.arrayContaining([onCategory.id, onProduct.id]));
    // Newest first.
    expect(ids.indexOf(onProduct.id)).toBeLessThan(ids.indexOf(onCategory.id));
    expect(list.find((p) => p.id === onProduct.id)).toMatchObject({ usedCount: 3, usageLimit: null });

    const one = (await owner.get(`/promotions/${onCategory.id}`).expect(200)).body as AdminPromotion;
    expect(one).toEqual(onCategory);
    await owner.get('/promotions/99999999').expect(404);
  });

  it('lists every category in tree order for the picker', async () => {
    const options = (await owner.get('/promotions/categories').expect(200)).body as PromotionCategoryOption[];
    const parent = options.findIndex((c) => c.id === parentCategory);
    const sub = options.findIndex((c) => c.id === subCategory);
    expect(options[parent]).toEqual({ id: parentCategory, nameHe: 'בדיקת מבצעים באדמין', depth: 0 });
    expect(options[sub]).toEqual({ id: subCategory, nameHe: 'תת בדיקה', depth: 1 });
    expect(sub).toBe(parent + 1);
  });

  it('refuses invalid promotions with the field at fault, and creates nothing', async () => {
    const before = await prisma.promotion.count();
    // A code no other coupon has, so only the field at fault answers.
    const fresh = (over: Partial<AdminPromotionInput> = {}) => coupon({ code: 'ZZFRESH', ...over });
    const cases: [AdminPromotionInput | Record<string, unknown>, string][] = [
      [fresh({ name: '  ' }), 'name'],
      [{ ...fresh(), kind: 'gift' }, 'kind'],
      [fresh({ code: null }), 'code'],
      [fresh({ code: '  ' }), 'code'],
      [fresh({ code: 'SAVE 10' }), 'code'],
      [fresh({ code: 'X'.repeat(65) }), 'code'],
      [automatic({ code: 'ZZAUTO' }), 'code'],
      [automatic({ usageLimit: 10 }), 'usageLimit'],
      [fresh({ usageLimit: 0 }), 'usageLimit'],
      [fresh({ value: 0 }), 'value'],
      [fresh({ value: 101 }), 'value'],
      [fresh({ value: 12.5 }), 'value'],
      [fresh({ discountType: 'fixed', value: 0 }), 'value'],
      [fresh({ minSubtotal: -1 }), 'minSubtotal'],
      [fresh({ target: 'order', targetIds: [parentCategory] }), 'targetIds'],
      [fresh({ target: 'categories', targetIds: [] }), 'targetIds'],
      [fresh({ target: 'categories', targetIds: [99_999_999] }), 'targetIds'],
      [fresh({ target: 'products', targetIds: [99_999_999] }), 'targetIds'],
      [fresh({ target: 'products', targetIds: [productId, productId] }), 'targetIds'],
      [fresh({ startsAt: 'tomorrow' }), 'startsAt'],
      // Real calendar times between 2000 and 2100 only.
      [fresh({ startsAt: '2026-02-31T10:00:00.000Z' }), 'startsAt'],
      [fresh({ startsAt: '2026-12-01T24:00:00.000Z' }), 'startsAt'],
      [fresh({ endsAt: '0000-01-01T00:00:00.000Z' }), 'endsAt'],
      [fresh({ endsAt: '1999-12-31T23:00:00.000Z' }), 'endsAt'],
      [fresh({ endsAt: '2101-01-01T00:00:00+02:00' }), 'endsAt'],
      // Fixed amounts and minimums in whole shekels.
      [fresh({ discountType: 'fixed', value: 15_050 }), 'value'],
      [fresh({ minSubtotal: 200_050 }), 'minSubtotal'],
      [fresh({ startsAt: '2026-12-02T00:00:00.000Z', endsAt: '2026-12-01T00:00:00.000Z' }), 'endsAt'],
      [fresh({ startsAt: '2026-12-01T00:00:00.000Z', endsAt: '2026-12-01T00:00:00.000Z' }), 'endsAt'],
      [{ ...fresh(), active: 'yes' }, 'active'],
    ];
    for (const [body, field] of cases) {
      const res = await owner.post('/promotions', body);
      expect({ status: res.status, body: res.body as unknown }, JSON.stringify(body)).toMatchObject({
        status: 400,
        body: { code: 'invalid', field },
      });
    }
    expect(await prisma.promotion.count()).toBe(before);
  });

  it('refuses a code another coupon has (409), in any case', async () => {
    const first = await create(coupon({ name: 'ZZ קופון א', code: 'ZZUNIQUE' }));
    const res = await owner.post('/promotions', coupon({ name: 'ZZ קופון ב', code: 'zzunique' })).expect(409);
    expect(res.body).toMatchObject({ code: 'duplicate', field: 'code', value: 'ZZUNIQUE' });
    const second = await create(coupon({ name: 'ZZ קופון ב', code: 'ZZOTHER' }));
    await owner.put(`/promotions/${second.id}`, coupon({ name: 'ZZ קופון ב', code: 'ZZUNIQUE' })).expect(409);
    // Saving a coupon with its own code is fine.
    await owner.put(`/promotions/${first.id}`, coupon({ name: 'ZZ קופון א', code: 'ZZUNIQUE' })).expect(200);
  });

  it('two creates of the same new code at once: one is saved, the other gets 409', async () => {
    const [a, b] = await Promise.all([
      owner.post('/promotions', coupon({ name: 'ZZ מרוץ א', code: 'ZZRACE' })),
      owner.post('/promotions', coupon({ name: 'ZZ מרוץ ב', code: 'ZZRACE' })),
    ]);
    expect([a.status, b.status].sort((x, y) => x - y)).toEqual([201, 409]);
    expect((a.status === 409 ? a : b).body).toMatchObject({ code: 'duplicate', field: 'code', value: 'ZZRACE' });
    expect(await prisma.promotion.count({ where: { code: 'ZZRACE' } })).toBe(1);
  });

  it('edits a promotion and audits only what changed', async () => {
    const created = await create(coupon({ name: 'ZZ לעריכה', code: 'ZZEDIT' }));
    const saved = (
      await owner
        .put(
          `/promotions/${created.id}`,
          coupon({ name: 'ZZ לעריכה', code: 'ZZEDIT', discountType: 'fixed', value: 25_000, usageLimit: null }),
        )
        .expect(200)
    ).body as AdminPromotion;
    expect(saved).toMatchObject({ id: created.id, discountType: 'fixed', value: 25_000, usageLimit: null });
    const entry = (await audit()).find((e) => e.action === 'promotion.update' && e.entityId === String(created.id));
    expect(entry?.before).toEqual({ הנחה: '10%', 'מגבלת שימוש': '50' });
    expect(entry?.after).toEqual({ הנחה: '₪250', 'מגבלת שימוש': 'ללא הגבלה' });
    await owner.put('/promotions/99999999', coupon({ code: 'ZZNOWHERE' })).expect(404);
  });

  it('round-trips membersOnly and appliesToMemberPrices, audited; missing keeps them on edit', async () => {
    const plain = await create(coupon({ name: 'ZZ ללא מועדון', code: 'ZZCLUB0' }));
    expect(plain).toMatchObject({ membersOnly: false, appliesToMemberPrices: false });
    const club = await create(
      coupon({ name: 'ZZ מועדון', code: 'ZZCLUB1', membersOnly: true, appliesToMemberPrices: true }),
    );
    expect(club).toMatchObject({ membersOnly: true, appliesToMemberPrices: true });
    const row = await prisma.promotion.findUniqueOrThrow({ where: { id: club.id } });
    expect(row).toMatchObject({ membersOnly: true, appliesToMemberPrices: true });
    const made = (await audit()).find((e) => e.action === 'promotion.create' && e.entityId === String(club.id));
    expect(made?.after).toMatchObject({ 'חברי מועדון בלבד': 'כן', 'חל גם על מחירי מועדון': 'כן' });

    const off = (
      await owner
        .put(
          `/promotions/${club.id}`,
          coupon({ name: 'ZZ מועדון', code: 'ZZCLUB1', membersOnly: false, appliesToMemberPrices: true }),
        )
        .expect(200)
    ).body as AdminPromotion;
    expect(off).toMatchObject({ membersOnly: false, appliesToMemberPrices: true });
    const entry = (await audit()).find((e) => e.action === 'promotion.update' && e.entityId === String(club.id));
    expect(entry?.before).toEqual({ 'חברי מועדון בלבד': 'כן' });
    expect(entry?.after).toEqual({ 'חברי מועדון בלבד': 'לא' });

    // An edit without the keys (an older form) keeps them.
    const kept = (
      await owner.put(`/promotions/${club.id}`, coupon({ name: 'ZZ מועדון', code: 'ZZCLUB1', value: 12 })).expect(200)
    ).body as AdminPromotion;
    expect(kept).toMatchObject({ value: 12, membersOnly: false, appliesToMemberPrices: true });

    const bad = await owner.post('/promotions', { ...coupon({ code: 'ZZCLUB2' }), membersOnly: 'yes' }).expect(400);
    expect(bad.body).toMatchObject({ code: 'invalid', field: 'membersOnly' });
    await owner.post('/promotions', { ...coupon({ code: 'ZZCLUB3' }), appliesToMemberPrices: 1 }).expect(400);

    // A welcome template may also be members-only (harmless: its codes are for signed-in customers anyway).
    const welcome = await create(template({ name: 'ZZ הטבה מועדון', isWelcome: true, membersOnly: true }));
    expect(welcome).toMatchObject({ isWelcome: true, membersOnly: true });
  });

  it('sale_price: refuses what does not fit a sale, creates a valid one audited, and saleRules reads it', async () => {
    const sale = (over: Partial<AdminPromotionInput> = {}): AdminPromotionInput =>
      automatic({
        name: 'ZZ מחיר מבצע',
        kind: 'sale_price',
        value: 25,
        target: 'categories',
        targetIds: [parentCategory],
        ...over,
      });
    const bad: [Partial<AdminPromotionInput>, string][] = [
      [{ code: 'ZZSALE' }, 'code'],
      [{ usageLimit: 5 }, 'usageLimit'],
      [{ minSubtotal: 10_000 }, 'minSubtotal'],
      [{ membersOnly: true }, 'membersOnly'],
      [{ isWelcome: true }, 'isWelcome'],
      [{ discountType: 'fixed', value: 1_000 }, 'discountType'],
      [{ target: 'order', targetIds: [] }, 'target'],
      [{ value: 91 }, 'value'],
    ];
    const before = await prisma.promotion.count();
    for (const [over, field] of bad) {
      const res = await owner.post('/promotions', sale(over));
      expect({ status: res.status, body: res.body as unknown }, field).toMatchObject({
        status: 400,
        body: { code: 'invalid', field },
      });
    }
    expect(await prisma.promotion.count()).toBe(before);

    const made = await create(sale());
    expect(made).toMatchObject({ kind: 'sale_price', value: 25, appliesToSalePrices: true, code: null });
    const entry = (await audit()).find((e) => e.action === 'promotion.create' && e.entityId === String(made.id));
    expect(entry?.after).toMatchObject({ סוג: 'מחיר מבצע' });

    const promotions = app.get(PromotionsService);
    const rules = await promotions.saleRules();
    expect(rules.find((r) => r.id === made.id)).toMatchObject({
      percent: 25,
      target: 'categories',
      targetIds: [parentCategory],
    });
    // An edit clears the cache too: the new percent is read at once (the rows are cached for 60 s).
    await owner.put(`/promotions/${made.id}`, sale({ value: 40 })).expect(200);
    expect((await promotions.saleRules()).find((r) => r.id === made.id)).toMatchObject({ percent: 40 });
    // The kind is fixed both ways: a sale price never becomes an order discount, nor an order discount a sale price.
    const toAutomatic = await owner.put(`/promotions/${made.id}`, automatic({ name: 'ZZ מחיר מבצע' })).expect(400);
    expect(toAutomatic.body).toMatchObject({ code: 'invalid', field: 'kind' });
    const plain = await create(automatic({ name: 'ZZ אוטומטי לפני מבצע' }));
    const toSale = await owner.put(`/promotions/${plain.id}`, sale()).expect(400);
    expect(toSale.body).toMatchObject({ code: 'invalid', field: 'kind' });
    expect((await prisma.promotion.findUniqueOrThrow({ where: { id: plain.id } })).kind).toBe('AUTOMATIC');
    // A save clears the cache: deactivating removes the rule at once.
    await owner.post(`/promotions/${made.id}/deactivate`).expect(200);
    expect((await promotions.saleRules()).some((r) => r.id === made.id)).toBe(false);
    // A sale_price row is never an automatic-promotion candidate.
    expect((await promotions.automatic(prisma)).some((r) => r.id === made.id)).toBe(false);
  });

  it('round-trips appliesToSalePrices on coupon, automatic and template: default true, missing keeps it', async () => {
    const a = await create(coupon({ name: 'ZZ מחיר מבצע 1', code: 'ZZSP1' }));
    expect(a.appliesToSalePrices).toBe(true);
    const b = await create(automatic({ name: 'ZZ מחיר מבצע 2', appliesToSalePrices: false }));
    expect(b.appliesToSalePrices).toBe(false);
    const c = await create(template({ name: 'ZZ מחיר מבצע 3', appliesToSalePrices: false }));
    expect(c.appliesToSalePrices).toBe(false);
    const row = await prisma.promotion.findUniqueOrThrow({ where: { id: b.id } });
    expect(row.appliesToSalePrices).toBe(false);
    const made = (await audit()).find((e) => e.action === 'promotion.create' && e.entityId === String(b.id));
    expect(made?.after).toMatchObject({ 'חל גם על מוצרים במחיר מבצע': 'לא' });
    const kept = (await owner.put(`/promotions/${b.id}`, automatic({ name: 'ZZ מחיר מבצע 2', value: 12 })).expect(200))
      .body as AdminPromotion;
    expect(kept).toMatchObject({ value: 12, appliesToSalePrices: false });
    const flipped = (
      await owner
        .put(`/promotions/${b.id}`, automatic({ name: 'ZZ מחיר מבצע 2', appliesToSalePrices: true }))
        .expect(200)
    ).body as AdminPromotion;
    expect(flipped.appliesToSalePrices).toBe(true);
    await owner.post('/promotions', { ...coupon({ code: 'ZZSP9' }), appliesToSalePrices: 1 }).expect(400);
  });

  it('deactivates (no delete), audits it, and the coupon stops applying', async () => {
    const created = await create(coupon({ name: 'ZZ להשבתה', code: 'ZZOFF' }));
    const off = (await owner.post(`/promotions/${created.id}/deactivate`).expect(200)).body as AdminPromotion;
    expect(off.active).toBe(false);
    await owner.delete(`/promotions/${created.id}`).expect(404);
    expect(await prisma.promotion.count({ where: { id: created.id } })).toBe(1);
    const entry = (await audit()).find((e) => e.action === 'promotion.deactivate' && e.entityId === String(created.id));
    expect(entry).toMatchObject({ before: { פעיל: 'כן' }, after: { פעיל: 'לא' } });
    await owner.post('/promotions/99999999/deactivate').expect(404);

    const res = await request(app.getHttpServer() as App)
      .post('/api/cart/coupon')
      .set('Origin', STOREFRONT)
      .send({ code: 'zzoff' })
      .expect(400);
    expect(res.body).toMatchObject({ code: 'invalid_coupon', messageHe: 'תוקף הקופון פג' });
  });
  it('personal-code templates: validity days 1–365 required, no code or usage limit, audited (decisions 93–94)', async () => {
    const created = await create(template({ name: 'ZZ תבנית צוות', validityDays: 45 }));
    expect(created).toMatchObject({ kind: 'personal_template', code: null, validityDays: 45, usageLimit: null });
    const entry = (await audit()).find((e) => e.action === 'promotion.create' && e.entityId === String(created.id));
    expect(entry?.after).toMatchObject({ סוג: 'תבנית לקוד אישי', 'תוקף קוד אישי': '45 ימים' });

    for (const validityDays of [undefined, null, 0, 366, 1.5, '30']) {
      const res = await owner.post('/promotions', { ...template(), validityDays }).expect(400);
      expect(res.body, String(validityDays)).toMatchObject({ code: 'invalid', field: 'validityDays' });
    }
    expect((await owner.post('/promotions', { ...automatic(), validityDays: 30 }).expect(400)).body).toMatchObject({
      field: 'validityDays',
    });
    expect((await owner.post('/promotions', template({ code: 'ZZTPL' })).expect(400)).body).toMatchObject({
      field: 'code',
    });
    expect((await owner.post('/promotions', template({ usageLimit: 5 })).expect(400)).body).toMatchObject({
      field: 'usageLimit',
    });
    // Edits keep the kind: a template stays a template, and nothing else becomes one.
    const edited = (
      await owner.put(`/promotions/${created.id}`, template({ name: 'ZZ תבנית צוות', validityDays: 60 })).expect(200)
    ).body as AdminPromotion;
    expect(edited.validityDays).toBe(60);
    expect((await owner.put(`/promotions/${created.id}`, automatic()).expect(400)).body).toMatchObject({
      field: 'kind',
    });
    const plain = await create(automatic({ name: 'ZZ רגיל' }));
    expect((await owner.put(`/promotions/${plain.id}`, template()).expect(400)).body).toMatchObject({ field: 'kind' });
    // A template is never an automatic discount.
    expect((await app.get(PromotionsService).automatic(prisma)).map((r) => r.id)).not.toContain(created.id);
  });

  it('a coupon code never equals a personal code (409)', async () => {
    const tpl = await create(template({ name: 'ZZ תבנית קוד' }));
    const customer = await prisma.customer.create({ data: { fullName: 'ZZ לקוח', phone: '0509990001' } });
    await prisma.personalCode.create({
      data: { code: 'NST-ZZTAKEN2', promotionId: tpl.id, customerId: customer.id, expiresAt: new Date() },
    });
    const res = await owner.post('/promotions', coupon({ name: 'ZZ קופון', code: 'nst-zztaken2' })).expect(409);
    expect(res.body).toMatchObject({ field: 'code' });
  });

  it('the welcome template: templates only; marking one clears it on the others and turns them off, audited', async () => {
    const bad = await owner.post('/promotions', { ...coupon({ code: 'ZZWELCOME' }), isWelcome: true }).expect(400);
    expect(bad.body).toMatchObject({ code: 'invalid', field: 'isWelcome' });
    // No automatic welcome benefit any more (decision 93).
    expect((await owner.post('/promotions', automatic({ isWelcome: true })).expect(400)).body).toMatchObject({
      field: 'isWelcome',
    });
    await owner.post('/promotions', { ...template(), isWelcome: 'yes' }).expect(400);

    const first = await create(template({ name: 'ZZ הטבה א', isWelcome: true }));
    expect(first.isWelcome).toBe(true);
    const plain = await create(template({ name: 'ZZ רגיל' }));
    expect(plain.isWelcome).toBe(false);
    const second = await create(template({ name: 'ZZ הטבה ב', isWelcome: true }));
    expect(second.isWelcome).toBe(true);
    // The old welcome template is turned off too: its unused codes must not lose the first-order rule.
    expect((await owner.get(`/promotions/${first.id}`).expect(200)).body).toMatchObject({
      isWelcome: false,
      active: false,
    });
    const cleared = (await audit()).find((e) => e.action === 'promotion.update' && e.entityId === String(first.id));
    expect(cleared).toMatchObject({
      before: { 'הטבת הצטרפות': 'כן', פעיל: 'כן' },
      after: { 'הטבת הצטרפות': 'לא', פעיל: 'לא' },
    });
    expect((await app.get(PromotionsService).welcomeBenefit())?.labelHe).toBe('ZZ הטבה ב');

    // Editing marks it back (and on again) and clears and turns off the second.
    await owner.put(`/promotions/${first.id}`, template({ name: 'ZZ הטבה א', isWelcome: true })).expect(200);
    const rows = await prisma.promotion.findMany({ where: { isWelcome: true } });
    expect(rows.map((r) => r.id)).toEqual([first.id]);
    expect(rows[0].active).toBe(true);
    expect(await prisma.promotion.findUniqueOrThrow({ where: { id: second.id } })).toMatchObject({
      isWelcome: false,
      active: false,
    });

    // An edit without isWelcome (an older form) keeps the mark; an explicit false removes it and turns it off.
    const { isWelcome: _omit, ...withoutFlag } = template({ name: 'ZZ הטבה א', value: 15 });
    expect(_omit).toBeUndefined();
    const kept = (await owner.put(`/promotions/${first.id}`, withoutFlag).expect(200)).body as AdminPromotion;
    expect(kept).toMatchObject({ value: 15, isWelcome: true });
    const off = (
      await owner.put(`/promotions/${first.id}`, template({ name: 'ZZ הטבה א', isWelcome: false })).expect(200)
    ).body as AdminPromotion;
    expect(off).toMatchObject({ isWelcome: false, active: false });
    const entry = (await audit()).find((e) => e.action === 'promotion.update' && e.entityId === String(first.id));
    expect(entry).toMatchObject({
      before: { 'הטבת הצטרפות': 'כן', פעיל: 'כן' },
      after: { 'הטבת הצטרפות': 'לא', פעיל: 'לא' },
    });

    // Turning it on again afterwards is a separate, deliberate save: it then stays on as a plain template.
    const on = (
      await owner.put(`/promotions/${first.id}`, template({ name: 'ZZ הטבה א', isWelcome: false })).expect(200)
    ).body as AdminPromotion;
    expect(on).toMatchObject({ isWelcome: false, active: true });
  });
});
