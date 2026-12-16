import { vi, type MockInstance } from 'vitest';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { App } from 'supertest/types.js';
import type {
  CartView,
  CheckoutRequest,
  CheckoutResponse,
  OrderView,
  ProductDetail,
  ProductListResponse,
  ShippingQuote,
  StoreCartView,
  StoreOrderCreated,
} from '@hg/models';
import { AppModule } from './../src/app.module.js';
import { hashPassword } from './../src/auth/passwords.js';
import { CacheStore } from './../src/cache/cache-store.js';
import { configureApp } from './../src/configure-app.js';
import { DiscountType, PromotionKind, PromotionTarget, type Prisma } from './../src/generated/prisma/client.js';
import { SMS_PROVIDER, type SmsProvider } from './../src/notifications/notification-provider.js';
import { WriteThrottle } from './../src/orders/write-throttle.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { SALE_CACHE_KEY } from './../src/promotions/promotions.service.js';
import { resetAdminData, signInOwnerAnd, type AdminBrowser } from './admin-session.js';
import { orderLinkToken } from './order-token.js';
import { deleteOrders } from './test-orders.js';
import { uniqueIds } from './unique-ids.js';
import { listenSafe } from './listen-safe.js';
import { CLEAN_PHOTO } from './clean-photo.js';

const ORIGIN = 'http://localhost:4200';
/** תל אביב - יפו: in no zone. */
const LOCALITY = 5000;
const DOMAIN = '@sale-prices.e2e.test';
const PASSWORD = 'correct horse 18';

