import { randomBytes, randomInt } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { chromium, request, type APIRequestContext, type FullConfig } from '@playwright/test';
import { Secret, TOTP } from 'otpauth';
import { adminInvite } from '../stack/admin-invite.mjs';
import { httpCredentialsFor } from './auth-file.mjs';
import { adminOrigin, storeOrigin, type Fixtures } from './pages';
import { setupErrorMessage, targetOf } from './target.mjs';
import { AUTH_DIR } from './test';

/**
 * The a11y global setup (spec 9d-1, Task 1 Step 7). Every value is generated here; nothing of the owner.
 *
 * A11Y_TARGET=staging (read-only): no sign-in, no writes, no database; the fixtures come from public GET endpoints
 * only (a live landing page from the sitemap, or none) and the pages that need setup data are skipped.
 *
 * Local / CI:
 * (a) admin: accepts A11Y_ADMIN_INVITE, or — without it — gets one from the CLI (e2e/stack/admin-invite.mjs, only for
 *     a DATABASE_URL ending in _a11y); sets a random password, enrols TOTP and saves `admin.json`. With
 *     A11Y_ADMIN_HEADED=1 (local use only) a visible browser opens for a person to sign in instead;
 * (b) customer: signs up through the account API, the codes read from the dev message viewer (mock providers only;
 *     without the viewer no `customer.json` is written and the account page is skipped);
 * (c) data: a published landing page, a paid guest order (confirmation page, admin order view) and a second order
 *     left pending (sandbox payment page); slugs read from the public API; all written to `fixtures.json`.
 */

const STORE = storeOrigin();
const ADMIN = adminOrigin();
/** Tel Aviv - Yafo (CBS 5000): in no remote zone. */
const LOCALITY = 5000;
const LANDING_SLUG = 'a11y-collection';

const secret = () => randomBytes(18).toString('base64url');

async function api(origin: string): Promise<APIRequestContext> {
  return request.newContext({
    baseURL: origin,
    extraHTTPHeaders: { Origin: origin },
    httpCredentials: httpCredentialsFor(origin),
  });
}

type Method = 'get' | 'post';
type Options = Parameters<APIRequestContext['post']>[1];

/** Status of a request; a thrown Playwright error becomes a generic message (no call log, headers or body). */
async function send(ctx: APIRequestContext, method: Method, path: string, options?: Options) {
  try {
    return await ctx[method](path, options);
  } catch {
    throw new Error(setupErrorMessage(method, path, null));
  }
}

/** The JSON answer of a request that must succeed (`status`: the exact status expected, else any 2xx). */
async function call<T>(ctx: APIRequestContext, method: Method, path: string, options?: Options, status?: number) {
  const res = await send(ctx, method, path, options);
  if (status === undefined ? !res.ok() : res.status() !== status) {
    throw new Error(setupErrorMessage(method, path, res.status()));
  }
  if (res.status() === 204) return undefined as T;
  try {
    return (await res.json()) as T;
  } catch {
    throw new Error(`${setupErrorMessage(method, path, res.status())} (not JSON)`);
  }
}

// ---------- (a) admin ----------

async function adminFromInvite(invite: string): Promise<APIRequestContext> {
  const token = new URL(invite).pathname.split('/').pop() ?? '';
  const admin = await api(ADMIN);
  const { email } = await call<{ email: string }>(admin, 'get', `/api/admin/links/${token}`);
  const password = `${secret()}-${secret()}`;
  await call(admin, 'post', `/api/admin/links/${token}`, { data: { password } }, 204);
  await call(admin, 'post', '/api/admin/auth/login', { data: { email, password } });
  const setup = await call<{ secret: string }>(admin, 'post', '/api/admin/auth/2fa/setup');
  const code = new TOTP({ secret: Secret.fromBase32(setup.secret) }).generate();
  await call(admin, 'post', '/api/admin/auth/2fa/enable', { data: { code } });
  await admin.storageState({ path: join(AUTH_DIR, 'admin.json') });
  return admin;
}

/** Local use only: a person signs in in a visible browser; the run continues once the dashboard shows (10 min max). */
async function adminFromOwner(): Promise<APIRequestContext> {
  const browser = await chromium.launch({ headless: false });
  try {
    const context = await browser.newContext({ baseURL: ADMIN, httpCredentials: httpCredentialsFor(ADMIN) });
    const page = await context.newPage();
    await page.goto('/login');
    await page.waitForURL((url) => !/^\/(login|invite|reset-password)/.test(url.pathname), { timeout: 600_000 });
    await page.locator('mat-toolbar').waitFor({ timeout: 60_000 });
    await context.storageState({ path: join(AUTH_DIR, 'admin.json') });
  } finally {
    await browser.close();
  }
  return request.newContext({
    baseURL: ADMIN,
    extraHTTPHeaders: { Origin: ADMIN },
    httpCredentials: httpCredentialsFor(ADMIN),
    storageState: join(AUTH_DIR, 'admin.json'),
  });
}

