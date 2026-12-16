/**
 * The demo catalog (decision 114, spec §4): everything `demo-catalog load` adds and `remove` takes away again.
 */
import type { DemoData, DemoProduct } from '../demo-types.js';
import { PRODUCTS } from '../../seed/seed-data.js';
import { DEMO_ATTRIBUTE_VALUES, DEMO_CATEGORIES } from './categories.js';
import { DEMO_BANNERS, DEMO_VIDEOS, DEMO_HOME, DEMO_LANDING } from './content.js';
import { DEMO_CROSS_LINKS } from './cross-links.js';
import { DEMO_HEADERS } from './headers.js';
import { ACCESSORY_PRODUCTS } from './products-accessories.js';
import { BEDROOM_PRODUCTS } from './products-bedroom.js';
import { DINING_PRODUCTS } from './products-dining.js';
import { KIDS_PRODUCTS } from './products-kids.js';
import { OFFICE_PRODUCTS } from './products-office.js';
import { DEMO_PROMOTIONS } from './promotions.js';
import { DEMO_ROOMS } from './rooms.js';

export { DEMO_TRAILING_SEED_CATEGORIES } from './category-order.js';
export { BEDROOM_SALE_SLUGS } from './content.js';
export { BEDROOM_SALE_CATEGORIES, BEDROOM_SALE_NAME } from './promotions.js';
export { CARE, DEMO_PROMO_PREFIX, DEMO_SKU_PREFIX, demoVariantSkus, photoIds } from './helpers.js';

const products: DemoProduct[] = [
  ...BEDROOM_PRODUCTS,
  ...DINING_PRODUCTS,
  ...OFFICE_PRODUCTS,
  ...KIDS_PRODUCTS,
  ...ACCESSORY_PRODUCTS,
];

export const DEMO: DemoData = {
  rooms: DEMO_ROOMS,
  categories: DEMO_CATEGORIES,
  newAttributeValues: DEMO_ATTRIBUTE_VALUES,
  products,
  crossLinks: DEMO_CROSS_LINKS,
  // The 27 dev-seed living-room products: a clean photo and two room photos in place of the SVG placeholder (spec §4.5).
  seedPhotos: Object.fromEntries(PRODUCTS.map((p) => [p.slug, [`${p.slug}-clean`, `${p.slug}-1`, `${p.slug}-2`]])),
  // Two living-room favourites next to the eight new bestsellers (D2: about ten across the rooms).
  seedBestsellers: ['alba-corner-sofa', 'luna-armchair'],
  promotions: DEMO_PROMOTIONS,
  banners: DEMO_BANNERS,
  videos: DEMO_VIDEOS,
  home: DEMO_HOME,
  landing: DEMO_LANDING,
  headers: DEMO_HEADERS,
};
