import type { DemoBanner, DemoHome, DemoLanding } from '../demo-types.js';
import { DEMO_PROMO_PREFIX } from './helpers.js';
import { BEDROOM_PRODUCTS } from './products-bedroom.js';
import { BEDROOM_SALE_CATEGORIES, BEDROOM_SALE_NAME } from './promotions.js';

/** Every product of the bedroom sale (the categories of the `sale_price` promotion). */
export const BEDROOM_SALE_SLUGS = BEDROOM_PRODUCTS.filter((p) => BEDROOM_SALE_CATEGORIES.includes(p.category)).map(
  (p) => p.slug,
);

/**
 * Spec §4.4 and D3: the hero (desktop + mobile photo), the bedroom-sale banner that rotates with it, and three room
 * banners (dining with its text on the photo). Photo ids follow `banner-<key>` (+ `banner-hero-mobile`).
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
    nameHe: `${DEMO_PROMO_PREFIX} באנר מבצע חדר שינה`,
    headlineHe: 'מבצע חדר שינה',
    sublineHe: '15% הנחה על מיטות, שידות לילה, קומודות, ארונות ומראות',
    ctaLabelHe: 'למבצע',
    linkUrl: '/collection/bedroom-sale',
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
    overlay: 'light',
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

/**
 * Spec §4.4 and the D3 order: the category strip, the hero carousel, the sale row, a wide banner, best sellers, the
 * room cards, two room banners, the newest, furniture types and the newsletter (the previous rows come back on
 * `remove`).
 */
export const DEMO_HOME: DemoHome = {
  sections: [
    { kind: 'category_strip', categorySlugs: [], newTile: true, saleTile: true },
    { kind: 'hero', bannerKeys: ['hero', 'bedroom'] },
    {
      kind: 'products',
      titleHe: 'מבצע חדר שינה',
      count: 8,
      layout: 'row',
      source: { kind: 'promotion', promotionName: BEDROOM_SALE_NAME },
    },
    { kind: 'banner_pair', bannerKeys: ['dining'] },
    { kind: 'products', titleHe: 'הנמכרים ביותר', count: 8, layout: 'row', source: { kind: 'bestsellers' } },
    { kind: 'room_cards', titleHe: 'קנייה לפי חדר' },
    { kind: 'banner_pair', bannerKeys: ['office', 'kids'] },
    { kind: 'products', titleHe: 'חדש באתר', count: 8, layout: 'row', source: { kind: 'newest' } },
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
    { kind: 'newsletter' },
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
  source: { kind: 'promotion', promotionName: BEDROOM_SALE_NAME },
  status: 'published',
  startsInDays: 0,
  endsInDays: 60,
  endedLinkUrl: '/room/bedroom',
  metaDescriptionHe: 'מבצע חדר שינה: 15% הנחה על מיטות, שידות לילה, קומודות, ארונות ומראות.',
  noindex: true,
};