// D1a (decisions 118, 123, spec §6.1): a live sale price is the line's unit price in the cart, the website checkout,
// the store sale and the order items; a sale that starts or ends while the item is in the cart shows the price notice
// and a checkout at the old total is refused (Review Focus 1); a payment retry re-checks the sale.
describe('Sale prices in the cart, checkout and store sale (e2e, decisions 118, 123)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let seller: AdminBrowser;
  let smsSpy: MockInstance<SmsProvider['sendSms']>;
  /** Top category (the sale's target) and its sub-category where the sofa lives. */
  let top: number;
  /** 5,000 ₪, member price 4,500 ₪, in the sub-category. */
  let sofa: number;
  /** 1,000 ₪ in another top category: never on sale here. */
  let table: number;

  const unique = uniqueIds(8);
  const http = () => request(app.getHttpServer() as App);
  const clearSaleCache = () => app.get(CacheStore).invalidate(SALE_CACHE_KEY);

  const browser = () => {
    const agent = request.agent(app.getHttpServer() as App);
    return {
      agent,
      cart: async () => (await agent.get('/api/cart').expect(200)).body as CartView,
      add: async (variantId: number, quantity: number) =>
        (await agent.post('/api/cart/items').set('Origin', ORIGIN).send({ variantId, quantity }).expect(200))
          .body as CartView,
      apply: (code: string) => agent.post('/api/cart/coupon').set('Origin', ORIGIN).send({ code }),
      signIn: (email: string) =>
        agent.post('/api/account/sign-in').set('Origin', ORIGIN).send({ email, password: PASSWORD }).expect(200),
      /** The total the storefront shows: subtotal − discount + the curbside quote. */
      expectedTotal: async () => {
        const view = (await agent.get('/api/cart').expect(200)).body as CartView;
        return view.subtotal - (view.discount?.amount ?? 0) + (await curbside(agent));
      },
      checkout: (expectedTotal: number) =>
        agent
          .post('/api/checkout')
          .set('Origin', ORIGIN)
          .send({ ...checkoutBody(), expectedTotal }),
    };
  };
  const curbside = async (agent: ReturnType<typeof request.agent>) =>
    (
      (
        await agent
          .post('/api/shipping/quote')
          .set('Origin', ORIGIN)
          .send({ localityId: LOCALITY, floor: 0, hasElevator: true })
          .expect(200)
      ).body as ShippingQuote
    ).methods.find((m) => m.method === 'curbside')!.total;
  const checkoutBody = (): Omit<CheckoutRequest, 'expectedTotal'> => ({
    contact: { fullName: 'ZZ דנה כהן', phone: '050-1234567', email: 'dana@example.test' },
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
  const txOf = (redirectUrl: string) => /\/pay\/sandbox\/([\w-]+)$/.exec(redirectUrl)![1];
  const orderOfTx = async (transactionId: string) =>
    (
      await prisma.payment.findUniqueOrThrow({
        where: { transactionId },
        include: { order: { include: { items: { orderBy: { id: 'asc' } } } } },
      })
    ).order;

  const account = async () => {
    const id = unique();
    return prisma.customer.create({
      data: {
        fullName: 'ZZ דנה לוי',
        phone: `05${id}`,
        email: `user${id}${DOMAIN}`,
        passwordHash: await hashPassword(PASSWORD),
        phoneVerifiedAt: new Date(),
        emailVerifiedAt: new Date(),
      },
    });
  };
  const smsCode = (to: string) => {
    const call = smsSpy.mock.calls.filter(([m]) => m.to === to).at(-1);
    return /(\d{6})/.exec(call![0].text)![1];
  };

  /** A live 20% sale on the sofa's top category (sub-categories included). */
  const sale = async (data: Partial<Prisma.PromotionUncheckedCreateInput> = {}) => {
    const row = await prisma.promotion.create({
      data: {
        name: 'ZZ מחיר מבצע',
        kind: PromotionKind.SALE_PRICE,
        discountType: DiscountType.PERCENT,
        value: 20,
        target: PromotionTarget.CATEGORIES,
        targetIds: [top],
        ...data,
      },
    });
    await clearSaleCache();
    return row;
  };
  const endSale = async (id: number) => {
    await prisma.promotion.update({ where: { id }, data: { endsAt: new Date(Date.now() - 60_000) } });
    await clearSaleCache();
  };

  const cleanData = async () => {
    await deleteOrders(prisma, { OR: [{ contact: { path: ['fullName'], string_starts_with: 'ZZ' } }] });
    await prisma.cart.deleteMany();
    await prisma.promotion.deleteMany({ where: { name: { startsWith: 'ZZ' } } });
    await prisma.customer.deleteMany({ where: { email: { endsWith: DOMAIN } } });
    await clearSaleCache();
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>({ rawBody: true }));
    process.env.API_INTERNAL_URL = await listenSafe(app);
    prisma = app.get(PrismaService);
    smsSpy = vi.spyOn(app.get<SmsProvider>(SMS_PROVIDER), 'sendSms');
    // resetAdminData TRUNCATEs admin_users CASCADE (orders, carts, customers go too): every fixture comes after it.
    await resetAdminData(prisma);
    await cleanData();
    await prisma.category.deleteMany({ where: { slug: { startsWith: 'zz-sale' }, parentId: { not: null } } });
    await prisma.category.deleteMany({ where: { slug: { startsWith: 'zz-sale' } } });
    seller = (await signInOwnerAnd(app, 'store_seller')).other;

    const rate = () => ({ create: { deliveryPrice: 40_000, assemblyPrice: 30_000 } });
    top = (await prisma.category.create({ data: { slug: 'zz-sale', nameHe: 'בדיקת מבצע', shippingRate: rate() } })).id;
    const sub = await prisma.category.create({ data: { slug: 'zz-sale-sofas', nameHe: 'ספות מבצע', parentId: top } });
    const other = await prisma.category.create({
      data: { slug: 'zz-sale-tables', nameHe: 'שולחנות', shippingRate: rate() },
    });
    const size = { widthCm: 200, depthCm: 90, heightCm: 80, leadTimeDays: 7, stock: 100, sortOrder: 0 };
    const made = async (
      slug: string,
      modelName: string,
      categoryId: number,
      variant: Prisma.VariantCreateWithoutProductInput,
    ) =>
      (
        await prisma.product.create({
          data: { ...CLEAN_PHOTO, slug, modelName, nameHe: 'מוצר מבצע', categoryId, variants: { create: [variant] } },
          include: { variants: true },
        })
      ).variants[0].id;
    sofa = await made('zz-sale-sofa', 'ZZSALESOFA', sub.id, {
      sku: 'ZZSALE-SOFA',
      price: 500_000,
      memberPrice: 450_000,
      ...size,
    });
    table = await made('zz-sale-table', 'ZZSALETABLE', other.id, { sku: 'ZZSALE-TABLE', price: 100_000, ...size });
    await app.get(CacheStore).invalidate('catalog:');
  });
  beforeEach(() => {
    const throttle = app.get(WriteThrottle);
    throttle.setLimit('store_otp', 100);
    throttle.setLimit('store_verify', 100);
  });
  afterEach(cleanData);
  afterAll(async () => {
    await cleanData();
    await resetAdminData(prisma);
    await prisma.category.deleteMany({ where: { slug: { startsWith: 'zz-sale' }, parentId: { not: null } } });
    await prisma.category.deleteMany({ where: { slug: { startsWith: 'zz-sale' } } });
    await app.get(CacheStore).invalidate('catalog:');
    await app.close();
  });

  it('the cart line is at the sale price with the regular price struck', async () => {
    const promo = await sale();
    const b = browser();
    await b.add(sofa, 2);
    await b.add(table, 1);
    const view = await b.cart();
    expect(view.notices).toEqual([]);
    expect(view.subtotal).toBe(900_000);
    expect(view.lines.map((l) => [l.variantId, l.unitPrice, l.struckUnitPrice, l.atSalePrice, l.lineTotal])).toEqual([
      [sofa, 400_000, 500_000, true, 800_000],
      [table, 100_000, null, false, 100_000],
    ]);
    // The reference price of the line is the guest price at add: the sale price.
    const items = await prisma.cartItem.findMany({ where: { variantId: sofa } });
    expect(items.map((i) => i.unitPriceAtAdd)).toEqual([400_000]);
    expect(promo.id).toBeGreaterThan(0);
  });

  it('the website checkout stores the sale price, the mark and the sale on the order items', async () => {
    const promo = await sale();
    const b = browser();
    await b.add(sofa, 1);
    await b.add(table, 1);
    const total = await b.expectedTotal();
    const res = await b.checkout(total);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const order = await orderOfTx(txOf((res.body as CheckoutResponse).redirectUrl));
    expect(order).toMatchObject({ subtotal: 500_000, discount: 0, total });
    expect(order.items.map((i) => [i.variantId, i.unitPrice, i.lineTotal, i.atSalePrice, i.salePromotionId])).toEqual([
      [sofa, 400_000, 400_000, true, promo.id],
      [table, 100_000, 100_000, false, null],
    ]);
  });

  it('a member whose member price is above the sale price pays the sale price (decision 123)', async () => {
    const promo = await sale();
    const customer = await account();
    const b = browser();
    await b.signIn(customer.email!);
    await b.add(sofa, 1);
    const view = await b.cart();
    expect(view.lines[0]).toMatchObject({ unitPrice: 400_000, atMemberPrice: false, atSalePrice: true });
    const res = await b.checkout(await b.expectedTotal());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const order = await orderOfTx(txOf((res.body as CheckoutResponse).redirectUrl));
    expect(order.items).toMatchObject([
      { unitPrice: 400_000, atMemberPrice: false, atSalePrice: true, salePromotionId: promo.id },
    ]);
  });

  // Spec §6.1 invariant: for one variant on a live sale, the card, the product page and the cart line show one unit
  // price — for a guest, and for a member whose member price (4,500 ₪) is below the sale price (5%: 4,750 ₪).
  it('card, product page and cart line agree on the unit price for a guest and a member (spec §6.1 invariant)', async () => {
    await sale({ value: 5 });
    const card = async () =>
      ((await http().get('/api/products?category=zz-sale').expect(200)).body as ProductListResponse).items.find(
        (c) => c.slug === 'zz-sale-sofa',
      )!;
    const detail = (await http().get('/api/products/zz-sale-sofa').expect(200)).body as ProductDetail;
    const variant = detail.variants.find((v) => v.id === sofa)!;
    const shown = await card();

    // Guest: the card's price, the product page's sale price and the cart line's unit price are the same.
    expect(shown).toMatchObject({ priceFrom: 475_000, struckFrom: 500_000, discountPercent: 5 });
    expect(variant.salePrice.unitPrice).toBe(shown.priceFrom);
    const guest = browser();
    await guest.add(sofa, 1);
    const guestLine = (await guest.cart()).lines[0];
    expect(guestLine).toMatchObject({ unitPrice: shown.priceFrom, atSalePrice: true, atMemberPrice: false });

    // Member (decision 123): the member price is below the sale price, so the card's member price is the line's price.
    expect(shown.memberPriceFrom).toBe(450_000);
    expect(variant.memberPrice).toBe(450_000);
    const customer = await account();
    const member = browser();
    await member.signIn(customer.email!);
    await member.add(sofa, 1);
    const memberView = await member.cart();
    expect(memberView.pricing).toBe('member');
    expect(memberView.lines[0]).toMatchObject({
      unitPrice: shown.memberPriceFrom,
      atMemberPrice: true,
      atSalePrice: false,
      struckUnitPrice: shown.priceFrom,
    });

    // The member's order is at the member price: not a sale line, no sale promotion on the item.
    const res = await member.checkout(await member.expectedTotal());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const order = await orderOfTx(txOf((res.body as CheckoutResponse).redirectUrl));
    expect(order.items).toMatchObject([
      { unitPrice: 450_000, atMemberPrice: true, atSalePrice: false, salePromotionId: null },
    ]);
  });

  it('coupon entry by a member also checks the member-priced lines (decision 123)', async () => {
    // 5%: sale price 4,750 ₪, member price 4,500 ₪ below it.
    await sale({ value: 5 });
    await prisma.promotion.create({
      data: {
        name: 'ZZ קופון לא על מבצע',
        kind: PromotionKind.COUPON,
        code: 'ZZNOSALE',
        discountType: DiscountType.PERCENT,
        value: 10,
        target: PromotionTarget.ORDER,
        appliesToSalePrices: false,
        appliesToMemberPrices: true,
      },
    });
    // A guest has only a sale line: nothing the coupon applies to.
    const guest = browser();
    await guest.add(sofa, 1);
    expect((await guest.apply('ZZNOSALE').expect(400)).body).toMatchObject({ code: 'invalid_coupon' });

    // A member's sofa is at its member price (not a sale line), where the coupon applies: accepted and applied.
    const customer = await account();
    const member = browser();
    await member.signIn(customer.email!);
    await member.add(sofa, 1);
    const view = (await member.apply('zznosale').expect(200)).body as CartView;
    expect(view.couponCode).toBe('ZZNOSALE');
    expect(view.pricing).toBe('member');
    expect(view.discount?.amount).toBe(45_000);
  });

  it('the store sale is priced at the sale price and its order items say so', async () => {
    const promo = await sale();
    await seller.post('/store-cart').expect(201);
    await seller.post('/store-cart/items', { variantId: table, quantity: 1 }).expect(201);
    const view = (await seller.post('/store-cart/items', { variantId: sofa, quantity: 1 }).expect(201))
      .body as StoreCartView;
    expect(view.subtotal).toBe(500_000);
    expect(view.lines.find((l) => l.variantId === sofa)).toMatchObject({
      unitPrice: 400_000,
      struckUnitPrice: 500_000,
      atSalePrice: true,
    });
    // The confirmed customer is a member whose member price (4,500 ₪) is above the sale price: still the sale price.
    const customer = await account();
    await seller.post('/store-cart/customer/code', { phone: customer.phone, channel: 'sms' }).expect(204);
    const confirmed = (
      await seller
        .post('/store-cart/customer/verify', { phone: customer.phone, channel: 'sms', code: smsCode(customer.phone) })
        .expect(200)
    ).body as StoreCartView;
    expect(confirmed).toMatchObject({ pricing: 'regular', subtotal: 500_000 });
    const body = { address: { ...checkoutBody().address }, method: 'curbside', acceptTerms: true };
    const probe = await seller.post('/store-orders', { ...body, expectedTotal: 0 }).expect(409);
    expect(probe.body).toMatchObject({ code: 'price_changed' });
    const res = await seller.post('/store-orders', { ...body, expectedTotal: probe.body.total as number });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const order = await prisma.order.findUniqueOrThrow({
      where: { number: (res.body as StoreOrderCreated).number },
      include: { items: { orderBy: { id: 'asc' } } },
    });
    expect(order.subtotal).toBe(500_000);
    expect(order.items.map((i) => [i.variantId, i.unitPrice, i.atSalePrice, i.salePromotionId])).toEqual([
      [table, 100_000, false, null],
      [sofa, 400_000, true, promo.id],
    ]);
  });

  it('a sale that ends after the add: price notice, and the old total is refused with price_changed (Review Focus 1)', async () => {
    const promo = await sale();
    const b = browser();
    await b.add(sofa, 1);
    const saleTotal = await b.expectedTotal();
    await endSale(promo.id);
    const view = await b.cart();
    expect(view.lines[0]).toMatchObject({ unitPrice: 500_000, struckUnitPrice: null, atSalePrice: false });
    expect(view.notices).toEqual([expect.objectContaining({ variantId: sofa, kind: 'price_changed' })]);
    // Shown once: the new price is now the line's reference price.
    expect((await b.cart()).notices).toEqual([]);
    const newTotal = await b.expectedTotal();
    expect(newTotal - saleTotal).toBe(100_000);
    const refused = await b.checkout(saleTotal).expect(409);
    expect(refused.body).toEqual({ statusCode: 409, code: 'price_changed', total: newTotal });
    expect(await prisma.order.count({ where: { contact: { path: ['fullName'], string_starts_with: 'ZZ' } } })).toBe(0);
    const res = await b.checkout(newTotal);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const order = await orderOfTx(txOf((res.body as CheckoutResponse).redirectUrl));
    expect(order.items).toMatchObject([{ unitPrice: 500_000, atSalePrice: false, salePromotionId: null }]);
  });

  it('a sale that starts after the add: price notice, and the old total is refused', async () => {
    const b = browser();
    await b.add(sofa, 1);
    const regularTotal = await b.expectedTotal();
    await sale();
    const view = await b.cart();
    expect(view.lines[0]).toMatchObject({ unitPrice: 400_000, struckUnitPrice: 500_000, atSalePrice: true });
    expect(view.notices).toEqual([expect.objectContaining({ variantId: sofa, kind: 'price_changed' })]);
    const refused = await b.checkout(regularTotal).expect(409);
    expect(refused.body).toMatchObject({ code: 'price_changed', total: regularTotal - 100_000 });
  });

  it('a payment retry after the sale ended is refused like an ended promotion', async () => {
    const promo = await sale();
    const b = browser();
    await b.add(sofa, 1);
    const res = await b.checkout(await b.expectedTotal());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const tx = txOf((res.body as CheckoutResponse).redirectUrl);
    await http()
      .post(`/api/payments/sandbox/${tx}/complete`)
      .set('Origin', ORIGIN)
      .send({ outcome: 'failure', installments: 1 })
      .expect(200);
    const { number } = await orderOfTx(tx);
    const token = await orderLinkToken(prisma, number);
    const viewOf = async () => (await http().get(`/api/orders/${number}?t=${token}`).expect(200)).body as OrderView;
    expect((await viewOf()).canRetryPayment).toBe(true);
    await endSale(promo.id);
    expect((await viewOf()).canRetryPayment).toBe(false);
    const retry = await http().post(`/api/orders/${number}/retry-payment?t=${token}`).set('Origin', ORIGIN).expect(409);
    expect(retry.body).toMatchObject({ code: 'promotion_ended' });
  });
});