async function signInAdmin(): Promise<APIRequestContext> {
  if (process.env.A11Y_ADMIN_HEADED === '1') return adminFromOwner();
  const invite =
    process.env.A11Y_ADMIN_INVITE ??
    (process.env.DATABASE_URL ? adminInvite({ databaseUrl: process.env.DATABASE_URL, adminUrl: ADMIN }) : undefined);
  if (invite) return adminFromInvite(invite);
  throw new Error(
    'a11y setup: no admin. Set DATABASE_URL to the a11y database (name ending in _a11y; the setup then gets an ' +
      'invite from the CLI) or A11Y_ADMIN_INVITE to a link from e2e/stack/admin-invite.mjs (see e2e/README.md).',
  );
}

// ---------- (b) customer ----------

interface SentMessage {
  id: string;
  channel: 'email' | 'sms';
  template: string;
  body: string | null;
}

const messages = (admin: APIRequestContext) => call<SentMessage[]>(admin, 'get', '/api/admin/dev/messages');

/** The newest one-time code sent on the channel that was not in the viewer before the sign-up (`seen`). */
async function codeOf(admin: APIRequestContext, channel: SentMessage['channel'], seen: Set<string>): Promise<string> {
  const sent = (await messages(admin)).find((m) => m.channel === channel && m.template === 'otp' && !seen.has(m.id));
  const code = sent?.body ? /(\d{6})/.exec(sent.body)?.[1] : undefined;
  if (!code) throw new Error(`a11y setup: no ${channel} sign-up code in the dev message viewer`);
  return code;
}

async function signUpCustomer(admin: APIRequestContext): Promise<boolean> {
  const viewer = await send(admin, 'get', '/api/admin/dev/messages');
  if (viewer.status() === 404) {
    console.warn('a11y setup: no dev message viewer (not mock providers, or behind Caddy): no customer page');
    return false;
  }
  const customer = await api(STORE);
  const id = `${Date.now()}${randomInt(100)}`.slice(-8);
  const details = {
    fullName: 'בודקת נגישות',
    phone: `05${id}`,
    email: `a11y-${id}@example.test`,
    password: `${secret()}-${secret()}`,
    marketingConsent: false,
  };
  const seen = new Set((await messages(admin)).map((m) => m.id));
  await call(customer, 'post', '/api/account/sign-up', { data: details });
  const first = await call<{ signUpToken: string }>(customer, 'post', '/api/account/otp/verify', {
    data: { target: details.phone, code: await codeOf(admin, 'sms', seen), purpose: 'sign_up' },
  });
  const second = await call<{ signUpToken: string }>(customer, 'post', '/api/account/otp/verify', {
    data: {
      target: details.email,
      code: await codeOf(admin, 'email', seen),
      purpose: 'sign_up',
      signUpToken: first.signUpToken,
    },
  });
  await call(customer, 'post', '/api/account/sign-up', { data: { ...details, signUpToken: second.signUpToken } });
  await customer.storageState({ path: join(AUTH_DIR, 'customer.json') });
  await customer.dispose();
  return true;
}

// ---------- (c) data ----------

interface Card {
  id: number;
  slug: string;
  modelName: string;
}
interface Listing {
  items: Card[];
  total: number;
  facets: { code: string; values: { code: string; count: number }[] }[];
}
interface CategoryNode {
  slug: string;
  children: CategoryNode[];
}

/**
 * The first category with a filter and an orderable product. A made-to-order variant is preferred: it has no stock
 * count, so the setup's orders and the cart pages' reservations never run it out across runs.
 */
async function catalog(store: APIRequestContext) {
  const categories = await call<CategoryNode[]>(store, 'get', '/api/categories');
  let fallback: Awaited<ReturnType<typeof pick>> | undefined;
  async function pick(category: string, query: string, card: Card) {
    const detail = await call<{ variants: { id: number; fulfillment: string; inStock: boolean }[] }>(
      store,
      'get',
      `/api/products/${card.slug}`,
    );
    const variant =
      detail.variants.find((v) => v.fulfillment === 'made_to_order') ??
      detail.variants.find((v) => v.inStock && v.fulfillment !== 'out_of_stock');
    if (!variant) return undefined;
    return {
      madeToOrder: variant.fulfillment === 'made_to_order',
      fixtures: {
        categorySlug: category,
        categoryQuery: query,
        productSlug: card.slug,
        productId: card.id,
        modelName: card.modelName,
        variantId: variant.id,
      },
    };
  }
  for (const category of categories) {
    const listing = await call<Listing>(store, 'get', `/api/products?category=${category.slug}`);
    const facet = listing.facets.find((f) => f.values.some((v) => v.count > 0));
    const value = facet?.values.find((v) => v.count > 0);
    if (listing.total === 0 || !facet || !value) continue;
    for (const card of listing.items) {
      const found = await pick(category.slug, `${facet.code}=${value.code}`, card);
      if (found?.madeToOrder) return found.fixtures;
      fallback ??= found;
    }
  }
  if (fallback) return fallback.fixtures;
  throw new Error('a11y setup: no category with an orderable product and a filter');
}

