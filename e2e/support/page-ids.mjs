/**
 * Every page the a11y run checks, as `<app>.<page>`. `pages.ts` defines each one (path, setup); a spec checks that
 * both lists match, and the allow-list may only name these ids.
 */
export const STORE_PAGE_IDS = [
  'home',
  'room',
  'category-filtered',
  'search',
  'product',
  'cart',
  'checkout',
  'sandbox-pay',
  'confirmation',
  'sign-up',
  'sign-in',
  'account',
  'order-status',
  'returns',
  'contact',
  'newsletter-confirm',
  'landing',
  'info',
  'faq',
  'not-found',
].map((id) => `store.${id}`);

export const ADMIN_PAGE_IDS = [
  'login',
  'dashboard',
  'products',
  'product-form',
  'orders',
  'order-view',
  'store-sale',
  'content-site',
  'content-pages',
  'content-home',
  'system',
].map((id) => `admin.${id}`);

export const PAGE_IDS = [...STORE_PAGE_IDS, ...ADMIN_PAGE_IDS];
