import type { DemoBanner, DemoHome, DemoLanding } from '../demo-types.js';
import { DEMO_PROMO_PREFIX } from './helpers.js';
import { BEDROOM_PRODUCTS } from './products-bedroom.js';
import { BEDROOM_SALE_CATEGORIES } from './promotions.js';

/**
 * Every product of the bedroom sale. A `sale_price` promotion is not a product source until D3 (only automatic order
 * discounts are), so the home row and the landing page list the sale products by hand.
 */
export const BEDROOM_SALE_SLUGS = BEDROOM_PRODUCTS.filter((p) => BEDROOM_SALE_CATEGORIES.includes(p.category)).map(
  (p) => p.slug,
);

/** The home row's eight: one or two of each sale category. */
const BEDROOM_SALE_HOME_SLUGS = [
  'solven-upholstered-bed',
  'pilvi-nightstand',
  'varda-six-drawer-dresser',
  'fjella-wardrobe',
  'breska-oak-bed',
  'rova-round-nightstand',
  'merida-fluted-dresser',
  'ovalia-floor-mirror',
];

/**
 * Spec §4.4: one hero (desktop + mobile photo) and four room banners. The alt texts are written for the photos Task 3
 * picks and may be adjusted there. Photo ids follow `banner-<key>` (+ `banner-hero-mobile`).
 */
export const DEMO_BANNERS: DemoBanner[] = [
  {
    key: 'hero',
    nameHe: `${DEMO_PROMO_PREFIX} באנר ראשי`,
    headlineHe: 'כל הבית, חדר אחר חדר',
    sublineHe: 'עכשיו גם חדר שינה, פינת אוכל, חדר עבודה וחדר ילדים.',
    ctaLabelHe: 'לחדר השינה',
    linkUrl: '/room/bedroom',
    altHe: 'חדר שינה בהיר עם מיטה זוגית ומצעים בגוונים טבעיים',
    photo: 'banner-hero',
    mobilePhoto: 'banner-hero-mobile',
  },
  {
    key: 'bedroom',
    nameHe: `${DEMO_PROMO_PREFIX} באנר חדר שינה`,
    headlineHe: 'חדר שינה',
    sublineHe: 'מיטות, שידות לילה, ארונות ומראות',
    ctaLabelHe: 'לחדר השינה',
    linkUrl: '/room/bedroom',
    altHe: 'מיטה זוגית ושידת לילה מעץ בחדר שינה',
    photo: 'banner-bedroom',
  },
  {
    key: 'dining',
    nameHe: `${DEMO_PROMO_PREFIX} באנר פינת אוכל`,
    headlineHe: 'פינת אוכל',
    sublineHe: 'שולחנות וכיסאות לארוחות ארוכות',
    ctaLabelHe: 'לפינת האוכל',
    linkUrl: '/room/dining',
    altHe: 'שולחן אוכל מעץ עם כיסאות ומנורת תלייה',
    photo: 'banner-dining',
  },
  {
    key: 'office',
    nameHe: `${DEMO_PROMO_PREFIX} באנר חדר עבודה`,
    headlineHe: 'חדר עבודה',
    sublineHe: 'שולחנות, כיסאות וספריות לעבודה מהבית',
    ctaLabelHe: 'לחדר העבודה',
    linkUrl: '/room/home-office',
    altHe: 'שולחן עבודה עם כיסא ומדפים ליד חלון',
    photo: 'banner-office',
  },
  {
    key: 'kids',
    nameHe: `${DEMO_PROMO_PREFIX} באנר חדר ילדים`,
    headlineHe: 'חדר ילדים',
    sublineHe: 'מיטות, שולחנות ואחסון שגדלים עם הילדים',
    ctaLabelHe: 'לחדר הילדים',
    linkUrl: '/room/kids',
    altHe: 'חדר ילדים בהיר עם מיטה וכוננית צעצועים',
    photo: 'banner-kids',
  },
];

/** Spec §4.4: the home page order while the demo is loaded (the previous rows come back on `remove`). */
export const DEMO_HOME: DemoHome = {
  sections: [
    { kind: 'hero', bannerKeys: ['hero'] },
    { kind: 'trust' },
    { kind: 'rooms' },
    { kind: 'products', titleHe: 'חדש באתר', count: 8, source: { kind: 'newest' } },
    { kind: 'banner_pair', bannerKeys: ['bedroom', 'dining'] },
    {
      kind: 'products',
      titleHe: 'מבצע חדר שינה',
      count: 8,
      source: { kind: 'manual', productSlugs: BEDROOM_SALE_HOME_SLUGS },
    },
    {
      kind: 'categories',
      titleHe: 'לפי סוג רהיט',
      categorySlugs: [
        'sofas',
        'beds',
        'wardrobes',
        'dining-tables',
        'dining-chairs',
        'desks',
        'office-chairs',
        'kids-beds',
      ],
    },
    { kind: 'banner_pair', bannerKeys: ['office', 'kids'] },
    { kind: 'products', titleHe: 'רבי מכר', count: 8, source: { kind: 'bestsellers' } },
  ],
};

/** Spec §4.4: `/collection/bedroom-sale` on the bedroom sale, its dates, `noindex` (demo). */
export const DEMO_LANDING: DemoLanding = {
  slug: 'bedroom-sale',
  titleHe: 'מבצע חדר שינה',
  sublineHe: '15% הנחה על מיטות, שידות לילה, קומודות, ארונות ומראות',
  introHtml: '<p>כל מה שצריך לחדר שינה רגוע, ב־15% הנחה לזמן מוגבל. המחירים בעמוד כבר כוללים את ההנחה.</p>',
  outroHtml: '<p>אתר הדגמה: המוצרים, המחירים והמבצע אינם אמיתיים. קופון NESTO10 חל גם על מוצרים במחיר מבצע.</p>',
  altHe: 'חדר שינה בגוונים טבעיים עם מיטה זוגית',
  photo: 'landing-bedroom-sale',
  source: { kind: 'manual', productSlugs: BEDROOM_SALE_SLUGS },
  status: 'published',
  startsInDays: 0,
  endsInDays: 60,
  endedLinkUrl: '/room/bedroom',
  metaDescriptionHe: 'מבצע חדר שינה: 15% הנחה על מיטות, שידות לילה, קומודות, ארונות ומראות.',
  noindex: true,
};