/** A plain gray PNG (content images need a 1200 px side): written by hand, no image package. */
function grayPng(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.writeUInt8(8, 8); // bit depth
  header.writeUInt8(0, 9); // grayscale
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width, 0xc8)]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function landingPage(admin: APIRequestContext, productId: number): Promise<string> {
  const pages = await call<{ slug: string }[]>(admin, 'get', '/api/admin/content/landing');
  if (pages.some((p) => p.slug === LANDING_SLUG)) return LANDING_SLUG;
  const image = await call<{ id: number }>(admin, 'post', '/api/admin/content/images', {
    multipart: { file: { name: 'a11y.png', mimeType: 'image/png', buffer: grayPng(1600, 900) } },
  });
  await call(admin, 'post', '/api/admin/content/landing', {
    data: {
      slug: LANDING_SLUG,
      titleHe: 'קולקציית בדיקה',
      sublineHe: 'עמוד לבדיקות נגישות',
      introHtml: '<p>מבחר מוצרים לבדיקה</p>',
      outroHtml: null,
      imageId: image.id,
      mobileImageId: null,
      altHe: 'רקע אפור',
      source: { kind: 'manual', productIds: [productId] },
      status: 'published',
      startsAt: null,
      endsAt: null,
      endedLinkUrl: null,
      metaDescriptionHe: null,
      noindex: true,
    },
  });
  return LANDING_SLUG;
}

/** A guest order of one unit; returns the sandbox transaction id of its payment. */
async function placeOrder(variantId: number): Promise<string> {
  const guest = await api(STORE);
  await call(guest, 'post', '/api/cart/items', { data: { variantId, quantity: 1 } });
  const cart = await call<{ subtotal: number; discount: { amount: number } | null }>(guest, 'get', '/api/cart');
  const address = {
    localityId: LOCALITY,
    street: 'הרצל',
    houseNumber: '12',
    apartment: '4',
    floor: 1,
    hasElevator: true,
    notes: null,
  };
  const quote = await call<{ methods: { method: string; total: number }[] }>(guest, 'post', '/api/shipping/quote', {
    data: { localityId: LOCALITY, floor: address.floor, hasElevator: address.hasElevator },
  });
  const option = quote.methods[0];
  if (!option) throw new Error('a11y setup: no shipping method');
  const placed = await call<{ redirectUrl: string }>(guest, 'post', '/api/checkout', {
    data: {
      contact: { fullName: 'בודק נגישות', phone: '050-1234567', email: 'a11y-order@example.test' },
      address,
      method: option.method,
      acceptTerms: true,
      expectedTotal: cart.subtotal - (cart.discount?.amount ?? 0) + option.total,
    },
  });
  await guest.dispose();
  return new URL(placed.redirectUrl).pathname.split('/').pop() ?? '';
}

/** Staging (read-only): a live landing page from the public sitemap, or null (the landing page is then skipped). */
async function liveLanding(store: APIRequestContext): Promise<string | null> {
  const sitemap = await call<{ landingPages: { slug: string }[] }>(store, 'get', '/api/seo/sitemap');
  return sitemap.landingPages[0]?.slug ?? null;
}

async function stagingSetup(): Promise<void> {
  const store = await api(STORE);
  const fixtures: Fixtures = {
    ...(await catalog(store)),
    roomSlug: await firstRoom(store),
    landingSlug: await liveLanding(store),
    infoSlug: 'terms',
    orderNumber: null,
    orderToken: null,
    sandboxTransactionId: null,
  };
  writeFileSync(join(AUTH_DIR, 'fixtures.json'), JSON.stringify(fixtures, null, 2));
  await store.dispose();
}

async function firstRoom(store: APIRequestContext): Promise<string> {
  const rooms = await call<{ slug: string }[]>(store, 'get', '/api/rooms');
  if (!rooms[0]) throw new Error('a11y setup: no room');
  return rooms[0].slug;
}

export default async function globalSetup(_config: FullConfig): Promise<void> {
  mkdirSync(AUTH_DIR, { recursive: true });
  if (targetOf(process.env) === 'staging') return stagingSetup();

  const admin = await signInAdmin();
  await signUpCustomer(admin);

  const store = await api(STORE);
  const product = await catalog(store);
  const roomSlug = await firstRoom(store);
  const landingSlug = await landingPage(admin, product.productId);

  const paidTx = await placeOrder(product.variantId);
  const paid = await call<{ confirmationUrl: string }>(store, 'post', `/api/payments/sandbox/${paidTx}/complete`, {
    data: { outcome: 'success', installments: 1 },
  });
  const confirmation = new URL(paid.confirmationUrl, STORE);
  const sandboxTransactionId = await placeOrder(product.variantId);

  const fixtures: Fixtures = {
    ...product,
    roomSlug,
    landingSlug,
    infoSlug: 'terms',
    orderNumber: Number(confirmation.pathname.split('/').pop()),
    orderToken: confirmation.searchParams.get('t'),
    sandboxTransactionId,
  };
  writeFileSync(join(AUTH_DIR, 'fixtures.json'), JSON.stringify(fixtures, null, 2));
  await store.dispose();
  await admin.dispose();
}
