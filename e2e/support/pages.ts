import type { Page } from '@playwright/test';

/** Written by the global setup to `e2e/.auth/fixtures.json`: generated test data the pages need. */
export interface Fixtures {
  productSlug: string;
  productId: number;
  /** An orderable variant of the product (the cart and checkout pages put one in the cart). */
  variantId: number;
  /** The model name, searched on the search page. */
  modelName: string;
  categorySlug: string;
  /** The first facet of the category as a storefront query, e.g. `color=beige`. */
  categoryQuery: string;
  roomSlug: string;
  /** null on staging without a live landing page (the landing page is then skipped). */
  landingSlug: string | null;
  infoSlug: string;
  /** A paid guest order and its link token (the confirmation page, the admin order view); null on staging. */
  orderNumber: number | null;
  orderToken: string | null;
  /** A pending sandbox payment of a second order (the sandbox payment page); null on staging. */
  sandboxTransactionId: string | null;
}

export interface A11yPage {
  /** `store.<page>` or `admin.<page>`, as in `page-ids.mjs` and the allow-list. */
  id: string;
  app: 'store' | 'admin';
  path: string | ((f: Fixtures) => string);
  /** Signed in as the setup's customer (storefront) or not signed in at all (admin login). Default: guest / admin. */
  auth?: 'customer' | 'none';
  /** Needs data the global setup creates (an order, a cart item, a customer): skipped on staging. */
  needsData?: boolean;
  /** Runs in the page's own browser context before it is opened (e.g. puts a product in the cart). */
  setup?: (page: Page, f: Fixtures) => Promise<void>;
}

/** Puts the fixture variant in this browser's cart, through the API like the product page does. */
async function addToCart(page: Page, f: Fixtures): Promise<void> {
  // page.request shares the page's cookies (hg_cart) and resolves against the storefront baseURL.
  const res = await page.request.post('/api/cart/items', {
    data: { variantId: f.variantId, quantity: 1 },
    headers: { Origin: storeOrigin() },
  });
  if (!res.ok()) throw new Error(`cart setup: POST /api/cart/items answered ${res.status()}`);
}

export const storeOrigin = () => new URL(process.env.BASE_URL || 'http://localhost:4200').origin;
export const adminOrigin = () => new URL(process.env.ADMIN_URL || 'http://localhost:4300').origin;

export const PAGES: A11yPage[] = [
  // ---------- Storefront ----------
  { id: 'store.home', app: 'store', path: '/' },
  { id: 'store.room', app: 'store', path: (f) => `/room/${f.roomSlug}` },
  { id: 'store.category-filtered', app: 'store', path: (f) => `/category/${f.categorySlug}?${f.categoryQuery}` },
  { id: 'store.search', app: 'store', path: (f) => `/search?q=${encodeURIComponent(f.modelName)}` },
  { id: 'store.product', app: 'store', path: (f) => `/product/${f.productSlug}` },
  { id: 'store.cart', app: 'store', path: '/cart', setup: addToCart, needsData: true },
  { id: 'store.checkout', app: 'store', path: '/checkout', setup: addToCart, needsData: true },
  {
    id: 'store.sandbox-pay',
    app: 'store',
    path: (f) => `/pay/sandbox/${f.sandboxTransactionId}`,
    needsData: true,
  },
  {
    id: 'store.confirmation',
    app: 'store',
    path: (f) => `/order/${f.orderNumber}?t=${encodeURIComponent(f.orderToken ?? '')}`,
    needsData: true,
  },
  { id: 'store.sign-up', app: 'store', path: '/account/sign-up' },
  { id: 'store.sign-in', app: 'store', path: '/account' },
  { id: 'store.account', app: 'store', path: '/account/orders', auth: 'customer', needsData: true },
  { id: 'store.order-status', app: 'store', path: '/order-status' },
  { id: 'store.returns', app: 'store', path: '/returns' },
  { id: 'store.contact', app: 'store', path: '/contact' },
  { id: 'store.newsletter-confirm', app: 'store', path: '/newsletter/confirm' },
  { id: 'store.landing', app: 'store', path: (f) => `/collection/${f.landingSlug}` },
  { id: 'store.info', app: 'store', path: (f) => `/info/${f.infoSlug}` },
  { id: 'store.faq', app: 'store', path: '/faq' },
  { id: 'store.not-found', app: 'store', path: '/a11y-no-such-page' },

  // ---------- Admin ----------
  { id: 'admin.login', app: 'admin', path: '/login', auth: 'none' },
  { id: 'admin.dashboard', app: 'admin', path: '/' },
  { id: 'admin.products', app: 'admin', path: '/catalog/products' },
  { id: 'admin.product-form', app: 'admin', path: (f) => `/catalog/products/${f.productId}` },
  { id: 'admin.orders', app: 'admin', path: '/orders' },
  { id: 'admin.order-view', app: 'admin', path: (f) => `/orders/${f.orderNumber}` },
  { id: 'admin.store-sale', app: 'admin', path: '/store-sale' },
  { id: 'admin.content-site', app: 'admin', path: '/content/site' },
  { id: 'admin.content-pages', app: 'admin', path: '/content/pages' },
  { id: 'admin.content-home', app: 'admin', path: '/content/home' },
  { id: 'admin.system', app: 'admin', path: '/system' },
];

export const pathOf = (p: A11yPage, f: Fixtures) => (typeof p.path === 'function' ? p.path(f) : p.path);
