import type { DemoBanner, DemoHome, DemoLanding, DemoVideo } from '../demo-types.js';
import { DEMO_PROMO_PREFIX } from './helpers.js';
import { BEDROOM_PRODUCTS } from './products-bedroom.js';
import { BEDROOM_SALE_CATEGORIES, BEDROOM_SALE_NAME } from './promotions.js';

/** Every product of the bedroom sale (the categories of the `sale_price` promotion). */
export const BEDROOM_SALE_SLUGS = BEDROOM_PRODUCTS.filter((p) => BEDROOM_SALE_CATEGORIES.includes(p.category)).map(
  (p) => p.slug,
);

/** D3 follow-up: the video of the sale hero (Pexels License; the credit is in `CREDITS.md`). */
export const DEMO_VIDEOS: DemoVideo[] = [
  {
    id: 'sale-living-room',
    pageUrl: 'https://www.pexels.com/video/minimalist-living-room-7239172/',
    author: 'Max Vakhtbovych',
    authorUrl: 'https://www.pexels.com/@artbovich/',
    licenseName: 'Pexels License',
    licenseUrl: 'https://www.pexels.com/license/',
    downloadUrl: 'https://videos.pexels.com/video-files/7239172/7239172-hd_1920_1080_25fps.mp4',
    description: 'Slow move through a bright minimalist living room with a grey sofa',
  },
];

/**
 * Spec §4.4, D3 and its follow-up: the sale hero (one large video with its text on it, the whole banner a link to
 * `/sale`, no button), the bedroom-sale and dining banners side by side, and three room banners. No banner has a
 * button. Photo ids follow `banner-<key>` (+ `banner-hero-mobile`); the sale photo is the video's own frame (poster).
 */
export const DEMO_BANNERS: DemoBanner[] = [
  {
    key: 'sale',
    nameHe: `${DEMO_PROMO_PREFIX} באנר מבצעים`,
    headlineHe: 'המבצעים החמים',
    sublineHe: 'ספות, מיטות, שולחנות ועוד, במחירים מיוחדים לזמן מוגבל',
    linkUrl: '/sale',
    altHe: 'סלון בהיר ומינימליסטי עם ספה אפורה',
    photo: 'banner-sale',
    overlay: 'light',
    video: 'sale-living-room',
  },
  {
    key: 'hero',
    nameHe: `${DEMO_PROMO_PREFIX} באנר ראשי`,
    headlineHe: 'כל הבית, חדר אחר חדר',
    sublineHe: 'עכשיו גם חדר שינה, פינת אוכל, חדר עבודה וחדר ילדים.',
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
    linkUrl: '/collection/bedroom-sale',
    altHe: 'מיטה זוגית ושידת לילה מעץ בחדר שינה',
    photo: 'banner-bedroom',
    overlay: 'light',
  },
  {
    key: 'dining',
    nameHe: `${DEMO_PROMO_PREFIX} באנר פינת אוכל`,
    headlineHe: 'פינת אוכל',
    sublineHe: 'שולחנות וכיסאות לארוחות ארוכות',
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
    linkUrl: '/room/home-office',
    altHe: 'שולחן עבודה עם כיסא ומדפים ליד חלון',
    photo: 'banner-office',
  },
  {
    key: 'kids',
    nameHe: `${DEMO_PROMO_PREFIX} באנר חדר ילדים`,
    headlineHe: 'חדר ילדים',
    sublineHe: 'מיטות, שולחנות ואחסון שגדלים עם הילדים',
    linkUrl: '/room/kids',
    altHe: 'חדר ילדים בהיר עם מיטה וכוננית צעצועים',
    photo: 'banner-kids',
  },
];

/**
 * Spec §4.4 and the D3 order with its follow-up: the category strip, the sale hero (one video banner to `/sale`), the
 * hot-deals row (every product on sale, linking to `/sale`), the bedroom-sale and dining banners, best sellers, the
 * room cards, two room banners, the newest, furniture types and the newsletter (the previous rows come back on
 * `remove`). The rooms banner `hero` stays in the banner list for the owner to use.
 */
export const DEMO_HOME: DemoHome = {
  sections: [
    { kind: 'category_strip', categorySlugs: [], newTile: true, saleTile: true },
    { kind: 'hero', bannerKeys: ['sale'] },
    { kind: 'products', titleHe: 'המבצעים החמים', count: 12, layout: 'row', source: { kind: 'sale' } },
    { kind: 'banner_pair', bannerKeys: ['bedroom', 'dining'] },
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
